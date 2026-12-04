import test from 'node:test';
import assert from 'node:assert/strict';
import { getVehicleCollision, type ColliderBox } from './collisions';
import { steeringLimit } from './vehicleDynamics';
import { createInitialVehicleState, DEFAULT_VEHICLE_CONFIG,
  stepVehiclePhysics, VEHICLE_HANDLING_CONFIGS } from './vehiclePhysics';
const input={throttle:false,brake:false,left:false,right:false,handbrake:false};
const dry={rain:0,wetness:0,cloud:0,label:'Dry'};

test('Passing traffic uses correct rotated vehicle silhouette instead of broad circles',()=>{
  const passing:ColliderBox={x:3.15,z:0,yaw:0,halfWidth:0.95,halfDepth:2.2};
  assert.equal(getVehicleCollision(0,0,0,0.96,2.18,passing),null,
    'A car in the neighbouring lane must not contact the player');
  const contact=getVehicleCollision(1.7,0,0,0.96,2.18,passing);
  assert.ok(contact&&contact.depth>0,'An actual physical overlap must still collide');
  const crosswise:ColliderBox={x:0,z:-2.8,yaw:Math.PI/2,halfWidth:0.95,halfDepth:2.2};
  assert.ok(getVehicleCollision(0,0,0,0.96,2.18,crosswise),
    'Perpendicular traffic cannot pass through the car');
});

test('Steering no longer pre-rejects attainable 50 mph corners',()=>{
  const cfg=DEFAULT_VEHICLE_CONFIG;
  assert.ok(steeringLimit(50*0.44704,1.08,cfg)>0.15);
  for(const [left,right,sign] of [[true,false,1],[false,true,-1]] as const) {
    const c=createInitialVehicleState(); c.speed=50*0.44704;c.yaw=0;
    for(let i=0;i<180;i++)stepVehiclePhysics(c,{...input,left,right},1/120,[],cfg,dry);
    assert.ok(c.yaw*sign>0.55,`Expected responsive ${left?'left':'right'} turn, yaw ${c.yaw}`);
    assert.ok(Number.isFinite(c.lateralSpeed));
    assert.ok(Math.abs(c.lateralSpeed)<16);
  }
});

test('Sport GT accelerates strongly, brakes promptly and has a genuine 200+ km/h road speed',()=>{
  const c=createInitialVehicleState();const x=c.x,z=c.z;
  let t100=-1,t200=-1;
  for(let i=0;i<6000;i++) {
    stepVehiclePhysics(c,{...input,throttle:true},1/120,[],DEFAULT_VEHICLE_CONFIG,dry);
    // Constant dry, level test-bed. Do not let island biome/terrain change the
    // powertrain benchmark, which is a separate integration concern.
    c.x=x;c.z=z;c.y=createInitialVehicleState().y;
    c.onRoad=true;c.surface='dry asphalt';c.inWater=false;c.pitch=0;
    if(t100<0 && c.speed*3.6>100)t100=i/120;
    if(t200<0 && c.speed*3.6>200)t200=i/120;
  }
  assert.ok(t100>3.8 && t100<7.5,`0–100 ${t100}s`);
  assert.ok(t200>10 && t200<35,`200 km/h ${t200}s`);
  assert.ok(c.speed*3.6>208,`Terminal speed ${c.speed*3.6} km/h`);
  assert.ok(c.gear>=5&&c.gear<=6);
  const b=createInitialVehicleState();b.speed=100/3.6;
  const originX=b.x,originZ=b.z,originY=b.y;
  let dist=0;
  for(let i=0;i<550&&b.speed>0.1;i++) {
    const prior=b.speed;
    stepVehiclePhysics(b,{...input,brake:true},1/120,[],DEFAULT_VEHICLE_CONFIG,dry);
    dist+=(prior+b.speed)*0.5/120;
    // Hold a level, dry asphalt test bed instead of letting the benchmark
    // follow new hills or the coast in the changing map reconstruction.
    b.x=originX;b.z=originZ;b.y=originY;b.pitch=0;b.onRoad=true;b.inWater=false;b.surface='dry asphalt';
  }
  assert.ok(dist>29 && dist<43,`Dry 100–0 braking ${dist.toFixed(1)} m`);
});

test('All three driving profiles preserve correct input direction after dynamics tuning',()=>{
  for(const cfg of Object.values(VEHICLE_HANDLING_CONFIGS)) {
    for(const [left,right,sign] of [[true,false,1],[false,true,-1]] as const) {
      const c=createInitialVehicleState();c.yaw=0;c.speed=12;
      for(let i=0;i<90;i++)stepVehiclePhysics(c,{...input,left,right},1/120,[],cfg,dry);
      assert.ok(c.yaw*sign>0.04,`Wrong steering direction in profile ${cfg.gripMultiplier}`);
    }
  }
});

test('Each wheel has bounded independently damped suspension contact',()=>{
  const c=createInitialVehicleState();c.speed=12;
  for(let i=0;i<500;i++) {
    stepVehiclePhysics(c,{...input,throttle:true,left:i>100 && i<200},1/120);
    assert.equal(c.suspensionTravel.length,4);
    assert.ok(c.suspensionTravel.every(v=>Number.isFinite(v)&&Math.abs(v)<=0.240001));
    assert.ok(c.suspensionVelocity.every(Number.isFinite));
  }
});
