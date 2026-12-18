// Who is writing: the nickname, PIN and sign-in of this device, and their windows
// (Getting Started, sign up and log in, show the PIN, change the nickname, log
// out of this device). The whole site uses these, not only the forum.

// ── Composer: identity helpers ───────────────────────────────────────────────
function getForumDeviceId() {
  let id = localStorage.getItem(FORUM_DEVICE_ID_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(FORUM_DEVICE_ID_KEY, id);
  }
  return id;
}

// device_id is shown to every reader of the forum (it rides along on every
// message via forum_messages_public), so it can never be trusted as proof
// of "this is my device" on its own — see migration
// 001_device_secrets.sql. This secret is the actual proof: generated once,
// right alongside device_id, and never sent anywhere except in this
// device's own requests. The server registers whatever secret it sees the
// very first time a device_id shows up (trust-on-first-use) and checks
// against that same value on every later request for that device_id — so
// this only needs to be generated once, exactly like device_id itself, not
// re-issued or rotated by any explicit "register" call.
const FORUM_DEVICE_SECRET_KEY = STORAGE_PREFIX + '_forum_device_secret';
function getForumDeviceSecret() {
  let secret = localStorage.getItem(FORUM_DEVICE_SECRET_KEY);
  if (!secret) {
    // 32 random bytes as hex (64 chars) — comfortably within the
    // server-side 16-200 char bound and unguessable regardless of how
    // public device_id itself is.
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    secret = Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(FORUM_DEVICE_SECRET_KEY, secret);
  }
  return secret;
}

// Short-lived device-verification token cache. device_secret above still
// gets sent on every write-path call (it's the real credential and the
// server always accepts it as a fallback) — this just lets the server skip
// its device_secrets DB lookup when a still-valid token from a previous
// call is present, which was the single biggest source of Supabase Log
// Ingestion/Query volume (device_secrets + identity_devices checks were
// 55% of all request logs in a 2026-09-25 sample). Every write-path
// response includes a fresh { device_token, device_token_expires_at } pair
// on success — callers should pass the result of applyDeviceToken(json) on
// every response they receive, so the cache stays current automatically.
const FORUM_DEVICE_TOKEN_KEY = STORAGE_PREFIX + '_forum_device_token';
function getDeviceToken() {
  let cached;
  try {
    cached = JSON.parse(localStorage.getItem(FORUM_DEVICE_TOKEN_KEY) || 'null');
  } catch {
    return null;
  }
  if (!cached || typeof cached.t !== 'string' || typeof cached.exp !== 'number') return null;
  // 30s safety margin so a token doesn't expire mid-flight to the server.
  if (Date.now() / 1000 > cached.exp - 30) return null;
  return cached.t;
}
function setDeviceToken(token, expiresAt) {
  if (typeof token !== 'string' || typeof expiresAt !== 'number') return;
  localStorage.setItem(FORUM_DEVICE_TOKEN_KEY, JSON.stringify({ t: token, exp: expiresAt }));
}
// Call with the parsed JSON body of any write-path response (post-message,
// edit-message, sync-quiz-attempts, sync-solve-all, claim/drop-nickname,
// flag-message, save-push-subscription). No-ops if the fields aren't
// present, so it's always safe to call unconditionally.
// Same idea as the device token above, but for device_id -> identity_id
// resolution (identity_devices), and deliberately much shorter-lived: an
// identity can be reassigned to a different device mid-session (exit, then
// claim a new nickname), so a stale cache here risks attributing a post/
// edit/sync to the WRONG identity, not just extra log volume. Two things
// bound that risk: the short TTL matching the server's own
// IDENTITY_TOKEN_TTL_SECONDS, and drop-nickname's exit sending
// clear_identity_token so this tab (and, via the storage listener below,
// every other open tab) drops the cached value immediately rather than
// waiting out the TTL.
const FORUM_IDENTITY_TOKEN_KEY = STORAGE_PREFIX + '_forum_identity_token';
function getIdentityToken() {
  let cached;
  try {
    cached = JSON.parse(localStorage.getItem(FORUM_IDENTITY_TOKEN_KEY) || 'null');
  } catch {
    return null;
  }
  if (!cached || typeof cached.t !== 'string' || typeof cached.exp !== 'number') return null;
  if (Date.now() / 1000 > cached.exp - 10) return null; // smaller margin — TTL itself is only ~5min
  return cached.t;
}
function setIdentityToken(token, expiresAt) {
  if (typeof token !== 'string' || typeof expiresAt !== 'number') return;
  localStorage.setItem(FORUM_IDENTITY_TOKEN_KEY, JSON.stringify({ t: token, exp: expiresAt }));
}
function clearIdentityToken() {
  localStorage.removeItem(FORUM_IDENTITY_TOKEN_KEY);
}

// Call with the parsed JSON body of any write-path response (post-message,
// edit-message, sync-quiz-attempts, sync-solve-all, claim/drop-nickname,
// flag-message, save-push-subscription). No-ops if the fields aren't
// present, so it's always safe to call unconditionally.
function applyDeviceToken(responseJson) {
  if (responseJson && responseJson.device_token && responseJson.device_token_expires_at) {
    setDeviceToken(responseJson.device_token, responseJson.device_token_expires_at);
  }
  if (responseJson && responseJson.identity_token && responseJson.identity_token_expires_at) {
    setIdentityToken(responseJson.identity_token, responseJson.identity_token_expires_at);
  } else if (responseJson && responseJson.clear_identity_token) {
    clearIdentityToken();
  }
  return responseJson;
}

// Cross-tab half of the exit-clears-the-cache guarantee above. localStorage
// is one shared store per origin, so the moment ANY tab's exit clears
// FORUM_IDENTITY_TOKEN_KEY, every OTHER already-open tab gets a native
// 'storage' event for it (the tab that made the change does not — that's
// standard browser behavior, not something this code has to arrange). The
// underlying auth is already correct at that point (every call reads the
// key fresh from localStorage, never a cached JS variable) — this reload is
// purely so a reopened/background tab's displayed nickname/avatar/forum
// state doesn't keep showing an identity that already exited elsewhere.
// Deferred, not skipped, if a quiz timer is live in this tab — same
// courtesy js/core/update-check.js already uses.
window.addEventListener('storage', (event) => {
  if (event.key !== FORUM_IDENTITY_TOKEN_KEY || event.newValue !== null) return;
  const timerActive = (typeof isQuizTimerActive === 'function') && isQuizTimerActive();
  if (timerActive) return; // this tab will just re-resolve identity fresh on its next call instead
  location.reload();
});

function getForumSavedName() {
  return localStorage.getItem(FORUM_NAME_KEY) || '';
}
function saveForumName(name) {
  localStorage.setItem(FORUM_NAME_KEY, name);
}

// Nickname claim state — separate from the free-text name above. Once a
// device has claimed a nickname, the composer's name field is replaced by a
// constant "nickname: X" bar (see refreshForumIdentityUI) and every message
// posts under that name, enforced server-side in post-message (a claim is
// meaningless if the client-sent author_name could just be overridden).
function getForumNickname() {
  return localStorage.getItem(FORUM_NICKNAME_KEY) || '';
}
function getForumPin() {
  return localStorage.getItem(FORUM_PIN_KEY) || '';
}
// ── Signed out by the server ──
// This device still has a nickname, but the server says it is linked to no
// account (the link is gone, or the whole account). Noted here by
// accountDeletionCheck (js/account/account-delete.js) so that nothing keeps
// asking: attempts, settings and Entire set progress stay on this device,
// unsent, until the person logs in again. Forgotten after a day, so one
// more request then finds out whether it is still true.
// { nickname, at, gone } where gone: the server has no account by that name.
const FORUM_SIGNED_OUT_KEY = STORAGE_PREFIX + '_signed_out';
const FORUM_SIGNED_OUT_MAX_MS = 24 * 60 * 60 * 1000;
function accountSignedOut() {
  const nickname = getForumNickname();
  if (!nickname) return null;
  try {
    const s = JSON.parse(localStorage.getItem(FORUM_SIGNED_OUT_KEY) || 'null');
    if (s && s.nickname === nickname && Date.now() - s.at < FORUM_SIGNED_OUT_MAX_MS) return s;
  } catch (_) { /* unreadable: treated as none */ }
  return null;
}
function setAccountSignedOut(gone) {
  try { localStorage.setItem(FORUM_SIGNED_OUT_KEY, JSON.stringify({ nickname: getForumNickname(), at: Date.now(), gone: !!gone })); } catch (_) {}
}

// opts.created: the account was made just now. opts.sameAccount: a rename,
// still the same account.
function saveForumIdentity(nickname, pin, opts = {}) {
  const before = getForumNickname();
  const signedOut = accountSignedOut();
  localStorage.removeItem(FORUM_SIGNED_OUT_KEY);
  // Made again after the server lost it: what this device holds goes up to
  // the new one. Without this the new account's empty list would replace it.
  if (signedOut && signedOut.gone && opts.created) saveStats(loadStats().map((a) => ({ ...a, synced: false })));
  // Another account: settings sync starts afresh, so nothing from the last
  // one carries over; a brand-new account takes this device's look.
  if ((nickname !== before || opts.created) && !opts.sameAccount && typeof settingsSyncStartAccount === 'function') {
    settingsSyncStartAccount(!!opts.created);
  }
  localStorage.setItem(FORUM_NICKNAME_KEY, nickname);
  if (pin) localStorage.setItem(FORUM_PIN_KEY, pin);
  // A real account replaces one made offline (js/account/offline-account.js).
  if (typeof clearPendingAccount === 'function') clearPendingAccount();
  // A newly claimed or restored nickname: fetch its settings now rather
  // than on the next fallback check (js/account/settings-sync.js).
  if ((nickname !== before || signedOut) && typeof syncSettingsNow === 'function') setTimeout(syncSettingsNow, 0);
}
function clearForumIdentity() {
  localStorage.removeItem(FORUM_NICKNAME_KEY);
  localStorage.removeItem(FORUM_PIN_KEY);
  localStorage.removeItem(FORUM_SIGNED_OUT_KEY);
  // Signed out: settings sync forgets the account (js/account/settings-sync.js).
  if (typeof settingsSyncSignedOut === 'function') settingsSyncSignedOut();
}
// The name to actually post under — claimed nickname takes priority over
// the free-text field. This is a courtesy default; post-message still
// re-derives and enforces the real value server-side from device_id.
function getForumIdentityName() {
  return getForumNickname() || getForumSavedName();
}

// Thin wrapper around the claim-nickname Edge Function, shared by the
// auto-claim-on-send path and the claim window below (new, log in, rename).
// opts.rename: a new name for this account, so a taken one is refused instead of being
// read as a login to it (which would try this PIN on somebody else's account).
async function callForumClaimNickname(nickname, pin, opts = {}) {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/claim-nickname`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'apikey': SUPABASE_PUBLISHABLE_KEY,
      'Authorization': `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
    },
    body: JSON.stringify({
      device_id: getForumDeviceId(),
      device_secret: getForumDeviceSecret(),
      device_token: getDeviceToken() || undefined,
      identity_token: getIdentityToken() || undefined,
      nickname,
      pin: pin || undefined,
      rename: opts.rename || undefined,
    }),
    // A database that hangs rather than refusing must not leave the window
    // on "Checking…": the caller then asks /db-status itself.
    signal: AbortSignal.timeout(12000),
  });
  const data = await res.json().catch(() => null);
  applyDeviceToken(data);
  return { ok: res.ok, status: res.status, data };
}

// Renders the composer's identity area: either the free-text "Your name"
// input (unclaimed) or the static "nickname: X" bar with PIN/Change/Exit
// (claimed). Called on load and any time claim/rename/drop succeeds.
function refreshForumIdentityUI() {
  const unclaimedEl = document.getElementById('forumIdentityUnclaimed');
  const claimedEl   = document.getElementById('forumIdentityClaimed');
  const nicknameEl  = document.getElementById('forumIdentityNicknameText');
  const avatarEl    = document.getElementById('forumIdentityAvatar');
  const nickname    = getForumNickname();

  if (nickname) {
    if (unclaimedEl) unclaimedEl.style.display = 'none';
    if (claimedEl)   claimedEl.style.display = '';
    if (nicknameEl)  nicknameEl.textContent = nickname;
    // Same cache-first/DiceBear-fallback avatar used in the Stats panel and
    // on the landing screen (js/screens/stats.js) — just painted at composer-bar
    // size here instead of duplicating that lookup chain.
    if (avatarEl && typeof loadSfpAvatar === 'function') loadSfpAvatar(nickname, avatarEl);
  } else {
    if (unclaimedEl) unclaimedEl.style.display = '';
    if (claimedEl)   claimedEl.style.display = 'none';
    prefillForumComposerName();
  }

  // Keep the Stats screen's own identity row (avatar/name + its PIN/Change/
  // Exit buttons, js/screens/stats.js) in sync too — it now offers the same Exit
  // action this composer bar does, so an exit triggered from either place
  // needs to clear both, not just leave the other showing a stale identity.
  if (typeof renderSfpIdentity === 'function') renderSfpIdentity(nickname);
  renderLandingIdentity(nickname);
}

// Signed-in identity avatar, tilted in the open space left of the landing
// box (html/screens/home.html, #landingIdentityBtn), mirroring the splash badge's
// height on the opposite side — static identicon, tap opens Stats. Hidden
// entirely until a nickname is claimed. Reuses loadSfpAvatar (js/screens/stats.js)
// since it's already generic over which element the avatar gets painted
// into; no need for a second copy of the cache/DiceBear/initials fallback
// chain.
function renderLandingIdentity(nickname) {
  // The top bar's Log in / avatar (js/top-bar/top-nav.js) follows every change,
  // the demon easter egg below included.
  if (typeof renderTopBarAccount === 'function') {
    renderTopBarAccount(nickname || (typeof pendingAccountName === 'function' ? pendingAccountName() : ''));
  }
  const btn      = document.getElementById('landingIdentityBtn');
  const avatarEl = document.getElementById('landingIdentityAvatar');
  if (!btn || !avatarEl) return;
  // Don't stomp the "Maxwell's Demon" easter egg (js/home/splash.js) if some
  // unrelated identity refresh — a background poll, a claim success
  // elsewhere — happens to fire while it's showing. It restores the real
  // state itself the moment demon mode actually ends (tap, or the next
  // splash change).
  if (typeof isLandingDemonActive === 'function' && isLandingDemonActive()) return;
  // An account made offline shows too, before it is registered.
  if (!nickname && typeof pendingAccountName === 'function') nickname = pendingAccountName();

  if (!nickname) {
    btn.style.display = 'none';
    avatarEl.innerHTML = '';
    return;
  }
  btn.style.display = '';
  btn.title = `${nickname} · Open stats`;
  if (typeof loadSfpAvatar === 'function') loadSfpAvatar(nickname, avatarEl);
}

let forumPendingPinToShow = null;

// ── Composer: nickname claim / restore / create modal ────────────────────────
// mode 'create':  no nickname claimed on this device yet and nothing to
//                 restore — used by the quiz-start identity gate
//                 (js/home/set-picker.js) and available to the composer too.
//                 Nickname field starts empty/editable, PIN field is
//                 hidden entirely (a brand-new claim doesn't need one —
//                 the server generates it). Falls through to 'verify'
//                 in-place if the name turns out to already be taken.
// mode 'restore': person explicitly says they already own a nickname
//                 (typically on a new device) — both fields editable.
// mode 'verify':  a 'create' attempt (or the composer's own auto-claim)
//                 hit a name already taken by someone else — nickname is
//                 locked to what they typed, only the PIN is needed.
// mode 'rename':  used by the Forum & Site stats panel's pencil/edit button
//                 (js/screens/stats.js openSfpNicknameEditor) when this device
//                 already has a claimed nickname — both fields editable,
//                 prefilled with the current name, PIN still required (see
//                 the mode's own comment below for why).
//
// onSuccess (optional) runs once a nickname is confirmed claimed/restored,
// instead of the modal hardcoding what "resuming" means — the composer
// passes () => submitForumMessage() to finish a send that was waiting on a
// name, the quiz-start gate passes () => actually starting the quiz. If
// omitted, closing the modal is the only effect (e.g. the "Already claimed
// a nickname on another device?" link, which isn't resuming anything).
// ── Composer: "Getting Started!" screen ──────────────────────────────────────
// The first thing a person without a nickname sees: new or returning, with the
// FAQ folded away. Callers pass what to do once they're signed in (start the
// quiz, refresh the Stats panel), which goes on to the claim modal. Back from
// there comes here again.
let gettingStartedOnSuccess = null;
let gettingStartedOffline = false;
// Why the screen opened, when it wasn't the visitor's own choice: 'solutions'
// (the limit on solutions without an account, js/screens/solutions.js) shows
// #gsSolutionsNote. Kept while the visitor goes on to the nickname window and
// back, cleared when the screen is closed.
let gettingStartedReason = null;
function setGettingStartedReason(reason) { gettingStartedReason = reason || null; }

// opts.offline: the database is offline (offlineAccountGate,
// js/account/offline-account.js). A note says so, "I'm new" makes the account on this
// device, and "I have an account" explains that logging in has to wait.
function openGettingStartedModal(onSuccess, opts) {
  gettingStartedOnSuccess = onSuccess || null;
  gettingStartedOffline = !!(opts && opts.offline);
  const note = document.getElementById('gsOfflineNote');
  if (note) note.style.display = gettingStartedOffline ? '' : 'none';
  const solNote = document.getElementById('gsSolutionsNote');
  if (solNote) solNote.style.display = gettingStartedReason === 'solutions' ? '' : 'none';
  setGsFaqListOpen(false);
  document.getElementById('gettingStartedModalBackdrop')?.classList.add('visible');
}

// The forum's way in for someone without an account: the composer's
// Getting started button, and Send without an account.
function openForumGettingStarted(then) {
  openGettingStartedModal(() => {
    refreshForumIdentityUI();
    if (typeof then === 'function') then();
  });
}

function closeGettingStartedModal() {
  document.getElementById('gettingStartedModalBackdrop')?.classList.remove('visible');
  gettingStartedOnSuccess = null;
  gettingStartedReason = null;
}

// mode: 'create' (I'm new) or 'restore' (I have an account).
function chooseGettingStarted(mode) {
  const onSuccess = gettingStartedOnSuccess;
  const offline = gettingStartedOffline;
  const reason = gettingStartedReason;
  closeGettingStartedModal();
  gettingStartedReason = reason;              // for the way back from the nickname window
  if (offline) mode = mode === 'create' ? 'offline' : 'offline-restore';
  openForumClaimModal(mode, '', onSuccess, () => openGettingStartedModal(onSuccess, { offline }));
}

function setGsFaqListOpen(open) {
  document.getElementById('gsFaq')?.classList.toggle('open', open);
  // The list opens and closes like the setup pages' sections (js/core/rd-motion.js).
  const list = document.querySelector('#gsFaq .gs-faq-list');
  if (list) { if (typeof rdReveal === 'function') rdReveal(list, open); else list.hidden = !open; }
  document.getElementById('gsFaqToggle')?.setAttribute('aria-expanded', String(open));
}

function toggleGsFaqList() {
  setGsFaqListOpen(!document.getElementById('gsFaq')?.classList.contains('open'));
}

// Simple single-open accordion for the FAQ list — expanding one item
// collapses whichever else was open, so the modal doesn't grow to fill the
// screen with every answer visible at once.
function toggleGsFaq(btn) {
  const item = btn.closest('.gs-faq-item');
  if (!item) return;
  const wasOpen = item.classList.contains('open');
  item.parentElement.querySelectorAll('.gs-faq-item.open').forEach(el => el.classList.remove('open'));
  if (!wasOpen) item.classList.add('open');
}

let forumClaimModalMode = 'restore';
let forumClaimModalOnSuccess = null;
let forumClaimModalOnBack = null;

// onBack (optional): turns Cancel into a Back button that runs it.
function openForumClaimModal(mode, prefillNickname, onSuccess, onBack) {
  forumClaimModalMode = mode;
  forumClaimModalOnSuccess = onSuccess || null;
  forumClaimModalOnBack = onBack || null;
  const backdrop  = document.getElementById('forumClaimModalBackdrop');
  const title     = document.getElementById('forumClaimModalTitle');
  const desc      = document.getElementById('forumClaimModalDesc');
  const nickInput = document.getElementById('forumClaimNicknameInput');
  const pinRow    = document.getElementById('forumClaimPinRow');
  const pinInput  = document.getElementById('forumClaimPinInput');
  const statusEl  = document.getElementById('forumClaimModalStatus');
  const restoreLink = document.getElementById('forumClaimModalRestoreLink');
  const pinHint   = document.getElementById('forumClaimPinHint');
  const submitBtn = document.getElementById('forumClaimModalSubmit');
  const cancelBtn = document.getElementById('forumClaimModalCancel');
  if (!backdrop) return;

  if (statusEl) { statusEl.textContent = ''; statusEl.classList.remove('forum-composer-status-error'); }
  if (pinInput) pinInput.value = '';
  if (restoreLink) restoreLink.style.display = mode === 'create' && !onBack ? '' : 'none';
  if (pinHint) pinHint.style.display = mode === 'restore' || mode === 'verify' ? '' : 'none';
  if (submitBtn) submitBtn.textContent = { create: "Let's go", offline: "Let's go", restore: 'Log in', verify: 'Log in' }[mode] || 'Claim';
  if (submitBtn) submitBtn.style.display = mode === 'offline-restore' ? 'none' : '';
  if (nickInput) nickInput.style.display = mode === 'offline-restore' ? 'none' : '';
  if (statusEl) statusEl.style.display = mode === 'offline-restore' ? 'none' : '';
  // The offline modes take the layout of the other offline-account windows
  // (.acct-modal, css/forum.css): left-aligned text, buttons on the right.
  const offlineLayout = mode === 'offline' || mode === 'offline-restore';
  const box = backdrop.querySelector('.stats-modal-box');
  box?.classList.toggle('acct-modal', offlineLayout);
  box?.querySelector('.stats-modal-actions')?.classList.toggle('acct-actions', offlineLayout);
  if (cancelBtn) cancelBtn.textContent = onBack ? 'Back' : 'Cancel';

  if (mode === 'create') {
    if (title) title.textContent = 'Choose a nickname';
    if (desc) desc.textContent = 'It labels your attempts and forum posts. Nobody sees it until your first post.';
    if (nickInput) { nickInput.value = ''; nickInput.disabled = false; }
    if (pinRow) pinRow.style.display = 'none';
  } else if (mode === 'offline') {
    // The database is offline (js/account/offline-account.js): checked against the
    // list from the last update, registered once the database is back.
    if (title) title.textContent = 'Choose a nickname';
    if (desc) desc.textContent = "The database is offline, so your nickname is checked against a list from the last update. It registers once the database is back.";
    if (nickInput) { nickInput.value = ''; nickInput.disabled = false; }
    if (pinRow) pinRow.style.display = 'none';
  } else if (mode === 'offline-restore') {
    if (title) title.textContent = 'Log in';
    if (desc) desc.textContent = "Logging in needs the database, and it's offline right now. Come back once it's on, or go back and start as new.";
    if (pinRow) pinRow.style.display = 'none';
  } else if (mode === 'verify') {
    if (title) title.textContent = 'That name is taken';
    if (desc) desc.textContent = `"${prefillNickname}" is already claimed. Enter its PIN to use it here, or cancel and pick a different name.`;
    if (nickInput) { nickInput.value = prefillNickname || ''; nickInput.disabled = true; }
    if (pinRow) pinRow.style.display = '';
  } else if (mode === 'rename') {
    // Renaming your own already-linked identity — server-side this is
    // claim-nickname.ts's Case 3 (RENAME), which still requires the
    // identity's PIN even though this device already owns it (same
    // anti-tampering reasoning as verify/restore below): being logged in
    // on this device isn't by itself proof you're the one who should be
    // allowed to change the name everyone else's past messages show too.
    if (title) title.textContent = 'Rename';
    if (desc) desc.textContent = 'Enter a new name and your PIN to confirm.';
    if (nickInput) { nickInput.value = prefillNickname || ''; nickInput.disabled = false; }
    if (pinRow) pinRow.style.display = '';
  } else {
    if (title) title.textContent = 'Log in';
    if (desc) desc.textContent = '';
    // Prefill with whatever the person already typed elsewhere (the main
    // composer's name field, or the create-modal's nickname field when this
    // is reached via its own restore link below) so they don't have to type
    // the same name twice.
    if (nickInput) { nickInput.value = prefillNickname || ''; nickInput.disabled = false; }
    if (pinRow) pinRow.style.display = '';
  }

  backdrop.classList.add('visible');
  if (mode === 'offline-restore') return;
  setTimeout(() => (mode === 'create' || mode === 'offline' || !nickInput?.value ? nickInput : pinInput)?.focus(), 50);
}

function closeForumClaimModal() {
  document.getElementById('forumClaimModalBackdrop')?.classList.remove('visible');
  forumClaimModalOnSuccess = null;
  forumClaimModalOnBack = null;
}

// Enter in the name field: on to the PIN if that's still to fill in, so a
// login doesn't fail on a PIN nobody has had the chance to type.
function forumClaimNicknameEnter() {
  const nick = document.getElementById('forumClaimNicknameInput');
  const pinRow = document.getElementById('forumClaimPinRow');
  const pin = document.getElementById('forumClaimPinInput');
  if (nick.value.trim() && pinRow.style.display !== 'none' && !pin.value.trim()) pin.focus();
  else submitForumClaimModal();
}

function cancelForumClaimModal() {
  const onBack = forumClaimModalOnBack;
  closeForumClaimModal();
  if (onBack) onBack();
}

function submitForumClaimModal() {
  return rdBusy(document.getElementById('forumClaimModalSubmit'), 'Checking', _forumClaimFromModal);
}
async function _forumClaimFromModal() {
  const nickInput = document.getElementById('forumClaimNicknameInput');
  const pinInput  = document.getElementById('forumClaimPinInput');
  const statusEl  = document.getElementById('forumClaimModalStatus');
  if (!nickInput || !pinInput || !statusEl) return;

  const isCreate = forumClaimModalMode === 'create';
  const isRename = forumClaimModalMode === 'rename';
  const nickname = normalizeNickname(nickInput.value);
  const pin = isCreate ? '' : pinInput.value.trim();

  statusEl.textContent = '';
  statusEl.classList.remove('forum-composer-status-error');

  if (!nickname) {
    statusEl.textContent = 'Enter a name.';
    statusEl.classList.add('forum-composer-status-error');
    return;
  }
  // The same rules the server applies (js/account/nickname-rules.js), so a name
  // that can't be claimed is turned down here, online or not.
  if (isCreate || forumClaimModalMode === 'offline') {
    const problem = nicknameProblem(nickname);
    if (problem) {
      statusEl.textContent = nicknameProblemText(problem, nickname);
      statusEl.classList.add('forum-composer-status-error');
      return;
    }
  }

  if (forumClaimModalMode === 'offline') {
    const made = await createPendingAccount(nickname);
    if (!made.ok) {
      statusEl.textContent = made.text;
      statusEl.classList.add('forum-composer-status-error');
      return;
    }
    const onSuccess = forumClaimModalOnSuccess;
    closeForumClaimModal();
    openForumPinModal(made.pin, { andThen: onSuccess });
    return;
  }
  if (!isCreate && !/^\d{5}$/.test(pin)) {
    statusEl.textContent = 'PIN must be exactly 5 digits.';
    statusEl.classList.add('forum-composer-status-error');
    return;
  }

  // No usable answer (no connection, a 5xx or proxy error page, a timeout):
  // ask /db-status now (js/account/offline-account.js) instead of trusting the saved
  // answer, and if the database is off, carry on the offline way at once: a
  // new name becomes an account on this device, a log-in says it must wait.
  const failed = async () => {
    if (typeof dbUnavailableNow === 'function' && await dbUnavailableNow()) {
      if (isCreate) {
        const made = await createPendingAccount(nickname);
        if (made.ok) {
          const onSuccess = forumClaimModalOnSuccess;
          closeForumClaimModal();
          openForumPinModal(made.pin, { andThen: onSuccess });
          return;
        }
        statusEl.textContent = made.text;
      } else {
        statusEl.textContent = "Logging in needs the database, and it's offline right now. Come back once it's on, or go back and start as new.";
      }
    } else {
      statusEl.textContent = "Couldn't reach the forum, check your connection.";
    }
    statusEl.classList.add('forum-composer-status-error');
  };

  try {
    const { status, data } = await callForumClaimNickname(nickname, isCreate ? undefined : pin, { rename: isRename });
    if (!data || status >= 500) return failed();
    if (data && data.ok) {
      // data.pin only comes back on a brand-new claim (isCreate, or a
      // 'create' that happened to land on 'verify' — either way the server
      // tells us via data.created, not the mode) — for 'restore'/'verify'
      // the PIN was already typed in, use that instead since the server
      // doesn't echo it back on those paths.
      saveForumIdentity(data.nickname, data.created ? (data.pin || null) : pin, { created: !!data.created, sameAccount: !!data.renamed });
      refreshForumIdentityUI();
      const onSuccess = forumClaimModalOnSuccess;
      closeForumClaimModal();
      if (data.created && data.pin) {
        // Show the PIN once, right now — it's the only time the server
        // ever hands it back. If onSuccess needs to happen too (e.g.
        // resuming a quiz start or a forum send), run it after the PIN
        // modal is dismissed rather than racing it on screen at once.
        openForumPinModal(data.pin, { andThen: onSuccess });
      } else if (onSuccess) {
        onSuccess();
      }
    } else if (data && data.error === 'taken' && isRename) {
      statusEl.textContent = 'That nickname is already taken.';
      statusEl.classList.add('forum-composer-status-error');
    } else if (data && data.error === 'taken') {
      // A 'create' attempt landing on an already-claimed name — fall
      // through into 'verify' in place (same modal, same onSuccess),
      // exactly like the composer's own auto-claim-on-send does.
      openForumClaimModal('verify', nickname, forumClaimModalOnSuccess, forumClaimModalOnBack);
    } else if (data && data.error === 'pending_deletion' && typeof openAccountPendingModal === 'function') {
      // The right PIN for an account waiting to be deleted (js/account/account-delete.js):
      // offer to cancel the deletion, which also logs in here.
      const onSuccess = forumClaimModalOnSuccess;
      closeForumClaimModal();
      openAccountPendingModal(data, { mode: 'login', pin, onDone: onSuccess });
    } else if (data && data.error === 'not_found') {
      statusEl.textContent = 'No account with that name. Check the spelling.';
      statusEl.classList.add('forum-composer-status-error');
    } else if (data && data.error === 'wrong_pin') {
      statusEl.textContent = 'Incorrect PIN.';
      statusEl.classList.add('forum-composer-status-error');
    } else if (data && data.error === 'locked') {
      statusEl.textContent = 'Too many wrong attempts. Try again in a bit.';
      statusEl.classList.add('forum-composer-status-error');
    } else if (data && data.error === 'invalid_nickname') {
      statusEl.textContent = 'Names can only use Latin letters, numbers, and . _ - (no spaces).';
      statusEl.classList.add('forum-composer-status-error');
    } else if (data && data.error === 'flagged_nickname') {
      statusEl.textContent = "That name isn't allowed. Try another one.";
      statusEl.classList.add('forum-composer-status-error');
    } else {
      statusEl.textContent = "Couldn't check the name. Try again.";
      statusEl.classList.add('forum-composer-status-error');
    }
  } catch (err) {
    console.error('Forum claim error:', err);
    return failed();
  }
}

// ── Composer: show-PIN modal ─────────────────────────────────────────────────
// With no argument, shows the PIN already saved locally (the "PIN" button on
// the claimed-identity bar). Passed a PIN directly right after a fresh claim
// (see submitForumMessage / submitForumClaimModal), since that's the one and
// only time the server hands it back — it can't be retrieved from the server
// again after this. opts.andThen (optional) runs once the person dismisses
// this modal — used to resume whatever was waiting on a name (a forum send,
// or the quiz-start gate) without racing it against the PIN still being on
// screen for them to actually read and save.
let forumPinModalAndThen = null;

function openForumPinModal(pinOverride, opts) {
  const backdrop = document.getElementById('forumPinModalBackdrop');
  const display   = document.getElementById('forumPinModalDisplay');
  if (!backdrop) return;
  // An account made offline keeps its PIN with the rest of it
  // (js/account/offline-account.js) until it is registered; say that it waits.
  const pending = !getForumNickname() && typeof getPendingAccount === 'function' ? getPendingAccount() : null;
  const pin = pinOverride || getForumPin() || (pending && pending.pin);
  // One box per digit; the number stays readable as one for screen readers.
  if (display) {
    display.innerHTML = pin
      ? String(pin).split('').map(d => `<span aria-hidden="true">${d}</span>`).join('')
      : '<span aria-hidden="true">—</span>';
    display.setAttribute('aria-label', pin ? `PIN ${String(pin).split('').join(' ')}` : 'No PIN');
    display.setAttribute('role', 'img');
    display.dataset.pin = pin || '';
  }
  const copyBtn = document.getElementById('forumPinCopyBtn');
  if (copyBtn) { copyBtn.textContent = 'Copy'; copyBtn.hidden = !pin; }
  const note = document.getElementById('forumPinModalPendingNote');
  if (note) note.style.display = pending && pin === pending.pin ? '' : 'none';
  forumPinModalAndThen = (opts && opts.andThen) || null;
  // Right after making an account (Getting started, step 3): a welcome, and
  // the button says the PIN is saved.
  const welcome = !!(opts && (opts.andThen || opts.justClaimed));
  const name = getForumNickname() || (pending && pending.nickname) || '';
  const lead = backdrop.querySelector('.acct-lead');
  if (lead) {
    const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    lead.innerHTML = welcome && name
      ? `Welcome, <strong>${esc(name)}</strong>. Keep it secret: with it, anyone can take your nickname.`
      : 'Keep it secret: with it, anyone can take your nickname.';
  }
  const closeBtn = backdrop.querySelector('.acct-btn.primary');
  if (closeBtn) closeBtn.textContent = welcome ? 'I’ve saved it' : 'Close';
  backdrop.classList.add('visible');
}
function copyForumPin() {
  const display = document.getElementById('forumPinModalDisplay');
  const btn = document.getElementById('forumPinCopyBtn');
  const pin = display && display.dataset.pin;
  if (!pin || !navigator.clipboard) return;
  navigator.clipboard.writeText(pin).then(() => { if (btn) btn.textContent = 'Copied'; }, () => {});
}
function closeForumPinModal() {
  document.getElementById('forumPinModalBackdrop')?.classList.remove('visible');
  const andThen = forumPinModalAndThen;
  forumPinModalAndThen = null;
  if (andThen) andThen();
}

// ── Composer: exit-this-device modal ─────────────────────────────────────────
// Only unlinks THIS device from the nickname — the nickname stays claimed,
// your PIN keeps working, and any other device already linked to it
// (phone/tablet/PC) is completely unaffected. No PIN needed to confirm,
// since exiting can only ever affect the device asking for it, same as
// signing out doesn't need your password on top of already being logged
// in. Coming back later is just the "Already claimed a nickname on another
// device?" flow with the nickname + PIN again — so the confirmation copy
// reminds the person to have their PIN handy before they exit, since
// that's the only way back in.
function openForumExitDeviceModal() {
  const backdrop = document.getElementById('forumExitDeviceModalBackdrop');
  const nameEl   = document.getElementById('forumExitDeviceName');
  const statusEl = document.getElementById('forumExitDeviceStatus');
  if (!backdrop) return;
  if (nameEl) nameEl.textContent = `"${getForumNickname()}"`;
  if (statusEl) { statusEl.textContent = ''; statusEl.classList.remove('forum-composer-status-error'); }
  backdrop.classList.add('visible');
}
function closeForumExitDeviceModal() {
  document.getElementById('forumExitDeviceModalBackdrop')?.classList.remove('visible');
}
function submitForumExitDevice() {
  return rdBusy(document.getElementById('forumExitDeviceSubmit'), 'Signing out', _forumExitDevice);
}
async function _forumExitDevice() {
  const statusEl = document.getElementById('forumExitDeviceStatus');
  if (!statusEl) return;

  statusEl.textContent = '';
  statusEl.classList.remove('forum-composer-status-error');
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/drop-nickname`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': SUPABASE_PUBLISHABLE_KEY,
        'Authorization': `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
      },
      body: JSON.stringify({
        device_id: getForumDeviceId(),
        device_secret: getForumDeviceSecret(),
        device_token: getDeviceToken() || undefined,
      identity_token: getIdentityToken() || undefined,
        action: 'exit',
      }),
    });
    const data = await res.json().catch(() => null);
    applyDeviceToken(data);

    if (data && data.ok) {
      const oldNickname = getForumNickname();
      clearForumIdentity();
      saveForumName(oldNickname); // land back in the free-text field, still editable
      // The exited nickname's synced quiz/solve-all data belongs to it, not
      // this device — leaving it in local cache would show a "signed out"
      // device that's still displaying someone's full attempt log.
      if (typeof clearLocalAttemptsCache === 'function') clearLocalAttemptsCache();
      if (typeof clearLocalSolveAllProgress === 'function') clearLocalSolveAllProgress();
      refreshForumIdentityUI();
      closeForumExitDeviceModal();
    } else if (data && data.error === 'not_found') {
      // Already unlinked (e.g. exited from another tab) — treat as success.
      clearForumIdentity();
      if (typeof clearLocalAttemptsCache === 'function') clearLocalAttemptsCache();
      if (typeof clearLocalSolveAllProgress === 'function') clearLocalSolveAllProgress();
      refreshForumIdentityUI();
      closeForumExitDeviceModal();
    } else {
      statusEl.textContent = "Couldn't exit. Try again.";
      statusEl.classList.add('forum-composer-status-error');
    }
  } catch (err) {
    console.error('Forum exit-device error:', err);
    statusEl.textContent = await dbFailureText("Couldn't reach the forum, check your connection.");
    statusEl.classList.add('forum-composer-status-error');
  }
}
