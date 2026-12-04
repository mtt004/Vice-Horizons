/** Deterministic, culturally coherent low-rise architecture for the island's settlements.
 * No scenery RNG state is shared with traffic, terrain, or the chunk streamer.
 */
export type MediterraneanRoofStyle = 'gable' | 'hip' | 'cross-gable' | 'terrace';
export type MediterraneanCharacter = 'historic' | 'city' | 'harbour' | 'village' | 'villa' | 'resort' | 'industrial';
export type MediterraneanArchetype = 'oldtown' | 'modern' | 'villa' | 'mansion' | 'resort' | 'warehouse';

export interface MediterraneanBuildingSpec {
  character: MediterraneanCharacter;
  floors: number;
  floorHeight: number;
  width: number;
  depth: number;
  height: number;
  roofStyle: MediterraneanRoofStyle;
  roofColor: number;
  facadeColor: number;
  shutterColor: number;
  windowBays: number;
  windowWidth: number;
  windowHeight: number;
  /** In local house coordinates; always inside the facade footprint. */
  doorOffset: number;
  balconyBay: number;
  balconyFloors: number;
  hasAwning: boolean;
  hasArches: boolean;
  hasChimney: boolean;
}

/** Independently salted 32-bit FNV1a derivatives prevent one feature altering another. */
function sample(id: string, salt: string): number {
  const value = `${id}/${salt}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x7feb352d);
  hash ^= hash >>> 15;
  return (hash >>> 0) / 4294967296;
}

export function getMediterraneanCharacter(districtId: string, archetype: MediterraneanArchetype): MediterraneanCharacter {
  if (archetype === 'warehouse') return 'industrial';
  switch (districtId) {
    case 'ciudad-vieja': case 'las-brisas': return 'historic';
    case 'downtown': return 'city';
    case 'eastern-city': return 'harbour';
    case 'marina': return 'harbour';
    case 'west-suburbs': case 'north-suburbs': return 'villa';
    case 'valle-verde-town': case 'san-isidro': case 'rio-claro-town': case 'el-pinar-town': return 'village';
    default: return archetype === 'villa' || archetype === 'mansion' ? 'villa' :
      archetype === 'resort' ? 'resort' : 'village';
  }
}

export function makeMediterraneanBuilding(
  parcelId: string,
  districtId: string,
  archetype: MediterraneanArchetype,
): MediterraneanBuildingSpec {
  const character = getMediterraneanCharacter(districtId, archetype);
  const ranges: Record<MediterraneanCharacter, { minFloors: number; maxFloors: number; minWidth: number; maxWidth: number; minDepth: number; maxDepth: number }> = {
    historic:   { minFloors: 2, maxFloors: 5, minWidth: 8.3, maxWidth: 12.8, minDepth: 12.2, maxDepth: 18.0 },
    city:       { minFloors: 3, maxFloors: 6, minWidth: 11.2, maxWidth: 17.5, minDepth: 13.5, maxDepth: 20.0 },
    harbour:    { minFloors: 2, maxFloors: 5, minWidth: 10.0, maxWidth: 16.2, minDepth: 12.4, maxDepth: 19.0 },
    village:    { minFloors: 1, maxFloors: 3, minWidth: 9.0, maxWidth: 15.2, minDepth: 11.0, maxDepth: 17.0 },
    villa:      { minFloors: 1, maxFloors: 2, minWidth: 14.5, maxWidth: 23.0, minDepth: 13.0, maxDepth: 21.0 },
    resort:     { minFloors: 2, maxFloors: 4, minWidth: 16.0, maxWidth: 28.0, minDepth: 14.0, maxDepth: 23.0 },
    industrial: { minFloors: 1, maxFloors: 2, minWidth: 24.0, maxWidth: 38.0, minDepth: 16.0, maxDepth: 27.0 },
  };
  const cfg = ranges[character];
  const floors = cfg.minFloors + Math.floor(sample(parcelId,'floors') * (cfg.maxFloors - cfg.minFloors + 1));
  const floorHeight = 3.15 + sample(parcelId, 'storey-height') * 0.30;
  const width = cfg.minWidth + sample(parcelId,'frontage') * (cfg.maxWidth - cfg.minWidth);
  const depth = cfg.minDepth + sample(parcelId,'depth') * (cfg.maxDepth - cfg.minDepth);
  const height = character === 'industrial' ? 7.8 + sample(parcelId,'shed-height') * 5.6 : floors * floorHeight + 0.45;
  const roofRoll = sample(parcelId,'roof-style');
  const roofStyle: MediterraneanRoofStyle = roofRoll < (character === 'historic' ? 0.10 : 0.06) ? 'terrace'
    : roofRoll < 0.34 ? 'gable'
    : roofRoll < 0.82 ? 'hip' : 'cross-gable';
  const windowBays = Math.max(2, Math.min(5, Math.round(width / (character === 'historic' ? 3.35 : 3.6))));
  const doorBay = Math.floor(sample(parcelId,'door-position') * windowBays);
  const doorOffset = ((doorBay + 0.5) / windowBays - 0.5) * width * 0.83;
  return {
    character, floors, floorHeight, width, depth, height,
    roofStyle: character === 'industrial' ? 'terrace' : roofStyle,
    roofColor: Math.floor(sample(parcelId,'roof-color') * 5),
    facadeColor: Math.floor(sample(parcelId,'facade-color') * 12),
    shutterColor: Math.floor(sample(parcelId,'shutter-color') * 5),
    windowBays,
    windowWidth: 1.15 + sample(parcelId,'window-width') * 0.58,
    windowHeight: 1.45 + sample(parcelId,'window-height') * 0.40,
    doorOffset,
    balconyBay: Math.floor(sample(parcelId,'balcony-position') * windowBays),
    balconyFloors: character === 'village' || character === 'villa' ? 1 : 1 + Math.floor(sample(parcelId,'balcony-floors') * 3),
    hasAwning: character === 'historic' || character === 'harbour' || (character === 'city' && sample(parcelId,'shop-awning') > 0.3),
    hasArches: (character === 'historic' || character === 'harbour' || character === 'resort') && sample(parcelId,'arch') > 0.55,
    hasChimney: sample(parcelId, 'chimney') > 0.24,
  };
}
