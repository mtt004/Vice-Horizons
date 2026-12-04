import * as THREE from 'three';
import type { WalkPose } from './walking';
import type { PoliceKind } from './policeModels';

const THIGH = 0.45;
const SHIN = 0.45;
const HIP_HEIGHT = 0.957;
const ANKLE_HEIGHT = 0.10;

function contactShadowTexture(): THREE.DataTexture {
  const size = 32;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const radius = Math.hypot(2 * (x + 0.5) / size - 1, 2 * (y + 0.5) / size - 1);
      data[(y * size + x) * 4 + 3] = Math.round(112 * Math.max(0, 1 - radius ** 2) ** 2);
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function jacketGeometry(): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.158, -0.24);
  shape.quadraticCurveTo(-0.205, -0.07, -0.219, 0.115);
  shape.quadraticCurveTo(-0.235, 0.19, -0.151, 0.213);
  shape.lineTo(-0.073, 0.247);
  shape.lineTo(0.073, 0.247);
  shape.lineTo(0.151, 0.213);
  shape.quadraticCurveTo(0.235, 0.19, 0.219, 0.115);
  shape.quadraticCurveTo(0.205, -0.07, 0.158, -0.24);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 0.185, bevelEnabled: true, bevelThickness: 0.027, bevelSize: 0.024, bevelSegments: 2,
  });
  geometry.translate(0, 0, -0.0925);
  return geometry;
}

/** Shared articulated rig for the player and the uniformed response crew. */
export function createPersonModel(role: 'player' | 'civilian' | PoliceKind = 'player') {
  const civilian = role === 'civilian';
  const officer = role !== 'player' && !civilian;
  const response = role === 'response';
  const root = new THREE.Group();
  root.name = officer ? `Island police ${role} officer` : civilian ? 'Departing civilian driver' : 'Free-roam player';
  const skin = new THREE.MeshStandardMaterial({ color: 0xb18469, roughness: 0.81 });
  const hair = new THREE.MeshStandardMaterial({ color: 0x2e2520, roughness: 0.90 });
  const jacket = new THREE.MeshStandardMaterial({
    color: response ? 0x293237 : officer ? 0x293f58 : civilian ? 0x80664d : 0x555b45, roughness: 0.93,
  });
  const cloth = new THREE.MeshStandardMaterial({ color: officer ? 0x1d2837 : 0x24303c, roughness: 0.92 });
  const shirt = new THREE.MeshStandardMaterial({ color: officer ? 0xc2cbd0 : 0x9d9480, roughness: 0.91 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x292927, roughness: 0.81 });
  const accent = new THREE.MeshStandardMaterial({
    color: officer ? 0xc6aa6a : 0x77745d, roughness: 0.68, metalness: officer ? 0.24 : 0,
  });
  const shadowTexture = contactShadowTexture();
  const shadowMaterial = new THREE.MeshBasicMaterial({
    map: shadowTexture, transparent: true, depthWrite: false, opacity: 0.76, polygonOffset: true,
    polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  });
  const materials = [skin, hair, jacket, cloth, shirt, trim, accent, shadowMaterial];
  const geometries: THREE.BufferGeometry[] = [];
  const body = new THREE.Group();
  root.add(body);
  const upper = new THREE.Group();
  upper.position.y = HIP_HEIGHT;
  body.add(upper);
  function mesh(parent: THREE.Group, geo: THREE.BufferGeometry, mat: THREE.Material,
    x: number, y: number, z: number): THREE.Mesh {
    const object = new THREE.Mesh(geo, mat);
    object.position.set(x, y, z);
    object.castShadow = true;
    geometries.push(geo);
    parent.add(object);
    return object;
  }

  const shadow = mesh(root, new THREE.PlaneGeometry(0.77, 1.09), shadowMaterial, 0, 0.072, -0.04);
  shadow.name = 'ground contact shadow';
  shadow.rotation.x = -Math.PI / 2;
  shadow.castShadow = false;

  mesh(upper, jacketGeometry(), jacket, 0, 0.305, 0);
  mesh(upper, new THREE.CylinderGeometry(0.071, 0.081, 0.13, 12), skin, 0, 0.57, -0.019);
  const shirtPanel = mesh(upper, new THREE.BoxGeometry(0.076, 0.18, 0.015), shirt, 0, 0.44, -0.119);
  shirtPanel.castShadow = false;
  mesh(upper, new THREE.BoxGeometry(0.016, 0.30, 0.014), accent, 0, 0.23, -0.125).castShadow = false;
  const head = mesh(upper, new THREE.SphereGeometry(0.128, 18, 14), skin, 0, 0.691, -0.022);
  head.name = 'Person head';
  head.scale.set(0.78, 1.18, 0.93);
  mesh(upper, new THREE.SphereGeometry(0.024, 9, 7), skin, 0, 0.68, -0.142).scale.set(0.72, 1.22, 1);
  const hairline = mesh(upper, new THREE.SphereGeometry(0.12, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.58),
    officer ? cloth : hair, 0, 0.729, -0.012);
  hairline.scale.set(0.88, 0.95, 1.08);
  if (officer) {
    mesh(upper, new THREE.BoxGeometry(0.19, 0.022, 0.108), cloth, 0, 0.747, -0.132);
    mesh(upper, new THREE.BoxGeometry(0.043, 0.042, 0.013), accent, 0, 0.77, -0.141).castShadow = false;
    mesh(upper, new THREE.BoxGeometry(0.046, 0.057, 0.012), accent, -0.115, 0.435, -0.122).castShadow = false;
    if (response) {
      const vest = mesh(upper, new THREE.BoxGeometry(0.32, 0.27, 0.045), cloth, 0, 0.33, 0.124);
      vest.name = 'Response vest';
      mesh(upper, new THREE.BoxGeometry(0.18, 0.042, 0.013), shirt, 0, 0.38, 0.151).castShadow = false;
    }
  }
  mesh(body, new THREE.SphereGeometry(0.172, 12, 8), cloth, 0, HIP_HEIGHT + 0.023, 0)
    .scale.set(1, 0.59, 0.69);
  const belt = mesh(body, new THREE.BoxGeometry(0.34, 0.051, 0.229), trim, 0, HIP_HEIGHT + 0.084, 0);
  belt.castShadow = false;
  const legs: THREE.Group[] = [];
  const knees: THREE.Group[] = [];
  const ankles: THREE.Group[] = [];
  const arms: THREE.Group[] = [];
  const elbows: THREE.Group[] = [];
  const reaches = [0, 0];
  const lifts = [0, 0];
  for (const side of [-1, 1]) {
    mesh(upper, new THREE.SphereGeometry(0.024, 8, 6), skin, side * 0.102, 0.676, -0.023)
      .scale.set(0.65, 1.22, 0.74);
    const leg = new THREE.Group();
    leg.position.set(side * 0.105, HIP_HEIGHT, 0);
    body.add(leg);
    mesh(leg, new THREE.CapsuleGeometry(0.083, 0.31, 4, 12), cloth, 0, -0.226, 0).scale.z = 0.89;
    const knee = new THREE.Group();
    knee.position.y = -THIGH;
    leg.add(knee);
    mesh(knee, new THREE.CapsuleGeometry(0.063, 0.31, 4, 12), cloth, 0, -0.21, 0).scale.z = 0.91;
    const ankle = new THREE.Group();
    ankle.position.y = -SHIN;
    knee.add(ankle);
    const shoe = mesh(ankle, new THREE.CapsuleGeometry(0.061, 0.139, 4, 12), trim, 0, -0.04, -0.041);
    shoe.name = 'shoe';
    shoe.rotation.x = Math.PI / 2;
    shoe.scale.z = 0.80;
    const arm = new THREE.Group();
    arm.position.set(side * 0.226, 0.475, 0);
    arm.rotation.z = side * 0.11;
    upper.add(arm);
    mesh(arm, new THREE.CapsuleGeometry(0.065, 0.23, 4, 10), jacket, 0, -0.113, 0);
    const elbow = new THREE.Group();
    elbow.position.y = -0.266;
    arm.add(elbow);
    mesh(elbow, new THREE.CapsuleGeometry(0.045, 0.175, 4, 10), jacket, 0, -0.099, 0);
    mesh(elbow, new THREE.SphereGeometry(0.046, 10, 7), skin, 0, -0.242, -0.006)
      .scale.set(0.87, 1.45, 0.72);
    mesh(upper, new THREE.BoxGeometry(0.081, 0.025, 0.01), accent, side * 0.15, 0.48, 0.123).castShadow = false;
    arms.push(arm);
    elbows.push(elbow);
    legs.push(leg);
    knees.push(knee);
    ankles.push(ankle);
  }
  let cycle = 0;
  let blend = 0;
  let running = 0;

  return {
    root,
    updateDescent(inflate: number, turn: number) {
      root.rotation.set(-.58 * (1-inflate), Math.PI, -.15*turn);
      body.position.y = 0;
      upper.rotation.set(-.14, 0, 0);
      for (let i=0;i<2;i++) {
        const side = i === 0 ? -1 : 1;
        legs[i].rotation.x = -.16-.25*inflate;
        knees[i].rotation.x = .38+.18*inflate;
        arms[i].rotation.set(-1.2-1.25*inflate+.22*turn*side, 0, side*(.95-.62*inflate));
        elbows[i].rotation.x = -.55;
      }
    },
    updateAccess(pose: WalkPose, boarding: number, reach: number) {
      root.position.set(pose.x, pose.y, pose.z);
      root.rotation.y = pose.yaw;
      blend = running = 0;
      const crouch = Math.min(1, boarding * 1.72);
      body.position.y = -crouch * 0.45;
      upper.rotation.x = -0.72 * crouch;
      upper.rotation.y = -0.21 * reach;
      for (let i = 0; i < 2; i++) {
        legs[i].rotation.x = (i === 0 ? 1.28 : 1.06) * crouch;
        knees[i].rotation.x = -1.68 * crouch;
        ankles[i].rotation.x = -legs[i].rotation.x - knees[i].rotation.x;
        arms[i].rotation.x = (i === 0 ? 0.77 : 0.29) * reach;
        elbows[i].rotation.x = (i === 0 ? 0.45 : 0.22) + crouch * 0.33;
      }
    },
    update(pose: WalkPose, distance: number, dt = 0) {
      root.position.set(pose.x, pose.y, pose.z);
      root.rotation.y = pose.yaw;
      const moving = distance > 0.0001;
      const speed = moving ? Math.min(pose.speed, distance / Math.max(0.001, Math.min(dt, 0.05))) : 0;
      const responseRate = dt ? 1 - Math.exp(-Math.min(dt, 0.05) * 19) : 1;
      blend += (Math.min(1, speed / 1.5) - blend) * responseRate;
      running += (Math.max(0, Math.min(1, (speed - 2.25) / 2.9)) - running) * responseRate;
      const cycleLength = 1.26 + running * 0.80;
      const stance = 0.63 - running * 0.15;
      cycle = (cycle + distance / cycleLength) % 1;
      upper.rotation.x = -(0.038 + 0.15 * running) * blend;
      upper.rotation.y = blend * Math.sin(cycle * Math.PI * 2) * 0.115;
      const maxReach = THIGH + SHIN - 0.002;
      let hipHeight = HIP_HEIGHT
        + blend * (0.031 * (0.5 - 0.5 * Math.cos(cycle * Math.PI * 4)) - 0.047 * running);
      for (let i = 0; i < 2; i++) {
        const phase = (cycle + i * 0.5) % 1;
        const t = Math.max(0, (phase - stance) / (1 - stance));
        const smooth = t * t * (3 - 2 * t);
        // While planted the ankle moves backward relative to the hip at exactly the ground speed.
        reaches[i] = blend * cycleLength * (phase <= stance ? stance * 0.5 - phase
          : stance * (smooth - 0.5) - (1 - stance) * t * (1 - t) * (1 - 2 * t));
        lifts[i] = blend * (0.135 + running * 0.15) * Math.sin(Math.PI * t) ** 2;
        // Lower the hips on long strides so neither leg needs to stretch or lift a planted shoe.
        hipHeight = Math.min(hipHeight, ANKLE_HEIGHT + lifts[i] + Math.sqrt(maxReach ** 2 - reaches[i] ** 2));
      }
      body.position.y = hipHeight - HIP_HEIGHT;
      for (let i = 0; i < 2; i++) {
        const forward = reaches[i];
        const drop = hipHeight - ANKLE_HEIGHT - lifts[i];
        const reach = Math.hypot(drop, forward);
        const hip = Math.atan2(forward, drop)
          + Math.acos((THIGH ** 2 + reach ** 2 - SHIN ** 2) / (2 * THIGH * reach));
        const knee = Math.acos((reach ** 2 - THIGH ** 2 - SHIN ** 2) / (2 * THIGH * SHIN));
        legs[i].rotation.x = hip;
        knees[i].rotation.x = -knee;
        ankles[i].rotation.x = knee - hip + 0.24 * lifts[i];
        const swing = Math.cos((cycle + i * 0.5) * Math.PI * 2);
        arms[i].rotation.x = -blend * swing * (0.34 + running * 0.38);
        elbows[i].rotation.x = 0.13 + blend * (0.23 + 0.78 * running - swing * 0.16);
      }
    },
    dispose() {
      geometries.forEach(geometry => geometry.dispose());
      materials.forEach(material => material.dispose());
      shadowTexture.dispose();
    },
  };
}
