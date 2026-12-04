import * as THREE from 'three';

/** A single opaque instance gives the canopy volume and preserves gaps between the branches. */
export function createLayeredCanopyGeometry(withTrunk: boolean, detail = true): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const lobe = new THREE.IcosahedronGeometry(1, 0);
  const append = (source: THREE.BufferGeometry, x: number, y: number, z: number,
    sx: number, sy: number, sz: number, tint: THREE.Color) => {
    const points = source.getAttribute('position');
    const sourceNormals = source.getAttribute('normal');
    const normal = new THREE.Vector3();
    for (let i = 0; i < points.count; i++) {
      positions.push(x + points.getX(i) * sx, y + points.getY(i) * sy, z + points.getZ(i) * sz);
      normal.set(sourceNormals.getX(i) / sx, sourceNormals.getY(i) / sy, sourceNormals.getZ(i) / sz).normalize();
      normals.push(normal.x, normal.y, normal.z);
      const brightness = .84 + .16 * (points.getY(i) * .5 + .5);
      colors.push(tint.r * brightness, tint.g * brightness, tint.b * brightness);
    }
  };

  const leaf = new THREE.Color(withTrunk ? 0x547549 : 0xe1e9d7);
  const lobes = [
    [0, .21, .04, .33, .28, .31, 1.04],
    [-.23, .11, -.06, .27, .22, .24, .91],
    [.23, .13, .03, .24, .22, .26, 1],
    [.02, .12, -.22, .29, .23, .25, .95],
    [-.05, .08, .23, .26, .20, .22, .86],
  ];
  for (const [x, y, z, sx, sy, sz, brightness] of detail ? lobes : lobes.slice(0, 3)) {
    append(lobe, x, y, z, sx, sy, sz, leaf.clone().multiplyScalar(brightness));
  }
  lobe.dispose();
  if (withTrunk) {
    const indexed = new THREE.CylinderGeometry(.025, .047, 1, 6, 1, true);
    const trunk = indexed.toNonIndexed();
    append(trunk, 0, -.25, 0, 1, .50, 1, new THREE.Color(0x534735));
    trunk.dispose();
    indexed.dispose();
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();
  return geometry;
}
