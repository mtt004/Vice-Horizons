import test from 'node:test';
import assert from 'node:assert/strict';
import { IslandActivities, type DeliveryStop } from './activitySystem';
import { findRoadsideEventPoint, planLocalDelivery } from './activityLocations';
import { getRoadNetwork } from './roadNetwork';
import { getDriveSurfaceHeight } from './terrain';
import type { StreetBusiness } from './streetFrontage';

const market: StreetBusiness = { kind: 'market', name: 'Mercat Costa', x: 4, z: 6, y: 8 };
const garage: StreetBusiness = { kind: 'garage', name: 'Taller Llevant', x: 8, z: 6, y: 8 };
const walker = { ...market, onFoot: true, wanted: false, speedKmh: 0 };
const delivery: DeliveryStop[] = [
  { id: 'first', label: 'First delivery', x: 200, z: 10, y: 8 },
  { id: 'second', label: 'Second delivery', x: 300, z: 10, y: 8 },
];
const route = () => delivery;
const successfulRepair = () => null;

test('market delivery starts on foot and requires two stopped handovers before paying once', () => {
  const activities = new IslandActivities();
  activities.interact({ ...walker, wanted: true }, [market], successfulRepair, route);
  activities.interact({ ...walker, onFoot: false }, [market], successfulRepair, route);
  assert.equal(activities.hud(walker, []).objective, '');
  activities.interact(walker, [market], successfulRepair, route);
  assert.match(activities.hud(walker, []).objective, /First delivery.*1\/2/);
  const first = { ...walker, x: 200, z: 10, onFoot: false };
  activities.interact({ ...first, speedKmh: 10 }, [], successfulRepair, route);
  activities.interact({ ...first, y: 15 }, [], successfulRepair, route);
  assert.match(activities.hud(first, []).prompt, /Hand over/);
  assert.match(activities.hud(first, []).objective, /First delivery/);
  activities.interact(first, [], successfulRepair, route);
  assert.match(activities.hud(first, []).objective, /Second delivery.*2\/2/);
  const second = { ...first, x: 300 };
  activities.interact(second, [], successfulRepair, route);
  activities.interact(second, [], successfulRepair, route);
  assert.equal(activities.hud(second, []).cash, 280);
  assert.equal(activities.hud(second, []).objective, '');
  assert.match(activities.hud(second, []).notice, /complete/);
});

test('garage payment requires a successful nearby repair and sufficient funds', () => {
  const activities = new IslandActivities();
  let repairs = 0;
  const driver = { ...walker, x: garage.x, z: garage.z };
  const repair = () => { repairs += 1; return null; };
  activities.interact({ ...driver, y: 15 }, [garage], repair, route);
  activities.interact(driver, [garage], () => 'Park nearby', route);
  assert.equal(activities.hud(driver, [garage]).cash, 100);
  assert.match(activities.hud(driver, [garage]).notice, /Park nearby/);
  for (let attempt = 0; attempt < 3; attempt++) activities.interact(driver, [garage], repair, route);
  assert.equal(repairs, 2);
  assert.equal(activities.hud(driver, []).cash, 10);
});

test('roadside events require driving, offer two interactions, and expire cleanly', () => {
  const activities = new IslandActivities();
  const point = { x: 50, z: 30, y: 8, yaw: 0.3 };
  let calls = 0;
  const spawn = () => { calls += 1; return point; };
  const driving = { ...walker, onFoot: false, speedKmh: 35 };
  activities.update(40, { ...driving, wanted: true }, spawn);
  activities.update(1, { ...driving, speedKmh: 0 }, spawn);
  assert.equal(calls, 0);
  activities.update(40, driving, spawn);
  assert.equal(calls, 1);
  assert.equal(activities.getEvent()?.kind, 'parcel');
  const near = { ...walker, ...point };
  activities.interact(near, [], successfulRepair, route);
  assert.equal(activities.getEvent(), null);
  assert.match(activities.hud(near, []).objective, /First delivery/);
  activities.cancelCurrent();
  activities.update(65, driving, spawn);
  assert.equal(activities.getEvent()?.kind, 'aid');
  activities.interact(near, [], successfulRepair, route);
  assert.equal(activities.hud(near, []).cash, 130);
  activities.update(65, driving, spawn);
  assert.ok(activities.getEvent());
  activities.update(96, driving, spawn);
  assert.equal(activities.getEvent(), null);
});

test('delivery destinations and event positions are supported by the actual road graph and terrain', () => {
  const net = getRoadNetwork();
  const stops = planLocalDelivery(net, 'market', net.nodes.N_MARINA_E);
  assert.equal(stops.length, 2);
  for (const stop of stops) {
    const drive = getDriveSurfaceHeight(stop.x, stop.z, stop.y);
    assert.ok(drive.onRoad && drive.height > 0.5 && !drive.onBridge);
  }
  const edge = net.edges.find(edge => edge.def.id === 'urb-neighbourhood-marina');
  assert.ok(edge);
  const road = net.sampleAt(edge, 70);
  const car = { x: road.x, z: road.z, yaw: Math.atan2(-road.tx, -road.tz) };
  const position = findRoadsideEventPoint(net, car, []);
  assert.ok(position);
  assert.equal(getDriveSurfaceHeight(position.x, position.z, position.y).onRoad, false);
  assert.ok(position.y > 0.6);
  assert.equal(findRoadsideEventPoint(net, car, [{ x: car.x, z: car.z, radius: 90 }]), null);
});
