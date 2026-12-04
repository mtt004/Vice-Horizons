import test from 'node:test';
import assert from 'node:assert/strict';
import { getGeneratedUrbanRoads } from './urbanRoadGenerator';
import { RoadRoutePlanner } from './routePlanner';
import type { RoadNetworkData, BuiltRoadEdge } from './roadNetwork';
import { mapWorldToScreen, getCartographicRoadStyle } from './mapRenderer';

// Regression proof: v11 only grows tree branches and chooses the shortest geometric road.
test('v12 replaces dead-end sprawl with selected connected local routes', () => {
  const g = getGeneratedUrbanRoads();
  const junctionLinks = g.edges.filter(e => e.id.startsWith('v12-link-'));
  assert.ok(junctionLinks.length >= 18, `Only ${junctionLinks.length} deliberate cross-street connections`);
  assert.ok(junctionLinks.every(e => (g.nodes[e.from] || e.from.startsWith('N_')) && (g.nodes[e.to] || e.to.startsWith('N_'))));
  const degree = new Map<string,number>();
  for (const e of g.edges) { degree.set(e.from,(degree.get(e.from)??0)+1); degree.set(e.to,(degree.get(e.to)??0)+1); }
  const leaves=[...degree.values()].filter(d=>d===1).length;
  assert.ok(leaves < 215, `Too many dead ends: ${leaves}`);
  assert.ok(g.edges.length < 672, `Still kept ${g.edges.length} local roads despite de-cluttering`);
});

test('v12 navigation weighs road speeds and restrictions instead of distance only', () => {
  const mk = (id: string,from:string,to:string,len:number,speed:number,accessRole:string,index:number):BuiltRoadEdge => ({
    def:{id,from,to,via:[],width:3,class:'urban',name:id,speedLimit:speed,accessRole},
    samples:[],totalLength:len
  } as BuiltRoadEdge);
  const net={junctions:[{id:'A',x:0,z:0,y:0,radius:4},{id:'B',x:100,z:100,y:0,radius:4},{id:'C',x:200,z:0,y:0,radius:4}],
    edges:[mk('private','A','C',90,12,'track',0),mk('road1','A','B',110,38,'primary',1),mk('road2','B','C',110,38,'primary',2)]} as unknown as RoadNetworkData;
  assert.equal(new RoadRoutePlanner(net).nextEdge('A','C')?.edgeIndex,1);
});

test('v12 vector map transforms preserve world positions at arbitrary pixel density', () => {
  assert.deepEqual(mapWorldToScreen(100,200,{centerX:100,centerZ:200,width:200,height:160,metresPerPixel:2}),[100,80]);
  assert.deepEqual(mapWorldToScreen(120,180,{centerX:100,centerZ:200,width:200,height:160,metresPerPixel:2}),[110,70]);
  assert.deepEqual(mapWorldToScreen(120,180,{centerX:100,centerZ:200,width:200,height:160,metresPerPixel:0.5}),[140,40]);
  assert.equal(getCartographicRoadStyle({class:'urban',width:3.3,accessRole:'track'} as any, 8).visible,false);
  assert.equal(getCartographicRoadStyle({class:'arterial',width:10} as any, 8).visible,true);
  assert.equal(getCartographicRoadStyle({class:'urban',width:5.1,accessRole:'lane'} as any, 2).visible,true);
});

test('v12 map draws the live road graph as paths rather than enlarging a bitmap', () => {
  const { drawVectorMap } = require('./mapRenderer') as typeof import('./mapRenderer');
  let paths=0,strokes=0,rasterDraws=0;
  const ctx=new Proxy({} as CanvasRenderingContext2D,{
    get(_target,prop){
      if(prop==='beginPath')return ()=>{paths++;};
      if(prop==='stroke')return ()=>{strokes++;};
      if(prop==='drawImage')return ()=>{rasterDraws++;};
      return ()=>{};
    },
    set(){return true;}
  });
  drawVectorMap(ctx,{width:256,height:256,centerX:0,centerZ:5300,metresPerPixel:10});
  assert.ok(paths>20 && strokes>10,`Too little vector detail: ${paths} paths, ${strokes} strokes`);
  assert.equal(rasterDraws,0,'Map must not rescale a low-resolution cached bitmap');
});
