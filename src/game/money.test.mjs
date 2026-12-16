import test from 'node:test';
import assert from 'node:assert/strict';
import { Money, formatMoney, START_POUNDS } from './money.js';
import { mergeValue } from './challenges.js';
import { sanitiseProfile } from '../../server/room.js';

const profile = (progress = {}) => ({ data: { progress }, add(k, n) { this.data.progress[k] = (this.data.progress[k] || 0) + n; } });

test('amounts read like prices', () => {
  assert.deepEqual([0, 10, 60, 100, 370, 2000].map(formatMoney), ['0p', '10p', '60p', '£1.00', '£3.70', '£20.00']);
});

test('a new player starts with the base amount, and changing it changes what people have', () => {
  assert.equal(new Money(profile()).balance, START_POUNDS * 100);
  const p = profile({ moneySpent: 500 });
  assert.equal(new Money(p, null, 2000).balance, 1500);
  assert.equal(new Money(p, null, 3000).balance, 2500);
});

test('spending takes the exact price; too dear takes nothing', () => {
  const m = new Money(profile(), null, 100);
  assert.equal(m.spend(60), true);
  assert.equal(m.balance, 40);
  assert.equal(m.spend(41), false);
  assert.equal(m.balance, 40);
  assert.equal(m.spend(40), true);
  assert.equal(m.balance, 0);
  m.earn(250);
  assert.equal(m.balance, 250);
});

test('joining a lobby doesn\'t hand back what you spent', () => {
  const m = new Money(profile(), null, 2000);
  m.spend(300);
  const server = sanitiseProfile({ progress: { ...m.profile.data.progress } }).progress; // what the server remembers
  m.spend(700);
  m.earn(50);
  for (const [k, v] of Object.entries(server)) m.profile.data.progress[k] = mergeValue(k, m.profile.data.progress[k], v);
  assert.equal(m.balance, 1050);
});

test('broken saved data and a cut in the starting amount never leave you below zero or in debt', () => {
  assert.equal(new Money(profile({ moneySpent: 'lots', moneyEarned: -5 }), null, 2000).balance, 2000);
  const m = new Money(profile({ moneySpent: 1500 }), null, 1000);
  assert.equal(m.balance, 0);
  assert.equal(m.spend(1), false);
  m.earn(700); // 200 of it only fills the gap
  assert.equal(m.balance, 200);
});
