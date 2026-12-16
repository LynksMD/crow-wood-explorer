/**
 * Everything you hear that isn't a one-off game event (those are src/game/sfx.js):
 *
 *  - the listener: at the player's head, facing where the camera looks;
 *  - ambience beds by zone (src/audio/surfaces.js zoneAt): birdsong that thickens in the woods
 *    and goes quiet in the rain, wind across the open park, and road traffic that gets nearer
 *    and brighter as you walk towards the main road. Muffled while you're in a car. The rain
 *    itself is the weather's (sfx.rain), on the same Ambience bus;
 *  - footsteps for the player, other players and the locals, on the surface underfoot
 *    (grass, paving, gravel, earth, wood) with a splash when it's wet; a thud on landing;
 *  - engines for cars other players are driving, positioned at the car;
 *  - menu music while the menu is open (it fades out when you start playing), and menu clicks;
 *  - N mutes / unmutes; the sound sliders live on the menu (SoundSettings).
 *
 * Per frame: update(dt). Cheap: zones are cached per 12 m cell, surfaces per metre, and the
 * beds are re-aimed four times a second.
 */
import * as THREE from 'three';
import { whenReady, prepareSoon, running, out, setListener, toggleMute, duckMusic, muffleAmbience, analyser } from './mixer.js';
import { preload, loopSource, startLoop, load, loadedNames } from './assets.js';
import { surfaceAt, zoneAt } from './surfaces.js';
import { sfx } from '../game/sfx.js';

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const BEDS = ['amb-birds', 'amb-wind', 'amb-traffic'];
const HEAR_STEPS = 40; // other people's footsteps carry this far (m)

export class Soundscape {
  constructor({ world, player, camera, weather = null, online = null, npcs = [], vehicles = null, interiors = null, menu = null, hud = null, input = null }) {
    Object.assign(this, { world, player, camera, weather, online, npcs, vehicles, interiors, menu, hud, input });
    this.zone = null; // the last outdoor zone (indoors, the player is in a room away from the map)
    this.walkers = new Map(); // character → { half, dist, airborne, airT, last }
    this.remoteEngines = new Map(); // remote player id → engine
    this.bedT = 0;
    this.beds = null;
    this.music = null; // { src, gain, on } while the menu music is loaded
    this._fwd = new THREE.Vector3();
    this._up = new THREE.Vector3();
    this._ear = new THREE.Vector3();
    this.steps = { count: 0, last: null }; // (for tools/perf/soundtest.mjs)
    preload();
    whenReady(() => this.startBeds());
    prepareSoon(); // (the AudioContext: made after the loading screen, see mixer.js whenReady)
    this.hookMenuSounds();
  }

  /** What's going on, for the console and tools/perf/soundtest.mjs. */
  stats() {
    const an = analyser();
    let peak = 0, rms = 0;
    if (an) {
      const buf = new Float32Array(an.fftSize);
      an.getFloatTimeDomainData(buf);
      for (const v of buf) { peak = Math.max(peak, Math.abs(v)); rms += v * v; }
      rms = Math.sqrt(rms / buf.length);
    }
    const db = (v) => (v > 0 ? Math.round(20 * Math.log10(v) * 10) / 10 : -Infinity);
    return {
      running: running(),
      loaded: loadedNames(),
      beds: this.beds ? BEDS.filter((n) => this.beds[n].src) : [],
      music: this.music?.src ? (this.music.on ? 'on' : 'fading') : 'off',
      mix: this.mix,
      steps: { ...this.steps },
      remoteEngines: this.remoteEngines.size,
      peakDb: db(peak), rmsDb: db(rms),
    };
  }

  /* ---------------------------------------------------------------- per frame */

  update(dt) {
    if (this.input?.wasPressed('KeyN')) this.hud?.toast(toggleMute() ? 'Sound off (N to turn it back on)' : 'Sound on');
    if (!running()) return; // not unlocked yet (or no Web Audio)
    const p = this.player;
    // ears at the player's head, facing where the camera looks (driving: the player rides in the car)
    this.camera.getWorldDirection(this._fwd);
    this._up.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
    this._ear.set(p.position.x, p.position.y + 1.6, p.position.z);
    setListener(this._ear, this._fwd, this._up);

    this.bedT -= dt;
    if (this.bedT <= 0) { this.bedT = 0.25; this.aimBeds(); }
    this.updateMusic();
    this.footsteps(dt);
    this.otherCars(dt);
  }

  /* ---------------------------------------------------------------- ambience */

  startBeds() {
    if (this.beds) return;
    const a = out('ambience').context;
    const beds = {};
    for (const name of BEDS) {
      const gain = a.createGain(); gain.gain.value = 0.0001;
      const filter = a.createBiquadFilter();
      filter.type = name === 'amb-wind' ? 'highpass' : 'lowpass';
      filter.frequency.value = name === 'amb-wind' ? 60 : 16000;
      filter.connect(gain).connect(out('ambience'));
      beds[name] = { gain, filter, src: null };
    }
    this.beds = beds;
    for (const name of BEDS) load(name).then(() => this.attachBed(name));
  }

  attachBed(name) {
    const bed = this.beds?.[name];
    if (!bed || bed.src) return;
    const src = loopSource(name);
    if (!src) return;
    src.connect(bed.filter);
    startLoop(src); // from a random point, so the beds never line up the same way twice
    bed.src = src;
    this.bedT = 0;
  }

  /** Targets for the three beds from where you are, the weather and what you're doing. */
  bedMix() {
    const p = this.player.position;
    const inside = !!this.interiors?.inside;
    if (!inside || !this.zone) this.zone = zoneAt(this.world, p.x, p.z);
    const z = this.zone;
    const w = this.weather;
    const rain = w ? clamp01(w.rain) : 0, cloud = w ? clamp01(w.overcast ?? 0) : 0;
    const menuOpen = !!this.menu?.isOpen;
    const quiet = menuOpen ? 0.55 : 1; // under the menu music
    return {
      zone: z,
      birds: (0.16 + 0.5 * z.woods + 0.1 * z.open) * (1 - 0.85 * rain) * (1 - 0.45 * z.street) * (1 - 0.3 * cloud) * quiet,
      wind: (0.07 + 0.3 * z.open + 0.14 * z.woods) * (1 + 0.6 * cloud) * quiet,
      windHigh: 60 + z.woods * 500, // in the woods: the hiss of leaves, not the rumble across a field
      traffic: (0.04 + 0.6 * z.traffic ** 1.5) * quiet,
      trafficBright: 350 + 6000 * z.traffic ** 2, // far roads are a low rumble
      // indoors (a shop, the pub) or in a car, the outside world, rain included, is muffled
      muffle: inside ? [450, 0.5] : this.vehicles?.active ? [900, 0.8] : [20000, 1],
    };
  }

  aimBeds() {
    const b = this.beds;
    if (!b) return;
    const m = this.bedMix();
    this.mix = m; // (window.game.sound.mix, for tuning)
    const t = b['amb-birds'].gain.context.currentTime, T = 1.2;
    b['amb-birds'].gain.gain.setTargetAtTime(Math.max(0.0001, m.birds), t, T);
    b['amb-wind'].gain.gain.setTargetAtTime(Math.max(0.0001, m.wind), t, T);
    b['amb-wind'].filter.frequency.setTargetAtTime(m.windHigh, t, T);
    b['amb-traffic'].gain.gain.setTargetAtTime(Math.max(0.0001, m.traffic), t, T);
    b['amb-traffic'].filter.frequency.setTargetAtTime(m.trafficBright, t, T);
    muffleAmbience(...m.muffle);
  }

  /* ---------------------------------------------------------------- footsteps */

  footsteps(dt) {
    const p = this.player;
    const frame = (this.stepFrame = (this.stepFrame || 0) + 1);
    const wet = this.weather ? clamp01(this.weather.wetness ?? 0) : 0;
    const onFoot = !this.vehicles?.active && !p.attached && p.object.visible;
    if (onFoot) this.walk(p.character, p.position, p.speed, p.grounded, wet, null, dt);
    else this.walkers.delete(p.character);
    // other players: positional, while they're near and on foot
    if (this.online?.active) {
      for (const r of this.online.remotes.values()) {
        if (!r.character || r.carId !== null || r.ride || !r.object.visible) continue;
        if (r.object.position.distanceToSquared(p.position) > HEAR_STEPS * HEAR_STEPS) continue;
        this.walk(r.character, r.object.position, r.speed, true, wet, r.object.position, dt);
      }
    }
    for (const n of this.npcs) {
      if (!n.character || n.object.position.distanceToSquared(p.position) > 25 * 25) continue;
      this.walk(n.character, n.object.position, n.speed ?? 0, true, wet, n.object.position, dt, 0.75);
    }
    // forget walkers not heard for a few seconds (players who left, NPCs out of earshot), so the
    // map doesn't keep every character ever met; a returning walker just starts a fresh cycle
    if (frame % 120 === 0) for (const [c, s] of this.walkers) if (frame - s.frame > 180) this.walkers.delete(c);
  }

  /**
   * One walker: a step each time the walk cycle puts a foot down (half a cycle of
   * Character.phase), or every stride if the character has no walk cycle. `at` is null for the
   * player (not positional).
   */
  walk(character, pos, speed, grounded, wet, at, dt, scale = 1) {
    let s = this.walkers.get(character);
    if (!s) { s = { half: null, dist: 0, airborne: false, airT: 0, last: pos.clone(), frame: 0 }; this.walkers.set(character, s); }
    s.frame = this.stepFrame;
    const moved = Math.hypot(pos.x - s.last.x, pos.z - s.last.z);
    s.last.copy(pos);
    if (moved > 5) { s.half = null; s.dist = 0; return; } // teleported
    const above = pos.y - this.world.heightAt(pos.x, pos.z);
    const indoors = !at && this.interiors?.inside;
    const play = (strength) => {
      const surface = indoors ? 'hard' : surfaceAt(this.world, pos.x, pos.z, above);
      if (!at) { this.steps.count++; this.steps.last = surface; }
      (at ? sfx.at(at, { ref: 2, max: HEAR_STEPS }) : sfx).step(surface, strength * scale, wet);
    };
    // landing
    if (!grounded) { s.airborne = true; s.airT += dt; return; }
    if (s.airborne) {
      s.airborne = false;
      if (s.airT > 0.25) { play(1); setTimeout(() => play(0.8), 45); }
      s.airT = 0;
    }
    const strength = clamp01(0.3 + speed / 9);
    // A walk cycle that isn't turning while we move (a character style without one) → strides.
    const phase = character.phase;
    if (typeof phase === 'number' && phase !== s.phase) s.still = 0;
    else if (speed > 0.6) s.still = (s.still || 0) + dt;
    s.phase = phase;
    if (typeof phase === 'number' && (s.still || 0) < 0.5) {
      const half = Math.floor(phase / Math.PI);
      if (s.half !== null && half !== s.half && speed > 0.6) play(strength);
      s.half = half;
      s.dist = 0;
    } else {
      s.half = null;
      s.dist += moved;
      const stride = 0.55 + speed * 0.07;
      if (speed > 0.6 && s.dist > stride) { s.dist = 0; play(strength); }
    }
  }

  /* ---------------------------------------------------------------- other players' cars */

  otherCars() {
    const live = new Set();
    if (this.online?.active && this.vehicles) {
      for (const r of this.online.remotes.values()) {
        if (r.carId === null || r.away) continue;
        const v = this.vehicles.live?.get(r.carId); // (read only: vehicle(id) would create it)
        if (!v || v.driver !== r.id || (v.bike && !v.type.electric && !v.type.petrol)) continue; // (no engine on a push bike)
        live.add(r.id);
        const pos = { x: v.state.x, y: (v.group?.position.y ?? 0) + 0.6, z: v.state.z };
        let e = this.remoteEngines.get(r.id);
        if (!e) {
          const me = this.player.position;
          if ((me.x - pos.x) ** 2 + (me.y - pos.y) ** 2 + (me.z - pos.z) ** 2 > 140 * 140) continue;
          e = { engine: v.type.electric ? sfx.motor({ pos }) : v.type.petrol ? sfx.moto({ pos }) : sfx.engine({ pos }), speed: 0, bike: v.bike };
          this.remoteEngines.set(r.id, e);
        }
        const speed = Math.abs(r.speed || 0);
        const accel = speed - e.speed;
        e.speed = speed;
        // no gearbox data over the network: revs from speed, load from speeding up
        const gear = Math.min(3, Math.floor(speed / 7));
        const squeal = clamp01(((v.state.sliding || 0) - 3) / 5.5) * clamp01(speed / 5);
        if (e.bike && v.type.electric) e.engine.set(speed / v.type.top, clamp01(0.25 + accel * 4));
        else if (e.bike) e.engine.set(clamp01(0.15 + ((speed / v.type.top) * 4.4 % 1) * 0.8), clamp01(0.25 + accel * 4)); // (five gears, roughly)
        else e.engine.set(clamp01(0.15 + (speed - gear * 7) / 9 + gear * 0.08), clamp01(0.25 + accel * 4), squeal || 0);
        e.engine.setPosition(pos);
      }
    }
    for (const [id, e] of this.remoteEngines) if (!live.has(id)) { e.engine.stop(); this.remoteEngines.delete(id); }
  }

  /* ---------------------------------------------------------------- music and menus */

  updateMusic() {
    const open = !!this.menu?.isOpen;
    if (open && !this.music) {
      this.music = { loading: true };
      load('music-menu').then(() => {
        const src = loopSource('music-menu');
        if (!src) { this.music = null; return; }
        const a = src.context, gain = a.createGain();
        gain.gain.value = 0.0001;
        src.connect(gain).connect(out('music'));
        src.start(0, src.loopStart); // from the top
        this.music = { src, gain, on: false };
      });
    }
    const m = this.music;
    if (!m?.src || m.on === open) return;
    m.on = open;
    const t = m.src.context.currentTime;
    m.gain.gain.cancelScheduledValues(t);
    m.gain.gain.setTargetAtTime(open ? 0.8 : 0.0001, t, open ? 0.6 : 0.9);
    duckMusic(1);
    clearTimeout(m.stopT);
    if (!open) {
      // well faded after 5 s: stop it (next time the menu opens it starts again from the top)
      m.stopT = setTimeout(() => {
        if (this.music !== m || m.on) return;
        m.src.stop(); m.gain.disconnect(); this.music = null;
      }, 5000);
    }
  }

  hookMenuSounds() {
    const el = document.getElementById('menu');
    if (!el) return;
    let hovered = null;
    const target = (e) => e.target.closest?.('button, [role="option"], .char-card, input[type="range"]');
    el.addEventListener('pointerover', (e) => {
      const t = target(e);
      if (t === hovered) return;
      hovered = t;
      if (t && !t.disabled && t.type !== 'range') sfx.ui('select');
    });
    el.addEventListener('click', (e) => {
      const t = e.target.closest?.('button');
      if (!t || t.disabled) return;
      sfx.ui(/back|leave|close/i.test(t.id || t.className) ? 'back' : /create|join|freeroam|resume|start/i.test(t.id) ? 'confirm' : 'click');
    });
    // keyboard: arrows move the focus between cards
    el.addEventListener('focusin', (e) => {
      const t = target(e);
      if (!t || t === hovered || e.target.matches(':hover')) return;
      hovered = t;
      sfx.ui('switch');
    });
  }
}
