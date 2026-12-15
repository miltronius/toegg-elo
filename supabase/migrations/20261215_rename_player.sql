-- Enforce name protection in the database, not only in the UI (#118).
--
-- "Users and admins can update players" let any `user` update every column of
-- every player - someone else's name, but also current_elo - straight through
-- the API. Renames now go through rename_player, which applies the same rule as
-- canRenamePlayer in the frontend, and a direct UPDATE is for admins only
-- (deleteMatch recomputes the players' totals from an admin's browser).
--
-- Unaffected: creating a player (INSERT policy), calculate-elo (service role)
-- and apply_inactivity_penalties (SECURITY DEFINER).
--
-- Release order: apply this right before the frontend that calls rename_player.
-- Until that is live, a rename by a `user` from the old one changes nothing
-- (RLS hides the row, so it doesn't even report an error); admins can still
-- rename. The other way round every rename fails.
--
-- Safe to run on a database in any state, and re-running it is a no-op.

-- ============================================================
-- 1. rename_player
-- ============================================================
-- A NULL name leaves that one as it is, so either can be changed on its own.
-- Raises bare codes, like the link RPCs: not_allowed, player_not_found,
-- player_already_linked (claimed by someone else), name_required. A name that
-- is already taken raises the unique constraint's own error.
CREATE OR REPLACE FUNCTION rename_player(
  p_player_id      UUID,
  p_name           TEXT DEFAULT NULL,
  p_anonymous_name TEXT DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  -- COALESCE: get_my_role() is NULL for a logged-out caller, and NULL NOT IN
  -- (...) is NULL, which IF treats as false - i.e. it would let them through.
  v_role TEXT := COALESCE(get_my_role(), '');
BEGIN
  IF v_role NOT IN ('user', 'admin') THEN
    RAISE EXCEPTION 'not_allowed';
  END IF;

  -- Locks the player, so a claim can't land between the check and the update:
  -- player_accounts' foreign key needs a conflicting lock on the same row.
  PERFORM 1 FROM players WHERE id = p_player_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'player_not_found';
  END IF;

  IF v_role <> 'admin' AND EXISTS (
    SELECT 1 FROM player_accounts
     WHERE player_id = p_player_id AND user_id <> auth.uid()
  ) THEN
    RAISE EXCEPTION 'player_already_linked';
  END IF;

  IF btrim(p_name) = '' OR btrim(p_anonymous_name) = '' THEN
    RAISE EXCEPTION 'name_required';
  END IF;

  UPDATE players
     SET name           = COALESCE(btrim(p_name), name),
         anonymous_name = COALESCE(btrim(p_anonymous_name), anonymous_name)
   WHERE id = p_player_id;
END;
$$;

-- Supabase's default privileges grant EXECUTE on new public functions to anon.
REVOKE ALL ON FUNCTION rename_player(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rename_player(UUID, TEXT, TEXT) TO authenticated;

-- ============================================================
-- 2. Direct updates are for admins
-- ============================================================
-- Dropped under the exact name it has on staging and prod (checked in
-- pg_policies on 2026-12-15): permissive policies are OR'd, so one left behind
-- under another name would keep the door open.
DROP POLICY IF EXISTS "Users and admins can update players" ON players;
DROP POLICY IF EXISTS "Admins can update players" ON players;
CREATE POLICY "Admins can update players" ON players
  FOR UPDATE USING ((SELECT get_my_role()) = 'admin')
  WITH CHECK ((SELECT get_my_role()) = 'admin');
