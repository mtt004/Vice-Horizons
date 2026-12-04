# Dynamic traffic

The simulation derives civilian demand from eligible lane metres, road class, district, weather, local events and the game clock. A game day starts at 06:00 in the demand model. Morning and evening commuter peaks are weaker on weekends. The Debug button displays current demand, traffic counts, rejected spawn searches, the BMW passenger-car share and renderer statistics.

Use DEFAULT_FLEET_WEIGHTS in src/game/trafficPopulation.ts to tune the passenger and specialist pools. The BMW and the generic saloon split the default passenger pool equally. Freight areas increase the probability of trucks within the specialist pool.

The full supplied BMW file is retained under source-assets/vehicles. Run `python scripts/pack-bmw-e46.py <master.glb>` from the game folder to regenerate the player exterior and the two instanced traffic LODs. The packer uses NumPy. Browser builds reference only the generated gameplay models in public/assets/e46. The BMW uses the game's existing vehicle interaction and cockpit systems.

Moving vehicles use junction reservations and host lane rules. Nearby cars provide collision bodies for the player. Remote vehicles advance at lower update rates and retain their identities while in the virtual area. The independently managed parked fleet uses roadside spaces and the existing V27 marked car park.
