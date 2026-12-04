import * as THREE from 'three';
import type { PlacedBuilding } from './worldPopulator';
import { isInHeritageBenchmark } from './visualBenchmark';

export interface HistoricFacadeOpening {
  kind: 'window'|'door';
  minX:number; maxX:number; minY:number; maxY:number;
}

/** Opening rectangles expressed in building-local metres, with y relative to
 * the ground-height anchor. All opening extents are clipped inside the wall. */
export function getHistoricFacadeOpenings(b:PlacedBuilding):HistoricFacadeOpening[] {
  const a=b.architecture;
  const bays=Math.max(2,Math.min(6,a?.windowBays??3));
  const levels=Math.max(1,Math.min(6,a?.floors??Math.floor(b.height/3.3)));
  const floorH=a?.floorHeight??3.35;
  const width=Math.min(b.width*.83/bays*.64,a?.windowWidth??1.45)+.1;
  const height=(a?.windowHeight??1.7)+.08;
  const rects:HistoricFacadeOpening[]=[];
  for(let floor=0;floor<levels;floor++)for(let bay=0;bay<bays;bay++){
    const x=((bay+.5)/bays-.5)*b.width*.83;
    if(floor===0 && Math.abs(x-(a?.doorOffset??0))<b.width*.83/bays*.45)continue;
    const y=floor*floorH+1.8;
    if(y+height*.5>b.height-.95)continue;
    rects.push({kind:'window',minX:x-width*.5,maxX:x+width*.5,minY:y-height*.5,maxY:y+height*.5});
  }
  const doorX=a?.doorOffset??0;
  rects.push({kind:'door',minX:doorX-1.08,maxX:doorX+1.08,minY:-.16,maxY:2.84});
  return rects.map(r=>({
    ...r,
    minX:Math.max(-b.width*.5+.12,r.minX),
    maxX:Math.min(b.width*.5-.12,r.maxX),
    minY:Math.max(-.75,r.minY),
    maxY:Math.min(b.height-.94,r.maxY),
  })).filter(r=>r.minX<r.maxX-.01&&r.minY<r.maxY-.01);
}

const facadeColors=[0xf5e9d7,0xf3d7b6,0xe9c4a6,0xfaf4eb,0xdcc3a6,0xe8d5c4,
  0xf3d4c9,0xf5e3ae,0xd4e0d4,0xf7d8b9,0xe2d4c6,0xe9dbc0];

/** Merges truly aperture-cut masonry shells into one BufferGeometry per loaded
 * hero chunk. Roofs/windows are still emitted by the ordinary instanced
 * architecture pipeline. The front wall has physical voids with deep plaster
 * reveals; it is no longer a full solid box with windows pasted on it. */
export function buildHistoricFacadeShells(buildings:readonly PlacedBuilding[]):THREE.BufferGeometry {
  const positions:number[]=[],uvs:number[]=[],colors:number[]=[],indices:number[]=[];
  const p=new THREE.Vector3();
  const quad=(b:PlacedBuilding, corners:readonly [number,number,number][], color:THREE.Color)=>{
    const base=positions.length/3;
    const co=Math.cos(b.yaw),si=Math.sin(b.yaw);
    for(const [lx,ly,lz] of corners) {
      p.set(b.x+lx*co+lz*si,b.y+ly,b.z-lx*si+lz*co);
      positions.push(p.x,p.y,p.z);
      // The same physical-scale UVs apply consistently to wall returns.
      uvs.push((lx+lz*.13)/3.4,ly/3.4);
      colors.push(color.r,color.g,color.b);
    }
    indices.push(base,base+1,base+2,base,base+2,base+3);
  };
  for (const b of buildings) {
    if (!isInHeritageBenchmark(b.x,b.z,5) || b.archetype==='warehouse'||b.archetype==='lighthouse') continue;
    const c=new THREE.Color(facadeColors[b.colorIndex%facadeColors.length]);
    const left=-b.width*.5,right=b.width*.5;
    const near=b.depth*.5, far=-near;
    const bottom=-.8, top=b.height-.8;
    const openings=getHistoricFacadeOpenings(b);
    const xs=[left,right,...openings.flatMap(o=>[o.minX,o.maxX])].sort((a,b)=>a-b);
    const ys=[bottom,top,...openings.flatMap(o=>[o.minY,o.maxY])].sort((a,b)=>a-b);
    const unique=(arr:number[])=>arr.filter((v,i)=>i===0||v-arr[i-1]>.001);
    const ux=unique(xs),uy=unique(ys);
    // Only emit the parts not occupied by physical doors or window apertures.
    for(let yi=0;yi<uy.length-1;yi++)for(let xi=0;xi<ux.length-1;xi++) {
      const x0=ux[xi],x1=ux[xi+1],y0=uy[yi],y1=uy[yi+1];
      const mx=(x0+x1)*.5,my=(y0+y1)*.5;
      const inOpening=openings.some(o=>mx>o.minX+.0001&&mx<o.maxX-.0001&&my>o.minY+.0001&&my<o.maxY-.0001);
      if(inOpening)continue;
      quad(b,[[x0,y0,near],[x1,y0,near],[x1,y1,near],[x0,y1,near]],c);
    }
    // Deep plaster jambs, headers and sills give actual architectural depth.
    const rear=near-.4;
    for(const o of openings) {
      const l=o.minX,r=o.maxX,d=o.minY,u=o.maxY;
      quad(b,[[l,d,rear],[l,d,near],[l,u,near],[l,u,rear]],c);
      quad(b,[[r,d,near],[r,d,rear],[r,u,rear],[r,u,near]],c);
      quad(b,[[l,u,near],[r,u,near],[r,u,rear],[l,u,rear]],c);
      if(o.kind==='window')quad(b,[[l,d,rear],[r,d,rear],[r,d,near],[l,d,near]],c);
    }
    // Rear, sides and ground closure: no extra collision shells introduced.
    quad(b,[[right,bottom,far],[left,bottom,far],[left,top,far],[right,top,far]],c);
    quad(b,[[right,bottom,near],[right,bottom,far],[right,top,far],[right,top,near]],c);
    quad(b,[[left,bottom,far],[left,bottom,near],[left,top,near],[left,top,far]],c);
    quad(b,[[left,bottom,far],[right,bottom,far],[right,bottom,near],[left,bottom,near]],c);
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geo.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geo.setIndex(indices);
  geo.computeVertexNormals();geo.computeBoundingSphere();
  return geo;
}
