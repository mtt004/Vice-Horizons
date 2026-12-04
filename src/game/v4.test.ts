import test from 'node:test';
import assert from 'node:assert/strict';
import { getVehicleCollision, orientedBoxesOverlap, pointInsideCollider, type ColliderBox } from './collisions';
import { createInitialVehicleState, stepVehiclePhysics } from './vehiclePhysics';
import { WeatherSystem, roadSurfaceFriction, surfaceFromEnvironment } from './weatherSystem';
import { validateWorldIntegrity } from './worldValidator';
import { turnPathsConflict, TrafficRules } from './trafficRules';
import { getRoadNetwork } from './roadNetwork';
import { lanePoint, makeTurnPath, outgoingLanes, sampleTurnPath, type LaneRef, type TurnPath } from './laneGraph';

const NO_KEYS={throttle:false,brake:false,left:false,right:false,handbrake:false};

test('Rectangular building collision does not extend into nearby lane like diagonal circles',()=>{
  const building:ColliderBox={x:6,z:0,yaw:0,halfWidth:3,halfDepth:5,minY:-2,maxY:12};
  assert.equal(getVehicleCollision(0,0,0,0.96,2.18,building),null);
  assert.equal(pointInsideCollider(0,0,building),false);
  const contact=getVehicleCollision(2.8,0,0,0.96,2.18,building);
  assert.ok(contact && contact.nx<0 && contact.depth>0);
  assert.equal(getVehicleCollision(2.8,0,0,0.96,2.18,building)?.nz,0);
});

test('Rotated building OBB respects actual walls and not circular corners',()=>{
  const b:ColliderBox={x:0,z:0,yaw:Math.PI/4,halfWidth:3,halfDepth:8};
  const corner=[(b.halfWidth+1)*Math.cos(b.yaw)+(b.halfDepth+1)*Math.sin(b.yaw),
    -(b.halfWidth+1)*Math.sin(b.yaw)+(b.halfDepth+1)*Math.cos(b.yaw)];
  assert.equal(pointInsideCollider(corner[0],corner[1],b),false);
  assert.equal(orientedBoxesOverlap(0,0,0,1,1,b)?.depth!>0,true);
  assert.equal(getVehicleCollision(18,18,0,1,2,b),null);
});

test('Player remains unimpeded by a building physically outside the road',()=>{
  const s=createInitialVehicleState();s.yaw=0;s.speed=12;
  const b:ColliderBox={x:s.x+7,z:s.z-8,yaw:0,halfWidth:4,halfDepth:10,minY:s.y-2,maxY:s.y+15};
  // Even as the building is parallel to the road and close to the car, the actual
  // footprint must not brake the vehicle because a large diagonal bounding circle overlaps.
  stepVehiclePhysics(s,NO_KEYS,1/120,[b]);
  assert.ok(s.speed>11.5,`Unexpected invisible collision braking: ${s.speed}`);
});

test('Braking depends on wet-road traction, not a fake HUD speed reduction',()=>{
  const dry={rain:0,wetness:0,cloud:0,label:'Sunny'};
  const wet={rain:0.9,wetness:1,cloud:0.8,label:'Heavy rain'};
  const drive=(weather:typeof dry)=>{
    const s=createInitialVehicleState();s.yaw=0;s.speed=27.78;s.surface=weather.wetness?'wet asphalt':'dry asphalt';
    const x=s.x,z=s.z;
    // S brakes THEN reverses; measure the first completed stop rather than
    // sampling after holding reverse for six seconds.
    let stopped=false;
    for(let i=0;i<750;i++) {
      stepVehiclePhysics(s,{...NO_KEYS,brake:true},1/120,[],undefined,weather);
      if(s.speed<0.2){stopped=true;break;}
    }
    return {distance:Math.hypot(s.x-x,s.z-z),stopped};
  };
  const a=drive(dry),b=drive(wet);
  assert.ok(a.stopped&&b.stopped,`Expected cars to stop, got ${JSON.stringify([a,b])}`);
  assert.ok(b.distance>a.distance*1.18,`Wet roads should extend braking: dry=${a.distance} wet=${b.distance}`);
  assert.ok(roadSurfaceFriction('wet asphalt',1)<roadSurfaceFriction('dry asphalt',0));
  assert.equal(surfaceFromEnvironment(false,false,0.8,20,'forest'),'mud');
});

test('Weather transitions into showers, retains wetness and supports manual modes',()=>{
  const w=new WeatherSystem();
  for(let i=0;i<2200;i++)w.update(0.1);
  assert.ok(w.current.rain>0.1,'Auto weather should produce at least one shower');
  assert.ok(w.current.wetness>0.1);
  w.setMode('dry');for(let i=0;i<400;i++)w.update(0.1);
  assert.ok(w.current.rain<0.1,'Forced dry weather should stop rain');
  assert.ok(w.current.wetness>0,'Wet roads should take time to dry');
  w.setMode('rain');for(let i=0;i<200;i++)w.update(0.1);
  assert.ok(w.current.rain>0.8);
});

test('Junction turn reservations block crossing paths and admit nonconflicting paths',()=>{
  const net=getRoadNetwork(),rules=new TrafficRules(net);
  const a=net.edges.findIndex(e=>outgoingLanes(net,{edgeIndex:net.edges.indexOf(e),dir:1,lane:0}).length>1);
  assert.ok(a>=0);
  const ref:LaneRef={edgeIndex:a,dir:1,lane:0};
  const to=outgoingLanes(net,ref)[0];
  const path=makeTurnPath(net,ref,to);
  // Not in a signal-red phase. A path may be forbidden by lights but should be allowed at some time.
  const open=[0,10,25,30,40,50,65].find(t=>rules.signal(path.nodeId,ref,t)==='green' || rules.signal(path.nodeId,ref,t)==='priority');
  assert.notEqual(open,undefined);
  const middle=sampleTurnPath(path,0.5);
  assert.equal(rules.canEnterTurn(path,7,open!,{x:middle.x,z:middle.z}),false,
    'A player occupying a turn must prevent an AI from entering it');
  assert.equal(rules.reserveTurn(path,7,open!),true);
  assert.equal(rules.canEnterTurn(path,8,open!),false);
  rules.release(path.nodeId,7);
  assert.equal(rules.reserveTurn(path,8,open!),true);
  rules.releaseAll(8);
});

test('Path conflict classifier distinguishes separated and crossing intersection trajectories',()=>{
  const point=(x:number,z:number)=>({x,y:0,z,tx:1,tz:0});
  const path=(a:number,b:number): TurnPath=>({nodeId:'a',from:{edgeIndex:0,dir:1,lane:0},to:{edgeIndex:1,dir:1,lane:0},
    length:20,points:[[point(-10,a),point(-4,a),point(4,b),point(10,b)]]});
  assert.equal(turnPathsConflict(path(0,0),path(10,10)),false);
  assert.equal(turnPathsConflict(path(0,10),path(10,0)),true);
});

test('Full map checks runtime footprint clearance, not just visual building placement',()=>{
  const result=validateWorldIntegrity({fullScan:true});
  assert.equal(result.chunksChecked,400);
  assert.equal(result.colliderRoadViolations,0,`Collider-road overlap detected: ${result.colliderRoadViolations}`);
});
