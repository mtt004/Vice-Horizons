import test from 'node:test';
import assert from 'node:assert/strict';
import { endNode, outgoingLanes, type LaneRef } from './laneGraph';
import { getRoadNetwork } from './roadNetwork';
import { getCartographicRoadStyle } from './mapRenderer';
import { getJunctionFootprint } from './junctionBuilder';
import { getNaturalHeight } from './terrainBase';
import { isPortoReplacementArea } from './portoPlacement';
import { PORTO_MAP_FOOTPRINTS, PORTO_PEDESTRIAN_PASSAGES, PORTO_PLAYER_SPAWN } from './portoRoads';
import { RoadRoutePlanner } from './routePlanner';
import { getDriveSurfaceHeight } from './terrain';

test('Porto preserves production roads, exact endpoints and the spawn', () => {
  const net = getRoadNetwork();
  const roads = net.edges.filter(edge => edge.def.porto);
  assert.equal(roads.length, 228);
  assert.equal(PORTO_PEDESTRIAN_PASSAGES.length, 3);
  assert.equal(PORTO_MAP_FOOTPRINTS.length, 2485);
  assert.equal(roads.filter(edge => edge.def.porto?.structure === 'tunnel').length, 1);
  assert.equal(roads.filter(edge => edge.def.porto?.layer === 1).length, 5);
  for (const edge of roads) {
    assert.equal(edge.samples.length, edge.def.porto!.elevations.length);
    const a = edge.samples[0], b = edge.samples.at(-1)!;
    assert.ok(Math.abs(a.y - net.nodeElevations[edge.def.from]) < 1e-4);
    assert.ok(Math.abs(b.y - net.nodeElevations[edge.def.to]) < 1e-4);
  }
  const spawn = PORTO_PLAYER_SPAWN;
  const surface = getDriveSurfaceHeight(spawn.x, spawn.z, spawn.y);
  assert.equal(surface.roadName, 'Corso dei Cantieri');
  assert.equal(surface.onRoad, true);
  assert.ok(Math.abs(surface.height - spawn.y) <= 0.05);
});

test('traversing authored directed lanes connects every native road and the island gateways', () => {
  const net = getRoadNetwork(), routes = new RoadRoutePlanner(net);
  const source = { edgeIndex: net.edges.findIndex(edge => edge.def.id === 'porto-road-5'), dir: 1, lane: 0 } as const;
  const pending: LaneRef[] = [source];
  const seen = new Set<string>();
  for (let i = 0; i < pending.length; i++) {
    const arrival = pending[i];
    const key = `${arrival.edgeIndex}:${arrival.dir}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const from = net.edges[arrival.edgeIndex];
    const turns = net.nodes[endNode(from, arrival.dir)].portoTurns;
    for (const exit of outgoingLanes(net, arrival)) {
      const to = net.edges[exit.edgeIndex];
      if (from.def.porto && to.def.porto && from !== to) {
        assert.ok(turns?.some(([road, dir, next, nextDir]) =>
          road === from.def.porto!.id && dir === arrival.dir && next === to.def.porto!.id && nextDir === exit.dir));
      }
      pending.push(exit);
    }
  }
  for (const [edgeIndex, edge] of net.edges.entries()) {
    if (!edge.def.porto && !edge.def.id.startsWith('porto-gateway')) continue;
    assert.ok(seen.has(`${edgeIndex}:1`) && seen.has(`${edgeIndex}:-1`), edge.def.id);
  }
  for (const name of ['N_AIRPORT_W', 'N_MARINA_W', 'N_PORT_N', 'N_EL_PINAR', 'N_DORADA_S']) {
    assert.ok(routes.nextLane(source, name), name);
  }
});

test('legacy road centerlines are removed inside the production footprint and gateways have drivable grades', () => {
  const net = getRoadNetwork();
  for (const { def, samples } of net.edges) {
    if (def.porto) continue;
    if (!def.id.startsWith('porto-gateway')) {
      assert.ok(samples.every(({ x, z }) => !isPortoReplacementArea(x, z)), def.id);
      continue;
    }
    for (let index = 1; index < samples.length; index++) {
      const a = samples[index - 1], b = samples[index];
      assert.ok(Math.abs((b.y - a.y) / (b.s - a.s)) <= 0.094, def.id);
    }
  }
});

test('Porto approaches meet every surveyed perimeter crossing at a shared elevation', () => {
  const net = getRoadNetwork();
  const crossings = [
    ['porto-north-historic-junction', 'north', 'urb-historic-cross'],
    ['porto-north-gran-via-junction', 'north', 'urb-downtown-ave-w'],
    ['porto-north-ring-junction', 'north', 'urb-cross-town-west'],
    ['porto-north-island-junction', 'north', 'urb-city-market-axis'],
    ['porto-west-waterfront-junction', 'west', 'urb-historic-waterfront'],
  ] as const;
  for (const [id, side, exterior] of crossings) {
    const approaches = net.edges.flatMap((edge, edgeIndex) => {
      const dir = edge.def.to === id ? 1 : edge.def.from === id ? -1 : null;
      return dir === null ? [] : [{ edge, lane: { edgeIndex, dir, lane: 0 } as LaneRef }];
    });
    assert.ok(approaches.length >= 3, id);
    assert.ok(getJunctionFootprint(net, id).length >= 4, id);
    for (const { edge, lane } of approaches) {
      const onGateway = edge.def.id.startsWith('porto-gateway-' + side);
      const targets = outgoingLanes(net, lane);
      assert.ok(targets.some(out => net.edges[out.edgeIndex].def.id.startsWith(onGateway ? exterior : 'porto-gateway-' + side)), id);
      const endpoint = lane.dir === 1 ? edge.samples.at(-1)! : edge.samples[0];
      assert.equal(endpoint.y, net.nodeElevations[id]);
      assert.equal(endpoint.isBridge, false);
    }
  }
});

test('all three approach decks clear the imported terrain', () => {
  const net = getRoadNetwork();
  for (const side of ['north', 'west', 'east']) {
    const edge = net.edges.find(e => e.def.id === 'porto-gateway-' + side)!;
    for (let s = 7; s < edge.totalLength; s += 1) {
      const { x, y, z } = net.sampleAt(edge, s);
      if (!isPortoReplacementArea(x, z)) break;
      assert.ok(y + 0.04 > getNaturalHeight(x, z), `${side} deck buried at ${s} m`);
      assert.equal(getDriveSurfaceHeight(x, z, y).onRoad, true);
    }
  }
});

test('the atlas shows a continuous path through all three Porto approaches at island zoom', () => {
  const net = getRoadNetwork();
  const visible = net.edges.filter(edge => getCartographicRoadStyle(edge.def, 32).visible);
  const seen = new Set<string>();
  const pending = ['porto-node-67'];
  for (let i = 0; i < pending.length; i++) {
    const node = pending[i];
    if (seen.has(node)) continue;
    seen.add(node);
    for (const { def } of visible) {
      if (def.from === node) pending.push(def.to);
      else if (def.to === node) pending.push(def.from);
    }
  }
  for (const node of ['porto-node-75', 'porto-node-119', 'N_CITY_C', 'N_MARINA_W', 'N_PORT_N']) {
    assert.ok(seen.has(node), node);
  }
});
