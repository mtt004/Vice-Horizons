import esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const three = path.resolve('node_modules/three');

const res = await esbuild.build({
  entryPoints: ['src/standaloneEntry.ts'],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  write: false,
  external: ['three', 'three/addons/environments/RoomEnvironment.js'],
});

await esbuild.build({
  entryPoints: ['src/game/airportPopulationWorker.ts'],
  outfile: 'public/airport-v27/population-worker.js',
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  minify: true,
});

const jsCode = res.outputFiles[0].text;

const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="icon" href="data:," />
  <title>Vice Horizons — Mediterranean Open-World Driving</title>
  <script type="importmap">
  {
    "imports": {
      "three": "./vendor/three.module.js",
      "three/addons/": "./vendor/jsm/"
    }
  }
  </script>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; overflow: hidden; background: #06131f; color: #f8fafc; font-family: system-ui, -apple-system, sans-serif; user-select: none; }
    #game-canvas { position: fixed; inset: 0; }
    .panel { background: rgba(7, 24, 40, 0.88); border: 1px solid rgba(103, 232, 249, 0.22); border-radius: 10px; }
    #title-screen { position: fixed; inset: 0; z-index: 30; display: flex; flex-direction: column; justify-content: space-between; padding: 48px; pointer-events: none; }
    #title-screen button { pointer-events: auto; background: #ff3b5c; color: #fff; border: none; padding: 14px 28px; border-radius: 8px; font-weight: 800; letter-spacing: 0.12em; text-transform: uppercase; cursor: pointer; margin-top: 20px; }
    #hud { position: fixed; inset: 0; z-index: 20; display: none; flex-direction: column; justify-content: space-between; padding: 16px; pointer-events: none; }
    .hud-row { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
    .hud-bottom { align-items: flex-end; }
    #airport-interaction { position:absolute; left:50%; bottom:23%; transform:translateX(-50%); box-sizing:border-box;
      width:max-content; max-width:calc(100% - 32px); padding:9px 14px; text-align:center; color:#f1f5f9; }
    #airport-action { font-size:15px; font-weight:700; }
    #airport-guidance { font-size:12px; color:#bae6fd; }
    #airport-action + #airport-guidance { margin-top:4px; }
    #airport-action kbd { color:#0c2235; background:#e0f2fe; padding:3px 6px; margin-right:7px; border-radius:4px; }
    .hud-controls { pointer-events: auto; display: flex; gap: 6px; padding: 6px; flex-wrap: wrap; align-items: center; }
    .hud-controls button, .hud-controls select { background: rgba(255,255,255,0.08); color: #f1f5f9; border: none; border-radius: 6px; padding: 6px 10px; font-size: 12px; font-weight: 600; cursor: pointer; }
    #hud-speed { font-size: 38px; font-weight: 900; font-variant-numeric: tabular-nums; line-height: 1; }
    .bar-bg { width: 140px; height: 6px; background: rgba(255,255,255,0.12); border-radius: 99px; overflow: hidden; margin-top: 6px; }
    #hud-speedbar { height: 100%; background: #ff3b5c; width: 0%; }
    #btn-minimap { background: none; border: 0; border-radius: 10px; pointer-events: auto; }
    #btn-minimap:focus-visible { outline: 2px solid #67e8f9; outline-offset: 3px; }
    #minimap { display: block; width: min(156px, 35vw); height: min(156px, 35vw); flex: 0 0 auto; border-radius: 10px; border: 2px solid rgba(56,189,248,0.45); pointer-events: auto; cursor: pointer; }
    #pause-modal, #map-modal { position: fixed; inset: 0; z-index: 40; display: none; align-items: center; justify-content: center; background: rgba(4,16,27,0.88); padding: 20px; }
    .modal-card { width: 340px; padding: 24px; display: flex; flex-direction: column; gap: 10px; }
    .modal-card button { padding: 10px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.15); background: rgba(255,255,255,0.07); color: #fff; font-weight: 700; cursor: pointer; }
    .modal-card button.primary { background: #ff3b5c; border: none; }
    .map-box { display: flex; max-width: 1100px; width: 100%; height: 82vh; overflow: hidden; }
    #world-map-canvas { flex: 1; height: 100%; object-fit: contain; background: #04182b; }
    .map-side { width: 290px; border-left: 1px solid rgba(255,255,255,0.12); display: flex; flex-direction: column; padding: 12px; gap: 8px; overflow-y: auto; }
    .region-btn { text-align: left; padding: 7px 10px; border-radius: 6px; border: none; background: rgba(255,255,255,0.05); color: #e2e8f0; font-size: 12px; cursor: pointer; }
    .region-btn:hover { background: rgba(56,189,248,0.22); }
  </style>
</head>
<body data-state="title">
  <div id="game-canvas"></div>
  <div id="title-screen">
    <div>
      <h1 style="font-size:48px;font-weight:900;letter-spacing:0.06em;">VICE <span style="color:#67e8f9">HORIZONS</span></h1>
      <p style="font-size:13px;letter-spacing:0.2em;color:#cbd5e1;margin-top:4px;">20×20 KM MEDITERRANEAN OPEN WORLD</p>
      <button id="btn-start" data-start="true">Enter Island</button>
    </div>
    <div style="font-size:12px;color:#e2e8f0;">WASD Move · F Enter / Exit · E Interact · Space Handbrake · C Camera · T Weather · M World Map · R Respawn · Esc Pause</div>
  </div>

  <div id="hud">
    <div class="hud-row">
      <div class="panel" style="padding:10px 14px;pointer-events:auto;">
        <div id="hud-subtitle" style="font-size:10px;font-weight:700;letter-spacing:0.14em;color:#67e8f9;text-transform:uppercase;"></div>
        <div id="hud-region" style="font-size:18px;font-weight:800;"></div>
        <div id="hud-wanted" role="status" hidden style="color:#fcd34d;font-size:12px;font-weight:800;"></div>
        <div id="hud-road" style="font-size:11px;color:#cbd5e1;"></div>
      </div>
      <div class="panel hud-controls">
        <span id="hud-fps" style="font-size:12px;font-weight:700;color:#6ee7b7;padding:0 6px;">60 FPS</span>
        <button id="btn-cam">Chase Cam [C]</button>
        <select id="sel-quality" aria-label="Graphics Quality">
          <option value="low" selected>Low</option>
          <option value="medium">Medium</option>
          <option value="high">High</option>
        </select>
        <select id="sel-handling" aria-label="Driving handling" title="Driving handling">
          <option value="balanced" selected>Balanced Driving</option>
          <option value="simulation">Simulation</option>
          <option value="accessible">Accessible</option>
        </select>
        <button id="btn-weather" title="Auto / Dry / Rain">Weather: auto [T]</button>
        <button id="btn-map">Map [M]</button>
        <button id="btn-respawn">Respawn [R]</button>
        <button id="btn-debug">Debug</button>
        <button id="btn-mute">Audio</button>
        <button id="btn-pause">Pause</button>
      </div>
    </div>
    <div id="airport-interaction" class="panel" role="status" hidden>
      <div id="airport-action"><kbd id="airport-action-key" hidden></kbd><span id="airport-action-text"></span></div>
      <div id="airport-guidance"></div>
    </div>
    <div class="hud-row hud-bottom">
      <div class="panel" style="padding:10px 14px;">
        <div id="hud-driving"><div style="display:flex;align-items:baseline;gap:10px;">
          <span id="hud-speed">0</span>
          <div>
            <div style="font-size:10px;font-weight:700;color:#67e8f9;">KM/H</div>
            <div id="hud-gear" style="font-size:11px;font-weight:800;color:#fcd34d;">GEAR N</div>
          </div>
        </div>
        <div class="bar-bg"><div id="hud-speedbar"></div></div></div>
        <div id="hud-vehicle-prompt" style="margin-top:6px;font-size:11px;color:#e2e8f0;"></div>
        <div id="hud-damage" role="status" hidden style="margin-top:5px;color:#fcd34d;font-size:12px;font-weight:700;"></div>
        <div id="hud-activity-objective" style="color:#a5f3fc;font-size:12px;"></div>
        <div id="hud-activity-prompt" style="color:#fff;font-weight:700;font-size:12px;"></div>
        <div id="hud-activity-notice" role="status" style="color:#a7f3d0;font-size:12px;"></div>
        <div id="hud-cash" aria-label="Cash" style="margin-top:4px;color:#a7f3d0;font-size:10px;"></div>
      </div>
      <button id="btn-minimap" aria-label="Open Island Atlas"><canvas id="minimap" width="156" height="156"></canvas></button>
    </div>
  </div>

  <div id="pause-modal">
    <div class="panel modal-card">
      <h2 style="font-size:18px;font-weight:900;text-transform:uppercase;">Paused</h2>
      <button id="btn-resume" class="primary">Resume Driving</button>
      <button id="btn-respawn-pause">Respawn on Nearest Road</button>
      <button id="btn-title">Return to Title</button>
    </div>
  </div>

  <div id="map-modal">
    <div class="panel map-box">
      <div style="position:relative;flex:1;min-width:0;min-height:0;overflow:hidden;">
        <canvas id="world-map-canvas" width="760" height="760" style="width:100%;height:100%;object-fit:unset;cursor:grab;touch-action:none;"></canvas>
        <div style="position:absolute;left:12px;top:12px;display:flex;gap:5px;">
          <button id="btn-map-zoom-in" title="Zoom in">+</button>
          <button id="btn-map-zoom-out" title="Zoom out">−</button>
          <button id="btn-map-reset" title="Reset map">Reset</button>
        </div>
      </div>
      <div class="map-side">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong style="font-size:13px;">ISLAND ATLAS</strong>
          <button id="btn-map-close" style="background:none;border:none;color:#fff;font-size:16px;cursor:pointer;">✕</button>
        </div>
        <p id="atlas-wanted" hidden style="font-size:12px;color:#fcd34d;">Fast travel is unavailable during a police response.</p>
        <p style="font-size:11px;"><span style="color:#73e1aa;">■ Business</span> · <span style="color:#67e8f9;">◆ Delivery</span> · <span style="color:#dfbbff;">◆ Roadside</span></p>
        <div id="region-list" style="display:flex;flex-direction:column;gap:4px;"></div>
      </div>
    </div>
  </div>

  <script type="module">
${jsCode}
  </script>
</body>
</html>`;

const vendor = path.resolve('public/vendor');
fs.mkdirSync(path.join(vendor, 'jsm/environments'), { recursive: true });
for (const [source, destination] of [
  ['build/three.module.js', 'three.module.js'],
  ['build/three.core.js', 'three.core.js'],
  ['examples/jsm/environments/RoomEnvironment.js', 'jsm/environments/RoomEnvironment.js'],
  ['examples/jsm/loaders/GLTFLoader.js', 'jsm/loaders/GLTFLoader.js'],
  ['examples/jsm/utils/BufferGeometryUtils.js', 'jsm/utils/BufferGeometryUtils.js'],
  ['examples/jsm/utils/SkeletonUtils.js', 'jsm/utils/SkeletonUtils.js'],
  ['LICENSE', 'THREE_LICENSE.txt'],
]) {
  const file = path.join(vendor, destination);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.copyFileSync(path.join(three, source), file);
}
fs.writeFileSync('public/vice-horizons.html', html, 'utf8');
const rootHtml = html
  .replaceAll('"./vendor/', '"./public/vendor/')
  .replace(/(['"])\.\/porto-ventura\//g, '$1./public/porto-ventura/')
  .replace(/(['"])\.\/monte-carlo-v19\//g, '$1./public/monte-carlo-v19/')
  .replace(/(['"])\.\/airport-v27\//g, '$1./public/airport-v27/')
  .replace(/(['"])\.\/assets\//g, '$1./public/assets/');
fs.writeFileSync('vice-horizons.html', rootHtml, 'utf8');
console.log(`Built public/vice-horizons.html (${(html.length / 1024).toFixed(1)} KB, vendored Three.js)`);
