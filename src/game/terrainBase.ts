import { ALL_LAND_FIELD, MAINLAND_FIELD, sampleCoastDistance } from './coastDistanceGrid';
import {
  clamp,
  distanceToPolyline,
  fbm2D,
  lerp,
  ridgedNoise2D,
  signedDistanceToPolygon,
  smoothstep,
} from './geoMath';
import {
  ALL_LAND_POLYGONS,
  ISLA_CORAL_POLYGON,
  ISLA_DEL_FARO_POLYGON,
  ISLA_PALMERA_POLYGON,
  LAGUNA_ESMERALDA_POLYGON,
  MAIN_ISLAND_POLYGON,
  RIVER_CENTERLINE,
  VALLE_VERDE_RESERVOIR_POLYGON,
  WEST_STREAM_CENTERLINE,
  kmToWorld,
  CITY_DISTRICTS, AIRPORT_LAYOUT, getCityDistrictAt, isInsideAirportBoundary, SECONDARY_WATERWAYS,
} from './worldData';
import { AIRPORT_V27_ORIGIN } from './airportV27Placement';
import { isPortoReplacementArea, PORTO_SEAM, portoBlendWeight, portoCoastZ, portoGroundHeight, worldToPorto } from './portoPlacement';

import { monteHeight, monteWeight } from './monteCarloPlacement';

const MONTE_HORIZON_POS = kmToWorld(10.6, 17.6);
const SIERRA_PASS_POS = kmToWorld(6.8, 17.25);
const CLOUDRIDGE_POS = kmToWorld(13.2, 17.15);
const RAINFOREST_POS = kmToWorld(9.0, 14.5);
const BOSQUE_SOL_POS = kmToWorld(12.8, 10.0);
const ALTOS_MAR_POS = kmToWorld(13.3, 8.6);
const AIRPORT_CENTER = kmToWorld(3.7, 6.0);
const HARBOUR_CITY_CENTER = kmToWorld(9.6, 6.1);

export const RESERVOIR_WATER_Y = 152;
export const LAGUNA_WATER_Y = 22;

/**
 * Signed distance to any landmass (main island, offshore islands, islets).
 * Positive = inland, Negative = offshore ocean.
 */
export function getSignedIslandDistance(x: number, z: number): number {
  // World coordinates share the exact registered grid with the original artwork.
  // A precomputed signed-distance field avoids ~1300 point-to-edge comparisons
  // per terrain sample and preserves the traced coast without procedural warp.
  const original = sampleCoastDistance(x,z,ALL_LAND_FIELD);
  const weight = monteWeight(x,z);
  if (weight > 0) return lerp(original,monteHeight(x,z)*4,weight);
  if (!isPortoReplacementArea(x, z, PORTO_SEAM)) return original;
  const local = worldToPorto(x, 0, z);
  return lerp(original, portoCoastZ(local.x) - local.z, portoBlendWeight(local.x, local.z));
}

export function getMainIslandDistance(x: number, z: number): number {
  const original = sampleCoastDistance(x,z,MAINLAND_FIELD);
  const weight = monteWeight(x,z);
  if (weight > 0) return lerp(original,monteHeight(x,z)*4,weight);
  if (!isPortoReplacementArea(x, z, PORTO_SEAM)) return original;
  const local = worldToPorto(x, 0, z);
  return lerp(original, portoCoastZ(local.x) - local.z, portoBlendWeight(local.x, local.z));
}

/**
 * Computes natural terrain elevation (in meters) before road cut/fill grading.
 * Reproduces Monte Horizon (1,732m), Sierra Pass (840m), Valle Verde Reservoir,
 * Laguna Esmeralda, Río Valle Verde, Southern Harbour Plain, and offshore islands.
 */
export function getNaturalHeight(x: number, z: number): number {
  const monte = monteWeight(x,z);
  if (monte >= 1) return monteHeight(x,z);
  if (monte > 0) return lerp(originalNaturalHeight(x,z),monteHeight(x,z),monte);
  if (isPortoReplacementArea(x, z, PORTO_SEAM)) {
    const local = worldToPorto(x, 0, z);
    const weight = portoBlendWeight(local.x, local.z);
    const height = portoGroundHeight(local.x, local.z);
    if (weight >= 1) return height;
    return lerp(originalNaturalHeight(x, z), height, weight);
  }
  return originalNaturalHeight(x, z);
}

function originalNaturalHeight(x: number, z: number): number {
  const coastDist = sampleCoastDistance(x, z, ALL_LAND_FIELD);

  // Ocean bathymetry outside coastlines (shallow turquoise shelves + deeper cobalt channels)
  if (coastDist <= 0) {
    const shallow = -coastDist * 0.055;
    const shelf = smoothstep(0, 650, -coastDist);
    return -clamp(shallow * 0.5 + shelf * 24, 0.2, 32);
  }

  // Steep coastal cliffs at Sunset Cliffs, Punta Montaña, and Punta Dorada
  const cliffWest = Math.exp(
    -((x - kmToWorld(1.8, 13.7)[0]) ** 2 + (z - kmToWorld(1.8, 13.7)[1]) ** 2) / (1500 ** 2),
  );
  const cliffNorth = Math.exp(
    -((x - kmToWorld(5.3, 18.2)[0]) ** 2 + (z - kmToWorld(5.3, 18.2)[1]) ** 2) / (1400 ** 2),
  );
  const cliffSE = Math.exp(
    -((x - kmToWorld(18.0, 6.8)[0]) ** 2 + (z - kmToWorld(18.0, 6.8)[1]) ** 2) / (1200 ** 2),
  );
  const cliffBoost = clamp(cliffWest + cliffNorth * 0.9 + cliffSE * 0.6, 0, 1);

  // Coastal beach rise
  const beachRise = smoothstep(0, 180 + (1 - cliffBoost) * 260, coastDist) * (5 + cliffBoost * 48);

  // Main island vs offshore islands
  const mainDist = sampleCoastDistance(x, z, MAINLAND_FIELD);
  if (mainDist < -200) {
    // Offshore islands (Isla Coral, Isla Palmera, Isla del Faro, islets)
    const dCoral = signedDistanceToPolygon(x, z, ISLA_CORAL_POLYGON);
    const dPalmera = signedDistanceToPolygon(x, z, ISLA_PALMERA_POLYGON);
    const dFaro = signedDistanceToPolygon(x, z, ISLA_DEL_FARO_POLYGON);
    const ridge = ridgedNoise2D(x * 0.0011, z * 0.0011, 3, 2.0, 0.5, 991);
    let hill = 18 + ridge * 38;
    if (dFaro > -150) hill += smoothstep(0, 450, Math.max(0, dFaro)) * 34; // Lighthouse hill
    if (dPalmera > -150) hill += smoothstep(0, 500, Math.max(0, dPalmera)) * 28;
    if (dCoral > -150) hill += smoothstep(0, 450, Math.max(0, dCoral)) * 20;
    return beachRise + smoothstep(0, 22, coastDist) * 3.5
      + smoothstep(60, 420, coastDist) * hill;
  }

  // Domain-warped coordinates for realistic tectonic ridges
  const wx = x + fbm2D(x * 0.00028, z * 0.00028, 3, 2.0, 0.5, 101) * 950;
  const wz = z + fbm2D(x * 0.00028 + 31.4, z * 0.00028 - 17.2, 3, 2.0, 0.5, 202) * 950;

  // 1. Monte Horizon massif (peak at 1,732m)
  const dxM = (wx - MONTE_HORIZON_POS[0]) / 2600;
  const dzM = (wz - MONTE_HORIZON_POS[1]) / 1450;
  const monteEnvelope = Math.exp(-(dxM * dxM + dzM * dzM));
  const monteExact = Math.exp(
    -(((x - MONTE_HORIZON_POS[0]) / 760) ** 2 + ((z - MONTE_HORIZON_POS[1]) / 760) ** 2),
  );
  const monteRidge = ridgedNoise2D(wx * 0.00065, wz * 0.00065, 4, 2.1, 0.55, 515);
  const monteHeight = monteEnvelope * (620 + monteRidge * 720) + monteExact * 850;

  // 2. Sierra Pass & NW Mountain Range (~840m ridge)
  const dxS = (wx - SIERRA_PASS_POS[0]) / 2100;
  const dzS = (wz - SIERRA_PASS_POS[1]) / 1200;
  const sierraEnvelope = Math.exp(-(dxS * dxS + dzS * dzS));
  const sierraRidge = ridgedNoise2D(wx * 0.00075, wz * 0.00075, 4, 2.05, 0.5, 616);
  const sierraHeight = sierraEnvelope * (420 + sierraRidge * 520);

  // 3. Cloudridge NE Mountain Range (~720m)
  const dxC = (wx - CLOUDRIDGE_POS[0]) / 2100;
  const dzC = (wz - CLOUDRIDGE_POS[1]) / 1150;
  const cloudEnvelope = Math.exp(-(dxC * dxC + dzC * dzC));
  const cloudHeight = cloudEnvelope * (360 + sierraRidge * 410);

  // 4. Horizon Rainforest Foothills
  const dxR = (wx - RAINFOREST_POS[0]) / 2200;
  const dzR = (wz - RAINFOREST_POS[1]) / 1400;
  const rainforestHeight = Math.exp(-(dxR * dxR + dzR * dzR)) * (210 + monteRidge * 180);

  // 5. Bosque del Sol & Altos del Mar east-central hills
  const dxB = (wx - BOSQUE_SOL_POS[0]) / 1800;
  const dzB = (wz - BOSQUE_SOL_POS[1]) / 1600;
  const bosqueHeight = Math.exp(-(dxB * dxB + dzB * dzB)) * (160 + monteRidge * 180);

  const dxA = (wx - ALTOS_MAR_POS[0]) / 1300;
  const dzA = (wz - ALTOS_MAR_POS[1]) / 1100;
  const altosHeight = Math.exp(-(dxA * dxA + dzA * dzA)) * (85 + monteRidge * 70);

  // Combine mountain envelopes smoothly + rolling island foothills
  const baseFoothills =
    (fbm2D(wx * 0.00038, wz * 0.00038, 4, 2.0, 0.5, 303) * 0.5 + 0.5) * 115 +
    ridgedNoise2D(wx * 0.0009, wz * 0.0009, 3, 2.0, 0.5, 405) * 45;

  const inlandFactor = smoothstep(80, 1200, coastDist);
  let elevation =
    beachRise +
    inlandFactor *
      (baseFoothills +
        Math.max(monteHeight, sierraHeight, cloudHeight) +
        rainforestHeight * 0.42 +
        bosqueHeight * 0.72 +
        altosHeight * 0.65);

  // The reference coast is more indented around the northern mountains.
  // Maintain Monte Horizon's fixed 1,732m summit despite the reduced inland
  // distance, rather than flattening its peak when the coastline moves.
  const summitRadius = Math.hypot(x-MONTE_HORIZON_POS[0],z-MONTE_HORIZON_POS[1]);
  if (summitRadius < 1900) {
    const summitWeight = Math.exp(-Math.pow(summitRadius/540,2)*1.2);
    elevation = lerp(elevation,1732,summitWeight);
  }

  // 6. City is defined by reference-traced district outlines, not a circular CBD.
  // Blend the terrain down gradually to make a broad connected buildable plain.
  let districtDistance=-Infinity;
  for(const district of CITY_DISTRICTS){
    districtDistance=Math.max(districtDistance,signedDistanceToPolygon(x,z,district.outline));
  }
  const cityFlatMask=smoothstep(-330,140,districtDistance);
  const cityPlainTarget=5.5 + clamp((5500-z)*0.011,0,45);
  elevation=lerp(elevation,Math.min(elevation,cityPlainTarget),cityFlatMask*0.94);

  // A runway needs a genuinely level terrain pad, including both thresholds.
  // The entire reserved facility transitions naturally into surrounding ground.
  const airportDist=signedDistanceToPolygon(x,z,AIRPORT_LAYOUT.boundary);
  const airportMask=smoothstep(-260,20,airportDist) * smoothstep(4,35,coastDist);
  elevation=lerp(elevation,AIRPORT_V27_ORIGIN.y - 0.08,airportMask);

  // 7. Carve Valle Verde Reservoir basin (water level 152m)
  const dRes = signedDistanceToPolygon(x, z, VALLE_VERDE_RESERVOIR_POLYGON);
  if (dRes > -360) {
    const basinMask = smoothstep(-360, 140, dRes);
    const targetResY = dRes > 0 ? RESERVOIR_WATER_Y - 14 : RESERVOIR_WATER_Y + 4;
    elevation = lerp(elevation, Math.min(elevation, targetResY), basinMask * 0.95);
  }

  // 8. Carve Laguna Esmeralda basin (water level 22m)
  const dLag = signedDistanceToPolygon(x, z, LAGUNA_ESMERALDA_POLYGON);
  if (dLag > -260) {
    const lagMask = smoothstep(-260, 110, dLag);
    const targetLagY = dLag > 0 ? LAGUNA_WATER_Y - 8 : LAGUNA_WATER_Y + 3;
    elevation = lerp(elevation, Math.min(elevation, targetLagY), lagMask * 0.94);
  }

  // 9. Carve Río Valle Verde & West Stream channels
  const riverDist = distanceToPolyline(x, z, RIVER_CENTERLINE);
  if (riverDist < 120) {
    const channelMask = smoothstep(120, 20, riverDist);
    // River drops gracefully from Reservoir (146m) to sea level (0m) at the harbour
    const seaProgress = smoothstep(-3200, 5200, z);
    const riverBedY = lerp(RESERVOIR_WATER_Y - 10, -2.5, seaProgress);
    elevation = lerp(elevation, Math.min(elevation, riverBedY), channelMask * 0.9);
  }

  // Lesser streams and outlets traced from the original map.
  for(const channel of SECONDARY_WATERWAYS){
    const d=distanceToPolyline(x,z,channel);
    if(d<50) elevation-=smoothstep(50,9,d)*7.5;
  }

  const streamDist = distanceToPolyline(x, z, WEST_STREAM_CENTERLINE);
  if (streamDist < 65) {
    const streamMask = smoothstep(65, 12, streamDist);
    elevation = lerp(elevation, elevation - 10, streamMask * 0.65);
  }

  // Ensure exact coast shoreline slopes down cleanly to sea level
  if (coastDist < 110) {
    const shoreBlend = smoothstep(0, 110, coastDist);
    elevation = lerp(0.25, elevation, shoreBlend);
  }

  return elevation;
}

export type BiomeType = 'sand' | 'grass' | 'forest' | 'rock' | 'urban' | 'farmland';

export function classifyBiome(x: number, z: number, y: number, slope: number): BiomeType {
  const coastDist = getSignedIslandDistance(x, z);
  if (y < 4.8 && coastDist < 165 && slope < 0.38) {
    return 'sand';
  }
  if (slope > 0.62 || y > 960) {
    return 'rock';
  }
  // Use the same authoritative city outlines that generate buildings and the map.
  if (getCityDistrictAt(x,z) && y<95 && slope<0.39) return 'urban';
  // Farmland valley floor around San Isidro, El Pinar, Valle Verde, Río Claro
  const valleyDist = Math.hypot((x - 0) / 5600, (z + 1200) / 2600);
  if (valleyDist < 0.92 && y > 18 && y < 220 && slope < 0.22) {
    const patch = fbm2D(x * 0.0022, z * 0.0022, 2, 2.0, 0.5, 777);
    if (patch > -0.1) return 'farmland';
  }
  if (y > 210 || slope > 0.36) {
    return 'forest';
  }
  return 'grass';
}
