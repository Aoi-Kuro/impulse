// Cloudflare doesn't cache what a Function answers by itself. Answers that
// don't depend on who asks are kept here, in the data centre's own cache, so
// however many people ask, the database is asked about once per period (per
// data centre). The browser is told to ask again every time.
export async function keptAtEdge(
  waitUntil: (p: Promise<unknown>) => void,
  url: string,
  seconds: number,
  make: () => Promise<Response>,
): Promise<Response> {
  const cache = (caches as unknown as { default: Cache }).default;
  const key = new Request(url);
  let res = await cache.match(key).catch(() => undefined);
  if (!res) {
    res = await make();
    const kept = new Response(res.clone().body, res);
    kept.headers.set("cache-control", `public, max-age=${seconds}`);
    waitUntil(cache.put(key, kept).catch(() => {}));
  }
  const out = new Response(res.body, res);
  out.headers.set("cache-control", "public, max-age=0, must-revalidate");
  return out;
}
