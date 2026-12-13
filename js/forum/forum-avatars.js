// How a person looks in the forum: the colour of the name and the picture beside
// it (their own pattern, the copy kept here, or the first letter).

// ── Name → color, problem_key → tag ──────────────────────────────────────────
function forumColorForName(name) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  const hue = FORUM_NAME_HUES[hash % FORUM_NAME_HUES.length];
  return `hsl(${hue} 65% 55%)`;
}

// Snaps an arbitrary hue to the nearest one in FORUM_NAME_HUES — the same
// vetted set forumColorForName() already picks from. Saturation/lightness
// (the two properties that actually govern contrast against the page
// background) stay locked at the same 65%/55% every name color already
// uses; only the hue moves, so this can never land on something unreadable
// the way trusting DiceBear's raw color as-is could.
function forumNearestSafeHue(hue) {
  let best = FORUM_NAME_HUES[0];
  let bestDist = 360;
  for (const h of FORUM_NAME_HUES) {
    // Circular distance — hue is a position on a 360° wheel, so 350 and 10
    // are only 20° apart, not 340°.
    const dist = Math.min(Math.abs(h - hue), 360 - Math.abs(h - hue));
    if (dist < bestDist) { bestDist = dist; best = h; }
  }
  return best;
}

// Pulls a representative hue out of a poster's stored DiceBear identicon
// SVG, so their name color visually echoes their avatar instead of being
// picked from an unrelated hash of their name. Reads every fill="#..." in
// the markup, skips near-white/near-black/gray ones (background/outline
// cells, not the pattern's actual accent color — and greys have no
// meaningful hue to contribute anyway), and averages the rest. Identicons
// normally repeat one accent color across several cells, so this is
// usually just that color's hue.
function forumHueFromAvatarSvg(svgMarkup) {
  const hexes = svgMarkup.match(/#[0-9a-fA-F]{6}/g);
  if (!hexes || !hexes.length) return null;
  let sumSin = 0, sumCos = 0, count = 0;
  for (const hex of hexes) {
    const r = parseInt(hex.slice(1, 3), 16) / 255;
    const g = parseInt(hex.slice(3, 5), 16) / 255;
    const b = parseInt(hex.slice(5, 7), 16) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const delta = max - min;
    const lightness = (max + min) / 2;
    if (delta < 0.08 || lightness < 0.12 || lightness > 0.92) continue;
    let hue;
    if (max === r) hue = ((g - b) / delta) % 6;
    else if (max === g) hue = (b - r) / delta + 2;
    else hue = (r - g) / delta + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
    // Averaging hues directly breaks near the 0°/360° wrap (350° and 10°
    // would naively average to 180°, the opposite color), so average their
    // positions on the unit circle instead and convert back at the end.
    sumSin += Math.sin(hue * Math.PI / 180);
    sumCos += Math.cos(hue * Math.PI / 180);
    count++;
  }
  if (!count) return null;
  let avgHue = Math.atan2(sumSin, sumCos) * 180 / Math.PI;
  if (avgHue < 0) avgHue += 360;
  return avgHue;
}

// What renderForumMessage actually calls for the author name color: Gemini
// (identified by device_id, see FORUM_GEMINI_BOT_DEVICE_ID — not by
// author_name, since that's just free text anyone typing "Gemini" could
// match) always gets the theme's own near-black/near-white text color
// instead of a hash/avatar color, so it reads as a neutral system voice
// rather than looking like "just another colorful username" next to
// everyone else's posts. Otherwise prefers the poster's own avatar color
// (snapped to the safe palette) when they have a stored avatar, falling
// back to the old name-hash color for posters without one yet (unclaimed,
// or claimed before avatars shipped).
function forumColorForMessage(msg) {
  if (msg.device_id === FORUM_GEMINI_BOT_DEVICE_ID) return 'var(--text)';
  if (msg.avatar_svg) {
    const rawHue = forumHueFromAvatarSvg(msg.avatar_svg);
    if (rawHue !== null) return `hsl(${forumNearestSafeHue(rawHue)} 65% 55%)`;
  }
  return forumColorForName(msg.author_name);
}

// ── Local avatar cache ────────────────────────────────────────────────────────
// get_author_stats can fail to load on a bad connection, and the fallback
// used to always be the plain colored-initial avatar (forumInitialsAvatarEl)
// even for someone whose real identicon was successfully fetched moments
// earlier. Caching the last-fetched SVG per nickname means a flaky
// connection shows "your actual identicon, possibly a little stale" instead
// of "not your identicon at all". Keyed by nickname (lowercased) —
// specifically so a rename can't get stuck showing the old identicon: the
// new name has no cache entry of its own yet, so it correctly falls through
// to the initials fallback until the new name's own fetch succeeds at least
// once, rather than reusing whatever was cached under the old name.
//
// Only ever consulted on an actual fetch FAILURE (network error, no client),
// never when the server successfully confirms "this identity has no
// avatar_svg" (unclaimed, or claimed before avatars existed) — that's a
// real "no avatar" state, not a connectivity problem, and showing a stale
// cached image there would be actively misleading rather than helpful.
const FORUM_AVATAR_CACHE_KEY = STORAGE_PREFIX + '_forum_avatar_cache';
const FORUM_AVATAR_CACHE_MAX_ENTRIES = 50; // small cap so a long session browsing many profiles can't grow this unbounded

function _loadAvatarCache() {
  try {
    const parsed = JSON.parse(localStorage.getItem(FORUM_AVATAR_CACHE_KEY));
    return (parsed && typeof parsed === 'object') ? parsed : {};
  } catch (e) { return {}; }
}

function getCachedAvatarSvg(nickname) {
  const entry = _loadAvatarCache()[nickname.toLowerCase()];
  return entry ? entry.svg : null;
}

function setCachedAvatarSvg(nickname, svg) {
  const cache = _loadAvatarCache();
  cache[nickname.toLowerCase()] = { svg, at: Date.now() };
  const keys = Object.keys(cache);
  if (keys.length > FORUM_AVATAR_CACHE_MAX_ENTRIES) {
    keys.sort((a, b) => cache[a].at - cache[b].at);
    delete cache[keys[0]]; // evict the single oldest entry — good enough for a soft cap, no need for a full LRU
  }
  try { localStorage.setItem(FORUM_AVATAR_CACHE_KEY, JSON.stringify(cache)); }
  catch (e) { /* storage full/unavailable — this cache is purely best-effort, safe to skip */ }
}

// Wraps forumInitialsAvatarEl: checks the local avatar cache first, so a
// name that had its real identicon rendered earlier in this session (or a
// past one) never falls back to the plain letter square as long as
// *something* real is on hand — even if the current lookup says "no
// avatar_svg" (e.g. a stale/incorrect result, a transient server hiccup
// that isn't a hard fetch failure, or a name-matching edge case upstream).
// Only reaches for the bare initials when there is truly nothing cached
// under this name yet.
//
// Kept as the instant, synchronous piece of the chain — see
// forumResolveAvatarEl below for the full cache → live DiceBear fetch →
// initials sequence; this one is what that function falls back to
// immediately while a fetch is still in flight, and what callers use
// directly if they need something on-screen with no await at all.
function forumAvatarOrCachedInitialsEl(name) {
  const cached = getCachedAvatarSvg(name);
  return cached ? forumUserAvatarEl(cached, name) : forumInitialsAvatarEl(name);
}

// ── Client-side DiceBear fallback ────────────────────────────────────────────
// claim-nickname.ts already fetches and stores a DiceBear identicon at
// claim/rename time (see DICEBEAR_IDENTICON_URL there), so almost every
// message ships with a ready-made avatar_svg straight from the database.
// The only time this ever fires is the leftover case where that server-side
// fetch failed right when someone claimed/renamed (DiceBear down or
// rate-limited at that moment) — this is a same-URL, client-side retry of
// that one missed fetch, not a general-purpose avatar source.
const FORUM_DICEBEAR_IDENTICON_URL = 'https://api.dicebear.com/10.x/identicon/svg?seed=';

async function fetchForumIdenticonSvg(seed) {
  try {
    const res = await fetch(FORUM_DICEBEAR_IDENTICON_URL + encodeURIComponent(seed));
    if (!res.ok) return null;
    return await res.text();
  } catch (e) {
    return null; // offline/network error — treat exactly like a non-OK response
  }
}

// Coalesces concurrent lookups for the same name — e.g. several messages
// from the same never-avatar'd poster all rendering at once — into a single
// live DiceBear request instead of firing one per row.
const _forumAvatarFetchInFlight = new Map();

// Full fallback chain for "the database has no avatar_svg for this name":
//   1. local cache — a real identicon already seen this session/browser
//   2. (the database itself — already checked by the caller before this
//      function is ever reached; see the call sites below)
//   3. a direct client-side DiceBear request (same URL/seed the server
//      uses), covering the case where the *server-side* fetch failed
//   4. the plain colored-initial square — only once 1–3 all miss
// Any successful hit at step 1 or 3 is written into the local cache so
// later lookups for this name (any tab, this browser) skip straight to
// step 1 from then on.
async function forumResolveAvatarEl(name) {
  const cached = getCachedAvatarSvg(name);
  if (cached) return forumUserAvatarEl(cached, name);

  const key = name.toLowerCase();
  let pending = _forumAvatarFetchInFlight.get(key);
  if (!pending) {
    pending = fetchForumIdenticonSvg(name);
    pending.finally(() => _forumAvatarFetchInFlight.delete(key));
    _forumAvatarFetchInFlight.set(key, pending);
  }
  const svg = await pending;
  if (svg) {
    setCachedAvatarSvg(name, svg);
    return forumUserAvatarEl(svg, name);
  }
  return forumInitialsAvatarEl(name);
}

// Fallback for the profile popup's avatar when the person has no stored
// DiceBear identicon (never claimed a nickname, or claimed before avatars
// shipped) — a plain colored square with their first letter, using the same
// name-hash color every unclaimed author's name text already uses
// (forumColorForName), so the fallback still visually ties back to them.
function forumInitialsAvatarEl(name) {
  const wrap = document.createElement('div');
  wrap.className = 'forum-message-avatar forum-message-avatar-user forum-message-avatar-initials';
  wrap.style.background = forumColorForName(name);
  wrap.textContent = (name.trim()[0] || '?').toUpperCase();
  return wrap;
}

// Names of forum "bot" authors whose messages get a defensive markdown
// cleanup pass (see stripMarkdownArtifacts) before display. This is a
// backstop, not the primary fix — Gemini is instructed server-side not to
// use markdown at all, since this forum only renders LaTeX math, nothing
// else. LLMs don't follow formatting instructions with 100% reliability, so
// this catches any stray **bold**/# header/backtick syntax that slips
// through and would otherwise show up as literal asterisks/hashes.
const FORUM_BOT_AUTHORS = ['Gemini'];

// Bot text only. Also takes out empty lines right before or after a $$...$$
// line and squeezes 2+ empty lines into one: the forum already spaces a
// displayed equation, so those made answers much taller for nothing. Same
// rule as tightenGeminiLayout() in post-message.ts; doing it here as well
// fixes answers saved before that existed.
function stripMarkdownArtifacts(text) {
  return text
    .replace(/\n(?:[ \t]*\n)+(?=[ \t]*\$\$)/g, '\n')
    .replace(/(\$\$)[ \t]*\n(?:[ \t]*\n)+/g, '$1\n')
    .replace(/\n(?:[ \t]*\n){2,}/g, '\n\n')
    .replace(/\*\*(.+?)\*\*/g, '$1')      // **bold**
    .replace(/__(.+?)__/g, '$1')          // __bold__
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1$2') // *italic* (not part of **)
    .replace(/`([^`]+)`/g, '$1')          // `code`
    .replace(/^#{1,6}\s+/gm, '');         // # headers
}

// The official Gemini logo (images/gemini-logo.svg — the real icon file,
// not a redrawn approximation), so the official bot's own posts are
// distinguishable at a glance from someone who merely typed "Gemini" as
// their display name.
//
// Referenced via <img src="...">, NOT inlined, unlike the rest of this
// file's avatar helpers — this particular file is a ~530KB Illustrator
// export with several embedded raster layers (that's what gives it its
// rich gradient look; a flat CSS/SVG gradient can't reproduce it). Inlining
// something that size into every message row's markup would mean
// re-parsing it once per visible message; as an <img> it's fetched and
// decoded once by the browser and then just reused from cache for every
// other avatar on the page, no matter how many messages are showing.
function forumGeminiAvatarEl() {
  const wrap = document.createElement('div');
  wrap.className = 'forum-message-avatar';
  wrap.title = 'Gemini — official bot reply';
  const img = document.createElement('img');
  img.className = 'gemini-mark';
  img.src = 'images/gemini-logo.svg';
  img.alt = 'Gemini';
  wrap.appendChild(img);
  return wrap;
}

// Per-user identicon avatar (Case B from the avatar discussion): the raw
// DiceBear SVG stored on the poster's identities row at claim/rename time
// (claim-nickname.ts) and surfaced on each message via avatar_svg on
// forum_messages_public. Inserted with innerHTML — safe here because this
// string never comes from arbitrary user input, only from our own Edge
// Function's fetch to DiceBear (unlike forumGeminiAvatarEl above, which
// points an <img> at a static file rather than inlining markup, since that
// file is far too large to duplicate into every message row).
function forumUserAvatarEl(svgMarkup, name) {
  const wrap = document.createElement('div');
  wrap.className = 'forum-message-avatar forum-message-avatar-user';
  wrap.title = name;
  wrap.innerHTML = svgMarkup;
  return wrap;
}

// Rows with neither a bot avatar nor a stored identicon (name claimed
// before this feature shipped, or DiceBear was unreachable at claim time)
// get an invisible same-size stand-in instead of no avatar at all, so
// every message's author/body starts at the same left edge regardless of
// which case applies — visibility:hidden keeps the layout space without
// showing anything (see .forum-message-avatar-spacer in forum.css).
function forumAvatarSpacerEl() {
  const spacer = document.createElement('div');
  spacer.className = 'forum-message-avatar forum-message-avatar-spacer';
  spacer.setAttribute('aria-hidden', 'true');
  return spacer;
}

// Invisible same-size stand-in for the ✎ edit button, used only for your
// own message once it's been 'deleted' — at that point it's not flaggable
// (self-flagging doesn't exist) and not editable (removed messages stay
// removed), so neither icon applies, but the date still needs to land in
// the same spot as every other human row's. Same technique as
// forumAvatarSpacerEl() above.
function forumEditBtnSpacerEl() {
  const spacer = document.createElement('span');
  spacer.className = 'forum-edit-btn forum-edit-btn-spacer';
  spacer.textContent = '✎';
  spacer.setAttribute('aria-hidden', 'true');
  return spacer;
}
