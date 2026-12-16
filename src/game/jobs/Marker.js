import * as THREE from 'three';

/** A job's "go here": a column of orange light with a ring on the ground. One each for every job to share. */
export class Marker {
  constructor(scene, world) {
    this.world = world;
    const glow = (opacity) => new THREE.MeshBasicMaterial({ color: '#ff9d2e', transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 40, 24, 1, true).translate(0, 20, 0), glow(0.22));
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.75, 1, 32).rotateX(-Math.PI / 2), glow(0.85));
    for (const m of [this.beam, this.ring]) {
      m.name = 'job-marker';
      m.renderOrder = 4;
      scene.add(m);
    }
    this.show(null);
  }

  /** at: { x, z }, or null for nowhere. */
  show(at) {
    this.beam.visible = this.ring.visible = !!at;
    if (!at) return;
    const y = this.world.heightAt(at.x, at.z) + 0.08;
    for (const m of [this.beam, this.ring]) { m.position.set(at.x, y, at.z); m.updateMatrixWorld(); }
  }
}
