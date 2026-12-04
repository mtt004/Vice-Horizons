import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AirportAirside } from './airportAirside';
import { AirportCircuitTraffic } from './airportCircuitTraffic';
import { getNaturalHeight } from './terrainBase';
import { airportToWorld } from './airportV27Placement';
import { type AirportAircraftSpec } from './airportFlight';

const models = (JSON.parse(readFileSync('public/airport-v27/airport/metadata.json','utf8')) as
  { aircraftV7: { models: AirportAircraftSpec[] } }).aircraftV7.models;
const playerAway = [0, 0, 105] as const;
const runwayOccupied = [0,0,-470] as const;

test('V27 ground traffic yields near the player and resumes its supplied route',()=>{
  const airside=new AirportAirside([], {instances:[{asset:'bus',position:[-20,0,0],yaw:0,
    route:[[-20,0],[25,0]],speed:8}]});
  for (let i=0;i<30;i++) airside.update(.1,[-20,0,0]);
  assert.equal(airside.visuals()[0].position[0],-20);
  for (let i=0;i<45;i++) airside.update(.1,playerAway);
  assert.ok(airside.visuals()[0].position[0]>-7);
});

test('scheduled traffic repeatedly departs within two minutes, rounds Monte Horizon and lands on the V27 runway', () => {
  const traffic = new AirportCircuitTraffic(models);
  const sectors = new Set<string>();
  let minimumSeparation = Infinity;
  for (let i = 0; i < 1800 * 60; i++) {
    traffic.step(1 / 60, playerAway, []);
    if (i % 15 !== 0) continue;
    for (const aircraft of traffic.aircraft) {
      const [x, y, z] = aircraft.p;
      if (!aircraft.grounded && (Math.abs(x) > 1250 || Math.abs(z + 470) > 60)) {
        const world = airportToWorld(x,y,z);
        assert.ok(world.y - getNaturalHeight(world.x, world.z) > 25,
          `insufficient terrain clearance from ${aircraft.id} at ${aircraft.p}`);
        if (aircraft.id === traffic.aircraft[0].id) {
          if (x < 4700 && z < -9000) sectors.add('west');
          if (z < -13000 && x > 5200 && x < 7300) sectors.add('north');
          if (x > 7800 && z < -9000) sectors.add('east');
        }
      }
      for (const other of traffic.aircraft) {
        if (other !== aircraft) minimumSeparation = Math.min(minimumSeparation,
          Math.hypot(x - other.p[0], y - other.p[1], z - other.p[2]));
      }
    }
  }
  assert.deepEqual([...sectors], ['west', 'north', 'east']);
  assert.ok(minimumSeparation > 42, `traffic separation was ${minimumSeparation}m`);
  assert.ok(traffic.departures.length >= 15 && traffic.arrivals.length >= 11);
  let previousDeparture = 0;
  const reused = new Set<string>();
  for (const departure of traffic.departures) {
    assert.ok(departure.seconds - previousDeparture <= 120);
    previousDeparture = departure.seconds;
    reused.add(departure.aircraft);
  }
  assert.equal(reused.size, 5);
  for (const arrival of traffic.arrivals) {
    assert.ok(Math.abs(arrival.position[0]) < 1250 && Math.abs(arrival.position[2] + 470) < 22.5);
    assert.ok(traffic.departures.some(d => d.aircraft === arrival.aircraft && d.seconds < arrival.seconds));
  }
});

test('a player on the runway delays departures and sends approaching traffic around', () => {
  const traffic = new AirportCircuitTraffic(models);
  const sim = (seconds: number, focus: typeof playerAway | typeof runwayOccupied) => {
    for (let i = 0; i < seconds * 60; i++) traffic.step(1 / 60, focus, []);
  };

  sim(130, runwayOccupied);
  assert.equal(traffic.departures.length, 0);
  sim(385, playerAway);
  assert.ok(traffic.departures.length >= 3);
  sim(70, runwayOccupied);
  assert.equal(traffic.arrivals.length, 0);
  sim(280, playerAway);
  assert.ok(traffic.arrivals.some(a => a.aircraft === traffic.aircraft[0].id));
});
