import test from 'node:test';
import assert from 'node:assert/strict';
import { getRoadNetwork } from './roadNetwork';
import { lanePoint, makeTurnPath, outgoingLanes, sampleTurnPath, type LaneRef } from './laneGraph';
import { getRoadCorridorProfile } from './roadCorridor';
import { speedBehindVehicle, speedForUpcomingBends, TrafficRules, type PoliceRoadVehicle, type RoadVehicle } from './trafficRules';
import { streetCrosswalks, type StreetCrosswalk } from './crosswalks';
import type { BuiltRoadEdge, RoadNetworkData } from './roadNetwork';
import { TrafficSystem } from './trafficSystem';

test('a lit response may enter on red only after a conflicting vehicle clears', () => {
  const net = getRoadNetwork();
  const rules = new TrafficRules(net);
  const junction = net.junctions.find(node => rules.isSignalized(node.id))!;
  assert.ok(junction);
  const approaches = net.edges.flatMap<LaneRef>((edge, edgeIndex) => {
    if (edge.def.from === junction.id) return [{ edgeIndex, dir: -1, lane: 0 }];
    if (edge.def.to === junction.id) return [{ edgeIndex, dir: 1, lane: 0 }];
    return [];
  });
  const incoming = approaches[0];
  const path = makeTurnPath(net, incoming, outgoingLanes(net, incoming)[0]);
  const red = rules.signal(path.nodeId, incoming, 4) === 'red' ? 4 : 32;
  const green = red === 4 ? 32 : 4;
  assert.equal(rules.reserveTurn(path, -1, red), false);
  assert.equal(rules.reserveTurn(path, -1, red, undefined, true), true);
  assert.equal(rules.reserveTurn(path, 2, green), false);
  rules.releaseAll(-1);
  assert.equal(rules.reserveTurn(path, 2, green), true);
  assert.equal(rules.reserveTurn(path, -1, red, undefined, true), false);
  rules.releaseAll(2);
  const point = sampleTurnPath(path, 0.5);
  assert.equal(rules.reserveTurn(path, -1, red, point, true), false);
  assert.equal(rules.reserveTurn(path, -1, red, { ...point, y: point.y + 9 }, true), true);
  rules.releaseAll(-1);
  assert.equal(rules.reserveTurn(path, -1, red, undefined, true), true);
});

test('police braking accounts for lane clearance, oncoming speed and wet roads', () => {
  const car = { x: 0, y: 0, z: 0, yaw: 0, speed: 17, width: 1.9, length: 4.7 };
  const stopped = { ...car, z: -19, speed: 0 };
  assert.ok(speedBehindVehicle(car, stopped, 0.8) < speedBehindVehicle(car, stopped, 0));
  assert.ok(speedBehindVehicle(car, { ...stopped, speed: 9 }, 0) > speedBehindVehicle(car, stopped, 0));
  assert.equal(speedBehindVehicle(car, { ...stopped, y: 8 }, 0), Infinity);
  assert.equal(speedBehindVehicle(car, { ...stopped, x: 3.5 }, 0), Infinity);
  assert.equal(speedBehindVehicle(car, { ...stopped, yaw: Math.PI, speed: 12 }, 0),
    speedBehindVehicle(car, stopped, 0));
});

test('a civilian moves toward the curb for a responding patrol and returns afterward', () => {
  const net = getRoadNetwork();
  const index = net.edges.findIndex(edge => edge.totalLength > 175 && edge.def.width > 8
    && getRoadCorridorProfile(edge.def).lanes === 2 && edge.def.class !== 'bridge');
  assert.ok(index >= 0);
  const lane: LaneRef = { edgeIndex: index, dir: 1, lane: 0 };
  const s = 67;
  const start = lanePoint(net, lane, s);
  const yaw = Math.atan2(-start.tx, -start.tz);
  const driver = new TrafficSystem('medium');
  // Seed the real driver controller with a single traffic vehicle on a drivable lane.
  interface FixtureAgent {
    ref: LaneRef;
    s: number;
    speed: number;
    x: number;
    y: number;
    z: number;
    yaw: number;
    width: number;
    yieldOffset: number;
  }
  const fixture = driver as unknown as {
    agents: FixtureAgent[];
    activeCount: number;
    updateAgent(a: FixtureAgent, index: number, dt: number, x: number, z: number,
      yaw: number, speed: number, wetness: number, police: readonly PoliceRoadVehicle[]): void;
  };
  try {
    driver.update(0.04, start.x, start.z);
    const civilian = fixture.agents[0];
    Object.assign(civilian, { ref: lane, s, x: start.x, y: start.y, z: start.z, yaw, width: 1.9,
      kind: 'car', speed: 10, cruise: 10, visualLane: 0, turn: null, plannedExit: null });
    fixture.activeCount = 1;
    for (let i = 0; i < 115; i++) {
      const patrolS = civilian.s - 20;
      const point = lanePoint(net, lane, patrolS);
      const police: PoliceRoadVehicle = { x: point.x, y: point.y - 0.8, z: point.z, yaw, speed: 12,
        width: 1.92, length: 4.72, lane, s: patrolS, turning: false, emergency: i >= 10 && i < 45 };
      fixture.updateAgent(civilian, 0, 0.04, start.x + 500, start.z, 0, 0, 0, [police]);
      if (i === 9) assert.equal(civilian.yieldOffset, 0);
      if (i === 44) {
        assert.ok(civilian.yieldOffset > 0.6 && civilian.speed < 7);
        const laneCentre = lanePoint(net, lane, civilian.s);
        const movedRight = (civilian.x - laneCentre.x) * -laneCentre.tz + (civilian.z - laneCentre.z) * laneCentre.tx;
        assert.ok(movedRight > 0.6);
      }
    }
    assert.equal(civilian.yieldOffset, 0);
    assert.ok(civilian.speed > 8);
  } finally {
    driver.dispose();
  }
});

test('traffic begins slowing for a sharp bend before the turning point and slows more in rain', () => {
  const edge = { totalLength: 100 } as BuiltRoadEdge;
  const bend = (straight: boolean): RoadNetworkData => ({
    sampleAt: (_edge: BuiltRoadEdge, distance: number) => {
      const s = Math.max(0, Math.min(100, distance));
      const angle = straight ? 0 : Math.max(0, Math.min(1.57, (s - 22) * 0.157));
      return { s, tx: Math.cos(angle), tz: Math.sin(angle) };
    },
  }) as RoadNetworkData;
  const straight = speedForUpcomingBends(bend(true), edge, 8, 1, 22, 3, 3.4);
  const dry = speedForUpcomingBends(bend(false), edge, 8, 1, 22, 3, 3.4);
  const rain = speedForUpcomingBends(bend(false), edge, 8, 1, 22, 1.8, 2.2);
  assert.equal(straight, 22);
  assert.ok(dry > 4 && dry < 14);
  assert.ok(rain < dry);
  assert.ok(speedForUpcomingBends(bend(false), edge, 40, -1, 22, 3, 3.4) < 13);
});

test('civilian traffic stops at an occupied crosswalk and resumes after it clears', () => {
  const net = getRoadNetwork();
  const crossing = streetCrosswalks(net).find(site => net.edges[site.edgeIndex].totalLength > 160)!;
  assert.ok(crossing);
  const edge = net.edges[crossing.edgeIndex];
  const dir = crossing.s <= 40 ? 1 : -1;
  const lane: LaneRef = { edgeIndex: crossing.edgeIndex, lane: 0, dir };
  const s = crossing.s - dir * 26;
  const start = lanePoint(net, lane, s);
  interface FixtureAgent extends RoadVehicle {
    ref: LaneRef;
    s: number;
  }
  const traffic = new TrafficSystem('medium');
  const fixture = traffic as unknown as {
    agents: FixtureAgent[];
    activeCount: number;
    simTime: number;
    updateAgent(a: FixtureAgent, index: number, dt: number, x: number, z: number, yaw: number,
      speed: number, wetness: number, police: readonly PoliceRoadVehicle[],
      parked: readonly RoadVehicle[], crossing?: StreetCrosswalk): void;
  };
  try {
    traffic.update(0.04, start.x, start.z);
    const driver = fixture.agents[0];
    Object.assign(driver, { ref: lane, s, x: start.x, y: start.y, z: start.z,
      yaw: Math.atan2(-start.tx, -start.tz), width: 1.9, length: 4.5, height: 1.5,
      kind: 'car', speed: 7, cruise: 9, turn: null, plannedExit: null, visualLane: 0, nextBendCheck: undefined });
    fixture.activeCount = 1;
    const advance = (steps: number, active?: StreetCrosswalk) => {
      for (let i = 0; i < steps; i++) {
        fixture.simTime += 0.04;
        fixture.updateAgent(driver, 0, 0.04, start.x + 500, start.z, 0, 0, 0, [], [], active);
      }
    };
    advance(140, crossing);
    const gap = (crossing.s - driver.s) * lane.dir;
    assert.ok(gap > driver.length / 2 + 1.05 && gap < 5.5, `Gap was ${gap}m on ${edge.def.id}`);
    assert.ok(driver.speed < 0.55);
    advance(110);
    assert.ok((driver.s - crossing.s) * lane.dir > 4);
  } finally {
    traffic.dispose();
  }
});
