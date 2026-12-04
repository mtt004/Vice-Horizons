const fs = require('node:fs');
const { transformSync } = require('esbuild');
require.extensions['.ts'] = (module, filename) => {
  const source = fs.readFileSync(filename, 'utf8');
  const compiled = transformSync(source, { loader: 'ts', format: 'cjs', target: 'es2022', sourcefile: filename });
  module._compile(compiled.code, filename);
};
const {getRoadNetwork}=require('../src/game/roadNetwork.ts');
const {getGeneratedUrbanRoads}=require('../src/game/urbanRoadGenerator.ts');
const net=getRoadNetwork(), gen=getGeneratedUrbanRoads();
const deg=new Map(),links=gen.edges.filter(e=>e.id.startsWith('v12-link-'));
for(const e of gen.edges){deg.set(e.from,(deg.get(e.from)||0)+1);deg.set(e.to,(deg.get(e.to)||0)+1)}
const cells=new Map(),seen=new Set(),crossings=[]; const size=80;
const isLocalRoad = id => /^(v10-|v12-|scenic-)/.test(id);
function intersect(a,b){
 const rx=a.bx-a.ax,rz=a.bz-a.az,sx=b.bx-b.ax,sz=b.bz-b.az;
 const det=rx*sz-rz*sx;if(Math.abs(det)<1e-7)return null;
 const dx=b.ax-a.ax,dz=b.az-a.az;
 const t=(dx*sz-dz*sx)/det,u=(dx*rz-dz*rx)/det;
 if(t<=.001||t>=.999||u<=.001||u>=.999)return null;
 return {x:a.ax+t*rx,z:a.az+t*rz,yA:a.ay+t*(a.by-a.ay),yB:b.ay+u*(b.by-b.ay)};
}
let count=0;
for(let ei=0;ei<net.edges.length;ei++){
 const edge=net.edges[ei];
 for(let k=1;k<edge.samples.length;k++){
  const a=edge.samples[k-1],b=edge.samples[k];
  const seg={ei,k,ax:a.x,az:a.z,bx:b.x,bz:b.z,ay:a.y,by:b.y,id:edge.def.id,from:edge.def.from,to:edge.def.to,bridge:a.isBridge||b.isBridge};
  const minX=Math.floor(Math.min(a.x,b.x)/size),maxX=Math.floor(Math.max(a.x,b.x)/size),minZ=Math.floor(Math.min(a.z,b.z)/size),maxZ=Math.floor(Math.max(a.z,b.z)/size);
  for(let cx=minX;cx<=maxX;cx++)for(let cz=minZ;cz<=maxZ;cz++){
   const key=`${cx},${cz}`,bucket=cells.get(key)||[];
   for(const other of bucket){
    if(other.ei===ei)continue;
    if(!isLocalRoad(seg.id)&&!isLocalRoad(other.id))continue;
    const pair=[ei,other.ei].sort((x,y)=>x-y).join(':');
    const hit=intersect(seg,other);if(!hit)continue;
    if(seg.bridge||other.bridge){if(Math.abs(hit.yA-hit.yB)>3)continue;}
    const common=[seg.from,seg.to].filter(id=>id===other.from||id===other.to);
    if(common.length){
      const node=net.nodes[common[0]];
      if(node && Math.hypot(node.x-hit.x,node.z-hit.z)<45)continue;
    }
    const collisionKey=pair+':'+Math.round(hit.x/15)+':'+Math.round(hit.z/15);
    if(seen.has(collisionKey))continue;seen.add(collisionKey);
    crossings.push({edge:seg.id,other:other.id,x:+hit.x.toFixed(2),z:+hit.z.toFixed(2),yDelta:+Math.abs(hit.yA-hit.yB).toFixed(2)});
   }
   bucket.push(seg);cells.set(key,bucket);
  }
  count++;
 }
}
const report={generatedEdges:gen.edges.length,deliberateConnections:links.length,degreeOneEndpoints:[...deg.values()].filter(x=>x===1).length,roadSegments:count,unconnectedAtGradeIntersections:crossings.length,examples:crossings.slice(0,30)};
console.log(JSON.stringify(report,null,2));if(crossings.length>0)process.exitCode=1;
