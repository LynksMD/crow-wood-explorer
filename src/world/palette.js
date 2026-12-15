/** Colours used for the ground texture, minimap and 3D world. Tweak freely. */
export const AREA_COLORS = {
  base: '#a7b783',
  residential: '#a0b27c',
  grass: '#8dbb5c',
  park: '#86b955',
  wood: '#5f8f3f',
  scrub: '#7aa04f',
  pitch: '#6eac49',
  playground: '#c9a47a',
  cemetery: '#97b583',
  allotments: '#a3a062',
  commercial: '#c6beb2',
  industrial: '#bab2b2',
  construction: '#c5b394',
  parking: '#8e8e8c',
  school: '#c2bc9e',
  water: '#6aa2d4',
  sand: '#e1d09b',
  farmland: '#bfc27c',
  plaza: '#c3bdb3',
};

/**
 * Multiplier on the lit ground, its patches and the grass blades: real turf has an albedo of
 * ~0.1–0.2 and is a little blue-green next to the painted map colours below.
 */
export const TURF_TINT = [0.8, 0.8, 0.9];

/** Natural surface colours for the 3D ground (darker than the minimap's, like real turf / soil). */
export const GROUND_COLORS = {
  base: '#6e8738',
  residential: '#6a8633',
  grass: '#6a8932',
  park: '#688a30',
  wood: '#6f6a48',
  scrub: '#62773c',
  pitch: '#648c2e',
  playground: '#688a30',
  cemetery: '#62803f',
  allotments: '#6e6a40',
  commercial: '#8d8981',
  industrial: '#86827d',
  construction: '#86775c',
  parking: '#6c6c6a',
  school: '#6b7d4a',
  water: '#40607a',
  sand: '#b9a87c',
  farmland: '#808450',
  plaza: '#938e86',
};

export const ROAD_COLORS = {
  major: '#55575c',
  minor: '#5d5f63',
  service: '#6a6b6d',
  path: '#c9c2b4',
  dirt: '#a88b66',
  track: '#9c8a6c',
  pavement: '#bcb8ae',
  marking: '#f1efe6',
  rail: '#7a6f66',
};

export const MAP_ROAD_COLORS = {
  major: '#fbe08a',
  minor: '#ffffff',
  service: '#f3f1ec',
  path: '#e9e1cf',
  dirt: '#cdb58f',
  track: '#cdb58f',
};

export const WALL_COLORS = ['#a6604a', '#b4704f', '#8f4c3c', '#9b5a44', '#e4d9c4', '#d6c7aa', '#c9c1b2', '#b9634a'];
export const ROOF_COLORS = ['#4b5058', '#555a62', '#6e3c30', '#5d4840', '#3f444b', '#7a4636'];
export const FLAT_ROOF_COLORS = ['#7d7b78', '#6f6d6b', '#8a8783'];
