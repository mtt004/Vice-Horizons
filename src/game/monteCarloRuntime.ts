import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { hash2D } from './geoMath';
import { createLayeredCanopyGeometry } from './vegetationMeshes';
import { MONTE_X, MONTE_Z, monteWeight } from './monteCarloPlacement';
import { MonteCarloPhysics, type MontePhysicsData } from './monteCarloPhysics';

type Tile = { x: number; z: number; packs: string[]; coarse: number[][] };
type View = { proxy: THREE.Group; detail: THREE.Group; medium: boolean; leafy: boolean; next: number; epoch: number };
const textureSources = (material: THREE.Material) =>
  Object.values(material).filter((value): value is THREE.Texture => value instanceof THREE.Texture);

const PROXY_FACADES = [0xbaa58f, 0xcdc4b4, 0xc5aa8a, 0xa9a4a0, 0xb48b79, 0xd2bf9a]
  .map(color => new THREE.Color(color));

function createFacadeProxyMaterial(): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ color: 0xffffff });
  // Preserve distant facade cues without adding meshes, textures, or draws to the tile.
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec2 vFacadeMetres; varying float vFacadeWall;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 dimensions = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
        float axis = step(.5, abs(normal.x));
        vFacadeMetres = vec2(mix((position.x + .5) * dimensions.x, (position.z + .5) * dimensions.z, axis),
          (position.y + .5) * dimensions.y);
        vFacadeWall = 1. - step(.5, abs(normal.y));
      `);
    shader.fragmentShader = 'varying vec2 vFacadeMetres; varying float vFacadeWall;\n' +
      shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        vec2 grid = vFacadeMetres / vec2(3.15, 3.0);
        vec2 pane = abs(fract(grid + vec2(0., .02)) - .5);
        vec2 aa = max(fwidth(grid), vec2(.008));
        float opening = (1. - smoothstep(.19 - aa.x, .19 + aa.x, pane.x))
          * (1. - smoothstep(.25 - aa.y, .25 + aa.y, pane.y));
        float wall = vFacadeWall * (1. - smoothstep(.12, .47, max(aa.x, aa.y)));
        float band = 1. - smoothstep(.018, .034 + aa.y, abs(fract(grid.y) - .05));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.075, .10, .115), opening * wall * .68);
        diffuseColor.rgb *= 1. - band * wall * .12;
      `);
  };
  return material;
}

export class MonteCarloRuntime {
  readonly group = new THREE.Group();
  physics?: MonteCarloPhysics;
  error?: unknown;
  private readonly base = new URL('./monte-carlo-v19/',document.baseURI);
  private readonly loader = new GLTFLoader();
  private readonly images = new Map<string, Promise<THREE.Texture>>();
  private readonly views = new Map<Tile,View>();
  private readonly proxyShape = new THREE.BoxGeometry();
  private readonly trees = createLayeredCanopyGeometry(true);
  private readonly treesFar = createLayeredCanopyGeometry(true, false);
  private readonly boats = new THREE.CylinderGeometry(.45,.28,1,6);
  private readonly flatFacade = new THREE.MeshLambertMaterial({ color: 0xffffff });
  private readonly facade = createFacadeProxyMaterial();
  private readonly treeMaterial = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true });
  private readonly boatMaterial = new THREE.MeshLambertMaterial({ color: 0xe7ebed });
  private tiles: Tile[] = [];
  private requested = false;
  private busy = false;
  private closed = false;
  private nextUpdate = 0;
  private nextLoad = 0;
  private pavement?: THREE.Mesh<THREE.BufferGeometry,THREE.MeshLambertMaterial>;

  constructor() {
    this.group.name='Monte Carlo V19';
    this.group.position.set(MONTE_X,0,MONTE_Z);
    this.group.rotation.y=Math.PI;
    this.loader.register(parser=>{
      const load=parser.loadImageSource.bind(parser);
      parser.loadImageSource=(index,loader)=>{
        const uri=parser.json.images[index]?.uri;
        if (!uri) return load(index,loader);
        const key=new URL(uri,parser.options.path).href;
        let shared=this.images.get(key);
        if (!shared) {
          shared=load(index,loader).catch(error=>{this.images.delete(key); throw error;});
          this.images.set(key,shared);
        }
        return shared.then(texture=>texture.clone());
      };
      return {name:'Monte Carlo shared images'};
    });
  }

  private async read<T>(file: string): Promise<T> {
    const result=await fetch(new URL(file,this.base));
    if (!result.ok) throw new Error(file+' returned '+result.status);
    return result.json() as Promise<T>;
  }

  private addPavement(data: MontePhysicsData): void {
    const positions: number[]=[];
    for (const [,parts] of data.roads) for (const part of parts) for (const triangle of part) {
      for (let i=0;i<9;i+=3) positions.push(triangle[i],triangle[i+1]-.055,triangle[i+2]);
    }
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    geometry.computeVertexNormals();
    this.pavement=new THREE.Mesh(geometry,new THREE.MeshLambertMaterial({color:0x57534d,side:THREE.DoubleSide}));
    this.pavement.name='Monte Carlo road surfaces';
    this.group.add(this.pavement);
  }

  private proxy(tile: Tile,medium: boolean,leafy: boolean): THREE.Group {
    const group=new THREE.Group();
    const matrix=new THREE.Matrix4(), rotation=new THREE.Quaternion();
    const position=new THREE.Vector3(), scale=new THREE.Vector3();
    for (let type=0;type<3;type++) {
      const rows=tile.coarse.filter(row=>row[6]===type && (medium || type===0 && row[4]>=7));
      if (!rows.length) continue;
      const material = type === 0 ? (medium ? this.facade : this.flatFacade)
        : type === 1 ? this.treeMaterial : this.boatMaterial;
      const treeGeometry = leafy ? this.trees : this.treesFar;
      const mesh=new THREE.InstancedMesh([this.proxyShape,treeGeometry,this.boats][type], material, rows.length);
      const up = new THREE.Vector3(0, 1, 0);
      const tint = new THREE.Color();
      for (const [i,[x,y,z,a,b,c]] of rows.entries()) {
        const variation = hash2D(x, z, 281);
        if (type === 1) {
          rotation.setFromAxisAngle(up, variation * Math.PI * 2);
          tint.setRGB(.78 + variation * .19, .87 + variation * .13, .76 + variation * .19);
          mesh.setColorAt(i, tint);
        } else if (type === 0) {
          mesh.setColorAt(i, PROXY_FACADES[Math.min(PROXY_FACADES.length - 1, Math.floor(variation * PROXY_FACADES.length))]);
        }
        mesh.setMatrixAt(i,matrix.compose(position.set(x,y,z),rotation,scale.set(a,b,c)));
      }
      mesh.computeBoundingSphere();
      group.add(mesh);
    }
    return group;
  }

  private batchRepeatedMeshes(scene: THREE.Group): void {
    scene.updateMatrixWorld(true);
    const repeated=new Map<string,THREE.Mesh[]>();
    for (const node of scene.children) {
      if (!(node instanceof THREE.Mesh) || Array.isArray(node.material) || node.material.transparent) continue;
      const key=node.geometry.uuid+node.material.uuid;
      const batch=repeated.get(key);
      if (batch) batch.push(node);
      else repeated.set(key,[node]);
    }
    for (const batch of repeated.values()) {
      if (batch.length<3) continue;
      const first=batch[0];
      const instances=new THREE.InstancedMesh(first.geometry,first.material,batch.length);
      instances.userData.objectIds=batch.map(node=>node.userData.object_id);
      for (const [i,node] of batch.entries()) {
        instances.setMatrixAt(i,node.matrixWorld);
        node.removeFromParent();
      }
      instances.computeBoundingSphere();
      scene.add(instances);
    }
  }

  private freeDetail(root: THREE.Group): void {
    const geometries=new Set<THREE.BufferGeometry>();
    const materials=new Set<THREE.Material>();
    root.traverse(node=>{
      if (!(node instanceof THREE.Mesh)) return;
      if (node instanceof THREE.InstancedMesh) node.dispose();
      geometries.add(node.geometry);
      for (const material of Array.isArray(node.material)?node.material:[node.material]) materials.add(material);
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) {
      for (const texture of textureSources(material)) texture.dispose();
      material.dispose();
    }
    root.clear();
  }

  private freeProxy(root: THREE.Group): void {
    for (const child of root.children) if (child instanceof THREE.InstancedMesh) child.dispose();
    root.removeFromParent();
  }

  update(x: number,z: number,quality: 'low'|'medium'|'high',now: number): void {
    if (this.closed || now<this.nextUpdate) return;
    this.nextUpdate=now+140;
    if (!this.requested && monteWeight(x,z,1000)>0) {
      this.requested=true;
      void this.read<Tile[]>('tiles.json').then(tiles=>{if (!this.closed) this.tiles=tiles;}).catch(error=>{this.error=error;});
      void this.read<MontePhysicsData>('physics.json').then(data=>{
        if (this.closed) return;
        this.physics=new MonteCarloPhysics(data);
        this.addPavement(data);
      }).catch(error=>{this.error=error;});
    }
    if (!this.tiles.length) return;
    const lx=MONTE_X-x,lz=MONTE_Z-z;
    if (this.pavement) this.pavement.visible=monteWeight(x,z,1050)>0;
    const range=(tile: Tile)=>Math.hypot(lx-tile.x,lz-tile.z);
    const ranked=this.tiles.map(tile=>({tile,d:range(tile)})).filter(item=>item.d<940)
      .sort((a,b)=>a.d-b.d).slice(0,quality==='low'?26:42);
    const nearby=new Set(ranked.map(item=>item.tile));
    // A driver beside a tile edge can be much closer to its buildings than to its centre.
    const detailLimit = quality === 'low' ? 75 : quality === 'medium' ? 112 : 153;
    const detailed = new Set(ranked.map(({ tile, d }) => {
      const edgeDistance = Math.hypot(Math.max(0, Math.abs(lx - tile.x) - 64), Math.max(0, Math.abs(lz - tile.z) - 64));
      const resident = (this.views.get(tile)?.next ?? 0) > 0;
      return { tile, score: edgeDistance + d * .22 - (resident ? 21 : 0) };
    }).filter(({ score }) => score < detailLimit).sort((a, b) => a.score - b.score)
      .slice(0, quality === 'low' ? 3 : 6).map(({ tile }) => tile));
    for (const [tile,view] of this.views) {
      if (!detailed.has(tile) && view.next) {
        view.epoch++;
        this.freeDetail(view.detail);
        view.next=0;
        view.proxy.visible=true;
      }
      if (nearby.has(tile)) continue;
      view.epoch++;
      this.freeDetail(view.detail);
      view.detail.removeFromParent();
      this.freeProxy(view.proxy);
      this.views.delete(tile);
    }
    for (const {tile,d} of ranked) {
      const current=this.views.get(tile);
      const medium=d<(current?.medium?480:420);
      const nearCanopy = quality === 'low' ? 164 : 232;
      const leafy = d < nearCanopy + (current?.leafy ? 35 : 0);
      if (current) {
        if ((medium!==current.medium || leafy!==current.leafy) && current.proxy.visible) {
          this.freeProxy(current.proxy);
          current.proxy=this.proxy(tile,medium,leafy);
          current.medium=medium;
          current.leafy=leafy;
          this.group.add(current.proxy);
        }
        continue;
      }
      const proxy=this.proxy(tile,medium,leafy),detail=new THREE.Group();
      detail.visible=false;
      this.views.set(tile,{proxy,detail,medium,leafy,next:0,epoch:0});
      this.group.add(proxy,detail);
    }
    if (this.busy || now<this.nextLoad) return;
    for (const tile of detailed) {
      const view=this.views.get(tile)!;
      const file=tile.packs[view.next];
      if (!file) continue;
      const epoch=view.epoch;
      this.busy=true;
      view.next++;
      void this.loader.loadAsync(new URL(file,this.base).href).then(({scene})=>{
        if (this.closed || view.epoch!==epoch) { this.freeDetail(scene); return; }
        if (file.startsWith('blocks/city-')) this.batchRepeatedMeshes(scene);
        view.detail.add(scene);
        if (view.next===tile.packs.length) {
          view.detail.visible=true;
          view.proxy.visible=false;
        }
      }).catch(error=>{
        this.error=error;
        if (view.epoch===epoch) {
          this.freeDetail(view.detail);
          view.next=tile.packs.length;
          view.proxy.visible=true;
        }
      }).finally(()=>{ this.busy=false; this.nextLoad=performance.now()+70; });
      break;
    }
  }

  dispose(): void {
    this.closed=true;
    for (const view of this.views.values()) {
      this.freeDetail(view.detail);
      this.freeProxy(view.proxy);
    }
    this.views.clear();
    this.group.removeFromParent();
    this.pavement?.geometry.dispose();
    this.pavement?.material.dispose();
    for (const geometry of [this.proxyShape,this.trees,this.treesFar,this.boats]) geometry.dispose();
    for (const material of [this.flatFacade, this.facade, this.treeMaterial, this.boatMaterial]) material.dispose();
    for (const pending of this.images.values()) void pending.then(texture=>{
      if (typeof ImageBitmap !== 'undefined' && texture.image instanceof ImageBitmap) texture.image.close();
      texture.dispose();
    },()=>{});
    this.images.clear();
  }
}

