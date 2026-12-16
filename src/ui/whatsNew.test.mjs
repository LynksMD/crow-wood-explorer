import test from 'node:test';
import assert from 'node:assert/strict';
import { NEWS } from './whatsNew.js';

// The main menu reads every entry as it loads: one without lines (say, a merge leaving an empty `{}`) stops the game starting.
test('every What\'s new entry has an id, a date and some lines', () => {
  const ids = new Set();
  for (const e of NEWS) {
    assert.ok(typeof e.id === 'string' && e.id, `an entry with no id: ${JSON.stringify(e)}`);
    assert.ok(!ids.has(e.id), `two entries are ${e.id}`);
    ids.add(e.id);
    assert.ok(typeof e.date === 'string' && e.date, `${e.id} has no date`);
    assert.ok(Array.isArray(e.items) && e.items.length && e.items.every((s) => typeof s === 'string' && s), `${e.id} has no lines`);
  }
});
