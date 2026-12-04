import * as THREE from 'three';
import { getRoadCorridorProfile, getRoadSurfaceClass, hasPavedSidewalk } from './roadCorridor';
import { getJunctionTrimDistance } from './junctionBuilder';
import { TrafficRules } from './trafficRules';
import { streetCrosswalks } from './crosswalks';
import type { RoadNetworkData } from './roadNetwork';
import { getTerrainHeight } from './terrain';
import { getCityDistrictAt } from './worldData';

/** Static low-draw-call road markings, signs and streetlights shared by every graphics preset. */
export function buildRoadsideProps(net: RoadNetworkData): {
  group: THREE.Group; geometries: THREE.BufferGeometry[]; materials: THREE.Material[];
} {
  const group = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const white = new THREE.MeshStandardMaterial({ color: 0xd9d7ca, roughness: 0.92, side: THREE.DoubleSide, depthWrite: false });
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x677383, roughness: 0.75 });
  const signMat = new THREE.MeshStandardMaterial({ color: 0xece7d8, roughness: 0.65, side: THREE.DoubleSide });
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xe8deb7, emissive: 0xa7a17a, emissiveIntensity: 0.18 });
  lampMat.name = 'city-streetlamp-emissive';
  const sidewalkMat = new THREE.MeshStandardMaterial({ color: 0xaaa69b, roughness: 0.96, side: THREE.DoubleSide });
  const mediterraneanPaving = new THREE.MeshStandardMaterial({color:0xd0bea1,roughness:0.94,side:THREE.DoubleSide});
  const heritageIron = new THREE.MeshStandardMaterial({color:0x302c2b,roughness:0.71,metalness:0.26});
  const repairMat = new THREE.MeshStandardMaterial({ color: 0x202a32, roughness: 0.98, side: THREE.DoubleSide, depthWrite: false, transparent: true, opacity: 0.53 });
  const barrierMat = new THREE.MeshStandardMaterial({ color: 0xaeb5b8, metalness: 0.48, roughness: 0.55, side: THREE.DoubleSide });
  materials.push(white, poleMat, signMat, lampMat, sidewalkMat, mediterraneanPaving, heritageIron, repairMat, barrierMat);

  type Strip = { p: number[]; idx: number[] };
  const whiteStrips: Strip = { p: [], idx: [] };
  const pavementStrips: Strip = { p: [], idx: [] };
  const mediterraneanPavements: Strip = {p:[],idx:[]};
  const patchStrips: Strip = { p: [], idx: [] };
  const railStrips: Strip = { p: [], idx: [] };
  const rules = new TrafficRules(net);
  function appendLine(strip: Strip, ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number) {
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 0.1) return;
    const rx = -dz / len * w * 0.5;
    const rz = dx / len * w * 0.5;
    const base = strip.p.length / 3;
    strip.p.push(ax - rx, ay, az - rz, ax + rx, ay, az + rz,
      bx - rx, by, bz - rz, bx + rx, by, bz + rz);
    strip.idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }
  const signs: THREE.Matrix4[] = [];
  const lampPosts: THREE.Matrix4[] = [];
  const lampHeads: THREE.Matrix4[] = [];
  const railPosts: THREE.Matrix4[] = [];
  const heritagePosts: THREE.Matrix4[] = [];
  const heritageHeads: THREE.Matrix4[] = [];
  const flowerPlanters: THREE.Matrix4[] = [];
  const planterShrubs: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();
  const addMatrix = (dest: THREE.Matrix4[], x: number, y: number, z: number,
    w: number, h: number, depth: number, yaw = 0) => {
    dummy.position.set(x, y, z); dummy.rotation.set(0, yaw, 0); dummy.scale.set(w, h, depth);
    dummy.updateMatrix(); dest.push(dummy.matrix.clone());
  };
  for (const edge of net.edges) {
    if (edge.def.porto || edge.def.airportPavement) continue;
    const profile = getRoadCorridorProfile(edge.def);
    const markingStart = getJunctionTrimDistance(net, edge.def.from, edge) + 0.25;
    const markingEnd = edge.totalLength - getJunctionTrimDistance(net, edge.def.to, edge) - 0.25;
    const paved = getRoadSurfaceClass(edge.def) === 'asphalt';
    for (let s = markingStart; s < markingEnd - 0.25; s += 8) {
      const a = net.sampleAt(edge, s);
      const b = net.sampleAt(edge, Math.min(markingEnd, s + 8));
      if (!paved && !a.isBridge && !b.isBridge) continue;
      const lift = a.isBridge || b.isBridge ? 0.085 : 0.070;
      const mark = (offset: number, width: number, dashed = false) => {
        const end = dashed ? net.sampleAt(edge, Math.min(markingEnd, s + 4)) : b;
        appendLine(whiteStrips, a.x + a.rx * offset, a.y + lift, a.z + a.rz * offset,
          end.x + end.rx * offset, end.y + lift, end.z + end.rz * offset, width);
      };
      if (edge.def.width >= 5.5) {
        const edgeMark = edge.def.width * 0.5 - 0.30;
        mark(-edgeMark, 0.11);
        mark(edgeMark, 0.11);
      }
      if (profile.lanes === 4) {
        mark(-0.13, 0.105);
        mark(0.13, 0.105);
        mark(-edge.def.width * 0.25, 0.12, true);
        mark(edge.def.width * 0.25, 0.12, true);
      } else if (profile.lanes === 2 && edge.def.width >= 6.0) {
        mark(0, 0.12, edge.def.class !== 'mountain');
      }
    }
    // Surface detail uses the same exact sampled road positions and grades as the driving mesh.
    // Sidewalks are only built where a corridor already reserves pedestrian space.
    if (hasPavedSidewalk(edge.def)) {
      for (let distance=2;distance<edge.totalLength-3;distance+=14) {
        const a=net.sampleAt(edge,distance), b=net.sampleAt(edge,Math.min(distance+14,edge.totalLength-3));
        const district = getCityDistrictAt(a.x,a.z)?.id;
        const isMediterranean = district==='ciudad-vieja'||district==='downtown'||district==='eastern-city'||district==='marina'||district==='las-brisas';
        if (a.isBridge || b.isBridge) continue;
        for (const side of [-1,1]) {
          const off=side*(edge.def.width*0.5 + profile.sidewalk*0.5 + 0.08);
          appendLine(isMediterranean?mediterraneanPavements:pavementStrips, a.x+a.rx*off,a.y+0.047,a.z+a.rz*off,
            b.x+b.rx*off,b.y+0.047,b.z+b.rz*off,profile.sidewalk);
        }
      }
    }
    if (edge.def.class === 'mountain') {
      for (let distance=8;distance<edge.totalLength-8;distance+=18) {
        const a=net.sampleAt(edge,distance),b=net.sampleAt(edge,Math.min(edge.totalLength-8,distance+18));
        if (a.isBridge || b.isBridge) continue;
        for(const side of [-1,1]) {
          const off=side*(edge.def.width*0.5+0.9);
          appendLine(railStrips,a.x+a.rx*off,a.y+0.95,a.z+a.rz*off,
            b.x+b.rx*off,b.y+0.95,b.z+b.rz*off,0.22);
          if (Math.floor(distance/18)%2===0) {
            addMatrix(railPosts,a.x+a.rx*off,a.y+0.57,a.z+a.rz*off,0.14,1.14,0.14);
          }
        }
      }
    }
    for (let distance=115;distance<edge.totalLength-50;distance+=173) {
      const a=net.sampleAt(edge,distance), b=net.sampleAt(edge,Math.min(edge.totalLength-35,distance+3.1));
      if (a.isBridge || b.isBridge) continue;
      const off = (Math.floor(distance/173)%2===0? -1:1)*edge.def.width*0.19;
      appendLine(patchStrips,a.x+a.rx*off,a.y+0.086,a.z+a.rz*off,
        b.x+b.rx*off,b.y+0.086,b.z+b.rz*off,1.15);
    }
    // Signal approach stop lines are in the correct traffic lane, ahead of the junction.
    if (rules.isSignalized(edge.def.from) || rules.isSignalized(edge.def.to)) {
      for(const dir of [-1,1] as const) {
        const id=dir===1?edge.def.to:edge.def.from;
        if(!rules.isSignalized(id)) continue;
        const at=dir===1?Math.max(8,edge.totalLength-24):Math.min(edge.totalLength-8,24);
        const p=net.sampleAt(edge,at);
        const left=dir*0.2, right=dir*(edge.def.width*0.5-0.55);
        appendLine(whiteStrips,p.x+p.rx*left,p.y+0.12,p.z+p.rz*left,
          p.x+p.rx*right,p.y+0.12,p.z+p.rz*right,0.55);
      }
    }
    const urban = edge.def.class === 'urban' || edge.def.class === 'arterial';
    const spacing = urban ? 100 : 220;
    for (let distance = 65; distance < edge.totalLength - 50; distance += spacing) {
      const sample = net.sampleAt(edge, distance);
      if (sample.isBridge) continue;
      const side = Math.floor(distance / spacing) % 2 ? 1 : -1;
      // Keep scenery *outside* the protected drivable envelope. Historic
      // pedestrian lights are shorter, iron-coloured and warmer in character.
      const off = edge.def.width * 0.5 + profile.protectedExtra + 0.65;
      const x = sample.x + sample.rx * side * off;
      const z = sample.z + sample.rz * side * off;
      if (net.junctions.some((j) => Math.hypot(x - j.x, z - j.z) < 38)) continue;
      const y = getTerrainHeight(x, z);
      const district=getCityDistrictAt(x,z)?.id;
      const heritage = urban && (district==='ciudad-vieja'||district==='downtown'||district==='eastern-city'||district==='marina'||district==='las-brisas');
      if (heritage) {
        addMatrix(heritagePosts,x,y+2.55,z,0.18,5.1,0.18);
        addMatrix(heritageHeads,x,y+5.12,z,0.65,0.45,0.65);
        if (Math.floor(distance/spacing)%3===0) {
          addMatrix(flowerPlanters,x+sample.rx*side*0.65,y+0.32,z+sample.rz*side*0.65,0.66,0.65,0.66);
          addMatrix(planterShrubs,x+sample.rx*side*0.65,y+1.02,z+sample.rz*side*0.65,0.82,0.78,0.82);
        }
      } else if (urban) {
        addMatrix(lampPosts, x, y + 4.5, z, 0.22, 9, 0.22);
        addMatrix(lampHeads, x, y + 8.9, z, 1.4, 0.18, 0.62);
      } else {
        addMatrix(signs, x, y + 1.5, z, 1.2, 2.6, 0.15, Math.atan2(sample.tx, sample.tz));
      }
    }
  }
  for (const crossing of streetCrosswalks(net)) {
    const edge = net.edges[crossing.edgeIndex];
    const before = net.sampleAt(edge, crossing.s - 1.15);
    const after = net.sampleAt(edge, crossing.s + 1.15);
    const stripes = Math.floor((crossing.halfWidth * 2 - 0.6) / 0.62);
    for (let i = 0; i < stripes; i++) {
      const side = (i - (stripes - 1) * 0.5) * 0.62;
      appendLine(whiteStrips, before.x + before.rx * side, before.y + 0.073, before.z + before.rz * side,
        after.x + after.rx * side, after.y + 0.073, after.z + after.rz * side, 0.34);
    }
  }
  for (const [data, material] of [
    [whiteStrips, white], [pavementStrips, sidewalkMat],
    [mediterraneanPavements,mediterraneanPaving],
    [patchStrips, repairMat], [railStrips, barrierMat],
  ] as const) {
    if (data.idx.length === 0) continue;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(data.p, 3));
    geo.setIndex(data.idx);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    geometries.push(geo);
    const mesh = new THREE.Mesh(geo, material);
    mesh.receiveShadow = true;
    mesh.renderOrder = 2;
    group.add(mesh);
  }
  const addInst = (matrices: THREE.Matrix4[], material: THREE.Material, geometry?: THREE.BufferGeometry) => {
    if (!matrices.length) { geometry?.dispose(); return; }
    const geo = geometry ?? new THREE.BoxGeometry(1, 1, 1);
    geometries.push(geo);
    const inst = new THREE.InstancedMesh(geo, material, matrices.length);
    matrices.forEach((matrix, i) => inst.setMatrixAt(i, matrix));
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    group.add(inst);
  };
  addInst(signs, signMat);
  addInst(lampPosts, poleMat);
  addInst(lampHeads, lampMat);
  addInst(railPosts, poleMat);
  addInst(heritagePosts,heritageIron);
  addInst(heritageHeads,lampMat);
  const planterClay=new THREE.MeshStandardMaterial({color:0xb46a52,roughness:0.89});
  const planterLeaf=new THREE.MeshStandardMaterial({color:0x577543,roughness:0.98});
  materials.push(planterClay,planterLeaf);
  addInst(flowerPlanters,planterClay,new THREE.CylinderGeometry(0.63,0.45,1,8));
  addInst(planterShrubs,planterLeaf,new THREE.IcosahedronGeometry(0.65,0));
  return { group, geometries, materials };
}
