import * as THREE from 'three';
import { createPersonModel } from './personModel';
import type { AirportPoint } from './airportNavigation';

export class AirportParachuteView {
  readonly group = new THREE.Group();
  private readonly person = createPersonModel();
  private readonly rig = new THREE.Group();
  private readonly fabric: THREE.BufferGeometry;
  private readonly cords = new THREE.BufferGeometry();
  private readonly cloth = ['#f36c27','#ffc138','#f8efb5'].map(color =>
    new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide, roughness:.8 }));
  private readonly lineMaterial = new THREE.LineBasicMaterial({color:'#eee4d1'});

  constructor() {
    this.group.name = 'Airport parachutist';
    this.group.visible = false;
    this.group.add(this.person.root, this.rig);
    const avatarShadow = this.person.root.getObjectByName('ground contact shadow');
    if (avatarShadow) avatarShadow.visible = false;
    this.rig.name = 'Deployed parachute canopy';
    const positions: number[] = [], indices: number[] = [];
    const columns = 16, rows = 8;
    const surface = (u: number,v: number): AirportPoint =>
      [u*4.25, 5.1 - 1.38*u*u + .40*Math.sin(Math.PI*v), (v-.48)*3.15 + u*u*.52];
    for (let col=0;col<=columns;col++) {
      for (let row=0;row<=rows;row++) positions.push(...surface(col/columns*2-1,row/rows));
    }
    this.fabric = new THREE.BufferGeometry();
    for (let col=0;col<columns;col++) {
      const start=indices.length;
      for (let row=0;row<rows;row++) {
        const a=col*(rows+1)+row, b=a+rows+1;
        indices.push(a,b,a+1,a+1,b,b+1);
      }
      this.fabric.addGroup(start,indices.length-start,col<3 || col>=13 ? 0 : col%4<2 ? 1 : 2);
    }
    this.fabric.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    this.fabric.setIndex(indices);
    this.fabric.computeVertexNormals();
    this.rig.add(new THREE.Mesh(this.fabric,this.cloth));
    const cords: number[]=[];
    for (const side of [-1,1]) {
      for (const span of [.32,.60,.84,.97]) {
        for (const depth of [.12,.77]) cords.push(side*.24,1.62,0,...surface(side*span,depth));
      }
    }
    this.cords.setAttribute('position',new THREE.Float32BufferAttribute(cords,3));
    this.rig.add(new THREE.LineSegments(this.cords,this.lineMaterial));
  }

  update(p: AirportPoint | null, heading=0, inflate=0, turn=0): void {
    this.group.visible = !!p;
    if (!p) return;
    this.group.position.set(...p);
    this.group.rotation.y=heading;
    this.rig.visible=inflate>.025;
    this.rig.rotation.z=-turn*inflate*.16;
    this.rig.scale.set(.12+inflate*.88,.32+inflate*.68,.18+inflate*.82);
    this.person.updateDescent(inflate,turn);
  }

  dispose(): void {
    this.group.removeFromParent();
    this.person.dispose();
    this.fabric.dispose();
    this.cords.dispose();
    this.lineMaterial.dispose();
    for (const material of this.cloth) material.dispose();
  }
}

/** One short-lived instanced plume per wreck. The aircraft itself stays in the fleet. */
export class AirportWreckView {
  private readonly cloud: THREE.InstancedMesh;
  private readonly particle = new THREE.Object3D();
  constructor(parent: THREE.Group, point: AirportPoint) {
    this.cloud = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1),
      new THREE.MeshBasicMaterial({color:0x3b4145, transparent:true, opacity:.3, depthWrite:false}), 10);
    this.cloud.name = 'Aircraft wreck smoke';
    this.cloud.position.set(point[0],point[1]+1.4,point[2]);
    this.cloud.frustumCulled = false;
    parent.add(this.cloud);
  }

  update(age: number): void {
    for (let i=0;i<this.cloud.count;i++) {
      const t=(age*.30+i*.43)%4.3;
      this.particle.position.set(Math.sin(i*1.7+t)*t*.8,t*4.8,Math.cos(i*2.9+t)*t*.69);
      this.particle.scale.setScalar(.32+t*1.02);
      this.particle.updateMatrix();
      this.cloud.setMatrixAt(i,this.particle.matrix);
    }
    this.cloud.instanceMatrix.needsUpdate=true;
    (this.cloud.material as THREE.Material).opacity=.3*Math.min(1,(18-age)/4);
  }

  dispose(): void {
    this.cloud.removeFromParent();
    this.cloud.geometry.dispose();
    (this.cloud.material as THREE.Material).dispose();
    this.cloud.dispose();
  }
}
