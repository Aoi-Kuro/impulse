// A stand-in for the course database, kept in memory, one per test.
//
// Nothing leaves this computer: install() answers every Supabase request
// here and blocks every other address, so a test can never read or write the
// live database. The replies copy the shapes in superbase/edge-functions; if
// a function's reply changes there, change it here too.
import path from 'node:path';

const SUPABASE_JS = path.resolve(import.meta.dirname, '../node_modules/@supabase/supabase-js/dist/umd/supabase.js');
// The site's main font, which it gets from Google Fonts. Without it the text
// would be as wide as whatever font the machine has instead.
const INTER = path.resolve(import.meta.dirname, '../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2');
const INTER_CSS = "@font-face { font-family: 'Inter'; font-weight: 100 900; font-display: swap; src: url(https://fonts.gstatic.com/inter.woff2) format('woff2'); }";
const IDENTITY = '11111111-1111-4111-8111-111111111111';

export class Backend {
  accounts = new Map();   // nickname -> PIN
  attempts = [];          // rows as sync-quiz-attempts returns them
  solveAll = new Map();   // '1_s' -> { data } (data null: reset)
  messages = [];          // forum_messages_public rows
  solutions = [];         // published problem_solutions rows
  settings = { rev: 0, data: {} }; // the account's settings_sync row: code -> { v, t, d }
  nickname = null;        // who this test's device is signed in as
  unlinked = false;       // true: the server links this device to no account
  calls = [];             // every function call: { name, body }
  reads = [];             // every table read and RPC: { path, params }
  oldStatsPanel = false;  // true: a database without migration 023
  unknown = [];           // requests this stand-in has no answer for
  failing = new Set();    // functions that answer 500
  delays = new Map();     // function -> ms before it answers

  called(name) { return this.calls.filter((c) => c.name === name); }

  addMessage(author, body, extra = {}) {
    const row = {
      id: 1001 + this.messages.length, // clear of the pinned message's id (js/core/course-config.js)
      created_at: new Date().toISOString(), author_name: author, device_id: 'another-device',
      identity_id: null, body, scope: 'global', problem_key: null, flag_status: null, flag_reason: null, edited_at: null,
      avatar_svg: null, reply_to_id: null, reply_to_author_name: null, reply_to_body: null, reply_to_flag_status: null, ...extra,
    };
    this.messages.push(row);
    return row;
  }

  addSolution(problemKey, extra = {}) {
    const now = new Date().toISOString();
    const row = {
      id: this.solutions.length + 1, problem_key: problemKey, is_default: true, status: 'published',
      solution: `The solution of ${problemKey}.`, figure: null, author: null, author_link: null, problem_hash: null,
      created_at: now, updated_at: now, ...extra,
    };
    this.solutions.push(row);
    return row;
  }

  async install(context, origin) {
    await context.routeWebSocket(/.*/, () => { /* Realtime: accepted, never answers */ });
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin) {
        if (url.pathname === '/db-status') return route.fulfill({ json: { state: 'up' } });
        if (url.pathname === '/solutions-copy') return route.fulfill({ status: 404, body: '' });
        return route.continue();
      }
      if (url.pathname.includes('/@supabase/supabase-js')) return route.fulfill({ path: SUPABASE_JS, contentType: 'text/javascript' });
      if (url.hostname === 'fonts.googleapis.com' && url.search.includes('family=Inter:')) return route.fulfill({ body: INTER_CSS, contentType: 'text/css' });
      if (url.href === 'https://fonts.gstatic.com/inter.woff2') return route.fulfill({ path: INTER, contentType: 'font/woff2', headers: { 'Access-Control-Allow-Origin': '*' } });
      if (url.hostname.endsWith('.supabase.co')) return this.#supabase(route, url);
      return route.abort();
    });
  }

  async #supabase(route, url) {
    const request = route.request();
    const headers = {
      'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*',
      'Access-Control-Expose-Headers': 'Content-Range',
    };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const reply = (json, status = 200) => route.fulfill({ status, headers, json }).catch(() => { /* the page has gone */ });

    const fn = /^\/functions\/v1\/([\w-]+)$/.exec(url.pathname);
    if (fn) {
      const name = fn[1];
      const body = request.postDataJSON() || {};
      this.calls.push({ name, body });
      const failed = this.failing.has(name);
      if (this.delays.has(name)) await new Promise((r) => setTimeout(r, this.delays.get(name)));
      if (failed) return reply({ ok: false, error: 'server_error' }, 500);
      const answer = this.#functions[name];
      if (!answer) { this.unknown.push(url.pathname); return reply({ ok: false, error: 'not_found' }, 404); }
      if (this.unlinked && /^(sync|delete-quiz)-/.test(name)) return reply({ ok: false, error: 'no_identity' }, 403);
      const { status = 200, ...json } = answer(body);
      if (name === 'claim-nickname' && json.ok) this.unlinked = false;
      return reply(json, status);
    }

    this.reads.push({ path: url.pathname.replace('/rest/v1/', ''), params: url.searchParams });
    const table = /^\/rest\/v1\/(\w+)$/.exec(url.pathname);
    if (table && table[1].startsWith('forum_messages')) {
      const rows = this.#filter(this.messages, url.searchParams);
      headers['Content-Range'] = `0-${Math.max(0, rows.length - 1)}/${rows.length}`;
      if (request.method() === 'HEAD') return route.fulfill({ status: 200, headers });
      const single = (request.headers().accept || '').includes('vnd.pgrst.object');
      if (single) return rows.length ? reply(rows[0]) : reply({ code: 'PGRST116', message: 'no rows' }, 406);
      return reply(rows);
    }
    if (table && table[1] === 'problem_solutions') return reply(this.#filter(this.solutions, url.searchParams));
    if (url.pathname === '/rest/v1/rpc/get_stats_panel') {
      const mine = this.messages.filter((m) => m.author_name === this.nickname).length;
      return reply([{ joined_at: new Date().toISOString(), my_total_messages: mine, total_participants: this.accounts.size, total_unique_participants: 1, total_visits: 321,
        ...(this.oldStatsPanel ? {} : { total_quiz_attempts: this.attempts.length, my_total_quiz_attempts: this.attempts.length }) }]);
    }
    if (url.pathname.startsWith('/storage/v1/object/public/share-cards/')) {
      // As the real storage answers for a file that isn't there.
      if (url.pathname.includes('missing')) return reply({ statusCode: '404', error: 'not_found', message: 'Object not found' }, 400);
      return route.fulfill({ status: 200, headers, contentType: 'image/jpeg', body: Buffer.from('a poster') });
    }
    if (url.pathname.startsWith('/rest/v1/rpc/')) return reply(url.pathname.includes('total') ? this.attempts.length : []);
    this.unknown.push(url.pathname);
    return reply({ message: 'not found' }, 404);
  }

  // The PostgREST filters the forum files use.
  #filter(rows, params) {
    let out = [...rows];
    for (const [column, value] of params) {
      const m = /^(eq|gt|gte|lt|lte|neq|ilike)\.(.*)$/.exec(value);
      if (!m || ['select', 'order', 'limit'].includes(column)) continue;
      const [, op, want] = m;
      const test = {
        eq: (v) => String(v) === want, neq: (v) => String(v) !== want, gt: (v) => Number(v) > Number(want),
        gte: (v) => Number(v) >= Number(want), lt: (v) => Number(v) < Number(want), lte: (v) => Number(v) <= Number(want),
        // Only what the search sends: %words%, with % _ and \ escaped.
        ilike: (v) => String(v).toLowerCase().includes(want.slice(1, -1).replace(/\\(.)/g, '$1').toLowerCase()),
      }[op];
      out = out.filter((row) => test(row[column]));
    }
    if ((params.get('order') || '').startsWith('id.desc')) out.reverse();
    return params.get('limit') ? out.slice(0, Number(params.get('limit'))) : out;
  }

  #functions = {
    'record-visit': () => ({ ok: true }),
    'check-ban': () => ({ ok: true, banned_until: null }),
    'save-push-subscription': () => ({ ok: true }),
    'account-delete': () => ({ ok: true, state: this.unlinked ? 'none' : 'active' }),
    'sync-settings': ({ changes = {}, known_rev, device_id }) => {
      const { settings } = this;
      let changed = false;
      for (const [code, { v, t }] of Object.entries(changes)) {
        if (settings.data[code] && settings.data[code].t >= t) continue;
        settings.data[code] = { v, t, d: device_id };
        changed = true;
      }
      if (changed) settings.rev++;
      const base = { ok: true, rev: settings.rev, server_now: Date.now(), identity_id: IDENTITY };
      return !changed && known_rev === settings.rev ? { ...base, unchanged: true } : { ...base, data: settings.data };
    },

    // A new name: claimed, or the signed-in account renamed. A known one: its PIN.
    'claim-nickname': ({ nickname, pin, rename }) => {
      const known = this.accounts.get(nickname);
      const mine = this.nickname;
      if (known === undefined && mine) {
        if (pin !== this.accounts.get(mine)) return { status: 403, ok: false, error: 'wrong_pin' };
        this.accounts.delete(mine);
        this.accounts.set(nickname, pin);
        for (const m of this.messages) if (m.author_name === mine) m.author_name = nickname;
        this.nickname = nickname;
        return { ok: true, nickname, renamed: true };
      }
      if (known === undefined) {
        if (pin) return { status: 404, ok: false, error: 'not_found' };
        this.accounts.set(nickname, '24680');
        this.nickname = nickname;
        return { ok: true, nickname, created: true, pin: '24680' };
      }
      if (mine === nickname) return { ok: true, nickname, unchanged: true };
      if (!pin || rename) return { status: 409, ok: false, error: 'taken' };
      if (pin !== known) return { status: 403, ok: false, error: 'wrong_pin' };
      this.nickname = nickname;
      return { ok: true, nickname, linked: true };
    },

    'drop-nickname': () => {
      if (!this.nickname) return { status: 404, ok: false, error: 'not_found' };
      this.nickname = null;
      return { ok: true, exited: true, clear_identity_token: true };
    },

    'sync-quiz-attempts': ({ attempts = [] }) => {
      for (const a of attempts) {
        if (!this.attempts.some((b) => b.attempt_hash === a.attempt_hash)) this.attempts.push(a);
      }
      return { ok: true, attempts: this.attempts, identity_id: IDENTITY };
    },

    'delete-quiz-attempt': ({ attempt_hash }) => {
      this.attempts = this.attempts.filter((a) => a.attempt_hash !== attempt_hash);
      return { ok: true };
    },

    'sync-solve-all': ({ action, quiz_num, cumulative, data }) => {
      const key = `${quiz_num}_${cumulative ? 'c' : 's'}`;
      if (action === 'pull') {
        const row = this.solveAll.get(key);
        return { ok: true, found: !!row, data: row ? row.data : null, identity_id: IDENTITY };
      }
      this.solveAll.set(key, { data: action === 'push' ? data : null });
      return { ok: true };
    },

    'post-message': ({ author_name, body, scope, problem_key, device_id }) => {
      const { id, created_at } = this.addMessage(author_name, body, { scope, problem_key, device_id });
      return { ok: true, message: { id, created_at, author_name, body, scope, problem_key } };
    },

    'edit-message': ({ message_id, body, scope, problem_key, device_id }) => {
      const row = this.messages.find((m) => m.id === message_id);
      if (!row) return { status: 404, ok: false, error: 'not_found' };
      if (row.device_id !== device_id) return { status: 403, ok: false, error: 'not_your_message' };
      if (body !== undefined) Object.assign(row, { body, flag_status: null, flag_reason: null, edited_at: new Date().toISOString() });
      if (scope !== undefined) Object.assign(row, { scope, problem_key: scope === 'problem' ? problem_key : null });
      return { ok: true, edited: true, reopened_for_review: body !== undefined };
    },
  };
}
