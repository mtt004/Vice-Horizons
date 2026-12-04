# Porto Ventura International V27

The airport occupies the existing southwest airport site. Its origin is (-6200, 11.5, 3260), with a -0.07 radian Three.js yaw and no rescaling. The existing island engine renders its own terrain and scenery. The supplied runway, taxiways, landside roads, terminal, aircraft, and airport operations are loaded into the same scene.

## Playing

Take one of the three island approaches, park outside the terminal and press **F** to get out. Press **C** or use the camera button to switch between first-person and third-person walking views. Drag to look around.

Press **E** at check-in, security, passport control and the assigned boarding gate. Follow the signs and walk through when the barrier opens. Checking a suitcase is optional. Pick it up with **E** and check it at a counter with **K**.

Follow the on-screen airport prompt. At the end of the authorised jet bridge, press **E** to board and **E** again when **Take pilot seat** appears. **F** is the vehicle entry and exit key, including direct aircraft entry from the apron.

In the cockpit, **W** requests pushback at the stand and accelerates forward when clear. **S** slows you on the ground and backs up at taxi speed once stopped. In the air **W/S** controls throttle. **Left/Right** steers on the ground and banks in the air, **Down** raises the nose, and **Up** lowers it. **Space** brakes, **U** requests or cancels pushback, **B** toggles parking brakes, **G** controls the landing gear, and **C** switches cockpit and chase views.

Press **F** while airborne to bail out. The camera switches to third person. Press **E** when you are ready to deploy. You stay in freefall until then, so leave enough altitude for the canopy to inflate. Use **A/D** or **Left/Right** to steer and **W/S** or **Up/Down** to adjust the glide. The empty aircraft continues under its own momentum and leaves a wreck after impact.

## Development

Run `python scripts/pack-airport-v27.py` to rebuild derived models from the hash-verified supplied assets. It excludes the preview landscape and emits spatial tiles, aircraft LODs and shared textures. Run `npm run build:standalone` to rebuild the launcher and the local airport population worker, and `npm test` for site, terminal, road and flight regressions.

Launch the standalone game over HTTP with `python -m http.server 8000 --bind 127.0.0.1` from the game folder. Open the root `vice-horizons.html`. All assets and dependencies are local.

Scheduled aircraft taxi out, circle Monte Horizon and land back at Porto Ventura International. They take off roughly every 116 seconds while the runway is clear. A blocked runway delays departures or sends arriving aircraft around. After landing, aircraft taxi back into the departure queue.
