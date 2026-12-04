import { clamp } from './geoMath';
import type { RoadSurfaceClass } from './roadCorridor';

export type RoadSurface = 'dry asphalt' | 'wet asphalt' | 'dry stone' | 'wet stone' | 'dirt' | 'grass' | 'gravel' | 'mud' | 'sand' | 'water';
export interface WeatherConditions { rain: number; wetness: number; cloud: number; label: string }
export type WeatherMode = 'auto' | 'dry' | 'rain';

/** Smooth deterministic tropical showers; wet roads continue drying after rainfall. */
export class WeatherSystem {
  private seconds = 0;
  private moisture = 0;
  private mode: WeatherMode = 'auto';
  readonly current: WeatherConditions = {rain:0,wetness:0,cloud:0.06,label:'Sunny'};
  setMode(mode: WeatherMode): void { this.mode = mode; }
  getMode(): WeatherMode { return this.mode; }
  update(dt:number): WeatherConditions {
    if (!Number.isFinite(dt) || dt <= 0) return this.current;
    this.seconds += Math.min(dt, 0.1);
    // 8 minute weather cycle with intermittent lighter and heavier tropical showers.
    const cycle = this.seconds % 480;
    const bell = (x:number, centre:number, spread:number) => Math.max(0,1-Math.abs(x-centre)/spread);
    const targetRain = this.mode === 'dry' ? 0 : this.mode === 'rain' ? 0.94 :
      clamp(0.88*bell(cycle,175,105)+0.58*bell(cycle,350,55),0,1);
    const factor = 1-Math.exp(-dt*(targetRain>this.current.rain?0.27:0.07));
    this.current.rain += (targetRain-this.current.rain)*factor;
    const drying = 0.0011*dt;
    this.moisture = clamp(this.moisture + this.current.rain*0.011*dt-drying,0,1);
    // Rain and surface wetness aren't the same: slick roads persist after clouds clear.
    this.current.wetness = this.moisture;
    this.current.cloud = clamp(this.current.rain*0.78 + 0.09 + (this.moisture*0.1),0,0.95);
    this.current.label = this.current.rain > 0.65 ? 'Heavy rain' : this.current.rain > 0.15 ? 'Showers'
      : this.current.wetness > 0.15 ? 'Damp roads' : 'Sunny';
    return this.current;
  }
}

export function surfaceFromEnvironment(onRoad:boolean,inWater:boolean,wetness:number,
  groundHeight: number, biome: string, roadSurface: RoadSurfaceClass | null = null): RoadSurface {
  if (inWater) return 'water';
  if (onRoad) {
    if (roadSurface === 'dirt') return wetness > 0.27 ? 'mud' : 'dirt';
    if (roadSurface === 'stone') return wetness > 0.16 ? 'wet stone' : 'dry stone';
    return wetness > 0.16 ? 'wet asphalt' : 'dry asphalt';
  }
  if (biome === 'sand') return 'sand';
  if (groundHeight > 500 || biome === 'rock') return 'gravel';
  if (wetness > 0.27 && (biome === 'forest' || biome === 'grass' || biome === 'farmland')) return 'mud';
  return 'grass';
}

/** Conservative surface-specific tyre friction. Lower value means longer stopping distances. */
export function roadSurfaceFriction(surface:RoadSurface,wetness:number): number {
  const moisture = clamp(wetness, 0, 1);
  switch(surface) {
    case 'dry asphalt': case 'wet asphalt': return 1.08 - moisture * 0.37;
    case 'dry stone': case 'wet stone': return 0.86 - moisture * 0.40;
    case 'dirt': return 0.67 - moisture * 0.30;
    case 'grass': return 0.56 - wetness*0.13;
    case 'gravel': return 0.52 - wetness*0.09;
    case 'sand': return 0.43 - wetness*0.06;
    case 'mud': return 0.31;
    case 'water': return 0.20;
  }
}
