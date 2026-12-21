-- Profile pictures for players and teams (#148).
--
-- Files live in the `avatars` Storage bucket under a random name
-- (`<uuid>.webp|png|jpg`); the database only stores that name. The browser
-- crops and downscales before uploading, so a file is a 256x256 square.
--
-- Privacy: viewers and logged-out visitors only ever see anonymous names, and a
-- photo would undo that. So a picture's name only reaches user/admin callers -
-- get_players() returns players.avatar_path to them alone (like the real name),
-- and team_avatars is readable by user/admin only. The bucket is public (plain
-- download URLs, no signing round-trip), but nothing else leads to an object:
-- names are random, so a player id can't be turned into a URL, and listing the
-- bucket needs a SELECT policy, which only user/admin get.
--
-- Who may change a picture:
--   - a player's: set_player_avatar, the rule of rename_player / canRenamePlayer
--     (admin any player, the linked owner their own, any user an unclaimed one);
--   - a team's: set_team_avatar, any user/admin, like team names.
-- Both raise bare codes: not_allowed, player_not_found, player_already_linked,
-- invalid_avatar (malformed name, or no such uploaded object).
--
-- Release order: this migration before the frontend that reads avatar_path.
-- Safe to run on a database in any state, and re-running it is a no-op.

-- ============================================================
-- 1. Bucket
-- ============================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('avatars', 'avatars', true, 524288,
        ARRAY['image/webp', 'image/png', 'image/jpeg'])
ON CONFLICT (id) DO UPDATE
  SET public             = EXCLUDED.public,
      file_size_limit    = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

-- The one shape an avatar object name may have. Used by the upload policy and
-- the two RPCs, so a stored name always points into this bucket's flat layout.
CREATE OR REPLACE FUNCTION avatar_name_valid(p_name TEXT)
RETURNS boolean
LANGUAGE sql IMMUTABLE
AS $$
  SELECT p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|png|jpg)$';
$$;

-- ============================================================
-- 2. Storage policies
-- ============================================================
-- Upload: user/admin, well-formed name only. COALESCE: get_my_role() is NULL
-- for a logged-out caller.
DROP POLICY IF EXISTS "Users and admins can upload avatars" ON storage.objects;
CREATE POLICY "Users and admins can upload avatars" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'avatars'
    AND COALESCE((SELECT get_my_role()), '') IN ('user', 'admin')
    AND avatar_name_valid(name)
  );

-- Listing / API reads: user/admin. (Downloads through the public URL don't
-- go through RLS at all; this only gates the API, which delete also needs.)
DROP POLICY IF EXISTS "Users and admins can read avatars" ON storage.objects;
CREATE POLICY "Users and admins can read avatars" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'avatars'
    AND COALESCE((SELECT get_my_role()), '') IN ('user', 'admin')
  );

-- Delete: your own uploads (the frontend removes the replaced file), admins any.
DROP POLICY IF EXISTS "Uploaders and admins can delete avatars" ON storage.objects;
CREATE POLICY "Uploaders and admins can delete avatars" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (
      owner_id = (SELECT auth.uid())::text
      OR COALESCE((SELECT get_my_role()), '') = 'admin'
    )
  );

-- No UPDATE policy: a new picture is a new object, never an overwrite, so a
-- cached old URL can't start showing something else.

-- ============================================================
-- 3. Players
-- ============================================================
ALTER TABLE players ADD COLUMN IF NOT EXISTS avatar_path TEXT;

-- p_path NULL removes the picture.
CREATE OR REPLACE FUNCTION set_player_avatar(p_player_id UUID, p_path TEXT)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT := COALESCE(get_my_role(), '');
BEGIN
  IF v_role NOT IN ('user', 'admin') THEN
    RAISE EXCEPTION 'not_allowed';
  END IF;

  -- Same lock as rename_player, so a claim can't land between check and write.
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

  IF p_path IS NOT NULL AND NOT (
    avatar_name_valid(p_path)
    AND EXISTS (SELECT 1 FROM storage.objects
                 WHERE bucket_id = 'avatars' AND name = p_path)
  ) THEN
    RAISE EXCEPTION 'invalid_avatar';
  END IF;

  UPDATE players SET avatar_path = p_path WHERE id = p_player_id;
END;
$$;

REVOKE ALL ON FUNCTION set_player_avatar(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION set_player_avatar(UUID, TEXT) TO authenticated;

-- get_players() gains avatar_path, for user/admin callers only. Result columns
-- can't change through CREATE OR REPLACE, so drop and recreate (and re-grant).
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
  avatar_path text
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
    -- A face would undo the anonymous name.
    CASE WHEN get_my_role() IN ('user', 'admin')
         THEN p.avatar_path
         ELSE NULL END AS avatar_path
  FROM players p
  ORDER BY p.current_elo DESC;
$$;

GRANT EXECUTE ON FUNCTION get_players() TO anon, authenticated;

-- ============================================================
-- 4. Teams
-- ============================================================
-- A table of its own rather than a team_names column: team_names is readable
-- by everyone, and this must not be.
CREATE TABLE IF NOT EXISTS team_avatars (
  player_id_lo UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  player_id_hi UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  avatar_path  TEXT NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (player_id_lo, player_id_hi),
  CONSTRAINT team_avatars_canonical_order CHECK (player_id_lo < player_id_hi)
);

ALTER TABLE team_avatars ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users and admins can read team_avatars" ON team_avatars;
CREATE POLICY "Users and admins can read team_avatars" ON team_avatars
  FOR SELECT USING (COALESCE((SELECT get_my_role()), '') IN ('user', 'admin'));

-- No write policies: set_team_avatar is the only way in.
REVOKE INSERT, UPDATE, DELETE ON team_avatars FROM anon, authenticated;

-- p_path NULL removes the picture.
CREATE OR REPLACE FUNCTION set_team_avatar(
  p_player_id_lo UUID,
  p_player_id_hi UUID,
  p_path         TEXT
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF COALESCE(get_my_role(), '') NOT IN ('user', 'admin') THEN
    RAISE EXCEPTION 'not_allowed';
  END IF;

  IF p_path IS NULL THEN
    DELETE FROM team_avatars
     WHERE player_id_lo = p_player_id_lo AND player_id_hi = p_player_id_hi;
    RETURN;
  END IF;

  IF NOT (
    avatar_name_valid(p_path)
    AND EXISTS (SELECT 1 FROM storage.objects
                 WHERE bucket_id = 'avatars' AND name = p_path)
  ) THEN
    RAISE EXCEPTION 'invalid_avatar';
  END IF;

  -- The foreign keys and the order CHECK reject a pair that isn't a team key.
  INSERT INTO team_avatars (player_id_lo, player_id_hi, avatar_path)
  VALUES (p_player_id_lo, p_player_id_hi, p_path)
  ON CONFLICT (player_id_lo, player_id_hi)
  DO UPDATE SET avatar_path = EXCLUDED.avatar_path, updated_at = NOW();
END;
$$;

REVOKE ALL ON FUNCTION set_team_avatar(UUID, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION set_team_avatar(UUID, UUID, TEXT) TO authenticated;

-- Realtime: other open dashboards refetch when a picture changes. players is
-- already published; team_avatars is new.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
     WHERE pubname = 'supabase_realtime' AND tablename = 'team_avatars'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE team_avatars;
  END IF;
END;
$$;
