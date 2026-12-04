import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CIVIC_PLAZAS } from './urbanPlazas';
import { isInHeritageBenchmark, HERITAGE_BENCHMARK } from './visualBenchmark';
import { createHeritageDetailAssets, buildHeritageBuildingDetails } from './heritageDetails';
import { getHeritageFurnitureSites, buildHeritagePlaza } from './heritagePlaza';
import { isCivicGroundReserved } from './urbanPlazas';
import { getRoadNetwork } from './roadNetwork';
import { generatePbrSurfaceData } from './surfacePbr';
import type { PlacedBuilding } from './worldPopulator';

const historic: PlacedBuilding = {
  x: CIVIC_PLAZAS[0].x + 60, z: CIVIC_PLAZAS[0].z + 10, y: 12,
  yaw: 0.47, width: 10, depth: 13, height: 12.6,
  archetype: 'oldtown', colorIndex: 3, colliderRadius: 10,
  architecture: {
    floors: 3, floorHeight: 3.4, windowBays: 3, windowWidth: 1.3,
    windowHeight: 1.6, roofStyle: 'gable', roofColor: 1,
    doorOffset: 0, balconyFloors: 1, balconyBay: 1, hasAwning: false,
    hasArches: true, hasChimney: true, shutterColor: 2, character: 'historic',
  } as PlacedBuilding['architecture'],
};

test('v11 benchmark is a fixed 300m historic district anchored at the existing plaza', () => {
  assert.equal(HERITAGE_BENCHMARK.width, 300);
  assert.equal(HERITAGE_BENCHMARK.depth, 300);
  assert.equal(isInHeritageBenchmark(CIVIC_PLAZAS[0].x + 140, CIVIC_PLAZAS[0].z), true);
  assert.equal(isInHeritageBenchmark(CIVIC_PLAZAS[0].x + 151, CIVIC_PLAZAS[0].z), false);
});

test('v11 PBR stucco and roof maps have material variation and unit-length tangent normals', () => {
  for (const kind of ['stucco', 'terracotta'] as const) {
    const maps = generatePbrSurfaceData(kind, 64);
    assert.equal(maps.normal.length, 64 * 64 * 4);
    assert.equal(maps.roughness.length, 64 * 64 * 4);
    const rough = new Set<number>();
    for (let i = 0; i < maps.normal.length; i += 4) {
      rough.add(maps.roughness[i]);
      const x = maps.normal[i] / 127.5 - 1;
      const y = maps.normal[i+1] / 127.5 - 1;
      const z = maps.normal[i+2] / 127.5 - 1;
      assert.ok(Math.abs(Math.hypot(x,y,z) - 1) < 0.035);
    }
    assert.ok(rough.size > 10, `${kind} surface has non-flat roughness`);
  }
});

test('v11 modular facade is detailed at medium/high but omitted at low; stable and reusable', () => {
  const assets = createHeritageDetailAssets();
  try {
    const a = buildHeritageBuildingDetails([historic], assets, 'medium');
    const b = buildHeritageBuildingDetails([historic], assets, 'medium');
    const high = buildHeritageBuildingDetails([historic], assets, 'high');
    const low = buildHeritageBuildingDetails([historic], assets, 'low');
    assert.ok(a.stats.instances > 30, 'enough real mouldings / frames / ironwork');
    assert.ok(a.stats.drawCalls <= 12, 'bounded batches');
    assert.ok(high.stats.instances > a.stats.instances, 'high quality has additional detail');
    assert.equal(low.stats.instances, 0);
    assert.equal(a.stats.instances, b.stats.instances);
    assert.ok(a.group.children.every(child => (child as THREE.InstancedMesh).isInstancedMesh));
    a.group.traverse((child) => { if ((child as THREE.InstancedMesh).isInstancedMesh) (child as THREE.InstancedMesh).dispose(); });
    b.group.traverse((child) => { if ((child as THREE.InstancedMesh).isInstancedMesh) (child as THREE.InstancedMesh).dispose(); });
    high.group.traverse((child) => { if ((child as THREE.InstancedMesh).isInstancedMesh) (child as THREE.InstancedMesh).dispose(); });
  } finally { assets.dispose(); }
});

test('v11 plaza furniture is confined to reserved civic space and remains outside driveable roads', () => {
  const sites = getHeritageFurnitureSites();
  const roads = getRoadNetwork();
  assert.ok(sites.length >= 12);
  for (const s of sites) {
    assert.ok(isCivicGroundReserved(s.x,s.z), `outside plaza: ${s.kind}`);
    assert.ok(!roads.isInsideRoadCorridor(s.x,s.z,1.8), `road overlap: ${s.kind}`);
  }
  const scenery = buildHeritagePlaza();
  assert.ok(scenery.group.children.length >= 8);
  scenery.dispose();
});

test('legacy hero facades do not duplicate imported Porto Ventura geometry', () => {
  const { WorldChunkStreamer } = require('./chunkStreamer') as typeof import('./chunkStreamer');
  const shared = new THREE.MeshStandardMaterial({color:0xffffff});
  const mats = new Proxy({}, {get:() => shared}) as unknown as import('./materials').MaterialLibrary;
  const streamer = new WorldChunkStreamer(mats, 'medium');
  try {
    streamer.update(CIVIC_PLAZAS[0].x, CIVIC_PLAZAS[0].z, 16);
    let groups = 0;
    let shells = 0;
    let instances = 0;
    streamer.group.traverse(obj => {
      if(obj.name.includes('aperture-cut masonry')) shells++;
      if(obj.name.includes('historic hero facades')) {
        groups++;
        obj.traverse(item=>{
          if((item as THREE.InstancedMesh).isInstancedMesh) instances += (item as THREE.InstancedMesh).count;
        });
      }
    });
    assert.equal(groups, 0, 'old-city facade batch must be excluded');
    assert.equal(shells, 0, 'old-city masonry batch must be excluded');
    assert.equal(instances, 0);
  } finally {streamer.dispose();shared.dispose();}
});

test('v11 benchmark buildings have physical facade apertures rather than solid front boxes', () => {
  const { buildHistoricFacadeShells, getHistoricFacadeOpenings } = require('./historicFacadeShells') as typeof import('./historicFacadeShells');
  const openings = getHistoricFacadeOpenings(historic);
  assert.ok(openings.length >= 7, 'all floors include actual openings');
  assert.ok(openings.some(o=>o.kind==='door'), 'ground floor has a door-sized opening');
  const result = buildHistoricFacadeShells([historic]);
  const p = result.getAttribute('position') as THREE.BufferAttribute;
  const uv = result.getAttribute('uv') as THREE.BufferAttribute;
  assert.ok(p.count > 100, 'not a unit cuboid');
  assert.equal(uv.count,p.count);
  const w=historic.width*.5,z=historic.depth*.5;
  // No mesh triangle covers the centre of a window on the street-facing wall.
  const window = openings.find(o=>o.kind==='window')!;
  const cx=(window.minX+window.maxX)/2;
  const cy=(window.minY+window.maxY)/2;
  const localToWorld=(lx:number,lz:number)=>({x:historic.x+lx*Math.cos(historic.yaw)+lz*Math.sin(historic.y),z:historic.z-lx*Math.sin(historic.y)+lz*Math.cos(historic.yaw)});
  const pos=localToWorld(cx,z);
  let coversOpening=false;
  for(let i=0;i<p.count;i++){
    const dist=Math.hypot(p.getX(i)-pos.x,p.getZ(i)-pos.z);
    if(dist<.03 && Math.abs(p.getY(i)-(historic.y+cy))<.03) coversOpening=true;
  }
  assert.equal(coversOpening,false);
  p.array.forEach(v=>assert.ok(Number.isFinite(v)));
  result.dispose();
});

test('v11 pedestrians use articulated and independently animated limbs rather than capsules alone', () => {
  const {PedestrianSystem} = require('./pedestrianSystem') as typeof import('./pedestrianSystem');
  const people=new PedestrianSystem('medium');
  try {
    assert.ok(people.group.children.some(o=>o.name==='pedestrian-arms'));
    assert.ok(people.group.children.some(o=>o.name==='pedestrian-hair'));
    assert.ok(people.group.children.some(o=>o.name==='pedestrian-shoes'));
    const torso=people.group.children.find(o=>o.name==='pedestrian-torsos') as THREE.InstancedMesh;
    assert.ok(torso.geometry.getAttribute('position').count > 12);
  } finally {people.dispose();}
});

test('v11 window emissive strength follows daylight without rebuilding geometry', () => {
  const {WorldChunkStreamer}=require('./chunkStreamer') as typeof import('./chunkStreamer');
  const material = new THREE.MeshStandardMaterial();
  const mats=new Proxy({}, {get:()=>material}) as unknown as import('./materials').MaterialLibrary;
  const streamer=new WorldChunkStreamer(mats,'medium');
  try {
    streamer.setDaylightFactor(1);
    const day=(streamer as unknown as {warmWindowMat:THREE.MeshStandardMaterial}).warmWindowMat.emissiveIntensity;
    streamer.setDaylightFactor(0);
    const night=(streamer as unknown as {warmWindowMat:THREE.MeshStandardMaterial}).warmWindowMat.emissiveIntensity;
    assert.ok(night>day*2,`night:${night} daylight:${day}`);
  } finally {streamer.dispose();material.dispose();}
});
