import * as THREE from 'three';

/** Generated tangent-space normal and microsurface roughness maps. They use
 * fixed arithmetic hashes, so all sessions see the same architectural patina.
 * Raw arrays can be tested without a browser or GPU. */
export type PbrSurface = 'stucco' | 'terracotta';

function noise(x: number, y: number, salt: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + salt;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

export function generatePbrSurfaceData(kind: PbrSurface, size = 256): {
  normal: Uint8ClampedArray;
  roughness: Uint8ClampedArray;
} {
  if (!Number.isInteger(size) || size < 4 || size > 1024) throw new RangeError('PBR map size must be 4..1024');
  const heights = new Float32Array(size * size);
  const normal = new Uint8ClampedArray(size * size * 4);
  const roughness = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const fine = noise(x, y, 20719) - .5;
    const coarse = noise(x >> 3, y >> 3, 92173) - .5;
    const stain = Math.max(0, Math.sin(x * .037 + Math.sin(y * .025)) * Math.sin(y * .019));
    if (kind === 'stucco') {
      heights[y * size + x] = fine * .34 + coarse * .65 + stain * .17;
    } else {
      // Barrel-tile seams are regular because tiles are manufactured;
      // surface weathering itself remains non-periodic.
      const joint = (x % 32 < 2 || y % 23 < 2) ? -.65 : 0;
      const barrel = Math.cos((x % 32) / 32 * Math.PI * 2) * .30;
      heights[y * size + x] = fine * .19 + coarse * .22 + joint + barrel;
    }
  }
  const at = (x: number, y: number) => heights[((y + size) % size) * size + (x + size) % size];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (y * size + x) * 4;
    const dx = (at(x + 1, y) - at(x - 1, y)) * .32;
    const dy = (at(x, y + 1) - at(x, y - 1)) * .32;
    const inv = 1 / Math.hypot(dx, dy, 1);
    normal[i] = Math.round((-.5 * dx * inv + .5) * 255);
    normal[i+1] = Math.round((-.5 * dy * inv + .5) * 255);
    normal[i+2] = Math.round((.5 * inv + .5) * 255);
    normal[i+3] = 255;
    const weather = noise(x >> 2, y >> 2, 839) - .5;
    const micro = noise(x, y, 7101) - .5;
    const base = kind === 'stucco' ? 216 : 198;
    const r = Math.max(150, Math.min(250, Math.round(base + weather * 39 + micro * 23)));
    roughness[i] = roughness[i+1] = roughness[i+2] = r;
    roughness[i+3] = 255;
  }
  return { normal, roughness };
}

export function createPbrSurfaceTextures(kind: PbrSurface, size = 256): {
  normal: THREE.CanvasTexture; roughness: THREE.CanvasTexture; dispose(): void;
} {
  const pixels = generatePbrSurfaceData(kind, size);
  const fromPixels = (src: Uint8ClampedArray): THREE.CanvasTexture => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D unavailable while building material textures');
    const data = ctx.createImageData(size, size);
    data.data.set(src); ctx.putImageData(data, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    return tex;
  };
  const normal = fromPixels(pixels.normal);
  const roughness = fromPixels(pixels.roughness);
  return { normal, roughness, dispose: () => { normal.dispose(); roughness.dispose(); } };
}
