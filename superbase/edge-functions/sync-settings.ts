// Edge Function: sync-settings
//
// Deploy as "sync-settings". Auth mode: "publishable". "Verify JWT with
// legacy secret" OFF — same conventions as sync-solve-all.ts.
//
// One action does everything js/account/settings-sync.js needs, in a single round
// trip, keyed the same device_id -> identity_devices -> identity_id way as
// the other sync functions:
//   - changes (optional): { code: { v, t } } — the settings this device
//     changed since its last successful sync. Merged per setting by
//     merge_settings_sync() (migration 011_settings_sync.sql): the newer t
//     wins, a tie goes to the higher device id. d is always set here to the
//     sending device_id — never trusted from the client.
//   - known_rev (optional): the rev this device last merged. With no
//     changes and an unchanged rev the reply is just { unchanged: true } —
//     the cheap "anything new?" check every page load and fallback tick
//     makes, which reads one row and sends no settings back.
// Otherwise the reply carries the full merged data and its rev, so a push
// also brings back whatever other devices changed meanwhile.
//
// Every reply carries server_now (ms), which the client uses to correct its
// own clock before stamping changes — a device whose clock runs a day ahead
// would otherwise win every conflict for a day. A t more than a minute in
// the future is clamped to server_now here as well.
//
// settings_sync has RLS enabled with zero policies — reachable only
// through this service-role path, same as solve_all_progress.

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "jsr:@supabase/server@^1";
import { CORS } from "./_shared/cors.ts";
import { issueDeviceToken, issueIdentityToken, verifyIdentityToken, verifyOrRegisterDevice } from "./_shared/device-auth.ts";

// ── Payload limits ──────────────────────────────────────────────────────
// Codes look like "display.showAvatar" or "theme.color". One push
// carries at most MAX_CHANGES of them, each value at most MAX_VALUE_CHARS
// of JSON; merge_settings_sync() caps the stored total at 200 codes.
const CODE_RE = /^[A-Za-z][A-Za-z0-9_]{0,31}\.[A-Za-z][A-Za-z0-9_]{0,47}$/;
const MAX_CHANGES = 80;
const MAX_VALUE_CHARS = 2000;
const FUTURE_SLACK_MS = 60 * 1000;

// Returns the cleaned { code: { v, t, d } } map, or an error message.
function cleanChanges(raw: unknown, deviceId: string, now: number): Record<string, { v: unknown; t: number; d: string }> | string {
  if (raw == null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) return "Invalid changes.";
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > MAX_CHANGES) return "Too many changes.";
  const out: Record<string, { v: unknown; t: number; d: string }> = {};
  for (const [code, entry] of entries) {
    if (!CODE_RE.test(code)) return "Invalid setting code.";
    if (!entry || typeof entry !== "object") return "Invalid change.";
    const { v, t } = entry as { v: unknown; t: unknown };
    if (v === undefined) return "Missing value.";
    if (JSON.stringify(v).length > MAX_VALUE_CHARS) return "Value too large.";
    if (typeof t !== "number" || !Number.isFinite(t) || t < 0) return "Invalid time.";
    const stamp = Math.floor(t);
    out[code] = { v, t: stamp > now + FUTURE_SLACK_MS ? now : stamp, d: deviceId };
  }
  return out;
}

export default {
  fetch: withSupabase({ auth: "publishable", cors: CORS }, async (req, ctx) => {
    const payload = await req.json();
    const { device_id, changes, known_rev, device_secret, device_token, identity_token } = payload ?? {};
    const now = Date.now();

    if (typeof device_id !== "string" || !/^[0-9a-f-]{36}$/i.test(device_id)) {
      return Response.json({ ok: false, error: "Invalid device id." }, { status: 400 });
    }
    const cleaned = cleanChanges(changes, device_id, now);
    if (typeof cleaned === "string") {
      return Response.json({ ok: false, error: cleaned }, { status: 400 });
    }

    const admin = ctx.supabaseAdmin;

    if (!(await verifyOrRegisterDevice(admin, device_id, device_secret, device_token))) {
      return Response.json({ ok: false, error: "device_auth_failed" }, { status: 403 });
    }
    const deviceToken = await issueDeviceToken(device_id);

    let identityId: string | null = null;
    const identityCheck = await verifyIdentityToken(device_id, identity_token);
    if (identityCheck.ok) {
      identityId = identityCheck.identityId;
    } else {
      const { data: link, error: linkErr } = await admin
        .from("identity_devices")
        .select("identity_id")
        .eq("device_id", device_id)
        .maybeSingle();
      if (linkErr) {
        console.error("Identity link lookup error:", linkErr);
        return Response.json({ ok: false, error: "Couldn't verify your identity, try again." }, { status: 500 });
      }
      identityId = link ? link.identity_id : null;
    }
    if (!identityId) {
      return Response.json({ ok: false, error: "no_identity", message: "Claim a name first." }, { status: 403 });
    }
    const identityToken = await issueIdentityToken(device_id, identityId);

    const tokens = {
      ...(deviceToken ? { device_token: deviceToken.token, device_token_expires_at: deviceToken.expiresAt } : {}),
      ...(identityToken ? { identity_token: identityToken.token, identity_token_expires_at: identityToken.expiresAt } : {}),
    };

    let data: Record<string, unknown> = {};
    let rev = 0;

    if (Object.keys(cleaned).length) {
      const { data: merged, error } = await admin.rpc("merge_settings_sync", {
        p_identity: identityId,
        p_device: device_id,
        p_changes: cleaned,
      });
      if (error || !merged) {
        console.error("Settings merge error:", error);
        return Response.json({ ok: false, error: "Couldn't save, try again." }, { status: 500 });
      }
      data = merged.data ?? {};
      rev = Number(merged.rev) || 0;
    } else {
      const { data: row, error } = await admin
        .from("settings_sync")
        .select("data, rev")
        .eq("identity_id", identityId)
        .maybeSingle();
      if (error) {
        console.error("Settings pull error:", error);
        return Response.json({ ok: false, error: "Couldn't fetch, try again." }, { status: 500 });
      }
      rev = row ? Number(row.rev) || 0 : 0;
      if (Number.isInteger(known_rev) && known_rev === rev) {
        return Response.json({ ok: true, unchanged: true, rev, identity_id: identityId, server_now: now, ...tokens });
      }
      data = row ? row.data ?? {} : {};
    }

    return Response.json({ ok: true, data, rev, identity_id: identityId, server_now: now, ...tokens });
  }),
};
