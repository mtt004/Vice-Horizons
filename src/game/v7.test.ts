import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialVehicleState, stepVehiclePhysics, DEFAULT_VEHICLE_CONFIG } from './vehiclePhysics';
import { MAIN_ISLAND_POLYGON, getCityDistrictAt, kmToWorld } from './worldData';
import { getSignedIslandDistance } from './terrainBase';
const weather={rain:0,wetness:0,cloud:0,label:'Dry'};
const noInput={throttle:false,brake:false,left:false,right:false,handbrake:false};
test('v7 has actual stability assistance telemetry on each car',()=>{
 const s=createInitialVehicleState();
 assert.ok('stabilityActive' in s,'ESC intervention must be observable');
 assert.ok('tractionControlActive' in s,'TCS intervention must be observable');
 assert.ok('absActive' in s,'ABS intervention must be observable');
});
test('v7 controller reduces high sideslip without overriding keyboard steering',()=>{
 const on=createInitialVehicleState(); const off=createInitialVehicleState();
 for(const s of [on,off]) {s.speed=22;s.lateralSpeed=7;s.yawRate=0.7;}
 const offCfg={...DEFAULT_VEHICLE_CONFIG, stabilityEnabled:false};
 for(let i=0;i<90;i++){
   stepVehiclePhysics(on,noInput,1/120,[],DEFAULT_VEHICLE_CONFIG,weather);
   stepVehiclePhysics(off,noInput,1/120,[],offCfg,weather);
 }
 assert.ok(Math.abs(on.lateralSpeed)<Math.abs(off.lateralSpeed),'ESC should reduce uncontrolled sideways travel');
 assert.ok(Number.isFinite(on.yaw)&&Number.isFinite(on.speed));
});
test('v7 coastline is a traced high-detail boundary, not a sparse polygon',()=>{
 assert.ok(MAIN_ISLAND_POLYGON.length>=300,`Only ${MAIN_ISLAND_POLYGON.length} boundary vertices`);
});
test('v7 imported coast keeps narrow land and water test points',()=>{
 for(const [xkm,ykm,land] of [[9.9,17.8,true],[9.0,1.7,false],[7.3,3.4,false],[6.8,6.9,true],[17.9,12.6,false]] as const){
  const d=getSignedIslandDistance((xkm-10)*1000,(10-ykm)*1000);
  assert.equal(d>0,land,`Unexpected coast at ${xkm},${ykm}: ${d}`);
 }
});

test('regional settlements are delimited by geographic plots instead of circles',()=>{
 for(const [x,y] of [[5.3,12.2],[10.0,12.3],[14.2,12.1],[8.2,10.2],[16.3,15.3]] as const){
  assert.ok(getCityDistrictAt(...kmToWorld(x,y)),`Missing mapped town ${x},${y}`);
 }
});
test('stability inputs expose TCS and ABS activation under low grip',()=>{
 const mud={rain:0.9,wetness:1,cloud:0.8,label:'Rain'};
 const s=createInitialVehicleState();s.onRoad=false;s.surface='mud';s.speed=15;
 stepVehiclePhysics(s,{...noInput,throttle:true},1/120,[],DEFAULT_VEHICLE_CONFIG,mud);
 assert.equal(s.tractionControlActive,true,'traction control should cap requested acceleration on mud');
 stepVehiclePhysics(s,{...noInput,brake:true},1/120,[],DEFAULT_VEHICLE_CONFIG,mud);
 assert.equal(s.absActive,true,'ABS should cap requested brake effort on mud');
});
