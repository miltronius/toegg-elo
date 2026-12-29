-- Delete and restore players from the Admin tab (#145).
--
-- A player who has matches is never removed: their matches are also three other
-- players' results and ratings. They are flagged with the date instead
-- (players.deleted_at), which keeps everything that happened and stops what
-- would come next - matches, claims, nominations, new seasons, penalties.
-- A player without matches is removed for good.
--
-- Release order: before the frontend, which reads deleted_at and calls
-- delete_player / restore_player / set_player_deletion_date. The old frontend keeps working. calculate-elo
-- needs no deploy: the trigger in section 4 refuses its insert.
--
-- Safe to run on a database in any state, and re-running it is a no-op.

ALTER TABLE players ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

-- ============================================================
-- 1. delete_player / restore_player / set_player_deletion_date
-- ============================================================
-- p_permanently is what the admin confirmed, and the function does exactly that
-- or refuses: if a match was recorded since the page loaded, a permanent delete
-- raises player_has_matches instead of quietly becoming a flag.
-- Codes: not_allowed, player_not_found, player_has_matches.
CREATE OR REPLACE FUNCTION delete_player(p_player_id UUID, p_permanently BOOLEAN)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- COALESCE: get_my_role() is NULL for a logged-out caller, and NULL <> 'admin'
  -- is NULL, which IF treats as false - i.e. it would let them through.
  IF COALESCE(get_my_role(), '') <> 'admin' THEN
    RAISE EXCEPTION 'not_allowed';
  END IF;

  -- Locks the player, so a match can't land between the check and the delete.
  PERFORM 1 FROM players WHERE id = p_player_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'player_not_found';
  END IF;

  IF NOT COALESCE(p_permanently, false) THEN
    -- A second delete keeps the first date.
    UPDATE players SET deleted_at = now()
     WHERE id = p_player_id AND deleted_at IS NULL;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM matches
     WHERE p_player_id IN (team_a_player_1_id, team_a_player_2_id,
                           team_b_player_1_id, team_b_player_2_id)
  ) THEN
    RAISE EXCEPTION 'player_has_matches';
  END IF;
  -- Without matches only inactivity penalties can be left here, and
  -- elo_history's foreign key doesn't cascade. Everything else does.
  DELETE FROM elo_history WHERE player_id = p_player_id AND match_id IS NULL;
  DELETE FROM players WHERE id = p_player_id;
END;
$$;

CREATE OR REPLACE FUNCTION restore_player(p_player_id UUID)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF COALESCE(get_my_role(), '') <> 'admin' THEN
    RAISE EXCEPTION 'not_allowed';
  END IF;
  UPDATE players SET deleted_at = NULL WHERE id = p_player_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'player_not_found';
  END IF;
  -- A season that started in the meantime left them out. Without a row
  -- increment_season_stats, a bare UPDATE, would silently record nothing. Same
  -- values as end_season_and_start_new and on_player_created.
  INSERT INTO player_season_stats
    (player_id, season_id, elo_at_start, current_season_elo, wins, losses)
  SELECT p.id, s.id, p.current_elo, 1500, 0, 0
    FROM players p CROSS JOIN seasons s
   WHERE p.id = p_player_id AND s.is_active
  ON CONFLICT (player_id, season_id) DO NOTHING;
END;
$$;

-- Moves a deleted player's date, i.e. where their graph lines end: an admin often
-- deletes someone well after they left. Not before their last match, though, or
-- the line would end before results that count. The date only places that end:
-- what a deleted player is kept out of depends on having one, not on which. The
-- client sends the end of the chosen day, hence the day of slack: today's is
-- stored as now, anything later is refused. NULL is refused too, since only
-- restore_player may clear the date (it adds the season row).
-- Codes: not_allowed, player_not_found, player_not_deleted, deletion_date_invalid,
-- deletion_date_before_last_game.
CREATE OR REPLACE FUNCTION set_player_deletion_date(p_player_id UUID, p_deleted_at TIMESTAMPTZ)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_current TIMESTAMPTZ;
BEGIN
  IF COALESCE(get_my_role(), '') <> 'admin' THEN
    RAISE EXCEPTION 'not_allowed';
  END IF;
  SELECT deleted_at INTO v_current FROM players WHERE id = p_player_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'player_not_found';
  END IF;
  IF v_current IS NULL THEN
    RAISE EXCEPTION 'player_not_deleted';
  END IF;
  IF p_deleted_at IS NULL OR p_deleted_at > now() + INTERVAL '24 hours' THEN
    RAISE EXCEPTION 'deletion_date_invalid';
  END IF;
  IF EXISTS (
    SELECT 1 FROM matches
     WHERE p_player_id IN (team_a_player_1_id, team_a_player_2_id,
                           team_b_player_1_id, team_b_player_2_id)
       AND created_at > LEAST(p_deleted_at, now())
  ) THEN
    RAISE EXCEPTION 'deletion_date_before_last_game';
  END IF;
  UPDATE players SET deleted_at = LEAST(p_deleted_at, now()) WHERE id = p_player_id;
END;
$$;

-- Supabase's default privileges grant EXECUTE on new public functions to anon.
REVOKE ALL ON FUNCTION delete_player(UUID, BOOLEAN) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION restore_player(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION set_player_deletion_date(UUID, TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION delete_player(UUID, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION restore_player(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION set_player_deletion_date(UUID, TIMESTAMPTZ) TO authenticated;

-- ============================================================
-- 2. get_players() gains deleted_at
-- ============================================================
-- Deleted players stay in the list: leaving them out would turn their name into
-- "?" in old matches and award results. The result columns can't be changed by
-- CREATE OR REPLACE, so drop and recreate (and re-grant).
DROP FUNCTION IF EXISTS get_players();
CREATE FUNCTION get_players()
RETURNS TABLE (
  id uuid,
  name text,
  current_elo int,
  matches_played int,
  wins int,
  losses int,
  created_at timestamptz,
  anonymous_name text,
  is_linked boolean,
  deleted_at timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    p.id,
    CASE WHEN get_my_role() IN ('user', 'admin')
         THEN p.name
         ELSE COALESCE(p.anonymous_name, 'Anonymous') END AS name,
    p.current_elo,
    p.matches_played,
    p.wins,
    p.losses,
    p.created_at,
    CASE WHEN get_my_role() IN ('user', 'admin')
         THEN p.anonymous_name
         ELSE NULL END AS anonymous_name,
    -- Only whether a player is claimed, never by whom.
    EXISTS (SELECT 1 FROM player_accounts pa WHERE pa.player_id = p.id) AS is_linked,
    -- For everyone: the graphs end a deleted player's line at this date.
    p.deleted_at
  FROM players p
  ORDER BY p.current_elo DESC;
$$;

GRANT EXECUTE ON FUNCTION get_players() TO anon, authenticated;

-- ============================================================
-- 3. Adding a player: only the names are a user's to choose
-- ============================================================
-- The policy used to check the role alone, so any `user` could add a player
-- with any rating or record through the API (or, now, one already deleted).
DROP POLICY IF EXISTS "Users and admins can insert players" ON players;
CREATE POLICY "Users and admins can insert players" ON players
  FOR INSERT WITH CHECK (
    (SELECT get_my_role()) = 'admin'
    OR ((SELECT get_my_role()) = 'user'
        AND current_elo = 1500 AND matches_played = 0 AND wins = 0 AND losses = 0
        AND deleted_at IS NULL)
  );

-- ============================================================
-- 4. No match with a deleted player
-- ============================================================
-- On the table rather than in calculate-elo, so it also covers a direct insert
-- and a player deleted while a match is being saved. SECURITY DEFINER because
-- FOR SHARE needs the UPDATE policy, which only admins pass.
CREATE OR REPLACE FUNCTION refuse_deleted_players()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Waits for a delete_player in progress, then sees its result.
  PERFORM 1 FROM players
   WHERE id IN (NEW.team_a_player_1_id, NEW.team_a_player_2_id,
                NEW.team_b_player_1_id, NEW.team_b_player_2_id)
   ORDER BY id FOR SHARE;
  IF EXISTS (
    SELECT 1 FROM players
     WHERE id IN (NEW.team_a_player_1_id, NEW.team_a_player_2_id,
                  NEW.team_b_player_1_id, NEW.team_b_player_2_id)
       AND deleted_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'player_deleted';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS refuse_deleted_players ON matches;
CREATE TRIGGER refuse_deleted_players
  BEFORE INSERT ON matches
  FOR EACH ROW EXECUTE FUNCTION refuse_deleted_players();

-- ============================================================
-- 5. Claims, nominations, new seasons and penalties skip them
-- ============================================================
-- Each function is otherwise unchanged; CREATE OR REPLACE keeps its grants.

-- From 20260930_season_achievements.sql. Behind claim_player and
-- admin_link_player. An existing link stays, so a restore brings it back.
CREATE OR REPLACE FUNCTION link_player_account(p_user_id UUID, p_player_id UUID)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_linked_at TIMESTAMPTZ;
  v_constraint TEXT;
BEGIN
  IF COALESCE((SELECT role FROM profiles WHERE id = p_user_id), '')
       NOT IN ('user', 'admin') THEN
    RAISE EXCEPTION 'account_not_eligible';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM players WHERE id = p_player_id) THEN
    RAISE EXCEPTION 'player_not_found';
  END IF;
  IF EXISTS (SELECT 1 FROM players WHERE id = p_player_id AND deleted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'player_deleted';
  END IF;
  IF EXISTS (SELECT 1 FROM player_accounts WHERE user_id = p_user_id) THEN
    RAISE EXCEPTION 'account_already_linked';
  END IF;
  IF EXISTS (SELECT 1 FROM player_accounts WHERE player_id = p_player_id) THEN
    RAISE EXCEPTION 'player_already_linked';
  END IF;

  BEGIN
    INSERT INTO player_accounts (player_id, user_id)
    VALUES (p_player_id, p_user_id)
    RETURNING linked_at INTO v_linked_at;
  EXCEPTION WHEN unique_violation THEN
    -- A concurrent claim got there between the checks and the insert.
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint = 'player_accounts_pkey' THEN
      RAISE EXCEPTION 'player_already_linked';
    END IF;
    RAISE EXCEPTION 'account_already_linked';
  END;

  -- Same row recomputeAllAchievements derives (unlocked_at = linked_at), so a
  -- later recompute neither duplicates nor moves it.
  INSERT INTO player_achievements (player_id, achievement_id, unlocked_at, meta, season_id)
  VALUES (p_player_id, 'linked_account', v_linked_at, NULL, NULL)
  ON CONFLICT (player_id, achievement_id, season_id)
  DO UPDATE SET unlocked_at = EXCLUDED.unlocked_at, meta = NULL;
END;
$$;

-- From 20261031_democracy_achievement.sql.
CREATE OR REPLACE FUNCTION cast_award_vote(p_season_id UUID, p_award_id TEXT, p_nominee_player_id UUID)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c_awards CONSTANT TEXT[] := ARRAY[
    'award_offense', 'award_defense', 'award_fun', 'award_community',
    'award_improved', 'award_rookie'];
  v_voter     UUID := auth.uid();
  v_my_player UUID;
BEGIN
  -- COALESCE: get_my_role() is NULL for a logged-out caller, and NULL NOT IN
  -- (...) is NULL, which IF treats as false.
  IF COALESCE(get_my_role(), '') NOT IN ('user', 'admin') THEN
    RAISE EXCEPTION 'not_allowed';
  END IF;
  SELECT player_id INTO v_my_player FROM player_accounts WHERE user_id = v_voter;
  IF v_my_player IS NULL THEN
    RAISE EXCEPTION 'voter_not_linked';
  END IF;
  IF p_award_id IS NULL OR NOT (p_award_id = ANY (c_awards)) THEN
    RAISE EXCEPTION 'unknown_award';
  END IF;
  -- Before the NULL branch: once voting closes a ballot is frozen, clears too.
  IF NOT COALESCE(award_voting_is_open(p_season_id), false) THEN
    RAISE EXCEPTION 'voting_not_open';
  END IF;

  IF p_nominee_player_id IS NULL THEN
    DELETE FROM season_award_votes
     WHERE season_id = p_season_id AND award_id = p_award_id AND voter_user_id = v_voter;
    RETURN;
  END IF;
  IF p_nominee_player_id = v_my_player THEN
    RAISE EXCEPTION 'self_vote';
  END IF;
  -- Here and not in award_nominee_eligible: the count drops the votes of anyone
  -- that one rejects, and a deleted player keeps the votes they already have.
  IF EXISTS (SELECT 1 FROM players WHERE id = p_nominee_player_id AND deleted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'nominee_not_eligible';
  END IF;
  -- Live: the season may still be running. #122 re-checks at the close.
  IF NOT award_nominee_eligible(p_season_id, p_award_id, p_nominee_player_id) THEN
    RAISE EXCEPTION 'nominee_not_eligible';
  END IF;

  INSERT INTO season_award_votes (season_id, award_id, voter_user_id, nominee_player_id)
  VALUES (p_season_id, p_award_id, v_voter, p_nominee_player_id)
  ON CONFLICT (season_id, award_id, voter_user_id)
  DO UPDATE SET nominee_player_id = EXCLUDED.nominee_player_id, updated_at = now();

  -- Democracy!: the first pick of the season records the voter, and every
  -- later one finds the row already there, so its date never moves. The
  -- achievement takes that same date - the one the recompute derives - and
  -- the frontend recomputes after a first pick, so a meta it completes follows.
  INSERT INTO season_award_voters (season_id, player_id)
  VALUES (p_season_id, v_my_player)
  ON CONFLICT (season_id, player_id) DO NOTHING;
  INSERT INTO player_achievements (player_id, achievement_id, unlocked_at, season_id)
  SELECT player_id, 'democracy', first_voted_at, season_id
    FROM season_award_voters
   WHERE season_id = p_season_id AND player_id = v_my_player
  ON CONFLICT (player_id, achievement_id, season_id) DO NOTHING;
END;
$$;

-- From 20260930_season_award_voting.sql.
CREATE OR REPLACE FUNCTION end_season_and_start_new(
  new_season_name     TEXT,
  new_k_factor        INTEGER,
  new_penalty_percent NUMERIC,
  new_partner_weight  NUMERIC DEFAULT 0.25,
  new_planned_end_at  TIMESTAMPTZ DEFAULT NULL
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old_id     UUID;
  v_old_number INTEGER;
  v_new_id     UUID;
BEGIN
  IF COALESCE(get_my_role(), '') <> 'admin' THEN
    RAISE EXCEPTION 'Only admins can end seasons';
  END IF;

  SELECT id, number INTO v_old_id, v_old_number FROM seasons WHERE is_active = true;
  IF v_old_id IS NULL THEN
    RAISE EXCEPTION 'No active season found';
  END IF;

  UPDATE seasons SET is_active = false, ended_at = NOW() WHERE id = v_old_id;

  -- A planned end at or before NOW() fails seasons_planned_end_after_start.
  INSERT INTO seasons (number, name, k_factor, inactivity_penalty_percent,
                       partner_weight, planned_end_at, started_at, is_active)
  VALUES (v_old_number + 1, new_season_name, new_k_factor, new_penalty_percent,
          new_partner_weight, new_planned_end_at, NOW(), true)
  RETURNING id INTO v_new_id;

  -- All-time stats (players.current_elo, wins, losses) are NOT touched.
  -- Season starts normalized at 1500; elo_at_start records where each player actually was.
  INSERT INTO player_season_stats
    (player_id, season_id, elo_at_start, current_season_elo, wins, losses)
  SELECT id, v_new_id, current_elo, 1500, 0, 0 FROM players
   WHERE deleted_at IS NULL;

  RETURN v_new_id;
END;
$$;

-- From 20260404_seasons.sql.
CREATE OR REPLACE FUNCTION apply_inactivity_penalties()
RETURNS TABLE(
  out_player_id UUID,
  out_old_elo   INT,
  out_new_elo   INT,
  out_elo_change INT
) LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_season_id  UUID;
  v_penalty_pct NUMERIC;
  v_cutoff     TIMESTAMPTZ;
  r            RECORD;
  v_new_elo    INT;
BEGIN
  SELECT id, inactivity_penalty_percent
    INTO v_season_id, v_penalty_pct
    FROM seasons WHERE is_active = true;

  -- Nothing to do if no active season or no penalty configured
  IF v_season_id IS NULL OR v_penalty_pct = 0 THEN
    RETURN;
  END IF;

  -- 7 calendar days back (covers 5 business days for a Mon-Fri week)
  v_cutoff := NOW() - INTERVAL '7 days';

  FOR r IN
    SELECT pss.player_id, pss.current_season_elo
    FROM player_season_stats pss
    WHERE pss.season_id = v_season_id
      AND pss.current_season_elo > 100
      AND (pss.last_match_at IS NULL OR pss.last_match_at < v_cutoff)
      AND NOT EXISTS (SELECT 1 FROM players p
                       WHERE p.id = pss.player_id AND p.deleted_at IS NOT NULL)
  LOOP
    v_new_elo := GREATEST(100, ROUND(r.current_season_elo * (1 - v_penalty_pct / 100)));

    UPDATE player_season_stats
      SET current_season_elo = v_new_elo
      WHERE player_id = r.player_id AND season_id = v_season_id;

    UPDATE players SET current_elo = v_new_elo WHERE id = r.player_id;

    INSERT INTO elo_history
      (player_id, season_id, elo_before, elo_after, elo_change, penalty_type)
    VALUES
      (r.player_id, v_season_id, r.current_season_elo, v_new_elo,
       v_new_elo - r.current_season_elo, 'inactivity');

    out_player_id  := r.player_id;
    out_old_elo    := r.current_season_elo;
    out_new_elo    := v_new_elo;
    out_elo_change := v_new_elo - r.current_season_elo;
    RETURN NEXT;
  END LOOP;
END;
$$;
