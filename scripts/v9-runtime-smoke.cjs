// Headless CPU-side Three.js geometry creation smoke; NOT a WebGL screenshot test.
const fs=require('node:fs');
let ts;try{ts=require('typescript')}catch{ts=require('/opt/nvm/versions/node/v22.16.0/lib/node_modules/typescript')}
require.extensions['.ts']=function(module,filename){
  const raw=fs.readFileSync(filename,'utf8');
  const out=ts.transpileModule(raw,{fileName:filename,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}});
  module._compile(out.outputText,filename);
};
const THREE=require('three');
const {WorldChunkStreamer}=require('../src/game/chunkStreamer.ts');
const {buildCityParks}=require('../src/game/urbanParks.ts');
const {buildPortFacilities}=require('../src/game/ports.ts');
const {buildUrbanFootpaths}=require('../src/game/urbanFootpaths.ts');
const start=performance.now();
const terrain=new THREE.MeshLambertMaterial({vertexColors:true});
const world=new WorldChunkStreamer({terrain},'medium');
const city=world.group.children.filter(c=>c.name.startsWith('v9 distant Mediterranean city'));
if(city.length<7)throw new Error('Insufficient visible skyline chunks: '+city.length);
const parks=buildCityParks(),ports=buildPortFacilities(),footpaths=buildUrbanFootpaths();
if(!parks.group.children.length||!ports.group.children.length||!footpaths.group.children.length)throw new Error('Missing mapped urban features');
const t=performance.now()-start;
console.log(JSON.stringify({ok:true,cityHorizonChunks:city.length,cityHorizonInstances:city.reduce((n,g)=>n+g.children.reduce((m,x)=>m+(x.count||0),0),0),urbanFootpathMeshes:footpaths.group.children.length,parks:parks.group.children.length,ports:ports.group.children.length,constructionMs:+t.toFixed(1),rssMB:+(process.memoryUsage().rss/1e6).toFixed(1)}));
world.dispose();terrain.dispose();parks.dispose();ports.dispose();footpaths.dispose();
