/* Reproducible dry, flat-road driving metrics with the project's physics engine.
 * The environment flags are reset each step so no specific road curvature or
 * mountain grade affects this physics-only benchmark.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
let ts;
try { ts = require('typescript'); }
catch { ts = require(path.join(cp.execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim(), 'typescript')); }
const root = path.resolve(__dirname, '..');
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'vh-bench-'));
for (const file of fs.readdirSync(path.join(root, 'src/game')).filter(x => x.endsWith('.ts'))) {
  const src = fs.readFileSync(path.join(root, 'src/game', file), 'utf8');
  const code = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } });
  fs.writeFileSync(path.join(folder, file.replace(/\.ts$/, '.js')), code.outputText);
}
const { createInitialVehicleState, stepVehiclePhysics } = require(path.join(folder, 'vehiclePhysics.js'));
const NONE = { throttle: false, brake: false, left: false, right: false, handbrake: false };
function simStep(s, input) {
  s.onRoad = true;
  s.inWater = false;
  s.grounded = true;
  s.pitch = 0;
  stepVehiclePhysics(s, input, 1 / 120);
}
const s = createInitialVehicleState();
let seconds = 0;
let distance = 0;
while (s.speed < 100 / 3.6 && seconds < 30) {
  const x = s.x, z = s.z;
  simStep(s, { ...NONE, throttle: true });
  distance += Math.hypot(s.x - x, s.z - z);
  seconds += 1 / 120;
}
const zeroTo100 = seconds;
const max = createInitialVehicleState();
for (let n = 0; n < 120 * 35; n++) simStep(max, { ...NONE, throttle: true });
const maxSpeed = max.speedKmh;
s.speed = 100 / 3.6;
distance = 0;
seconds = 0;
while (s.speed > 0.05 && seconds < 10) {
  const x = s.x, z = s.z;
  simStep(s, { ...NONE, brake: true });
  distance += Math.hypot(s.x - x, s.z - z);
  seconds += 1 / 120;
}
const metrics = { zeroTo100Seconds: +zeroTo100.toFixed(2), maxSpeedKmh: maxSpeed, hundredToZeroMetres: +distance.toFixed(1), hundredToZeroSeconds: +seconds.toFixed(2) };
console.log(JSON.stringify(metrics, null, 2));
fs.writeFileSync(path.join(root, 'DRIVING_BENCHMARK.json'), JSON.stringify(metrics, null, 2) + '\n');
fs.rmSync(folder, { recursive: true, force: true });
