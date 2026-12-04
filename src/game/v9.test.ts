import test from 'node:test';
import assert from 'node:assert/strict';
import { getRoadNetwork } from './roadNetwork';
import { ROAD_EDGES, kmToWorld } from './worldData';
import { getSignedIslandDistance } from './terrainBase';
import { getGeneratedUrbanRoads } from './urbanRoadGenerator';
import { CITY_PARKS, HARBOR_FACILITIES, isInsideProtectedCitySpace } from './cityBlueprint';
import { getRoadParcelsForChunk } from './parcelGenerator';
import { populateChunk } from './worldPopulator';
import { buildCityParks } from './urbanParks';
import { buildPortFacilities } from './ports';
import { DeliveryActivity } from './activitySystem';
import { getDistantCityBuildingsForChunk } from './cityHorizon';

const urbanIds = new Set(['downtown', 'ciudad-vieja', 'eastern-city']);
test('v9 map blueprint declares multiple protected parks and genuinely distinct ports', () => {
  assert.ok(CITY_PARKS.length >= 5, 'Several city parks must be mapped');
  assert.ok(HARBOR_FACILITIES.length >= 3, 'Main cargo harbour, marina and small fishing port are required');
  for (const park of CITY_PARKS) {
    assert.equal(isInsideProtectedCitySpace(park.x, park.z), true);
    assert.ok(getSignedIslandDistance(park.x,park.z) > 60);
  }
});

test('v9 city streets are deterministic and extend the canonical shared navigation network', () => {
  const gen=getGeneratedUrbanRoads();
  assert.ok(gen.edges.length >= 130, `Only ${gen.edges.length} generated local streets`);
  assert.deepEqual(gen.edges.map(e=>e.id),getGeneratedUrbanRoads().edges.map(e=>e.id));
  const net=getRoadNetwork();
  assert.ok(net.edges.length>ROAD_EDGES.length+100);
  const { isPortoReplacementArea } = require('./portoPlacement') as typeof import('./portoPlacement');
  const { sampleRoadCenterline } = require('./roadTopology') as typeof import('./roadTopology');
  const { ROAD_NODES } = require('./worldData') as typeof import('./worldData');
  const outside = ROAD_EDGES.filter(edge => sampleRoadCenterline(edge, ROAD_NODES[edge.from], ROAD_NODES[edge.to])
    .every(([x, z]) => !isPortoReplacementArea(x, z, 26)));
  assert.ok(outside.length > 25);
  for (const edge of outside) assert.ok(net.edges.some(e => e.def.id === edge.id), `Island road lost: ${edge.id}`);
  assert.equal(net.edges.filter(edge => edge.def.porto).length, 228);
  assert.ok(net.edges.filter(edge => edge.def.id.startsWith('porto-gateway-')).length >= 3);
  assert.ok(gen.edges.some(e=>e.from.startsWith('N_CITY_') || e.to.startsWith('N_CITY_')), 'Connect new streets to original city junctions');
});

test('v9 generated metropolitan road segments stay on island land outside public parks', () => {
  const net=getRoadNetwork();
  for(const edge of net.edges.filter(e=>e.def.id.startsWith('v9-'))) {
    for(const p of edge.samples) {
      assert.ok(getSignedIslandDistance(p.x,p.z)>35,`${edge.def.id} over sea at ${p.x},${p.z}`);
      assert.equal(isInsideProtectedCitySpace(p.x,p.z,6),false,`${edge.def.id} passes through city park`);
    }
  }
});

test('v9 historic blocks gain significantly more street-frontage opportunities', () => {
  let count=0;
  for(let cx=-4;cx<=2;cx++)for(let cz=3;cz<=5;cz++) {
    count+=getRoadParcelsForChunk(cx,cz).filter(p=>p.roadId.startsWith('v10-')).length;
  }
  assert.ok(count>180,`Only ${count} new historic frontage opportunities`);
});

test('v9 construction respects reserved parks across district chunk boundaries', () => {
  for(const park of CITY_PARKS){
    const cx=Math.floor(park.x/1000),cz=Math.floor(park.z/1000);
    for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++) {
      const b=populateChunk(cx+dx,cz+dz,1000).buildings;
      assert.equal(b.some(v=>isInsideProtectedCitySpace(v.x,v.z,Math.min(v.width,v.depth)*0.4)),false);
    }
  }
});


test('v9 parks and harbours create renderable shared geometries', () => {
  const parks=buildCityParks();
  const ports=buildPortFacilities();
  assert.ok(parks.group.children.length>=3);
  assert.ok(ports.group.children.length>=3);
  assert.ok(parks.geometries.length && ports.geometries.length);
  parks.dispose();ports.dispose();
});

test('v9 island delivery job advances only by visiting actual checkpoints at reasonable speed',()=>{
  const job=new DeliveryActivity();
  assert.equal(job.status().state,'idle');
  job.start();
  const first=job.status().target!;
  assert.equal(job.update(first.x+500,first.z,0),false);
  assert.equal(job.update(first.x,first.z,100),false);
  assert.equal(job.update(first.x,first.z,0),true);
  const second=job.status().target!;
  assert.notEqual(first.id,second.id);
  job.cancel();
  assert.equal(job.status().state,'idle');
});


test('v9 distant city silhouettes are deterministic, coastal-safe and stay clear of parks',()=>{
  const sample=getDistantCityBuildingsForChunk(-4,4);
  assert.ok(sample.length>10,`Only ${sample.length} distant-city structures`);
  assert.deepEqual(sample,getDistantCityBuildingsForChunk(-4,4));
  for(const p of sample){
    assert.ok(Number.isFinite(p.y+p.height+p.width+p.depth));
    assert.ok(getSignedIslandDistance(p.x,p.z)>20);
    assert.equal(isInsideProtectedCitySpace(p.x,p.z,8),false);
  }
});

test('v9 complete urban blocks contain pedestrian-linked infill rather than empty street rectangles',()=>{
  const { getUrbanBlockFootpaths }=require('./blockInfill') as typeof import('./blockInfill');
  const paths=getUrbanBlockFootpaths();
  assert.ok(paths.length>=25,`Only ${paths.length} internal connected pedestrian paths`);
  let count=0;
  for(let cx=-4;cx<=4;cx++)for(let cz=2;cz<=5;cz++) {
    count+=getRoadParcelsForChunk(cx,cz).filter(p=>p.roadId.startsWith('v10-footpath')).length;
  }
  assert.ok(count>=100,`Only ${count} infill homes have a pedestrian path`);
});

test('v9 pedestrian infill passages remain physically unobstructed by houses',()=>{
  const { isUrbanFootpathClear }=require('./blockInfill') as typeof import('./blockInfill');
  let checked=0;
  for(let cx=-4;cx<=4;cx++)for(let cz=2;cz<=5;cz++){
    for(const b of populateChunk(cx,cz,1000).buildings){
      assert.equal(isUrbanFootpathClear(b.x,b.z,b.yaw,b.width,b.depth,0.2),true,
        `Building obstructs walkway at ${b.x.toFixed(0)},${b.z.toFixed(0)}`);
      checked++;
    }
  }
  assert.ok(checked>1500);
});
