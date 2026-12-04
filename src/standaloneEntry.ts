import { CITY_PARKS, HARBOR_FACILITIES } from './game/cityBlueprint';
import { buildCoastDifferenceCanvas } from './game/coastDifferenceCanvas';
import {
  CAMERA_MODE_LABELS,
  type HudTelemetry,
  ViceHorizonsEngine,
} from './game/gameEngine';
import { wantedMessage } from './game/wantedSystem';
import { drawActivityMarkers, drawPoliceSearchArea, drawVectorMap, mapWorldToScreen } from './game/mapRenderer';
import type { HandlingProfile } from './game/vehiclePhysics';
import { getNaturalHeight } from './game/terrainBase';
import {
  ALL_LAND_POLYGONS,
  LAGUNA_ESMERALDA_POLYGON,
  REGIONS,
  RIVER_CENTERLINE,
  VALLE_VERDE_RESERVOIR_POLYGON,
  WORLD_HALF,
  WORLD_SIZE, MASTER_MAP_GRID, AIRPORT_LAYOUT, CITY_DISTRICTS, SECONDARY_WATERWAYS,
} from './game/worldData';

const mount = document.getElementById('game-canvas')!;
const titleScreen = document.getElementById('title-screen')!;
const hudEl = document.getElementById('hud')!;
const pauseModal = document.getElementById('pause-modal')!;
const mapModal = document.getElementById('map-modal')!;

const speedEl = document.getElementById('hud-speed')!;
const speedReadout = document.getElementById('hud-driving');
const vehiclePrompt = document.getElementById('hud-vehicle-prompt');
const airportInteraction = document.getElementById('airport-interaction');
const airportAction = document.getElementById('airport-action');
const airportKey = document.getElementById('airport-action-key');
const airportActionText = document.getElementById('airport-action-text');
const airportGuidance = document.getElementById('airport-guidance');
const damageStatus = document.getElementById('hud-damage');
const activityObjective = document.getElementById('hud-activity-objective');
const activityPrompt = document.getElementById('hud-activity-prompt');
const activityNotice = document.getElementById('hud-activity-notice');
const activityCash = document.getElementById('hud-cash');
const gearEl = document.getElementById('hud-gear')!;
const speedBarEl = document.getElementById('hud-speedbar')!;
const stabilityEl = document.getElementById('hud-stability');
const regionEl = document.getElementById('hud-region')!;
const subtitleEl = document.getElementById('hud-subtitle')!;
const roadEl = document.getElementById('hud-road')!;
const fpsEl = document.getElementById('hud-fps')!;
const wantedEl = document.getElementById('hud-wanted');
const atlasWanted = document.getElementById('atlas-wanted');
const camBtn = document.getElementById('btn-cam') as HTMLButtonElement;
const qualitySelect = document.getElementById('sel-quality') as HTMLSelectElement;
const handlingSelect = document.getElementById('sel-handling') as HTMLSelectElement;
const miniCanvas = document.getElementById('minimap') as HTMLCanvasElement;
const mapCanvas = document.getElementById('world-map-canvas') as HTMLCanvasElement;
const regionListEl = document.getElementById('region-list')!;

let mapOpen = false;
let gameState: 'title' | 'playing' | 'paused' = 'title';
let muted = false;
let debugOn = false;
let lastTelemetry: HudTelemetry | null = null;

// World, roads and coastal features are drawn as vectors at the current
// resolution. The master-plan artwork remains a debug-only comparison.
let mapZoom=1;
let mapPan={x:0,y:0};
function configureCanvas(canvas:HTMLCanvasElement):{ctx:CanvasRenderingContext2D;w:number;h:number} {
  const ctx=canvas.getContext('2d')!;
  const w = Math.max(1, canvas.clientWidth);
  const h = Math.max(1, canvas.clientHeight);
  const dpr=Math.min(2.5,window.devicePixelRatio||1);
  const width=Math.round(w*dpr),height=Math.round(h*dpr);
  if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
  ctx.setTransform(dpr,0,0,dpr,0,0);
  return {ctx,w,h};
}

const mapReference = new Image();
mapReference.src='./assets/aistudio/image_4c128539.png';
mapReference.onload=()=>{if(mapOpen && lastTelemetry)drawWorldMap(lastTelemetry);};
const referenceLandMask=new Image();
let mapDifferenceCanvas:HTMLCanvasElement|null=null;
referenceLandMask.src='./assets/geo/reference-land-mask.png';
referenceLandMask.onload=()=>{
  mapDifferenceCanvas=buildCoastDifferenceCanvas(referenceLandMask);
  if(mapOpen&&lastTelemetry)drawWorldMap(lastTelemetry);
};
let mapReferenceMode:'split'|'overlay'|'reference'|'generated'|'difference'='generated';
let mapReferenceOpacity=0.48;

function drawMinimap(t: HudTelemetry): void {
  const {ctx,w,h}=configureCanvas(miniCanvas);
  const view = { width: w, height: h, centerX: t.x, centerZ: t.z, metresPerPixel: 4.5 };
  drawVectorMap(ctx, view);
  drawPoliceSearchArea(ctx, view, t.policeSearchArea);
  drawActivityMarkers(ctx, view, t.activities.markers, true);
  ctx.save();ctx.translate(w/2,h/2);ctx.rotate(-t.yaw);
  ctx.fillStyle='#ff3b5c';ctx.strokeStyle='#fff';ctx.lineWidth=1.6;
  ctx.beginPath();ctx.moveTo(0,-8);ctx.lineTo(6,6);ctx.lineTo(0,3);ctx.lineTo(-6,6);
  ctx.closePath();ctx.fill();ctx.stroke();ctx.restore();
}

function drawWorldMap(t: HudTelemetry): void {
  const {ctx,w,h}=configureCanvas(mapCanvas);
  const side=Math.min(w,h);
  const metresPerPixel=WORLD_SIZE/(side*mapZoom);
  const view={width:w,height:h,centerX:-mapPan.x*metresPerPixel,centerZ:-mapPan.y*metresPerPixel,metresPerPixel};
  drawVectorMap(ctx,view,()=>{
    requestAnimationFrame(()=>{if(mapOpen&&lastTelemetry)drawWorldMap(lastTelemetry);});
  });
  if(mapReferenceMode!=='generated'){
    ctx.save();ctx.translate(w/2+mapPan.x,h/2+mapPan.y);
    ctx.scale(mapZoom,mapZoom);ctx.translate(-side/2,-side/2);
    if(mapReference.complete&&mapReference.naturalWidth&&mapReferenceMode!=='difference'){
      if(mapReferenceMode==='split'){ctx.beginPath();ctx.rect(side/2,0,side/2,side);ctx.clip();}
      if(mapReferenceMode==='overlay')ctx.globalAlpha=mapReferenceOpacity;
      const g=MASTER_MAP_GRID;
      ctx.drawImage(mapReference,g.leftPx,g.topPx,g.rightPx-g.leftPx,g.bottomPx-g.topPx,0,0,side,side);
    }
    if(mapReferenceMode==='difference'&&mapDifferenceCanvas){ctx.drawImage(mapDifferenceCanvas,0,0,side,side);}
    ctx.restore();
  }
  drawPoliceSearchArea(ctx, view, t.policeSearchArea);
  drawActivityMarkers(ctx, view, t.activities.markers);
  ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='700 11px system-ui,sans-serif';
  for(const r of REGIONS){
    const [rx,ry]=mapWorldToScreen(r.x,r.z,view);
    if(rx<-70||rx>w+70||ry<-20||ry>h+20)continue;
    if(metresPerPixel>11&&r.category!=='city'&&r.category!=='mountain')continue;
    ctx.fillStyle='rgba(6,19,31,.82)';const labelWidth=ctx.measureText(r.name).width+8;
    ctx.fillRect(rx-labelWidth/2,ry-8,labelWidth,16);ctx.fillStyle='#f8fafc';ctx.fillText(r.name,rx,ry);
  }
  const [px,py]=mapWorldToScreen(t.x,t.z,view);
  ctx.save();ctx.translate(px,py);ctx.rotate(-t.yaw);
  ctx.fillStyle='#ff3b5c';ctx.strokeStyle='#fff';ctx.lineWidth=2;
  ctx.beginPath();ctx.moveTo(0,-10);ctx.lineTo(7,7);ctx.lineTo(0,3);ctx.lineTo(-7,7);
  ctx.closePath();ctx.fill();ctx.stroke();ctx.restore();
}

function syncPanels(): void {
  titleScreen.style.display = gameState === 'title' ? 'flex' : 'none';
  hudEl.style.display = gameState === 'playing' ? 'flex' : 'none';
  pauseModal.style.display = gameState === 'paused' && !mapOpen ? 'flex' : 'none';
  mapModal.style.display = mapOpen ? 'flex' : 'none';
  if (mapOpen && lastTelemetry) drawWorldMap(lastTelemetry);
}

const autostart = new URLSearchParams(window.location.search).get('autostart') === '1';
if (autostart) gameState = 'playing';

const engine = new ViceHorizonsEngine(mount, {
  initialQuality: 'low',
  autostart,
  onTelemetry: (t) => {
    const wasWanted = (lastTelemetry?.wanted.level ?? 0) > 0;
    lastTelemetry = t;
    const isWanted = t.wanted.level > 0;
    if (wantedEl) {
      wantedEl.hidden = !isWanted;
      const message = isWanted ? `${'★'.repeat(t.wanted.level)}${'☆'.repeat(6 - t.wanted.level)} · ${wantedMessage(t.wanted)}` : '';
      if (wantedEl.textContent !== message) wantedEl.textContent = message;
    }
    if (wasWanted !== isWanted) {
      for (const button of regionListEl.querySelectorAll('button')) button.disabled = isWanted;
      if (atlasWanted) atlasWanted.hidden = !isWanted;
    }
    if (airportInteraction && airportAction && airportKey && airportActionText && airportGuidance) {
      const prompt = t.airportInteraction?.prompt ?? '';
      const guidance = t.airportInteraction?.guidance ?? '';
      const key = /^([EFK]) · (.+)$/.exec(prompt);
      airportInteraction.hidden = !prompt && !guidance;
      airportAction.hidden = !prompt;
      airportKey.hidden = !key;
      if (airportKey.textContent !== (key?.[1] ?? '')) airportKey.textContent = key?.[1] ?? '';
      if (airportActionText.textContent !== (key?.[2] ?? prompt)) airportActionText.textContent = key?.[2] ?? prompt;
      airportGuidance.hidden = !guidance;
      if (airportGuidance.textContent !== guidance) airportGuidance.textContent = guidance;
    }
    if (speedReadout) speedReadout.hidden = t.onFoot;
    if (vehiclePrompt && vehiclePrompt.textContent !== t.vehiclePrompt) vehiclePrompt.textContent = t.vehiclePrompt;
    if (damageStatus) {
      damageStatus.hidden = !t.damageLabel;
      if (damageStatus.textContent !== t.damageLabel) damageStatus.textContent = t.damageLabel;
    }
    if (activityObjective && activityObjective.textContent !== t.activities.objective) activityObjective.textContent = t.activities.objective;
    if (activityPrompt && activityPrompt.textContent !== t.activities.prompt) activityPrompt.textContent = t.activities.prompt;
    if (activityNotice && activityNotice.textContent !== t.activities.notice) activityNotice.textContent = t.activities.notice;
    const cashLabel = `€${t.activities.cash}`;
    if (activityCash && activityCash.textContent !== cashLabel) activityCash.textContent = cashLabel;
    speedEl.textContent = String(t.speedKmh);
    gearEl.textContent = t.surfaceType === 'flight' ? 'FLIGHT' : `GEAR ${t.reversing ? 'R' : t.speedKmh > 1 ? `D${t.gear}` : 'N'}`;
    if(stabilityEl){
      stabilityEl.textContent=t.stabilityActive?'ESP CORRECTING':t.tractionControlActive?'TRACTION CONTROL':t.absActive?'ABS ACTIVE':'ESP ON';
      stabilityEl.style.color=(t.stabilityActive||t.tractionControlActive||t.absActive)?'#fcd34d':'#86efac';
    }
    speedBarEl.style.width = `${Math.min(100, (t.speedKmh / 220) * 100)}%`;
    regionEl.textContent = t.regionName;
    subtitleEl.textContent = t.regionSubtitle;
    if (qualitySelect.value !== t.quality) qualitySelect.value = t.quality;
    roadEl.textContent = `${t.roadName ?? (t.inWater ? 'Coastal Waters' : 'Island Terrain')} · ${Math.round(t.y)}m · ${t.weatherLabel} · ${t.surfaceType}`;
    const weatherButton=document.getElementById('btn-weather');
    if (weatherButton) weatherButton.textContent=`Weather: ${t.weatherMode} [T]`;
    fpsEl.textContent = `${t.fps} FPS`;
    const cameraLabel = t.onFoot ? (t.firstPersonOnFoot ? 'First Person' : 'Third Person') : CAMERA_MODE_LABELS[t.cameraMode];
    camBtn.textContent = `${cameraLabel} [C]`;
    if (gameState === 'playing' && !mapOpen) drawMinimap(t);
    if (mapOpen) drawWorldMap(t);
  },
  onActionShortcut: (action) => {
    if (action === 'map') {
      mapOpen = !mapOpen;
      syncPanels();
    } else if (action === 'pause') {
      if (mapOpen) {
        mapOpen = false;
      } else if (gameState === 'playing') {
        gameState = 'paused';
        engine.setGameState('paused');
      } else if (gameState === 'paused') {
        gameState = 'playing';
        engine.setGameState('playing');
      }
      syncPanels();
    }
  },
});

(window as unknown as { __VICE_HORIZONS__?: ViceHorizonsEngine }).__VICE_HORIZONS__ = engine;

document.getElementById('btn-start')!.addEventListener('click', () => {
  gameState = 'playing';
  engine.startGame();
  syncPanels();
});
document.getElementById('btn-resume')!.addEventListener('click', () => {
  gameState = 'playing';
  engine.setGameState('playing');
  syncPanels();
});
document.getElementById('btn-respawn-pause')!.addEventListener('click', () => {
  engine.respawn();
  gameState = 'playing';
  engine.setGameState('playing');
  syncPanels();
});
document.getElementById('btn-title')!.addEventListener('click', () => {
  engine.resetToSpawn();
  gameState = 'title';
  engine.setGameState('title');
  syncPanels();
});
camBtn.addEventListener('click', () => engine.cycleCameraMode());
qualitySelect.addEventListener('change', () => {
  engine.setQuality(qualitySelect.value as 'low' | 'medium' | 'high');
});
handlingSelect.addEventListener('change', () => {
  engine.setHandlingProfile(handlingSelect.value as HandlingProfile);
  handlingSelect.blur();
});
function openMap(): void {
  mapOpen = true;
  syncPanels();
}
document.getElementById('btn-map')!.addEventListener('click', openMap);
document.getElementById('btn-minimap')?.addEventListener('click', openMap);
document.getElementById('map-reference-mode')?.addEventListener('change',e=>{
  mapReferenceMode=(e.target as HTMLSelectElement).value as typeof mapReferenceMode;
  if(mapOpen&&lastTelemetry)drawWorldMap(lastTelemetry);
});
document.getElementById('map-reference-opacity')?.addEventListener('input',e=>{
  mapReferenceOpacity=Number((e.target as HTMLInputElement).value);
  if(mapOpen&&lastTelemetry)drawWorldMap(lastTelemetry);
});
let dragPointer:{x:number;y:number}|null=null;
mapCanvas.addEventListener('pointerdown',e=>{dragPointer={x:e.clientX,y:e.clientY};mapCanvas.setPointerCapture(e.pointerId);});
mapCanvas.addEventListener('pointermove',e=>{
  if(!dragPointer)return;
  mapPan.x+=e.clientX-dragPointer.x;mapPan.y+=e.clientY-dragPointer.y;
  dragPointer={x:e.clientX,y:e.clientY};
  if(lastTelemetry)drawWorldMap(lastTelemetry);
});
mapCanvas.addEventListener('pointerup',()=>{dragPointer=null;});
mapCanvas.addEventListener('pointercancel',()=>{dragPointer=null;});
mapCanvas.addEventListener('wheel',e=>{
  e.preventDefault();mapZoom=Math.max(.8,Math.min(28,mapZoom*(e.deltaY<0?1.25:.8)));
  if(lastTelemetry)drawWorldMap(lastTelemetry);
},{passive:false});
document.getElementById('btn-map-zoom-in')?.addEventListener('click',()=>{
  mapZoom=Math.min(28,mapZoom*1.3);if(lastTelemetry)drawWorldMap(lastTelemetry);
});
document.getElementById('btn-map-zoom-out')?.addEventListener('click',()=>{
  mapZoom=Math.max(.8,mapZoom/1.3);if(lastTelemetry)drawWorldMap(lastTelemetry);
});
document.getElementById('btn-map-reset')?.addEventListener('click',()=>{
  mapZoom=1;mapPan={x:0,y:0};if(lastTelemetry)drawWorldMap(lastTelemetry);
});
if(typeof ResizeObserver!=='undefined')new ResizeObserver(()=>{if(mapOpen&&lastTelemetry)drawWorldMap(lastTelemetry);}).observe(mapCanvas);

document.getElementById('btn-map-close')!.addEventListener('click', () => {
  mapOpen = false;
  syncPanels();
});
document.getElementById('btn-respawn')!.addEventListener('click', () => engine.respawn());
document.getElementById('btn-weather')!.addEventListener('click', () => engine.cycleWeatherMode());
document.getElementById('btn-debug')!.addEventListener('click', () => {
  debugOn = !debugOn;
  engine.setDebugOverlay(debugOn);
});
document.getElementById('btn-mute')!.addEventListener('click', (e) => {
  muted = !muted;
  engine.setMuted(muted);
  (e.currentTarget as HTMLElement).textContent = muted ? 'Muted' : 'Audio';
});
document.getElementById('btn-pause')!.addEventListener('click', () => {
  gameState = 'paused';
  engine.setGameState('paused');
  syncPanels();
});

for (const r of REGIONS) {
  const btn = document.createElement('button');
  btn.className = 'region-btn';
  btn.textContent = `${r.name} — ${r.subtitle}`;
  btn.addEventListener('click', () => {
    if (!engine.teleportTo(r.x, r.z)) return;
    mapOpen = false;
    gameState = 'playing';
    engine.setGameState('playing');
    syncPanels();
  });
  regionListEl.appendChild(btn);
}

window.addEventListener('keydown', (e) => {
  if (gameState === 'title' && (e.code === 'Enter' || e.code === 'Space')) {
    e.preventDefault();
    gameState = 'playing';
    engine.startGame();
    syncPanels();
  }
});

syncPanels();
