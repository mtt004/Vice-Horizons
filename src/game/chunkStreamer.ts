import * as THREE from 'three';
import { clamp, lerp } from './geoMath';
import { createMediterraneanArchGeometry, createMediterraneanHipRoofGeometry } from './buildingMeshes';
import { createHeritageDetailAssets, buildHeritageBuildingDetails } from './heritageDetails';
import { isInHeritageBenchmark } from './visualBenchmark';
import { buildHistoricFacadeShells } from './historicFacadeShells';
import { getDistantCityBuildingsForChunk } from './cityHorizon';
import {
  buildStreetFrontages, createStreetFrontageAssets, describeStorefront, describeStreetBusiness, type StreetBusiness,
} from './streetFrontage';
import { getRoadNetwork } from './roadNetwork';
import { createLayeredCanopyGeometry } from './vegetationMeshes';
import type { MaterialLibrary } from './materials';
import { getTerrainHeight, getTerrainNormalApprox } from './terrain';
import { classifyBiome, getSignedIslandDistance } from './terrainBase';
import { monteRoadNearby, monteWeight } from './monteCarloPlacement';
import { isPortoReplacementArea } from './portoPlacement';
import { AIRPORT_V27_ORIGIN } from './airportV27Placement';
import { isInsideAirportBoundary } from './worldData';
import type { WorldCollider } from './collisions';
import {
  type ChunkPopulation,
  type PlacedBuilding,
  populateChunk,
} from './worldPopulator';

export type QualityPreset = 'low' | 'medium' | 'high';

interface ChunkLODConfig {
  highRadius: number;
  medRadius: number;
  highSegs: number;
  medSegs: number;
  lowSegs: number;
  popRadius: number;
  treeFraction: number;
}

const QUALITY_CONFIGS: Record<QualityPreset, ChunkLODConfig> = {
  low: {
    highRadius: 1500,
    medRadius: 3000,
    highSegs: 14,
    medSegs: 8,
    lowSegs: 4,
    popRadius: 1450,
    treeFraction: 0.4,
  },
  medium: {
    highRadius: 2400,
    medRadius: 4800,
    highSegs: 24,
    medSegs: 12,
    lowSegs: 6,
    popRadius: 1800,
    treeFraction: 0.72,
  },
  high: {
    highRadius: 3200,
    medRadius: 6400,
    highSegs: 28,
    medSegs: 14,
    lowSegs: 6,
    popRadius: 2900,
    treeFraction: 1.0,
  },
};

export const CHUNK_SIZE = 1000;
const GRID_MIN = -10;
const GRID_MAX = 9; // -10,000 .. +10,000

const COL_SAND = new THREE.Color(0xe6d2a2);
const COL_GRASS = new THREE.Color(0x366d28);
const COL_FARM = new THREE.Color(0x5c8532);
const COL_FOREST = new THREE.Color(0x1b471f);
const COL_URBAN = new THREE.Color(0x54624c);
const COL_ROCK = new THREE.Color(0x6e6a64);
const COL_PEAK = new THREE.Color(0xcbc4ba);

const STUCCO_PALETTE = [
  new THREE.Color(0xf5e9d7),
  new THREE.Color(0xf3d7b6),
  new THREE.Color(0xe9c4a6),
  new THREE.Color(0xfaf4eb),
  new THREE.Color(0xdcc3a6),
  new THREE.Color(0xe8d5c4),
  new THREE.Color(0xf3d4c9), // faded coastal coral
  new THREE.Color(0xf5e3ae), // ochre limewash
  new THREE.Color(0xd4e0d4), // pale sage
  new THREE.Color(0xf7d8b9), // sandstone
  new THREE.Color(0xe2d4c6), // warm stone
  new THREE.Color(0xe9dbc0), // ivory plaster
];
const SHUTTER_PALETTE = [
  new THREE.Color(0x40616b), new THREE.Color(0x54745a),
  new THREE.Color(0x6c5547), new THREE.Color(0x506790), new THREE.Color(0x778064),
];
const ROOF_PALETTE = [
  new THREE.Color(0xffffff), new THREE.Color(0xf5c4aa),
  new THREE.Color(0xd5b6a4), new THREE.Color(0xedb591), new THREE.Color(0xe7d1bb),
];

type LodTier = 'low' | 'med' | 'high';

interface FrontageTile {
  x: number;
  z: number;
  buildings: PlacedBuilding[];
  detail?: ReturnType<typeof buildStreetFrontages>;
}

interface ChunkEntry {
  cx: number;
  cz: number;
  key: string;
  centerX: number;
  centerZ: number;
  hasLand: boolean;
  lod: LodTier;
  terrainMesh: THREE.Mesh | null;
  popGroup: THREE.Group | null;
  cityHorizon: THREE.Group | null;
  popGeos: THREE.BufferGeometry[];
  frontageTiles: FrontageTile[];
  population: ChunkPopulation | null;
  colliders: WorldCollider[];
}

export class WorldChunkStreamer {
  readonly group = new THREE.Group();
  private chunks: ChunkEntry[] = [];
  private readonly chunksByKey = new Map<string, ChunkEntry>();
  private popCache = new Map<string, ChunkPopulation>();
  private mats: MaterialLibrary;
  private quality: QualityPreset;

  // Shared geometries for instanced buildings/trees/rocks
  private boxGeo = new THREE.BoxGeometry(1, 1, 1);
  private heritageDetailAssets = createHeritageDetailAssets();
  private streetFrontageAssets = createStreetFrontageAssets();
  private historicFacadeMat: THREE.MeshStandardMaterial;
  private roofGeo = new THREE.ConeGeometry(0.75, 0.45, 4);
  private horizonWall = new THREE.MeshStandardMaterial({color:0xffffff,roughness:0.96});
  private horizonRoof = new THREE.MeshStandardMaterial({color:0xffffff,roughness:0.91});
  private gableRoofGeo = WorldChunkStreamer.createGableRoofGeometry();
  private hipRoofGeo = createMediterraneanHipRoofGeometry();
  private archGeo = createMediterraneanArchGeometry();
  private palmTrunkGeo = new THREE.CylinderGeometry(0.22, 0.36, 1, 6);
  private palmCrownGeo = WorldChunkStreamer.createPalmCrownGeometry();
  private pineTrunkGeo = new THREE.CylinderGeometry(0.32, 0.46, 1, 6);
  private pineCrownGeo = createLayeredCanopyGeometry(false).scale(5.8, 5.25, 5.8).translate(0, -.9, 0);
  private rockGeo = new THREE.DodecahedronGeometry(1, 0);
  private lighthouseShaftGeo = new THREE.CylinderGeometry(2.8, 4.4, 38, 12);
  private windowMat = new THREE.MeshStandardMaterial({
    color: 0x8ca8a6, roughness: 0.45, metalness: 0.02,
    emissive: 0x264652, emissiveIntensity: 0.22,
  });
  private doorwayMat = new THREE.MeshStandardMaterial({ color: 0x70513e, roughness: 0.89 });
  private balconyMat = new THREE.MeshStandardMaterial({ color: 0xd8c8aa, roughness: 0.87 });
  private railingMat = new THREE.MeshStandardMaterial({ color: 0x3f3836, roughness: 0.68, metalness: 0.26 });
  private awningMat = new THREE.MeshStandardMaterial({ color: 0xa95446, roughness: 0.84, side: THREE.DoubleSide });
  private shutterMat = new THREE.MeshStandardMaterial({color:0x3e646f,roughness:0.78});
  private frameMat = new THREE.MeshStandardMaterial({color:0xe8ded0,roughness:0.72});
  private roofServiceMat = new THREE.MeshStandardMaterial({color:0xdbbda4,metalness:0.00,roughness:0.90});
  private warmWindowMat = new THREE.MeshStandardMaterial({ color: 0xf2c58b, emissive: 0xf7b852, emissiveIntensity: 0.48, roughness: 0.44 });

  /** Triangulated ridgeline roof instead of the former generic cone/pyramid. */
  private static createGableRoofGeometry(): THREE.BufferGeometry {
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute([
      -0.52,0,-0.52, 0,0.52,-0.52, 0.52,0,-0.52,
      -0.52,0,0.52, 0,0.52,0.52, 0.52,0,0.52],3));
    g.setIndex([0,3,1,1,3,4, 1,4,2,2,4,5, 0,1,2,3,5,4]);
    g.computeVertexNormals();return g;
  }

  private static createPalmCrownGeometry(): THREE.BufferGeometry {
    const positions: number[] = [];
    const indices: number[] = [];
    const colors: number[] = [];
    for (let branch = 0; branch < 8; branch++) {
      const angle = branch * Math.PI / 4;
      const forwardX = Math.cos(angle), forwardZ = Math.sin(angle);
      const length = 2.65 + .62 * Math.sin(branch * 2.3);
      const rise = .30 + .28 * Math.cos(branch * 1.8);
      const base = positions.length / 3;
      for (let section = 0; section <= 6; section++) {
        const t = section / 6;
        const width = section === 0 ? .022 : .43 * Math.sin(t * Math.PI) * (section % 2 ? 1 : .72) + .017;
        const trunkHeight = .1 + rise * Math.sin(t * Math.PI) - .49 * t * t;
        for (const side of [-1, 0, 1]) {
          positions.push(forwardX * length * t - forwardZ * width * side,
            trunkHeight - .073 * Math.abs(side), forwardZ * length * t + forwardX * width * side);
          const shade = .76 + .19 * t + (side === 0 ? .075 : 0);
          colors.push(shade, shade, shade);
        }
        if (section === 0) continue;
        const row = base + section * 3;
        for (let blade = 0; blade < 2; blade++) {
          const left = row + blade;
          indices.push(left - 3, left - 2, left, left - 2, left + 1, left);
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    return geometry;
  }

  constructor(mats: MaterialLibrary, initialQuality: QualityPreset = 'medium') {
    this.mats = mats;
    this.quality = initialQuality;
    this.historicFacadeMat = (mats.stuccoWall ?? mats.terrain).clone();
    this.historicFacadeMat.vertexColors = true;
    this.roofGeo.rotateY(Math.PI / 4);
    this.initChunkGrid();
  }

  private initChunkGrid(): void {
    for (let cz = GRID_MIN; cz <= GRID_MAX; cz++) {
      for (let cx = GRID_MIN; cx <= GRID_MAX; cx++) {
        const minX = cx * CHUNK_SIZE;
        const minZ = cz * CHUNK_SIZE;
        const centerX = minX + CHUNK_SIZE * 0.5;
        const centerZ = minZ + CHUNK_SIZE * 0.5;

        // Check 5 points to see if chunk contains any land or shallow shelf
        let hasLand = false;
        const samplePts = [
          [centerX, centerZ],
          [minX + 100, minZ + 100],
          [minX + CHUNK_SIZE - 100, minZ + 100],
          [minX + 100, minZ + CHUNK_SIZE - 100],
          [minX + CHUNK_SIZE - 100, minZ + CHUNK_SIZE - 100],
        ];
        for (const [sx, sz] of samplePts) {
          if (getSignedIslandDistance(sx, sz) > -480) {
            hasLand = true;
            break;
          }
        }

        const entry: ChunkEntry = {
          cx,
          cz,
          key: `${cx},${cz}`,
          centerX,
          centerZ,
          hasLand,
          lod: 'low',
          terrainMesh: null,
          popGroup: null,
          cityHorizon: null,
          popGeos: [],
          frontageTiles: [],
          population: null,
          colliders: [],
        };
        this.chunks.push(entry);
        this.chunksByKey.set(entry.key,entry);

        // Immediately build lightweight low-LOD silhouette for all land chunks (< 35ms total)
        if (hasLand) {
          this.buildTerrainForChunk(entry, 'low');
          this.buildCityHorizon(entry);
        }
      }
    }
  }

  /** Night-lit shop windows react to the existing sky/day cycle. */
  setDaylightFactor(daylight:number):void {
    const night = 1 - THREE.MathUtils.clamp(daylight,0,1);
    this.warmWindowMat.emissiveIntensity = 0.10 + 1.22 * night;
    this.windowMat.emissiveIntensity = 0.02 + 0.09 * night;
    this.streetFrontageAssets.glass.emissiveIntensity = 0.018 + 0.21 * night;
    this.streetFrontageAssets.sign.emissiveIntensity = 0.47 * night;
  }

  setQuality(q: QualityPreset): void {
    if (this.quality === q) return;
    this.quality = q;
    // Force pop rebuild for currently populated chunks on next update
    for (const ch of this.chunks) {
      if (ch.popGroup) {
        this.disposePopForChunk(ch);
      }
    }
  }

  /** Keep the metropolis visible beyond the fully detailed scenery ring.
   * Per-chunk instancing allows the frustum to cull whole districts cheaply.
   * Nearby real geometry hides the proxies, which never own physics colliders.
   */
  private buildCityHorizon(ch:ChunkEntry):void {
    const buildings=getDistantCityBuildingsForChunk(ch.cx,ch.cz);
    if(!buildings.length)return;
    const horizon=new THREE.Group();horizon.name=`v9 distant Mediterranean city ${ch.key}`;
    const walls=new THREE.InstancedMesh(this.boxGeo,this.horizonWall,buildings.length);
    const roofs=buildings.filter(b=>b.roofStyle!=='terrace');
    const roofMesh=new THREE.InstancedMesh(this.gableRoofGeo,this.horizonRoof,roofs.length);
    const dummy=new THREE.Object3D();
    for(let i=0;i<buildings.length;i++){
      const b=buildings[i];dummy.position.set(b.x,b.y+b.height*0.5,b.z);
      dummy.rotation.set(0,b.yaw,0);dummy.scale.set(b.width,b.height,b.depth);dummy.updateMatrix();walls.setMatrixAt(i,dummy.matrix);
      walls.setColorAt(i,STUCCO_PALETTE[b.facadeColor%STUCCO_PALETTE.length]);
    }
    for(let i=0;i<roofs.length;i++){
      const b=roofs[i];dummy.position.set(b.x,b.y+b.height-0.7,b.z);
      dummy.rotation.set(0,b.yaw,0);dummy.scale.set(b.width*1.04,Math.max(2.0,b.width*0.21),b.depth*1.04);dummy.updateMatrix();
      roofMesh.setMatrixAt(i,dummy.matrix);roofMesh.setColorAt(i,ROOF_PALETTE[b.roofColor%ROOF_PALETTE.length]);
    }
    for(const inst of [walls,roofMesh]){
      inst.instanceMatrix.needsUpdate=true;if(inst.instanceColor)inst.instanceColor.needsUpdate=true;
      inst.computeBoundingSphere();inst.castShadow=false;inst.receiveShadow=false;horizon.add(inst);
    }
    ch.cityHorizon=horizon;this.group.add(horizon);
  }

  private buildTerrainForChunk(ch: ChunkEntry, tier: LodTier): void {
    const cfg = QUALITY_CONFIGS[this.quality];
    const segs =
      tier === 'high' ? cfg.highSegs : tier === 'med' ? cfg.medSegs : cfg.lowSegs;

    if (ch.terrainMesh) {
      this.group.remove(ch.terrainMesh);
      ch.terrainMesh.geometry.dispose();
      ch.terrainMesh = null;
    }

    const vertsPerSide = segs + 1;
    // Include outer skirt ring (4 edges * vertsPerSide) to prevent any LOD seam cracks
    const gridCount = vertsPerSide * vertsPerSide;
    const skirtCount = vertsPerSide * 4;
    const totalVerts = gridCount + skirtCount;

    const positions = new Float32Array(totalVerts * 3);
    const colors = new Float32Array(totalVerts * 3);
    const uvs = new Float32Array(totalVerts * 2);
    const indices: number[] = [];

    const minX = ch.cx * CHUNK_SIZE;
    const minZ = ch.cz * CHUNK_SIZE;
    const step = CHUNK_SIZE / segs;
    const tmpCol = new THREE.Color();

    for (let j = 0; j < vertsPerSide; j++) {
      const z = minZ + j * step;
      for (let i = 0; i < vertsPerSide; i++) {
        const x = minX + i * step;
        const idx = j * vertsPerSide + i;
        const y = getTerrainHeight(x, z);

        positions[idx * 3] = x;
        positions[idx * 3 + 1] = y;
        positions[idx * 3 + 2] = z;
        // World coordinates keep the surface grain aligned across chunk and LOD boundaries.
        uvs[idx * 2] = x / 18;
        uvs[idx * 2 + 1] = z / 18;

        const norm = getTerrainNormalApprox(x, z, tier === 'low' ? 12 : 4);
        const biome = classifyBiome(x, z, y, norm.slope);
        if (biome === 'sand') tmpCol.copy(COL_SAND);
        else if (biome === 'urban') tmpCol.copy(COL_URBAN);
        else if (biome === 'farmland') tmpCol.copy(COL_FARM);
        else if (biome === 'rock') {
          tmpCol.copy(COL_ROCK);
          if (y > 1420) {
            tmpCol.lerp(COL_PEAK, clamp((y - 1420) / 300, 0, 0.85));
          }
        } else if (biome === 'forest') {
          tmpCol.copy(COL_FOREST);
        } else {
          tmpCol.copy(COL_GRASS);
        }

        // World-space tonal variation stays continuous across terrain chunk boundaries.
        const variation = Math.sin(x * 0.036 + z * 0.018) * Math.sin(z * 0.031 - x * 0.009);
        tmpCol.multiplyScalar(1 + variation * (biome === 'urban' ? 0.08 : 0.15));

        if (biome === 'sand') tmpCol.multiplyScalar(lerp(0.65, 1, clamp((y + 0.15) / 2.4, 0, 1)));

        colors[idx * 3] = tmpCol.r;
        colors[idx * 3 + 1] = tmpCol.g;
        colors[idx * 3 + 2] = tmpCol.b;
      }
    }

    // A coarse terrain triangle can bridge across a graded road cut and cover
    // the pavement. Refine only nearby ground cells and keep their shared edges.
    const monteDetail = tier === 'high' && monteWeight(minX + CHUNK_SIZE/2,minZ + CHUNK_SIZE/2,CHUNK_SIZE*.72)>0;
    const subdivisions = tier === 'high' && !monteDetail ? 4 : 8;
    const detailStep = step / subdivisions;
    const net = getRoadNetwork();
    const refinement = new Map<number, boolean>();
    function needsRefinement(i: number, j: number): boolean {
      const key = (j + 1) * (segs + 2) + i + 1;
      const cached = refinement.get(key);
      if (cached !== undefined) return cached;
      const centerX = minX + (i + 0.5) * step;
      const centerZ = minZ + (j + 0.5) * step;
      const radius = step * Math.SQRT1_2 + detailStep + 9;
      if (Math.abs(centerX - AIRPORT_V27_ORIGIN.x) < 1600 && Math.abs(centerZ - AIRPORT_V27_ORIGIN.z) < 720 &&
        isInsideAirportBoundary(centerX, centerZ, -radius - 20)) return false;
      if (monteDetail && monteRoadNearby(centerX,centerZ,step*.55+8)) {
        refinement.set(key,true);
        return true;
      }
      const inside = isPortoReplacementArea(centerX, centerZ, -radius);
      const nearSeam = !inside && isPortoReplacementArea(centerX, centerZ, radius);
      const inApproachBand = isPortoReplacementArea(centerX, centerZ, radius + 175);
      const road = nearSeam || inside || (tier !== 'high' && !inApproachBand)
        ? null : net.queryNearest(centerX, centerZ, radius);
      const refine = nearSeam || (!!road && !road.isBridge &&
        (tier === 'high' || road.edge.def.id.startsWith('porto-gateway-')));
      refinement.set(key, refine);
      return refine;
    }
    const detailPositions: number[] = [], detailColors: number[] = [], detailUvs: number[] = [];
    const detailIndices = new Map<number, number>();
    const detailSide = segs * subdivisions + 1;
    function surfaceVertex(i: number, j: number, col: number, row: number): number {
      const a = j * vertsPerSide + i;
      if (col % subdivisions === 0 && row % subdivisions === 0) {
        return a + col / subdivisions + row / subdivisions * vertsPerSide;
      }
      const key = (j * subdivisions + row) * detailSide + i * subdivisions + col;
      const previous = detailIndices.get(key);
      if (previous !== undefined) return previous;
      const x = minX + i * step + col * detailStep;
      const z = minZ + j * step + row * detailStep;
      const right = col / subdivisions, down = row / subdivisions;
      const coarserEdge =
        (col === 0 && !needsRefinement(i - 1, j)) || (col === subdivisions && !needsRefinement(i + 1, j)) ||
        (row === 0 && !needsRefinement(i, j - 1)) || (row === subdivisions && !needsRefinement(i, j + 1));
      const blend = (values: Float32Array, axis: number) => {
        const first = a * 3 + axis;
        const last = first + vertsPerSide * 3;
        return lerp(lerp(values[first], values[first + 3], right), lerp(values[last], values[last + 3], right), down);
      };
      const y = coarserEdge ? blend(positions, 1) : getTerrainHeight(x, z);
      const index = totalVerts + detailPositions.length / 3;
      detailIndices.set(key, index);
      detailPositions.push(x, y, z);
      detailColors.push(blend(colors, 0), blend(colors, 1), blend(colors, 2));
      detailUvs.push(x / 18, z / 18);
      return index;
    }

    for (let j = 0; j < segs; j++) {
      for (let i = 0; i < segs; i++) {
        // Completely covered cells have no visible terrain. Partial cells
        // use the world-space cut at the exact rotated city boundary.
        if (isPortoReplacementArea(minX + (i + 0.5) * step, minZ + (j + 0.5) * step, -step * Math.SQRT1_2)) continue;
        if (needsRefinement(i, j)) {
          const side = subdivisions + 1;
          const vertices: number[] = [];
          for (let row = 0; row <= subdivisions; row++) {
            for (let col = 0; col <= subdivisions; col++) vertices.push(surfaceVertex(i, j, col, row));
          }
          for (let row = 0; row < subdivisions; row++) for (let col = 0; col < subdivisions; col++) {
            const start = row * side + col;
            const a = vertices[start], b = vertices[start + 1], c = vertices[start + side], d = vertices[start + side + 1];
            indices.push(a, c, b, b, c, d);
          }
          continue;
        }
        const a = j * vertsPerSide + i;
        const b = a + 1;
        const c = a + vertsPerSide;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }

    // Add 5m downward skirts on the 4 perimeter edges so LOD transitions never show cracks
    const skirtDrop = 5.0;
    let sOffset = gridCount;
    const addEdgeSkirt = (getGridIdx: (k: number) => number, flipWinding: boolean) => {
      const startSkirt = sOffset;
      for (let k = 0; k < vertsPerSide; k++) {
        const gIdx = getGridIdx(k);
        positions[sOffset * 3] = positions[gIdx * 3];
        positions[sOffset * 3 + 1] = positions[gIdx * 3 + 1] - skirtDrop;
        positions[sOffset * 3 + 2] = positions[gIdx * 3 + 2];
        colors[sOffset * 3] = colors[gIdx * 3];
        colors[sOffset * 3 + 1] = colors[gIdx * 3 + 1];
        colors[sOffset * 3 + 2] = colors[gIdx * 3 + 2];
        uvs[sOffset * 2] = uvs[gIdx * 2];
        uvs[sOffset * 2 + 1] = uvs[gIdx * 2 + 1];
        sOffset++;
      }
      for (let k = 0; k < segs; k++) {
        const g0 = getGridIdx(k);
        const g1 = getGridIdx(k + 1);
        const sk0 = startSkirt + k;
        const sk1 = startSkirt + k + 1;
        if (flipWinding) {
          indices.push(g0, g1, sk0, sk0, g1, sk1);
        } else {
          indices.push(g0, sk0, g1, sk0, sk1, g1);
        }
      }
    };

    addEdgeSkirt((k) => k, true); // North edge (j=0)
    addEdgeSkirt((k) => segs * vertsPerSide + k, false); // South edge (j=segs)
    addEdgeSkirt((k) => k * vertsPerSide, false); // West edge (i=0)
    addEdgeSkirt((k) => k * vertsPerSide + segs, true); // East edge (i=segs)

    const geo = new THREE.BufferGeometry();
    const appendDetail = (base: Float32Array, detail: number[]): Float32Array => {
      if (!detail.length) return base;
      const vertices = new Float32Array(base.length + detail.length);
      vertices.set(base);
      vertices.set(detail, base.length);
      return vertices;
    };
    geo.setAttribute('position', new THREE.BufferAttribute(appendDetail(positions, detailPositions), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(appendDetail(colors, detailColors), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(appendDetail(uvs, detailUvs), 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();

    const mesh = new THREE.Mesh(geo, this.mats.terrain);
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    ch.terrainMesh = mesh;
    ch.lod = tier;
    this.group.add(mesh);
  }

  private getOrComputePopulation(ch: ChunkEntry): ChunkPopulation {
    if (ch.population) return ch.population;
    const cached = this.popCache.get(ch.key);
    if (cached) {
      ch.population = cached;
      return cached;
    }
    const pop = populateChunk(ch.cx, ch.cz, CHUNK_SIZE);
    if (this.popCache.size > 96) {
      const oldestKey = this.popCache.keys().next().value;
      if (oldestKey) this.popCache.delete(oldestKey);
    }
    this.popCache.set(ch.key, pop);
    ch.population = pop;
    return pop;
  }

  private buildPopForChunk(ch: ChunkEntry): void {
    const pop = this.getOrComputePopulation(ch);
    const cfg = QUALITY_CONFIGS[this.quality];
    const popGroup = new THREE.Group();
    const dummy = new THREE.Object3D();

    ch.colliders = [];

    // Split buildings into architectural material buckets for minimal draw calls
    const stuccoBodies: PlacedBuilding[] = [];
    const terracottaRoofs: PlacedBuilding[] = [];
    const modernBodies: PlacedBuilding[] = [];
    const warehouseBodies: PlacedBuilding[] = [];
    const darkAccents: PlacedBuilding[] = [];

    for (const b of pop.buildings) {
      ch.colliders.push({
        x: b.x,
        z: b.z,
        yaw: b.yaw,
        // The rendered body dimensions are the physical walls. Inset by 8cm,
        // not the diagonal bounding circle that caused false road collisions.
        halfWidth: Math.max(0.5, b.width * 0.5 - 0.08),
        halfDepth: Math.max(0.5, b.depth * 0.5 - 0.08),
        minY: b.y - 2,
        maxY: b.y + b.height,
      });

      if (b.archetype === 'lighthouse') {
        const lhMesh = new THREE.Mesh(this.lighthouseShaftGeo, this.mats.stuccoWall);
        lhMesh.position.set(b.x, b.y + 19, b.z);
        lhMesh.castShadow = true;
        popGroup.add(lhMesh);
        const cap = new THREE.Mesh(this.roofGeo, this.mats.terracottaRoof);
        cap.position.set(b.x, b.y + 40, b.z);
        cap.scale.set(6, 7, 6);
        popGroup.add(cap);
        continue;
      }

      if (b.archetype === 'modern') {
        // Backward-compatible fallback for legacy save data only. Modern glass
        // architecture is no longer selected by any v8 residential district.
        modernBodies.push(b);
      } else if (b.archetype === 'warehouse') {
        warehouseBodies.push(b);
      } else {
        // In the hero district the box silhouette is replaced by a real
        // window-and-door-cut masonry shell with inset jamb geometry.
        if (this.quality === 'low' || !isInHeritageBenchmark(b.x,b.z,5)) stuccoBodies.push(b);
        terracottaRoofs.push(b);
      }
    }

    const addInstancedBox = (
      list: PlacedBuilding[],
      mat: THREE.Material,
      scaleFn: (b: PlacedBuilding) => [number, number, number],
      yOffsetFn: (b: PlacedBuilding) => number,
      usePaletteColor: boolean,
    ) => {
      if (list.length === 0) return;
      const inst = new THREE.InstancedMesh(this.boxGeo, mat, list.length);
      inst.castShadow = true;
      inst.receiveShadow = true;
      for (let i = 0; i < list.length; i++) {
        const b = list[i];
        const [sx, sy, sz] = scaleFn(b);
        dummy.position.set(b.x, b.y + yOffsetFn(b), b.z);
        dummy.rotation.set(0, b.yaw, 0);
        dummy.scale.set(sx, sy, sz);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
        if (usePaletteColor) {
          inst.setColorAt(i, STUCCO_PALETTE[b.colorIndex % STUCCO_PALETTE.length]);
        }
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.computeBoundingSphere();
      popGroup.add(inst);
    };

    // Part 1 (Primary silhouette): Stucco walls / Modern glass towers / Warehouses
    addInstancedBox(stuccoBodies, this.mats.stuccoWall, (b) => [b.width, b.height, b.depth], (b) => b.height * 0.5 - 0.8, true);
    addInstancedBox(modernBodies, this.mats.modernGlass, (b) => [b.width, b.height, b.depth], (b) => b.height * 0.5 - 0.8, false);
    addInstancedBox(warehouseBodies, this.mats.warehouseHull, (b) => [b.width, b.height, b.depth], (b) => b.height * 0.5 - 0.8, false);
    if (this.quality !== 'low') {
      const heroBuildings = stuccoBodies.length === pop.buildings.length ? [] :
        pop.buildings.filter(b => isInHeritageBenchmark(b.x,b.z,5) && b.archetype !== 'lighthouse' && b.archetype !== 'warehouse' && b.archetype !== 'modern');
      if (heroBuildings.length) {
        const shellGeo = buildHistoricFacadeShells(heroBuildings);
        const masonry = new THREE.Mesh(shellGeo, this.historicFacadeMat);
        masonry.name = 'v11 aperture-cut masonry shells';
        masonry.castShadow = true; masonry.receiveShadow = true;
        ch.popGeos.push(shellGeo);
        popGroup.add(masonry);
      }
    }


    // Part 2: pitched tile, hipped, cross-gabled, or flat parapeted roofs.
    // Each roof geometry stays in one InstancedMesh per chunk. Roof colours
    // vary per building while preserving the shared terracotta material.
    for (const roofKind of ['gable','hip','cross-gable','terrace'] as const) {
      const candidates = terracottaRoofs.filter(b => (b.architecture?.roofStyle ?? 'gable') === roofKind);
      if (!candidates.length) continue;
      const geo = roofKind === 'hip' ? this.hipRoofGeo :
        roofKind === 'terrace' ? this.boxGeo : this.gableRoofGeo;
      const material = roofKind === 'terrace' ? this.mats.stuccoWall : this.mats.terracottaRoof;
      const roofInst = new THREE.InstancedMesh(geo,material,candidates.length);
      roofInst.castShadow = true;
      for (let i=0;i<candidates.length;i++) {
        const b = candidates[i];
        const pitch = b.architecture?.character === 'historic' ? 0.19 : 0.22;
        dummy.position.set(b.x, b.y + b.height - 0.78, b.z);
        dummy.rotation.set(0,b.yaw,0);
        if (roofKind === 'terrace') dummy.scale.set(b.width*1.03,0.32,b.depth*1.03);
        else dummy.scale.set(b.width*1.04,Math.max(2.2,b.width*pitch),b.depth*1.06);
        dummy.updateMatrix();
        roofInst.setMatrixAt(i,dummy.matrix);
        if (roofKind !== 'terrace') roofInst.setColorAt(i,ROOF_PALETTE[(b.architecture?.roofColor ?? 0)%ROOF_PALETTE.length]);
      }
      roofInst.instanceMatrix.needsUpdate = true;
      if (roofInst.instanceColor) roofInst.instanceColor.needsUpdate = true;
      roofInst.computeBoundingSphere();
      popGroup.add(roofInst);
    }

    // Cross-gabled townhouses gain a second perpendicular pitched volume.
    // This is geometry, not merely a painted accent along the roof ridge.
    const crossGables=terracottaRoofs.filter(b=>b.architecture?.roofStyle==='cross-gable');
    if (crossGables.length) {
      const crossInst=new THREE.InstancedMesh(this.gableRoofGeo,this.mats.terracottaRoof,crossGables.length);
      crossInst.castShadow=true;
      crossGables.forEach((b,i)=>{
        dummy.position.set(b.x,b.y+b.height-0.68,b.z);
        dummy.rotation.set(0,b.yaw+Math.PI*0.5,0);
        dummy.scale.set(b.depth*0.72,Math.max(2.15,b.width*0.18),b.width*0.65);
        dummy.updateMatrix();crossInst.setMatrixAt(i,dummy.matrix);
        crossInst.setColorAt(i,ROOF_PALETTE[(b.architecture?.roofColor??0)%ROOF_PALETTE.length]);
      });
      crossInst.instanceMatrix.needsUpdate=true;
      if (crossInst.instanceColor) crossInst.instanceColor.needsUpdate=true;
      crossInst.computeBoundingSphere();popGroup.add(crossInst);
    }

    // Facades: window reveals, masonry trim, timber shutters, doors, arched
    // entries, individual wrought-iron balconies, café awnings, roof parapets.
    // All components are batched per chunk, never one object per house.
    if (this.quality !== 'low') {
      const windows: THREE.Matrix4[] = [];
      const litWindows: THREE.Matrix4[] = [];
      const windowRecesses: THREE.Matrix4[] = [];
      const doors: THREE.Matrix4[] = [];
      const balconySlabs: THREE.Matrix4[] = [];
      const balconyRails: THREE.Matrix4[] = [];
      const awnings: THREE.Matrix4[] = [];
      const cornices: THREE.Matrix4[] = [];
      const shutters: {matrix: THREE.Matrix4, colour: number}[] = [];
      const frames: THREE.Matrix4[] = [];
      const windowSills: THREE.Matrix4[] = [];
      const roofServices: THREE.Matrix4[] = [];
      const porchPosts: THREE.Matrix4[] = [];
      const doorFrames: THREE.Matrix4[] = [];
      const arches: THREE.Matrix4[] = [];
      const addBox = (dest: THREE.Matrix4[], b: PlacedBuilding,
        lx: number, ly: number, lz: number, w: number, h: number, d: number) => {
        const cs = Math.cos(b.yaw), sn = Math.sin(b.yaw);
        dummy.position.set(b.x + lx * cs + lz * sn, b.y + ly, b.z - lx * sn + lz * cs);
        dummy.rotation.set(0, b.yaw, 0);
        dummy.scale.set(w, h, d);
        dummy.updateMatrix(); dest.push(dummy.matrix.clone());
      };
      const addArch = (b: PlacedBuilding,lx:number,ly:number,lz:number,size:number) => {
        const cs=Math.cos(b.yaw),sn=Math.sin(b.yaw);
        dummy.position.set(b.x+lx*cs+lz*sn,b.y+ly,b.z-lx*sn+lz*cs);
        dummy.rotation.set(0,b.yaw,0);
        dummy.scale.set(size,size,1);
        dummy.updateMatrix();arches.push(dummy.matrix.clone());
      };
      for (const b of pop.buildings) {
        if (b.archetype === 'lighthouse' || b.archetype === 'warehouse') continue;
        const a = b.architecture;
        const shop = describeStorefront(b);
        const front = b.depth * 0.5 + 0.075;
        const insetFront = isInHeritageBenchmark(b.x,b.z,5) ? front - 0.40 : front;
        const bays = a?.windowBays ?? Math.max(2,Math.floor(b.width/4));
        const floorHeight = a?.floorHeight ?? 3.35;
        const levels = Math.min(this.quality === 'high' ? 6 : 4, a?.floors ?? 3);
        const baySpacing = b.width * 0.83 / bays;
        const windowWidth = Math.min(baySpacing * 0.64, a?.windowWidth ?? 1.45);
        const windowHeight = a?.windowHeight ?? 1.7;
        const doorOffset = a?.doorOffset ?? 0;
        for (let level=0;level<levels;level++) {
          const levelY = floorHeight * level + 1.80;
          for (let bay=0;bay<bays;bay++) {
            const lx = ((bay+0.5)/bays-0.5)*b.width*0.83;
            // Ground-floor bays become real door or shop entrances, not windows
            // pasted through a wooden door.
            if (level === 0 && Math.abs(lx-doorOffset) < baySpacing*0.45) continue;
            const lit = (b.colorIndex*13+level*7+bay*3)%11===0;
            addBox(windowRecesses,b,lx,levelY,insetFront+0.01,windowWidth+0.24,windowHeight+0.23,0.07);
            addBox(frames,b,lx,levelY,insetFront+0.045,windowWidth+0.16,windowHeight+0.14,0.09);
            addBox(lit ? litWindows : windows,b,lx,levelY,insetFront+0.099,windowWidth,windowHeight,0.06);
            addBox(windowSills,b,lx,levelY-windowHeight*0.5-0.13,front+0.19,windowWidth+0.35,0.14,0.25);
            // Shutters are essential to the Mediterranean streetscape and
            // remain visible at the default medium graphics tier.
            {
              for (const sign of [-1,1]) {
                const shadow = shutters;
                const lxShutter=lx+sign*(windowWidth*0.5+0.20);
                const cs=Math.cos(b.yaw),sn=Math.sin(b.yaw);
                dummy.position.set(b.x+lxShutter*cs+(front+0.15)*sn,b.y+levelY,b.z-lxShutter*sn+(front+0.15)*cs);
                dummy.rotation.set(0,b.yaw,0);
                dummy.scale.set(0.26,windowHeight+0.05,0.09);
                dummy.updateMatrix();
                shadow.push({matrix:dummy.matrix.clone(),colour:a?.shutterColor ?? 0});
              }
              // Shaded rear windows are useful when approaching a house from a side street.
              if (this.quality === 'high' && (bay+level)%3===0)
                addBox(windows,b,lx,levelY,-front,windowWidth,windowHeight,0.07);
            }
          }
        }
        addBox(doorFrames,b,doorOffset,1.39,insetFront+0.05,2.20,2.84,0.17);
        addBox(doors,b,doorOffset,1.33,insetFront+0.18,1.94,2.62,0.13);
        {
          addBox(cornices,b,0,b.height-0.50,0,b.width*1.045,0.20,b.depth*1.045);
          const balconyLevels=Math.min(Math.max(0,levels-1),a?.balconyFloors ?? 1);
          const balconyX = (( (a?.balconyBay ?? 0)+0.5 )/bays-0.5)*b.width*0.83;
          for(let level=1;level<=balconyLevels;level++) {
            const y=level*floorHeight+0.20;
            addBox(balconySlabs,b,balconyX,y,front+0.26,Math.min(3.1,baySpacing*0.92),0.21,0.49);
            addBox(balconyRails,b,balconyX,y+0.62,front+0.49,Math.min(3.1,baySpacing*0.92),0.93,0.09);
          }
          if (!shop && a?.hasAwning) addBox(awnings,b,doorOffset,3.02,front+0.28,Math.min(4.8,baySpacing*1.6),0.15,0.55);
          if (!shop && a?.hasArches) {
            addArch(b,doorOffset,2.32,front+0.255,1.05);
            for (const side of [-1,1]) addBox(porchPosts,b,doorOffset+side*1.04,1.2,front+0.25,0.17,2.4,0.18);
          } else if (a?.character==='villa' || a?.character==='resort') {
            addBox(awnings,b,doorOffset,3.04,front+0.26,Math.min(4.8,b.width*0.5),0.17,0.47);
          }
          if (this.quality==='high' && a?.hasChimney && a.roofStyle!=='terrace') {
            addBox(roofServices,b,b.width*0.26,b.height+0.85,-b.depth*0.18,0.86,1.65,0.84);
          }
          if (a?.roofStyle==='terrace') {
            // Shallow parapets form the characteristic flat-roof profile.
            for (const side of [-1,1]) {
              addBox(cornices,b,side*b.width*0.47,b.height-0.06,0,0.42,0.8,b.depth*0.96);
              addBox(cornices,b,0,b.height-0.06,side*b.depth*0.47,b.width*0.96,0.8,0.42);
            }
          }
        }
      }
      const addDetail = (matrices: THREE.Matrix4[], mat: THREE.Material) => {
        if (!matrices.length) return;
        const inst=new THREE.InstancedMesh(this.boxGeo,mat,matrices.length);
        matrices.forEach((matrix,index)=>inst.setMatrixAt(index,matrix));
        inst.instanceMatrix.needsUpdate=true;
        inst.computeBoundingSphere();
        popGroup.add(inst);
      };
      addDetail(windowRecesses,this.railingMat);
      addDetail(windows,this.windowMat);
      addDetail(litWindows,this.warmWindowMat);
      addDetail(doors,this.doorwayMat);
      addDetail(balconySlabs,this.balconyMat);
      addDetail(balconyRails,this.railingMat);
      addDetail(awnings,this.awningMat);
      addDetail(cornices,this.balconyMat);
      addDetail(frames,this.frameMat);
      addDetail(windowSills,this.frameMat);
      addDetail(doorFrames,this.frameMat);
      addDetail(roofServices,this.roofServiceMat);
      addDetail(porchPosts,this.balconyMat);
      if (shutters.length) {
        const inst = new THREE.InstancedMesh(this.boxGeo,this.shutterMat,shutters.length);
        shutters.forEach((shutter,index)=>{
          inst.setMatrixAt(index,shutter.matrix);
          inst.setColorAt(index,SHUTTER_PALETTE[shutter.colour%SHUTTER_PALETTE.length]);
        });
        inst.instanceMatrix.needsUpdate=true;
        if (inst.instanceColor) inst.instanceColor.needsUpdate=true;
        inst.computeBoundingSphere();popGroup.add(inst);
      }
      if (arches.length) {
        const inst=new THREE.InstancedMesh(this.archGeo,this.frameMat,arches.length);
        arches.forEach((matrix,index)=>inst.setMatrixAt(index,matrix));
        inst.instanceMatrix.needsUpdate=true;
        inst.computeBoundingSphere();popGroup.add(inst);
      }
    }

    const tiles = new Map<string, FrontageTile>();
    for (const building of pop.buildings) {
      if (!building.architecture) continue;
      const ix = Math.floor(building.x / 160);
      const iz = Math.floor(building.z / 160);
      const key = `${ix},${iz}`;
      let tile = tiles.get(key);
      if (!tile) {
        tile = { x: (ix + 0.5) * 160, z: (iz + 0.5) * 160, buildings: [] };
        tiles.set(key, tile);
      }
      tile.buildings.push(building);
    }
    ch.frontageTiles = [...tiles.values()];

    // v11 artistic benchmark: physically modelled masonry, iron balcony rails,
    // shutter louvers and ceramic ridges. No extra colliders or altered parcels.
    // The implementation is built only for the 300m historic sample area;
    // every mesh shares the immutable class-level detail assets.
    if (this.quality !== 'low' && pop.buildings.some(b => isInHeritageBenchmark(b.x,b.z,5))) {
      const detailed = buildHeritageBuildingDetails(pop.buildings, this.heritageDetailAssets, this.quality);
      if (detailed.stats.instances > 0) popGroup.add(detailed.group);
    }

    // Trees (Palms & Rainforest)
    const treeLimit = Math.floor(pop.trees.length * cfg.treeFraction);
    const palms = pop.trees.slice(0, treeLimit).filter((t) => t.kind === 'palm');
    const pines = pop.trees.slice(0, treeLimit).filter((t) => t.kind === 'rainforest');
    const cTmp = new THREE.Color();

    if (palms.length > 0) {
      const pTrunk = new THREE.InstancedMesh(this.palmTrunkGeo, this.mats.palmTrunk, palms.length);
      const pCrown = new THREE.InstancedMesh(this.palmCrownGeo, this.mats.palmFrond, palms.length);
      for (let i = 0; i < palms.length; i++) {
        const t = palms[i];
        const h = 8.5 * t.scale;
        dummy.position.set(t.x, t.y + h * 0.5 - 0.3, t.z);
        dummy.rotation.set((t.tint - 0.5) * 0.14, t.yaw, (t.tint - 0.5) * 0.1);
        dummy.scale.set(t.scale, h, t.scale);
        dummy.updateMatrix();
        pTrunk.setMatrixAt(i, dummy.matrix);

        dummy.position.set(t.x, t.y + h - 0.2, t.z);
        dummy.rotation.set(0, t.yaw, 0);
        dummy.scale.set(t.scale * 1.15, t.scale * 0.9, t.scale * 1.15);
        dummy.updateMatrix();
        pCrown.setMatrixAt(i, dummy.matrix);
        cTmp.setHSL(0.28 + t.tint * 0.05, 0.58, 0.36 + t.tint * 0.1);
        pCrown.setColorAt(i, cTmp);
      }
      pTrunk.instanceMatrix.needsUpdate = true;
      pCrown.instanceMatrix.needsUpdate = true;
      if (pCrown.instanceColor) pCrown.instanceColor.needsUpdate = true;
      pTrunk.computeBoundingSphere();
      pCrown.computeBoundingSphere();
      pTrunk.castShadow = pCrown.castShadow = true;
      pCrown.receiveShadow = true;
      popGroup.add(pTrunk, pCrown);
    }

    if (pines.length > 0) {
      const rTrunk = new THREE.InstancedMesh(this.pineTrunkGeo, this.mats.rainforestTrunk, pines.length);
      const rCrown = new THREE.InstancedMesh(this.pineCrownGeo, this.mats.rainforestCrown, pines.length);
      const rLowerCrown = this.quality === 'high'
        ? new THREE.InstancedMesh(this.pineCrownGeo, this.mats.rainforestCrown, pines.length) : null;
      for (let i = 0; i < pines.length; i++) {
        const t = pines[i];
        const h = 7.0 * t.scale;
        dummy.position.set(t.x, t.y + h * 0.5 - 0.3, t.z);
        dummy.rotation.set(0, t.yaw, 0);
        dummy.scale.set(t.scale, h, t.scale);
        dummy.updateMatrix();
        rTrunk.setMatrixAt(i, dummy.matrix);

        dummy.position.set(t.x, t.y + h + 1.1 * t.scale, t.z);
        dummy.rotation.set(t.tint * 0.4, t.yaw, 0);
        dummy.scale.set(t.scale * 1.1, t.scale * 1.25, t.scale * 1.1);
        dummy.updateMatrix();
        rCrown.setMatrixAt(i, dummy.matrix);
        cTmp.setHSL(0.32 + t.tint * 0.06, 0.52, 0.22 + t.tint * 0.11);
        rCrown.setColorAt(i, cTmp);
        if (rLowerCrown) {
          dummy.position.set(t.x + t.scale * 0.4, t.y + h * 0.76, t.z);
          dummy.rotation.set(0, t.yaw * 0.61, t.tint * 0.3);
          dummy.scale.set(t.scale * 1.18, t.scale * 0.80, t.scale * 1.1);
          dummy.updateMatrix();
          rLowerCrown.setMatrixAt(i, dummy.matrix);
          rLowerCrown.setColorAt(i, cTmp.clone().multiplyScalar(0.84));
        }
      }
      if (rLowerCrown) {
        rLowerCrown.instanceMatrix.needsUpdate = true;
        if (rLowerCrown.instanceColor) rLowerCrown.instanceColor.needsUpdate = true;
        rLowerCrown.computeBoundingSphere();
        popGroup.add(rLowerCrown);
      }
      rTrunk.instanceMatrix.needsUpdate = true;
      rCrown.instanceMatrix.needsUpdate = true;
      if (rCrown.instanceColor) rCrown.instanceColor.needsUpdate = true;
      rTrunk.computeBoundingSphere();
      rCrown.computeBoundingSphere();
      rTrunk.castShadow = rCrown.castShadow = true;
      rCrown.receiveShadow = true;
      popGroup.add(rTrunk, rCrown);
    }

    // Coastal & Mountain Rocks
    if (pop.rocks.length > 0) {
      const rockInst = new THREE.InstancedMesh(this.rockGeo, this.mats.rock, pop.rocks.length);
      for (let i = 0; i < pop.rocks.length; i++) {
        const r = pop.rocks[i];
        dummy.position.set(r.x, r.y + r.scale * 0.35, r.z);
        dummy.rotation.set(r.yaw * 0.3, r.yaw, r.yaw * 0.2);
        dummy.scale.set(r.scale * 1.2, r.scale * 0.85, r.scale);
        dummy.updateMatrix();
        rockInst.setMatrixAt(i, dummy.matrix);
        const shade = 0.38 + (i % 5) * 0.05;
        cTmp.setRGB(shade, shade * 0.96, shade * 0.9);
        rockInst.setColorAt(i, cTmp);
      }
      rockInst.instanceMatrix.needsUpdate = true;
      if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
      rockInst.computeBoundingSphere();
      popGroup.add(rockInst);
    }

    ch.popGroup = popGroup;
    if(ch.cityHorizon)ch.cityHorizon.visible=false;
    this.group.add(popGroup);
  }

  private disposePopForChunk(ch: ChunkEntry): void {
    if (!ch.popGroup) return;
    for (const tile of ch.frontageTiles) this.disposeFrontageTile(tile);
    ch.frontageTiles = [];
    this.group.remove(ch.popGroup);
    ch.popGroup.traverse((obj) => {
      const inst = obj as THREE.InstancedMesh;
      if (inst.isInstancedMesh) {
        inst.dispose();
      }
    });
    ch.popGeos.forEach((g) => g.dispose());
    ch.popGeos = [];
    ch.popGroup = null;
    if(ch.cityHorizon)ch.cityHorizon.visible=true;
    ch.colliders = [];
  }

  private disposeFrontageTile(tile: FrontageTile): void {
    const detail = tile.detail;
    if (!detail) return;
    detail.group.removeFromParent();
    detail.group.traverse(object => {
      if (object instanceof THREE.InstancedMesh) object.dispose();
    });
    detail.geometries.forEach(geometry => geometry.dispose());
    tile.detail = undefined;
  }

  private updateStreetFrontages(x: number, z: number, canBuild: boolean): void {
    const radius = this.quality === 'low' ? 215 : this.quality === 'medium' ? 325 : 415;
    let next: { tile: FrontageTile; parent: THREE.Group; distance: number } | undefined;
    for (const chunk of this.chunks) {
      if (!chunk.popGroup) continue;
      for (const tile of chunk.frontageTiles) {
        const distance = Math.hypot(tile.x - x, tile.z - z);
        if (distance > radius + 88) this.disposeFrontageTile(tile);
        if (canBuild && !tile.detail && distance <= radius && (!next || distance < next.distance)) {
          next = { tile, parent: chunk.popGroup, distance };
        }
      }
    }
    if (next) {
      next.tile.detail = buildStreetFrontages(next.tile.buildings, this.streetFrontageAssets, getRoadNetwork(), this.quality);
      if (next.tile.detail.group.children.length) next.parent.add(next.tile.detail.group);
    }
  }

  /**
   * Streams terrain LOD upgrades and scenery population incrementally (budgeted per frame
   * to prevent browser hitches while driving).
   */
  private airportPopulationWorker: Worker | null = null;
  private airportPopulationJob: string | null = null;
  private airportPopulationUnavailable = false;

  private populationReady(chunk: ChunkEntry): boolean {
    if (chunk.population || this.popCache.has(chunk.key) || this.airportPopulationUnavailable ||
      Math.abs(chunk.centerX - AIRPORT_V27_ORIGIN.x) > 3100 ||
      Math.abs(chunk.centerZ - AIRPORT_V27_ORIGIN.z) > 2700 || typeof Worker === 'undefined') return true;
    try {
      if (!this.airportPopulationWorker) {
        const worker = new Worker(new URL('./airport-v27/population-worker.js', document.baseURI));
        this.airportPopulationWorker = worker;
        const fail = () => {
          this.airportPopulationUnavailable = true;
          this.airportPopulationJob = null;
          worker.terminate();
          this.airportPopulationWorker = null;
        };
        worker.onerror = fail;
        worker.onmessage = ({ data }: MessageEvent<{ key: string; population?: ChunkPopulation }>) => {
          if (data.key !== this.airportPopulationJob) return;
          this.airportPopulationJob = null;
          if (!data.population) { fail(); return; }
          const chunk = this.chunksByKey.get(data.key);
          if (chunk) chunk.population = data.population;
        };
      }
      if (!this.airportPopulationJob) {
        this.airportPopulationJob = chunk.key;
        this.airportPopulationWorker.postMessage({ key:chunk.key,cx:chunk.cx,cz:chunk.cz,size:CHUNK_SIZE });
      }
      return false;
    } catch {
      this.airportPopulationUnavailable = true;
      return true;
    }
  }

  private frameBudgetMs=7.5;
  /** Limits consecutive expensive build operations. An individual synchronous
   * build may exceed this target; heavy jobs must ultimately be subdivided. */
  setFrameBudgetMs(value:number):void {this.frameBudgetMs=Math.max(1,Math.min(32,value));}
  update(focusX: number, focusZ: number, budget = 2): void {
    const started=performance.now();
    const cfg = QUALITY_CONFIGS[this.quality];
    const pending: { ch: ChunkEntry; dist: number; desiredLod: LodTier; wantsPop: boolean }[] = [];

    for (let i = 0; i < this.chunks.length; i++) {
      const ch = this.chunks[i];
      if (!ch.hasLand) continue;

      const dist = Math.hypot(ch.centerX - focusX, ch.centerZ - focusZ);
      const desiredLod: LodTier =
        dist <= cfg.highRadius ? 'high' : dist <= cfg.medRadius ? 'med' : 'low';
      const wantsPop = dist <= cfg.popRadius;

      if (!wantsPop && ch.popGroup) {
        this.disposePopForChunk(ch);
      }
      if (ch.lod !== desiredLod || (wantsPop && !ch.popGroup)) {
        pending.push({ ch, dist, desiredLod, wantsPop });
      }
    }

    pending.sort((a, b) => a.dist - b.dist);

    let ops = 0;
    for (let i = 0; i < pending.length && ops < budget; i++) {
      if(budget<=2 && ops>0 && performance.now()-started>=this.frameBudgetMs)break;
      const p = pending[i];
      if (p.ch.lod !== p.desiredLod) {
        this.buildTerrainForChunk(p.ch, p.desiredLod);
        ops++;
      }
      if (p.wantsPop && !p.ch.popGroup && ops < budget && (budget>2 || ops===0 || performance.now()-started<this.frameBudgetMs) &&
        this.populationReady(p.ch)) {
        this.buildPopForChunk(p.ch);
        ops++;
      }
    }
    this.updateStreetFrontages(focusX, focusZ, budget > 2 || performance.now() - started < this.frameBudgetMs);
  }

  /**
   * Collects building colliders in chunks overlapping the car's immediate neighborhood.
   */
  getNearbyColliders(x: number, z: number, out: WorldCollider[]): void {
    out.length = 0;
    const cx = Math.floor(x / CHUNK_SIZE);
    const cz = Math.floor(z / CHUNK_SIZE);
    for (let zCell=cz-1;zCell<=cz+1;zCell++) {
      for (let xCell=cx-1;xCell<=cx+1;xCell++) {
        const chunk=this.chunksByKey.get(xCell+','+zCell);
        if (!chunk) continue;
        for (const col of chunk.colliders) {
          if (Math.abs(col.x-x)<75 && Math.abs(col.z-z)<75) out.push(col);
        }
      }
    }
  }

  getNearbyBusinesses(x: number, z: number, radius: number): StreetBusiness[] {
    const net = getRoadNetwork();
    const result: StreetBusiness[] = [];
    for (const chunk of this.chunks) {
      if (Math.abs(chunk.centerX - x) > CHUNK_SIZE * 0.5 + radius + 20 ||
          Math.abs(chunk.centerZ - z) > CHUNK_SIZE * 0.5 + radius + 20) continue;
      for (const tile of chunk.frontageTiles) {
        if (!tile.detail || Math.abs(tile.x - x) > radius + 100 || Math.abs(tile.z - z) > radius + 100) continue;
        for (const building of tile.buildings) {
          if (Math.abs(building.x - x) > radius + 20 || Math.abs(building.z - z) > radius + 20) continue;
          const business = describeStreetBusiness(building, net);
          if (business && Math.hypot(business.x - x, business.z - z) <= radius) result.push(business);
        }
      }
    }
    return result.sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z)).slice(0, 9);
  }

  getActiveChunkStats(): { loadedPopChunks: number; highLodChunks: number } {
    let loadedPopChunks = 0;
    let highLodChunks = 0;
    for (const ch of this.chunks) {
      if (ch.popGroup) loadedPopChunks++;
      if (ch.lod === 'high') highLodChunks++;
    }
    return { loadedPopChunks, highLodChunks };
  }

  dispose(): void {
    this.airportPopulationWorker?.terminate();
    this.airportPopulationWorker = null;
    for (const ch of this.chunks) {
      if (ch.terrainMesh) {
        this.group.remove(ch.terrainMesh);
        ch.terrainMesh.geometry.dispose();
        ch.terrainMesh = null;
      }
      this.disposePopForChunk(ch);
      if(ch.cityHorizon){
        this.group.remove(ch.cityHorizon);
        ch.cityHorizon.traverse(o=>{if((o as THREE.InstancedMesh).isInstancedMesh)(o as THREE.InstancedMesh).dispose()});
        ch.cityHorizon=null;
      }
    }
    this.horizonWall.dispose();this.horizonRoof.dispose();
    this.heritageDetailAssets.dispose();
    this.streetFrontageAssets.dispose();
    this.historicFacadeMat.dispose();
    this.boxGeo.dispose();
    this.roofGeo.dispose();
    this.gableRoofGeo.dispose();
    this.hipRoofGeo.dispose();
    this.archGeo.dispose();
    this.palmTrunkGeo.dispose();
    this.palmCrownGeo.dispose();
    this.pineTrunkGeo.dispose();
    this.pineCrownGeo.dispose();
    this.rockGeo.dispose();
    this.lighthouseShaftGeo.dispose();
    this.windowMat.dispose();
    this.doorwayMat.dispose();
    this.balconyMat.dispose();
    this.railingMat.dispose();
    this.awningMat.dispose();
    this.warmWindowMat.dispose();
    this.shutterMat.dispose();
    this.frameMat.dispose();
    this.roofServiceMat.dispose();
    this.popCache.clear();
  }
}
