import * as THREE from 'three';

/**
 * The turntable on the character select screen: one character at a time, slowly turning
 * (drag to spin it yourself). It has its own small WebGL canvas so it doesn't disturb the
 * game's renderer, and it only draws while the character screen is open.
 *
 * thumbnail(id) renders a still for the character grid when there's no portrait.png yet.
 */
export class CharacterPreview {
  constructor(canvas, library) {
    this.canvas = canvas;
    this.library = library;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(28, 1, 0.1, 50);

    this.scene.add(new THREE.HemisphereLight('#dfeeff', '#4a5a3c', 1.6));
    const key = new THREE.DirectionalLight('#fff3e0', 2.6);
    key.position.set(2.5, 4, 3);
    key.castShadow = true;
    key.shadow.mapSize.set(512, 512);
    Object.assign(key.shadow.camera, { left: -1.5, right: 1.5, top: 2.5, bottom: -0.5, near: 0.5, far: 12 });
    const rim = new THREE.DirectionalLight('#bfe0ff', 1.4);
    rim.position.set(-3, 3, -3);
    this.scene.add(key, rim);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(0.9, 48).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.28 }));
    ground.receiveShadow = true;
    this.scene.add(ground);

    this.instances = new Map(); // id -> Character (preview copies, separate from the game's)
    this.current = null;
    this.yaw = Math.PI - 0.5; // models face -z, the camera looks from +z: turn them round to face it
    this.spin = 0.35; // rad/s
    this.running = false;
    this.last = 0;
    this.dragging = null;

    canvas.addEventListener('pointerdown', (e) => {
      this.dragging = { x: e.clientX, yaw: this.yaw };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (this.dragging) this.yaw = this.dragging.yaw + (e.clientX - this.dragging.x) * 0.012;
    });
    const up = () => { this.dragging = null; };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
  }

  async instance(id) {
    if (!this.instances.has(id)) this.instances.set(id, this.library.create(id));
    return this.instances.get(id);
  }

  /** Shows this character (loads it the first time). */
  async show(id) {
    this.wanted = id;
    const c = await this.instance(id);
    if (this.wanted !== id) return; // picked another one while this was loading
    if (this.current) this.scene.remove(this.current.object);
    this.current = c;
    this.scene.add(c.object);
    c.object.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    this.frame(c.def.height || 1.75);
    this.draw(0);
  }

  frame(h, aspect = this.aspect()) {
    const fov = THREE.MathUtils.degToRad(this.camera.fov);
    const fit = Math.max(h * 1.12, (h * 0.75) / aspect);
    const dist = fit / 2 / Math.tan(fov / 2);
    this.camera.position.set(0, h * 0.58, dist);
    this.camera.lookAt(0, h * 0.5, 0);
  }

  aspect() {
    return (this.canvas.clientWidth || 1) / (this.canvas.clientHeight || 1);
  }

  resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    if (this.canvas.width !== Math.round(w * this.renderer.getPixelRatio())) this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.current) this.frame(this.current.def.height || 1.75);
  }

  draw(dt) {
    if (!this.current) return;
    if (!this.dragging) this.yaw += this.spin * dt;
    this.current.update(dt, { speed: 0, camera: this.camera, facing: this.yaw });
    this.renderer.render(this.scene, this.camera);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.resize();
    this.last = performance.now();
    const loop = (t) => {
      if (!this.running) return;
      const dt = Math.min(0.05, (t - this.last) / 1000);
      this.last = t;
      this.resize();
      this.draw(dt);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  /** A still of the character (a three-quarter view), as an image URL, for the character grid. */
  async thumbnail(id, w = 160, h = 200) {
    const c = await this.instance(id);
    const keep = { current: this.current, size: this.renderer.getSize(new THREE.Vector2()), aspect: this.camera.aspect };
    if (this.current) this.scene.remove(this.current.object);
    this.scene.add(c.object);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // head and shoulders
    const ht = c.def.height || 1.75;
    this.camera.position.set(0, ht * 0.86, ht * 1.1);
    this.camera.lookAt(0, ht * 0.8, 0);
    c.update(0.016, { speed: 0, camera: this.camera, facing: Math.PI - 0.45 });
    this.renderer.render(this.scene, this.camera);
    const url = this.canvas.toDataURL('image/png');
    this.scene.remove(c.object);
    this.current = keep.current;
    if (this.current) this.scene.add(this.current.object);
    if (keep.size.x) this.renderer.setSize(keep.size.x, keep.size.y, false);
    this.camera.aspect = keep.aspect;
    this.camera.updateProjectionMatrix();
    if (this.current) this.frame(this.current.def.height || 1.75);
    return url;
  }
}
