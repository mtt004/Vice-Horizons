# Monte Carlo V19

Monte Carlo replaces Punta Montaña on the north coast. Follow Monte Carlo Coast Road from Coral Bay to Boulevard d Italie. The city keeps the source metre scale and rotates 180 degrees to bring its harbour onto the north-facing coast. The area retains the existing island beyond a 230 m terrain blend. The imported city footprint runs from local X -2,200 to 1,610 m and local Z -855 to 780 m. The outer survey area stays in the original archive.

Vice Horizons uses its existing terrain, water, player movement, and vehicle systems. The terrain height field is derived from the V19 collision terrain. The road surface query uses the supplied road triangles. Smaller structural collision bounds and tree trunks use the existing broadphase. Large structural envelopes stay inactive because they can span streets.

The region loads 128 m cells with limited packed GLB requests, shared textures, and instanced proxies. Original models replace the proxies near the player and leave memory as the player travels away. Each of the 826 boats retains its source identity, placement and individual collision hull. Harbour traffic, boat physics and candidate spawns are disabled. The supplied road network has 132 provisional components and 277 unresolved endpoints. The Coral Bay connection supports manually driven vehicles. Internal road geometry is visible on the atlas and remains outside autonomous routing.

The extracted production package is the build input. Run `python scripts/pack-monte-carlo.py <extracted-v19-directory> public/monte-carlo-v19` from the game folder, then `npm run build:standalone`. Open the game with its existing local HTTP launch procedure. The HTML explorer is a separate visual reference. Source and licence notes are in the region's asset folder.
