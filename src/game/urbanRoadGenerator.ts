import { getCityDistrictAt, isInsideAirportBoundary, ROAD_EDGES, ROAD_NODES, RIVER_CENTERLINE, type RoadEdgeDef, type RoadNode, type Vec2 } from './worldData';
import { getSignedIslandDistance, getNaturalHeight } from './terrainBase';
import { distanceToPolyline, distanceToSegmentSq, hash2D, sampleSpline2D } from './geoMath';
import { isInsideProtectedCitySpace } from './cityBlueprint';
import { isCivicGroundReserved } from './urbanPlazas';

/** v10: a single, deterministic model of four historical growth periods.
 * The epochs are calculated together when the map is built, NOT simulated per frame.
 * Settlement nuclei come from mapped harbour/market/terrain resources, and minor
 * streets grow outward from those roots rather than from a rectangular lattice.
 */
export interface HistoricalNucleus {
  id: string;
  anchorId: string;
  x: number; z: number;
  reason: 'harbour' | 'market' | 'terrain';
  era: 0 | 1 | 2 | 3;
}
export interface GeneratedUrbanRoads {nodes: Record<string,RoadNode>; edges: RoadEdgeDef[]}
export type RoadEra = 0 | 1 | 2 | 3;
/** A historical main route must carry journeys between centres; property lanes
 * cannot become primary roads merely by accumulating many local branches. */
export function classifyStreetUtility(era:RoadEra, originDegree:number, endDegree:number, servesThroughTrip:boolean):'primary'|'collector'|'lane'|'track'{
  if(era===0 && originDegree>=3 && servesThroughTrip)return 'primary';
  if(servesThroughTrip && originDegree>=2 && endDegree>=2)return 'collector';
  if(endDegree<=1)return 'track';
  return 'lane';
}

const METRO = new Set(['downtown','ciudad-vieja','eastern-city','marina','west-suburbs','north-suburbs']);
// Existing master-map anchors remain authoritative for major destinations.
const ROOTS: readonly [string,HistoricalNucleus['reason'],RoadEra,number][] = [
  ['N_HIST_PORT','harbour',0,76],['N_HIST_E','market',0,72],
  ['N_CIUDAD_W','harbour',0,68],['N_CIUDAD_E','market',0,66],
  ['N_MARINA_E','harbour',1,62],['N_MARINA_W','harbour',1,48],
  ['N_CITY_C','market',1,70],['N_CITY_SW','market',1,66],
  ['N_CITY_SE','market',1,64],['N_CITY_W','market',2,58],
  ['N_CITY_NW','terrain',2,72],['N_CITY_N','terrain',2,70],
  ['N_CITY_NE','terrain',2,66],['N_PORT_N','harbour',2,72],
  ['N_CITY_E','harbour',2,56],['N_WEST_MARKET','market',2,64],
  ['N_HILL_SUBURB','terrain',3,64],['N_HIST_N','market',0,56],
] as const;

function usable(x:number,z:number,buffer=47):boolean {
  if(getSignedIslandDistance(x,z)<buffer || isInsideAirportBoundary(x,z,60) || isInsideProtectedCitySpace(x,z,17) || isCivicGroundReserved(x,z,48)) return false;
  const district=getCityDistrictAt(x,z);
  if(!district || !METRO.has(district.id))return false;
  if(distanceToPolyline(x,z,RIVER_CENTERLINE)<48)return false;
  const y=getNaturalHeight(x,z);
  if(y>130)return false;
  const grad=Math.hypot(getNaturalHeight(x+12,z)-getNaturalHeight(x-12,z),getNaturalHeight(x,z+12)-getNaturalHeight(x,z-12))/24;
  return grad<0.28;
}
function siteScore(x:number,z:number,reason:HistoricalNucleus['reason'],dx:number,dz:number):number {
  if(!usable(x,z,43))return -Infinity;
  const shore=getSignedIslandDistance(x,z);
  const h=getNaturalHeight(x,z);
  const slope=Math.hypot(getNaturalHeight(x+18,z)-getNaturalHeight(x-18,z),getNaturalHeight(x,z+18)-getNaturalHeight(x,z-18))/36;
  // Harbours prefer the coast but not tidal edges; markets seek low-gradient land;
  // hillside settlements favour defensible terrain that can still be reached.
  const preference=reason==='harbour' ? Math.abs(shore-190)*0.024 : reason==='market' ? Math.abs(shore-470)*0.008 : Math.abs(h-45)*0.3;
  return 130 - Math.hypot(dx,dz)*0.2 - slope*260 - preference;
}
let nucleusCache:readonly HistoricalNucleus[]|null=null;
export function getHistoricSettlementNuclei():readonly HistoricalNucleus[] {
  if(nucleusCache)return nucleusCache;
  nucleusCache=ROOTS.map(([anchorId,reason,era],i)=>{
    const anchor=ROAD_NODES[anchorId];
    let bestX=anchor.x,bestZ=anchor.z,best=-Infinity;
    // Evaluate mapped terrain/harbour positions BEFORE generating any roads.
    // Deterministic polar search; this is site selection, not an urban grid.
    for(let ring=0;ring<=3;ring++)for(let k=0;k<16;k++){
      const rad=ring*57;const angle=(k+hash2D(i,ring,901)*0.7)*Math.PI/8;
      const x=anchor.x+rad*Math.cos(angle),z=anchor.z+rad*Math.sin(angle);
      const score=siteScore(x,z,reason,x-anchor.x,z-anchor.z);
      if(score>best){best=score;bestX=x;bestZ=z;}
    }
    return {id:`settlement-${anchorId.toLowerCase()}`,anchorId,x:bestX,z:bestZ,reason,era};
  });
  return nucleusCache;
}

interface Line {ax:number;az:number;bx:number;bz:number;edgeId:string}
const CELL=240;
const key=(x:number,z:number)=>`${Math.floor(x/CELL)},${Math.floor(z/CELL)}`;
class Occupancy {
  private cells=new Map<string,Line[]>();
  add(points:readonly Vec2[],edgeId:string):void {
    for(let i=1;i<points.length;i++){
      const a=points[i-1],b=points[i],line={ax:a[0],az:a[1],bx:b[0],bz:b[1],edgeId};
      const minX=Math.floor((Math.min(a[0],b[0])-18)/CELL),maxX=Math.floor((Math.max(a[0],b[0])+18)/CELL);
      const minZ=Math.floor((Math.min(a[1],b[1])-18)/CELL),maxZ=Math.floor((Math.max(a[1],b[1])+18)/CELL);
      for(let cx=minX;cx<=maxX;cx++)for(let cz=minZ;cz<=maxZ;cz++){
        const k=`${cx},${cz}`;const bucket=this.cells.get(k)||[];bucket.push(line);this.cells.set(k,bucket);
      }
    }
  }
  conflicts(path:readonly Vec2[],origin:RoadNode,target:RoadNode|null):boolean {
    for(let i=1;i<path.length;i++){
      const seen=new Set<Line>();
      const a=path[i-1],b=path[i];
      const left=Math.min(a[0],b[0])-12,right=Math.max(a[0],b[0])+12;
      const near=Math.min(a[1],b[1])-12,far=Math.max(a[1],b[1])+12;
      const minX=Math.floor(left/CELL),maxX=Math.floor(right/CELL);
      const minZ=Math.floor(near/CELL),maxZ=Math.floor(far/CELL);
      for(let cx=minX;cx<=maxX;cx++)for(let cz=minZ;cz<=maxZ;cz++)for(const line of this.cells.get(`${cx},${cz}`)??[]){
        // Both a crossing and an unsafe clearance require the span bounds to overlap.
        if ((line.ax<left&&line.bx<left) || (line.ax>right&&line.bx>right) ||
            (line.az<near&&line.bz<near) || (line.az>far&&line.bz>far)) continue;
        if(seen.has(line))continue;seen.add(line);
        // Segments incident to the same registered origin or destination can
        // meet in a junction; not-yet-registered midblock crossings cannot.
        const endpoint=!!target && Math.min(Math.hypot(line.ax-target.x,line.az-target.z),Math.hypot(line.bx-target.x,line.bz-target.z))<1.5;
        // Proximity of a new street to another street is permitted only close
        // to a shared junction. This prevents double roads and broken X crosses.
        for(const p of [a,b]){
          const startDist=Math.hypot(p[0]-origin.x,p[1]-origin.z);
          const endDist=Math.hypot(p[0]-path[path.length-1][0],p[1]-path[path.length-1][1]);
          if(startDist<45)continue;
          if(endpoint&&endDist<42)continue;
          if(distanceToSegmentSq(p[0],p[1],line.ax,line.az,line.bx,line.bz)<12*12)return true;
        }
        // If two stroke segments intersect even between sample points, reject.
        const d1=(b[0]-a[0])*(line.az-a[1])-(b[1]-a[1])*(line.ax-a[0]);
        const d2=(b[0]-a[0])*(line.bz-a[1])-(b[1]-a[1])*(line.bx-a[0]);
        const d3=(line.bx-line.ax)*(a[1]-line.az)-(line.bz-line.az)*(a[0]-line.ax);
        const d4=(line.bx-line.ax)*(b[1]-line.az)-(line.bz-line.az)*(b[0]-line.ax);
        if(d1*d2<0&&d3*d4<0){
          const junction=Math.min(Math.hypot(a[0]-origin.x,a[1]-origin.z),Math.hypot(b[0]-origin.x,b[1]-origin.z))<45 ||
            (!!endpoint && Math.min(Math.hypot(a[0]-target!.x,a[1]-target!.z),Math.hypot(b[0]-target!.x,b[1]-target!.z))<42);
          if(!junction)return true;
        }
      }
    }
    return false;
  }
}
function makeCurve(a:RoadNode,b:RoadNode,seed:number):Vec2[]{
  const dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz),nx=-dz/len,nz=dx/len;
  // Terrain-aware minor curvature: evaluate alternative ways around slopes,
  // not an arbitrary sine function applied after roads are laid out.
  const amplitude= (18+hash2D(seed,7,929)*27) * (hash2D(seed,8,929)<0.5?-1:1);
  let best=Infinity,bestPoints:Vec2[]=[];
  for(const scale of [1,-1,0.42,-0.42]){
    const off=amplitude*scale;
    const pts:Vec2[]=[[a.x+dx*.32+nx*off,a.z+dz*.32+nz*off],
      [a.x+dx*.67+nx*off*.72,a.z+dz*.67+nz*off*.72]];
    let cost=0,prev:Vec2=[a.x,a.z],prevH=getNaturalHeight(a.x,a.z);
    for(const p of [...pts,[b.x,b.z] as Vec2]){
      const h=getNaturalHeight(p[0],p[1]);const dist=Math.hypot(p[0]-prev[0],p[1]-prev[1]);
      cost+=Math.abs(h-prevH)*1.8+Math.max(0,Math.abs(h-prevH)/Math.max(1,dist)-.08)*550;
      if(!usable(p[0],p[1],39))cost+=10000;
      prev=p;prevH=h;
    }
    cost+=Math.abs(off)*0.025;
    if(cost<best){best=cost;bestPoints=pts;}
  }
  return bestPoints;
}
function routePoints(a:RoadNode,b:RoadNode,via:readonly Vec2[]):Vec2[]{return sampleSpline2D([[a.x,a.z],...via,[b.x,b.z]],20)}
function clearRoute(path:readonly Vec2[],a:RoadNode,b:RoadNode):boolean {
  for(let i=0;i<path.length;i++){
    const [x,z]=path[i];
    // Existing map nodes may be slightly outside new residential exclusions;
    // the new road must move into valid ground immediately.
    if(i===0||i===path.length-1)continue;
    if(!usable(x,z,40))return false;
    const before=path[Math.max(0,i-1)],after=path[Math.min(path.length-1,i+1)];
    const d=Math.hypot(after[0]-before[0],after[1]-before[1]);
    if(d>1){const slope=Math.abs(getNaturalHeight(after[0],after[1])-getNaturalHeight(before[0],before[1]))/d;
      if(slope>.16)return false;}
  }
  return true;
}
interface Frontier {id:string; heading:number;depth:number;era:RoadEra}
let cached:GeneratedUrbanRoads|null=null;
export function getGeneratedUrbanRoads():GeneratedUrbanRoads {
  if(cached)return cached;
  const nodes:Record<string,RoadNode>={};const edges:RoadEdgeDef[]=[];
  const occupancy=new Occupancy();
  for(const def of ROAD_EDGES){
    const a=ROAD_NODES[def.from],b=ROAD_NODES[def.to];
    if(a&&b)occupancy.add(routePoints(a,b,def.via),def.id);
  }
  const all:RoadNode[]=[...Object.values(ROAD_NODES)];
  let serial=0;
  // The city grows through four eras in memory. There is no user-visible time
  // simulation and no grid; the returned complete world is deterministic.
  for(const era of [0,1,2,3] as const){
    for(let rootIndex=0;rootIndex<ROOTS.length;rootIndex++){
      const [anchorId,,rootEra,budget]=ROOTS[rootIndex];
      if(rootEra!==era)continue;
      const root=ROAD_NODES[anchorId];
      const site=getHistoricSettlementNuclei()[rootIndex];
      const siteHeading=Math.atan2(site.z-root.z,site.x-root.x);
      const initial:Frontier={id:anchorId,heading:siteHeading+hash2D(rootIndex,0,334)*2*Math.PI,depth:0,era};
      const frontier=[initial];let made=0;
      for(let q=0;q<frontier.length&&made<budget;q++){
        const parent=frontier[q],a=nodes[parent.id]??ROAD_NODES[parent.id];
        if(!a)continue;
        const childCount=parent.depth===0?5: (hash2D(q,rootIndex,382)>.54?2:1);
        for(let branch=0;branch<childCount&&made<budget;branch++){
          let accepted=false;
          for(let attempt=0;attempt<29&&!accepted;attempt++){
            const h=hash2D(serial+attempt*41,rootIndex+branch*111,4007);
            // Gradually fan towards available, undeveloped land; later periods
            // have broader neighbourhoods, earlier periods shorter alleyways.
            const deviation=(branch-(childCount-1)/2)*.69 + (h-.5)*.8 + (attempt%3-1)*.33;
            const theta=parent.heading+deviation;
            const length=113+hash2D(serial+attempt,rootIndex+q,1300)*139;
            const b:RoadNode={id:`v10-node-${++serial}`,x:a.x+Math.cos(theta)*length,z:a.z+Math.sin(theta)*length};
            if(!usable(b.x,b.z))continue;
            if(all.some(n=>Math.hypot(n.x-b.x,n.z-b.z)<88))continue;
            const via=makeCurve(a,b,serial);
            const path=routePoints(a,b,via);
            if(!clearRoute(path,a,b))continue;
            if(occupancy.conflicts(path,a,null))continue;
            nodes[b.id]=b;all.push(b);
            const edge:RoadEdgeDef={id:`v10-road-${rootIndex}-${made}`,name:era<=1?'Calle Histórica':era===2?'Calle de los Barrios':'Camino Vecinal',
              class:'urban',width:5.1,speedLimit:25,from:parent.id,to:b.id,via,
              historicalEra:era,accessRole:'lane'};
            edges.push(edge);occupancy.add(path,edge.id);
            frontier.push({id:b.id,heading:theta+((h-.5)*.21),depth:parent.depth+1,era});
            made++;accepted=true;
          }
        }
      }
    }
  }
  // v12 network-design pass: tree growth is only the initial settlement scaffold.
  // Connect nearby established ends where the existing detour is excessive.
  // This deliberately adds cycles to the graph rather than arbitrary new branches.
  const adjacency=new Map<string,{to:string;length:number}[]>();
  const addAdj=(from:string,to:string,length:number)=>{
    if(!adjacency.has(from))adjacency.set(from,[]);
    adjacency.get(from)!.push({to,length});
  };
  for(const e of [...ROAD_EDGES,...edges]){
    const a=nodes[e.from]??ROAD_NODES[e.from],b=nodes[e.to]??ROAD_NODES[e.to];
    if(!a||!b)continue;
    const len=Math.hypot(a.x-b.x,a.z-b.z);
    addAdj(e.from,e.to,len);addAdj(e.to,e.from,len);
  }
  const degreesAt=(id:string)=>adjacency.get(id)?.length??0;
  const netDistance=(from:string,to:string,limit:number):number=>{
    const best=new Map<string,number>([[from,0]]);
    const frontier:[string,number][]=[[from,0]];
    while(frontier.length){
      frontier.sort((a,b)=>a[1]-b[1]);
      const [id,d]=frontier.shift()!;
      if(d>(best.get(id)??Infinity))continue;
      if(id===to)return d;
      if(d>limit)break;
      for(const e of adjacency.get(id)??[]){
        const next=d+e.length;
        if(next<limit && next<(best.get(e.to)??Infinity)){best.set(e.to,next);frontier.push([e.to,next]);}
      }
    }
    return Infinity;
  };
  const tips=Object.values(nodes).filter(n=>degreesAt(n.id)===1)
    .sort((a,b)=>a.id.localeCompare(b.id));
  let linkSerial=0;
  for(const tip of tips){
    if(linkSerial>=55)break;
    if(degreesAt(tip.id)!==1)continue;
    const candidates=all.filter(n=>n.id!==tip.id && degreesAt(n.id)>0 && degreesAt(n.id)<5)
      .map(n=>({n,d:Math.hypot(tip.x-n.x,tip.z-n.z)}))
      .filter(x=>x.d>=96&&x.d<=360)
      .sort((a,b)=>a.d-b.d);
    for(const {n:target,d} of candidates.slice(0,22)){
      if((adjacency.get(tip.id)??[]).some(e=>e.to===target.id))continue;
      // Shallow-angle street approaches produce collapsed two-road junctions
      // and effectively duplicate an existing lane; reject both endpoints.
      const badApproach=(origin:RoadNode,other:RoadNode)=>{
        const dx=(other.x-origin.x),dz=(other.z-origin.z),len=Math.hypot(dx,dz);
        return (adjacency.get(origin.id)??[]).some(e=>{
          const p=nodes[e.to]??ROAD_NODES[e.to];if(!p)return false;
          const vx=p.x-origin.x,vz=p.z-origin.z,vl=Math.hypot(vx,vz);
          return vl>1 && (dx*vx+dz*vz)/(len*vl)>.76;
        });
      };
      if(badApproach(tip,target)||badApproach(target,tip))continue;
      if(netDistance(tip.id,target.id,d*2.4)<Infinity)continue;
      const via=makeCurve(tip,target,90000+linkSerial*33);
      const path=routePoints(tip,target,via);
      if(!clearRoute(path,tip,target)||occupancy.conflicts(path,tip,target))continue;
      const id=`v12-link-${++linkSerial}`;
      const edge:RoadEdgeDef={id,name:'Calle de Conexión',class:'urban',width:5.1,speedLimit:25,
        from:tip.id,to:target.id,via,historicalEra:3,accessRole:'lane'};
      edges.push(edge);occupancy.add(path,id);
      addAdj(tip.id,target.id,d);addAdj(target.id,tip.id,d);
      break;
    }
  }
  // Prune the least-useful *terminal* roads after linking; never remove a
  // through-road, bridge, settlement anchor, or the sole route to another node.
  const candidatePrunes=edges.filter(e=>e.id.startsWith('v10-road-') &&
    (e.historicalEra??0)>=2 && degreesAt(e.to)===1 && degreesAt(e.from)>=2)
    .sort((a,b)=>{
      const na=nodes[a.from]??ROAD_NODES[a.from],nb=nodes[a.to]??ROAD_NODES[a.to],ma=nodes[b.from]??ROAD_NODES[b.from],mb=nodes[b.to]??ROAD_NODES[b.to];
      const al=Math.hypot(na.x-nb.x,na.z-nb.z),bl=Math.hypot(ma.x-mb.x,ma.z-mb.z);
      return al-bl;
    });
  const removedIds=new Set(candidatePrunes.slice(0,56).map(e=>e.id));
  if(removedIds.size){
    const retained=edges.filter(e=>!removedIds.has(e.id));
    edges.length=0;edges.push(...retained);
    const activeNodeIds=new Set(edges.flatMap(e=>[e.from,e.to]));
    for(const id of Object.keys(nodes))if(!activeNodeIds.has(id))delete nodes[id];
  }
  // Width and street function follow accessibility: earliest trunk streets and
  // populated branch points carry more journeys than final property tracks.
  const degrees=new Map<string,number>();
  for(const e of edges){degrees.set(e.from,(degrees.get(e.from)??0)+1);degrees.set(e.to,(degrees.get(e.to)??0)+1);}
  for(const e of edges){
    const era=e.historicalEra??3;const parentDegree=degrees.get(e.from)??0,endDegree=degrees.get(e.to)??0;
    const servesThroughTrip=!!e.id.startsWith('v12-link-') || (parentDegree>=3&&endDegree>=2);
    const role=classifyStreetUtility(era,parentDegree,endDegree,servesThroughTrip);
    e.accessRole=role;
    e.width=role==='primary'?8.0:role==='collector'?6.6:role==='track'?3.3:4.9;
    e.speedLimit=role==='primary'?34:role==='collector'?28:role==='track'?12:20;
  }
  // Cache one complete graph. Chunks consume this shared immutable topology.
  cached={nodes,edges};return cached;
}
