import { headingToYaw } from '../../core/geo.js';
import { fitsAt } from '../vehicleSim.js';
import { buildBike } from './model.js';
import { BIKE_TYPES } from './types.js';

/**
 * Bikes to ride (issue #44), left about the park and the shops: location.config.json → "bikes"
 * ({ lat, lon, heading, kind: 'pedal' | 'electric', color }).
 *
 * Each is a one-off vehicle of src/game/Vehicles.js (like Shep's van), so getting on and off, the
 * physics, other cars, and sharing them in a lobby all work as they do for a car. What's different
 * about a bike (nobody has to break into it, the rider shows, it leans, hops and rides up ramps, a
 * hard knock throws you off) hangs off `v.bike` there. A bike left about goes back to its spot
 * after a while, like a car.
 */

const FIRST_ID = 2900; // (above the parked cars, under Shep's van at 2990 and the traffic at 3000+)
const MAX = 60;
const DRAW_RANGE = 120; // m: further off than this they're a speck, so they're not drawn

export class Bikes {
  constructor({ vehicles, world, config, projection }) {
    this.vehicles = vehicles;
    this.ids = [];
    (config.bikes || []).slice(0, MAX).forEach((b, i) => {
      const id = FIRST_ID + i, type = BIKE_TYPES[b.kind] || BIKE_TYPES.pedal, yaw = headingToYaw(b.heading || 0);
      let { x, z } = projection.toLocal(b.lat, b.lon);
      if (!fitsAt(world.collision, type, x, z, yaw)) ({ x, z } = world.collision.findFreeSpot(x, z, 0.9));
      const slot = {
        id, x, z, rot: yaw, van: false, color: b.color, colliders: [],
        custom: {
          label: type.electric ? 'the electric bike' : 'the bike',
          type,
          build: () => buildBike(type.electric ? 'electric' : 'pedal', b.color || '#2f6fb0'),
          keep: () => this.home(id), // (still where it lives: nothing to put back)
        },
      };
      vehicles.extraSlots.set(id, slot);
      this.ids.push(id);
    });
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
