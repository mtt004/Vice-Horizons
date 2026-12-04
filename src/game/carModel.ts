import * as THREE from 'three';
import { loadE46 } from './bmwE46';
import { getVehicleLayout, VEHICLE_STYLE, type VehicleStyle } from './vehicleStyles';
import { createTrafficExterior, createTrafficWheelGeometry } from './trafficModels';
import { bodyDent, damagedHeadlamp, UNDAMAGED_VEHICLE, type VehicleDamage } from './vehicleDamage';
import { DOOR_HINGE, DOOR_LENGTH, DOOR_OPEN_ANGLE, type DoorSide } from './vehicleAccess';

export interface CarModelRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  frontLeftSteer: THREE.Group;
  frontRightSteer: THREE.Group;
  wheels: THREE.Group[];
  wheelMounts: THREE.Group[];
  layout: ReturnType<typeof getVehicleLayout>;
  brakeLightsMat: THREE.MeshStandardMaterial;
  reverseLightsMat: THREE.MeshStandardMaterial;
  cockpitAnchor: THREE.Object3D;
  steeringWheel: THREE.Group;
  speedNeedle: THREE.Group;
  setCockpitView: (enabled: boolean) => void;
  setDamage: (damage: VehicleDamage) => void;
  setDoor: (side: DoorSide, openness: number) => void;
  dispose: () => void;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 12, 64, 64, 62);
  grad.addColorStop(0, 'rgba(0,0,0,0.68)');
  grad.addColorStop(0.65, 'rgba(0,0,0,0.28)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

/**
 * Builds a composite 10+ part Mediterranean GT sports car facing -Z (North at yaw=0).
 * Pivot sits flush at bottom-center (y = 0 at tire contact patch).
 */
export function createCarModel(style: VehicleStyle = 'gt', paint?: THREE.Color): CarModelRig {
  const variant = VEHICLE_STYLE[style];
  const layout = getVehicleLayout(style);
  const { scaleX, scaleY, scaleZ, doorShift, wheelRadius } = layout;
  const exterior = 'traffic' in variant ? createTrafficExterior(variant.traffic) : null;
  const root = new THREE.Group();
  root.scale.set(scaleX, scaleY, scaleZ);
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  // Materials with clear roughness/metalness contrast
  const paintMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: variant.paint,
      metalness: 0.55,
      roughness: 0.22,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
    }),
  );
  if (paint) paintMat.color.copy(paint);
  if (exterior) {
    paintMat.roughness = 0.30;
    paintMat.metalness = 0.26;
    paintMat.clearcoat = 0.68;
    paintMat.clearcoatRoughness = 0.19;
  }
  const panelPaint = trackMat(paintMat.clone());
  panelPaint.vertexColors = true;
  const carbonMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x161b22,
      roughness: 0.65,
      metalness: 0.2,
    }),
  );
  const glassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x0c1b2a,
      roughness: 0.08,
      metalness: 0.15,
      clearcoat: 1.0,
      transparent: true,
      opacity: 0.86,
    }),
  );
  if (exterior) {
    glassMat.color.set(0x203842);
    glassMat.roughness = 0.24;
    glassMat.metalness = 0.19;
    glassMat.clearcoat = 0.55;
    glassMat.flatShading = true;
    glassMat.transparent = false;
  }
  const chromeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.16,
      metalness: 0.92,
    }),
  );
  const tireMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x15171a,
      roughness: 0.9,
      metalness: 0.05,
    }),
  );
  const headlightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfffbeb,
      emissive: 0xfef3c7,
      emissiveIntensity: 1.6,
      roughness: 0.1,
    }),
  );
  const brakeLightsMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x991b1b,
      emissive: 0xef4444,
      emissiveIntensity: 0.6,
      roughness: 0.2,
    }),
  );
  const reverseLightsMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      emissive: 0xffffff,
      emissiveIntensity: 0.0,
      roughness: 0.2,
    }),
  );
  if (exterior) reverseLightsMat.color.set(0x353b40);

  // 1. Contact shadow disc (just above road surface)
  const shadowTex = createContactShadowTexture();
  const shadowMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.72,
    }),
  );
  const shadowMesh = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(2.6, 5.1)), shadowMat);
  shadowMesh.rotation.x = -Math.PI / 2;
  shadowMesh.position.y = 0.03;
  root.add(shadowMesh);

  // 2. Sculpted side-profile extruded chassis (facing -Z)
  const chassisShape = new THREE.Shape();
  chassisShape.moveTo(-2.15, 0.26);
  chassisShape.lineTo(2.1, 0.26);
  chassisShape.lineTo(2.16, 0.62);
  chassisShape.lineTo(1.75, 0.88);
  chassisShape.lineTo(0.75, 0.96);
  chassisShape.lineTo(-0.35, 0.96);
  chassisShape.lineTo(-1.7, 0.84);
  chassisShape.lineTo(-2.18, 0.56);
  chassisShape.closePath();

  const chassisGeo = trackGeo(exterior ? exterior.paint.scale(1 / scaleX, 1 / scaleY, 1 / scaleZ)
    : new THREE.ExtrudeGeometry(chassisShape, {
      depth: 1.72,
      bevelEnabled: true,
      bevelThickness: 0.1,
      bevelSize: 0.08,
      bevelSegments: 2,
    }).center().rotateY(Math.PI / 2));
  const chassisMesh = new THREE.Mesh(chassisGeo, panelPaint);
  chassisMesh.name = 'Deformable body shell';
  chassisMesh.position.y = exterior ? 0 : 0.62;
  chassisMesh.castShadow = true;
  chassisMesh.receiveShadow = true;
  bodyGroup.add(chassisMesh);

  // 3. Lower carbon splitter & side skirts
  const splitterMesh = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(1.94, 0.14, 4.46, 5, 1, 8)),
    carbonMat,
  );
  splitterMesh.position.set(0, 0.27, 0);
  splitterMesh.castShadow = true;
  const panels: THREE.Mesh[] = [chassisMesh];
  if (!exterior) {
    bodyGroup.add(splitterMesh);
    panels.push(splitterMesh);
  }
  for (const end of exterior ? [] : [-1, 1]) {
    const fascia = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.84, 0.19, 0.16, 6, 2, 1)), panelPaint);
    fascia.position.set(0, end === -1 ? 0.405 : 0.508, end * 2.22);
    fascia.name = end === -1 ? 'Front bumper' : 'Rear bumper';
    bodyGroup.add(fascia);
    panels.push(fascia);
  }

  // 4. Aerodynamic cabin / glass greenhouse
  const cabinShape = new THREE.Shape();
  cabinShape.moveTo(-1.12, 0);
  cabinShape.lineTo(1.18, 0);
  cabinShape.lineTo(0.84, 0.44);
  cabinShape.lineTo(-0.42, 0.46);
  cabinShape.closePath();
  const cabinGeo = trackGeo(exterior ? exterior.glass.scale(1 / scaleX, 1 / scaleY, 1 / scaleZ)
    : new THREE.ExtrudeGeometry(cabinShape, {
      depth: 1.32,
      bevelEnabled: true,
      bevelThickness: 0.06,
      bevelSize: 0.05,
      bevelSegments: 2,
    }).center().rotateY(Math.PI / 2).scale(1, variant.cabinHeight, variant.cabinLength));
  const cabinMesh = new THREE.Mesh(cabinGeo, glassMat);
  if (!exterior) cabinMesh.position.set(0, 0.9 + 0.22 * variant.cabinHeight, style === 'estate' ? 0.40 : 0.15);
  cabinMesh.castShadow = true;
  bodyGroup.add(cabinMesh);
  let exteriorTrim: THREE.Mesh | undefined;
  if (exterior) {
    const trim = trackMat(new THREE.MeshStandardMaterial({ roughness: 0.57, metalness: 0.23, vertexColors: true }));
    exteriorTrim = new THREE.Mesh(trackGeo(exterior.trim.scale(1 / scaleX, 1 / scaleY, 1 / scaleZ)), trim);
    bodyGroup.add(exteriorTrim);
    panels.push(exteriorTrim);
  }

  // 5. Roof cap matching body paint
  const roofMesh = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(1.26, 0.07, 1.24 * variant.cabinLength)),
    paintMat,
  );
  roofMesh.position.set(0, 0.9 + 0.45 * variant.cabinHeight, style === 'estate' ? 0.48 : 0.22);
  if (!exterior) bodyGroup.add(roofMesh);

  // 6. Rear GT spoiler wing + twin pylons
  const wingMesh = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(1.78, 0.06, 0.34)),
    carbonMat,
  );
  wingMesh.position.set(0, 1.12, 2.04);
  wingMesh.castShadow = true;
  if (style === 'gt') bodyGroup.add(wingMesh);

  for (const sx of [-0.48, 0.48]) {
    const pylon = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.06, 0.2, 0.18)),
      carbonMat,
    );
    pylon.position.set(sx, 1.0, 2.02);
    if (style === 'gt') bodyGroup.add(pylon);
  }

  // 7. Front grille & dual exhausts
  const grille = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(1.22, 0.22, 0.08)),
    carbonMat,
  );
  grille.position.set(0, 0.44, -2.23);
  if (!exterior) bodyGroup.add(grille);
  const attachments: THREE.Object3D[] = exterior ? [] : [grille];

  const exhaustGeo = trackGeo(new THREE.CylinderGeometry(0.065, 0.065, 0.16, 12));
  exhaustGeo.rotateX(Math.PI / 2);
  for (const ex of exterior ? [] : [-0.52, -0.36, 0.36, 0.52]) {
    const pipe = new THREE.Mesh(exhaustGeo, chromeMat);
    pipe.position.set(ex, 0.3, 2.24);
    bodyGroup.add(pipe);
    attachments.push(pipe);
  }

  // 8. Headlights (front = -Z) and Brake/Reverse lights (rear = +Z)
  const headGeo = trackGeo(new THREE.BoxGeometry(0.36, 0.11, 0.08));
  const headlights: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[] = [];
  const lampY = exterior ? exterior.lampY / scaleY : 0.62;
  const frontLampZ = exterior ? -layout.length * 0.504 / scaleZ : -2.22;
  const rearLampZ = exterior ? layout.length * 0.505 / scaleZ : 2.2;
  for (const lx of exterior ? [-0.548, 0.548] : [-0.68, 0.68]) {
    const hl = new THREE.Mesh(headGeo, trackMat(headlightMat.clone()));
    hl.name = lx < 0 ? 'Left headlamp' : 'Right headlamp';
    hl.position.set(lx, lampY, frontLampZ);
    bodyGroup.add(hl);
    headlights.push(hl);
    attachments.push(hl);
  }

  const tailGeo = trackGeo(new THREE.BoxGeometry(0.46, 0.1, 0.08));
  for (const lx of exterior ? [-0.548, 0.548] : [-0.64, 0.64]) {
    const tl = new THREE.Mesh(tailGeo, brakeLightsMat);
    tl.position.set(lx, exterior ? lampY : 0.72, rearLampZ);
    bodyGroup.add(tl);
    attachments.push(tl);
  }
  const revLight = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.36, 0.06, 0.07)),
    reverseLightsMat,
  );
  revLight.position.set(0.28, exterior ? lampY - 0.10 : 0.72, rearLampZ);
  bodyGroup.add(revLight);
  attachments.push(revLight);
  const plate = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.36, 0.105, 0.022)), chromeMat);
  plate.position.set(0, 0.508, 2.307);
  if (!exterior) {
    bodyGroup.add(plate);
    attachments.push(plate);
  }

  // Driver eye point and interior, viewed through the exterior shell.
  const cockpitAnchor = new THREE.Object3D();
  cockpitAnchor.position.set(-0.34, 1.25, 0.23);
  bodyGroup.add(cockpitAnchor);
  const cockpit = new THREE.Group();
  cockpit.visible = false;
  bodyGroup.add(cockpit);
  const dashboard = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.58, 0.22, 0.65)), carbonMat);
  dashboard.position.set(0, 0.94, -0.68);
  const dashboardLower = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.58, 0.56, 0.13)), carbonMat);
  dashboardLower.position.set(0, 0.67, -0.39);
  const hood = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.58, 0.11, 1.27)), paintMat);
  hood.position.set(0, 0.75, -1.63);
  hood.rotation.x = -0.04;
  attachments.push(hood);
  cockpit.add(hood, dashboard, dashboardLower);

  const gauge = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(0.085, 22)), carbonMat);
  gauge.position.set(-0.34, 1.105, -0.38);
  cockpit.add(gauge);
  const speedNeedle = new THREE.Group();
  speedNeedle.position.copy(gauge.position);
  speedNeedle.position.z += 0.004;
  const needleMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xc94738 }));
  const needle = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.055, 0.007)), needleMat);
  needle.position.x = 0.025;
  speedNeedle.add(needle);
  cockpit.add(speedNeedle);
  const tickMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xa1a7a8 }));
  const tickGeo = trackGeo(new THREE.PlaneGeometry(0.005, 0.017));
  for (let i = 0; i <= 8; i++) {
    const angle = (-0.22 + i * 0.18) * Math.PI;
    const tick = new THREE.Mesh(tickGeo, tickMat);
    tick.position.set(gauge.position.x + 0.064 * Math.cos(angle),
      gauge.position.y + 0.064 * Math.sin(angle), gauge.position.z + 0.002);
    tick.rotation.z = angle - Math.PI / 2;
    cockpit.add(tick);
  }

  const steeringWheel = new THREE.Group();
  steeringWheel.position.set(-0.34, 0.98, -0.27);
  cockpit.add(steeringWheel);
  steeringWheel.add(new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.167, 0.025, 8, 28)), tireMat));
  steeringWheel.add(new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.29, 0.037, 0.033)), carbonMat));
  const steeringSpoke = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.038, 0.15, 0.033)), carbonMat);
  steeringSpoke.position.y = -0.066;
  steeringWheel.add(steeringSpoke);
  for (const side of [-1, 1]) {
    const pillar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.055, 0.56, 0.065)), carbonMat);
    pillar.position.set(side * 0.83, 1.24, -0.58);
    pillar.rotation.x = -0.52;
    cockpit.add(pillar);
  }

  const doorSkin = trackGeo(new THREE.BoxGeometry(0.070, 0.395, DOOR_LENGTH, 1, 2, 5));
  const doorWindow = trackGeo(new THREE.BoxGeometry(0.042, 0.325 * variant.cabinHeight, DOOR_LENGTH * 0.80));
  const doorHandle = trackGeo(new THREE.BoxGeometry(0.052, 0.039, 0.171));
  const doorOpening = trackGeo(new THREE.BoxGeometry(0.026, 0.396, DOOR_LENGTH * 0.97));
  const doorGlass = trackMat(glassMat.clone());
  doorGlass.color.set(0x15242d);
  doorGlass.opacity = 0.90;
  const doors = ([-1, 1] as const).map(side => {
    const hinge = new THREE.Group();
    hinge.name = side === -1 ? 'Driver door hinge' : 'Passenger door hinge';
    hinge.position.set(DOOR_HINGE.x * side, DOOR_HINGE.y, DOOR_HINGE.z + doorShift);
    const panel = new THREE.Mesh(doorSkin, paintMat);
    panel.position.set(0, 0.143, DOOR_LENGTH * 0.5);
    panel.castShadow = true;
    hinge.add(panel);
    const window = new THREE.Mesh(doorWindow, doorGlass);
    window.position.set(-side * 0.085, 0.466, DOOR_LENGTH * 0.55);
    window.rotation.z = side * 0.33;
    hinge.add(window);
    const handle = new THREE.Mesh(doorHandle, chromeMat);
    handle.position.set(side * 0.048, 0.267, DOOR_LENGTH * 0.76);
    hinge.add(handle);
    const aperture = new THREE.Mesh(doorOpening, carbonMat);
    aperture.position.set(side * (DOOR_HINGE.x + 0.015), DOOR_HINGE.y + 0.146, DOOR_HINGE.z + doorShift + DOOR_LENGTH * 0.5);
    aperture.visible = false;
    bodyGroup.add(aperture, hinge);
    return { hinge, aperture, side };
  });

  // 10. Four multi-part wheels (tire + metallic rim + hub cap)
  const tireGeo = trackGeo(new THREE.CylinderGeometry(wheelRadius, wheelRadius, 0.26, 20));
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = trackGeo(new THREE.CylinderGeometry(wheelRadius * 0.647, wheelRadius * 0.647, 0.275, 12));
  rimGeo.rotateZ(Math.PI / 2);
  const hubGeo = trackGeo(new THREE.CylinderGeometry(0.08, 0.08, 0.29, 8));
  hubGeo.rotateZ(Math.PI / 2);
  const trafficWheel = exterior
    ? trackGeo(createTrafficWheelGeometry().scale(layout.width * 0.128, wheelRadius * 2, wheelRadius * 2)) : null;

  function makeWheel(mount: THREE.Group): THREE.Group {
    const wg = new THREE.Group();
    if (trafficWheel && exteriorTrim) {
      const wheel = new THREE.Mesh(trafficWheel, exteriorTrim.material);
      wheel.castShadow = true;
      wg.add(wheel);
    } else {
      const tire = new THREE.Mesh(tireGeo, tireMat);
      tire.castShadow = true;
      const rim = new THREE.Mesh(rimGeo, chromeMat);
      const hub = new THREE.Mesh(hubGeo, carbonMat);
      wg.add(tire, rim, hub);
    }
    const unscaled = new THREE.Group();
    unscaled.scale.set(1 / scaleX, 1 / scaleY, 1 / scaleZ);
    unscaled.add(wg);
    mount.add(unscaled);
    return wg;
  }

  const wheelMounts = Array.from({ length: 4 }, (_, index) => {
    const pivot = new THREE.Group();
    const centre = exterior ? layout.wheelHalfWidth : 0.92;
    pivot.position.set((index % 2 === 0 ? -1 : 1) * centre / scaleX, wheelRadius / scaleY,
      (index < 2 ? layout.frontAxle : layout.rearAxle) / scaleZ);
    root.add(pivot);
    return pivot;
  });
  const wheels = wheelMounts.map(makeWheel);

  const damagePanels = panels.map(mesh => {
    const positions = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const colors = new THREE.BufferAttribute(new Float32Array(positions.count * 3).fill(1), 3);
    if (mesh.material === panelPaint) mesh.geometry.setAttribute('color', colors);
    return { mesh, positions, original: new Float32Array(positions.array), colors };
  });
  const fittedParts = attachments.map(part => ({ part, original: part.position.clone() }));
  const crackedLamp = new THREE.Color(0x41464b);
  let previousDamage = UNDAMAGED_VEHICLE;

  const fallbackParts = bodyGroup.children.filter(part=>part!==cockpit && part!==cockpitAnchor);
  let bmw: THREE.Group | undefined;
  let cabinModel: THREE.Group | undefined;
  let cabinSteering: THREE.Group | undefined;
  let cabinNeedle: THREE.Group | undefined;
  let disposed=false;
  let cockpitView=false;
  let cabinRequested=false;
  const bmwDoors = new Map<DoorSide,THREE.Group>();
  const bmwBrake: THREE.MeshStandardMaterial[]=[];
  const bmwReverse: THREE.MeshStandardMaterial[]=[];
  const updateBmw = () => {
    if (cabinModel) {
      cabinModel.visible=cockpitView;
      cockpit.visible=false;
      if (cabinSteering) cabinSteering.rotation.z=steeringWheel.rotation.z;
      if (cabinNeedle) cabinNeedle.rotation.z=speedNeedle.rotation.z-1.22;
    }
    if (!bmw) return;
    bmw.visible=!cockpitView;
    for (const lamp of bmwBrake) lamp.emissiveIntensity=brakeLightsMat.emissiveIntensity;
    for (const lamp of bmwReverse) lamp.emissiveIntensity=reverseLightsMat.emissiveIntensity;
    for (const part of fallbackParts) part.visible=false;
  };
  const loadCockpit=() => {
    if (style!=='bmw' || cabinRequested || typeof document==='undefined') return;
    cabinRequested=true;
    void loadE46('cabin').then(source=>{
      if (disposed) return;
      cabinModel=source.clone(true);
      cabinModel.name='BMW E46 source interior';
      cabinModel.scale.set(1/scaleX,1/scaleY,1/scaleZ);
      const mount=(name:string,x:number,y:number,z:number)=>{
        const panel=cabinModel?.getObjectByName(name);
        if (!panel || !cabinModel) return undefined;
        const pivot=new THREE.Group();
        pivot.position.set(x,y,z);
        panel.position.sub(pivot.position);
        pivot.add(panel);
        cabinModel.add(pivot);
        return pivot;
      };
      cabinSteering=mount('steering',-.4,.812,-.27);
      const needle=cabinModel.getObjectByName('needle');
      if (needle) {
        const bounds=new THREE.Box3().setFromObject(needle);
        const middle=bounds.getCenter(new THREE.Vector3());
        cabinNeedle=mount('needle',middle.x,bounds.min.y,middle.z);
      }
      cockpitAnchor.position.set(-.39 / scaleX, 1.17 / scaleY, .31 / scaleZ);
      bodyGroup.add(cabinModel);
      updateBmw();
    }).catch(error=>{
      console.warn('Unable to load the BMW cabin',error);
    });
  };
  if (style==='bmw' && typeof document!=='undefined') {
    void loadE46('player').then(source=>{
      if (disposed) return;
      bmw=source.clone(true);
      bmw.name='BMW 330i E46 gameplay body';
      bmw.scale.set(1/scaleX,1/scaleY,1/scaleZ);
      for (const [side,name] of [[-1,'Door_R_front'],[1,'Door_L_front']] as const) {
        const panel=bmw.getObjectByName(name);
        if (!panel) continue;
        const pivot=new THREE.Group();
        pivot.position.set(side*.79,.65,-.898);
        panel.position.sub(pivot.position);
        pivot.add(panel);
        bmw.add(pivot);
        bmwDoors.set(side,pivot);
      }
      const authoredWheel = bmw.getObjectByName('wheel');
      if (authoredWheel) {
        authoredWheel.removeFromParent();
        const tyre = new THREE.Box3().setFromObject(authoredWheel);
        const scale = wheelRadius / Math.max(.01, -tyre.min.y);
        for (let index = 0; index < wheels.length; index++) {
          const wheel = authoredWheel.clone(true);
          wheel.scale.setScalar(scale);
          const left = index % 2 === 0;
          if (left) wheel.rotation.y = Math.PI;
          // Keep the exterior wheels in the original E46 wheel openings while the
          // existing rig still supplies suspension, steering and spin.
          wheelMounts[index].position.x = (left ? -1 : 1) * (index < 2 ? .7355 : .7415) / scaleX;
          wheelMounts[index].position.z = (index < 2 ? -1.544 : 1.181) / scaleZ;
          wheels[index].clear().add(wheel);
        }
      }
      const paintMaterials=new Map<THREE.Material,THREE.Material>();
      bmw.traverse(object=>{
        if (!(object instanceof THREE.Mesh) || Array.isArray(object.material)) return;
        if (object.material.name==='Red tail lamp' || object.material.name==='Reverse lamp') {
          const lamp=trackMat((object.material as THREE.MeshStandardMaterial).clone());
          if (object.material.name === 'Reverse lamp') {
            lamp.emissive.setRGB(.6,.65,.65);
            bmwReverse.push(lamp);
          } else bmwBrake.push(lamp);
          object.material=lamp;
          return;
        }
        if (object.material.name!=='BMW paint') return;
        const sourceMaterial=object.material as THREE.MeshStandardMaterial;
        let painted=paintMaterials.get(sourceMaterial);
        if (!painted) {
          const material=trackMat(sourceMaterial.clone());
          material.color.copy(paintMat.color);
          paintMaterials.set(sourceMaterial,material);
          painted=material;
        }
        object.material=painted;
      });
      bodyGroup.add(bmw);
      updateBmw();
    }).catch(error=>console.warn('Unable to load BMW gameplay body',error));
  }

  return {
    root,
    bodyGroup,
    frontLeftSteer: wheelMounts[0],
    frontRightSteer: wheelMounts[1],
    wheels, wheelMounts, layout,
    brakeLightsMat,
    reverseLightsMat,
    cockpitAnchor,
    steeringWheel,
    speedNeedle,
    setCockpitView: enabled => {
      cockpitView=enabled;
      shadowMesh.visible = !enabled;
      if (enabled) loadCockpit();
      cockpit.visible = enabled;
      chassisMesh.visible = !enabled;
      cabinMesh.visible = !enabled;
      roofMesh.visible = !enabled;
      if (exteriorTrim) exteriorTrim.visible = !enabled;
      for (const { hinge } of doors) hinge.visible = !enabled;
      updateBmw();
    },
    setDoor: (side, openness) => {
      const door = doors[side === -1 ? 0 : 1];
      door.hinge.rotation.y = openness > 0 ? side * DOOR_OPEN_ANGLE * openness : 0;
      door.aperture.visible = openness > 0.10 && !bmw;
      const bmwDoor=bmwDoors.get(side);
      if (bmwDoor) bmwDoor.rotation.y=side*DOOR_OPEN_ANGLE*openness;
    },
    setDamage: damage => {
      if (damage === previousDamage) return;
      previousDamage = damage;
      for (const { mesh, positions, original, colors } of damagePanels) {
        const { x, y, z } = mesh.position;
        for (let i = 0; i < positions.count; i++) {
          const start = i * 3;
          const point = bodyDent(damage, x + original[start], y + original[start + 1], z + original[start + 2]);
          positions.setXYZ(i, point.x - x, point.y - y, point.z - z);
          colors.setXYZ(i, point.shade, point.shade, point.shade);
        }
        positions.needsUpdate = true;
        colors.needsUpdate = true;
        mesh.geometry.computeVertexNormals();
        mesh.geometry.computeBoundingSphere();
      }
      for (const { part, original } of fittedParts) {
        const point = bodyDent(damage, original.x, original.y, original.z);
        part.position.set(point.x, point.y, point.z);
      }
      for (const { hinge, aperture, side } of doors) {
        hinge.position.x = bodyDent(damage, DOOR_HINGE.x * side, DOOR_HINGE.y, DOOR_HINGE.z + doorShift).x;
        aperture.position.x = hinge.position.x + side * 0.015;
      }
      for (const [index, severity] of [damage.frontLeft, damage.frontRight].entries()) {
        const lamp = headlights[index];
        const broken = damagedHeadlamp(severity);
        lamp.material.color.copy(broken ? crackedLamp : headlightMat.color);
        lamp.material.emissiveIntensity = broken ? 0 : headlightMat.emissiveIntensity;
        lamp.rotation.y = (index === 0 ? -1 : 1) * severity * 0.35;
      }
    },
    dispose: () => {
      disposed=true;
      shadowTex.dispose();
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
