/**
 * Keyboard, mouse and touch input.
 *  - move: {x, y} in [-1, 1] (x = right, y = forward)
 *  - run, jump flags
 *  - camera orbit deltas from mouse drag / touch drag / Q,E keys
 */
export class Input {
  constructor(dom) {
    this.dom = dom;
    this.keys = new Set();
    this.pressed = new Set(); // keys pressed since last frame
    this.orbit = { dx: 0, dy: 0 };
    this.zoom = 0;
    this.joystick = { x: 0, y: 0, active: false };
    this.enabled = true;

    window.addEventListener('keydown', (e) => {
      // typing in a text field (chat, lobby, account forms) never moves you or fires a keybind
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement || e.target?.isContentEditable) return;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());

    // Mouse drag to look around (any button), wheel to zoom.
    let dragging = false, lastX = 0, lastY = 0;
    dom.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse') return;
      dragging = true;
      lastX = e.clientX; lastY = e.clientY;
      dom.setPointerCapture(e.pointerId);
    });
    dom.addEventListener('pointermove', (e) => {
      if (!dragging || e.pointerType !== 'mouse') return;
      this.orbit.dx += e.clientX - lastX;
      this.orbit.dy += e.clientY - lastY;
      lastX = e.clientX; lastY = e.clientY;
    });
    const stop = (e) => { if (e.pointerType === 'mouse') dragging = false; };
    dom.addEventListener('pointerup', stop);
    dom.addEventListener('pointercancel', stop);
    dom.addEventListener('contextmenu', (e) => e.preventDefault());
    dom.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom += Math.sign(e.deltaY); }, { passive: false });

    this.setupTouch();
  }

  setupTouch() {
    const stick = document.getElementById('joystick');
    const knob = document.getElementById('joystick-knob');
    let stickId = null, lookId = null, cx = 0, cy = 0, lx = 0, ly = 0;
    const R = 50;
    let pinch = null;

    this.dom.addEventListener('touchstart', (e) => {
      document.body.classList.add('touch');
      for (const t of e.changedTouches) {
        if (t.clientX < window.innerWidth * 0.45 && stickId === null) {
          stickId = t.identifier;
          cx = t.clientX; cy = t.clientY;
          stick.style.left = `${cx - 60}px`;
          stick.style.top = `${cy - 60}px`;
          stick.classList.add('active');
          this.joystick.active = true;
        } else if (lookId === null) {
          lookId = t.identifier;
          lx = t.clientX; ly = t.clientY;
        }
      }
      if (e.touches.length === 2 && stickId === null) {
        const [a, b] = e.touches;
        pinch = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      }
      e.preventDefault();
    }, { passive: false });

    this.dom.addEventListener('touchmove', (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === stickId) {
          let dx = t.clientX - cx, dy = t.clientY - cy;
          const d = Math.hypot(dx, dy);
          if (d > R) { dx *= R / d; dy *= R / d; }
          knob.style.transform = `translate(${dx}px, ${dy}px)`;
          this.joystick.x = dx / R;
          this.joystick.y = -dy / R;
        } else if (t.identifier === lookId) {
          this.orbit.dx += (t.clientX - lx) * 1.4;
          this.orbit.dy += (t.clientY - ly) * 1.4;
          lx = t.clientX; ly = t.clientY;
        }
      }
      if (pinch !== null && e.touches.length === 2) {
        const [a, b] = e.touches;
        const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        this.zoom += (pinch - d) * 0.03;
        pinch = d;
      }
      e.preventDefault();
    }, { passive: false });

    const end = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === stickId) {
          stickId = null;
          this.joystick.x = this.joystick.y = 0;
          this.joystick.active = false;
          knob.style.transform = '';
          stick.classList.remove('active');
        }
        if (t.identifier === lookId) lookId = null;
      }
      if (e.touches.length < 2) pinch = null;
    };
    this.dom.addEventListener('touchend', end);
    this.dom.addEventListener('touchcancel', end);
  }

  get move() {
    if (!this.enabled) return { x: 0, y: 0 };
    const k = this.keys;
    let x = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    let y = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    if (this.joystick.active) { x = this.joystick.x; y = this.joystick.y; }
    const len = Math.hypot(x, y);
    return len > 1 ? { x: x / len, y: y / len } : { x, y };
  }

  get run() {
    return this.enabled && (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || Math.hypot(this.joystick.x, this.joystick.y) > 0.92);
  }

  /** A key press from an on-screen button (touch screens). */
  press(code) {
    if (this.enabled) this.pressed.add(code);
  }

  /** True once per key press. */
  wasPressed(code) {
    return this.enabled && this.pressed.has(code);
  }

  /** Keyboard camera rotation (Q/E) in radians per second, sign only. */
  get keyOrbit() {
    if (!this.enabled) return 0;
    return (this.keys.has('KeyQ') ? 1 : 0) - (this.keys.has('KeyE') ? 1 : 0);
  }

  consume() {
    const o = { dx: this.orbit.dx, dy: this.orbit.dy, zoom: this.zoom };
    this.orbit.dx = this.orbit.dy = 0;
    this.zoom = 0;
    return o;
  }

  /** Call once at the end of every frame. */
  endFrame() {
    this.pressed.clear();
  }
}
