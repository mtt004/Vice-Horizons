const fs=require('fs');let ts;try {ts=require('typescript')}catch{ts=require('/opt/nvm/versions/node/v22.16.0/lib/node_modules/typescript')};
require.extensions['.ts']=function(module,filename){const src=fs.readFileSync(filename,'utf8');const out=ts.transpileModule(src,{fileName:filename,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}});module._compile(out.outputText,filename)};
const {createInitialVehicleState,stepVehiclePhysics,DEFAULT_VEHICLE_CONFIG}=require('../src/game/vehiclePhysics.ts');
const {steeringLimit}=require('../src/game/vehicleDynamics.ts');
const idle={throttle:false,brake:false,left:false,right:false,handbrake:false};
let c=createInitialVehicleState();const start=[c.x,c.z];let t100=null,t200=null,tMax=null;
for(let i=0;i<10800;i++) {stepVehiclePhysics(c,{...idle,throttle:true},1/120);c.x=start[0];c.z=start[1];c.onRoad=true;c.surface='dry asphalt';c.inWater=false;c.pitch=0;if(t100===null&&c.speedKmh>=100)t100=i/120;if(t200===null&&c.speedKmh>=200)t200=i/120;}
const terminal={speedKmh:c.speedKmh,gear:c.gear,rpm:c.engineRpm,t100,t200,distance:undefined};
let b=createInitialVehicleState();b.speed=100/3.6;b.surface='dry asphalt';const bx=b.x,bz=b.z;for(let i=0;i<1000&&b.speed>0.1;i++)stepVehiclePhysics(b,{...idle,brake:true},1/120);
const braking={distance:Math.hypot(b.x-bx,b.z-bz),finalSpeed:b.speed};
const corners=[];for (const mph of [30,40,50,60]){let s=createInitialVehicleState();s.speed=mph*0.44704;s.yaw=0;let maxLat=0;for(let i=0;i<240;i++){stepVehiclePhysics(s,{...idle,left:true},1/120);maxLat=Math.max(maxLat,Math.abs(s.lateralAccel));}corners.push({mph,yaw:s.yaw,lateralAccel:maxLat,steeringLimit:steeringLimit(mph*.44704,1.08,DEFAULT_VEHICLE_CONFIG),velocity:s.speed});}
const result={terminal,braking,corners};console.log(JSON.stringify(result,null,2));fs.writeFileSync('V5_BENCHMARK.json',JSON.stringify(result,null,2));
