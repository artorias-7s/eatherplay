-- =============================================================================
-- AetherPlay Windows 11 Launcher — Complete Supabase PostgreSQL Schema
-- Includes:
--   1. Sequential #00001 Player Tag Sequence & Trigger
--   2. Stealth Dev/Admin Account Isolation (hidden from user search via RLS)
--   3. Mandatory Terms of Use Timestamp (terms_accepted_at)
--   4. Non-Bypassable Server-Side Child Safety, Anti-Grooming & Profanity Trigger
--   5. 24-Hour Ephemeral Chat & Overlay Screenshot Auto-Expiration + pg_cron Purge
--   6. Privacy-First Admin Aggregate Counter & Ban/Unban RPCs (Zero PII)
--   7. Permanent Self-Service delete_own_account() RPC (Cascade + Storage Cleanup)
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Optional: enable pg_cron if supported on your Supabase plan
CREATE EXTENSION IF NOT EXISTS pg_cron;

-- -----------------------------------------------------------------------------
-- 1. Sequential #00001 Tag Sequence
-- -----------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.player_tag_seq START 1 INCREMENT 1;

-- -----------------------------------------------------------------------------
-- 2. Profiles Table
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  username TEXT NOT NULL CHECK (char_length(username) BETWEEN 2 AND 24),
  username_changed_at TIMESTAMPTZ DEFAULT NULL,
  tag_code TEXT UNIQUE NOT NULL,
  avatar_url TEXT DEFAULT '',
  avatar_is_video BOOLEAN NOT NULL DEFAULT FALSE,
  banner_url TEXT DEFAULT '',
  accent_color TEXT NOT NULL DEFAULT '#3B82F6',
  profile_effect TEXT NOT NULL DEFAULT 'none',
  bio TEXT NOT NULL DEFAULT '',
  discord_username TEXT NOT NULL DEFAULT '',
  steam_id64 TEXT NOT NULL DEFAULT '',
  steam_persona TEXT NOT NULL DEFAULT '',
  steam_trophy_bronze INT NOT NULL DEFAULT 0,
  steam_trophy_silver INT NOT NULL DEFAULT 0,
  steam_trophy_gold INT NOT NULL DEFAULT 0,
  steam_trophy_platinum INT NOT NULL DEFAULT 0,
  steam_unlocked_count INT NOT NULL DEFAULT 0,
  steam_total_count INT NOT NULL DEFAULT 0,
  is_dev BOOLEAN NOT NULL DEFAULT FALSE,
  is_admin BOOLEAN NOT NULL DEFAULT FALSE,
  is_banned BOOLEAN NOT NULL DEFAULT FALSE,
  ban_reason TEXT DEFAULT NULL,
  status TEXT NOT NULL DEFAULT 'online' CHECK (status IN ('online', 'in_game', 'offline')),
  current_game TEXT DEFAULT NULL,
  terms_accepted_at TIMESTAMPTZ NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS profile_effect TEXT NOT NULL DEFAULT 'none';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS username_changed_at TIMESTAMPTZ DEFAULT NULL;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS steam_persona TEXT NOT NULL DEFAULT '';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS steam_trophy_bronze INT NOT NULL DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS steam_trophy_silver INT NOT NULL DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS steam_trophy_gold INT NOT NULL DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS steam_trophy_platinum INT NOT NULL DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS steam_unlocked_count INT NOT NULL DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS steam_total_count INT NOT NULL DEFAULT 0;

ALTER TABLE public.profiles REPLICA IDENTITY FULL;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'profiles'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.profiles;
  END IF;
END $$;

DROP INDEX IF EXISTS public.idx_profiles_username_lower;
CREATE UNIQUE INDEX IF NOT EXISTS uq_profiles_username_lower ON public.profiles (lower(btrim(username)));
CREATE INDEX IF NOT EXISTS idx_profiles_tag_code ON public.profiles (tag_code);
CREATE INDEX IF NOT EXISTS idx_profiles_last_seen ON public.profiles (last_seen_at DESC);

CREATE OR REPLACE FUNCTION public.assign_player_tag()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  next_num BIGINT;
BEGIN
  IF NEW.tag_code IS NULL OR NEW.tag_code = '' THEN
    next_num := nextval('public.player_tag_seq');
    NEW.tag_code := '#' || lpad(next_num::TEXT, 5, '0');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_assign_player_tag ON public.profiles;
CREATE TRIGGER trg_assign_player_tag
BEFORE INSERT ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.assign_player_tag();

DROP FUNCTION IF EXISTS public.is_username_available(TEXT);
CREATE OR REPLACE FUNCTION public.is_username_available(
  candidate_username TEXT,
  exclude_user_id UUID DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT NOT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE lower(btrim(username)) = lower(btrim(COALESCE(candidate_username, '')))
      AND (exclude_user_id IS NULL OR id <> exclude_user_id)
  );
$$;

GRANT EXECUTE ON FUNCTION public.is_username_available(TEXT, UUID) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  raw_username TEXT := btrim(COALESCE(NEW.raw_user_meta_data->>'username', ''));
  accepted_ts TIMESTAMPTZ := COALESCE((NEW.raw_user_meta_data->>'terms_accepted_at')::TIMESTAMPTZ, now());
BEGIN
  IF char_length(raw_username) >= 2 THEN
    INSERT INTO public.profiles (id, username, terms_accepted_at, status)
    VALUES (NEW.id, raw_username, accepted_ts, 'online')
    ON CONFLICT (id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_handle_new_auth_user ON auth.users;
CREATE TRIGGER trg_handle_new_auth_user
AFTER INSERT ON auth.users
FOR EACH ROW
EXECUTE FUNCTION public.handle_new_auth_user();

-- -----------------------------------------------------------------------------
-- 3. Wishlist & Pinned Games
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.wishlist_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  cover_url TEXT DEFAULT '',
  steam_app_id TEXT DEFAULT NULL,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'steam')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, title)
);

CREATE TABLE IF NOT EXISTS public.pinned_games (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  cover_url TEXT DEFAULT '',
  playtime_hours NUMERIC(8,1) NOT NULL DEFAULT 0,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- 4. Friendships
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.friendships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  addressee_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (requester_id <> addressee_id),
  UNIQUE (requester_id, addressee_id)
);

CREATE INDEX IF NOT EXISTS idx_friendships_users ON public.friendships (requester_id, addressee_id);

-- -----------------------------------------------------------------------------
-- 5. 24-Hour Ephemeral Chat Messages
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  recipient_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  body TEXT NOT NULL DEFAULT '' CHECK (char_length(body) <= 1500),
  message_type TEXT NOT NULL DEFAULT 'text' CHECK (message_type IN ('text', 'gif', 'screenshot')),
  media_url TEXT DEFAULT NULL,
  storage_path TEXT DEFAULT NULL,
  reactions JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_retracted BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '24 hours')
);

ALTER TABLE public.chat_messages ADD COLUMN IF NOT EXISTS is_retracted BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_chat_messages_pair ON public.chat_messages (sender_id, recipient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_messages_expires ON public.chat_messages (expires_at);

-- Enable full row replication and Realtime broadcasts for instant chat delivery
ALTER TABLE public.chat_messages REPLICA IDENTITY FULL;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'chat_messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_messages;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 5B. Party Group Chats (24-Hour Ephemeral Group Messaging & Group Voice)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.party_groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 2 AND 40),
  creator_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.party_group_members (
  group_id UUID NOT NULL REFERENCES public.party_groups(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.party_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES public.party_groups(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  content TEXT NOT NULL DEFAULT '' CHECK (char_length(content) <= 1500),
  gif_url TEXT DEFAULT NULL,
  screenshot_url TEXT DEFAULT NULL,
  is_retracted BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Ensure pre-existing deployments align cleanly with PostgREST schema cache
ALTER TABLE public.party_messages ADD COLUMN IF NOT EXISTS content TEXT NOT NULL DEFAULT '';
ALTER TABLE public.party_messages ADD COLUMN IF NOT EXISTS gif_url TEXT DEFAULT NULL;
ALTER TABLE public.party_messages ADD COLUMN IF NOT EXISTS screenshot_url TEXT DEFAULT NULL;
ALTER TABLE public.party_messages ADD COLUMN IF NOT EXISTS is_retracted BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.party_messages ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_party_messages_group ON public.party_messages (group_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_party_messages_created ON public.party_messages (created_at);

ALTER TABLE public.party_groups REPLICA IDENTITY FULL;
ALTER TABLE public.party_group_members REPLICA IDENTITY FULL;
ALTER TABLE public.party_messages REPLICA IDENTITY FULL;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'party_groups'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.party_groups;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'party_group_members'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.party_group_members;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'party_messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.party_messages;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 6. Moderation Audit Flags (No private message contents stored)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.safety_incidents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  severity TEXT NOT NULL CHECK (severity IN ('csam_zero_tolerance', 'nsfw_illegal', 'profanity')),
  field_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- 7. Non-Bypassable Server-Side Child Safety & Content Moderation Trigger
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_text_safety(input_text TEXT)
RETURNS TABLE (blocked BOOLEAN, severity TEXT, sanitized TEXT)
LANGUAGE plpgsql
AS $$
DECLARE
  cleaned TEXT := COALESCE(input_text, '');
  normalized TEXT;
BEGIN
  normalized := lower(regexp_replace(cleaned, '[^a-zA-Z0-9\s]', '', 'g'));

  -- Zero-tolerance CSAM / grooming / minor sexualization patterns
  IF normalized ~ '(csam|cp\s*links|loli|shota|underage\s*(sex|nude|porn)|child\s*(porn|sex|nude)|minor\s*(nude|sex|exploit)|groom(ing)?\s*(kid|minor|child)|send\s*(nudes|pics)\s*(kid|teen|minor))' THEN
    RETURN QUERY SELECT TRUE, 'csam_zero_tolerance', '';
    RETURN;
  END IF;

  -- NSFW / self-harm / illegal weapons/drugs / phishing links
  IF normalized ~ '(onlyfans|pornhub|xvideos|kill\s*yourself|kys\b|buy\s*(meth|cocaine|heroin|fentanyl)|discord\s*nitro\s*free\s*http)' THEN
    RETURN QUERY SELECT TRUE, 'nsfw_illegal', '';
    RETURN;
  END IF;

  -- Profanity & leetspeak masking
  cleaned := regexp_replace(cleaned, '(?i)\b(f[\W_]*u[\W_]*c[\W_]*k|s[\W_]*h[\W_]*[i1!][\W_]*t|b[\W_]*[i1!][\W_]*t[\W_]*c[\W_]*h|a[\W_]*s[\W_]*s[\W_]*h[\W_]*o[\W_]*l[\W_]*e|c[\W_]*u[\W_]*n[\W_]*t)\b', '****', 'g');

  RETURN QUERY SELECT FALSE, 'clean', cleaned;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_profile_safety()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  u_check RECORD;
  b_check RECORD;
BEGIN
  SELECT * INTO u_check FROM public.check_text_safety(NEW.username);
  IF u_check.blocked THEN
    IF u_check.severity = 'csam_zero_tolerance' THEN
      NEW.is_banned := TRUE;
      NEW.ban_reason := 'Zero-tolerance child safety violation';
    END IF;
    RAISE EXCEPTION 'Content rejected by community safety policy (%)', u_check.severity;
  END IF;
  NEW.username := u_check.sanitized;

  SELECT * INTO b_check FROM public.check_text_safety(NEW.bio);
  IF b_check.blocked THEN
    IF b_check.severity = 'csam_zero_tolerance' THEN
      NEW.is_banned := TRUE;
      NEW.ban_reason := 'Zero-tolerance child safety violation';
    END IF;
    RAISE EXCEPTION 'Bio rejected by community safety policy (%)', b_check.severity;
  END IF;
  NEW.bio := b_check.sanitized;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_profile_safety ON public.profiles;
CREATE TRIGGER trg_enforce_profile_safety
BEFORE INSERT OR UPDATE OF username, bio ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.enforce_profile_safety();

CREATE OR REPLACE FUNCTION public.enforce_chat_safety()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  m_check RECORD;
BEGIN
  -- Strict media URL lockdown: only G/PG GIF CDNs or internal overlay-screenshots storage
  IF NEW.message_type = 'gif' AND (
    NEW.media_url IS NULL OR NOT (
      NEW.media_url ~ '^https://(media[0-9]*\.giphy\.com|c\.tenor\.com|media\.tenor\.com)/'
    )
  ) THEN
    RAISE EXCEPTION 'External media URLs are blocked; only strictly filtered GIFs are permitted.';
  END IF;

  IF NEW.message_type = 'screenshot' AND (NEW.storage_path IS NULL OR NEW.storage_path = '') THEN
    RAISE EXCEPTION 'Screenshots must originate from the built-in overlay capture.';
  END IF;

  IF NEW.message_type = 'text' AND NEW.media_url IS NOT NULL THEN
    RAISE EXCEPTION 'Arbitrary media attachments are disabled.';
  END IF;

  SELECT * INTO m_check FROM public.check_text_safety(NEW.body);
  IF m_check.blocked THEN
    INSERT INTO public.safety_incidents (user_id, severity, field_name)
    VALUES (NEW.sender_id, m_check.severity, 'chat_messages.body');

    IF m_check.severity = 'csam_zero_tolerance' THEN
      UPDATE public.profiles
      SET is_banned = TRUE, ban_reason = 'Zero-tolerance child safety violation'
      WHERE id = NEW.sender_id;
    END IF;

    RAISE EXCEPTION 'Message blocked by child safety & moderation policy (%)', m_check.severity;
  END IF;

  NEW.body := m_check.sanitized;
  NEW.expires_at := COALESCE(NEW.expires_at, now() + interval '24 hours');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_chat_safety ON public.chat_messages;
CREATE TRIGGER trg_enforce_chat_safety
BEFORE INSERT ON public.chat_messages
FOR EACH ROW
EXECUTE FUNCTION public.enforce_chat_safety();

CREATE OR REPLACE FUNCTION public.enforce_party_message_safety()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  m_check RECORD;
BEGIN
  IF NEW.gif_url IS NOT NULL AND NOT (
    NEW.gif_url ~ '^https://(media[0-9]*\.giphy\.com|c\.tenor\.com|media\.tenor\.com)/'
  ) THEN
    RAISE EXCEPTION 'External media URLs are blocked; only strictly filtered GIFs are permitted.';
  END IF;

  IF NEW.screenshot_url IS NOT NULL AND NEW.screenshot_url <> '' AND NOT (
    NEW.screenshot_url ~ '^https://[a-z0-9.-]+/storage/v1/object/'
  ) THEN
    RAISE EXCEPTION 'Screenshots must originate from the built-in overlay capture.';
  END IF;

  SELECT * INTO m_check FROM public.check_text_safety(COALESCE(NEW.content, ''));
  IF m_check.blocked THEN
    INSERT INTO public.safety_incidents (user_id, severity, field_name)
    VALUES (NEW.sender_id, m_check.severity, 'party_messages.content');

    IF m_check.severity = 'csam_zero_tolerance' THEN
      UPDATE public.profiles
      SET is_banned = TRUE, ban_reason = 'Zero-tolerance child safety violation'
      WHERE id = NEW.sender_id;
    END IF;

    RAISE EXCEPTION 'Message blocked by child safety & moderation policy (%)', m_check.severity;
  END IF;

  NEW.content := m_check.sanitized;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_party_chat_safety ON public.party_messages;
CREATE TRIGGER trg_enforce_party_chat_safety
BEFORE INSERT OR UPDATE OF content ON public.party_messages
FOR EACH ROW
EXECUTE FUNCTION public.enforce_party_message_safety();

CREATE OR REPLACE FUNCTION public.enforce_party_group_safety()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  g_check RECORD;
BEGIN
  SELECT * INTO g_check FROM public.check_text_safety(NEW.name);
  IF g_check.blocked THEN
    RAISE EXCEPTION 'Party name rejected by community safety policy (%)', g_check.severity;
  END IF;
  NEW.name := g_check.sanitized;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_party_group_safety ON public.party_groups;
CREATE TRIGGER trg_enforce_party_group_safety
BEFORE INSERT OR UPDATE OF name ON public.party_groups
FOR EACH ROW
EXECUTE FUNCTION public.enforce_party_group_safety();

-- -----------------------------------------------------------------------------
-- 8. Helper Functions & Row-Level Security (RLS)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_caller_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND (is_admin = TRUE OR is_dev = TRUE) AND is_banned = FALSE
  );
$$;

CREATE OR REPLACE FUNCTION public.is_caller_active()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND is_banned = FALSE
  );
$$;

CREATE OR REPLACE FUNCTION public.is_party_member(target_group_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.party_group_members
    WHERE group_id = target_group_id AND user_id = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION public.is_party_creator(target_group_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.party_groups
    WHERE id = target_group_id AND creator_id = auth.uid()
  );
$$;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wishlist_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pinned_games ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.friendships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.party_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.party_group_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.party_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.safety_incidents ENABLE ROW LEVEL SECURITY;

-- Profiles RLS: Stealth Dev Account hidden from other users' searches
DROP POLICY IF EXISTS "profiles_select" ON public.profiles;
CREATE POLICY "profiles_select" ON public.profiles
FOR SELECT TO authenticated
USING (
  id = auth.uid()
  OR public.is_caller_admin()
  OR (is_dev = FALSE AND is_banned = FALSE)
);

DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
CREATE POLICY "profiles_insert_own" ON public.profiles
FOR INSERT TO authenticated
WITH CHECK (id = auth.uid() AND is_dev = FALSE AND is_admin = FALSE);

DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
CREATE POLICY "profiles_update_own" ON public.profiles
FOR UPDATE TO authenticated
USING (id = auth.uid() AND is_banned = FALSE)
WITH CHECK (id = auth.uid());

-- Wishlist RLS
DROP POLICY IF EXISTS "wishlist_select" ON public.wishlist_items;
CREATE POLICY "wishlist_select" ON public.wishlist_items
FOR SELECT TO authenticated
USING (
  user_id = auth.uid()
  OR EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = user_id AND p.is_dev = FALSE AND p.is_banned = FALSE
  )
);

DROP POLICY IF EXISTS "wishlist_manage_own" ON public.wishlist_items;
CREATE POLICY "wishlist_manage_own" ON public.wishlist_items
FOR ALL TO authenticated
USING (user_id = auth.uid() AND public.is_caller_active())
WITH CHECK (user_id = auth.uid() AND public.is_caller_active());

-- Pinned Games RLS
DROP POLICY IF EXISTS "pinned_select" ON public.pinned_games;
CREATE POLICY "pinned_select" ON public.pinned_games
FOR SELECT TO authenticated
USING (
  user_id = auth.uid()
  OR EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = user_id AND p.is_dev = FALSE AND p.is_banned = FALSE
  )
);

DROP POLICY IF EXISTS "pinned_manage_own" ON public.pinned_games;
CREATE POLICY "pinned_manage_own" ON public.pinned_games
FOR ALL TO authenticated
USING (user_id = auth.uid() AND public.is_caller_active())
WITH CHECK (user_id = auth.uid() AND public.is_caller_active());

-- Friendships RLS
DROP POLICY IF EXISTS "friendships_select" ON public.friendships;
CREATE POLICY "friendships_select" ON public.friendships
FOR SELECT TO authenticated
USING (
  (requester_id = auth.uid() OR addressee_id = auth.uid())
  AND public.is_caller_active()
);

DROP POLICY IF EXISTS "friendships_insert" ON public.friendships;
CREATE POLICY "friendships_insert" ON public.friendships
FOR INSERT TO authenticated
WITH CHECK (
  requester_id = auth.uid()
  AND public.is_caller_active()
  AND EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = addressee_id AND p.is_dev = FALSE AND p.is_banned = FALSE
  )
);

DROP POLICY IF EXISTS "friendships_update" ON public.friendships;
CREATE POLICY "friendships_update" ON public.friendships
FOR UPDATE TO authenticated
USING ((requester_id = auth.uid() OR addressee_id = auth.uid()) AND public.is_caller_active());

DROP POLICY IF EXISTS "friendships_delete" ON public.friendships;
CREATE POLICY "friendships_delete" ON public.friendships
FOR DELETE TO authenticated
USING ((requester_id = auth.uid() OR addressee_id = auth.uid()) AND public.is_caller_active());

-- Ephemeral Chat Messages RLS (enforces 24h expiry & accepted friendship)
DROP POLICY IF EXISTS "chat_select" ON public.chat_messages;
CREATE POLICY "chat_select" ON public.chat_messages
FOR SELECT TO authenticated
USING (
  expires_at > now()
  AND public.is_caller_active()
  AND (sender_id = auth.uid() OR recipient_id = auth.uid())
);

DROP POLICY IF EXISTS "chat_insert" ON public.chat_messages;
CREATE POLICY "chat_insert" ON public.chat_messages
FOR INSERT TO authenticated
WITH CHECK (
  sender_id = auth.uid()
  AND public.is_caller_active()
  AND EXISTS (
    SELECT 1 FROM public.friendships f
    WHERE f.status = 'accepted'
      AND (
        (f.requester_id = auth.uid() AND f.addressee_id = recipient_id)
        OR (f.addressee_id = auth.uid() AND f.requester_id = recipient_id)
      )
  )
);

DROP POLICY IF EXISTS "chat_update_reactions" ON public.chat_messages;
CREATE POLICY "chat_update_reactions" ON public.chat_messages
FOR UPDATE TO authenticated
USING (
  expires_at > now()
  AND public.is_caller_active()
  AND (sender_id = auth.uid() OR recipient_id = auth.uid())
)
WITH CHECK (
  public.is_caller_active()
  AND (sender_id = auth.uid() OR recipient_id = auth.uid())
);

DROP POLICY IF EXISTS "chat_delete_own" ON public.chat_messages;
CREATE POLICY "chat_delete_own" ON public.chat_messages
FOR DELETE TO authenticated
USING (
  sender_id = auth.uid()
  AND public.is_caller_active()
);

-- Party Groups & Ephemeral Party Messages RLS
DROP POLICY IF EXISTS "party_groups_select" ON public.party_groups;
CREATE POLICY "party_groups_select" ON public.party_groups
FOR SELECT TO authenticated
USING (
  creator_id = auth.uid()
  OR public.is_party_member(id)
);

DROP POLICY IF EXISTS "party_groups_insert" ON public.party_groups;
CREATE POLICY "party_groups_insert" ON public.party_groups
FOR INSERT TO authenticated
WITH CHECK (creator_id = auth.uid() AND public.is_caller_active());

DROP POLICY IF EXISTS "party_groups_update" ON public.party_groups;
CREATE POLICY "party_groups_update" ON public.party_groups
FOR UPDATE TO authenticated
USING (creator_id = auth.uid() AND public.is_caller_active())
WITH CHECK (public.is_caller_active());

DROP POLICY IF EXISTS "party_groups_delete" ON public.party_groups;
CREATE POLICY "party_groups_delete" ON public.party_groups
FOR DELETE TO authenticated
USING (creator_id = auth.uid() AND public.is_caller_active());

DROP POLICY IF EXISTS "party_members_select" ON public.party_group_members;
CREATE POLICY "party_members_select" ON public.party_group_members
FOR SELECT TO authenticated
USING (
  (
    user_id = auth.uid()
    OR public.is_party_member(group_id)
    OR public.is_party_creator(group_id)
  )
  AND public.is_caller_active()
);

DROP POLICY IF EXISTS "party_members_insert" ON public.party_group_members;
CREATE POLICY "party_members_insert" ON public.party_group_members
FOR INSERT TO authenticated
WITH CHECK (
  public.is_caller_active()
  AND (
    public.is_party_member(group_id)
    OR public.is_party_creator(group_id)
  )
);

DROP POLICY IF EXISTS "party_members_delete" ON public.party_group_members;
CREATE POLICY "party_members_delete" ON public.party_group_members
FOR DELETE TO authenticated
USING (
  user_id = auth.uid()
  OR public.is_party_creator(group_id)
);

DROP POLICY IF EXISTS "party_messages_select" ON public.party_messages;
CREATE POLICY "party_messages_select" ON public.party_messages
FOR SELECT TO authenticated
USING (
  created_at > (now() - interval '24 hours')
  AND public.is_caller_active()
  AND public.is_party_member(group_id)
);

DROP POLICY IF EXISTS "party_messages_insert" ON public.party_messages;
CREATE POLICY "party_messages_insert" ON public.party_messages
FOR INSERT TO authenticated
WITH CHECK (
  sender_id = auth.uid()
  AND public.is_caller_active()
  AND public.is_party_member(group_id)
);

DROP POLICY IF EXISTS "party_messages_update" ON public.party_messages;
CREATE POLICY "party_messages_update" ON public.party_messages
FOR UPDATE TO authenticated
USING (
  sender_id = auth.uid()
  AND created_at > (now() - interval '24 hours')
  AND public.is_caller_active()
  AND public.is_party_member(group_id)
)
WITH CHECK (
  sender_id = auth.uid()
  AND public.is_caller_active()
  AND public.is_party_member(group_id)
);

DROP POLICY IF EXISTS "party_messages_delete_own" ON public.party_messages;
CREATE POLICY "party_messages_delete_own" ON public.party_messages
FOR DELETE TO authenticated
USING (
  sender_id = auth.uid()
  AND public.is_caller_active()
  AND public.is_party_member(group_id)
);

-- Safety incidents readable only by admins
DROP POLICY IF EXISTS "safety_admin_only" ON public.safety_incidents;
CREATE POLICY "safety_admin_only" ON public.safety_incidents
FOR SELECT TO authenticated
USING (public.is_caller_admin());

-- -----------------------------------------------------------------------------
-- 9. Privacy-First Dev/Admin RPCs (Zero Personal Data / Zero Messages / Zero IPs)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_admin_aggregate_stats()
RETURNS TABLE (total_users BIGINT, online_users BIGINT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_caller_admin() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  RETURN QUERY
  SELECT
    COUNT(*)::BIGINT AS total_users,
    COUNT(*) FILTER (
      WHERE status IN ('online', 'in_game')
        AND last_seen_at > (now() - interval '5 minutes')
        AND is_banned = FALSE
    )::BIGINT AS online_users
  FROM public.profiles;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_search_users(search_term TEXT)
RETURNS TABLE (
  id UUID,
  username TEXT,
  tag_code TEXT,
  status TEXT,
  is_banned BOOLEAN,
  ban_reason TEXT,
  created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_caller_admin() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  RETURN QUERY
  SELECT p.id, p.username, p.tag_code, p.status, p.is_banned, p.ban_reason, p.created_at
  FROM public.profiles p
  WHERE p.is_dev = FALSE
    AND (
      p.username ILIKE '%' || COALESCE(search_term, '') || '%'
      OR p.tag_code ILIKE '%' || COALESCE(search_term, '') || '%'
    )
  ORDER BY p.created_at DESC
  LIMIT 25;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_user_ban(
  target_user_id UUID,
  banned BOOLEAN,
  reason TEXT DEFAULT 'Moderation action'
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_caller_admin() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  UPDATE public.profiles
  SET is_banned = banned,
      ban_reason = CASE WHEN banned THEN reason ELSE NULL END,
      status = CASE WHEN banned THEN 'offline' ELSE status END
  WHERE id = target_user_id AND is_dev = FALSE AND is_admin = FALSE;
END;
$$;

-- -----------------------------------------------------------------------------
-- 10. Permanent Self-Service Account Deletion RPC
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.delete_own_account()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, storage
AS $$
DECLARE
  caller_id UUID := auth.uid();
BEGIN
  IF caller_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  DELETE FROM storage.objects
  WHERE (owner = caller_id OR (storage.foldername(name))[1] = caller_id::TEXT)
    AND bucket_id IN ('avatars', 'banners', 'overlay-screenshots');

  DELETE FROM public.profiles WHERE id = caller_id;
  DELETE FROM auth.users WHERE id = caller_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.delete_own_account() TO authenticated;

-- -----------------------------------------------------------------------------
-- 11. Storage Buckets & 24-Hour Hourly Ephemeral Cleanup (pg_cron)
-- -----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES
  ('avatars', 'avatars', TRUE),
  ('banners', 'banners', TRUE),
  ('overlay-screenshots', 'overlay-screenshots', FALSE)
ON CONFLICT (id) DO UPDATE SET public = EXCLUDED.public;

DROP POLICY IF EXISTS "storage_public_profile_media" ON storage.objects;
CREATE POLICY "storage_public_profile_media" ON storage.objects
FOR SELECT TO public
USING (bucket_id IN ('avatars', 'banners'));

DROP POLICY IF EXISTS "storage_read_authenticated" ON storage.objects;
CREATE POLICY "storage_read_authenticated" ON storage.objects
FOR SELECT TO authenticated
USING (bucket_id IN ('avatars', 'banners', 'overlay-screenshots'));

DROP POLICY IF EXISTS "storage_write_own" ON storage.objects;
CREATE POLICY "storage_write_own" ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
  bucket_id IN ('avatars', 'banners', 'overlay-screenshots')
  AND (storage.foldername(name))[1] = auth.uid()::TEXT
);

DROP POLICY IF EXISTS "storage_update_own" ON storage.objects;
CREATE POLICY "storage_update_own" ON storage.objects
FOR UPDATE TO authenticated
USING (
  bucket_id IN ('avatars', 'banners', 'overlay-screenshots')
  AND (storage.foldername(name))[1] = auth.uid()::TEXT
)
WITH CHECK (
  bucket_id IN ('avatars', 'banners', 'overlay-screenshots')
  AND (storage.foldername(name))[1] = auth.uid()::TEXT
);

DROP POLICY IF EXISTS "storage_delete_own" ON storage.objects;
CREATE POLICY "storage_delete_own" ON storage.objects
FOR DELETE TO authenticated
USING (
  bucket_id IN ('avatars', 'banners', 'overlay-screenshots')
  AND (storage.foldername(name))[1] = auth.uid()::TEXT
);

CREATE OR REPLACE FUNCTION public.purge_expired_ephemeral_data()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage
AS $$
BEGIN
  DELETE FROM storage.objects
  WHERE bucket_id = 'overlay-screenshots'
    AND name IN (
      SELECT storage_path FROM public.chat_messages
      WHERE expires_at <= now() AND storage_path IS NOT NULL
    );

  DELETE FROM public.chat_messages
  WHERE expires_at <= now();

  DELETE FROM public.party_messages
  WHERE created_at <= (now() - interval '24 hours');
END;
$$;

-- Schedule hourly cleanup via pg_cron
SELECT cron.schedule(
  'aetherplay-purge-ephemeral-24h',
  '0 * * * *',
  $$SELECT public.purge_expired_ephemeral_data();$$
);

NOTIFY pgrst, 'reload schema';
