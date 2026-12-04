import test from 'node:test';
import assert from 'node:assert/strict';
import { getCityDistrictAt, kmToWorld } from './worldData';
import { makeMediterraneanBuilding } from './architectureStyles';
import { getRoadParcelsForChunk } from './parcelGenerator';
import { footprintsOverlap } from './urbanBlocks';
import { getRoadNetwork } from './roadNetwork';
import { populateChunk } from './worldPopulator';
import { getSignedIslandDistance } from './terrainBase';
import { CIVIC_PLAZAS, isCivicGroundReserved, civicGroundConflictsFootprint } from './urbanPlazas';

// A zoning regression test: the historic harbour can no longer be surrounded by office towers.
test('v8 downtown uses Mediterranean rather than modern glass tower zoning', () => {
  assert.equal(getCityDistrictAt(...kmToWorld(9.3, 7.15))?.buildingType, 'oldtown');
});

test('v8 residential building profiles stay low rise and deterministic', () => {
  const sample = makeMediterraneanBuilding('urb-block:0:1', 'downtown', 'oldtown');
  assert.deepEqual(sample, makeMediterraneanBuilding('urb-block:0:1', 'downtown', 'oldtown'));
  assert.ok(sample.floors >= 3 && sample.floors <= 6);
  assert.ok(sample.height < 23);
  for (const district of ['ciudad-vieja','downtown','marina','coral-bay','san-isidro','west-suburbs']) {
    for (let i = 0; i < 90; i++) {
      const b = makeMediterraneanBuilding(`sample-${i}`, district, 'oldtown');
      assert.ok(b.height <= 23, `${district} created ${b.height}m tower`);
      assert.ok(b.width >= 6 && b.depth >= 8);
    }
  }
});

test('v8 Mediterranean grammar produces real architectural diversity', () => {
  const variants = new Set(Array.from({length: 64},(_,i) => {
    const b = makeMediterraneanBuilding(`house-${i}`, 'ciudad-vieja','oldtown');
    return `${b.floors}/${b.roofStyle}/${b.windowBays}/${b.doorOffset}/${b.shutterColor}/${b.facadeColor}`;
  }));
  assert.ok(variants.size >= 45, `Only ${variants.size} different designs`);
});

test('v8 footprint overlap uses oriented rectangular geometry rather than diagonal circles', () => {
  const a = {x:0,z:0,yaw:0,width:9,depth:16};
  assert.equal(footprintsOverlap(a,{...a,x:9.8},0.25),false,'side-by-side houses can have close frontages');
  assert.equal(footprintsOverlap(a,{...a,x:8.9},0.25),true,'wall intersection prohibited');
  assert.equal(footprintsOverlap(a,{...a,x:40},0.25),false,'distant houses must be independent');
  assert.equal(footprintsOverlap(a,{...a,yaw:Math.PI/3,x:4},0.25),true,'rotated house intersects');
});

test('v8 city road parcel spacing supports traditional narrow townhouse frontages', () => {
  const parcels = [...getRoadParcelsForChunk(-1,3),...getRoadParcelsForChunk(-1,4),...getRoadParcelsForChunk(0,3),...getRoadParcelsForChunk(0,4)];
  const urban = parcels.filter(p => p.roadId.startsWith('urb-') && getCityDistrictAt(p.x,p.z)?.id === 'ciudad-vieja');
  assert.ok(urban.length >= 8, `Only ${urban.length} historic parcels`);
});

test('v8 historic neighborhood streets are registered in the canonical drivable network', () => {
  const ids = new Set(getRoadNetwork().edges.map(edge => edge.def.id));
  assert.ok(ids.has('urb-historic-waterfront'));
  assert.ok(ids.has('urb-city-market-axis'));
});


test('built houses outside the replacement city retain architectural specifications', () => {
  const chunks = [[-4,4]] as const;
  const houses = chunks.flatMap(([cx,cz]) => populateChunk(cx,cz,1000).buildings)
    .filter(b => b.archetype !== 'warehouse' && b.archetype !== 'lighthouse');
  assert.ok(houses.length >= 15, `Only ${houses.length} urban homes in sampled square`);
  for (const b of houses) {
    assert.ok(b.architecture, `Missing geometry spec near ${b.x},${b.z}`);
    assert.ok(b.height <= 23, `Skyscraper remained: ${b.height}m`);
    assert.ok(b.architecture!.windowBays >= 2);
  }
  for (let i=0; i<houses.length; i++) {
    for (let j=i+1; j<houses.length; j++) {
      if (Math.abs(houses[i].x-houses[j].x)>70 || Math.abs(houses[i].z-houses[j].z)>70) continue;
      assert.equal(footprintsOverlap(houses[i],houses[j],0.05),false,
        `Urban houses overlap: ${houses[i].x.toFixed(0)},${houses[i].z.toFixed(0)} / ${houses[j].x.toFixed(0)},${houses[j].z.toFixed(0)}`);
    }
  }
});


test('v8 new local streets stay on solid land, never turn into floating sea roads', () => {
  const newlyPlanned = getRoadNetwork().edges.filter(edge =>
    edge.def.id.startsWith('urb-ciudad-') ||
    ['urb-historic-waterfront','urb-historic-cross','urb-city-market-axis','urb-city-internal-lane','urb-port-market'].includes(edge.def.id));
  assert.ok(newlyPlanned.length>=9);
  for(const road of newlyPlanned) for(const point of road.samples) {
    assert.ok(getSignedIslandDistance(point.x,point.z)>=27,
      `New street ${road.def.id} lies in water or surf: ${point.x.toFixed(0)}, ${point.z.toFixed(0)}`);
  }
});


test('the old plaza stays out of the rendered city and Porto retains its pedestrian-only passages', () => {
  const { isPortoReplacementArea } = require('./portoPlacement') as typeof import('./portoPlacement');
  const { PORTO_PEDESTRIAN_PASSAGES } = require('./portoRoads') as typeof import('./portoRoads');
  assert.ok(CIVIC_PLAZAS.length>0);
  assert.ok(CIVIC_PLAZAS.some(plaza => isPortoReplacementArea(plaza.x, plaza.z)));
  assert.equal(PORTO_PEDESTRIAN_PASSAGES.length, 3);
  assert.ok(PORTO_PEDESTRIAN_PASSAGES.every(path => path.length > 2 && path.every(point => isPortoReplacementArea(...point))));
  assert.ok(getRoadNetwork().edges.filter(road => road.def.porto).every(road => road.def.porto!.structure !== 'pedestrian'));
});
