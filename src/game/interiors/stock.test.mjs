import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { STOCK, effect, shelfAt } from './stock.js';
import { Interiors } from './Interiors.js';
import { Player } from '../../player/Player.js';
import { Health } from '../health.js';
import { modifiers } from '../../characters/stats.js';

const all = Object.entries(STOCK).flatMap(([kind, places]) => Object.entries(places).flatMap(([id, p]) => p.items.map((i) => ({ kind, id, ...i }))));

test('everything has a name and a price in whole pence, and no place has more than the 9 number keys', () => {
  for (const i of all) assert.ok(i.name && Number.isInteger(i.price) && i.price > 0, JSON.stringify(i));
  for (const places of Object.values(STOCK)) for (const p of Object.values(places)) assert.ok(p.title && p.items.length >= 1 && p.items.length <= 9, p.title);
});

test('every shelf in the shop has its own things', () => {
  const names = Object.values(STOCK.shop).flatMap((p) => p.items.map((i) => i.name));
  assert.equal(new Set(names).size, names.length);
});

test('age-restricted things are only behind the shop counter; food has health, drinks have stamina', () => {
  for (const i of all) {
    assert.equal(!!i.over18, i.kind === 'shop' && i.id === 'counter', i.name);
    if (i.over18) assert.equal(effect(i), '', i.name);
    else assert.ok(!(i.health && i.stamina) && (i.health > 0 && i.health <= 100) || (i.stamina > 0 && i.stamina <= 1), i.name);
  }
  const weakest = Math.min(...STOCK.shop.energy.items.map((i) => i.stamina));
  assert.ok(STOCK.shop.drinks.items.every((i) => i.stamina < weakest));
});

test('the chippy charges what\'s on its board', () => {
  const src = fs.readFileSync(new URL('./rooms.js', import.meta.url), 'utf8');
  const board = Object.fromEntries([...src.match(/const items = \[\['Fish'.*?\];/s)[0].matchAll(/\['([^']+)', '([\d.]+)'\]/g)].map((m) => [m[1], Math.round(m[2] * 100)]));
  const price = Object.fromEntries(STOCK.takeaway.counter.items.map((i) => [i.name, i.price]));
  assert.equal(price.Chips, board.Chips);
  assert.equal(price['Fish and chips'], board.Fish + board.Chips);
  assert.equal(price['Chips and curry sauce'], board.Chips + board['Curry sauce']);
  assert.equal(price['Chips, peas and gravy'], board.Chips + board['Mushy peas'] + board.Gravy);
  for (const [item, on] of [['Chip barm', 'Chip barm'], ['Battered sausage', 'Sausage'], ['Fishcake', 'Fishcake'], ['Pie', 'Pie'], ['Fish bits', 'Fish bits']]) assert.equal(price[item], board[on], item);
});

test('in an aisle between two shelves, it\'s the one you\'re facing', () => {
  const left = { id: 'left', ax: 0, az: 0, bx: 0, bz: 4, nx: 1, nz: 0 }, right = { id: 'right', ax: 1, az: 0, bx: 1, bz: 4, nx: -1, nz: 0 };
  const at = (x, z, f) => shelfAt([left, right], x, z, f)?.id ?? null;
  assert.equal(at(0.5, 2, Math.PI / 2), 'left'); // (facing π/2 = towards −x)
  assert.equal(at(0.5, 2, -Math.PI / 2), 'right');
  assert.equal(at(0.5, 2, 0), null); // walking down the aisle
  assert.equal(at(-0.5, 2, Math.PI / 2), null); // behind it
  assert.equal(at(0.5, 7, Math.PI / 2), null); // past the end
});

// (Player's own methods on a bare object: no scene needed)
const { eat, addStamina, updateStamina } = Player.prototype;
const someone = (hp = 100) => {
  const health = new Health();
  health.damage(100 - hp, 'fall');
  return { health, mods: modifiers({}), stamina: 1, extraStamina: 0, winded: false, sinceFood: 0, peckish: false, grounded: true, eat, addStamina, updateStamina };
};
const use = (player, item) => Interiors.prototype.use.call({ player }, item);

test('food gives back its own health and no extra stamina, and never more than full', () => {
  for (const i of all.filter((i) => i.health)) {
    const p = someone(20);
    assert.equal(use(p, i), `+${i.health} health`, i.name);
    assert.equal(p.health.hp, 20 + i.health, i.name);
    assert.equal(p.extraStamina, 0, i.name);
  }
  const nearly = someone(97);
  assert.equal(use(nearly, { health: 20 }), '+3 health');
  assert.equal(use(nearly, { health: 20 }), 'health already full');
  assert.equal(nearly.health.hp, 100);
});

test('drinks give extra stamina and no health; alcohol, tobacco and vapes do nothing', () => {
  for (const i of all.filter((i) => !i.health)) {
    const p = someone(50);
    use(p, i);
    assert.equal(p.health.hp, 50, i.name);
    assert.equal(p.extraStamina, i.stamina || 0, i.name);
    assert.equal(p.stamina, 1, i.name);
  }
});

test('a drink lets you sprint for longer, gets you going again when you\'re puffed, and tops out at one extra bar', () => {
  const sprint = (p) => { let t = 0; while (!p.winded && t < 100) { p.updateStamina(0.05, true, true); t += 0.05; } return t; };
  const plain = sprint(someone()), p = someone();
  p.addStamina(0.75); p.addStamina(0.75);
  assert.equal(p.extraStamina, 1);
  assert.ok(Math.abs(sprint(p) / plain - 2) < 0.05);
  p.addStamina(0.4);
  assert.equal(p.winded, false);
  assert.ok(Math.abs(sprint(p) / plain - 0.4) < 0.05);
});
