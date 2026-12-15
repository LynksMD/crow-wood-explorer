/**
 * Species archetypes for a UK municipal park and the estate around it (env-vegetation →
 * species-archetypes.md). Each one is a growth table, ported from the structured-ash method in
 * threejs-procedural-vegetation: per branch level a length, emergence angle, child count,
 * where the children start along the parent, gnarliness, tropism and ring resolution.
 *
 * Levels: 0 = trunk, 1 = limbs (scaffold branches), 2 = branches, 3 = twigs. Arrays are
 * indexed by level. `children[i]` is how many laterals a level-i branch grows; `start[i]`,
 * `angle[i]` and `length[i]` describe level-i branches themselves. `cont[i]`: a level-i
 * branch also continues straight on from its tip as a level-(i+1) branch (the terminal
 * continuation of the ash method: it is what keeps crowns irregular rather than candelabras).
 * `shape`: how much shorter children get towards the parent's tip (dome > 0, cone ≈ 1).
 * Leaf cards are sprigs (a twig tip with its leaves) painted in trees/sprites.js; `perTwig` of
 * them sit on the outer part of every final-level branch, the last at its tip.
 *
 * Old species names (young, lime, poplar, conifer, bush) are kept: location.config.json and
 * park.js place trees by those names.
 */
export const SPECIES = {
  // English oak: short trunk splitting into heavy, sinuous, wide-angled limbs; broad dome
  oak: {
    height: 12, trunk: { length: 2.7, radius: 0.36, flare: 0.75, roots: 5 },
    levels: 3, children: [5, 4, 3], cont: [true, true, false],
    start: [0, 0.62, 0.25, 0.3], angle: [0, 64, 52, 48], length: [0, 5.6, 2.6, 1.0],
    radius: [0, 0.6, 0.55, 0.55], gnarl: [0.03, 0.2, 0.22, 0.25], up: [0, 0.02, 0.03, 0.04], droop: [0, 0.03, 0.05, 0.04],
    shape: 0.45, sections: [8, 7, 5, 3], segments: [10, 7, 4, 3],
    leaf: { cell: 'oak', len: 1.23, wid: 1.1, perTwig: 5, up: 0.55 }, tint: '#f2f6e4', bark: '#c9bdb0',
  },
  // Sycamore: taller clean trunk, ascending limbs, dense domed crown of big palmate leaves
  sycamore: {
    height: 14, trunk: { length: 3.4, radius: 0.32, flare: 0.6, roots: 4 },
    levels: 3, children: [5, 4, 3], cont: [true, true, false],
    start: [0, 0.6, 0.25, 0.3], angle: [0, 44, 46, 44], length: [0, 6.0, 2.6, 1.0],
    radius: [0, 0.6, 0.55, 0.55], gnarl: [0.025, 0.12, 0.16, 0.2], up: [0, 0.035, 0.03, 0.03], droop: [0, 0.02, 0.04, 0.04],
    shape: 0.45, sections: [8, 7, 5, 3], segments: [10, 7, 4, 3],
    leaf: { cell: 'sycamore', len: 1.17, wid: 1.05, perTwig: 5, up: 0.5 }, tint: '#e8f2d8', bark: '#d8d0c6',
  },
  // Ash: tall trunk, few ascending limbs, upturned branch tips, open airy crown of pinnate leaves
  ash: {
    height: 15, trunk: { length: 4.2, radius: 0.3, flare: 0.5, roots: 3 },
    levels: 3, children: [4, 3, 3], cont: [true, true, false],
    start: [0, 0.62, 0.3, 0.35], angle: [0, 36, 42, 40], length: [0, 6.4, 3.0, 1.1],
    radius: [0, 0.62, 0.55, 0.55], gnarl: [0.02, 0.12, 0.14, 0.18], up: [0, 0.04, 0.06, 0.07], droop: [0, 0.02, 0.05, 0.03],
    shape: 0.35, sections: [8, 7, 5, 3], segments: [10, 7, 4, 3],
    leaf: { cell: 'ash', len: 1.43, wid: 1.2, perTwig: 4, up: 0.6 }, tint: '#eaf4d8', bark: '#c6c2b8',
  },
  // Silver birch: slender white stem to the top, light ascending limbs, hanging twigs
  birch: {
    height: 12, trunk: { length: 10, radius: 0.17, flare: 0.35, roots: 0, taper: 0.88 },
    levels: 3, children: [9, 4, 2], cont: [false, true, false],
    start: [0, 0.3, 0.25, 0.4], angle: [0, 48, 40, 35], length: [0, 3.2, 1.4, 0.8],
    radius: [0, 0.5, 0.55, 0.6], gnarl: [0.03, 0.1, 0.14, 0.18], up: [0, 0.04, 0.0, -0.04], droop: [0, 0.03, 0.12, 0.25],
    shape: 0.8, sections: [10, 6, 4, 3], segments: [9, 6, 4, 3],
    leaf: { cell: 'birch', len: 0.78, wid: 0.62, perTwig: 4, up: -0.55 }, tint: '#ffffff', bark: '#f3f1ec', birch: true,
  },
  // Horse chestnut: stout trunk, limbs that sweep out and turn up, dense dome of big leaves
  chestnut: {
    height: 13, trunk: { length: 2.8, radius: 0.4, flare: 0.7, roots: 5 },
    levels: 3, children: [5, 4, 3], cont: [true, true, false],
    start: [0, 0.6, 0.25, 0.3], angle: [0, 58, 55, 45], length: [0, 5.6, 2.6, 0.9],
    radius: [0, 0.62, 0.55, 0.55], gnarl: [0.025, 0.14, 0.16, 0.2], up: [0, 0.02, 0.05, 0.06], droop: [0, 0.04, 0.07, 0.03],
    shape: 0.5, sections: [8, 7, 5, 3], segments: [10, 7, 4, 3],
    leaf: { cell: 'chestnut', len: 1.36, wid: 1.23, perTwig: 4, up: 0.5 }, tint: '#e4edd2', bark: '#b9aca0',
  },
  // Young lime (planted across the park's fields): straight stem, dense rounded crown
  lime: {
    height: 8, trunk: { length: 5.2, radius: 0.15, flare: 0.4, roots: 0, taper: 0.8 },
    levels: 2, children: [9, 5], cont: [true, false],
    start: [0, 0.4, 0.25], angle: [0, 50, 45], length: [0, 2.6, 1.0],
    radius: [0, 0.55, 0.55], gnarl: [0.02, 0.1, 0.16], up: [0, 0.03, 0.03], droop: [0, 0.03, 0.04],
    shape: 0.55, sections: [8, 5, 3], segments: [8, 5, 3],
    leaf: { cell: 'lime', len: 0.96, wid: 0.84, perTwig: 6, up: 0.5 }, tint: '#eef7da', bark: '#bdb2a4',
  },
  // Lombardy poplar: one tall stem with many short, steep branches (the bowling-green row)
  poplar: {
    height: 19, trunk: { length: 17.5, radius: 0.24, flare: 0.45, roots: 3, taper: 0.95 },
    levels: 2, children: [20, 4], cont: [false, true],
    start: [0, 0.08, 0.1], angle: [0, 22, 34], length: [0, 4.2, 1.6],
    radius: [0, 0.36, 0.5], gnarl: [0.015, 0.08, 0.12], up: [0, 0.05, 0.05], droop: [0, 0.0, 0.0],
    shape: 0.75, bulge: true, sections: [12, 5, 3], segments: [9, 4, 3],
    leaf: { cell: 'lime', len: 1.2, wid: 1.0, perTwig: 4, up: 0.8 }, tint: '#c9dab6', bark: '#c9c0b2',
  },
  // Young street / garden tree: thin stem, small open crown
  young: {
    height: 6.5, trunk: { length: 3.4, radius: 0.1, flare: 0.3, roots: 0, taper: 0.75 },
    levels: 2, children: [6, 4], cont: [true, false],
    start: [0, 0.45, 0.25], angle: [0, 42, 42], length: [0, 2.2, 0.9],
    radius: [0, 0.55, 0.55], gnarl: [0.02, 0.1, 0.14], up: [0, 0.04, 0.03], droop: [0, 0.02, 0.04],
    shape: 0.45, sections: [6, 5, 3], segments: [7, 5, 3],
    leaf: { cell: 'sycamore', len: 0.98, wid: 0.85, perTwig: 4, up: 0.5 }, tint: '#f0f7e2', bark: '#cfc6bb',
  },
  // Conifer (garden spruce / cypress): one stem to the top, whorled near-horizontal branches
  conifer: {
    height: 12, trunk: { length: 11.6, radius: 0.26, flare: 0.4, roots: 0, taper: 0.94 },
    levels: 2, children: [24, 4], cont: [false, false],
    start: [0, 0.1, 0.3], angle: [0, 78, 50], length: [0, 3.0, 0.9],
    radius: [0, 0.3, 0.5], gnarl: [0.01, 0.05, 0.1], up: [0, 0.0, 0.02], droop: [0, 0.035, 0.03],
    shape: 0.95, sections: [12, 4, 2], segments: [8, 4, 3],
    leaf: { cell: 'conifer', len: 1.1, wid: 0.94, perTwig: 3, up: 0.05, flat: true }, tint: '#ffffff', bark: '#b8a896',
  },
  // Hawthorn as a small tree (woods and scrub): short crooked trunk, dense twiggy crown
  hawthorn: {
    height: 5, trunk: { length: 1.3, radius: 0.13, flare: 0.5, roots: 0 },
    levels: 3, children: [5, 3, 2], cont: [true, true, false],
    start: [0, 0.6, 0.25, 0.3], angle: [0, 55, 50, 45], length: [0, 2.3, 1.0, 0.45],
    radius: [0, 0.6, 0.55, 0.6], gnarl: [0.06, 0.25, 0.25, 0.25], up: [0, 0.03, 0.02, 0.02], droop: [0, 0.03, 0.04, 0.03],
    shape: 0.4, sections: [5, 5, 3, 2], segments: [6, 5, 3, 3],
    leaf: { cell: 'hawthorn', len: 0.85, wid: 0.78, perTwig: 3, up: 0.5 }, tint: '#eef4e0', bark: '#a89e94',
  },
  // Shrub (hawthorn / blackthorn hedge form): many stems from one root crown, no trunk
  bush: {
    height: 1.8, trunk: { length: 0.12, radius: 0.06, flare: 0.2, roots: 0 }, multiStem: true,
    levels: 2, children: [6, 4], cont: [false, false],
    start: [0, 0.0, 0.25], angle: [0, 28, 48], length: [0, 1.5, 0.55],
    radius: [0, 0.55, 0.6], gnarl: [0.0, 0.18, 0.2], up: [0, 0.02, 0.02], droop: [0, 0.04, 0.04],
    shape: 0.3, sections: [1, 4, 2], segments: [5, 4, 3],
    leaf: { cell: 'hawthorn', len: 0.78, wid: 0.72, perTwig: 4, up: 0.6 }, tint: '#ffffff', bark: '#9c9288',
  },
};

/** How many baked variants each species gets (instances pick one by position). */
export const VARIANTS = 3;

const GENUS = {
  quercus: 'oak', acer: 'sycamore', fraxinus: 'ash', betula: 'birch', aesculus: 'chestnut', tilia: 'lime',
  populus: 'poplar', crataegus: 'hawthorn', prunus: 'hawthorn', sorbus: 'young', malus: 'young', carpinus: 'lime',
  fagus: 'oak', platanus: 'sycamore', salix: 'birch', alnus: 'birch', sambucus: 'bush', corylus: 'bush', ilex: 'bush',
  pinus: 'conifer', picea: 'conifer', abies: 'conifer', larix: 'conifer', taxus: 'conifer', cupressus: 'conifer', 'x cuprocyparis': 'conifer', chamaecyparis: 'conifer', thuja: 'conifer',
};
const COMMON = { oak: 'oak', sycamore: 'sycamore', maple: 'sycamore', ash: 'ash', birch: 'birch', chestnut: 'chestnut', lime: 'lime', linden: 'lime', poplar: 'poplar', hawthorn: 'hawthorn', cherry: 'young', rowan: 'young', willow: 'birch', alder: 'birch', pine: 'conifer', spruce: 'conifer', fir: 'conifer', yew: 'conifer', cypress: 'conifer', leylandii: 'conifer', holly: 'bush', hazel: 'bush', elder: 'bush' };

/**
 * Species from OpenStreetMap tags (genus, species, taxon, species:en, leaf_type), or undefined
 * when the tags don't say (the caller then picks by setting). Crow Wood's own OSM trees are
 * untagged today, but mappers add these tags often.
 */
export function speciesFromTags(t) {
  if (!t) return undefined;
  const sci = `${t.genus || ''} ${t.species || ''} ${t.taxon || ''}`.toLowerCase().trim();
  if (sci) for (const [g, s] of Object.entries(GENUS)) if (sci.startsWith(g) || sci.includes(` ${g}`)) return s;
  const en = `${t['species:en'] || ''} ${t['genus:en'] || ''} ${t['taxon:en'] || ''}`.toLowerCase();
  for (const [k, s] of Object.entries(COMMON)) if (en.includes(k)) return s;
  if (t.leaf_type === 'needleleaved') return 'conifer';
  return undefined;
}
