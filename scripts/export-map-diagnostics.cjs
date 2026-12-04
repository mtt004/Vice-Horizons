/** Offline geographic diagnostics, no npm downloads or WebGL required. */
const fs=require('node:fs');const path=require('node:path');
let ts;try{ts=require('typescript')}catch{ts=require('/opt/nvm/versions/node/v22.16.0/lib/node_modules/typescript')}
require.extensions['.ts']=(mod,f)=>{
 const out=ts.transpileModule(fs.readFileSync(f,'utf8'),{fileName:f,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}});
 mod._compile(out.outputText,f);
};
const data=require('../src/game/worldData.ts');
const net=require('../src/game/roadNetwork.ts').getRoadNetwork();
const convert=([x,z])=>data.worldToKm(x,z);
const report={grid:data.MASTER_MAP_GRID,coast:data.MAIN_ISLAND_POLYGON.map(convert),
 districts:data.CITY_DISTRICTS.map(d=>({id:d.id,points:d.outline.map(convert)})),
 airport:{boundary:data.AIRPORT_LAYOUT.boundary.map(convert),runways:data.AIRPORT_LAYOUT.runways.map(r=>({center:convert(r.center),length:r.length,width:r.width,yaw:r.yaw}))},
 roads:net.edges.map(e=>({id:e.def.id,class:e.def.class,points:e.samples.filter((_,i)=>i%5===0).map(v=>convert([v.x,v.z]))}))};
fs.writeFileSync(path.resolve(__dirname,'..','MAP_GEOMETRY_DIAGNOSTICS.json'),JSON.stringify(report));
console.log(`exported ${report.roads.length} roads and ${report.coast.length} coast vertices`);
