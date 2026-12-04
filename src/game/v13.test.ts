import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { getRoadCorridorProfile } from './roadCorridor';
import { roadSurfaceFriction, surfaceFromEnvironment } from './weatherSystem';
import { planarizeCityRoads, sampleRoadCenterline } from './roadTopology';
import { corridorOverlapsFootprint, getRoadNetwork } from './roadNetwork';
import { distanceToPolyline, distanceToSegmentSq } from './geoMath';
import { RoadRoutePlanner } from './routePlanner';
import { laneOffset, outgoingLanes, type LaneRef } from './laneGraph';
import { getMapBuildingCacheStats, resetMapBuildingCache } from './mapRenderer';
import type { RoadNetworkData, BuiltRoadEdge } from './roadNetwork';
import { WORLD_HALF, type RoadEdgeDef } from './worldData';
const road=(id:string,from:string,to:string,cl:'urban'|'highway'='urban'):RoadEdgeDef=>({id,from,to,class:cl,width:cl==='highway'?12:5,speedLimit:cl==='highway'?80:25,name:id,via:[],accessRole:'lane'});
const sample=(def:RoadEdgeDef, len:number):BuiltRoadEdge=>({def,samples:[],totalLength:len});
const fake=(edges:BuiltRoadEdge[],pos:Record<string,[number,number]>):RoadNetworkData=>({edges,junctions:Object.entries(pos).map(([id,[x,z]])=>({id,x,z,y:0,radius:5}))} as unknown as RoadNetworkData);

test('v13 ground-level highway and local street crossings are actual navigable junctions',()=>{
 const nodes={A:{id:'A',x:-100,z:-20},B:{id:'B',x:100,z:30},C:{id:'C',x:10,z:-100},D:{id:'D',x:20,z:110}};
 const result=planarizeCityRoads(nodes,[road('hwy','A','B','highway'),road('v10-street','C','D')]);
 assert.ok(result.intersectionCount>=1,'At-grade highway crossing was not split');
 const crossed=Object.entries(result.nodes).filter(([id])=>id.startsWith('v12-crossing'));
 assert.ok(crossed.length>=1);
 assert.ok(result.edges.some(e=>e.to===crossed[0][0]));
});

test('v13 single-track lanes have one shared physical centreline, not two phantom opposing lanes',()=>{
 const def={...road('track','A','B'),width:3.3,accessRole:'track' as const};
 assert.equal(getRoadCorridorProfile(def).lanes,1);
 assert.equal(laneOffset(sample(def,100),1,0),0);
 assert.equal(laneOffset(sample(def,100),-1,0),0);
});

test('v13 route planner finds legal next turn instead of shortest unreachable edge',()=>{
 const edges=[sample(road('incoming','S','A'),100),sample(road('forbidden','A','B'),20),sample(road('alternate','A','C'),25),sample(road('exit','C','B'),25)];
 const net=fake(edges,{S:[-100,0],A:[0,0],B:[100,0],C:[40,30]});
 const incoming:LaneRef={edgeIndex:0,dir:1,lane:0};
 const allowed=(net:RoadNetworkData,from:LaneRef)=>outgoingLanes(net,from).filter(x=>x.edgeIndex!==1);
 const next=new RoadRoutePlanner(net).nextLane(incoming,'B',allowed);
 assert.equal(next?.edgeIndex,2,'Should find legal alternative route');
});

test('v13 map footprints have bounded cache management',()=>{
 resetMapBuildingCache();
 const stats=getMapBuildingCacheStats();
 assert.equal(stats.loaded,0);
 assert.ok(stats.capacity>0&&stats.capacity<=64);
});


test('v13 AI access policy excludes single-track streets from through traffic',()=>{
 const {isEligibleThroughTrafficRoad}=require('./trafficRules') as typeof import('./trafficRules');
 assert.equal(isEligibleThroughTrafficRoad(road('a','A','B')),true);
 assert.equal(isEligibleThroughTrafficRoad({...road('track','B','C'),accessRole:'track',width:3.3}),false);
});

test('v13 generated municipal street roles reflect network travel demand rather than only endpoint degree',()=>{
 const { classifyStreetUtility }=require('./urbanRoadGenerator') as typeof import('./urbanRoadGenerator');
 assert.equal(classifyStreetUtility(0,3,1,true),'primary');
 assert.equal(classifyStreetUtility(3,1,1,false),'track');
 assert.equal(classifyStreetUtility(2,2,3,true),'collector');
});

test('v13 pedestrian routes cover purposeful block length rather than an 18 metre wobble',()=>{
 const {pedestrianProgress}=require('./pedestrianSystem') as typeof import('./pedestrianSystem');
 const values=[0,10,20,30,40].map(t=>pedestrianProgress(t,1.1,0,20,160));
 assert.ok(Math.max(...values)-Math.min(...values)>32);
 assert.ok(values.every(v=>v>=20&&v<=160));
});

test('v13 chunk streaming exposes a frame-time work budget',()=>{
 const {WorldChunkStreamer}=require('./chunkStreamer') as typeof import('./chunkStreamer');
 assert.equal(typeof WorldChunkStreamer.prototype.setFrameBudgetMs,'function');
});

test('terrain mesh stays below the pavement across a narrow historic bend', () => {
  const { WorldChunkStreamer, CHUNK_SIZE } = require('./chunkStreamer') as typeof import('./chunkStreamer');
  const { getRoadNetwork } = require('./roadNetwork') as typeof import('./roadNetwork');
  const net = getRoadNetwork();
  // The airport approaches changed generated street IDs in this neighborhood.
  const edge = net.edges.find(road => road.def.id === 'v10-road-12-16');
  assert.ok(edge && edge.def.width === 4.9);
  const start = net.sampleAt(edge, 28);
  const chunk = { cx: Math.floor(start.x / CHUNK_SIZE), cz: Math.floor(start.z / CHUNK_SIZE), terrainMesh: null } as {
    cx: number; cz: number; terrainMesh: THREE.Mesh | null;
  };
  const material = new THREE.MeshStandardMaterial();
  const fixture = Object.assign(Object.create(WorldChunkStreamer.prototype), {
    quality: 'medium', mats: { terrain: material }, group: new THREE.Group(),
  }) as { buildTerrainForChunk(entry: typeof chunk, tier: 'high'): void };
  try {
    fixture.buildTerrainForChunk(chunk, 'high');
    const terrain = chunk.terrainMesh;
    assert.ok(terrain);
    const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
    for (let s = 28; s <= 64; s += 2) {
      const point = net.sampleAt(edge, s);
      for (const offset of [-1.7, 0, 1.7]) {
        ray.ray.origin.set(point.x + point.rx * offset, point.y + 10, point.z + point.rz * offset);
        const ground = ray.intersectObject(terrain, false)[0];
        assert.ok(ground && ground.point.y < point.y + 0.04, `Pavement occluded at ${s} m, offset ${offset} m`);
      }
    }
  } finally {
    chunk.terrainMesh?.geometry.dispose();
    material.dispose();
  }
});


test('v13 enclosed irregular street blocks derive from canonical road edges',()=>{
 const {extractStreetBlocks}=require('./streetBlocks') as typeof import('./streetBlocks');
 const {getRoadNetwork}=require('./roadNetwork') as typeof import('./roadNetwork');
 const blocks=extractStreetBlocks(getRoadNetwork());
 assert.ok(blocks.length>25,`Only ${blocks.length} bounded areas`);
 assert.ok(blocks.every(b=>b.area>1600&&Number.isFinite(b.x+b.z)));
});

test('Rendered stone and dirt carry their own wet and dry handling surfaces', () => {
  assert.equal(surfaceFromEnvironment(true, false, 0, 20, 'urban', 'stone'), 'dry stone');
  assert.equal(surfaceFromEnvironment(true, false, 0.5, 20, 'urban', 'stone'), 'wet stone');
  assert.equal(surfaceFromEnvironment(true, false, 0, 20, 'urban', 'dirt'), 'dirt');
  assert.equal(surfaceFromEnvironment(true, false, 0.5, 20, 'urban', 'dirt'), 'mud');
  assert.equal(surfaceFromEnvironment(true, true, 0, 0, 'urban', 'stone'), 'water');
  assert.ok(roadSurfaceFriction('wet stone', 0.5) < roadSurfaceFriction('wet asphalt', 0.5));
  assert.ok(roadSurfaceFriction('dirt', 0) < roadSurfaceFriction('dry stone', 0));
});


test('crossing splits preserve the original curved centreline including at internal sample points', () => {
  const nodes = {
    A: { id:'A', x:-100, z:0 }, B: { id:'B', x:100, z:0 },
    C: { id:'C', x:0, z:-80 }, D: { id:'D', x:0, z:180 },
  };
  const curved: RoadEdgeDef = { ...road('v10-curved','A','B'), via:[[-40,52],[40,52]] };
  const baseline = sampleRoadCenterline(curved, nodes.A, nodes.B);
  const result = planarizeCityRoads(nodes, [curved, road('cross','C','D')]);
  assert.equal(result.intersectionCount, 1);
  const [first, second] = result.edges.filter(edge => edge.id.startsWith(curved.id));
  assert.equal(first.to, second.from);
  const rebuild = (edge: RoadEdgeDef) => sampleRoadCenterline(edge, result.nodes[edge.from], result.nodes[edge.to]);
  const splitCurve = [...rebuild(first), ...rebuild(second).slice(1)];
  assert.ok(baseline.every(([x, z]) => distanceToPolyline(x, z, splitCurve) < 1e-5));
  assert.ok(splitCurve.every(([x, z]) => distanceToPolyline(x, z, baseline) < 1e-5));
});

test('coincident road crossings form one shared junction and ignore the bridge above it', () => {
  const nodes = {
    A: { id:'A', x:-100, z:0 }, B: { id:'B', x:100, z:0 },
    C: { id:'C', x:0, z:-100 }, D: { id:'D', x:0, z:100 },
    E: { id:'E', x:-100, z:-100 }, F: { id:'F', x:100, z:100 },
    G: { id:'G', x:100, z:-100 }, H: { id:'H', x:-100, z:100 },
  };
  const result = planarizeCityRoads(nodes, [
    road('v10-main','A','B'), road('v10-side','C','D'), road('v10-diagonal','E','F'),
    { ...road('bridge','G','H'), isBridge:true },
  ]);
  assert.equal(result.intersectionCount, 1);
  const junction = Object.keys(result.nodes).find(id => id.startsWith('v12-crossing-'));
  assert.equal(result.edges.filter(edge => edge.from === junction || edge.to === junction).length, 6);
  assert.ok(result.edges.some(edge => edge.id === 'bridge' && edge.from === 'G' && edge.to === 'H'));
});

test('building footprint clearance detects a roadway passing between the formerly sampled points', () => {
  const pavement: [number, number, number, number] = [4, -11, 4, 11];
  for (const x of [-10, 0, 10]) {
    for (const z of [-10, 0, 10]) assert.ok(distanceToSegmentSq(x, z, ...pavement) > 1);
  }
  assert.ok(corridorOverlapsFootprint(...pavement, 10, 10, 1));
  assert.ok(corridorOverlapsFootprint(9, 14, 13, 9, 10, 10, 2.2));
  assert.ok(!corridorOverlapsFootprint(9, 14, 13, 9, 10, 10, 1.2));
});

test('coastal and mountain scenic links are winding, narrow, dry and connected at both ends', () => {
  const net = getRoadNetwork();
  const scenic = net.edges.filter(edge => edge.def.id.startsWith('scenic-'));
  assert.equal(scenic.length, 5);
  assert.equal(WORLD_HALF, 10_000);
  for (const edge of scenic) {
    const { def, samples } = edge;
    assert.ok(def.width >= 5.4 && def.width <= 5.6 && getRoadCorridorProfile(def).lanes === 2);
    assert.ok(samples.every(sample => !sample.isBridge && sample.y > 0));
    assert.ok(net.edges.some(other => other !== edge && (other.def.from === def.from || other.def.to === def.from)));
    assert.ok(net.edges.some(other => other !== edge && (other.def.from === def.to || other.def.to === def.to)));
    let accumulatedTurn = 0;
    for (let i = 1; i < samples.length; i++) {
      const previous = samples[i-1];
      const current = samples[i];
      accumulatedTurn += Math.abs(Math.atan2(previous.tx * current.tz - previous.tz * current.tx,
        previous.tx * current.tx + previous.tz * current.tz));
      const grade = Math.abs(current.y - previous.y) / (current.s - previous.s);
      assert.ok(grade <= (def.class === 'mountain' ? 0.14 : 0.092) + 1e-6, `Unexpected grade on ${def.name}`);
    }
    assert.ok(accumulatedTurn > 2.5, `${def.name} is excessively straight`);
  }
});
