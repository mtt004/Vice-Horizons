import * as THREE from 'three';
import type { QualityPreset } from './chunkStreamer';

/** Low-cost camera-local rain streaks. No per-frame mesh creation or new textures. */
export class RainEffects {
  readonly group = new THREE.Group();
  private readonly count = 240;
  private geometry: THREE.BufferGeometry;
  private material: THREE.LineBasicMaterial;
  private mesh: THREE.LineSegments;
  private array: Float32Array;
  private t = 0;
  constructor() {
    this.array = new Float32Array(this.count*6);
    this.geometry=new THREE.BufferGeometry();
    this.geometry.setAttribute('position',new THREE.BufferAttribute(this.array,3));
    this.material=new THREE.LineBasicMaterial({color:0xc4e7ef,opacity:0.40,transparent:true,depthWrite:false});
    this.mesh=new THREE.LineSegments(this.geometry,this.material);
    this.mesh.frustumCulled=false;
    this.mesh.renderOrder=4;
    this.group.add(this.mesh);
    this.group.visible=false;
  }
  update(dt:number,rain:number,x:number,y:number,z:number,quality:QualityPreset):void {
    this.group.visible=rain>0.08;
    if (!this.group.visible) return;
    this.t+=dt;
    const count=quality==='low'?70:quality==='medium'?150:240;
    this.geometry.setDrawRange(0,count*2);
    this.group.position.set(x,y,z);
    this.material.opacity=Math.min(0.58,0.22+rain*0.38);
    for(let i=0;i<count;i++) {
      // Stable pseudo-random locations moved around the player (metres).
      const hash=(v:number)=>{const t=Math.sin(v*127.31)*43758.5453;return t-Math.floor(t);};
      const ax=(hash(i+17)-0.5)*55;
      const az=(hash(i+431)-0.5)*55;
      const offset=(hash(i+887)*31+this.t*(18+rain*15))%31;
      const ay=27-offset;
      const j=i*6;
      this.array[j]=ax;this.array[j+1]=ay;this.array[j+2]=az;
      this.array[j+3]=ax-0.16;this.array[j+4]=ay-(0.6+rain*0.95);this.array[j+5]=az+0.08;
    }
    this.geometry.attributes.position.needsUpdate=true;
  }
  dispose():void {this.geometry.dispose();this.material.dispose();this.group.remove(this.mesh);}
}
