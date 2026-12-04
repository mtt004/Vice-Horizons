# Vice Horizons v11 — Visual Fidelity Benchmark Release

## Version provenance

Based directly on the **v10 Organic Mediterranean** project, with intact
world seed, coast, hills, road graph, bridge rules, driving controller, traffic,
activity system, weather, map overlay, chunk streaming and established vehicle
models. Added assets are original programmatically generated geometry and
textures: no GTA/IP models and no third-party art/audio downloads.

## Implemented and inspectable source changes

- `src/game/visualBenchmark.ts`: 300 × 300 m bounded art benchmark around the
  existing Plaza de los Naranjos (Ciudad Vieja); same original master-map coordinates.
- `src/game/historicFacadeShells.ts`: a physically aperture-cut front wall with
  plaster jambs/heads/sills and UVs, generated in one merged buffer per streamed
  chunk. The ordinary InstancedMesh wall boxes are excluded **only for hero houses
  on Medium/High**. Rendered windows and doors are shifted into real reveals.
- `src/game/heritageDetails.ts`: shared geometric stone courses, corbels, louvres,
  open iron balcony balusters, rainwater pipes, door ironwork, ceramic roof ridges,
  flower boxes, plain shop plaques. One instance batch per material category,
  never thousands of separate draw calls.
- `src/game/heritagePlaza.ts`: terrain-grounded street furniture in a reserved
  public square: café tables, market stalls, umbrellas, benches, planters and
  bicycles. Sites are screened against road corridors and fountain/path access.
- `src/game/surfacePbr.ts` and `materials.ts`: deterministic real tangent-space
  normal and microsurface roughness maps for lime stucco and terracotta roofs,
  enhanced plaster stains/cracks. PBR maps are generated locally with HTML canvas;
  there is no asset CDN.
- `src/game/pedestrianSystem.ts`: sculpted/extruded torso, separate arms, legs,
  shoes, hair and head with swing phases and appearance variation; old movement
  corridors and counts are unchanged. These are original procedural character
  meshes, **not imported human GLBs or production skeletal animation**.
- `src/game/chunkStreamer.ts`, `roadMeshes.ts`, `roadsideProps.ts`,
  `gameEngine.ts`: integration, bounded LOD and deterministic night lighting.
- `scripts/build-offline.cjs`, `scripts/v9-distribution.test.cjs`:
  **fixed a pre-existing runtime packaging defect**. The local Three.js r187
  `three.module.js` imports `./three.core.js`, which v10 did not include.
  Both are now bundled, and a regression test checks this.
- `src/game/v11.test.ts`: new quality, world-binding, emissive, distribution,
  and site-safety checks. A matching design/QA plan is in `docs/superpowers/plans`.

## Matched CPU-only construction snapshot (same container, one run per build)

| Measure near historic plaza, Medium | v10 | v11 |
|---|---:|---:|
| World + nearby streamer construction (ms) | 4,700 | 4,663 |
| Nearby population streaming (ms) | 713 | 785 |
| Process RSS after build (MB) | 308 | 295 |
| Total visible mesh nodes | 630 | 636 |
| Rendered mesh instances (including terrain/props) | 138,848 | 148,403 |
| Additional detailed heritage instances | 0 | 9,622 |
| Triangles in physically cut hero masonry fronts | 0 | 16,144 |

**Caveat:** These are one-shot CPU timings with operating-system/runtime noise,
not repeat-run medians, GPU frame times, video memory, WebGL draw counts or FPS.
The detailed stream step was slower (+72 ms in this sample). Do not interpret
these figures as proof of a 30 FPS/60 FPS target or photorealism.

## Testing and remaining work

- **Automated:** compile/type-check, 83 offline game tests, isolated distribution
  tests, 400-chunk collision scan, traffic smoke, scene-construction smoke,
  standalone HTML build and JS syntax check. See `V11_*` log files for exact results.
- **Visual inspection:** attempted Chromium with a local server and a `file://`
  URL; navigation was blocked by the execution environment. A direct WebGL2
  context check was also false, so graphical appearance and GPU FPS could not
  be verified. Run the game on a machine with working WebGL2 to assess actual quality.
- **Normal Vite build:** could not complete in this Linux environment because
  its inherited `node_modules` tree contains incompatible Windows-origin
  rolldown/esbuild native binaries. The independent standalone build succeeded,
  and a normal `npm install` on the target machine should regenerate native deps.

**Not implemented:** Blender-authored GLB environment/vehicle/character packs,
fully explorable interiors, photo-scanned materials, physically based volumetric
atmosphere, cascaded shadow maps, screen-space ambient occlusion, new water
reflection solver, sophisticated character facial/skeletal animations, crowd
simulation, and licensed new sound assets. The rest of the island continues to
use v10's simpler geometry, with improved PBR textures and articulated pedestrians.
This release is a **measurable visual iteration**, not AAA/GTA 6 parity.

## Attribution and redistribution

Three.js is included in `public/vendor/` under its MIT licence at
`public/vendor/THREE_LICENSE.txt`. All new game geometry, generated textures,
shop plaques and environmental prop designs in v11 are originally generated
by the project source. No third-party models, music or texture packs were added.

## Run

Extract the ZIP, run `python -m http.server 8000` in its top-level folder and
visit `http://localhost:8000/vice-horizons.html`. For source development on
Windows/Linux, run `npm install` before `npm run dev`/`npm run build` so the
platform-specific native dependencies are installed correctly.
