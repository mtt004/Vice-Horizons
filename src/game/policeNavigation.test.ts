import test from 'node:test';
import assert from 'node:assert/strict';
import { Group } from 'three';
import { findPursuitRoute } from './policeNavigation';
import { getVehicleCollision, pointInsideCollider, type WorldCollider } from './collisions';
import { PoliceSystem } from './policeSystem';
import { getRoadNetwork } from './roadNetwork';
import { getDriveSurfaceHeight } from './terrain';
import { lanePoint, type LaneRef } from './laneGraph';
import { createInitialVehicleState } from './vehiclePhysics';
import { makePoliceModel, type PoliceKind } from './policeModels';
import { PLAYER_SPAWN } from './worldData';
import { carLocalPosition, doorSweepClear } from './vehicleAccess';
import { canStandAt } from './walking';

const start = { x: 0, y: 0, z: 0 };
const goal = { x: 0, y: 0, z: -23 };
const wall = { x: 0, z: -11, halfWidth: 5, halfDepth: 0.3, yaw: 0, minY: 0, maxY: 3 };
const patrol = { width: 1.92, length: 4.72 };
const flat = () => ({ height: 0, onRoad: false, onBridge: false, roadName: null, roadSurface: null });

test('police patrols and officers take separate terrain paths around a wall', () => {
  for (const footprint of [undefined, patrol]) {
    const route = findPursuitRoute(start, goal, [wall], footprint, flat);
    assert.ok(route.length > 2);
    assert.deepEqual(route.at(-1), goal);
    assert.ok(route.some(point => Math.abs(point.x) > 5));
    for (let index = 0; index < route.length; index++) {
      const from = route[index - 1] ?? start;
      const to = route[index];
      const yaw = Math.atan2(from.x - to.x, from.z - to.z);
      for (let t = 0.05; t <= 1; t += 0.05) {
        const x = from.x + (to.x - from.x) * t;
        const z = from.z + (to.z - from.z) * t;
        assert.ok(!(footprint
          ? getVehicleCollision(x, z, yaw, footprint.width / 2, footprint.length / 2, wall)
          : pointInsideCollider(x, z, wall, 0.34)));
      }
    }
  }
});

test('terrain pursuit does not drive or run across open water or onto another deck', () => {
  const water = (_x: number, z: number) => ({ ...flat(), height: z < -8 && z > -15 ? -3 : 0 });
  assert.deepEqual(findPursuitRoute(start, goal, [], patrol, water), []);
  assert.deepEqual(findPursuitRoute(start, { ...goal, y: 7 }, [], undefined, flat), []);
});

function verifyOffRoadArrest(kind: PoliceKind) {
  const net = getRoadNetwork();
  const police = new PoliceSystem();
  const fixture = police as unknown as {
    units: Array<{ x: number; z: number; offRoad?: unknown; officer?: { pose: { x: number; z: number } } }>;
    nextDispatch: number;
  };
  fixture.nextDispatch = Infinity;
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    createElement: () => ({ getContext: () => ({ fillRect() {}, fillText() {} }) }),
  } });
  let model: ReturnType<typeof makePoliceModel>;
  try {
    model = makePoliceModel(kind);
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else Reflect.deleteProperty(globalThis, 'document');
  }
  let setup = false;
  try {
    for (let edgeIndex = 0; edgeIndex < net.edges.length && !setup; edgeIndex++) {
      const edge = net.edges[edgeIndex];
      if (edge.def.isBridge || edge.totalLength < 95) continue;
      const lane: LaneRef = { edgeIndex, dir: 1, lane: 0 };
      const s = edge.totalLength * 0.45;
      const point = lanePoint(net, lane, s);
      const start = { ...point, y: point.y - 0.8 };
      for (const side of [-1, 1]) {
        const offset = edge.def.width / 2 + 12;
        const x = start.x + start.tx * 32 - start.tz * offset * side;
        const z = start.z + start.tz * 32 + start.tx * offset * side;
        const ground = getDriveSurfaceHeight(x, z, start.y);
        if (ground.onRoad || ground.height < 1 || Math.abs(start.y - ground.height) > 2) continue;
        if (findPursuitRoute(start, { x, y: ground.height, z }, [], patrol).length !== 1) continue;
        const car = createInitialVehicleState(x, z, Math.atan2(-start.tx, -start.tz));
        Object.assign(car, { y: ground.height, onRoad: false });
        assert.equal(car.speedKmh, 0);
        const unit = { ...start, yaw: car.yaw, lane, s, id: -1, speed: 6, laneBias: 0, kind,
          model, turn: null, plannedTurn: null, turnMetres: 0, searchIndex: null };
        fixture.units.push(unit);
        police.group.add(model.root);
        police.reportImpact('civilian', 9, car);
        let leftLane = false;
        let openedDoor = false;
        let walked = false;
        for (let frame = 0; frame < 900 && police.wanted.status().phase !== 'detained'; frame++) {
          police.update(1 / 60, car, [], 0);
          const active = fixture.units[0];
          leftLane ||= !!active.offRoad && !getDriveSurfaceHeight(active.x, active.z).onRoad;
          for (const name of ['Police driver door', 'Police passenger door']) {
            openedDoor ||= Math.abs(model.root.getObjectByName(name)!.rotation.y) > 0.2;
          }
          if (active.officer) walked ||= Math.hypot(active.officer.pose.x - active.x, active.officer.pose.z - active.z) > 3;
        }
        assert.ok(leftLane, 'Cruiser never left the road');
        assert.ok(openedDoor, 'Neither door opened');
        assert.ok(walked, 'Officer did not walk toward the car');
        assert.equal(police.wanted.status().phase, 'detained');
        setup = true;
        break;
      }
    }
    assert.ok(setup, 'No open off-road shoulder found');
  } finally {
    if (!fixture.units.length) model.dispose();
    police.dispose();
  }
}

test('a patrol leaves an island road and its officer detains a stationary off-road driver', () => {
  verifyOffRoadArrest('patrol');
});

test('an interceptor can leave the road and detain a stationary driver on safe terrain', () => {
  verifyOffRoadArrest('interceptor');
});

test('a motorway cruiser brakes for a visible target well beyond the shoulder', () => {
  const net = getRoadNetwork();
  const edgeIndex = net.edges.findIndex(edge => edge.def.id === 'hwy-south-west-to-center-part-1');
  assert.ok(edgeIndex >= 0);
  const lane: LaneRef = { edgeIndex, dir: 1, lane: 0 };
  const s = 45;
  const start = lanePoint(net, lane, s);
  const yaw = Math.atan2(-start.tx, -start.tz);
  const x = start.x + start.tx * 52 + start.tz * 42;
  const z = start.z + start.tz * 52 - start.tx * 42;
  const ground = getDriveSurfaceHeight(x, z, start.y - .8);
  assert.equal(ground.onRoad, false);
  const player = createInitialVehicleState(x, z, yaw);
  Object.assign(player, { y: ground.height, onRoad: false });
  const unit = { ...start, y: start.y - .8, yaw, lane, s, id: -1, speed: 32, laneBias: 0,
    kind: 'patrol', turn: null, plannedTurn: null, turnMetres: 0, searchIndex: null, offRoad: undefined as unknown,
    model: { root: new Group(), update() {}, setDoor() {}, dispose() {} } };
  const police = new PoliceSystem();
  Object.assign(police, { units: [unit], nextDispatch: Infinity });
  try {
    police.reportVehicleTheft(player);
    let entrySpeed: number | undefined;
    for (let frame = 0; frame < 610; frame++) {
      police.update(1 / 60, player, [], 0);
      if (unit.offRoad) entrySpeed ??= unit.speed;
    }
    assert.ok(entrySpeed !== undefined && entrySpeed < 13, 'cruiser brakes before leaving the road');
    assert.ok(Math.hypot(unit.x - player.x, unit.z - player.z) < 12, 'cruiser crosses the terrain and closes the gap');
    assert.equal(police.wanted.status().phase, 'pursuit');
  } finally { police.dispose(); }
});

function stageForecourtOfficer() {
  const net = getRoadNetwork();
  const edgeIndex = net.edges.findIndex(edge => edge.def.id === 'airport-v27-road-R11-R12-to-R12');
  assert.ok(edgeIndex >= 0);
  const lane: LaneRef = { edgeIndex, dir: 1, lane: 0 };
  const s = 140;
  const start = lanePoint(net, lane, s);
  const yaw = Math.atan2(-start.tx, -start.tz);
  const player = { ...createInitialVehicleState(start.x, start.z, yaw), onFoot: false };
  const police = new PoliceSystem();
  const unit = { ...start, y: start.y - .8, yaw, lane, s, id: -1, speed: 0, laneBias: 0,
    kind: 'patrol', turn: null, plannedTurn: null, turnMetres: 0, searchIndex: null,
    model: { root: new Group(), update() {}, setDoor() {}, dispose() {} },
    officer: undefined as { pose: { x: number; z: number }; exitSide: -1 | 1; boardUntil?: number } | undefined };
  Object.assign(police, { units: [unit], nextDispatch: Infinity });
  const movePlayer = (distance: number, speed: number) => {
    const point = lanePoint(net, lane, s + distance);
    Object.assign(player, { ...point, y: point.y - .8, speed, speedKmh: speed * 3.6, onRoad: true });
  };
  movePlayer(12, 0);
  police.reportVehicleTheft(player);
  return { police, unit, player, movePlayer };
}

test('an officer tries the other door when a clear swing leads to a blocked foot route', () => {
  const { police, unit, player } = stageForecourtOfficer();
  const p = carLocalPosition(unit, -1.11, 0, 0);
  const wall = { x: p.x, z: p.z, yaw: unit.yaw, halfWidth: .04, halfDepth: 44,
    minY: unit.y + .24, maxY: unit.y + .38 };
  Object.assign(player, carLocalPosition(player, 3, 0, 0), { onRoad: false, onFoot: true });
  const fixture = police as unknown as {
    time: number; localPlansLeft: number;
    updateOfficer(unit: unknown, target: typeof player, dt: number, colliders: WorldCollider[], suspect: typeof player): void;
  };
  try {
    for (const side of [-1, 1] as const) {
      const stand = carLocalPosition(unit, side * 1.58, 0, -4.72 * .12);
      assert.ok(doorSweepClear(unit, side, [wall]));
      assert.notEqual(canStandAt(stand.x, stand.z, stand.y, [wall]), null);
      assert.equal(findPursuitRoute(stand, player, [wall]).length > 0, side === 1);
    }
    for (let tick = 0; tick < 90 && !unit.officer; tick++) {
      fixture.time += 1 / 60;
      fixture.localPlansLeft = 1;
      fixture.updateOfficer(unit, player, 1 / 60, [wall], player);
    }
    assert.equal(unit.officer?.exitSide, 1);
  } finally { police.dispose(); }
});

test('a deployed officer walks around the cruiser when the suspect is on the opposite side', () => {
  const { police, unit, player } = stageForecourtOfficer();
  Object.assign(player, carLocalPosition(unit, 5, 0, -4), { onRoad: true, onFoot: true });
  police.wanted.reset();
  police.reportVehicleTheft(player);
  try {
    for (let tick = 0; tick < 600 && police.wanted.status().phase !== 'detained'; tick++) {
      police.update(1 / 60, player, [], 0);
      const pose = unit.officer?.pose;
      if (pose) assert.equal(pointInsideCollider(pose.x, pose.z, {
        x: unit.x, z: unit.z, yaw: unit.yaw, halfWidth: .96, halfDepth: 2.36,
      }, .2), false, 'officer remains outside the occupied hull during the foot pursuit');
    }
    assert.equal(police.wanted.status().phase, 'detained');
  } finally { police.dispose(); }
});

test('an officer returns to the cruiser and resumes pursuing a driver who pulls away', () => {
  const { police, unit, player, movePlayer } = stageForecourtOfficer();
  try {
    const s = unit.s;
    for (let tick = 0; tick < 150; tick++) {
      police.update(1 / 60, player, [], 0);
      const officer = unit.officer;
      if (officer && Math.hypot(officer.pose.x - unit.x, officer.pose.z - unit.z) > 3.5) break;
    }
    assert.ok(unit.officer && Math.hypot(unit.officer.pose.x - unit.x, unit.officer.pose.z - unit.z) > 3.5);
    let boarded = false;
    for (let tick = 0; tick < 420; tick++) {
      movePlayer(12 + tick * 16 / 60, 16);
      police.update(1 / 60, player, [], 0);
      boarded ||= unit.officer?.boardUntil !== undefined;
    }
    assert.ok(boarded, 'officer walked back to the cruiser and opened the door');
    assert.equal(unit.officer, undefined);
    assert.ok(unit.s > s + 10 && unit.speed > 6);
    assert.equal(police.wanted.status().phase, 'pursuit');
  } finally { police.dispose(); }
});

function stageOpposingTraffic(stopped: boolean, dir: 1 | -1 = 1) {
  const net = getRoadNetwork();
  const edgeIndex = net.edges.findIndex(edge => {
    if ((edge.def.class !== 'arterial' && edge.def.class !== 'urban') || edge.def.width < 10 ||
      edge.def.isBridge || edge.totalLength < 220) return false;
    const a = net.sampleAt(edge, edge.totalLength * 0.48 - 42);
    const b = net.sampleAt(edge, edge.totalLength * 0.48 + 45);
    return !a.isBridge && !b.isBridge && Math.abs(a.y - b.y) < 1.5 && a.tx * b.tx + a.tz * b.tz > 0.97;
  });
  assert.ok(edgeIndex >= 0, 'A wide city road with clear sight lines is required');
  const edge = net.edges[edgeIndex];
  const lane: LaneRef = { edgeIndex, dir, lane: 0 };
  const opposite: LaneRef = { ...lane, dir: dir === 1 ? -1 : 1 };
  const s = edge.totalLength * 0.48;
  const start = lanePoint(net, lane, s);
  const player = createInitialVehicleState(start.x, start.z, 0);
  function movePlayer(distance: number) {
    const pose = lanePoint(net, opposite, distance);
    Object.assign(player, { ...pose, y: pose.y - 0.8, onRoad: true,
      yaw: Math.atan2(-pose.tx, -pose.tz), speed: stopped ? 0 : 11, speedKmh: stopped ? 0 : 40 });
  }
  movePlayer(s + 26 * dir);
  const police = new PoliceSystem();
  const unit = { ...start, y: start.y - 0.8, yaw: Math.atan2(-start.tx, -start.tz), lane, s, id: -1,
    speed: 9, laneBias: 0, kind: 'patrol', turn: null, plannedTurn: null, turnMetres: 0, searchIndex: null,
    model: { root: new Group(), update() {}, setDoor() {}, dispose() {} },
    reversal: undefined as unknown, officer: undefined as unknown };
  Object.assign(police, { units: [unit], nextDispatch: Infinity });
  police.reportVehicleTheft(player);
  return { police, unit, player, movePlayer, s, edge };
}

test('patrol stops for a wanted driver parked in the opposing lane and makes a foot arrest', () => {
  const { police, unit, player } = stageOpposingTraffic(true);
  try {
    for (let frame = 0; frame < 720 && police.wanted.status().phase !== 'detained'; frame++) {
      police.update(1 / 60, player, [], 0);
    }
    assert.equal(unit.speed, 0);
    assert.ok(unit.officer);
    assert.equal(police.wanted.status().phase, 'detained');
  } finally { police.dispose(); }
});

test('patrol turns to chase a wanted driver who passes in the opposite direction', () => {
  const { police, unit, player, movePlayer, s } = stageOpposingTraffic(false);
  try {
    let turned = false;
    for (let frame = 0; frame < 660 && unit.lane.dir === 1; frame++) {
      movePlayer(s + 26 - 11 * frame / 60);
      police.update(1 / 60, player, [], 0);
      turned ||= !!unit.reversal;
    }
    assert.ok(turned, 'Cruiser continued on patrol instead of turning to pursue');
    assert.equal(unit.lane.dir, -1);
  } finally { police.dispose(); }
});

test('an oncoming patrol turns into a clear suspect lane and holds it before the driver passes', () => {
  for (const dir of [1, -1] as const) {
    const { police, unit, player, movePlayer, s } = stageOpposingTraffic(false, dir);
    try {
      let heldLane = false;
      for (let frame = 0; frame < 330; frame++) {
        const playerMetres = s + (68 - 11 * frame / 60) * dir;
        movePlayer(playerMetres);
        police.update(1 / 60, player, [], 0);
        if (unit.lane.dir === dir || (playerMetres - unit.s) * dir < 6 || unit.speed > 1.2) continue;
        const position = lanePoint(getRoadNetwork(), unit.lane, unit.s);
        assert.ok(Math.hypot(unit.x - position.x, unit.z - position.z) < .5);
        heldLane = true;
        break;
      }
      assert.ok(heldLane, 'the cruiser let the oncoming suspect through before turning, direction ' + dir);
      assert.equal(police.wanted.status().phase, 'pursuit');
      const blockedAt = unit.s;
      for (let frame = 0; frame < 90; frame++) {
        movePlayer(blockedAt - (12 + 11 * frame / 60) * dir);
        police.update(1 / 60, player, [], 0);
      }
      assert.ok((blockedAt - unit.s) * dir > 4, 'the cruiser did not resume pursuit');
    } finally { police.dispose(); }
  }
});

test('an oncoming patrol keeps its lane when another vehicle occupies the interception path', () => {
  const { police, unit, player, movePlayer, s } = stageOpposingTraffic(false);
  const net = getRoadNetwork();
  const opposing: LaneRef = { ...unit.lane, dir: -1 };
  try {
    for (let frame = 0; frame < 240; frame++) {
      const playerMetres = s + 68 - 11 * frame / 60;
      movePlayer(playerMetres);
      const lead = lanePoint(net, opposing, playerMetres - 27);
      police.update(1 / 60, player, [], 0, [{ ...lead, y: lead.y - .8,
        yaw: Math.atan2(-lead.tx, -lead.tz), speed: 11, width: 2, length: 4.6 }]);
      assert.equal(unit.reversal, undefined);
      assert.equal(unit.lane.dir, 1);
    }
  } finally { police.dispose(); }
});

test('three-star pursuit can brake an interceptor ahead while a patrol follows', () => {
  const { police, unit, player, s } = stageOpposingTraffic(false);
  try {
    const net = getRoadNetwork();
    const position = lanePoint(net, unit.lane, s + 24);
    Object.assign(player, { ...position, y: position.y - 0.8, yaw: Math.atan2(-position.tx, -position.tz) });
    const leadPosition = lanePoint(net, unit.lane, s + 49);
    const interceptor = { ...unit, ...leadPosition, y: leadPosition.y - 0.8,
      s: s + 49, id: -2, kind: 'interceptor', containUntil: 0,
      yaw: Math.atan2(-leadPosition.tx, -leadPosition.tz), speed: 9 };
    Object.assign(police, { units: [unit, interceptor], nextUnitId: -3 });
    police.wanted.reset();
    police.reportImpact('police', 8, player);
    for (let frame = 0; frame < 76; frame++) police.update(1 / 60, player, [], 0);
    assert.equal(police.wanted.level, 3);
    assert.ok(interceptor.containUntil > 0);
    assert.ok(interceptor.speed < 2);
  } finally { police.dispose(); }
});

test('a patrol does not turn to chase a driver with no wanted level', () => {
  const { police, unit, player, movePlayer, s } = stageOpposingTraffic(false);
  try {
    police.wanted.reset();
    for (let frame = 0; frame < 155; frame++) {
      movePlayer(s + 26 - 11 * frame / 60);
      police.update(1 / 60, player, [], 0);
      assert.equal(unit.reversal, undefined);
    }
    assert.equal(police.wanted.level, 0);
    assert.equal(unit.lane.dir, 1);
  } finally { police.dispose(); }
});

test('routine patrols cover the city, motorway, mountain and airport and attend crashes within 20 seconds', () => {
  const net = getRoadNetwork();
  const areas = [
    ['city', net.queryNearest(PLAYER_SPAWN.x, PLAYER_SPAWN.z, 200)?.edge],
    ['motorway', net.edges.find(edge => edge.def.class === 'highway' && edge.totalLength > 650)],
    ['mountain', net.edges.find(edge => edge.def.class === 'mountain' && edge.totalLength > 450)],
    ['airport', net.queryNearest(-6260, 3470, 250)?.edge],
  ] as const;
  for (const [name, edge] of areas) {
    assert.ok(edge, name);
    const point = net.sampleAt(edge, edge.totalLength * 0.52);
    const player = createInitialVehicleState(point.x, point.z, Math.atan2(-point.tx, -point.tz));
    const police = new PoliceSystem();
    try {
      for (let frame = 0; frame < 420; frame++) police.update(1 / 60, player, [], 0);
      assert.ok(police.diagnostics.units >= 3, name);
      police.reportImpact(undefined, 10, player);
      for (let frame = 0; frame < 1200 && police.diagnostics.responseSeconds === null; frame++) {
        police.update(1 / 60, player, [], 0);
      }
      const response = police.diagnostics.responseSeconds;
      assert.ok(response !== null && response <= 20, name + ': ' + response);
      assert.equal(police.wanted.level, 0, name);
    } finally { police.dispose(); }
  }
});

test('a fresh pursuit catches up to a driver travelling at 50 mph on a motorway', () => {
  const net = getRoadNetwork();
  const edgeIndex = net.edges.findIndex(edge => edge.def.class === 'highway' && edge.totalLength > 1800);
  assert.ok(edgeIndex >= 0);
  const edge = net.edges[edgeIndex];
  const lane: LaneRef = { edgeIndex, dir: 1, lane: 0 };
  let distance = edge.totalLength * 0.14;
  const spawn = lanePoint(net, lane, distance);
  const player = createInitialVehicleState(spawn.x, spawn.z, Math.atan2(-spawn.tx, -spawn.tz));
  Object.assign(player, { speed: 22.35, speedKmh: 80.46, y: spawn.y - 0.8, onRoad: true });
  const police = new PoliceSystem();
  try {
    police.reportImpact('civilian', 10, player);
    let nearestTrailing = Infinity;
    let fastest = 0;
    for (let frame = 0; frame < 720; frame++) {
      distance = Math.min(edge.totalLength - 3, distance + player.speed / 60);
      const point = lanePoint(net, lane, distance);
      Object.assign(player, { ...point, y: point.y - 0.8, yaw: Math.atan2(-point.tx, -point.tz) });
      police.update(1 / 60, player, [], 0);
      const vehicles: Parameters<PoliceSystem['appendRoadVehicles']>[0] = [];
      police.appendRoadVehicles(vehicles);
      for (const unit of vehicles) {
        if (unit.lane.edgeIndex !== edgeIndex || unit.lane.dir !== lane.dir || !unit.emergency) continue;
        fastest = Math.max(fastest, unit.speed);
        if (unit.s <= distance) nearestTrailing = Math.min(nearestTrailing, distance - unit.s);
      }
    }
    assert.ok(fastest > player.speed + 2, 'top speed: ' + fastest);
    assert.ok(nearestTrailing < 22, 'closest trailing cruiser: ' + nearestTrailing);
    assert.ok(police.wanted.level > 0);
  } finally { police.dispose(); }
});

test('a cruiser keeps chasing a fast visible car beyond the old 75 m cutoff', () => {
  const net = getRoadNetwork();
  const edgeIndex = net.edges.findIndex(edge => edge.def.id === 'hwy-south-west-to-center-part-1');
  assert.ok(edgeIndex >= 0);
  const edge = net.edges[edgeIndex];
  const lane: LaneRef = { edgeIndex, dir: 1, lane: 0 };
  const placed = (s: number) => {
    const q = lanePoint(net, lane, s);
    return { x: q.x, y: q.y - .8, z: q.z, yaw: Math.atan2(-q.tx, -q.tz) };
  };
  const police = new PoliceSystem();
  const unit = { ...placed(45), id: -1, kind: 'interceptor', lane, s: 45, laneBias: 0, speed: 17,
    turn: null, plannedTurn: null, turnMetres: 0, searchIndex: null,
    model: { root: new Group(), update() {}, setDoor() {}, dispose() {} } };
  Object.assign(police, { units: [unit], nextDispatch: Infinity });
  const player = createInitialVehicleState();
  Object.assign(player, placed(173), { onRoad: true, speed: 29, speedKmh: 104.4 });
  police.reportVehicleTheft(player);
  try {
    for (let frame = 1; frame <= 480; frame++) {
      const s = 173 + player.speed * frame / 60;
      assert.ok(s < edge.totalLength);
      Object.assign(player, placed(s));
      police.update(1 / 60, player, [], 0);
      assert.equal(police.wanted.status().phase, 'pursuit', 'lost a visible road target at frame ' + frame);
    }
    const world: Parameters<PoliceSystem['appendColliders']>[1] = [];
    police.appendColliders(unit, world);
    const cruiser = world[0];
    assert.ok(cruiser && 'velocityX' in cruiser && 'velocityZ' in cruiser);
    assert.ok(Math.hypot(cruiser.velocityX ?? 0, cruiser.velocityZ ?? 0) > 28);
    assert.ok(unit.s > 300);
  } finally { police.dispose(); }
});
