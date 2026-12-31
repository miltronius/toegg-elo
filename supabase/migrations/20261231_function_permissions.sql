-- Close two SECURITY DEFINER functions to callers who shouldn't reach them (#153).
--
-- Supabase's default privileges grant EXECUTE on every new public function to
-- anon and authenticated, so a function that writes needs both a role check
-- that survives a NULL role and an explicit REVOKE.
--
-- No frontend or calculate-elo change needed. Re-running it is a no-op.

-- get_my_role() is NULL for a logged-out caller, NULL <> 'admin' is NULL, and IF
-- reads that as false - so the old check let them through. Otherwise unchanged.
CREATE OR REPLACE FUNCTION set_banner_order(p_ids UUID[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF COALESCE(get_my_role(), '') <> 'admin' THEN
    RAISE EXCEPTION 'Only admins can reorder banners';
  END IF;

  UPDATE banners b
  SET sort_order = o.idx,
      updated_at = NOW()
  FROM unnest(p_ids) WITH ORDINALITY AS o(id, idx)
  WHERE b.id = o.id
    -- Skip rows already in place so an unchanged drag writes nothing.
    AND b.sort_order IS DISTINCT FROM o.idx;
END;
$$;
REVOKE ALL ON FUNCTION set_banner_order(UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION set_banner_order(UUID[]) TO authenticated;

-- No role check, because a scheduled job has no user behind it. The app never
-- calls it, so no API client may: the SQL editor, pg_cron (both postgres) and
-- the service role still can.
REVOKE ALL ON FUNCTION apply_inactivity_penalties() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION apply_inactivity_penalties() SET search_path = public;
