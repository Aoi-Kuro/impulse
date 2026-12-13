// What every part of the forum shares: its settings, the filter and topic
// chosen now, the messages already loaded, and the connection to the database.
// Loads first of the forum files (the list near the end of index.html).
//
// The forum only READS from forum_messages via the public publishable key,
// which RLS restricts to SELECT-only. Posting goes through a Supabase Edge
// Function that runs OpenAI moderation before any row is inserted — nothing
// here ever calls .insert() directly.

const FORUM_PAGE_SIZE       = 25;
const FORUM_LAST_SEEN_KEY   = STORAGE_PREFIX + '_forum_last_seen_id';

// The unread badge, the forum-screen live tick, and the per-problem counts
// (solve-all/Random 6) used to be three independent setInterval polls
// (5s/5s/3s). They now all share ONE Realtime subscription instead — see
// _ensureForumRealtime/_forumRealtimeWake below getForumClient() — so they
// naturally tick over together (and instantly, on an actual change, rather
// than up to an interval late) with no separate constants needed here.

// Sentinel device_id the Gemini bot's own inserts use (post-message.ts,
// GEMINI_BOT_DEVICE_ID) — kept in sync manually with that file. This is what
// the "official Gemini" avatar keys off (see renderForumMessage), NOT
// author_name, because author_name is just free text anyone typing "Gemini"
// as their display name could also produce. The Edge Function refuses to let
// a human-submitted post use this exact device_id, which is what actually
// makes that distinction trustworthy rather than cosmetic.
const FORUM_GEMINI_BOT_DEVICE_ID = '00000000-0000-4000-8000-000000000001';

// Mirrors post-message.ts's LATEX_ASSIST_RE exactly (kept in sync manually,
// same relationship as FORUM_GEMINI_BOT_DEVICE_ID above) — used purely to
// detect &content&/&&content&& shorthand client-side so an optimistically-
// rendered message (see submitForumMessage) can grey those spans out as
// "pending LaTeX conversion" instead of showing the raw shorthand while the
// real conversion happens server-side. &&...&& (display) is matched before
// lone &...& (inline) so a display block can't be misread as two inlines.
const FORUM_LATEX_ASSIST_RE = /&&([\s\S]+?)&&|&([^&\n]+?)&/g;
// Same pattern without the /g flag, used only for the cheap "does this text
// contain any shorthand at all" boolean check — a global regex's .test()
// mutates lastIndex across calls, which would be a footgun for a boolean
// helper other code calls freely.
const FORUM_LATEX_ASSIST_TEST_RE = /&&([\s\S]+?)&&|&([^&\n]+?)&/;

function forumHasLatexShorthand(text) {
  return FORUM_LATEX_ASSIST_TEST_RE.test(text || '');
}

// Quiz number → problem_key prefix, matching the same "qN_ProblemId" scheme
// entire-set.js already uses for its math cache keys (see mathCacheKeyFor).
const FORUM_FILTERS = ['all', 'global', 'q1', 'q2', 'q3', 'q4'];

// Fixed hue palette for author-name colors. A name's color is picked by
// hashing its text into this list, so it's deterministic (the same name is
// always the same color) while still looking arbitrarily assigned.
const FORUM_NAME_HUES = [4, 28, 48, 92, 152, 190, 218, 262, 300, 330];

// Matches an "@name" token inside a message body — same "whitespace-delimited
// word starting with @" shape the mention-autocomplete (below) already
// assumes when inserting one, so anything the composer can produce is
// recognized here. Deliberately permissive about what counts as a name
// (letters/digits/._-) rather than validating against known authors, since
// this forum has no accounts — someone can still @-mention a name that never
// posted, or one that's since changed, and it'll render as a mention chip
// either way; the profile popup just reports "no messages found" for those.
const FORUM_MENTION_RE = /@([\p{L}\p{N}._-]+)/gu;

let forumClient        = null;
let forumScreenOpen    = false;
let forumFilter        = 'all';
// Sub-filter within a selected quiz (forumFilter === 'q1'..'q4' only) —
// '' means "every thread in this quiz" (the old q1..q4 behavior), 'general'
// narrows to just that quiz's general thread, and any other value is a
// specific problem id. Meaningless (and always reset to '') for the
// 'all'/'global' top-level filters — see updateForumFilterProblemSelect().
let forumFilterProblemId = '';
let forumOldestLoadedId = null; // cursor: fetch rows with id < this to go older
let forumNoMoreOlder    = false;
let forumLoadingMore    = false;
// ── Search (forumSearchActive true means the message list below the search
// bar shows fetchForumSearchResults() output instead of the current
// forumFilter's normal feed — see toggleForumSearch()/runForumSearch() ──
let forumSearchActive     = false;
let forumSearchDebounce   = null;
const FORUM_SEARCH_DEBOUNCE_MS = 350;
const FORUM_SEARCH_LIMIT = 50;
let forumReplyTarget = null; // {id, author, snippet, scope, problem_key} or null
let forumPendingNewCount = 0;   // messages already inserted above the fold while the reader was scrolled down, shown via the "new messages" pill

// In-memory cache of each filter's first page, so reopening the forum (or
// switching back to a filter you already viewed) paints instantly instead of
// flashing "Loading messages…" — then a fresh fetch runs underneath and
// replaces it if anything changed. Resets on a full page reload; this is
// only about avoiding a redundant refetch within the same visit, not
// long-term persistence. LaTeX is deliberately NOT cached here — it's always
// re-typeset from scratch by renderMathIn() each time a message is rendered.
const forumMessageCache = {};

// The cache (and the "recently active authors" pool below) is keyed per
// combination of top-level filter + sub-filter, so narrowing q1 down to one
// problem doesn't paint stale "whole quiz" results before the real fetch
// resolves, and switching back to "All of Quiz 1" doesn't paint a stale
// single-problem page either. Only q1..q4 ever have a meaningful sub-filter.
function forumCacheKey() {
  return forumFilterProblemId ? `${forumFilter}::${forumFilterProblemId}` : forumFilter;
}

// ── Composer state ──────────────────────────────────────────────────────────
// The scope selector always resets to "Global" every time the forum screen is
// opened (per design decision — a previously-picked quiz/problem scope should
// never silently carry over to the next visit).
const FORUM_DEVICE_ID_KEY = STORAGE_PREFIX + '_forum_device_id';
const FORUM_NAME_KEY      = STORAGE_PREFIX + '_forum_display_name';
const FORUM_NICKNAME_KEY  = STORAGE_PREFIX + '_forum_nickname'; // set only once a nickname is claimed
const FORUM_PIN_KEY       = STORAGE_PREFIX + '_forum_pin';       // the 5-digit PIN for that nickname
const FORUM_MAX_NAME_LEN  = 40;
const FORUM_MAX_BODY_LEN  = 1000;

let forumComposerQuiz      = 'global'; // 'global' | 'q1'..'q4'
let forumComposerProblemId = '';       // '' = quiz-general, else a problem id like "P18"

// State for the edit-message modal (openForumEditMessageModal below) — kept
// entirely separate from forumComposerQuiz/forumComposerProblemId above so
// editing an old message's topic can never bleed into whatever scope is
// currently selected for a brand-new post in the composer.
let forumEditMessageId  = null;
let forumEditOrigBody   = '';
let forumEditQuiz       = 'global';
let forumEditProblemId  = '';

function getForumClient() {
  if (forumClient) return forumClient;

  if (typeof supabase === 'undefined' || !SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
    console.error('Forum: Supabase client library or config not loaded.');
    return null;
  }
  forumClient = supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
  return forumClient;
}
