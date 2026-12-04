// Some older fixtures use CommonJS require() calls inside their tests.
const fs = require('node:fs');
const { transformSync } = require('esbuild');
require.extensions['.ts'] = (module, filename) => {
  const source = fs.readFileSync(filename, 'utf8');
  const compiled = transformSync(source, { loader: 'ts', format: 'cjs', target: 'es2022', sourcefile: filename });
  module._compile(compiled.code, filename);
};
require('../src/game/world.test.ts');
require('../src/game/v4.test.ts');
require('../src/game/v5.test.ts');
require('../src/game/v6.test.ts');
require('../src/game/v7.test.ts');

require('../src/game/v8.test.ts');

require('../src/game/v9.test.ts');
require('../src/game/v10.test.ts');

require('../src/game/v11.test.ts');

require('../src/game/v12.test.ts');
require('../src/game/v13.test.ts');
require('../src/game/wantedSystem.test.ts');
require('../src/game/walking.test.ts');
require('../src/game/personModel.test.ts');
require('../src/game/pedestrianSystem.test.ts');
require('../src/game/emergencyTraffic.test.ts');
require('../src/game/policeSearch.test.ts');
require('../src/game/policeNavigation.test.ts');
require('../src/game/policeDispatch.test.ts');
require('../src/game/policeRoadDriving.test.ts');
require('../src/game/trafficModels.test.ts');
require('../src/game/vehicleDamage.test.ts');
require('../src/game/vehicleContact.test.ts');
require('../src/game/vehicleAccess.test.ts');
require('../src/game/trafficBoarding.test.ts');
require('../src/game/streetFrontage.test.ts');
require('../src/game/portoStreetPhysics.test.ts');
require('../src/game/portoPlacement.test.ts');
require('../src/game/portoRoads.test.ts');
require('../src/game/activitySystem.test.ts');
require('../src/game/airportFlight.test.ts');

require('../src/game/airportV27Site.test.ts');
require('../src/game/airportOperations.test.ts');
require('../src/game/airportAirside.test.ts');
require('../src/game/airportMotion.test.ts');
require('../src/game/monteCarlo.test.ts');
require('../src/game/trafficPopulation.test.ts');
