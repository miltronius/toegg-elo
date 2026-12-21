-- Rule checks for profile pictures (#148): set_player_avatar, set_team_avatar,
-- what get_players() and team_avatars reveal, and the avatars bucket policies.
-- Runs inside a transaction that is always rolled back: the fixtures disappear.
-- Usage: supabase db query --linked -f <abs path to this file>
-- (needs 20261221_avatars.sql applied; it is not a migration)
BEGIN;

-- Fixtures. a001 user owns b001, a002 admin, a003 viewer, a004 user unlinked.
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-4000-8000-00000000a001', 'avatar-owner@test.invalid'),
  ('00000000-0000-4000-8000-00000000a002', 'avatar-admin@test.invalid'),
  ('00000000-0000-4000-8000-00000000a003', 'avatar-viewer@test.invalid'),
  ('00000000-0000-4000-8000-00000000a004', 'avatar-other@test.invalid');
UPDATE profiles SET role = 'user'  WHERE id IN ('00000000-0000-4000-8000-00000000a001', '00000000-0000-4000-8000-00000000a004');
UPDATE profiles SET role = 'admin' WHERE id = '00000000-0000-4000-8000-00000000a002';
INSERT INTO players (id, name, anonymous_name) VALUES
  ('00000000-0000-4000-8000-00000000b001', 'Avatar Check 1', 'Anon 1'),
  ('00000000-0000-4000-8000-00000000b002', 'Avatar Check 2', 'Anon 2');
INSERT INTO player_accounts (player_id, user_id) VALUES
  ('00000000-0000-4000-8000-00000000b001', '00000000-0000-4000-8000-00000000a001');
-- Two uploaded pictures, one by a001 and one by a004.
INSERT INTO storage.objects (bucket_id, name, owner_id) VALUES
  ('avatars', '11111111-1111-4111-8111-111111111111.webp', '00000000-0000-4000-8000-00000000a001'),
  ('avatars', '22222222-2222-4222-8222-222222222222.webp', '00000000-0000-4000-8000-00000000a004');

CREATE FUNCTION pg_temp.act_as(uid UUID) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',
    CASE WHEN uid IS NULL THEN '{"role":"anon"}'
         ELSE json_build_object('sub', uid, 'role', 'authenticated')::text END,
    true);
$$;

CREATE FUNCTION pg_temp.expect(label TEXT, stmt TEXT, code TEXT) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE stmt;
  EXCEPTION WHEN OTHERS THEN
    IF code IS NULL OR SQLERRM <> code THEN
      RAISE EXCEPTION 'FAIL %: expected %, got %', label, COALESCE(code, 'success'), SQLERRM;
    END IF;
    RAISE NOTICE 'ok   %', label;
    RETURN;
  END;
  IF code IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL %: expected %, got success', label, code;
  END IF;
  RAISE NOTICE 'ok   %', label;
END;
$$;

-- expect_value(label, sql returning one text, want)
CREATE FUNCTION pg_temp.expect_value(label TEXT, stmt TEXT, want TEXT) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE got TEXT;
BEGIN
  EXECUTE stmt INTO got;
  IF got IS DISTINCT FROM want THEN
    RAISE EXCEPTION 'FAIL %: expected %, got %', label, want, got;
  END IF;
  RAISE NOTICE 'ok   %', label;
END;
$$;

-- ── Logged out ───────────────────────────────────────────────────
SET LOCAL ROLE anon;
SELECT pg_temp.act_as(NULL);
SELECT pg_temp.expect('anon cannot set a player picture', $q$SELECT set_player_avatar('00000000-0000-4000-8000-00000000b002', '22222222-2222-4222-8222-222222222222.webp')$q$, 'permission denied for function set_player_avatar');
SELECT pg_temp.expect('anon cannot set a team picture', $q$SELECT set_team_avatar('00000000-0000-4000-8000-00000000b001', '00000000-0000-4000-8000-00000000b002', '22222222-2222-4222-8222-222222222222.webp')$q$, 'permission denied for function set_team_avatar');

-- ── Viewer ───────────────────────────────────────────────────────
SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as('00000000-0000-4000-8000-00000000a003');
SELECT pg_temp.expect('viewer cannot set a player picture', $q$SELECT set_player_avatar('00000000-0000-4000-8000-00000000b002', '22222222-2222-4222-8222-222222222222.webp')$q$, 'not_allowed');
SELECT pg_temp.expect('viewer cannot set a team picture', $q$SELECT set_team_avatar('00000000-0000-4000-8000-00000000b001', '00000000-0000-4000-8000-00000000b002', '22222222-2222-4222-8222-222222222222.webp')$q$, 'not_allowed');
SELECT pg_temp.expect('viewer cannot upload', $q$INSERT INTO storage.objects (bucket_id, name) VALUES ('avatars', '33333333-3333-4333-8333-333333333333.webp')$q$, 'new row violates row-level security policy for table "objects"');

-- ── User a004, not linked ────────────────────────────────────────
SELECT pg_temp.act_as('00000000-0000-4000-8000-00000000a004');
SELECT pg_temp.expect('user cannot set a claimed player''s picture', $q$SELECT set_player_avatar('00000000-0000-4000-8000-00000000b001', '22222222-2222-4222-8222-222222222222.webp')$q$, 'player_already_linked');
SELECT pg_temp.expect('user sets an unclaimed player''s picture', $q$SELECT set_player_avatar('00000000-0000-4000-8000-00000000b002', '22222222-2222-4222-8222-222222222222.webp')$q$, NULL);
SELECT pg_temp.expect('a malformed name is refused', $q$SELECT set_player_avatar('00000000-0000-4000-8000-00000000b002', '../secret.webp')$q$, 'invalid_avatar');
SELECT pg_temp.expect('a name with no uploaded object is refused', $q$SELECT set_player_avatar('00000000-0000-4000-8000-00000000b002', '44444444-4444-4444-8444-444444444444.webp')$q$, 'invalid_avatar');
SELECT pg_temp.expect('an unknown player is refused', $q$SELECT set_player_avatar('00000000-0000-4000-8000-00000000b0ff', NULL)$q$, 'player_not_found');
SELECT pg_temp.expect('user sets a team picture', $q$SELECT set_team_avatar('00000000-0000-4000-8000-00000000b001', '00000000-0000-4000-8000-00000000b002', '22222222-2222-4222-8222-222222222222.webp')$q$, NULL);
SELECT pg_temp.expect('a team key out of order is refused', $q$SELECT set_team_avatar('00000000-0000-4000-8000-00000000b002', '00000000-0000-4000-8000-00000000b001', '22222222-2222-4222-8222-222222222222.webp')$q$, 'new row for relation "team_avatars" violates check constraint "team_avatars_canonical_order"');
SELECT pg_temp.expect('no direct write to team_avatars', $q$DELETE FROM team_avatars$q$, 'permission denied for table team_avatars');
SELECT pg_temp.expect('a bad upload name is refused', $q$INSERT INTO storage.objects (bucket_id, name) VALUES ('avatars', 'players/b001.webp')$q$, 'new row violates row-level security policy for table "objects"');
SELECT pg_temp.expect_value('user cannot delete someone else''s upload', $q$WITH d AS (DELETE FROM storage.objects WHERE bucket_id = 'avatars' AND name = '11111111-1111-4111-8111-111111111111.webp' RETURNING 1) SELECT count(*)::text FROM d$q$, '0');
SELECT pg_temp.expect_value('user sees pictures in get_players', $q$SELECT avatar_path FROM get_players() WHERE id = '00000000-0000-4000-8000-00000000b002'$q$, '22222222-2222-4222-8222-222222222222.webp');
SELECT pg_temp.expect_value('user reads team pictures', $q$SELECT count(*)::text FROM team_avatars WHERE player_id_lo = '00000000-0000-4000-8000-00000000b001'$q$, '1');

-- ── Owner a001 ───────────────────────────────────────────────────
SELECT pg_temp.act_as('00000000-0000-4000-8000-00000000a001');
SELECT pg_temp.expect('owner sets their own picture', $q$SELECT set_player_avatar('00000000-0000-4000-8000-00000000b001', '11111111-1111-4111-8111-111111111111.webp')$q$, NULL);
SELECT pg_temp.expect('owner removes their own picture', $q$SELECT set_player_avatar('00000000-0000-4000-8000-00000000b001', NULL)$q$, NULL);
SELECT pg_temp.expect_value('owner deletes their own upload', $q$WITH d AS (DELETE FROM storage.objects WHERE bucket_id = 'avatars' AND name = '11111111-1111-4111-8111-111111111111.webp' RETURNING 1) SELECT count(*)::text FROM d$q$, '1');

-- ── Viewer and anon see no pictures ──────────────────────────────
SELECT pg_temp.act_as('00000000-0000-4000-8000-00000000a003');
SELECT pg_temp.expect_value('viewer gets no picture from get_players', $q$SELECT COALESCE(avatar_path, 'none') FROM get_players() WHERE id = '00000000-0000-4000-8000-00000000b002'$q$, 'none');
SELECT pg_temp.expect_value('viewer reads no team pictures', $q$SELECT count(*)::text FROM team_avatars$q$, '0');
SELECT pg_temp.expect_value('viewer cannot list the bucket', $q$SELECT count(*)::text FROM storage.objects WHERE bucket_id = 'avatars'$q$, '0');
SET LOCAL ROLE anon;
SELECT pg_temp.act_as(NULL);
SELECT pg_temp.expect_value('anon gets no picture from get_players', $q$SELECT COALESCE(avatar_path, 'none') FROM get_players() WHERE id = '00000000-0000-4000-8000-00000000b002'$q$, 'none');
SELECT pg_temp.expect_value('anon reads no team pictures', $q$SELECT count(*)::text FROM team_avatars$q$, '0');

-- ── Admin ────────────────────────────────────────────────────────
SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as('00000000-0000-4000-8000-00000000a002');
SELECT pg_temp.expect('admin sets a claimed player''s picture', $q$SELECT set_player_avatar('00000000-0000-4000-8000-00000000b001', '22222222-2222-4222-8222-222222222222.webp')$q$, NULL);
SELECT pg_temp.expect('admin removes a team picture', $q$SELECT set_team_avatar('00000000-0000-4000-8000-00000000b001', '00000000-0000-4000-8000-00000000b002', NULL)$q$, NULL);
SELECT pg_temp.expect_value('admin deletes anyone''s upload', $q$WITH d AS (DELETE FROM storage.objects WHERE bucket_id = 'avatars' AND name = '22222222-2222-4222-8222-222222222222.webp' RETURNING 1) SELECT count(*)::text FROM d$q$, '1');

RESET ROLE;
SELECT 'all avatar checks passed' AS result;
ROLLBACK;
