# Porto Ventura V16 — modular Vice Horizons integration package

**Status:** integration candidate, not certified production-ready. V15 is the visual master. The city, source geometry, textures, 42 furnished room assets, original road graph and pedestrian navigation are preserved; no gameplay engine is included. V16 adds independent detail layers, screen-space component refinement and a worker-based streaming runtime. Hardware/browser performance remains to be validated in Vice Horizons.

## Start

1. Extract the archive into a directory such as `public/porto-ventura/` in your existing game repo. Keep the relative paths intact.
2. For the included reference viewer, run `python -m http.server 8000` **from this directory** and open `http://localhost:8000/index.html`. Use the standalone `Porto_Ventura_v16.html` if you want the offline demo instead. The production game should not parse the standalone HTML.
3. Run the automated tests from this directory: `node tests/regression.mjs` and `node tests/loader.mjs` (Node 22+). Python is not needed for the runtime. The reference viewer requires WebGL 2, Workers and `DecompressionStream`.
4. Read `integration/INTEGRATE.md` and import `integration/vice-horizons.mjs`. Preserve the existing game loop, coordinate conventions, physics and AI; add only this world's assets and runtime hooks.

## Layout

- `world-manifest.json`: stable sector/layer IDs, asset paths, bounds, hashes, dependencies, materials, streaming priority, LOD metadata and navigation/collision references.
- `assets/terrain/`, `assets/roads/`, `assets/hlod/`: always-resident fallback terrain, road and city proxy geometry; additional mixed infrastructure sectors. The original overview is split into three GLBs. The global GLB contains long-span infrastructure/water.
- `assets/buildings/`, `assets/props/`, `assets/waterfront/`: 225 nonempty spatial sectors, with separate base / medium / fine layers as applicable. Mixed-use sector base files can contain terrain, road and props in addition to buildings; this preserves the source sector correspondence. All scene geometry is stored as absolute XYZ world coordinates. Identity transforms are intentional.
- `assets/interiors/`: 42 independent original furnished room GLBs.
- `assets/textures/`: V15 original shared JPEG/PNG material maps, atlas and normal/roughness atlas. GLB external image paths are relative to each GLB. No Meshopt/Draco/KTX2 codecs are required or claimed.
- `assets/building-registry.json`: per-node identities, layer assets and bounding boxes. The same building node can appear in several layer files; keep them attached to the same logical property.
- `collision/`: all 2,485 V15 footprint/height proxies; low-poly building prisms, independent road ribbons, analytic terrain heightfield. Building prism GLB is a broad-phase proxy and intentionally does not contain door openings. Do **not** use it as an unconditional solid collider for enterable buildings. Use the existing interior wall/stair/obstacle data or construct detailed physics colliders in the game engine. Road ribbons are strips, not validated manifold road junction/retaining-wall meshes. Their layer IDs remain distinct.
- `navigation/`: original 3D road centreline and lane graph, junctions, coast/canal, furnished interior navigation, vector minimap footprints, candidate spawns, suggested surface coefficients. Traction values are suggestions, not calibrated car physics. This is not a full pedestrian navmesh or vehicle steering trajectory solver.
- `runtime/`: independent scheduler, real worker GLB decoder/packer, incremental WebGL upload/disposal, navigation adapter, shader integration.
- `integration/`: thin engine-independent adapter and instructions for Codex. No duplicate camera, input, game loop, physics, traffic or police systems.
- `tests/`: executable regressions and real worker gzip/transfer test (mock WebGL upload calls).
- `validation/`: measured results, screenshots, transition demonstration and known limitations.

## What progressive LOD actually does

The original structural meshes remain unchanged, including the core shell, roof, and windows or doors that are necessary to avoid holes. V15 tagged optional primitives as detail; V16 identifies position-welded connected parts of those primitives at 2 mm tolerance. The weld is used only for metadata, never to modify source positions or indices. Each component receives an estimated feature extent and stable phase byte. `_PV_LOD` is a four-byte custom glTF attribute: X encodes estimated error in metres, Y is a deterministic stagger phase, Z/W are padding. The runtime uses those two bytes in the existing 32-byte packed vertex layout; no vertex-stride increase. Five error bands are sorted into contiguous index ranges so the smallest invisible range can be skipped without five separate draw calls. The shader uses screen-space error and a smooth fade, with full optional detail within 6 m if its layer is resident. The screen-door mask keeps opaque depth writes. Proxy-to-base transitions use complementary masks with a roughly 0.55 s overlap. Smaller details use an independent mask. Near detail loads before distant decor; proxy stays visible until base upload is complete. Layer retention hysteresis prevents constant reloading; this is not per-vertex geomorphing or independently persisted hysteresis for every individual feature.

The V15 HLOD silhouette assets are retained. They do not contain newly baked window/sign textures, so distant blocks can still look plain. A component extent is an error estimate, not an exact simplification Hausdorff error. Some connected geometry spans more than one decorative feature. The project does not claim the original Rockstar engines used the same modern dither technique.

## Streaming and limits

Default presets target bounded layer counts, triangle budgets, and incremental cache bytes. Prediction uses velocity plus up to four route points supplied by the host. Source collision/navigation is loaded separately and does not depend on LOD. The worker performs fetch, Base64/gzip decompression (offline edition), GLB parsing, index remap and packing; transferable buffers are uploaded on the main thread using a roughly 2 MiB / 1.6 ms per-callback target (a single large upload may exceed it). It cancels obsolete fetches, ignores stale results, retains fallbacks and disposes GPU buffers. Resident limit is for dynamic geometry; startup proxies and textures are additional. Adaptive resolution in the demo adjusts slowly using frame-time EMA and hysteresis. The production host can use its own quality manager.

All original instanced meshes are preserved. Additional exact instancing, Meshopt/KTX2 transcoding, full occlusion queries and room portal culling are not implemented. Do not assume the 30/60 FPS goals, 80–150k triangles or 100 draws have been achieved. See measured renderer results in `validation/`. Browser WebGL context creation was unavailable and local navigation blocked in the build environment. Mesa software rendering exercised the actual shader sources and packed geometry, while Node tests exercised real worker decoding and scheduling separately. These are not hardware gameplay benchmarks.

## Research (Exa)

- Obbe Vermeij, GTA III development/streaming: https://www.techradar.com/news/gta-3d-how-rockstar-games-took-liberty-city-into-the-open-world
- Rockstar 2002 Vice City interview on occlusion and model culling: https://www.gamespot.com/articles/grand-theft-auto-vice-city-graphics-qanda/1100-2881042/
- Reverse-engineered re3 renderer distance fade (not official Rockstar source): https://github.com/nosro1/re3/blob/ead2747e/src/renderer/Renderer.cpp
- Hugues Hoppe, View-dependent refinement of progressive meshes: https://hhoppe.com/vdrpm.pdf
- meshoptimizer/glTF codecs and compatibility: https://meshoptimizer.org/gltf/
- WebGL performance and VRAM guidance: https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices

No external game geometry or Rockstar textures are included; V16 reuses Porto Ventura's original V15 assets.
