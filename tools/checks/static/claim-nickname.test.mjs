// claim-nickname itself (superbase/edge-functions/claim-nickname.ts), run here
// against a small in-memory database: whose PIN is checked, and when.
// Run: npm --prefix tools/checks run static
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { before, beforeEach, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { ROOT } from '../pages.mjs';

const ME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; // signed in as Mine
const GUEST = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const sha = (text) => createHash('sha256').update(text).digest('hex');
const account = (id, nickname, pin) => ({
  id, nickname, nickname_lower: nickname.toLowerCase(), pin_salt: 'salt', pin_hash: sha(`pepper:salt:${pin}`), failed_attempts: 0, locked_until: null,
});

// Only the queries this function makes.
let tables;
const db = { from: (name) => {
  const rows = tables[name] ??= [];
  const find = (column, value) => rows.filter((row) => row[column] === value);
  const result = (data) => Object.assign(Promise.resolve({ data, error: null }), {
    select: () => result(data), single: async () => ({ data: data[0], error: null }), maybeSingle: async () => ({ data: data[0] ? { ...data[0] } : null, error: null }),
  });
  return {
    select: () => ({ eq: (c, v) => result(find(c, v)), ilike: () => result([]) }),
    insert: (row) => { const made = { id: `new-${rows.length}`, ...row }; rows.push(made); return result([made]); },
    update: (patch) => ({ eq: (c, v) => { find(c, v).forEach((row) => Object.assign(row, patch)); return result([]); } }),
    upsert: (row) => { const old = find('device_id', row.device_id)[0]; if (old) Object.assign(old, row); else rows.push(row); return result([]); },
    delete: () => ({ eq: () => result([]) }),
  };
} };

let claim;
before(async () => {
  globalThis.Deno = { env: { get: (name) => ({ PIN_PEPPER: 'pepper', DEVICE_SECRET_PEPPER: 'pepper', DEVICE_TOKEN_SECRET: 'key' })[name] } };
  globalThis.fetch = async () => { throw new Error('no network in tests'); };
  console.error = () => {}; // the function says so when a service can't be reached
  registerHooks({ resolve: (name, context, next) => (name.startsWith('npm:@supabase/server')
    ? { url: 'data:text/javascript,export const withSupabase = (options, handler) => handler;', shortCircuit: true }
    : next(name, context)) });
  const { default: fn } = await import(pathToFileURL(path.join(ROOT, 'superbase/edge-functions/claim-nickname.ts')).href);
  claim = async (device_id, body) => (await fn.fetch(
    new Request('http://x', { method: 'POST', body: JSON.stringify({ device_id, device_secret: 's'.repeat(32), ...body }) }), { supabaseAdmin: db })).json();
});
const reset = () => {
  tables = {
    identities: [account('1', 'Mine', '13579'), account('2', 'Theirs', '24680')],
    identity_devices: [{ device_id: ME, identity_id: '1' }],
  };
};
beforeEach(reset);
const theirs = () => tables.identities[1];

test('claim-nickname: renaming to a taken name is refused, and never counts against its owner', async () => {
  for (let i = 0; i < 6; i++) {
    const answer = await claim(ME, { nickname: 'theirs', pin: '13579', rename: true });
    assert.deepEqual([answer.ok, answer.error], [false, 'taken']);
  }
  assert.deepEqual([theirs().failed_attempts, theirs().locked_until], [0, null]);
  // Not even with the owner's PIN: a rename is never a login.
  assert.equal((await claim(ME, { nickname: 'Theirs', pin: '24680', rename: true })).error, 'taken');
  assert.equal(tables.identity_devices[0].identity_id, '1');
});

test('claim-nickname: renaming to a free name needs this account\'s PIN', async () => {
  assert.equal((await claim(ME, { nickname: 'Better', pin: '99999', rename: true })).error, 'wrong_pin');
  assert.equal(tables.identities[0].failed_attempts, 1);
  const answer = await claim(ME, { nickname: 'Better', pin: '13579', rename: true });
  assert.deepEqual([answer.ok, answer.renamed, answer.nickname], [true, true, 'Better']);
  assert.equal(tables.identities[0].nickname, 'Better');
  // The same name in other letters is still this account's own.
  assert.equal((await claim(ME, { nickname: 'BETTER', pin: '13579', rename: true })).ok, true);
});

test('claim-nickname: logging in works as before, and five wrong PINs lock the account', async () => {
  assert.equal((await claim(GUEST, { nickname: 'Theirs' })).error, 'taken');
  assert.equal((await claim(GUEST, { nickname: 'Theirs', pin: '24680' })).linked, true);
  for (let i = 0; i < 5; i++) assert.equal((await claim(GUEST, { nickname: 'Mine', pin: '11111' })).error, 'wrong_pin');
  assert.equal((await claim(GUEST, { nickname: 'Mine', pin: '13579' })).error, 'locked');
  // From a signed-in device too, without `rename`: switching accounts.
  reset();
  assert.equal((await claim(ME, { nickname: 'Theirs', pin: '24680' })).linked, true);
});
