import React, { useCallback, useEffect, useRef, useState } from 'react';
import { GameHud } from './components/GameHud';
import { WorldMapModal } from './components/WorldMapModal';
import type { QualityPreset } from './game/chunkStreamer';
import type { HandlingProfile } from './game/vehiclePhysics';
import {
  type GameModeState,
  type HudTelemetry,
  ViceHorizonsEngine,
} from './game/gameEngine';
import { PLAYER_SPAWN } from './game/worldData';
import { INITIAL_ACTIVITY_HUD } from './game/activitySystem';

const INITIAL_TELEMETRY: HudTelemetry = {
  speedKmh: 0,
  gear: 1,
  engineRpm: 850,
  reversing: false,
  braking: false,
  stabilityActive: false,
  tractionControlActive: false,
  absActive: false,
  onRoad: true,
  onBridge: false,
  inWater: false,
  regionName: 'Marina del Sol',
  regionSubtitle: 'Waterfront Yacht Basin',
  roadName: 'Paseo Marina del Sol',
  fps: 60,
  x: PLAYER_SPAWN.x,
  y: 4,
  z: PLAYER_SPAWN.z,
  yaw: PLAYER_SPAWN.yaw,
  cameraMode: 'chase',
  quality: 'low',
  handlingProfile: 'balanced',
  weatherLabel: 'Sunny',
  weatherMode: 'auto',
  surfaceType: 'dry asphalt',
  wetness: 0,
  loadedPopChunks: 0,
  highLodChunks: 0,
  wanted: { level: 0, phase: 'clear', reason: null, remaining: 0 },
  policeSearchArea: null,
  onFoot: false,
  vehiclePrompt: 'F · Get out',
  damageLabel: '',
  activities: INITIAL_ACTIVITY_HUD,
};

declare global {
  interface Window {
    __VICE_HORIZONS__?: ViceHorizonsEngine;
  }
}

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<ViceHorizonsEngine | null>(null);

  const autostart =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('autostart') === '1';

  const [gameState, setGameState] = useState<GameModeState>(autostart ? 'playing' : 'title');
  const [mapOpen, setMapOpen] = useState(false);
  const [muted, setMuted] = useState(false);
  const [debugEnabled, setDebugEnabled] = useState(false);
  const [telemetry, setTelemetry] = useState<HudTelemetry>(INITIAL_TELEMETRY);

  const gameStateRef = useRef(gameState);
  const mapOpenRef = useRef(mapOpen);
  gameStateRef.current = gameState;
  mapOpenRef.current = mapOpen;

  const handleStart = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    engine.startGame();
    setGameState('playing');
  }, []);

  const handlePauseToggle = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (mapOpenRef.current) {
      setMapOpen(false);
      return;
    }
    if (gameStateRef.current === 'playing') {
      engine.setGameState('paused');
      setGameState('paused');
    } else if (gameStateRef.current === 'paused') {
      engine.setGameState('playing');
      setGameState('playing');
    }
  }, []);

  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;

    const engine = new ViceHorizonsEngine(mount, {
      initialQuality: 'low',
      autostart,
      onTelemetry: (t) => setTelemetry(t),
      onActionShortcut: (action) => {
        if (action === 'map') {
          setMapOpen((prev) => !prev);
        } else if (action === 'pause') {
          if (mapOpenRef.current) {
            setMapOpen(false);
          } else if (gameStateRef.current === 'playing') {
            engine.setGameState('paused');
            setGameState('paused');
          } else if (gameStateRef.current === 'paused') {
            engine.setGameState('playing');
            setGameState('playing');
          }
        }
      },
    });
    engineRef.current = engine;
    window.__VICE_HORIZONS__ = engine;

    return () => {
      delete window.__VICE_HORIZONS__;
      engine.dispose();
      engineRef.current = null;
    };
  }, [autostart]);

  // Title screen Enter/Space start handshake
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (gameStateRef.current === 'title' && (e.code === 'Enter' || e.code === 'Space')) {
        e.preventDefault();
        handleStart();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleStart]);

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#06131f]">
      {/* Isolated WebGL mount container */}
      <div
        ref={canvasMountRef}
        data-testid="game-canvas-container"
        className="absolute inset-0 h-full w-full"
      />

      {/* Title Screen */}
      {gameState === 'title' && (
        <div className="pointer-events-none absolute inset-0 z-30 flex flex-col justify-between p-8 md:p-12">
          <div className="max-w-md rounded-2xl border border-cyan-300/20 bg-[#061626]/78 p-6 shadow-2xl">
            {/* Bespoke inline SVG Vice Horizons Title Emblem */}
            <svg
              viewBox="0 0 460 155"
              className="w-full max-w-[400px]"
              role="img"
              aria-label="Vice Horizons"
            >
              <defs>
                <linearGradient id="vhSun" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#fde047" />
                  <stop offset="55%" stopColor="#fb7185" />
                  <stop offset="100%" stopColor="#c026d3" />
                </linearGradient>
              </defs>
              <circle cx="58" cy="68" r="42" fill="url(#vhSun)" />
              <rect x="14" y="74" width="88" height="4" fill="#071828" opacity="0.7" />
              <rect x="14" y="84" width="88" height="5" fill="#071828" opacity="0.8" />
              <rect x="14" y="95" width="88" height="7" fill="#071828" opacity="0.9" />
              {/* Palm silhouette */}
              <path
                d="M55 104 Q58 72 68 50 M68 50 Q52 44 40 54 M68 50 Q55 34 45 36 M68 50 Q78 32 92 38 M68 50 Q84 48 92 60"
                stroke="#071828"
                strokeWidth="4.2"
                strokeLinecap="round"
                fill="none"
              />
              <text
                x="116"
                y="64"
                fill="#ffffff"
                fontSize="44"
                fontWeight="900"
                letterSpacing="3"
                fontFamily="system-ui, sans-serif"
              >
                VICE
              </text>
              <text
                x="116"
                y="108"
                fill="#67e8f9"
                fontSize="38"
                fontWeight="900"
                letterSpacing="2"
                fontFamily="system-ui, sans-serif"
              >
                HORIZONS
              </text>
              <text
                x="118"
                y="132"
                fill="#e2e8f0"
                fontSize="12"
                fontWeight="700"
                letterSpacing="3.5"
                fontFamily="system-ui, sans-serif"
              >
                20×20 KM MEDITERRANEAN OPEN WORLD
              </text>
            </svg>

            <div className="pointer-events-auto mt-6 flex items-center gap-3">
              <button
                type="button"
                data-start="true"
                onClick={handleStart}
                className="rounded-lg bg-[#ff3b5c] px-7 py-3.5 text-sm font-extrabold uppercase tracking-widest text-white shadow-xl transition hover:bg-[#ff5370] active:scale-[0.98]"
              >
                Enter Island
              </button>
              <a
                href="/vice-horizons.html"
                download="vice-horizons.html"
                className="rounded-lg border border-white/25 bg-[#071828]/85 px-4 py-3.5 text-xs font-bold uppercase tracking-wider text-cyan-200 hover:bg-[#0d2842]"
              >
                Download HTML
              </a>
            </div>
          </div>

          <div className="text-xs font-medium tracking-wider text-slate-100/90 drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]">
            WASD Move · F Enter / Exit · E Interact · Space Handbrake · C Camera · T Weather · M World Map · R Respawn · Esc Pause
          </div>
        </div>
      )}

      {/* Playing HUD */}
      {gameState === 'playing' && (
        <GameHud
          telemetry={telemetry}
          muted={muted}
          debugEnabled={debugEnabled}
          onCycleCamera={() => engineRef.current?.cycleCameraMode()}
          onChangeQuality={(q: QualityPreset) => engineRef.current?.setQuality(q)}
          onChangeHandlingProfile={(p: HandlingProfile) => engineRef.current?.setHandlingProfile(p)}
          onCycleWeather={() => engineRef.current?.cycleWeatherMode()}
          onOpenMap={() => setMapOpen(true)}
          onRespawn={() => engineRef.current?.respawn()}
          onToggleMute={() => {
            const next = !muted;
            setMuted(next);
            engineRef.current?.setMuted(next);
          }}
          onToggleDebug={() => {
            const next = !debugEnabled;
            setDebugEnabled(next);
            engineRef.current?.setDebugOverlay(next);
          }}
          onPause={handlePauseToggle}
        />
      )}

      {/* Interactive World Map Modal */}
      <WorldMapModal
        open={mapOpen}
        playerX={telemetry.x}
        playerZ={telemetry.z}
        playerYaw={telemetry.yaw}
        policeSearchArea={telemetry.policeSearchArea}
        activityMarkers={telemetry.activities.markers}
        travelLocked={telemetry.wanted.level > 0}
        onClose={() => setMapOpen(false)}
        onTeleport={(x, z) => {
          if (!engineRef.current?.teleportTo(x, z)) return;
          if (gameState !== 'playing') {
            engineRef.current?.setGameState('playing');
            setGameState('playing');
          }
        }}
      />

      {/* Pause Modal */}
      {gameState === 'paused' && !mapOpen && (
        <div
          className="fixed inset-0 z-30 flex items-center justify-center bg-[#04101b]/80 p-4"
          role="dialog"
          aria-label="Game Paused"
        >
          <div className="w-full max-w-sm rounded-xl border border-cyan-400/25 bg-[#071828] p-6 shadow-2xl">
            <h2 className="text-xl font-black uppercase tracking-wider text-white">Paused</h2>
            <p className="mt-1 text-xs text-slate-400">
              {telemetry.regionName} · {Math.round(telemetry.y)}m elevation
            </p>
            <div className="mt-5 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={handlePauseToggle}
                className="rounded-lg bg-[#ff3b5c] py-2.5 text-xs font-extrabold uppercase tracking-wider text-white hover:bg-[#ff5370]"
              >
                Resume Driving
              </button>
              <button
                type="button"
                onClick={() => {
                  engineRef.current?.respawn();
                  handlePauseToggle();
                }}
                className="rounded-lg border border-white/15 bg-white/5 py-2.5 text-xs font-bold uppercase tracking-wider text-slate-200 hover:bg-white/10"
              >
                Respawn on Nearest Road
              </button>
              <button
                type="button"
                onClick={() => setMapOpen(true)}
                className="rounded-lg border border-white/15 bg-white/5 py-2.5 text-xs font-bold uppercase tracking-wider text-cyan-200 hover:bg-white/10"
              >
                Open World Map
              </button>
              <a
                href="/vice-horizons.html"
                download="vice-horizons.html"
                className="rounded-lg border border-white/15 bg-white/5 py-2.5 text-center text-xs font-bold uppercase tracking-wider text-slate-200 hover:bg-white/10"
              >
                Download Standalone HTML
              </a>
              <button
                type="button"
                onClick={() => {
                  engineRef.current?.resetToSpawn();
                  engineRef.current?.setGameState('title');
                  setGameState('title');
                }}
                className="rounded-lg border border-white/10 py-2 text-xs font-semibold uppercase tracking-wider text-slate-400 hover:text-white"
              >
                Return to Title
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
