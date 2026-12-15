-- Rule checks for rename_player and the admin-only UPDATE on players (#118).
-- Runs inside a transaction that is always rolled back: the fixtures disappear.
-- Usage: supabase db query --linked -f <abs path to this file>
BEGIN;

-- Fixtures. auth.users inserts fire handle_new_user, which makes viewer profiles.
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-4000-8000-00000000a001', 'rename-owner@test.invalid'),
  ('00000000-0000-4000-8000-00000000a002', 'rename-admin@test.invalid'),
  ('00000000-0000-4000-8000-00000000a003', 'rename-viewer@test.invalid'),
  ('00000000-0000-4000-8000-00000000a004', 'rename-other@test.invalid');
UPDATE profiles SET role = 'user'  WHERE id IN ('00000000-0000-4000-8000-00000000a001', '00000000-0000-4000-8000-00000000a004');
UPDATE profiles SET role = 'admin' WHERE id = '00000000-0000-4000-8000-00000000a002';
-- b001 is claimed by a001, b002 by the viewer (a demoted account keeps its
-- link), b003 by nobody.
INSERT INTO players (id, name, anonymous_name) VALUES
  ('00000000-0000-4000-8000-00000000b001', 'Rename Check 1', 'Anon 1'),
  ('00000000-0000-4000-8000-00000000b002', 'Rename Check 2', 'Anon 2'),
  ('00000000-0000-4000-8000-00000000b003', 'Rename Check 3', 'Anon 3');
INSERT INTO player_accounts (player_id, user_id) VALUES
  ('00000000-0000-4000-8000-00000000b001', '00000000-0000-4000-8000-00000000a001'),
  ('00000000-0000-4000-8000-00000000b002', '00000000-0000-4000-8000-00000000a003');

-- act as: pass a user id, or NULL for a logged-out (anon) caller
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
    RAISE NOTICE 'ok   %', label;
    RETURN;
  END;
  IF code IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL %: expected %, got success', label, code;
  END IF;
  RAISE NOTICE 'ok   %', label;
END;
$$;

-- expect_rows(label, sql, n): RLS hides rows from a refused UPDATE rather than
-- raising, so a direct write is checked by how many rows it touched.
CREATE FUNCTION pg_temp.expect_rows(label TEXT, stmt TEXT, n INT) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v_rows INT;
BEGIN
  EXECUTE stmt;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> n THEN
    RAISE EXCEPTION 'FAIL %: expected % row(s), got %', label, n, v_rows;
  END IF;
  RAISE NOTICE 'ok   %', label;
END;
$$;

-- names(label, id, name, anon): what is stored now. SECURITY DEFINER, so the
-- answer doesn't depend on what the acting role may read.
CREATE FUNCTION pg_temp.names(label TEXT, p UUID, want TEXT, want_anon TEXT) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE r RECORD;
BEGIN
  SELECT name, anonymous_name INTO r FROM public.players WHERE id = p;
  IF r.name IS DISTINCT FROM want OR r.anonymous_name IS DISTINCT FROM want_anon THEN
    RAISE EXCEPTION 'FAIL %: expected % / %, got % / %', label, want, want_anon, r.name, r.anonymous_name;
  END IF;
  RAISE NOTICE 'ok   %', label;
END;
$$;

-- ── Logged out ───────────────────────────────────────────────────
SET LOCAL ROLE anon;
SELECT pg_temp.act_as(NULL);
SELECT pg_temp.expect('anon cannot rename', $q$SELECT rename_player('00000000-0000-4000-8000-00000000b003', 'Hacked')$q$, 'permission denied for function rename_player');
SELECT pg_temp.expect_rows('anon cannot update directly', $q$UPDATE players SET name = 'Hacked' WHERE id = '00000000-0000-4000-8000-00000000b003'$q$, 0);

-- ── Viewer, linked to b002 ───────────────────────────────────────
SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as('00000000-0000-4000-8000-00000000a003');
SELECT pg_temp.expect('viewer cannot rename', $q$SELECT rename_player('00000000-0000-4000-8000-00000000b003', 'Hacked')$q$, 'not_allowed');
SELECT pg_temp.expect('a linked viewer cannot rename their own player', $q$SELECT rename_player('00000000-0000-4000-8000-00000000b002', 'Hacked')$q$, 'not_allowed');

-- ── User a004, not linked ────────────────────────────────────────
SELECT pg_temp.act_as('00000000-0000-4000-8000-00000000a004');
SELECT pg_temp.expect('user cannot rename a claimed player', $q$SELECT rename_player('00000000-0000-4000-8000-00000000b001', 'Hacked')$q$, 'player_already_linked');
SELECT pg_temp.expect('nor change their anonymous name', $q$SELECT rename_player('00000000-0000-4000-8000-00000000b001', p_anonymous_name => 'Hacked')$q$, 'player_already_linked');
SELECT pg_temp.names('the claimed player is unchanged', '00000000-0000-4000-8000-00000000b001', 'Rename Check 1', 'Anon 1');
SELECT pg_temp.expect('user renames an unclaimed player', $q$SELECT rename_player('00000000-0000-4000-8000-00000000b003', '  Renamed 3  ')$q$, NULL);
SELECT pg_temp.names('trimmed, anonymous name untouched', '00000000-0000-4000-8000-00000000b003', 'Renamed 3', 'Anon 3');
SELECT pg_temp.expect('user changes an unclaimed anonymous name', $q$SELECT rename_player('00000000-0000-4000-8000-00000000b003', p_anonymous_name => 'New Anon 3')$q$, NULL);
SELECT pg_temp.names('name untouched', '00000000-0000-4000-8000-00000000b003', 'Renamed 3', 'New Anon 3');
SELECT pg_temp.expect('a blank name is refused', $q$SELECT rename_player('00000000-0000-4000-8000-00000000b003', '   ')$q$, 'name_required');
SELECT pg_temp.expect('a blank anonymous name is refused', $q$SELECT rename_player('00000000-0000-4000-8000-00000000b003', p_anonymous_name => '')$q$, 'name_required');
SELECT pg_temp.expect('a taken name is refused', $q$SELECT rename_player('00000000-0000-4000-8000-00000000b003', 'Rename Check 1')$q$, 'duplicate key value violates unique constraint "players_name_key"');
SELECT pg_temp.expect('an unknown player is refused', $q$SELECT rename_player('00000000-0000-4000-8000-00000000b0ff', 'Nobody')$q$, 'player_not_found');

-- No direct UPDATE at all, whatever the column or the player.
SELECT pg_temp.expect_rows('user cannot update a claimed player directly', $q$UPDATE players SET name = 'Hacked' WHERE id = '00000000-0000-4000-8000-00000000b001'$q$, 0);
SELECT pg_temp.expect_rows('nor an unclaimed one', $q$UPDATE players SET name = 'Hacked' WHERE id = '00000000-0000-4000-8000-00000000b003'$q$, 0);
SELECT pg_temp.expect_rows('nor any rating', $q$UPDATE players SET current_elo = 3000 WHERE id = '00000000-0000-4000-8000-00000000b003'$q$, 0);
SELECT pg_temp.expect('nor through an upsert', $q$INSERT INTO players (id, name) VALUES ('00000000-0000-4000-8000-00000000b003', 'Hacked') ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name$q$, 'new row violates row-level security policy (USING expression) for table "players"');
-- createPlayer: INSERT ... RETURNING still works for a user.
SELECT pg_temp.expect_rows('user still creates players', $q$INSERT INTO players (name, anonymous_name) VALUES ('Rename Check 4', 'Anon 4') RETURNING *$q$, 1);

-- ── User a001, the owner of b001 ─────────────────────────────────
SELECT pg_temp.act_as('00000000-0000-4000-8000-00000000a001');
SELECT pg_temp.expect('owner renames their own player', $q$SELECT rename_player('00000000-0000-4000-8000-00000000b001', 'Renamed 1', 'New Anon 1')$q$, NULL);
SELECT pg_temp.names('both names changed', '00000000-0000-4000-8000-00000000b001', 'Renamed 1', 'New Anon 1');
SELECT pg_temp.expect('owner cannot rename someone else''s', $q$SELECT rename_player('00000000-0000-4000-8000-00000000b002', 'Hacked')$q$, 'player_already_linked');
SELECT pg_temp.expect_rows('owner cannot update their own row directly', $q$UPDATE players SET current_elo = 3000 WHERE id = '00000000-0000-4000-8000-00000000b001'$q$, 0);

-- ── Admin ────────────────────────────────────────────────────────
SELECT pg_temp.act_as('00000000-0000-4000-8000-00000000a002');
SELECT pg_temp.expect('admin renames a claimed player', $q$SELECT rename_player('00000000-0000-4000-8000-00000000b001', 'Admin 1', 'Admin Anon 1')$q$, NULL);
SELECT pg_temp.names('both names changed by the admin', '00000000-0000-4000-8000-00000000b001', 'Admin 1', 'Admin Anon 1');
SELECT pg_temp.expect('admin renames a player claimed by a demoted account', $q$SELECT rename_player('00000000-0000-4000-8000-00000000b002', 'Admin 2')$q$, NULL);
SELECT pg_temp.names('renamed by the admin', '00000000-0000-4000-8000-00000000b002', 'Admin 2', 'Anon 2');
SELECT pg_temp.expect('admin renames an unclaimed player', $q$SELECT rename_player('00000000-0000-4000-8000-00000000b003', 'Admin 3', 'Admin Anon 3')$q$, NULL);
SELECT pg_temp.names('unclaimed one renamed too', '00000000-0000-4000-8000-00000000b003', 'Admin 3', 'Admin Anon 3');
SELECT pg_temp.expect('not even an admin renames nobody', $q$SELECT rename_player('00000000-0000-4000-8000-00000000b0ff', 'Nobody')$q$, 'player_not_found');
-- deleteMatch recomputes the players' totals from the admin's browser.
SELECT pg_temp.expect_rows('admin still updates directly', $q$UPDATE players SET current_elo = 1510, wins = 1 WHERE id = '00000000-0000-4000-8000-00000000b001'$q$, 1);

-- ── Service role (calculate-elo) ─────────────────────────────────
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT pg_temp.expect_rows('calculate-elo still updates', $q$UPDATE players SET current_elo = 1520 WHERE id = '00000000-0000-4000-8000-00000000b001'$q$, 1);

RESET ROLE;
SELECT 'all rename_player checks passed' AS result;
ROLLBACK;
