import { getRoadNetwork } from './roadNetwork';
import { isParcelFootprintClear } from './parcelGenerator';
import { getDriveSurfaceHeight, getTerrainHeight } from './terrain';
import { getNaturalHeight } from './terrainBase';
import { populateChunk } from './worldPopulator';
import type { ColliderBox } from './collisions';
import { PLAYER_SPAWN, kmToWorld } from './worldData';

export interface WorldValidationReport {
  ok: boolean;
  roadEdgeCount: number;
  maxHighwayGrade: number;
  maxMountainGrade: number;
  maxPortoGrade: number;
  monteHorizonPeakMeters: number;
  spawnElevationMeters: number;
  spawnOnRoad: boolean;
  disconnectedEndpoints: number;
  buildingRoadViolations: number;
  treeRoadViolations: number;
  colliderRoadViolations: number;
  warnings: string[];
  chunksChecked: number;
}

export function validateWorldIntegrity(options: { fullScan?: boolean } = {}): WorldValidationReport {
  const net = getRoadNetwork();
  const warnings: string[] = [];

  let disconnectedEndpoints = 0;
  let maxHighwayGrade = 0;
  let maxMountainGrade = 0;
  let maxPortoGrade = 0;

  for (const edge of net.edges) {
    const startNode = net.nodes[edge.def.from];
    const endNode = net.nodes[edge.def.to];
    const first = edge.samples[0];
    const last = edge.samples[edge.samples.length - 1];

    const startErr = Math.hypot(first.x - startNode.x, first.z - startNode.z);
    const endErr = Math.hypot(last.x - endNode.x, last.z - endNode.z);
    const startYErr = Math.abs(first.y - net.nodeElevations[edge.def.from]);
    const endYErr = Math.abs(last.y - net.nodeElevations[edge.def.to]);

    if (startErr > 0.05 || endErr > 0.05 || startYErr > 0.05 || endYErr > 0.05) {
      disconnectedEndpoints++;
      warnings.push(`Edge ${edge.def.id} endpoint mismatch`);
    }

    for (let i = 1; i < edge.samples.length; i++) {
      const a = edge.samples[i - 1];
      const b = edge.samples[i];
      const ds = Math.max(0.1, b.s - a.s);
      const grade = Math.abs(b.y - a.y) / ds;
      if (edge.def.porto) {
        maxPortoGrade = Math.max(maxPortoGrade, grade);
      } else if (edge.def.class === 'mountain') {
        if (grade > maxMountainGrade) maxMountainGrade = grade;
      } else {
        if (grade > maxHighwayGrade) maxHighwayGrade = grade;
      }
    }
  }

  // Check Monte Horizon summit region
  const [mx, mz] = kmToWorld(10.6, 17.6);
  let monteHorizonPeakMeters = 0;
  for (let dz = -500; dz <= 500; dz += 100) {
    for (let dx = -500; dx <= 500; dx += 100) {
      const h = getNaturalHeight(mx + dx, mz + dz);
      if (h > monteHorizonPeakMeters) monteHorizonPeakMeters = h;
    }
  }

  // Check spawn validity
  const spawnSurf = getDriveSurfaceHeight(PLAYER_SPAWN.x, PLAYER_SPAWN.z);
  const spawnTerrainY = getTerrainHeight(PLAYER_SPAWN.x, PLAYER_SPAWN.z);
  if (!spawnSurf.onRoad) {
    warnings.push('Player spawn is not on a road');
  }
  if (spawnSurf.height < spawnTerrainY - 0.05) {
    warnings.push('Player spawn road surface is below terrain');
  }

  // Check representative city, valley, and mountain chunks for Rule A & Rule B
  let buildingRoadViolations = 0;
  let treeRoadViolations = 0;
  let colliderRoadViolations = 0;
  const sampleChunks: number[][] = options.fullScan
    ? Array.from({ length: 400 }, (_, i) => [Math.floor(i / 20) - 10, (i % 20) - 10])
    : [
    [-1, 4], // Porto Ventura West / Marina
    [0, 4],  // Porto Ventura Old Town
    [2, 4],  // Seaport
    [0, -3], // Valle Verde
    [-4, -6], // Sierra Pass
  ];

  for (const [cx, cz] of sampleChunks) {
    const pop = populateChunk(cx, cz, 1000);
    for (const b of pop.buildings) {
      const physicsBox: ColliderBox = {x:b.x,z:b.z,yaw:b.yaw,
        halfWidth:Math.max(0.5,b.width*0.5-0.08),halfDepth:Math.max(0.5,b.depth*0.5-0.08)};
      // Check the exact collision footprint rather than only the rendered parcel.
      // 0.96m corresponds to the car half-width at the centre of a driving lane.
      if (b.archetype !== 'lighthouse' && !isParcelFootprintClear(
        physicsBox.x,physicsBox.z,physicsBox.yaw,
        physicsBox.halfWidth*2,physicsBox.halfDepth*2,0.96)) colliderRoadViolations++;

      if (b.archetype === 'lighthouse'
        ? net.isInsideRoadCorridor(b.x, b.z, b.colliderRadius + 2.0)
        : !isParcelFootprintClear(b.x, b.z, b.yaw, b.width, b.depth, 2.0)) {
        buildingRoadViolations++;
      }
    }
    for (const t of pop.trees) {
      if (net.isInsideRoadCorridor(t.x, t.z, 3.0)) {
        treeRoadViolations++;
      }
    }
  }

  const ok =
    disconnectedEndpoints === 0 &&
    buildingRoadViolations === 0 &&
    colliderRoadViolations === 0 &&
    treeRoadViolations === 0 &&
    spawnSurf.onRoad &&
    maxHighwayGrade <= 0.11 &&
    maxMountainGrade <= 0.16 &&
    maxPortoGrade <= 0.15 &&
    monteHorizonPeakMeters >= 1450;

  return {
    ok,
    roadEdgeCount: net.edges.length,
    maxHighwayGrade,
    maxMountainGrade,
    maxPortoGrade,
    monteHorizonPeakMeters,
    spawnElevationMeters: spawnSurf.height,
    spawnOnRoad: spawnSurf.onRoad,
    disconnectedEndpoints,
    buildingRoadViolations,
    treeRoadViolations,
    colliderRoadViolations,
    chunksChecked: sampleChunks.length,
    warnings,
  };
}
