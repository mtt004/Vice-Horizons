import test from 'node:test';
import assert from 'node:assert/strict';
import { getGeneratedUrbanRoads, getHistoricSettlementNuclei } from './urbanRoadGenerator';
import { getRoadNetwork } from './roadNetwork';
import { getSignedIslandDistance } from './terrainBase';
import { getDriveSurfaceHeight } from './terrain';
import { ROAD_EDGES } from './worldData';
import { getUrbanBlockFootpaths } from './blockInfill';

// Fail against v9: old grid has uniform widths, no growth epochs and no terrain-selected nuclei.
test('v10 determines historical settlement nuclei around harbours, resources and existing town centres', () => {
  const nuclei = getHistoricSettlementNuclei();
  assert.ok(nuclei.length >= 12);
  assert.ok(nuclei.some(n => n.reason === 'harbour'));
  assert.ok(nuclei.some(n => n.reason === 'market'));
  assert.ok(nuclei.some(n => n.reason === 'terrain'));
  assert.ok(nuclei.every(n => Number.isFinite(n.x+n.z) && n.era >= 0 && n.era <= 3));
});

test('v10 generates non-grid, winding, hierarchical streets in one deterministic pass', () => {
  const a = getGeneratedUrbanRoads(), b = getGeneratedUrbanRoads();
  assert.strictEqual(a,b, 'Whole-city result should be generated once and cached');
  assert.ok(a.edges.length >= 170, `Not enough meaningful streets: ${a.edges.length}`);
  assert.ok(a.edges.every(e=>e.id.startsWith('v10-') || e.id.startsWith('v12-link-')), 'v12 connectivity links extend the v10 network');
  const widths = new Set(a.edges.map(e=>e.width));
  assert.ok(widths.size>=4, `Uniform road widths: ${[...widths]}`);
  assert.ok(Math.min(...widths)<=3.6, 'Single-property lanes must be narrow');
  assert.ok(Math.max(...widths)>=8, 'Main collector routes must be wider');
  assert.ok(a.edges.filter(e=>e.via.length>=2).length >= a.edges.length*.40, 'Not enough naturally curved road splines');
  assert.ok(a.edges.some(e=>e.historicalEra===0) && a.edges.some(e=>e.historicalEra===3), 'Missing centuries-of-growth stages');
  assert.ok(a.edges.some(e=>e.from.startsWith('N_') || e.to.startsWith('N_')),'New road graph must connect to canonical map');
  for(const n of Object.values(a.nodes))assert.ok(getSignedIslandDistance(n.x,n.z)>35,`Street node over sea: ${n.id}`);
});

test('v10 canonical navigation has actual endpoints for all island bridges',()=>{
  const net=getRoadNetwork();
  for(const id of ['N_ISLA_CORAL','N_ISLA_PALMERA','N_ISLA_FARO']) {
    const connected=net.edges.filter(e=>e.def.from===id||e.def.to===id);
    assert.ok(connected.some(e=>e.def.isBridge),'Missing original bridge');
    assert.ok(connected.some(e=>!e.def.isBridge),`No actual island road leaving ${id}`);
  }
});

test('v10 footpaths and infill inherit organic roads, not obsolete rectangular cells',()=>{
  const paths=getUrbanBlockFootpaths();
  assert.ok(paths.length>25,`Only ${paths.length} pedestrian paths`);
  assert.ok(paths.every(p=>p.id.startsWith('v10-')||p.id.startsWith('v13-courtyard-')));
  assert.ok(paths.some(p=>Math.abs(p.ax-p.bx)>0.1 && Math.abs(p.az-p.bz)>0.1),'Paths still axis-aligned');
});

test('v10 traversable bridge decks remain continuous at sea spans and landings',()=>{
  const net=getRoadNetwork();
  for(const edge of net.edges.filter(e=>e.def.isBridge)) {
    for(const sample of edge.samples.filter((_,i)=>i%3===0)) {
      const surface=getDriveSurfaceHeight(sample.x,sample.z,sample.y);
      assert.ok(Math.abs(surface.height-sample.y)<1.7,`Discontinuous surface on ${edge.def.id} at ${sample.s}: ${surface.height} vs ${sample.y}`);
    }
  }
});

test('Porto production density replaces excluded city lots while other towns remain populated',()=>{
  const { PORTO_MAP_FOOTPRINTS } = require('./portoRoads') as typeof import('./portoRoads');
  const { isPortoReplacementArea } = require('./portoPlacement') as typeof import('./portoPlacement');
  const { getRoadParcelsForChunk }=require('./parcelGenerator') as typeof import('./parcelGenerator');
  let frontage=0;
  for(let cx=-6;cx<=6;cx++)for(let cz=1;cz<=6;cz++)frontage+=getRoadParcelsForChunk(cx,cz).length;
  assert.ok(frontage>=9400,`Organic streets left only ${frontage} accessible housing plots`);
  const { populateChunk }=require('./worldPopulator') as typeof import('./worldPopulator');
  let constructed=0;
  for(let cx=-6;cx<=6;cx++)for(let cz=1;cz<=6;cz++) {
    const buildings = populateChunk(cx,cz,1000).buildings;
    assert.ok(buildings.every(building => !isPortoReplacementArea(building.x, building.z)));
    constructed += buildings.length;
  }
  assert.equal(PORTO_MAP_FOOTPRINTS.length, 2485);
  assert.ok(constructed >= 3500, `Only ${constructed} houses remain outside the production city`);
});

test('v10 junction boundaries trim each road at a shared, grade-consistent approach',()=>{
  const { getJunctionFootprint, getJunctionTrimDistance }=require('./junctionBuilder') as typeof import('./junctionBuilder');
  const net=getRoadNetwork();
  const count=new Map<string,number>();
  for(const e of net.edges){count.set(e.def.from,(count.get(e.def.from)??0)+1);count.set(e.def.to,(count.get(e.def.to)??0)+1);}
  let checked=0;
  for(const junction of net.junctions.filter(j=>(count.get(j.id)??0)>=3).slice(0,30)){
    const ring=getJunctionFootprint(net,junction.id);
    assert.ok(ring.length>=3,`No intersection polygon at ${junction.id}`);
    for(const edge of net.edges.filter(e=>e.def.from===junction.id||e.def.to===junction.id)){
      const trim=getJunctionTrimDistance(net,junction.id,edge);
      assert.ok(trim>=3 && trim<edge.totalLength*.5,`Bad trim ${junction.id}: ${trim}`);
      const sample=net.sampleAt(edge,edge.def.from===junction.id?trim:edge.totalLength-trim);
      const distanceToRing=Math.min(...ring.map(p=>Math.hypot(p.x-sample.x,p.z-sample.z)));
      assert.ok(distanceToRing<edge.def.width+1.5,`Junction mesh and trimmed road do not meet at ${junction.id}`);
      checked++;
    }
  }
  assert.ok(checked>=30);
});

test('v10 narrow access tracks use dirt while historic connectors use traditional paving',()=>{
  const {getRoadSurfaceClass}=require('./roadCorridor') as typeof import('./roadCorridor');
  const gen=getGeneratedUrbanRoads();
  assert.ok(gen.edges.some(e=>e.accessRole==='track'&&getRoadSurfaceClass(e)==='dirt'));
  assert.ok(gen.edges.some(e=>e.accessRole==='collector'&&getRoadSurfaceClass(e)==='stone'));
  assert.ok(getRoadSurfaceClass(ROAD_EDGES.find(e=>e.class==='highway')!)==='asphalt');
});
