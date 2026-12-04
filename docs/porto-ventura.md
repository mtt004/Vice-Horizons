# Porto Ventura integration

Porto Ventura uses one rigid transform shared by the renderer, road graph, map, terrain, collision and interiors. The production origin sits at island coordinates (100, 0, 4100) with a +0.55 radian Three.js yaw. Source metres remain metres. A 200 metre perimeter blend reconciles island grades and shoreline with the authored city. The existing river keeps its upstream course and rejoins the coast east of Porto.

The canonical graph imports 228 vehicle roads with their authored elevations and directed turns. Three pedestrian passages remain on the vector map and supplied walking layer. The North, Marina and Seaport approaches connect Porto’s graph to the surrounding island. The North approach has at-grade junctions with Calle de las Flores, Gran Vía Oeste, the Western Inner Ring and Avenida del Mercado. The Marina approach connects with Calle del Puerto. The Seaport approach follows the coast and its deck is graded above the imported terrain. The minimap and atlas show continuous routes from the island into Porto’s street network.

The supplied scheduler and worker feed the existing Three.js scene. The renderer shares the production atlases, frustum-culls batches, limits index ranges by screen-space detail and crossfades HLOD proxies into structural geometry. Optional façade components refine independently. The original GPU asset bytes are under `public/porto-ventura`; the Three.js worker wrapper is a separate additional file. The original download ZIP remains intact.

Collision is independent of the visible LOD. Vehicles and police check facade outlines based on the production collision footprints. On foot, the original room, door, stair and obstacle data constrain movement inside the authored city. Room visuals stream before doorway entry. The production kit supplies outdoor surfaces and passages and room navigation. General NPC behavior still uses the host pedestrian system.

## Checks

- `npm test` runs the host and integration suite. `npm run test:traffic` runs the host traffic smoke test.
- `node public/porto-ventura/tests/regression.mjs` and `node public/porto-ventura/tests/loader.mjs` exercise the supplied assets, scheduler and worker.
- `npm run build:standalone` regenerates the local launchers. `npm run build` creates the Vite production build.
