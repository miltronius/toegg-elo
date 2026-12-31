-- Checks that matches, rating history and existing achievements can't be
-- written around calculate-elo, and who may read team names (#161).
-- Runs inside a transaction that is always rolled back.
-- Usage: supabase db query --linked -f <abs path to this file>
BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-4000-8000-00000000a001', 'writes-user@test.invalid'),
  ('00000000-0000-4000-8000-00000000a002', 'writes-admin@test.invalid'),
  ('00000000-0000-4000-8000-00000000a003', 'writes-viewer@test.invalid');
UPDATE profiles SET role = 'user'  WHERE id = '00000000-0000-4000-8000-00000000a001';
UPDATE profiles SET role = 'admin' WHERE id = '00000000-0000-4000-8000-00000000a002';
INSERT INTO players (id, name, anonymous_name) VALUES
  ('00000000-0000-4000-8000-00000000b001', 'Writes Check 1', 'Anon 1'),
  ('00000000-0000-4000-8000-00000000b002', 'Writes Check 2', 'Anon 2'),
  ('00000000-0000-4000-8000-00000000b003', 'Writes Check 3', 'Anon 3'),
  ('00000000-0000-4000-8000-00000000b004', 'Writes Check 4', 'Anon 4');
INSERT INTO team_names (player_id_lo, player_id_hi, name) VALUES
  ('00000000-0000-4000-8000-00000000b001', '00000000-0000-4000-8000-00000000b002', 'Writes Check Team');
INSERT INTO player_achievements (player_id, achievement_id) VALUES
  ('00000000-0000-4000-8000-00000000b001', 'writes_check');

CREATE FUNCTION pg_temp.act_as(uid UUID) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',
    CASE WHEN uid IS NULL THEN '{"role":"anon"}'
         ELSE json_build_object('sub', uid, 'role', 'authenticated')::text END,
    true);
$$;

-- expect(label, sql, rows): run sql and require that many rows, or a refusal by
-- row-level security (NULL).
CREATE FUNCTION pg_temp.expect(label TEXT, stmt TEXT, expected BIGINT) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v_rows BIGINT;
BEGIN
  BEGIN
    EXECUTE stmt;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
  EXCEPTION WHEN insufficient_privilege THEN
    IF expected IS NOT NULL THEN
      RAISE EXCEPTION 'FAIL %: expected % rows, got %', label, expected, SQLERRM;
    END IF;
    RETURN;
  END;
  IF v_rows IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'FAIL %: expected %, got % rows', label,
      COALESCE(expected || ' rows', 'a refusal'), v_rows;
  END IF;
END;
$$;

CREATE FUNCTION pg_temp.insert_match(label TEXT, expected BIGINT) RETURNS void LANGUAGE sql AS $$
  SELECT pg_temp.expect(label, $q$INSERT INTO matches
    (team_a_player_1_id, team_a_player_2_id, team_b_player_1_id, team_b_player_2_id,
     winning_team, team_a_games, team_b_games, season_id)
    SELECT '00000000-0000-4000-8000-00000000b001', '00000000-0000-4000-8000-00000000b002',
           '00000000-0000-4000-8000-00000000b003', '00000000-0000-4000-8000-00000000b004',
           'A', 1, 0, id FROM seasons WHERE is_active$q$, expected);
$$;
CREATE FUNCTION pg_temp.insert_history(label TEXT, expected BIGINT) RETURNS void LANGUAGE sql AS $$
  SELECT pg_temp.expect(label, $q$INSERT INTO elo_history
    (player_id, season_id, elo_before, elo_after, elo_change)
    SELECT '00000000-0000-4000-8000-00000000b001', id, 1500, 1510, 10
      FROM seasons WHERE is_active$q$, expected);
$$;
CREATE FUNCTION pg_temp.read_team(label TEXT, expected BIGINT) RETURNS void LANGUAGE sql AS $$
  SELECT pg_temp.expect(label, $q$SELECT 1 FROM team_names WHERE name = 'Writes Check Team'$q$, expected);
$$;
CREATE FUNCTION pg_temp.change_achievement(label TEXT, expected BIGINT) RETURNS void LANGUAGE sql AS $$
  SELECT pg_temp.expect(label, $q$UPDATE player_achievements SET achievement_id = 'writes_changed'
    WHERE achievement_id = 'writes_check'$q$, expected);
$$;

-- ── Logged out ───────────────────────────────────────────────────
SET LOCAL ROLE anon;
SELECT pg_temp.act_as(NULL);
SELECT pg_temp.insert_match('logged-out caller cannot insert a match', NULL);
SELECT pg_temp.insert_history('logged-out caller cannot insert history', NULL);
SELECT pg_temp.change_achievement('logged-out caller cannot change an achievement', 0);
SELECT pg_temp.read_team('logged-out caller sees no team name', 0);

-- ── Viewer ───────────────────────────────────────────────────────
SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as('00000000-0000-4000-8000-00000000a003');
SELECT pg_temp.insert_match('viewer cannot insert a match', NULL);
SELECT pg_temp.insert_history('viewer cannot insert history', NULL);
SELECT pg_temp.change_achievement('viewer cannot change an achievement', 0);
SELECT pg_temp.read_team('viewer sees no team name', 0);

-- ── User ─────────────────────────────────────────────────────────
SELECT pg_temp.act_as('00000000-0000-4000-8000-00000000a001');
SELECT pg_temp.insert_match('user cannot insert a match', NULL);
SELECT pg_temp.insert_history('user cannot insert history', NULL);
SELECT pg_temp.change_achievement('user cannot change an achievement', 0);
SELECT pg_temp.read_team('user sees team names', 1);
-- upsertTeamName: ON CONFLICT DO UPDATE also needs the SELECT policy.
SELECT pg_temp.expect('user renames a team', $q$INSERT INTO team_names (player_id_lo, player_id_hi, name)
  VALUES ('00000000-0000-4000-8000-00000000b001', '00000000-0000-4000-8000-00000000b002', 'Writes Check Team')
  ON CONFLICT (player_id_lo, player_id_hi) DO UPDATE SET name = EXCLUDED.name$q$, 1);
SELECT pg_temp.expect('user names a new team', $q$INSERT INTO team_names (player_id_lo, player_id_hi, name)
  VALUES ('00000000-0000-4000-8000-00000000b003', '00000000-0000-4000-8000-00000000b004', 'Second Team')
  ON CONFLICT (player_id_lo, player_id_hi) DO UPDATE SET name = EXCLUDED.name$q$, 1);
-- recomputeAllAchievements after a claim or a first vote.
SELECT pg_temp.expect('user recompute skips a row that exists', $q$INSERT INTO player_achievements (player_id, achievement_id)
  VALUES ('00000000-0000-4000-8000-00000000b001', 'writes_check')
  ON CONFLICT (player_id, achievement_id, season_id) DO NOTHING$q$, 0);
SELECT pg_temp.expect('user recompute adds a new row', $q$INSERT INTO player_achievements (player_id, achievement_id)
  VALUES ('00000000-0000-4000-8000-00000000b002', 'writes_check')
  ON CONFLICT (player_id, achievement_id, season_id) DO NOTHING$q$, 1);

-- ── Admin ────────────────────────────────────────────────────────
SELECT pg_temp.act_as('00000000-0000-4000-8000-00000000a002');
SELECT pg_temp.insert_match('not even an admin inserts a match directly', NULL);
SELECT pg_temp.insert_history('not even an admin inserts history directly', NULL);
SELECT pg_temp.read_team('admin sees team names', 1);

-- ── Service role (calculate-elo) ─────────────────────────────────
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT pg_temp.insert_match('calculate-elo still inserts matches', 1);
SELECT pg_temp.insert_history('calculate-elo still inserts history', 1);

-- ── Admin again: deleteMatch ─────────────────────────────────────
SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as('00000000-0000-4000-8000-00000000a002');
SELECT pg_temp.expect('admin still deletes history', $q$DELETE FROM elo_history
  WHERE player_id = '00000000-0000-4000-8000-00000000b001'$q$, 1);
SELECT pg_temp.expect('admin still deletes a match', $q$DELETE FROM matches
  WHERE team_a_player_1_id = '00000000-0000-4000-8000-00000000b001'$q$, 1);

RESET ROLE;
SELECT 'all direct-write checks passed' AS result;
ROLLBACK;
