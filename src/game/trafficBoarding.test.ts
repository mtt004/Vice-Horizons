import test from 'node:test';
import assert from 'node:assert/strict';
import { TrafficSystem } from './trafficSystem';
import { PLAYER_SPAWN } from './worldData';
import { VEHICLE_STYLE, vehicleConfig, getVehicleDimensions } from './vehicleStyles';
import type { WorldCollider } from './collisions';
import { lanePoint, type LaneRef } from './laneGraph';
import { getRoadNetwork } from './roadNetwork';
import type { RoadVehicle } from './trafficRules';

test('a stopped civilian can be reserved, released, and transferred only once', () => {
  const traffic = new TrafficSystem('medium');
  try {
    traffic.update(0.04, PLAYER_SPAWN.x, PLAYER_SPAWN.z);
    const { agents, activeCount } = traffic as unknown as {
      agents: { id: number; x: number; y: number; z: number; speed: number; height: number; kind: string; model: string }[];
      activeCount: number;
    };
    const original = agents[activeCount - 1];
    Object.assign(original, { kind: 'van', model: 'van', speed: 8, height: 2.35 });
    const ground = original.y - 0.8 - (original.height - 1.5) * 0.35;
    assert.equal(traffic.findBoardable(original.x, ground, original.z, 0.01), undefined);
    original.kind = 'bus';
    original.speed = 0;
    assert.equal(traffic.findBoardable(original.x, ground, original.z, 0.01), undefined);
    original.kind = 'van';
    original.model = 'truck';
    assert.equal(traffic.findBoardable(original.x, ground, original.z, 0.01), undefined);
    original.model = 'van';
    original.speed = 0;
    const target = traffic.findBoardable(original.x, ground, original.z, 0.01);
    assert.ok(target && target.kind === 'van');
    assert.equal(traffic.reserveBoarding(target.id), true);
    assert.equal(traffic.reserveBoarding(target.id), false);
    traffic.setQuality('low');
    traffic.update(0.04, PLAYER_SPAWN.x, PLAYER_SPAWN.z);
    assert.equal(traffic.cancelBoarding(target.id), true);
    assert.equal(traffic.reserveBoarding(target.id), true);
    assert.equal(traffic.completeBoarding(target.id), true);
    assert.equal(traffic.completeBoarding(target.id), false);
    const obstacles: WorldCollider[] = [];
    traffic.appendNearbyColliders(target.x, target.z, obstacles);
    assert.ok(!obstacles.some(obstacle => obstacle.x === target.x && obstacle.z === target.z));
  } finally {
    traffic.dispose();
  }
});

test('civilian traffic brakes for a van left on its lane', () => {
  const traffic = new TrafficSystem('medium');
  try {
    const net = getRoadNetwork();
    const edgeIndex = net.edges.findIndex(edge => edge.totalLength > 155 && edge.def.class === 'arterial');
    const lane: LaneRef = { edgeIndex, dir: 1, lane: 0 };
    const s = 57;
    const point = lanePoint(net, lane, s);
    traffic.update(0.04, point.x, point.z);
    interface Agent { speed: number; braking: boolean }
    const model = traffic as unknown as {
      activeCount: number; agents: Agent[];
      updateAgent(agent: Agent, i: number, dt: number, x: number, z: number, yaw: number,
        speed: number, wetness: number, police: [], parked: RoadVehicle[]): void;
    };
    model.activeCount = 1;
    const a = model.agents[0];
    const yaw = Math.atan2(-point.tx, -point.tz);
    const start = { ref: lane, s, ...point, yaw, speed: 11, cruise: 12,
      width: 1.95, length: 4.4, height: 1.5, kind: 'car', turn: null, plannedExit: null, visualLane: 0 };
    const van = { ...point, x: point.x + point.tx * 8, y: point.y - 0.8, z: point.z + point.tz * 8,
      yaw, width: 1.95, length: 5.6, speed: 0 };
    Object.assign(a, start);
    model.updateAgent(a, 0, 0.04, point.x + 500, point.z, 0, 0, 0, [], []);
    const freeSpeed = a.speed;
    Object.assign(a, start);
    model.updateAgent(a, 0, 0.04, point.x + 500, point.z, 0, 0, 0, [], [van]);
    assert.ok(a.braking && a.speed < freeSpeed);
  } finally {
    traffic.dispose();
  }
});

test('the drivable van keeps its traffic dimensions and has heavier handling', () => {
  assert.equal(VEHICLE_STYLE.van.traffic, 'van');
  assert.equal(getVehicleDimensions('van').length, 5.6);
  const street = vehicleConfig('balanced', 'streetSaloon');
  const van = vehicleConfig('balanced', 'van');
  assert.equal(van.halfLength, 2.8);
  assert.ok(van.massKg > street.massKg && van.engineAccel < street.engineAccel);
});
