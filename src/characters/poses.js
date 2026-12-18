/**
 * Riding poses for play equipment (swings, see-saw, slide, monkey bars, skateboard…).
 *
 * Call applyPose() right after character.update() while someone is on a piece of equipment,
 * and resetPose() once when they get off. The pose turns the character's root object (yaw
 * `facing`, then `pitch` forwards/back and `roll` sideways, about the anchor point the
 * equipment puts it at) and bends the limbs:
 *
 *   Sit    hips at the anchor, thighs forward; hands up on the chains ('chains'), on
 *          handles in front ('handles') or in the lap ('lap')
 *   Slide  sitting, leaning back, arms out
 *   Hang   arms straight up (monkey bars); the anchor is the feet, dangling
 *   Climb  hands and feet working up a ladder or net
 *   Crawl  on hands and knees (through the porthole panel)
 *   Push   arms straight out in front (Lano pushing a swing or the roundabout)
 *   Pull   leaning back, arms out, front foot braced (hauling a driver out of a car)
 *   Fall   knocked over by a car: tipping back by `pitch` (about π/2 = flat out), arms flung wide
 *   Flip   tucked up in the air, turning right over by `pitch` (a backflip off the mega swing)
 *   Jiggle rattling a car door handle (breaking in)
 *   Grapple  in a clinch: crouched, leaning in, arms locked round someone, swaying (grappling)
 *   Pin    kneeling, leaning over, both hands pressing down on someone on their back
 *   Rummage  bent over at the hips, both hands going (20p John looking for change)
 *   Skate  side-on on a board, knees bent, arms out
 *   Pray   the positions of Muslim prayer (standing, bowing, prostrating, sitting), given as
 *          `prayer` (src/game/dayNightRules.js PRAYER_POSES, eased by prayerAt): the body bends at
 *          the hips (or kneels), so the park keeper can pray on his mat
 *
 * The cartoon and photo-head styles are posed limb by limb here. A rigged model (character.rig)
 * plays the matching clip (model.js poseClip(): Climb → the Ladder loop, Hang while moving →
 * Bars; see docs/characters.md), falling back to the nearest clip it has. A photo cut-out
 * (standee) sinks to seat height, lies down to crawl and rocks as it climbs.
 */

const SEATED = new Set(['Sit', 'Slide']);

/** Height of the monkey bars, and where a hanging character's feet end up below them (BarsRide). */
export const BAR = 2.2;
export const hangFeet = (height = 1.75) => Math.max(0.3, BAR - 1.2 * height);

// A rigged model is authored standing on y = 0. Its file says where the seat and the hands are in each
// pose (root extras crow.poses: Sit/Slide { seat }, Hang { grip }, model units), so the model can be
// dropped onto the seat or hung from the bar exactly. A model without them gets a guess.
function rigOffset(character, pose, hip) {
  const rig = character.rig;
  if (!rig.actions?.[pose] || !(SEATED.has(pose) || pose === 'Hang')) return 0;
  const meta = rig.model?.meta?.poses?.[pose];
  const scale = (character.def?.height || 1.75) / (rig.model?.height || 1.75);
  if (pose === 'Hang') return meta?.grip ? BAR - meta.grip * scale - hangFeet(character.def?.height) : 0;
  return meta?.seat ? -meta.seat * scale : 0.06 - hip * 0.92;
}

const CLINCH = new Set(['Grapple', 'Pin']);

export function applyPose(character, pose, { pitch = 0, roll = 0, facing = 0, t = 0, hands = 'chains', moving = 0, prayer = null } = {}) {
  const root = character.object;
  if (!pose) return resetPose(character);
  const flip = pose === 'Flip';
  if (flip) { pose = 'Sit'; hands = 'lap'; } // tucked: a seated pose turning right over
  const s = (character.def?.height || 1.75) / 1.75;
  const hip = 0.8 * s;
  character.posed = true;

  if (character.card) {
    // a flat cut-out can't bend: it sinks to the seat and leans a little with the seat
    root.rotation.set(pose === 'Fall' || flip ? pitch : pitch * 0.4, 0, 0, 'YXZ'); // (knocked over or flipping: all the way)
    character.visual.position.y = SEATED.has(pose) ? 0.08 - hip * 0.95 : pose === 'Crawl' ? -0.35 * s : 0;
    character.visual.scale.y = pose === 'Crawl' ? 0.6 : 1;
    const rock = pose === 'Climb' || pose === 'Crawl' ? 0.12 : pose === 'Jiggle' || pose === 'Pull' ? 0.06 : 0;
    character.visual.rotation.z = rock * Math.sin(t * (pose === 'Jiggle' ? 18 : 6));
    return;
  }

  // a model with its own Crawl clip is already on hands and knees: no tipping it forward
  root.rotation.set(pose === 'Crawl' && character.rig?.actions?.Crawl ? 0 : pitch, facing, roll, 'YXZ');
  if (character.rig) {
    character.rig.object.rotation.y = 0;
    // a model with a matching clip is authored standing on y = 0: drop its hips onto the seat
    character.rig.object.position.y = rigOffset(character, pose, hip);
    if (CLINCH.has(pose) && !character.rig.actions?.[pose]) {
      // no clip for it: lean in (or kneel over them) and get both arms round them by hand
      const pin = pose === 'Pin';
      root.rotation.x = pin ? -0.55 : -0.22 + Math.sin(t * 5.5) * 0.04;
      character.rig.object.position.y = pin ? -0.38 * s : -0.04 * s;
      character.rig.reachPose?.(pin ? 0.55 : 0.12);
    }
    return;
  }
  const body = character.body;
  if (!body) return;
  const [legL, legR] = character.legs, [armL, armR] = character.arms;
  const oldY = body.position.y;
  body.rotation.order = 'YXZ';
  body.rotation.set(0, 0, 0);
  body.position.set(0, 0, 0);
  for (const l of [legL, legR, armL, armR]) l.rotation.set(0, 0, 0);
  const w = Math.sin(t * 7);

  switch (pose) {
    case 'Sit':
      body.position.y = 0.06 - hip;
      legL.rotation.x = legR.rotation.x = 1.45;
      if (hands === 'chains') { armL.rotation.set(2.75, 0, 0.18); armR.rotation.set(2.75, 0, -0.18); }
      else if (hands === 'handles') { armL.rotation.x = armR.rotation.x = 1.25; }
      else { armL.rotation.x = armR.rotation.x = 0.55; }
      break;
    case 'Slide':
      body.position.y = 0.06 - hip;
      body.rotation.x = 0.35;
      legL.rotation.x = legR.rotation.x = 1.3;
      armL.rotation.z = -1.1; armR.rotation.z = 1.1;
      break;
    case 'Hang':
      armL.rotation.set(Math.PI - 0.05, 0, 0.12); armR.rotation.set(Math.PI - 0.05, 0, -0.12);
      if (moving) { armL.rotation.x += w * 0.25; armR.rotation.x -= w * 0.25; }
      legL.rotation.x = 0.15 + Math.sin(t * 3.1) * 0.18;
      legR.rotation.x = 0.1 - Math.sin(t * 3.1) * 0.18;
      break;
    case 'Climb':
      armL.rotation.x = 2.5 + w * 0.45; armR.rotation.x = 2.5 - w * 0.45;
      legL.rotation.x = 0.55 - w * 0.4; legR.rotation.x = 0.55 + w * 0.4;
      body.rotation.x = -0.12;
      break;
    case 'Crawl':
      body.position.y = -0.05;
      armL.rotation.x = 1.25 + w * 0.3; armR.rotation.x = 1.25 - w * 0.3;
      legL.rotation.x = -0.25 - w * 0.25; legR.rotation.x = -0.25 + w * 0.25;
      break;
    case 'Push':
      body.rotation.x = -0.18;
      armL.rotation.x = armR.rotation.x = 1.45;
      legL.rotation.x = 0.35; legR.rotation.x = -0.35;
      break;
    case 'Pull':
      body.rotation.x = 0.22 + Math.max(0, w) * 0.08; // leaning back, yanking
      armL.rotation.x = armR.rotation.x = 1.2 - Math.max(0, w) * 0.2;
      legL.rotation.x = 0.45; legR.rotation.x = -0.3;
      break;
    case 'Jiggle':
      body.rotation.x = -0.1;
      armR.rotation.set(1.2, 0, Math.sin(t * 18) * 0.2); // on the door handle, rattling it
      armL.rotation.set(2.2, 0, 0.3); // the other hand on the roof
      break;
    case 'Fall': {
      const k = Math.min(1, pitch / 1.4); // how far over they are
      armL.rotation.set(0.3 + k * 0.5, 0, 0.25 + k * 1.05); armR.rotation.set(0.3 + k * 0.5, 0, -0.25 - k * 1.05);
      legL.rotation.x = k * 0.55; legR.rotation.x = k * 0.15;
      break;
    }
    case 'Grapple': {
      const sway = Math.sin(t * 5.5) * 0.12;
      body.rotation.set(-0.38, sway * 0.6, sway * 0.35);
      body.position.y = -0.06 * s;
      armL.rotation.set(1.25 + sway, 0, -0.45); armR.rotation.set(1.25 - sway, 0, 0.45); // (round them)
      legL.rotation.x = 0.45; legR.rotation.x = -0.4;
      break;
    }
    case 'Pin': {
      const push = Math.max(0, Math.sin(t * 4)) * 0.1;
      body.position.y = -0.42 * s;
      body.rotation.x = -0.75 - push;
      legL.rotation.x = legR.rotation.x = 0.75 + 0.75; // (knees down: thighs forward, the body's pitched over them)
      armL.rotation.set(1.05 + push, 0, 0.12); armR.rotation.set(1.05 + push, 0, -0.12);
      break;
    }
    case 'Rummage': {
      const a = 0.85 + Math.sin(t * 1.7) * 0.1; // bent at the hips: they stay where they are, and so do the feet
      body.rotation.x = -a;
      body.position.set(0, hip - hip * Math.cos(a), hip * Math.sin(a));
      legL.rotation.x = legR.rotation.x = a;
      armL.rotation.set(a + 0.35 + w * 0.4, 0, 0.1); armR.rotation.set(a + 0.35 - w * 0.4, 0, -0.1);
      break;
    }
    case 'Skate':
      body.rotation.y = Math.PI / 2; // side-on to the way the board rolls
      body.position.y = -0.07 * s;
      legL.rotation.set(0.25, 0, -0.22); legR.rotation.set(-0.25, 0, 0.22);
      armL.rotation.set(0.1 + roll * 0.5, 0, -1.05); armR.rotation.set(0.1 - roll * 0.5, 0, 1.05);
      break;
    case 'Pray': {
      // the body (with the legs and arms on it) pitches about the hips; the offset keeps the hips,
      // or the knees, where they should be; the legs and arms are set relative to the body
      const q = prayer || {};
      body.rotation.set(q.a || 0, q.turn || 0, 0);
      body.position.set(0, (q.y || 0) * s, (q.z || 0) * s);
      legL.rotation.x = legR.rotation.x = q.leg || 0;
      armL.rotation.set(q.arm || 0, 0, q.armZ || 0);
      armR.rotation.set(q.arm || 0, 0, -(q.armZ || 0));
      break;
    }
    default:
  }
  if (character.face) character.face.position.y += body.position.y - oldY;
}

/** Back to a normal standing character (the walk cycle takes over again). */
export function resetPose(character) {
  if (!character?.posed) return;
  character.posed = false;
  character.object.rotation.set(0, 0, 0);
  if (character.visual) { character.visual.position.y = 0; character.visual.scale.y = 1; }
  if (character.rig) character.rig.object.position.y = 0;
  if (character.body) {
    character.body.rotation.x = character.body.rotation.z = 0;
    character.body.position.set(0, 0, 0);
    for (const l of [...(character.legs || []), ...(character.arms || [])]) l.rotation.set(0, 0, 0);
  }
}
