import * as THREE from 'three';
import { createTrafficExterior, createTrafficWheelGeometry, TRAFFIC_VEHICLE_SPECS } from './trafficModels';

export type PoliceKind = 'patrol' | 'interceptor' | 'response';
export const POLICE_SPECS = {
  patrol: { width: 1.92, length: 4.72, height: 1.49, speed: 39, acceleration: 5.4 },
  interceptor: { width: 1.97, length: 4.54, height: 1.34, speed: 49, acceleration: 6.6 },
  response: { width: 2.11, length: 5.15, height: 2.16, speed: 36, acceleration: 4.3 },
} satisfies Record<PoliceKind, Record<string, number>>;

const liveries = {
  patrol: { paint: 0x253e53, panel: '#e5ebed', stripe: '#244f71', mark: 'PATROL 21' },
  interceptor: { paint: 0x23292e, panel: '#adbfc9', stripe: '#394652', mark: 'TRAFFIC 34' },
  response: { paint: 0xd4dde0, panel: '#e7edf0', stripe: '#28547a', mark: 'RESPONSE 56' },
} as const;

export function makePoliceModel(kind: PoliceKind) {
  const { width: w, length: l, height: h } = POLICE_SPECS[kind];
  const van = kind === 'response';
  const interceptor = kind === 'interceptor';
  const root = new THREE.Group();
  root.name = `Island police ${kind}`;
  const livery = liveries[kind];
  const paint = new THREE.MeshStandardMaterial({ color: livery.paint, roughness: 0.37, metalness: 0.20 });
  const graphite = new THREE.MeshStandardMaterial({ color: 0x242a30, roughness: 0.72 });
  const trim = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x40535e, roughness: 0.21, metalness: 0.25 });
  const lightbarLens = new THREE.MeshStandardMaterial({ color: 0x85939f, roughness: 0.27, metalness: 0.1 });
  const headlamps = new THREE.MeshStandardMaterial({ color: 0xe5eaf0, emissive: 0xc2deff, emissiveIntensity: 0.24 });
  const rearLamps = new THREE.MeshStandardMaterial({ color: 0xba2929, emissive: 0xea281c, emissiveIntensity: 0.32 });
  const red = new THREE.MeshStandardMaterial({ color: 0xb33937, emissive: 0xff192b, emissiveIntensity: 0.1 });
  const blue = new THREE.MeshStandardMaterial({ color: 0x3469ac, emissive: 0x1767ff, emissiveIntensity: 0.1 });

  const base = TRAFFIC_VEHICLE_SPECS[van ? 'van' : 'car'];
  const exterior = createTrafficExterior(van ? 'van' : interceptor ? 'interceptor' : 'car');
  for (const [part, geometry, material] of [
    ['painted shell', exterior.paint, paint], ['glazing', exterior.glass, glass], ['exterior trim', exterior.trim, trim],
  ] as const) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `${kind} ${part}`;
    mesh.scale.set(w / base.width, h / base.height, l / base.length);
    mesh.castShadow = part === 'painted shell';
    mesh.receiveShadow = true;
    root.add(mesh);
  }

  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  function box(parent: THREE.Object3D, width: number, height: number, length: number,
    x: number, y: number, z: number, material: THREE.Material, name = '') {
    const mesh = new THREE.Mesh(unitBox, material);
    mesh.name = name;
    mesh.scale.set(width, height, length);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  const markings=new THREE.MeshStandardMaterial({color:livery.panel,roughness:.54});
  let decal: THREE.CanvasTexture | undefined;
  if (typeof document!=='undefined') {
    const canvas=document.createElement('canvas');
    canvas.width=512;
    canvas.height=192;
    const ctx=canvas.getContext('2d')!;
    ctx.fillStyle=livery.panel;
    ctx.fillRect(0,0,512,192);
    ctx.fillStyle=livery.stripe;
    ctx.fillRect(0,146,512,36);
    ctx.textAlign='center';
    ctx.font='bold 27px sans-serif';
    ctx.fillText('ISLAND POLICE',256,52);
    ctx.font='bold 53px sans-serif';
    ctx.fillText(livery.mark,256,119);
    decal=new THREE.CanvasTexture(canvas);
    decal.colorSpace=THREE.SRGBColorSpace;
    markings.color.set(0xffffff);
    markings.map=decal;
  }
  const doors: THREE.Group[] = [];
  const wheels: THREE.Mesh[] = [];
  const wheelGeometry = createTrafficWheelGeometry();
  const radius = base.wheelRadius * h / base.height;
  const doorLength = l * (van ? 0.24 : interceptor ? 0.32 : 0.29);
  const doorY = h * (van ? 0.44 : 0.44);

  for (const side of [-1, 1]) {
    const hinge = new THREE.Group();
    hinge.name = side < 0 ? 'Police driver door' : 'Police passenger door';
    hinge.position.set(side * w * 0.488, doorY, l * (van ? -0.31 : -0.19));
    box(hinge, 0.047, h * 0.24, doorLength, 0, 0, doorLength * 0.5, paint);
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(doorLength * 0.94, h * 0.19), markings);
    panel.rotation.y = side * Math.PI / 2;
    panel.position.set(side * 0.032, 0, doorLength / 2);
    hinge.add(panel);
    box(hinge, 0.028, 0.025, 0.14, side * 0.037, h * 0.097, doorLength * 0.84, graphite);
    doors.push(hinge);
    root.add(hinge);

    box(root, van ? 0.21 : 0.18, 0.09, 0.18, side * w * 0.49, h * 0.66, -l * (van ? 0.22 : 0.13), graphite);
    box(root, w * (interceptor ? 0.23 : 0.19), h * (van ? 0.085 : 0.065), 0.025, side * w * 0.30,
      exterior.lampY * h / base.height, -l * 0.506, headlamps);
    box(root, w * (interceptor ? 0.24 : 0.15), h * (van ? 0.13 : 0.07), 0.025, side * w * 0.30,
      h * 0.43, l * 0.506, rearLamps);

    for (const axle of [base.frontAxle, base.rearAxle]) {
      const tire = new THREE.Mesh(wheelGeometry, trim);
      tire.name = 'Police wheel';
      tire.position.set(side * w * 0.43, radius, axle * l / base.length);
      tire.scale.set(van ? 0.24 : 0.235, radius * 2, radius * 2);
      root.add(tire);
      wheels.push(tire);
    }
  }

  if (van) {
    box(root, w * 0.73, 0.08, 0.45, 0, h * 0.983, l * 0.23, graphite, 'Response roof equipment');
    box(root, w * 0.65, 0.085, 0.21, 0, h * 0.19, l * 0.51, graphite, 'Response rear step');
  } else if (interceptor) {
    box(root, w * 0.69, 0.052, 0.22, 0, h * 0.21, -l * 0.485, graphite, 'Interceptor front splitter');
    box(root, w * 0.70, 0.06, 0.14, 0, h * 0.61, l * 0.41, graphite, 'Interceptor rear lip');
  } else {
    box(root, 0.025, 0.30, 0.025, w * 0.29, h * 0.675, l * 0.35, graphite, 'Patrol antenna');
  }

  const barHeight = interceptor ? 0.068 : 0.105;
  const barWidth = w * (van ? 0.79 : 0.63);
  const barZ = van ? -l * 0.24 : interceptor ? l * 0.018 : l * 0.040;
  box(root, barWidth, 0.045, 0.22, 0, h * 0.991, barZ, graphite, 'Police roof bar mount');
  box(root, barWidth, barHeight, 0.18, 0, h + barHeight * 0.51, barZ, lightbarLens, 'Police roof bar housing');
  for (const [side, material] of [[-1, red], [1, blue]] as const) {
    box(root, barWidth * 0.37, barHeight * 0.79, 0.192, side * barWidth * 0.291, h + barHeight * 0.51, barZ,
      material, side < 0 ? 'Red response module' : 'Blue response module');
    if (van) box(root, 0.14, 0.075, 0.035, side * w * 0.29, h * 0.83, l * 0.494, material);
  }

  return {
    root,
    setDoor(side: -1 | 1, openness: number) {
      doors[side < 0 ? 0 : 1].rotation.y = side * openness * 0.92;
    },
    update(time: number, responding: boolean, travelled: number) {
      const alternate = Math.floor(time * 7) % 2 === 0;
      red.emissiveIntensity = responding && alternate ? 3.6 : 0.12;
      blue.emissiveIntensity = responding && !alternate ? 3.6 : 0.12;
      for (const wheel of wheels) wheel.rotation.x -= travelled / radius;
    },
    dispose() {
      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      root.traverse(object => {
        if (!(object instanceof THREE.Mesh)) return;
        geometries.add(object.geometry);
        materials.add(object.material);
      });
      geometries.forEach(geometry => geometry.dispose());
      materials.forEach(material => material.dispose());
      decal?.dispose();
    },
  };
}
