-- ============================================================================
-- St. Mary's Syro Malabar Catholic Church — Multi-Ward Christmas Carol (W1–W5)
-- Migration 008: Two-State Live Santa Status, 50+ User Sync Hardening,
--                Zero-Lock Rate Limiting, HMAC Read/Admin Tokens & Safe Writes
-- Idempotent: Safe to re-run without breaking Migrations 001–007
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Schema Additions (Live Status + Token Versioning + Internal HMAC Secrets)
-- ----------------------------------------------------------------------------
ALTER TABLE public.carol_days
  ADD COLUMN IF NOT EXISTS live_status text NOT NULL DEFAULT 'moving',
  ADD COLUMN IF NOT EXISTS live_stop_id uuid REFERENCES public.ward_houses(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS live_arrived_at timestamptz,
  ADD COLUMN IF NOT EXISTS coordinator_updated_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'carol_days_live_status_check'
      AND conrelid = 'public.carol_days'::regclass
  ) THEN
    ALTER TABLE public.carol_days
      ADD CONSTRAINT carol_days_live_status_check
      CHECK (live_status IN ('moving', 'at_home'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_carol_days_live_stop
  ON public.carol_days (live_stop_id)
  WHERE live_stop_id IS NOT NULL;

-- Backfill coordinator_updated_at from existing check-in timestamps
UPDATE public.carol_days
SET coordinator_updated_at = last_actual_timestamp
WHERE coordinator_updated_at IS NULL
  AND last_actual_timestamp IS NOT NULL;

ALTER TABLE public.ward_access_codes
  ADD COLUMN IF NOT EXISTS admin_code_version int NOT NULL DEFAULT 1;

-- Internal-only HMAC signing keys (strict RLS + zero public privileges)
CREATE TABLE IF NOT EXISTS public.carol_internal_secrets (
  key_name text PRIMARY KEY,
  secret_hex text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.carol_internal_secrets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.carol_internal_secrets FROM PUBLIC, anon, authenticated;

INSERT INTO public.carol_internal_secrets (key_name, secret_hex)
VALUES
  ('ward_read_hmac',  encode(gen_random_bytes(32), 'hex')),
  ('ward_admin_hmac', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (key_name) DO NOTHING;

COMMENT ON COLUMN public.carol_days.live_status IS 'Two-state live carol phase: moving (Santa on the way) or at_home (Santa dancing at live_stop_id).';
COMMENT ON COLUMN public.carol_days.live_stop_id IS 'Active stop UUID corresponding to live_status (current destination if moving, current house if at_home).';
COMMENT ON COLUMN public.carol_days.live_arrived_at IS 'Timestamp when the Coordinator marked Santa arrived at live_stop_id.';
COMMENT ON COLUMN public.carol_days.coordinator_updated_at IS 'Server-authoritative timestamp of the most recent Coordinator update to this day.';

-- ----------------------------------------------------------------------------
-- 2. Rate-Limit Hardening: Eliminate Write-Lock DELETE From Hot Read Path
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._check_rate_limit(p_ward_id text, p_attempt_type text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_count int;
BEGIN
  SELECT count(*) INTO v_count
  FROM (
    SELECT 1
    FROM public.auth_rate_limits
    WHERE ward_id = p_ward_id
      AND attempt_type = p_attempt_type
      AND attempted_at > now() - interval '15 minutes'
    LIMIT 12
  ) t;
  RETURN v_count < 12;
END;
$$;

CREATE OR REPLACE FUNCTION public._log_failed_attempt(p_ward_id text, p_attempt_type text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  DELETE FROM public.auth_rate_limits
  WHERE attempted_at < now() - interval '1 hour';

  INSERT INTO public.auth_rate_limits (ward_id, attempt_type)
  VALUES (p_ward_id, p_attempt_type);
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. Internal Helpers: Marker Strip + Fast O(1) HMAC Read & Admin Tokens
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._strip_live_marker(p_raw text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT trim(regexp_replace(coalesce(p_raw, ''), '\s*\[\[live:v1\|[^\]]+\]\]\s*$', '', 'g'));
$$;

CREATE OR REPLACE FUNCTION public._mint_ward_read_token(p_ward_id text, p_user_code_version int)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_ward text := upper(trim(coalesce(p_ward_id, '')));
  v_exp bigint := floor(extract(epoch FROM now() + interval '24 hours'))::bigint;
  v_secret text;
  v_payload text;
  v_sig text;
BEGIN
  SELECT secret_hex INTO v_secret
  FROM public.carol_internal_secrets
  WHERE key_name = 'ward_read_hmac';

  IF v_secret IS NULL THEN
    RETURN NULL;
  END IF;

  v_payload := 'v1.' || v_ward || '.' || p_user_code_version::text || '.' || v_exp::text;
  v_sig := encode(hmac(convert_to(v_payload, 'UTF8'), decode(v_secret, 'hex'), 'sha256'), 'hex');
  RETURN v_payload || '.' || v_sig;
END;
$$;

CREATE OR REPLACE FUNCTION public._verify_ward_read_token(p_ward_id text, p_token text)
RETURNS int
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_ward text := upper(trim(coalesce(p_ward_id, '')));
  v_parts text[];
  v_ver int;
  v_exp bigint;
  v_cur_ver int;
  v_secret text;
  v_payload text;
  v_expected text;
BEGIN
  IF p_token IS NULL OR left(p_token, 3) <> 'v1.' THEN
    RETURN NULL;
  END IF;

  v_parts := string_to_array(p_token, '.');
  IF coalesce(array_length(v_parts, 1), 0) <> 5 THEN
    RETURN NULL;
  END IF;
  IF v_parts[1] <> 'v1' OR v_parts[2] <> v_ward THEN
    RETURN NULL;
  END IF;

  BEGIN
    v_ver := v_parts[3]::int;
    v_exp := v_parts[4]::bigint;
  EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
  END;

  IF v_exp <= floor(extract(epoch FROM now()))::bigint THEN
    RETURN NULL;
  END IF;

  SELECT user_code_version INTO v_cur_ver
  FROM public.ward_access_codes
  WHERE ward_id = v_ward;

  IF v_cur_ver IS NULL OR v_cur_ver <> v_ver THEN
    RETURN NULL;
  END IF;

  SELECT secret_hex INTO v_secret
  FROM public.carol_internal_secrets
  WHERE key_name = 'ward_read_hmac';

  IF v_secret IS NULL THEN
    RETURN NULL;
  END IF;

  v_payload := v_parts[1] || '.' || v_parts[2] || '.' || v_parts[3] || '.' || v_parts[4];
  v_expected := encode(hmac(convert_to(v_payload, 'UTF8'), decode(v_secret, 'hex'), 'sha256'), 'hex');

  IF v_expected = v_parts[5] THEN
    RETURN v_cur_ver;
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public._mint_ward_admin_token(p_ward_id text, p_role text, p_ttl_secs int DEFAULT 28800)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_ward text := upper(trim(coalesce(p_ward_id, '')));
  v_role text := upper(trim(coalesce(p_role, '')));
  v_code_row text := CASE WHEN v_role = 'MASTER' THEN 'MASTER' ELSE v_ward END;
  v_ver int;
  v_exp bigint := floor(extract(epoch FROM now()) + greatest(300, least(coalesce(p_ttl_secs, 28800), 43200)))::bigint;
  v_secret text;
  v_payload text;
  v_sig text;
BEGIN
  IF v_role NOT IN ('WARD_ADMIN', 'MASTER') THEN
    RETURN NULL;
  END IF;

  SELECT admin_code_version INTO v_ver
  FROM public.ward_access_codes
  WHERE ward_id = v_code_row;

  SELECT secret_hex INTO v_secret
  FROM public.carol_internal_secrets
  WHERE key_name = 'ward_admin_hmac';

  IF v_ver IS NULL OR v_secret IS NULL THEN
    RETURN NULL;
  END IF;

  v_payload := 'v1a.' || v_ward || '.' || v_role || '.' || v_ver::text || '.' || v_exp::text;
  v_sig := encode(hmac(convert_to(v_payload, 'UTF8'), decode(v_secret, 'hex'), 'sha256'), 'hex');
  RETURN v_payload || '.' || v_sig;
END;
$$;

CREATE OR REPLACE FUNCTION public._verify_ward_admin_token(p_ward_id text, p_token text)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_ward text := upper(trim(coalesce(p_ward_id, '')));
  v_parts text[];
  v_role text;
  v_ver int;
  v_exp bigint;
  v_code_row text;
  v_cur_ver int;
  v_secret text;
  v_payload text;
  v_expected text;
BEGIN
  IF p_token IS NULL OR left(p_token, 4) <> 'v1a.' THEN
    RETURN NULL;
  END IF;

  v_parts := string_to_array(p_token, '.');
  IF coalesce(array_length(v_parts, 1), 0) <> 6 THEN
    RETURN NULL;
  END IF;
  IF v_parts[1] <> 'v1a' OR v_parts[2] <> v_ward THEN
    RETURN NULL;
  END IF;

  v_role := v_parts[3];
  IF v_role NOT IN ('WARD_ADMIN', 'MASTER') THEN
    RETURN NULL;
  END IF;

  BEGIN
    v_ver := v_parts[4]::int;
    v_exp := v_parts[5]::bigint;
  EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
  END;

  IF v_exp <= floor(extract(epoch FROM now()))::bigint THEN
    RETURN NULL;
  END IF;

  v_code_row := CASE WHEN v_role = 'MASTER' THEN 'MASTER' ELSE v_ward END;
  SELECT admin_code_version INTO v_cur_ver
  FROM public.ward_access_codes
  WHERE ward_id = v_code_row;

  IF v_cur_ver IS NULL OR v_cur_ver <> v_ver THEN
    RETURN NULL;
  END IF;

  SELECT secret_hex INTO v_secret
  FROM public.carol_internal_secrets
  WHERE key_name = 'ward_admin_hmac';

  IF v_secret IS NULL THEN
    RETURN NULL;
  END IF;

  v_payload := v_parts[1] || '.' || v_parts[2] || '.' || v_parts[3] || '.' || v_parts[4] || '.' || v_parts[5];
  v_expected := encode(hmac(convert_to(v_payload, 'UTF8'), decode(v_secret, 'hex'), 'sha256'), 'hex');

  IF v_expected = v_parts[6] THEN
    RETURN v_role;
  END IF;
  RETURN NULL;
END;
$$;

-- Upgrade _assert_ward_admin to accept fast HMAC admin tokens (0 bcrypt, 0 rate-limit penalty on expired token)
CREATE OR REPLACE FUNCTION public._assert_ward_admin(p_ward_id text, p_admin_code text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_ward text := upper(trim(coalesce(p_ward_id, '')));
  v_code text := trim(coalesce(p_admin_code, ''));
  v_token_role text;
  v_ward_hash text;
  v_master_hash text;
BEGIN
  IF v_ward NOT IN ('W1','W2','W3','W4','W5') THEN
    RAISE EXCEPTION 'INVALID_WARD';
  END IF;

  -- Fast path: signed HMAC admin token (never increments brute-force counter when expired/rotated)
  IF left(v_code, 4) = 'v1a.' THEN
    v_token_role := public._verify_ward_admin_token(v_ward, v_code);
    IF v_token_role IS NOT NULL THEN
      RETURN v_token_role;
    END IF;
    RAISE EXCEPTION 'INVALID_ADMIN_CODE';
  END IF;

  IF NOT public._check_rate_limit(v_ward, 'ADMIN') THEN
    RAISE EXCEPTION 'RATE_LIMITED';
  END IF;

  SELECT admin_code_hash INTO v_ward_hash FROM public.ward_access_codes WHERE ward_id = v_ward;
  SELECT admin_code_hash INTO v_master_hash FROM public.ward_access_codes WHERE ward_id = 'MASTER';

  IF v_ward_hash IS NOT NULL AND crypt(v_code, v_ward_hash) = v_ward_hash THEN
    RETURN 'WARD_ADMIN';
  END IF;
  IF v_master_hash IS NOT NULL AND crypt(v_code, v_master_hash) = v_master_hash THEN
    RETURN 'MASTER';
  END IF;

  PERFORM public._log_failed_attempt(v_ward, 'ADMIN');
  RAISE EXCEPTION 'INVALID_ADMIN_CODE';
END;
$$;

REVOKE ALL ON FUNCTION public._check_rate_limit(text, text)               FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._log_failed_attempt(text, text)             FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._assert_ward_admin(text, text)              FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._strip_live_marker(text)                    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._mint_ward_read_token(text, int)            FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._verify_ward_read_token(text, text)         FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._mint_ward_admin_token(text, text, int)     FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._verify_ward_admin_token(text, text)        FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 4. Upgrade Auth & Read RPCs (Exact Existing Signatures + Fast Token Issuance)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.verify_ward_admin_code(p_ward_id text, p_admin_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_ward text := upper(trim(coalesce(p_ward_id, '')));
  v_role text;
  v_ttl int;
BEGIN
  v_role := public._assert_ward_admin(v_ward, p_admin_code);
  v_ttl := CASE WHEN v_role = 'MASTER' THEN 7200 ELSE 28800 END;
  RETURN jsonb_build_object(
    'ok', true,
    'role', v_role,
    'scoped_ward_id', v_ward,
    'schema_version', 8,
    'admin_token', public._mint_ward_admin_token(v_ward, v_role, v_ttl),
    'server_now', now()
  );
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$$;

CREATE OR REPLACE FUNCTION public.rotate_ward_admin_code(p_ward_id text, p_admin_code text, p_new_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_role text;
  v_ward text := upper(trim(p_ward_id));
  v_new_token text;
BEGIN
  v_role := public._assert_ward_admin(v_ward, p_admin_code);
  IF length(trim(coalesce(p_new_code, ''))) < 6 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ADMIN_CODE_MIN_6_CHARS');
  END IF;

  UPDATE public.ward_access_codes
  SET admin_code_hash = crypt(trim(p_new_code), gen_salt('bf')),
      admin_code_version = admin_code_version + 1,
      updated_at = now()
  WHERE ward_id = v_ward;

  INSERT INTO public.admin_audit_logs (ward_id, actor_role, action, details)
  VALUES (v_ward, v_role, 'ROTATE_ADMIN_CODE', '{}'::jsonb);

  v_new_token := public._mint_ward_admin_token(
    v_ward,
    v_role,
    CASE WHEN v_role = 'MASTER' THEN 7200 ELSE 28800 END
  );

  RETURN jsonb_build_object('ok', true, 'admin_token', v_new_token, 'server_now', now());
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_ward_carol_data(p_ward_id text, p_user_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_ward text := upper(trim(coalesce(p_ward_id, '')));
  v_code text := trim(coalesce(p_user_code, ''));
  v_rec record;
  v_season record;
BEGIN
  IF v_ward NOT IN ('W1','W2','W3','W4','W5') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_WARD');
  END IF;

  IF NOT public._check_rate_limit(v_ward, 'USER') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'RATE_LIMITED');
  END IF;

  SELECT user_code_hash, user_code_version INTO v_rec
  FROM public.ward_access_codes
  WHERE ward_id = v_ward;

  IF v_rec.user_code_hash IS NULL OR crypt(v_code, v_rec.user_code_hash) <> v_rec.user_code_hash THEN
    PERFORM public._log_failed_attempt(v_ward, 'USER');
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_WARD_CODE');
  END IF;

  SELECT * INTO v_season
  FROM public.carol_seasons
  WHERE ward_id = v_ward
  ORDER BY is_active DESC, year DESC
  LIMIT 1;

  RETURN jsonb_build_object(
    'ok', true,
    'schema_version', 8,
    'server_now', now(),
    'ward_id', v_ward,
    'user_code_version', v_rec.user_code_version,
    'read_token', public._mint_ward_read_token(v_ward, v_rec.user_code_version),
    'active_season', to_jsonb(v_season),
    'seasons', coalesce((
      SELECT jsonb_agg(to_jsonb(s) ORDER BY s.year DESC)
      FROM public.carol_seasons s
      WHERE s.ward_id = v_ward
    ), '[]'::jsonb),
    'carol_days', coalesce((
      SELECT jsonb_agg(to_jsonb(d) ORDER BY d.day_number ASC)
      FROM public.carol_days d
      WHERE d.ward_id = v_ward AND d.season_id = v_season.id
    ), '[]'::jsonb),
    'ward_houses', coalesce((
      SELECT jsonb_agg(to_jsonb(h) ORDER BY h.stop_order ASC)
      FROM public.ward_houses h
      WHERE h.ward_id = v_ward AND h.season_id = v_season.id
    ), '[]'::jsonb),
    'ward_settings', (
      SELECT to_jsonb(ws) FROM public.ward_settings ws WHERE ws.ward_id = v_ward
    ),
    'ward_songs', coalesce((
      SELECT jsonb_agg(to_jsonb(sg) ORDER BY sg.created_at ASC)
      FROM public.ward_songs sg
      WHERE sg.ward_id = v_ward AND sg.status = 'APPROVED'
    ), '[]'::jsonb)
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. NEW Lightweight Live-State Poll / Reconciliation RPC (Zero Bcrypt!)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_ward_live_state(
  p_ward_id text,
  p_user_code text DEFAULT NULL,
  p_read_token text DEFAULT NULL,
  p_known_structure_hash text DEFAULT NULL,
  p_since timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_ward text := upper(trim(coalesce(p_ward_id, '')));
  v_code text := trim(coalesce(p_user_code, ''));
  v_ver int;
  v_rec record;
  v_token text := p_read_token;
  v_season_id uuid;
  v_structure_hash text;
  v_latest_ts timestamptz;
  v_settings record;
BEGIN
  IF v_ward NOT IN ('W1','W2','W3','W4','W5') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_WARD');
  END IF;

  -- Fast HMAC read-token check (~0.05 ms, zero bcrypt)
  v_ver := public._verify_ward_read_token(v_ward, p_read_token);

  IF v_ver IS NULL THEN
    IF v_code = '' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'TOKEN_EXPIRED');
    END IF;
    IF NOT public._check_rate_limit(v_ward, 'USER') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'RATE_LIMITED');
    END IF;
    SELECT user_code_hash, user_code_version INTO v_rec
    FROM public.ward_access_codes
    WHERE ward_id = v_ward;

    IF v_rec.user_code_hash IS NULL OR crypt(v_code, v_rec.user_code_hash) <> v_rec.user_code_hash THEN
      PERFORM public._log_failed_attempt(v_ward, 'USER');
      RETURN jsonb_build_object('ok', false, 'error', 'INVALID_WARD_CODE');
    END IF;
    v_ver := v_rec.user_code_version;
    v_token := public._mint_ward_read_token(v_ward, v_ver);
  END IF;

  SELECT id INTO v_season_id
  FROM public.carol_seasons
  WHERE ward_id = v_ward
  ORDER BY is_active DESC, year DESC
  LIMIT 1;

  SELECT instructions_banner, meeting_point, updated_at INTO v_settings
  FROM public.ward_settings
  WHERE ward_id = v_ward;

  SELECT md5(
    coalesce((
      SELECT string_agg(
        d.id::text || '|' || coalesce(d.label,'') || '|' || coalesce(d.start_time,'') || '|' ||
        coalesce(d.carol_date::text,'') || '|' || d.avg_visit_mins::text || '|' || d.drive_buffer_mins::text,
        ';' ORDER BY d.day_number ASC
      )
      FROM public.carol_days d
      WHERE d.ward_id = v_ward AND d.season_id = v_season_id
    ), '') || '#' ||
    coalesce((
      SELECT string_agg(
        h.id::text || '|' || h.carol_day_id::text || '|' || h.stop_order::text || '|' ||
        coalesce(h.family_name,'') || '|' || coalesce(h.address,'') || '|' ||
        coalesce(h.notes,'') || '|' || coalesce(h.phone,'') || '|' ||
        h.drive_mins::text || '|' || h.visit_mins::text || '|' || coalesce(h.stop_role,''),
        ';' ORDER BY h.carol_day_id, h.stop_order ASC
      )
      FROM public.ward_houses h
      WHERE h.ward_id = v_ward AND h.season_id = v_season_id
    ), '') || '#' ||
    coalesce((
      SELECT string_agg(sg.id::text || '|' || sg.updated_at::text, ';' ORDER BY sg.created_at ASC)
      FROM public.ward_songs sg
      WHERE sg.ward_id = v_ward AND sg.status = 'APPROVED'
    ), '')
  ) INTO v_structure_hash;

  SELECT greatest(
    coalesce((SELECT max(greatest(d.updated_at, coalesce(d.coordinator_updated_at, d.updated_at))) FROM public.carol_days d WHERE d.ward_id = v_ward AND d.season_id = v_season_id), '-infinity'::timestamptz),
    coalesce((SELECT max(h.updated_at) FROM public.ward_houses h WHERE h.ward_id = v_ward AND h.season_id = v_season_id), '-infinity'::timestamptz),
    coalesce((SELECT max(sg.updated_at) FROM public.ward_songs sg WHERE sg.ward_id = v_ward AND sg.status = 'APPROVED'), '-infinity'::timestamptz),
    coalesce(v_settings.updated_at, '-infinity'::timestamptz)
  ) INTO v_latest_ts;

  IF p_since IS NOT NULL
     AND v_latest_ts <> '-infinity'::timestamptz
     AND v_latest_ts <= p_since
     AND p_known_structure_hash IS NOT NULL
     AND p_known_structure_hash = v_structure_hash THEN
    RETURN jsonb_build_object(
      'ok', true,
      'unchanged', true,
      'schema_version', 8,
      'user_code_version', v_ver,
      'server_now', now()
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'unchanged', false,
    'schema_version', 8,
    'user_code_version', v_ver,
    'read_token', v_token,
    'server_now', now(),
    'latest_updated_at', CASE WHEN v_latest_ts = '-infinity'::timestamptz THEN NULL ELSE v_latest_ts END,
    'structure_hash', v_structure_hash,
    'structure_changed', (p_known_structure_hash IS NOT NULL AND p_known_structure_hash <> v_structure_hash),
    'days', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', d.id,
        'live_status', d.live_status,
        'live_stop_id', d.live_stop_id,
        'live_arrived_at', d.live_arrived_at,
        'current_stop_index', d.current_stop_index,
        'start_time', d.start_time,
        'last_actual_timestamp', d.last_actual_timestamp,
        'coordinator_updated_at', d.coordinator_updated_at
      ) ORDER BY d.day_number ASC)
      FROM public.carol_days d
      WHERE d.ward_id = v_ward AND d.season_id = v_season_id
    ), '[]'::jsonb),
    'house_progress', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', h.id,
        'carol_day_id', h.carol_day_id,
        'stop_order', h.stop_order,
        'visited', h.visited,
        'checked_in_at', h.checked_in_at
      ) ORDER BY h.carol_day_id, h.stop_order ASC)
      FROM public.ward_houses h
      WHERE h.ward_id = v_ward AND h.season_id = v_season_id
    ), '[]'::jsonb),
    'instructions_banner', coalesce(v_settings.instructions_banner, ''),
    'meeting_point', coalesce(v_settings.meeting_point, '')
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. NEW Atomic Two-State Live Status RPC (Arrived <-> Moving to Next House)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_update_live_status(
  p_ward_id text,
  p_admin_code text,
  p_carol_day_id uuid,
  p_action text,
  p_house_id uuid DEFAULT NULL,
  p_actual_timestamp timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_role text;
  v_ward text := upper(trim(coalesce(p_ward_id, '')));
  v_action text := lower(trim(coalesce(p_action, '')));
  v_server_now timestamptz := now();
  v_ts timestamptz := coalesce(p_actual_timestamp, v_server_now);
  v_day record;
  v_target record;
  v_next record;
  v_completed int := 0;
  v_total int := 0;
  v_max_order int := 0;
  v_new_status text := 'moving';
  v_new_stop_id uuid := NULL;
  v_new_arrived_at timestamptz := NULL;
  v_new_idx int := 0;
BEGIN
  v_role := public._assert_ward_admin(v_ward, p_admin_code);

  IF v_action NOT IN ('arrived', 'revert_arrived', 'departed', 'reset_moving') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_ACTION');
  END IF;

  SELECT * INTO v_day
  FROM public.carol_days
  WHERE id = p_carol_day_id AND ward_id = v_ward
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'DAY_NOT_FOUND');
  END IF;

  IF v_action = 'arrived' THEN
    IF p_house_id IS NOT NULL THEN
      SELECT * INTO v_target
      FROM public.ward_houses
      WHERE id = p_house_id AND ward_id = v_ward AND carol_day_id = p_carol_day_id;
    ELSE
      SELECT * INTO v_target
      FROM public.ward_houses
      WHERE ward_id = v_ward AND carol_day_id = p_carol_day_id AND visited = false
      ORDER BY stop_order ASC
      LIMIT 1;
    END IF;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', 'HOUSE_NOT_FOUND');
    END IF;
    IF v_target.visited THEN
      RETURN jsonb_build_object('ok', false, 'error', 'HOUSE_ALREADY_VISITED');
    END IF;

    v_new_status := 'at_home';
    v_new_stop_id := v_target.id;
    v_new_arrived_at := v_ts;
    v_new_idx := v_target.stop_order;

    UPDATE public.carol_days
    SET live_status = v_new_status,
        live_stop_id = v_new_stop_id,
        live_arrived_at = v_new_arrived_at,
        current_stop_index = v_new_idx,
        last_actual_timestamp = v_ts,
        coordinator_updated_at = v_server_now
    WHERE id = p_carol_day_id AND ward_id = v_ward;

  ELSIF v_action = 'revert_arrived' THEN
    IF p_house_id IS NOT NULL THEN
      SELECT * INTO v_target
      FROM public.ward_houses
      WHERE id = p_house_id AND ward_id = v_ward AND carol_day_id = p_carol_day_id AND visited = false;
    END IF;
    IF v_target.id IS NULL THEN
      SELECT * INTO v_target
      FROM public.ward_houses
      WHERE ward_id = v_ward AND carol_day_id = p_carol_day_id AND visited = false
      ORDER BY stop_order ASC
      LIMIT 1;
    END IF;

    v_new_status := 'moving';
    v_new_stop_id := v_target.id;
    v_new_arrived_at := NULL;
    v_new_idx := coalesce(v_target.stop_order, 0);

    UPDATE public.carol_days
    SET live_status = v_new_status,
        live_stop_id = v_new_stop_id,
        live_arrived_at = NULL,
        current_stop_index = v_new_idx,
        coordinator_updated_at = v_server_now
    WHERE id = p_carol_day_id AND ward_id = v_ward;

  ELSIF v_action = 'departed' THEN
    IF p_house_id IS NOT NULL THEN
      SELECT * INTO v_target
      FROM public.ward_houses
      WHERE id = p_house_id AND ward_id = v_ward AND carol_day_id = p_carol_day_id;
    ELSE
      SELECT * INTO v_target
      FROM public.ward_houses
      WHERE ward_id = v_ward AND carol_day_id = p_carol_day_id AND visited = false
      ORDER BY stop_order ASC
      LIMIT 1;
    END IF;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', 'HOUSE_NOT_FOUND');
    END IF;

    -- Idempotent on retry: preserves original checked_in_at if already visited
    UPDATE public.ward_houses
    SET visited = true,
        checked_in_at = coalesce(checked_in_at, v_ts)
    WHERE id = v_target.id AND ward_id = v_ward;

    SELECT * INTO v_next
    FROM public.ward_houses
    WHERE ward_id = v_ward AND carol_day_id = p_carol_day_id AND visited = false
    ORDER BY stop_order ASC
    LIMIT 1;

    SELECT coalesce(max(stop_order), -1) INTO v_max_order
    FROM public.ward_houses
    WHERE ward_id = v_ward AND carol_day_id = p_carol_day_id;

    v_new_status := 'moving';
    v_new_stop_id := v_next.id;
    v_new_arrived_at := NULL;
    v_new_idx := coalesce(v_next.stop_order, v_max_order + 1);

    UPDATE public.carol_days
    SET live_status = v_new_status,
        live_stop_id = v_new_stop_id,
        live_arrived_at = NULL,
        current_stop_index = v_new_idx,
        last_actual_timestamp = v_ts,
        coordinator_updated_at = v_server_now
    WHERE id = p_carol_day_id AND ward_id = v_ward;

  ELSE -- 'reset_moving'
    SELECT * INTO v_next
    FROM public.ward_houses
    WHERE ward_id = v_ward AND carol_day_id = p_carol_day_id AND visited = false
    ORDER BY stop_order ASC
    LIMIT 1;

    v_new_status := 'moving';
    v_new_stop_id := v_next.id;
    v_new_arrived_at := NULL;
    v_new_idx := coalesce(v_next.stop_order, 0);

    UPDATE public.carol_days
    SET live_status = v_new_status,
        live_stop_id = v_new_stop_id,
        live_arrived_at = NULL,
        current_stop_index = v_new_idx,
        coordinator_updated_at = v_server_now
    WHERE id = p_carol_day_id AND ward_id = v_ward;
  END IF;

  -- Strip any legacy Pre-008 marker in ward_settings.meeting_point
  UPDATE public.ward_settings
  SET meeting_point = public._strip_live_marker(meeting_point)
  WHERE ward_id = v_ward
    AND meeting_point LIKE '%[[live:v1|%';

  SELECT
    count(*) FILTER (WHERE visited = true),
    count(*)
  INTO v_completed, v_total
  FROM public.ward_houses
  WHERE ward_id = v_ward AND carol_day_id = p_carol_day_id;

  RETURN jsonb_build_object(
    'ok', true,
    'carol_day_id', p_carol_day_id,
    'action', v_action,
    'house_id', v_target.id,
    'live_status', v_new_status,
    'live_stop_id', v_new_stop_id,
    'live_arrived_at', v_new_arrived_at,
    'current_stop_index', v_new_idx,
    'last_actual_timestamp', v_ts,
    'coordinator_updated_at', v_server_now,
    'completed_count', v_completed,
    'total_count', v_total,
    'server_now', v_server_now
  );
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. Harden Existing Admin Write RPCs (Zero Silent 0-Row Success, Preserve Visits)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_checkin_house(
  p_ward_id text,
  p_admin_code text,
  p_house_id uuid,
  p_visited boolean,
  p_actual_timestamp timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_role text;
  v_ward text := upper(trim(p_ward_id));
  v_server_now timestamptz := now();
  v_ts timestamptz := coalesce(p_actual_timestamp, v_server_now);
  v_day_id uuid;
  v_next record;
  v_max_order int := 0;
  v_next_idx int := 0;
BEGIN
  v_role := public._assert_ward_admin(v_ward, p_admin_code);

  UPDATE public.ward_houses
  SET visited = p_visited,
      checked_in_at = CASE WHEN p_visited THEN v_ts ELSE NULL END
  WHERE id = p_house_id AND ward_id = v_ward
  RETURNING carol_day_id INTO v_day_id;

  IF v_day_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'HOUSE_NOT_FOUND');
  END IF;

  PERFORM 1 FROM public.carol_days WHERE id = v_day_id AND ward_id = v_ward FOR UPDATE;

  SELECT * INTO v_next
  FROM public.ward_houses
  WHERE ward_id = v_ward AND carol_day_id = v_day_id AND visited = false
  ORDER BY stop_order ASC
  LIMIT 1;

  SELECT coalesce(max(stop_order), -1) INTO v_max_order
  FROM public.ward_houses
  WHERE ward_id = v_ward AND carol_day_id = v_day_id;

  v_next_idx := coalesce(v_next.stop_order, v_max_order + 1);

  UPDATE public.carol_days
  SET current_stop_index = v_next_idx,
      live_status = 'moving',
      live_stop_id = v_next.id,
      live_arrived_at = NULL,
      last_actual_timestamp = v_ts,
      coordinator_updated_at = v_server_now
  WHERE id = v_day_id AND ward_id = v_ward;

  UPDATE public.ward_settings
  SET meeting_point = public._strip_live_marker(meeting_point)
  WHERE ward_id = v_ward
    AND meeting_point LIKE '%[[live:v1|%';

  RETURN jsonb_build_object(
    'ok', true,
    'carol_day_id', v_day_id,
    'current_stop_index', v_next_idx,
    'live_status', 'moving',
    'live_stop_id', v_next.id,
    'live_arrived_at', NULL,
    'coordinator_updated_at', v_server_now,
    'server_now', v_server_now
  );
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_bulk_save_houses(
  p_ward_id text,
  p_admin_code text,
  p_season_id uuid,
  p_carol_day_id uuid,
  p_houses jsonb,
  p_replace_day boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_role text;
  v_ward text := upper(trim(p_ward_id));
  v_item jsonb;
  v_base_order int := 0;
  v_idx int := 0;
  v_day record;
  v_existing_ids uuid[] := ARRAY[]::uuid[];
  v_used_ids uuid[] := ARRAY[]::uuid[];
  v_cand_id uuid;
  v_final_id uuid;
  v_visited boolean;
  v_checked_in timestamptz;
  v_first_unvisited record;
  v_keep_at_home boolean := false;
BEGIN
  v_role := public._assert_ward_admin(v_ward, p_admin_code);

  SELECT * INTO v_day
  FROM public.carol_days
  WHERE id = p_carol_day_id AND ward_id = v_ward AND season_id = p_season_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'DAY_NOT_FOUND');
  END IF;

  IF p_replace_day THEN
    SELECT coalesce(array_agg(id), ARRAY[]::uuid[]) INTO v_existing_ids
    FROM public.ward_houses
    WHERE ward_id = v_ward AND carol_day_id = p_carol_day_id;

    DELETE FROM public.ward_houses WHERE ward_id = v_ward AND carol_day_id = p_carol_day_id;
  ELSE
    SELECT coalesce(max(stop_order) + 1, 0) INTO v_base_order
    FROM public.ward_houses WHERE ward_id = v_ward AND carol_day_id = p_carol_day_id;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_houses)
  LOOP
    v_final_id := gen_random_uuid();
    IF p_replace_day AND coalesce(v_item->>'id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_cand_id := (v_item->>'id')::uuid;
      IF v_cand_id = ANY(v_existing_ids) AND NOT (v_cand_id = ANY(v_used_ids)) THEN
        v_final_id := v_cand_id;
        v_used_ids := array_append(v_used_ids, v_cand_id);
      END IF;
    END IF;

    v_visited := coalesce((v_item->>'visited')::boolean, false);
    v_checked_in := CASE WHEN v_visited THEN NULLIF(v_item->>'checked_in_at', '')::timestamptz ELSE NULL END;

    INSERT INTO public.ward_houses (
      id, ward_id, season_id, carol_day_id, family_name, address, lat, lng,
      phone, notes, stop_role, stop_order, drive_mins, distance_label, visit_mins,
      visited, checked_in_at
    ) VALUES (
      v_final_id,
      v_ward, p_season_id, p_carol_day_id,
      coalesce(v_item->>'family_name', 'Family'),
      coalesce(v_item->>'address', ''),
      NULLIF(v_item->>'lat', '')::double precision,
      NULLIF(v_item->>'lng', '')::double precision,
      coalesce(v_item->>'phone', ''),
      coalesce(v_item->>'notes', ''),
      CASE WHEN upper(coalesce(v_item->>'stop_role','')) IN ('START','END') THEN upper(v_item->>'stop_role') ELSE NULL END,
      v_base_order + v_idx,
      coalesce((v_item->>'drive_mins')::int, 5),
      coalesce(v_item->>'distance_label', ''),
      coalesce((v_item->>'visit_mins')::int, 20),
      v_visited,
      v_checked_in
    );
    v_idx := v_idx + 1;
  END LOOP;

  -- Reconcile live_status & live_stop_id safely after bulk save
  IF v_day.live_status = 'at_home' AND v_day.live_stop_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.ward_houses
      WHERE id = v_day.live_stop_id AND carol_day_id = p_carol_day_id AND visited = false
    ) INTO v_keep_at_home;
  END IF;

  SELECT * INTO v_first_unvisited
  FROM public.ward_houses
  WHERE ward_id = v_ward AND carol_day_id = p_carol_day_id AND visited = false
  ORDER BY stop_order ASC
  LIMIT 1;

  IF v_keep_at_home THEN
    UPDATE public.carol_days
    SET live_status = 'at_home',
        live_stop_id = v_day.live_stop_id,
        live_arrived_at = v_day.live_arrived_at,
        current_stop_index = coalesce((SELECT stop_order FROM public.ward_houses WHERE id = v_day.live_stop_id), 0),
        coordinator_updated_at = now()
    WHERE id = p_carol_day_id AND ward_id = v_ward;
  ELSE
    UPDATE public.carol_days
    SET live_status = 'moving',
        live_stop_id = v_first_unvisited.id,
        live_arrived_at = NULL,
        current_stop_index = coalesce(v_first_unvisited.stop_order, v_idx),
        coordinator_updated_at = now()
    WHERE id = p_carol_day_id AND ward_id = v_ward;
  END IF;

  INSERT INTO public.admin_audit_logs (ward_id, actor_role, action, details)
  VALUES (v_ward, v_role, 'BULK_SAVE_HOUSES', jsonb_build_object('day_id', p_carol_day_id, 'count', v_idx, 'replace', p_replace_day));

  RETURN jsonb_build_object('ok', true, 'inserted', v_idx, 'server_now', now());
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_save_house_order(
  p_ward_id text,
  p_admin_code text,
  p_carol_day_id uuid,
  p_ordered_houses jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_role text;
  v_ward text := upper(trim(p_ward_id));
  v_item jsonb;
  v_idx int := 0;
BEGIN
  v_role := public._assert_ward_admin(v_ward, p_admin_code);

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_ordered_houses)
  LOOP
    UPDATE public.ward_houses
    SET stop_order = v_idx,
        drive_mins = coalesce((v_item->>'drive_mins')::int, drive_mins),
        distance_label = coalesce(v_item->>'distance_label', distance_label),
        visit_mins = coalesce((v_item->>'visit_mins')::int, visit_mins),
        stop_role = CASE WHEN upper(coalesce(v_item->>'stop_role','')) IN ('START','END') THEN upper(v_item->>'stop_role') ELSE NULL END
    WHERE id = (v_item->>'id')::uuid AND ward_id = v_ward AND carol_day_id = p_carol_day_id;
    v_idx := v_idx + 1;
  END LOOP;

  UPDATE public.carol_days
  SET coordinator_updated_at = now()
  WHERE id = p_carol_day_id AND ward_id = v_ward;

  RETURN jsonb_build_object('ok', true, 'updated', v_idx, 'server_now', now());
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_upsert_carol_day(
  p_ward_id text,
  p_admin_code text,
  p_season_id uuid,
  p_day_id uuid,
  p_day_number int,
  p_label text,
  p_carol_date date,
  p_start_time text,
  p_avg_visit_mins int,
  p_drive_buffer_mins int
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_role text;
  v_ward text := upper(trim(p_ward_id));
  v_id uuid;
BEGIN
  v_role := public._assert_ward_admin(v_ward, p_admin_code);

  IF NOT EXISTS (SELECT 1 FROM public.carol_seasons WHERE id = p_season_id AND ward_id = v_ward) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'SEASON_NOT_FOUND');
  END IF;

  IF p_day_id IS NOT NULL THEN
    UPDATE public.carol_days
    SET label = p_label,
        carol_date = p_carol_date,
        start_time = coalesce(p_start_time, '14:00'),
        avg_visit_mins = greatest(5, coalesce(p_avg_visit_mins, 20)),
        drive_buffer_mins = greatest(0, coalesce(p_drive_buffer_mins, 5)),
        coordinator_updated_at = now()
    WHERE id = p_day_id AND ward_id = v_ward
    RETURNING id INTO v_id;

    IF v_id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'DAY_NOT_FOUND');
    END IF;
  ELSE
    INSERT INTO public.carol_days (ward_id, season_id, day_number, label, carol_date, start_time, avg_visit_mins, drive_buffer_mins, coordinator_updated_at)
    VALUES (
      v_ward, p_season_id, p_day_number, p_label, p_carol_date,
      coalesce(p_start_time, '14:00'),
      greatest(5, coalesce(p_avg_visit_mins, 20)),
      greatest(0, coalesce(p_drive_buffer_mins, 5)),
      now()
    )
    ON CONFLICT (season_id, day_number) DO UPDATE
      SET label = EXCLUDED.label,
          carol_date = EXCLUDED.carol_date,
          start_time = EXCLUDED.start_time,
          avg_visit_mins = EXCLUDED.avg_visit_mins,
          drive_buffer_mins = EXCLUDED.drive_buffer_mins,
          coordinator_updated_at = now()
    RETURNING id INTO v_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'day_id', v_id, 'server_now', now());
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_upsert_single_house(
  p_ward_id text,
  p_admin_code text,
  p_house jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_role text;
  v_ward text := upper(trim(p_ward_id));
  v_id uuid := NULLIF(p_house->>'id', '')::uuid;
  v_season_id uuid;
  v_day_id uuid;
  v_fam text := trim(coalesce(p_house->>'family_name', ''));
  v_addr text := trim(coalesce(p_house->>'address', ''));
BEGIN
  v_role := public._assert_ward_admin(v_ward, p_admin_code);
  SELECT season_id, carol_day_id INTO v_season_id, v_day_id
  FROM public.ward_houses WHERE id = v_id AND ward_id = v_ward;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'HOUSE_NOT_FOUND');
  END IF;

  IF v_season_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.ward_houses
    WHERE ward_id = v_ward
      AND season_id = v_season_id
      AND id <> v_id
      AND (
        regexp_replace(lower(family_name), '[^a-z0-9]', '', 'g') = regexp_replace(lower(v_fam), '[^a-z0-9]', '', 'g')
        OR regexp_replace(lower(address), '[^a-z0-9]', '', 'g') = regexp_replace(lower(v_addr), '[^a-z0-9]', '', 'g')
      )
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'DUPLICATE_FAMILY_OR_ADDRESS');
  END IF;

  UPDATE public.ward_houses
  SET family_name = coalesce(nullif(v_fam, ''), family_name),
      address = coalesce(nullif(v_addr, ''), address),
      phone = coalesce(p_house->>'phone', phone),
      notes = coalesce(p_house->>'notes', notes),
      stop_role = CASE WHEN upper(coalesce(p_house->>'stop_role','')) IN ('START','END') THEN upper(p_house->>'stop_role') ELSE NULL END,
      visit_mins = greatest(5, coalesce((p_house->>'visit_mins')::int, visit_mins)),
      lat = COALESCE(NULLIF(p_house->>'lat', '')::double precision, lat),
      lng = COALESCE(NULLIF(p_house->>'lng', '')::double precision, lng)
  WHERE id = v_id AND ward_id = v_ward;

  IF v_day_id IS NOT NULL THEN
    UPDATE public.carol_days SET coordinator_updated_at = now()
    WHERE id = v_day_id AND ward_id = v_ward;
  END IF;

  RETURN jsonb_build_object('ok', true, 'server_now', now());
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_house(
  p_ward_id text,
  p_admin_code text,
  p_house_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_role text;
  v_ward text := upper(trim(p_ward_id));
  v_day_id uuid;
BEGIN
  v_role := public._assert_ward_admin(v_ward, p_admin_code);
  DELETE FROM public.ward_houses
  WHERE id = p_house_id AND ward_id = v_ward
  RETURNING carol_day_id INTO v_day_id;

  IF v_day_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'HOUSE_NOT_FOUND');
  END IF;

  UPDATE public.carol_days
  SET live_status = CASE WHEN live_stop_id = p_house_id THEN 'moving' ELSE live_status END,
      live_arrived_at = CASE WHEN live_stop_id = p_house_id THEN NULL ELSE live_arrived_at END,
      coordinator_updated_at = now()
  WHERE id = v_day_id AND ward_id = v_ward;

  RETURN jsonb_build_object('ok', true, 'server_now', now());
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$$;

-- Hardened parishioner song submission (length + pending queue caps)
CREATE OR REPLACE FUNCTION public.submit_ward_song(
  p_ward_id text,
  p_user_code text,
  p_song jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_ward text := upper(trim(coalesce(p_ward_id, '')));
  v_code text := trim(coalesce(p_user_code, ''));
  v_hash text;
  v_id uuid;
  v_pending_cnt int;
  v_title text := trim(coalesce(p_song->>'title', ''));
  v_lyrics text := trim(coalesce(p_song->>'lyrics', ''));
BEGIN
  IF v_ward NOT IN ('W1','W2','W3','W4','W5') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_WARD');
  END IF;
  IF NOT public._check_rate_limit(v_ward, 'USER') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'RATE_LIMITED');
  END IF;

  SELECT user_code_hash INTO v_hash FROM public.ward_access_codes WHERE ward_id = v_ward;
  IF v_hash IS NULL OR crypt(v_code, v_hash) <> v_hash THEN
    PERFORM public._log_failed_attempt(v_ward, 'USER');
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_WARD_CODE');
  END IF;

  IF v_title = '' OR v_lyrics = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'TITLE_AND_LYRICS_REQUIRED');
  END IF;
  IF length(v_title) > 200 OR length(v_lyrics) > 12000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'SONG_TOO_LONG');
  END IF;

  SELECT count(*) INTO v_pending_cnt
  FROM public.ward_songs
  WHERE ward_id = v_ward AND status = 'PENDING';

  IF v_pending_cnt >= 50 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'PENDING_QUEUE_FULL');
  END IF;

  INSERT INTO public.ward_songs (ward_id, title, lang, lyrics, karaoke_audio_url, source_url, status, submitted_by)
  VALUES (
    v_ward,
    v_title,
    coalesce(nullif(trim(p_song->>'lang'), ''), 'Custom'),
    v_lyrics,
    coalesce(trim(p_song->>'karaoke_audio_url'), ''),
    coalesce(trim(p_song->>'source_url'), ''),
    'PENDING',
    left(coalesce(trim(p_song->>'submitted_by'), 'Ward Member'), 80)
  )
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'song_id', v_id, 'status', 'PENDING');
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$$;

-- ----------------------------------------------------------------------------
-- 8. Least-Privilege Grants for New RPCs
-- ----------------------------------------------------------------------------
GRANT EXECUTE ON FUNCTION public.admin_update_live_status(text, text, uuid, text, uuid, timestamptz) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_ward_live_state(text, text, text, text, timestamptz) TO anon, authenticated;
