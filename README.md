# Impulse & Lumen — Physics Practice Quiz Platform

> **New to this code? Read [START-HERE.md](START-HERE.md) first.** This file is
> the reference: every part of the site, in detail.

This repository holds **two sites** built from the same code: **Impulse**
(PHYS 161) and **Lumen** (PHYS 162). Everything outside `courses/` is shared;
each course keeps its problems, figures, icons and texts in its own folder
there. The sites stay separate: own address, own database, own student
accounts, and each is deployed by name.

| | Impulse | Lumen |
|---|---|---|
| Course | PHYS 161 | PHYS 162 |
| Folder | `courses/phys161/` | `courses/phys162/` |
| Preview | `python serve.py phys161` | `python serve.py phys162` |
| Deploy | `python minify.py --deploy phys161` | `python minify.py --deploy phys162` |
| Live site | https://impulsus.pages.dev | https://lumenus.pages.dev |

A change to shared code is made once and reaches both sites. Adding another
course is described in [Deploying a new course](#deploying-a-new-course).

> Source: https://github.com/Aoi-Kuro/impulse

---

## Table of contents

- [How it is built](#how-it-is-built)
- [Project structure](#project-structure)
- [The multi-course architecture](#the-multi-course-architecture)
  - [`courses/<id>/`: one folder per course](#coursesid-one-folder-per-course)
  - [Courses in the shared files](#courses-in-the-shared-files)
  - [`js/core/course-config.js` — the live switch](#jscorecourse-configjs--the-live-switch)
  - [Per-course changelog filtering](#per-course-changelog-filtering)
  - [The two courses](#the-two-courses)
- [Problem banks](#problem-banks)
  - [Problem object format](#problem-object-format)
  - [The quiz registry](#the-quiz-registry)
  - [Problem ids, numbers and retiring problems](#problem-ids-numbers-and-retiring-problems)
  - [Adding a quiz](#adding-a-quiz)
- [Answer checking](#answer-checking)
- [Front-end subsystems](#front-end-subsystems)
  - [Page load order](#page-load-order)
  - [Quiz engine](#quiz-engine)
  - [Adaptive ML](#adaptive-ml)
  - [Problem flags](#problem-flags)
  - [Exam handouts](#exam-handouts)
  - [Stats](#stats)
  - [Cross-device sync](#cross-device-sync)
  - [Forum](#forum)
  - [Push notifications](#push-notifications)
  - [Worked solutions (site side)](#worked-solutions-site-side)
  - [Redrawn problem figures](#redrawn-problem-figures)
  - [Animated figures](#animated-figures)
  - [Settings](#settings)
  - [Offline support](#offline-support)
  - [Theming](#theming)
  - [Math rendering and the render cache](#math-rendering-and-the-render-cache)
  - [Top bar](#top-bar)
  - [Banners and the update checker](#banners-and-the-update-checker)
  - [Remote settings (`site-version.json`)](#remote-settings-site-versionjson)
  - [Smaller modules](#smaller-modules)
- [Lockdown mode (Safe Exam Browser)](#lockdown-mode-safe-exam-browser)
- [Solutions editor (`/editor`)](#solutions-editor-editor)
  - [Access](#access)
  - [Access levels](#access-levels)
  - [Layout](#layout)
  - [Figures (TikZ)](#figures-tikz)
  - [Figures (SVG)](#figures-svg)
  - [Solution text](#solution-text)
  - [Several solutions per problem (versions)](#several-solutions-per-problem-versions)
  - [Reviews](#reviews)
  - [Saving, publishing and conflicts](#saving-publishing-and-conflicts)
  - [Link previews](#link-previews)
  - [Drafts and local history](#drafts-and-local-history)
  - [Other editor tools](#other-editor-tools)
  - [Managing editor keys](#managing-editor-keys)
- [Database (Supabase)](#database-supabase)
- [Database offline](#database-offline)
  - [Signing up while it is off](#signing-up-while-it-is-off)
  - [Solutions while it is off](#solutions-while-it-is-off)
- [Edge functions](#edge-functions)
- [Device ownership (`device_secret`) and tokens](#device-ownership-device_secret-and-tokens)
- [Gemini integration](#gemini-integration)
- [Client-side storage reference](#client-side-storage-reference)
- [Running locally](#running-locally)
- [Checks](#checks)
- [Building for deployment (`minify.py`)](#building-for-deployment-minifypy)
- [Deploying a new course](#deploying-a-new-course)
- [What is filled in per course](#what-is-filled-in-per-course)
- [Versioning](#versioning)
- [License](#license)

---

## How it is built

- **No framework, no build step for development.** Plain HTML/CSS/JS is loaded
  as a stack of `<script>` tags in `index.html`, in a deliberate dependency
  order (documented in comments inside `index.html` itself). `index.html` is
  put together from the pieces in `html/` (see
  [The page in pieces](#the-page-in-pieces)). Files share
  globals; inline `onclick="…"` handlers call top-level functions by name.
- **Supabase** backs the forum, stats sync, Solve-All sync, push
  notifications and worked solutions: Postgres + Row Level Security + Realtime
  + Edge Functions (Deno/TypeScript). The browser talks to it directly with a
  public, RLS-restricted *publishable* key; every write goes through an Edge
  Function.
- **Cloudflare Pages** serves the static files, plus three Pages Functions in
  `cloudflare/functions/`: `s/[[key]].ts` for shared solution links,
  `db-status.ts`, which says whether the database is off, and
  `solutions-copy.ts`, which hands out the solutions while it is. `minify.py`
  builds the minified site and either zips it or deploys it with wrangler (see
  [Building for deployment](#building-for-deployment-minifypy)).
- **MathJax 3** (STIX Two font, vendored in `vendor/mathjax/`) renders LaTeX,
  with a persistent IndexedDB render cache for Solve-All mode.
- **TikZJax** (vendored in `vendor/tikzjax/`, ~9.5 MB) compiles TikZ figures
  to SVG — but only inside the solutions editor. The practice site only
  displays the stored SVGs.
- **DOMPurify** (vendored) sanitizes every solution-figure SVG before it is
  inlined into a page.
- **Problem figures** exist twice: the original images in `course/images/` and
  theme-coloured SVG redraws in `course/figures/`, generated by a Python
  drawing kit in `tools/figures/` (see [Redrawn problem figures](#redrawn-problem-figures)).
  Some redraws can be played as short animations, hand-written in
  `course/animations/` (see [Animated figures](#animated-figures)).
- **A service worker** (`sw.js`) provides an offline fallback page, the
  24-hour full offline mode, and Web Push display.
- Vendored export libraries (**jsPDF**, **svg2pdf**, **jspdf-autotable**,
  **SheetJS**, embedded IBM Plex fonts) are lazy-loaded only when stats are
  exported.

The site itself has no `package.json` and needs no `npm install` (only the
checks in `tools/checks/` do, see [Checks](#checks)). The only development
requirement is Python 3: it runs the preview server (`serve.py`, see
[Running locally](#running-locally)), the deploy build (`minify.py`), the figure generator
(`tools/figures/`) and the answer-engine build (`vendor-src/pt-answer/`).

### The page in pieces

The site is one page, but `index.html` holds only its skeleton. A line such as

```html
<!-- include: html/screens/forum.html -->
```

is replaced by that file, word for word. A piece can include other pieces
(`home.html` includes the setup pages). `serve.py` and `minify.py` both do the
joining through `tools/courses.py`, so the browser always gets one whole page
and nothing is loaded later; opening `index.html` straight from the disk shows
only the skeleton. To add a screen or a window, write its file in `html/` and
add its line to `index.html`. The static tests fail if a piece is left out or
included twice, or if two elements share an id.

---

## Project structure

```
impulse/
├── START-HERE.md            First page for someone new to the code (not deployed)
├── index.html              The site's page: the <head>, the list of pieces
│                            from html/, and the full <script> load order
│                            (its comments are the first thing to read)
├── html/                    The pieces of index.html (joined by serve.py and
│   │                        minify.py, never served on their own)
│   ├── page/                What every screen has: before-paint, mathjax,
│   │                        top-bar, banners, forum-button, loading
│   ├── screens/             One file per screen: home, setup-*, exam,
│   │                        entire-set, stats, forum, settings, manual …
│   ├── windows/             The windows that open over a screen
│   └── shared/              What several pages use: theme colours, the theme and
│                            font lists (also in the editor, 404, offline,
│                            Download and Privacy)
├── offline.html             Fallback page shown by sw.js when a navigation
│                            fails with no connection (standalone page)
├── sw.js                    Service worker: offline fallback, 24h full
│                            offline mode, update-cache purge, Web Push
├── site-version.json        { "version": "X.Y.Z", "editor": "X.Y.Z" } — site
│                            and editor versions, polled by the update
│                            checkers of the site and of the editor, plus
│                            optional remote settings (see below)
├── _headers                 Cache-Control: vendor/, images/, favicon/ reusable
│                            for a day (cuts revalidations)
├── _redirects               /check, the PDF check link, and old addresses
├── 404.html                 Any missing address (without it Pages answers
│                            every missing file with index.html)
├── serve.py                 Previews a course on this computer
├── minify.py                Builds a course's minified site and checks
│                            site-version.json; zips it, or with --deploy
│                            deploys it (and cloudflare/) with wrangler
├── cloudflare/
│   ├── functions/
│   │   ├── s/[[key]].ts     /s/<key>: a shared solution's link preview
│   │   ├── db-status.ts     /db-status: is the course database on?
│   │   └── solutions-copy.ts  /solutions-copy: the solutions, only while it
│   │                        is off
│   └── shared/              The database check, the edge cache, the course's
│                            values and the solutions copy (both filled in by
│                            minify.py --deploy)
├── seb/                     Safe Exam Browser configs, one per host, and
│                            quit.html, where leaving lockdown lands
├── LICENSE                  GNU AGPL v3 (shown on the Copyright screen)
├── vendor-src/              Sources of vendor/ builds (not deployed)
│   └── pt-answer/           Answer engine: source, build.py, tests
├── .github/workflows/       Runs tools/checks on every push (not deployed)
├── tools/                   Not deployed
│   ├── checks/              Linter, static tests, browser tests (see Checks)
│   ├── old-address/         What the old netlify.app addresses serve: redirects here
│   ├── seb/make_config.py   Writes seb/*.seb
│   ├── themes/build_themes.py  The design themes' colours; writes css/themes.css
│   │                        and the other places that need them
│   ├── courses.py           Puts a course and the shared files together
│   │                        (used by serve.py, minify.py and the tools)
│   ├── math/prebuild.mjs    Writes courses/<id>/math/ (the saved Entire Set maths)
│   ├── fonts/build_fredoka_extra.py  Writes vendor/fonts/fredoka-extra/
│   └── figures/             Generator of the figures (Python):
│       ├── svgkit.py        Tiny SVG drawing kit, theme colour names
│       ├── manual.py        The manual's own demo drawings (no original image)
│       ├── export.py        Writes a course's figures/ from its drawings/
│       └── preview.py       Before/after review page (preview/, git-ignored)
│
├── courses/                 ★ What differs between the courses
│   ├── phys161/             Impulse
│   └── phys162/             Lumen; both have the same layout:
│       ├── quizzes/
│       │   ├── quiz1.js .. quiz4.js   Problem banks: Quiz_N_Problems and
│       │   │                  Quiz_N_Retired arrays (+ optional Quiz_N_Gaps)
│       │   ├── quiz1-mistakes.js .. quiz4-mistakes.js   Common wrong answers
│       │   │                  and short notes, shown by js/problems/common-mistakes.js
│       │   ├── handouts.js  Exam handouts per quiz (QUIZ_HANDOUTS), shown by
│       │   │                  js/problems/handout.js
│       │   └── quizzes.js   QUIZZES registry + id/number helpers
│       ├── images/quiz_1..4/  Figure images referenced from problem text
│       ├── figures/         Redrawn SVG for those images, by file name
│       │                    (generated by tools/figures/export.py); inertia.js:
│       │                    the handout's drawings (empty for PHYS 162)
│       ├── drawings/        What figures/ is generated from: quizN.py with one
│       │                    function per image, inertia.py; PHYS 162 also has
│       │                    hand-drawn SVGs in handmade/. Not deployed
│       ├── animations/      Animations of some redrawn figures (hand-written;
│       │                    js/maths/figure-anim.js plays them)
│       ├── math/            Saved Entire Set maths (git-ignored)
│       ├── adaptive-model.js  Adaptive ML model (written by the training
│       │                    scripts, never by hand; see Adaptive ML)
│       ├── splashes.json    Main-menu splash text pool
│       ├── offline-laws.json  "Law of the moment" pool for offline.html
│       ├── preview.png      Open Graph / Twitter card image, 2560×1440 (tools/preview/render.mjs)
│       ├── favicon/         The course's icons
│       ├── downloads/       The course's Windows installer
│       └── course.json      Texts filled into shared files, and the course's
│                            own remote settings. Not deployed
│
├── course/                  The shared part of the site's /course/ addresses:
│                            manual.json (the user manual) and the manual's own
│                            demo figures and animations
│
├── js/                      ★ Framework code, identical across courses
│   ├── core/            What every page needs: course, updates, themes, screens
│   │   ├── course-config.js         Loads first. Both courses' keys/settings → globals
│   │   ├── site-config.js           Settings read from site-version.json: poll
│   │   │                            intervals, kill switches, sync pause
│   │   ├── db-status.js             Notices the database is off; the offline box
│   │   ├── update-check.js          CURRENT_VERSION, update banner, forced reload
│   │   ├── app-update.js            The desktop app's own updates
│   │   ├── offline-mode.js          "Go offline" download + Cache & storage tools
│   │   ├── site-visits.js           Records one visit per page load
│   │   ├── banner-manager.js        One-at-a-time queue for the bottom banners
│   │   ├── screens.js               Fades, scroll, going Home, "Leave this attempt?"
│   │   ├── screen-turns.js          One screen change at a time
│   │   ├── moved.js                 "We moved" window for visitors from an old address
│   │   ├── address.js               Keeps the address in step with the screen (#entire/3, #stats …)
│   │   ├── rd-motion.js             Shared motion: gliding pills, cards that resize
│   │   ├── scrollbars.js            Scrollbars that show only while scrolling
│   │   ├── site-footer.js           Footer at the end of the long screens
│   │   ├── themes.js                Design themes, day/night
│   │   ├── theme-colors.js          Reads live CSS variables for JS-drawn UI
│   │   ├── light-dark.js            Light or dark at start, and the switch
│   │   └── icons.js                 Icon style: emoji or drawn
│   ├── home/            The Home screen
│   │   ├── home.js                  Home: greeting, clock, the cards
│   │   ├── home-offers.js           The offer cards' shared rules: one at a time, hours apart
│   │   ├── home-rest.js             Home quiets down when nobody is around
│   │   ├── theme-offer.js           Offer card: a theme
│   │   ├── app-offer.js             Offer card: the desktop app
│   │   ├── ml-offer.js              Offer card: Adaptive ML
│   │   ├── scenario-offer.js        Offer card: a scenario
│   │   ├── scenarios.js             Saved ways to start, Home's four slots
│   │   ├── splash.js                Splash line on the landing screen
│   │   ├── demon-scene.js           Maxwell's Demon at work beside the clock
│   │   ├── set-picker.js            Set buttons, Start, the first choice on load
│   │   ├── easter.js                Pi Day / Pi Hour easter egg
│   │   └── holiday-art.js           Holiday drawings beside the clock
│   ├── exam/            Practice exam and lockdown
│   │   ├── quiz-state.js            The chosen set and mode, the draw on screen
│   │   ├── exam.js                  Practice exam: draw, cards, Check answers
│   │   ├── exam-filter.js           Its filter (topic, number, type)
│   │   ├── exam-timer.js            Its clocks and the stop at 50 minutes
│   │   ├── exam-results.js          Its Results and Review tabs
│   │   ├── exam-fullscreen.js       Full-screen button and reminder
│   │   ├── exam-setup.js            Its setup page
│   │   ├── adaptive.js              Adaptive ML: fits the student's own terms from
│   │   │                            Stats attempts, picks a Random N draw per goal
│   │   │                            and the Solve-All order, chips and reasons per
│   │   │                            checked card, forecast, Stats chance map
│   │   ├── lockdown.js              Lockdown mode: the choice, collecting attempts
│   │   ├── lockdown-session.js      Loaded only in Safe Exam Browser: saving, exit
│   │   └── calculator.js            Loaded only in Safe Exam Browser: calculator
│   ├── entire-set/      Entire set and its PDF
│   │   ├── entire-set.js            Entire set: open, leave, reset, saved progress
│   │   ├── entire-set-cards.js      Its cards: build, check, see answer
│   │   ├── entire-set-overview.js   All problems card, jump, progress box
│   │   ├── entire-setup.js          Its setup page
│   │   ├── solve-all-celebrate.js   The "all solved" animation
│   │   ├── pdf-export.js            Export PDF window, and the PDF check
│   │   └── pdf-build.js             Loaded on demand: builds that PDF
│   ├── problems/        What a problem card has in both modes
│   │   ├── answer-check.js          Answer field: grading rules, preview box
│   │   ├── card-layout.js           Problem card layouts: Inline, Tabs
│   │   ├── common-mistakes.js       Why a listed wrong answer is wrong
│   │   ├── problem-flags.js         Flag button on problem cards (C1 / C2)
│   │   └── handout.js               Exam handout button after the problem number
│   │                                + the window that shows the handout
│   ├── maths/           Formulas, figures and solution text
│   │   ├── math-cache.js            IndexedDB cache of typeset MathJax output
│   │   ├── math-render.js           renderMathIn(el) wrapper around MathJax
│   │   ├── math-speech.js           Screen-reader label of each formula
│   │   ├── figure.js                Solution-figure SVG normalize/sanitize/crop
│   │   │                            (shared with the editor)
│   │   ├── figure-style.js          Swaps problem images for their redrawn SVGs
│   │   │                            (Settings › Study › Redrawn figures)
│   │   ├── figure-anim.js           Play button + speed chip for animated figures
│   │   ├── fig-attribution.js       Tap-to-toggle (i) attribution badges on figures
│   │   └── solution-render.js       Solution text → blocks + MathJax (shared with
│   │                                the editor)
│   ├── screens/         Stats, Settings, Solution, manual and the rest
│   │   ├── stats.js                 Attempt log, chart, table, problems overview,
│   │   │                            attempt review, Forum & Site panel
│   │   ├── stats-export.js          Export to PDF / Excel / CSV / TXT
│   │   ├── stats-pdf.js             Loaded on demand: the Stats PDF
│   │   ├── settings.js              Settings schema, storage, panel, backup
│   │   ├── settings-search.js       Settings > Search tab: matching + keyword lists
│   │   ├── manual.js                User manual screen (reads course/manual.json)
│   │   ├── license.js               Copyright screen (statements + LICENSE text)
│   │   ├── changelog.js             Changelog panel + "field lines" cursor effect
│   │   ├── solutions.js             "Solution" buttons and the Solution screen
│   │   └── editor-access.js         Hidden long-press entry to /editor on the logo
│   ├── forum/           The class forum
│   │   ├── forum-core.js            Shared by all: settings, what is chosen, database link
│   │   ├── forum-live.js            Live connection, unread badge, new messages
│   │   ├── forum-avatars.js         Name colours and pictures
│   │   ├── forum-account.js         Nickname, PIN, sign-in and their windows (whole site)
│   │   ├── forum-messages.js        One message: text, maths, buttons, flagging
│   │   ├── forum-motion.js          How rows unfold, fold and change
│   │   ├── forum-gemini.js          The "thinking" row and the answer as it is written
│   │   ├── forum-equations.js       Equation window, preview of typed maths
│   │   ├── forum-mentions.js        @name suggestions and the profile window
│   │   ├── forum-feed.js            Loading, filters, search, pinned message, day lines
│   │   ├── forum-compose.js         The message box, its topic, posting bans
│   │   ├── forum-send.js            Replying, sending, editing
│   │   ├── forum-problem-buttons.js The forum button on each Entire set problem
│   │   ├── forum-screen.js          Opening, closing, the floating button. Loads last
│   │   └── push-notifications.js    Web Push subscribe/unsubscribe UI
│   ├── account/         Accounts and their sync between devices
│   │   ├── account-delete.js        Deleting an account
│   │   ├── nickname-rules.js        Which nicknames are allowed
│   │   ├── offline-account.js       Accounts made while the database is off
│   │   ├── attempts-sync.js         Attempt sync + shared "live dot" state machine
│   │   ├── solve-all-sync.js        Solve-All progress sync (union merge)
│   │   ├── settings-sync.js         Settings + theme sync across devices
│   │   └── cabinet-link.js          The personal cabinet button
│   ├── top-bar/         The top bar and the logo
│   │   ├── top-nav.js               Links and the account button
│   │   ├── top-bar-quiz-status.js   Clock + battery in the top bar (full screen)
│   │   ├── top-bar-scroll.js        Top-bar backdrop state on scroll
│   │   ├── top-bar-tips.js          Rotating one-line tips in the top bar
│   │   ├── logo-offline.js          Red cube and "Limited (DB lost)" meanwhile
│   │   ├── logo-tumble.js           Logo cube tumble when the main menu appears
│   │   ├── logo-wordmark.js         The logo's word during a practice exam
│   │   └── garland.js               New Year garland
│   └── data/            Texts
│       ├── changelog.js             Changelog entries (platform history)
│       └── tips.js                  Rotating top-bar tip strings
│
├── editor/                  Solutions editor, served at /editor/
│   ├── index.html           Editor page (key gate + app)
│   ├── editor.js            Editor logic
│   ├── editor.css           Editor styles
│   ├── svg-figure.js        SVG-mode figures: layers, colours, build, panel edits
│   ├── highlight.js         Syntax colours for the TikZ, SVG and solution boxes
│   ├── manual.js            Editor manual screen (📖, reads editor/manual.json)
│   ├── manual.json          Editor manual content (sections/subsections)
│   ├── store.js             Talks to the solutions-admin Edge Function
│   ├── store-mock.js        Drop-in localStorage stand-in for store.js
│   ├── share-card.js/.css   The link-preview picture of a solution
│   └── share-card.html      Test view of that picture (?key=q3_P148i)
│
├── css/
│   ├── style.css            What the site and the editor share: base, figures,
│   │                        logo, scrollbars (the old values; base.css wins)
│   ├── base.css             The look every screen shares: colours, fonts, buttons,
│   │                        top bar; the Impulse theme. Not loaded by the editor
│   ├── home.css             Home
│   ├── setup.css            Practice exam and Entire set setup, scenario editor
│   ├── exam.css             Problem cards (Entire set's too), filter, results
│   ├── entire-set.css       Entire set, opened
│   ├── changelog.css        Changelog page
│   ├── windows.css          Pop-ups, update banners, database-offline box
│   ├── themes.css           The other design themes (generated by
│   │                        tools/themes/build_themes.py)
│   ├── answer-check.css     Answer field + preview (own file: style.css is
│   │                        served cache-first by sw.js, this one fresh)
│   ├── stats.css            Stats screen (+ shared modal styles)
│   ├── forum.css            Forum screen, Getting Started FAQ
│   ├── manual.css           Manual screen
│   ├── license.css          Copyright screen
│   ├── settings.css         Settings screen + Display hide classes
│   ├── figure.css           Solution figures (shared with the editor)
│   ├── solutions.css        "Solution" button + Solution screen
│   ├── card-layouts.css     Looks of the Inline and Tabs card layouts
│   ├── lockdown.css         Lockdown screens
│   ├── lockdown-session.css Loaded only in SEB: hides the rest of the site
│   ├── calculator.css       Loaded only in SEB: calculator
│   ├── problem-flags.css    Flag button on problem cards + its C1/C2 window
│   └── handout.css          Exam handout button + its window
│
├── images/                  Framework images (not course-specific)
│   ├── gemini-logo.svg      Gemini bot avatar in the forum
│   └── offline/{dark,light}.webp  offline.html illustration
│
├── favicon/                 site.webmanifest (the icons are in courses/)
│
├── vendor/                  Vendored third-party code (no CDN needed)
│   ├── mathjax/             MathJax bundle + STIX Two woff fonts
│   ├── tikzjax/             TikZJax (TeX in WebAssembly), TeX fonts, .sty
│   ├── dompurify/           DOMPurify
│   ├── pt-answer/           Answer engine (built from vendor-src/pt-answer)
│   ├── jspdf/               jsPDF, svg2pdf, jspdf-autotable
│   ├── sheetjs/             SheetJS (xlsx)
│   └── fonts/               IBM Plex embedded for PDF export, STIX Two Text,
│                            Kanit, and the letters Fredoka lacks (ğ ū ş İ)
│
└── superbase/               [sic] Supabase backend for ONE project
    ├── migrations/          000–012, run in order on a fresh project
    ├── edge-functions/      Deno/TypeScript Edge Functions (_shared/: code several of them import)
    ├── database.sql         Old context-only schema dump (reference only)
    └── schema-phys162.png   Reference screenshot of the phys162 schema
```

---

## The multi-course architecture

One repository, two sites. Each course is its own Cloudflare Pages project and
its own Supabase project; a student's account, progress and forum messages
exist only on one of them.

### `courses/<id>/`: one folder per course

Pages don't know about this folder: they ask for `course/quizzes/quiz1.js` or
`favicon/favicon.ico` as any site would. `tools/courses.py` decides which file
that is, and both the preview (`serve.py`) and the build (`minify.py`) use it,
so what you see locally is what gets deployed:

| Address on the site | File in the repository |
|---|---|
| `/favicon/…`, `/downloads/…` | `courses/<id>/favicon/…`, `courses/<id>/downloads/…` |
| `/course/…` | `courses/<id>/…` |
| anything else | the same path |

When the course has no such file, the shared one at the same path is used
(that is how both get `course/manual.json`). Wherever this README, the code or
a problem's text says `course/…`, it means the address; the file is in the
course's folder. `drawings/` and `course.json` are never served or deployed.

### Courses in the shared files

A shared file that needs the course's name or address has a placeholder, such
as `{{site.appName}}` or `{{site.siteUrl}}`. The preview and the build fill it
in; an unknown one stops them. The values come from `js/core/course-config.js`
(`course`, `appName`, `siteUrl`, `siteHost`, `githubRepo`, `ogDescription`) and
from `"text"` in `courses/<id>/course.json` (the manual's and privacy page's
wording). A one-course sentence doesn't need new code: add a name to `"text"`
in both `course.json` files and use it as a placeholder.

Don't write `if (course is PHYS 162)` in shared code. Add a setting to
`js/core/course-config.js` for both courses and read that, so the difference stays
in one place.

### `js/core/course-config.js` — the live switch

The only script that knows about more than one course, and the only place where
per-course keys live:

```js
const COURSES = {
  phys162: {
    storagePrefix: 'phys162',
    supabase: { url: '...', publishableKey: '...' },
    pushVapidPublicKey: '...',
    quizSettings: { size: 6, cumulativePrevCount: 3 },
    pinnedMessageId: 1,
    changelogScope: 2,
    display: { courseCode: 'PHYS162', ogDescription: '...', twitterDescription: '...', siteUrl: '...' },
  },
  phys161: {
    storagePrefix: 'phys161',
    supabase: { url: '...', publishableKey: '...' },
    pushVapidPublicKey: '...',
    quizSettings: { size: 7, cumulativePrevCount: 3 },
    pinnedMessageId: 2,
    changelogScope: 1,
    display: { courseCode: 'PHYS161', ogDescription: '...', twitterDescription: '...', siteUrl: '...' },
  },
};
```

The active course is read from `<head data-course="…">` in `index.html`,
`offline.html` **and** `editor/index.html`, which the preview and the build fill
in. An unknown value logs an error and falls back to `phys162`. The file exposes
these globals, which every other file reads instead of hardcoding values:

| Global | Used for |
|---|---|
| `ACTIVE_COURSE` | The resolved `data-course` key. |
| `STORAGE_PREFIX` | Every course-scoped localStorage key and BroadcastChannel name (see [Client-side storage reference](#client-side-storage-reference)). |
| `SUPABASE_URL` / `SUPABASE_PUBLISHABLE_KEY` | Every Supabase call: forum, sync, push, solutions, visits. A blank value logs a warning and those features quietly disable themselves. |
| `PUSH_VAPID_PUBLIC_KEY` | Web Push subscription. Each Supabase project has its own VAPID keypair. |
| `QUIZ_SIZE` | How many problems a "Random N" draw contains. Also drives the "🎯 Random N" landing label and stats empty-state text. |
| `QUIZ_CUMULATIVE_PREV_COUNT` | In cumulative mode, how many of the `QUIZ_SIZE` problems come from earlier quizzes; the rest come from the selected quiz. Must be `<= QUIZ_SIZE` (an error is logged otherwise). |
| `FORUM_PINNED_MESSAGE_ID` | The `forum_messages` row shown pinned at the top of the forum. No default exists; an error is logged when it is missing and the banner stays hidden. |
| `COURSE_CHANGELOG_SCOPE` | Filters changelog entries (see below). When missing, every entry is shown unfiltered and an error is logged. |
| `COURSE_CODE` / `COURSE_CODE_DISPLAY` / `APP_NAME` | `"PHYS161"`, `"PHYS 161"`, `"Impulse"` (`"Lumen"` on PHYS162, from `display.appName`). The course code sets the four eyebrow labels. `APP_NAME` sets the tab titles (`Impulse`, `Impulse \| Offline`, `Impulse \| Editorial`) and, in-browser only, the OG/Twitter titles (`Impulse Practice App`); link-preview crawlers read the same text from the page itself (see [What is filled in per course](#what-is-filled-in-per-course)). |
| `CUBE_TOP` / `CUBE_SIDE` | The logo cube's top and coloured side, from `display.cubeTop` / `cubeSide` (PHYS 161: red top, blue side; PHYS 162: blue top, red side). They drive the tumble, the solve-all celebration, the name's letter tints and the PDF cube; the icons and `preview.png` are files of each course and carry the same colours. |

A course without `quizSettings` falls back to phys162's values (6, 3). The file
must load before anything that reads `STORAGE_PREFIX`, so it is the first
external `<script>` in `index.html`.

### Per-course changelog filtering

Every entry in `js/data/changelog.js` has the shape
`{ version: "X.Y.Z", note: "...", scope: N }`, newest first. `scope: 0` is
shown for every course; any other value must equal a course's
`changelogScope` (currently `phys162: 2`, `phys161: 1`). `renderChangelog()` in
`js/screens/changelog.js` filters at render time; the array itself is never modified.

- When consecutive entries are hidden between two visible ones, a dashed
  "⋯ N updates for another course ⋯" pill (`.changelog-gap`) is shown in their
  place. Hovering swaps its label to "⋯ tap to reveal anyway ⋯"; clicking
  reveals only that run of entries, in place. A gap is never shown at the top
  or bottom of the list.
- Indentation (major → level 0, minor → level 1, patch → level 2) is computed
  from the full, unfiltered array, so hidden entries never shift the levels of
  visible ones.
- The version badge on the changelog button shows the latest *visible*
  entry's version.

### The two courses

| Set | Impulse (PHYS 161) | Lumen (PHYS 162) |
|---|---|---|
| 1 | Kinematics & Dynamics, 150 problems | Electricity & Fields, 84 problems |
| 2 | Energy, Momentum & Rotation, 150 problems | Circuits & Magnetism, 100 problems |
| 3 | Gravity and Waves, 145 problems | Electromagnetism, 100 problems |
| 4 | Heat and Thermodynamics, 150 problems | Light & Optics, 89 problems |

What is particular to **Lumen**:

- **Source of the problems.** Every set follows the official exam, problem
  for problem: P*n* on the site is P*n* in the exam, with the same numbers
  and answers. Set 1 is the exam's own wording; Sets 2-4 keep the formatted
  text of the earlier PHYS 162 site wherever it already matched the exam,
  and use the exam's wording where it did not. Answers are stated in the
  exam's units (nC, nF, ...). Exam 1's P19 integral is written into the
  problem as a formula; two answer-key notes (Exam 1 P23, Exam 3 P63) are
  left out.
- **Figures.** Most redraws are hand-drawn SVGs from the earlier site, in
  `courses/phys162/drawings/handmade/`; the rest are drawn in `quiz1.py` and
  `quiz3.py` next to it. See [Redrawn problem figures](#redrawn-problem-figures).
- **Empty so far:** common-mistake notes, figure animations and exam handouts
  (there were none).
- **Random quiz size:** 6 problems (7 on Impulse).

---

## Problem banks

### Problem object format

Each `course/quizzes/quizN.js` declares two arrays, plus an optional list of
skipped numbers (see [retiring problems](#problem-ids-numbers-and-retiring-problems)):

```js
const Quiz_3_Problems = [
  { id:"P5i", topic:"Gravitational force and field", answer:3.1761e-11, units:["N"],
    text:"Figure shows five equal masses ... <div class=\"fig-img-wrap\"><img src=\"course/images/quiz_3/unnamed.webp\" alt=\"figure\" width=\"300px\"></div>" },
  // ...
];
const Quiz_3_Retired = [];
const Quiz_3_Gaps = [87, 105, 106, 122, 125];   // optional
```

| Field | Meaning |
|---|---|
| `id` | Permanent key, unique within its quiz, never reused (see below). |
| `topic` | Topic label shown on the card and used by the topic filter. |
| `answer` | Numeric answer, expressed in `units[0]`. |
| `units` | Accepted units. `units[0]` is the unit the answer is written in and the reference for SI-prefix conversion. `[]` or `[""]` means dimensionless. |
| `text` | Trusted HTML with inline `$...$` / display `$$...$$` LaTeX. Figures are `<img>` tags inside `<div class="fig-img-wrap">`, pointing into `course/images/quiz_N/`; images found here are also picked up automatically by the offline-mode download. The `<img>` stays in the data even where a redrawn SVG exists: the swap happens on screen (see [Redrawn problem figures](#redrawn-problem-figures)). |

### The quiz registry

`course/quizzes/quizzes.js` defines `QUIZZES`, one entry per quiz slot:

```js
{ name: "Gravity and Waves", problems: Quiz_3_Problems, retired: Quiz_3_Retired, gaps: Quiz_3_Gaps, enabled: true }
```

`enabled: false` hides a slot from the landing screen. The file also builds a
lookup index once at load and exposes the helpers every other file uses to turn
a stored `(quizNum, id)` into something visible:

| Helper | Returns |
|---|---|
| `problemNumber(quizNum, id)` | Displayed number of an active problem (1-based position, skipping gap numbers), or `null`. |
| `getQuizProblem(quizNum, id)` | The problem object, active or retired, or `null`. Used wherever a stored id must be shown again. |
| `isProblemRetired(quizNum, id)` | `true` for any id that is not currently served. |
| `problemLabel(quizNum, id)` | `"P12"` for an active problem, `"DEL"` otherwise. |

A load-time check logs a console error for a problem without a string id, and
for an id that appears more than once within a quiz (across `problems` and
`retired`).

### Problem ids, numbers and retiring problems

The **id is the permanent key** under which all history is stored: attempts
(`quiz_attempts`), Solve-All progress, forum threads (`problem_key` =
`q<N>_<id>`), worked solutions (`problem_solutions.problem_key`, same format)
and the math cache. It is never shown to students and never has to match the
problem's position.

What students **see** is the problem's current 1-based position in its quiz's
`problems` array (`P12`), skipping any numbers listed in `Quiz_N_Gaps`.
Problems can therefore be reordered or inserted anywhere without any history
moving with the numbers. The number filter in quiz mode also works on displayed
numbers, not ids. Code that shows a number goes through `problemNumber()` /
`problemLabel()` rather than computing `index + 1`; the editor, which does not
load `quizzes.js`, repeats the same gap-skipping loop in `loadAllProblems()`.

- **New problem:** the next unused id is assigned (an id is never reused), and
  the object is placed at the position where it should be shown.
- **Retiring a problem:** its object is *moved*, unchanged, from
  `Quiz_N_Problems` to `Quiz_N_Retired` in the same file. It is no longer
  served in Random N or Solve-All and disappears from Solve-All progress, but
  it still opens from attempt review, stats, forum threads and the Solution
  screen, labelled **`DEL`**. Stats keep counting its attempts. Moving it back
  restores its attempt history and forum threads; its Solve-All progress is
  not restored, because Solve-All pushes overwrite the server row with only the
  problems currently served.
- **Retiring without renumbering:** retiring a problem normally shifts every
  later problem down by one. To keep the later numbers, the retired problem's
  number (as shown before retiring) is also added to `Quiz_N_Gaps`; numbering
  then skips it, leaving a hole. For example, Set 3 retired P87, P105, P106,
  P122 and P125 with `Quiz_3_Gaps = [87, 105, 106, 122, 125]`, so it serves 145
  problems numbered up to P150 and runs …P121, P123, P124, P126… Gap numbers
  are final displayed numbers, so several gaps are all listed in the original
  numbering. Moving a problem back to its old place means removing its number
  from the gaps too.
- **Substantial change** (new numbers, different question): the old problem is
  retired and the new one is added under a fresh id. Keeping the id would
  carry the old solved status — and the old worked solution — over to what is
  effectively a different problem. For small edits, the editor and the
  Solution screen detect the change through `problem_hash` and flag the
  solution as possibly stale.
- **Deleting** a problem object outright is avoided whenever anyone may have
  attempted it (its attempts would show "original text no longer available").

### Adding a quiz

Up to four quiz slots exist. Enabling a prepared slot requires: the bank in
`course/quizzes/quizN.js`, its `<script>` tag in `index.html` (before
`quizzes.js`), and `enabled: true` plus a `name` in `QUIZZES`.

Quiz numbers 1–4 are assumed in several places, all of which need extending
for a fifth quiz: the `<script>` tags in `index.html` (the bank in tier 1,
`course/figures/quizN.js` in the tier-2 loader list), the forum filter chips
(`data-filter="q1".."q4"` in `html/screens/forum.html`), the stored-attempt validator in
`js/screens/stats.js` (`[1,2,3,4]`), the `--q1..--q4` series colors in `css/stats.css`,
`OFFLINE_CORE_FILES` in `js/core/offline-mode.js` (bank and figures),
`loadAllProblems()` in `editor/editor.js` (`[1, 2, 3, 4]`), and `QUIZZES` in
`tools/figures/export.py` (with a new `courses/<id>/drawings/quizN.py`). Animations
are optional: a quiz gets a `course/animations/quizN.js` (in the tier-2 list
and `OFFLINE_CORE_FILES`) only once one of its figures has one.

---

## Answer checking

Students type the whole answer in **one field**, number then unit
(`9.81 m/s^2`), as in Moodle. While the field has focus, a box under it shows
the answer as read (TeX through MathJax, the unit as a fraction) or what is
wrong with it. The student-facing rules are the "Entering answers & scoring"
manual page (`quizzes-scoring` in `course/manual.json`), which the ⓘ inside
every answer field opens (`answerInputHtml` in `js/problems/answer-check.js`).

In use since October 17, 2026 (version 12.4.0); before that the site had
two boxes, value and unit, checked by its own parser.

**Two layers.**

- `vendor/pt-answer/pt-answer.min.js` (global `PTAnswer`, ~40 KB, ~14 KB
  gzipped): reading numbers and units, unit conversion, the preview TeX. It is
  adapted from [pt-nu-phys161](https://github.com/omgaXD/pt-nu-phys161)
  (MIT, © 2026 omga), with its mathjs dependency replaced by a small parser of
  ours and its unit table replaced by the course's. Source, build script and
  tests are in `vendor-src/pt-answer/` (see its README); rebuild with
  `python vendor-src/pt-answer/build.py`.
- `js/problems/answer-check.js`: the course's rules on top of it, used by every quiz
  view and the review screen: `gradeAnswer(text, p)`, `splitAnswer` /
  `joinAnswer`, `answerFeedbackHtml`, `answerInputHtml` and
  `attachAnswerPreview(input)` (one preview box on `<body>`, since the cards
  clip their overflow).

**Numbers** (Moodle's "numeric" type): `3.14`, `-0.5`, `.5`, `1.6e-19`,
`2.998E8`, `5*10^3`, `10^-4`, `10^(-4)`, and arithmetic with
`+ - * / ^`, brackets and `pi` (`3/4`, `2*pi`, `(1+2)/3`). Numbers side by side
multiply (`1.5 10^3`), at the same level as `*` and `/`, so `x/2pi` is
`(x/2)*pi`. `e` is not a constant. No functions (`sqrt(2)`), no comma decimals
(`3,14`), no `x` for times. Typographic `×`, `·`, `−`, `π` and superscripts
(`10⁻³`) are read as their ASCII forms.

**Tolerance**: `|value − answer| < 1% · |answer|`, after unit conversion, as
the plugin's `_relerr < 0.01`: exactly 1% off is wrong. Purely relative, so
tiny answers (10⁻²⁶ kg) are checked as strictly as large ones; an answer of 0
accepts only 0.

**Units** (Moodle grammar):

- a space multiplies (`N m`), one `/` divides (`N/C`, `kg m/s^2`),
  everything after `/` divides (`J/kg K` = `J/(kg K)`), and the part after
  `/` may be in brackets
- a second `/` divides again: `m/s/s` is read as `m/s^2`, `kg/m/s` as
  `kg/(m s)` (Moodle refuses this)
- `^` raises: `m^2`, `s^-1`, `s^(-1)`, and `m^(2)` is read as `m^2` (Moodle
  refuses that one); `s^+2` and `m^1.5` are invalid; superscripts work
  (`m²`, `s⁻¹`)
- each unit name at most once: `m m` is invalid (write `m^2`)
- `*`, `·`, `×` between units are invalid
- units are case-sensitive; `%` is a unit of its own
- `none` and `(none)` written alone mean no unit, either way round; `rad` is a
  unit like any other, so a bare number on a `rad` answer loses 0.1, as on NU
  Moodle

**Conversion** (the unit table in
`vendor-src/pt-answer/src/core/units/table.ts`):

- SI units take every SI prefix (`Y … y`, with `u`, `mc`, `mk` for micro):
  `m s g A K mol N J W Pa Hz C V Ohm/ohm/Ω F T Wb H`. They convert through
  their SI dimensions, so any equivalent spelling is accepted: `J` = `N m` =
  `kg m^2/s^2`, `V/m` = `N/C`, `Wb` = `V s` = `T m^2`, `Hz` = `s^-1`.
- `eV` converts to `J` with the plugin's factor, 1 J = 6.24150947e18 eV.
- Other units convert only within themselves, by their prefixes: `mL` = 0.001
  `L`, but `km/h` is not `m/s`, `L` is not `m^3`, `min` is not `s`.
- Names the table doesn't know (`hectares`, `in`) match only themselves.

`p.answer` is in `units[0]`; a student's unit is converted to the first
accepted unit it matches (`units[0]` first), so `326.9` with `units:["nm"]`
matches `326.9 nm` and `0.3269 um`. A number with no unit is not scaled.

**Splitting** the field into number and unit: the leftmost split whose unit
is known and whose number is valid, else any syntactically valid unit; a
whole answer that is a number on its own is not split at an unknown "unit"
(`2pi` is 2π); a valid number followed by an invalid unit splits there
(`0.5 m m`), so it is reported as a unit mistake.

**Scoring** per problem: value ✓ + unit ✓ = **1**; value ✓ + unit wrong,
missing or invalid = **0.9**; value ✗ = **0**. With a wrong unit the number is
taken as typed, not converted. Text the plugin's parser can't read at all
(`5 m/`, `5 m.`, `5 m/(s`) scores 0 even with the right number. No space is
needed before the unit (`125m/s^2`).

**The real plugin is the reference.** `vendor-src/pt-answer/test/moodle-marks.json`
holds marks from the unmodified qtype_formulas v6.4.0, which NU runs in 6.3 or
newer; the penalty of 0.1 is confirmed by marked attempts on NU Moodle. The
site differs from it on purpose in these ways, each listed in that file:
every SI equivalent is accepted whether or not the question lists it; `m^(2)`
and `m/s/s` are read; typographic symbols are read; a unit on a problem with
none costs 0.1 (Moodle gives 0); every SI unit takes every prefix; `Ohm`, `ohm`
and `Ω` are one unit.

**Storage is unchanged**: attempts keep `entered_value` / `entered_unit` and
Solve-All progress keeps `{ans, unit}`, split from the field with
`splitAnswer` and shown again with `joinAnswer`. The review screen shows the
points stored at the time, so changing these rules never rescores old
attempts.

**Two deploy details.**

- The field has `maxlength="200"`: `sync-quiz-attempts` refuses a whole
  batch of attempts if any `entered_value` or `entered_unit` is longer, and
  the split pieces can't be longer than what was typed.
- The field's and the preview's styles are in `css/answer-check.css`, not
  `css/style.css`: `sw.js` serves `style.css` cache-first, so a change there
  reaches a returning visitor one load late; `answer-check.css` is not
  precached, always comes fresh, and is loaded after `style.css`, so it also
  wins over an older cached copy.

---

## Front-end subsystems

### Page load order

`index.html` loads in tiers:

1. **Inline head scripts.** `history.scrollRestoration = 'manual'` (a reload
   always starts at the top); an anti-flicker script that reads the saved
   Display settings from `localStorage.flux_settings` and adds `settings-hide-*`
   classes to `<html>` before `<body>` exists; the MathJax config, which also
   creates `window.MathJaxReady` (a promise resolved once MathJax has started,
   so early callers can await it instead of racing it).
2. **All stylesheets** load as normal blocking `<link>`s. They are not
   deferred: the hidden screens and modals are only hidden by those files, so
   deferring them caused a flash of unstyled markup.
3. **Tier 1 scripts** (plain tags, in order): `course-config.js`, `lockdown.js`
   (which adds the session files inside Safe Exam Browser),
   `site-config.js`, `db-status.js` → `banner-manager.js`, `theme-colors.js`, `themes.js`, `splash.js`,
   `easter.js` → `course/quizzes/quiz1..4.js`, `quiz1..4-mistakes.js`,
   `handouts.js` → `data/changelog.js`,
   `data/tips.js` → `quizzes.js` → `vendor/pt-answer`, `answer-check.js` →
   `stats.js`, `stats-export.js`,
   `attempts-sync.js`, `solve-all-sync.js` → `math-cache.js`,
   `math-render.js` → DOMPurify, `figure.js`, `solution-render.js`,
   `solutions.js`, `problem-flags.js`, `handout.js`, `editor-access.js` →
   `quiz-state.js`, `exam-filter.js`, `exam-timer.js`, `exam.js`,
   `exam-results.js`, `entire-set.js`, `entire-set-cards.js`,
   `entire-set-overview.js`, `light-dark.js`, `screens.js`, `set-picker.js`,
   `update-check.js`, `exam-fullscreen.js` → `logo-tumble.js`.
   `set-picker.js` shows the first set as it loads (not on
   `DOMContentLoaded`), since everything it needs is already
   parsed by then.
4. **Tier 2** is loaded by a small sequential loader that only starts after
   tier 1 has finished, so its bytes never compete with the landing screen:
   `fig-attribution.js`, `course/figures/quiz1..4.js`, `manual.js`, `inertia.js`,
   `course/animations/quiz1.js` .. `quiz4.js`, `manual.js`, `figure-anim.js`,
   `figure-style.js`,
   `top-bar-scroll.js`, `top-bar-tips.js`, `top-bar-quiz-status.js`,
   `changelog.js`, `manual.js`, `license.js`,
   `settings.js`, `settings-search.js`, `offline-mode.js`, the Supabase JS client (jsDelivr CDN),
   `site-visits.js`, the `forum-*.js` files, `push-notifications.js`. When the last one
   has loaded, the loader sets `window.tier2Loaded` and fires `tier2-loaded`
   (`logo-tumble.js` waits for it). Problems are first
   shown with their original images; `figure-style.js` swaps in the redrawn
   SVGs once it arrives.
5. `sw.js` is registered on `load`.

Because `settings.js` arrives late, code that needs a setting earlier reads
the raw `flux_settings` value itself (`_readStudySettingRaw` in
`quiz-state.js`, `redrawnFiguresOn` in `figure-style.js`, the inline
anti-flicker script). Calls into tier-2 code are guarded with
`typeof fn === 'function'`. `site-config.js` is the opposite case: it loads
right after `course-config.js` so that every polling script in tier 1 can
read its intervals.

### Quiz engine

Every quiz screen is driven by the files from `js/exam/quiz-state.js` to
`js/exam/exam-fullscreen.js` (one `js/quiz-engine.js` until December 2026). They
share their variables, as all scripts of the page do; `quiz-state.js` has the
common ones.

**Landing screen.** Quiz buttons are rendered from `QUIZZES`
(`renderQuizButtons`) and labelled "Set #N". A mode switch selects
**🎯 Random N** or **⚡ Entire Set** (internally "solve-all"); for set 2 and
later, a second switch selects **📝 Single Set** or **📚 Sets 1–N**
(internally "cumulative"; the label follows the selected set). Settings can
pre-select the latest set and the cumulative switch.

**Random N** (`newQuiz`, `render`, `checkAll`). `QUIZ_SIZE` problems are drawn
from the selected quiz. In cumulative mode, `QUIZ_CUMULATIVE_PREV_COUNT` come
from all earlier quizzes and the remainder from the selected one. "Check
answers" scores everything at once, shows the result panel with a score-box
row (a P⇄Q toggle switches cumulative rows between problem and quiz labels), a
"Last attempts" mini-panel, per-problem forum buttons and, where published,
"📘 Solution" buttons. Each attempt is recorded by `stats.js`.

- **Problem Pool Filter**, per quiz, with modes saved per quiz in
  localStorage: *none*, *topic* (checkboxes), *number* (ranges such as
  `3, 5-6, 15-19`, include or exclude; numbers are the displayed ones, so a gap number matches nothing),
  *type* (attempt status: not attempted / wrong / almost correct / correct,
  following the Last/Best switch of the Stats problems overview), and
  *Adaptive ML* in single-set Random N when the course's model is ready
  ([Adaptive ML](#adaptive-ml)). An empty filtered pool falls back to the
  whole quiz. The filter sits in a collapsible bar under the header
  (open or closed is remembered, `<prefix>_filter_open`); a changed filter is
  only used after **Apply filter** (the tab and the button pulse until then),
  which folds the bar and draws a new attempt. An info box first in the
  problem list says what the active filter or goal does to the draw; it folds
  open and shut, and snaps to its final state while the exam screen opens.
  The "↺ Reset" button uses a tap-twice confirmation with a countdown ring
  instead of `confirm()`.
- **Live timer** (`#liveQuizTimer`): a floating mm:ss clock while an attempt
  runs. `isQuizTimerActive()` and the `quiztimer:activechange` window event
  report whether an attempt is running, independently of whether the clock is
  shown.
- **Full screen** for Random N (on by default) is entered when an attempt
  starts and left when the score is revealed. A 10-second reminder banner
  ("Settings → Study") is shown once per full-screen session and pauses while
  a higher-priority banner is up.
- **Auto-stop** (optional): the attempt is submitted after 50 minutes.

**Entire Set** (`startSolveAll`, `buildSolveAllCards`,
`checkSingleProblem`, `revealAnswer`). Every problem of the quiz (or of all
quizzes up to it, in cumulative mode) is shown, ordered or shuffled (an order
picker page appears unless the order is locked in Settings, and starts on In
order every time). Each card is
checked on its own. "See correct answer" shows the answer under the field and
marks the card *revealed* (counted as ✗) without locking it: the field and
"↺ Retry" stay usable, a correct answer then counts as ✓, and the button
turns into "Hide correct answer". A set always opens with these answers
hidden, also ones seen before; hiding is per page, not saved. Only a
correct answer locks a card; `lockedIds` from older builds that locked
revealed cards are ignored unless the status is `correct`. A wrong try after
revealing keeps the card *revealed*, since that status outranks wrong in the
merge. Cards are built in batches with a full-screen "Rendering
equations…" transition, using the math cache. Progress (status per problem,
locked cards, typed answers) is saved per quiz and mode, and synced across
devices once a nickname is claimed. The floating **sticky score** shows solved
/ correct / partial / wrong counts and a sync dot, plus a filter + flag button
while any problem of the set is [flagged](#problem-flags): it toggles
`flags-only` on `#solveAllContainer` (unflagged cards hidden by CSS, the
current card kept in place), turns itself off when the last flag is removed,
and resets when Entire Set closes. "🗑 Reset Progress" clears
the session (locally and on the server). Above the first card, **All problems**
(`syncSolveAllOverview`) shows every problem by number, coloured by this
progress (a revealed answer counts as wrong), whatever order the cards are in;
a tap goes to the problem (`goToSolveAllCard`). Once it has scrolled away, the
sticky score has a button that opens the same grid in a window
(`openSolveAllGrid`); next to the flag button, both show only their icons. Broken typesetting is fixed from
Settings › Sync & Storage › *Reset prerendered LaTeX equations*.

### Adaptive ML

`js/exam/adaptive.js` and `course/adaptive-model.js`. A statistical model (no
text AI) trained on the course's past Random N attempts predicts each
student's chance of getting each problem right, and uses it to pick
problems for a goal.

**Model (P4).** Penalized logistic regression: `logit P = intercept +
problem easiness + the student's skill (overall, in the set, in the topic) +
9 learning weights × the student's history` (right / wrong earlier in the
topic and set, last attempt's accuracy, solved / missed this very problem
before). The model file holds the intercept, every problem's easiness, the
9 weights and the 3 penalties, plus per problem its topic, first-time solve
share and template family. No student data. The browser refits only the
student's own terms from their Stats attempts (Newton steps), which gives
the same predictions as the full fit. Attempts that were not a real try
(nothing right, and under 20 s per answered problem or one value typed into
4+ problems; `adaptiveIsJunkAttempt`) are left out on both sides.

**Where it shows.** A filter mode in single-set Random N with six goals
(Weak spots, Exam ready, Fix mistakes, New problems, Warm up, Challenge),
each draw summed up in the info box ("Picked for you: 5 fair stretch | 2
likely"); a chip per card after checking (how likely it was; tap for the
reason); a score forecast on the result screen; the Adaptive ML order in
Entire Set; and the Stats card ([Stats](#stats)).

**Visibility bar.** Nothing of it shows unless the course's model passes
`_adaptiveModelReady`: trained on this course's own answers (no `prior`),
at least `ADAPTIVE_MIN_ANSWERS` (5,000) answers from `ADAPTIVE_MIN_STUDENTS`
(100) students, and a held-out AUC of at least `ADAPTIVE_MIN_AUC` (0.68;
a random middle attempt per student and set, later attempts hidden from
training). Below the bar the model file still ships; the mode appears by
itself with the first deploy of a retrained model that passes. As of
15.0.0: PHYS 161 35,707 answers, 461 students, AUC 0.721 (shown); PHYS 162
no single-set answers yet (hidden, a placeholder model with borrowed
weights). Retrained on 28 November 2026, after the last exam: PHYS 161
35,744 answers, 462 students, AUC 0.722.

**Retraining** (scripts kept outside the repo, with the data): export
`public.quiz_attempts` read-only, build the answer table
(`SP_ALL_FILE=<export> build_table.py <repo> <table>`), then
`SP_ANSWERS=<table> export_model.py <repo>` writes `course/adaptive-model.js`
(a path from before the two courses shared a repository: move the file to
`courses/<id>/`)
(or `export_empty.py` for a course without enough data). Then bump the
version and deploy as usual.

### Problem flags

`js/problems/problem-flags.js` adds a flag button at the top right of every problem
card's header (Random N, Entire Set, Stats attempt review), after the topic.
The first tap sets C2 (`--accent2`, `PROBLEM_FLAG_DEFAULT`) and opens a small
window offering C1 (`--accent`); ignoring it keeps C2. Tapping a flagged
problem removes the flag. Flags are per problem, not per card, stored as
`{ "q1_P55": 1 | 2 }` under `<p>-problem-flags`, and every card of the same
problem (other tabs too) follows. They sync across devices with the settings
(see [Cross-device sync](#cross-device-sync)): one code per set, `flags.q1` …,
holding `{ P7: 2, … }`, so only while *Sync settings on this device* is on.
Per set rather than per problem keeps the server well under its 200 codes;
two devices changing the same set before either syncs keep the newer one.

### Exam handouts

Material students were given in the exam, shown on the site the same way.
PHYS 161's Set 2 has one: the table of moments of inertia (eight bodies, each
with its drawing, name and formula). PHYS 162 has none.

- **Data** (`course/quizzes/handouts.js`): `QUIZ_HANDOUTS`, keyed by quiz
  number, holds `title`, a one-line `note`, the original `image`, the
  `figures` set holding the drawings and the `items` in reading order
  (`fig` name in that set, `name`, LaTeX `formula`). A new handout is a new
  entry here plus its drawings; no code changes.
- **Button** (`js/problems/handout.js`, `handoutButtonHtml`): *Table*, styled like
  the Solution button, sits right after the number in the card header of
  every problem of that quiz, in Random N (in a mixed quiz too), Entire Set
  and the Stats attempt review. It is outside `.card-check-row`, so the
  Random quiz lock before *Check answers* doesn't touch it, and lockdown
  keeps it: the handout was allowed in the exam. On narrow phones only the
  icon (a ball with an arrow going round it) shows. `css/handout.css` gives
  it the header's free space, so the topic and the flag stay on the right.
- **Window**: one shared dialog, made on first open and rebuilt only when
  Settings › Study › Redrawn figures has changed since. On, it shows a grid
  of the drawings (`redrawnFigure`, from `js/maths/figure-style.js`) with MathJax
  formulas; off, the original image. It fades like `.modal-backdrop` and
  closes with ✕, Esc or a click outside, giving focus back to the button.
- **Drawings**: `courses/phys161/drawings/inertia.py`, exported by `export.py` to
  `course/figures/inertia.js` (`REDRAWN_FIGURES['inertia']`, by name). They
  are not inside `.fig-img-wrap`, so the figure-swap observer leaves them
  alone.

**Screen handling.** `goToMainMenu`, `captureScreenScroll` /
`restoreScreenScroll` and the fade helpers move between screens and restore
scroll positions.

**Changing screens.** Every screen is a section of one page: opening one fades
the current screen out (280 ms), then swaps them. `js/core/screen-turns.js` lets one
change run at a time: a tap during it waits, and only the latest tap is kept.
A new screen's opener starts with `if (screenTurn('key', again)) return;` and
its id goes into `SCREENS` there. Stats, and the Forum over the Manual or
Settings, open from the main menu, so the way there passes through it:
`screensPassing` keeps the menu unseen meanwhile and `screensArrive` opens the
next screen without a second fade.

### Stats

`js/screens/stats.js` records **Random N attempts only** (Solve-All is tracked
separately as progress). Attempts are stored under `STORAGE_PREFIX + '_stats_v2'`,
keyed by a content hash, each carrying the quiz, mode (`single`/`cumulative`),
date, duration, score and a per-problem `answers` array. Once a nickname is
claimed, localStorage is a cache/queue and the server is the source of truth.

A changed Set or Mode filter resizes the cards smoothly (`rdResize`,
`js/core/rd-motion.js`).

The Stats screen contains:

- **Forum & Site panel**: avatar (a random pixel game character for a visitor without an account), nickname, join date and a ⚙ menu (Getting
  started / Change nickname / Your PIN / Exit); "my messages" and "my quizzes
  taken"; three tally dials (forum participants, total visits, total quizzes
  taken by everyone). Values come from one RPC, `get_stats_panel` (before
  migration 023 also `get_total_quiz_attempts` and
  `get_my_total_quiz_attempts`), refreshed on
  Realtime pings plus a fallback every 45 s (`poll.stats`), and on return to
  the tab only when the last refresh is older than that.
- **A note** under the panel: everything below counts practice exams
  (Random N) only.
- **Chart (canvas, with tooltip) and filters**, one card: the Set / Mode
  filters sit under the chart behind a divider. The quizzes' colour legend
  sits inside the chart's box, above the plot. With nothing to plot under the
  current filters, the box shows only a small empty state in the Attempt log's
  style (a line-graph icon and "It takes at least two dots to make a line"),
  with no grid or axes.
- **Attempt log table**, with per-attempt delete and a sync dot.
- **Adaptive ML** (`renderAdaptiveMap`, `adaptiveProblemMapHtml` in
  `js/exam/adaptive.js`), only when the course's model is ready: per set (switch
  remembered as `<prefix>_am_quiz`) a square per problem, a row per topic,
  coloured by the student's chance (Hard / Real stretch / Fair stretch /
  Likely / Very likely), dot = solved, ring = missed and never solved; a hover
  or tap box gives the numbers. The key is a side column with a vertical share
  bar on a wide card and five tiles above the map on a narrow one (container
  query). At the foot, two rings: the expected grade on a random attempt and
  the chance of a full score.
- **Problems** (all-problems overview): one card with a set switch
  (`<prefix>_po_quiz`), one pill per problem, colored by that problem's
  *Last* or *Best* score (switchable, remembered).
- **Topics** (`renderTopicPerformance`): last on the screen,
  the topics of one enabled quiz at a time (a sliding *Set 1–4*
  switch in its header, remembered as `<prefix>_tp_quiz`), each with two
  thin bars: *average* (the mean points of every answer in that topic) and
  *best* (each attempted problem's best score, averaged), in accent 1 and
  accent 2. The average's 95% interval (Wilson score, z = 1.96, which stays
  inside 0–100% with few answers) is drawn as an error bar |—| across it. All history, like
  the overview; retired problems count toward their topic.
- **Topics in this attempt** (Random N result screen, under *Last attempts*;
  `renderAttemptTopicsMini` in `js/exam/exam-results.js`): the same topic rows for
  just the topics that appeared in the attempt, without quiz grouping, built
  by the shared `topicRowsForAttemptHtml` / `_tpRowHtml` in `js/screens/stats.js`.
- **Attempt review screen** (`openAttemptReview`): a read-only replay of one
  attempt, reusing the live quiz card styles. A long answer widens its box
  until the row is full, then wraps; an empty one shows an en dash.
- **Export** (`js/screens/stats-export.js`): PDF, Excel (.xlsx), CSV or TXT, via an
  in-app format picker. The vendor libraries are loaded on demand.

After 5 minutes without interaction on the Stats screen, the Attempt log and
the Forum & Site panel stop refreshing and dim; any interaction wakes them and
refreshes immediately.

### Cross-device sync

All three sync modules identify the device with `device_id` + `device_secret` (see
[Device ownership](#device-ownership-device_secret-and-tokens)); the server
resolves the device to its claimed identity.

- **Attempts** (`js/account/attempts-sync.js` ↔ `sync-quiz-attempts`,
  `delete-quiz-attempt`): one round trip pushes unsynced attempts and pulls the
  server list. The request carries `known_fingerprint`, a SHA-256 of the
  `hash:score` pairs the device will hold once the push lands
  (`attemptsFingerprint`, identical in the client and the function); when the
  stored list matches, the server answers `unchanged` with only the confirmed
  hashes instead of resending the whole history (a regraded score changes the
  fingerprint). It runs on Stats open, after recording or deleting an
  attempt, on a Realtime Broadcast ping on `attempts:<identity_id>`
  (migration 003), when the network comes back, on a fallback timer every 45 s
  (`poll.attempts`) while the tab is visible, every 5 min instead
  (`poll.attempts_live`) while its Realtime channel is connected, and on
  return to the tab only when the last sync is older than 45 s. Hashes being deleted are
  excluded from merges until the delete completes.
- **Solve-All** (`js/account/solve-all-sync.js` ↔ `sync-solve-all`): progress is a
  mutable per-problem map, so merges are a **union** that keeps the "more
  resolved" status per problem (correct > revealed > partial/wrong). It syncs
  when a session opens, on a ping on
  `solveall:<identity_id>:<quiz>_<s|c>` (migrations 004/005), on a fallback
  every 60 s (`poll.solve_all`; 5 min, `poll.solve_all_live`, while its
  Realtime channel is connected), on return to the tab after longer than 60 s,
  and on exit. Pings carry the pushing device's id so a device
  ignores its own echo, and unchanged snapshots are not re-pushed — together
  these stop two open devices from ping-ponging. A reset writes a tombstone
  (`data: null`) rather than deleting, so the reset sticks on other devices;
  a device that discovers one mid-session returns to the order picker. Tabs of
  the same browser additionally coordinate through a `BroadcastChannel`.
- **Settings** (`js/account/settings-sync.js` ↔ `sync-settings`, migration 011): each
  synced setting keeps `{v, t, d}` (value, change time on the server's clock,
  device), and the server merges per setting: newer `t` wins, a tie goes to
  the higher `d`. Never-stamped values count as `t = 0` at their default and
  `t = 1` otherwise, so on the first sync a non-default choice beats an
  untouched default and any real change beats both. Changes are found by
  diffing against the last-seen values, so every writer is covered. Requests:
  one per burst of changes (3 s debounce, sent at once on hide), one cheap
  `known_rev` check per page load (skipped if another tab checked < 30 s
  ago), one per change on another device (the ping on `settings:<identity_id>`
  carries the new `rev`, so a caught-up tab asks nothing, hidden tabs wait
  until shown and visible tabs claim the fetch so only one asks), and a
  fallback every 15 min (`poll.settings`) shared by all tabs. Tabs of one
  browser update each other through the `storage` event, with no request.
  Device-only: Follow device theme (and the day/night mode while it's on),
  Figure size, battery reduce-motion, Go silent, the Solve-All rail and the
  whole Sync & Storage tab. Off per device via *Sync settings on this device*,
  which also stops [problem flags](#problem-flags) from syncing: they ride
  along as the codes `flags.q1` … (one set each), with no server change.
- **Remote switches** ([Remote settings](#remote-settings-site-versionjson)):
  `sync_paused` stops all three kinds of sync (the dots show "Sync is paused";
  work stays in the browser, deleting an attempt and resetting Solve-All
  still go through) and catches up as soon as it is removed; `off: ["realtime"]`
  drops the ping channels and leaves the fallback timers alone.
- **Idle windows**: after 10 minutes without any input (`poll.idle`) a window
  stops every database poll until it is used again (`siteIdle()` and the
  `site-awake` event, `js/core/site-config.js`); the update check and Realtime go
  on. A new poll must use `startSitePoll` or ask `siteIdle()`.
- **Live dots**: `_settleLiveDot` drives the sync dots (green pulse = synced,
  gray pulse = syncing/queued, red = failed, hidden = no identity), letting a
  pulse finish its cycle before stopping.

Broadcast pings never carry data — only a timestamp (and a device id) — so the
identity-scoped channel names expose nothing new.

### Forum

The files in `js/forum/` read `forum_messages_public` directly with the publishable key
(RLS allows SELECT only) and never inserts directly: posting, editing,
flagging and nickname changes go through Edge Functions.

- **Threads**: a message is *global* or attached to one problem
  (`problem_key` = `q<N>_<id>`). Filter chips (All / Global / Quiz 1–4, plus a
  per-problem select), replies, `@mention` autocomplete, full-text search over
  every message, "Load older messages" (pages of 25), and a "new messages" pill.
  Per-problem forum buttons on quiz cards show message counts; opening one
  shows a collapsible copy of the problem text above the thread.
- **Live updates**: one Realtime subscription to Postgres Changes on
  `forum_messages` drives the unread badges, the open feed and the per-problem
  counts. A fallback check every 90 s (`poll.forum`, skipped while the tab is
  hidden) catches a missed event; while the subscription is connected it
  waits 5 minutes instead (`poll.forum_live`), as a missed push is then all
  it covers. **Quiet mode**: once the newest message is
  over 24 h old (learned from a one-column `created_at` request at start-up and
  from every message seen since), the fallback slows to every 15 minutes
  (`poll.forum_quiet`); any new message switches it back, and it never applies
  while the forum screen is open. The longest of the intervals that apply is
  used.
- **Read-only switch**: `off: ["forum_posting"]` in `site-version.json`
  refuses new messages, replies and edits in the composer with a short notice;
  reading is unaffected (see [Remote settings](#remote-settings-site-versionjson)).
- **Pinned message**: `FORUM_PINNED_MESSAGE_ID` is painted above the list until
  dismissed or 24 h after first shown.
- **Identity**: a nickname (2–40 letters, digits, `.`, `_`, `-`; no spaces so
  mentions work; `gemini` reserved) plus a 5-digit PIN generated at claim time
  (returned once by the server, kept on the device and viewable under
  "Your PIN"). Five wrong PINs lock the identity for 15 minutes. The same identity can
  be linked to several devices (restore with nickname + PIN), renamed, or
  exited on one device. New and renamed nicknames pass OpenAI moderation. A
  **Getting Started** modal is shown before the first quiz Start on a device
  without a nickname, and by the 👤 beside the logo, which then carries on to
  Stats: *I'm new* asks for a name, *I have an account* for a name and PIN, with
  the FAQ folded below. Back returns to it. Enter in the name field moves on to
  an empty PIN field rather than submitting. Logging in with a name nobody owns
  returns `not_found` rather than claiming it.
- **Composer**: LaTeX with `$...$`/`$$...$$`, a live hover preview, an
  insert-equation modal with a quick grid, and **LaTeX shorthand**: `&x squared&`
  (inline) or `&&...&&` (display) is converted to real LaTeX server-side by
  Gemini before posting. When conversion fails, "↻" retries and "Post as is"
  posts the raw text (`force_latex`).
- **@gemini**: tagging `@gemini` asks the Gemini bot to reply in the thread
  (see [Gemini integration](#gemini-integration)). Bot posts use a sentinel
  `device_id` (`00000000-0000-4000-8000-000000000001`) that humans cannot post
  with, which is what the official avatar keys off.
- **Editing** own messages (body and scope) via a modal; **flagging** any
  message for AI review; a non-dismissible ban banner while a posting ban is
  active (`check-ban`).
- **Profiles**: tapping an `@name` chip opens a popup with `get_author_stats`.
- **Avatars**: DiceBear identicons, cached in localStorage.
- **Floating forum button** (`#forumFabWrap`): a second entry point visible
  everywhere except the landing screen and an unchecked Random N attempt, with
  the same unread and "@" badges.

### Push notifications

`js/forum/push-notifications.js` shows an in-app explanation modal before the
browser's own permission prompt, subscribes with `PUSH_VAPID_PUBLIC_KEY`, and
saves or removes the subscription through `save-push-subscription`.
`post-message.ts` sends a push when a message mentions a claimed nickname or
replies to one. `sw.js` displays it (unless Settings → Notifications → "Go
silent" is on, read from IndexedDB `flux-notif-mute`) and opens the right
thread on tap.

### Worked solutions (site side)

`js/screens/solutions.js` shows solutions written in the [editor](#solutions-editor-editor).

- Reading needs **no Edge Function**: migration 008's RLS policy allows anon
  SELECT on `problem_solutions` rows with `status = 'published'`, so drafts are
  unreachable rather than merely hidden.
- A problem can have **several published solutions**, one per author
  (migration 013). The default opens first; when there is more than one, a
  **Versions** box under the problem (styled like the Solution list) offers
  `Default | By @name | …`, and a tab swaps the figure, text and credit in
  place without a request (Left/Right/Home/End move between tabs). Tab order
  is the default, then oldest first (`is_default.desc,created_at.asc,id.asc`).
- An **index** of published solutions (`id`, `problem_key`, `updated_at`) is kept in
  localStorage (`<prefix>-solutions-index`) and shared by every tab: it is
  reused while under 30 minutes old (`poll.solutions`), and only then fetched
  again, by whichever tab needs it first. A visible tab looks at that copy on
  load, on return to the tab and every 5 minutes, without a request. A
  solution published or unpublished in the editor can therefore take up to
  30 minutes to gain or lose its button in an open tab; an unpublished one
  still can't be read meanwhile, because a full row is only ever fetched with
  `status=published`. All of a problem's published rows are fetched the
  first time it is opened (one request) and kept in memory, and in Cache
  Storage (`flux-solution-rows-v2`) across loads, until the index shows one
  of them was unpublished, saved again, or joined by another (compared as
  one stamp of every `id@updated_at`). While offline mode runs, both come
  from the offline download.
- **Five without an account.** A visitor with no nickname (claimed, or made
  offline and waiting to register) can open `GUEST_SOLUTION_LIMIT` = 5
  different solutions on the device (`<p>-guest-solutions`), and those stay
  open to them. The next one, however it is asked for (a card's button, the
  list, Previous/Next, a shared link), sends them to the main page and opens
  Getting started with a note saying why (`#gsSolutionsNote`). It shows at
  once, even before `js/forum/forum-account.js` (one of the last scripts) has loaded: a
  link over the limit is stopped as soon as `js/screens/solutions.js` runs, the screen
  is shown from its markup until that file takes it over, and no network check
  comes first (the offline indicator's state is used). Closing it
  leaves the site as it was, minus new solutions; an account made from that
  screen opens the solution they asked for. It lives in localStorage, so it is
  a nudge, not a lock. The editor's preview never counts.
- **While the database is off** the index and the rows come from the copy
  kept with the site: see [Solutions while it is off](#solutions-while-it-is-off).
- **"📘 Solution"** is shown but disabled in Random N until the score is
  revealed (so a solution cannot replace the attempt), and only on problems
  with a published solution; usable from the start in Solve-All, and on every
  card of an attempt review (Stats), retired `DEL` problems included: their
  solutions stay published and open like any other.
- The **problem page** is the same screen with the problem first
  (`openProblemPage()` in `js/screens/solutions.js`). A tap on a problem in Stats, in
  the ML guidance map or under All problems, opens it: the problem and its
  figure, the chance line when it came from the map, and the solution folded
  under a bar that loads it when opened. Previous and Next go through every
  problem of the set, Forum opens the problem's thread, and the back button
  returns to the same place in Stats. Only opening the bar counts towards the
  solutions a visitor without an account can read.
- The **Solution screen** replaces the current screen (like the forum) and
  shows: the problem text (without the answer), a "problem changed since" note
  when the current problem's hash differs from the stored `problem_hash`, the
  figure with step navigation (‹ ›, dots, keyboard arrows, swipe, and an
  autoplay every 2.2 s that stops at the last step or on any manual step, and
  is skipped under reduced motion) and a caption per step, the solution text,
  and "Solution by @author" (linked when the editor has an http(s) link).
  Escape closes it and the previous screen and scroll position are restored.
- **Figure tools** (right end of the step-navigation row): − / + zoom 100–400%
  inside a frame that keeps its 100% size (drag to pan with the mouse, native
  panning by touch; keys + − 0), and a 🔍 magnifier lens (2.5×) that follows
  the mouse, or appears above the finger while pressing and dragging on touch.
  Either one stops autoplay and suspends swipe-to-step; both reset per
  solution.
- Figures are the stored SVGs. They are **always sanitized** with DOMPurify
  (`figSanitizeSvg`) before being inlined, then cropped to the drawn content
  (`figCropToContent`, one shared box for all steps) and scaled by
  `figure.scale`. `vendor/tikzjax/fonts.css` is loaded on the site because the
  SVG glyphs use Computer Modern private-use codepoints.
- **Poster** (left of Share) downloads the solution's 4K poster, a WebP of
  about 240 kB (see [Link previews](#link-previews)), its name read from its row's `share` only
  when asked for. An iPhone or iPad gets the share sheet instead, where *Save
  Image* puts it in Photos. Both buttons say what happened in a small note
  under them (`solutionNote`), since phones show only their icons.
- **🔗 Share** copies `https://<site>/s/<problem_key>` on the default tab,
  and `/s/<problem_key>~<id>` on any other (`~` can't be part of a problem
  id, so the key stays unambiguous); the plain link always opens the
  problem's current default, a `~id` link that solution (or the default, if
  it is gone). That link is answered
  by the Pages Function `cloudflare/functions/s/[[key]].ts` with a tiny
  page holding the solution's own preview tags (title, description and the
  picture the editor drew for that solution, see [Link previews](#link-previews);
  the plain link takes the default's) and a script
  that sends people on to `/?solution=<key>[~<id>]`; crawlers don't run it, so they
  keep the tags. No meta refresh, which some crawlers would follow to the
  plain site. Without a picture (or when unpublished) the site's own preview
  is used. Each link's page is kept at the edge for 5 minutes. A visitor who
  has the site installed never reaches the function: `sw.js` redirects `/s/`
  itself (which also covers full offline mode). On `localhost` the button
  copies `?solution=` directly, as there is no function.
- Solution text is rendered by `renderSolutionInto` (`js/maths/solution-render.js`):
  each line becomes its own block inserted as text (never HTML); multi-line
  `$$…$$`, `\[…\]` and `\begin{env}…\end{env}` blocks are kept together; an
  unclosed block falls back to one block per line.

### Redrawn problem figures

Every problem image (77 across the four quizzes) also exists as an SVG redrawn
in the reader's theme colours. Settings › Study › **Redrawn figures** (on by
default) picks which one is shown; off shows the original images.

- **Data**: `course/figures/quizN.js` registers
  `window.REDRAWN_FIGURES['quiz_N']`, a map from an image's file name
  (`unnamed(5).webp`) to its SVG text. Two images with the same drawing share
  one string.
- **Swap** (`js/maths/figure-style.js`): the quiz data keeps the original `<img>`.
  One `MutationObserver` on `<body>` replaces each `.fig-img-wrap img` that
  has a drawing with its SVG (and back, when the setting is off), wherever
  problem HTML is inserted: quiz cards, Solve-All, attempt review, the
  Solution screen, cached Solve-All cards. Images without a drawing stay as
  they are. Ids inside a drawing (clip paths) get a per-copy suffix so two
  copies on one page never share them. `applyFigureStyle()` restyles the page
  when the setting is switched.
- **Look** (`.fig-redrawn` in `css/style.css`): ink is `currentColor` (the
  theme's text), the two accents are `--svg-blue` / `--svg-red` (vectors and
  velocities / forces, with objects tinted in the complementary accent),
  `--svg-fill-white` is the card surface, `--svg-dark` stays dark in both
  modes (tyres) and `--svg-gold` is the one extra colour. Labels use STIX Two
  Text. Each drawing has one user unit per pixel, so `--fig-w` (its viewBox
  width) gives labels the size of the problem text; the Figure size setting
  scales it like an image.
- **Math cache**: Solve-All cards are cached with their figures put back as
  the original `<img>` (`figuresAsOriginal`), so the cache never holds a
  drawing that a later export changed.
- **Not changed by redrawing**: offline mode downloads both the images and
  `course/figures/` (and `course/animations/`); the `@gemini` bot still
  receives the original image.

**Making or changing a drawing** (`tools/figures/` and the course's
`drawings/`, Python 3, not deployed):

1. `svgkit.py` is a small drawing kit (`Fig` with lines, arrows, arcs, text,
   vectors, …) whose colour names (`INK`, `PAPER`, `BLUE`, `RED`, `DARK`,
   `GOLD`) are the CSS variables above. Coordinates are SVG units, y down;
   angles in degrees, 0 = east.
2. `courses/<id>/drawings/quizN.py` has one function per image and a `FIGURES` table of
   `(image number, function, caption, problems using it)`; image number 0 is
   `unnamed.webp`, n is `unnamed(n).webp`.
3. `python tools/figures/export.py phys161` rewrites that course's `figures/quiz1..4.js`
   (and `manual.js` from `manual.py` and `inertia.js` from `inertia.py`, whose
   `FIGURES` rows have a name where the quizzes have an image number).
4. `python tools/figures/preview.py phys161 N` writes
   `tools/figures/preview/phys161/qN/index.html`: every original next to its redraw,
   with a switcher for every theme in light and dark (`preview/` is
   git-ignored).

A new problem image shows as the original until a drawing for it is added
and exported.

**Hand-drawn figures.** Most PHYS 162 redraws were drawn by hand for the
earlier site. They live as plain SVG files in
`courses/phys162/drawings/handmade/quizN/<image name>.svg` (e.g.
`unnamed(5).svg` for `unnamed(5).webp`), each scaled so its viewBox width is
the width it is shown at, and use the same colour variables as the generated
drawings. `export.py` takes a hand-drawn file in preference to a drawing in
`quizN.py` for the same image; to use the generated one instead, list the
image number in that module's `PREFER_DRAWN`. A drawing's credit, if it has
one, is kept in `handmade/quizN/credits.json` and sits in the problem text
as a `.fig-attr` badge beside the image, so it stays when the redraw
replaces it. To change a hand-drawn figure, edit its SVG file and re-run
`export.py phys162`.

### Animated figures

A few redrawn figures can be played: a small ▶ under the figure's right
edge runs a short **qualitative** animation of what happens in the problem
(no numbers that would give the answer away). Next to it, a speed chip
cycles 0.5× / 1× / 2×; the choice is shared by every figure and kept per
device (`<prefix>-fig-anim-speed`). It multiplies Settings › Display ›
*Default animation speed* (0.25–5×, `display.figAnimSpeed`). Two more
Display switches change the two kinds below: *Repeat one-shot animations*
(`figAnimRepeatOneShot`: a one-shot goes round again, and gets a ⏸ that
lets it finish the round) and *Play looped animations only once*
(`figAnimLoopOnce`: a loop plays one cycle and stops). The player reads
them when play is pressed (`figAnimSetting()`).

- **Two kinds.** A *one-shot* animation plays forward for 2–3 s, holds, runs
  back quickly and stops on the drawing as published; it cannot be paused
  (the button is disabled until it ends). A *looped* one repeats until
  paused; its button becomes ⏸, and a paused loop runs on to the end of its
  cycle — the published drawing — before it stops. A flow (P31's heat
  packets) also sets `drain`: after that last cycle, `frame` keeps being
  called with `u` past 1 for `drain` seconds, so the packets under way run
  out instead of vanishing (pressing ▶ meanwhile picks the flow back up).
- **Frame rate**: driven by `requestAnimationFrame` with time-based motion,
  so it runs at the display's refresh rate (60, 120, 144 Hz…) at the same
  speed everywhere, and pauses in background tabs.
- **One at a time** (`FIG_ANIM_MAX_PLAYING = 1`), so played figures never
  pile up on the CPU. Nothing is cut off: starting a figure asks the
  longest-running other loop to wind down exactly like pause (it finishes
  its cycle), and an `IntersectionObserver` does the same for a loop
  scrolled out of view or hidden with its screen. One-shots end within
  seconds anyway, so they play out and don't count. Raising the constant
  lets that many loops run together.
- **Data**: `course/animations/quizN.js` registers
  `window.FIGURE_ANIMATIONS['quiz_N']`, keyed by image file name like the
  drawings. Each spec is `{ loop, period }` or `{ duration, hold, back }`
  plus `init(svg)` → state, `frame(state, u)` and optional
  `start(state)` / `end(state)`; `u` is the one-shot's progress or the
  loop's phase, 0..1, and `u = 0` must leave the drawing exactly as drawn.
- **Moving parts are tagged in the drawing**, not found by coordinates: the
  figure functions in the course's `drawings/quizN.py` wrap them in
  `<g data-part="…">` and put the geometry an animation needs in
  `data-geom` (e.g. a path's start and end). Labels, axes and force arrows
  stay where they are drawn unless they belong to the moving part: the
  pendulum's θ mark and L follow its string, and on the circling block
  (P90) r and m keep their drawn offsets along and across the radius.
  Labels of a turning part stay upright; if they would leave the viewBox
  mid-turn, the drawing gets the room (the SVG clips at its edges).
- **One drawing, several problems.** Where problems share an image but
  differ in what moves, the spec's `start` reads that problem's text (the
  element around the figure minus the figure's own labels, NFKC-normalised
  so MathJax's 𝐴 reads as A, with `$` and the invisible times U+2062 that
  MathJax's hidden MathML puts between letters dropped, so `$ADBA$` reads
  ADBA) and picks a mode: which wire is plucked, both wires, pulses racing
  up them, the overtone named (the *n*th overtone has *n* + 1 loops), or
  the cycle a p–V path takes. With nothing to go on it falls back to a
  sensible default.
- **p–V paths** (quiz 4): the segments and arrowheads are tagged
  (`seg()` / `head_tag()` in `courses/phys161/drawings/quiz4.py`: a segment named by
  its end states in drawn order, a line or a cubic Bézier; a head's place
  and whether it points with or against the drawing). `pvCycle` walks the
  path the problem names at an even pace, so each of its arrowheads goes
  once round per loop, turning corners smoothly and taking the colour of the
  segment it's on; a head running against its drawn direction turns round
  first, and heads off the path stay put. On an open path (a → b → c) the
  heads fade out at the last state and back in at the first.
- **The gas in a cylinder** (P112 and the cycles P90–P93, P150):
  `gas_inset()` in `quiz4.py` draws a cylinder hidden beside the diagram,
  and `state_dot()` a dot for the gas's state; `cylinder()` in
  `quiz4.js` plays the path on them. The piston's place is the volume. The
  gas and the dot are coloured by temperature on a fixed thermal scale
  (`THERMAL`: blue, green, yellow, red from the coldest to the hottest state
  on the path; one set for dark mode and a deeper one for light, picked by
  `body.light` when play is pressed), the same in every theme; heat coming
  in is drawn in its red, heat leaving in its blue. The arrow on the rod is the
  pressure, scaled so its area grows with it: pointing in while the gas is
  pushed in from outside, out while the gas pushes the piston out, or
  presses on it while pins hold it at constant volume. Heat arrows at the
  closed end show heat in or out by the sign of dQ = (f/2) d(pV) + p dV,
  and an adiabatic step shows an insulating jacket and no heat. Volume and
  pressure come off the drawing; temperature too (as pV), unless the problem
  states it for every state of the path (P93, P150), since a drawn adiabat
  is only roughly one. A looped cylinder fades out over `drain` when paused.
- **Added parts.** Things that exist only while playing are either drawn
  hidden (`opacity="0"`, like the cylinders and state dots) or added into
  an empty tagged group (P31's packets, P99's work area) and removed in
  `end`, so the drawing at rest is byte-for-byte as exported.
- **Player** (`js/maths/figure-anim.js`): `toRedrawn` in `figure-style.js` calls
  `attachFigureAnimation(svg)`, which wraps the SVG in a `.fig-anim` span
  with the controls; `toOriginal` unwraps it again, so switching Redrawn
  figures off and the Solve-All math cache both drop the controls. A player
  stops by itself once its SVG has left the page.
- **In the manual**: Quizzes › *Figures & animations* shows a looped and a
  one-shot figure live (`.manual-fig-demo`, see [Smaller modules](#smaller-modules)),
  built with `redrawnFigure(src, alt)` from `figure-style.js`, the same
  function `toRedrawn` uses. They are redrawn even while the setting is off.
  The one-shot is P68's mug. The looped one is drawn for the manual only
  (`tools/figures/manual.py` → `course/figures/manual.js`, animated in
  `course/animations/manual.js`, both under the key `manual`, so its
  placeholder's `data-fig` is `images/manual/coupled-springs`, with no image
  file behind it): two equal blocks, tinted in the two accents, between
  three springs with a weak one in the middle. The red block starts pulled
  aside and its swing passes to the blue one and back (beats); the loop holds
  6 in-phase and 7 anti-phase swings, so it ends at rest where it began.

Animated now:

- **Quiz 1**: one-shot: P68 mug off the counter, P123 two-pulley hoist, P51
  plane speeding up from rest down the runway and lifting off, P66 the
  shell climbing the dashed path (steady across, slowing upward) and
  bursting at the top, P94 / P95 m₂ falling and dragging m₁ (P94, where m₂
  is "increased smoothly", loads the plates one by one first), P96 F
  dragging m₁ left as m₂ rises, P99 / P100 both blocks pushed along, P102
  the block pulled along, P127 / P128 / P130 m₁ at steady speed up the slope
  or down it (from the text), P131–P133 the weight hung on gradually while
  the cord's pull T on A and the static friction f grow equal and
  opposite, up to the dashed μN mark where the problem asks for a limit
  (P132, P133) and short of it where it gives everything (P131, from its
  numbers), P135 / P136 B dragged left at steady speed with A held by the
  cord or riding on B (that drawing has room on the left for it). Looped:
  P90 block circling on the table, P92 conical pendulum, P143–P145 the car
  driving round the loop, the wall's push N (towards the centre) growing
  at the bottom and shrinking at the top while mg stays the same, sized by
  v²/(gR) from the problem (P145, with no speed given, at the least speed:
  N reaches zero at the top); the drawn velocity arrow fades out while the
  car goes round and back in when it is home (`drain`). Force arrows drawn
  while playing come from `forceArrow()` in `quiz1.js`, shaped like
  `Fig.arrow()`. Numbers read from a problem's text are matched as numbers
  (`\d+(?:\.\d+)?`), so a full stop after one ("is 0.29.") isn't taken in,
  and the text reads the same before and after MathJax has typeset it.
- **Quiz 2**: `quiz2.js` walks parts along tracks (`track()`: Bézier,
  line and arc pieces, sampled) at the speed energy gives them
  (`timing()`: v from v₀² + 2g·drop, less friction where there is some,
  integrated into time), so they speed up going down and slow to rest at
  the top. Blocks on a track are rigid (`riding()`: both ends of the base
  on the path), so they follow curves and tip over corners as real blocks
  do; a round stone rests its half-height off the surface. A spring let go
  from rest pushes for a quarter of its swing, E·(1 − cos) (`springPush()`),
  so the block leaves at full speed and glides on at that speed. One-shot:
  P72 / P73 bullet into the ballistic pendulum, which
  swings up to h; P4 / P5 particle pulled up the half-cylinder at steady
  speed, cord, R and θ following; P12–P14 suitcase and P26 block hauled up
  their slopes; P38 / P39 static pull and friction on the box, or (P39,
  "picks up") the gravel lifted off and the bucket pulling the box along;
  P40 / P41 spring launch, the block tipping onto the incline and climbing
  to rest; P42 / P50 / P51 one block from the spring on into picture 2,
  where it is drawn: keeping its speed and arriving with the drawn
  velocity arrow, or (with friction) slowing to rest there, the arrow
  riding on it sized by its speed ("frictionless" in the text decides);
  P46 block down the track, across
  the rough part and up the far side only as high as μL/h leaves; P47
  stone down the hill from its starting speed and to rest on the rough
  stretch; P58 / P59 block up the hill and over the pit as a projectile;
  P78 / P79 cord cut, the spring pushing the blocks apart in the masses'
  ratio; P111 / P112 ball along and up the incline to the drawn stop;
  P132 wheel (spokes added) turning the way the net torque does; P133
  bullet sticking at the rim, cylinder turning; P136 / P137 block down the
  track and along the floor into the dashed square at the rod's foot, rod
  and block swinging up to θ exactly onto the dashed outline (both are the
  same rect turned by θ about O in `quiz2.py`; P137 starts at the rod);
  P144 / P145 plane into the bar, which tips while the plane drops;
  P147 / P148 string pulled in, the block spiralling faster (speed ∝ 1/r)
  until the string breaks and it flies off along the tangent. Looped: P54 /
  P55 coaster car round the loop, P130 / P131 shell spinning with its
  equator masses. P12–P14 and P38 / P39 drawings got some room (above and
  below) for their moves.
- **Quiz 3** (all looped): P17 three stars on one orbit (a third of a turn
  per loop, so it repeats exactly) and P28 binary stars round their centre
  of mass; P39 block on a spring and P54 two stacked blocks on a spring
  (spring redrawn each frame); P105 standing wave on the wire between the
  posts (overtone from the text); P107 pulses up both wires of the beam, A's
  faster; P143 wire B vibrating. The partner problems sharing these
  drawings play their own variant (e.g. wire A only, both wires).
- **Quiz 4** (every figure but P36's window): P6 the top bar warming and
  buckling at the crack until it looks like the lower one (with 24 units of
  headroom in the drawing for it), P29 the rod lengthening, A 2.6 times as
  much per unit length as B, and P112 the gas cylinder: pushed in at
  constant pressure while heat leaves (B → D), then held by pins while heat
  comes in (D → A) (one-shot). Looped: P31 heat packets down the copper,
  splitting at the junction three to one between brass and steel (their
  k/L); P90 / P91 / P92 the arrowheads of the named cycle going round the
  rectangle with diagonals (ADBA, ABDA reversed, ADCBA), P93 and P150 round
  their cycles, each with the gas cylinder playing the cycle; P97–P100
  along a → b → c, and for P99, which asks for the work, the area under the
  path filling in.

To animate another figure: tag its moving parts in the course's `drawings/quizN.py`
and run `export.py`, add a spec to `course/animations/quizN.js` (create the
file for a new quiz and add it to the tier-2 loader list in `index.html`
and to `OFFLINE_CORE_FILES` in `js/core/offline-mode.js`).

### Settings

`js/screens/settings.js` stores settings (synced by `js/account/settings-sync.js`, see
[Cross-device sync](#cross-device-sync)) as
`localStorage.flux_settings` with a schema version and a migration that merges
saved values over `SETTINGS_DEFAULTS`. `getSetting(tab, key)` /
`setSetting(tab, key, value)` are the accessors. The screen has four
tabs and a search box:

| Tab | Settings |
|---|---|
| **Display** | Theme (sub: Plain background) · Light or dark (also: follow the device) · Font · Reduce motion (sub, independent of it: automatically while the battery is below 10–40% and not charging; `navigator.getBattery()`, Chromium only) · Figure size (scales problem images, redrawn figures and solution figures) · Default animation speed · Repeat one-shot animations · Play looped animations only once · Hide animation control buttons · Logo animation · Field lines in the changelog (off by default) · Show floating forum button · Show splashes · Show running line (top-bar tips) · Show the New Year illustration all December · Hide holiday illustrations · Hide Christmas and Kurban Ait illustrations · Only standard splashes · Hide seconds on the clock · Colour correction |
| **Notifications** | Hide update reminder (sub: Update anyway outside a practice exam) · Go silent: hides every badge and banner and mutes push (sub: Turn off automatically after 24 hours) |
| **Study** | Redrawn figures (on: theme-coloured SVGs, off: original images) · Starting a practice exam (ask, ordinary or lockdown) · Show live timer · Avoid repeat problems · Warn before leaving a practice exam · Reset filter on page load · Automatically stop after 50 minutes · Full screen for practice exams (sub: Don't show full-screen reminder) · Select last used set by default · Select cumulative by default · Hide topic while active · Lock order (sub: Order) · Show progress window (sticky score) · Reveal wrong answer instantly · Layout under each problem (Inline or Tabs) · When your answer matches a common mistake |
| **Sync & Storage** | Sync settings on this device (on by default; never synced itself) · Go offline (24 h) · Cache & storage tools · Backup |
| **Search** | A search box; matching settings appear under it as their real rows, with a link to their own tab (`js/screens/settings-search.js`) |

**Search** renders the other tabs off-screen and picks every element with a
`data-row-key` out of them, so a new setting is searchable by its title and
description as long as its row has that attribute. To make it easier to find,
add the ways people would describe it to `SETTINGS_SEARCH_KEYWORDS` in
`js/screens/settings-search.js` under the same key: other words for it, what they want
to do ("hide", "turn off"), and the problem they're solving ("too small").

Display toggles only add classes to `<html>`; the hiding itself is CSS in
`css/settings.css`. **Icon style** (Classic = drawn line icons, the default; Modern = emoji) is
`js/core/icons.js`: in Classic it wraps each interface emoji in `<span class="ic">`
(a MutationObserver catches later ones) and paints the icon through an SVG
mask. The 41 icons, the emoji→icon map and that CSS are all in that file; the
editor loads it too, so the setting covers both. Sync & Storage's *Reset all settings* restores defaults, the theme
included, and stamps them as a new change first, so sync doesn't bring the old
values back.
**Backup** exports every setting except the offline-mode timestamp to a JSON
file (`app: "flux-settings-backup"`) and imports such a file back.
`openSettingsStudySection(rowKey)` opens the Study tab scrolled to a row (used
by the full-screen reminder banner).

### Offline support

Two independent jobs share `sw.js`:

1. **Offline fallback page** (always on). Navigations are network-first; when
   one fails, the precached `offline.html` is shown, with a theme-matched
   illustration, the site's theme colors and MathJax (both precached) and a
   random "law of the moment" from `course/offline-laws.json`. Precached
   assets (`PRECACHE_URLS`) are served cache-first with background
   revalidation. `CACHE_NAME` is bumped whenever that list changes. When the
   update checker detects a new version, the page asks the worker
   (`purge-update-cache` message) to drop `CACHE_NAME`, so a single reload
   fetches fresh files. The purge runs at most once per new version per
   browser, and the refill revalidates (`cache: 'no-cache'`), so unchanged
   files cost only an empty 304. The worker itself also ignores a purge
   within an hour of its last refill or install (time kept in IndexedDB
   `flux-sw-meta`), which caps tabs still running older code that purge on
   every poll. A new `purge_id` in `site-version.json` asks every browser for
   one refill the same way ([Remote settings](#remote-settings-site-versionjson)).
2. **Full offline mode** (`js/core/offline-mode.js`, Settings → Sync & Storage →
   "Go offline", tap twice). Pending attempts and Solve-All progress are pushed
   first; then the core files (including `course/figures/` and
   `course/animations/`), the MathJax
   bundle, every font the themes and the Font setting use, and every image
   referenced by any problem (active or retired) or
   by an exam handout (`QUIZ_HANDOUTS`) are
   downloaded into `flux-offline-mode-v1` (six at a time, bypassing the HTTP
   cache). Only one download runs at a time: another tap while it runs is
   ignored, since a second run sharing the cache could delete it after the
   first had switched the window on. Only a complete download activates the
   window: the expiry timestamp is written to
   settings and to IndexedDB `flux-offline-mode`, where `sw.js` reads it. For
   24 hours, every cross-origin request (Supabase, CDNs) is refused and
   same-origin requests are served from that cache, even when a connection is
   available. "Go back online now" ends it early; `endOfflineMode()` also
   reconnects live sync. The forum and the PDF/XLSX exporters are deliberately
   not included.

`OFFLINE_CORE_FILES` in `js/core/offline-mode.js` is maintained **by hand** and must
list every same-origin file that `index.html` loads; the cache name and
IndexedDB names must stay identical in `js/core/offline-mode.js` and `sw.js`.

**Cache & storage** tools (tap twice to confirm): *Reset all settings*
(every setting back to its default, reload), *Reset all cache* (local
attempts and Solve-All progress; the server copy returns on next sync),
*Reset prerendered LaTeX equations* (the whole math cache), *Reinstall service
worker* (unregister, clear every cache except the offline-mode one,
re-register, reload).

### Theming

Six design themes, each with a dark and a light version (`body.light`):
**Impulse** (the default), **Paper, Blueprint, Chalkboard, Phosphor, Twilight**.
Impulse is `css/base.css` itself; the others are `css/themes.css`, written by
`tools/themes/build_themes.py`: each palette there gives the core colours and
fonts, and borders, chips, tinted backgrounds and the rest are derived from them.

**To change a colour:** edit the palette in the script (Impulse's are in
`css/base.css`) and run `python tools/themes/build_themes.py`. It writes every
place that needs them, so never edit these by hand; `npm run static` fails when
one is out of step:

| Written by the script | For |
|---|---|
| `css/themes.css` | The site and the editor |
| `html/shared/theme-list.html` | `window.RD_THEMES`: names, fonts, the preview colours in Settings |
| `html/shared/theme-colours.html` | 404, offline, Download and Privacy, which load none of the site's CSS |
| The marked block in `editor/share-card.css` and `tools/preview/site-preview.html` | Pictures that keep one theme: solution cards and the site preview, both in Chalkboard |

- `html/page/before-paint.html` sets `data-rd-theme` on `<html>` before the first
  paint. `js/core/themes.js` switches themes and day/night; a saved id from the
  older colour themes means Impulse. The editor uses the same list and storage keys.
- The four pages without the site's CSS include `html/shared/page-theme.html`
  (light or dark, theme, background), and Download and Privacy also
  `html/shared/page-fonts.html`. A new page of that kind needs only those lines.
- The fonts of Settings › Font are listed once, in `html/shared/ui-fonts.html`.
- `js/core/theme-colors.js` reads the live computed CSS variables, so canvas and
  JS-drawn UI (chart series through `quizSeriesColor`, confetti, the π egg)
  follows the theme.
- Each theme defines `--svg-blue` / `--svg-red`, the two accents of the
  [redrawn problem figures](#redrawn-problem-figures). Solution figures use
  `--accent` / `--accent2` instead (`css/figure.css`).
- Never animate styles on `<html>` or `<body>`: with a set open, each step
  restyles the whole page (about 20 ms). The page scrollbar's fade steps through
  ready-made rules instead (`js/core/scrollbars.js`).
- Computers and the Windows app don't bounce past the page's edges
  (`--page-end` / `--list-end`, `css/style.css`); phones do. A new scrolling
  list takes `overscroll-behavior: contain var(--list-end, contain)`.

### Math rendering and the render cache

`renderMathIn(el)` (`js/maths/math-render.js`) awaits `MathJaxReady` and typesets an
element. MathJax's menu and accessibility explorer are disabled, and a stale
`MathJax-Menu-Settings` key is removed on every load.

**Screen-reader labels.** MathJax's own speech step is off: it took about 97% of
the typesetting time (a solution takes about 20 ms instead of 600). Instead,
`js/maths/math-speech.js` (`window.labelMath`) writes a plain label (`role="img"` and
`aria-label`) from MathJax's tree; its `WORDS` table names the symbols. The
config that turns the step off is in `html/page/mathjax.html`, `offline.html`,
`editor/index.html` and `editor/share-card.html`.

**Site-wide LaTeX macros**, defined identically in `html/page/mathjax.html`,
`offline.html`, `editor/index.html` and the TikZ preamble in
`editor/editor.js` (all four must be kept in sync):

| Macro | Result |
|---|---|
| `\dd{x}` | upright d x |
| `\dv{x}{t}`, `\dv[2]{x}{t}` | (n-th) derivative |
| `\pdv{f}{x}`, `\pdv[2]{f}{x}` | (n-th) partial derivative |
| `\vb{F}` | bold vector |
| `\vu{r}` | bold unit vector with hat |
| `\abs{x}`, `\norm{v}` | auto-sized \| \| and ‖ ‖ |

**Render cache** (`js/maths/math-cache.js`, IndexedDB `mathRenderCache`): for
Solve-All cards, the typeset HTML of each problem text is stored together with
exactly the CSS rules it needs, keyed by a hash of the source text and scoped
per quiz (`mathCacheKeyFor`). An edited problem misses the cache automatically.
Typesetting runs a batch at a time, so each card remembers the problem and key
it was built for (`_saCardSource`); a batch finishing after Solve-All was
reopened for another quiz is still stored under its own problem. Figures are
stored as the original `<img>` (see [Redrawn problem figures](#redrawn-problem-figures)).
`MATH_CACHE_SCHEMA` is bumped when card markup or the render pipeline changes.

Every deploy also ships each set already typeset (`course/math/qN.json`,
git-ignored, written by `tools/math/prebuild.mjs` during the build), so a first
visit doesn't typeset the set either. `injectRestoredStyles` puts the restored
cards' CSS rules into one `<style>`. While the list only grows it adds the new
rules and leaves the rest alone, since refilling the tag restyles every card on
the page.

### Top bar

- `.top-bar-backdrop` turns from `--bg` to `--surface` once the page scrolls
  past 28 px (`js/top-bar/top-bar-scroll.js`, `topbar:scrollstate` event).
- **Running line** (`js/top-bar/top-bar-tips.js`): random tips from
  `js/data/tips.js`, shown only on non-mobile widths, never on Manual or
  Settings, and only while the bar is in its scrolled state. It fills the real
  gap between the logo and the icon row.
- **Quiz status** (`js/top-bar/top-bar-quiz-status.js`): HH:MM with a blinking colon
  and, where the Battery Status API exists, battery level/charging — only
  during a Random N attempt in full screen with enough room, and yielding to a
  tip (`topbartip:show` / `topbartip:hide` events).
- Icon row: ⚙️ Settings, 📖 Manual, 🎨 themes, day/night switch. The site logo
  returns to the main menu; holding it opens the editor entry (see
  [Access](#access)).

### Banners and the update checker

`window.BannerManager` (`js/core/banner-manager.js`) shows one bottom banner at a
time: `update` always preempts (others are paused, not lost); `update-done`
and the full-screen reminder wait their turn. API: `register`, `request`,
`release`, `cancel`.

- **Update banner**: `site-version.json` is polled every 15 minutes (`poll.update`)
  while the tab is visible (and on return to it, at most once per interval),
  also after the banner was dismissed, since the file carries the remote
  settings below; a mismatch with `CURRENT_VERSION` shows "New version
  available" with Reload (which purges the service-worker cache first). With
  "Hide update reminder" on, the banner is suppressed, and "Update anyway
  outside quiz mode" reloads silently as soon as no timed attempt is running.
  An update left waiting for 48 hours (dismissed or not), or one the running
  version is below `min_version` for, is applied regardless of settings, and
  even during a timed attempt once that attempt has run for 3 hours, but never
  without warning: a second banner (`#update-forced-banner`, blinking "!",
  not hidden by the hide settings or Go silent, no ✕) says why ("N days
  behind" or "marked critical") and counts down 5 minutes, with Reload now.
  During a timed attempt it waits and says the reload comes 5 minutes after
  the quiz, with ✕ instead of Reload now (hides it until the quiz ends, when
  the countdown appears); a quiz started mid-countdown puts it back to waiting, and its end
  starts a full 5 minutes again. If nobody saw the countdown (tab hidden, or
  no input since it started), the reloaded page shows "The site was updated
  while you were away, since you were N days behind / due to a critical fix"
  once they're back (hidden tab: when shown again; tab left on screen: at the
  first mouse move, tap or key) for 10 seconds of on-screen time
  (`#update-done-banner`, receding outline), only when the reload really
  brought a newer version. At most one forced reload per outdated
  version per tab per 24 hours (sessionStorage), so a reload that doesn't
  bring the new version can't loop.

### Remote settings (`site-version.json`)

Besides `version` and `editor`, `site-version.json` can carry settings that
reach every open tab within one update check, without a release
(`js/core/site-config.js`). Every key is optional; a missing, empty, misspelled or
out-of-range value falls back to its default, and builds from before 12.5.1
ignore all of them. The file keeps each key as a do-nothing placeholder
(`"min_version": ""`, `"poll": {}`, `"off": []`, `"sync_paused": false`,
`"purge_id": ""`), so the options are visible where they are set. The last
values seen are kept in localStorage, so a page load starts with them.
`minify.py` checks the file and lists what it will do (see
[Building for deployment](#building-for-deployment-minifypy)). To act, a
placeholder is filled in (`"min_version": "12.5.1"`, `"poll": {"forum": 300}`)
and the site deployed; emptying it again restores the default within one
check.

```json
{
  "version": "12.5.1", "editor": "1.0.0",
  "min_version": "12.4.6",
  "poll": { "attempts": 120, "forum": 300 },
  "off": ["realtime"],
  "sync_paused": true,
  "purge_id": "2026-10-23"
}
```

| Key | Effect | Default |
|---|---|---|
| `min_version` | Tabs on an older version reload 5 minutes after a "marked critical" countdown banner appears, outside a timed quiz (a timed quiz once it has run 3 h), instead of after 48 h. Must not be above `version`. | no minimum |
| `poll` | Background intervals in seconds, each clamped to its limits: `attempts` 45 (15–3600), `attempts_live` 300 (45–3600, used instead of `attempts` while that Realtime channel is connected), `solve_all` 60 (15–3600), `solve_all_live` 300 (60–3600, likewise), `settings` 900 (60–86400), `stats` 45 (15–3600), `forum` 90 (15–3600), `forum_live` 300 (60–3600, used instead of `forum` while the forum's Realtime channel is connected), `forum_quiet` 900 (60–21600), `solutions` 1800 (60–86400, how long one solutions index fetch is reused), `update` 900 (60–1800), `db_status` 300 (60–3600, how often the database is rechecked while it is off), `idle` 600 (60–86400, a window without any input for this long stops every poll but `update` until it is used again; Realtime stays). Zero or a negative value is ignored (default), not clamped to the fastest rate. A changed value takes effect at once. A timer tick is skipped when the same work already ran less than an interval ago (tab return, Realtime ping), so a catch-up isn't repeated seconds later. | values shown |
| `off` | `realtime`: no Realtime connections; everything runs on its `poll` interval. `forum_posting`: the forum is read-only (no new messages, replies or edits). | nothing off |
| `sync_paused` | `true`: attempts, Solve-All progress and settings stay in each browser and are neither sent nor fetched; deleting an attempt and resetting Solve-All still go through. Removing it syncs every visible tab at once. | `false` |
| `purge_id` | Each browser refills its offline cache once per new value (`sw.js` refills at most once an hour, so a fresh install skips it). | none |

Once a key has shipped, never rename it or change its meaning: tabs on older
builds keep reading the old name.

**One course only.** `site-version.json` is shared, so a change there reaches
both sites. To change one of them (pausing the sync of a course whose database
is down, say), put the same keys in `"siteVersion"` in that course's
`courses/<id>/course.json`; they win over the shared file.

**How to use it**

1. Fill in the placeholder in `site-version.json` (leave `version` alone
   unless this is also a release).
2. Run `python minify.py phys161` (or `phys162`). It stops on a typo or an invalid value and ends
   with a list of what the file will make open tabs do; read that list.
3. Deploy the zip. Visible tabs pick the change up at their next update
   check: within 15 minutes by default (`poll.update`). Hidden tabs make no
   requests at all and apply it the moment they are shown again. New page
   loads start from the last settings this browser saw and correct
   themselves at the first check, a second after loading.
4. To undo, empty the placeholder again and deploy; the default is back
   within one check.

**Which setting for which situation**

| Situation | Setting | Notes |
|---|---|---|
| Release fixes something every open tab must get now | bump `version` and set `min_version` to it | Tabs reload within one check plus the 5-minute countdown; a running timed quiz is never interrupted before it ends or has run 3 h. Only tabs on 12.5.1 or newer read it: older tabs still get the banner and the timed reload (12.4.5+; after 24 h up to 13.2.0, 48 h since), or need a manual reload (12.4.4 and older). |
| Supabase quota running high | `poll` with longer intervals (`attempts`, `forum`, `update` first) | Takes effect at once, also mid-interval. Realtime still delivers changes, so slower fallbacks mostly cost freshness after a missed ping. |
| Supabase or its Realtime service is down or flaky | `off: ["realtime"]` | Drops every live connection; the fallback polls carry on unchanged. |
| Database trouble, or a sync bug | `sync_paused: true` | Work stays in each browser; removing it makes every visible tab sync at once (one catch-up each). |
| Spam wave on the forum | `off: ["forum_posting"]` | Reading, flagging and moderation go on. Server-side bans are still the real defence. |
| A broken file in the offline cache | a new `purge_id` (any new string, e.g. the date) | Each browser refills once; see the costs below. |

**What the safety rules guarantee** (checked in the test below):

- A forced reload (`min_version`, or the 48 h rule) happens at most once per
  outdated version per 24 hours per tab, even when the new code is not
  actually on the server, so a misconfigured release cannot loop. In that
  case the update banner stays up after the one reload, since the newer
  version really is announced but not served.
- `min_version` above the version the server actually serves is refused by
  `minify.py`; if it gets through anyway, it reloads nothing once the
  running version equals `version`.
- A file that can't be read (404, 500, invalid JSON) changes nothing: tabs
  keep the last settings they saw. A file that reads but is not an object
  (`null`, a list) resets every setting to its default. Wrong types and
  unknown names are ignored key by key.
- Settings are remembered in each browser. While `site-version.json` is
  unreachable, a tab keeps the last settings, including a pause, until the
  file can be read again.

**Measured costs** (one visible tab; the test from 2026-10-23, see below):

| Setting | Requests per open tab |
|---|---|
| Defaults, idle | 12 update checks, 80 attempt syncs and 8 forum reads per hour (40 forum reads while the forum is active, 15-min quiet checks otherwise) |
| Every `poll` value at its minimum | about 240 attempt syncs and 60 update checks per hour (3× and 5× the default) |
| Every `poll` value at its maximum | about 1 of each per hour |
| Hidden tab | none |
| A new `purge_id` | about 100 file requests per browser, once. Unchanged files come back as 304 (about 13 KB in total), but each is still a request. |
| A forced reload | one page load; mostly 304 revalidations (about 6 files deployed, more locally) |
| Switching `off: ["realtime"]` on and off | one reconnect per switch back on, nothing more |

**How it was tested.** On 2026-10-23 the site ran from the working tree in
Edge (Chromium), driven by Playwright with a fast-forwarded clock: a local
server served the site with a controllable `site-version.json`, and a mock
Supabase (REST, RPC, Edge Functions and a minimal Realtime WebSocket) logged
every request. Fifteen scenarios covered the defaults, hidden tabs, every
`poll` value at its minimum and maximum, Realtime off and flapping, the
sync pause, `purge_id`, `min_version` with and without a timed quiz,
dismissed banners, malformed files, two tabs and a remembered pause. Two
problems found that way are fixed: a zero or negative interval was clamped
to the fastest rate (now ignored), and every catch-up (tab return, Realtime
ping) was repeated by the next timer tick seconds later (ticks now skip).
Safari and Firefox were not covered.

### Smaller modules

- **Splash** (`js/home/splash.js` + `course/splashes.json`): entries are
  `[text, condition, mandatory?]`. Conditions: `""` always, `M`/`D`/`E`/`N`
  (morning/day/evening/night), `P` (near π time or π day), `NEW` (a brand-new
  visitor: no nickname, claimed or pending, and no attempts on the device; read
  straight from storage, as the splash runs before the forum and stats code),
  plus date codes for holidays defined in `COND_ACTIVE`. `mandatory: 1`
  guarantees the line is shown once on its day, so a new visitor's first splash
  of the day is one of the `NEW` lines. Tapping the badge rolls a new line. After 60 s with no
  activity the bounce eases to a stop, and any activity eases it back, so an
  idle menu leaves the GPU alone.
- **Manual** (`js/screens/manual.js` + `course/manual.json`): an array of sections
  `{ id, icon, title, subsections: [{ id, title, html }] }` with inline LaTeX,
  shown as a collapsible tree and a content pane. A fallback notice appears
  when the JSON cannot be fetched (e.g. a `file://` page). Pages can embed
  live widgets built from the site's own code (listed at the top of
  `manual.js`): the answer field graded by the real checker, and
  `.manual-fig-demo`, whose `<span class="manual-fig-demo-fig" data-fig="…">`
  placeholders (a problem image's path, or `images/manual/<name>` for a
  drawing of `tools/figures/manual.py`) become redrawn figures with their
  real play buttons.
- **Changelog** (`js/screens/changelog.js`): the panel under the landing box, the
  charge-canvas button with the version badge, a "⚡ field lines" cursor effect
  (toggleable; can be off by default via Settings) and a GitHub link. Its
  animation loop runs on the main screen only, the charge redraws at 30 fps, and
  the full-screen overlay stays hidden unless lines are drawn. With reduced
  motion the charge holds still and the splash doesn't bounce.
- **Site footer** (`js/core/site-footer.js`): the logo and "© 2026 <name>", then
  Report a bug (Telegram), Settings, Manual and GitHub (this course's repository,
  `GITHUB_REPO` from `js/core/course-config.js`). Placed once at load after the
  Stats, Solution, Settings and Manual wraps (without its own link on Settings
  and Manual, and with a rule above it on Settings), at the end of `#appPage`,
  and at the end of the forum once "Load older messages" is gone. It is the
  page's last line: those four screens fill the window as a column so it sits
  at the bottom edge, and the body's bottom padding goes while one shows. Its
  own top padding is the only distance to what is above it; on a
  narrow quiz page it leaves room for the timer or Solve-All's score box.
  Hidden in lockdown.
- **Easter egg** (`js/home/easter.js`): Pi Hour (3:14 AM/PM) and Pi Day (14 March).
- **Figure attribution** (`js/maths/fig-attribution.js`): tap-to-toggle `.fig-attr`
  (i) badges inside problem text; Escape or an outside tap closes them.
- **Site visits** (`js/core/site-visits.js`): one fire-and-forget `record-visit`
  call per page load, sharing the forum's `device_id`.
- **Copyright screen** (`js/screens/license.js`, `css/license.css`): opened from the
  "Copyright" link under the changelog button; the statements from
  `#licenseScreen` in `html/screens/license.html`, then the full `LICENSE` text, fetched on
  first use (see [License](#license)).

---

## Lockdown mode (Safe Exam Browser)

An optional way to take a random quiz. Starting one shows a choice on
`#choicePage`: *Ordinary* is the normal quiz, and *Lockdown browser* opens
[Safe Exam Browser](https://safeexambrowser.org) (SEB) with
`seb/<hostname>.seb`, which shows the site full screen and blocks other apps and
sites. *Remember* saves the answer in `study.quizStartMode`, which Settings >
Study can change back. Devices SEB doesn't run on skip the choice. Inside SEB,
`js/exam/lockdown.js` sets `html.lockdown` and `css/lockdown-session.css` hides
everything except the quiz. The pool filter there offers only *Topic* and
*Number*: *Type* and *ML guidance* go by past attempts, which SEB can't see.
After *Check answers* a card offers *New attempt* and *Exit lockdown*.

Only `js/exam/lockdown.js` and `css/lockdown.css` load for everyone. The files in
`LOCKDOWN_SESSION_FILES` load only inside SEB, and `minify.py` packs them into
one bundle of each, so other visitors never download them.

- **Is SEB installed?** A page can't tell, and losing focus proves nothing:
  Windows' "Get an app" popup takes it too. So the link is followed at once, and
  help with *Install* and *Enter lockdown* appears after 10 s, long enough for
  SEB to start, or sooner through *I don't have it installed*. The site, loaded
  inside SEB, sends `opened` on the ticket's Realtime channel, and only that (or
  a collected attempt) takes the normal browser back to the menu.

- **Configs:** `python tools/seb/make_config.py` rewrites `seb/*.seb`. A new host
  goes in that script's `HOSTS` and in `LOCKDOWN_HOSTS` in `js/exam/lockdown.js`.
- **Trying it locally:** run `python serve.py phys161 --port 8000`, port 8000 exactly,
  open `http://localhost:8000/`, and choose Lockdown browser. Save your work first: SEB
  takes over the screen, full screen with no taskbar. To leave, use the exit
  icon in the top bar, or Ctrl+Q if the site won't load (no quit password).
- **Stats:** SEB is a separate browser with no identity, so attempts travel
  through a drop-off. The normal browser puts a random ticket in the SEB link
  (after a second `?`, which is how SEB passes values to the start URL), SEB
  leaves each attempt under it with the `lockdown-dropoff` Edge Function, and a
  database trigger pings the ticket's Realtime channel so the normal browser
  collects it at once. A polling fallback runs only while a ticket has no live
  channel and is still waiting (15 minutes unless SEB reported opening), and
  otherwise a ticket is read at most every 30 minutes, on load or focus.
  The browser keeps a ticket for 8 days, longer than the 7 the server keeps an
  attempt, so a ticket can't expire while its attempt is still waiting. From there the usual sync takes over. Needs migrations 016 and
  018 and that function.
- **Manual:** inside SEB only the page on writing answers remains
  (`lockdownManualSections`), reached by the ⓘ beside each answer box. Solutions
  open after *Check answers* as usual; forum polling and the visit counter are off.
  An [exam handout](#exam-handouts) stays available throughout.
- **Calculator:** the button by the theme controls opens a floating scientific
  calculator (`js/exam/calculator.js`), which keeps its state while hidden. `CalcEngine`
  has no DOM. Typed keys reach it only while it has focus.
- **Limits:** tickets are made up by the browser, so anyone can create them. A
  ticket holds 20 attempts, the table 5,000 rows, and rows go after 7 days.
  When full, only lockdown saves fail until the table clears.
- **Marking:** collected attempts get `locked: true`, stored in
  `quiz_attempts.locked` (migration 017). Stats shows a small lock beside the
  mode. It is a label from the client, like the score, not proof.
- **Look:** the same link carries the colour theme, day or night mode, custom
  colours and font, since SEB can't read the normal browser's storage.
- **Not a security check:** nothing verifies SEB's keys, and grading stays in the
  browser. The Config Key is a checksum of the settings, and these `.seb` files
  are public, so it could not prove a session really ran in SEB anyway.

---

## Solutions editor (`/editor`)

A separate page at `/editor/` for writing a worked solution — text with LaTeX
plus an optional stepped figure in TikZ or SVG — for every problem. It reads the problem
banks live from the same origin, so it always matches the deployed course.

### Access

- The editor is **not linked** anywhere. Holding the site logo for 2 seconds
  (`js/screens/editor-access.js`) opens a small "📘 Editorial" panel with *Open* and
  *Open in new tab*; a normal click still goes to the main menu. Once an editor
  key is stored in the browser, a 📘 quick link appears next to the logo.
- The page asks for a **32-character access key**, which is verified by the
  `solutions-admin` function (`whoami`) before the editor opens. The key is
  stored in localStorage (`<prefix>-editor-key`) only after the server accepts
  it, and removed on sign-out (tapping the `@name` in the top bar) or
  rejection. Keys are per course project.
- The page carries `noindex, nofollow`.

### Access levels

Each key has a level (`solution_editors.level`, migration 013), shown in the
top bar after the two version numbers (`13.3.0 · 1.0.1 · L4`).
`solutions-admin` enforces every rule; the editor only offers what will be
accepted.

| Level | Name | Can |
|---|---|---|
| 0 | Observer | Read everything, drafts included. |
| 1 | Proposer | Write their own solutions; publishing one, and every later edit to a published one, waits for a reviewer. |
| 2 | Author | Publish their own solutions directly. |
| 3 | Reviewer | 2, plus edit anyone's content (its status stays) and approve or reject level-1 submissions. |
| 4 | Full | 3, plus publish, unpublish and delete anyone's, change credit, choose the default. |

At every level, 0 included, an editor may **delete their own** solutions.
"Own" is `owner_id` (who created it), never the credit. Lowering someone to
0 stops their writing while keeping that right; revoking a key ends both.
Fields of a version the editor can't change are read-only (text can still be
selected and copied), and the editor's own text tools (snippets, Tab, Enter,
paste, the SVG window) refuse to write there too.

### Layout

- **Top bar**: logo (back to the site), sidebar toggle, title, `@editor-name`
  (sign-out) with the site identicon of the nickname signed in on the main
  site in the same browser, the version label (`site · editor · L<level>`),
  themes and day/night.
- **Sidebar**: quizzes as collapsible groups of problems (retired ones
  included), each marked with its state; **Mine** (count only your own
  solutions), a filter for "problems with work" and *Others* (other people's
  solutions, yours there or not; one filter at a time); *Check all*, *Editors*
  and, for reviewers, *Reviews (N)* at the bottom.
- **Problem bar**: problem key, state pill (opens the state panel), *Hide
  figure*, and *Problem* (shows the problem text and accepted answer).
- **Versions strip** (under the problem bar, when there is a choice): every
  solution of the problem, ★ on the default, and *+ My version*.
- **State panel**: current state, sync state, last saved, author, review
  (when there is one), "problem changed since" (one per line), and the
  actions *Publish*, *Save draft*, *Unpublish*, *Make default*, *Approve*,
  *Reject…*, *Load submitted edit*, *Load from database…*, *Clear this
  problem…*, *History…*, *Check state* (reads the row again and updates the
  panel and the sidebar dot without touching the fields), *Export all as
  JSON*. Buttons the key's level can't use are off or hidden.
- **Split view**: inputs on the left (TikZ or SVG, captions, solution), previews on
  the right (figure with step viewer, solution). The divider is draggable,
  keyboard-resizable and resets on double-click; the layout stacks vertically
  on narrow screens.

### Figures (TikZ)

- The figure is TikZ code compiled **in the browser** by TikZJax, with a
  preamble added automatically (viewable under "Preamble"): packages
  `amsmath, amssymb`; libraries `arrows.meta, calc, positioning, angles,
  quotes, patterns, intersections, decorations.markings,
  decorations.pathreplacing, decorations.pathmorphing, shapes.geometric`; the
  site-wide macros; and the theme colors below.
- **Colors** follow the reader's theme. Black (default, also `ctext`) maps to
  the text color, `c1`/`c2` to accent 1/accent 2, `c3`/`cbg` to the page
  background and `c4`/`csurface` to the card background (useful as a fill to
  knock out what lies behind a label). TikZJax writes them as `#000`,
  `#ff0001`…`#ff0004`, and `css/figure.css` maps those values to CSS
  variables, so stored SVGs never need recompiling when a theme changes. The
  🎨 Colors button previews them in every theme.
- **Steps**: `\onstep{N}{…}` shows its content from step N on. The highest N
  sets the step count (max 12); every step is compiled separately with
  `\thestep` set, and each step gets its own caption. The site cross-fades
  between steps.
- Everything is kept inside `\useasboundingbox`; anything outside is clipped.
  `\useasboundingbox` itself only sets the picture's size, so `figNormalizeSvg`
  wraps each figure's drawing in a clip set to its viewBox; without it,
  paths drawn past the box showed beside a tall figure whose height is capped
  (the SVG element keeps the full width).
  The preview applies the same crop and size cap as the site.
- **Scale** (0.25–2, default 1) changes the displayed size of the stored SVG
  without recompiling.
- **Compile cache**: every compiled step is also kept in IndexedDB
  (`<prefix>-tikz-cache`, newest 300 steps), so reopening a problem, reloading
  the editor or the manual's examples show figures without running TeX. Keys
  are a hash of the build stamp, the step and the source, so an edit or a
  changed setup simply misses the cache. Hashing is plain JavaScript (no
  `crypto.subtle`), so it also works on a plain `http://` address.
- **Build stamp**: worked out automatically from the packages, libraries and
  preamble, the SVG clean-up code (`figNormalizeSvg` and its helpers in
  `js/maths/figure.js`), TikZJax's scripts (`tikzjax.js`, `run-tex.js`, read back as
  loaded) and `FIG_BUILD_VERSION` (`editor/editor.js`, bumped by hand only for
  TikZJax's TeX data: `core.dump.gz`, `tex.wasm.gz`, `tex_files`). If the
  scripts can't be read the stamp is unknown: nothing is stamped or flagged
  and the persistent cache is skipped. `js/maths/figure.js` is minified for
  deployment, so a local editor and the deployed one have different stamps.
  Each saved TikZ figure stores it as `figure.build`, only when its SVGs were
  compiled under the current setup. The state panel's *Figure setup* row
  (with a *Rebuild figure* button) and *Check all* show figures built under
  another setup, or before stamps existed; readers only get stored SVGs, so
  those keep the old output until rebuilt.
- Compiles run in a queue with a per-source SVG cache and a 90 s timeout. On
  a TeX error, the first `!` line and its source line are shown, with the full
  TeX log available, and a *Go to line N* button that scrolls the TikZ box to
  that line and flashes it. TeX's `l.N` is mapped to the box's own numbering
  (TikZJax puts the preamble on the lines before the code); for an error
  inside a multi-line argument such as `\onstep{N}{…}`, which TeX reports on
  the closing brace, the tokens in TeX's context are looked up further up.
- The TikZ and SVG boxes show VS Code-style line numbers (the caret's line
  brighter); `edHighlight(textarea, lang, { lineNumbers: true })` in
  `editor/highlight.js`. *↩ Wrap* wraps long lines instead of scrolling
  sideways, one choice for both boxes and every problem (`<prefix>-editor-wrap`).
  While wrapped, each number sits on its line's first row and takes the
  line's full height, measured on a hidden copy of the text at the same width
  and font; *Go to line* uses the same measurements.
- At save time each SVG is normalized (`figNormalizeSvg`: canonical colors,
  fixed sizes removed, the drawing clipped to its viewBox, ids prefixed so
  several inline SVGs never collide).

### Figures (SVG)

The **TikZ / SVG** switch above the figure box picks how a problem's figure is
written (TikZ by default). Each kind keeps its own text, so switching loses
nothing. Only the selected kind is compiled and shown to readers, but both
texts are saved with the row (a change to either one counts as unsaved), and
a saved figure reopens in its kind. The logic is in `editor/svg-figure.js`.

- **Body only**: the shapes, no `<svg …>` header, since every drawing app
  writes a different one. A whole pasted file works too (its header is
  ignored). Parsing is lenient (HTML parser in an inert `<template>`), so
  Inkscape's `inkscape:`/`sodipodi:` markup is fine.
- **Box**: fitted automatically to what is drawn (stroke widths, arrowhead
  markers and text included, with margin; the site then crops tighter, as for
  TikZ). The optional *Crop box* field (`x y width height`) clips instead, like
  `\useasboundingbox`.
- **Colors**: `#000` text, `#f00` accent 1, `#00f` accent 2, `#eee` card
  background (also `c1`–`c4` and the stored `#ff000N` values). They are
  converted to the same stored values TikZ figures use. Any other colour
  stays fixed: the editor warns about it, lists it in pre-publish checks, and
  *Layers & colours* maps it to a theme colour.
- **Steps = layers**: top-level groups, first in the file = step 1, each
  adding to the one before. `<g data-layer="Name">` marks a layer; without
  any, Inkscape layers (`inkscape:groupmode="layer"`), then any top-level
  `<g>`, are used. `data-steps="n"` gives a layer n steps of its own and
  `data-step="r"` on an element inside it shows that element from the
  layer's r-th step. Elements outside every layer are always shown; a hidden
  layer (`display="none"`) is left out. Captions are labelled with the layer
  names.
- **Cleaning** before storing: `style=""` and `<style>` classes become
  presentation attributes, `<use>` becomes copies, prefixes, classes, event
  handlers, images and hidden parts are removed, and black becomes the default
  fill. Everything put on screen goes through DOMPurify first.
- **Layers & colours** (button next to 🎨 Colors): a window listing every
  layer and element with a preview (hovering a row highlights it, step buttons
  show the figure up to a step). It can hide, rename, reorder, add and delete
  layers (a layer with everything in it), set a layer's step count and each
  element's step, move or delete elements (moving keeps their position and
  inherited styling) and map fixed colours. A mapped colour stays listed,
  set to what it became, so it can be re-mapped or put back with *Keep
  fixed*: the original is remembered in the source (`data-was-fill="…"`, or
  a `was …` comment in a `<style>` block; stripped from stored figures).
  Captions can be edited under the preview (all steps, or the chosen step's
  with its rendering). Every change is written into the SVG text as one
  edit; Ctrl+Z / Ctrl+Shift+Z (and Undo / Redo) step back and forth inside
  the window, and the text box's own Ctrl+Z works too.
- Stored as `figure = { kind: "svg", svgSrc, svgBox?, tikz, steps, scale? }`
  (a TikZ figure has no `kind`, and carries `svgSrc` only when there is SVG
  text too); the site uses only `steps`, whichever kind made them.

### Solution text

Plain text with `$…$`, `\(…\)`, `$$…$$`, `\[…\]` and environments, rendered
exactly as on the site (`renderSolutionInto`). Both code boxes offer
**snippets** in VS Code style: typing a prefix shows suggestions (↑/↓ to
choose, Tab or Enter to insert, Esc to close, Ctrl+Space lists everything),
with `${1:…}` tab stops visited by Tab/Shift+Tab. The TikZ list covers
pictures, bounding boxes, arrows, nodes, blocks, axes, inclines, angles,
ground/wall hatching, springs, braces, dimensions, `\onstep`, loops and
scopes; the solution list covers math blocks (`$$`, `equation`, `align`),
`aligned`, `cases`, fractions, roots, the derivative macros, integrals,
accents, brackets, units, relations and Greek letters. Outside a suggestion
list or tab stops, Tab indents like a code editor (two spaces at the caret,
or every selected line) and Shift+Tab outdents. Enter keeps the line's
indentation; on a line that is only indentation it removes one level instead
of starting a line, until none is left (Shift+Enter is a plain line break).

The TikZ, SVG and solution boxes are **syntax-coloured** (`editor/highlight.js`):
a `<pre>` with the textarea's own classes is drawn behind it and the
textarea's text is transparent, so typing, selection, undo and snippets are
untouched. Commands, environment names, options, numbers, math regions and
`%` comments (SVG: tags, attributes, values, comments, with the `data-layer`/
`data-step(s)` attributes picked out) get theme colours softened toward the text colour (`.ed-hl` in
`editor/editor.css`); only colour changes, never width.

### Several solutions per problem (versions)

- Each editor has at most one solution per problem; the site shows them as
  tabs (see [Worked solutions](#worked-solutions-site-side)). Exactly one
  published solution per problem is the **default**, kept by migration 013's
  triggers whatever writes the row: the first one published becomes it, *Make
  default* (level 4) moves it, and unpublishing or deleting it promotes the
  oldest remaining published one.
- The **Versions strip** lists them (`You`, `@name`, `★` = default, `· draft`,
  `· in review`). A problem opens on your own version, else the default.
  *+ My version* (shown while you have none there) opens an empty window of
  your own; publishing it adds a tab, never the default.
- **Switching tabs loses nothing and asks nothing**: unsaved changes are
  set aside for the version they belong to and come back when you switch to
  it (`•` on a tab = changes kept). Which version each window holds and the
  kept changes are stored in `<prefix>-editor-versions`, so a reload opens the
  same version with its own text. Rows already read are reused, so switching
  back is instant.
- **Mine** (sidebar, `<prefix>-editor-mine-only`): the dots, the filter and
  Alt+N count only your own solutions, so a problem with only someone else's
  counts as open work. Off, a dot stands for the version you work on there.

### Reviews

- A level-1 editor's **Submit for review** saves the row with status
  `review` (invisible to readers). Their edit to an already published
  solution leaves the row as it is; the edit waits in `solution_reviews` and
  readers keep the published version until it is approved.
- Reviewers (level 3+) see *Reviews (N)* in the sidebar and, on the
  solution, the review line with *Approve*, *Reject…* (a note for the author,
  typed in the state panel; Ctrl+Enter rejects) and *Load submitted edit*
  (puts a pending edit into the window to read).
- A decision is about what the reviewer read: if the author resubmitted or
  saved since, nothing is decided and the new version is shown. Nobody below
  level 4 decides on their own submission. Approving draws the solution's
  link preview (level-1 authors can't set one themselves).
- The author sees the outcome on their solution ("rejected by @name: …").
  A rejection keeps the note until they resubmit.

### Saving, publishing and conflicts

- A row is a **draft** (visible only in the editor), **in review** (level-1
  submissions, also editor-only) or **published** (visible on the site).
  *Unpublish* returns it to draft.
- **Clear this problem…** asks whose solution to delete, from any tab:
  *Delete mine*, and for level 4 one button per other version. A deleted
  solution goes with its link preview, its pending review and the changes
  kept for it in this browser; the window then opens what is left. With
  nothing stored that you may delete, it only empties an unsaved window.
- Every save stores `problem_hash` (SHA-256 of text, answer and units, first 32
  hex chars — `problemHashOf` in the editor and `solutionProblemHash` on the
  site must stay identical).
- Publishing is the only way a solution reaches the site; a row whose problem
  disappeared from the quiz files (deleted rather than retired) is reported
  as an orphan by *Check all*.
- Saves send the `updated_at` last seen. When another editor saved in between,
  the server answers **409** with the current row and nothing is overwritten;
  the editor then offers *Load theirs*, *Overwrite with mine* (saves again
  against their version) and *Preview*.
- **Asked before replacing** a stored version that isn't simply your own
  draft: publishing over the published version (*Replace published*), saving
  a draft over it, which takes it off the site (*Unpublish and save*), and
  saving over another editor's draft (*Overwrite*). *Load from database…*
  asks too.
- **Preview** (on all of these) opens both versions side by side: this window
  on the left, the stored one on the right, each headed with whose it is and
  when it was saved; then the figure with every step and caption, and the
  solution, each section marked *same* or *different*. The confirmation's
  buttons are repeated at the bottom.
- **Pre-publish checks** (warnings, "Publish anyway" is always offered): empty
  solution, unbalanced `$`, `$$`, `\[ \]`, `\( \)`, braces or
  `\begin`/`\end`, captions without a figure step, partially captioned steps,
  and a problem changed since the last save. Publishing is refused while a
  figure is still compiling.
- **Credit** (level 4 only; everyone else's solutions are credited to them
  and keep that credit): every publish asks "Who wrote this solution?" — the signed-in
  editor is preselected (Enter publishes), the row's current credit comes
  next ("latest publish"), then every other active editor; Esc cancels. The
  chosen editor becomes `author` (shown on the site as "Solution by @name",
  with their link); the server only accepts an active editor's name. Drafts
  keep the existing credit. `saved_by` is always whoever's key saved, and is
  what *By:* and the overwrite/conflict warnings show (*By:* adds "credited
  to @name" when the two differ). While the published version matches the
  window, the Publish button reads *Change credit…*: the same question, then
  the `set-credit` action, which changes only `author`/`author_link` (never
  the content) and is refused if the row changed since it was loaded. The
  credit is stored as the editor's id (`author_id`, migration 014), so
  renaming an editor in `solution_editors` carries over to all their
  solutions.
- **Ctrl+S** re-publishes a published solution, or saves anything else as a
  draft, asking first in the cases above (a toast points to the state panel).

### Link previews

A shared solution link previews as a picture laid out at 1920×1080. It is
stored twice: as a 1280×720 JPEG for link previews (~100 kB) and as a
3840×2160 WebP, the poster readers can download (~240 kB, 400 at most) (`editor/share-card.js` + `.css`), always in the
Chalkboard colours, like the site preview: the logo, name and course code on
top; `Set #3 | Problem 143` large at the bottom, with the problem's condition
under it; and behind them, tilted and fading out above the title, the
figure's last step. The condition steps down from 46 to 34 px to fit, is
capped at 680 visible characters, and is trimmed word by word if it still
overflows. The figure takes the room the words leave, as large as it fits
beside the brand or under it.

A solution without a figure gets its own formulas there instead, up to four,
scattered in places that never overlap: first the formulas in symbols, then
the ones with numbers put in, then the given values. Formulas too long to be
read are left out, and fewer formulas are drawn larger. The final answer is
cut from these and shown only as a last resort, when there are fewer than
three others. A solution with no formula at all shows its opening lines.

A solution that isn't its problem's default also shows **"Solution by
@name"** beside the title (its credited author), and its link's title becomes
`Set #3 Problem 143 | Solution by @name | Impulse`; the default names nobody.

- **When:** as part of publishing. The picture is drawn from the content
  being published first ("Publishing… drawing the link preview"), then sent
  in the same `save` request, which stores both together. If only the
  picture fails, the solution is still published and the message says so.
  *Rebuild figures* redraws the picture of each published one it re-saves.
  A level-1 submission draws none; the reviewer's editor draws it on
  approval.
- **The name follows the default:** each card stores whose name it shows
  (`share.by`, null on a default). When the default moves (*Make default*,
  or an unpublish or delete promoting another) or an alternative's credit
  changes, the affected cards are redrawn straight away; a card that still
  shows the wrong name counts as out of date.
- **Check all** lists published solutions whose picture is missing, drawn
  from an older version, from an older design (`ShareCard.DESIGN`; bump it
  after changing the card's look), or showing the wrong name, with **Make N
  link previews**. Reviewers and full editors get every version listed;
  others only the solutions they may redraw. Up to twelve are in progress at
  once (`CARD_LANES`), each from reading its row to storing its files: some
  wait for the server while others are compressed, and only the layout
  (MathJax, in the page) takes turns. All 612 of PHYS 161 take about two
  minutes.
- **Switching problems while saving:** everything a save or publish needs is
  taken when it starts, so opening another problem never changes or stops
  it. Its buttons stay off until it finishes; the result shows in the state
  panel, or as a toast if another problem is open by then.
- **How:** the card is laid out off-screen, copied into an SVG with just the
  styles and font files it uses, and drawn at 4K from that
  (`ShareCard.draw`, about 50 ms). Compressing both files takes longer, so
  workers do it, on every processor core but one. The Google fonts'
  stylesheet is fetched once, as it can't be read off the page.
- **Stored** by `solutions-admin`'s `share-card` action (migration 012): the
  JPEG in the public `share-cards` bucket under a new name each time
  (`<problem_key>-<id>-<ms>.jpg`; the old one is deleted), and
  `{ image, poster, title, description, for, design, by }` in
  `problem_solutions.share` (`for` = the `updated_at` it was drawn for). With
  a publish it is written with the row; `share-card` writes it only if the row
  is still that published version, never touching `updated_at`. Title: `Set #3 Problem 143 | Solution | Impulse`;
  description: the condition as plain text (maths turned into symbols,
  superscripts and subscripts), up to 200 characters.
- **Test view:** `/editor/share-card.html?key=q3_P148i` draws any problem's
  card from its published solution (◀ ▶ step through them; *No figure*,
  *Longest* and *JPEG* to try the other cases and the stored picture).

### Drafts and local history

- Field contents are kept per problem in localStorage (`<prefix>-editor-drafts`,
  debounced, flushed on tab hide/close), so nothing typed is lost on reload,
  sign-out or update.
- **History…** lists earlier versions kept **only in this browser**
  (`<prefix>-editor-history`): one on every save/publish, one before anything
  replaces the fields (load from database, clear, restore), and one every 10
  minutes while typing; identical consecutive versions are stored once. Up to
  30 per problem and 400 in total. Figures are stored as source (TikZ and
  SVG text) and recompile on restore.
- Each version has **Preview**: the compare window (see above) with this
  window on the left and that version on the right, headed with its label and
  when it was kept. Its figure is built for the preview (SVG at once, TikZ
  through the normal TeX queue); *Restore* is repeated at the bottom.

### Other editor tools

- **Check all**: re-reads every stored row and lists stale solutions (problem
  changed), figures not built with the current setup, published, drafted,
  orphaned (no matching problem) and locally unsaved work; each line selects
  that problem. *Rebuild N figures* (and *Rebuild figure* in the state panel,
  for the open problem) recompiles those figures from their saved TikZ and
  saves them back with the same status, text, captions, credit and
  `problem_hash`. Skipped and listed: rows saved meanwhile by someone else,
  rows credited to a revoked editor, figures whose step count changed (their
  captions would land on the wrong steps), and everything once the editor
  window is outdated. Rebuilds compile step by step behind the live preview,
  and Check all is disabled while one runs. Check all also refreshes the
  index, showing work published by another editor meanwhile. Each line
  opens that problem (on that version, for someone else's link preview). It
  only runs when clicked.
- **Full preview**: shows the solution as currently written (saved or not)
  on the site's real Solution screen, in an overlay over the editor. The
  site page (`/?solutionPreview=1`) gets the solution from the editor by
  `postMessage`; nothing is stored.
- **Editors**: active editors and their links.
- **Export all as JSON**: `{ rows, reviews? }`, every solution of every
  problem (reviews with their content for level 4), as a backup file.
- **Keyboard**: Alt+↑ / Alt+↓ previous/next problem (respecting the filter on),
  Alt+N next problem with no work (with *Mine* on: none of yours).
- **Version label**: both numbers of `site-version.json` at load, then the
  key's access level once the server has confirmed it (`13.3.0 · 1.0.1 ·
  L4`; the tooltip spells them out). When either number moves on, that part
  turns red ("(outdated)!") and a tap reloads after purging the
  service-worker cache (drafts are kept).
- **Manual** (📖 in the top bar, also reachable at the key gate): the
  practice site's manual layout (`css/manual.css`) with editor-only content
  from `editor/manual.json`. Its live examples run on the editor's own
  engines: TikZ through the editor's compile queue (`window.edCompileTikz`),
  SVG through `svgfBuild`, solution text through `renderSolutionInto`
  (`.edm-demo[data-demo="tikz|svg|sol"]` in the JSON). The open page is kept
  until reload; Esc closes it.
- **Offline stand-in**: replacing `/editor/store.js` with
  `/editor/store-mock.js` in `editor/index.html` runs the editor with
  localStorage instead of the database (same API, marked "offline stand-in").

### Managing editor keys

Editor management needs the `SOLUTIONS_ADMIN_KEY` secret and is done by
calling `solutions-admin` directly (the `x-admin-key` header is accepted as an
alternative to `admin_key` in the body):

```bash
curl -X POST "https://<project>.supabase.co/functions/v1/solutions-admin" \
  -H "Content-Type: application/json" \
  -H "apikey: <publishable key>" -H "Authorization: Bearer <publishable key>" \
  -d '{"action":"create-editor","admin_key":"<admin key>","name":"someone","link":"https://t.me/someone"}'
```

| Action | Body | Effect |
|---|---|---|
| `create-editor` | `name`, `link?`, `level?` (0–4, default 0) | Returns a new 32-hex key **once**; only its salted, peppered hash is stored. |
| `set-editor-level` | `name`, `level` | Changes an active editor's [access level](#access-levels). |
| `set-editor-link` | `name`, `link` (`""`/`null` clears) | Sets the http(s) link behind "Solution by @name"; a trigger (migrations 009/014) updates `author_link` on that editor's existing rows. |
| `revoke-editor` | `name` | The key stops working immediately, including for deleting their own solutions; the row is kept so past solutions keep their author. |

A lost key cannot be recovered: the editor is revoked and a new one created.

The same can be done in Supabase's Table Editor (`solution_editors`): edit
`level` (0–4; anything else is refused), set `revoked_at` to now to revoke,
or edit `name` to rename (their solutions follow, migration 014). Never edit
`key_hash` or `key_salt`. After a rename, *Check all* redraws the link
previews that showed the old name.

---

## Database (Supabase)

The schema is Postgres + Row Level Security. A course's project is built by
running `superbase/migrations/` **in order** in the SQL editor of a fresh
project, or `superbase/migrations/ALL.sql` alone (all of them folded into one
script; never both). `superbase/database.sql` is an old context-only dump,
superseded and never meant to be run.

**Moving a course to another Supabase project** (other region or account):
follow [`superbase/dev/MIGRATION.md`](superbase/dev/MIGRATION.md) — schema,
secrets, Edge Functions, a verified data copy and the site switch, with
about 5 minutes of read-only site. The tools it uses are in `superbase/dev/`.

| Migration | Adds |
|---|---|
| `000_initial_schema_consolidated.sql` | The entire base schema — tables, indexes, the `forum_messages_public` view, RPCs, the attempt-counter trigger and RLS — reconstructed and verified against the live phys162 database. |
| `001_device_secrets.sql` | `device_secrets` (see [Device ownership](#device-ownership-device_secret-and-tokens)). |
| `002_app_variables.sql` | `app_variables`, a key/value table for small state shared across Edge Function calls (Gemini cooldowns). |
| `003_attempts_realtime_broadcast.sql` | The "anon can receive broadcasts" policy on `realtime.messages`, and a trigger pinging `attempts:<identity_id>` on any attempt change. |
| `004_solve_all_realtime_broadcast.sql` | Trigger pinging `solveall:<identity_id>:<quiz>_<s\|c>` on progress upserts (needs 003's policy). |
| `005_solve_all_device_id.sql` | `solve_all_progress.device_id`, included in the ping so a device can ignore its own echo. |
| `006_site_visits_realtime_broadcast.sql` | Statement-level trigger pinging `site-visits` on new visits. Dropped again by 024. |
| `007_gemini_table.sql` | `gemini_debug_log` (RLS on, no policies; written by `post-message`). |
| `008_problem_solutions.sql` | `problem_solutions` (anon may read published rows only) and `solution_editors` (no policies). |
| `009_editor_links.sql` | `solution_editors.link`, `problem_solutions.author_link`, and the trigger that keeps them in sync. |
| `010_solution_credit.sql` | `problem_solutions.saved_by` (who saved last), so `author` can be the credited editor. Run before deploying the `solutions-admin` that writes it. |
| `011_settings_sync.sql` | `settings_sync` (one row per identity, RLS on, no policies), `merge_settings_sync()` (per-setting merge, bumps `rev` only on a real change) and the trigger pinging `settings:<identity_id>` with `{rev, device_id}`. Run before deploying `sync-settings`. |
| `012_share_cards.sql` | `problem_solutions.share` (the link-preview picture's name, title, description and what it was drawn from) and the public `share-cards` storage bucket (JPEG only, 2 MB). Run before deploying the `solutions-admin` that writes it. |
| `013_solution_levels_and_alternatives.sql` | `solution_editors.level` (0 observer … 4 full; existing editors set to 4), several solutions per problem (`problem_solutions.id` primary key, `owner_id`, `created_at`, `is_default`; one per author per problem), the triggers that keep exactly one default per problem, status `review`, and `solution_reviews` (pending edits and review notes; no policies). Deploy together with the `solutions-admin` that uses it. |
| `014_solution_author_id.sql` | `problem_solutions.author_id`: the credit as an editor id (`author`/`author_link` stay as a copy of that editor's name and link). The 009 trigger now matches by id, so renaming an editor carries over to their solutions (and to `saved_by`); a trigger re-links `author_id` when `author` is changed without it. Run before deploying the `solutions-admin` that writes it. |
| `015_forum_view_security_invoker.sql` | `forum_messages_public` reads with the visitor's rights (`security_invoker`), fixing Supabase's "Security Definer View" warning; visitors may read `identities.id`, `nickname`, `avatar_svg` (never `pin_hash`/`pin_salt`), only for people who have posted. |
| `016_lockdown_dropoffs.sql` | `lockdown_dropoffs`: finished lockdown attempts waiting for the normal browser (RLS on, no policies). |
| `017_quiz_attempts_locked.sql` | `quiz_attempts.locked`, the lock beside an attempt in Stats. Run before deploying the `sync-quiz-attempts` that reads it. |
| `018_lockdown_dropoffs_realtime.sql` | Trigger pinging `lockdown:<ticket>` when an attempt lands, so it's collected at once. |
| `022_share_posters.sql` | Lets the `share-cards` bucket take WebP too, for the 4K posters. Run before deploying the `solutions-admin` that stores them. |
| `023_stats_panel_quiz_counts.sql` | `get_stats_panel` also returns the two quiz counts, so the Stats panel makes one request instead of three. Before or after the site deploy; the site works either way. |
| `024_record_site_visit.sql` | `record_site_visit()`: a visit and the device's last-seen time in one call; drops 006's ping. Run before deploying `record-visit`. |

**Tables**

| Table | Purpose |
|---|---|
| `forum_messages` | Forum posts — global or per-problem, reply threading, edit and flag state. Publicly readable. |
| `identities` | Claimed nickname + PIN hash/salt, failed-attempt lockout. |
| `identity_devices` | Links `device_id`s to an identity (multi-device). |
| `forum_flags` | Flag log, used for the per-device rate limit. |
| `site_visits` / `site_device_sightings` | Visit counters (`record-visit`). |
| `device_bans` / `identity_bans` | Rolling red-flag counters and escalating posting bans. |
| `quiz_attempts` / `quiz_attempts_counter` | Synced Random N attempt log + increment-only counters (deleting an attempt never lowers the totals). |
| `lockdown_dropoffs` | Lockdown attempts waiting under a ticket: deleted once collected, and after 7 days otherwise. Only `lockdown-dropoff` reaches it. |
| `solve_all_progress` | Per identity, per quiz, per mode Solve-All status map (`data: null` = reset tombstone). |
| `push_subscriptions` | Web Push subscriptions by device / identity. |
| `device_secrets` | Salted + peppered hash of each device's secret. No policies. |
| `app_variables` | Small cross-invocation state. No policies. |
| `gemini_debug_log` | One row per notable step of an `@gemini` attempt, for diagnosing silent failures. No policies. |
| `problem_solutions` | `problem_key`, `solution`, `figure` (`{ tikz, steps: [{ svg, caption }], scale }`, plus `kind`/`svgSrc`/`svgBox` for SVG figures), `status`, `author` (credited editor's name, a copy), `author_id` (the credit, by id), `author_link`, `saved_by` (who saved last), `problem_hash`, `updated_at`, `id`, `owner_id` (who created it; "own" means this), `created_at`, `is_default` (one per problem). `status` is `draft`, `review` or `published`. |
| `solution_editors` | Editor name, key hash/salt, link, `level` (0–4), `revoked_at`. No policies. |
| `solution_reviews` | One open review per solution: a proposed edit to a published row (or none, for a new submission), its state and review note. No policies. |

**RPCs**: `get_author_stats(p_author_name)`, `get_unique_participants_count()`,
`get_stats_panel(p_device_id)`, `get_total_quiz_attempts()`,
`get_my_total_quiz_attempts(p_device_id)`.

**Realtime**: Realtime must be enabled for the project. Broadcast (003–006)
needs no publication (visits no longer ping, see 024); the forum's Postgres Changes subscription requires
`forum_messages` to be part of the `supabase_realtime` publication.

---

## Database offline

The database gets paused between semesters, and there is nothing to set: the
site works it out. A paused Supabase project has no DNS record, so a browser
sees "Failed to fetch", the same as a dead network, and the 540 status in
Supabase's docs never arrives (measured 2026-11-07). So after a request to
Supabase fails, `js/core/db-status.js` asks `/db-status`, a Pages Function that
probes the database and, if the host doesn't answer (or Cloudflare answers 530
for it), looks the name up in DNS. It says `paused` only on proof (a 540, or
NXDOMAIN; a deleted project looks the same), and `down` for anything else that
fails. The answer is kept at the edge for 60 s.

`dbOffline()` is true for `paused` at once, and for `down` once a second check a
minute later agrees. While it is true, `html.db-offline` is set, which shows
every `.db-offline-box` and lets the CSS hide what can't work. `/db-status`
failing, or answering `up`, means the trouble is on the viewer's side: nothing
changes and the usual "check your connection" text stays.

The logo shows it too (`js/top-bar/logo-offline.js`): the cube's picture is swapped for
a red one in three shades, during a tumble so the swap can't be seen, and
"Limited (DB lost)" flies out of it to sit under the course name, L under L.
Every logo animation runs on the same elements, so they all go on in red.

| Feature | With the database off |
|---|---|
| Quizzes, Solve-All | Work. Attempts and progress wait on the device (`siteSyncPaused()` is true for `paused`), and go up by themselves once it is back |
| Registering | New accounts are made on the device and registered later: see [Signing up while it is off](#signing-up-while-it-is-off). Logging in to an existing account waits. Without a usable `nickname-hashes.json` the nickname step is skipped and attempts wait until a name exists |
| Lockdown | **Refused**, on any problem and not only a confirmed one: an attempt that can't reach the drop-off is lost when SEB closes. `openLockdownView()` asks first and offers an ordinary quiz. Inside SEB the Start button goes away. Also refused for an account made offline until it is registered |
| Forum | Box; composer, filters, search and alerts hidden. Messages this tab already loaded stay |
| Stats | Box. The attempt log is local and still works |
| Solutions | Read from the copy kept with the site: see [Solutions while it is off](#solutions-while-it-is-off). Without one (a zip upload, an older deploy), the button shows on every problem and opening one gives this browser's stored copy, however old, or the box |
| Editor | Box on the key screen and over the app. Drafts stay in the browser; saving fails with a one-line reason |
| Settings sync, push, visit counter, Realtime | Sync waits, Realtime is off, the rest fails quietly |
| Go offline | Works, but the download has no solutions (listed as failed) |

Starting lockdown and a new device registering are the only things that ask
`/db-status` while the site is healthy. Without the Pages Function (a zip upload,
a local copy) the check reads as "up" and the site behaves as before.

### Signing up while it is off

`js/account/offline-account.js`. A new device checks the nickname it wants against
`nickname-hashes.json`, which `minify.py` fetches at every build from this
course's own database (`nickname_hashes()`, migration 019): the first 20 bits of
`sha256(salt:nickname_lower)` per name, with a random salt per database, so the
file can't be read back into names. About 1 free name in 500 reads as taken.
The file names its course and Supabase project, and the page ignores one that
isn't its own.

If the name reads as free, the account is made on the device with a PIN made
there too, and kept as a "pending" account: quizzes run, attempts wait
(`synced:false`), the forum is read-only, lockdown is refused. When the
database is back it is claimed with `claim-nickname`'s `offline_created` mode,
which takes the device's PIN and, for a taken name, answers `taken` without
ever trying that PIN on the owner's account. A taken or refused name puts a
rename window in front of Quizzes and Solve them all (with "it's mine: log in");
a pending account older than a week (the site server's clock, from the `Date` header)
gets a window with a ready message for the admin instead.

The name rules live in `js/account/nickname-rules.js`; the same block is copied into
`claim-nickname.ts` and the build stops if the two differ. Names are compared
after NFC and trimming.

The build stops if the database doesn't answer and there is no earlier list for
the same course and project (kept in `%LOCALAPPDATA%/impulse-minify/`).
`--no-nickname-hashes` builds without one, which turns offline sign-up off.
`--deploy` sends the build to the course's own Pages project (`pagesProject` in
`js/core/course-config.js`), and stops if the course has none.

### Solutions while it is off

`cloudflare/functions/solutions-copy.ts` hands out every published solution as
of the last deploy. The copy is part of that function, so it is never a file of
the site that could be downloaded past a check. `minify.py --deploy` reads the
rows from the course's database with the columns Go offline downloads
(`SOLUTIONS_ROW_COLUMNS` in `js/screens/solutions.js`), drops each figure's TikZ source
(the page draws only the compiled steps), compresses them with brotli quality 5
(through Node, which wrangler needs anyway) and writes
`cloudflare/shared/solutions-copy.bin` (empty in the repository). For PHYS 161
that is 316 solutions, 11.7 MB, in 425 KB. Without a database answer it reuses
the last copy for the same course and project
(`%LOCALAPPDATA%/impulse-minify/`); with none at all it deploys without one and
says so.

The function checks the database itself, with `databaseState()` from
`cloudflare/shared/database.ts`, and answers a plain 404 while it is up, whoever asks, so the copy
can't be read then. While it is off it sends the copy still compressed, with
`content-encoding: br` (the browser unpacks it, the function never does;
`encodeBody: "manual"`), and nothing caches it (`no-store`). A
client that doesn't accept brotli gets 406.

The page (`js/screens/solutions.js`) asks for it only when `dbOffline()` is already
true, and only once a solution is wanted (one opened, the Solution list, or the
Copyright screen's authors): asking never starts a status check of its own. It
reads it once per page, keeps it in memory only, and drops it when the database
comes back. Its rows then serve as the index, so only problems with a solution
show the button. Go offline's download comes first while its window runs.

## Edge functions

All are deployed with auth mode **"publishable"** and **"Verify JWT with legacy
secret" OFF**. Client code never writes to Postgres directly — these functions
stand between the public key and the database. Request bodies carry
`device_id` + `device_secret` (plus the optional tokens below).

Code that several functions need is in `superbase/edge-functions/_shared/`:
`device-auth.ts` (the proof that a request comes from the device it names, and
both tokens), `cors.ts` (what browsers may send, and for how long they
remember it, so most calls skip the extra OPTIONS request) and `basics.ts`
(`isUuid`, `sha256Hex`, `randomHex`). Import it as
`./_shared/<file>.ts`; a static check fails if a function defines one of these
names itself. `stage_functions.py` puts a copy of the folder beside each
function, so **after a change in `_shared/`, deploy every function**: one that
isn't deployed again keeps the old code. The PIN check is not shared:
`claim-nickname` and `account-delete` each have their own, and they reset the
wrong-PIN count in different places.

| Function | Purpose |
|---|---|
| `post-message.ts` | Post a message: ban check, LaTeX-shorthand conversion, OpenAI moderation, insert; `@gemini` replies; mention/reply push notifications. |
| `edit-message.ts` | Edit an own message (body, scope), re-moderated. |
| `flag-message.ts` | Flag a message: 5 flags per device per hour; Gemini judges only the flagged message (with surrounding context) and any failure keeps it; 3 deletions within 24 h ban the author's device or identity for 24 h, then 48 h, then 72 h. |
| `claim-nickname.ts` | New claim, link another device (PIN), rename (PIN; `rename: true`, so a taken name is never tried as a login), or no-op; PIN lockout; nickname moderation. |
| `drop-nickname.ts` | Exit this device (the nickname stays claimed); tells the client to drop its identity token. |
| `account-delete.ts` | Deleting an account: status, data export, request (30-day wait), cancel, sign out. |
| `check-ban.ts` | Whether the calling device/identity is banned. |
| `record-visit.ts` | Log a page visit. |
| `sync-quiz-attempts.ts` | Push/pull attempts. With a matching `known_fingerprint` it answers `unchanged` (confirmed hashes only) instead of the full list; a client without one always gets the full list. |
| `lockdown-dropoff.ts` | Carries lockdown attempts from Safe Exam Browser to the student's normal browser, under a random ticket. No device or identity. |
| `delete-quiz-attempt.ts` | Delete one synced attempt. |
| `sync-solve-all.ts` | Pull, push or reset (tombstone) Solve-All progress. |
| `sync-settings.ts` | Push changed settings and get back the merged set in one call; with no changes and a matching `known_rev` it answers `unchanged`. Clamps future timestamps to server time and returns `server_now` for the client's clock offset. |
| `save-push-subscription.ts` | Register/remove a Web Push subscription. |
| `solutions-admin.ts` | Everything the editor needs, checked against the key's [access level](#access-levels): `whoami` (with level), `editors`, `index`, `get`, `list` (a problem's versions), `save` (by `id`, `new` for your own version, or a bare `problem_key`; 409 conflict check written atomically), `set-credit`, `set-default`, `share-card` (stores a link-preview JPEG and whose name it shows, 409 if the row moved on), `delete` (also removes the picture and review), `reviews`, `review-approve`, `review-reject` (both refused with 409 `changed` if the author moved on since the reviewer read it), `export`; and, with the admin key, `create-editor`, `set-editor-level`, `set-editor-link`, `revoke-editor`. Validates sizes (solution ≤ 60 000 chars, ≤ 12 steps, SVG ≤ 400 000 chars per step, TikZ ≤ 20 000, caption ≤ 500) and rejects SVG containing `<script>`, `<foreignObject>`, `<iframe>`, `<object>`, `<embed>`, `on…=` handlers, `javascript:`, `data:text/html` or `<!ENTITY` before storing; DOMPurify in the browser remains the real defence. |

**Secrets** (Edge Function secrets are project-wide):

| Secret | Used by | Notes |
|---|---|---|
| `OPENAI_API_KEY` | post-message, edit-message, claim-nickname | OpenAI moderation. |
| `GEMINI_API_KEY` | post-message, flag-message | `@gemini`, LaTeX assist, flag review. |
| `PIN_PEPPER` | claim-nickname, account-delete | Mixed into PIN hashes. `openssl rand -hex 32`. |
| `DEVICE_SECRET_PEPPER` | all eleven device-authenticated functions | Mixed into `device_secret` hashes. `openssl rand -hex 32`. |
| `DEVICE_TOKEN_SECRET` | same eleven | HMAC key for device/identity tokens. When unset, the functions run in DB-only mode. |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | post-message | Web Push signing (`npx web-push generate-vapid-keys`). |
| `SOLUTIONS_KEY_PEPPER` | solutions-admin | Mixed into editor key hashes. `openssl rand -hex 32`. |
| `SOLUTIONS_ADMIN_KEY` | solutions-admin | The owner-only key for editor management. `openssl rand -hex 32`. |

The eleven device-authenticated functions are post-message, edit-message,
flag-message, claim-nickname, drop-nickname, sync-quiz-attempts,
delete-quiz-attempt, sync-solve-all, sync-settings, save-push-subscription and
account-delete. `check-ban`
and `record-visit` deliberately need no secret; `solutions-admin` uses editor
keys instead.

---

## Device ownership (`device_secret`) and tokens

**The problem.** `device_id` is public — `forum_messages_public` exposes it on
every message — so trusting it alone would let any forum reader act as another
device: edit or delete their messages, read or wipe their quiz history, post
under their nickname, or log them out.

**`device_secret`.** A second, 32-byte random value is generated once on the
client next to `device_id` (`getForumDeviceSecret()` in `forum-account.js`) and sent
with every write. The server stores only a salted + `DEVICE_SECRET_PEPPER`-
peppered hash in `device_secrets`. Verification is **trust-on-first-use**: the
first request for a `device_id` registers its secret; later requests must
match (`verifyOrRegisterDevice()` in `_shared/device-auth.ts`). `device_id`
stays public — it is simply no longer sufficient.

Rolling this out to a project that already has users is a race: if an
attacker registers a leaked `device_id` before its real owner, the owner gets
`device_auth_failed` until that row is removed from `device_secrets` by hand.
The backend and the front end are therefore deployed as close together as
possible.

**Tokens** (reduce database and log volume):

- **Device token** — after a successful DB verification, the server returns
  an HMAC-signed `device_token` (`deviceId:expiresAt`, TTL 12 h). While valid,
  it lets the next call skip the `device_secrets` lookup. The secret is still
  sent every time as the fallback.
- **Identity token** — a separate HMAC token for the `device_id → identity_id`
  resolution (TTL 5 min, since an identity can be reassigned on exit/claim).
  `claim-nickname` issues it but never trusts it: it always reads
  `identity_devices` live, because a stale "no identity" token sent an
  already-linked device down the create path (`identity_devices_pkey`
  errors). `drop-nickname` returns `clear_identity_token`; the client deletes it and
  other open tabs reload through a `storage` event (deferred during a timed
  attempt).

Both are cached in localStorage and refreshed from every write response by
`applyDeviceToken(json)` in `forum-account.js`.

---

## Gemini integration

**`@gemini` replies** (`callGemini()` in `post-message.ts`):

- Primary model `GEMINI_MODEL_PRIMARY` (`gemini-3.6-flash`), fallback
  `GEMINI_MODEL_FALLBACK` (`gemini-3.5-flash-lite`).
- A **429 with a `PerDay` quota id** on the primary writes a 24 h cooldown to
  `app_variables` (`gemini_post_message_model_disabled_until`) and retries the
  same request on the fallback.
- A **5xx** from the primary writes a 10-minute cooldown
  (`gemini_post_message_overloaded_until`) and goes straight to the fallback;
  a 5xx from the fallback is retried once after 1.5 s.
- `resolveGeminiModel()` reads both keys first, so a model already known to be
  unavailable is skipped; after a cooldown expires the primary is offered again
  automatically.
- When every model fails with an overload-type error, a visible "unavailable"
  notice is posted; configuration errors (400/403/404) stay silent.
- The model receives the tagged message, recent thread context, the problem
  text fetched from `SITE_ORIGIN` and the problem's figure image. It may answer
  `[[NO_REPLY]]` to stay silent (replies to its own messages, hostility).
  Replies pass OpenAI moderation before insertion.
- Each notable step is logged to `gemini_debug_log`.

**LaTeX shorthand assist** (`&…&` / `&&…&&`) and **flag review**
(`flag-message.ts`) are pinned to `gemini-3.5-flash-lite` and are not part of
the fallback.

`SITE_ORIGIN` and `GEMINI_SYSTEM_INSTRUCTIONS` near the top of
`post-message.ts` are course-specific (see [What is filled in per course](#what-is-filled-in-per-course)).

---

## Client-side storage reference

Course-scoped keys start with `STORAGE_PREFIX` (shown as `<p>`).

| Storage | Key | Contents |
|---|---|---|
| localStorage | `flux_settings` | All settings (not course-prefixed). |
| localStorage | `<p>-theme`, `<p>-color-theme` | Day/night, design theme. Some browsers also hold `<p>-custom-theme`, a custom theme from before the redesign: nothing reads it. |
| localStorage | `<p>_stats_v2`, `<p>_po_mode`, `<p>_tp_quiz`, `<p>_po_quiz`, `<p>_am_quiz` | Attempt log; Last/Best overview mode; set shown in Topics, Problems and Adaptive ML. |
| localStorage | `<p>_adaptivegoal_q…`, `<p>_filter_open` | Adaptive ML goal per set; filter bar open or closed. |
| localStorage | `<p>_sa_q…` | Solve-All progress per quiz and mode. |
| localStorage | `<p>_topics_q…`, `<p>_filtermode_q…`, `<p>_numfilter_q…`, `<p>_typefilter_q…` | Problem Pool Filter state per quiz. |
| localStorage | `<p>_forum_device_id`, `<p>_forum_device_secret`, `<p>_forum_device_token`, `<p>_forum_identity_token` | Device identity and tokens. |
| localStorage | `<p>_forum_nickname`, `<p>_forum_pin`, `<p>_forum_display_name`, `<p>_forum_avatar_cache`, `<p>_forum_last_seen_id`, `<p>_forum_pin_*` | Forum identity, avatars, unread tracking. |
| localStorage | `<p>_splash_mandatory_shown` | Splash bookkeeping. |
| localStorage | `<p>_deploy_msg_seen` | Version and text of the last `DEPLOY_MESSAGE` handled (shown or skipped). |
| localStorage | `<p>-problem-flags` | Problem flags: `{ "q1_P55": 1 \| 2 }` (1 = C1, 2 = C2). |
| localStorage | `<p>-fig-anim-speed` | Animated figures' speed: `0.5`, `1` or `2`. |
| localStorage | `<p>_lockdown_tickets` | Lockdown tickets this browser still reads: `[{ id, createdAt, opened, collected, checkedAt }]`, for 8 days. |
| sessionStorage | `<p>_splash_seen` | Splash lines shown recently in this tab (not repeated). |
| sessionStorage | `<p>_lockdown_ticket` | Inside Safe Exam Browser: the ticket from the link, kept across reloads. |
| localStorage | `<p>-editor-key`, `-editor-drafts`, `-editor-history`, `-editor-last`, `-editor-sidebar`, `-editor-split`, `-editor-wrap`, `-editor-server-mock` | Editor state (the last one only with `store-mock.js`). |
| localStorage | `<p>-solutions-index` | Published-solution index (`{at, rows}`), shared by all tabs; refetched once it is 30 minutes old (`poll.solutions`). |
| localStorage | `<p>-guest-solutions` | Without an account: the solutions opened so far (problem keys, at most 5). |
| localStorage | `<p>-site-config`, `<p>-purge-id` | Last remote settings seen in `site-version.json`; last `purge_id` acted on. |
| localStorage | `<p>-db-status` | Last answer from `/db-status` (`{state, at, since}`), shared by all tabs. |
| localStorage | `<p>_pending_account`, `<p>_server_time` | An account made while the database was offline (`{nickname, pin, createdAt, conflict?}`), and the last `Date` seen from the site's server, for its one-week limit. |
| localStorage | `<p>-update-outdated`, `<p>-update-forced`, `<p>-update-purged` | Update checker: when this version was first seen outdated, last forced reload, last update purge. |
| IndexedDB | `mathRenderCache` | Typeset Solve-All problem HTML + CSS. |
| IndexedDB | `<p>-tikz-cache` | Editor only: compiled TikZ steps (newest 300). |
| IndexedDB | `flux-notif-mute` | "Go silent" flag for `sw.js`. |
| IndexedDB | `flux-offline-mode` | Offline-mode expiry for `sw.js`. |
| IndexedDB | `flux-sw-meta` | Time of `sw.js`'s last precache refill (purge limit). |
| Cache Storage | `CACHE_NAME` (e.g. `phys161-offline-v16`) | offline.html and its assets. |
| Cache Storage | `flux-offline-mode-v1` | Full offline-mode download. |
| BroadcastChannel | `<p>-solve-all-sync` | Same-browser Solve-All coordination. |

---

## Running locally

```bash
python serve.py phys161     # Impulse  ->  http://localhost:8161
python serve.py phys162     # Lumen    ->  http://localhost:8162
python serve.py             # both at once
```

Save a file and refresh the page: there is no build step. The editor is at
`/editor/`. `--port 8000` picks another port. Each course has its own port, so
the browser keeps their data apart.

The preview shows your files with the course's **live database**: posting in
the forum there posts for real. `python -m http.server` does not work here, as
it doesn't know about `courses/`.

- `file://` pages do not work: `fetch()` of the JSON files fails and the
  service worker cannot register (it needs `https://` or `localhost`).
- The editor can be run without the database by swapping in
  `editor/store-mock.js` (see [Other editor tools](#other-editor-tools)).

---

## Checks

`tools/checks/` finds most breakage before students do. `minify.py --deploy` and
`--draft` run it first and stop if anything fails. To run it after a change:

```bash
cd tools/checks
npm ci            # once, and after package-lock.json changes
npm run check     # everything, both courses, about three minutes
```

| Command | What it finds |
|---|---|
| `npm run lint` | Misspelled or deleted names, repeated keys, unreachable code (ESLint; likely bugs only, no style rules). Unused code is a warning |
| `npm run static` | A missing script file, one name defined in two files, an `onclick` calling a function that is gone, repeated problem ids, theme colours out of step |
| `npm run answers` | Wrong marks: the answer checker against the real Moodle plugin, and every problem against its own answer |
| `npm run browser` | Broken behaviour, in a real browser: accounts, practice exams, both syncs, Entire set, the forum, Stats and its exports, solutions, Settings and their sync, themes, the PDF export, offline mode, the editor's first page |

- GitHub runs all four on every push (`.github/workflows/checks.yml`).
- The browser tests never reach the database. `browser/backend.mjs` answers in
  its place and every other address is blocked. Its replies copy
  `superbase/edge-functions/`, so when a function's reply changes, change it
  there too. The functions themselves and Safe Exam Browser are not tested.
- One test: `npx playwright test -g "part of its name"`. Add
  `--project=phys162` for one course, `--headed` to watch it. A failed one leaves a screenshot and a recording in `test-results/`.
- The scripts share one global scope, so the linter reads which files a page
  loads from its HTML (`pages.mjs`). A script loaded later by name goes in
  `ON_DEMAND` there.
- After fixing a bug that could come back, add a test for it.
- Every check runs for each course. A deploy runs the browser tests only for the
  course being deployed.

---

## Building for deployment (`minify.py`)

```bash
python minify.py phys161            # -> ../impulse-site.zip
python minify.py phys161 out.zip    # -> that file
python minify.py --deploy phys161   # build, then deploy to Cloudflare Pages
python minify.py --draft phys161    # build, deploy as a preview, keep the build
python minify.py --publish phys161  # put that kept build live, as it is
python minify.py --deploy all       # both courses: built one by one, uploaded together
python minify.py --check all        # only the checks, remembered for the next deploy
```

The course is always named: without one the script does nothing, so the wrong
site can't be deployed by habit. Fixing a typo in one course's problem means
deploying that course; a change to shared code usually means `all`.

**`--deploy`** is the only way the Pages Functions in `cloudflare/` (shared
solution links, database status, the solutions copy) go live: a zip uploaded by
hand deploys the static files only. It needs, once per machine, Node.js and
wrangler (`npm install -g wrangler`, then `wrangler login`). The build is the
same as for the zip; `cloudflare/functions/` and `cloudflare/shared/` are then
copied next to it, with this course's Supabase URL, publishable key and names
filled in from `js/core/course-config.js` and this course's published solutions written beside them
(see [Solutions while it is off](#solutions-while-it-is-off)), and
`wrangler pages deploy` runs from that folder, to the course's `pagesProject`
and its production branch, `main`.

Both `--deploy` and `--draft` first run every check in `tools/checks/` (see
[Checks](#checks)) and stop, with nothing built or deployed, if one fails.
`--skip-checks` goes ahead without them, for emergencies.

Checks that passed are remembered for a day, in
`%LOCALAPPDATA%/impulse-minify/checks-passed.json`, and skipped while every file
of the repository is exactly the same. Any edit, or a new Node.js, Python or
Edge, runs them all again, and so does adding `--check`. Only `minify.py`
remembers them, not `npm run check`.

With `all`, both sites are built before either is uploaded, so a build that
fails leaves both live sites as they were. An upload that fails beside the
other one is tried once more on its own.

**`--draft`** does the same to the branch `preview`: its own address
(`preview.<project>.pages.dev`), the live site untouched. The preview uses the
**live database**, and lockdown is hidden there. The build is kept in
`%LOCALAPPDATA%/impulse-minify/draft-<course>/`, and **`--publish`** puts exactly
those files live later, without rebuilding.

**Don't connect a Pages project to the GitHub repository.** A connected
project would publish the raw repository on every push: no minifying, and no
filled-in functions.

The script never writes into the project folder. It copies the shared files and
the course's own to a temporary folder, with the placeholders filled in, leaving out `.git`, `superbase/`, `cloudflare/`, `vendor-src/`, `tools/`,
`README.md`, `START-HERE.md`, `*.zip`, `*.py` and editor/IDE folders, then:

- minifies own `.js` and `.css` with **esbuild** (whitespace, syntax and
  **local** names only — top-level names are never renamed, because files
  share globals, inline handlers call them by name and the editor reads
  `Quiz_N_Problems` by name);
- minifies inline `<script>`/`<style>` in HTML, removes HTML comments and
  indentation (`<pre>`/`<textarea>` untouched);
- compacts `.json` and `.webmanifest`;
- copies `vendor/` unchanged;
- **bundles** `index.html` and `editor/index.html` (each page its own
  bundles): every run of adjacent local `<script src>` tags, the local entries
  of the tier-2 loader list, and every run of adjacent stylesheets become one
  file each in `js/bundle/` and `css/bundle/`, named by a hash of their content
  and cached for a year (`_headers`). A JS bundle runs each original file as
  its own inline `<script>`, in order, so load-order guards, hoisting and
  per-file errors behave exactly as with separate files; `//# sourceURL` keeps
  each file's name in DevTools. `vendor/mathjax` and `vendor/tikzjax` are left
  out (they locate files from their own URL), and the original files still
  ship (offline.html, `sw.js` and the editor fetch some by name). A repeat visit
  re-checks about 6 files instead of 54.

Before zipping, it checks that every minified script (including inline ones)
still parses, that every top-level name is still present, and that every JSON
file holds the same data; on any failure nothing is zipped. esbuild is
downloaded once from the npm registry into a per-user cache folder.

It also checks `site-version.json` ([Remote settings](#remote-settings-site-versionjson)):
only known keys, values of the right type within their limits (read from
`js/core/site-config.js`), `version` equal to `CURRENT_VERSION` and to the newest
changelog entry, and `min_version` not above `version`; any failure stops the
build. At the end it lists what the file will make open tabs do, compared with
the last commit: a new version, forced reloads below `min_version`, changed
intervals (with requests per hour per open tab), Realtime off, a read-only
forum, paused sync, a cache refill for a new `purge_id`.

---

## Deploying a new course

1. **A folder `courses/<id>/`** is made, best by copying an existing course,
   with its quizzes, images, splashes, offline laws, preview image, icons and
   `course.json`. Its `figures/` either come from new drawings in `drawings/`
   (then `export.py <id>`) or each `quizN.js` registers an empty map, so the
   original images are shown. The same goes for `animations/`. The checks,
   `serve.py` and `minify.py` pick the course up from the `course.json` in its
   folder.
2. **A new Supabase project is created**, Realtime is enabled, and every file
   in `superbase/migrations/` is run **in order**, or `ALL.sql` alone.
   `forum_messages` is added to the `supabase_realtime` publication.
3. **An entry in `js/core/course-config.js`** is filled in: `storagePrefix`,
   `supabase.url`, `supabase.publishableKey`, `pushVapidPublicKey` (public half
   from step 4), `quizSettings`, `pinnedMessageId` (once a welcome post exists
   in the new forum), a unique `changelogScope`, and `display`.
4. **The Edge Functions are deployed** from the copy that
   `python superbase/dev/stage_functions.py <id>` prepares (it fills in the
   course's values), with the auth settings above, and the project's secrets
   are set: `OPENAI_API_KEY`, `GEMINI_API_KEY`, `PIN_PEPPER`,
   `DEVICE_SECRET_PEPPER`, `DEVICE_TOKEN_SECRET`, `SOLUTIONS_KEY_PEPPER`,
   `SOLUTIONS_ADMIN_KEY`, and a fresh
   `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`/`VAPID_SUBJECT` triple.
5. **A Cloudflare Pages project is created** (`wrangler pages project create`,
   production branch `main`) and named in the course's `pagesProject`. Its
   address goes in `siteUrl`, in `LOCKDOWN_HOSTS` in `js/exam/lockdown.js` and in
   the hosts of `tools/seb/make_config.py`.
6. **The site is deployed** with `python minify.py --deploy <id>`.
7. **Editor keys are created** with `create-editor` (see
   [Managing editor keys](#managing-editor-keys)). Keys from another course's
   project do not work.

---

## What is filled in per course

Nothing is edited by hand when switching courses. Where JavaScript can't read
`js/core/course-config.js`, the file has `{{site.…}}` placeholders, filled in by the
preview, the build and `stage_functions.py`:

| Item | File | Why a placeholder |
|---|---|---|
| `data-course` | `index.html`, `offline.html`, `editor/index.html`, `downloads/index.html`, `privacy.html` | It is what `course-config.js` reads to know the course. |
| Title, description, address, search and link-preview tags | `index.html` `<head>` | Crawlers (Telegram, Discord, WhatsApp, Google) read raw HTML and never run JavaScript. |
| `CACHE_NAME` | `sw.js` | A service worker has no page to read the course from. |
| Names and wording | `downloads/index.html`, `privacy.html`, `favicon/site.webmanifest`, `course/manual.json` | Plain text, no script involved. |
| `SITE_ORIGIN`, the course in `GEMINI_SYSTEM_INSTRUCTIONS` | `superbase/edge-functions/post-message.ts` | Edge Functions run at Supabase and cannot import browser files. |

---

## Versioning

`site-version.json` holds two numbers: `version` (the site) and `editor`
(the editor), plus the optional [remote settings](#remote-settings-site-versionjson).
(Never name it `version.json`: tabs still running code up to 12.4.4 poll that
name, and up to 12.4.3 re-download the whole precache list on every mismatch;
with no such file they get a 404 and never learn of an update, so they stay
on old code until reloaded by hand.)

Both sites share one version and one changelog. On every release of the site
the version is bumped in **three places**:

1. `js/data/changelog.js` — a new entry at the top
   (`{ version, note, scope }`; indentation is derived from the version).
2. `version` in `site-version.json`.
3. `CURRENT_VERSION` in `js/core/update-check.js`.

`minify.py` refuses to build when the three differ. A version bump is also
what moves open tabs onto new code (banner, then a forced reload after 48 h
or below `min_version`), so a release whose code must reach open tabs needs
one even without a user-facing change.

A release that changes only the editor bumps `editor` in `site-version.json`
instead, and nothing else: the site ignores that number, so students are not
asked to reload.

**Deploy message.** `DEPLOY_MESSAGE` at the top of `js/data/changelog.js` is
a one-time note for a deploy: when it isn't `''`, it replaces the main-menu
splash once, the first time the main screen shows after a browser gets the
deploy, and never again (`takeDeployMessage` in `js/home/splash.js`). Only
browsers that used the site before see it: a first visit marks it as handled
without showing it. "Before" means the browser already holds the device id
every visit stores (`<prefix>_forum_device_id`), so cleared site data, a
private window or a new browser count as first visits. It is remembered per
version *and* text (`<prefix>_deploy_msg_seen`), so a redeploy without a
version bump shows a changed message once too. Set or clear it on every
deploy, so an old message doesn't go out again with the next one.

The running site polls `site-version.json` and shows the update banner when
`version` differs from `CURRENT_VERSION`; the editor's version label turns red
when either number changes after the editor was loaded (the editor shares the
site's code, so a site release outdates it too), and from then on that window
refuses to save or rebuild until it is reloaded (drafts are kept), so a window
left open across a deploy can't publish with old code. This relies on one of
the two numbers being bumped with every release that changes the editor. When `PRECACHE_URLS` in
`sw.js` changes, `CACHE_NAME` is bumped as well, and a change to Solve-All card
markup or the render pipeline requires bumping `MATH_CACHE_SCHEMA` in
`js/maths/math-cache.js`. Changes to the TikZ packages, libraries or preamble, to
`figNormalizeSvg` and its helpers, or to TikZJax's scripts change the editor's
figure build stamp on their own; only a change to TikZJax's TeX data
(`core.dump.gz`, `tex.wasm.gz`, `tex_files`) needs `FIG_BUILD_VERSION` bumped
in `editor/editor.js`. Afterwards run *Check all → Rebuild* in the editor.

---

## License

This is a free, non-commercial study project: no ads, no paid features, no
fees. The repository holds five kinds of material under five different terms.

**Code** (everything not listed below) — Copyright © 2026 Ansar Seitkali
and contributors. Licensed under the
[GNU Affero General Public License v3.0](LICENSE). You may use, modify and
share it, including commercially, provided that modified versions are released
under the same license with their source code, and that anyone using a
modified version over a network (such as a hosted copy of this site) is offered
its source code. Copyright and attribution notices must be kept.

**Names and logos** (the names "Impulse", "Lumen", "Flux", "Impulsus" and "Lumenus", the site logos drawn by
`js/top-bar/logo-wordmark.js` and `js/top-bar/logo-tumble.js`, and the app icons in `favicon/`)
— © 2026 Ansar Seitkali. **Not licensed**: they are not covered by the AGPL or
any other license here, as section 7(e) of the AGPL allows. Copies and modified
versions of the code must use a different name and logo, and must not present
themselves as this site or as connected to it.

**Fan avatars** (the four pixel drawings in `GUEST_FAN_AVATARS`, `js/screens/stats.js`,
shown in Stats to visitors without a nickname: Sans and Papyrus from Undertale,
© Toby Fox, and the Knight in a blue and a red cloak from Hollow Knight, © Team
Cherry). **Not licensed**: they are not covered by the AGPL or any other license
here, and this project claims no rights to them. The site is not affiliated with,
endorsed or sponsored by Toby Fox or Team Cherry, uses them non-commercially, and
will remove them at the rights holders' request.

**Worked solutions** (the solution text and figures written in the solutions
editor and shown on the Solution screen) — © their authors, credited under each
solution, and published on the site with their permission. **All rights
reserved**: no license is granted, so they may not be copied, republished,
adapted or used commercially without permission (ask the corresponding
author, through the link on their name in the Copyright screen's authors
table). Each solution shows "All rights reserved" under its author line.
The idea of adding worked solutions to the site, and of figures that build up
step by step, came from [@abzalozhentay](https://t.me/abzalozhentay). Thank you!

**Problems and figures** (problem statements, numerical data, answers and
figures in `courses/`, including each course's `quizzes/` and `images/`) — are
the intellectual property of Nazarbayev University, or of the original sources
from which Nazarbayev University obtained them. They are not covered by either
license above, and this project claims no rights to them. All legal inquiries
concerning this material should be addressed directly to Nazarbayev University.

**Third-party code** in `vendor/` keeps its own license: MathJax (Apache 2.0),
DOMPurify (Apache 2.0 / MPL 2.0), SheetJS (Apache 2.0, `vendor/sheetjs/LICENSE`),
jsPDF, jsPDF-AutoTable and svg2pdf.js (MIT, `vendor/jspdf/`), IBM Plex fonts
(SIL Open Font License 1.1, `vendor/fonts/LICENSE.txt`) and TikZJax (see its
upstream repository). The answer engine in `vendor/pt-answer/` (source in
`vendor-src/pt-answer/`), in use since October 17, 2026, is adapted from
[pt-nu-phys161](https://github.com/omgaXD/pt-nu-phys161), MIT License,
© 2026 omga (`vendor/pt-answer/LICENSE`).

Rights holders who believe material here is used without permission can
contact [@Aoi_Kuro](https://t.me/Aoi_Kuro) on Telegram.

On the site, the **Copyright** link next to the changelog button opens the Copyright
screen (`js/screens/license.js`, `css/license.css`): these statements, then the full
text of the AGPL, read from `LICENSE` (the unmodified official text). Keep the
statements in `html/screens/license.html` in sync with this section.
