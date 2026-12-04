import { addAirportRoads } from './airportV27Roads';
import { getProtectedHalfWidth } from './roadCorridor';
import { getGeneratedUrbanRoads } from './urbanRoadGenerator';
import { planarizeCityRoads, sampleRoadCenterline } from './roadTopology';
import { assemblePortoRoadGraph } from './portoRoads';
import { isPortoReplacementArea } from './portoPlacement';
import {
  clamp,
  distanceToPolyline,
  distanceToSegmentSq,
  lerp,
} from './geoMath';
import {
  RESERVOIR_WATER_Y,
  getNaturalHeight,
  getSignedIslandDistance,
} from './terrainBase';
import {
  RIVER_CENTERLINE,
  ROAD_EDGES,
  ROAD_NODES,
  WEST_STREAM_CENTERLINE,
  WORLD_HALF,
  type RoadClass,
  type RoadNode,
  type RoadEdgeDef,
  type Vec2,
} from './worldData';

export interface RoadSample {
  x: number;
  y: number;
  z: number;
  tx: number; // unit tangent X
  tz: number; // unit tangent Z
  rx: number; // unit right normal X
  rz: number; // unit right normal Z
  s: number;  // cumulative arc-length in meters
  isBridge: boolean;
}

export interface BuiltRoadEdge {
  def: RoadEdgeDef;
  samples: RoadSample[];
  totalLength: number;
}

export interface RoadSegmentRef {
  edgeIndex: number;
  segIndex: number; // between samples[segIndex] and samples[segIndex + 1]
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  halfWidth: number;
  isBridge: boolean;
  edge: BuiltRoadEdge;
}

export interface RoadQueryHit {
  dist: number;
  edge: BuiltRoadEdge;
  edgeIndex: number;
  s: number;
  halfWidth: number;
  projX: number;
  projY: number;
  projZ: number;
  tangentX: number;
  tangentZ: number;
  isBridge: boolean;
}

export interface RoadNetworkData {
  nodes: Record<string,RoadNode>;
  edges: BuiltRoadEdge[];
  nodeElevations: Record<string, number>;
  segments: RoadSegmentRef[];
  queryNearest: (x: number, z: number, maxSearchRadius?: number, nearY?: number) => RoadQueryHit | null;
  queryBridgeDeck: (x: number, z: number, extraWidth?: number) => RoadQueryHit | null;
  isInsideRoadCorridor: (x: number, z: number, extraClearance?: number) => boolean;
  intersectsRoadCorridor: (x: number, z: number, yaw: number, width: number, depth: number, extraClearance: number) => boolean;
  /** Finds the road surface that determines lane offsets, frontage and traffic positioning. */
  sampleAt: (edge: BuiltRoadEdge, distance: number) => RoadSample;
  junctions: readonly { id: string; x: number; z: number; y: number; radius: number }[];
}

const GRID_CELL_SIZE = 200;
const GRID_DIM = Math.ceil((WORLD_HALF * 2) / GRID_CELL_SIZE); // 100 x 100 cells

function riverWaterElevationAt(z: number): number {
  const t = clamp((z + 3200) / 8400, 0, 1);
  return lerp(RESERVOIR_WATER_Y - 2, 0.5, t);
}

/** A rounded segment corridor against an axis-aligned footprint in local coordinates. */
export function corridorOverlapsFootprint(
  ax: number, az: number, bx: number, bz: number, halfWidth: number, halfDepth: number, radius: number,
): boolean {
  if (Math.min(ax, bx) > halfWidth + radius || Math.max(ax, bx) < -halfWidth - radius ||
      Math.min(az, bz) > halfDepth + radius || Math.max(az, bz) < -halfDepth - radius) return false;

  const dx = bx - ax;
  const dz = bz - az;
  // The footprint axes were tested above, leaving the segment's perpendicular
  // axis. If there is no separating axis, the centreline itself crosses the lot.
  if (Math.min(ax, bx) <= halfWidth && Math.max(ax, bx) >= -halfWidth &&
      Math.min(az, bz) <= halfDepth && Math.max(az, bz) >= -halfDepth &&
      Math.abs(dx * az - dz * ax) <= Math.abs(dx) * halfDepth + Math.abs(dz) * halfWidth) return true;

  const radiusSq = radius * radius;
  const pointDistanceSq = (x: number, z: number) =>
    Math.max(0, Math.abs(x) - halfWidth) ** 2 + Math.max(0, Math.abs(z) - halfDepth) ** 2;
  if (pointDistanceSq(ax, az) <= radiusSq || pointDistanceSq(bx, bz) <= radiusSq) return true;
  for (const x of [-halfWidth, halfWidth]) {
    for (const z of [-halfDepth, halfDepth]) {
      if (distanceToSegmentSq(x, z, ax, az, bx, bz) <= radiusSq) return true;
    }
  }
  return false;
}

let cachedNetwork: RoadNetworkData | null = null;

export function getRoadNetwork(): RoadNetworkData {
  if (cachedNetwork) return cachedNetwork;

  const generated=getGeneratedUrbanRoads();
  const airport = addAirportRoads({ ...ROAD_NODES, ...generated.nodes }, [...ROAD_EDGES, ...generated.edges]);
  const topology = planarizeCityRoads(airport.nodes, airport.edges);
  const all = assemblePortoRoadGraph(topology.nodes, topology.edges);
  const allNodes:Record<string,RoadNode>=all.nodes;
  const allEdges=all.edges;
  // 1. Compute canonical elevation for every intersection node
  const nodeElevations: Record<string, number> = {};
  const nodePinned: Record<string, boolean> = {};
  for (const [id, node] of Object.entries(allNodes)) {
    if (node.bridgeDeckY !== undefined) {
      nodeElevations[id] = node.bridgeDeckY;
      nodePinned[id] = true;
    } else {
      const coastDist = getSignedIslandDistance(node.x, node.z);
      const natY = getNaturalHeight(node.x, node.z);
      nodeElevations[id] = coastDist < 12 ? 3.5 : Math.max(2.8, natY);
      nodePinned[id] = false;
    }
  }

  // Relax node elevations across edges so no road edge has impossible endpoint height deltas
  for (let pass = 0; pass < 16; pass++) {
    for (const def of allEdges) {
      if (def.porto || def.airportPavement) continue;
      const a = allNodes[def.from];
      const b = allNodes[def.to];
      const ctrlPts: Vec2[] = [[a.x, a.z], ...def.via, [b.x, b.z]];
      let approxLen = 0;
      for (let i = 1; i < ctrlPts.length; i++) {
        approxLen += Math.hypot(ctrlPts[i][0] - ctrlPts[i - 1][0], ctrlPts[i][1] - ctrlPts[i - 1][1]);
      }
      const maxEdgeGrade = def.class === 'mountain' ? 0.135 : 0.088;
      const maxDelta = approxLen * maxEdgeGrade;
      const ya = nodeElevations[def.from];
      const yb = nodeElevations[def.to];
      const diff = yb - ya;
      if (Math.abs(diff) > maxDelta) {
        const excess = Math.abs(diff) - maxDelta;
        const sign = Math.sign(diff);
        if (!nodePinned[def.from] && !nodePinned[def.to]) {
          nodeElevations[def.from] += sign * excess * 0.5;
          nodeElevations[def.to] -= sign * excess * 0.5;
        } else if (!nodePinned[def.from]) {
          nodeElevations[def.from] += sign * excess;
        } else if (!nodePinned[def.to]) {
          nodeElevations[def.to] -= sign * excess;
        }
      }
    }
  }

  const edges: BuiltRoadEdge[] = [];
  const allSegments: RoadSegmentRef[] = [];

  // 2. Sample splines, compute bridge flags, and smooth/clamp vertical grades
  for (let eIdx = 0; eIdx < allEdges.length; eIdx++) {
    const def = allEdges[eIdx];
    const startNode = allNodes[def.from];
    const endNode = allNodes[def.to];
    if (!startNode || !endNode) {
      throw new Error(`Road edge ${def.id} references missing node`);
    }

    const gateway = def.id.startsWith('porto-gateway-');
    const centerline = sampleRoadCenterline(def, startNode, endNode);
    const sampledXZ = gateway ? centerline.flatMap((point, i): Vec2[] => {
      if (!i) return [point];
      const previous = centerline[i - 1];
      const subdivisions = Math.ceil(Math.hypot(point[0] - previous[0], point[1] - previous[1]) / 5);
      return Array.from({ length: subdivisions }, (_, step): Vec2 => {
        const t = (step + 1) / subdivisions;
        return [lerp(previous[0], point[0], t), lerp(previous[1], point[1], t)];
      });
    }) : centerline;

    const n = sampledXZ.length;
    const sArr = new Float64Array(n);
    const yArr = new Float64Array(n);
    const natYArr = new Float64Array(n);
    const minYArr = new Float64Array(n);
    const bridgeFlags = new Uint8Array(n);

    for (let i = 0; i < n; i++) {
      const [px, pz] = sampledXZ[i];
      if (i > 0) {
        sArr[i] =
          sArr[i - 1] + Math.hypot(px - sampledXZ[i - 1][0], pz - sampledXZ[i - 1][1]);
      }
      if (def.airportPavement) {
        yArr[i] = startNode.bridgeDeckY!;
        continue;
      }
      if (def.porto) {
        yArr[i] = def.porto.elevations[i];
        bridgeFlags[i] = def.porto.layer > 0 ? 1 : 0;
        continue;
      }

      const coastDist = getSignedIslandDistance(px, pz);
      const riverDist = distanceToPolyline(px, pz, RIVER_CENTERLINE);
      const streamDist = distanceToPolyline(px, pz, WEST_STREAM_CENTERLINE);
      const natY = getNaturalHeight(px, pz);

      const overSea = coastDist < 10;
      const overRiver = !def.isBridge && riverDist < 42;
      const overStream = !def.isBridge && streamDist < 22;

      if (def.isBridge && overSea) {
        // Sea causeway with graceful parabolic arch over channel
        const progress = i / Math.max(1, n - 1);
        const arch = Math.sin(progress * Math.PI) * 14 + 4.2;
        yArr[i] = Math.max(arch, natY + 4);
        minYArr[i] = 4.2;
        bridgeFlags[i] = 1;
      } else if (def.isBridge) {
        yArr[i] = Math.max(4.0, natY + 0.5);
        minYArr[i] = 3.2;
        bridgeFlags[i] = overSea ? 1 : 0;
      } else if (overRiver) {
        const deckY = Math.max(natY + 3.5, riverWaterElevationAt(pz) + 5.5, 4.5);
        yArr[i] = deckY;
        minYArr[i] = deckY - 0.5;
        bridgeFlags[i] = 1;
      } else if (overStream) {
        const deckY = Math.max(natY + 3.0, 6.0);
        yArr[i] = deckY;
        minYArr[i] = deckY - 0.5;
        bridgeFlags[i] = 1;
      } else {
        yArr[i] = Math.max(2.6, natY);
        minYArr[i] = 2.4;
        bridgeFlags[i] = 0;
      }
      natYArr[i] = yArr[i];
    }

    // Pin exact endpoints to shared node elevations
    const startY = nodeElevations[def.from];
    const endY = nodeElevations[def.to];
    yArr[0] = startY;
    yArr[n - 1] = endY;

    // Max grade target: 9.2% for major roads, 14.0% for mountain switchbacks
    const maxGrade = def.class === 'mountain' ? 0.14 : 0.092;

    // Iterative terrain-hugging smoothing + bilateral grade clamping (preserving pinned endpoints)
    for (let pass = 0; !def.porto && !def.airportPavement && pass < 36; pass++) {
      for (let i = 1; i < n - 1; i++) {
        const d1 = Math.max(1, sArr[i] - sArr[i - 1]);
        const d2 = Math.max(1, sArr[i + 1] - sArr[i]);
        const weighted = (yArr[i - 1] * d2 + yArr[i + 1] * d1) / (d1 + d2);
        const smoothed = lerp(yArr[i], weighted, 0.45);
        yArr[i] = bridgeFlags[i] ? smoothed : lerp(smoothed, natYArr[i], 0.22);
        if (yArr[i] < minYArr[i]) yArr[i] = minYArr[i];
      }

      // Forward slope clamp from start
      for (let i = 1; i < n - 1; i++) {
        const ds = Math.max(0.5, sArr[i] - sArr[i - 1]);
        const maxDelta = ds * maxGrade;
        yArr[i] = clamp(yArr[i], yArr[i - 1] - maxDelta, yArr[i - 1] + maxDelta);
      }
      // Backward slope clamp from end
      for (let i = n - 2; i >= 1; i--) {
        const ds = Math.max(0.5, sArr[i + 1] - sArr[i]);
        const maxDelta = ds * maxGrade;
        yArr[i] = clamp(yArr[i], yArr[i + 1] - maxDelta, yArr[i + 1] + maxDelta);
      }
    }

    if (gateway) {
      // Imported ground is immutable. Raise the host deck where it would lie
      // below it, spreading the lift along the approach within the grade limit.
      for (let i = 1; i < n - 1; i++) {
        const [x, z] = sampledXZ[i];
        if (!isPortoReplacementArea(x, z) || bridgeFlags[i]) continue;
        const deckFloor = getNaturalHeight(x, z) + 0.18;
        const maxReachable = Math.min(startY + sArr[i] * maxGrade, endY + (sArr[n - 1] - sArr[i]) * maxGrade);
        yArr[i] = Math.max(yArr[i], Math.min(deckFloor, maxReachable));
      }
      for (let i = 1; i < n - 1; i++) {
        yArr[i] = Math.max(yArr[i], yArr[i - 1] - (sArr[i] - sArr[i - 1]) * maxGrade);
      }
      for (let i = n - 2; i >= 1; i--) {
        yArr[i] = Math.max(yArr[i], yArr[i + 1] - (sArr[i + 1] - sArr[i]) * maxGrade);
      }
    }

    const samples: RoadSample[] = [];
    for (let i = 0; i < n; i++) {
      const prev = sampledXZ[Math.max(0, i - 1)];
      const next = sampledXZ[Math.min(n - 1, i + 1)];
      let tx = next[0] - prev[0];
      let tz = next[1] - prev[1];
      const len = Math.hypot(tx, tz) || 1;
      tx /= len;
      tz /= len;
      // Right normal in XZ plane: (tx, tz) rotated +90 deg clockwise = (-tz, tx)
      const rx = -tz;
      const rz = tx;
      samples.push({
        x: sampledXZ[i][0],
        y: yArr[i],
        z: sampledXZ[i][1],
        tx,
        tz,
        rx,
        rz,
        s: sArr[i],
        isBridge: bridgeFlags[i] === 1,
      });
    }

    const builtEdge: BuiltRoadEdge = {
      def,
      samples,
      totalLength: sArr[n - 1],
    };
    edges.push(builtEdge);

    const halfWidth = def.width * 0.5;
    for (let i = 0; i < samples.length - 1; i++) {
      const a = samples[i];
      const b = samples[i + 1];
      allSegments.push({
        edgeIndex: eIdx,
        segIndex: i,
        ax: a.x,
        ay: a.y,
        az: a.z,
        bx: b.x,
        by: b.y,
        bz: b.z,
        halfWidth,
        isBridge: a.isBridge || b.isBridge,
        edge: builtEdge,
      });
    }
  }

  // 3. Build uniform spatial hash grid (each cell stores segment indices within ~45m)
  const gridCells: number[][] = Array.from({ length: GRID_DIM * GRID_DIM }, () => []);
  const pad = 76; // covers road width + shoulder + wider terrain cut/fill blend radius
  for (let sIdx = 0; sIdx < allSegments.length; sIdx++) {
    const seg = allSegments[sIdx];
    const minX = Math.min(seg.ax, seg.bx) - pad;
    const maxX = Math.max(seg.ax, seg.bx) + pad;
    const minZ = Math.min(seg.az, seg.bz) - pad;
    const maxZ = Math.max(seg.az, seg.bz) + pad;

    const c0x = clamp(Math.floor((minX + WORLD_HALF) / GRID_CELL_SIZE), 0, GRID_DIM - 1);
    const c1x = clamp(Math.floor((maxX + WORLD_HALF) / GRID_CELL_SIZE), 0, GRID_DIM - 1);
    const c0z = clamp(Math.floor((minZ + WORLD_HALF) / GRID_CELL_SIZE), 0, GRID_DIM - 1);
    const c1z = clamp(Math.floor((maxZ + WORLD_HALF) / GRID_CELL_SIZE), 0, GRID_DIM - 1);

    for (let cz = c0z; cz <= c1z; cz++) {
      for (let cx = c0x; cx <= c1x; cx++) {
        gridCells[cz * GRID_DIM + cx].push(sIdx);
      }
    }
  }

  function evalSegmentHit(seg: RoadSegmentRef, x: number, z: number): {
    distSq: number;
    t: number;
    projX: number;
    projY: number;
    projZ: number;
  } {
    const vx = seg.bx - seg.ax;
    const vz = seg.bz - seg.az;
    const wx = x - seg.ax;
    const wz = z - seg.az;
    const lenSq = vx * vx + vz * vz;
    const t = lenSq < 1e-9 ? 0 : clamp((wx * vx + wz * vz) / lenSq, 0, 1);
    const projX = seg.ax + t * vx;
    const projZ = seg.az + t * vz;
    const projY = seg.ay + t * (seg.by - seg.ay);
    const dx = x - projX;
    const dz = z - projZ;
    return { distSq: dx * dx + dz * dz, t, projX, projY, projZ };
  }

  function queryNearest(x: number, z: number, maxSearchRadius = 48, nearY?: number): RoadQueryHit | null {
    const cx = clamp(Math.floor((x + WORLD_HALF) / GRID_CELL_SIZE), 0, GRID_DIM - 1);
    const cz = clamp(Math.floor((z + WORLD_HALF) / GRID_CELL_SIZE), 0, GRID_DIM - 1);

    const cellList = gridCells[cz * GRID_DIM + cx];
    let bestDistSq = maxSearchRadius * maxSearchRadius;
    let bestSeg: RoadSegmentRef | null = null;
    let bestProjX = 0;
    let bestProjY = 0;
    let bestProjZ = 0;
    let bestT = 0;

    if (cellList.length > 0 && maxSearchRadius <= 72) {
      for (let i = 0; i < cellList.length; i++) {
        const seg = allSegments[cellList[i]];
        const hit = evalSegmentHit(seg, x, z);
        if (hit.distSq < bestDistSq && (nearY === undefined || Math.abs(hit.projY - nearY) <= 2.8)) {
          bestDistSq = hit.distSq;
          bestSeg = seg;
          bestProjX = hit.projX;
          bestProjY = hit.projY;
          bestProjZ = hit.projZ;
          bestT = hit.t;
        }
      }
    } else {
      // Wider search (used only on respawn or wide queries)
      const cellSpan = Math.ceil(maxSearchRadius / GRID_CELL_SIZE);
      const minCx = clamp(cx - cellSpan, 0, GRID_DIM - 1);
      const maxCx = clamp(cx + cellSpan, 0, GRID_DIM - 1);
      const minCz = clamp(cz - cellSpan, 0, GRID_DIM - 1);
      const maxCz = clamp(cz + cellSpan, 0, GRID_DIM - 1);

      for (let zc = minCz; zc <= maxCz; zc++) {
        for (let xc = minCx; xc <= maxCx; xc++) {
          const list = gridCells[zc * GRID_DIM + xc];
          for (let i = 0; i < list.length; i++) {
            const seg = allSegments[list[i]];
            const hit = evalSegmentHit(seg, x, z);
            if (hit.distSq < bestDistSq && (nearY === undefined || Math.abs(hit.projY - nearY) <= 2.8)) {
              bestDistSq = hit.distSq;
              bestSeg = seg;
              bestProjX = hit.projX;
              bestProjY = hit.projY;
              bestProjZ = hit.projZ;
              bestT = hit.t;
            }
          }
        }
      }
      // Fallback global scan if still nothing
      if (!bestSeg && maxSearchRadius > 400) {
        for (let i = 0; i < allSegments.length; i++) {
          const seg = allSegments[i];
          const hit = evalSegmentHit(seg, x, z);
          if (hit.distSq < bestDistSq && (nearY === undefined || Math.abs(hit.projY - nearY) <= 2.8)) {
            bestDistSq = hit.distSq;
            bestSeg = seg;
            bestProjX = hit.projX;
            bestProjY = hit.projY;
            bestProjZ = hit.projZ;
            bestT = hit.t;
          }
        }
      }
    }

    if (!bestSeg) return null;
    const dx = bestSeg.bx - bestSeg.ax;
    const dz = bestSeg.bz - bestSeg.az;
    const len = Math.hypot(dx, dz) || 1;
    return {
      dist: Math.sqrt(bestDistSq),
      edge: bestSeg.edge,
      edgeIndex: bestSeg.edgeIndex,
      s: lerp(bestSeg.edge.samples[bestSeg.segIndex].s, bestSeg.edge.samples[bestSeg.segIndex + 1].s, bestT),
      halfWidth: bestSeg.halfWidth,
      projX: bestProjX,
      projY: bestProjY,
      projZ: bestProjZ,
      tangentX: dx / len,
      tangentZ: dz / len,
      isBridge: bestSeg.isBridge,
    };
  }

  function queryBridgeDeck(x: number, z: number, extraWidth = 0.8): RoadQueryHit | null {
    const cx = clamp(Math.floor((x + WORLD_HALF) / GRID_CELL_SIZE), 0, GRID_DIM - 1);
    const cz = clamp(Math.floor((z + WORLD_HALF) / GRID_CELL_SIZE), 0, GRID_DIM - 1);
    const list = gridCells[cz * GRID_DIM + cx];
    if (list.length === 0) return null;

    let bestDistSq = Infinity;
    let bestSeg: RoadSegmentRef | null = null;
    let bestProjX = 0;
    let bestProjY = 0;
    let bestProjZ = 0;
    let bestT = 0;

    for (let i = 0; i < list.length; i++) {
      const seg = allSegments[list[i]];
      if (!seg.isBridge) continue;
      const hit = evalSegmentHit(seg, x, z);
      const limit = seg.halfWidth + extraWidth;
      if (hit.distSq <= limit * limit && hit.distSq < bestDistSq) {
        bestDistSq = hit.distSq;
        bestSeg = seg;
        bestProjX = hit.projX;
        bestProjY = hit.projY;
        bestProjZ = hit.projZ;
        bestT = hit.t;
      }
    }
    if (!bestSeg) return null;
    const dx = bestSeg.bx - bestSeg.ax;
    const dz = bestSeg.bz - bestSeg.az;
    const len = Math.hypot(dx, dz) || 1;
    return {
      dist: Math.sqrt(bestDistSq),
      edge: bestSeg.edge,
      edgeIndex: bestSeg.edgeIndex,
      s: lerp(bestSeg.edge.samples[bestSeg.segIndex].s, bestSeg.edge.samples[bestSeg.segIndex + 1].s, bestT),
      halfWidth: bestSeg.halfWidth,
      projX: bestProjX,
      projY: bestProjY,
      projZ: bestProjZ,
      tangentX: dx / len,
      tangentZ: dz / len,
      isBridge: true,
    };
  }

  const junctions = Object.entries(allNodes).map(([id, node]) => {
    let radius = 11;
    for (const edge of edges) {
      if (edge.def.from === id || edge.def.to === id) {
        radius = Math.max(radius, getProtectedHalfWidth(edge.def, 3));
      }
    }
    return { id, x: node.x, z: node.z, y: nodeElevations[id], radius };
  });

  function sampleAt(edge: BuiltRoadEdge, distance: number): RoadSample {
    const samples = edge.samples;
    const target = clamp(distance, 0, edge.totalLength);
    let lo = 0;
    let hi = samples.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (samples[mid].s < target) lo = mid;
      else hi = mid;
    }
    const a = samples[lo];
    const b = samples[Math.min(lo + 1, samples.length - 1)];
    const t = clamp((target - a.s) / Math.max(1e-6, b.s - a.s), 0, 1);
    const tx0 = lerp(a.tx, b.tx, t);
    const tz0 = lerp(a.tz, b.tz, t);
    const mag = Math.hypot(tx0, tz0) || 1;
    const tx = tx0 / mag;
    const tz = tz0 / mag;
    return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t),
      tx, tz, rx: -tz, rz: tx, s: target, isBridge: a.isBridge || b.isBridge };
  }

  function isInsideRoadCorridor(x: number, z: number, extraClearance = 3): boolean {
    const cx = clamp(Math.floor((x + WORLD_HALF) / GRID_CELL_SIZE), 0, GRID_DIM - 1);
    const cz = clamp(Math.floor((z + WORLD_HALF) / GRID_CELL_SIZE), 0, GRID_DIM - 1);
    const list = gridCells[cz * GRID_DIM + cx];
    for (let i = 0; i < list.length; i++) {
      const seg = allSegments[list[i]];
      const r = getProtectedHalfWidth(seg.edge.def, extraClearance);
      const dSq = distanceToSegmentSq(x, z, seg.ax, seg.az, seg.bx, seg.bz);
      if (dSq <= r * r) return true;
    }
    for (const junction of junctions) {
      const radius = junction.radius + extraClearance;
      if ((x - junction.x) ** 2 + (z - junction.z) ** 2 <= radius * radius) return true;
    }
    return false;
  }

  function intersectsRoadCorridor(x: number, z: number, yaw: number, width: number, depth: number, extraClearance: number): boolean {
    const halfWidth = width * 0.5;
    const halfDepth = depth * 0.5;
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const extentX = Math.abs(c) * halfWidth + Math.abs(s) * halfDepth;
    const extentZ = Math.abs(s) * halfWidth + Math.abs(c) * halfDepth;
    const cellIndex = (value: number) => clamp(Math.floor((value + WORLD_HALF) / GRID_CELL_SIZE), 0, GRID_DIM - 1);
    const minX = cellIndex(x - extentX);
    const maxX = cellIndex(x + extentX);
    const minZ = cellIndex(z - extentZ);
    const maxZ = cellIndex(z + extentZ);
    for (let cz = minZ; cz <= maxZ; cz++) {
      for (let cx = minX; cx <= maxX; cx++) {
        for (const index of gridCells[cz * GRID_DIM + cx]) {
          const seg = allSegments[index];
          const ax = seg.ax - x;
          const az = seg.az - z;
          const bx = seg.bx - x;
          const bz = seg.bz - z;
          if (corridorOverlapsFootprint(c * ax - s * az, s * ax + c * az, c * bx - s * bz, s * bx + c * bz,
            halfWidth, halfDepth, getProtectedHalfWidth(seg.edge.def, extraClearance))) return true;
        }
      }
    }
    for (const junction of junctions) {
      const dx = junction.x - x;
      const dz = junction.z - z;
      const radius = junction.radius + extraClearance;
      if (Math.abs(dx) > extentX + radius || Math.abs(dz) > extentZ + radius) continue;
      const localX = Math.max(0, Math.abs(c * dx - s * dz) - halfWidth);
      const localZ = Math.max(0, Math.abs(s * dx + c * dz) - halfDepth);
      if (localX * localX + localZ * localZ <= radius * radius) return true;
    }
    return false;
  }

  cachedNetwork = {
    nodes: allNodes,
    edges,
    nodeElevations,
    segments: allSegments,
    queryNearest,
    queryBridgeDeck,
    isInsideRoadCorridor,
    intersectsRoadCorridor,
    sampleAt,
    junctions,
  };
  return cachedNetwork;
}

export function getRoadColorHex(roadClass: RoadClass): string {
  switch (roadClass) {
    case 'highway':
      return '#ef4444';
    case 'arterial':
      return '#f59e0b';
    case 'mountain':
      return '#fde047';
    case 'bridge':
      return '#38bdf8';
    case 'urban':
      return '#e2e8f0';
    case 'rural':
      return '#cbd5e1';
  }
}
