# Vice Horizons Visual-Fidelity Implementation Plan

**Goal:** Preserve the working v10 20km island/traffic/driving game while replacing the most obvious placeholder architecture in a 300×300m production benchmark and extending affordable rendering improvements across the island.

**Tech stack:** Existing Three.js 0.187, React, TypeScript, deterministic 1km chunk streamer and offline HTML packaging. No external copyrighted assets, no Blender dependency.

## Work packages

1. **Preflight:** Audit v10 building buckets, sky/PBR setup, city population, nav graph, packaging; run existing 75 tests and scan.
2. **Historic benchmark:** Anchor Plaza de los Naranjos at existing world coordinates and mark a fixed 300×300m region without moving streets, structures or terrain. Add reusable authored-by-code 3D geometry and texture materials, no player collision footprint changes.
3. **Architecture:** On Medium/High, replace opaque rectangular front walls within the benchmark with one batched, aperture-cut masonry geometry per chunk (physical window and door voids). Keep roof/door/window assets and existing colliders. Add reproducible stone reveals, iron balusters, cornices, shutter louvers, gutters, signboards, flowers and roof ceramic profiles by instancing shared meshes. Do not increase geometry outside the benchmark except low-cost PBR surface maps.
4. **Public-space dressing:** Add bounded, map-reserved piazza furniture: market stalls, café umbrellas and tables, benches, planters and bicycles. Keep all furniture outside vehicle corridor constraints and primary plaza access path.
5. **Characters:** Replace capsule-only appearance with shared sculpted torso geometry and separate articulated limbs, shoes and hair; preserve pedestrian road selection, speed, population cap and navigation.
6. **Lighting:** Add deterministic normal/roughness microsurface maps to stucco and roofs; adjust streetlamp and window emission according to already-existing day/night cycle. Preserve performance presets, weather and driving.
7. **Portable build:** Copy all split Three.js dependencies including `three.core.js`; regenerate standalone HTML and its root launcher. Regress missing runtime dependencies.
8. **QA:** Run the TypeScript compiler, all offline game tests, traffic smoke, 400-chunk road clearance scan, headless geometry smoke and distribution checks. Benchmark matched CPU scene construction before/after; GPU visual/FPS requires a functioning WebGL browser and cannot be inferred from CPU results.

## Acceptance / risk

- Historic sample contains physically cut doors/windows, with valid UVs and finite vertices; new detail is deterministic and disappears on Low.
- No changed vehicle dynamics, island terrain, road graph, layout, building footprints, collision shapes or chunk keying.
- No obstruction of protected civic roads by new furniture.
- All runtime imports resolved by files shipped in ZIP, and both root/public HTML entrypoints point to correct vendor paths.
- 30/60 FPS aspiration **not certified** until repeated measured GPU runs on intended hardware.
- This stage deliberately does not claim complete GTA-level graphics, Blender models, selective interiors, full animation rigs, advanced AO/CSM, photographic assets, new vehicle families or production-ready audio.
