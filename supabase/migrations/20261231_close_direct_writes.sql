-- Close the direct writes a `user` never needed, and show team names only to
-- users and admins (#161).
--
-- Policies are dropped under the exact names they have on staging and prod
-- (checked in pg_policies on 2026-12-31): permissive policies are OR'd, so one
-- left behind under another name would keep the door open.
--
-- No frontend or calculate-elo change needed. Re-running it is a no-op.

-- ============================================================
-- 1. Matches and rating history come from calculate-elo only
-- ============================================================
-- It checks the caller and the result, and writes with the service role, which
-- bypasses RLS. The app has no other insert, so these policies only served to
-- get around it: any match, any rating, for anyone.
DROP POLICY IF EXISTS "Users and admins can insert matches"     ON matches;
DROP POLICY IF EXISTS "Users and admins can insert elo_history" ON elo_history;

-- ============================================================
-- 2. Achievements that exist can't be changed
-- ============================================================
-- The recompute upserts with ignoreDuplicates (ON CONFLICT DO NOTHING), which
-- never updates. INSERT stays open to users: their browser recomputes after a
-- claim and after a first vote. Closing that needs a recompute on the server.
DROP POLICY IF EXISTS "Users can update player_achievements" ON player_achievements;

-- ============================================================
-- 3. Team names follow the players' real names
-- ============================================================
-- They're free text about two players, so whoever gets anonymous names from
-- get_players() doesn't get these either. Everyone else sees the pair's
-- (anonymous) player names, the app's fallback for a team without a name.
DROP POLICY IF EXISTS "Anyone can read team_names" ON team_names;
DROP POLICY IF EXISTS "Users and admins can read team_names" ON team_names;
CREATE POLICY "Users and admins can read team_names" ON team_names
  FOR SELECT USING ((SELECT get_my_role()) IN ('user', 'admin'));
