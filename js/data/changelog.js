// ── Changelog data ──────────────────────────────────────────────────────────
// Format: { version: "X.Y.Z", note: "What changed", scope: N }
// Most recent version FIRST (top of list = latest).
// Indentation level is computed automatically from version number:
//   X change (major) → level 0 (left aligned)
//   Y change (minor) → level 1 (one tab in)
//   Z change (patch) → level 2 (two tabs in)
//
// `scope` (see js/core/course-config.js's COURSE_CHANGELOG_SCOPE, js/screens/changelog.js's
// renderChangelog): 0 = shown for every course. Otherwise, must match a
// course's own changelogScope id (currently: phys162 = 2, phys161 = 1) to be
// shown at all. When one or more consecutive entries are hidden this way, a
// "…updates for another course…" placeholder shows in their place — but only
// strictly between two visible entries, never at the very top or bottom.
//
// Historical entries below (everything before per-course scope existed) are
// tagged retroactively: 0 for anything about the framework/app itself
// (forum, stats, themes, UI, syncing, etc. — none of it depends on which
// course's problems happen to be loaded), 2 for anything about PHYS162's
// actual quiz content (specific problems, figures/illustrations, per-quiz
// corrections) — since PHYS162 was the only course this repo ever held
// content for until now, everything content-specific here is retroactively
// PHYS162-only, not something PHYS 161 users should see in their history.


// One-time message for this deploy: shown once as the main-menu splash to
// everyone who already used the site before it, never to first-time
// visitors (js/home/splash.js, takeDeployMessage). '' = nothing special. Set or
// clear it on every deploy; changing only the text shows it again too.
const DEPLOY_MESSAGE = '';

// WARNING! The version has to be bumped in three places: here, in site-version.json ("version") and in js/core/update-check.js (CURRENT_VERSION)
// One entry per version as this course sees it: two entries with the same
// version only for a major release (X.0.0, a headline plus its details).
// Renumbered on 2026-12-05 from 0.0.0 by how much each update really
// mattered, looking back: majors are the turns the site took (a mode, a
// screen or a course that everything later built on); additions that once
// felt big but became routine (a new set, a theme, a settings page) are
// minors; fixes and small touches are patches, merged where they came
// together. Until then the site counted up to 15.0.0.
const CHANGELOG = [
  { version: "9.5.0", note: "Solution Posters! A new button beside Share on every solution downloads it as a 4K poster.", scope: 0 },
  { version: "9.4.0", note: "Problems open right from Stats, an All problems map in every set, smoother motion and faster scrolling, New attempt in lockdown, a splash with your name, and many small fixes.", scope: 0 },
  { version: "9.3.0", note: "A Download page to install the site as an app on any device, a Windows app that works offline and sends notifications, and a privacy policy.", scope: 0 },
  { version: "9.2.0", note: "Holiday drawings beside the clock, a New Year garland on the top bar, a main screen that goes quiet when you step away, new Misc settings, and a more accurate ML model.", scope: 1 },
  { version: "9.2.0", note: "Holiday drawings beside the clock, a New Year garland on the top bar, a main screen that goes quiet when you step away, new Misc settings, and ML-based practice exams for this course too.", scope: 2 },
  { version: "9.1.1", note: "Nicknames use Latin letters only; Gemini replies to English posts only.", scope: 0 },
  { version: "9.1.0", note: "Shorter manual, light or dark from your device, smoother phones, and small fixes.", scope: 0 },
  { version: "9.0.1", note: "Your colour theme syncs across devices again; even spacing in Stats.", scope: 0 },
  { version: "9.0.0", note: "A new design for every screen, six themes with light and dark versions each, smoother motion throughout, and Entire set opens with its math already typeset.", scope: 0 },
  { version: "9.0.0", note: "New Look!", scope: 0 },
  { version: "8.0.1", note: "New address, impulsus.pages.dev; the model retrained on the whole term; common mistakes refreshed.", scope: 1 },
  { version: "8.0.1", note: "Flux is now Lumen, at a new address: lumenus.pages.dev.", scope: 2 },
  { version: "8.0.0", note: "A model trained on past attempts picks practice exams for your goal and forecasts your score; Stats shows how likely you are to get each problem and your expected grade.", scope: 0 },
  { version: "8.0.0", note: "ML-Based Mode!", scope: 0 },
  { version: "7.5.2", note: "Common mistakes for Set 4; a right number with a unit the site can't read earns 0.9; a warning for Cyrillic letters.", scope: 1 },
  { version: "7.5.2", note: "A right number with a unit the site can't read earns 0.9; a warning for Cyrillic letters.", scope: 2 },
  { version: "7.5.1", note: "Updated auto-moderation; small fixes.", scope: 0 },
  { version: "7.5.0", note: "Accounts can be deleted by their owners.", scope: 0 },
  { version: "7.4.0", note: "A finish animation for solving a whole set.", scope: 0 },
  { version: "7.3.1", note: "Sync fix; Stats no longer scrolls sideways on phones.", scope: 0 },
  { version: "7.3.0", note: "Export any set as a PDF, your way, with a link that checks it is still up to date.", scope: 0 },
  { version: "7.2.2", note: "Set 4, P66: answer fixed to 783 kg/mol (was 1000 times too small).", scope: 1 },
  { version: "7.2.1", note: "Pixel avatars for guests, a tighter changelog, Set 4 temperatures in kelvins.", scope: 1 },
  { version: "7.2.1", note: "Pixel avatars for guests and a tighter changelog.", scope: 2 },
  { version: "7.2.0", note: "Solutions stay readable while the database is offline; five solutions without an account; a footer.", scope: 1 },
  { version: "7.2.0", note: "Solutions stay readable while the database is offline; five solutions without an account; first worked solution: Set 1, P17.", scope: 2 },
  { version: "7.1.0", note: "Sign up while the database is offline.", scope: 1 },
  { version: "7.1.0", note: "Sign up while the database is offline; Sets 1–4 match the official exams.", scope: 2 },
  { version: "7.0.2", note: "Moments of inertia table; Sets 1–4 match the official versions.", scope: 1 },
  { version: "7.0.1", note: "New splashes; database changes.", scope: 0 },
  { version: "7.0.0", note: "Lockdown mode for Safe Exam Browser, plus new problem cards, common mistake hints, answer checking closer to Moodle and a far lighter load on your GPU.", scope: 0 },
  { version: "7.0.0", note: "Lockdown Mode!", scope: 0 },
  { version: "6.13.2", note: "Overdue updates count down 5 minutes; answers lock after Check answers.", scope: 0 },
  { version: "6.13.1", note: "Database moved from Tokyo to Frankfurt.", scope: 1 },
  { version: "6.13.0", note: "Several solutions per problem, as version tabs; a shared link opens the one you shared.", scope: 0 },
  { version: "6.12.0", note: "Flag problems, and show only flagged ones in Entire set.", scope: 0 },
  { version: "6.11.1", note: "Problem list updated.", scope: 1 },
  { version: "6.11.0", note: "A list of all solutions.", scope: 0 },
  { version: "6.10.1", note: "Better link previews and solution screen.", scope: 0 },
  { version: "6.10.0", note: "Solution previews, and a UI pass.", scope: 0 },
  { version: "6.9.0", note: "Settings sync across devices; two new themes, Dusk and Ocean.", scope: 0 },
  { version: "6.8.0", note: "Animation settings.", scope: 0 },
  { version: "6.7.0", note: "Animated figures: tap ▶ under a figure, and the chip beside it sets the speed.", scope: 1 },
  { version: "6.6.1", note: "Fewer background requests.", scope: 0 },
  { version: "6.6.0", note: "Custom figures.", scope: 1 },
  { version: "6.5.1", note: "Less traffic; the offline illustration is sharp again.", scope: 0 },
  { version: "6.5.0", note: "Updates download far less and apply on their own after a day.", scope: 0 },
  { version: "6.4.0", note: "Quizzes are now Sets, and Solve Them All becomes Entire set; tall figures fit the screen.", scope: 0 },
  { version: "6.3.1", note: "Math renders offline again; sync and Entire set answer fixes.", scope: 0 },
  { version: "6.3.0", note: "Answers are checked the way Moodle checks them.", scope: 0 },
  { version: "6.2.1", note: "Very small numbers are checked correctly; better solution screen.", scope: 0 },
  { version: "6.2.0", note: "Stats update.", scope: 0 },
  { version: "6.1.1", note: "Editor and wording fixes.", scope: 0 },
  { version: "6.1.0", note: "Set 4, and a better unit engine.", scope: 1 },
  { version: "6.0.2", note: "The rest of Set 3.", scope: 1 },
  { version: "6.0.1", note: "Number format in the answer box fixed; editor tweaks.", scope: 0 },
  { version: "6.0.0", note: "Worked solutions, written by people, right next to the problems.", scope: 0 },
  { version: "6.0.0", note: "Solutions!", scope: 0 },
  { version: "5.12.0", note: "Set 3 is here.", scope: 1 },
  { version: "5.11.1", note: "New app icon; update, database and Gemini fixes.", scope: 0 },
  { version: "5.11.0", note: "Units reduce to base dimensions, so equivalent units match.", scope: 0 },
  { version: "5.10.0", note: "Back up your settings to a file and restore them.", scope: 0 },
  { version: "5.9.1", note: "Set 2, P4 figure fixed; small fixes.", scope: 1 },
  { version: "5.9.0", note: "Big Settings update.", scope: 0 },
  { version: "5.8.0", note: "A live timer and clearer results.", scope: 0 },
  { version: "5.7.0", note: "Set 2 is here.", scope: 1 },
  { version: "5.6.0", note: "Math caching rebuilt: formulas no longer break.", scope: 0 },
  { version: "5.5.2", note: "Vectors in Set 1 display properly.", scope: 1 },
  { version: "5.5.1", note: "Equations no longer break in Solve Them All.", scope: 0 },
  { version: "5.5.0", note: "Live database connection with far fewer requests.", scope: 0 },
  { version: "5.4.1", note: "Set 1, P81: answer key fixed.", scope: 1 },
  { version: "5.4.0", note: "Display settings.", scope: 0 },
  { version: "5.3.1", note: "Faster loading.", scope: 0 },
  { version: "5.3.0", note: "A top bar with hints.", scope: 0 },
  { version: "5.2.0", note: "Settings.", scope: 0 },
  { version: "5.1.0", note: "Stats lists every problem, and the filter can skip ones you already tried.", scope: 0 },
  { version: "5.0.3", note: "Set 1, P92 got a moving figure.", scope: 1 },
  { version: "5.0.2", note: "Messages post instantly; Gemini on a newer model.", scope: 0 },
  { version: "5.0.1", note: "A security hole in sign-in closed.", scope: 0 },
  { version: "5.0.0", note: "The site now runs more than one course, starting with PHYS 161.", scope: 0 },
  { version: "5.0.0", note: "PHYS 161!", scope: 0 },
  { version: "4.22.1", note: "GitHub links in the manual and changelog.", scope: 0 },
  { version: "4.22.0", note: "Push notifications.", scope: 0 },
  { version: "4.21.2", note: "Manual's Appearance section with a theme gallery; no more MathJax pop-ups.", scope: 0 },
  { version: "4.21.1", note: "Attempts and progress clear when you leave a device.", scope: 0 },
  { version: "4.21.0", note: "A Getting Started screen.", scope: 0 },
  { version: "4.20.1", note: "Manual fixes and a live avatar demo.", scope: 0 },
  { version: "4.20.0", note: "A searchable manual.", scope: 0 },
  { version: "4.19.0", note: "Stats export in several formats.", scope: 0 },
  { version: "4.18.0", note: "Practice exams can draw from a range of problems.", scope: 0 },
  { version: "4.17.1", note: "Faster avatars and stats, a shared posting cooldown, sync fixes.", scope: 0 },
  { version: "4.17.0", note: "Solve Them All progress syncs across devices.", scope: 0 },
  { version: "4.16.1", note: "Deleted attempts disappear on every device; layout fixes.", scope: 0 },
  { version: "4.16.0", note: "Attempts sync across your devices.", scope: 0 },
  { version: "4.15.0", note: "Everyone can post on the forum.", scope: 0 },
  { version: "4.14.0", note: "New profile popup; long equations no longer overflow.", scope: 0 },
  { version: "4.13.0", note: "Older messages load as you scroll; mentions handle accented names.", scope: 0 },
  { version: "4.12.1", note: "Reply quotes show equations properly; a mention highlights its line.", scope: 0 },
  { version: "4.12.0", note: "Replies.", scope: 0 },
  { version: "4.11.0", note: "Forum search.", scope: 0 },
  { version: "4.10.0", note: "Wrap math in & or && and it turns into LaTeX.", scope: 0 },
  { version: "4.9.1", note: "Name colors match avatars; a Forum button in practice exams.", scope: 0 },
  { version: "4.9.0", note: "Generated avatars, unique to each name.", scope: 0 },
  { version: "4.8.0", note: "An offline screen.", scope: 0 },
  { version: "4.7.0", note: "A pinned message.", scope: 0 },
  { version: "4.6.1", note: "Edited messages say (ed.).", scope: 0 },
  { version: "4.6.0", note: "Messages can be flagged for automatic review.", scope: 0 },
  { version: "4.5.0", note: "Mentions with alerts, tappable names, a floating Forum button.", scope: 0 },
  { version: "4.4.0", note: "Claim your forum name with a PIN.", scope: 0 },
  { version: "4.3.1", note: "Smoother on phones, wider on desktop.", scope: 0 },
  { version: "4.3.0", note: "The forum updates live.", scope: 0 },
  { version: "4.2.0", note: "Equation buttons and a live preview while writing.", scope: 0 },
  { version: "4.1.0", note: "The forum gets its own screen, with tags.", scope: 0 },
  { version: "4.0.1", note: "Cached equations keep their style; a new Solve Them All top bar.", scope: 0 },
  { version: "4.0.0", note: "A class forum, read-only at first.", scope: 0 },
  { version: "4.0.0", note: "Forum!", scope: 0 },
  { version: "3.9.0", note: "A big UI pass: equation caching, loading bars, new fonts, a new Help panel and theme maker.", scope: 0 },
  { version: "3.8.2", note: "Sets 1 and 2 retypeset in LaTeX; figure credits.", scope: 2 },
  { version: "3.8.1", note: "Unit fixes, superscripts included.", scope: 0 },
  { version: "3.8.0", note: "Units take SI prefixes (nm, kOhm and so on).", scope: 0 },
  { version: "3.7.1", note: "Every Set 4 figure redrawn, and some of Set 3.", scope: 2 },
  { version: "3.7.0", note: "LaTeX math.", scope: 0 },
  { version: "3.6.1", note: "Set 4, P17 and P46: figures redrawn.", scope: 2 },
  { version: "3.6.0", note: "Color themes.", scope: 0 },
  { version: "3.5.1", note: "Splashes that know the date; the math font loads reliably.", scope: 0 },
  { version: "3.5.0", note: "Splashes!", scope: 0 },
  { version: "3.4.2", note: "A logo and small fixes.", scope: 0 },
  { version: "3.4.1", note: "New link preview.", scope: 2 },
  { version: "3.4.0", note: "Every Set 2 figure redrawn.", scope: 2 },
  { version: "3.3.0", note: "The final set is here.", scope: 2 },
  { version: "3.2.1", note: "The score of a 6-problem exam shows again.", scope: 0 },
  { version: "3.2.0", note: "Filter by problem number.", scope: 0 },
  { version: "3.1.1", note: "Set 2 figures redone; Set 1, P3 fixed.", scope: 2 },
  { version: "3.1.0", note: "Set 3 is here.", scope: 2 },
  { version: "3.0.3", note: "Set 2: answers and units corrected in a dozen problems.", scope: 2 },
  { version: "3.0.2", note: "Solve Them All progress bar fixed.", scope: 0 },
  { version: "3.0.1", note: "Export and import stats; a second easter egg.", scope: 0 },
  { version: "3.0.0", note: "Stats with every attempt you made.", scope: 0 },
  { version: "3.0.0", note: "Stats!", scope: 0 },
  { version: "2.10.2", note: "First original figures for Set 2.", scope: 2 },
  { version: "2.10.1", note: "Screen transitions.", scope: 0 },
  { version: "2.10.0", note: "A changelog, with a field lines easter egg.", scope: 0 },
  { version: "2.9.2", note: "Set 2, P12 and P13 drawn.", scope: 2 },
  { version: "2.9.1", note: "Shuffle gets its own page.", scope: 0 },
  { version: "2.9.0", note: "Solve Them All keeps your progress.", scope: 0 },
  { version: "2.8.0", note: "Cumulative mode, with filters.", scope: 0 },
  { version: "2.7.0", note: "A banner tells you when a new version is out.", scope: 0 },
  { version: "2.6.0", note: "Set 2 is here, with all its figures.", scope: 2 },
  { version: "2.5.0", note: "Practice only the problems you got wrong.", scope: 0 },
  { version: "2.4.1", note: "Wider figures and a link preview.", scope: 2 },
  { version: "2.4.0", note: "A main screen and a site icon.", scope: 0 },
  { version: "2.3.1", note: "A progress tab and shuffled order in Solve Them All; credits.", scope: 0 },
  { version: "2.3.0", note: "Figures follow the theme.", scope: 0 },
  { version: "2.2.0", note: "Figures redrawn.", scope: 2 },
  { version: "2.1.1", note: "Unit hints.", scope: 0 },
  { version: "2.1.0", note: "Light and dark themes.", scope: 0 },
  { version: "2.0.0", note: "Every problem of a set on one page, solved at your own pace.", scope: 0 },
  { version: "2.0.0", note: "Solve Them All!", scope: 0 },
  { version: "1.2.0", note: "Filter by problem type.", scope: 0 },
  { version: "1.1.0", note: "Answers with units, and partial credit.", scope: 0 },
  { version: "1.0.0", note: "Practice exams of six random problems, checked on the spot.", scope: 0 },
  { version: "1.0.0", note: "First Release!", scope: 0 },
  { version: "0.0.0", note: "One HTML page, made to share in the course group chat.", scope: 0 },
  { version: "0.0.0", note: "Day One!", scope: 0 },
];

