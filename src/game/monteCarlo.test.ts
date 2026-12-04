import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { getRoadNetwork } from './roadNetwork';
import { MONTE_GATE, monteToWorld, monteWeight } from './monteCarloPlacement';
import { MonteCarloPhysics, type MontePhysicsData } from './monteCarloPhysics';
import { getNaturalHeight } from './terrainBase';
import { createLayeredCanopyGeometry } from './vegetationMeshes';

const assets = 'public/monte-carlo-v19/';
const read = <T>(file: string) => JSON.parse(readFileSync(assets+file,'utf8')) as T;

test('Monte Carlo public approach meets the authored road above water and outside building bounds',()=>{
  const physics=new MonteCarloPhysics(read<MontePhysicsData>('physics.json'));
  const edge=getRoadNetwork().edges.find(value=>value.def.id==='mtn-punta-montana-spur')!;
  const endpoint=edge.samples.at(-1)!;
  assert.ok(Math.hypot(endpoint.x-MONTE_GATE.x,endpoint.z-MONTE_GATE.z)<.02);
  assert.ok(Math.abs(endpoint.y-MONTE_GATE.y)<.02);
  assert.ok(endpoint.tx>.97);
  const inside=physics.roadAt(endpoint.x+8,endpoint.z+.58,endpoint.y);
  assert.ok(inside);
  assert.ok(inside.name.includes('Boulevard d Italie'));
  assert.ok(Math.abs(inside.height-endpoint.y)<.5);
  for (const point of edge.samples.slice(-20)) {
    const candidates: Parameters<typeof physics.appendColliders>[2]=[];
    physics.appendColliders(point.x,point.z,candidates);
    assert.ok(candidates.every(box=>!('halfWidth' in box) || Math.abs(box.x-point.x)>box.halfWidth+2 ||
      Math.abs(box.z-point.z)>box.halfDepth+2 || (box.maxY ?? Infinity)<point.y));
  }
  const berth=monteToWorld(-383.71,0,-3.98);
  assert.ok(getNaturalHeight(berth.x,berth.z)<0);
  assert.equal(monteWeight(100,4100),0);
  assert.equal(monteWeight(-6200,3260),0);
});

test('Monte Carlo streams individual V19 packs and keeps all vessels independent',()=>{
  const tiles=read<{packs:string[]}[]>('tiles.json');
  const packs=tiles.flatMap(tile=>tile.packs);
  assert.equal(new Set(packs).size,packs.length);
  assert.ok(packs.length>500);
  assert.ok(packs.every(file=>statSync(assets+file).size<4*1024*1024));
  const boats=read<{id:string;collisionHull:string;activation:string}[]>('marine.json');
  assert.equal(new Set(boats.map(boat=>boat.id)).size,826);
  assert.ok(boats.every(boat=>boat.activation.startsWith('disabled') && statSync(assets+boat.collisionHull).size>0));
  const manifest=read<{activation:{trafficAI:boolean;boatPhysics:boolean;autoSpawn:boolean}}>('Integration_Manifest.json');
  assert.equal(manifest.activation.trafficAI,false);
  assert.equal(manifest.activation.boatPhysics,false);
  assert.equal(manifest.activation.autoSpawn,false);
});

test('Monte Carlo canopy keeps a trunk and a lower triangle budget as it recedes', () => {
  const near = createLayeredCanopyGeometry(true);
  const far = createLayeredCanopyGeometry(true, false);
  near.computeBoundingBox();
  far.computeBoundingBox();
  assert.equal(near.boundingBox!.min.y, -.5);
  assert.equal(far.boundingBox!.min.y, -.5);
  assert.ok(Math.abs(near.boundingBox!.max.y - far.boundingBox!.max.y) < .001);
  const nearTriangles = near.getAttribute('position').count / 3;
  const farTriangles = far.getAttribute('position').count / 3;
  assert.ok(nearTriangles <= 120 && farTriangles <= 75 && farTriangles < nearTriangles);
  assert.equal(far.getAttribute('color').count, far.getAttribute('position').count);
  near.dispose();
  far.dispose();
});
