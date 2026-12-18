-- ============================================================================
-- Migration 023: the Stats panel's numbers in one request.
--
-- The panel called three functions for each refresh: get_stats_panel,
-- get_total_quiz_attempts and get_my_total_quiz_attempts. Every request
-- writes a gateway log line, and logs have a quota. get_stats_panel now
-- returns the two quiz counts as well, as its last two columns.
--
-- The other two functions stay: a page opened before this change still calls
-- them. The site works with and without this migration (js/screens/stats.js),
-- so it can run before or after a site deploy. Safe to run again.
--
-- A function's columns can't be changed in place, hence the DROP; the
-- transaction means no request ever finds the function missing.
-- ============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.get_stats_panel(uuid);

CREATE OR REPLACE FUNCTION public.get_stats_panel(p_device_id uuid)
 RETURNS TABLE(joined_at timestamp with time zone, my_total_messages bigint, total_participants bigint, total_unique_participants bigint, total_visits bigint, total_quiz_attempts bigint, my_total_quiz_attempts bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select
    (
      select i.created_at
      from identity_devices d
      join identities i on i.id = d.identity_id
      where d.device_id = p_device_id
    ) as joined_at,
    (
      select (select count(*) from forum_messages fm where fm.identity_id = idev.identity_id)
      from identity_devices idev
      where idev.device_id = p_device_id
    ) as my_total_messages,
    (select count(*) from identities
      where deleted_at is null and not deletion_pending)              as total_participants,
    (
      select count(distinct coalesce(d.identity_id::text, s.device_id::text))
      from site_device_sightings s
      left join identity_devices d on d.device_id = s.device_id
    ) as total_unique_participants,
    (select count(*) from site_visits) as total_visits,
    (select total_ever from quiz_attempts_counter where id = 1) as total_quiz_attempts,
    coalesce((
      select i.total_quiz_attempts_ever
      from identity_devices d
      join identities i on i.id = d.identity_id
      where d.device_id = p_device_id
    ), 0) as my_total_quiz_attempts;
$function$;
GRANT EXECUTE ON FUNCTION public.get_stats_panel(uuid) TO anon, authenticated;

COMMIT;

notify pgrst, 'reload schema';

-- ============================================================================
-- End of migration 023.
-- ============================================================================
