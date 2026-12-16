import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usernameProblem, passwordProblem, confirmProblem, formatRecoveryCode, recoveryCodeProblem, errorText, ago, syncLabel } from './accountForms.js';

test('usernames follow the contract', () => {
  assert.equal(usernameProblem('crow_king'), null);
  assert.equal(usernameProblem('Abc'), null);
  assert.equal(usernameProblem('a'.repeat(16)), null);
  assert.match(usernameProblem(''), /Pick/);
  assert.match(usernameProblem('ab'), /3/);
  assert.match(usernameProblem('a'.repeat(17)), /16/);
  assert.match(usernameProblem('crow king'), /spaces/);
  assert.match(usernameProblem('crow-king'), /Letters/);
  assert.match(usernameProblem('héllo'), /Letters/);
  assert.match(usernameProblem('Admin'), /taken/);
  assert.match(usernameProblem('KEEPER'), /taken/);
  assert.equal(usernameProblem('Bobby'), null, 'the friends can have their own names');
  assert.match(usernameProblem('Guest_2'), /taken/, '"Guest N" is what lobbies call people without an account');
  assert.match(usernameProblem('Bobby', ['bobby', 'shep']), /taken/, '(callers can still add names)');
});

test('passwords follow the contract', () => {
  assert.equal(passwordProblem('correct horse'), null);
  assert.match(passwordProblem(''), /Pick/);
  assert.match(passwordProblem('short'), /3 more/);
  assert.match(passwordProblem('x'.repeat(129)), /128/);
  assert.match(passwordProblem('CrowKing99', 'crowking99'), /username/);
  assert.match(passwordProblem('Password123'), /common/);
  assert.equal(confirmProblem('abcdefgh', 'abcdefgh'), null);
  assert.match(confirmProblem('abcdefgh', 'abcdefgx'), /match/);
});

test('recovery codes are tidied as you type', () => {
  assert.equal(formatRecoveryCode('k7qm2xpa9fdrht4w'), 'K7QM-2XPA-9FDR-HT4W');
  assert.equal(formatRecoveryCode(' K7QM - 2XPA '), 'K7QM-2XPA');
  assert.equal(formatRecoveryCode('k7q'), 'K7Q');
  assert.equal(formatRecoveryCode('K7QM-2XPA-9FDR-HT4W-EXTRA'), 'K7QM-2XPA-9FDR-HT4W');
  assert.equal(recoveryCodeProblem('K7QM-2XPA-9FDR-HT4W'), null);
  assert.ok(recoveryCodeProblem('K7QM-2XPA'));
});

test('every API error code has its own words', () => {
  const codes = ['bad_username', 'bad_password', 'username_taken', 'bad_credentials', 'rate_limited', 'bad_origin', 'too_large', 'signed_out', 'conflict', 'bad_save', 'offline'];
  const fallback = errorText({ code: 'something_new' });
  const seen = new Set();
  for (const code of codes) {
    const t = errorText({ code });
    assert.notEqual(t, fallback, code);
    seen.add(t);
  }
  assert.equal(seen.size, codes.length);
  assert.match(errorText({ code: 'bad_credentials' }, 'recover'), /recovery code/);
  assert.match(errorText({ code: 'bad_credentials' }, 'delete'), /password isn't right/);
  assert.match(errorText(new TypeError('Failed to fetch')), /offline/);
});

test('times and sync labels', () => {
  const now = 1_000_000_000_000;
  assert.equal(ago(null, now), 'not yet');
  assert.equal(ago(now - 5000, now), 'just now');
  assert.equal(ago(now - 60_000, now), 'a minute ago');
  assert.equal(ago(now - 5 * 60_000, now), '5 minutes ago');
  assert.equal(ago(now - 3 * 3600_000, now), '3 hours ago');
  assert.equal(ago(now - 26 * 3600_000, now), 'yesterday');
  assert.match(syncLabel('signed-in'), /✓/);
  assert.match(syncLabel('offline'), /Offline/);
});
