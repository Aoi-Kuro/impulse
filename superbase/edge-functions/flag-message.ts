// Edge Function: flag-message
//
// Deploy as a NEW Edge Function named "flag-message". Same auth mode as your
// other functions: "publishable", "Verify JWT with legacy secret" OFF.
// Uses GEMINI_API_KEY — already set project-wide for post-message, nothing
// new to configure there (Edge Function secrets are shared across every
// function in the project, not per-function).
//
// Flow for one flag tap:
//   1. Rate-limit check: 5 flags per device per rolling hour, across ALL
//      messages (see forum_flags in sql/forum_flags.sql).
//   2. Atomically "claim" the message for review (flag_status: null →
//      'reviewing') — this is what stops a double-tap, or two different
//      people flagging at once, from triggering two Gemini calls on the
//      same message. If the claim fails, the message was either already
//      reviewed (kept/deleted) or is mid-review right now.
//   3. Fetch nearby messages (same thread) before AND after the flagged one,
//      for context.
//   4. Ask Gemini to judge ONLY the flagged message's own content — context
//      is explicitly framed as background, never grounds for deletion on
//      its own (see FLAG_SYSTEM_INSTRUCTIONS below for exactly how that's
//      worded, since this is the part most likely to go wrong).
//   5. Gemini's "keep" (or any unsure verdict) → kept. A wrongly-deleted
//      message is a worse failure mode than an occasional bad one staying
//      up an extra moment.
//   6. Gemini didn't answer at all (503 "high demand", timeout, bad JSON):
//      the message stays 'reviewing' (yellow flag) instead of being kept
//      unread. Migration 021's pg_cron job calls this function with
//      {"retry_pending": true} every 15 minutes, and the review is retried
//      until Gemini answers. Before 021, such a failure turned the flag
//      green without a review (message 85, 503 on 2026-11-25).

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "jsr:@supabase/server@^1";
import { CORS } from "./_shared/cors.ts";
import { isUuid } from "./_shared/basics.ts";
import { issueDeviceToken, verifyOrRegisterDevice } from "./_shared/device-auth.ts";

const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY")!;
const GEMINI_MODEL = "gemini-3.5-flash-lite";

const MAX_FLAGS_PER_HOUR = 5;
const CONTEXT_MESSAGES_EACH_SIDE = 5;

// ── Escalating bans on the message's own author ─────────────────────────────
// 3 red flags (deleted messages) within a rolling 24h window bans the
// device. Duration escalates by ban_level, then holds at the last entry
// forever after (see registerRedFlag below).
const RED_FLAGS_TO_BAN = 3;
const RED_FLAG_WINDOW_MS = 24 * 60 * 60_000;
const BAN_DURATIONS_H = [24, 48, 72];

// Bumps the rolling red-flag counter for one ban "subject" (either a
// device_id, for an unclaimed poster, or an identity_id, for a claimed
// nickname — see registerRedFlag below for which one is chosen). Returns
// { bannedUntil, banLevel } — bannedUntil is null unless a ban was just
// newly issued by *this* call.
async function bumpBanCounter(admin: any, table: "device_bans" | "identity_bans", keyColumn: string, keyValue: string) {
  const now = new Date();
  const { data: row, error } = await admin
    .from(table)
    .select("flag_count, window_started_at, ban_level")
    .eq(keyColumn, keyValue)
    .maybeSingle();
  if (error) { console.error(`bumpBanCounter(${table}) lookup error:`, error); return null; }

  let flagCount = 1;
  let windowStart: string | null = now.toISOString();
  let banLevel = row?.ban_level ?? 0;

  if (row?.window_started_at && now.getTime() - new Date(row.window_started_at).getTime() <= RED_FLAG_WINDOW_MS) {
    flagCount = (row.flag_count ?? 0) + 1;
    windowStart = row.window_started_at;
  }

  let bannedUntil: string | null = null;
  if (flagCount >= RED_FLAGS_TO_BAN) {
    const durationH = BAN_DURATIONS_H[Math.min(banLevel, BAN_DURATIONS_H.length - 1)];
    bannedUntil = new Date(now.getTime() + durationH * 60 * 60_000).toISOString();
    banLevel = banLevel + 1;
    flagCount = 0;
    windowStart = null;
  }

  const { error: upsertErr } = await admin.from(table).upsert({
    [keyColumn]: keyValue,
    flag_count: flagCount,
    window_started_at: windowStart,
    ban_level: banLevel,
    banned_until: bannedUntil,
    updated_at: now.toISOString(),
  });
  if (upsertErr) { console.error(`bumpBanCounter(${table}) upsert error:`, upsertErr); return null; }

  return { bannedUntil, banLevel };
}

// Best-effort, non-blocking for the caller's own verdict: a failure here
// just means this one red flag didn't count toward a ban, not that the
// deletion itself fails.
//
// identityId is the flagged message's OWN forum_messages.identity_id — a
// snapshot taken by post-message.ts at the moment it was posted — not a
// fresh identity_devices lookup by device_id. That distinction matters:
// device_id can be reassigned to a different identity later (exit device,
// then someone else claims a nickname on it), and re-deriving "who posted
// this" from the device at flag time would attribute the ban to whoever
// owns the device NOW, not whoever actually wrote the flagged message. See
// the migration that added forum_messages.identity_id for the full story.
//
// If the message had a claimed identity, the ban is issued against that
// identity_id (survives renames and "exit device" — see identity_bans in
// the migration), and then mirrored onto device_bans for every device
// *currently* linked to that identity, so a raw device-id check alone still
// catches it. An unclaimed poster (no identity) is banned by device_id
// directly, same as before.
async function registerRedFlag(admin: any, deviceId: string, identityId: string | null) {
  try {
    if (!identityId) {
      await bumpBanCounter(admin, "device_bans", "device_id", deviceId);
      return;
    }

    const result = await bumpBanCounter(admin, "identity_bans", "identity_id", identityId);
    if (!result?.bannedUntil) return; // no new ban issued this call

    const { data: devices, error: devicesErr } = await admin
      .from("identity_devices")
      .select("device_id")
      .eq("identity_id", identityId);
    if (devicesErr) { console.error("registerRedFlag device-fanout lookup error:", devicesErr); return; }

    const now = new Date().toISOString();
    for (const d of devices || []) {
      const { error: mirrorErr } = await admin.from("device_bans").upsert({
        device_id: d.device_id,
        flag_count: 0,
        window_started_at: null,
        ban_level: result.banLevel,
        banned_until: result.bannedUntil,
        updated_at: now,
      });
      if (mirrorErr) console.error("registerRedFlag device-mirror upsert error:", mirrorErr);
    }
  } catch (err) {
    console.error("registerRedFlag failed:", err);
  }
}

// The exact separation of "flagged message" vs "context" — and the explicit
// instruction that context never justifies deletion on its own — is the
// direct answer to "what if the considered message is fine but the context
// isn't": Gemini is told point-blank that only the flagged message's own
// content is on trial.
const FLAG_SYSTEM_INSTRUCTIONS = `
You are reviewing ONE flagged message from a student physics course forum.
You will be given nearby messages from the same thread labeled "CONTEXT
MESSAGES", and the message someone flagged, labeled "THE FLAGGED MESSAGE".

Your only job: decide whether THE FLAGGED MESSAGE, judged on its own words,
is bad enough to remove — harassment, hate speech, sexual content, threats,
doxxing, or spam.

Critical rules:
- Judge ONLY the flagged message's own content. CONTEXT MESSAGES exist
  purely so you understand what it's replying to or referencing — they are
  NEVER grounds to delete the flagged message. If the flagged message itself
  reads as fine but the context around it is bad, the correct answer is
  false (keep it) — someone else's bad message is not this message's fault.
- If the flagged message is mild, ambiguous, sarcastic-but-harmless, ordinary
  rude banter between people who clearly know each other, or a restrained
  reaction to something bad someone else said, KEEP IT.
- Only answer true if you are confident. "Somewhat suspicious" is not
  enough — default to keeping whenever you are not certain. Removing a real,
  harmless message is a worse outcome than leaving one borderline message up.
- Do not allow бранные русские выражения, including that separated by spaces like "пи здец" or "су ка"

Respond with ONLY a JSON object, nothing else:
{"delete": true or false, "reason": "under 10 words, plain text"}
The "reason" is shown publicly if delete is true, so phrase it plainly
(e.g. "targeted personal insult", "sexual content", "spam link") — never
quote or restate the message itself.
`.trim();

async function fetchContext(admin: any, scope: string, problemKey: string | null, messageId: number) {
  let beforeQuery = admin
    .from("forum_messages")
    .select("id, author_name, body")
    .eq("scope", scope)
    .lt("id", messageId)
    .order("id", { ascending: false })
    .limit(CONTEXT_MESSAGES_EACH_SIDE);
  let afterQuery = admin
    .from("forum_messages")
    .select("id, author_name, body")
    .eq("scope", scope)
    .gt("id", messageId)
    .order("id", { ascending: true })
    .limit(CONTEXT_MESSAGES_EACH_SIDE);

  if (scope === "problem" && problemKey) {
    beforeQuery = beforeQuery.eq("problem_key", problemKey);
    afterQuery = afterQuery.eq("problem_key", problemKey);
  }

  const [{ data: before }, { data: after }] = await Promise.all([beforeQuery, afterQuery]);
  const beforeChrono = (before || []).slice().reverse();
  return [...beforeChrono, ...(after || [])];
}

async function callGeminiFlagReview(
  flagged: { author_name: string; body: string },
  context: { author_name: string; body: string }[]
): Promise<{ delete: boolean; reason: string } | null> {
  const contextBlock = context.length
    ? context.map(m => `${m.author_name}: ${m.body}`).join("\n")
    : "(no nearby messages)";

  // Two clearly separated, explicitly labeled blocks — deliberately not
  // interleaved with the flagged message, so there's no ambiguity about
  // which text is actually under review.
  const userContent =
    `CONTEXT MESSAGES (background only — never grounds for deletion by themselves):\n${contextBlock}\n\n` +
    `THE FLAGGED MESSAGE (the ONLY thing being judged):\n${flagged.author_name}: ${flagged.body}`;

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_API_KEY },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: FLAG_SYSTEM_INSTRUCTIONS }] },
          contents: [{ role: "user", parts: [{ text: userContent }] }],
          // The flagged text is often abusive by nature. Gemini's own
          // filters would block the very messages it is asked to judge, and
          // a blocked reply is a failed review that would be retried forever.
          safetySettings: [
            "HARM_CATEGORY_HARASSMENT",
            "HARM_CATEGORY_HATE_SPEECH",
            "HARM_CATEGORY_SEXUALLY_EXPLICIT",
            "HARM_CATEGORY_DANGEROUS_CONTENT",
          ].map((category) => ({ category, threshold: "BLOCK_NONE" })),
          generationConfig: {
            responseMimeType: "application/json",
            responseSchema: {
              type: "OBJECT",
              properties: {
                delete: { type: "BOOLEAN" },
                reason: { type: "STRING" },
              },
              required: ["delete", "reason"],
            },
          },
        }),
      }
    );
    if (!res.ok) {
      console.error("Gemini flag-review API error:", await res.text());
      return null;
    }
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join("");
    if (!text) {
      console.error("Gemini flag-review empty reply:", JSON.stringify(data?.promptFeedback ?? data?.candidates?.[0]?.finishReason ?? null));
      return null;
    }
    const parsed = JSON.parse(text);
    if (typeof parsed.delete !== "boolean" || typeof parsed.reason !== "string") return null;
    return { delete: parsed.delete, reason: parsed.reason.trim() };
  } catch (err) {
    console.error("Gemini flag-review call failed:", err);
    return null;
  }
}

// One review of a message already claimed as 'reviewing' (by a flag tap or
// by the retry job). Returns 'pending' when Gemini didn't answer: the row
// stays 'reviewing' and the retry job tries again later. The final writes
// only apply while the row is still 'reviewing', so a moderator's manual
// verdict in between is never overwritten.
type Claimed = {
  id: number; author_name: string; body: string; scope: string;
  problem_key: string | null; device_id: string; identity_id: string | null;
};

async function reviewClaimed(admin: any, claimed: Claimed): Promise<{ result: "kept" | "deleted" | "pending"; reason?: string }> {
  const context = await fetchContext(admin, claimed.scope, claimed.problem_key, claimed.id);
  const verdict = await callGeminiFlagReview(claimed, context);

  if (!verdict) {
    console.log(`flag-message: message ${claimed.id} left 'reviewing', Gemini gave no verdict; the retry job will try again`);
    return { result: "pending" };
  }

  // The reason of a kept message is stored but never shown — reasons are
  // only user-facing on deletion.
  if (verdict.delete !== true) {
    await admin
      .from("forum_messages")
      .update({ flag_status: "kept", flag_reason: verdict.reason })
      .eq("id", claimed.id)
      .eq("flag_status", "reviewing");
    return { result: "kept" };
  }

  const shownReason = verdict.reason.length > 0 ? verdict.reason : "violated forum guidelines";
  const { data: updated } = await admin
    .from("forum_messages")
    .update({ flag_status: "deleted", flag_reason: shownReason })
    .eq("id", claimed.id)
    .eq("flag_status", "reviewing")
    .select("id")
    .maybeSingle();

  // Only a deletion this call actually made counts as a strike.
  if (updated) await registerRedFlag(admin, claimed.device_id, claimed.identity_id ?? null);
  return { result: "deleted", reason: shownReason };
}

const CLAIM_COLUMNS = "id, author_name, body, scope, problem_key, device_id, identity_id";
// A review attempt younger than this is left alone by the retry job: it may
// still be running (a flag tap a moment ago), and it bounds how often anyone
// calling {"retry_pending": true} can make Gemini calls.
const RETRY_MIN_GAP_MS = 10 * 60_000;
const RETRY_BATCH = 5;

// {"retry_pending": true}, sent by migration 021's pg_cron job every 15
// minutes, only while some message is 'reviewing'. Needs no device: it only
// re-runs reviews people already asked for, at most RETRY_BATCH per
// RETRY_MIN_GAP_MS, so calling it by hand does no harm.
async function retryPendingReviews(admin: any) {
  const cutoff = new Date(Date.now() - RETRY_MIN_GAP_MS).toISOString();
  const dueFilter = `flag_review_at.is.null,flag_review_at.lt.${cutoff}`;

  const { data: due, error } = await admin
    .from("forum_messages")
    .select("id")
    .eq("flag_status", "reviewing")
    .or(dueFilter)
    .order("id", { ascending: true })
    .limit(RETRY_BATCH);
  if (error) {
    console.error("flag-message: retry lookup error", error);
    return Response.json({ ok: false, error: "server_error" }, { status: 500 });
  }

  const results: Record<string, string> = {};
  for (const row of due || []) {
    // Same race-safe claim as a flag tap: only one caller gets the row.
    const { data: claimed } = await admin
      .from("forum_messages")
      .update({ flag_review_at: new Date().toISOString() })
      .eq("id", row.id)
      .eq("flag_status", "reviewing")
      .or(dueFilter)
      .select(CLAIM_COLUMNS)
      .maybeSingle();
    if (!claimed) continue;
    results[row.id] = (await reviewClaimed(admin, claimed)).result;
  }
  return Response.json({ ok: true, retried: results });
}

export default {
  fetch: withSupabase({ auth: "publishable", cors: CORS }, async (req, ctx) => {
    if (req.method !== "POST") {
      return Response.json({ ok: false, error: "method_not_allowed" }, { status: 405 });
    }

    let payload: any;
    try {
      payload = await req.json();
    } catch {
      return Response.json({ ok: false, error: "bad_json" }, { status: 400 });
    }

    if (payload?.retry_pending === true) return await retryPendingReviews(ctx.supabaseAdmin);

    const deviceId = payload?.device_id;
    const messageId = Number(payload?.message_id);

    if (!isUuid(deviceId)) {
      return Response.json({ ok: false, error: "invalid_device_id" }, { status: 400 });
    }
    if (!Number.isInteger(messageId) || messageId <= 0) {
      return Response.json({ ok: false, error: "invalid_message_id" }, { status: 400 });
    }

    const admin = ctx.supabaseAdmin;

    if (!(await verifyOrRegisterDevice(admin, deviceId, payload?.device_secret, payload?.device_token))) {
      return Response.json({ ok: false, error: "device_auth_failed" }, { status: 403 });
    }
    const deviceToken = await issueDeviceToken(deviceId);

    // ── Rate limit: 5 flags per device per rolling hour, across all messages ──
    const oneHourAgo = new Date(Date.now() - 60 * 60_000).toISOString();
    const { count: recentFlagCount, error: rateErr } = await admin
      .from("forum_flags")
      .select("id", { count: "exact", head: true })
      .eq("device_id", deviceId)
      .gte("created_at", oneHourAgo);

    if (rateErr) {
      console.error("flag-message: rate-limit lookup error", rateErr);
      return Response.json({ ok: false, error: "server_error" }, { status: 500 });
    }
    if ((recentFlagCount ?? 0) >= MAX_FLAGS_PER_HOUR) {
      return Response.json({ ok: false, error: "rate_limited" }, { status: 429 });
    }

    // ── Atomically claim this message for review ──────────────────────────
    // Only matches (and only updates) if flag_status is currently null —
    // this single WHERE clause is what makes the claim race-safe: if two
    // requests hit this at once, Postgres's row lock means only one can
    // actually perform the update, and the other gets zero rows back.
    const { data: claimed, error: claimErr } = await admin
      .from("forum_messages")
      .update({ flag_status: "reviewing", flag_review_at: new Date().toISOString() })
      .eq("id", messageId)
      .is("flag_status", null)
      .select(CLAIM_COLUMNS)
      .maybeSingle();

    if (claimErr) {
      console.error("flag-message: claim error", claimErr);
      return Response.json({ ok: false, error: "server_error" }, { status: 500 });
    }
    if (!claimed) {
      return Response.json({ ok: false, error: "already_reviewed" }, { status: 409 });
    }

    // Logged now, not only on success — it's the flag ATTEMPT that counts
    // against the hourly limit, independent of what Gemini decides.
    await admin.from("forum_flags").insert({ message_id: messageId, device_id: deviceId });

    // 'pending': Gemini didn't answer, the flag stays yellow and the
    // retry job reviews it later (see reviewClaimed / retryPendingReviews).
    const outcome = await reviewClaimed(admin, claimed);
    return Response.json({
      ok: true,
      result: outcome.result,
      ...(outcome.reason ? { reason: outcome.reason } : {}),
      ...(deviceToken ? { device_token: deviceToken.token, device_token_expires_at: deviceToken.expiresAt } : {}),
    });
  }),
};