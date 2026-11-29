// Is the course database on? /db-status answers with this, and /solutions-copy
// hands out the copy of the solutions on exactly the same test.
//
// This has to run on a server. A paused Supabase project has no DNS record at
// all: its hostname stops existing, so nothing answers and the 540 "project
// paused" status in Supabase's docs never arrives. A browser sees that as
// "Failed to fetch", exactly like a dead network, and scripts can't look at
// DNS. Measured 2026-11-07 on a paused project: NXDOMAIN from Cloudflare's own
// nameservers, for A and AAAA alike. A deleted project looks the same, and
// the site would say "paused" for that too.
//
// So "paused" is only ever said on proof: a 540, or DNS saying the name does
// not exist. A timeout, a 5xx, or a resolver that can't be reached is "down".

import type { Course } from "./course";

export type State = "up" | "paused" | "down";

const RESOLVERS = ["https://dns.google/resolve", "https://cloudflare-dns.com/dns-query"];
const DNS_NOERROR = 0;
const DNS_NXDOMAIN = 3;

// True only when a resolver says the name doesn't exist. Both resolvers
// unreachable is not proof of anything, so that's false.
async function hostnameMissing(hostname: string): Promise<boolean> {
  for (const resolver of RESOLVERS) {
    try {
      const res = await fetch(`${resolver}?name=${hostname}&type=A`, {
        headers: { accept: "application/dns-json" },
        signal: AbortSignal.timeout(2000),
      });
      const { Status } = await res.json() as { Status: number };
      if (Status === DNS_NXDOMAIN) return true;
      if (Status === DNS_NOERROR) return false;
    } catch { /* try the next one */ }
  }
  return false;
}

// One row of a table the site reads anyway, so this goes through the gateway,
// PostgREST and Postgres. Any answer under 500 means the database replied (a
// 404 is a course without that table yet), except 402, Supabase's "project
// restricted".
//
// On Cloudflare a fetch to a name that doesn't exist may not throw: it can
// come back as a 530 answer. DNS is asked in both cases.
export async function databaseState(course: Course): Promise<State> {
  try {
    const res = await fetch(`${course.supabaseUrl}/rest/v1/problem_solutions?select=id&limit=1`, {
      headers: { apikey: course.publishableKey, Authorization: `Bearer ${course.publishableKey}` },
      signal: AbortSignal.timeout(4000),
    });
    await res.body?.cancel();
    if (res.status === 540) return "paused";
    if (res.status !== 530) return res.status < 500 && res.status !== 402 ? "up" : "down";
  } catch { /* no answer at all: ask DNS below */ }
  return (await hostnameMissing(new URL(course.supabaseUrl).hostname)) ? "paused" : "down";
}
