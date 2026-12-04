import React, { useEffect, useRef } from 'react';
import {
  Bug,
  Camera,
  Map as MapIcon,
  Pause,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { QualityPreset } from '../game/chunkStreamer';
import type { HandlingProfile } from '../game/vehiclePhysics';
import { wantedMessage } from '../game/wantedSystem';
import { CAMERA_MODE_LABELS, type HudTelemetry } from '../game/gameEngine';
import { drawActivityMarkers, drawPoliceSearchArea, drawVectorMap } from '../game/mapRenderer';

interface GameHudProps {
  telemetry: HudTelemetry;
  muted: boolean;
  debugEnabled: boolean;
  onCycleCamera: () => void;
  onChangeQuality: (q: QualityPreset) => void;
  onChangeHandlingProfile: (profile: HandlingProfile) => void;
  onCycleWeather: () => void;
  onOpenMap: () => void;
  onRespawn: () => void;
  onToggleMute: () => void;
  onToggleDebug: () => void;
  onPause: () => void;
}

const MINI_SIZE = 156;
export const GameHud: React.FC<GameHudProps> = ({
  telemetry,
  muted,
  debugEnabled,
  onCycleCamera,
  onChangeQuality,
  onChangeHandlingProfile,
  onCycleWeather,
  onOpenMap,
  onRespawn,
  onToggleMute,
  onToggleDebug,
  onPause,
}) => {
  const miniRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = miniRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    const size = Math.round(MINI_SIZE * dpr);
    if (canvas.width !== size || canvas.height !== size) { canvas.width = size; canvas.height = size; }
    ctx.setTransform(dpr,0,0,dpr,0,0);
    // Redraw real geographical vector paths at the CURRENT viewport scale,
    // never enlarge a cached 400-pixel island atlas.
    const view = { width: MINI_SIZE, height: MINI_SIZE, centerX: telemetry.x, centerZ: telemetry.z, metresPerPixel: 4.5 };
    drawVectorMap(ctx, view);
    drawPoliceSearchArea(ctx, view, telemetry.policeSearchArea);
    drawActivityMarkers(ctx, view, telemetry.activities.markers, true);
    ctx.save();ctx.translate(MINI_SIZE/2,MINI_SIZE/2);ctx.rotate(-telemetry.yaw);
    ctx.fillStyle='#ff3b5c';ctx.strokeStyle='#ffffff';ctx.lineWidth=1.6;
    ctx.beginPath();ctx.moveTo(0,-8);ctx.lineTo(6,6);ctx.lineTo(0,3);ctx.lineTo(-6,6);
    ctx.closePath();ctx.fill();ctx.stroke();ctx.restore();
  }, [telemetry.x, telemetry.z, telemetry.yaw, telemetry.policeSearchArea, telemetry.activities.markers]);

  const speedPct = Math.min(100, (telemetry.speedKmh / 220) * 100);
  const gearLabel = telemetry.reversing ? 'R' : telemetry.speedKmh > 1 ? `D${telemetry.gear}` : 'N';

  return (
    <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-4">
      {/* Top Perimeter Row */}
      <div className="flex items-start justify-between gap-3">
        {/* Top-Left Region & Road Plaque */}
        <div className="pointer-events-auto rounded-lg border border-cyan-300/20 bg-[#071828]/86 px-3.5 py-2 shadow-lg">
          <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-cyan-300">
            {telemetry.regionSubtitle}
          </div>
          <div className="text-lg font-extrabold tracking-tight text-white">
            {telemetry.regionName}
          </div>
          {telemetry.wanted.level > 0 && (
            <div className="mt-1 font-semibold text-amber-300" role="status">
              <div className="tracking-widest" aria-label={`Wanted level ${telemetry.wanted.level} of 6`}>
                {'★'.repeat(telemetry.wanted.level)}<span className="opacity-40">{'☆'.repeat(6 - telemetry.wanted.level)}</span>
              </div>
              <div className="text-[11px]">{wantedMessage(telemetry.wanted)}</div>
            </div>
          )}
          <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-300 tabular-nums">
            <span>{telemetry.roadName ?? (telemetry.inWater ? 'Coastal Waters' : 'Island Terrain')}</span>
            <span className="text-slate-500">·</span>
            <span>{Math.round(telemetry.y)}m elev</span>
          </div>
          <div className="mt-1 text-[11px] text-cyan-200">{telemetry.weatherLabel} · {telemetry.surfaceType}
          </div>
        </div>

        {/* Top-Right Compact Utility Cluster */}
        <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-1.5 rounded-lg border border-white/12 bg-[#071828]/86 p-1.5 shadow-lg">
          <button type="button" tabIndex={-1} onClick={(e) => { e.currentTarget.blur(); onCycleWeather(); }}
            className="rounded-md bg-white/8 px-2 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-white/15"
            title="Cycle automatic, dry and rainy weather (T)">Weather: {telemetry.weatherMode}</button>
          <span
            className="px-2 text-xs font-bold tabular-nums text-emerald-300"
            aria-label="FPS Counter"
          >
            {telemetry.fps} FPS
          </span>

          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onCycleCamera();
            }}
            className="flex items-center gap-1.5 rounded-md bg-white/8 px-2.5 py-1.5 text-xs font-semibold text-slate-100 hover:bg-cyan-500/25"
            aria-label="Switch Camera"
          >
            <Camera className="h-3.5 w-3.5 text-cyan-300" />
            <span>{telemetry.onFoot ? (telemetry.firstPersonOnFoot ? 'First Person' : 'Third Person') : CAMERA_MODE_LABELS[telemetry.cameraMode]}</span>
            <kbd className="rounded bg-black/35 px-1 text-[10px] text-slate-300">C</kbd>
          </button>

          <label className="flex items-center gap-1 rounded-md bg-white/8 px-2 py-1 text-xs text-slate-200">
            <span className="sr-only">Graphics Quality</span>
            <select
              aria-label="Graphics Quality"
              value={telemetry.quality}
              onChange={(e) => {
                e.currentTarget.blur();
                onChangeQuality(e.target.value as QualityPreset);
              }}
              className="bg-transparent text-xs font-semibold text-white outline-none"
            >
              <option value="low" className="bg-[#071828]">Low</option>
              <option value="medium" className="bg-[#071828]">Medium</option>
              <option value="high" className="bg-[#071828]">High</option>
            </select>
          </label>

          <label className="flex items-center gap-1 rounded-md bg-white/8 px-2 py-1 text-xs text-slate-200">
            <span className="sr-only">Driving handling</span>
            <select
              aria-label="Driving handling"
              value={telemetry.handlingProfile}
              onChange={(e) => {
                e.currentTarget.blur();
                onChangeHandlingProfile(e.target.value as HandlingProfile);
              }}
              className="bg-transparent text-xs font-semibold text-white outline-none"
            >
              <option value="balanced" className="bg-[#071828]">Balanced Driving</option>
              <option value="simulation" className="bg-[#071828]">Simulation</option>
              <option value="accessible" className="bg-[#071828]">Accessible</option>
            </select>
          </label>

          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onOpenMap();
            }}
            className="flex items-center gap-1 rounded-md bg-cyan-500/20 px-2.5 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/35"
            aria-label="Open World Map"
          >
            <MapIcon className="h-3.5 w-3.5" />
            <span>Map</span>
            <kbd className="rounded bg-black/35 px-1 text-[10px]">M</kbd>
          </button>

          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onRespawn();
            }}
            className="rounded-md bg-white/8 p-1.5 text-slate-200 hover:bg-white/15"
            title="Recover on the nearest road and repair when clear (R)"
            aria-label="Respawn Car"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleDebug();
            }}
            className={`rounded-md p-1.5 ${
              debugEnabled ? 'bg-amber-500/30 text-amber-300' : 'bg-white/8 text-slate-300 hover:bg-white/15'
            }`}
            title="Toggle World Debug Overlay"
            aria-label="Toggle World Debug Overlay"
          >
            <Bug className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleMute();
            }}
            className="rounded-md bg-white/8 p-1.5 text-slate-200 hover:bg-white/15"
            aria-label={muted ? 'Unmute Audio' : 'Mute Audio'}
          >
            {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onPause();
            }}
            className="rounded-md bg-white/8 p-1.5 text-slate-200 hover:bg-white/15"
            aria-label="Pause Game"
          >
            <Pause className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Bottom Perimeter Row */}
      {telemetry.airportInteraction && (
        <div role="status" className="pointer-events-none absolute bottom-[23%] left-1/2 max-w-[90vw] w-max -translate-x-1/2 rounded-lg border border-white/20 bg-slate-950/90 px-4 py-2 text-center text-white shadow-lg">
          {telemetry.airportInteraction.prompt && (
            <div className="text-sm font-semibold">{telemetry.airportInteraction.prompt}</div>
          )}
          {telemetry.airportInteraction.guidance && (
            <div className="text-xs text-sky-200">{telemetry.airportInteraction.guidance}</div>
          )}
        </div>
      )}

      <div className="flex items-end justify-between gap-4">
        {/* Bottom-Left Speedometer */}
        <div className="rounded-lg border border-white/12 bg-[#071828]/88 px-4 py-2.5 shadow-lg">
          <div className="flex items-baseline gap-2.5" hidden={telemetry.onFoot}>
            <span
              className="text-4xl font-black leading-none tracking-tight text-white tabular-nums"
              data-testid="speed-value"
            >
              {telemetry.speedKmh}
            </span>
            <div className="flex flex-col">
              <span className="text-[10px] font-bold uppercase tracking-widest text-cyan-300">
                km/h
              </span>
              <span className="text-xs font-extrabold text-amber-300 tabular-nums">
                {telemetry.surfaceType === 'flight' ? 'FLIGHT' : `GEAR ${gearLabel}`}
              </span>
            </div>
          </div>
          <div className="mt-2 h-1.5 w-36 overflow-hidden rounded-full bg-white/10" hidden={telemetry.onFoot}>
            <div
              className="h-full bg-[#ff3b5c] transition-[width] duration-75"
              style={{ width: `${speedPct}%` }}
            />
          </div>
          <div className="mt-1.5 text-[10px] tracking-wide text-slate-300">
            {telemetry.vehiclePrompt}
          </div>
          {telemetry.damageLabel && <div className="mt-1 text-xs font-semibold text-amber-300" role="status">
            {telemetry.damageLabel}
          </div>}
          <div className="mt-1 text-xs text-cyan-200">{telemetry.activities.objective}</div>
          <div className="text-xs font-semibold text-white">{telemetry.activities.prompt}</div>
          <div className="text-xs text-emerald-200" role="status">{telemetry.activities.notice}</div>
          <div className="mt-1 text-[10px] text-emerald-200" aria-label="Cash">€{telemetry.activities.cash}</div>
        </div>

        {/* Bottom-Right Live Geometry Minimap */}
        <button
          type="button"
          tabIndex={-1}
          onClick={(e) => {
            e.currentTarget.blur();
            onOpenMap();
          }}
          className="pointer-events-auto group relative overflow-hidden rounded-xl border-2 border-cyan-400/35 bg-[#062038] shadow-xl"
          aria-label="Open Full Island Map"
        >
          <canvas
            ref={miniRef}
            width={MINI_SIZE}
            height={MINI_SIZE}
            className="block h-[156px] w-[156px]"
          />
          <span className="absolute bottom-1 right-1.5 rounded bg-black/65 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-cyan-200">
            M · Atlas
          </span>
        </button>
      </div>
    </div>
  );
};
