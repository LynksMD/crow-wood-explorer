/**
 * Every setting for grappling, in one place (Grapple.js does what this says; grapple.test.mjs checks
 * it whatever the numbers are). Grip is how strong you are in a clinch: the average of your Strength
 * and Brawling stats (src/characters/stats.js), so 6 is average and 10 is Shep.
 */
export const GRAPPLE = {
  ON: true, // false: Y does nothing
  ONLINE: false, // not with other players yet (they'd need to see it, and struggle back)
  REACH: 1.2, // m: how close someone has to be, in front of you, to grab

  // the struggle: a bar from 0 (they're getting away) to 1 (you've got them)
  START: 0.5, // where it starts when you grab someone
  PRESS: 0.085, // how much each press of Y gives you, at average grip
  RESIST: 0.2, // a second: how fast they wriggle the bar down, at average grip
  NEED: 0.6, // you need at least this much to take them down or throw them
  MISS: 0.2, // a takedown or throw without enough: the bar drops this much

  PIN: 3, // s you have to hold them down for before they give up
  THROW: 7, // m/s you throw them at
  BREAK: 0.12, // pressing Y while in a pin gives you this (they're on their back: easier)

  // turned round: when they get out of your grip, someone this strong can grab you back instead
  REVERSE_GRIP: 8, // a character with at least this much grip always tries it
  REVERSE_CHANCE: 0.15, // anyone else (people on the pavement): this often
  ESCAPE: 3, // s to break free (mash Y up to the top) before they throw you
  ESCAPE_PRESS: 0.1, // each press of Y while they've got you
  HURT: 12, // health it costs when they throw you

  COOLDOWN: 1, // s before you can grab again
};
