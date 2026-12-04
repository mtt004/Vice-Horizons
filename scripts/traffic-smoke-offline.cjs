// Headless traffic and instance updates using the project compiler and renderer classes.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { transformSync } = require('esbuild');
require.extensions['.ts'] = (module, filename) => {
  const source = fs.readFileSync(filename, 'utf8');
  const compiled = transformSync(source, { loader: 'ts', format: 'cjs', target: 'es2022', sourcefile: filename });
  module._compile(compiled.code, filename);
};
const {TrafficSystem}=require('../src/game/trafficSystem.ts');
const {PLAYER_SPAWN}=require('../src/game/worldData.ts');
const sim=new TrafficSystem('high');
const playerX=PLAYER_SPAWN.x,playerZ=PLAYER_SPAWN.z;
let turnTicks=0, maxSpeed=0, turnsCompleted=0, signalStops=0;
const priorTurns=new Map();
for(let tick=0;tick<4800;tick++){
  sim.update(1/30,playerX,playerZ);
  for(let i=0;i<sim.activeCount;i++){
    const a=sim.agents[i];
    assert.ok(a && Number.isFinite(a.x+a.y+a.z+a.speed+a.yaw),'Agent position / motion finite');
    assert.ok(a.speed>=0 && a.speed<=30.01, 'Agent speed must remain valid');
    if(a.turn){turnTicks++;priorTurns.set(i,a.turn.nodeId)}
    else if(priorTurns.has(i)){turnsCompleted++;priorTurns.delete(i)}
    if(a.braking && a.speed<1)signalStops++;
    maxSpeed=Math.max(maxSpeed,a.speed);
  }
}
assert.ok(turnTicks>0,'At least some vehicles must traverse junction curves');
assert.ok(turnsCompleted>0,'At least one complete junction turn must occur');
assert.ok(maxSpeed>5, 'Vehicles must be able to drive');
const colliders=[];sim.appendNearbyColliders(playerX,playerZ,colliders);
assert.ok(colliders.every(c=>Number.isFinite(c.x+c.z+ ('halfWidth' in c ? c.halfWidth+c.halfDepth : c.radius))));
sim.setQuality('low');sim.update(1/30,playerX,playerZ);
assert.ok(sim.activeCount<=10,'Low quality limits active traffic');
sim.dispose();
process.stdout.write(`PASS traffic smoke: 160 simulated seconds; ${turnsCompleted} completed turns; max ${Math.round(maxSpeed*3.6)} km/h; ${signalStops} stop observations; 10 low-quality agents\n`);
