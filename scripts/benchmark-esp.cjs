const fs=require('node:fs');const ts=require('/opt/nvm/versions/node/v22.16.0/lib/node_modules/typescript');
require.extensions['.ts']=(module,f)=>module._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,f);
const {createInitialVehicleState,stepVehiclePhysics,DEFAULT_VEHICLE_CONFIG}=require('../src/game/vehiclePhysics.ts');
const input={throttle:false,brake:false,left:false,right:false,handbrake:false};
const dry={rain:0,wetness:0,cloud:0,label:'Dry'};
const run=(enabled)=>{
 const s=createInitialVehicleState();s.speed=22;s.lateralSpeed=7;s.yawRate=0.7;
 let interventions=0;let peakSide=0;
 for(let i=0;i<90;i++){
  stepVehiclePhysics(s,input,1/120,[],{...DEFAULT_VEHICLE_CONFIG,stabilityEnabled:enabled},dry);
  s.x=-800;s.z=2600;s.y=39;s.pitch=0;s.onRoad=true;s.surface='dry asphalt';s.inWater=false;
  if(s.stabilityActive) interventions++;peakSide=Math.max(peakSide,Math.abs(s.lateralSpeed));
 }
 return {lateralSpeedMps:Number(s.lateralSpeed.toFixed(3)),yawRateRadS:Number(s.yawRate.toFixed(3)),interventionFrames:interventions,peakSideMps:Number(peakSide.toFixed(3))};
};
const results={scenario:'22m/s, initial 7m/s sideways and 0.7rad/s yaw; 0.75s neutral steering',ESC_on:run(true),ESC_off:run(false)};
fs.writeFileSync('V7_ESP_BENCHMARK.json',JSON.stringify(results,null,2)+'\n');console.log(JSON.stringify(results,null,2));
