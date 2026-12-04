import test from 'node:test';
import assert from 'node:assert/strict';
import { getRoadNetwork } from './roadNetwork';
import { populateChunk } from './worldPopulator';
import { buildStreetFrontages, createStreetFrontageAssets, describeStorefront, entranceRows } from './streetFrontage';

test('roadside entrances reach sidewalks without extending into a carriageway', () => {
  const buildings = [...populateChunk(2, 2, 1000).buildings, ...populateChunk(2, 3, 1000).buildings];
  const net = getRoadNetwork();
  let paths = 0;
  for (const building of buildings) {
    const rows = entranceRows(building, net);
    if (!rows.length) continue;
    paths++;
    for (const row of rows) {
      for (const p of row) {
        const road = net.queryNearest(p.x, p.z, 35);
        assert.ok(road && road.dist > road.halfWidth + 0.15);
        assert.ok(Number.isFinite(p.y));
      }
    }
  }
  assert.ok(paths >= 12, `Found ${paths} linked entrances`);
});

test('city blocks mix storefronts with residences and batch their street details', () => {
  const buildings = populateChunk(2, 2, 1000).buildings;
  const shops = buildings.filter(building => describeStorefront(building));
  assert.ok(shops.length >= 12 && shops.length < buildings.length);
  for (const b of shops) {
    const plan = describeStorefront(b)!;
    assert.deepEqual(describeStorefront(b), plan);
    assert.ok(plan.x - plan.width * 0.5 >= -b.width * 0.5);
    assert.ok(plan.x + plan.width * 0.5 <= b.width * 0.5);
  }
  const assets = createStreetFrontageAssets();
  const frontage = buildStreetFrontages(buildings, assets, getRoadNetwork(), 'medium');
  try {
    assert.ok(frontage.group.children.length <= 4);
    assert.ok(frontage.group.getObjectByName('Paved entrances'));
    assert.ok(frontage.group.getObjectByName('Shop signs'));
    assert.ok(frontage.group.getObjectByName('Storefront and side-wall glass'));
  } finally {
    frontage.geometries.forEach(geometry => geometry.dispose());
    assets.dispose();
  }
});
