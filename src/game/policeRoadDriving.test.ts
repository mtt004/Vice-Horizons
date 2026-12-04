import test from 'node:test';
import assert from 'node:assert/strict';
import { Group } from 'three';
import { getVehicleCollision, type ColliderBox } from './collisions';
import { lanePoint, makeTurnPath, outgoingLanes, sampleTurnPath, startNode, type LaneRef, type TurnPath } from './laneGraph';
import { POLICE_SPECS } from './policeModels';
import { policeTurnSpeed } from './policeRoadDriving';
import { PoliceSystem } from './policeSystem';
import { getRoadNetwork } from './roadNetwork';
import { TrafficRules, type RoadVehicle } from './trafficRules';
import { createInitialVehicleState } from './vehiclePhysics';

function followThroughTraffic(dir: 1 | -1, layout: 'motorway' | 'arterial', other: 'none' | 'opposing' | 'outside' | 'above') {
  const net = getRoadNetwork();
  const id = layout === 'motorway' ? 'hwy-south-west-to-center-part-1' : 'art-airport-south';
  const edgeIndex = net.edges.findIndex(edge => edge.def.id === id);
  assert.ok(edgeIndex >= 0);
  const lane = { edgeIndex, dir, lane: 0 };
  const start = 45 + (dir === -1 ? 390 : 0);
  const pose = (offset: number, ref: LaneRef = lane) => {
    const { x, y, z, tx, tz } = lanePoint(net, ref, start + offset * dir);
    return { x, y: y - .8, z, yaw: Math.atan2(-tx, -tz) };
  };
  const police = new PoliceSystem();
  const spec = POLICE_SPECS.interceptor;
  const unit = { ...pose(0), id: -1, kind: 'interceptor', lane, s: start, laneBias: 0, speed: 19,
    turn: null, plannedTurn: null, turnMetres: 0, searchIndex: null,
    model: { root: new Group(), update() {}, setDoor() {}, dispose() {} } };
  Object.assign(police, { units: [unit], nextDispatch: Infinity });
  const suspect = createInitialVehicleState();
  const speed = layout === 'motorway' ? 25 : 14;
  Object.assign(suspect, pose(65), { speed, speedKmh: speed * 3.6, onRoad: true });
  police.reportVehicleTheft(suspect);
  let passed = false, peak = 0, widest = 0, contacts = 0;
  try {
    for (let frame = 0; frame < (layout === 'motorway' ? 600 : 468); frame++) {
      const t = frame / 60;
      const traffic: RoadVehicle[] = [{ ...pose(27 + 6 * t), width: 2.2, length: 4.9, speed: 6 }];
      if (other === 'opposing') {
        traffic.push({ ...pose(134 - 17 * t, { ...lane, dir: -dir as 1 | -1 }), width: 2.2, length: 4.9, speed: 17 });
      }
      if (other === 'outside' || other === 'above') {
        const adjacent = pose(23 + 9 * t, { ...lane, lane: 1 });
        traffic.push({ ...adjacent, y: adjacent.y + (other === 'above' ? 7 : 0), width: 2.2, length: 4.9, speed: 9 });
      }
      const colliders = traffic.map((car): ColliderBox => ({ ...car, kind: 'civilian', halfWidth: car.width * .5,
        halfDepth: car.length * .5, minY: car.y, maxY: car.y + 1.8 }));
      Object.assign(suspect, pose(65 + speed * t));
      police.update(1 / 60, suspect, colliders, 0, traffic);
      passed ||= (unit.s - start) * dir > 32 + 6 * t;
      peak = Math.max(peak, unit.speed);
      widest = Math.max(widest, Math.abs(unit.laneBias));
      if (colliders.some(c => Math.abs((c.minY ?? 0) - unit.y) < 2.4 &&
        getVehicleCollision(unit.x, unit.z, unit.yaw, spec.width / 2, spec.length / 2, c))) contacts++;
      const centre = net.sampleAt(net.edges[edgeIndex], unit.s);
      assert.ok(Math.hypot(unit.x - centre.x, unit.z - centre.z) < net.edges[edgeIndex].def.width * .5, 'left carriageway');
    }
    return { passed, peak, widest, contacts, speed: unit.speed, phase: police.wanted.status().phase };
  } finally { police.dispose(); }
}

test('motorway pursuit uses the open same-direction lane in both directions and keeps the suspect in sight', () => {
  for (const dir of [1, -1] as const) {
    const result = followThroughTraffic(dir, 'motorway', 'none');
    assert.ok(result.passed && result.widest > 3);
    assert.equal(result.contacts, 0);
    assert.equal(result.phase, 'pursuit');
    assert.ok(result.speed * 3.6 > 90 && result.speed * 3.6 < 115);
  }
});

test('cruiser queues with two occupied motorway lanes and ignores traffic seven metres above the pass', () => {
  const occupied = followThroughTraffic(1, 'motorway', 'outside');
  assert.equal(occupied.widest, 0);
  assert.equal(occupied.contacts, 0);
  assert.equal(occupied.passed, false);
  const clear = followThroughTraffic(1, 'motorway', 'above');
  assert.ok(clear.passed && clear.widest > 3);
  assert.equal(clear.contacts, 0);
});

test('cruiser can pass on a two-lane arterial and waits when oncoming traffic is on the same grade', () => {
  const clear = followThroughTraffic(1, 'arterial', 'none');
  assert.ok(clear.passed && clear.widest > 4);
  assert.equal(clear.contacts, 0);
  const occupied = followThroughTraffic(1, 'arterial', 'opposing');
  assert.equal(occupied.widest, 0);
  assert.equal(occupied.contacts, 0);
  assert.equal(occupied.passed, false);
});

test('police connector speed distinguishes a motorway continuation from a tight curve', () => {
  const net = getRoadNetwork();
  const edgeIndex = net.edges.findIndex(edge => edge.def.id === 'hwy-south-west-to-center');
  const from = { edgeIndex, dir: 1 as const, lane: 0 };
  const continuation = outgoingLanes(net, from)
    .find(ref => net.edges[ref.edgeIndex].def.id === 'hwy-south-west-to-center-part-1');
  assert.ok(continuation);
  assert.ok(policeTurnSpeed(makeTurnPath(net, from, continuation), 0) > 30);
  const tight = [{ x: 0, y: 0, z: 5, tx: 0, tz: -1 }, { x: 0, y: 0, z: 2, tx: 0, tz: -1 },
    { x: 2, y: 0, z: 0, tx: 1, tz: 0 }, { x: 5, y: 0, z: 0, tx: 1, tz: 0 }] as const;
  const turn = { from, to: continuation, length: 8, nodeId: 'fixture', points: [tight] };
  const dry = policeTurnSpeed(turn, 0);
  assert.ok(dry < 9);
  assert.ok(policeTurnSpeed(turn, .8) < dry);
});

test('a cruiser backs out of a blocked connector, releases it, and selects another exit', () => {
  const net = getRoadNetwork();
  const rules = new TrafficRules(net);
  const police = new PoliceSystem(rules);
  const edgeIndex = net.edges.findIndex(edge => edge.def.id === 'airport-v27-road-R11-R12-to-R12');
  const lane: LaneRef = { edgeIndex, dir: -1, lane: 0 };
  const exit = outgoingLanes(net, lane).find(ref => net.edges[ref.edgeIndex].def.id === 'airport-v27-road-R3-R11-to-R11');
  assert.ok(exit);
  const turn = makeTurnPath(net, lane, exit);
  const start = sampleTurnPath(turn, 13 / turn.length);
  const blocker = sampleTurnPath(turn, 21 / turn.length);
  const wall = { x: blocker.x, z: blocker.z, radius: 1.2, minY: blocker.y - .9, maxY: blocker.y + 1.8 };
  const destination = lanePoint(net, exit, net.edges[exit.edgeIndex].totalLength - 50);
  const suspect = createInitialVehicleState(destination.x, destination.z, Math.atan2(-destination.tx, -destination.tz));
  Object.assign(suspect, { y: destination.y - .8, onRoad: true, speed: 16, speedKmh: 57.6 });
  const unit = { ...start, y: start.y - .8, yaw: Math.atan2(-start.tx, -start.tz), s: 18,
    lane, id: -1, kind: 'patrol', speed: 8, laneBias: 0, turn: turn as TurnPath | null, turnMetres: 13,
    plannedTurn: null as TurnPath | null, searchIndex: null,
    model: { root: new Group(), update() {}, setDoor() {}, dispose() {} } };
  Object.assign(police, { units: [unit], nextDispatch: Infinity });
  try {
    police.reportVehicleTheft(suspect);
    assert.ok(rules.reserveTurn(turn, unit.id, 0, suspect, true));
    let reservedAfterRetreat = true;
    let alternate = false;
    for (let frame = 0; frame < 690; frame++) {
      police.update(1 / 60, suspect, [wall], 0);
      if (!unit.turn) reservedAfterRetreat &&= !rules.canEnterTurn(turn, -20, frame / 60, suspect, true);
      const selected = unit.turn ?? unit.plannedTurn;
      alternate ||= !!selected && selected.to.edgeIndex !== exit.edgeIndex;
    }
    assert.equal(reservedAfterRetreat, false);
    assert.ok(alternate, 'Cruiser never selected an alternate after leaving the blocked turn');
  } finally { police.dispose(); }
});

test('an intercept routes to the legal direction of the nominated Porto lane', () => {
  const net = getRoadNetwork();
  const laneFor = (id: string, dir: 1 | -1): LaneRef => ({
    edgeIndex: net.edges.findIndex(edge => edge.def.id === id), dir, lane: 0,
  });
  const from = laneFor('porto-road-87', -1);
  const target = laneFor('porto-road-0', 1);
  const s = net.edges[target.edgeIndex].totalLength / 2;
  const point = lanePoint(net, target, s);
  const suspect = createInitialVehicleState(point.x, point.z, Math.atan2(-point.tx, -point.tz));
  Object.assign(suspect, { y: point.y - .8, onRoad: true, speed: 14, speedKmh: 50.4 });
  const police = new PoliceSystem();
  try {
    police.reportVehicleTheft(suspect);
    Object.assign(police, { roadPlansLeft: 2, roadLeadUntil: 8, predicted: {
      intercept: { ...target, s, nodeId: startNode(net.edges[target.edgeIndex], target.dir), arrivalSeconds: 4 },
    } });
    const choose = police as unknown as { nextLane(unit: { lane: LaneRef; kind: string }, responding: boolean): LaneRef | null };
    assert.deepEqual(choose.nextLane({ lane: from, kind: 'interceptor' }, true), laneFor('porto-road-1', 1));
  } finally { police.dispose(); }
});

test('a chasing cruiser passes a stationary police vehicle in its lane', () => {
  const net = getRoadNetwork();
  const lane: LaneRef = { edgeIndex: net.edges.findIndex(edge => edge.def.id === 'hwy-south-west-to-center-part-1'),
    dir: 1, lane: 0 };
  const pose = (s: number) => {
    const point = lanePoint(net, lane, s);
    return { ...point, y: point.y - .8, yaw: Math.atan2(-point.tx, -point.tz) };
  };
  const model = () => ({ root: new Group(), update() {}, setDoor() {}, dispose() {} });
  const unit = { ...pose(45), id: -1, kind: 'interceptor', lane, s: 45, laneBias: 0, speed: 18,
    turn: null, plannedTurn: null, turnMetres: 0, searchIndex: null, model: model() };
  const parked = { ...unit, ...pose(75), id: -2, s: 75, speed: 0, model: model(),
    containUntil: Infinity, containSpeed: 0 };
  const suspect = createInitialVehicleState();
  Object.assign(suspect, pose(111), { onRoad: true, speed: 18, speedKmh: 64.8 });
  const police = new PoliceSystem();
  Object.assign(police, { units: [unit, parked], nextDispatch: Infinity });
  police.reportVehicleTheft(suspect);
  const { width, length } = POLICE_SPECS.interceptor;
  let widest = 0;
  try {
    for (let frame = 0; frame < 390; frame++) {
      Object.assign(suspect, pose(111 + frame / 60 * 11));
      police.update(1 / 60, suspect, [], 0);
      widest = Math.max(widest, Math.abs(unit.laneBias));
      assert.equal(getVehicleCollision(unit.x, unit.z, unit.yaw, width / 2, length / 2,
        { x: parked.x, z: parked.z, yaw: parked.yaw, halfWidth: width / 2, halfDepth: length / 2 }), null);
    }
    assert.ok(unit.s > parked.s + 20 && widest > 3);
  } finally { police.dispose(); }
});

test('a 10 FPS pursuit and the player physics advance the same amount of game time', () => {
  const police = new PoliceSystem();
  const suspect = createInitialVehicleState();
  Object.assign(police, { nextDispatch: Infinity });
  const ticks: number[] = [];
  const integrate = police.update.bind(police);
  police.update = (dt, ...args) => {
    ticks.push(dt);
    return integrate(dt, ...args);
  };
  try {
    police.updateFrame(.1, suspect, [], 0);
    assert.deepEqual(ticks, [.05, .05]);
    ticks.length = 0;
    police.updateFrame(1.7, suspect, [], 0);
    assert.deepEqual(ticks, [.05, .05], 'a long pause still obeys the shared catch-up limit');
  } finally { police.dispose(); }
});
