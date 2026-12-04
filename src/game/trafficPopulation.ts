import type { RoadClass, RegionCategory } from './worldData';
import { clamp } from './geoMath';

export const TRAFFIC_CAPACITY = 140;
export const VIRTUAL_CAPACITY = 52;

export interface TrafficDemand {
  laneMetres: number;
  road?: RoadClass;
  district?: RegionCategory;
  commercial: boolean;
  residential?: boolean;
  dayFraction: number;
  weekday: number;
  wetness: number;
  event: number;
}

export function trafficTarget(input: TrafficDemand): number {
  if (input.laneMetres < 110) return 0;
  const highway = input.road === 'highway';
  const city = input.district === 'city' || input.road === 'urban';
  const residential=input.residential || input.district==='town' || input.district==='resort';
  const baseline=highway ? 86 : input.road==='arterial' && residential ? 42 :
    residential ? 30 : input.commercial ? 80 : city ? 65 :
    input.road==='arterial' || input.district==='harbour' ? 43 : 15;
  const hour = ((input.dayFraction % 1 + 1) % 1) * 24 + 6;
  const wrappedHour = hour % 24;
  const weekend = input.weekday === 0 || input.weekday === 6;
  const pulse = (centre: number, span: number) => {
    const difference=Math.abs(wrappedHour-centre);
    return Math.exp(-((Math.min(difference,24-difference)/span)**2));
  };
  const daytime = .35+.59*pulse(13,6.7);
  const commute = weekend ? .20*pulse(13,3) : .68*pulse(8,1.55)+.66*pulse(17.3,1.65);
  const capacity = input.laneMetres/(highway ? 52 : city ? 39 : 48);
  const normal = baseline*(daytime+commute)*(1-.17*input.wetness);
  return Math.round(clamp(Math.min(capacity,normal+input.event*(highway||city ? 65 : 10)),0,TRAFFIC_CAPACITY));
}

export const BMW_PAINT = [
  0x9b9fa4, // Titanium Silver
  0x16191d, // Black Sapphire
  0xe4e1d8, // Alpine White
  0x223b60, // Orient Blue
  0x424750, // Steel Grey
  0x254d40, // Oxford Green
  0x772f35, // Japan Red
  0x6c7787, // Topaz Blue
] as const;

export const DEFAULT_FLEET_WEIGHTS = { bmw: 50, car: 50, suv: 14, van: 9, bus: 4, truck: 3 };
export type FleetWeights = typeof DEFAULT_FLEET_WEIGHTS;
export type FleetModel = keyof FleetWeights;

export function chooseFleetModel(roll: number, weights: Readonly<FleetWeights>, passenger: boolean, freight: boolean): FleetModel {
  const models: FleetModel[] = passenger ? ['bmw','car'] : ['suv','van','bus','truck'];
  const weighted = (kind: FleetModel) => Math.max(0, weights[kind])*(freight && kind==='truck' ? 3 : 1);
  let offset = roll*models.reduce((sum,kind)=>sum+weighted(kind),0);
  for (const model of models) {
    const weight=weighted(model);
    if (offset<weight) return model;
    offset-=weight;
  }
  return passenger ? 'car' : 'van';
}

