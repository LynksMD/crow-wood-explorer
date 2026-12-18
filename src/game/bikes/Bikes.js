import { headingToYaw } from '../../core/geo.js';
import { fitsAt, bodyCircles } from '../vehicleSim.js';
import { buildBike } from './model.js';
import { BIKE_TYPES, BIKE_FIRST_ID as FIRST_ID, BIKE_MAX as MAX } from './types.js';

/**
 * Bikes to ride (issue #44): push bikes, Sur-Rons and Talarias, mopeds and motorbikes, left where
 * you'd find them: outside the shops, the chippies and the pubs, and by the skate pad.
 * location.config.json → "bikes": each one is either
 *   { door: '<entrance id>', kind, color, accent?, along?, side? }  parked against the shop's front,
 *       beside its door (world.entrances: src/world/shopfronts.js collectEntrances), or
 *   { lat, lon, heading, kind, color }  put down at that spot (the skate pad).
 * kind: 'pedal' | 'surron' | 'talaria' | 'moped' | 'motorbike'; accent: a moped's delivery box; scheme: a
 * Sur-Ron's colours (src/game/bikes/surron.js SURRON_SCHEMES; `color` is only the fallback model's).
 * along: how far from the middle of the door to the middle of the bike (m; by default its near end is
 * DOOR_CLEAR off, so it's not in the way and F by it gets on the bike, not into the shop); side: which
 * way along the wall (+1 / -1, default +1; if that side's taken it tries the other).
 *
 * Each is a one-off vehicle of src/game/Vehicles.js (like Shep's van), so getting on and off, the
 * physics, other cars, and sharing them in a lobby all work as they do for a car. What's different
 * about a bike (the rider shows, it leans, hops or wheelies, rides up ramps, a hard knock throws you
 * off, a petrol one has to be hot-wired) hangs off `v.bike` there. A bike left about goes back to
 * its spot after a while, like a car. Ids are the config's order, so everyone in a lobby agrees.
 */

const DRAW_RANGE = 120; // m: further off than this they're a speck, so they're not drawn
const DOOR_CLEAR = 1.6; // m from the middle of the door to the near end of the bike (the door's F reaches 1.7 m: src/game/interiors)
const WALL_GAP = [0.75, 0.95, 1.15]; // m from the shop's front to the middle of the bike, nearest first
const ON_ROAD = (r) => r.kind === 'major' || r.kind === 'minor';
const LABEL = { pedal: 'the bike', surron: 'the Sur-Ron', talaria: 'the Talaria', moped: 'the moped', motorbike: 'the motorbike' };

export class Bikes {
  constructor({ vehicles, world, config, projection }) {
    this.vehicles = vehicles;
    this.ids = [];
    this.entries = []; // [{ id, slot, type, config }] (the Sur-Ron owners sit on theirs: Owners.js)
    this.missed = []; // (config entries with nowhere to go: a door that isn't on the map, or no room by it)
    const placed = [];
    (config.bikes || []).slice(0, MAX).forEach((b, i) => {
      const id = FIRST_ID + i, type = BIKE_TYPES[b.kind] || BIKE_TYPES.pedal;
      const spot = b.door ? byDoor(world, b, type, placed) : atSpot(world, projection, b, type);
      if (!spot) { this.missed.push(b.door || b.note || i); return; }
      placed.push({ ...spot, type });
      const slot = {
        id, x: spot.x, z: spot.z, rot: spot.yaw, van: false, color: b.color, colliders: [],
        custom: {
          label: LABEL[type.kind] || 'the bike',
          type,
          build: () => buildBike(type.kind, b.color || '#2f6fb0', b.accent, b.scheme),
          keep: () => this.home(id), // (still where it lives: nothing to put back)
        },
      };
      vehicles.extraSlots.set(id, slot);
      this.ids.push(id);
      this.entries.push({ id, slot, type, config: b });
    });
    if (this.missed.length) console.warn('Bikes with nowhere to go:', this.missed.join(', '));
    this.update();
  }

  home(id) {
    const v = this.vehicles.live.get(id);
    return !!v && Math.hypot(v.state.x - v.slot.x, v.state.z - v.slot.z) < 0.5;
  }

  /** Every bike is always somewhere: one that's been tidied away turns up at its spot again. */
  update() {
    const p = this.vehicles.here || this.vehicles.player.position;
    for (const id of this.ids) {
      const v = this.vehicles.live.get(id) || this.vehicles.vehicle(id);
      v.group.visible = Math.abs(v.state.x - p.x) < DRAW_RANGE && Math.abs(v.state.z - p.z) < DRAW_RANGE;
    }
  }
}

/** A hand-placed spot (the skate pad): there, or the nearest clear patch. */
function atSpot(world, projection, b, type) {
  if (b.lat === undefined) return null;
  const yaw = headingToYaw(b.heading || 0);
  let { x, z } = projection.toLocal(b.lat, b.lon);
  if (!fitsAt(world.collision, type, x, z, yaw)) ({ x, z } = world.collision.findFreeSpot(x, z, 0.9));
  return { x, z, yaw };
}

/**
 * Parked against a shop's front beside its door, side-on to the wall, on the pavement: the first
 * place along the wall (going away from the door) where it fits, isn't in the road and doesn't
 * touch another bike. Null if there's nowhere.
 */
export function byDoor(world, b, type, placed = []) {
  const e = world.entrances?.find((d) => d.id === b.door);
  if (!e) return null;
  const col = world.collision;
  // (the shop's outward normal: the map's ring winding can leave it pointing in)
  let nx = e.nx, nz = e.nz;
  if (col.insideBuilding(e.x + nx, e.z + nz) && !col.insideBuilding(e.x - nx, e.z - nz)) { nx = -nx; nz = -nz; }
  const first = b.side === -1 ? -1 : 1, along = b.along ?? DOOR_CLEAR + type.length / 2;
  // (kept in front of the building: past the end of its wall it'd be round the side, or in a gap)
  const inFront = (a) => e.t === undefined || !e.wallLen || (e.t + a - type.length / 2 > -0.3 && e.t + a + type.length / 2 < e.wallLen + 0.3);
  for (const side of [first, -first]) {
    for (let a = along; a <= along + 4; a += 0.5) {
      if (!inFront(a * side)) break;
      for (const out of WALL_GAP) {
        const x = e.x + e.dx * a * side + nx * out, z = e.z + e.dz * a * side + nz * out;
        const yaw = Math.atan2(-e.dx * side, -e.dz * side); // (facing on, away from the door)
        if (clear(world, type, x, z, yaw, placed)) return { x, z, yaw };
      }
    }
  }
  return null;
}

function clear(world, type, x, z, yaw, placed) {
  if (!fitsAt(world.collision, type, x, z, yaw)) return false;
  const me = bodyCircles({ x, z, yaw }, type, []);
  for (const c of me) if (world.roadIndex?.nearest(c.x, c.z, c.r * 0.6, ON_ROAD)) return false; // (not out in the road; a service road or car park in front of a shop is fine)
  // (nor in front of any door: a parade's next one along, too)
  for (const e of world.entrances || []) {
    if (Math.abs(e.x - x) > 6 || Math.abs(e.z - z) > 6) continue;
    for (const c of me) {
      const dx = c.x - e.x, dz = c.z - e.z;
      if (Math.abs(dx * e.dx + dz * e.dz) < DOOR_CLEAR + c.r - 0.3 && Math.abs(dx * e.nx + dz * e.nz) < 2.5) return false;
    }
  }
  for (const o of placed) {
    if (Math.hypot(o.x - x, o.z - z) > 4) continue;
    for (const c of bodyCircles(o, o.type, [])) for (const d of me) if (Math.hypot(c.x - d.x, c.z - d.z) < c.r + d.r + 0.3) return false; // (room for the bars and pedals)
  }
  return true;
}
