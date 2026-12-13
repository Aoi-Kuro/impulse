/* ═══════════════════════════════════════════════════════════════════
   splash.js · Minecraft-style main-menu splash text
   ───────────────────────────────────────────────────────────────────
   Data lives in course/splashes.json as [text, condition, mandatory]
   tuples (mandatory is optional, defaults to 0/false).

   condition is "" (always eligible) or a short code checked against
   COND_ACTIVE below. Add a new condition by adding one entry there —
   no changes needed anywhere else.

     ""  always            "M" morning (5–11)   "D" day (11–17)
     "N" night (21–5)      "E" evening (17–21)  "P" pi-time near
     "NEW" a brand-new visitor: no nickname and no attempts yet
     date-specific holiday/anniversary codes (NY, XMAS, WD, ... see
     COND_ACTIVE below) are only active on their specific day(s).

   mandatory: 1 means "make sure this is shown at least once today,
   the very first time the splash badge is shown" (used for the
   date-specific holiday/anniversary lines — a New Year's splash is
   pointless if it never wins the random draw). This is tracked in
   localStorage so it survives across page loads within the same day
   and only fires once per day per splash.

   showNewSplash() is called on first load and is also exposed on
   window so screens.js / stats.js can call it any other time the
   landing screen is (re)shown (back button, closing stats, etc.).
   ─────────────────────────────────────────────────────────────────── */

(function () {
  'use strict';

  let splashes = null;   // [[text, cond, mandatory?], ...] once loaded

  function hour () { return new Date().getHours(); }

  function isPiNear () {
    const now = new Date();
    const h = now.getHours(), m = now.getMinutes();
    const nearClock = ((h === 2 || h === 14) && m >= 44) || ((h === 3 || h === 15) && m <= 14);
    const nearDay   = now.getMonth() + 1 === 3 && now.getDate() >= 7 && now.getDate() <= 14;
    return nearClock || nearDay;
  }

  function isTimeNear (hour, minute, toleranceMin = 2) {
  const n = new Date();
  const targetMinutes = hour * 60 + minute;
  const nowMinutes = n.getHours() * 60 + n.getMinutes();
  return Math.abs(nowMinutes - targetMinutes) <= toleranceMin;
  }

  // Date-specific helpers for the holiday/anniversary splash codes.
  function isDate (month, day) {
    const n = new Date();
    return n.getMonth() + 1 === month && n.getDate() === day;
  }
  // The first Sunday of a month (Dombra Day, Teachers' Day).
  function isFirstSunday (month) {
    const n = new Date();
    return n.getMonth() + 1 === month && n.getDay() === 0 && n.getDate() <= 7;
  }
  function isDateRange (month, dayStart, dayEnd) {
    const n = new Date();
    return n.getMonth() + 1 === month && n.getDate() >= dayStart && n.getDate() <= dayEnd;
  }

  // A brand-new visitor: no nickname (claimed, or made offline and waiting
  // to register) and no attempts on this device. Read straight from
  // storage, as this runs before js/forum/forum-core.js and js/screens/stats.js have loaded
  // (FORUM_NICKNAME_KEY, PENDING_ACCOUNT_KEY and STATS_KEY there).
  function isNewVisitor () {
    try {
      const ls = localStorage;
      if (ls.getItem(STORAGE_PREFIX + '_forum_nickname') || ls.getItem(STORAGE_PREFIX + '_pending_account')) return false;
      const attempts = JSON.parse(ls.getItem(STORAGE_PREFIX + '_stats_v2') || '[]');
      return !Array.isArray(attempts) || attempts.length === 0;
    } catch (e) {
      return false;
    }
  }

  // Special condition codes → is it active right now?
  const COND_ACTIVE = {
    NEW: isNewVisitor,
    M: () => hour() >= 6  && hour() < 12,
    D: () => hour() >= 12 && hour() < 17,
    E: () => hour() >= 17 && hour() < 22,
    N: () => hour() >= 22 || hour() < 6,
    P: isPiNear,

    GS: () => isTimeNear(20, 31),   // fires ~20:29–20:33
    PM: () => isTimeNear(3, 14),   // fires ~03:12–03:16

    // ── Kazakhstan / general holidays ──────────────────────────────
    NY:          () => isDateRange(1, 1, 2),   // New Year
    XMAS:        () => isDate(1, 7),           // Orthodox Christmas
    XMASDEC:     () => isDate(12, 25),         // Christmas (25 December)
    WD:          () => isDate(3, 8),           // International Women's Day
    NAURYZ:      () => isDateRange(3, 21, 23), // Nauryz
    UNITY:       () => isDate(5, 1),           // Kazakhstan People's Unity Day
    MENSDAY:     () => isDate(5, 7),           // Defender of the Fatherland Day
    VICTORY:     () => isDate(5, 9),           // Victory Day
    ASTANADAY:   () => isDate(7, 6),           // Astana Day
    REPUBLICDAY: () => isDate(10, 25),         // Republic Day
    INDEPDAY:    () => isDate(12, 16),         // Independence Day
    // Added with the holiday drawings (js/home/holiday-art.js), 2026-12-06.
    GRATITUDE:   () => isDate(3, 1),           // Day of Gratitude
    CONSTITUTION: () => isDate(3, 15),         // Constitution Day (15 March since the 2026 referendum)
    KURBAN:      () => !!window.holidayArt && window.holidayArt.kurbanDay(new Date()) === 0, // Kurban Ait (moves; dates in js/home/holiday-art.js)
    NUBDAY:      () => isDate(6, 28),          // Nazarbayev University's birthday
    DOMBRA:      () => isFirstSunday(7),       // Dombra Day
    KNOWLEDGE:   () => isDate(9, 1),           // Knowledge Day
    TEACHERS:    () => isFirstSunday(10),      // Teachers' Day

    // ── Science / history anniversaries ────────────────────────────
    MAC84:          () => isDate(1, 24),  // First Macintosh, 1984
    DARWIN:         () => isDate(2, 12),  // Darwin's birthday
    EINSTEINBDAY:   () => isDate(3, 14),  // Einstein's birthday (also Pi Day)
    GAGARIN:        () => isDate(4, 12),  // First human in space, 1961
    BLACKHOLE:      () => isDate(4, 10),  // First black hole image, 2019
    HUBBLE:         () => isDate(4, 24),  // Hubble launch, 1990
    DNA:            () => isDate(4, 25),  // DNA double-helix published, 1953
    SI1875:         () => isDate(5, 20),  // Metre Convention signed, 1875
    MOONLANDING:    () => isDate(7, 20),  // Apollo 11 Moon landing, 1969
    HIROSHIMA:      () => isDate(8, 6),   // Atomic bomb first used in war, 1945
    GRAVWAVES:      () => isDate(9, 14),  // Gravitational waves detected, 2015
    EMC2:           () => isDate(9, 27),  // Einstein publishes E = mc², 1905
    SPUTNIK:        () => isDate(10, 4),  // Sputnik 1 launch, 1957
    ARPANET:        () => isDate(10, 29), // First ARPANET message, 1969
    CHAINREACTION:  () => isDate(12, 2),  // First controlled nuclear chain reaction, 1942
    WRIGHTFLIGHT:   () => isDate(12, 17), // Wright brothers' first flight, 1903
    JWST:           () => isDate(12, 25), // James Webb Space Telescope launch, 2021

    // ── PHYS 161 (mechanics & thermodynamics) ──────────────────────
    NEWTON:         () => isDate(1, 4),   // Newton's birthday, 1643 (Gregorian)
    KEPLER:         () => isDate(1, 6),   // Kepler's birthday, 1572 (Gregorian)
    FOUCAULT:       () => isDate(2, 3),   // Foucault pendulum at the Paris Observatory, 1851
    GALILEO:        () => isDate(2, 15),  // Galileo's birthday, 1564
    BOLTZMANN:      () => isDate(2, 20),  // Boltzmann's birthday, 1844
    NOETHER:        () => isDate(3, 23),  // Emmy Noether's birthday, 1882
    JOULE:          () => isDate(12, 24), // Joule's birthday, 1818
    CUSTOM:         () => isDateRange(11, 1, 7), // Exam week

    // ── PHYS 162 (electricity, magnetism & optics) ─────────────────
    AMPERE:         () => isDate(1, 20),  // Ampère's birthday, 1775
    VOLTA:          () => isDate(2, 18),  // Volta's birthday, 1745
    HERTZ:          () => isDate(2, 22),  // Hertz's birthday, 1857
    LENZ:           () => isDate(2, 24),  // Lenz's birthday, 1804 (Gregorian)
    OHM:            () => isDate(3, 16),  // Ohm's birthday, 1789
    GAUSS:          () => isDate(4, 30),  // Gauss's birthday, 1777
    MAXWELL:        () => isDate(6, 13),  // Maxwell's birthday, 1831
    COULOMB:        () => isDate(6, 14),  // Coulomb's birthday, 1736
    TESLA:          () => isDate(7, 10),  // Tesla's birthday, 1856
    OERSTED:        () => isDate(8, 14),  // Ørsted's birthday, 1777
    FARADAY:        () => isDate(9, 22),  // Faraday's birthday, 1791
    KIRCHHOFF:      () => isDate(3, 12),  // Kirchhoff's birthday, 1824
    HUYGENS:        () => isDate(4, 14),  // Huygens's birthday, 1629
    FRESNEL:        () => isDate(5, 10),  // Fresnel's birthday, 1788
    YOUNG:          () => isDate(6, 13),  // Thomas Young's birthday, 1773 (Maxwell's too)
    LORENTZ:        () => isDate(7, 18),  // Lorentz's birthday, 1853
    HENRY:          () => isDate(12, 17), // Joseph Henry's birthday, 1797
  };

  // Settings > Display > Misc > "Only standard splashes" (plainSplashesOnly,
  // html.settings-plain-splashes): only the greeting lines after "Good
  // morning." and the like (WELCOME_BACK_SPLASHES, FIRST_VISIT_SPLASHES), see
  // showNewSplash; none of course/splashes.json and no demon. The deploy
  // message still shows once.
  function plainOnly () {
    return document.documentElement.classList.contains('settings-plain-splashes');
  }

  function eligible () {
    return splashes.filter(([text, cond]) => (!cond || (COND_ACTIVE[cond] && COND_ACTIVE[cond]())) && canSay(text));
  }

  /* ── No-repeat picker (rolling window) ────────────────────────────
     A plain Math.random() pick can (and with >100 items, still
     visibly does) show the same splash again soon, especially across
     page reloads where nothing remembers what was just shown. Instead
     we keep the last N shown in sessionStorage and simply avoid those
     — a rolling window rather than "cycle through everything before
     any repeat", so with a big pool you'll never notice a repeat, and
     with a small (e.g. filtered/time-of-day) pool it still gracefully
     falls back once the window is bigger than the pool itself. */
  const SEEN_KEY  = STORAGE_PREFIX + '_splash_seen';
  const SEEN_MAX  = 15;

  function loadSeen () {
    try { return JSON.parse(sessionStorage.getItem(SEEN_KEY)) || []; }
    catch (e) { return []; }
  }
  function saveSeen (seen) {
    try { sessionStorage.setItem(SEEN_KEY, JSON.stringify(seen)); }
    catch (e) { /* private browsing etc. — fine, just won't persist */ }
  }
  function rememberShown (text) {
    let seen = loadSeen();
    seen.push(text);
    if (seen.length > SEEN_MAX) seen = seen.slice(seen.length - SEEN_MAX);
    saveSeen(seen);
  }


  /* ── Greetings: a first visit, and coming back after a while ────────
     A first-time visitor (no name, no attempts) sees only these plain
     lines, not the course's jokes. Someone back after more than two hours
     away (a new page load, or a tab left open) first sees a line for the
     time of day, then the usual mix. Each follows the greeting in front
     ("Good morning." / "Still up?", js/home/home.js), so none repeats it. */
  const FIRST_VISIT_SPLASHES = [
    "Let's start.", 'How are you?', 'Welcome!', 'Nice to meet you.', 'Ready when you are.',
    'Pick a mode below to begin.', "Let's get you started.", "Glad you're here.",
    'Start with a practice exam.', 'Take a look around.',
  ];
  const WELCOME_BACK_SPLASHES = {
    morning: [
      "Rise and shine, let's begin.", "Fresh mind, fresh start. Let's go.", 'Coffee first, then a practice exam?',
      "A new day, a clean slate. Let's begin.", "Mornings are for momentum. Let's build some.",
      'Ready when you are.', 'Start small: one problem, then another.', "The day is at t = 0. Let's set it in motion.",
      'Good to see you again. Shall we start?', 'Warm up with a few problems.',
      "You're up, {name}. Let's begin.",
    ],
    afternoon: [
      'Welcome back. Pick up where you left off.', 'Afternoon slump? A few problems will wake you up.',
      'A good time for a practice exam.', "Half the day done. Let's make the rest count.",
      "Back again? Let's keep going.", "Lunch done, brain on. Let's start.",
      'A short session now beats a long one later.', 'Ready for a few problems?',
      "Let's turn this afternoon into progress.", 'Nice to see you. Shall we begin?',
      "Good to have you back, {name}. Let's keep going.",
    ],
    evening: [
      'Welcome back. One more session before the day ends?', 'Evenings are quiet. Good for thinking.',
      'Wind down with a few problems.', 'End the day with a practice exam.',
      'Still time to get something done today.', "Good to see you. Let's start.",
      "A calm evening, a clear head. Let's begin.", "Let's close the day on a solved problem.",
      "Back for more? Let's go.", 'One set, then rest.',
      '{name}, one more problem before the day ends?',
    ],
    night: [
      'Late, but you can still start.', "Night owl mode on. Let's begin.", 'Quiet hours are good for focus.',
      'A few problems, then sleep.', "It's late, so keep it short and sharp.",
      "Ideas come at night. Let's find one.", 'A late start is still a start.',
      "Moonlight session? Let's go.", 'A short session, then get some rest.', 'Late, but welcome back.',
      "You too, {name}? Let's make it count.",
    ],
  };
  function dayPart () {
    const h = hour();
    return h >= 22 || h < 5 ? 'night' : h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening';
  }
  // Plain pick from a list of strings, kept out of the recent window.
  function pickFresh (list) {
    list = list.filter(canSay);
    const seen = loadSeen();
    const fresh = list.filter((t) => !seen.includes(t));
    const choice = (fresh.length ? fresh : list)[(Math.random() * (fresh.length || list.length)) | 0];
    rememberShown(choice);
    return fillName(choice);
  }

  // Away for more than two hours: the time-of-day line comes first. The
  // last moment the site was in use is kept per device; a tab left open
  // counts too (checked when it comes back into view).
  const LAST_ACTIVE_KEY = STORAGE_PREFIX + '-last-active';
  const AWAY_MS = 2 * 3600 * 1000;
  function lastActive () {
    try { return +localStorage.getItem(LAST_ACTIVE_KEY) || 0; } catch (e) { return 0; }
  }
  function markActive () {
    try { localStorage.setItem(LAST_ACTIVE_KEY, String(Date.now())); } catch (e) { /* fine */ }
  }
  let welcomeBack = Date.now() - lastActive() > AWAY_MS;
  markActive();
  setInterval(() => { if (!document.hidden) markActive(); }, 60 * 1000);
  window.addEventListener('pagehide', markActive);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { markActive(); return; }
    if (Date.now() - lastActive() > AWAY_MS) {
      welcomeBack = true;
      if (splashes) showNewSplash();
    }
    markActive();
  });

  /* ── Mandatory "at least once today" holiday splashes ─────────────
     Tracked in localStorage (so it survives across sessions, not just
     the tab) keyed to today's date. Once a mandatory splash has fired
     today it's crossed off and normal random picking takes over. */
  const MANDATORY_KEY = STORAGE_PREFIX + '_splash_mandatory_shown';

  function todayStr () {
    const d = new Date();
    return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
  }
  function loadMandatoryShownToday () {
    try {
      const raw = JSON.parse(localStorage.getItem(MANDATORY_KEY));
      if (raw && raw.date === todayStr() && Array.isArray(raw.conds)) return raw.conds;
      return [];
    } catch (e) { return []; }
  }
  function saveMandatoryShownToday (conds) {
    try { localStorage.setItem(MANDATORY_KEY, JSON.stringify({ date: todayStr(), conds })); }
    catch (e) { /* private browsing etc. */ }
  }

  function pickDueMandatory (pool) {
    const shownToday = loadMandatoryShownToday();
    const due = pool.filter(([, cond, mandatory]) => mandatory && cond && !shownToday.includes(cond));
    if (!due.length) return null;
    const choice = due[(Math.random() * due.length) | 0];
    saveMandatoryShownToday(shownToday.concat([choice[1]]));
    return choice[0];
  }

  /* ── {pct} / {p} / {count} placeholders ───────────────────────────
     The odds splash states the real chance of the draw that picked it:
     the demon roll (below) takes DEMON_CHANCE of draws, and the rest
     are a uniform pick among the candidates of that moment, which are
     the lines eligible right now (no holiday or anniversary line on
     another day, no line for another time of day) minus the ones in
     the no-repeat window (a holiday line already shown today included).
     So its chance is (1 - DEMON_CHANCE) / candidates. {pct} is that in
     percent, {p} an upper bound rounded up to 3 decimals. {count} is
     every line the main screen can ever show: course/splashes.json, the
     first-visit and welcome-back greetings, and the demon's lines and
     minute events. {name} is the visitor's nickname; a line with it is
     never picked for someone without one. Filled in on the way out, so
     the no-repeat window still keys on the raw text. */
  // Claimed, or made offline and waiting to register; '' for a guest. Read
  // straight from storage, like isNewVisitor above.
  function visitorName () {
    try {
      const ls = localStorage;
      const name = ls.getItem(STORAGE_PREFIX + '_forum_nickname');
      if (name) return name;
      const pending = JSON.parse(ls.getItem(STORAGE_PREFIX + '_pending_account') || 'null');
      return (pending && pending.nickname) || '';
    } catch (e) { return ''; }
  }
  const canSay = (text) => text.indexOf('{name}') === -1 || !!visitorName();
  // A function as the replacement: a $ in a name stays a $.
  const fillName = (text) => text.replace('{name}', () => visitorName());
  function splashCount () {
    const welcome = Object.values(WELCOME_BACK_SPLASHES).reduce((n, list) => n + list.length, 0);
    return splashes.length + FIRST_VISIT_SPLASHES.length + welcome + DEMON_SPLASHES.length + DEMON_EVENTS.length;
  }
  function fillPlaceholders (text, candidates) {
    if (text.indexOf('{') === -1) return text;
    const p = (1 - DEMON_CHANCE) / candidates;
    return fillName(text)
      .replace('{pct}', (p * 100).toFixed(2))
      .replace('{p}', String(Math.ceil(p * 1000) / 1000))
      .replace('{count}', String(splashCount()));
  }

  function pick () {
    if (!splashes) return null; // init() hasn't resolved yet — extremely unlikely by the
                                 // time anything can call this, but guards eligible()'s
                                 // .filter() against a null splashes either way.
    const pool = eligible();
    if (!pool.length) return null;
    const { text, candidates } = pickRaw(pool);
    return fillPlaceholders(text, candidates);
  }

  // The chosen line and how many it was chosen from.
  function pickRaw (pool) {
    // A due holiday/anniversary splash always wins the first draw of
    // the day it's active, regardless of the no-repeat window below.
    const mandatoryChoice = pickDueMandatory(pool);
    if (mandatoryChoice) {
      rememberShown(mandatoryChoice);
      return { text: mandatoryChoice, candidates: 1 };
    }

    if (pool.length === 1) return { text: pool[0][0], candidates: 1 };

    const seen = loadSeen();
    let candidates = pool.filter(([text]) => !seen.includes(text));
    if (!candidates.length) candidates = pool; // window bigger than pool — just pick freely

    const choice = candidates[(Math.random() * candidates.length) | 0][0];
    rememberShown(choice);
    return { text: choice, candidates: candidates.length };
  }

  /* ── Easter egg: "Maxwell's Demon" (~1-in-100) ──────────────────────
     A rare alternate state for the landing avatar + splash badge, rolled
     and shown together as one matched pair rather than as two independent
     rolls — this rolls once, here, and drives both. While active, the
     landing avatar (html/screens/home.html #landingIdentityBtn, normally hidden
     entirely with nobody signed in — see renderLandingIdentity in
     js/forum/forum-account.js) is forced to show a "Maxwell's Demon" identicon
     regardless of sign-in state, and tapping it does what tapping the
     splash badge does (pick a new splash / restore the avatar) instead of
     its usual "open Stats" action — see handleLandingIdentityClick below,
     wired as that button's onclick in html/screens/home.html. Ends the moment either
     one is tapped, same as any other splash change. The demon says one
     of DEMON_SPLASHES, picked at random. */
  const DEMON_NAME    = "Maxwell's Demon";
  const DEMON_SPLASHES = [
    'How many molecules do I have to sort before this stops being a statistical fluctuation and starts being my fault?',
    'The air around you is hitting your skin at about 500 m/s. Why does it feel so calm?',
    "Take a breath: it almost certainly holds a molecule from Caesar's last breath. Want to give it back?",
    'Clocks on GPS satellites run faster than yours by 38 microseconds a day. How sure are you about the time down here?',
    "Atoms are almost entirely empty space. So what's keeping you from falling through your chair?",
    'The Sun you see is 8 minutes old. If it vanished, what would you do with those 8 minutes?',
    'Your reflection is a few nanoseconds in the past. Which one of you is older?',
    'Your body glows in infrared all the time. Who do you think is watching?',
    "There's a nonzero chance every atom in you tunnels through the wall at once. Would you want to know when?",
    "Somewhere, a cosmic ray just flipped a bit in a computer. Are you sure it wasn't yours?",
    "Even a perfect vacuum is never truly empty. What's in the room with you right now?",
    'Every atom in your hand came from a dying star. Do you ever wonder which one?',
    'The light you see from some stars left before they died. How many of them are still there?',
    'You never actually touch anything, just electrons pushing back. So who are you holding hands with?',
    'Most of the atoms in your body will be replaced within a few years. Who will be reading this then?',
    "Somewhere in a big enough universe there's an exact copy of you, reading this. Is it smiling?",
    'A neutrino just went through you, and so did trillions more while you read this. Did you feel them?',
    'Your brain lives about 80 milliseconds in the past. What did you miss?',
    "95% of the universe is something nobody has ever seen. What's it doing right now?",
    "In a black hole the singularity isn't a place but a moment in your future. Would you check your watch?",
    "If time has no preferred direction in the laws of physics, why can't you remember tomorrow?",
    "In 1864, Alfred Nobel's little brother Emil, 20, died when nitroglycerin blew up the family workshop. Alfred went on to invent dynamite, a far safer way to blast rock in mines. The world soon used it for war. So he left his fortune to the Nobel Prizes. What would you have done?",
  ];
  const DEMON_CHANCE  = 1 / 100;

  /* ── Demon minute events ─────────────────────────────────────────────
     On the anniversary of each event below, during the exact minute it
     happened (stored in UTC, so it is the same instant everywhere and
     {time} is that minute on the viewer's own clock), the demon comes
     out by itself, even on a main screen that is already open, and
     says the event's line. {years} is worked out from the current year.
     It goes away after DEMON_EVENT_MS or on a tap, and each browser sees
     each anniversary once. Skipped while splashes are hidden in
     Settings. Times were checked on 2026-11-23; Leonov (08:34 or 08:35)
     and the Higgs seminar (its 09:00 CEST start, no single moment of
     "discovery") are the least exact.
     [UTC year, month, day, hour, minute, text, future?] */
  const DEMON_EVENTS = [
    [1970, 1, 1, 0, 0, 'Check your clock: {time}. {years} years ago, to the minute, Unix time started counting from zero. Every computer you own is still counting the seconds since then. Do you know what number it\'s on?'],
    [1961, 4, 12, 6, 7, 'Exactly at this minute, {time} your time, {years} years ago, Yuri Gagarin lifted off from Baikonur and said "Poyekhali!", "Let\'s go!". Where are you going today?'],
    [1990, 4, 24, 12, 33, '{years} years ago, at this very minute ({time} here), Hubble left the ground. Its mirror turned out to be ground about 2 micrometres wrong. How precise were you today?'],
    [1945, 7, 16, 11, 29, 'Exactly at this minute, {time} your time, {years} years ago, the first nuclear bomb went off in the New Mexico desert. Its makers had first calculated whether it could set the atmosphere on fire. Would you have trusted their maths?'],
    [1969, 7, 20, 20, 17, 'Right now, {time}, is the minute when, {years} years ago, the Eagle landed on the Moon with less than a minute of fuel left. How much margin are you leaving yourself?'],
    [1969, 7, 21, 2, 56, 'This minute, {years} years ago: a boot touched the Moon. With no wind up there, the footprint is still there. What mark will you leave?'],
    [2015, 9, 14, 9, 50, 'Check your clock: {time}. {years} years ago, to the minute, a ripple from two black holes that merged 1.3 billion years ago stretched LIGO by a few thousandths of a proton\'s width. It went through you too. Did you notice?'],
    [1957, 10, 4, 19, 28, 'Exactly at this minute, {time} your time, {years} years ago, Sputnik 1 lifted off from Baikonur and beeped over everyone\'s heads for three weeks. Are you sure nothing is beeping over yours right now?'],
    [1969, 10, 30, 6, 30, '{years} years ago, at this very minute ({time} here), someone typed LOGIN to a distant computer and it crashed after "LO". The first message on the internet was "LO". What are you sending?'],
    [1942, 12, 2, 20, 25, 'This minute, {years} years ago: under a squash court in Chicago, the first nuclear reactor went critical. A man stood by with an axe, ready to cut the rope on the emergency rod. Would you have held the axe?'],
    [1903, 12, 17, 15, 35, 'Exactly at this minute, {time} your time, {years} years ago, the first powered plane flew for 12 seconds and 37 metres, shorter than a jumbo jet\'s wings. How far will you get in 12 seconds?'],
    [2021, 12, 25, 12, 20, '{years} years ago, at this very minute ({time} here), Webb left Earth folded up like origami, with 344 single points of failure. How many do you have today?'],
    [1959, 9, 13, 21, 2, 'This minute, {years} years ago: Luna 2, launched from Baikonur, hit the Moon. It was the first thing from Earth to touch another world. What else have we left up there?'],
    [1963, 6, 16, 9, 29, 'Exactly at this minute, {time} your time, {years} years ago, Valentina Tereshkova lifted off from Baikonur and circled Earth 48 times, alone, for almost three days. How long have you been alone with this problem?'],
    [1965, 3, 18, 8, 34, '{years} years ago, at this very minute ({time} here), Alexei Leonov stepped into open space. His suit puffed up so much that he couldn\'t get back in, so he let some of his air out. Would you have?'],
    [1970, 4, 14, 3, 7, 'Check your clock: {time}. {years} years ago, to the minute, an oxygen tank exploded on Apollo 13, more than 300,000 km from home. "Houston, we\'ve had a problem." Do you have one?'],
    [1977, 8, 16, 2, 16, 'Exactly at this minute, {time} your time, {years} years ago, a telescope caught a 72-second signal from deep space. An astronomer circled it and wrote "Wow!". It never came back. Who sent it?'],
    [1987, 2, 23, 7, 35, 'This minute, {years} years ago: neutrinos from a star that exploded 168,000 years earlier reached Earth, hours before its light did. Trillions went through every person alive. Were you one of them?'],
    [1990, 2, 14, 4, 48, '{years} years ago, at this very minute ({time} here), Voyager 1 looked back from 6 billion km and photographed Earth. It fills less than a pixel. Can you find yourself in it?'],
    [1994, 7, 16, 20, 13, 'Exactly at this minute, {time} your time, {years} years ago, the first piece of a broken comet hit Jupiter. Over six days, 21 pieces left scars, some as big as Earth. Who is Jupiter protecting?'],
    [2008, 9, 10, 8, 28, '{years} years ago, at this very minute ({time} here), the first beam went round the LHC\'s 27 km ring. Some people feared it would make a black hole. Are you sure it didn\'t?'],
    [2013, 2, 15, 3, 20, 'This minute, {years} years ago: a 20-metre rock exploded over Chelyabinsk, not far from Kazakhstan. It came out of the Sun\'s glare and nobody saw it coming. What else isn\'t anyone looking at?'],
    [2014, 11, 12, 15, 34, 'Check your clock: {time}. {years} years ago, to the minute, Philae landed on a comet, bounced, and came to rest in a shadow where its solar panels couldn\'t charge. It fell asleep there. Is it still dreaming?'],
    [2017, 8, 17, 12, 41, 'Exactly at this minute, {time} your time, {years} years ago, two neutron stars collided 130 million light-years away, and we both felt it and saw it. Mergers like that forged much of the gold on Earth. Where did yours come from?'],
    [1986, 4, 25, 21, 23, 'Exactly at this minute, {time} your time, {years} years ago, reactor No. 4 at Chernobyl exploded during a safety test. The next day Pripyat, a city of 49,000, was evacuated, and it has stood empty ever since. Who do you think lives there now?'],
    [2012, 7, 4, 7, 0, 'Exactly at this minute, {time} your time, {years} years ago, CERN began the talk announcing the Higgs boson, and Peter Higgs, who had predicted it 48 years earlier, wiped away a tear. Yet only about 1% of your mass comes from it. Where does the rest come from?'],
    [2038, 1, 19, 3, 14, 'In {years} years, at this exact minute ({time} here), old 32-bit clocks will run out of seconds and jump back to 1901. Is yours ready?', true],
  ];
  const DEMON_EVENT_MS       = 60 * 1000;
  const DEMON_EVENT_SEEN_KEY = STORAGE_PREFIX + '_demon_events_seen';
  const demonEventsSeenHere  = []; // fallback when localStorage can't be used
  let demonEventTimer = 0;

  function loadDemonEventsSeen () {
    try {
      const v = JSON.parse(localStorage.getItem(DEMON_EVENT_SEEN_KEY));
      return Array.isArray(v) ? v : demonEventsSeenHere;
    } catch (e) { return demonEventsSeenHere; }
  }
  function markDemonEventSeen (id) {
    const seen = loadDemonEventsSeen().filter(x => x !== id).concat([id]).slice(-30);
    demonEventsSeenHere.length = 0;
    demonEventsSeenHere.push(...seen);
    try { localStorage.setItem(DEMON_EVENT_SEEN_KEY, JSON.stringify(seen)); }
    catch (e) { /* private browsing etc. — the in-memory list still stops repeats on this page */ }
  }

  function splashesHidden () {
    return document.documentElement.classList.contains('settings-hide-splashes');
  }

  // The event whose minute it is now, if this browser hasn't had it this
  // year and someone can actually see the main screen.
  function dueDemonEvent () {
    if (document.hidden || splashesHidden() || plainOnly()) return null;
    const landing = document.getElementById('landingScreen');
    if (landing && landing.classList.contains('hidden')) return null;
    const now = new Date();
    const y = now.getUTCFullYear();
    for (const [year, month, day, h, m, text, future] of DEMON_EVENTS) {
      if (now.getUTCMonth() + 1 !== month || now.getUTCDate() !== day
        || now.getUTCHours() !== h || now.getUTCMinutes() !== m) continue;
      if (future ? y >= year : y <= year) continue;
      const id = year + '-' + month + '-' + day + '@' + y;
      if (loadDemonEventsSeen().includes(id)) continue;
      const time = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
      return { id, text: text.replace('{time}', time).replace('{years}', String(Math.abs(y - year))) };
    }
    return null;
  }

  function checkDemonEvent () {
    if (splashes && dueDemonEvent()) showNewSplash();
  }
  // Checked just after each minute starts, and when the tab comes back.
  function scheduleDemonEventCheck () {
    setTimeout(() => { checkDemonEvent(); scheduleDemonEventCheck(); }, 60000 - (Date.now() % 60000) + 250);
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) checkDemonEvent();
  });
  const DEMON_FLY_MS  = 550; // keep in sync with .demon-flying's transition duration in css/home.css
  let demonActive = false;

  function enterDemonMode () {
    const btn      = document.getElementById('landingIdentityBtn');
    const avatarEl = document.getElementById('landingIdentityAvatar');
    const splashEl = document.getElementById('splashText');
    // His scene beside the clock (js/home/demon-scene.js).
    demonActive = true;
    if (window.demonScene) window.demonScene.show();
    if (!btn || !avatarEl) return;

    // Reset to the neutral resting transform with transitions off first, so
    // the flight below always starts from the same known point instead of
    // animating from wherever a previous flight/exit left it mid-motion.
    btn.classList.add('demon-flying');
    btn.style.transition = 'none';
    btn.style.transform = 'translate(0px, 0px) rotate(-14deg) scale(1)';
    btn.style.display = '';
    btn.title = DEMON_NAME;
    void btn.offsetWidth; // force the reset above to apply before re-enabling transitions
    btn.style.transition = '';

    avatarEl.innerHTML = '';
    if (typeof forumResolveAvatarEl === 'function') {
      // Same live DiceBear lookup (with its own cache/initials fallback
      // chain) every other avatar in the app uses — "Maxwell's Demon" is
      // just a seed string to it, nothing special needs generating.
      forumResolveAvatarEl(DEMON_NAME).then(avatarChild => {
        // A tap, or losing the 1-in-100 draw again on the very next splash,
        // may have already exited demon mode by the time this async fetch
        // resolves — don't stomp whatever's showing now.
        if (!demonActive) return;
        avatarEl.innerHTML = '';
        avatarEl.appendChild(avatarChild);
      });
    }

    // Fly over to sit right beside the splash badge — computed from the
    // two elements' actual on-screen positions (rather than a fixed CSS
    // offset) so it lands correctly regardless of viewport width or how
    // long the splash text itself is.
    requestAnimationFrame(() => {
      if (!demonActive) return;
      const btnRect = btn.getBoundingClientRect();
      let dx = 0, dy = 0;
      if (splashEl) {
        const splashRect = splashEl.getBoundingClientRect();
        dx = (splashRect.left - 6) - btnRect.right;
        dy = (splashRect.top + splashRect.height / 2) - (btnRect.top + btnRect.height / 2);
      }
      btn.style.transform = `translate(${dx}px, ${dy}px) rotate(10deg) scale(0.85)`;
    });
  }

  function exitDemonModeIfActive () {
    if (!demonActive) return;
    demonActive = false;
    if (window.demonScene) window.demonScene.hide();
    const btn = document.getElementById('landingIdentityBtn');
    if (btn) {
      btn.style.transform = 'translate(0px, 0px) rotate(-14deg) scale(1)';
    }
    // Let the fly-back-away animation actually play before handing the
    // avatar back to its normal state (a real signed-in identity, or
    // hidden entirely) — same function every real identity change already
    // calls. Re-checks demonActive first: a re-roll on the very next
    // splash may have re-entered demon mode before this fires, in which
    // case that new flight owns the element now and this must not touch it.
    setTimeout(() => {
      if (demonActive) return;
      if (btn) {
        btn.classList.remove('demon-flying');
        btn.style.transition = '';
        btn.style.transform = '';
      }
      if (typeof renderLandingIdentity === 'function' && typeof getForumNickname === 'function') {
        renderLandingIdentity(getForumNickname());
      }
    }, DEMON_FLY_MS);
  }

  // Wired as #landingIdentityBtn's onclick in html/screens/home.html (replacing a
  // plain openStatsScreen() call) so the SAME button can serve both its
  // normal job and the demon-mode one without two competing handlers on
  // one element.
  function handleLandingIdentityClick () {
    if (demonActive) {
      showNewSplash();
    } else if (typeof openStatsScreen === 'function') {
      openStatsScreen();
    }
  }

  /* ── Deploy message ────────────────────────────────────────────────
     DEPLOY_MESSAGE (js/data/changelog.js), when not empty, is the splash
     the first time the main screen shows after this browser gets the
     deploy, and never again. A browser visiting for the first time never
     sees it: it is marked as handled straight away. Keyed on version AND
     text, so a new message on a redeploy without a version bump still
     shows once. */
  const DEPLOY_MSG_KEY = STORAGE_PREFIX + '_deploy_msg_seen';
  // Every earlier visit left a device id (js/core/site-visits.js runs on each
  // page load); read before this load creates one for a first visit.
  const returningBrowser = (() => {
    try { return !!localStorage.getItem(STORAGE_PREFIX + '_forum_device_id'); } catch (e) { return false; }
  })();

  // The message, once, or null. Waits while the main screen is hidden (a
  // shared solution link opens over it), so it isn't used up unseen.
  function takeDeployMessage () {
    const msg = typeof DEPLOY_MESSAGE === 'string' ? DEPLOY_MESSAGE.trim() : '';
    if (!msg || typeof CURRENT_VERSION === 'undefined') return null;
    const landing = document.getElementById('landingScreen');
    if (landing && landing.classList.contains('hidden')) return null;
    const id = CURRENT_VERSION + '\n' + msg;
    try {
      if (localStorage.getItem(DEPLOY_MSG_KEY) === id) return null;
      localStorage.setItem(DEPLOY_MSG_KEY, id);
    } catch (e) { return null; }   // can't remember it: better never than every time
    return returningBrowser ? msg : null;
  }

  // True while the splash shows the deploy message or a demon event, which
  // Home's 12-second rotation (js/home/home.js) leaves in place.
  let held = false;
  let pendingDeployText = '';   // a deploy message that waited behind a welcome-back line

  // A splash that takes another number of lines than the last one changes
  // the greeting's height: it eases to the new one, and everything below
  // glides along instead of jumping. While it grows, the new line is
  // clipped, so it never lies over the cards for a moment.
  // withGreeting: the time of day's greeting ("Good morning.", js/home/home.js)
  // goes in front only of the greeting lines (a first visit, coming back
  // after a while); every other splash stands on its own.
  function setSplashText (el, text, withGreeting) {
    const box = el.closest('.home-greeting');
    const before = box ? box.offsetHeight : 0;
    const greet = document.getElementById('homeGreeting');
    if (greet) greet.hidden = !withGreeting;
    // The demon's lines are signed "Maxwell's Demon:" (css/home.css).
    if (box) box.classList.toggle('by-demon', demonActive);
    el.textContent = text;
    if (!box || !box.animate || !before) return;
    const after = box.offsetHeight;
    if (Math.abs(after - before) < 2 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    box.getAnimations().forEach((a) => a.cancel());
    box.style.overflow = 'hidden';
    const anim = box.animate([{ height: before + 'px' }, { height: after + 'px' }],
      { duration: 320, easing: 'cubic-bezier(.2,.7,.3,1)' });
    anim.finished.then(() => { box.style.overflow = ''; }, () => {});
  }

  function showNewSplash () {
    const el = document.getElementById('splashText');
    if (!el || !splashes) return;

    exitDemonModeIfActive();
    clearTimeout(demonEventTimer);

    held = false;
    const demonEvent = dueDemonEvent();
    const welcomeNow = welcomeBack;
    let greetingLine = false;
    let text = demonEvent ? null : takeDeployMessage();
    if (demonEvent) {
      // Ahead of the deploy message, which waits for the next splash.
      markDemonEventSeen(demonEvent.id);
      text = demonEvent.text;
      enterDemonMode();
      held = true;
      demonEventTimer = setTimeout(showNewSplash, DEMON_EVENT_MS);
    } else if (isNewVisitor()) {
      // A first visit: plain greetings only (the deploy message is never
      // for first-time visitors anyway).
      text = pickFresh(FIRST_VISIT_SPLASHES);
      greetingLine = true;
    } else if (welcomeBack || (plainOnly() && !text && !pendingDeployText)) {
      // Back after a while (or, with "Only standard splashes", every time):
      // the time of day's line first; the deploy
      // message, if any, waits for the next one.
      if (text) pendingDeployText = text;
      text = pickFresh(WELCOME_BACK_SPLASHES[dayPart()]);
      greetingLine = true;
    } else if (text || pendingDeployText) {
      // shown as is: no demon roll, not part of the no-repeat window
      text = text || pendingDeployText;
      pendingDeployText = '';
      held = true;
    } else if (!splashesHidden() && !plainOnly() && Math.random() < DEMON_CHANCE) {
      text = DEMON_SPLASHES[(Math.random() * DEMON_SPLASHES.length) | 0];
      enterDemonMode();
    } else {
      text = pick();
    }
    if (!text) return;
    if (welcomeNow) welcomeBack = false;

    setSplashText(el, text, greetingLine);
    // Restart the bounce animation from scratch each time.
    el.style.animation = 'none';
    void el.offsetWidth; // force reflow
    el.style.animation = '';
    noteBounceActivity();
  }

  // ── The bounce rests when nobody is around ──────────────────────────────
  // It was the main GPU cost of an idle menu. After a minute with no activity
  // its speed eases down to zero, wherever in the bounce it happens to be, and
  // any activity eases it back up, so it never jumps.
  const BOUNCE_IDLE_MS = 60 * 1000;
  const BOUNCE_EASE_MS = 1500;
  let bounceIdleTimer = 0;
  let bounceEaseFrame = 0;
  let bounceResting = false;

  function easeBounceTo (rate) {
    cancelAnimationFrame(bounceEaseFrame);
    const el = document.getElementById('splashText');
    // None while the splash isn't rendered, or with reduced motion.
    const bounce = el && el.getAnimations().find(a => a.animationName);
    if (!bounce) return;
    if (rate > 0) bounce.play();
    const from = bounce.playbackRate;
    const start = performance.now();
    const step = (now) => {
      const t = Math.min((now - start) / BOUNCE_EASE_MS, 1);
      bounce.playbackRate = from + (rate - from) * t * (2 - t);
      if (t < 1) bounceEaseFrame = requestAnimationFrame(step);
      else if (rate === 0) bounce.pause();
    };
    bounceEaseFrame = requestAnimationFrame(step);
  }

  function noteBounceActivity () {
    clearTimeout(bounceIdleTimer);
    bounceIdleTimer = setTimeout(() => {
      bounceResting = true;
      easeBounceTo(0);
    }, BOUNCE_IDLE_MS);
    if (bounceResting) {
      bounceResting = false;
      easeBounceTo(1);
    }
  }

  ['mousemove', 'mousedown', 'keydown', 'touchstart', 'wheel', 'scroll'].forEach((type) => {
    window.addEventListener(type, noteBounceActivity, { capture: true, passive: true });
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) noteBounceActivity();
  });

  // Shown instead of nothing if splashes.json can't be fetched — most
  // commonly because the page is opened as a local file:// path rather
  // than served over http(s), which blocks fetch(). Keeps the badge
  // visible (and its position/animation checkable) during local work.
  const FALLBACK_SPLASHES = [['Welcome!', '']];

  async function init () {
    try {
      // 'no-cache', not 'force-cache': force-cache kept serving whatever
      // splashes.json the browser had ever cached, so a redeploy's new
      // splashes never showed up. Same fix as loadManualData() in
      // js/screens/manual.js — revalidates first, still a cheap 304 when unchanged.
      const res = await fetch('course/splashes.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error('bad response');
      const data = await res.json();
      splashes = (Array.isArray(data) && data.length) ? data : FALLBACK_SPLASHES;
    } catch (e) {
      splashes = FALLBACK_SPLASHES;
    }
    showNewSplash();
    // html/page/before-paint.html's calm start waits for the greeting before fading in.
    window.splashReady = true;
    window.dispatchEvent(new Event('splash-ready'));
    scheduleDemonEventCheck();
  }

  window.showNewSplash = showNewSplash;
  // Exposed so html/screens/home.html's #landingIdentityBtn can route through demon
  // mode (see above) without html/screens/home.html needing to know demonActive exists.
  window.handleLandingIdentityClick = handleLandingIdentityClick;
  // Exposed read-only so renderLandingIdentity (js/forum/forum-account.js) can bail out
  // instead of clobbering the demon avatar if some unrelated identity
  // refresh (a background poll, a claim success elsewhere) fires while
  // demon mode happens to be showing.
  window.isLandingDemonActive = () => demonActive;
  window.isSplashHeld = () => held;
  // Exposed read-only so other screens can borrow the exact same pool/
  // no-repeat picker without touching the real #splashText element — see
  // manualSplashDemoRender() in js/screens/manual.js, the manual's "About the
  // project" splash demo.
  window.pickSplashText = pick;
  document.addEventListener('DOMContentLoaded', init);
})();
