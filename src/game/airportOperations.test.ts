import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { AirportOperations, type AirportOperationsData, type AirportAircraftAtStand } from './airportOperations';
import type { AirportPassengerPaths } from './airportCrowd';
import type { AirportPoint } from './airportNavigation';
import { getVehicleCollision, type WorldCollider } from './collisions';
import { AIRPORT_V27_YAW, airportToWorld } from './airportV27Placement';

const read = <T>(file: string) => JSON.parse(readFileSync('public/airport-v27/' + file, 'utf8')) as T;
const data = read<AirportOperationsData>('airport/metadata.json');
const paths = read<AirportPassengerPaths>('navigation/passenger_paths.json');
const plane: AirportAircraftAtStand = {id:'a320',stand:'A3',position:[-3.2,0,-130.7],
  door:[-1.56,3.25,-117],cargoDoor:[-2.15,1.65,-123.2],hold:[-2.8,1.65,-123.2],
  parked:true,passengerDoorOpen:true,cargoDoorOpen:true};

function tick(ops: AirportOperations, duration: number, feet: AirportPoint|null) {
  for (let t=0;t<duration;t+=.05) ops.update(.05,feet,0,[plane]);
}

test('airport entrance, layered walking navigation and clearance use the supplied bounds',()=>{
  const ops=new AirportOperations(data,paths,{suitcase:false});
  assert.ok(Math.abs(ops.navigation.floorHeight(-.5,71,.12)!-.12)<.03);
  assert.equal(ops.interact([0,.12,31.25])?.kind,'notice');
  assert.equal(ops.clearance.security,false);
  assert.equal(ops.boardAt(plane.door),undefined);
  assert.equal(ops.interact(data.passengerV5.checkIn)?.kind,'notice');
  assert.equal(ops.clearance.checkedIn,true);
  const start=[0,.12,31.25] as const, detector=[0,.12,26.2] as const, exit=[0,.12,23.3] as const;
  ops.interact(start);
  tick(ops,1,start);
  assert.equal(ops.lanes.find(l=>l.id==='security2')!.entryOpen,1);
  tick(ops,4,detector);
  assert.equal(ops.lanes.find(l=>l.id==='security2')!.exitOpen,1);
  tick(ops,1,exit);
  assert.equal(ops.clearance.security,true);
  const passportStart=[10,.12,14.5] as const;
  ops.interact(passportStart);
  tick(ops,1,passportStart);
  tick(ops,5,[10,.12,10.3]);
  tick(ops,1,[10,.12,7.95]);
  assert.equal(ops.clearance.passport,true);
  const gate=data.passengerV5.checkpoints.find(g=>g.id==='boarding_A3')!;
  ops.interact(gate.position);
  tick(ops,gate.waitSeconds+1,gate.position);
  assert.equal(ops.clearance.boarded,true);
  const bridgeCentre: AirportPoint = [plane.door[0] + 1.7, plane.door[1], plane.door[2] + .55];
  assert.equal(ops.prompt(bridgeCentre),'E · Enter aircraft cabin');
  assert.equal(ops.interact(bridgeCentre)?.kind,'board');
  assert.equal(ops.bag.state,'ground');
});

test('optional suitcase retains its identifier through weighing, loading and reclaim',()=>{
  const ops=new AirportOperations(data,paths);
  const id=ops.bag.id;
  ops.interact(ops.bag.position);
  ops.interact(data.passengerV5.checkIn);
  assert.equal(ops.bag.state,'carried');
  ops.bagAction(data.passengerV5.checkIn,0);
  assert.equal(ops.bag.state,'outbound');
  tick(ops,350,null);
  assert.equal(ops.bag.state,'loaded');
  assert.equal(ops.bag.owner,plane.id);
  ops.interact(plane.cargoDoor);
  tick(ops,350,null);
  assert.equal(ops.bag.state,'carousel');
  assert.equal(ops.bag.id,id);
});

test('airport first-load mesh packs exclude surrounding terrain and have bounded tile size',()=>{
  const tiles=read<{file:string;nodes:number}[]>('render/tiles.json');
  assert.equal(tiles.reduce((sum,tile)=>sum+tile.nodes,0),690);
  assert.ok(tiles.length>12);
  for (const tile of tiles) {
    assert.ok(tile.nodes<=45);
    assert.ok(statSync('public/airport-v27/render/'+tile.file).size < 3*1024*1024);
  }
});

test('security and passport gates expose the same visible swing and collision state', () => {
  const ops=new AirportOperations(data, paths, {suitcase:false});
  function check(id: string, player: AirportPoint) {
    const lane=ops.lanes.find(value=>value.id===id)!;
    const idPrefix=id+' entry 0 ';
    const before=ops.visuals().find(value=>value.id===idPrefix+'checkpoint15_swing')!;
    assert.equal(before.yaw,0);
    assert.ok(ops.visuals().some(value=>value.id===id+' entry signal' && value.asset==='gate_red'));
    assert.ok(ops.blocksDynamic(lane.x,lane.entry,.12));
    ops.interact(player);
    tick(ops,1,player);
    const after=ops.visuals().find(value=>value.id===before.id)!;
    assert.ok(after.yaw>1.5);
    assert.ok(ops.visuals().some(value=>value.id===id+' entry signal' && value.asset==='gate_green'));
    assert.equal(ops.blocksDynamic(lane.x,lane.entry,.12),false);
  }
  ops.interact(data.passengerV5.checkIn);
  check('security2',[0,.12,31.4]);
  tick(ops,4,[0,.12,26.1]);
  tick(ops,1,[0,.12,23.3]);
  assert.equal(ops.clearance.security,true);
  check('passport4',[10,.12,14.5]);
});

test('airport parking arms open and physically clear the lane for approaching vehicles at both garages', () => {
  const ops = new AirportOperations(data,paths,{suitcase:false});
  const beam = (id: string) => ops.visuals().find(o => o.id === id)!;
  const worldCollides = (x: number, z: number) => {
    const p = airportToWorld(x,.12,z);
    const out: WorldCollider[] = [];
    ops.appendDynamicWorldColliders(p.x,p.z,out);
    return out.some(c => getVehicleCollision(p.x,p.z,AIRPORT_V27_YAW,.96,2.36,c));
  };

  for (const [id,x,approach] of [['parking_-314',-312,1],['parking_306',308,-1]] as const) {
    assert.equal(beam(id).yaw,0);
    assert.equal(ops.blocksDynamic(x,241,.12),true);
    assert.equal(worldCollides(x,241),true);

    const yaw = approach === 1 ? 0 : Math.PI;
    const policeAt = (distance: number, y = .12) => ({
      position: [x,y,241+approach*distance] as const, yaw, speed: 36, emergency: true,
    });
    ops.update(.05,null,0,[plane],[policeAt(42,3.5),{...policeAt(42),yaw:yaw+Math.PI}]);
    assert.equal(beam(id).yaw,0);

    // The arm has swung clear before the fastest patrol vehicle reaches the crossing.
    const playerInside: AirportPoint = [0,.12,48];
    for (let t=0;t<.6;t+=.05) ops.update(.05,playerInside,0,[plane],[policeAt(42-36*t)]);
    assert.equal(beam(id).yaw,Math.PI/2);
    assert.equal(ops.blocksDynamic(x,241,.12),false);
    assert.equal(worldCollides(x,241),false);
    assert.equal(ops.blocksDynamic(x-2,238,.12),true);
    assert.equal(ops.clearance.security,false);
    assert.equal(ops.lanes.find(l=>l.id==='security2')!.entryOpen,0);

    const civilian = {position:[x,.12,244] as const,yaw:0,speed:4};
    for (let t=0;t<2;t+=.05) ops.update(.05,null,0,[],[civilian]);
    assert.equal(beam(id).yaw,Math.PI/2);
    tick(ops,2.1,null);
    assert.equal(beam(id).yaw,0);
    assert.equal(worldCollides(x,241),true);
  }
});

test('a pursuing officer can trigger an automatic terminal entrance without changing passenger clearance', () => {
  const ops = new AirportOperations(data, paths, { suitcase: false });
  const stop: AirportPoint = [0, .12, 78];
  const leaf = () => ops.visuals().find(object => object.id === 'entrance_0_1')!;
  const closed = leaf().position[0];
  assert.equal(ops.blocksDynamic(0,76,.12), true);
  for (let i = 0; i < 15; i++) ops.update(.05, null, 0, [plane], [], [stop]);
  assert.ok(leaf().position[0] > closed + 1.5);
  assert.equal(ops.blocksDynamic(0,76,.12), false);
  assert.equal(ops.lanes.find(lane => lane.id === 'security2')?.entryOpen, 0);
  assert.equal(ops.clearance.checkedIn, false);
  tick(ops, .7, null);
  assert.equal(ops.blocksDynamic(0,76,.12), true);
});
