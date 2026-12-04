import test from 'node:test';
import assert from 'node:assert/strict';
import { kmToWorld, getCityDistrictAt, CITY_DISTRICTS, AIRPORT_LAYOUT, isInsideAirportBoundary,
  MASTER_MAP_GRID, ROAD_EDGES, MAIN_ISLAND_POLYGON, SECONDARY_WATERWAYS } from './worldData';
import { getRoadNetwork } from './roadNetwork';

const km=(x:number,y:number)=>kmToWorld(x,y);

test('Master artwork grid is registered independently of border and labels',()=>{
  assert.ok(MASTER_MAP_GRID.leftPx>20 && MASTER_MAP_GRID.topPx>10);
  assert.ok(MASTER_MAP_GRID.rightPx<1254 && MASTER_MAP_GRID.bottomPx<1254);
  assert.ok(MASTER_MAP_GRID.rightPx-MASTER_MAP_GRID.leftPx>1150);
  assert.ok(Math.abs((MASTER_MAP_GRID.rightPx-MASTER_MAP_GRID.leftPx)-(MASTER_MAP_GRID.bottomPx-MASTER_MAP_GRID.topPx))<25);
});

test('Harbour City is an irregular mapped urban footprint, not a small CBD circle',()=>{
  assert.ok(CITY_DISTRICTS.length>=5);
  assert.ok(getCityDistrictAt(...km(5.6,7.0)),'western approach should be urban');
  assert.ok(getCityDistrictAt(...km(13.8,6.4)),'eastern seaport city should be urban');
  assert.ok(getCityDistrictAt(...km(9.8,5.3)),'historic southern core should be urban');
  assert.equal(getCityDistrictAt(...km(9.5,11)),null,'protected valley should not become city');
  assert.equal(getCityDistrictAt(...km(3.5,6.2)),null,'airport must not become random city blocks');
});

test('Airport layout is a complete reserved facility connected to road network',()=>{
  assert.ok(AIRPORT_LAYOUT.runways.length>=1);
  assert.ok(AIRPORT_LAYOUT.taxiways.length>=2);
  assert.ok(AIRPORT_LAYOUT.aprons.length>=1);
  assert.ok(AIRPORT_LAYOUT.terminals.length>=1);
  assert.ok(AIRPORT_LAYOUT.boundary.length>=4);
  assert.ok(ROAD_EDGES.some(e=>e.id==='art-airport-terminal-access'));
});

test('Reference major roads include detailed winding routes and city connectors',()=>{
  assert.ok(ROAD_EDGES.length>=52,`road count ${ROAD_EDGES.length}`);
  assert.ok(ROAD_EDGES.find(e=>e.id==='mtn-sierra-switchbacks')!.via.length>=10);
  assert.ok(ROAD_EDGES.find(e=>e.id==='hwy-west-sunset')!.via.length>=5);
  assert.ok(ROAD_EDGES.filter(e=>e.id.startsWith('urb-neighbourhood')).length>=5);
  assert.ok(getRoadNetwork().edges.length>=ROAD_EDGES.length);
});

test('Coastline retains measured headlands and flowing water outlets',()=>{
  assert.ok(MAIN_ISLAND_POLYGON.length>=65);
  assert.ok(SECONDARY_WATERWAYS.length>=2);
  assert.ok(SECONDARY_WATERWAYS.every(line=>line.length>=4));
});

import { classifyBiome, getNaturalHeight } from './terrainBase';
import { populateChunk } from './worldPopulator';
import { getTerrainHeight } from './terrain';

test('Mapped urban extension changes the real terrain biome well beyond downtown',()=>{
  const [x,z]=km(5.8,7.6);
  const y=getNaturalHeight(x,z);
  assert.equal(classifyBiome(x,z,y,0.03),'urban');
});

test('Airport terrain is level beneath the real runway and buildings stay off its grounds',()=>{
  const runway=AIRPORT_LAYOUT.runways[0];
  const samples=[];
  for(const f of [-0.35,0,0.35]){
    const x=runway.center[0]+f*runway.length*Math.cos(runway.yaw);
    const z=runway.center[1]-f*runway.length*Math.sin(runway.yaw);
    samples.push(getNaturalHeight(x,z));
  }
  assert.ok(Math.max(...samples)-Math.min(...samples)<2.5,`Runway uneven ${samples}`);
  assert.ok(samples.every(y=>y>6 && y<18));
  const buildings=[...populateChunk(-7,3,1000).buildings,...populateChunk(-6,3,1000).buildings];
  assert.ok(buildings.every(b => !isInsideAirportBoundary(b.x, b.z)));
});
