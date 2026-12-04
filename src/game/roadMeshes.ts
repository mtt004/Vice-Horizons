import * as THREE from 'three';
import { clamp, lerp, sampleSpline2D } from './geoMath';
import type { MaterialLibrary } from './materials';
import { CIVIC_PLAZAS } from './urbanPlazas';
import { buildCityParks } from './urbanParks';
import { isPortoReplacementArea } from './portoPlacement';
import { buildPortFacilities } from './ports';
import { buildUrbanFootpaths } from './urbanFootpaths';
import { getTerrainHeight } from './terrain';
import { getRoadNetwork, type BuiltRoadEdge } from './roadNetwork';
import { getRoadSurfaceClass } from './roadCorridor';
import { makeJunctionGeometryData, getJunctionTrimDistance } from './junctionBuilder';
import { buildRoadsideProps } from './roadsideProps';
import {
  LAGUNA_WATER_Y,
  RESERVOIR_WATER_Y,
  getNaturalHeight,
  getSignedIslandDistance,
} from './terrainBase';
import {
  LAGUNA_ESMERALDA_POLYGON,
  RIVER_CENTERLINE,
  VALLE_VERDE_RESERVOIR_POLYGON,
  kmToWorld, SECONDARY_WATERWAYS, isReplacedCityDistrict,
} from './worldData';

export interface StaticWorldBuild {
  group: THREE.Group;
  dispose: () => void;
  setDaylightFactor: (daylight:number) => void;
}

function createPolygonWaterMesh(
  poly: readonly (readonly [number, number])[],
  waterY: number,
  mat: THREE.Material,
): THREE.Mesh {
  const shape = new THREE.Shape();
  shape.moveTo(poly[0][0], -poly[0][1]);
  for (let i = 1; i < poly.length; i++) {
    shape.lineTo(poly[i][0], -poly[i][1]);
  }
  shape.closePath();
  const geo = new THREE.ShapeGeometry(shape, 16);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = waterY;
  mesh.receiveShadow = true;
  return mesh;
}

export function buildStaticWorldFeatures(mats: MaterialLibrary): StaticWorldBuild {
  const group = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const extraMats: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    extraMats.push(m);
    return m;
  };

  // 1. Caribbean Ocean Plane with coastal turquoise shelf -> deep cobalt bathymetry vertex colors
  const oceanSize = 44000;
  const oceanSegs = 80;
  const oceanGeo = trackGeo(new THREE.PlaneGeometry(oceanSize, oceanSize, oceanSegs, oceanSegs));
  oceanGeo.rotateX(-Math.PI / 2);
  const posAttr = oceanGeo.attributes.position as THREE.BufferAttribute;
  const oceanColors = new Float32Array(posAttr.count * 3);
  const shallowCol = new THREE.Color(0x378f86);
  const midCol = new THREE.Color(0x246479);
  const deepCol = new THREE.Color(0x183f60);
  const tmpCol = new THREE.Color();

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const d = getSignedIslandDistance(x, z);
    if (d > -260) {
      const t = clamp((-d) / 260, 0, 1);
      tmpCol.copy(shallowCol).lerp(midCol, t);
    } else {
      const t = clamp((-d - 260) / 1400, 0, 1);
      tmpCol.copy(midCol).lerp(deepCol, t);
    }
    oceanColors[i * 3] = tmpCol.r;
    oceanColors[i * 3 + 1] = tmpCol.g;
    oceanColors[i * 3 + 2] = tmpCol.b;
  }
  oceanGeo.setAttribute('color', new THREE.BufferAttribute(oceanColors, 3));
  const oceanMesh = new THREE.Mesh(oceanGeo, mats.ocean);
  oceanMesh.position.y = 0;
  oceanMesh.receiveShadow = true;
  group.add(oceanMesh);

  // 2. Valle Verde Reservoir, Laguna Esmeralda & Río Valle Verde
  group.add(
    createPolygonWaterMesh(VALLE_VERDE_RESERVOIR_POLYGON, RESERVOIR_WATER_Y, mats.inlandWater),
  );
  group.add(
    createPolygonWaterMesh(LAGUNA_ESMERALDA_POLYGON, LAGUNA_WATER_Y, mats.inlandWater),
  );

  // River ribbon geometry
  const riverPts = sampleSpline2D(RIVER_CENTERLINE, 45);
  const rVerts: number[] = [];
  const rIdx: number[] = [];
  for (let i = 0; i < riverPts.length; i++) {
    const [rx, rz] = riverPts[i];
    const prev = riverPts[Math.max(0, i - 1)];
    const next = riverPts[Math.min(riverPts.length - 1, i + 1)];
    let tx = next[0] - prev[0];
    let tz = next[1] - prev[1];
    const len = Math.hypot(tx, tz) || 1;
    tx /= len;
    tz /= len;
    const nx = -tz;
    const nz = tx;
    const progress = clamp((rz + 3200) / 8400, 0, 1);
    const wy = lerp(RESERVOIR_WATER_Y - 3, 0.4, progress);
    const halfW = lerp(18, 34, progress);
    rVerts.push(rx - nx * halfW, wy, rz - nz * halfW);
    rVerts.push(rx + nx * halfW, wy, rz + nz * halfW);
    if (i < riverPts.length - 1) {
      const b = i * 2;
      rIdx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
    }
  }
  const riverGeo = trackGeo(new THREE.BufferGeometry());
  riverGeo.setAttribute('position', new THREE.Float32BufferAttribute(rVerts, 3));
  riverGeo.setIndex(rIdx);
  riverGeo.computeVertexNormals();
  const riverMesh = new THREE.Mesh(riverGeo, mats.inlandWater);
  group.add(riverMesh);

  // 3. Road Network Ribbons, Bridge Decks, Guardrails, Piers & Junction Pads
  const net = getRoadNetwork();

  function buildMergedRibbon(
    filterFn: (edge: BuiltRoadEdge, isBridge: boolean) => boolean,
    mat: THREE.Material,
    yLift: number,
    worldTextureScale?: number,
  ): void {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    let vOffset = 0;

    for (const edge of net.edges) {
      if (edge.def.porto || edge.def.airportPavement) continue;
      const halfW = edge.def.width * 0.5;
      const samples = edge.samples;
      const cutStart=getJunctionTrimDistance(net,edge.def.from,edge);
      const cutEnd=edge.totalLength-getJunctionTrimDistance(net,edge.def.to,edge);
      for (let i = 0; i < samples.length - 1; i++) {
        let a = samples[i];
        let b = samples[i + 1];
        if (b.s <= cutStart || a.s >= cutEnd) continue;
        if (a.s < cutStart) a=net.sampleAt(edge,cutStart);
        if (b.s > cutEnd) b=net.sampleAt(edge,cutEnd);
        if (b.s <= a.s + 0.0001) continue;
        const segBridge = a.isBridge || b.isBridge;
        if (!filterFn(edge, segBridge)) continue;

        const base = vOffset;
        positions.push(
          a.x - a.rx * halfW, a.y + yLift, a.z - a.rz * halfW,
          a.x + a.rx * halfW, a.y + yLift, a.z + a.rz * halfW,
          b.x - b.rx * halfW, b.y + yLift, b.z - b.rz * halfW,
          b.x + b.rx * halfW, b.y + yLift, b.z + b.rz * halfW,
        );
        normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0);
        const vA = a.s / 18;
        const vB = b.s / 18;
        if (worldTextureScale) {
          for (let vertex = positions.length - 12; vertex < positions.length; vertex += 3) {
            uvs.push(positions[vertex] / worldTextureScale, positions[vertex + 2] / worldTextureScale);
          }
        } else {
          uvs.push(0, vA, 1, vA, 0, vB, 1, vB);
        }
        // Upward (+Y) counter-clockwise winding: (a_left, a_right, b_left) and (a_right, b_right, b_left)
        indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
        vOffset += 4;
      }
    }

    if (positions.length === 0) return;
    const geo = trackGeo(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  buildMergedRibbon((edge,bridge)=>edge.def.class==='highway'&&!bridge,mats.roadHighway,0.04);
  buildMergedRibbon((edge,bridge)=>!bridge&&edge.def.class!=='highway'&&getRoadSurfaceClass(edge.def)==='asphalt',mats.roadArterial,0.04);
  buildMergedRibbon((edge,bridge)=>!bridge&&getRoadSurfaceClass(edge.def)==='stone',mats.roadStone,0.045,3.2);
  buildMergedRibbon((edge,bridge)=>!bridge&&getRoadSurfaceClass(edge.def)==='dirt',mats.roadDirt,0.045);
  buildMergedRibbon((_edge,bridge)=>bridge,mats.roadBridge,0.06);

  // Bridge concrete decks, side barriers & support piers
  const pierMatrices: THREE.Matrix4[] = [];
  const wallPos: number[] = [];
  const wallIdx: number[] = [];
  let wallBase = 0;

  const dummyMat = new THREE.Matrix4();
  const dummyPos = new THREE.Vector3();
  const dummyQuat = new THREE.Quaternion();
  const dummyScale = new THREE.Vector3();

  for (const edge of net.edges) {
    if (edge.def.porto || edge.def.airportPavement) continue;
    const halfW = edge.def.width * 0.5;
    let lastPierS = -100;
    for (let i = 0; i < edge.samples.length - 1; i++) {
      const a = edge.samples[i];
      const b = edge.samples[i + 1];
      if (!a.isBridge && !b.isBridge) continue;

      // Left & right low concrete parapets (0.95m tall) + deck underside
      for (const side of [-1, 1]) {
        const wOff = side * (halfW + 0.15);
        const ax = a.x + a.rx * wOff;
        const az = a.z + a.rz * wOff;
        const bx = b.x + b.rx * wOff;
        const bz = b.z + b.rz * wOff;
        const vBase = wallBase;
        wallPos.push(
          ax, a.y - 1.1, az,
          ax, a.y + 0.95, az,
          bx, b.y - 1.1, bz,
          bx, b.y + 0.95, bz,
        );
        wallIdx.push(vBase, vBase + 1, vBase + 2, vBase + 1, vBase + 3, vBase + 2);
        wallIdx.push(vBase, vBase + 2, vBase + 1, vBase + 1, vBase + 2, vBase + 3);
        wallBase += 4;
      }

      if (a.s - lastPierS >= 85) {
        lastPierS = a.s;
        const pierH = Math.max(8, a.y + 22);
        dummyPos.set(a.x, a.y - pierH * 0.5 - 0.5, a.z);
        dummyQuat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(a.tx, a.tz));
        dummyScale.set(edge.def.width * 0.72, pierH, 3.2);
        dummyMat.compose(dummyPos, dummyQuat, dummyScale);
        pierMatrices.push(dummyMat.clone());
      }
    }
  }

  if (wallPos.length > 0) {
    const wallGeo = trackGeo(new THREE.BufferGeometry());
    wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
    wallGeo.setIndex(wallIdx);
    wallGeo.computeVertexNormals();
    const wallMesh = new THREE.Mesh(wallGeo, mats.bridgeWall);
    wallMesh.castShadow = true;
    wallMesh.receiveShadow = true;
    group.add(wallMesh);
  }

  if (pierMatrices.length > 0) {
    const pierGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
    const pierInst = new THREE.InstancedMesh(pierGeo, mats.bridgePier, pierMatrices.length);
    for (let i = 0; i < pierMatrices.length; i++) {
      pierInst.setMatrixAt(i, pierMatrices[i]);
    }
    pierInst.instanceMatrix.needsUpdate = true;
    pierInst.computeBoundingSphere();
    group.add(pierInst);
  }

  // Road-shaped junction polygons derived from connecting approach widths and elevations.
  const junctionData = makeJunctionGeometryData(net);
  if (junctionData.indices.length > 0) {
    const junctionGeo = trackGeo(new THREE.BufferGeometry());
    junctionGeo.setAttribute('position', new THREE.Float32BufferAttribute(junctionData.positions, 3));
    const junctionUVs = [];
    for (let i = 0; i < junctionData.positions.length; i += 3) {
      junctionUVs.push(junctionData.positions[i] / 8, junctionData.positions[i + 2] / 8);
    }
    junctionGeo.setAttribute('uv', new THREE.Float32BufferAttribute(junctionUVs, 2));
    junctionGeo.setIndex(junctionData.indices);
    junctionGeo.computeVertexNormals();
    const junctionMesh = new THREE.Mesh(junctionGeo, mats.roadPad);
    junctionMesh.receiveShadow = true;
    group.add(junctionMesh);
  }

  // Repeated instanced furniture and painted lane/edge lines: one geometry source.
  const roadside = buildRoadsideProps(net);
  group.add(roadside.group);
  extraMats.push(...roadside.materials);
  geometries.push(...roadside.geometries);

  // v9: one map-driven set of independent harbour basins and protected
  // public parks replaces the previous four decorative cranes/five piers.
  const portScenery = buildPortFacilities();
  const parkScenery = buildCityParks();
  const walkways = buildUrbanFootpaths();
  group.add(portScenery.group, parkScenery.group, walkways.group);
  geometries.push(...portScenery.geometries, ...parkScenery.geometries, ...walkways.geometries);
  extraMats.push(...portScenery.materials, ...parkScenery.materials, ...walkways.materials);

  // Walkable Mediterranean piazza: a terrain-conforming stone surface,
  // a simple fountain and a connecting pedestrian path, all detached from the
  // drivable road mesh and protected from building/tree placement.
  const civicStone = trackMat(new THREE.MeshStandardMaterial({color:0xcdb79a,roughness:0.94,side:THREE.DoubleSide}));
  const fountainStone = trackMat(new THREE.MeshStandardMaterial({color:0xe6d8c0,roughness:0.88}));
  const fountainWater = trackMat(new THREE.MeshStandardMaterial({color:0x58ada6,roughness:0.25,metalness:0.05}));
  for (const plaza of CIVIC_PLAZAS) {
    if (isPortoReplacementArea(plaza.x, plaza.z, Math.hypot(plaza.width, plaza.depth) / 2) ||
      isReplacedCityDistrict(plaza.x, plaza.z)) continue;
    const sections=8,positions:number[]=[];
    const indices:number[]=[];
    for(let j=0;j<=sections;j++)for(let i=0;i<=sections;i++) {
      const x=plaza.x+((i/sections)-0.5)*plaza.width;
      const z=plaza.z+((j/sections)-0.5)*plaza.depth;
      positions.push(x,getTerrainHeight(x,z)+0.13,z);
    }
    for(let j=0;j<sections;j++)for(let i=0;i<sections;i++) {
      const a=j*(sections+1)+i, b=a+1, c=a+sections+1, d=c+1;
      indices.push(a,c,b,b,c,d);
    }
    const geo=trackGeo(new THREE.BufferGeometry());
    geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    group.add(new THREE.Mesh(geo,civicStone));
    const basinY=getTerrainHeight(plaza.x,plaza.z)+0.36;
    const basin=new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(4.2,4.6,0.72,20)),fountainStone);
    basin.position.set(plaza.x,basinY,plaza.z);
    const water=new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(3.6,3.6,0.08,20)),fountainWater);
    water.position.set(plaza.x,basinY+0.41,plaza.z);
    const feature=new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.4,0.8,2.7,12)),fountainStone);
    feature.position.set(plaza.x,basinY+1.4,plaza.z);
    group.add(basin,water,feature);
    const length=Math.hypot(plaza.pathEndX-plaza.x,plaza.pathEndZ-plaza.z);
    const segs=Math.max(4,Math.ceil(length/4));
    const pathVertices:number[]=[],pathIdx:number[]=[];
    const vx=(plaza.pathEndX-plaza.x)/length,vz=(plaza.pathEndZ-plaza.z)/length;
    for(let i=0;i<=segs;i++) {
      const t=i/segs;
      const px=plaza.x+(plaza.pathEndX-plaza.x)*t;
      const pz=plaza.z+(plaza.pathEndZ-plaza.z)*t;
      for(const side of [-1,1]) {
        const x=px-vz*side*2.1,z=pz+vx*side*2.1;
        pathVertices.push(x,getTerrainHeight(x,z)+0.13,z);
      }
      if(i<segs){const a=i*2;pathIdx.push(a,a+2,a+1,a+1,a+2,a+3);}
    }
    const pathGeo=trackGeo(new THREE.BufferGeometry());
    pathGeo.setAttribute('position',new THREE.Float32BufferAttribute(pathVertices,3));
    pathGeo.setIndex(pathIdx);pathGeo.computeVertexNormals();
    group.add(new THREE.Mesh(pathGeo,civicStone));
  }

  // Isla del Faro Beacon Glow
  const [faroX, faroZ] = kmToWorld(14.8, 1.5);
  const faroBaseY = Math.max(12, getNaturalHeight(faroX + 120, faroZ - 40));
  const beaconMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfef08a,
      emissive: 0xfacc15,
      emissiveIntensity: 2.2,
      roughness: 0.2,
    }),
  );
  const beaconOrb = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(3.2, 14, 14)), beaconMat);
  beaconOrb.position.set(faroX + 120, faroBaseY + 42, faroZ - 40);
  group.add(beaconOrb);

  const lampMaterial=roadside.materials.find(m=>m.name==='city-streetlamp-emissive') as THREE.MeshStandardMaterial | undefined;
  return {
    group,
    setDaylightFactor: (daylight:number) => {
      if(lampMaterial)lampMaterial.emissiveIntensity=.12+1.45*(1-THREE.MathUtils.clamp(daylight,0,1));
    },
    dispose: () => {
      group.traverse(o=>{if((o as THREE.InstancedMesh).isInstancedMesh)(o as THREE.InstancedMesh).dispose()});
      geometries.forEach((g) => g.dispose());
      extraMats.forEach((m) => m.dispose());
    },
  };
}
