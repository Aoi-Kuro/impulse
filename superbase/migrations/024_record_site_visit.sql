-- ============================================================================
-- Migration 024: a page load costs the database one request, and wakes nobody.
--
-- 1. record-visit wrote the visit and the device's "last seen" time in two
--    requests, each with its own gateway log line (logs have a quota).
--    record_site_visit() does both in one. A visit is still one row in
--    site_visits, so visits can be counted by day. Only record-visit (service
--    role) may call it.
--
-- 2. Migration 006's trigger told every open Stats screen about each visit,
--    and each of them then reloaded its numbers: visits times open screens.
--    It is dropped, also for pages opened before this change. "Total visits"
--    is now as old as the panel's last refresh (at most 45 s while the screen
--    is in use, poll.stats in js/core/site-config.js).
--
-- Run BEFORE deploying the record-visit that calls it: without the function
-- that version records nothing. Safe to run again.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.record_site_visit(p_device_id uuid DEFAULT NULL)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  INSERT INTO site_visits DEFAULT VALUES;
  INSERT INTO site_device_sightings (device_id, last_seen)
    SELECT p_device_id, now() WHERE p_device_id IS NOT NULL
    ON CONFLICT (device_id) DO UPDATE SET last_seen = excluded.last_seen;
$function$;
REVOKE ALL ON FUNCTION public.record_site_visit(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_site_visit(uuid) TO service_role;

DROP TRIGGER IF EXISTS site_visits_notify ON public.site_visits;
DROP FUNCTION IF EXISTS public._site_visits_notify();

COMMIT;

notify pgrst, 'reload schema';

-- ============================================================================
-- End of migration 024.
-- ============================================================================
