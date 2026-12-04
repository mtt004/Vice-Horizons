/** World-wide architectural regression audit. Uses source modules, not screenshots. */
const fs=require('node:fs');
let ts;try{ts=require('typescript')}catch{ts=require('/opt/nvm/versions/node/v22.16.0/lib/node_modules/typescript')}
require.extensions['.ts']=function(module,filename){const source=fs.readFileSync(filename,'utf8');const out=ts.transpileModule(source,{fileName:filename,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}});module._compile(out.outputText,filename)};
const {populateChunk}=require('../src/game/worldPopulator.ts');
const {footprintsOverlap}=require('../src/game/urbanBlocks.ts');
const {getCityDistrictAt}=require('../src/game/worldData.ts');
const byDistrict={};const byRoof={};const houses=[];
const grid=new Map();const cellSize=55;let overlaps=0;let maxHeight=0;let count=0;
for(let cx=-10;cx<=9;cx++)for(let cz=-10;cz<=9;cz++){
 const pop=populateChunk(cx,cz,1000);
 for(const b of pop.buildings){
  count++;
  if(b.archetype==='lighthouse'||b.archetype==='warehouse')continue;
  maxHeight=Math.max(maxHeight,b.height);
  const district=getCityDistrictAt(b.x,b.z)?.id||'hillsides';
  byDistrict[district]=(byDistrict[district]||0)+1;
  const roof=b.architecture?.roofStyle||'missing';byRoof[roof]=(byRoof[roof]||0)+1;
  const gx=Math.floor(b.x/cellSize),gz=Math.floor(b.z/cellSize);
  for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++){
   for(const other of grid.get(`${gx+dx},${gz+dz}`)||[]){
    if(footprintsOverlap(b,other,0.01))overlaps++;
   }
  }
  const key=`${gx},${gz}`;const cell=grid.get(key)||[];cell.push(b);grid.set(key,cell);
 }
}
const result={totalBuildings:count,residentialBuildings:Object.values(byDistrict).reduce((a,b)=>a+b,0),byDistrict,byRoof,maxResidentialHeightMeters:Number(maxHeight.toFixed(2)),residentialFootprintOverlaps:overlaps};
console.log(JSON.stringify(result,null,2));
process.exitCode=overlaps>0?1:0;
