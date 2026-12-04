# Mediterranean Architecture and Urban Districts — Implementation Plan

> **For agentic workers:** Use superpowers:test-driven-development, then superpowers:verification-before-completion for each milestone.

**Goal:** Produce a new working Vice Horizons version with traditional Mediterranean building silhouettes, varied street-facing facades and materially denser historic and central urban blocks without disturbing v7 coastline, road physics or player controls.

**Architecture:** Add a pure deterministic building-style grammar, tighten road-frontage placement in Mediterranean districts, preserve shared road authority and spatial collision checks, and keep all visible meshes instanced and chunk streamed. Extend native rendering for multiple roof types and facade details. Introduce several connected local streets using existing canonical road network rather than graphical-only roads.

**Tech Stack:** TypeScript 7, Three.js 0.187, existing offline Node test runner, standalone HTML builder.

**Spec:** User's approved November 21 Mediterranean city reconstruction plan and five Vice Horizons island master-map reference images.

## Global Constraints
- Preserve v7 20×20 km coastline, islands, airport, mountain systems, weather, driving and road graph semantics.
- Every generated building must be seeded and remain identical across chunk loads.
- Preserve canonical road queries, protected footprint rules and collision geometry.
- Do not create a separate mesh per window, shutter or door; use chunk-local InstancedMesh batches.
- Generate `public/vice-horizons.html` from source and ship it together with source in a ZIP.
- Avoid fragile dependency upgrades; do not replace the v7 standalone web distribution model.

## Review Focus
1. Legacy modern towers must not appear in the central city.
2. Closely spaced city townhouses must not overlap adjacent buildings or carriageways.
3. Roofs and facade details must not obstruct driveable road corridors.
4. Building IDs and styles must remain stable independently of chunk loading order.
5. Standalone HTML must actually embed changed modules, not the old v7 code.

---

### Task 1 — Deterministic Mediterranean grammar
- [ ] Write failing tests for downtown zoning, residential heights, reproducible variants, and lack of office towers.
- [ ] Implement `src/game/architectureStyles.ts` pure generated facade/roof/height specs.
- [ ] Replace generic building height and dimensions in `src/game/worldPopulator.ts`.
- [ ] Update `src/game/worldData.ts` downtown and seaport zoning while keeping logistical buildings modern.
- [ ] Run new tests and baseline tests.

### Task 2 — Denser street-facing parcels with safe geometry
- [ ] Write failing tests for reduced frontage spacing in old town and SAT overlap rejection.
- [ ] Add `src/game/urbanBlocks.ts` with deterministic zoning-driven spacing and true oriented footprint intersection.
- [ ] Modify `src/game/parcelGenerator.ts` to place denser parcels along canonical roads.
- [ ] Modify `src/game/worldPopulator.ts` to reject overlapping candidate footprints across chunk borders using a cached nearby candidate index.
- [ ] Run road and full-world collision scan; repair confirmed failures.

### Task 3 — Canonical street improvements
- [ ] Write failing test asserting connected old-town/local avenues exist as standard road edges.
- [ ] Extend `ROAD_EDGES` in `src/game/worldData.ts` with connected neighbourhood streets without creating cosmetic-only roads.
- [ ] Run traffic, road-grade, spawn, and clearance checks.

### Task 4 — Visible architecture and texture details
- [ ] Add `src/game/buildingMeshes.ts` for reusable hipped roof, arch and low-poly secondary roof forms.
- [ ] Render different roofs, doorway and window arrangements, arcades, chimneys, shutters, individual balconies and street-front shops in `src/game/chunkStreamer.ts`, retaining instancing.
- [ ] Improve `src/game/materials.ts` colour/roughness palette for stucco and tiles; preserve original geography and texture ownership.
- [ ] Add clear version notes and distinguish close-detail from far silhouette.

### Task 5 — Build and release
- [ ] Run `npm test`, `node scripts/traffic-smoke-offline.cjs`, and `node scripts/fullscan-offline.cjs`.
- [ ] Run TypeScript checking with available dependencies, plus `node scripts/build-standalone-offline.cjs` and `node --check` where applicable.
- [ ] Inspect size, module count and zip integrity; create a new ZIP in `/mnt/data/` without changing input archive.
- [ ] Report limitations and test evidence accurately.
