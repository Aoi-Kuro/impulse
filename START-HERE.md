# Start here

You have never seen this code and want to change something. This page gets you
to your first change in about ten minutes. Everything else is in
[README.md](README.md): look things up there, don't read it from top to bottom.

## What this is

Two sites where students practise for physics exams, built from one set of
files: **Impulse** (PHYS 161) and **Lumen** (PHYS 162).

- The site is plain HTML, CSS and JavaScript. There is no framework, and
  nothing to compile while you work.
- It is one page. Home, Stats, the forum and the rest are parts of it that are
  shown and hidden.
- Accounts, the forum and progress are kept in a Supabase database, one for
  each course. Cloudflare Pages serves the sites.

## Run it

You need [Python 3](https://www.python.org/downloads/).

```bash
python serve.py phys161     # Impulse, at http://localhost:8161
python serve.py phys162     # Lumen, at http://localhost:8162
```

Change a file, save it, refresh the page.

> **The preview uses the real database.** A forum message you send from it is
> seen by real students, and an account you make is a real account.

## Where things are

| Folder | What is in it |
|---|---|
| `html/` | What is on the page: one file per screen, one per group of windows |
| `css/` | How it looks: one file per screen. `base.css` has what they share |
| `js/` | What it does, in folders by part of the site: `home`, `exam`, `entire-set`, `forum`, `screens` (Stats, Settings, solutions …) |
| `courses/phys161/`, `courses/phys162/` | What differs between the courses: problems, figures, icons |
| `editor/` | The separate page where worked solutions are written |
| `superbase/` | The database and the functions that run on its server |
| `tools/` | Checks and generators. Never put on the site |

Everything outside `courses/` belongs to **both** sites, so a change there
changes both. Each file in `js/` has a line about it in the README's
[Project structure](README.md#project-structure).

## Find the code behind something you see

Start from the words on the screen. Say you want to know what
**Change nickname** in Stats does:

1. Search the project for `Change nickname`. One result is the button, in
   `html/screens/stats.html`.
2. Its `onclick` names a function: `openSfpNicknameEditor()`.
3. Search for `function openSfpNicknameEditor`. It is in `js/screens/stats.js`.

This works almost everywhere, because buttons call functions by name. If the
words are not in `html/`, the text is made by a script: search `js/`.

## Make a change

| To change | Do this |
|---|---|
| A problem's text or answer | Edit `courses/<course>/quizzes/quizN.js`. Keep its `id`: students' results are stored under it |
| Add or remove a problem | Read [Problem ids, numbers and retiring problems](README.md#problem-ids-numbers-and-retiring-problems) first. A problem is never simply deleted |
| Words on a screen | Edit its file in `html/screens/` or `html/windows/` |
| The user manual | Edit `course/manual.json` |
| The tips in the top bar | Edit `js/data/tips.js` |
| The line under the greeting on Home | Edit `courses/<course>/splashes.json` |
| A colour | Follow [Theming](README.md#theming). Most colours are written by a script |
| A worked solution | Not in these files. Use `/editor/` on the live site, with an editor key |
| Something only one course should have | Add a setting to `js/core/course-config.js`, see [Courses in the shared files](README.md#courses-in-the-shared-files) |

## Check it

The checks need [Node.js](https://nodejs.org) 22.18 or newer, and Edge on
Windows or Chrome elsewhere.

```bash
cd tools/checks
npm ci            # the first time only
npm run check     # about three minutes
```

They find misspelled names, missing files, wrong marks and broken screens, on
both courses. They never touch the real database. Run them before you hand a
change over. If you fixed a bug, add a test for it.

## What usually goes wrong

- **Names are shared by all scripts.** There are no imports: a function in one
  file can be called from any other, so two files can't use the same name.
  `npm run static` finds this.
- **Order matters.** Scripts load in the order listed in `index.html`. A new
  file needs a line there.
- **Some files are written by a script**, and your edit would be lost:
  `css/themes.css`, `courses/*/figures/`, `courses/*/adaptive-model.js` and
  `vendor/`. Change what they are made from.
- **`index.html` is only a skeleton.** Its contents are in `html/`.
- **`course/…` in the code is an address, not a folder.** On Impulse it means
  `courses/phys161/…`, on Lumen `courses/phys162/…`.
- **Moving or renaming a file** can break more than the page. `sw.js` and
  `js/core/offline-mode.js` list files by name for offline use.

## Put it online

```bash
python minify.py --deploy phys161     # or phys162, or all
```

Students get it at once. The command runs the checks first and stops if one
fails. It needs access to the site's Cloudflare account. Pushing to GitHub only
runs the checks: it does not update the sites.

Two things are not part of it:

- **The functions in `superbase/edge-functions/`** are deployed separately, to
  each course's database. See [Edge functions](README.md#edge-functions).
- **The version number** is in three files that must agree. See
  [Versioning](README.md#versioning).

## Where to read next

| You are working on | Read |
|---|---|
| Practice exams, Entire set, Stats, the forum | [Front-end subsystems](README.md#front-end-subsystems) |
| How answers are marked | [Answer checking](README.md#answer-checking) |
| Figures and animations | [Redrawn problem figures](README.md#redrawn-problem-figures) |
| Accounts and the server | [Database](README.md#database-supabase), [Device ownership](README.md#device-ownership-device_secret-and-tokens) |
| A third course | [Deploying a new course](README.md#deploying-a-new-course) |
