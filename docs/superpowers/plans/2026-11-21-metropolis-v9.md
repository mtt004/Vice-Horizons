# Vice Horizons v9 – Map-led Mediterranean Metropolis

**Source:** v8 working project and supplied Vice Horizons 20 × 20 km top-down master map.
**Goal:** continuous, low-rise Mediterranean city; data-driven parks and harbour facilities; usable streets; distant urban silhouettes; introductory playable activity. Keep map and driving authoritative.
**Constraints:** Preserve traced coastline, existing roads, player handling, v8 controls, offline standalone HTML. City geometry must be deterministic and streamable. Buildings and trees must not obstruct drivable corridors or reserved public land. The reference illustration is artistic, not a survey of each lot.

## Components and verification

1. `cityBlueprint.ts`: explicit park and harbour ground plan, districts and exclusions. Tests: reservations inside metropolis; water access; stable positions.
2. `urbanRoadGenerator.ts` + `roadNetwork.ts`: generated connected local-road graph in approved land with preserved canonical nodes. Tests: road count/length increases, no sea roads, original edge IDs retained, tested route connectivity.
3. `parcelGenerator.ts` + `worldPopulator.ts`: dense street-frontage parcels, no buildings in parks, interparcel footprint clearance, stable chunk identities. Tests: density and deterministic intersections.
4. `urbanParks.ts`, `ports.ts` and `roadMeshes.ts`: district parks and marina basins visible from the world and excluded from housing. Test mesh creation and geometry is finite.
5. `chunkStreamer.ts`: cheap far skyline visibility with spatial chunks; keep detailed near populating on budget. Test LOD budget and scene existence.
6. Activity and city life: route missions and zone-specific ambience within current driving controls. Tests for activity selection, progress and reset.
7. Full verification: TypeScript (`node node_modules/typescript/bin/tsc --noEmit`), offline game tests, world scan, offline standalone build, syntax verification and packaged ZIP integrity.

## Review focus

- Road graph components connect to canonical network instead of isolated visual-only roads.
- Coastline, rivers and airport retain their protected envelopes.
- Parcels from adjacent chunks never overlap or obstruct streets, parks, ports.
- Instanced rendering does not turn every city object into a draw call or eagerly allocate every building.
- Failed browser graphics validation is reported explicitly, never mislabelled a passed test.
