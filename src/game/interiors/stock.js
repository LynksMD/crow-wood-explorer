/**
 * What the shops sell: each shelf, fridge and counter, what's on it and what it costs (tested in
 * stock.test.mjs). Change a price or add a line here and the menu picks it up; a place can hold 9
 * things (the number keys pick them). The shelves' positions are in rooms.js, under the same ids.
 *
 *   price    pence. The chippy's are added up from the board on its wall (rooms.js drawMenu).
 *   stamina  extra stamina on top of a full bar, 1 = a whole extra bar (Player.addStamina)
 *   health   how much of your health it puts back, out of 100 (Player.eat)
 *   over18   only from the counter, and not to a character marked "under18" in characters.json.
 *            These don't do anything to you yet
 *
 * All the brands are made up.
 */
const food = (name, price, health) => ({ name, price, health });
const drink = (name, price, stamina) => ({ name, price, stamina });
const adult = (name, price) => ({ name, price, over18: true });

export const STOCK = {
  shop: {
    snacks: {
      title: 'Crisps and nuts',
      items: [food('Salt and vinegar crisps', 70, 5), food('Cheese and onion crisps', 70, 5), food('Prawn cocktail crisps', 70, 5), food('Corn puffs', 50, 4), food('Salted peanuts', 110, 8), food('Sharing bag of tortillas', 180, 12)],
    },
    sweets: {
      title: 'Sweets and chocolate',
      items: [food('10p mix-up', 10, 1), food('Chocolate bar', 85, 6), food('Fruit chews', 60, 4), food('Bag of mints', 75, 2), food('Jelly sweets', 125, 5), food('Big bar of chocolate', 160, 10)],
    },
    biscuits: {
      title: 'Biscuits and cakes',
      items: [food('Digestives', 120, 10), food('Custard creams', 95, 8), food('Jam tarts', 130, 10), food('Flapjack', 110, 12), food('Iced bun', 90, 8)],
    },
    bakery: {
      title: 'Bread and sandwiches',
      items: [food('Sausage roll', 130, 15), food('Cheese and onion pasty', 175, 20), food('Ham sandwich', 260, 25), food('Egg and cress sandwich', 240, 25), food('Pork pie', 165, 18), food('Loaf of white bread', 125, 15)],
    },
    tins: {
      title: 'Tins and cupboard',
      items: [food('Baked beans', 90, 15), food('Tomato soup', 110, 15), food('Pot of noodles', 125, 15), food('Tin of peaches', 105, 10), food('Cat food', 65, 1)],
    },
    drinks: {
      title: 'Cold drinks',
      items: [drink('Can of pop', 60, 0.1), drink('Bottle of water', 50, 0.1), drink('Orange juice', 130, 0.15), drink('Strawberry milkshake', 150, 0.15), drink('Big bottle of cola', 190, 0.2)],
    },
    energy: {
      title: 'Energy drinks',
      items: [drink('Crow Juice', 110, 0.4), drink('Crow Juice, no sugar', 110, 0.4), drink('Bongs Berry Blast', 135, 0.5), drink('Big can of Full Pelt', 175, 0.75), drink('Widnes Lightning', 225, 1)],
    },
    freezer: {
      title: 'Ice creams',
      items: [food('Ice pop', 35, 2), food('Choc ice', 120, 6), food('Strawberry cone', 150, 7), food('Rocket lolly', 90, 4)],
    },
    counter: {
      title: 'Behind the counter',
      items: [adult('Four cans of lager', 550), adult('Bottle of cider', 280), adult('Bottle of red wine', 750), adult('Small whisky', 890), adult('Cigarettes', 1450), adult('Rolling tobacco', 1890), adult('Refillable vape', 850), adult('Nicotine pouches', 650)],
    },
  },
  takeaway: {
    counter: {
      title: 'The menu',
      items: [food('Chips', 240, 20), food('Chips and curry sauce', 370, 28), food('Chips, peas and gravy', 490, 38), food('Fish and chips', 820, 55), food('Chip barm', 290, 25), food('Battered sausage', 160, 15), food('Fishcake', 170, 15), food('Pie', 320, 30), food('Fish bits', 50, 4)],
    },
  },
  pub: {
    counter: {
      title: 'At the bar',
      items: [drink('Pint of lemonade', 220, 0.15), drink('Orange juice', 180, 0.15), drink('Cola with a straw', 200, 0.15), food('Pork scratchings', 120, 6), food('Dry roasted nuts', 100, 8)],
    },
  },
};

/** What something does for you, in words: '+15 health', '+40% stamina', or '' (nothing, yet). */
export const effect = ({ health, stamina }) => (health ? `+${health} health` : stamina ? `+${Math.round(stamina * 100)}% stamina` : '');

const SERVED = {
  shop: ['Cheers. Anything else?', 'There you go.', 'Ta. Need a bag?', 'Good choice, that.'],
  takeaway: ['Salt and vinegar on that, love?', 'Mind, it\'s hot.', 'There you go, love.', 'That\'ll warm you up.'],
  pub: ['There you go.', 'Living dangerously.', 'Cheers.', 'Don\'t tell anyone.'],
};
export const served = (kind, rnd = Math.random) => SERVED[kind][Math.floor(rnd() * SERVED[kind].length)];

/**
 * The shelf or fridge you're stood at: close to its front, on the right side of it and facing it
 * (two shelves can share an aisle). shelves: [{ id, ax, az, bx, bz, nx, nz }], n pointing out into the shop.
 */
export function shelfAt(shelves, x, z, facing, reach = 1.1) {
  const fx = -Math.sin(facing), fz = -Math.cos(facing);
  let best = null, bd = reach;
  for (const s of shelves) {
    if ((x - s.ax) * s.nx + (z - s.az) * s.nz <= 0) continue; // behind it
    if (fx * s.nx + fz * s.nz > -0.35) continue; // not looking at it
    const ex = s.bx - s.ax, ez = s.bz - s.az;
    const t = Math.max(0, Math.min(1, ((x - s.ax) * ex + (z - s.az) * ez) / (ex * ex + ez * ez)));
    const d = Math.hypot(x - s.ax - ex * t, z - s.az - ez * t);
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}
