// What every function tells a browser about calls from the site, as
// withSupabase({ auth: "publishable", cors: CORS }, ...).
//
// The first three lines are the library's defaults (supabase-js/cors). A
// `headers` object replaces those rather than adding to them, so all of them
// are listed here; a request header missing from Allow-Headers is refused by
// the browser.
//
// Max-Age is the reason this file exists. Before a call the browser asks
// with an OPTIONS request whether it may make it, and without Max-Age it
// asks again every few seconds. Each OPTIONS writes a gateway log line, which
// counts towards the project's log quota (about 8% of all logs, measured
// 2026-12-14). Browsers apply their own maximum: 24 h in Firefox, 2 h in
// Chrome and Edge, less in Safari.
export const CORS = {
  headers: {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-retry-count, traceparent, tracestate, baggage",
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Max-Age": "86400",
  },
};
