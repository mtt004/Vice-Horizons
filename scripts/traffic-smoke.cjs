// Exercise routing, signal control and instance updates without opening a WebGL context.
const fs = require('node:fs');
const { transformSync } = require('esbuild');
require.extensions['.ts'] = (module, filename) => {
  const source = fs.readFileSync(filename, 'utf8');
  const compiled = transformSync(source, { loader: 'ts', format: 'cjs', target: 'es2022', sourcefile: filename });
  module._compile(compiled.code, filename);
};
const {TrafficSystem}=require('../src/game/trafficSystem.ts');
const {PLAYER_SPAWN}=require('../src/game/worldData.ts');
const traffic=new TrafficSystem('medium');
const dt=0.04;
let cars=0,turns=0,stops=0;
for(let n=0;n<4000;n++){
  traffic.update(dt,PLAYER_SPAWN.x,PLAYER_SPAWN.z,0.22,0,14,n>1800?0.8:0);
  for(const a of traffic.agents){
    if(!Number.isFinite(a.x)||!Number.isFinite(a.z)||!Number.isFinite(a.speed)||a.speed<0||a.speed>35)
      throw new Error(`Invalid AI vehicle at tick ${n}`);
    if(a.turn)turns++;
    if(a.speed<0.2)stops++;
    cars++;
  }
}
if (!turns || !stops) throw new Error('Traffic must both negotiate junctions and stop during the simulation');
// Collision path must use tight oriented boxes for every passing traffic car.
const physicalColliders=[];
for(const agent of traffic.agents.slice(0,5))
  traffic.appendNearbyColliders(agent.x,agent.z,physicalColliders);
if(!physicalColliders.length || physicalColliders.some(c=>!('halfWidth' in c) || 'radius' in c || c.halfWidth<=0 || c.halfDepth<=0))
  throw new Error('Traffic contact shapes are not proper vehicle-sized OBBs');
traffic.dispose();
console.log(JSON.stringify({seconds:4000*dt,agentSamples:cars,turnSamples:turns,stopSamples:stops,finite:true},null,2));
