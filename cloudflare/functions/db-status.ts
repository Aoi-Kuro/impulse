// Pages Function: /db-status — is the course database on?
//
// Answers { "state": "up" | "paused" | "down" }. js/core/db-status.js asks only
// after a request to Supabase has failed, so a healthy site never calls this.
// How the state is told apart: ../shared/database.ts.
//
// The answer doesn't depend on who asks, so it is kept for 60 s: however many
// tabs ask, the database is probed about once a minute.
//
// Deployed with the site by `python minify.py --deploy`.

import { COURSE } from "../shared/course";
import { databaseState } from "../shared/database";
import { keptAtEdge } from "../shared/edge-cache";

const answer = (state: string) =>
  new Response(JSON.stringify({ state }), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=0, must-revalidate",
    },
  });

export const onRequest = async (context: { request: Request; waitUntil(p: Promise<unknown>): void }) => {
  // Not filled in: js/core/db-status.js reads anything else as "nothing to report".
  const course = COURSE;
  if (!course) return answer("unknown");
  const url = new URL("/db-status", context.request.url).href;   // whatever query was sent
  return keptAtEdge((p) => context.waitUntil(p), url, 60, async () => answer(await databaseState(course)));
};
