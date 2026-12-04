import test from 'node:test';
import assert from 'node:assert/strict';
import { Group } from 'three';
import { createInitialVehicleState, stepVehiclePhysics } from './vehiclePhysics';
import { applyVehicleImpact, damageHandling, UNDAMAGED_VEHICLE } from './vehicleDamage';
import type { ColliderBox, WorldCollider } from './collisions';
import { lanePoint, type LaneRef } from './laneGraph';
import { PoliceSystem } from './policeSystem';
import { getRoadNetwork } from './roadNetwork';
import { vehicleConfig } from './vehicleStyles';

const idle = { throttle: false, brake: false, left: false, right: false, handbrake: false };

test('a light scrape leaves the car intact and a sharp corner impact stays local', () => {
  assert.equal(applyVehicleImpact(UNDAMAGED_VEHICLE, 2, -1, -1), UNDAMAGED_VEHICLE);
  const damaged = applyVehicleImpact(UNDAMAGED_VEHICLE, 20, -1, -1);
  assert.ok(damaged.frontLeft > 0.55);
  assert.equal(damaged.frontRight, 0);
  assert.equal(damaged.rearLeft, 0);
  assert.equal(damaged.rearRight, 0);
  assert.ok(damageHandling(damaged).power < 0.87);
  assert.ok(damageHandling(damaged).steerBias > 0);
  let repeated = damaged;
  for (let i = 0; i < 18; i++) repeated = applyVehicleImpact(repeated, 30, -1, -1);
  assert.ok(repeated.frontLeft <= 1);
});

test('the real collision step records front-end damage without damage on a different deck', () => {
  const state = createInitialVehicleState();
  const wall = { x: state.x, z: state.z - 2.42, yaw: 0, halfWidth: 5, halfDepth: 0.25 };
  state.yaw = 0;
  state.speed = 22;
  let impacts = 0;
  stepVehiclePhysics(state, idle, 1 / 120, [wall], undefined, undefined, () => impacts++);
  assert.equal(impacts, 1);
  assert.ok(state.damage.frontLeft > 0.28 && state.damage.frontRight > 0.28);
  assert.equal(state.damage.rearLeft + state.damage.rearRight, 0);
  const elsewhere = createInitialVehicleState();
  elsewhere.yaw = 0;
  elsewhere.speed = 22;
  stepVehiclePhysics(elsewhere, idle, 1 / 120, [{ ...wall, minY: elsewhere.y + 4, maxY: elsewhere.y + 6 }]);
  assert.equal(elsewhere.damage, UNDAMAGED_VEHICLE);
});

test('front damage reduces real acceleration and a clean replacement restores it', () => {
  const clean = createInitialVehicleState();
  const worn = createInitialVehicleState(clean.x, clean.z, clean.yaw);
  const press = { ...idle, throttle: true };
  worn.damage = applyVehicleImpact(UNDAMAGED_VEHICLE, 27, 0, -1);
  for (let i = 0; i < 70; i++) {
    stepVehiclePhysics(clean, press, 1 / 120);
    stepVehiclePhysics(worn, press, 1 / 120);
  }
  assert.ok(worn.speed < clean.speed * 0.87, `${worn.speed} vs ${clean.speed}`);
  worn.damage = UNDAMAGED_VEHICLE;
  assert.equal(damageHandling(worn.damage).power, 1);
});

test('an active police ram can shunt a stopped player without attributing the hit to them', () => {
  const player = createInitialVehicleState(undefined, undefined, 0);
  const rear = { x: player.x, z: player.z + 4.1, yaw: 0, kind: 'police' as const, halfWidth: 0.96, halfDepth: 2.36 };
  const cruiser: ColliderBox = { ...rear, velocityZ: -34, policeRam: {} };
  const calls: [number, number][] = [];
  stepVehiclePhysics(player, idle, 1 / 120, [cruiser], undefined, undefined,
    (_collider, speed, playerStrikeSpeed) => calls.push([speed, playerStrikeSpeed]));
  assert.deepEqual(calls, [[8, 0]], 'ram should have an impact without a player strike');
  assert.ok(player.speed > 0 && player.speed <= 8, `unexpected shunt velocity ${player.speed}`);
  assert.ok(player.damage.rearLeft + player.damage.rearRight > 0);
  assert.equal(player.damage.frontLeft + player.damage.frontRight, 0);

  const parked = createInitialVehicleState(undefined, undefined, 0);
  stepVehiclePhysics(parked, idle, 1 / 120, [rear]);
  assert.ok(Math.abs(parked.speed) < 0.01);
  assert.equal(parked.damage, UNDAMAGED_VEHICLE);
});

test('active police contacts use closing speed and preserve player-caused strikes', () => {
  const leading = createInitialVehicleState(undefined, undefined, 0);
  leading.speed = 17;
  const receding = { x: leading.x, z: leading.z + 3.9, yaw: 0, kind: 'police' as const,
    halfWidth: 0.96, halfDepth: 2.36, velocityZ: -12, policeRam: {} };
  stepVehiclePhysics(leading, idle, 1 / 120, [receding], undefined, undefined,
    () => assert.fail('a slower cruiser should not shunt a player pulling away'));
  assert.equal(leading.damage, UNDAMAGED_VEHICLE);

  const striking = createInitialVehicleState(undefined, undefined, 0);
  striking.speed = 10;
  const headOn = { ...receding, x: striking.x, z: striking.z - 4, yaw: Math.PI, velocityZ: 5 };
  const calls: [number, number][] = [];
  stepVehiclePhysics(striking, idle, 1 / 120, [headOn], undefined, undefined,
    (_collider, speed, playerStrikeSpeed) => calls.push([speed, playerStrikeSpeed]));
  assert.equal(calls.length, 1);
  assert.ok(calls[0][1] > 9 && Math.abs(calls[0][0] - calls[0][1] - 5) < 0.001);
  assert.ok(striking.damage.frontLeft + striking.damage.frontRight > 0);
});

test('ordinary police vehicles apply bounded impulses from their actual motion', () => {
  const player = createInitialVehicleState(undefined, undefined, 0);
  const rear: ColliderBox = { x: player.x, z: player.z + 4.1, yaw: 0, kind: 'police',
    halfWidth: 0.96, halfDepth: 2.36, velocityZ: -34 };
  const calls: [number, number][] = [];
  stepVehiclePhysics(player, idle, 1 / 120, [rear], undefined, undefined,
    (_collider, speed, playerStrikeSpeed) => calls.push([speed, playerStrikeSpeed]));
  assert.deepEqual(calls, [[8, 0]], 'a moving cruiser should push the player without reporting a player strike');
  assert.ok(player.speed > 0 && player.speed <= 8);

  const following = createInitialVehicleState(undefined, undefined, 0);
  following.speed = 17;
  const ahead = { ...rear, z: following.z - 4.1, velocityZ: -17 };
  stepVehiclePhysics(following, idle, 1 / 120, [ahead], undefined, undefined,
    () => assert.fail('an equally fast cruiser ahead should not appear to be a stationary obstacle'));
  assert.ok(following.speed > 16);
  assert.equal(following.damage, UNDAMAGED_VEHICLE);
});

test('a qualifying police side contact slows and rotates the player only on impact', () => {
  const player = createInitialVehicleState(undefined, undefined, 0);
  player.speed = 16;
  const cruiser: ColliderBox = { x: player.x + 1.83, z: player.z + 2.6, yaw: 0,
    kind: 'police', halfWidth: 0.96, halfDepth: 2.36,
    velocityX: -5, velocityZ: -16, policeRam: { pit: true, unitId: -1 } };
  const missesAtDistance = { ...cruiser, x: cruiser.x + 1 };
  stepVehiclePhysics(player, idle, 1 / 120, [missesAtDistance], undefined, undefined,
    () => assert.fail('A police car outside the collision hull cannot apply an impulse'));
  assert.equal(player.yawRate, 0);
  let contacts = 0;
  stepVehiclePhysics(player, idle, 1 / 120, [cruiser], undefined, undefined, () => contacts++);
  assert.equal(contacts, 1);
  assert.equal(cruiser.policeRam?.pit, false);
  assert.ok(Math.abs(player.yawRate) > 0.5 && Math.abs(player.yawRate) <= 1.6);
  assert.ok(player.speed < 15);
});

test('a three-star motorway cruiser can unsettle the default BMW with a bounded contact at 112 km/h', () => {
  const roads = getRoadNetwork();
  const edgeIndex = roads.edges.findIndex(edge => edge.def.id === 'hwy-south-west-to-center-part-1');
  assert.ok(edgeIndex >= 0);
  const lane: LaneRef = { edgeIndex, dir: 1, lane: 0 };
  let metres = roads.edges[edgeIndex].totalLength * .14;
  const lanePose = (distance: number) => {
    const { x, y, z, tx, tz } = lanePoint(roads, lane, distance);
    return { x, y: y - .8, z, yaw: Math.atan2(-tx, -tz) };
  };
  const player = createInitialVehicleState();
  const police = new PoliceSystem();
  const unit = { ...lanePose(metres - 10), id: -1, kind: 'interceptor', lane, s: metres - 10, speed: 32,
    laneBias: 0, turn: null, plannedTurn: null, turnMetres: 0, searchIndex: null,
    model: { root: new Group(), update() {}, setDoor() {}, dispose() {} } };
  Object.assign(police, { units: [unit], nextDispatch: Infinity, nextBackup: Infinity });
  const speed = 31;
  const dt = 1 / 120;
  const bmw = vehicleConfig('balanced', 'bmw');
  let attempted = false;
  let contactResolved = false;
  Object.assign(player, lanePose(metres), { speed, speedKmh: speed * 3.6, onRoad: true });
  police.reportImpact('police', 8, player);
  assert.equal(police.wanted.level, 3);
  try {
    for (let frame = 0; frame < 420 && !contactResolved; frame++) {
      // Follow the same motorway lane at a steady pace until the player physics resolves contact.
      Object.assign(player, lanePose(metres), { speed, speedKmh: speed * 3.6, onRoad: true,
        lateralSpeed: 0, yawRate: 0, grounded: true });
      police.updateFrame(dt, player, [], 0);
      const colliders: WorldCollider[] = [];
      police.appendColliders(player, colliders);
      attempted ||= colliders.some(collider => 'policeRam' in collider && collider.policeRam?.pit === true);
      stepVehiclePhysics(player, idle, dt, colliders, bmw, undefined, (collider, impact, playerStrike) => {
        if (!('policeRam' in collider) || collider.policeRam?.pit !== false || collider.policeRam.unitId === undefined) return;
        assert.ok(impact > 1.4 && impact <= 8);
        assert.ok(playerStrike < .25, 'the pursuing cruiser initiated the contact');
        police.finishContact(collider.policeRam.unitId);
        contactResolved = true;
      });
      metres += speed * dt;
    }
    assert.ok(attempted, 'the cruiser did not initiate a pursuit contact');
    assert.ok(contactResolved, 'the pursuit did not translate into a stopping impulse');
    assert.ok(player.speed < speed * .92 && Math.abs(player.yawRate) > .25 && Math.abs(player.yawRate) <= 1.6);
  } finally { police.dispose(); }
});
