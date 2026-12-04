import { hash2D } from './geoMath';
import { extractStreetBlocks } from './streetBlocks';
import { getRoadNetwork } from './roadNetwork';
import { getCityDistrictAt } from './worldData';
import { getNaturalHeight, getSignedIslandDistance } from './terrainBase';
import { isInsideProtectedCitySpace } from './cityBlueprint';
import { isCivicGroundReserved } from './urbanPlazas';
import type { RoadParcel } from './parcelGenerator';

/** Short, organically oriented pedestrian passages sprout from existing local
 * streets; none depend on a Cartesian city-cell or hidden rectangular grid.
 * The start of every path lies directly on a registered street centreline.
 */
export interface UrbanFootpath {id:string;ax:number;az:number;bx:number;bz:number;width:number}
const CHUNK=1000;
let cached:{parcels:Map<string,RoadParcel[]>;paths:UrbanFootpath[];walkwayGrid:Map<string,UrbanFootpath[]>}|null=null;
function permitted(x:number,z:number):boolean {
  const district=getCityDistrictAt(x,z);
  // Preserve the wider safety envelope around the established airport land.
  if(x>-7950 && x<-4900 && z>2600 && z<4550)return false;
  return !!district && ['downtown','ciudad-vieja','eastern-city','marina','west-suburbs','north-suburbs'].includes(district.id) &&
    getSignedIslandDistance(x,z)>48 && !isInsideProtectedCitySpace(x,z,16) &&
    !isCivicGroundReserved(x,z,14) && getNaturalHeight(x,z)>3;
}
function make():NonNullable<typeof cached>{
  if(cached)return cached;
  const net=getRoadNetwork(),parcels=new Map<string,RoadParcel[]>(),paths:UrbanFootpath[]=[];
  const edges=net.edges.filter(e=>e.def.id.startsWith('v10-road-') && e.totalLength>=110);
  // Footpath rows follow a road's REAL curvature, using offsets along its
  // sampled tangent. They are never manufactured in axis-aligned city cells.
  for(const edge of edges){
    for(const side of [-1,1])for(const offset of [34,96,158,220]){
      const points:{x:number;z:number;s:number}[]=[];
      for(let s=18;s<=edge.totalLength-18;s+=19){
        const point=net.sampleAt(edge,s);
        points.push({x:point.x+point.rx*side*offset,z:point.z+point.rz*side*offset,s});
      }
      if(points.length<4)continue;
      // Each continuous path must remain on developable terrain and be free of
      // road intrusions, public green space, plazas and water.
      if(!points.every(p=>permitted(p.x,p.z) && !net.isInsideRoadCorridor(p.x,p.z,1.0)))continue;
      // Join path to its parent road at the nearest centreline sample. This is
      // a genuine pedestrian access, not a disconnected decorative alley.
      const index=Math.floor(points.length*0.50);
      const start=net.sampleAt(edge,points[index].s),end=points[index];
      let connectorClear=true;
      for(let i=1;i<=10;i++){
        const t=i/10,x=start.x+(end.x-start.x)*t,z=start.z+(end.z-start.z)*t;
        if(!permitted(x,z)){connectorClear=false;break;}
        if(t>.24 && t<.9 && net.isInsideRoadCorridor(x,z,1)){connectorClear=false;break;}
      }
      if(!connectorClear)continue;
      const parentId=`v10-footpath-${edge.def.id}-${side}-${offset}`;
      paths.push({id:`${parentId}-access`,ax:start.x,az:start.z,bx:end.x,bz:end.z,width:3.2});
      for(let i=0;i<points.length-1;i++){
        const p=points[i],q=points[i+1];
        paths.push({id:`${parentId}-${i}`,ax:p.x,az:p.z,bx:q.x,bz:q.z,width:3.2});
      }
      const pathLen=points[points.length-1].s-points[0].s;
      const stepCount=Math.floor(pathLen/18.2);
      for(let j=0;j<stepCount;j++){
        const distance=points[0].s+8+j*18.2;
        const sample=net.sampleAt(edge,distance);
        const tx=sample.tx,tz=sample.tz;
        const rightX=sample.rx,rightZ=sample.rz;
        const pathX=sample.x+rightX*side*offset,pathZ=sample.z+rightZ*side*offset;
        for(const bank of [-1,1]){
          const nx=rightX*bank,nz=rightZ*bank,frontageOffset=5.7;
          const x=pathX+nx*frontageOffset,z=pathZ+nz*frontageOffset;
          if(!permitted(x,z))continue;
          // Keep parcel centres away from direct carriageways, where the
          // ordinary road-frontage generator has right-of-way.
          if(net.isInsideRoadCorridor(x,z,4))continue;
          const parcel:RoadParcel={id:`${parentId}:${j}:${bank}`,x,z,
            yaw:Math.atan2(-nx,-nz),roadX:pathX,roadZ:pathZ,roadId:parentId,
            nx,nz,frontageOffset,noise:hash2D(j+offset*31,bank+edge.def.id.length,17471)};
          const key=`${Math.floor(x/CHUNK)},${Math.floor(z/CHUNK)}`;
          const bucket=parcels.get(key)||[];bucket.push(parcel);parcels.set(key,bucket);
        }
      }
    }
  }
  // Real street-enclosed blocks create purpose-built courtyard access paths.
  // Preserve the older frontage passages where there is no closed block yet;
  // removing them would strand the houses they currently serve.
  let courtyardCount=0;
  const inside=(x:number,z:number,poly:readonly (readonly [number,number])[]):boolean=>{
    let ok=false;
    for(let i=0,j=poly.length-1;i<poly.length;j=i++){
      const a=poly[i],b=poly[j];
      if((a[1]>z)!==(b[1]>z) && x<(b[0]-a[0])*(z-a[1])/(b[1]-a[1])+a[0])ok=!ok;
    }
    return ok;
  };
  for(const block of extractStreetBlocks(net)){
    if(courtyardCount>=40)break;
    if(block.area<3800||block.area>85000||!permitted(block.x,block.z) || !inside(block.x,block.z,block.polygon))continue;
    const edge=net.edges[block.accessEdgeIndex];
    const nearest=edge.samples.reduce((best,p)=>{
      const d=Math.hypot(p.x-block.x,p.z-block.z);
      return d<best.d?{x:p.x,z:p.z,d}:best;
    },{x:0,z:0,d:Infinity});
    if(nearest.d<28||nearest.d>160)continue;
    const parts=Math.ceil(nearest.d/15);
    let clear=true;
    for(let i=1;i<parts;i++){
      const t=i/parts,x=nearest.x+(block.x-nearest.x)*t,z=nearest.z+(block.z-nearest.z)*t;
      if(!inside(x,z,block.polygon)||!permitted(x,z)|| (t>.22&&net.isInsideRoadCorridor(x,z,0.4))){clear=false;break;}
    }
    if(!clear)continue;
    paths.push({id:`v13-courtyard-${block.id}`,ax:nearest.x,az:nearest.z,bx:block.x,bz:block.z,width:2.2});
    courtyardCount++;
  }
  const walkwayGrid=new Map<string,UrbanFootpath[]>(),size=180;
  for(const path of paths){
    const minX=Math.floor((Math.min(path.ax,path.bx)-32)/size),maxX=Math.floor((Math.max(path.ax,path.bx)+32)/size);
    const minZ=Math.floor((Math.min(path.az,path.bz)-32)/size),maxZ=Math.floor((Math.max(path.az,path.bz)+32)/size);
    for(let x=minX;x<=maxX;x++)for(let z=minZ;z<=maxZ;z++){
      const key=`${x},${z}`,bucket=walkwayGrid.get(key)||[];bucket.push(path);walkwayGrid.set(key,bucket);
    }
  }
  cached={parcels,paths,walkwayGrid};return cached;
}
export function getBlockInfillForChunk(cx:number,cz:number):readonly RoadParcel[]{return make().parcels.get(`${cx},${cz}`)??[];}
export function getUrbanBlockFootpaths():readonly UrbanFootpath[]{return make().paths;}

/** Segment versus oriented building footprint, with walkway half-width and safety margin.
 * Rejects buildings that would make a mapped footpath unusable, including
 * perpendicular passages and paths crossing adjacent chunks.
 */
export function isUrbanFootpathClear(x:number,z:number,yaw:number,width:number,depth:number,margin=0.5):boolean {
  const {walkwayGrid}=make(),size=180;
  const cs=Math.cos(yaw),sn=Math.sin(yaw);
  const radius=Math.hypot(width,depth)*0.5+8;
  const seen=new Set<string>();
  for(let gx=Math.floor((x-radius)/size);gx<=Math.floor((x+radius)/size);gx++)
  for(let gz=Math.floor((z-radius)/size);gz<=Math.floor((z+radius)/size);gz++) {
    for(const path of walkwayGrid.get(`${gx},${gz}`)??[]) {
      if(seen.has(path.id))continue;seen.add(path.id);
      const ax=(path.ax-x)*cs-(path.az-z)*sn;
      const az=(path.ax-x)*sn+(path.az-z)*cs;
      const bx=(path.bx-x)*cs-(path.bz-z)*sn;
      const bz=(path.bx-x)*sn+(path.bz-z)*cs;
      const hx=width*0.5+path.width*0.5+margin;
      const hz=depth*0.5+path.width*0.5+margin;
      if(Math.max(ax,bx)<-hx||Math.min(ax,bx)>hx||Math.max(az,bz)<-hz||Math.min(az,bz)>hz)continue;
      let lo=0,hi=1;
      const dx=bx-ax,dz=bz-az;
      const test=(p:number,q:number):boolean=>{
        if(Math.abs(p)<1e-9)return q>=0;
        const t=q/p;
        if(p<0){if(t>hi)return false;if(t>lo)lo=t}
        else {if(t<lo)return false;if(t<hi)hi=t}
        return true;
      };
      if(test(-dx,ax+hx)&&test(dx,hx-ax)&&test(-dz,az+hz)&&test(dz,hz-az)&&lo<=hi)return false;
    }
  }
  return true;
}
