import type { RoadNetworkData } from './roadNetwork';

export interface StreetBlock {
  id:string; polygon:readonly (readonly [number,number])[];
  x:number;z:number;area:number;
  /** Road edge supplying the entrance of the enclosed block. */
  accessEdgeIndex:number;
}
interface HalfEdge {index:number;dir:1|-1;from:string;to:string;angle:number}
const key=(e:HalfEdge)=>`${e.index}:${e.dir}`;
/** Extract bounded irregular faces by walking directed half-edges of the actual
 * road topology. Geometry comes from sampled splines rather than map grids. */
export function extractStreetBlocks(net:RoadNetworkData):StreetBlock[]{
  const outgoing=new Map<string,HalfEdge[]>(),half:HalfEdge[]=[];
  net.edges.forEach((edge,index)=>{
    if(edge.def.isBridge||edge.def.class==='bridge'||edge.samples.length<2)return;
    const pts=edge.samples,first=pts[0],next=pts[1],last=pts.at(-1)!,prev=pts.at(-2)!;
    for(const dir of [1,-1] as const){
      const from=dir===1?edge.def.from:edge.def.to,to=dir===1?edge.def.to:edge.def.from;
      const p=dir===1?first:last,q=dir===1?next:prev;
      const item={index,dir,from,to,angle:Math.atan2(q.z-p.z,q.x-p.x)};
      const bucket=outgoing.get(from)??[];bucket.push(item);outgoing.set(from,bucket);half.push(item);
    }
  });
  for(const list of outgoing.values())list.sort((a,b)=>a.angle-b.angle);
  const visited=new Set<string>(),faces:StreetBlock[]=[];
  for(const seed of half){
    if(visited.has(key(seed)))continue;
    const polygon:[number,number][]=[],loop:HalfEdge[]=[];
    let at=seed,closed=false;
    for(let steps=0;steps<180;steps++){
      if(visited.has(key(at))){closed=key(at)===key(seed);break;}
      loop.push(at);visited.add(key(at));
      const e=net.edges[at.index];const samples=at.dir===1?e.samples:e.samples.slice().reverse();
      for(let i=0;i<samples.length-1;i++)polygon.push([samples[i].x,samples[i].z]);
      const options=outgoing.get(at.to)??[];
      const reverseIndex=options.findIndex(x=>x.index===at.index&&x.dir===-at.dir);
      if(reverseIndex<0)break;
      at=options[(reverseIndex-1+options.length)%options.length];
      if(key(at)===key(seed)){closed=true;break;}
    }
    if(!closed||polygon.length<3)continue;
    let twiceArea=0,sx=0,sz=0;
    for(let i=0;i<polygon.length;i++){
      const a=polygon[i],b=polygon[(i+1)%polygon.length];
      const cross=a[0]*b[1]-b[0]*a[1];
      twiceArea+=cross;sx+=(a[0]+b[0])*cross;sz+=(a[1]+b[1])*cross;
    }
    const area=twiceArea/2;
    // Reject the unbounded exterior face and tiny mesh artefacts.
    if(area<=1600||area>350000||Math.abs(twiceArea)<1)continue;
    const x=sx/(3*twiceArea),z=sz/(3*twiceArea);
    if(!Number.isFinite(x)||!Number.isFinite(z))continue;
    faces.push({id:`city-block-${faces.length}`,polygon,x,z,area,accessEdgeIndex:loop[0].index});
  }
  return faces;
}
