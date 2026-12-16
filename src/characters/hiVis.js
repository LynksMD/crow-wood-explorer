import * as THREE from 'three';

/** A hi-vis jacket over a cartoon character's outfit (top: 'blazer' with this jacket colour). */
export const HI_VIS = '#d6e43a';

/** Two silver reflective bands round a hi-vis jacket (the PCSOs, the park keeper). */
export function addHiVisBands(character) {
  if (!character.body) return;
  const m = new THREE.MeshStandardMaterial({ color: '#d9dde0', roughness: 0.35, metalness: 0.3 });
  for (const y of [0.95, 1.2]) {
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.238, 0.238, 0.035, 18, 1, true), m);
    band.scale.set(0.9, 1, 0.78);
    band.position.y = y;
    band.renderOrder = 10;
    character.body.add(band);
  }
}
