-- Checks who may call the functions that write with full rights (#153).
-- Runs inside a transaction that is always rolled back.
-- Usage: supabase db query --linked -f <abs path to this file>
BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-4000-8000-00000000a001', 'perm-user@test.invalid'),
  ('00000000-0000-4000-8000-00000000a002', 'perm-admin@test.invalid');
UPDATE profiles SET role = 'user'  WHERE id = '00000000-0000-4000-8000-00000000a001';
UPDATE profiles SET role = 'admin' WHERE id = '00000000-0000-4000-8000-00000000a002';
INSERT INTO banners (id, message, sort_order) VALUES
  ('00000000-0000-4000-8000-00000000d001', 'Permission check', 99);

CREATE FUNCTION pg_temp.act_as(uid UUID) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',
    CASE WHEN uid IS NULL THEN '{"role":"anon"}'
         ELSE json_build_object('sub', uid, 'role', 'authenticated')::text END,
    true);
$$;

-- expect(label, sql, code): run sql, require it to fail with exactly `code`
-- (NULL = must succeed).
CREATE FUNCTION pg_temp.expect(label TEXT, stmt TEXT, code TEXT) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE stmt;
  EXCEPTION WHEN OTHERS THEN
    IF code IS NULL OR SQLERRM <> code THEN
      RAISE EXCEPTION 'FAIL %: expected %, got %', label, COALESCE(code, 'success'), SQLERRM;
    END IF;
    RETURN;
  END;
  IF code IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL %: expected %, got success', label, code;
  END IF;
END;
$$;

-- Nothing that writes with full rights is open to logged-out callers. Trigger
-- functions can't be called directly; the two reads are public on purpose.
DO $$
DECLARE v_open TEXT;
BEGIN
  SELECT string_agg(p.oid::regprocedure::text, ', ') INTO v_open
    FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef
     AND p.prorettype NOT IN ('trigger'::regtype, 'event_trigger'::regtype)
     AND p.proname NOT IN ('get_my_role', 'get_players')
     AND has_function_privilege('anon', p.oid, 'EXECUTE');
  IF v_open IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL open to logged-out callers: %', v_open;
  END IF;
END;
$$;

SET LOCAL ROLE anon;
SELECT pg_temp.act_as(NULL);
SELECT pg_temp.expect('anon cannot reorder banners', $q$SELECT set_banner_order(ARRAY['00000000-0000-4000-8000-00000000d001']::uuid[])$q$, 'permission denied for function set_banner_order');
SELECT pg_temp.expect('anon cannot apply penalties', $q$SELECT apply_inactivity_penalties()$q$, 'permission denied for function apply_inactivity_penalties');

SET LOCAL ROLE authenticated;
-- The role check on its own: signed in, but no profile, so get_my_role() is NULL.
SELECT pg_temp.act_as('00000000-0000-4000-8000-00000000a0ff');
SELECT pg_temp.expect('no role cannot reorder banners', $q$SELECT set_banner_order(ARRAY['00000000-0000-4000-8000-00000000d001']::uuid[])$q$, 'Only admins can reorder banners');
SELECT pg_temp.act_as('00000000-0000-4000-8000-00000000a001');
SELECT pg_temp.expect('user cannot reorder banners', $q$SELECT set_banner_order(ARRAY['00000000-0000-4000-8000-00000000d001']::uuid[])$q$, 'Only admins can reorder banners');
SELECT pg_temp.act_as('00000000-0000-4000-8000-00000000a002');
SELECT pg_temp.expect('admin reorders banners', $q$SELECT set_banner_order(ARRAY['00000000-0000-4000-8000-00000000d001']::uuid[])$q$, NULL);
SELECT pg_temp.expect('not even an admin applies penalties through the API', $q$SELECT apply_inactivity_penalties()$q$, 'permission denied for function apply_inactivity_penalties');

RESET ROLE;
DO $$
BEGIN
  IF (SELECT sort_order FROM banners WHERE id = '00000000-0000-4000-8000-00000000d001') IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'FAIL the admin''s order was not saved';
  END IF;
END;
$$;
SELECT pg_temp.expect('a scheduled job or the SQL editor still applies them', $q$SELECT apply_inactivity_penalties()$q$, NULL);

SELECT 'all function permission checks passed' AS result;
ROLLBACK;
