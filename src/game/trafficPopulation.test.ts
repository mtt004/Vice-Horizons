import test from 'node:test';
import assert from 'node:assert/strict';
import { BMW_PAINT, chooseFleetModel, DEFAULT_FLEET_WEIGHTS, trafficTarget } from './trafficPopulation';

test('traffic demand responds to roadway capacity, rush hour, weekends, weather and events',()=>{
  const commercial = { laneMetres:21000,road:'urban',district:'city',commercial:true,
    dayFraction:(8-6)/24,weekday:2,wetness:0,event:0 } as const;
  const rush=trafficTarget(commercial);
  assert.ok(rush>=70 && rush<=110);
  assert.ok(trafficTarget({...commercial,weekday:6})<rush);
  assert.ok(trafficTarget({...commercial,dayFraction:17/24})<rush/2);
  assert.ok(trafficTarget({...commercial,wetness:.8})<rush);
  assert.ok(trafficTarget({...commercial,laneMetres:520})<15);
  assert.equal(trafficTarget({...commercial,event:1}),140);
  const rural=trafficTarget({...commercial,road:'rural',district:'nature',commercial:false,dayFraction:.26});
  assert.ok(rural>=5 && rural<=15);
  const residential=trafficTarget({...commercial,district:'town',commercial:false,dayFraction:.26});
  assert.ok(residential>=15 && residential<=30);
});

test('BMW occupies half of the passenger allocation with configurable weights and eight paints',()=>{
  let bmw=0;
  for (let i=0;i<1000;i++) {
    if (chooseFleetModel((i+.5)/1000,DEFAULT_FLEET_WEIGHTS,true,false)==='bmw') bmw++;
  }
  assert.equal(bmw,500);
  assert.equal(new Set(BMW_PAINT).size,8);
  assert.equal(chooseFleetModel(.2,{...DEFAULT_FLEET_WEIGHTS,bmw:0},true,false),'car');
  assert.equal(chooseFleetModel(.99,DEFAULT_FLEET_WEIGHTS,false,true),'truck');
});
