import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AirportNavigation, type AirportNavigationData } from './airportNavigation';
import { getVehicleCollision } from './collisions';
import { POLICE_SPECS } from './policeModels';
import { AIRPORT_V27_ORIGIN, AIRPORT_V27_YAW, airportHeadingToWorldYaw, airportToWorld, worldToAirport } from './airportV27Placement';
import { getRoadNetwork } from './roadNetwork';
import { endNode, lanePoint, makeTurnPath, outgoingLanes, sampleTurnPath, type LanePoint, type LaneRef } from './laneGraph';
import { getDriveSurfaceHeight } from './terrain';
import { getNaturalHeight, getSignedIslandDistance } from './terrainBase';
import { AIRPORT_LAYOUT } from './worldData';

test('V27 fits the host airport plot at full size, with a level runway and land below both thresholds', () => {
  const ol = AIRPORT_LAYOUT.runways[0];
  assert.equal(ol.length, 2500);
  assert.equal(ol.width, 45);
  const west = airportToWorld(-1250, 0.02, -470);
  const east = airportToWorld(1250, 0.02, -470);
  assert.ok(Math.abs(Math.hypot(east.x - west.x, east.z - west.z) - 2500) < 1e-8);
  for (let localX = -1250; localX <= 1250; localX += 50) {
    const sample = airportToWorld(localX, 0.02, -470);
    const local = worldToAirport(sample.x, sample.y, sample.z);
    assert.ok(Math.abs(local.x - localX) < 1e-8);
    assert.ok(Math.abs(local.z + 470) < 1e-8);
    assert.ok(getSignedIslandDistance(sample.x, sample.z) > 400);
    assert.ok(Math.abs(getNaturalHeight(sample.x, sample.z) - (AIRPORT_V27_ORIGIN.y - 0.08)) < 0.02);
  }
  const eastHeading = airportHeadingToWorldYaw(90);
  assert.ok(Math.abs(Math.sin(eastHeading) - (east.x - west.x) / 2500) < 1e-8);
  assert.ok(Math.abs(Math.cos(eastHeading) - (east.z - west.z) / 2500) < 1e-8);
});

test('all three V27 gates retain authored positions and give bidirectional access to the island', () => {
  const net = getRoadNetwork();
  const portalMetadata = [
    ['airport-v27-R21', [-1510, 0.03, 320]],
    ['N_AIR_TERMINAL', [1510, 0.03, 315]],
    ['airport-v27-R78', [-180, 0.03, 650]],
  ] as const;
  const exterior = new Set<string>();
  for (const [gate, local] of portalMetadata) {
    const expected = airportToWorld(local[0], local[1], local[2]);
    const node = net.nodes[gate];
    assert.ok(Math.hypot(node.x - expected.x, node.z - expected.z) < 1e-7);
    assert.equal(net.nodeElevations[gate], expected.y);
    assert.ok(getSignedIslandDistance(node.x, node.z) > 90);
    assert.equal(getDriveSurfaceHeight(node.x, node.z).onRoad, true);
    const approaches = net.edges.flatMap((e, i) => {
      const dir = e.def.to === gate ? 1 : e.def.from === gate ? -1 : null;
      return dir === null ? [] : [{ edgeIndex: i, dir, lane: 0 } as const];
    });
    assert.equal(approaches.length, 2, gate);
    for (const lane of approaches) {
      const incoming = net.edges[lane.edgeIndex];
      const outgoing = outgoingLanes(net, lane).filter(next => next.edgeIndex !== lane.edgeIndex);
      assert.ok(outgoing.some(next => !!net.edges[next.edgeIndex].def.airportPavement !== !!incoming.def.airportPavement), gate);
      if (!incoming.def.airportPavement) exterior.add(incoming.def.id);
    }
  }

  const start: LaneRef = { edgeIndex: net.edges.findIndex(e => e.def.from === 'N_AIRPORT_W'), dir: -1, lane: 0 };
  const visited = new Set<string>();
  const reachable = new Set<string>();
  const pending = [start];
  for (let i = 0; i < pending.length; i++) {
    const lane = pending[i], edge = net.edges[lane.edgeIndex];
    const id = lane.edgeIndex + ':' + lane.dir;
    if (visited.has(id)) continue;
    visited.add(id);
    reachable.add(endNode(edge, lane.dir));
    for (const candidate of outgoingLanes(net, lane)) pending.push(candidate);
  }
  assert.ok(reachable.has('N_CITY_W'));
  assert.ok(reachable.has('N_AIRPORT_S'));
  for (const [gate] of portalMetadata) assert.ok(reachable.has(gate), gate);
  for (const id of exterior) {
    const edge = net.edges.find(e => e.def.id === id)!;
    for (let i = 1; i < edge.samples.length; i++) {
      const a = edge.samples[i - 1], b = edge.samples[i];
      assert.ok(Math.abs(a.y - b.y) / (b.s - a.s) <= 0.094, id);
    }
  }
});

test('host roads and terrain leave the authored runway free', () => {
  const net = getRoadNetwork();
  for (const edge of net.edges) {
    if (edge.def.airportPavement) assert.ok(edge.samples.every(sample => !sample.isBridge), edge.def.id);
    for (const sample of edge.samples) {
      const p = worldToAirport(sample.x, sample.y, sample.z);
      assert.ok(Math.abs(p.x) >= 1265 || Math.abs(p.z + 470) >= 28, edge.def.id);
    }
  }
});


test('the forecourt feeders and both garage approaches clear the largest police vehicle', () => {
  const net = getRoadNetwork();
  const metadata = JSON.parse(readFileSync('public/airport-v27/airport/metadata.json','utf8')) as AirportNavigationData;
  const airport = new AirportNavigation(metadata);
  const vehicle = POLICE_SPECS.response;
  const edges = [
    'airport-v27-road-R3-R11-to-R11', 'airport-v27-road-R7-R8-to-R8',
    'airport-v27-road-R11-R24-to-R23', 'airport-v27-road-R13-R26-to-R25',
  ];

  function check(p: LanePoint, edgeId: string) {
    // The lane graph reports the vehicle's suspension centre, 0.8 m above road grade.
    const local = worldToAirport(p.x,p.y-.8,p.z);
    const yaw = Math.atan2(-p.tx,-p.tz);
    for (const [minX,minZ,maxX,maxZ,minY,maxY] of airport.nearbyColliders(local.x,local.z,5)) {
      if (minY >= local.y+vehicle.height || maxY <= local.y+.22) continue;
      const center = airportToWorld((minX+maxX)*.5,0,(minZ+maxZ)*.5);
      const blocked = getVehicleCollision(p.x,p.z,yaw,vehicle.width*.5,vehicle.length*.5,{
        x:center.x,z:center.z,yaw:AIRPORT_V27_YAW,halfWidth:(maxX-minX)*.5,halfDepth:(maxZ-minZ)*.5,
      });
      assert.equal(blocked,null,`${edgeId} at V27 x=${local.x.toFixed(2)}, z=${local.z.toFixed(2)}`);
    }
  }

  for (const id of edges) {
    const edgeIndex = net.edges.findIndex(edge => edge.def.id === id);
    assert.ok(edgeIndex >= 0,id);
    const length = net.edges[edgeIndex].totalLength;
    const approach = Math.min(18,length*.25);
    for (const dir of [1,-1] as const) {
      const lane: LaneRef = {edgeIndex,dir,lane:0};
      for (let s=approach;s<=length-approach;s+=.5) check(lanePoint(net,lane,s),id);
      for (const next of outgoingLanes(net,lane)) {
        const turn = makeTurnPath(net,lane,next);
        const steps = Math.ceil(turn.length/.5);
        for (let i=0;i<=steps;i++) check(sampleTurnPath(turn,i/steps),id);
      }
    }
  }
});
