# Integration plan for GPT-6.2 Sol / Codex

The actual Vice Horizons repository was not available in the connected repository listing, so this adapter intentionally has no assumptions about its scene graph or physics engine. Inspect your local repo before editing. Do not introduce an independent gameplay loop, camera, input handler, traffic system, police AI or physics engine.

## Step 1 — inspect the host

Identify the asset loader, renderer (raw WebGL 2 vs Three.js/Babylon/custom), fixed-step physics, road graph, collision and minimap abstractions. Verify units (metres), axes (X/Z horizontal, +Y up), heading and city-origin convention. Preserve all gameplay outside the city integration. Mount the production package under `public/porto-ventura/` or the host's equivalent static asset root. Never load the standalone HTML inside the game.

## Step 2 — load once, then update using the existing loop

For raw WebGL 2, the provided loader owns VAOs/buffers only; the host supplies its own GL program and material textures. In a scene-graph engine, implement `hostLoad(asset, signal)` and `hostDispose(groups)` to return geometry groups with `size`, `center`, `rad`, `proxy`, `sector`, `n`, `ranges` and your engine handles. Preserve `_PV_LOD` custom attributes. Do not convert to a monolithic scene or clone material textures per asset.

```js
import {createPortoVentura, setProgressiveUniforms} from './porto-ventura/integration/vice-horizons.mjs';
import {visibleIndexRange} from './porto-ventura/runtime/streaming.mjs';
const city = await createPortoVentura({
  manifestURL: new URL('/porto-ventura/world-manifest.json', location.origin),
  gl, // existing WebGL2 context; omit if using hostLoad and hostDispose
});
// In the existing game update loop, use real player velocity and camera position.
city.update({
  position: player.positionXYZ,
  velocity: player.velocityXYZ, // m/s, not km/h
  routePoints: nextLikelyRoadPoints, // up to 4 predicted world XYZ points; optional
  quality: 'low',
  focal: viewportHeight / (2 * Math.tan(verticalFovRadians / 2)),
  roomPosition: player.positionXYZ,
  orbit: false,
}, performance.now());
// In the existing environment render pass, after binding the host shader/textures:
for (const entry of city.drawList()) {
  const g = entry.group;
  // Host must frustum-cull here; bounds are supplied by the loader.
  if (!hostFrustumIntersectsSphere(g.center, g.rad)) continue;
  const d = Math.max(.25, Math.hypot(...g.center.map((x,i)=>x-cameraXYZ[i]))-g.rad);
  const range = visibleIndexRange(g, d, focalPixels, city.presets.low.scale);
  if (!range.count) continue;
  setProgressiveUniforms(gl, lodUniformLocations, entry, focalPixels, 'low');
  gl.bindVertexArray(g.vao);
  const offset = range.start * (g.indexType === gl.UNSIGNED_SHORT ? 2 : 4);
  if (g.instances) gl.drawElementsInstanced(gl.TRIANGLES,range.count,g.indexType,offset,g.instances);
  else gl.drawElements(gl.TRIANGLES,range.count,g.indexType,offset);
}
// When leaving/unloading the city:
city.close();
```

Use the shader hooks in `runtime/progressive-lod.glsl.md`, or port them to the host renderer with equivalent complementary depth-writing dither. The full working GLSL and material binding can be read in `index.html`. For Three.js/Babylon, map `entry.blend` to a material uniform rather than ordinary alpha opacity. A single asset can produce multiple batches; `entry.group.assetId` is the layer identity. `g.sector` on proxy batches must equal its source sector ID. `g.ranges` contains ascending geometric error index ranges. Instance data from V15 uses translation offsets; preserve them and shader position calculation. The source GLBs use shared external textures; decoder runtime uses the shared atlases instead of loading per-node images.

## Step 3 — physics and routing integration

- `city.navigation.terrainHeight(x,z)` uses V15's original analytic terrain formula. Use `surfaceQuery(x,z,y,previousRoadId)` and `streetSample` to keep bridges/tunnels on their distinct layers; do not use XZ-only nearest road for stacked infrastructure.
- `city.navigation.nearestRoad3(x,z,y)` returns a nearest 3D centreline sample and road ID. `city.navigation.routeLanes('road:lane','road:lane')` uses the original directed lane connection graph. `lanePolyline(key)` creates an offset candidate path from the centreline; validate curves/turns and traffic rules in the host, especially junctions. Do not create connections from 2D crossings.
- `city.navigation.buildingBlocked(x,z,y)` is a point/height broad-phase test; use host swept collision for cars and capsules. `collision/building_prisms.glb` is a separate simplified triangle mesh, not a door-aware physics mesh. `collision/road_ribbons.glb` preserves separate layers but is not a watertight junction mesh. Use existing interior wall/stair/obstacle geometry for room-specific collisions. Avoid duplicate physics world or altering collision when LOD changes.
- `city.navigation.walkSample(x,z,y,previousRoadId,oldX,oldZ,activeInteriorName)` is the V15 incremental pedestrian function. Pass per-character current state, use small fixed substeps (as in V15, <=0.12 m), update `activeInteriorName` from its return value, and handle null as blocked. The function is an approximation, not a full physical swept capsule solver.
- `city.navigation.surfaceQuery` returns road/ground/concrete/sand/water and suggested traction; connect to the host's actual surface friction table. `waterfrontHeight` supports the preserved beach and marina decks/ramps. Use `navigation/spawns.json` only as candidate spawn points and run host clearance checks.
- `city.minimap.nodes` contains original building footprints; `navigation/roads.json` contains the road polylines and waterfront boundary. Draw with the game's existing vector minimap. Keep multilevel road IDs in routing data. Pedestrian sidewalks/crossing navmesh and full police/traffic behaviour remain the host's responsibility.

## Step 4 — regression and staged rollout

1. Run bundled Node tests; compare baseline before integration, not only isolated city viewer.
2. Load the city as a feature flag and profile a repeatable driving route, 210 km/h through dense streets, U-turns, camera rotation, tunnel/bridge crossings, entering/exiting interiors. Test the low preset on integrated Intel UHD and representative mobile hardware. Collect p50/p95/p99 frame times, 1% low FPS over sufficiently long runs, CPU main-thread/worker times, uploads, request counts, resident GPU buffer estimate, visible triangles, draw calls, physics clearance and context loss. Record hardware, browser, resolution and settings.
3. Check near façade fidelity and transitions with the actual host shader. If more detail is needed, adjust near reserve/budgets and range thresholds after measuring. Avoid increasing draw calls by splitting every window into a separate draw. Keep collision geometry identical across quality settings.
4. No production approval until these tests pass. The standalone viewer is a reference, not a substitute for Vice Horizons' architecture.
