import test from 'node:test';
import assert from 'node:assert/strict';
import { getRoadNetwork } from './roadNetwork';
import { getDriveSurfaceHeight, getRegionAt, getTerrainHeight } from './terrain';
import { getNaturalHeight } from './terrainBase';
import {
  createInitialVehicleState,
  respawnVehicleOnNearestRoad,
  stepVehiclePhysics,
} from './vehiclePhysics';
import { kmToWorld } from './worldData';
import { validateWorldIntegrity } from './worldValidator';
import { getRoadCorridorProfile, getProtectedHalfWidth } from './roadCorridor';
import { getJunctionFootprint, makeJunctionGeometryData, queryJunctionSurfaceHeight } from './junctionBuilder';
import { getRoadParcelsForChunk, isParcelFootprintClear } from './parcelGenerator';
import { populateChunk } from './worldPopulator';
import { advanceFixedSteps, PHYSICS_STEP_SECONDS } from './fixedStep';
import { steeringLimit } from './vehicleDynamics';
import { DEFAULT_VEHICLE_CONFIG, VEHICLE_HANDLING_CONFIGS } from './vehiclePhysics';

test('World integrity: roads connect, grades bounded, Monte Horizon & spawn valid, zero Rule A/B violations', () => {
  const report = validateWorldIntegrity();
  assert.equal(report.disconnectedEndpoints, 0, `Disconnected endpoints: ${report.warnings.join(', ')}`);
  assert.equal(report.buildingRoadViolations, 0, 'Buildings must never overlap roads');
  assert.equal(report.treeRoadViolations, 0, 'Trees must never obstruct roads');
  assert.equal(report.spawnOnRoad, true, 'Player must spawn on a valid road');
  assert.ok(report.monteHorizonPeakMeters >= 1500 && report.monteHorizonPeakMeters <= 1900, `Peak=${report.monteHorizonPeakMeters}`);
  assert.ok(report.maxHighwayGrade <= 0.095, `Highway grade too steep: ${report.maxHighwayGrade}`);
  assert.ok(report.maxMountainGrade <= 0.145, `Mountain grade too steep: ${report.maxMountainGrade}`);
  assert.equal(report.ok, true);
});

test('Geography fidelity: Harbour City, Valle Verde Reservoir, Laguna Esmeralda, and offshore islands exist at expected locations', () => {
  const [hx, hz] = kmToWorld(9.6, 6.1);
  const harbourY = getTerrainHeight(hx, hz);
  assert.ok(harbourY > 2 && harbourY < 45, `Harbour plain elevation expected 2..45m, got ${harbourY}`);
  assert.equal(getRegionAt(hx, hz).id, 'harbour-city');

  const [cx, cz] = kmToWorld(4.7, 2.1);
  assert.ok(getTerrainHeight(cx, cz) > 2, 'Isla Coral should be above sea level');

  const [px, pz] = kmToWorld(10.0, 2.1);
  assert.ok(getTerrainHeight(px, pz) > 2, 'Isla Palmera should be above sea level');

  const [fx, fz] = kmToWorld(13.9, 2.0);
  assert.ok(getTerrainHeight(fx, fz) > 2, 'Isla del Faro should be above sea level');

  // Sea channel between mainland and Isla Palmera should be underwater
  const [bx, bz] = kmToWorld(10.0, 3.0);
  assert.ok(getTerrainHeight(bx, bz) < -1, 'Bahia de Horizonte channel should be underwater');
});

test('Road & bridge agreement: Isla Coral bridge is elevated above sea channel and physics matches', () => {
  const net = getRoadNetwork();
  const bridge = net.edges.find((e) => e.def.id === 'br-isla-coral');
  assert.ok(bridge, 'Puente Isla Coral bridge edge must exist');
  const mid = bridge.samples[Math.floor(bridge.samples.length / 2)];
  assert.ok(mid.y > 10, `Bridge mid-span should be elevated above sea, got ${mid.y}`);
  const surf = getDriveSurfaceHeight(mid.x, mid.z, mid.y);
  assert.equal(surf.onRoad, true);
  assert.equal(surf.onBridge, true);
  assert.ok(Math.abs(surf.height - mid.y) < 0.25, 'Physics surface height must match visual bridge deck');
});

test('Vehicle controls: W drives forward (-Z when yaw=0), S brakes/reverses, A turns LEFT (-X), D turns RIGHT (+X)', () => {
  // Spawn at yaw = 0 facing North (-Z) on a flat test state
  const carA = createInitialVehicleState();
  carA.yaw = 0; // facing -Z (North)
  const startZ = carA.z;

  // W accelerates forward toward -Z
  for (let i = 0; i < 60; i++) {
    stepVehiclePhysics(carA, { throttle: true, brake: false, left: false, right: false, handbrake: false }, 1 / 60);
  }
  assert.ok(carA.speed > 4 && carA.speed < 7.5, 'W must accelerate forward at a plausible road-car rate');
  assert.ok(carA.z < startZ, 'Facing yaw=0 (-Z), W must move car toward -Z');

  // Press A (LEFT) while driving forward facing -Z -> must steer toward -X (driver's left) and increase yaw
  const prevX = carA.x;
  const prevYaw = carA.yaw;
  for (let i = 0; i < 45; i++) {
    stepVehiclePhysics(carA, { throttle: true, brake: false, left: true, right: false, handbrake: false }, 1 / 60);
  }
  assert.ok(carA.yaw > prevYaw, 'Pressing A (left) while moving forward must increase yaw');
  assert.ok(carA.x < prevX, 'Pressing A (left) while facing North (-Z) must move car West (-X)');

  // Now test D (RIGHT) from yaw = 0 facing -Z -> must steer toward +X (driver's right) and decrease yaw
  const carD = createInitialVehicleState();
  carD.yaw = 0;
  for (let i = 0; i < 40; i++) {
    stepVehiclePhysics(carD, { throttle: true, brake: false, left: false, right: false, handbrake: false }, 1 / 60);
  }
  const prevXD = carD.x;
  const prevYawD = carD.yaw;
  for (let i = 0; i < 45; i++) {
    stepVehiclePhysics(carD, { throttle: true, brake: false, left: false, right: true, handbrake: false }, 1 / 60);
  }
  assert.ok(carD.yaw < prevYawD, 'Pressing D (right) while moving forward must decrease yaw');
  assert.ok(carD.x > prevXD, 'Pressing D (right) while facing North (-Z) must move car East (+X)');

  // Test S braking and reversing
  const carS = createInitialVehicleState();
  carS.yaw = 0;
  for (let i = 0; i < 40; i++) {
    stepVehiclePhysics(carS, { throttle: true, brake: false, left: false, right: false, handbrake: false }, 1 / 60);
  }
  assert.ok(carS.speed > 2.2);
  for (let i = 0; i < 120; i++) {
    stepVehiclePhysics(carS, { throttle: false, brake: true, left: false, right: false, handbrake: false }, 1 / 60);
  }
  assert.ok(carS.speed < -1, `Holding S after braking must reverse, got speed=${carS.speed}`);
  assert.equal(carS.reversing, true);
});

test('Vehicle respawn puts car safely back on nearest road', () => {
  const car = createInitialVehicleState();
  car.x = 0;
  car.z = 8500; // in Bahia de Horizonte ocean
  car.y = -5;
  respawnVehicleOnNearestRoad(car);
  const surf = getDriveSurfaceHeight(car.x, car.z, car.y);
  assert.equal(surf.onRoad, true);
  assert.ok(car.y > 1);
});

test('Natural elevation at Monte Horizon reaches ~1732m peak range', () => {
  const [mx, mz] = kmToWorld(10.6, 17.6);
  const h = getNaturalHeight(mx, mz);
  assert.ok(h > 1550 && h < 1850, `Expected Monte Horizon ~1732m, got ${h}`);
});


test('Road-first corridors reserve shoulders and sidewalk space beyond asphalt, including junction approaches', () => {
  const net = getRoadNetwork();
  for (const edge of net.edges) {
    const profile = getRoadCorridorProfile(edge.def);
    assert.ok(profile.lanes >= 1);
    assert.ok(getProtectedHalfWidth(edge.def) > edge.def.width * 0.5);
    const mid = net.sampleAt(edge, edge.totalLength * 0.5);
    assert.ok(net.isInsideRoadCorridor(mid.x + mid.rx * (edge.def.width * 0.5 + profile.protectedExtra - 0.1),
      mid.z + mid.rz * (edge.def.width * 0.5 + profile.protectedExtra - 0.1), 0));
  }
});

test('Junction surfaces come from road geometry and produce nondegenerate connected polygons', () => {
  const net = getRoadNetwork();
  let valid = 0;
  for (const junction of net.junctions) {
    const ring = getJunctionFootprint(net, junction.id);
    if (ring.length < 3) continue;
    valid++;
    let area = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      area += a.x * b.z - b.x * a.z;
    }
    assert.ok(Math.abs(area) > 4, `Junction ${junction.id} collapsed`);
    assert.ok(net.isInsideRoadCorridor(junction.x, junction.z, 0), `Junction ${junction.id} must be protected`);
  }
  const geometry = makeJunctionGeometryData(net);
  assert.ok(valid > 12 && geometry.indices.length > 30);
  assert.ok(geometry.indices.every((i) => i >= 0 && i < geometry.positions.length / 3));
});

test('Road-facing parcels are deterministic and footprints do not obstruct road corridors', () => {
  const a = getRoadParcelsForChunk(-1, 4);
  const b = getRoadParcelsForChunk(-1, 4);
  assert.deepEqual(a, b);
  let checked = 0;
  for (const [cx, cz] of [[-1, 4], [0, 4], [2, 4], [0, -3], [-4, -6]]) {
    const pop = populateChunk(cx, cz, 1000);
    for (const building of pop.buildings) {
      if (building.archetype === 'lighthouse') continue;
      assert.ok(isParcelFootprintClear(building.x, building.z, building.yaw, building.width, building.depth, 0),
        `Building at ${building.x}, ${building.z} obstructs a roadway`);
      checked++;
    }
  }
  assert.ok(checked > 8, `Expected road-frontage buildings, saw only ${checked}`);
});


test('Junction intersection mesh, terrain bed, and vehicle contact agree within centimetres', () => {
  const net = getRoadNetwork();
  let count = 0;
  for (const j of net.junctions) {
    const ring = getJunctionFootprint(net, j.id);
    if (ring.length < 3) continue;
    const y = queryJunctionSurfaceHeight(net, j.x, j.z);
    assert.ok(y !== null);
    const physics = getDriveSurfaceHeight(j.x, j.z, j.y);
    if (!physics.onBridge) {
      assert.ok(Math.abs(physics.height - y!) < 0.12, `${j.id}: physics/mesh disagreement`);
      assert.ok(getTerrainHeight(j.x, j.z) <= y! - 0.04, `${j.id}: terrain protrudes through junction`);
      count++;
    }
  }
  assert.ok(count > 10);
});


const NO_INPUT = { throttle: false, brake: false, left: false, right: false, handbrake: false };

test('Realistic steering: first key press responds immediately but limits high-speed yaw and tyre acceleration', () => {
  const car = createInitialVehicleState();
  car.yaw = 0;
  car.speed = 33.333; // 120 km/h
  car.onRoad = true;
  const input = { ...NO_INPUT, left: true };
  stepVehiclePhysics(car, input, 1 / 120);
  assert.ok(car.steerAngle > 0, 'A must change wheel steering on the very first step');
  assert.ok(car.yawRate > 0, 'A must initiate a leftward yaw immediately');
  assert.ok(car.steerAngle < 0.045, 'High-speed wheel angle must be tightly limited');
  for (let i = 0; i < 119; i++) stepVehiclePhysics(car, input, 1 / 120);
  assert.ok(car.yaw > 0 && car.yaw < 0.65, `120 km/h must not spin abruptly: yaw=${car.yaw}`);
  assert.ok(Math.abs(car.lateralAccel) < 11.5, `Lateral acceleration above road grip: ${car.lateralAccel}`);
  assert.ok(Math.abs(car.yawRate) < 0.60, `Unreasonable road-speed yaw: ${car.yawRate}`);
});

test('Controls remain directional at low speed and when reversing', () => {
  const left = createInitialVehicleState();
  left.yaw = 0;
  left.speed = 5;
  stepVehiclePhysics(left, { ...NO_INPUT, left: true }, 1 / 120);
  assert.ok(left.steerAngle > 0 && left.yaw > 0, 'Left must stay left while driving forward');
  const right = createInitialVehicleState();
  right.yaw = 0;
  right.speed = 5;
  stepVehiclePhysics(right, { ...NO_INPUT, right: true }, 1 / 120);
  assert.ok(right.steerAngle < 0 && right.yaw < 0, 'Right must stay right while driving forward');
  const backing = createInitialVehicleState();
  backing.speed = -3;
  stepVehiclePhysics(backing, { ...NO_INPUT, left: true }, 1 / 120);
  assert.ok(backing.steerAngle > 0 && backing.yawRate < 0,
    'Reverse with left wheel steering should rotate clockwise, like a car backing up');
});

test('Steering recentres smoothly when A/D are released, with no snap or input lag', () => {
  const car = createInitialVehicleState();
  car.speed = 16;
  stepVehiclePhysics(car, { ...NO_INPUT, left: true }, 1 / 120);
  assert.ok(car.steerAngle > 0);
  for (let i = 0; i < 65; i++) stepVehiclePhysics(car, { ...NO_INPUT, left: true }, 1 / 120);
  const held = car.steerAngle;
  stepVehiclePhysics(car, NO_INPUT, 1 / 120);
  assert.ok(car.steerAngle < held && car.steerAngle >= 0, 'Wheel return must start in the first release step');
  for (let i = 0; i < 65; i++) stepVehiclePhysics(car, NO_INPUT, 1 / 120);
  assert.ok(Math.abs(car.steerAngle) < 0.0001, 'Steering must finish centred');
});

test('Speedometer corresponds to metres per second and does not invent speed', () => {
  const car = createInitialVehicleState();
  car.yaw = 0;
  car.speed = 33.333; // 120 km/h, on a level starting surface
  car.steerAngle = 0;
  const originalX = car.x, originalZ = car.z;
  for (let i = 0; i < 360; i++) stepVehiclePhysics(car, NO_INPUT, 1 / 120);
  const distance = Math.hypot(car.x - originalX, car.z - originalZ);
  assert.ok(distance > 75 && distance < 105, `At 120 km/h initial speed 3 seconds should cover about 100m (with drag), got ${distance}`);
  assert.equal(car.speedKmh, Math.round(Math.hypot(car.speed, car.lateralSpeed) * 3.6));
});

test('Fixed-timestep physics gives the same result at 30, 60 and 120 FPS', () => {
  function drive(renderFps: number) {
    const car = createInitialVehicleState();
    car.yaw = 0;
    let remaining = 0;
    let steps = 0;
    for (let frame = 0; frame < renderFps * 3; frame++) {
      const result = advanceFixedSteps(remaining, 1 / renderFps, PHYSICS_STEP_SECONDS, 12,
        (dt) => { stepVehiclePhysics(car, { ...NO_INPUT, throttle: true }, dt); steps++; });
      remaining = result.remainder;
      assert.equal(result.droppedTime, false);
    }
    return { car, steps };
  }
  const reference = drive(120);
  assert.equal(reference.steps, 360);
  for (const fps of [30, 60]) {
    const testResult = drive(fps);
    assert.equal(testResult.steps, 360);
    assert.ok(Math.abs(testResult.car.x - reference.car.x) < 1e-7);
    assert.ok(Math.abs(testResult.car.z - reference.car.z) < 1e-7);
    assert.ok(Math.abs(testResult.car.speed - reference.car.speed) < 1e-7);
  }
  let ran = 0;
  const stall = advanceFixedSteps(0, 2, PHYSICS_STEP_SECONDS, 12, () => ran++);
  assert.equal(ran, 12, 'Suspended tab cannot request hundreds of catch-up steps');
  assert.ok(stall.remainder < PHYSICS_STEP_SECONDS);
});

test('Realism parameters: safe road-speed cornering, brakes and gear model are finite', () => {
  const cfg = DEFAULT_VEHICLE_CONFIG;
  assert.ok(steeringLimit(33.333, 0.94, cfg) > 0.12 && steeringLimit(33.333, 0.94, cfg) < 0.27);
  assert.ok(steeringLimit(2, 0.94, cfg) > 0.3);
  const braking = createInitialVehicleState();
  braking.speed = 27.7778; // 100 km/h
  braking.onRoad = true;
  let distance = 0;
  let frames = 0;
  while (braking.speed > 0.2 && frames < 600) {
    const oldX = braking.x, oldZ = braking.z;
    stepVehiclePhysics(braking, { ...NO_INPUT, brake: true }, 1 / 120);
    distance += Math.hypot(braking.x - oldX, braking.z - oldZ);
    frames++;
  }
  assert.ok(distance > 30 && distance < 56, `100-0 stopping distance on dry asphalt should be reasonable: ${distance}`);
  assert.ok(braking.speed <= 0.2, 'Car must stop');
  assert.ok(Number.isFinite(braking.engineRpm) && braking.gear >= 1 && braking.gear <= 6);
});


test('All handling presets retain correct W/A/S/D semantics and valid dynamics', () => {
  for (const profile of Object.values(VEHICLE_HANDLING_CONFIGS)) {
    for (const [turn, expectedSign] of [['left', 1], ['right', -1]] as const) {
      const s = createInitialVehicleState();
      s.speed = 12;
      s.yaw = 0;
      stepVehiclePhysics(s, { ...NO_INPUT, [turn]: true }, 1 / 120, [], profile);
      assert.equal(Math.sign(s.steerAngle), expectedSign);
      assert.equal(Math.sign(s.yawRate), expectedSign);
      assert.ok(Number.isFinite(s.yaw) && Number.isFinite(s.lateralSpeed));
    }
  }
});

// Realistic traffic + environment upgrade: lane connectivity and signal safety.
import { laneCount, laneOffset, lanePoint, outgoingLanes, makeTurnPath, sampleTurnPath, endNode, startNode } from './laneGraph';
import { TrafficRules, safeApproachSpeed, followingSpeed } from './trafficRules';

test('AI lanes stay within asphalt, right of centre, and have two lanes per direction only on four-lane roads', () => {
  const net = getRoadNetwork();
  for (let i = 0; i < net.edges.length; i++) {
    const edge = net.edges[i];
    const count = laneCount(edge);
    assert.ok(count === 1 || count === 2, `Unexpected lane count for ${edge.def.id}`);
    for (const dir of [-1, 1] as const) {
      for (let lane = 0; lane < count; lane++) {
        const off = laneOffset(edge, dir, lane);
        assert.equal(Math.sign(off),getRoadCorridorProfile(edge.def).lanes===1?0:dir, `Lane geometry wrong: ${edge.def.id}`);
        assert.ok(Math.abs(off) < edge.def.width / 2, `Lane outside road: ${edge.def.id}`);
        const p = lanePoint(net, { edgeIndex: i, dir, lane }, edge.totalLength * 0.5);
        assert.ok(Number.isFinite(p.x + p.y + p.z + p.tx + p.tz));
        const sample = net.sampleAt(edge, edge.totalLength * 0.5);
        const dot = p.tx * sample.tx + p.tz * sample.tz;
        assert.ok(Math.abs(dot - dir) < 0.02, 'Lane tangent must agree with road direction');
      }
    }
  }
});

test('All directed road lanes have valid legal outgoing connections and continuous curved junction trajectories', () => {
  const net = getRoadNetwork();
  let checked = 0;
  for (let i = 0; i < net.edges.length; i++) {
    for (const dir of [-1, 1] as const) {
      const from = { edgeIndex: i, dir, lane: 0 };
      const exits = outgoingLanes(net, from);
      assert.ok(exits.length > 0);
      for (const to of exits) {
        assert.equal(endNode(net.edges[i], dir), startNode(net.edges[to.edgeIndex], to.dir));
        const path = makeTurnPath(net, from, to);
        assert.ok(path.length > 1 && Number.isFinite(path.length));
        const a = sampleTurnPath(path, 0), b = sampleTurnPath(path, 1);
        assert.ok(Math.hypot(a.x-b.x, a.z-b.z) < 100, 'Junction arc should not teleport vehicle');
        assert.ok(Math.abs(Math.hypot(a.tx, a.tz) - 1) < 0.01);
        assert.ok(Math.abs(Math.hypot(b.tx, b.tz) - 1) < 0.01);
        for (let p=0;p<=8;p++) {
          const s = sampleTurnPath(path, p/8);
          assert.ok(Number.isFinite(s.x+s.y+s.z+s.tx+s.tz));
        }
        checked++;
      }
    }
  }
  assert.ok(checked > 40, 'Expected all connected road approaches to be covered');
});

test('Signals never grant conflicting road axes green simultaneously; reservations prevent conflicting entries', () => {
  const net = getRoadNetwork();
  const rules = new TrafficRules(net);
  for (const id of rules.signalIds) {
    const refs = [];
    for (let i = 0; i < net.edges.length; i++) {
      const e = net.edges[i];
      if (e.def.to === id) refs.push({ edgeIndex: i, dir: 1 as const, lane: 0 });
      if (e.def.from === id) refs.push({ edgeIndex: i, dir: -1 as const, lane: 0 });
    }
    for (let t = 0; t < 116; t += 1.25) {
      const greens = refs.filter(ref => rules.signal(id, ref, t) === 'green');
      if (greens.length) {
        const eg = net.edges[greens[0].edgeIndex];
        const sample = lanePoint(net, greens[0], greens[0].dir === 1 ? eg.totalLength : 0);
        const firstAxis = Math.abs(sample.tx) >= Math.abs(sample.tz);
        for (const ref of greens) {
          const e = net.edges[ref.edgeIndex];
          const p = lanePoint(net, ref, ref.dir === 1 ? e.totalLength : 0);
          assert.equal(Math.abs(p.tx) >= Math.abs(p.tz), firstAxis);
        }
      }
    }
    if (refs.length >= 2) {
      assert.equal(rules.reserve(id, 11), true);
      assert.equal(rules.reserve(id, 12), false);
      rules.release(id, 12);
      assert.equal(rules.reserve(id, 12), false);
      rules.release(id, 11);
      assert.equal(rules.reserve(id, 12), true);
      rules.release(id, 12);
    }
  }
  assert.ok(rules.signalIds.length > 0, 'Expected signalized urban junctions');
});

test('Traffic following and stop-line speed caps remain non-negative and increase with safe gap', () => {
  assert.equal(safeApproachSpeed(-10), 0);
  assert.equal(followingSpeed(0, 30), 0);
  const distances = [0, 5, 10, 20, 40, 80];
  for (let i=1;i<distances.length;i++) {
    assert.ok(safeApproachSpeed(distances[i]) >= safeApproachSpeed(distances[i-1]));
    assert.ok(followingSpeed(distances[i], 6) >= followingSpeed(distances[i-1], 6));
  }
});

import { RoadRoutePlanner } from './routePlanner';

test('A* road routing reaches reachable destinations without illegally reversing through a junction', () => {
  const net = getRoadNetwork();
  const routes = new RoadRoutePlanner(net);
  assert.ok(routes.nodes.length >= 20);
  let covered = 0;
  for (const start of routes.nodes.slice(0, 7)) {
    for (const end of routes.nodes.slice(-7)) {
      if (start === end) continue;
      const first = routes.nextEdge(start, end);
      if (!first) continue; // Different disconnected components may exist.
      const edge = net.edges[first.edgeIndex];
      assert.equal(startNode(edge, first.dir), start);
      let cursor = endNode(edge, first.dir);
      const visited = new Set([start]);
      let hops = 1;
      while (cursor !== end && hops < routes.nodes.length + 3) {
        assert.ok(!visited.has(cursor), 'A* path should not loop');
        visited.add(cursor);
        const leg = routes.nextEdge(cursor, end);
        assert.ok(leg);
        const next = net.edges[leg.edgeIndex];
        assert.equal(startNode(next, leg.dir), cursor);
        cursor = endNode(next, leg.dir);
        hops++;
      }
      assert.equal(cursor, end, 'Route should reach the destination');
      covered++;
    }
  }
  assert.ok(covered >= 12, 'Expected representative reachable road routes');
});

test('respawn searches for an empty road position instead of reusing a blocked wreck site', () => {
  const car = createInitialVehicleState();
  respawnVehicleOnNearestRoad(car);
  const x = car.x, z = car.z;
  car.speed = 20;
  respawnVehicleOnNearestRoad(car, (px, _y, pz) => Math.hypot(px - x, pz - z) > 5);
  assert.ok(Math.hypot(car.x - x, car.z - z) > 5);
  assert.equal(car.speed, 0);
  assert.equal(car.onRoad, true);

  car.x = NaN;
  car.z = Infinity;
  respawnVehicleOnNearestRoad(car);
  assert.ok(Number.isFinite(car.x + car.y + car.z + car.yaw));
  assert.equal(car.onRoad, true);
});
