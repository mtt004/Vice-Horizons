import { strict as assert } from 'node:assert';
import test from 'node:test';
import {
  isPortoReplacementArea, portoAnalyticHeight, portoCoastZ, portoGroundHeight, portoToWorld, portoWaterlineZ, worldToPorto,
} from './portoPlacement';
import { getNaturalHeight, getSignedIslandDistance } from './terrainBase';
import { getDriveSurfaceHeight, setPortoSurfaceQuery } from './terrain';
import { isReplacedCityDistrict } from './worldData';

test('Porto Ventura uses one rigid metre-scale transform for geometry, collision and navigation', () => {
  const local = { x: -715.32, y: 14.7, z: 872.76 };
  const world = portoToWorld(local.x, local.y, local.z);
  const recovered = worldToPorto(world.x, world.y, world.z);
  assert.ok(Math.hypot(recovered.x - local.x, recovered.y - local.y, recovered.z - local.z) < 1e-8);
  const ahead = portoToWorld(local.x + 17, local.y, local.z);
  assert.ok(Math.abs(Math.hypot(ahead.x - world.x, ahead.z - world.z) - 17) < 1e-8);
  assert.ok(isPortoReplacementArea(world.x, world.z, -14));
  assert.equal(isPortoReplacementArea(-5000, 3000), false);
});

test('authoritative ground and sea are preserved and the boundary blends into the surrounding island', () => {
  // Recorded at exact grid coordinates in collision/terrain-heightfield.f32.
  for (const [x, z, height] of [[0, 0, 6.3818464], [-500, -750, 59.0737], [650, -680, 47.674084], [200, 650, 3.2]]) {
    assert.ok(Math.abs(portoAnalyticHeight(x, z) - height) < 1e-5);
  }
  const coast = portoCoastZ(0);
  const sea = portoToWorld(0, 0, coast + 35);
  assert.ok(getSignedIslandDistance(sea.x, sea.z) < 0 && getNaturalHeight(sea.x, sea.z) < 0);
  assert.ok(portoGroundHeight(-563, 155) < 0);
  for (const side of [-1, 1]) {
    const inside = portoToWorld(side * 999.9, 0, -450);
    const outside = portoToWorld(side * 1000.1, 0, -450);
    assert.ok(Math.abs(getNaturalHeight(inside.x, inside.z) - getNaturalHeight(outside.x, outside.z)) < 0.12);
  }
  assert.ok(isReplacedCityDistrict(0, 2500));
  assert.ok(isReplacedCityDistrict(0, 5000));
  assert.equal(isReplacedCityDistrict(-5000, 3500), false);
});

test('drive surface passes the current deck height in Porto coordinates', () => {
  const world = portoToWorld(20, 24, 100);
  setPortoSurfaceQuery((x, z, y) => {
    assert.ok(Math.hypot(x - 20, z - 100) < 1e-8);
    if (y < 18) return { height: 12, roadId: 0, layer: -1, structure: 'tunnel', material: 'asphalt' };
    return { height: 24, roadId: 0, layer: 1, structure: 'viaduct', material: 'asphalt' };
  });
  try {
    const upper = getDriveSurfaceHeight(world.x, world.z, world.y);
    const lower = getDriveSurfaceHeight(world.x, world.z, 12);
    assert.equal(upper.height, 24);
    assert.equal(lower.height, 12);
    assert.equal(upper.onBridge, true);
    assert.equal(lower.onBridge, false);
  } finally {
    setPortoSurfaceQuery(undefined);
  }
});

test('the waterline sampler follows the authored beach while retaining the seawall elsewhere', () => {
  const beach = portoWaterlineZ(760);
  assert.ok(beach > portoCoastZ(760) + 20);
  assert.ok(portoGroundHeight(760, beach - .15) > 0);
  assert.ok(portoGroundHeight(760, beach + .15) < 0);
  assert.equal(portoWaterlineZ(-400), portoCoastZ(-400));
});
