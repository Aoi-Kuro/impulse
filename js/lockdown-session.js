// ── Lockdown session ────────────────────────────────────────────────────────
// Everything that only runs inside Safe Exam Browser: the look brought over in
// the link, leaving attempts at the drop-off, and exiting. js/lockdown.js loads
// this, with the calculator, only when it finds itself in SEB. See its header.

// SEB: the ticket from the link, kept for reloads.
const LOCKDOWN_SESSION_TICKET_KEY = `${STORAGE_PREFIX}_lockdown_ticket`;

// Runs before themes.js and quiz-engine.js read these keys, so the first paint
// already has the right look. SEB's storage keeps it through reloads.
function applyLockdownLinkTheme() {
  const param = new URLSearchParams(location.search).get('theme');
  if (!param) return;
  try {
    const look = JSON.parse(atob(param.replace(/-/g, '+').replace(/_/g, '/')));
    if (typeof look.color === 'string') localStorage.setItem(`${STORAGE_PREFIX}-color-theme`, look.color);
    if (look.mode === 'light' || look.mode === 'dark') localStorage.setItem(`${STORAGE_PREFIX}-theme`, look.mode);
    if (look.custom) localStorage.setItem(`${STORAGE_PREFIX}-custom-theme`, JSON.stringify(look.custom));
    const settings = {};
    if (typeof look.font === 'string') settings.display = { uiFont: look.font };
    if (typeof look.stop === 'boolean') settings.study = { autoStopAt50Min: look.stop };
    if (Object.keys(settings).length) localStorage.setItem('flux_settings', JSON.stringify(settings));
    if (typeof look.font === 'string') window.applyUiFont(look.font);
  } catch (e) { /* a broken value just means the default look */ }
}

// js/manual.js passes its pages through this. The manual is only reachable by
// the ⓘ beside an answer box, so it keeps that one page: with the others gone
// from the data, no link or Next button can lead to them.
function lockdownManualSections(sections) {
  return sections
    .map(section => ({ ...section, subsections: section.subsections.filter(page => page.id === 'quizzes-scoring') }))
    .filter(section => section.subsections.length);
}

function lockdownSessionTicket() {
  try { return sessionStorage.getItem(LOCKDOWN_SESSION_TICKET_KEY); } catch (e) { return null; }
}

function readLockdownLinkTicket() {
  const url = new URL(location.href);
  const ticket = url.searchParams.get('ticket');
  if (!ticket) return;
  try { sessionStorage.setItem(LOCKDOWN_SESSION_TICKET_KEY, ticket); } catch (e) { /* no storage: nothing to keep it in */ }
  url.searchParams.delete('ticket');
  url.searchParams.delete('theme');
  history.replaceState(null, '', url);
  announceLockdownOpened(ticket);
}

// Tells the normal browser SEB really opened (see LOCKDOWN_HELP_DELAY_MS).
// Only the first load has a ticket in the address, so a reload stays quiet.
// supabase-js loads late, hence the retries.
function announceLockdownOpened(ticket, tries = 20) {
  if (typeof supabase === 'undefined' || typeof getForumClient !== 'function') {
    if (tries > 0) setTimeout(() => announceLockdownOpened(ticket, tries - 1), 500);
    return;
  }
  const client = getForumClient();
  const channel = client.channel('lockdown:' + ticket);
  channel.subscribe(async (status) => {
    if (status !== 'SUBSCRIBED') return;
    await channel.send({ type: 'broadcast', event: 'opened', payload: {} });
    client.removeChannel(channel);
  });
}

// After Check answers: a card over the page, under the top bar. Saving (a
// spinner), saved (a green tick), or failed (the amber tile and why). Exit
// lockdown and New attempt are its buttons; "See your results" puts it away.
const LOCKDOWN_SAVE_TITLES = { saving: 'Saving your attempt…', saved: 'Attempt saved', failed: 'Not saved' };

function setLockdownSaveState(state, text) {
  const layer = document.getElementById('lockdownSaveLayer');
  const card = document.getElementById('lockdownSaveCard');
  if (!layer || !card) return;
  // Out of #appPage, so its fade can't move a fixed layer.
  if (layer.parentElement !== document.body) document.body.appendChild(layer);
  card.dataset.state = state;
  document.getElementById('lockdownSaveTitle').textContent = LOCKDOWN_SAVE_TITLES[state];
  document.getElementById('lockdownSaveNote').textContent = text;
  layer.hidden = false;
  document.documentElement.classList.add('ld-saving-shown');
  if (typeof toggleCalculator === 'function' && document.getElementById('calcToggleBtn').getAttribute('aria-pressed') === 'true') toggleCalculator();
}

function closeLockdownSaveCard() {
  const layer = document.getElementById('lockdownSaveLayer');
  if (layer) layer.hidden = true;
  document.documentElement.classList.remove('ld-saving-shown');
}

// New attempt: the next exam is drawn under the card, which then fades off it.
function newLockdownAttempt() {
  const layer = document.getElementById('lockdownSaveLayer');
  if (layer.dataset.leaving) return;
  newQuiz();
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { closeLockdownSaveCard(); return; }
  layer.dataset.leaving = '1';
  const done = () => { delete layer.dataset.leaving; closeLockdownSaveCard(); };
  layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: 'ease' }).finished.then(done, done);
}

let _lockdownSaving = Promise.resolve();

// Called by recordAttemptFromQuiz() in js/stats.js with the stored attempt.
function dropOffLockdownAttempt(entry) {
  const ticket = lockdownSessionTicket();
  if (!ticket) {
    setLockdownSaveState('failed', "This attempt can't be saved. Start lockdown from the site's button to save attempts.");
    return;
  }
  const attempt = {
    attempt_hash: entry.hash,
    quiz_num: entry.quizNum,
    mode: entry.mode,
    duration_seconds: entry.duration || 0,
    score: entry.score,
    max_score: entry.maxScore,
    answers: entry.answers,
    attempted_at: entry.date,
  };
  setLockdownSaveState('saving', 'Keep this window open for a moment.');
  _lockdownSaving = _lockdownSaving.then(async () => {
    for (let tries = 0; tries < 3; tries++) {
      try {
        await lockdownDropoffCall({ action: 'put', ticket, attempt });
        setLockdownSaveState('saved', 'Saved. It will appear in your Stats back in your normal browser.');
        return;
      } catch (e) {
        await new Promise(r => setTimeout(r, 2000));
      }
    }
    await checkDbStatus();
    setLockdownSaveState('failed', `Couldn't save this attempt. ${dbProblemText() || 'Check your connection.'}`);
  });
}

// SEB closes itself when the page navigates to the config's quitURL, so wait
// for any attempt still on its way out.
async function exitLockdown() {
  await _lockdownSaving;
  // The address in the .seb file's quitURL (tools/seb/make_config.py). Pages
  // serves quit.html at /seb/quit and redirects the longer name; the local
  // python server only knows the file's own name.
  location.href = location.hostname === 'localhost' ? '/seb/quit.html' : '/seb/quit';
}

// The top bar's exit: reachable mid-quiz, so it asks before dropping an attempt.
function requestExitLockdown() {
  confirmLeaveRandomQuiz(exitLockdown);
}

// The line over Start: what the attempt will be.
function renderLockdownSetupLine() {
  const line = document.getElementById('ldSetupLine');
  if (!line) return;
  const WORDS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];
  const n = typeof QUIZ_SIZE === 'number' && QUIZ_SIZE > 0 ? QUIZ_SIZE : 7;
  const stops = typeof getSetting === 'function' && getSetting('study', 'autoStopAt50Min') === true;
  line.textContent = [`${WORDS[n] || n} problems`, stops ? 'stops at 50:00' : 'no time limit', 'the calculator is in the top bar'].join(' | ');
}

// html.ld-exam while a practice exam is open: the top bar's Calculator
// shows only then, and the calculator closes with the exam.
function watchLockdownExam() {
  const app = document.getElementById('appPage');
  if (!app) return;
  const sync = () => {
    const on = app.classList.contains('visible');
    document.documentElement.classList.toggle('ld-exam', on);
    if (!on) {
      closeLockdownSaveCard();
      if (document.getElementById('calcToggleBtn').getAttribute('aria-pressed') === 'true' && typeof toggleCalculator === 'function') toggleCalculator();
    }
  };
  new MutationObserver(sync).observe(app, { attributes: true, attributeFilter: ['class'] });
  sync();
}

document.addEventListener('DOMContentLoaded', () => {
  readLockdownLinkTicket();
  checkDbStatus({ force: true });
  watchLockdownExam();
});
// After every script has run, so the settings are there to read.
window.addEventListener('load', renderLockdownSetupLine);

applyLockdownLinkTheme();
