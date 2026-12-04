# Vice Horizons · Police Response Update

The Mediterranean island has its own police response in free roam.

## Play

Open PowerShell inside the extracted game folder and start the local server.

```powershell
python -m http.server 8000 --bind 127.0.0.1
```

Open [Vice Horizons](http://127.0.0.1:8000/vice-horizons.html) and select **Enter Island**. Use WASD to drive, Space for the handbrake, C for cameras, M for the atlas and R to respawn when free to do so. Three.js ships with the game.

## How the response works

- Routine patrols use the existing street network, with more units near cities and harbours. As you drive, patrol coverage shifts ahead onto connected roads. Serious collisions dispatch a cruiser and can be reassigned if that unit gets stuck. Roadside crashes can receive an emergency response without adding a wanted level. A patrol that witnesses sustained dangerous driving can raise a wanted level.
- The roster grows across six wanted levels. Patrol cars, interceptors and response vans have their own acceleration and speed.
- Active units close on moving suspects and update their routes at junctions. A cruiser looks for an open adjacent lane before passing traffic and keeps checking for a clear merge. Straight road connections retain speed. Tight turns, rain and occupied lanes call for braking. An oncoming cruiser can turn early and briefly block the suspect's lane if the road and traffic leave room. If it misses that opportunity, it can turn around and resume pursuit when traffic clears. At two stars or above, cruisers can coordinate an intercept or make a controlled vehicle contact. Building and vehicle collisions still apply.
- Patrol cars can leave the pavement where the ground is drivable. When a wanted driver stops, officers can exit their cruiser, walk around obstacles and detain the driver on or off the road. If the suspect drives away, an officer can return to the cruiser and continue the chase. Flashing lights and a distance-based siren identify an active response.
- Airport parking arms respond to approaching cruisers. Officers on foot can also trigger the public terminal's automatic doors. Passenger checkpoints still require the normal boarding documents and screening.
- Civilian drivers slow down and move right when a patrol is approaching from behind and the road has room. They also yield at junctions. Responding units can pass a red signal after crossing traffic clears. Routine patrols and search units obey ordinary signals.
- The HUD shows the current level and the search countdown. The atlas remains available to view during a response. Destination jumps are disabled until the response ends.
- Break line of sight to start a search. The amber area on the minimap and atlas marks the last confirmed sighting. Patrols check nearby junctions and resume pursuit if they spot you again. Stay hidden until the timer expires or leave the marked area long enough to lose the response.
- An officer must reach a stopped suspect and maintain contact to detain them. Detention returns the player to the Porto Ventura spawn and resumes free drive.

## Development

Run `npm ci`, `npm test` and `npm run lint`. Use `npm run build:standalone` for the offline launcher or `npm run build` for the React production build. Run `node scripts/v12-road-audit.cjs` to check the same road graph used by police and civilian traffic.
