// Pages Function: /solutions-copy — the solutions, while the database is off.
//
// Holds every published solution as of the last deploy: `python minify.py
// --deploy` reads them from this course's database (the columns Go offline
// downloads, without each figure's TikZ source, which the page never draws
// from), compresses them with brotli and writes ../shared/solutions-copy.bin.
// That file is part of this function, never a file of the site, so nothing can
// download it except through here.
//
// It is handed out only while this function's own check finds the database
// off: databaseState(), the same test /db-status answers with. While the
// database is up the answer is a plain 404, whoever asks and whatever they
// send, so the copy can't be read then. The page (js/screens/solutions.js) asks only
// when its indicator already says the database is offline, and only once a
// solution is wanted.
//
// The body goes out still compressed, as "content-encoding: br": the browser
// unpacks it and this function never does ("encodeBody: manual" stops
// Cloudflare from compressing it a second time). Every browser takes brotli
// over HTTPS; a client that doesn't say so gets 406 rather than bytes it can't
// read. Nothing here is cached (no-store), so each answer follows the
// database's state at that moment.

import { COURSE } from "../shared/course";
import { databaseState } from "../shared/database";
// Empty in the repository: no copy, always 404.
import copy from "../shared/solutions-copy.bin";

// ISO time the rows were read; filled in by minify.py with the copy.
const BUILT_AT = "" /* <solutions-copy-built-at> */;

const answer = (status: number, text: string) =>
  new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

export const onRequest = async ({ request }: { request: Request & { cf?: { clientAcceptEncoding?: string } } }) => {
  if (request.method !== "GET") return answer(405, "Method not allowed");
  if (!copy.byteLength || !COURSE) return answer(404, "Not found");
  if ((await databaseState(COURSE)) === "up") return answer(404, "Not found");
  // Cloudflare rewrites accept-encoding on the way in; the client's own is here.
  const accepts = request.cf?.clientAcceptEncoding || request.headers.get("accept-encoding") || "";
  if (!/\bbr\b/.test(accepts)) return answer(406, "Needs brotli (accept-encoding: br)");
  return new Response(copy, {
    encodeBody: "manual",
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-encoding": "br",
      "cache-control": "no-store",
      "vary": "accept-encoding",
      "x-copy-built-at": BUILT_AT,
    },
  } as ResponseInit);
};
