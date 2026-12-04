# Vice Horizons — Porto Ventura

Porto Ventura replaces the former city centre and Ciudad Vieja. The game opens on Corso dei Cantieri. Drive to the island via the North, Marina or Seaport approach, or press **M** to view the atlas.

Start a local web server in the extracted project folder with `python -m http.server 8000 --bind 127.0.0.1` and open [Vice Horizons](http://127.0.0.1:8000/vice-horizons.html). The game starts on **Low** for integrated graphics. Press **C** from chase view to see the supplied BMW cockpit. Stop, press **F** to exit the car, and use **WASD** to approach an open doorway on foot. **E** still works at marked businesses.

Press **R** to recover to a clear road position and return to chase view. If the browser restores an interrupted WebGL context, driving resumes on Low.

The original production assets and adapter are under `public/porto-ventura`. See the [integration and validation notes](docs/porto-ventura.md).

---

# Vice Horizons — Island Streets and Police Pursuit

Follow the [local launch instructions](FREE_ROAM.md) and choose **Enter Island**. The island includes narrower historic streets, new coastal and mountain links, and marked urban crossings. Press **M** for the island atlas.

- **WASD** drives or walks. Press **F** to get out of or enter a stopped vehicle.
- Press **E** when an activity prompt appears. Bakeries and markets offer courier jobs, garages repair vehicle damage, and occasional roadside requests appear while driving. The atlas marks businesses and active stops.
- Police can pursue onto navigable terrain and continue on foot from a stopped cruiser. A building can break line of sight, and stopping beside a road can still lead to detention.

Run `npm test` for the game simulation suite and `npm run test:traffic` for the traffic simulation check. Use `npm run build:standalone` to regenerate the standalone page.

---

# Vice Horizons — On-Foot Free Roam

See [walking, vehicle switching and controls](FREE_ROAM.md). Earlier releases follow below.

---

# Vice Horizons — Police Response Update

See [the current controls and police response](POLICE_RESPONSE.md). Earlier release notes follow below.

---

# Vice Horizons v13 — Free-Drive Realism Update

See [Play and build the current version](FREE_DRIVE_REALISM.md). The sections below document earlier releases.

---

# Vice Horizons v11 — Mediterranean Visual Benchmark

**Play:** Extract the complete ZIP. In its root folder run `python -m http.server 8000` and visit
`http://localhost:8000/vice-horizons.html`. The standalone runtime, its split
`three.module.js` + `three.core.js` files, environmental helpers and assets are all included.
**No npm installation or internet connection is required for the standalone game.**

**Historic detail benchmark:** Open M (World Map), select **Ciudad Vieja**, and visit the
**Plaza de los Naranjos** area. The new modular masonry, open balcony ironwork,
window reveals, louvered shutters and ceramic details concentrate within a
300 × 300 m area around the plaza on Medium or High quality. Visit the square
for cafés, market stalls, bicycles, planters and benches. Other areas still use
v10's lower-detail Mediterranean modular buildings; no gameplay systems were removed.

**Quality:** High adds roof ridges, flower boxes and denser slats; Medium keeps
major three-dimensional façade details; Low retains the fast v10 shells.
Day/night window and streetlamp glow follows the existing time cycle.
Pedestrians now use independently moving sculpted limbs and varied shoes/hair.

**Documentation:** [`V11_VISUAL_OVERHAUL.md`](V11_VISUAL_OVERHAUL.md) lists implemented
systems, exact source changes, measured CPU-only comparisons, verification and
unfinished AAA-quality requirements. This is an **incremental visual-quality
upgrade, not photorealistic or GTA 6 visual parity**. Actual GPU FPS remains
unmeasured because the available headless browser has no WebGL context.

---

# Vice Horizons v10 — Organic Mediterranean City

**Play:** Extract this whole ZIP, open PowerShell in `vice-horizons-v10`, run
`python -m http.server 8000` (or `py -m http.server 8000`), and visit
**http://localhost:8000/vice-horizons.html**. Keep `public/vendor` and
`public/assets` next to the game. Three.js is included locally; npm is not
required to play.

The v10 city generator creates the entire historic-looking road network in a
**single deterministic pass**, with settlement anchors selected by harbour,
market, terrain, coast and accessibility, then buildings and paths based on
that unified road graph. There is no rectangular local-street grid.
Existing major master-map roads remain as geographical constraints.

**New in v10:** Four historical growth stages resolved together, curved
geography-aware local roads, four widths and speed limits, dirt tracks,
connected irregular pedestrian lanes and housing parcels, proper approach
cutbacks at junctions, bridges landing on real island roads, and repaired
bridge containment on shore.

**Controls:** WASD drive, Space handbrake, C camera, M map, T weather,
R respawn, Escape pause. The first three-stop delivery activity is retained.

For verification and caveats, read `V10_ORGANIC_CITY_NOTES.md`.

---

# Vice Horizons v9 — Map-driven Mediterranean Metropolis

**Playable browser entry:** `vice-horizons.html` at the project root, or
`public/vice-horizons.html`. The same v9 game is in both, and the Three.js runtime
is bundled locally. No npm install or internet connection is required to play.

1. Extract the entire ZIP; keep the `public/` folder with its `vendor/` and `assets/` directories.
2. Open PowerShell in the extracted game folder.
3. Run `python -m http.server 8000` (or `py -m http.server 8000`).
4. Open **http://localhost:8000/vice-horizons.html**.

**Controls:** WASD drive, Space handbrake, C camera, M map, T weather, R respawn,
Escape pause. The HUD has **Start Delivery Job**, a three-checkpoint driving activity.
To compare with the supplied top-down artwork: open M, then choose the reference
map modes. Buildings now occupy much more of the historic and central city.

**What v9 adds:** 358 map-constrained local road edges; interior pedestrian
passages; a much denser low-rise Mediterranean city; distant city silhouettes;
7 mapped parks/plazas; 5 harbour/marina facilities; and a first driving-job loop.
See [`V9_METROPOLIS_NOTES.md`](V9_METROPOLIS_NOTES.md) for verified metrics, files
changed, known limitations and testing details.

---

# Vice Horizons v7 — Caribbean Open-World Driving

A 20 × 20 km Three.js / TypeScript driving game with procedural terrain, road corridors,
road-shaped junctions, road-oriented neighbourhoods, signal-controlled lane-following traffic, improved roadside detail, day/night atmosphere, and realistic driving physics.

## Start driving

For the provided self-contained gameplay page (Three.js library loads from the internet):

```bash
cd public
python -m http.server 8000
```

Open http://localhost:8000/vice-horizons.html.

For the React/Vite development version, run `npm install && npm run dev` from the project root.
The usual commands `npm run lint` and `npm run build` require installed dependencies.

- Drive: W/A/S/D (A = left, D = right, controls unchanged)
- Driving handling: Balanced (default), Simulation or Accessible from the HUD dropdown
- Handbrake: Space
- Camera: C
- Map: M
- Respawn: R
- Pause: Escape

See **IMPLEMENTATION_NOTES.md** for the original road-first upgrade and **DRIVING_UPGRADE_NOTES.md** for the driving upgrade, handling presets, benchmarks, and verification limits.

## Realism v3 (traffic and environment)

The v3 upgrade adds lane-level AI traffic, A* destinations, junction signals and reservations,
vehicles with lights and wheel detail, road pavements, stop markings, mountain barriers, and
instanced building facade modules. See **REALISM_V3_NOTES.md** for changes, tests and limitations.


## V4 collision, traffic and weather upgrade

See `REALISM_V4_NOTES.md` for the actual changes, test results and known limitations. Play using `public/vice-horizons.html`. Press **T** to choose Auto, Dry or Rain; click **Debug** to view exact building hitboxes. The original WASD driving directions are unchanged.


## Latest v5 upgrade

See [`REALISM_V5_NOTES.md`](REALISM_V5_NOTES.md) for the improved passing-car hitboxes, steering, 214 km/h benchmark, real-scene wet-road highlights, procedural traffic/body detail, facade modules, independently damped wheels and pavement pedestrians.

**Play:** Extract ZIP, enter `public`, run `python -m http.server 8000`, open `http://localhost:8000/vice-horizons.html`. Internet is needed for the external Three.js module.

## Latest v6 — Reference map reconstruction

The new v6 geographic dataset is modelled from the source island artwork rather than expanding the old circular city or smoothing random roads. The main southern city has seven mapped districts; the airport is a complete facility; the coast uses a 106-point trace; and 18 more connected roads bring the road network to 60 edges.

**Compare with the original:** Open the map with **M** and select Split, Overlay, Original or Generated. The overlay remains available; its artwork crop is now registered to the original 20 km grid. The ZIP includes `MAP_ALIGNMENT_PREVIEW.png` and `MAP_GEOMETRY_DIAGNOSTICS.json` for independent review.

See [`V6_MAP_RECONSTRUCTION_NOTES.md`](V6_MAP_RECONSTRUCTION_NOTES.md) for implementation, tests, limits and running instructions. The default standalone game remains `public/vice-horizons.html`.


## v7 — Island reconstruction and anti-skid

- More faithful reference-derived coastal outlines and repositioned island landmarks, with 12 additional mapped settlement polygons.
- Selective-braking ESC, ABS-like grip-limited braking and traction control, with an ESP-on/intervention HUD indicator.
- Reference map **Difference** mode highlights missing land (blue) and extra land (orange).
- See `V7_IMPLEMENTATION_NOTES.md`, `V7_COAST_METRICS.json` and `V7_REFERENCE_TRACE_PREVIEW.png`.

Start the portable HTML: extract this ZIP, `cd public`, run `python -m http.server 8000`, then open `http://localhost:8000/vice-horizons.html`. Three.js is loaded from a CDN and requires internet access.

## v8 — Mediterranean Cities (previous release)

The historic centre and downtown are now low-rise Mediterranean districts, with seeded architectural roof/facade variations, new connected historic streets, improved frontage density, stone sidewalks, traditional lamps, balconies, shutters, a pedestrian piazza and world-wide collision regression checks. Read `V8_MEDITERRANEAN_NOTES.md` for exact changes and limits.

**Simplest launch:** open PowerShell in the extracted ZIP folder, run `python -m http.server 8000`, then visit **http://localhost:8000/vice-horizons.html**. The playable file is also under `public/vice-horizons.html`. Internet access is needed for pinned Three.js modules.

## Version 12: Vector Atlas & Road Connectivity

Both the standalone HTML and React interface have a scalable canvas-vector minimap and full atlas. The world-road network has selective local links, fewer redundant dead ends, more canonical junctions and travel-time-aware traffic routing. See `V12_VECTOR_ROADS_NOTES.md` for implementation details, verified test results and remaining intersection issues.

## Version 13 — Reliability and World Structure

This archive includes the v13 reliability update, preserving v12 gameplay and adding a lane-aware route planner, physically single-track private lanes, bounded vector-map building-footprint caching, map loading in small batches, real enclosed-block extraction, extended pedestrian walks, a scenery frame-work budget and partial intersection repair.

**Important:** The stricter road-crossing audit still reports unresolved apparent crossings; multi-arm junction reconstruction, real WebGL/FPS validation and clean Vite build verification remain unfinished. See `V13_RELIABILITY_NOTES.md` for implementation details and regression evidence.

For the playable offline standalone: run `python -m http.server 8000` in the extracted project directory and visit `http://localhost:8000/vice-horizons.html`.
