import * as THREE from 'three';
import { HI_VIS, addHiVisBands } from './hiVis.js';

/**
 * Who's in uniform, and what they wear: cartoon characters (cartoon.js) with a hat and a jacket put
 * on top. Nobody real.
 *
 * Another officer: add one to OFFICERS (how they look, and which uniform). Another uniform: add one
 * to UNIFORMS. Keep them easy to tell apart from across the street: PCSOs have a plain blue band on
 * the hat and a blue panel on the back; the police, when they come, get the black and white chequers.
 *
 *   hat       'cap' (peaked) | 'bowler'
 *   band      the hat's band: a colour, or 'chequers'
 *   jacket    its colour; bands: silver stripes round it
 *   panel     { text, color }: across the back, and small on the chest. Or null
 */
export const UNIFORMS = {
  pcso: { band: '#2f62c9', jacket: HI_VIS, bands: true, panel: { text: 'PCSO', color: '#1d3f8f' }, shirt: '#8fb4e0', tie: '#16181c', trousers: '#15171c', shoes: '#0c0c0e' },
  // (nobody wears it yet: for the police at higher wanted levels)
  police: { band: 'chequers', jacket: '#171b24', bands: false, panel: { text: 'POLICE', color: '#e8ecef', ink: '#11151d' }, shirt: '#f4f4f2', tie: '#16181c', trousers: '#15171c', shoes: '#0c0c0e' },
};

/** hair: { color, style: 'short' | 'bun' }. height in m. */
export const OFFICERS = {
  hale: { uniform: 'pcso', name: 'PCSO Hale', hat: 'cap', height: 1.82, skin: '#e7bf9f', hair: { color: '#2e2118', style: 'short' } },
  brennan: { uniform: 'pcso', name: 'PCSO Brennan', hat: 'bowler', height: 1.68, skin: '#f0cdb3', hair: { color: '#8a4b2a', style: 'bun' } },
};

/** The character (for Character.create) an officer is. */
export function officerDef(id, who = OFFICERS[id]) {
  const u = UNIFORMS[who.uniform], hair = who.hair.color;
  return {
    id: `officer-${id}`, name: who.name, style: 'cartoon', height: who.height, color: u.jacket,
    look: {
      skin: who.skin, eyes: '#5b6b78', brows: hair, hair: { style: 'short', color: hair },
      outfit: { top: 'blazer', jacket: u.jacket, shirt: u.shirt, tie: u.tie, trousers: u.trousers, shoes: u.shoes },
    },
  };
}

/** Puts an officer's hat, hair and jacket on their character. */
export function dress(character, id, who = OFFICERS[id]) {
  if (!character.body) return;
  const u = UNIFORMS[who.uniform];
  const kit = new THREE.Group();
  kit.add(hat(who.hat, u.band));
  if (who.hair.style === 'bun') kit.add(bun(who.hair.color));
  if (u.panel) kit.add(...panels(u.panel));
  kit.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.renderOrder = 10; } });
  character.body.add(kit);
  if (u.bands) addHiVisBands(character);
}

const STD = (color, roughness = 0.7) => new THREE.MeshStandardMaterial({ color, roughness });

function hat(kind, band) {
  const g = new THREE.Group(), felt = STD('#14161c', 0.85);
  const part = (geo, mat, y, z = 0, sz = 1) => { const m = new THREE.Mesh(geo, mat); m.position.set(0, y, z); m.scale.z = sz; g.add(m); return m; };
  const bandMat = band === 'chequers' ? new THREE.MeshStandardMaterial({ map: chequers(), roughness: 0.7 }) : STD(band, 0.6);
  if (kind === 'bowler') {
    part(new THREE.SphereGeometry(0.168, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), felt, 0.03).scale.y = 0.72;
    part(new THREE.CylinderGeometry(0.17, 0.172, 0.05, 20, 1, true), bandMat, 0.012);
    part(new THREE.CylinderGeometry(0.235, 0.225, 0.014, 22), felt, -0.016, 0, 1.06);
  } else {
    part(new THREE.CylinderGeometry(0.205, 0.165, 0.06, 20), felt, 0.065, -0.012);
    part(new THREE.CylinderGeometry(0.166, 0.166, 0.052, 20, 1, true), bandMat, 0.012);
    part(new THREE.CylinderGeometry(0.16, 0.16, 0.012, 18, 1, false, -Math.PI / 2 - 0.9, 1.8), STD('#0b0b0d', 0.35), -0.008, -0.045, 1.35).rotation.x = 0.12;
    part(new THREE.SphereGeometry(0.016, 8, 6), STD('#c9ced3', 0.35), 0.055, -0.185, 0.5); // the badge
  }
  g.position.y = 1.85;
  return g;
}

/** Hair tied up at the back, under the hat. */
function bun(color) {
  const g = new THREE.Group(), m = STD(color, 0.9);
  const back = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), m), knot = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 9), m);
  back.scale.set(0.15, 0.165, 0.15);
  back.position.set(0, 1.745, 0.028);
  knot.position.set(0, 1.72, 0.2);
  g.add(back, knot);
  return g;
}

/** What it says on the back, and a small one on the chest. */
function panels({ text, color, ink = '#ffffff' }) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 96;
  const x = c.getContext('2d');
  x.fillStyle = color; x.fillRect(0, 0, 256, 96);
  x.strokeStyle = ink; x.lineWidth = 5; x.strokeRect(6, 6, 244, 84);
  x.fillStyle = ink; x.font = '800 62px Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(text, 128, 51, 226);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshStandardMaterial({ map, roughness: 0.6 });
  const back = new THREE.Mesh(new THREE.PlaneGeometry(0.25, 0.094), mat);
  back.position.set(0, 1.335, 0.183);
  back.rotation.x = -0.09;
  const chest = new THREE.Mesh(new THREE.PlaneGeometry(0.085, 0.032), mat);
  chest.position.set(0.105, 1.31, -0.181);
  chest.rotation.set(0.05, Math.PI - 0.22, 0);
  return [back, chest];
}

/** Black and white squares, three rows of them, to go round a hat. */
function chequers() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 12;
  const x = c.getContext('2d');
  for (let j = 0; j < 3; j++) for (let i = 0; i < 32; i++) { x.fillStyle = (i + j) % 2 ? '#101114' : '#f2f3f4'; x.fillRect(i * 4, j * 4, 4, 4); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.NearestFilter;
  return t;
}
