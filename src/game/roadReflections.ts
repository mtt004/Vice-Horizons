import * as THREE from 'three';
import type { MaterialLibrary } from './materials';
import type { QualityPreset } from './chunkStreamer';

/**
 * Local environment reflection for wet asphalt. Samples the *actual* nearby
 * scene (sky, façades and traffic) with a low-resolution cube probe. This is
 * an approximation to wet planar reflections, not a fake full-road glow.
 * Captures are throttled so the driving loop remains the priority.
 */
export class WetRoadReflections {
  private target = new THREE.WebGLCubeRenderTarget(64, {
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    colorSpace: THREE.SRGBColorSpace,
  });
  private probe = new THREE.CubeCamera(0.25, 1000, this.target);
  private lastCapture = -1e6;
  private lastX = Infinity;
  private lastZ = Infinity;
  private seconds = 0;
  private active = false;
  private mats: THREE.MeshStandardMaterial[];

  constructor(library: MaterialLibrary) {
    this.target.texture.mapping = THREE.CubeReflectionMapping;
    this.mats = [library.roadHighway, library.roadArterial, library.roadBridge, library.roadPad];
  }

  update(renderer: THREE.WebGLRenderer, scene: THREE.Scene,
    player: THREE.Object3D, x: number, y: number, z: number,
    wetness: number, dt: number, quality: QualityPreset, softwareGL: boolean): void {
    this.seconds += Math.max(0, Math.min(dt, 0.1));
    const shouldReflect = wetness > 0.12 && quality === 'high' && !softwareGL;
    if (!shouldReflect) {
      if (this.active) {
        this.active = false;
        for (const mat of this.mats) { mat.envMap = null; mat.needsUpdate = true; }
      }
      return;
    }
    if (this.seconds-this.lastCapture > 8 &&
        (!this.active || Math.hypot(x-this.lastX,z-this.lastZ) > 30)) {
      // Capturing a cube map samples six views. Hide the player's own car and
      // prevent the road material reading the render target while it is written.
      const oldVisible = player.visible;
      player.visible = false;
      for (const mat of this.mats) { mat.envMap = null; mat.needsUpdate = true; }
      this.probe.position.set(x, y + 1.65, z);
      try { this.probe.update(renderer, scene); }
      finally { player.visible = oldVisible; }
      this.lastCapture = this.seconds;
      this.lastX=x; this.lastZ=z;
      this.active = true;
      for (const mat of this.mats) { mat.envMap = this.target.texture; mat.needsUpdate = true; }
    }
    if (this.active) {
      for (const mat of this.mats) mat.envMapIntensity = 0.25 + 0.95 * Math.min(wetness, 1);
    }
  }
  dispose(): void {
    for (const mat of this.mats) { mat.envMap = null; mat.needsUpdate = true; }
    this.target.dispose();
  }
}
