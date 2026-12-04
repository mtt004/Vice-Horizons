import { sampleSpline2D } from './geoMath';
import type { RoadEdgeDef, RoadNode, Vec2 } from './worldData';

interface Sample { x:number;z:number;s:number }
interface Span { ei:number; si:number; a:Sample; b:Sample }
interface Crossing { id:string;x:number;z:number;s:number }
const CELL=110;
const isLocalRoad = (id: string) => /^(v10-|v12-|scenic-|airport-v27-link-|art-airport-terminal-access)/.test(id);
const boxKey=(cx:number,cz:number)=>`${cx},${cz}`;

/** Both topology and downstream consumers use the same piecewise centreline. */
export function sampleRoadCenterline(def: RoadEdgeDef, from: RoadNode, to: RoadNode): Vec2[] {
  const points: Vec2[] = [[from.x, from.z], ...def.via, [to.x, to.z]];
  return def.sampledCenterline ? points : sampleSpline2D(points, 20);
}

/** Node and edge geometry are planarised together, before elevation, traffic and
 * renderer construction. This prevents a visible crossing from being missing
 * in the canonical navigation graph. Grade-separated bridges are excluded.
 */
export function planarizeCityRoads(originalNodes:Record<string,RoadNode>, originalEdges:readonly RoadEdgeDef[]):{
  nodes:Record<string,RoadNode>;edges:RoadEdgeDef[];intersectionCount:number
}{
  const nodes={...originalNodes};
  const paths:Sample[][]=originalEdges.map(e=>{
    const a=nodes[e.from],b=nodes[e.to];
    if(!a||!b)return [];
    const pts=sampleRoadCenterline(e,a,b);
    let s=0;return pts.map((p,i)=>{
      if(i)s+=Math.hypot(p[0]-pts[i-1][0],p[1]-pts[i-1][1]);
      return {x:p[0],z:p[1],s};
    });
  });
  const marks=new Map<number,Crossing[]>();
  const bins=new Map<string,Span[]>(), pairSeen=new Set<string>();
  let serial=0;
  function addMark(edgeIndex: number, mark: Crossing) {
    const list = marks.get(edgeIndex) ?? [];
    if (list.some(other => other.id === mark.id)) return;
    list.push(mark);
    marks.set(edgeIndex, list);
  }
  for(let ei=0;ei<originalEdges.length;ei++){
    const e=originalEdges[ei],path=paths[ei];
    if(!path.length)continue;
    // Explicit bridge approaches and decks are handled separately from at-grade streets.
    if(e.isBridge||e.class==='bridge'||e.airportPavement)continue;
    for(let si=1;si<path.length;si++){
      const line:Span={ei,si,a:path[si-1],b:path[si]};
      const minX=Math.floor(Math.min(line.a.x,line.b.x)/CELL),maxX=Math.floor(Math.max(line.a.x,line.b.x)/CELL);
      const minZ=Math.floor(Math.min(line.a.z,line.b.z)/CELL),maxZ=Math.floor(Math.max(line.a.z,line.b.z)/CELL);
      for(let cx=minX;cx<=maxX;cx++)for(let cz=minZ;cz<=maxZ;cz++){
        const key=boxKey(cx,cz),bucket=bins.get(key)??[];
        for(const other of bucket){
          if(other.ei===ei)continue;
          const oe=originalEdges[other.ei];
          if(!isLocalRoad(e.id)&&!isLocalRoad(oe.id))continue;
          const pair=`${other.ei}:${other.si}:${ei}:${si}`;
          if(pairSeen.has(pair))continue;pairSeen.add(pair);
          const arx=line.b.x-line.a.x,arz=line.b.z-line.a.z;
          const brx=other.b.x-other.a.x,brz=other.b.z-other.a.z;
          const det=arx*brz-arz*brx;
          const magnitude=Math.hypot(arx,arz)*Math.hypot(brx,brz);
          if(magnitude<1 || Math.abs(det)/magnitude<.28)continue; // near-parallel visual overlaps are not intersections
          const dx=other.a.x-line.a.x,dz=other.a.z-line.a.z;
          const t=(dx*brz-dz*brx)/det,u=(dx*arz-dz*arx)/det;
          // Include an internal sample exactly once when a crossing lands on it.
          if(t<0||t>=1||u<0||u>=1)continue;
          const px=line.a.x+arx*t,pz=line.a.z+arz*t;
          const sa=line.a.s+(line.b.s-line.a.s)*t;
          const sb=other.a.s+(other.b.s-other.a.s)*u;
          const lengthA=path[path.length-1].s,lengthB=paths[other.ei].at(-1)!.s;
          // Keep the shared original junction when paths cross in its immediate apron.
          const shared=[e.from,e.to].find(id=>id===oe.from||id===oe.to);
          if(shared&&Math.hypot(nodes[shared].x-px,nodes[shared].z-pz)<22)continue;
          // Very short split parts create collapsing junction meshes; those
          // touches remain within the original terminal approach apron.
          if(sa<9||sa>lengthA-9||sb<9||sb>lengthB-9)continue;
          // Straight paths can hit the same junction in several span pairings.
          const existing = marks.get(ei)?.find(mark => Math.abs(mark.s - sa) < 1e-5)
            ?? marks.get(other.ei)?.find(mark => Math.abs(mark.s - sb) < 1e-5);
          const id = existing?.id ?? `v12-crossing-${++serial}`;
          if (!existing) nodes[id] = {id, x:px, z:pz};
          const { x, z } = nodes[id];
          addMark(ei, { id, x, z, s: sa });
          addMark(other.ei, { id, x, z, s: sb });
        }
        bucket.push(line);bins.set(key,bucket);
      }
    }
  }
  const edges:RoadEdgeDef[]=[];
  for(let ei=0;ei<originalEdges.length;ei++){
    const def=originalEdges[ei],path=paths[ei],cross=marks.get(ei);
    if(!cross?.length||path.length<2){edges.push(def);continue;}
    const sorted=[{id:def.from,x:path[0].x,z:path[0].z,s:0},...cross.sort((a,b)=>a.s-b.s),
      {id:def.to,x:path.at(-1)!.x,z:path.at(-1)!.z,s:path.at(-1)!.s}];
    for(let i=0;i<sorted.length-1;i++){
      const start=sorted[i],end=sorted[i+1];
      if(end.s-start.s<1.5)continue;
      const via=path.filter(p=>p.s>start.s+1e-5&&p.s<end.s-1e-5).map(p=>[p.x,p.z] as Vec2);
      edges.push({...def,id:i===0?def.id:`${def.id}-part-${i}`,from:start.id,to:end.id,via,sampledCenterline:true});
    }
  }
  return {nodes,edges,intersectionCount:serial};
}
