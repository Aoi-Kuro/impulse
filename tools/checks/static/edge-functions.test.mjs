// The Edge Functions' shared code (superbase/edge-functions/_shared): the
// device check every function relies on, and that no function has its own copy
// of it. Run: npm --prefix tools/checks run static
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { before, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { ROOT } from '../pages.mjs';

const DIR = path.join(ROOT, 'superbase/edge-functions');
const SHARED = path.join(DIR, '_shared');
const functions = fs.readdirSync(DIR).filter((f) => f.endsWith('.ts'));
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');

test('edge functions: shared code is imported, never defined again', () => {
  const shared = fs.readdirSync(SHARED).map((f) => read(SHARED, f)).join('\n');
  const names = [...shared.matchAll(/^(?:export )?(?:async )?(?:function|const) (\w+)/gm)].map((m) => m[1]);
  assert.ok(names.includes('verifyOrRegisterDevice') && names.includes('DEVICE_TOKEN_SECRET'), 'the shared names were not read');
  const again = new RegExp(`^\\s*(?:export )?(?:async )?(?:function|const|let|var) (?:${names.join('|')})\\b`, 'gm');
  const copies = functions.flatMap((f) => (read(DIR, f).match(again) || []).map((m) => `${f}: ${m.trim()}`));
  assert.deepEqual(copies, []);
});

test('edge functions: everything imported from _shared is exported there', () => {
  const missing = [];
  let imports = 0;
  for (const f of functions) {
    for (const [, names, from] of read(DIR, f).matchAll(/^import \{([^}]*)\} from ['"]\.\/_shared\/([^'"]+)['"]/gm)) {
      imports++;
      const text = fs.existsSync(path.join(SHARED, from)) ? read(SHARED, from) : '';
      for (const name of names.split(',').map((n) => n.trim()).filter(Boolean)) {
        if (!new RegExp(`^export (?:async )?(?:function|const) ${name}\\b`, 'm').test(text)) missing.push(`${f}: ${name} from ${from}`);
      }
    }
  }
  assert.ok(imports >= 11, 'the imports were not read');
  assert.deepEqual(missing, []);
});

// ── The device check itself ─────────────────────────────────────────────────
const DEVICE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const IDENTITY = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const SECRET = 's'.repeat(32);
const sign = (payload, key = 'token-key') => `${btoa(payload)}.${createHmac('sha256', key).update(payload).digest('hex')}`;
const inSeconds = (s) => Math.floor(Date.now() / 1000) + s;

// A device_secrets table. `race`: another request registers the device just
// before this one does.
function database({ rows = new Map(), race = null, fail = false } = {}) {
  return {
    rows,
    reads: 0,
    from(table) {
      assert.equal(table, 'device_secrets');
      const db = this;
      return {
        select: () => ({ eq: (_, id) => ({ maybeSingle: async () => {
          db.reads++;
          return fail ? { data: null, error: { message: 'down' } } : { data: rows.get(id) ?? null, error: null };
        } }) }),
        insert: async (row) => {
          if (race) rows.set(row.device_id, race);
          if (rows.has(row.device_id)) return { error: { code: '23505' } };
          rows.set(row.device_id, row);
          return { error: null };
        },
      };
    },
  };
}
const stored = (secret) => ({ secret_salt: 'salt', secret_hash: createHash('sha256').update(`pepper:salt:${secret}`).digest('hex') });

let auth;
before(async () => {
  globalThis.Deno = { env: { get: (name) => ({ DEVICE_SECRET_PEPPER: 'pepper', DEVICE_TOKEN_SECRET: 'token-key' })[name] } };
  auth = await import(pathToFileURL(path.join(SHARED, 'device-auth.ts')).href);
});

test('device check: the first secret is registered, only that one works later', async () => {
  const db = database();
  assert.equal(await auth.verifyOrRegisterDevice(db, DEVICE, SECRET), true);
  assert.ok(!JSON.stringify([...db.rows]).includes(SECRET), 'the secret itself was stored');
  assert.equal(await auth.verifyOrRegisterDevice(db, DEVICE, SECRET), true);
  assert.equal(await auth.verifyOrRegisterDevice(db, DEVICE, 'w'.repeat(32)), false);
});

test('device check: refuses a missing or odd secret, and a database error', async () => {
  for (const secret of [undefined, null, 5, '', 'short', 'x'.repeat(201)]) {
    const db = database();
    assert.equal(await auth.verifyOrRegisterDevice(db, DEVICE, secret), false);
    assert.equal(db.rows.size, 0);
  }
  const quiet = console.error;
  console.error = () => {};
  try { assert.equal(await auth.verifyOrRegisterDevice(database({ fail: true }), DEVICE, SECRET), false); } finally { console.error = quiet; }
});

test('device check: two first requests at once', async () => {
  assert.equal(await auth.verifyOrRegisterDevice(database({ race: stored(SECRET) }), DEVICE, SECRET), true);
  assert.equal(await auth.verifyOrRegisterDevice(database({ race: stored('someone else’s secret') }), DEVICE, SECRET), false);
});

test('device token: a valid one skips the database, any other is refused', async () => {
  const { token, expiresAt } = await auth.issueDeviceToken(DEVICE);
  assert.ok(Math.abs(expiresAt - inSeconds(12 * 3600)) <= 1);
  const db = database();
  assert.equal(await auth.verifyOrRegisterDevice(db, DEVICE, undefined, token), true);
  assert.equal(db.reads, 0);
  const bad = [
    sign(`${OTHER}:${inSeconds(60)}`), sign(`${DEVICE}:${inSeconds(-1)}`), sign(`${DEVICE}:never`),
    sign(`${DEVICE}:${inSeconds(60)}`, 'another key'), sign(`${DEVICE}:${DEVICE}:${inSeconds(60)}`),
    token.slice(0, -1), token.replace(/.$/, (c) => (c === '0' ? '1' : '0')), '%%%.zz', 'no-dot', '', null, 7,
  ];
  for (const t of bad) assert.equal(await auth.verifyOrRegisterDevice(database(), DEVICE, undefined, t), false, String(t));
});

test('identity token: gives back who it was made for, any other is refused', async () => {
  const { token, expiresAt } = await auth.issueIdentityToken(DEVICE, IDENTITY);
  assert.ok(Math.abs(expiresAt - inSeconds(300)) <= 1);
  assert.deepEqual(await auth.verifyIdentityToken(DEVICE, token), { ok: true, identityId: IDENTITY });
  const none = await auth.issueIdentityToken(DEVICE, null);
  assert.deepEqual(await auth.verifyIdentityToken(DEVICE, none.token), { ok: true, identityId: null });
  const bad = [
    sign(`${DEVICE}:${IDENTITY}:${inSeconds(-1)}`), sign(`${DEVICE}:${IDENTITY}:${inSeconds(60)}`, 'another key'),
    (await auth.issueDeviceToken(DEVICE)).token, token.slice(0, -1), '%.%', null,
  ];
  for (const t of bad) assert.deepEqual(await auth.verifyIdentityToken(DEVICE, t), { ok: false }, String(t));
  assert.deepEqual(await auth.verifyIdentityToken(OTHER, token), { ok: false });
});

// Without Max-Age every call costs a second request (and a second log line).
// A `headers` object replaces the library's own list, so a header its client
// starts to send has to be added to cors.ts too.
test('edge functions: every one uses the shared CORS headers, which browsers remember', async () => {
  const without = functions.filter((f) => !/withSupabase\(\{ auth: ['"]publishable['"], cors: CORS \}/.test(read(DIR, f)));
  assert.deepEqual(without, []);
  const { CORS } = await import(pathToFileURL(path.join(SHARED, 'cors.ts')).href);
  const { corsHeaders } = await import('@supabase/supabase-js/cors');
  assert.ok(Number(CORS.headers['Access-Control-Max-Age']) >= 3600);
  const list = (headers, name) => new Set(headers[name].toLowerCase().split(',').map((h) => h.trim()));
  for (const name of ['Access-Control-Allow-Origin', 'Access-Control-Allow-Headers', 'Access-Control-Allow-Methods']) {
    const ours = list(CORS.headers, name);
    assert.deepEqual([...list(corsHeaders, name)].filter((h) => !ours.has(h)), [], name);
  }
});
