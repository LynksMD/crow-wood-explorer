/**
 * Small frame-rate / renderer readout (toggle with the ` key or open the page with ?fps).
 * Shows the average FPS and frame time over the last half second, the slowest frame,
 * draw calls and triangles for the whole frame (shadows + scene + post), render size
 * and quality level.
 */
const KEY = 'explorer.fps';

export class PerfOverlay {
  constructor(graphics) {
    this.graphics = graphics;
    this.el = document.createElement('div');
    this.el.id = 'perf';
    document.body.appendChild(this.el);
    let saved = null;
    try { saved = localStorage.getItem(KEY); } catch { /* private mode */ }
    this.setVisible(new URLSearchParams(location.search).has('fps') || saved === '1');
    this.frames = [];
    this.acc = 0;
    this.history = []; // last 60 s of half-second averages, for window.game.perf
  }

  setVisible(v) {
    this.visible = v;
    this.el.style.display = v ? 'block' : 'none';
    try { localStorage.setItem(KEY, v ? '1' : '0'); } catch { /* ignore */ }
  }

  toggle() {
    this.setVisible(!this.visible);
  }

  /** realDt: unclamped seconds since the last frame. */
  update(realDt) {
    this.frames.push(realDt);
    this.acc += realDt;
    if (this.acc < 0.5) return;
    const n = this.frames.length;
    const avg = this.acc / n;
    const worst = Math.max(...this.frames);
    this.frames.length = 0;
    this.acc = 0;
    this.last = { fps: 1 / avg, ms: avg * 1000, worstMs: worst * 1000 };
    this.history.push(this.last.fps);
    if (this.history.length > 120) this.history.shift();
    if (!this.visible) return;
    const s = this.graphics.stats();
    const fmt = (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(0)}k` : v);
    this.el.innerHTML =
      `<b>${this.last.fps.toFixed(0)} FPS</b> · ${this.last.ms.toFixed(1)} ms (worst ${this.last.worstMs.toFixed(0)})${s.targetFps ? ` · aim ${Math.round(s.targetFps)} (${s.refreshHz} Hz)` : ''}<br>` +
      `${s.calls} draws · ${fmt(s.triangles)} tris<br>` +
      `${s.width}×${s.height} (×${s.pixelRatio.toFixed(2)}${s.drs ? ` of ${s.maxPixelRatio.toFixed(2)}, auto` : ''}) · ${s.quality}`;
  }
}
