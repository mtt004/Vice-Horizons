import * as THREE from 'three';

/** A four-sided Mediterranean hipped roof with a short, raised ridge.
 * Unit footprint in X/Z; elevations are scaled by each building's dimensions.
 * Created once per streamer and shared by every roof instance.
 */
export function createMediterraneanHipRoofGeometry(): THREE.BufferGeometry {
  const verts: number[] = [];
  const addTri = (a:number[],b:number[],c:number[]) => verts.push(...a,...b,...c);
  const nw=[-0.5,0,-0.5], ne=[0.5,0,-0.5], sw=[-0.5,0,0.5], se=[0.5,0,0.5];
  const rn=[0,0.48,-0.22], rs=[0,0.48,0.22];
  addTri(nw,sw,rn); addTri(rn,sw,rs); // West tile plane
  addTri(ne,rn,se); addTri(rn,rs,se); // East tile plane
  addTri(nw,rn,ne); addTri(sw,se,rs); // Hip triangles
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(verts,3));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/** Half-circle masonry arch, flat against a building's street-facing facade. */
export function createMediterraneanArchGeometry(): THREE.BufferGeometry {
  return new THREE.TorusGeometry(1,0.09,4,12,Math.PI);
}
