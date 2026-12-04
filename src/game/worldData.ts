import { REF_MAIN_ISLAND_POLYGON, REF_ISLA_CORAL_POLYGON, REF_ISLA_PALMERA_POLYGON, REF_ISLA_DEL_FARO_POLYGON } from './referenceCoast';
import { AIRPORT_V27_BOUNDARY, AIRPORT_V27_YAW, airportToWorld } from './airportV27Placement';
import { PORTO_YAW, portoToWorld } from './portoPlacement';
import { MONTE_GATE, MONTE_X, MONTE_Z } from './monteCarloPlacement';
export const WORLD_HALF = 10000; // -10,000m to +10,000m
export const WORLD_SIZE = 20000; // 20 km x 20 km
export const FIXED_SEED = 20261121;

export type Vec2 = readonly [number, number];

/**
 * Converts normalized 0..20 km master map coordinates (X: West->East, Y: South->North)
 * into Three.js world meters (X: West->East, Z: North(-Z)->South(+Z)).
 */
export function kmToWorld(kmX: number, kmY: number): Vec2 {
  return [(kmX - 10) * 1000, (10 - kmY) * 1000];
}

export function worldToKm(x: number, z: number): Vec2 {
  return [x / 1000 + 10, 10 - z / 1000];
}

/** The pixel rectangle inside the printed 0..20 km grid, excluding legend and labels. */
export const MASTER_MAP_GRID = { leftPx: 46, topPx: 28, rightPx: 1241, bottomPx: 1219 } as const;

export interface DistrictFootprint {
  id: string;
  label: string;
  buildingType: 'modern' | 'oldtown' | 'resort' | 'warehouse' | 'villa';
  density: number;
  outline: readonly Vec2[];
}
const mappedPoly = (points: readonly Vec2[]): readonly Vec2[] => points.map(([x,y])=>kmToWorld(x,y));
export const CITY_DISTRICTS: readonly DistrictFootprint[] = [
  { id:'downtown',label:'Porto Ventura Downtown',buildingType:'oldtown',density:0.89,
    outline:mappedPoly([[7.2,7.4],[8.2,8.6],[10.0,8.5],[11.8,8.0],[12.9,7.4],[12.3,6.5],[11.0,6.0],[9.0,5.9],[7.6,6.3]]) },
  { id:'ciudad-vieja',label:'Porto Ventura Historic District',buildingType:'oldtown',density:0.93,
    outline:mappedPoly([[6.4,5.1],[7.8,5.7],[9.4,5.7],[10.6,5.5],[11.9,5.0],[11.3,4.5],[9.2,4.6],[8.0,4.7],[7.2,4.6]]) },
  { id:'west-suburbs',label:'Western Garden Districts',buildingType:'villa',density:0.65,
    outline:mappedPoly([[4.4,7.3],[5.2,8.0],[6.3,8.2],[7.5,7.7],[8.0,6.6],[7.6,5.4],[6.2,5.5],[5.5,5.0],[4.8,5.5]]) },
  { id:'north-suburbs',label:'Northern Foothill Neighbourhoods',buildingType:'villa',density:0.64,
    outline:mappedPoly([[6.5,8.0],[7.4,9.0],[8.9,9.6],[10.7,9.3],[12.0,8.6],[12.2,7.5],[10.4,7.2],[8.1,7.5]]) },
  { id:'eastern-city',label:'Eastern City and Harbour',buildingType:'oldtown',density:0.79,
    outline:mappedPoly([[11.2,7.5],[12.7,8.1],[14.1,7.8],[15.0,7.0],[15.4,5.7],[14.8,4.7],[13.6,4.8],[12.0,5.1]]) },
  { id:'port',label:'Seaport Cargo and Logistics',buildingType:'warehouse',density:0.80,
    outline:mappedPoly([[12.5,5.6],[13.9,6.2],[15.0,5.8],[15.0,4.4],[13.2,4.1],[12.5,4.8]]) },
  { id:'marina',label:'Marina del Sol Waterfront',buildingType:'resort',density:0.74,
    outline:mappedPoly([[5.1,5.7],[6.2,6.1],[7.5,5.5],[8.3,5.0],[7.5,4.3],[6.1,4.6],[5.2,5.0]]) },
  // Named settlements below are hand-delimited from the illustrated master map.
  // Preserve agricultural/nature gaps between villages instead of radius blobs.
  {id:'san-isidro',label:'San Isidro',buildingType:'villa',density:0.57,
    outline:mappedPoly([[4.65,12.1],[4.9,12.5],[5.35,12.7],[5.75,12.36],[5.78,11.98],[5.42,11.92],[5.03,12.02]])},
  {id:'valle-verde-town',label:'Valle Verde',buildingType:'oldtown',density:0.64,
    outline:mappedPoly([[9.47,12.0],[9.54,12.48],[9.81,12.67],[10.28,12.59],[10.51,12.24],[10.2,12.03],[9.81,11.94]])},
  {id:'rio-claro-town',label:'Río Claro',buildingType:'villa',density:0.52,
    outline:mappedPoly([[13.65,12.01],[13.84,12.35],[14.21,12.47],[14.56,12.28],[14.66,11.98],[14.27,11.84],[13.85,11.9]])},
  {id:'el-pinar-town',label:'El Pinar',buildingType:'villa',density:0.55,
    outline:mappedPoly([[7.7,10.03],[7.85,10.39],[8.18,10.55],[8.53,10.28],[8.64,9.95],[8.27,9.88],[7.97,9.92]])},
  {id:'coral-bay',label:'Coral Bay',buildingType:'resort',density:0.53,
    outline:mappedPoly([[2.5,15.6],[2.63,16.1],[2.94,16.4],[3.27,16.13],[3.51,15.82],[3.24,15.5],[2.8,15.46]])},
  {id:'las-brisas',label:'Las Brisas',buildingType:'oldtown',density:0.56,
    outline:mappedPoly([[15.88,15.0],[15.99,15.51],[16.38,15.66],[16.65,15.43],[16.73,15.1],[16.37,14.91]])},
  {id:'cayo-azul',label:'Cayo Azul',buildingType:'resort',density:0.54,
    outline:mappedPoly([[17.5,11.6],[17.68,12.11],[18.12,12.33],[18.48,12.17],[18.65,11.85],[18.26,11.5],[17.85,11.53]])},
  {id:'playa-serena',label:'Playa Serena',buildingType:'resort',density:0.56,
    outline:mappedPoly([[16.86,9.31],[17.02,9.85],[17.41,10.08],[17.75,9.77],[17.79,9.38],[17.47,9.18]])},
  {id:'punta-dorada',label:'Punta Dorada',buildingType:'resort',density:0.58,
    outline:mappedPoly([[17.55,6.75],[17.69,7.3],[18.08,7.61],[18.38,7.42],[18.41,6.99],[17.98,6.61]])},
  {id:'bella-vista',label:'Bella Vista',buildingType:'resort',density:0.45,
    outline:mappedPoly([[1.73,11.37],[2.07,11.94],[2.42,12.12],[2.65,11.79],[2.49,11.33],[2.13,11.18]])},
  {id:'isla-coral-resort',label:'Isla Coral Resort',buildingType:'resort',density:0.40,
    outline:mappedPoly([[3.95,1.67],[4.03,2.37],[4.41,2.67],[4.86,2.5],[5.15,1.97],[4.96,1.64],[4.49,1.59]])},
  {id:'isla-palmera-resort',label:'Isla Palmera Resort',buildingType:'resort',density:0.45,
    outline:mappedPoly([[8.86,1.65],[9.11,2.27],[9.75,2.48],[10.6,2.49],[11.13,2.14],[11.19,1.75],[10.63,1.56],[9.55,1.56]])},
];

function insideOutline(x:number,z:number,poly:readonly Vec2[]):boolean {
  let inside=false;
  for(let i=0,j=poly.length-1;i<poly.length;j=i++) {
    const [xi,zi]=poly[i], [xj,zj]=poly[j];
    if ((zi>z)!==(zj>z) && x<(xj-xi)*(z-zi)/(zj-zi)+xi) inside=!inside;
  }
  return inside;
}

const PORTO_LEGACY_DISTRICTS = CITY_DISTRICTS.filter(district => district.id === 'downtown' || district.id === 'ciudad-vieja');

export function isReplacedCityDistrict(x: number, z: number): boolean {
  return PORTO_LEGACY_DISTRICTS.some(district => insideOutline(x, z, district.outline));
}

const airportXZ = (x: number, z: number): Vec2 => {
  const point = airportToWorld(x, 0, z);
  return [point.x, point.z];
};

/** Authored V27 airfield, used by terrain grading, clearance and the atlas. */
export const AIRPORT_LAYOUT = {
  boundary: AIRPORT_V27_BOUNDARY,
  runways: [{ id: '09-27', center: airportXZ(0, -470), length: 2500, width: 45, yaw: AIRPORT_V27_YAW }],
  taxiways: [
    { from: airportXZ(-1255, -315), to: airportXZ(1255, -315), width: 27 },
    ...[-1190, -620, 120, 730, 1190].map(x => ({ from: airportXZ(x, -445), to: airportXZ(x, -315), width: 24 })),
  ],
  aprons: [{ center: airportXZ(0, -160), width: 820, depth: 240 }],
  terminals: [{ center: airportXZ(0, 36), width: 250, depth: 92 }],
  tower: airportXZ(300, 28),
} as const;
export function isInsideAirportBoundary(x:number,z:number,margin=0):boolean {
  const poly=AIRPORT_LAYOUT.boundary;
  if(insideOutline(x,z,poly))return true;
  if(margin<=0)return false;
  for(let i=0;i<poly.length;i++){
    const a=poly[i],b=poly[(i+1)%poly.length];
    const vx=b[0]-a[0],vz=b[1]-a[1];
    const t=Math.max(0,Math.min(1,((x-a[0])*vx+(z-a[1])*vz)/(vx*vx+vz*vz)));
    if(Math.hypot(x-a[0]-t*vx,z-a[1]-t*vz)<=margin)return true;
  }
  return false;
}
/** Prioritise an airport boundary before assigning buildings to city zones. */
export function getCityDistrictAt(x:number,z:number):DistrictFootprint|null {
  if(isInsideAirportBoundary(x,z))return null;
  for(const district of CITY_DISTRICTS) if(insideOutline(x,z,district.outline))return district;
  return null;
}

export const SECONDARY_WATERWAYS: readonly (readonly Vec2[])[] = [
  mappedPoly([[6.4,14.2],[5.7,13.6],[4.5,12.7],[3.6,11.7],[3.1,11.1],[3.0,10.5]]),
  mappedPoly([[14.7,12.8],[14.2,12.1],[13.4,11.8],[12.1,11.7],[11.0,11.0],[10.5,9.7]]),
  mappedPoly([[5.0,11.5],[4.5,10.4],[4.6,9.6],[4.1,8.7]]),
];

// Authoritative coastline traced from the top-down master map (image_4c128539.png)
// v6: coastline anchor trace from the registered 20 km master artwork.
// Conserves bays, coves, river mouths and headlands instead of coarse polygon + large noise.
/** Coastline geometry digitized from the original reference art. */
export const MAIN_ISLAND_POLYGON: readonly Vec2[] = REF_MAIN_ISLAND_POLYGON.map(([x,y]) => kmToWorld(x,y));

/** Coastline geometry digitized from the original reference art. */
export const ISLA_CORAL_POLYGON: readonly Vec2[] = REF_ISLA_CORAL_POLYGON.map(([x,y]) => kmToWorld(x,y));

/** Coastline geometry digitized from the original reference art. */
export const ISLA_PALMERA_POLYGON: readonly Vec2[] = REF_ISLA_PALMERA_POLYGON.map(([x,y]) => kmToWorld(x,y));

/** Coastline geometry digitized from the original reference art. */
export const ISLA_DEL_FARO_POLYGON: readonly Vec2[] = REF_ISLA_DEL_FARO_POLYGON.map(([x,y]) => kmToWorld(x,y));

export const ISLET_POLYGONS: readonly (readonly Vec2[])[] = [
  // Scattered reef islets in Bahía de Horizonte between Isla Coral and Isla Palmera
  [kmToWorld(6.4, 2.2), kmToWorld(6.9, 2.4), kmToWorld(7.1, 2.0), kmToWorld(6.6, 1.8)],
  [kmToWorld(7.4, 2.0), kmToWorld(7.9, 2.1), kmToWorld(8.0, 1.7), kmToWorld(7.5, 1.6)],
  [kmToWorld(6.7, 1.4), kmToWorld(7.2, 1.5), kmToWorld(7.1, 1.1), kmToWorld(6.6, 1.2)],
  // Small northern sea stack
  [kmToWorld(11.6, 19.6), kmToWorld(12.0, 19.7), kmToWorld(12.1, 19.4), kmToWorld(11.7, 19.4)],
];

export const ALL_LAND_POLYGONS: readonly (readonly Vec2[])[] = [
  MAIN_ISLAND_POLYGON,
  ISLA_CORAL_POLYGON,
  ISLA_PALMERA_POLYGON,
  ISLA_DEL_FARO_POLYGON,
  ...ISLET_POLYGONS,
];

// Lakes & Reservoirs
export const VALLE_VERDE_RESERVOIR_POLYGON: readonly Vec2[] = [
  kmToWorld(11.3, 14.2),
  kmToWorld(12.1, 14.5),
  kmToWorld(12.9, 14.2),
  kmToWorld(13.1, 13.5),
  kmToWorld(12.5, 13.1),
  kmToWorld(11.6, 13.3),
];

export const LAGUNA_ESMERALDA_POLYGON: readonly Vec2[] = [
  kmToWorld(4.8, 10.1),
  kmToWorld(5.5, 10.4),
  kmToWorld(6.1, 10.0),
  kmToWorld(6.0, 9.4),
  kmToWorld(5.2, 9.2),
  kmToWorld(4.7, 9.6),
];

// Main river flowing from Valle Verde Reservoir down to Harbour Bay
export const RIVER_CENTERLINE: readonly Vec2[] = [
  kmToWorld(11.9, 13.3),
  kmToWorld(11.3, 12.7),
  kmToWorld(10.6, 12.0),
  kmToWorld(10.2, 11.2),
  kmToWorld(9.7, 10.2),
  kmToWorld(9.8, 9.2),
  kmToWorld(10.4, 8.2),
  kmToWorld(10.9, 7.0),
  // Follow the eastern edge of Porto Ventura to the bay. The upper river and
  // reservoir retain their original courses.
  kmToWorld(11.54, 6.47),
  kmToWorld(11.69, 5.87),
  kmToWorld(11.56, 4.63),
];

// Secondary mountain stream on western foothills
export const WEST_STREAM_CENTERLINE: readonly Vec2[] = [
  kmToWorld(6.6, 15.3),
  kmToWorld(6.1, 13.8),
  kmToWorld(5.8, 12.0),
  kmToWorld(5.6, 10.3),
];

export type RegionCategory =
  | 'city'
  | 'town'
  | 'resort'
  | 'mountain'
  | 'nature'
  | 'island'
  | 'harbour';

export interface RegionInfo {
  id: string;
  name: string;
  subtitle: string;
  category: RegionCategory;
  x: number;
  z: number;
  radius: number;
  spawnYaw?: number;
}

export const REGIONS: readonly RegionInfo[] = [
  {
    id: 'harbour-city',
    name: 'Porto Ventura',
    subtitle: 'City centre and waterfront',
    category: 'city',
    x: portoToWorld(-80, 0, -95).x,
    z: portoToWorld(-80, 0, -95).z,
    radius: 2900,
    spawnYaw: -Math.PI * 0.5 + PORTO_YAW,
  },
  {
    id: 'ciudad-vieja',
    name: 'Porto Ventura Old Town',
    subtitle: 'Historic Terracotta Core',
    category: 'city',
    x: portoToWorld(-90, 0, 185).x,
    z: portoToWorld(-90, 0, 185).z,
    radius: 420,
  },
  {
    id: 'marina-del-sol',
    name: 'Marina del Sol',
    subtitle: 'Waterfront Yacht Basin',
    category: 'harbour',
    x: kmToWorld(7.3, 5.1)[0],
    z: kmToWorld(7.3, 5.1)[1],
    radius: 950,
  },
  {
    id: 'seaport',
    name: 'Seaport',
    subtitle: 'Cargo & Cruise Terminal',
    category: 'harbour',
    x: kmToWorld(13.1, 5.1)[0],
    z: kmToWorld(13.1, 5.1)[1],
    radius: 1100,
  },
  {
    id: 'airport',
    name: 'Porto Ventura International',
    subtitle: 'Airfield and passenger terminal',
    category: 'harbour',
    x: airportXZ(-12, 128)[0],
    z: airportXZ(-12, 128)[1],
    radius: 1050,
  },
  {
    id: 'altos-del-mar',
    name: 'Altos del Mar',
    subtitle: 'Hillside Residences',
    category: 'town',
    x: kmToWorld(13.3, 8.4)[0],
    z: kmToWorld(13.3, 8.4)[1],
    radius: 850,
  },
  {
    id: 'el-pinar',
    name: 'El Pinar',
    subtitle: 'Foothill Community',
    category: 'town',
    x: kmToWorld(8.2, 10.2)[0],
    z: kmToWorld(8.2, 10.2)[1],
    radius: 750,
  },
  {
    id: 'valle-verde',
    name: 'Valle Verde',
    subtitle: 'Inland Valley Town',
    category: 'town',
    x: kmToWorld(10.0, 12.3)[0],
    z: kmToWorld(10.0, 12.3)[1],
    radius: 900,
  },
  {
    id: 'san-isidro',
    name: 'San Isidro',
    subtitle: 'Rural Agricultural Town',
    category: 'town',
    x: kmToWorld(5.3, 12.2)[0],
    z: kmToWorld(5.3, 12.2)[1],
    radius: 850,
  },
  {
    id: 'rio-claro',
    name: 'Río Claro',
    subtitle: 'Farming Community',
    category: 'town',
    x: kmToWorld(14.2, 12.1)[0],
    z: kmToWorld(14.2, 12.1)[1],
    radius: 800,
  },
  {
    id: 'bella-vista',
    name: 'Bella Vista',
    subtitle: 'West Coast Resort',
    category: 'resort',
    x: kmToWorld(2.4, 11.7)[0],
    z: kmToWorld(2.4, 11.7)[1],
    radius: 800,
  },
  {
    id: 'sunset-cliffs',
    name: 'Sunset Cliffs',
    subtitle: 'Cliffside Mansions',
    category: 'resort',
    x: kmToWorld(2.0, 13.7)[0],
    z: kmToWorld(2.0, 13.7)[1],
    radius: 800,
  },
  {
    id: 'coral-bay',
    name: 'Coral Bay',
    subtitle: 'Northwest Beach Town',
    category: 'resort',
    x: kmToWorld(3.0, 15.8)[0],
    z: kmToWorld(3.0, 15.8)[1],
    radius: 850,
  },
  {
    id: 'punta-montana',
    name: 'Monte Carlo',
    subtitle: 'Northern Riviera',
    category: 'mountain',
    x: MONTE_X,
    z: MONTE_Z,
    radius: 800,
  },
  {
    id: 'sierra-pass',
    name: 'Sierra Pass',
    subtitle: '840m Mountain Switchbacks',
    category: 'mountain',
    x: kmToWorld(6.2, 16.2)[0],
    z: kmToWorld(6.2, 16.2)[1],
    radius: 900,
  },
  {
    id: 'monte-horizon',
    name: 'Monte Horizon',
    subtitle: 'Summit Peak · 1,732m',
    category: 'mountain',
    x: kmToWorld(10.6, 17.6)[0],
    z: kmToWorld(10.6, 17.6)[1],
    radius: 1700,
  },
  {
    id: 'horizon-rainforest',
    name: 'Horizon Rainforest Reserve',
    subtitle: 'Protected Cloud Forest',
    category: 'nature',
    x: kmToWorld(9.0, 14.8)[0],
    z: kmToWorld(9.0, 14.8)[1],
    radius: 1300,
  },
  {
    id: 'valle-verde-reservoir',
    name: 'Valle Verde Reservoir',
    subtitle: 'Highland Lake & Dam',
    category: 'nature',
    x: kmToWorld(12.2, 13.8)[0],
    z: kmToWorld(12.2, 13.8)[1],
    radius: 1000,
  },
  {
    id: 'cloudridge-lookout',
    name: 'Cloudridge Lookout',
    subtitle: 'Mountain Scenic Overlook',
    category: 'mountain',
    x: kmToWorld(13.2, 16.0)[0],
    z: kmToWorld(13.2, 16.0)[1],
    radius: 850,
  },
  {
    id: 'las-brisas',
    name: 'Las Brisas',
    subtitle: 'Northeast Fishing Village',
    category: 'town',
    x: kmToWorld(16.3, 15.3)[0],
    z: kmToWorld(16.3, 15.3)[1],
    radius: 850,
  },
  {
    id: 'cayo-azul',
    name: 'Cayo Azul',
    subtitle: 'East Coast Resort & Marina',
    category: 'resort',
    x: kmToWorld(18.0, 11.8)[0],
    z: kmToWorld(18.0, 11.8)[1],
    radius: 850,
  },
  {
    id: 'playa-serena',
    name: 'Playa Serena',
    subtitle: 'Eastern Sandy Beach Town',
    category: 'resort',
    x: kmToWorld(17.3, 9.6)[0],
    z: kmToWorld(17.3, 9.6)[1],
    radius: 850,
  },
  {
    id: 'punta-dorada',
    name: 'Punta Dorada',
    subtitle: 'Southeast Resort Clusters',
    category: 'resort',
    x: kmToWorld(18.0, 6.9)[0],
    z: kmToWorld(18.0, 6.9)[1],
    radius: 900,
  },
  {
    id: 'bosque-del-sol',
    name: 'Bosque del Sol Reserve',
    subtitle: 'Protected Nature Hills',
    category: 'nature',
    x: kmToWorld(12.8, 10.0)[0],
    z: kmToWorld(12.8, 10.0)[1],
    radius: 1100,
  },
  {
    id: 'laguna-esmeralda',
    name: 'Laguna Esmeralda',
    subtitle: 'Emerald Freshwater Lagoon',
    category: 'nature',
    x: kmToWorld(5.4, 9.8)[0],
    z: kmToWorld(5.4, 9.8)[1],
    radius: 800,
  },
  {
    id: 'isla-coral',
    name: 'Isla Coral',
    subtitle: 'Offshore Marina Resort',
    category: 'island',
    x: kmToWorld(4.7, 2.1)[0],
    z: kmToWorld(4.7, 2.1)[1],
    radius: 1050,
  },
  {
    id: 'isla-palmera',
    name: 'Isla Palmera',
    subtitle: 'Private Resort Island',
    category: 'island',
    x: kmToWorld(10.0, 2.1)[0],
    z: kmToWorld(10.0, 2.1)[1],
    radius: 1300,
  },
  {
    id: 'isla-del-faro',
    name: 'Isla del Faro',
    subtitle: 'Historic Lighthouse Island',
    category: 'island',
    x: kmToWorld(13.9, 2.0)[0],
    z: kmToWorld(13.9, 2.0)[1],
    radius: 900,
  },
];

// ============================================================================
// EXPLICIT ROAD GRAPH (Nodes & Splines)
// Every edge references shared Node IDs at its exact start and end so
// intersections always meet seamlessly with zero gaps or floating ends.
// ============================================================================

export type RoadClass =
  | 'highway'
  | 'arterial'
  | 'mountain'
  | 'bridge'
  | 'urban'
  | 'rural';

export interface RoadNode {
  id: string;
  x: number;
  z: number;
  bridgeDeckY?: number; // Optional forced elevation for elevated interchanges / causeways
  portoTurns?: readonly (readonly [number, number, number, number])[];
}

export interface RoadEdgeDef {
  id: string;
  name: string;
  class: RoadClass;
  from: string;
  to: string;
  width: number;
  speedLimit: number; // km/h
  isBridge?: boolean;
  /** Single-pass, historical settlement growth category. */
  historicalEra?: 0 | 1 | 2 | 3;
  /** Road function determined by how many destinations it connects. */
  accessRole?: 'primary' | 'collector' | 'lane' | 'track';
  /** Airport road graph shares the supplied airport GLB's pavement. */
  airportPavement?: boolean;
  /** Show this route's continuation at the island atlas scale. */
  atlasConnector?: boolean;
  /** Split edges retain their sampled geometry rather than fitting a new spline. */
  sampledCenterline?: boolean;
  /** The production road owns its vertical profile and authored surface. */
  porto?: { id: number; layer: number; structure: string; surface: 'asphalt' | 'paving'; elevations: readonly number[] };
  /** Intermediate points in world [x, z] (not including endpoints). */
  via: readonly Vec2[];
}

function nodeKm(id: string, kmX: number, kmY: number, bridgeDeckY?: number): RoadNode {
  const [x, z] = kmToWorld(kmX, kmY);
  return { id, x, z, bridgeDeckY };
}

export const ROAD_NODES: Record<string, RoadNode> = {
  // Southern Harbour & Highway junctions
  N_AIRPORT_W: { id: 'N_AIRPORT_W', x: -7410, z: 2390 },
  N_AIRPORT_V27_WEST_JOIN: { id: 'N_AIRPORT_V27_WEST_JOIN', x: -7810, z: 3470 },
  N_AIRPORT_S: nodeKm('N_AIRPORT_S', 4.8, 5.4),
  N_MARINA_W: nodeKm('N_MARINA_W', 5.5, 5.3),
  N_CITY_W: nodeKm('N_CITY_W', 6.1, 6.8),
  N_CITY_C: nodeKm('N_CITY_C', 9.6, 7.1),
  N_CITY_E: nodeKm('N_CITY_E', 13.8, 6.6),
  N_CIUDAD_W: nodeKm('N_CIUDAD_W', 8.6, 5.1),
  N_CIUDAD_E: nodeKm('N_CIUDAD_E', 11.4, 5.1),
  N_HIST_N: nodeKm('N_HIST_N', 9.5, 5.79),
  N_HIST_E: nodeKm('N_HIST_E', 10.05, 5.35),
  N_HIST_PORT: nodeKm('N_HIST_PORT', 11.0, 5.6),
  N_SEAPORT_E: nodeKm('N_SEAPORT_E', 15.0, 5.2),
  N_DORADA_S: nodeKm('N_DORADA_S', 16.8, 6.4),

  // v6: major city districts and the airport's dedicated access road.
  N_AIR_TERMINAL: { id: 'N_AIR_TERMINAL', x: airportXZ(1510, 315)[0], z: airportXZ(1510, 315)[1], bridgeDeckY: airportToWorld(1510, 0.03, 315).y },
  N_CITY_NW: nodeKm('N_CITY_NW',6.7,8.45),
  N_CITY_N: nodeKm('N_CITY_N',9.8,8.35),
  N_CITY_NE: nodeKm('N_CITY_NE',12.5,7.8),
  N_WEST_MARKET: nodeKm('N_WEST_MARKET',5.7,7.7),
  N_CITY_SW: nodeKm('N_CITY_SW',7.25,6.1),
  N_CITY_SE: nodeKm('N_CITY_SE',11.7,6.1),
  N_PORT_N: nodeKm('N_PORT_N',14.4,7.45),
  N_MARINA_E: nodeKm('N_MARINA_E',7.65,5.4),
  N_HILL_SUBURB: nodeKm('N_HILL_SUBURB',11.2,9.0),
  // East Coast junctions
  N_SERENA: nodeKm('N_SERENA', 17.0, 9.6),
  N_CAYO_AZUL: nodeKm('N_CAYO_AZUL', 17.5, 11.9),
  N_BRISAS: nodeKm('N_BRISAS', 15.9, 15.2),

  // North Mountain & Pass junctions
  N_CLOUDRIDGE: nodeKm('N_CLOUDRIDGE', 13.2, 16.0),
  N_NORTH_PASS: nodeKm('N_NORTH_PASS', 9.8, 15.8),
  N_SIERRA_PASS: nodeKm('N_SIERRA_PASS', 6.3, 16.2),
  N_PUNTA_MONTANA: { id: 'N_PUNTA_MONTANA', x: MONTE_GATE.x, z: MONTE_GATE.z, bridgeDeckY: MONTE_GATE.y },

  // West Coast junctions
  N_CORAL_BAY: nodeKm('N_CORAL_BAY', 3.1, 15.7),
  N_SUNSET_CLIFFS: nodeKm('N_SUNSET_CLIFFS', 2.2, 13.7),
  N_BELLA_VISTA: nodeKm('N_BELLA_VISTA', 2.5, 11.7),

  // Interior Valley & Settlements
  N_EL_PINAR: nodeKm('N_EL_PINAR', 8.3, 10.2),
  N_VALLE_VERDE: nodeKm('N_VALLE_VERDE', 10.1, 12.2),
  N_SAN_ISIDRO: nodeKm('N_SAN_ISIDRO', 5.4, 12.2),
  N_RIO_CLARO: nodeKm('N_RIO_CLARO', 14.2, 12.1),
  N_ALTOS_DEL_MAR: nodeKm('N_ALTOS_DEL_MAR', 13.3, 8.4),
  N_RESERVOIR_S: nodeKm('N_RESERVOIR_S', 12.5, 12.8),

  // Offshore Island Causeway Junctions
  N_SEA_Y: nodeKm('N_SEA_Y', 13.8, 2.3, 14),
  N_ISLA_CORAL: nodeKm('N_ISLA_CORAL', 4.6, 1.8),
  N_ISLA_PALMERA: nodeKm('N_ISLA_PALMERA', 10.2, 2.1),
  N_ISLA_FARO: nodeKm('N_ISLA_FARO', 14.0, 2.0),
  N_CORAL_VILLAGE: nodeKm('N_CORAL_VILLAGE', 4.7, 2.1),
  N_PALMERA_VILLAGE: nodeKm('N_PALMERA_VILLAGE', 9.95, 2.11),
  N_FARO_VILLAGE: nodeKm('N_FARO_VILLAGE', 13.88, 2.04),
};

export const ROAD_EDGES: readonly RoadEdgeDef[] = [
  // 1. PRIMARY COASTAL HIGHWAY LOOP (Red)
  {
    id: 'hwy-south-west-to-center',
    name: 'Autopista del Sur (West)',
    class: 'highway',
    from: 'N_CITY_W',
    to: 'N_CITY_C',
    width: 14,
    speedLimit: 110,
    via: [kmToWorld(6.65,7.35),kmToWorld(7.2,7.8),kmToWorld(7.65,7.95),kmToWorld(8.1,7.85),kmToWorld(8.65,7.9),kmToWorld(9.05,7.52)],
  },
  {
    id: 'hwy-south-center-to-east',
    name: 'Autopista del Sur (East)',
    class: 'highway',
    from: 'N_CITY_C',
    to: 'N_CITY_E',
    width: 14,
    speedLimit: 110,
    via: [kmToWorld(10.25,7.32),kmToWorld(11.0,7.15),kmToWorld(11.6,6.85),kmToWorld(12.0,6.95),kmToWorld(12.6,6.7),kmToWorld(13.1,6.7)],
  },
  {
    id: 'hwy-se-corner',
    name: 'East Coast Parkway',
    class: 'highway',
    from: 'N_CITY_E',
    to: 'N_DORADA_S',
    width: 13,
    speedLimit: 100,
    via: [kmToWorld(15.2, 6.3), kmToWorld(16.1, 6.1)],
  },
  {
    id: 'hwy-east-serena',
    name: 'Playa Serena Coastal Highway',
    class: 'highway',
    from: 'N_DORADA_S',
    to: 'N_SERENA',
    width: 13,
    speedLimit: 100,
    via: [kmToWorld(17.5, 7.3), kmToWorld(17.4, 8.5)],
  },
  {
    id: 'hwy-east-cayo',
    name: 'Cayo Azul Coastal Highway',
    class: 'highway',
    from: 'N_SERENA',
    to: 'N_CAYO_AZUL',
    width: 13,
    speedLimit: 100,
    via: [kmToWorld(16.9, 10.6), kmToWorld(17.3, 11.3)],
  },
  {
    id: 'hwy-ne-brisas',
    name: 'Las Brisas Coastal Highway',
    class: 'highway',
    from: 'N_CAYO_AZUL',
    to: 'N_BRISAS',
    width: 12,
    speedLimit: 90,
    via: [kmToWorld(17.4, 13.0), kmToWorld(16.8, 14.2)],
  },
  {
    id: 'hwy-ne-cloudridge',
    name: 'Cloudridge Mountain Highway',
    class: 'highway',
    from: 'N_BRISAS',
    to: 'N_CLOUDRIDGE',
    width: 11,
    speedLimit: 80,
    via: [kmToWorld(15.2, 15.6), kmToWorld(14.5, 16.2), kmToWorld(13.8, 15.7)],
  },
  {
    id: 'hwy-north-transmountain',
    name: 'Monte Horizon Crest Highway',
    class: 'mountain',
    from: 'N_CLOUDRIDGE',
    to: 'N_NORTH_PASS',
    width: 10,
    speedLimit: 65,
    via: [kmToWorld(12.9,15.85),kmToWorld(12.55,15.55),kmToWorld(12.1,15.9),kmToWorld(11.8,15.65),kmToWorld(11.35,15.95),kmToWorld(11.0,15.65),kmToWorld(10.5,15.9)],
  },
  {
    id: 'hwy-north-sierra',
    name: 'Sierra Ridge Highway',
    class: 'mountain',
    from: 'N_NORTH_PASS',
    to: 'N_SIERRA_PASS',
    width: 10,
    speedLimit: 65,
    via: [kmToWorld(8.6, 15.5), kmToWorld(7.4, 15.9)],
  },
  {
    id: 'hwy-nw-coral-bay',
    name: 'Coral Bay Descent Highway',
    class: 'highway',
    from: 'N_SIERRA_PASS',
    to: 'N_CORAL_BAY',
    width: 11,
    speedLimit: 80,
    via: [kmToWorld(5.8,16.05),kmToWorld(5.25,15.95),kmToWorld(5.15,16.4),kmToWorld(4.75,16.2),kmToWorld(4.3,16.6),kmToWorld(3.95,16.35),kmToWorld(3.5,16.25)],
  },
  {
    id: 'hwy-west-sunset',
    name: 'Sunset Cliffs Scenic Highway',
    class: 'highway',
    from: 'N_CORAL_BAY',
    to: 'N_SUNSET_CLIFFS',
    width: 12,
    speedLimit: 90,
    via: [kmToWorld(3.0,15.35),kmToWorld(2.65,15.15),kmToWorld(2.45,14.85),kmToWorld(2.7,14.55),kmToWorld(2.35,14.3),kmToWorld(2.45,14.0)],
  },
  {
    id: 'hwy-west-bella-vista',
    name: 'Bella Vista Coastal Highway',
    class: 'highway',
    from: 'N_SUNSET_CLIFFS',
    to: 'N_BELLA_VISTA',
    width: 12,
    speedLimit: 90,
    via: [kmToWorld(1.95,13.35),kmToWorld(2.3,13.1),kmToWorld(2.1,12.8),kmToWorld(2.45,12.55),kmToWorld(2.2,12.25)],
  },
  {
    id: 'hwy-west-airport',
    name: 'Southwest Coastal Highway',
    class: 'highway',
    from: 'N_BELLA_VISTA',
    to: 'N_AIRPORT_W',
    width: 13,
    speedLimit: 100,
    via: [kmToWorld(2.9,11.0),kmToWorld(2.4,10.7),kmToWorld(2.65,10.1),kmToWorld(2.2,9.6),kmToWorld(2.45,9.0),kmToWorld(2.4,8.3),kmToWorld(2.5,7.7)],
  },
  {
    id: 'hwy-airport-bypass',
    name: 'Airport North Bypass',
    class: 'highway',
    from: 'N_AIRPORT_W',
    to: 'N_CITY_W',
    width: 13,
    speedLimit: 100,
    via: [[-6980, 2300], [-6200, 2250], [-5380, 2280], [-4760, 2360], [-4410, 2665]],
  },

  // 2. SOUTHERN HARBOUR WATERFRONT BOULEVARD & URBAN CORRIDORS
  {
    id: 'art-airport-south',
    name: 'Marina Approach Boulevard',
    class: 'arterial',
    from: 'N_AIRPORT_W',
    to: 'N_AIRPORT_V27_WEST_JOIN',
    width: 11,
    speedLimit: 70,
    via: [[-7760, 2650], [-7890, 2950], [-7900, 3220]],
  },
  {
    id: 'art-airport-south-coast',
    name: 'Marina Approach Boulevard',
    class: 'arterial',
    from: 'N_AIRPORT_V27_WEST_JOIN',
    to: 'N_AIRPORT_S',
    width: 11,
    speedLimit: 70,
    via: [kmToWorld(2.25,6.1),kmToWorld(2.8,5.65),kmToWorld(3.5,5.38),kmToWorld(4.1,5.35)],
  },
  {
    id: 'art-airport-to-marina',
    name: 'Bahía West Boulevard',
    class: 'arterial',
    from: 'N_AIRPORT_S',
    to: 'N_MARINA_W',
    width: 12,
    speedLimit: 70,
    via: [kmToWorld(5.1, 5.3)],
  },
  {
    id: 'art-marina-connector',
    name: 'Marina Connector',
    class: 'arterial',
    from: 'N_MARINA_W',
    to: 'N_CITY_W',
    width: 11,
    speedLimit: 70,
    via: [kmToWorld(5.7, 6.1)],
  },
  {
    id: 'urb-waterfront-west',
    name: 'Paseo Marina del Sol',
    class: 'urban',
    from: 'N_MARINA_W',
    to: 'N_CIUDAD_W',
    width: 11,
    speedLimit: 60,
    via: [kmToWorld(6.6, 5.0), kmToWorld(7.6, 4.9)],
  },
  {
    id: 'urb-waterfront-core',
    name: 'Avenida Ciudad Vieja',
    class: 'urban',
    from: 'N_CIUDAD_W',
    to: 'N_CIUDAD_E',
    width: 11,
    speedLimit: 50,
    via: [kmToWorld(9.9, 4.8)],
  },
  {
    id: 'urb-waterfront-east',
    name: 'Avenida del Puerto',
    class: 'urban',
    from: 'N_CIUDAD_E',
    to: 'N_SEAPORT_E',
    width: 12,
    speedLimit: 60,
    via: [kmToWorld(12.8, 5.0), kmToWorld(14.1, 5.1)],
  },
  {
    id: 'art-seaport-east-link',
    name: 'Seaport Highway Spur',
    class: 'arterial',
    from: 'N_SEAPORT_E',
    to: 'N_DORADA_S',
    width: 11,
    speedLimit: 80,
    via: [kmToWorld(15.9, 5.6)],
  },
  {
    id: 'urb-downtown-ave-w',
    name: 'Gran Vía Oeste',
    class: 'urban',
    from: 'N_CIUDAD_W',
    to: 'N_CITY_C',
    width: 10,
    speedLimit: 55,
    via: [kmToWorld(8.9, 6.1)],
  },
  {
    id: 'urb-downtown-ave-e',
    name: 'Gran Vía Este',
    class: 'urban',
    from: 'N_CIUDAD_E',
    to: 'N_CITY_E',
    width: 10,
    speedLimit: 60,
    via: [kmToWorld(12.5, 5.9)],
  },

  // 3. CENTRAL VALLEY & INLAND REGIONAL ARTERIALS (Orange)
  {
    id: 'art-central-pinar',
    name: 'Carretera Central (El Pinar)',
    class: 'arterial',
    from: 'N_CITY_C',
    to: 'N_EL_PINAR',
    width: 11,
    speedLimit: 85,
    via: [kmToWorld(9.2, 8.2), kmToWorld(8.6, 9.3)],
  },
  {
    id: 'art-central-valle-verde',
    name: 'Valle Verde Arterial',
    class: 'arterial',
    from: 'N_EL_PINAR',
    to: 'N_VALLE_VERDE',
    width: 11,
    speedLimit: 85,
    via: [kmToWorld(9.1, 11.2)],
  },
  {
    id: 'art-valle-reservoir',
    name: 'Reservoir Valley Road',
    class: 'arterial',
    from: 'N_VALLE_VERDE',
    to: 'N_RESERVOIR_S',
    width: 10,
    speedLimit: 80,
    via: [kmToWorld(11.3, 12.6)],
  },
  {
    id: 'art-reservoir-east',
    name: 'Northeast Valley Arterial',
    class: 'arterial',
    from: 'N_RESERVOIR_S',
    to: 'N_BRISAS',
    width: 10,
    speedLimit: 80,
    via: [kmToWorld(14.0, 13.4), kmToWorld(15.2, 14.3)],
  },
  {
    id: 'art-west-san-isidro',
    name: 'Laguna Esmeralda Arterial',
    class: 'arterial',
    from: 'N_CITY_W',
    to: 'N_SAN_ISIDRO',
    width: 10,
    speedLimit: 80,
    via: [kmToWorld(6.4, 8.7), kmToWorld(6.5, 10.6), kmToWorld(5.9, 11.6)],
  },
  {
    id: 'art-san-isidro-valle',
    name: 'Cross-Valley Highway',
    class: 'arterial',
    from: 'N_SAN_ISIDRO',
    to: 'N_VALLE_VERDE',
    width: 10,
    speedLimit: 80,
    via: [kmToWorld(7.1, 12.7), kmToWorld(8.6, 12.5)],
  },

  // 4. SECONDARY, RURAL & MOUNTAIN SWITCHBACK ROADS
  {
    id: 'mtn-sierra-switchbacks',
    name: 'Sierra Pass Switchbacks',
    class: 'mountain',
    from: 'N_SAN_ISIDRO',
    to: 'N_SIERRA_PASS',
    width: 9,
    speedLimit: 55,
    via: [kmToWorld(5.5,12.9),kmToWorld(5.8,13.45),kmToWorld(6.35,13.75),kmToWorld(5.65,14.05),kmToWorld(5.35,14.4),kmToWorld(6.0,14.55),kmToWorld(6.25,14.9),kmToWorld(5.65,15.15),kmToWorld(5.5,15.5),kmToWorld(6.2,15.65),kmToWorld(5.85,15.9),kmToWorld(6.1,16.0)],
  },
  {
    id: 'mtn-punta-montana-spur',
    name: 'Monte Carlo Coast Road',
    class: 'mountain',
    from: 'N_CORAL_BAY',
    to: 'N_PUNTA_MONTANA',
    width: 10.7,
    speedLimit: 55,
    via: [[-6760,-6650],[-6550,-7160],[-6660,-7620],[-6500,-7948],[-6410,-7952]],
  },
  {
    id: 'mtn-rainforest-climb',
    name: 'Horizon Rainforest Switchbacks',
    class: 'mountain',
    from: 'N_VALLE_VERDE',
    to: 'N_NORTH_PASS',
    width: 9,
    speedLimit: 55,
    via: [
      kmToWorld(9.7, 13.3),
      kmToWorld(8.9, 14.0),
      kmToWorld(10.0, 14.7),
      kmToWorld(9.3, 15.3),
    ],
  },
  {
    id: 'rur-bella-san-isidro',
    name: 'Bella Vista Valley Road',
    class: 'rural',
    from: 'N_BELLA_VISTA',
    to: 'N_SAN_ISIDRO',
    width: 9,
    speedLimit: 65,
    via: [kmToWorld(3.8, 12.1)],
  },
  {
    id: 'rur-altos-del-mar',
    name: 'Altos del Mar Winding Drive',
    class: 'rural',
    from: 'N_CITY_E',
    to: 'N_ALTOS_DEL_MAR',
    width: 9,
    speedLimit: 60,
    via: [kmToWorld(13.8, 7.5), kmToWorld(12.9, 8.0)],
  },
  {
    id: 'rur-bosque-rio-claro',
    name: 'Bosque del Sol Ridge Road',
    class: 'rural',
    from: 'N_ALTOS_DEL_MAR',
    to: 'N_RIO_CLARO',
    width: 9,
    speedLimit: 65,
    via: [kmToWorld(14.3, 9.6), kmToWorld(14.0, 10.9)],
  },
  {
    id: 'rur-rio-claro-reservoir',
    name: 'Río Claro Reservoir Link',
    class: 'rural',
    from: 'N_RIO_CLARO',
    to: 'N_RESERVOIR_S',
    width: 9,
    speedLimit: 65,
    via: [kmToWorld(13.3, 12.4)],
  },
  {
    id: 'rur-rio-claro-cayo',
    name: 'Cayo Azul Country Road',
    class: 'rural',
    from: 'N_RIO_CLARO',
    to: 'N_CAYO_AZUL',
    width: 9,
    speedLimit: 70,
    via: [kmToWorld(15.8, 12.1)],
  },
  {
    id: 'rur-pinar-san-isidro',
    name: 'Laguna North Lane',
    class: 'rural',
    from: 'N_EL_PINAR',
    to: 'N_SAN_ISIDRO',
    width: 8.5,
    speedLimit: 60,
    via: [kmToWorld(6.9, 10.9)],
  },

  // Narrow scenic links join the existing nodes without replacing the island's highways.
  {
    id: 'scenic-dorada-serena',
    name: 'Camino de los Pinos',
    class: 'rural',
    from: 'N_DORADA_S',
    to: 'N_SERENA',
    width: 5.4,
    speedLimit: 38,
    via: [
      kmToWorld(16.69,6.68), kmToWorld(16.52,6.95), kmToWorld(16.44,7.23),
      kmToWorld(16.41,7.50), kmToWorld(16.31,7.77), kmToWorld(16.40,8.03),
      kmToWorld(16.52,8.29), kmToWorld(16.52,8.56), kmToWorld(16.66,8.82),
      kmToWorld(16.78,9.08), kmToWorld(16.85,9.34),
    ],
  },
  {
    id: 'scenic-serena-cayo',
    name: 'Camino de las Calas',
    class: 'rural',
    from: 'N_SERENA',
    to: 'N_CAYO_AZUL',
    width: 5.4,
    speedLimit: 35,
    via: [
      kmToWorld(16.85,9.83), kmToWorld(16.71,10.06), kmToWorld(16.68,10.27),
      kmToWorld(16.59,10.49), kmToWorld(16.62,10.69), kmToWorld(16.77,10.86),
      kmToWorld(16.78,11.05), kmToWorld(16.87,11.24), kmToWorld(17.03,11.40),
      kmToWorld(17.11,11.58), kmToWorld(17.29,11.75),
    ],
  },
  {
    id: 'scenic-sunset-bella',
    name: 'Camino del Mirador',
    class: 'rural',
    from: 'N_BELLA_VISTA',
    to: 'N_SUNSET_CLIFFS',
    width: 5.4,
    speedLimit: 32,
    via: [
      kmToWorld(2.66,11.90), kmToWorld(2.78,12.08), kmToWorld(2.94,12.28),
      kmToWorld(3.06,12.47), kmToWorld(2.98,12.62), kmToWorld(2.97,12.79),
      kmToWorld(2.92,12.96), kmToWorld(2.72,13.10), kmToWorld(2.64,13.25),
      kmToWorld(2.54,13.41), kmToWorld(2.36,13.55),
    ],
  },
  {
    id: 'scenic-pinar-valle',
    name: 'Cuesta del Pinar',
    class: 'mountain',
    from: 'N_EL_PINAR',
    to: 'N_VALLE_VERDE',
    width: 5.6,
    speedLimit: 36,
    via: [
      kmToWorld(8.50,10.32), kmToWorld(8.70,10.45), kmToWorld(8.93,10.54),
      kmToWorld(9.05,10.73), kmToWorld(9.20,10.90), kmToWorld(9.40,11.02),
      kmToWorld(9.48,11.25), kmToWorld(9.62,11.43), kmToWorld(9.80,11.57),
      kmToWorld(9.88,11.80), kmToWorld(10.00,11.99),
    ],
  },
  {
    id: 'scenic-altos-reservoir',
    name: 'Camino de las Lomas',
    class: 'mountain',
    from: 'N_ALTOS_DEL_MAR',
    to: 'N_RESERVOIR_S',
    width: 5.6,
    speedLimit: 34,
    via: [
      kmToWorld(13.41,8.80), kmToWorld(13.51,9.20), kmToWorld(13.63,9.60),
      kmToWorld(13.57,9.96), kmToWorld(13.51,10.33), kmToWorld(13.49,10.71),
      kmToWorld(13.31,11.05), kmToWorld(13.19,11.41), kmToWorld(13.12,11.78),
      kmToWorld(12.92,12.12), kmToWorld(12.73,12.46),
    ],
  },

  // 5. SEA BRIDGES & OFFSHORE ISLAND CAUSEWAYS
  {
    id: 'br-isla-coral',
    name: 'Puente Isla Coral',
    class: 'bridge',
    from: 'N_MARINA_W',
    to: 'N_ISLA_CORAL',
    width: 11,
    speedLimit: 80,
    isBridge: true,
    via: [kmToWorld(5.1, 4.1), kmToWorld(4.7, 2.9)],
  },
  {
    id: 'br-seaport-sea-y',
    name: 'Bahía East Causeway',
    class: 'bridge',
    from: 'N_SEAPORT_E',
    to: 'N_SEA_Y',
    width: 11,
    speedLimit: 80,
    isBridge: true,
    via: [kmToWorld(15.0, 3.8), kmToWorld(14.5, 2.9)],
  },
  {
    id: 'br-isla-faro',
    name: 'Puente del Faro',
    class: 'bridge',
    from: 'N_SEA_Y',
    to: 'N_ISLA_FARO',
    width: 10,
    speedLimit: 70,
    isBridge: true,
    via: [kmToWorld(14.3, 2.0)],
  },
  {
    id: 'br-isla-palmera',
    name: 'Puente Isla Palmera',
    class: 'bridge',
    from: 'N_SEA_Y',
    to: 'N_ISLA_PALMERA',
    width: 10,
    speedLimit: 75,
    isBridge: true,
    via: [kmToWorld(12.6, 2.0)],
  },
  // v10: island bridges now terminate on LAND and connect onwards to real
  // driveable access roads, rather than ending at isolated water nodes.
  {id:'v10-island-coral-access',name:'Isla Coral Landing',class:'urban',from:'N_ISLA_CORAL',to:'N_CORAL_VILLAGE',width:5.4,speedLimit:25,via:[]},
  {id:'v10-island-palmera-access',name:'Isla Palmera Landing',class:'urban',from:'N_ISLA_PALMERA',to:'N_PALMERA_VILLAGE',width:5.0,speedLimit:25,via:[]},
  {id:'v10-island-faro-access',name:'Isla Faro Landing',class:'urban',from:'N_ISLA_FARO',to:'N_FARO_VILLAGE',width:5.0,speedLimit:25,via:[]},
  // v6: Master-plan streets that connect the larger city's mapped districts.
  {id:'art-airport-terminal-access',name:'Airport Terminal Avenue',class:'arterial',from:'N_AIR_TERMINAL',to:'N_CITY_W',width:12,speedLimit:45,
    via:[[-4575, 3684], [-4355, 3605], [-4150, 3410]]},
  {id:'urb-neighbourhood-nw',name:'West Garden Route',class:'urban',from:'N_CITY_W',to:'N_CITY_NW',width:9,speedLimit:50,
    via:[kmToWorld(6.35,7.35),kmToWorld(6.65,7.85),kmToWorld(6.5,8.15)]},
  {id:'urb-neighbourhood-north',name:'Northern District Boulevard',class:'urban',from:'N_CITY_NW',to:'N_CITY_N',width:10,speedLimit:55,
    via:[kmToWorld(7.3,8.6),kmToWorld(8.0,8.5),kmToWorld(8.7,8.7),kmToWorld(9.4,8.5)]},
  {id:'urb-neighbourhood-east',name:'North East Boulevard',class:'urban',from:'N_CITY_N',to:'N_CITY_NE',width:9,speedLimit:50,
    via:[kmToWorld(10.6,8.4),kmToWorld(11.25,8.1),kmToWorld(11.75,8.1)]},
  {id:'urb-neighbourhood-port',name:'Port Approach Avenue',class:'urban',from:'N_CITY_NE',to:'N_PORT_N',width:11,speedLimit:55,
    via:[kmToWorld(13.1,7.6),kmToWorld(13.7,7.85),kmToWorld(14.1,7.65)]},
  {id:'urb-neighbourhood-marina',name:'Marina Garden Street',class:'urban',from:'N_CITY_SW',to:'N_MARINA_E',width:9,speedLimit:40,
    via:[kmToWorld(7.2,5.85),kmToWorld(7.45,5.75)]},
  {id:'urb-west-market',name:'Western Market Street',class:'urban',from:'N_CITY_W',to:'N_WEST_MARKET',width:9,speedLimit:45,
    via:[kmToWorld(5.85,7.15),kmToWorld(5.65,7.4)]},
  {id:'urb-west-market-nw',name:'Western Market Crescent',class:'urban',from:'N_WEST_MARKET',to:'N_CITY_NW',width:8.5,speedLimit:40,
    via:[kmToWorld(5.8,8.05),kmToWorld(6.25,8.38)]},
  {id:'urb-city-west-streets',name:'Western City Avenue',class:'urban',from:'N_CITY_SW',to:'N_CITY_W',width:9.5,speedLimit:50,
    via:[kmToWorld(6.8,6.25),kmToWorld(6.3,6.4)]},
  {id:'urb-city-inland',name:'City Cross Street',class:'urban',from:'N_CITY_SW',to:'N_CITY_N',width:9,speedLimit:50,
    via:[kmToWorld(7.8,6.8),kmToWorld(8.3,7.45),kmToWorld(9.2,7.8)]},
  {id:'urb-city-east-streets',name:'East City Avenue',class:'urban',from:'N_CITY_SE',to:'N_CITY_NE',width:9,speedLimit:50,
    via:[kmToWorld(11.9,6.55),kmToWorld(12.2,7.15)]},
  {id:'urb-city-south-link',name:'Historic Centre Link',class:'urban',from:'N_CITY_SW',to:'N_CIUDAD_W',width:9,speedLimit:40,
    via:[kmToWorld(7.8,5.85),kmToWorld(8.1,5.45)]},
  {id:'urb-city-east-link',name:'Seaport District Link',class:'urban',from:'N_CITY_SE',to:'N_CIUDAD_E',width:9,speedLimit:45,
    via:[kmToWorld(11.45,5.65)]},
  {id:'art-port-ring',name:'Harbour Freight Connector',class:'arterial',from:'N_PORT_N',to:'N_CITY_E',width:11,speedLimit:65,
    via:[kmToWorld(14.5,7.15),kmToWorld(14.35,6.85)]},
  {id:'urb-hill-residences',name:'Foothill Terrace Drive',class:'urban',from:'N_CITY_N',to:'N_HILL_SUBURB',width:8,speedLimit:40,
    via:[kmToWorld(10.2,8.7),kmToWorld(10.75,8.9)]},
  {id:'urb-hill-backroad',name:'Altos View Connector',class:'rural',from:'N_HILL_SUBURB',to:'N_ALTOS_DEL_MAR',width:8,speedLimit:45,
    via:[kmToWorld(11.65,9.2),kmToWorld(12.4,9.05),kmToWorld(12.8,8.6)]},
  {id:'urb-cross-town-east',name:'Eastern Inner Ring',class:'urban',from:'N_CITY_SE',to:'N_CITY_E',width:10,speedLimit:55,
    via:[kmToWorld(12.3,6.35),kmToWorld(13.0,6.4)]},
  {id:'urb-cross-town-west',name:'Western Inner Ring',class:'urban',from:'N_CITY_SW',to:'N_CITY_C',width:10,speedLimit:55,
    via:[kmToWorld(8.0,6.1),kmToWorld(8.85,6.45)]},

  // v8 traditional Mediterranean streets. Added as shared drivable network
  // edges; verified inland against the traced coastline, including endpoints.
  {id:'urb-historic-waterfront',name:'Calle del Puerto',class:'urban',from:'N_CIUDAD_W',to:'N_HIST_E',width:7.0,speedLimit:30,
    via:[kmToWorld(8.9,5.22),kmToWorld(9.5,5.27)]},
  {id:'urb-city-market-axis',name:'Avenida del Mercado',class:'urban',from:'N_CITY_W',to:'N_CITY_E',width:8.0,speedLimit:40,
    via:[kmToWorld(7.5,6.95),kmToWorld(9.1,7.05),kmToWorld(11.5,6.8)]},
  {id:'urb-city-internal-lane',name:'Paseo del Casco',class:'urban',from:'N_CITY_C',to:'N_HIST_N',width:7.4,speedLimit:35,
    via:[kmToWorld(9.6,6.56),kmToWorld(9.5,6.2)]},
  {id:'urb-historic-cross',name:'Calle de las Flores',class:'urban',from:'N_CITY_C',to:'N_CIUDAD_W',width:7.0,speedLimit:30,
    via:[kmToWorld(9.18,6.45),kmToWorld(8.91,5.83),kmToWorld(8.72,5.48)]},
  {id:'urb-port-market',name:'Via del Seaport',class:'urban',from:'N_CITY_C',to:'N_CITY_E',width:8.0,speedLimit:40,
    via:[kmToWorld(11.1,7.0),kmToWorld(12.2,6.88),kmToWorld(13.1,6.7)]},
  {id:'urb-ciudad-upper',name:'Calle de los Naranjos',class:'urban',from:'N_CIUDAD_W',to:'N_HIST_N',width:6.9,speedLimit:30,
    via:[kmToWorld(8.9,5.53),kmToWorld(9.3,5.77)]},
  {id:'urb-ciudad-boulevard',name:'Calle de la Campana',class:'urban',from:'N_HIST_N',to:'N_HIST_E',width:6.7,speedLimit:30,
    via:[kmToWorld(9.9,5.72)]},
  {id:'urb-ciudad-south',name:'Paseo de Azulejos',class:'urban',from:'N_CIUDAD_W',to:'N_HIST_E',width:7.0,speedLimit:30,
    via:[kmToWorld(9.0,5.08),kmToWorld(9.55,5.19)]},
  {id:'urb-ciudad-east-passage',name:'Calle del Mercado Viejo',class:'urban',from:'N_HIST_N',to:'N_HIST_PORT',width:7.0,speedLimit:30,
    via:[kmToWorld(10.0,5.8),kmToWorld(10.5,5.75)]},

];

// Porto production spawn candidate on Corso dei Cantieri (road 5).
const portoSpawn = portoToWorld(-80, 9.5553, -95);
export const PLAYER_SPAWN = { x: portoSpawn.x, z: portoSpawn.z, yaw: -Math.PI / 2 + PORTO_YAW };
