import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createAirportAircraft, createAirportParachute, resetAirportFlightBody, stepAirportAircraft,
  stepAirportParachute, toggleAirportPushback, idleAirportFlightInput, type AirportAircraftSpec } from './airportFlight';
import { advanceFixedSteps } from './fixedStep';
import { copyAircraftPose, interpolateAircraftPose, stepAbandonedAircraft } from './airportMotion';
const model = JSON.parse(readFileSync('public/airport-v27/aircraft/a320/model.json','utf8')) as AirportAircraftSpec;

test('pushback rendering interpolates distance across irregular frames and across the yaw wrap',()=>{
  const plane=createAirportAircraft(model,[0,.02,0]);
  toggleAirportPushback(plane);
  const frames=[1/100,1/48,1/30,1/80,1/60,1/72];
  let previous=copyAircraftPose(plane), remainder=0, seconds=0, previousDistance=0;
  for(let i=0;i<150;i++){
    const dt=frames[i%frames.length];
    seconds+=dt;
    remainder=advanceFixedSteps(remainder,dt,1/60,6, step=>{
      previous=copyAircraftPose(plane);
      stepAirportAircraft(plane,step,idleAirportFlightInput,{ground:()=>0});
    }).remainder;
    const pose=interpolateAircraftPose(previous,plane,remainder*60);
    const distance=-pose.p[2];
    assert.ok(Math.abs(distance-Math.max(0,seconds-1/60)*2.5)<1e-7);
    assert.ok(distance>=previousDistance);
    previousDistance=distance;
  }
  const past={...copyAircraftPose(plane),yaw:Math.PI-.05};
  const present={...past,yaw:-Math.PI+.05};
  assert.ok(Math.abs(Math.cos(interpolateAircraftPose(past,present,.5).yaw)+1)<1e-9);
});

test('ejected player inherits flight momentum and can move to either side before landing',()=>{
  const plane=createAirportAircraft(model,[0,155,-470],0,false);
  plane.grounded=false;
  plane.v=61;
  plane.vy=-1.5;
  resetAirportFlightBody(plane,[0,-1.5,61]);
  const left=createAirportParachute(plane),right=createAirportParachute(plane);
  assert.deepEqual(left.vel,[0,-1.5,61]);
  for(let i=0;i<3300;i++){
    for(const [q,turn] of [[left,-1],[right,1]] as const) stepAirportParachute(q,1/60,
      {turn:i<92?0:i<205?turn:0,forward:.6,deploy:i>=92},{ground:()=>0});
  }
  assert.equal(left.landed,true);
  assert.equal(right.landed,true);
  assert.ok(left.p[0]-right.p[0]>180,JSON.stringify({left:left.p,right:right.p}));
  assert.equal(left.p[1],0);
  assert.equal(right.p[1],0);
});

test('abandoned aircraft keeps moving after bailout and becomes a stationary terrain wreck',()=>{
  const plane=createAirportAircraft(model,[0,115,-470],0,false);
  plane.grounded=false;
  plane.gear=false;
  plane.v=62;
  plane.vy=-4;
  plane.engine=.52;
  plane.throttle=.55;
  resetAirportFlightBody(plane,[0,-4,62]);
  const crash=[...plane.p];
  let wreck=null;
  for(let i=0;i<7200&&!wreck;i++){
    wreck=stepAbandonedAircraft(plane,1/60,{ground:()=>0},-11.5);
    if(i===30) assert.ok(!wreck && plane.p[2]>crash[2]+25);
  }
  assert.ok(wreck && wreck.cause==='ground');
  assert.ok(wreck.p[2]>crash[2]+100);
  assert.equal(plane.damage,100);
  assert.equal(plane.v,0);
  assert.ok(plane.grounded && plane.brake);
});

test('an abandoned aircraft hits the waterline without falling through the island ocean',()=>{
  const plane=createAirportAircraft(model,[0,18,0],0,false);
  plane.grounded=false;
  plane.v=60;
  resetAirportFlightBody(plane,[0,-8,60]);
  let wreck=null;
  for(let i=0;i<1800&&!wreck;i++) wreck=stepAbandonedAircraft(plane,1/60,{ground:()=>-40},-11.5);
  assert.equal(wreck?.cause,'water');
  assert.ok(wreck && wreck.p[1]>-13);
});

test('a high-altitude bailout stays in freefall until the player requests the canopy', () => {
  const plane = createAirportAircraft(model, [0, 2000, -470], 0, false);
  const chute = createAirportParachute(plane);
  const environment = { ground: () => 0 };
  const input = { turn: 0, forward: 0, deploy: false };
  for (let i = 0; i < 480; i++) stepAirportParachute(chute, 1 / 60, input, environment);
  assert.equal(chute.opened, false);
  assert.ok(chute.vel[1] < -16);
  assert.ok(chute.p[1] < 1850);
  for (let i = 0; i < 130; i++) stepAirportParachute(chute, 1 / 60, { ...input, deploy: i === 0 }, environment);
  assert.equal(chute.inflate, 1);
  assert.ok(chute.vel[1] > -10);
  assert.equal(chute.landed, false);
});
