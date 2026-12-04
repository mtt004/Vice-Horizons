import type { RoadNetworkData } from './roadNetwork';
import type { LaneRef, TravelDirection } from './laneGraph';
import { endNode, outgoingLanes, startNode } from './laneGraph';

interface Link { index: number; from: string; to: string; dir: TravelDirection; cost: number }

/** Destination-based A* using time and access-weighted road costs; junction connectors stay lane-aware. */
export class RoadRoutePlanner {
  readonly nodes: string[];
  private links = new Map<string, Link[]>();
  private net: RoadNetworkData;
  private positions = new Map<string, [number, number]>();
  constructor(net: RoadNetworkData) {
    this.net = net;
    for (const junction of net.junctions) this.positions.set(junction.id, [junction.x,junction.z]);
    this.nodes = [...this.positions.keys()];
    for (let index=0;index<net.edges.length;index++) {
      const edge=net.edges[index];
      const speed=Math.max(6, edge.def.speedLimit || (edge.def.class==='highway'?80:30));
      const role=edge.def.accessRole;
      const restriction=role==='track'?1.65:role==='lane'?1.18:1;
      const time=edge.totalLength*3.6/speed*restriction;
      this.add({index,from:edge.def.from,to:edge.def.to,dir:1,cost:time});
      this.add({index,from:edge.def.to,to:edge.def.from,dir:-1,cost:time});
    }
  }
  private add(link: Link): void {
    if (!this.links.has(link.from)) this.links.set(link.from, []);
    this.links.get(link.from)!.push(link);
  }
  private heuristic(a: string, b: string): number {
    const u=this.positions.get(a),v=this.positions.get(b);
    return u&&v ? Math.hypot(u[0]-v[0],u[1]-v[1])*3.6/140 : 0;
  }
  /** Return the first directed road edge to follow, or null for a disconnected destination. */
  nextEdge(start: string, destination: string): {edgeIndex: number;dir:TravelDirection}|null {
    if(start===destination) return null;
    const open=new Set([start]);
    const g=new Map<string,number>([[start,0]]);
    const f=new Map<string,number>([[start,this.heuristic(start,destination)]]);
    const came=new Map<string,{prev:string;link:Link}>();
    while(open.size){
      let current='';let best=Infinity;
      for(const node of open){const score=f.get(node)??Infinity;if(score<best){current=node;best=score;}}
      if(!current) break;
      if(current===destination){
        let cursor=current;
        while(came.get(cursor)?.prev!==start) {
          const prev=came.get(cursor);
          if(!prev)return null;
          cursor=prev.prev;
        }
        const first=came.get(cursor);
        return first ? {edgeIndex:first.link.index,dir:first.link.dir} : null;
      }
      open.delete(current);
      for(const link of this.links.get(current)??[]){
        const tentative=(g.get(current)??Infinity)+link.cost;
        if(tentative >= (g.get(link.to)??Infinity))continue;
        came.set(link.to,{prev:current,link});
        g.set(link.to,tentative);
        f.set(link.to,tentative+this.heuristic(link.to,destination));
        open.add(link.to);
      }
    }
    return null;
  }
  /** A* over actual turning movements. A cheap node path can require an illegal
   * next turn, so the state includes the arriving directed lane. */
  nextLane(from: LaneRef, destination: string,
    allowed: (net:RoadNetworkData, from:LaneRef)=>LaneRef[] = outgoingLanes, maxVisits = 10000): LaneRef|null {
    if(endNode(this.net.edges[from.edgeIndex],from.dir)===destination)return null;
    return this.findLane(from, destination, (_ref, node) => node === destination, allowed, maxVisits);
  }

  /** A junction is only a useful intercept if the cruiser can enter the stopping lane. */
  approachLane(from: LaneRef, destination: LaneRef, maxVisits = 180,
    allowed: (net: RoadNetworkData, from: LaneRef) => LaneRef[] = outgoingLanes): LaneRef | null {
    const entry = startNode(this.net.edges[destination.edgeIndex], destination.dir);
    return this.findLane(from, entry, candidate => candidate.edgeIndex === destination.edgeIndex
      && candidate.dir === destination.dir && candidate.lane === destination.lane, allowed, maxVisits);
  }

  private findLane(from: LaneRef, destination: string, arrived: (ref: LaneRef, node: string) => boolean,
    allowed: (net: RoadNetworkData, from: LaneRef) => LaneRef[], maxVisits: number): LaneRef | null {
    if (!(maxVisits > 0)) return null;
    type State={ref:LaneRef;first:LaneRef;g:number;f:number};
    const key=(r:LaneRef)=>`${r.edgeIndex}:${r.dir}:${r.lane}`;
    const best=new Map<string,number>();
    const heap:State[]=[];
    const push=(s:State)=>{
      heap.push(s);let i=heap.length-1;
      while(i){const parent=(i-1)>>1;if(heap[parent].f<=s.f)break;heap[i]=heap[parent];i=parent;}heap[i]=s;
    };
    const pop=():State=>{
      const first=heap[0],last=heap.pop()!;
      if(heap.length){let i=0;while(i*2+1<heap.length){let j=i*2+1;
        if(j+1<heap.length&&heap[j+1].f<heap[j].f)j++;
        if(heap[j].f>=last.f)break;heap[i]=heap[j];i=j;
      }heap[i]=last;}return first;
    };
    for(const next of allowed(this.net,from)){
      const edge=this.net.edges[next.edgeIndex];
      const role=edge.def.accessRole;
      const penalty=role==='track'?1.65:role==='lane'?1.18:1;
      const speed=Math.max(6,edge.def.speedLimit||30);
      const g=edge.totalLength*3.6/speed*penalty+2.5;
      const s={ref:next,first:next,g,f:g+this.heuristic(endNode(edge,next.dir),destination)};
      best.set(key(next),g);push(s);
    }
    let visits=0;
    while(heap.length&&visits<maxVisits){
      visits++;
      const state=pop(),node=endNode(this.net.edges[state.ref.edgeIndex],state.ref.dir);
      if(state.g>(best.get(key(state.ref))??Infinity)+1e-7)continue;
      if(arrived(state.ref,node))return state.first;
      for(const next of allowed(this.net,state.ref)){
        const edge=this.net.edges[next.edgeIndex],role=edge.def.accessRole;
        const penalty=role==='track'?1.65:role==='lane'?1.18:1;
        const g=state.g+edge.totalLength*3.6/Math.max(6,edge.def.speedLimit||30)*penalty+2.5;
        const id=key(next);if(g>=(best.get(id)??Infinity))continue;
        best.set(id,g);push({ref:next,first:state.first,g,f:g+this.heuristic(endNode(edge,next.dir),destination)});
      }
    }
    return null;
  }
}
