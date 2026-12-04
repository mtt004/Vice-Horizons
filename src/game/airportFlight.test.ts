import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  aircraftLocal, aircraftPoint, createAirportAircraft, createAirportParachute, getAirportAircraftJoint,
  getAirportFlightReadings, idleAirportFlightInput, readAirportPilotInput, resetAirportFlightBody, stepAirportAircraft,
  stepAirportParachute, toggleAirportPushback, visitAirportAircraftProxies,
  type AirportAircraft, type AirportAircraftSpec, type AirportFlightInput, type AirportVec3,
} from './airportFlight';

const airport = 'public/airport-v27/aircraft/';
const ids = ['a320', 'a333', 'a339', 'b738', 'b777', 'b788'];
const specs = ids.map(id => JSON.parse(readFileSync(airport + id + '/model.json', 'utf8')) as AirportAircraftSpec);
const ground = () => 0.02;
const stand = { ...idleAirportFlightInput };
const tick = (a: AirportAircraft, inputs: Partial<AirportFlightInput> = {}, elapsed = 1 / 60) =>
  stepAirportAircraft(a, elapsed, { ...stand, ...inputs }, { ground });
const aircraftDistance = (a: AirportVec3, b: AirportVec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

test('V27 aircraft point transforms and instruments use the supplied axis convention', () => {
  const a = createAirportAircraft(specs[0], [40, 50, -470], Math.PI / 2);
  assert.deepEqual(aircraftPoint([0, 2, 10], a).map(Math.round), [50, 52, -470]);
  const reading = getAirportFlightReadings(a);
  assert.equal(reading.heading, 90);
  assert.ok(Math.abs(reading.altitude - 164.042) < 0.001);
  a.pitch = 0.4;
  a.roll = -0.5;
  const point: AirportVec3 = [4, 1.5, -8];
  assert.ok(aircraftDistance(aircraftLocal(aircraftPoint(point, a), a), point) < 1e-9);
});

test('six independent V27 aircraft retain fixed-step flight and pitch/turn response', () => {
  function sample(spec: AirportAircraftSpec, input: Partial<AirportFlightInput>, rate: number) {
    const a = createAirportAircraft(spec, [0, 1500, -1800], 0, false);
    Object.assign(a, { grounded: false, brake: false, v: 120, throttle: 0.55, engine: 0.55 });
    for (let i = 0; i < 3 * rate; i++) tick(a, input, 1 / rate);
    assert.ok(a.body && a.forces && Number.isFinite(a.forces.lift));
    return a;
  }
  for (const spec of specs) {
    const left = sample(spec, { turn: -1 }, 60);
    const right = sample(spec, { turn: 1 }, 60);
    assert.ok(left.yaw > 0 && left.roll < 0 && left.p[0] > 0, spec.id);
    assert.ok(right.yaw < 0 && right.roll > 0 && right.p[0] < 0, spec.id);
    assert.ok(sample(spec, { pitch: 1 }, 60).pitch > sample(spec, { pitch: -1 }, 60).pitch, spec.id);
    for (const rate of [30, 120]) {
      assert.ok(aircraftDistance(sample(spec, { turn: 1 }, rate).p, right.p) < 1e-6, spec.id);
    }
  }
});

test('a loaded aircraft pushes back repeatedly and can taxi, clear the runway, and take off', () => {
  const a = createAirportAircraft(specs[0], [4, 0.04, -130]);
  const b = createAirportAircraft(specs[1], [92, 0.04, -130]);
  assert.equal(toggleAirportPushback(a), true);
  for (let i = 0; i < 1600 && a.pushRemaining; i++) tick(a);
  assert.ok(Math.abs(a.p[2] + 195) < 0.04);
  assert.equal(a.brake, true);
  assert.equal(toggleAirportPushback(a, 5), true);
  for (let i = 0; i < 130 && a.pushRemaining; i++) tick(a);
  assert.ok(Math.abs(a.p[2] + 200) < 0.04);
  assert.deepEqual(b.p, [92, 0.04, -130]);
  assert.ok(b.parked && b.paxOpen);

  Object.assign(a, { p: [-1140, 0.04, -470], yaw: Math.PI / 2, brake: false, body: null, flaps: 2 });
  let throttle = { throttle: 1, pitch: 0 };
  for (let i = 0; i < 3000 && a.grounded && a.p[0] < 1250; i++) {
    throttle = { throttle: 1, pitch: a.v >= 55 ? 1 : 0 };
    tick(a, throttle);
  }
  assert.equal(a.grounded, false);
  assert.ok(a.p[0] < 1250);
  assert.ok(a.v > 50);
});

test('V18 partial-gear touchdown preserves speed and lateral momentum through gradual braking and restart', () => {
  const a = createAirportAircraft(specs[0], [-900, 0.08, -470], Math.PI / 2, false);
  Object.assign(a, { pitch: 0.02, throttle: 0.2, engine: 0.2, flaps: 3, brake: false, grounded: false });
  resetAirportFlightBody(a, [68, -2, 3]);
  a.body!.gear = 0.87;
  for (let i = 0; i < 30 && !a.grounded; i++) tick(a);
  assert.equal(a.grounded, true);
  assert.ok(a.touchdown?.runway && a.touchdown.partialGear! < 0.90);
  assert.ok(a.v > 60);
  assert.ok(a.damage > 0 && a.damage < 5);
  assert.ok(a.body!.vel[2] > 2);
  assert.equal(a.brake, false);

  const initialV = a.v;
  tick(a, { throttle: -1, brake: true });
  assert.ok(a.v < initialV && a.v > initialV - 2);
  for (let i = 0; i < 2000 && a.v > 0.25; i++) tick(a, { throttle: -1, brake: true });
  assert.ok(a.v <= 0.25);
  assert.equal(a.brake, false);
  for (let i = 0; i < 300; i++) tick(a, { throttle: 1 });
  assert.ok(a.v > 3);
});

test('collision witnesses reject a new obstacle and recover back to taxi under host terrain', () => {
  const a = createAirportAircraft(specs[0], [0, 4.02, -220], 0, false);
  Object.assign(a, { brake: false, v: 10 });
  const hitPlane = (q: AirportAircraft) => q.p[2] > -219.95 ? ['terminal-wall'] : [];
  stepAirportAircraft(a, 1 / 60, stand, { ground: () => 4, collisions: hitPlane });
  assert.deepEqual(a.lastCollision?.keys, ['terminal-wall']);
  assert.ok(a.damage > 0);
  assert.equal(a.p[2], -220);
  const proxies: number[] = [];
  visitAirportAircraftProxies(a, (p, radius, height) => proxies.push(p[1], radius, height));
  assert.ok(proxies.length > 40 && proxies.every(Number.isFinite));
  a.v = 0;
  resetAirportFlightBody(a);
  for (let i = 0; i < 500; i++) tick(a, { throttle: 1 });
  assert.ok(a.p[2] > -219.95 && a.v > 2);
});

test('flaps and gear articulate while a bail-out retains flight momentum and lands on host terrain', () => {
  const a = createAirportAircraft(specs[0], [0, 240, -300], 0, false);
  Object.assign(a, { grounded: false, brake: false, flaps: 3, gear: false, throttle: 0.25, engine: 0.25 });
  resetAirportFlightBody(a, [10, -3, 65]);
  const parachute = createAirportParachute(a);
  assert.deepEqual(parachute.vel, [10, -3, 65]);
  for (let i = 0; i < 65; i++) tick(a);
  assert.ok(Math.abs(getAirportAircraftJoint(a, 'flapR')!.angle) > 0.5);
  assert.ok(getAirportAircraftJoint(a, 'nosegear')!.angle > 1);
  assert.ok(getAirportFlightReadings(a).ias > 30);
  for (let i = 0; i < 4800 && !parachute.landed; i++) {
    stepAirportParachute(parachute, 1 / 60, { forward: 1, turn: i < 80 ? 1 : 0, deploy: i === 10 }, { ground: () => 18 });
  }
  assert.ok(parachute.opened && parachute.landed);
  assert.equal(parachute.p[1], 18);
});


test('pilot keyboard maps the arrow directions and uses S for controlled reverse taxi', () => {
  const aircraft = createAirportAircraft(specs[0], [0, .02, 0], 0, false);
  aircraft.brake = false;
  const downLeft = readAirportPilotInput(new Set(['ArrowDown','ArrowLeft','KeyW']), aircraft);
  assert.equal(downLeft.pitch, 1);
  assert.equal(downLeft.turn,-1);
  assert.equal(downLeft.throttle,1);
  const upRight = readAirportPilotInput(new Set(['ArrowUp','ArrowRight']), aircraft);
  assert.equal(upRight.pitch,-1);
  assert.equal(upRight.turn,1);
  const reverse = new Set(['KeyS']);
  let fastest = 0;
  for (let i = 0; i < 480; i++) {
    stepAirportAircraft(aircraft, 1/60, readAirportPilotInput(reverse, aircraft), { ground: () => 0 });
    fastest = Math.max(fastest, aircraft.v);
    if (i === 299) assert.ok(aircraft.p[2] < -1 && aircraft.v > .5, 'S should move the aircraft after the engines spool');
  }
  assert.ok(aircraft.p[2] < -3 && fastest < 4, JSON.stringify({ p: aircraft.p, fastest }));
  aircraft.grounded=false;
  assert.equal(readAirportPilotInput(reverse,aircraft).throttle,-1);
  assert.equal(readAirportPilotInput(reverse,aircraft).reverseTaxi,false);
});
