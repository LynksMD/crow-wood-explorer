import { sfx } from '../sfx.js';
import { clock } from './format.js';

const TEAM = ['Red', 'Blue'];
const OUT_RESET = 2.5; // s the ball can be out of the cage before it comes back to the middle

/**
 * Football in the cage, two teams (2v2, 2v1 or 1v1). The ball is the lobby's shared ball,
 * simulated by the ball host's game as always; that game also spots when it goes in a goal
 * and tells the server, which checks it and keeps the score. Red defends the first goal.
 * Everyone goes back to their own half for each kick-off.
 */
export class CageMode {
  static TEAM = TEAM;

  /** The two goal mouths: [[x, z], [x, z]]. */
  static goals(world) {
    const gs = world.cage?.goals;
    if (!gs || gs.length !== 2) return null;
    return gs.map((g) => [Math.round(g.x * 100) / 100, Math.round(g.z * 100) / 100]);
  }

  constructor(games) {
    this.kind = 'cage';
    this.games = games;
    this.g = null;
    this.kicked = null; // the kick-off we've already gone to our spot for
    this.goalSent = false;
    this.outFor = 0;
  }

  get me() {
    return this.games.myId;
  }

  get team() {
    return this.g ? this.g.teams.findIndex((t) => t.includes(this.me)) : -1;
  }

  get isBallHost() {
    return this.games.football.net?.role === 'host';
  }

  state(g, prev) {
    this.g = g;
    const games = this.games;
    for (const [id, r] of games.online.remotes) {
      const t = g.teams.findIndex((x) => x.includes(id));
      r.badge = t >= 0 ? TEAM[t] : null;
    }
    // each kick-off: everyone to their own half, the ball to the middle
    const key = `${g.score.join('-')}:${g.phase === 'kickoff'}`;
    if (g.phase === 'kickoff' && this.kicked !== key) {
      this.kicked = key;
      this.goalSent = false;
      this.toKickoff(g);
      if (prev?.k !== 'cage' || prev.phase === 'over') games.hud.banner(`Cage football: you're ${TEAM[this.team]}`, `Score in the far goal · first to 5 · ${clock(g.left)}`, this.team === 0 ? 'cpu' : 'you', 3000);
    }
    if (g.phase === 'play' && prev?.phase === 'kickoff') sfx.whistle();
  }

  toKickoff(g) {
    const games = this.games, world = games.world, goals = world.cage?.goals;
    const t = this.team;
    if (!goals || t < 0) return;
    const mine = goals[t], k = g.teams[t].indexOf(this.me);
    const depth = 5 + k * 3.5, across = k % 2 ? -2.2 : 2.2;
    const x = mine.x + mine.nx * depth + mine.dx * across, z = mine.z + mine.nz * depth + mine.dz * across;
    const other = goals[1 - t];
    games.player.teleport(x, z, Math.atan2(-(other.x - x), -(other.z - z)));
    games.online.travelled();
    const fb = games.football;
    fb.ball.place(fb.home[0], fb.home[1]); // (the ball host's ball is the real one; this is just so it looks right at once)
    fb.correction?.set(0, 0, 0);
  }

  event(e) {
    if (e.e !== 'goal') return;
    const games = this.games, ours = e.team === this.team;
    if (ours) sfx.win(); else sfx.pointLost();
    // confetti from the goal it went in, in the scorers' colours (Red defends goal 0)
    games.football.goalConfetti?.(e.g ?? 1 - e.team, e.team === 0 ? ['#d8402f', '#e86a5c', '#f4f4f0', '#f2c230'] : ['#2f66c8', '#5b8ee0', '#f4f4f0', '#f2c230']);
    games.hud.banner(ours ? 'GOAL!' : `${TEAM[e.team]} score`, `${TEAM[0]} ${e.score[0]}–${e.score[1]} ${TEAM[1]}`, ours ? 'you' : 'cpu', 2400);
  }

  update(dt) {
    const g = this.g, games = this.games, fb = games.football;
    if (!g) return '';
    fb.serverGoals = g.phase !== 'over'; // the cage's goals are the server's to call (see event)
    // the ball host's game watches the goals and the touchlines
    if (this.isBallHost && g.phase === 'play' && fb.frame) {
      const b = fb.ball.position, goals = games.world.cage.goals;
      if (!this.goalSent) {
        goals.forEach((gl, i) => {
          const rx = b.x - gl.x, rz = b.z - gl.z;
          const along = rx * gl.dx + rz * gl.dz, behind = -(rx * gl.nx + rz * gl.nz);
          const h = b.y - games.world.heightAt(b.x, b.z);
          if (!this.goalSent && Math.abs(along) < gl.half - 0.08 && behind > 0.25 && behind < 1.5 && h < gl.height) {
            this.goalSent = true;
            games.online.sendBallNow?.();
            games.send({ a: 'goal', g: i });
          }
        });
      }
      this.outFor = fb.frame.inside(b.x, b.z, -1.5) ? 0 : this.outFor + dt;
      if (this.outFor > OUT_RESET) {
        this.outFor = 0;
        fb.resetBall();
        games.hud.toast('Out! Back to the middle.');
      }
    }
    if (g.phase === 'kickoff') return 'Kick-off…';
    return '';
  }

  info() {
    const g = this.g;
    if (!g || g.phase === 'over') return null;
    const t = this.team;
    const names = (k) => g.teams[k].map((id) => this.games.who(id)).join(' & ');
    return {
      title: `${TEAM[0]} ${g.score[0]} – ${g.score[1]} ${TEAM[1]}`,
      lines: [`${TEAM[0]}: ${names(0)}`, `${TEAM[1]}: ${names(1)}`, t >= 0 ? `You're ${TEAM[t]}: score in the far goal` : ''].filter(Boolean),
    };
  }

  dispose() {
    this.games.football.serverGoals = false;
    for (const r of this.games.online.remotes.values()) r.badge = null;
  }
}
