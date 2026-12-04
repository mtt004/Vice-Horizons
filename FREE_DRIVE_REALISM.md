# Vice Horizons v13 · Free-Drive Realism Update

This build focuses on exploration and driving around the Mediterranean island. It includes a playable offline launcher and the game source.

## Play

From the extracted `vice-horizons-v13-reliability` folder, start a local server.

```powershell
python -m http.server 8000 --bind 127.0.0.1
```

Open [Vice Horizons](http://127.0.0.1:8000/vice-horizons.html) and choose **Enter Island**. Three.js and the runtime assets are included. A browser with WebGL 2 and hardware acceleration gives the best experience.

- **WASD** drives. **Space** operates the handbrake.
- **C** cycles cameras, including the driver cockpit.
- **T** cycles automatic, dry and rainy weather.
- **M** opens the atlas. Choose a district to drive there.
- **R** returns the car to a nearby road. **Esc** opens pause.
- The three graphics presets balance visual detail and browser performance.

## What changed

- Cloud cover follows the weather. Water responds to moving light and view angle. Medium and High offer physical shadows on supported hardware.
- Intersections retain their asphalt colour. A shared system paints lane boundaries and centre lines and leaves historic paving free of duplicate lines.
- Stone and dirt have their own dry and wet handling. On startup and respawn, the car aligns with the selected direction and uses a suitable lane where possible.
- The driver cockpit now has pillars, a dashboard and a steering wheel. Traffic signals have separate lenses in a directional housing.
- The standalone minimap keeps a fixed layout size and opens the atlas. The standalone HUD focuses on free driving.

## Build and check

Run `npm ci`, then `npm test` and `npm run lint`. Run `npm run build:standalone` to rebuild both offline launchers with local Three.js. Run `npm run build` for the React production build.

The island-wide road layout remains v13. The supplemental geometry audit still flags 42 crossings for classification. This update changes how streets look and feel without changing their topology.
