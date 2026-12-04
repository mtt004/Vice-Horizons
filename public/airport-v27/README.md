# Porto Ventura International — V27 / Vice Horizons integration

This package is the tenth and final planned airport iteration. The airport is fictional, set in 2004, and uses metres in a right-handed X-east / Y-up / Z-south coordinate system. It is **not a separate surrounding world**. The standalone HTML is a playable reference and must not replace the host game's renderer or game loop.

## Start here

1. Read `manifest.json` and `docs/INTEGRATE_WITH_CODEX.md`.
2. Open `preview/Porto_Ventura_International_V27.html` in a current WebGL2 browser. Everything is embedded; no network connection is needed. Start on Balanced or Low quality; Adaptive resolution is optional.
3. Import `airport/airport.glb` into the existing airport plot. It is the optimized static render model (797 meshes, 344,076 triangles); it contains no aircraft or dynamic asset-library meshes. `airport/collision.glb` is the static collision reference. Do not render collision meshes.
4. Instantiate the six aircraft independently using `aircraft/<id>/lod0.glb`, `model.json`, and `lod1.glb` / `lod2.glb`. Each aircraft may fly, move, park and be controlled independently. Two later aircraft (A330neo, 787) are developer-only variants in the 2004 standalone demo; keep that historical distinction if preserving its setting.
5. Use `equipment/runtime_assets.glb` as a named asset library, NOT a placed scene. Its models include articulated bridges, door leaves, checkpoints, bags, vehicles and character pieces. Place and animate only the applicable assets from metadata and runtime logic. The five separate ramp equipment GLBs are optional reusable models; do not duplicate their existing baked placements.
6. Use `airport/metadata.json` as the canonical local coordinate/collision/navigation source. The `navigation/` directory provides convenient extracts. The manifest overrides outdated version-specific filenames inside historical metadata notes.
7. Port the logic from `runtime/viewer.js` into the host game. Reference modules are included, but not independently plug-and-play. The host owns player, camera, sound, renderer, frame timing, terrain, input mapping and vehicle/traffic registry.
8. Review `tests/validation.json` and run the included Node regression scripts. These are standalone model/runtime tests, not tests of integration into Vice Horizons.

## Key controls in the standalone preview

WASD walk, mouse look, Shift sprint, Space jump, E interact/boarding pass, K optional luggage drop, T walking camera, C flight camera, W/S aircraft throttle, arrows flight controls (Down nose up), F flaps, G gear, P parking brake, Space brakes, U request/cancel pushback, J bridge recall, X exit aircraft, Space parachute deployment, R recovery while parachuting. The main game may remap inputs while retaining behavior.

## Scope and limitations

The standalone retains existing airport-site ground surfaces. Do not import its fallback exterior world surface or replace the main project's landscape. Where existing terrain/landscape/scrub mesh groups overlap the host map, selectively omit those groups, preserve the actual airport surfaces, and match the ground grade and road seams. No new terrain outside the airport was authored in V27. No integration into the host repository has been performed. Aircraft LOD1/2 are visual-only approximations and omit interiors; use LOD0 and original collision/physics for player-accessible aircraft. Software-rendered Chromium tests are not a hardware performance benchmark. There are no autonomous arrivals or replenishment, secondary cockpit controls are largely decorative, and the asset quality is still below GTA VI.
