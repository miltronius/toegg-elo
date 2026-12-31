-- Rule checks for deleting and restoring players (#145).
-- Runs inside a transaction that is always rolled back: the fixtures, the
-- season it ends and everything else it writes disappear.
-- Usage: supabase db query --linked -f <abs path to this file>
BEGIN;

-- Fixtures. auth.users inserts fire handle_new_user, which makes viewer profiles.
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-4000-8000-00000000a001', 'delete-user@test.invalid'),
  ('00000000-0000-4000-8000-00000000a002', 'delete-admin@test.invalid'),
  ('00000000-0000-4000-8000-00000000a003', 'delete-viewer@test.invalid'),
  ('00000000-0000-4000-8000-00000000a004', 'delete-other@test.invalid');
UPDATE profiles SET role = 'user'  WHERE id IN ('00000000-0000-4000-8000-00000000a001', '00000000-0000-4000-8000-00000000a004');
UPDATE profiles SET role = 'admin' WHERE id = '00000000-0000-4000-8000-00000000a002';
-- b001-b004 played a match; b005 and b006 never did. b001 is claimed by a001.
INSERT INTO players (id, name, anonymous_name) VALUES
  ('00000000-0000-4000-8000-00000000b001', 'Delete Check 1', 'Anon 1'),
  ('00000000-0000-4000-8000-00000000b002', 'Delete Check 2', 'Anon 2'),
  ('00000000-0000-4000-8000-00000000b003', 'Delete Check 3', 'Anon 3'),
  ('00000000-0000-4000-8000-00000000b004', 'Delete Check 4', 'Anon 4'),
  ('00000000-0000-4000-8000-00000000b005', 'Delete Check 5', 'Anon 5'),
  ('00000000-0000-4000-8000-00000000b006', 'Delete Check 6', 'Anon 6');
INSERT INTO player_accounts (player_id, user_id) VALUES ('00000000-0000-4000-8000-00000000b001', '00000000-0000-4000-8000-00000000a001');
CREATE FUNCTION pg_temp.active() RETURNS UUID LANGUAGE sql SECURITY DEFINER AS
  'SELECT id FROM public.seasons WHERE is_active';
INSERT INTO matches (id, team_a_player_1_id, team_a_player_2_id, team_b_player_1_id, team_b_player_2_id, winning_team, team_a_games, team_b_games, season_id, created_at)
VALUES ('00000000-0000-4000-8000-00000000c001', '00000000-0000-4000-8000-00000000b001', '00000000-0000-4000-8000-00000000b002', '00000000-0000-4000-8000-00000000b003', '00000000-0000-4000-8000-00000000b004', 'A', 1, 0, pg_temp.active(), now() - INTERVAL '5 days');
INSERT INTO elo_history (player_id, match_id, season_id, elo_before, elo_after, elo_change, won)
SELECT id, '00000000-0000-4000-8000-00000000c001', pg_temp.active(), 1500, 1524, 24, true FROM players WHERE id IN ('00000000-0000-4000-8000-00000000b001', '00000000-0000-4000-8000-00000000b002');
UPDATE players SET current_elo = 1524, matches_played = 1, wins = 1 WHERE id IN ('00000000-0000-4000-8000-00000000b001', '00000000-0000-4000-8000-00000000b002');
-- A leftover inactivity penalty, as after deleting a player's only match.
INSERT INTO elo_history (player_id, season_id, elo_before, elo_after, elo_change, penalty_type)
VALUES ('00000000-0000-4000-8000-00000000b006', pg_temp.active(), 1500, 1470, -30, 'inactivity');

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

-- yes(label, sql): require a boolean query to be true. SECURITY DEFINER, so the
-- answer doesn't depend on what the acting role may read.
CREATE FUNCTION pg_temp.yes(label TEXT, stmt TEXT) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE v BOOLEAN;
BEGIN
  EXECUTE stmt INTO v;
  IF v IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'FAIL %', label;
  END IF;
  RAISE NOTICE 'ok   %', label;
END;
$$;

-- everyone_else(): everything a delete must not touch, as one hash.
CREATE FUNCTION pg_temp.everyone_else() RETURNS TEXT LANGUAGE sql SECURITY DEFINER AS $$
  SELECT md5(
    (SELECT string_agg(p::text, '|' ORDER BY p.id) FROM public.players p WHERE p.id <> '00000000-0000-4000-8000-00000000b001') ||
    (SELECT string_agg(h::text, '|' ORDER BY h.id) FROM public.elo_history h) ||
    (SELECT string_agg(m::text, '|' ORDER BY m.id) FROM public.matches m) ||
    (SELECT string_agg(s::text, '|' ORDER BY s.id) FROM public.player_season_stats s));
$$;

-- ── Who may delete and restore ───────────────────────────────────
SET LOCAL ROLE anon;
SELECT pg_temp.act_as(NULL);
SELECT pg_temp.expect('anon cannot delete', $q$SELECT delete_player('00000000-0000-4000-8000-00000000b005', true)$q$, 'permission denied for function delete_player');
SELECT pg_temp.expect('anon cannot set the date', $q$SELECT set_player_deletion_date('00000000-0000-4000-8000-00000000b001', now())$q$, 'permission denied for function set_player_deletion_date');
SELECT pg_temp.expect('anon cannot restore', $q$SELECT restore_player('00000000-0000-4000-8000-00000000b005')$q$, 'permission denied for function restore_player');

SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as('00000000-0000-4000-8000-00000000a003');
SELECT pg_temp.expect('viewer cannot delete', $q$SELECT delete_player('00000000-0000-4000-8000-00000000b005', true)$q$, 'not_allowed');
SELECT pg_temp.act_as('00000000-0000-4000-8000-00000000a001');
SELECT pg_temp.expect('user cannot delete', $q$SELECT delete_player('00000000-0000-4000-8000-00000000b005', false)$q$, 'not_allowed');
SELECT pg_temp.expect('not even their own player', $q$SELECT delete_player('00000000-0000-4000-8000-00000000b001', false)$q$, 'not_allowed');
SELECT pg_temp.expect('user cannot restore', $q$SELECT restore_player('00000000-0000-4000-8000-00000000b001')$q$, 'not_allowed');
SELECT pg_temp.expect('user cannot set the date', $q$SELECT set_player_deletion_date('00000000-0000-4000-8000-00000000b001', now())$q$, 'not_allowed');
SELECT pg_temp.expect_rows('nor directly', $q$UPDATE players SET deleted_at = now() WHERE id = '00000000-0000-4000-8000-00000000b001'$q$, 0);

-- ── Adding a player: only the names are the user's to choose ─────
SELECT pg_temp.expect('user adds a player', $q$INSERT INTO players (name, anonymous_name) VALUES ('Delete Check 7', 'Anon 7')$q$, NULL);
SELECT pg_temp.expect('but not with a rating', $q$INSERT INTO players (name, current_elo) VALUES ('Delete Check 8', 3000)$q$, 'new row violates row-level security policy for table "players"');
SELECT pg_temp.expect('nor with a record', $q$INSERT INTO players (name, matches_played, wins) VALUES ('Delete Check 8', 9, 9)$q$, 'new row violates row-level security policy for table "players"');
SELECT pg_temp.expect('nor already deleted', $q$INSERT INTO players (name, deleted_at) VALUES ('Delete Check 8', now())$q$, 'new row violates row-level security policy for table "players"');

-- ── Deleting a player who has played ─────────────────────────────
RESET ROLE;
CREATE TEMP TABLE before_delete AS SELECT pg_temp.everyone_else() AS h;
SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as('00000000-0000-4000-8000-00000000a002');
SELECT pg_temp.expect('no date for an active player', $q$SELECT set_player_deletion_date('00000000-0000-4000-8000-00000000b001', now())$q$, 'player_not_deleted');
SELECT pg_temp.expect('never for good', $q$SELECT delete_player('00000000-0000-4000-8000-00000000b001', true)$q$, 'player_has_matches');
SELECT pg_temp.expect('admin flags them', $q$SELECT delete_player('00000000-0000-4000-8000-00000000b001', false)$q$, NULL);
SELECT pg_temp.yes('with the date', $q$SELECT deleted_at = now() FROM public.players WHERE id = '00000000-0000-4000-8000-00000000b001'$q$);
SELECT pg_temp.yes('nobody else, no match and no rating changed', $q$SELECT h = pg_temp.everyone_else() FROM before_delete$q$);
SELECT pg_temp.yes('their own rating and record stay', $q$SELECT current_elo = 1524 AND matches_played = 1 AND wins = 1 FROM public.players WHERE id = '00000000-0000-4000-8000-00000000b001'$q$);
SELECT pg_temp.yes('the account link stays', $q$SELECT EXISTS (SELECT 1 FROM public.player_accounts WHERE player_id = '00000000-0000-4000-8000-00000000b001')$q$);
SELECT pg_temp.yes('get_players still names them', $q$SELECT name = 'Delete Check 1' AND deleted_at = now() FROM get_players() WHERE id = '00000000-0000-4000-8000-00000000b001'$q$);
SELECT pg_temp.expect('a date in the future is refused', $q$SELECT set_player_deletion_date('00000000-0000-4000-8000-00000000b001', now() + INTERVAL '25 hours')$q$, 'deletion_date_invalid');
SELECT pg_temp.expect('no date is not a restore', $q$SELECT set_player_deletion_date('00000000-0000-4000-8000-00000000b001', NULL)$q$, 'deletion_date_invalid');
SELECT pg_temp.expect('the end of today', $q$SELECT set_player_deletion_date('00000000-0000-4000-8000-00000000b001', now() + INTERVAL '5 hours')$q$, NULL);
SELECT pg_temp.yes('is stored as now', $q$SELECT deleted_at = now() FROM public.players WHERE id = '00000000-0000-4000-8000-00000000b001'$q$);
SELECT pg_temp.expect('an earlier date', $q$SELECT set_player_deletion_date('00000000-0000-4000-8000-00000000b001', now() - INTERVAL '3 days')$q$, NULL);
SELECT pg_temp.yes('is stored, and changes nothing else', $q$SELECT h = pg_temp.everyone_else() AND (SELECT deleted_at = now() - INTERVAL '3 days' AND current_elo = 1524 FROM public.players WHERE id = '00000000-0000-4000-8000-00000000b001') FROM before_delete$q$);
SELECT pg_temp.expect('but not before their last game', $q$SELECT set_player_deletion_date('00000000-0000-4000-8000-00000000b001', now() - INTERVAL '6 days')$q$, 'deletion_date_before_last_game');
SELECT pg_temp.expect('an unknown player has none', $q$SELECT set_player_deletion_date('00000000-0000-4000-8000-00000000b0ff', now())$q$, 'player_not_found');
SELECT pg_temp.expect('deleting twice is a no-op', $q$SELECT delete_player('00000000-0000-4000-8000-00000000b001', false)$q$, NULL);
SELECT pg_temp.yes('and keeps the first date', $q$SELECT deleted_at = now() - INTERVAL '3 days' FROM public.players WHERE id = '00000000-0000-4000-8000-00000000b001'$q$);
SELECT pg_temp.expect('an unknown player is refused', $q$SELECT delete_player('00000000-0000-4000-8000-00000000b0ff', false)$q$, 'player_not_found');
SELECT pg_temp.act_as(NULL);
SELECT pg_temp.yes('visitors see the date, not the name', $q$SELECT name = 'Anon 1' AND deleted_at IS NOT NULL FROM get_players() WHERE id = '00000000-0000-4000-8000-00000000b001'$q$);

-- ── Deleting a player who hasn't ─────────────────────────────────
SELECT pg_temp.act_as('00000000-0000-4000-8000-00000000a002');
SELECT pg_temp.expect('admin deletes them for good', $q$SELECT delete_player('00000000-0000-4000-8000-00000000b005', true)$q$, NULL);
SELECT pg_temp.expect('a leftover penalty doesn''t stop it', $q$SELECT delete_player('00000000-0000-4000-8000-00000000b006', true)$q$, NULL);
SELECT pg_temp.yes('both gone', $q$SELECT NOT EXISTS (SELECT 1 FROM public.players WHERE id IN ('00000000-0000-4000-8000-00000000b005', '00000000-0000-4000-8000-00000000b006'))$q$);

-- ── No new matches ───────────────────────────────────────────────
CREATE FUNCTION pg_temp.play(p1 UUID) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.matches (team_a_player_1_id, team_a_player_2_id, team_b_player_1_id, team_b_player_2_id, winning_team, team_a_games, team_b_games, season_id)
  VALUES ('00000000-0000-4000-8000-00000000b002', '00000000-0000-4000-8000-00000000b003', '00000000-0000-4000-8000-00000000b004', p1, 'A', 1, 0, pg_temp.active());
$$;
SELECT pg_temp.expect('no match with a deleted player', $q$SELECT pg_temp.play('00000000-0000-4000-8000-00000000b001')$q$, 'player_deleted');
RESET ROLE;
INSERT INTO players (id, name) VALUES ('00000000-0000-4000-8000-00000000b009', 'Delete Check 9');
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT pg_temp.expect('nor through calculate-elo', $q$SELECT pg_temp.play('00000000-0000-4000-8000-00000000b001')$q$, 'player_deleted');
SELECT pg_temp.expect('everyone else still plays', $q$SELECT pg_temp.play('00000000-0000-4000-8000-00000000b009')$q$, NULL);

-- ── No claiming or linking ───────────────────────────────────────
SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as('00000000-0000-4000-8000-00000000a002');
SELECT pg_temp.expect('admin flags an unclaimed player', $q$SELECT delete_player('00000000-0000-4000-8000-00000000b004', false)$q$, NULL);
SELECT pg_temp.expect('admin cannot link them', $q$SELECT admin_link_player('00000000-0000-4000-8000-00000000a004', '00000000-0000-4000-8000-00000000b004')$q$, 'player_deleted');
SELECT pg_temp.act_as('00000000-0000-4000-8000-00000000a004');
SELECT pg_temp.expect('user cannot claim them', $q$SELECT claim_player('00000000-0000-4000-8000-00000000b004')$q$, 'player_deleted');
SELECT pg_temp.expect('but can claim someone else', $q$SELECT claim_player('00000000-0000-4000-8000-00000000b002')$q$, NULL);

-- ── Penalties pass them by ───────────────────────────────────────
RESET ROLE;
UPDATE seasons SET inactivity_penalty_percent = 2 WHERE is_active;
UPDATE player_season_stats SET last_match_at = NULL WHERE player_id IN ('00000000-0000-4000-8000-00000000b001', '00000000-0000-4000-8000-00000000b003') AND season_id = pg_temp.active();
CREATE TEMP TABLE penalised AS SELECT out_player_id AS id FROM apply_inactivity_penalties();
SELECT pg_temp.yes('a deleted player''s rating stands still', $q$SELECT NOT EXISTS (SELECT 1 FROM penalised WHERE id = '00000000-0000-4000-8000-00000000b001')$q$);
SELECT pg_temp.yes('everyone else is penalised as before', $q$SELECT EXISTS (SELECT 1 FROM penalised WHERE id = '00000000-0000-4000-8000-00000000b003')$q$);

-- ── A new season ─────────────────────────────────────────────────
SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as('00000000-0000-4000-8000-00000000a002');
SELECT pg_temp.expect('admin starts a new season', $q$SELECT end_season_and_start_new('Delete Check', 48, 0, 0.25)$q$, NULL);
SELECT pg_temp.yes('it leaves deleted players out', $q$SELECT NOT EXISTS (SELECT 1 FROM public.player_season_stats WHERE season_id = pg_temp.active() AND player_id IN ('00000000-0000-4000-8000-00000000b001', '00000000-0000-4000-8000-00000000b004'))$q$);
SELECT pg_temp.yes('and has everyone else', $q$SELECT (SELECT count(*) FROM public.player_season_stats WHERE season_id = pg_temp.active()) = (SELECT count(*) FROM public.players WHERE deleted_at IS NULL)$q$);
SELECT pg_temp.expect('admin restores one', $q$SELECT restore_player('00000000-0000-4000-8000-00000000b001')$q$, NULL);
SELECT pg_temp.yes('the date is gone', $q$SELECT deleted_at IS NULL FROM public.players WHERE id = '00000000-0000-4000-8000-00000000b001'$q$);
SELECT pg_temp.yes('they join the season at 1500', $q$SELECT s.current_season_elo = 1500 AND s.elo_at_start = p.current_elo AND s.wins + s.losses = 0 FROM public.player_season_stats s JOIN public.players p ON p.id = s.player_id WHERE s.season_id = pg_temp.active() AND p.id = '00000000-0000-4000-8000-00000000b001'$q$);
SELECT pg_temp.expect('restoring twice is a no-op', $q$SELECT restore_player('00000000-0000-4000-8000-00000000b001')$q$, NULL);
SELECT pg_temp.expect('restoring nobody is refused', $q$SELECT restore_player('00000000-0000-4000-8000-00000000b0ff')$q$, 'player_not_found');
SELECT pg_temp.expect('and they can play again', $q$SELECT pg_temp.play('00000000-0000-4000-8000-00000000b001')$q$, 'player_deleted');
SELECT pg_temp.expect('once the other one is back too', $q$SELECT restore_player('00000000-0000-4000-8000-00000000b004')$q$, NULL);
-- Only calculate-elo inserts matches, and it writes with the service role.
SET LOCAL ROLE service_role;
SELECT pg_temp.expect('they play', $q$SELECT pg_temp.play('00000000-0000-4000-8000-00000000b001')$q$, NULL);

-- ── A restore within the season puts everything back ─────────────
RESET ROLE;
UPDATE player_season_stats SET wins = 3, current_season_elo = 1600 WHERE season_id = pg_temp.active() AND player_id IN ('00000000-0000-4000-8000-00000000b001', '00000000-0000-4000-8000-00000000b002', '00000000-0000-4000-8000-00000000b003');
CREATE TEMP TABLE before_round_trip AS SELECT pg_temp.everyone_else() AS h, (SELECT p::text FROM players p WHERE id = '00000000-0000-4000-8000-00000000b001') AS me;
SET LOCAL ROLE authenticated;
SELECT delete_player('00000000-0000-4000-8000-00000000b001', false);
SELECT restore_player('00000000-0000-4000-8000-00000000b001');
SELECT pg_temp.yes('same as before', $q$SELECT h = pg_temp.everyone_else() AND me = (SELECT p::text FROM public.players p WHERE id = '00000000-0000-4000-8000-00000000b001') FROM before_round_trip$q$);

-- ── Season Awards: votes stay, nominations stop ──────────────────
RESET ROLE;
-- now() stands still in a transaction, and a ballot closes after its season starts.
UPDATE seasons SET started_at = now() - INTERVAL '1 hour' WHERE is_active;
SET LOCAL ROLE authenticated;
SELECT pg_temp.expect('admin opens voting', $q$SELECT open_award_voting(pg_temp.active())$q$, NULL);
SELECT pg_temp.act_as('00000000-0000-4000-8000-00000000a001');
SELECT pg_temp.expect('a vote for b003', $q$SELECT cast_award_vote(pg_temp.active(), 'award_fun', '00000000-0000-4000-8000-00000000b003')$q$, NULL);
SELECT pg_temp.act_as('00000000-0000-4000-8000-00000000a002');
SELECT pg_temp.expect('b003 is deleted', $q$SELECT delete_player('00000000-0000-4000-8000-00000000b003', false)$q$, NULL);
SELECT pg_temp.act_as('00000000-0000-4000-8000-00000000a004');
SELECT pg_temp.expect('no new nomination', $q$SELECT cast_award_vote(pg_temp.active(), 'award_fun', '00000000-0000-4000-8000-00000000b003')$q$, 'nominee_not_eligible');
SELECT pg_temp.act_as('00000000-0000-4000-8000-00000000a002');
SELECT pg_temp.expect('admin counts', $q$SELECT finalize_season_awards(pg_temp.active())$q$, NULL);
SELECT pg_temp.yes('the vote counted, and b003 won', $q$SELECT votes = 1 AND is_winner FROM public.season_award_results WHERE season_id = pg_temp.active() AND award_id = 'award_fun' AND player_id = '00000000-0000-4000-8000-00000000b003'$q$);

RESET ROLE;
SELECT 'all delete_player checks passed' AS result;
ROLLBACK;
