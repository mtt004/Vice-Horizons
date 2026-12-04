import { buildCoastDifferenceCanvas } from '../game/coastDifferenceCanvas';
import React, { useEffect, useRef, useState } from 'react';
import { Compass, Layers, MapPin, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { drawActivityMarkers, drawPoliceSearchArea, drawVectorMap, mapWorldToScreen } from '../game/mapRenderer';
import type { ActivityMarker } from '../game/activitySystem';
import type { PoliceSearchArea } from '../game/policeSearch';
import { getNaturalHeight } from '../game/terrainBase';
import {
  ALL_LAND_POLYGONS,
  LAGUNA_ESMERALDA_POLYGON,
  REGIONS,
  RIVER_CENTERLINE,
  VALLE_VERDE_RESERVOIR_POLYGON,
  WORLD_HALF,
  WORLD_SIZE, MASTER_MAP_GRID, CITY_DISTRICTS, AIRPORT_LAYOUT, SECONDARY_WATERWAYS,
  type RegionInfo,
} from '../game/worldData';

interface WorldMapModalProps {
  open: boolean;
  playerX: number;
  playerZ: number;
  playerYaw: number;
  policeSearchArea: Readonly<PoliceSearchArea> | null;
  activityMarkers: readonly ActivityMarker[];
  onClose: () => void;
  onTeleport: (x: number, z: number) => void;
  travelLocked: boolean;
}

export const WorldMapModal: React.FC<WorldMapModalProps> = ({
  open,
  playerX,
  playerZ,
  playerYaw,
  policeSearchArea,
  activityMarkers,
  onClose,
  onTeleport,
  travelLocked,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const refImgRef = useRef<HTMLImageElement | null>(null);
  const diffCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [zoom, setZoom] = useState(1.0);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragLast = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const [showRefOverlay, setShowRefOverlay] = useState(false);
  const [compareMode, setCompareMode] = useState<'overlay'|'split'|'reference'|'generated'|'difference'>('generated');
  const [referenceRevision, setReferenceRevision] = useState(0);
  const [refOpacity, setRefOpacity] = useState(0.55);
  const [selectedRegion, setSelectedRegion] = useState<RegionInfo | null>(null);

  useEffect(() => {
    const mask=new Image();
    mask.src='/assets/geo/reference-land-mask.png';
    mask.onload=()=>{
      diffCanvasRef.current=buildCoastDifferenceCanvas(mask);
      setReferenceRevision(v=>v+1);
    };
    if (!refImgRef.current) {
      const img = new Image();
      img.src = '/assets/aistudio/image_4c128539.png';
      img.onload = () => {
        refImgRef.current = img;
        setReferenceRevision(v=>v+1);
      };
    }
  }, []);

  // A high-DPI canvas sized to its actual CSS viewport; all streets and
  // coastlines are rebuilt from canonical vectors at the requested scale.
  useEffect(() => {
    if(!open)return;
    const canvas=canvasRef.current;if(!canvas)return;
    const observer=typeof ResizeObserver!=='undefined' ? new ResizeObserver(()=>setReferenceRevision(v=>v+1)) : null;
    observer?.observe(canvas);
    return ()=>observer?.disconnect();
  },[open]);

  useEffect(() => {
    if (!open) return;
    const canvas=canvasRef.current;
    if(!canvas)return;
    const ctx=canvas.getContext('2d');if(!ctx)return;
    const rect=canvas.getBoundingClientRect();
    const w=Math.max(1,rect.width),h=Math.max(1,rect.height);
    const dpr=Math.min(2.5,window.devicePixelRatio||1);
    const pixelW=Math.max(1,Math.round(w*dpr)),pixelH=Math.max(1,Math.round(h*dpr));
    if(canvas.width!==pixelW || canvas.height!==pixelH){canvas.width=pixelW;canvas.height=pixelH;}
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
    const side=Math.min(w,h);
    const metresPerPixel=WORLD_SIZE/(side*zoom);
    const view={width:w,height:h,centerX:-pan.x*metresPerPixel,centerZ:-pan.y*metresPerPixel,metresPerPixel};
    drawVectorMap(ctx,view,()=>{
      // New footprint tiles are generated in small batches, rather than
      // blocking an interactive pan with several synchronous 1km chunk builds.
      requestAnimationFrame(()=>setReferenceRevision(n=>n+1));
    });

    // Keep the reference artwork as an optional debug comparison, not the
    // default map. It is the only intentionally raster-scaled layer.
    if(showRefOverlay){
      ctx.save();
      ctx.translate(w/2+pan.x,h/2+pan.y);ctx.scale(zoom,zoom);
      ctx.translate(-side/2,-side/2);
      if(refImgRef.current?.complete && compareMode!=='generated' && compareMode!=='difference'){
        if(compareMode==='split'){ctx.beginPath();ctx.rect(side/2,0,side/2,side);ctx.clip();}
        if(compareMode==='overlay')ctx.globalAlpha=refOpacity;
        const grid=MASTER_MAP_GRID;
        ctx.drawImage(refImgRef.current,grid.leftPx,grid.topPx,grid.rightPx-grid.leftPx,grid.bottomPx-grid.topPx,0,0,side,side);
        if(compareMode==='split'){ctx.strokeStyle='#facc15';ctx.lineWidth=2/zoom;ctx.beginPath();ctx.moveTo(side/2,0);ctx.lineTo(side/2,side);ctx.stroke();}
      }
      if(compareMode==='difference'&&diffCanvasRef.current){ctx.drawImage(diffCanvasRef.current,0,0,side,side);}
      ctx.restore();
    }
    drawPoliceSearchArea(ctx, view, policeSearchArea);
    drawActivityMarkers(ctx, view, activityMarkers);
    // Labels and pointer markers remain screen-space sized while zooming.
    ctx.textAlign='center';ctx.textBaseline='middle';
    for(const r of REGIONS){
      const [rx,ry]=mapWorldToScreen(r.x,r.z,view);
      if(rx<-80||rx>w+80||ry<-30||ry>h+30)continue;
      if(metresPerPixel>11 && r.category!=='city'&&r.category!=='mountain')continue;
      const label=r.name;
      ctx.font=r.category==='city'||r.category==='mountain'?'700 12px sans-serif':'600 10px sans-serif';
      const labelWidth=ctx.measureText(label).width+10;
      ctx.fillStyle='rgba(6,19,31,.84)';ctx.fillRect(rx-labelWidth/2,ry-9,labelWidth,18);
      ctx.fillStyle=r.category==='island'?'#67e8f9':r.category==='mountain'?'#fde68a':'#f8fafc';
      ctx.fillText(label,rx,ry);
    }
    const [px,py]=mapWorldToScreen(playerX,playerZ,view);
    if(px>=-15&&px<=w+15&&py>=-15&&py<=h+15){
      ctx.save();ctx.translate(px,py);ctx.rotate(-playerYaw);
      ctx.fillStyle='#ff3b5c';ctx.strokeStyle='#fff';ctx.lineWidth=2;
      ctx.beginPath();ctx.moveTo(0,-11);ctx.lineTo(8,8);ctx.lineTo(0,4);ctx.lineTo(-8,8);
      ctx.closePath();ctx.fill();ctx.stroke();ctx.restore();
    }
  },[open,zoom,pan,showRefOverlay,refOpacity,compareMode,referenceRevision,playerX,playerZ,playerYaw,policeSearchArea,activityMarkers]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-[#04101b]/92 p-4"
      role="dialog"
      aria-label="Vice Horizons World Map"
    >
      <div className="flex h-full max-h-[880px] w-full max-w-[1280px] flex-col overflow-hidden rounded-xl border border-cyan-400/25 bg-[#071828] shadow-2xl md:flex-row">
        {/* Map Canvas Viewport */}
        <div className="relative flex-1 bg-[#04182b] overflow-hidden">
          <canvas
            ref={canvasRef}
            width={920}
            height={920}
            className="h-full w-full cursor-grab object-contain active:cursor-grabbing"
            onPointerDown={(e) => {
              setDragging(true);
              dragLast.current = { x: e.clientX, y: e.clientY };
            }}
            onPointerMove={(e) => {
              if (!dragging) return;
              const dx = e.clientX - dragLast.current.x;
              const dy = e.clientY - dragLast.current.y;
              dragLast.current = { x: e.clientX, y: e.clientY };
              setPan((p) => ({ x: p.x + dx, y: p.y + dy }));
            }}
            onPointerUp={() => setDragging(false)}
            onPointerLeave={() => setDragging(false)}
            onWheel={(e) => {
              e.preventDefault();
              setZoom((z) => Math.max(0.85, Math.min(28, z * (e.deltaY < 0 ? 1.15 : 0.87))));
            }}
          />

          {/* Top-left Map Controls */}
          <div className="absolute left-3 top-3 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(28, z * 1.25))}
              className="rounded-lg border border-white/15 bg-[#081a2b]/90 p-2 text-slate-100 hover:bg-cyan-500/20"
              aria-label="Zoom In Map"
            >
              <ZoomIn className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.85, z * 0.8))}
              className="rounded-lg border border-white/15 bg-[#081a2b]/90 p-2 text-slate-100 hover:bg-cyan-500/20"
              aria-label="Zoom Out Map"
            >
              <ZoomOut className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setZoom(1.0);
                setPan({ x: 0, y: 0 });
              }}
              className="rounded-lg border border-white/15 bg-[#081a2b]/90 p-2 text-slate-100 hover:bg-cyan-500/20"
              aria-label="Reset Map View"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          </div>

          {/* Bottom-left compact scale badge */}
          <div className="pointer-events-none absolute bottom-3 left-3 rounded-md border border-white/15 bg-[#071828]/88 px-2.5 py-1 text-[10px] font-semibold tracking-wider text-cyan-200">
            VECTOR ATLAS · DRAG TO PAN · SCROLL TO ZOOM
          </div>
        </div>

        {/* Right Sidebar: Destinations, Legend & Developer Reference Overlay */}
        <div className="flex w-full flex-col border-t border-white/10 bg-[#071828] md:w-80 md:border-l md:border-t-0">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <div className="flex items-center gap-2">
              <Compass className="h-4 w-4 text-cyan-400" />
              <h2 className="text-sm font-bold uppercase tracking-wider text-white">Island Atlas</h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
              aria-label="Close World Map"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="border-b border-white/10 px-4 py-2.5 text-[11px] text-slate-200">
            <div className="mb-1.5 font-semibold uppercase tracking-wider text-cyan-300">Road Hierarchy</div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1">
              <span className="flex items-center gap-1.5"><span className="h-1 w-3.5 bg-red-500" />Coastal Highway</span>
              <span className="flex items-center gap-1.5"><span className="h-1 w-3.5 bg-amber-500" />Main Arterial</span>
              <span className="flex items-center gap-1.5"><span className="h-1 w-3.5 bg-yellow-300" />Mountain Pass</span>
              <span className="flex items-center gap-1.5"><span className="h-1 w-3.5 bg-sky-400" />Sea Causeway</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-x-3">
              <span className="text-emerald-300">■ Business</span>
              <span className="text-cyan-300">◆ Delivery</span>
              <span className="text-purple-300">◆ Roadside</span>
            </div>
          </div>

          {/* Debug Reference Map Overlay Control */}
          <div className="border-b border-white/10 px-4 py-3">
            <label className="flex cursor-pointer items-center justify-between text-xs font-medium text-slate-200">
              <span className="flex items-center gap-1.5">
                <Layers className="h-3.5 w-3.5 text-amber-400" />
                Reference Plan Overlay
              </span>
              <input
                type="checkbox"
                checked={showRefOverlay}
                onChange={(e) => setShowRefOverlay(e.target.checked)}
                className="accent-cyan-400"
              />
            </label>
            {showRefOverlay && (
              <div className="mt-2 space-y-2">
              <label className="flex items-center gap-2 text-[11px] text-slate-300">
                Compare
                <select aria-label="Reference comparison mode" value={compareMode}
                  onChange={e=>setCompareMode(e.target.value as typeof compareMode)}
                  className="flex-1 rounded border border-white/20 bg-[#0b263b] p-1 text-slate-100">
                  <option value="split">Split: world | original</option>
                  <option value="overlay">Overlay: adjustable opacity</option>
                  <option value="reference">Original map only</option>
                  <option value="generated">Generated map only</option>
                  <option value="difference">Difference: missing / extra land</option>
                </select>
              </label>
              {compareMode==='overlay' && <div className="flex items-center gap-2 text-[11px] text-slate-400">
                <span>Opacity</span>
                <input
                  type="range"
                  min={0.15}
                  max={0.95}
                  step={0.05}
                  value={refOpacity}
                  onChange={(e) => setRefOpacity(parseFloat(e.target.value))}
                  className="flex-1 accent-cyan-400"
                />
              </div>}
              <p className="text-[10px] text-slate-400">Same 0–20 km grid. In Difference view, blue means missing land and orange means extra land.</p>
                <p className="text-[10px] text-cyan-300">Coastline trace: 87.9% v6 → 99.3% v7 overlap against the automatically extracted reference mask (not a human-labelled accuracy score).</p>
              </div>
            )}
          </div>

          {/* Regions & Fast Travel List */}
          <div className="flex-1 overflow-y-auto px-3 py-2">
            <div className="mb-2 px-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              {travelLocked ? 'Fast travel is unavailable during a police response.' : 'Click any region to drive there'}
            </div>
            <div className="space-y-1">
              {REGIONS.map((r) => (
                <button
                  key={r.id}
                  disabled={travelLocked}
                  type="button"
                  onClick={() => {
                    setSelectedRegion(r);
                    onTeleport(r.x, r.z);
                    onClose();
                  }}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition enabled:hover:bg-cyan-500/15 disabled:opacity-55 ${
                    selectedRegion?.id === r.id ? 'bg-cyan-500/20 text-white' : 'text-slate-200'
                  }`}
                >
                  <div>
                    <div className="font-semibold">{r.name}</div>
                    <div className="text-[10px] text-slate-400">{r.subtitle}</div>
                  </div>
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
