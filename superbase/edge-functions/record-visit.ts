// Edge Function: record-visit
//
// Deploy this as a NEW Supabase Edge Function named "record-visit"
// (dashboard → Edge Functions → New Function). Auth mode: "publishable",
// same as post-message/claim-nickname — the browser calls it with the
// publishable key, no login involved. Make sure "Verify JWT with legacy
// secret" is OFF for this function too (same dashboard quirk noted for
// post-message).
//
// Called once per page load from js/core/site-visits.js — see that file for why
// this fires unconditionally on every page, not just when the forum is
// opened. One database call, record_site_visit (migration 024, to be run before
// this is deployed), with two effects, best-effort:
//
//   1. Always insert one row into site_visits — the
//      raw "every visit" counter, no dedup.
//   2. If a valid device_id was sent, upsert it into site_device_sightings
//      — the raw "unique devices ever
//      seen" set that get_stats_panel later collapses by registered
//      identity.
//
// No moderation, no secrets beyond what Supabase auto-injects — this never
// touches user-authored content, just counters.
import { withSupabase } from 'npm:@supabase/server@^1';
import { CORS } from './_shared/cors.ts';
import { isUuid } from './_shared/basics.ts';

export default {
  fetch: withSupabase({ auth: 'publishable', cors: CORS }, async (req, ctx) => {
    if (req.method !== 'POST') {
      return Response.json({ ok: false, error: 'method_not_allowed' }, { status: 405 });
    }

    let payload: any = {};
    try { payload = await req.json(); } catch { /* body is optional */ }

    const deviceId: unknown = payload?.device_id;
    const db = ctx.supabaseAdmin;

    const { error } = await db.rpc('record_site_visit', { p_device_id: isUuid(deviceId) ? deviceId : null });
    if (error) console.error('record-visit: error', error);

    // Best-effort either way — a person's page load should never fail or
    // even visibly wait on this.
    return Response.json({ ok: true });
  }),
};