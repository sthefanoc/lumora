-- AlterTable
ALTER TABLE "screens" ADD COLUMN     "generation" BIGINT;

-- CreateTable
CREATE TABLE "pairings" (
    "organization_id" UUID NOT NULL,
    "venue_id" UUID NOT NULL,
    "screen_id" UUID NOT NULL,
    "code_hash" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),
    "expires_at" TIMESTAMPTZ(3) NOT NULL DEFAULT (statement_timestamp() + '00:10:00'::interval),

    CONSTRAINT "pairings_pkey" PRIMARY KEY ("organization_id","screen_id")
);

-- CreateTable
CREATE TABLE "bindings" (
    "organization_id" UUID NOT NULL,
    "venue_id" UUID NOT NULL,
    "screen_id" UUID NOT NULL,
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "public_key" BYTEA NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),
    "expires_at" TIMESTAMPTZ(3) NOT NULL DEFAULT (statement_timestamp() + '01:00:00'::interval),
    "confirmed_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "revocation_reason" TEXT,
    "last_event_at" TIMESTAMPTZ(3),

    CONSTRAINT "bindings_pkey" PRIMARY KEY ("organization_id","id")
);

-- CreateTable
CREATE TABLE "device_challenges" (
    "nonce_hash" BYTEA NOT NULL,
    "organization_id" UUID NOT NULL,
    "binding_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "device_challenges_pkey" PRIMARY KEY ("nonce_hash")
);

-- CreateTable
CREATE TABLE "device_tokens" (
    "token_hash" BYTEA NOT NULL,
    "organization_id" UUID NOT NULL,
    "binding_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),
    "expires_at" TIMESTAMPTZ(3) NOT NULL DEFAULT (statement_timestamp() + '00:15:00'::interval),

    CONSTRAINT "device_tokens_pkey" PRIMARY KEY ("token_hash")
);

-- CreateTable
CREATE TABLE "manifests" (
    "organization_id" UUID NOT NULL,
    "venue_id" UUID NOT NULL,
    "screen_id" UUID NOT NULL,
    "binding_id" UUID NOT NULL,
    "generation" BIGINT NOT NULL,
    "schema" INTEGER NOT NULL,
    "jws" TEXT NOT NULL,
    "payload_digest" BYTEA NOT NULL,
    "issued_at" TIMESTAMPTZ(3) NOT NULL,
    "valid_until" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),
    "activated_at" TIMESTAMPTZ(3),

    CONSTRAINT "manifests_pkey" PRIMARY KEY ("organization_id","screen_id","generation")
);

-- CreateTable
CREATE TABLE "heartbeats" (
    "organization_id" UUID NOT NULL,
    "venue_id" UUID NOT NULL,
    "screen_id" UUID NOT NULL,
    "binding_id" UUID NOT NULL,
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),
    "active_generation" BIGINT,
    "activated_at" TIMESTAMPTZ(3),
    "staged_generation" BIGINT,
    "highest_accepted_generation" BIGINT NOT NULL,
    "supported_schemas" INTEGER[],
    "queued_events" INTEGER NOT NULL,
    "lost_events" INTEGER NOT NULL DEFAULT 0,
    "lost_from" TIMESTAMPTZ(3),
    "lost_to" TIMESTAMPTZ(3),
    "diagnostics" JSONB NOT NULL,

    CONSTRAINT "heartbeats_pkey" PRIMARY KEY ("organization_id","id")
);

-- CreateTable
CREATE TABLE "playback_events" (
    "organization_id" UUID NOT NULL,
    "venue_id" UUID NOT NULL,
    "screen_id" UUID NOT NULL,
    "binding_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "revision_id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "reported_started_at" TIMESTAMPTZ(3),
    "played_ms" INTEGER NOT NULL,
    "outcome" TEXT NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),

    CONSTRAINT "playback_events_pkey" PRIMARY KEY ("organization_id","binding_id","id")
);

-- CreateTable
CREATE TABLE "reporting_gaps" (
    "organization_id" UUID NOT NULL,
    "venue_id" UUID NOT NULL,
    "screen_id" UUID NOT NULL,
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "binding_id" UUID,
    "reason" TEXT NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "lost_events" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),

    CONSTRAINT "reporting_gaps_pkey" PRIMARY KEY ("organization_id","id")
);

-- CreateIndex
CREATE UNIQUE INDEX "pairings_code_hash_key" ON "pairings"("code_hash");

-- CreateIndex
CREATE UNIQUE INDEX "pairings_organization_id_venue_id_screen_id_key" ON "pairings"("organization_id", "venue_id", "screen_id");

-- CreateIndex
CREATE UNIQUE INDEX "bindings_id_key" ON "bindings"("id");

-- CreateIndex
CREATE UNIQUE INDEX "bindings_public_key_key" ON "bindings"("public_key");

-- CreateIndex
CREATE UNIQUE INDEX "bindings_organization_id_venue_id_screen_id_id_key" ON "bindings"("organization_id", "venue_id", "screen_id", "id");

-- CreateIndex
CREATE INDEX "device_challenges_organization_id_binding_id_idx" ON "device_challenges"("organization_id", "binding_id");

-- CreateIndex
CREATE INDEX "device_tokens_organization_id_binding_id_idx" ON "device_tokens"("organization_id", "binding_id");

-- CreateIndex
CREATE INDEX "manifests_organization_id_binding_id_generation_idx" ON "manifests"("organization_id", "binding_id", "generation");

-- CreateIndex
CREATE INDEX "heartbeats_organization_id_binding_id_received_at_idx" ON "heartbeats"("organization_id", "binding_id", "received_at");

-- CreateIndex
CREATE INDEX "playback_events_organization_id_screen_id_started_at_idx" ON "playback_events"("organization_id", "screen_id", "started_at");

-- CreateIndex
CREATE INDEX "reporting_gaps_organization_id_screen_id_starts_at_idx" ON "reporting_gaps"("organization_id", "screen_id", "starts_at");

-- CreateIndex
CREATE UNIQUE INDEX "reporting_gaps_organization_id_binding_id_reason_key" ON "reporting_gaps"("organization_id", "binding_id", "reason");

-- AddForeignKey
ALTER TABLE "pairings" ADD CONSTRAINT "pairings_organization_id_venue_id_screen_id_fkey" FOREIGN KEY ("organization_id", "venue_id", "screen_id") REFERENCES "screens"("organization_id", "venue_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bindings" ADD CONSTRAINT "bindings_organization_id_venue_id_screen_id_fkey" FOREIGN KEY ("organization_id", "venue_id", "screen_id") REFERENCES "screens"("organization_id", "venue_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "device_challenges" ADD CONSTRAINT "device_challenges_organization_id_binding_id_fkey" FOREIGN KEY ("organization_id", "binding_id") REFERENCES "bindings"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "device_tokens" ADD CONSTRAINT "device_tokens_organization_id_binding_id_fkey" FOREIGN KEY ("organization_id", "binding_id") REFERENCES "bindings"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "manifests" ADD CONSTRAINT "manifests_organization_id_venue_id_screen_id_binding_id_fkey" FOREIGN KEY ("organization_id", "venue_id", "screen_id", "binding_id") REFERENCES "bindings"("organization_id", "venue_id", "screen_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "heartbeats" ADD CONSTRAINT "heartbeats_organization_id_venue_id_screen_id_binding_id_fkey" FOREIGN KEY ("organization_id", "venue_id", "screen_id", "binding_id") REFERENCES "bindings"("organization_id", "venue_id", "screen_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "playback_events" ADD CONSTRAINT "playback_events_organization_id_venue_id_screen_id_binding_fkey" FOREIGN KEY ("organization_id", "venue_id", "screen_id", "binding_id") REFERENCES "bindings"("organization_id", "venue_id", "screen_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "reporting_gaps" ADD CONSTRAINT "reporting_gaps_organization_id_venue_id_screen_id_fkey" FOREIGN KEY ("organization_id", "venue_id", "screen_id") REFERENCES "screens"("organization_id", "venue_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;



-- The statements above are generated from prisma/schema. Everything below is
-- written by hand. Decisions 0003, 0007, 0008 and 0012 describe the rules.

-- One current binding for each screen. Prisma does not show partial indexes.
CREATE UNIQUE INDEX bindings_current_key ON public.bindings (organization_id, screen_id)
  WHERE status = 'current';

-- Value checks

ALTER TABLE public.pairings
  ADD CONSTRAINT pairings_code_hash_check CHECK (octet_length(code_hash) = 32),
  ADD CONSTRAINT pairings_expires_at_check
    CHECK (expires_at <= created_at + interval '10 minutes');
ALTER TABLE public.bindings
  ADD CONSTRAINT bindings_public_key_check CHECK (octet_length(public_key) = 32),
  ADD CONSTRAINT bindings_expires_at_check CHECK (expires_at <= created_at + interval '1 hour'),
  ADD CONSTRAINT bindings_status_check CHECK (CASE status
    WHEN 'pending' THEN confirmed_at IS NULL AND revoked_at IS NULL
    WHEN 'current' THEN confirmed_at IS NOT NULL AND revoked_at IS NULL
    WHEN 'revoked' THEN revoked_at IS NOT NULL
    ELSE false
  END),
  ADD CONSTRAINT bindings_revocation_reason_check CHECK (CASE
    WHEN revoked_at IS NULL THEN revocation_reason IS NULL
    ELSE revocation_reason IS NOT NULL
      AND revocation_reason IN ('lost', 'compromised', 'retired', 'other', 'replaced')
  END);
ALTER TABLE public.device_challenges
  ADD CONSTRAINT device_challenges_nonce_hash_check CHECK (octet_length(nonce_hash) = 32);
ALTER TABLE public.device_tokens
  ADD CONSTRAINT device_tokens_token_hash_check CHECK (octet_length(token_hash) = 32),
  ADD CONSTRAINT device_tokens_expires_at_check
    CHECK (expires_at <= created_at + interval '15 minutes');
ALTER TABLE public.manifests
  -- JSON numbers are exact up to this value.
  ADD CONSTRAINT manifests_generation_check CHECK (generation BETWEEN 1 AND 9007199254740991),
  ADD CONSTRAINT manifests_schema_check CHECK (schema >= 1),
  ADD CONSTRAINT manifests_payload_digest_check CHECK (octet_length(payload_digest) = 32),
  ADD CONSTRAINT manifests_valid_until_check
    CHECK (valid_until > issued_at AND valid_until <= issued_at + interval '96 hours');
ALTER TABLE public.heartbeats
  ADD CONSTRAINT heartbeats_counts_check CHECK (queued_events >= 0 AND lost_events >= 0),
  ADD CONSTRAINT heartbeats_lost_events_check CHECK (
    (lost_events = 0 AND lost_from IS NULL AND lost_to IS NULL)
    OR (lost_events > 0 AND lost_from IS NOT NULL AND lost_to IS NOT NULL
      AND lost_from <= lost_to));
ALTER TABLE public.playback_events
  ADD CONSTRAINT playback_events_played_ms_check CHECK (played_ms BETWEEN 0 AND 30000),
  ADD CONSTRAINT playback_events_outcome_check
    CHECK (outcome IN ('completed', 'interrupted', 'failed'));
ALTER TABLE public.reporting_gaps
  ADD CONSTRAINT reporting_gaps_reason_check
    CHECK (reason IN ('binding_revoked', 'events_lost', 'restore')),
  ADD CONSTRAINT reporting_gaps_period_check CHECK (starts_at <= ends_at);

-- Context helper
--
-- A device transaction sets the hash of its access token. The binding follows
-- from it in every statement, so a revocation applies to the next one.

CREATE FUNCTION app.device_binding_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT b.id
  FROM public.device_tokens t
  JOIN public.bindings b ON b.organization_id = t.organization_id AND b.id = t.binding_id
  WHERE app.context() = 'device'
    AND t.token_hash = decode(coalesce(current_setting('lumora.device_token', true), ''), 'hex')
    AND t.expires_at > statement_timestamp()
    AND b.status = 'current';
END;

-- Triggers

-- Applies a heartbeat to records that a device cannot change itself.
CREATE FUNCTION app.apply_heartbeat() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_confirmed_at timestamptz;
BEGIN
  UPDATE public.screens s SET last_contact_at = NEW.received_at
  WHERE s.organization_id = NEW.organization_id AND s.id = NEW.screen_id;

  UPDATE public.manifests m
  SET activated_at = greatest(m.issued_at,
    least(coalesce(NEW.activated_at, NEW.received_at), NEW.received_at))
  WHERE m.organization_id = NEW.organization_id AND m.screen_id = NEW.screen_id
    AND m.generation = NEW.active_generation AND m.binding_id = NEW.binding_id
    AND m.activated_at IS NULL;

  -- The player reports the total since it was paired. A bound that cannot be
  -- true says nothing, so the gap then extends to the confirmation or to now.
  IF NEW.lost_events > 0 THEN
    SELECT b.confirmed_at INTO v_confirmed_at
    FROM public.bindings b
    WHERE b.organization_id = NEW.organization_id AND b.id = NEW.binding_id;
    INSERT INTO public.reporting_gaps AS g
      (organization_id, venue_id, screen_id, binding_id, reason, starts_at, ends_at, lost_events)
    VALUES
      (NEW.organization_id, NEW.venue_id, NEW.screen_id, NEW.binding_id, 'events_lost',
       CASE WHEN NEW.lost_from BETWEEN v_confirmed_at AND NEW.received_at
         THEN NEW.lost_from ELSE v_confirmed_at END,
       CASE WHEN NEW.lost_to BETWEEN v_confirmed_at AND NEW.received_at
         THEN NEW.lost_to ELSE NEW.received_at END,
       NEW.lost_events)
    ON CONFLICT (organization_id, binding_id, reason) DO UPDATE
    SET starts_at = least(g.starts_at, excluded.starts_at),
        ends_at = greatest(g.ends_at, excluded.ends_at),
        lost_events = greatest(g.lost_events, excluded.lost_events);
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER apply_heartbeat AFTER INSERT ON public.heartbeats
  FOR EACH ROW EXECUTE FUNCTION app.apply_heartbeat();

-- Events that a revoked device had not delivered are lost, whoever revoked it.
CREATE FUNCTION app.mark_reporting_incomplete() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  INSERT INTO public.reporting_gaps
    (organization_id, venue_id, screen_id, binding_id, reason, starts_at, ends_at)
  VALUES
    (NEW.organization_id, NEW.venue_id, NEW.screen_id, NEW.id, 'binding_revoked',
     least(coalesce(NEW.last_event_at, NEW.confirmed_at), NEW.revoked_at), NEW.revoked_at);
  RETURN NULL;
END
$$;
CREATE TRIGGER mark_reporting_incomplete AFTER UPDATE ON public.bindings
  FOR EACH ROW WHEN (OLD.status = 'current' AND NEW.status = 'revoked')
  EXECUTE FUNCTION app.mark_reporting_incomplete();

-- Restricted functions of decision 0007

-- Consumes one pairing code and creates a pending binding. The delete is
-- atomic, so only one of several simultaneous claims finds the code.
CREATE FUNCTION app.claim_device(p_code_hash bytea, p_public_key bytea)
RETURNS TABLE (outcome text, binding_id uuid, binding_expires_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_organization_id uuid;
  v_venue_id uuid;
  v_screen_id uuid;
BEGIN
  DELETE FROM public.pairings p
  WHERE p.code_hash = p_code_hash AND p.expires_at > statement_timestamp()
  RETURNING p.organization_id, p.venue_id, p.screen_id
  INTO v_organization_id, v_venue_id, v_screen_id;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'invalid'::text, NULL::uuid, NULL::timestamptz;
    RETURN;
  END IF;

  INSERT INTO public.bindings (organization_id, venue_id, screen_id, public_key)
  VALUES (v_organization_id, v_venue_id, v_screen_id, p_public_key)
  RETURNING id, expires_at INTO binding_id, binding_expires_at;
  outcome := 'claimed';
  RETURN NEXT;
EXCEPTION WHEN unique_violation THEN
  -- The rollback of this function keeps the code.
  RETURN QUERY SELECT 'key_in_use'::text, NULL::uuid, NULL::timestamptz;
END
$$;

-- Stores one nonce for a binding. An unknown binding gets the same answer.
CREATE FUNCTION app.create_challenge(p_binding_id uuid, p_nonce_hash bytea)
RETURNS timestamptz
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_expires_at timestamptz := date_trunc('milliseconds', statement_timestamp()) + interval '60 seconds';
BEGIN
  DELETE FROM public.device_challenges c
  WHERE c.nonce_hash IN (
    SELECT old.nonce_hash
    FROM public.device_challenges old
    JOIN public.bindings b ON b.organization_id = old.organization_id AND b.id = old.binding_id
    WHERE b.id = p_binding_id AND old.expires_at <= statement_timestamp()
    FOR UPDATE OF old SKIP LOCKED);
  INSERT INTO public.device_challenges (nonce_hash, organization_id, binding_id, expires_at)
  SELECT p_nonce_hash, b.organization_id, b.id, v_expires_at
  FROM public.bindings b WHERE b.id = p_binding_id;
  RETURN v_expires_at;
END
$$;

-- Consumes one nonce. Returns what the signature check needs, or no row.
CREATE FUNCTION app.redeem_challenge(p_binding_id uuid, p_nonce_hash bytea)
RETURNS TABLE (challenge_expires_at timestamptz, public_key bytea, binding_status text)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  DELETE FROM public.device_challenges c
  USING public.bindings b
  WHERE c.nonce_hash = p_nonce_hash AND c.binding_id = p_binding_id
    AND c.expires_at > statement_timestamp()
    AND b.organization_id = c.organization_id AND b.id = c.binding_id
  RETURNING c.expires_at, b.public_key,
    CASE WHEN b.status = 'pending' AND b.expires_at <= statement_timestamp()
      THEN 'expired' ELSE b.status END;
END;

-- Stores one token for a current binding, up to a number for each minute. The
-- lock makes concurrent requests count each other.
CREATE FUNCTION app.issue_device_token(
  p_binding_id uuid, p_token_hash bytea, p_limit_per_minute integer)
RETURNS TABLE (outcome text, token_expires_at timestamptz, retry_after_seconds integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_organization_id uuid;
  v_oldest timestamptz;
BEGIN
  SELECT b.organization_id INTO v_organization_id
  FROM public.bindings b
  WHERE b.id = p_binding_id AND b.status = 'current'
  FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_current'::text, NULL::timestamptz, NULL::integer;
    RETURN;
  END IF;

  -- The oldest token that has to leave the last minute before another fits.
  SELECT t.created_at INTO v_oldest
  FROM public.device_tokens t
  WHERE t.organization_id = v_organization_id AND t.binding_id = p_binding_id
    AND t.created_at > clock_timestamp() - interval '1 minute'
  ORDER BY t.created_at DESC
  OFFSET p_limit_per_minute - 1 LIMIT 1;
  IF FOUND THEN
    RETURN QUERY SELECT 'limited'::text, NULL::timestamptz, greatest(1, ceil(extract(
      epoch FROM v_oldest + interval '1 minute' - clock_timestamp())))::integer;
    RETURN;
  END IF;

  DELETE FROM public.device_tokens t
  WHERE t.organization_id = v_organization_id AND t.binding_id = p_binding_id
    AND t.expires_at <= statement_timestamp();
  INSERT INTO public.device_tokens AS t (token_hash, organization_id, binding_id)
  VALUES (p_token_hash, v_organization_id, p_binding_id)
  RETURNING t.expires_at INTO token_expires_at;
  outcome := 'issued';
  RETURN NEXT;
END
$$;

-- The device of an unexpired token, also after its binding was revoked.
CREATE FUNCTION app.resolve_device_token(p_token_hash bytea)
RETURNS TABLE (
  organization_id uuid, venue_id uuid, screen_id uuid, binding_id uuid, binding_status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT b.organization_id, b.venue_id, b.screen_id, b.id, b.status
  FROM public.device_tokens t
  JOIN public.bindings b ON b.organization_id = t.organization_id AND b.id = t.binding_id
  WHERE t.token_hash = p_token_hash AND t.expires_at > statement_timestamp();
END;

-- Revokes one binding of any organization for an operator.
CREATE FUNCTION app.revoke_binding(p_binding_id uuid, p_reason text)
RETURNS TABLE (outcome text, organization_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_operator_id uuid := app.operator_id();
  v_organization_id uuid;
BEGIN
  IF app.context() IS DISTINCT FROM 'identity' OR v_operator_id IS NULL THEN
    RAISE insufficient_privilege USING MESSAGE = 'A platform operator is required';
  END IF;

  UPDATE public.bindings b
  SET status = 'revoked', revoked_at = clock_timestamp(), revocation_reason = p_reason
  WHERE b.id = p_binding_id AND b.status <> 'revoked'
  RETURNING b.organization_id INTO v_organization_id;
  IF NOT FOUND THEN
    RETURN QUERY
    SELECT CASE WHEN count(*) = 0 THEN 'unknown' ELSE 'already_revoked' END, NULL::uuid
    FROM public.bindings b WHERE b.id = p_binding_id;
    RETURN;
  END IF;

  INSERT INTO public.audit_events
    (organization_id, actor_operator_id, action, target_type, target_id, details, request_id)
  VALUES
    (v_organization_id, v_operator_id, 'binding.revoked', 'binding', p_binding_id,
     jsonb_build_object('reason', p_reason),
     nullif(current_setting('lumora.request_id', true), ''));
  RETURN QUERY SELECT 'revoked'::text, v_organization_id;
END
$$;

-- Health of current devices for operators, oldest first, without names or
-- content.
CREATE FUNCTION app.list_device_health(
  p_organization_id uuid, p_after_created_at timestamptz, p_after_id uuid, p_limit integer)
RETURNS TABLE (
  binding_id uuid, organization_id uuid, screen_id uuid, created_at timestamptz,
  confirmed_at timestamptz, last_contact_at timestamptz, issued_generation bigint,
  active_generation bigint, staged_generation bigint, highest_accepted_generation bigint,
  supported_schemas integer[], queued_events integer, lost_events integer, diagnostics jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_operator_id uuid := app.operator_id();
BEGIN
  IF app.context() IS DISTINCT FROM 'identity' OR v_operator_id IS NULL THEN
    RAISE insufficient_privilege USING MESSAGE = 'A platform operator is required';
  END IF;

  INSERT INTO public.platform_audit_events (operator_id, action, request_id)
  VALUES (v_operator_id, 'devices.listed',
          nullif(current_setting('lumora.request_id', true), ''));

  RETURN QUERY
  SELECT b.id, b.organization_id, b.screen_id, b.created_at, b.confirmed_at,
    h.received_at, coalesce(s.generation, 0), h.active_generation, h.staged_generation,
    h.highest_accepted_generation, h.supported_schemas, h.queued_events, h.lost_events,
    h.diagnostics
  FROM public.bindings b
  JOIN public.screens s ON s.organization_id = b.organization_id AND s.id = b.screen_id
  LEFT JOIN LATERAL (
    SELECT * FROM public.heartbeats latest
    WHERE latest.organization_id = b.organization_id AND latest.binding_id = b.id
    ORDER BY latest.received_at DESC LIMIT 1) h ON true
  WHERE b.status = 'current'
    AND (p_organization_id IS NULL OR b.organization_id = p_organization_id)
    AND (p_after_id IS NULL OR (b.created_at, b.id) > (p_after_created_at, p_after_id))
  ORDER BY b.created_at, b.id
  LIMIT least(p_limit, 101);
END
$$;

-- Manifest storage, for the compiler only. The API has no right to call these.

-- Raises the counter of a screen and returns it with the current binding. No
-- row without one. The lock on the screen lasts until the transaction ends, so
-- two compilations of one screen never overlap.
CREATE FUNCTION app.reserve_generation(p_organization_id uuid, p_screen_id uuid)
RETURNS TABLE (binding_id uuid, generation bigint)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  UPDATE public.screens s SET generation = coalesce(s.generation, 0) + 1
  FROM public.bindings b
  WHERE s.organization_id = p_organization_id AND s.id = p_screen_id
    AND b.organization_id = s.organization_id AND b.screen_id = s.id
    AND b.status = 'current'
  RETURNING b.id, s.generation;
END;

-- Stores the signed manifest of the latest reserved generation, once. Returns
-- false when the generation or the binding is no longer the current one.
CREATE FUNCTION app.store_manifest(
  p_organization_id uuid, p_screen_id uuid, p_binding_id uuid, p_generation bigint,
  p_schema integer, p_jws text, p_payload_digest bytea,
  p_issued_at timestamptz, p_valid_until timestamptz)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  INSERT INTO public.manifests
    (organization_id, venue_id, screen_id, binding_id, generation, schema, jws,
     payload_digest, issued_at, valid_until)
  SELECT b.organization_id, b.venue_id, b.screen_id, b.id, p_generation, p_schema, p_jws,
    p_payload_digest, p_issued_at, p_valid_until
  FROM public.bindings b
  JOIN public.screens s ON s.organization_id = b.organization_id AND s.id = b.screen_id
  WHERE b.organization_id = p_organization_id AND b.screen_id = p_screen_id
    AND b.id = p_binding_id AND b.status = 'current' AND s.generation = p_generation;
  RETURN FOUND;
END
$$;

-- Row policies

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'pairings', 'bindings', 'device_challenges', 'device_tokens', 'manifests',
    'heartbeats', 'playback_events', 'reporting_gaps'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', table_name);
  END LOOP;

  -- Member and operator grant contexts: reading.
  FOREACH table_name IN ARRAY ARRAY[
    'pairings', 'bindings', 'manifests', 'heartbeats', 'playback_events', 'reporting_gaps'
  ] LOOP
    EXECUTE format(
      'CREATE POLICY tenant_select ON public.%I FOR SELECT TO lumora_api
         USING (organization_id = (SELECT app.organization_id())
           AND ((SELECT app.reads_all_venues())
             OR venue_id = ANY ((SELECT app.assigned_venue_ids())::uuid[])))',
      table_name);
  END LOOP;
END
$$;

-- Member context: administrators pair, confirm and revoke.

CREATE POLICY administrator_insert ON public.pairings FOR INSERT TO lumora_api
  WITH CHECK (organization_id = (SELECT app.organization_id())
    AND (SELECT app.is_administrator()));
CREATE POLICY administrator_update ON public.pairings FOR UPDATE TO lumora_api
  USING (organization_id = (SELECT app.organization_id())
    AND (SELECT app.is_administrator()));
-- A revoked binding stays revoked.
CREATE POLICY administrator_update ON public.bindings FOR UPDATE TO lumora_api
  USING (organization_id = (SELECT app.organization_id())
    AND (SELECT app.is_administrator())
    AND status <> 'revoked')
  WITH CHECK (organization_id = (SELECT app.organization_id())
    AND (SELECT app.is_administrator()));

-- Device context: the own binding, screen, manifests, heartbeats and events.

CREATE POLICY device_select ON public.bindings FOR SELECT TO lumora_api
  USING (id = (SELECT app.device_binding_id()));
-- The status is checked again on the locked row, after a concurrent revocation.
CREATE POLICY device_update ON public.bindings FOR UPDATE TO lumora_api
  USING (id = (SELECT app.device_binding_id()) AND status = 'current');
CREATE POLICY device_select ON public.screens FOR SELECT TO lumora_api
  USING (app.context() = 'device' AND EXISTS (
    SELECT FROM public.bindings b
    WHERE b.id = (SELECT app.device_binding_id())
      AND b.organization_id = screens.organization_id AND b.screen_id = screens.id));
CREATE POLICY device_select ON public.manifests FOR SELECT TO lumora_api
  USING (binding_id = (SELECT app.device_binding_id()));
CREATE POLICY device_select ON public.heartbeats FOR SELECT TO lumora_api
  USING (binding_id = (SELECT app.device_binding_id()));
CREATE POLICY device_insert ON public.heartbeats FOR INSERT TO lumora_api
  WITH CHECK (binding_id = (SELECT app.device_binding_id()));
CREATE POLICY device_insert ON public.playback_events FOR INSERT TO lumora_api
  WITH CHECK (binding_id = (SELECT app.device_binding_id()));

-- The owner of the functions gets only what they need.

CREATE POLICY functions_select ON public.screens FOR SELECT TO lumora_functions USING (true);
CREATE POLICY functions_update ON public.screens FOR UPDATE TO lumora_functions USING (true);
CREATE POLICY functions_select ON public.pairings FOR SELECT TO lumora_functions USING (true);
CREATE POLICY functions_delete ON public.pairings FOR DELETE TO lumora_functions USING (true);
CREATE POLICY functions_select ON public.bindings FOR SELECT TO lumora_functions USING (true);
CREATE POLICY functions_insert ON public.bindings FOR INSERT TO lumora_functions
  WITH CHECK (status = 'pending');
CREATE POLICY functions_update ON public.bindings FOR UPDATE TO lumora_functions
  USING (status <> 'revoked') WITH CHECK (status = 'revoked');
CREATE POLICY functions_all ON public.device_challenges TO lumora_functions USING (true);
CREATE POLICY functions_all ON public.device_tokens TO lumora_functions USING (true);
CREATE POLICY functions_select ON public.manifests FOR SELECT TO lumora_functions USING (true);
CREATE POLICY functions_insert ON public.manifests FOR INSERT TO lumora_functions WITH CHECK (true);
CREATE POLICY functions_update ON public.manifests FOR UPDATE TO lumora_functions
  USING (activated_at IS NULL) WITH CHECK (activated_at IS NOT NULL);
CREATE POLICY functions_select ON public.heartbeats FOR SELECT TO lumora_functions USING (true);
CREATE POLICY functions_select ON public.reporting_gaps FOR SELECT TO lumora_functions USING (true);
CREATE POLICY functions_insert ON public.reporting_gaps FOR INSERT TO lumora_functions WITH CHECK (true);
CREATE POLICY functions_update ON public.reporting_gaps FOR UPDATE TO lumora_functions USING (true);
CREATE POLICY functions_insert_binding ON public.audit_events FOR INSERT TO lumora_functions
  WITH CHECK (action = 'binding.revoked' AND actor_operator_id = app.operator_id());

-- The schema owner raises generation counters after a restore.

CREATE POLICY deployment_select ON public.screens FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY deployment_update ON public.screens FOR UPDATE TO CURRENT_USER USING (true);

-- Privileges

GRANT SELECT (organization_id, venue_id, screen_id, created_at, expires_at),
  INSERT (organization_id, venue_id, screen_id, code_hash),
  UPDATE (code_hash, created_at, expires_at)
  ON public.pairings TO lumora_api;
GRANT SELECT,
  UPDATE (status, confirmed_at, revoked_at, revocation_reason, last_event_at)
  ON public.bindings TO lumora_api;
GRANT SELECT ON public.manifests, public.reporting_gaps TO lumora_api;
GRANT SELECT,
  INSERT (organization_id, venue_id, screen_id, binding_id, active_generation, activated_at,
          staged_generation, highest_accepted_generation, supported_schemas, queued_events,
          lost_events, lost_from, lost_to, diagnostics)
  ON public.heartbeats TO lumora_api;
GRANT SELECT,
  INSERT (organization_id, venue_id, screen_id, binding_id, id, revision_id, started_at,
          reported_started_at, played_ms, outcome)
  ON public.playback_events TO lumora_api;

GRANT SELECT, UPDATE (last_contact_at, generation) ON public.screens TO lumora_functions;
GRANT SELECT, DELETE ON public.pairings TO lumora_functions;
GRANT SELECT, INSERT (organization_id, venue_id, screen_id, public_key),
  UPDATE (status, revoked_at, revocation_reason)
  ON public.bindings TO lumora_functions;
-- UPDATE on one column only allows the row lock of the clean-up.
GRANT SELECT, INSERT, DELETE, UPDATE (expires_at) ON public.device_challenges TO lumora_functions;
GRANT SELECT, INSERT, DELETE ON public.device_tokens TO lumora_functions;
GRANT SELECT, INSERT, UPDATE (activated_at) ON public.manifests TO lumora_functions;
GRANT SELECT ON public.heartbeats TO lumora_functions;
GRANT SELECT, INSERT, UPDATE (starts_at, ends_at, lost_events)
  ON public.reporting_gaps TO lumora_functions;

-- The new owner needs CREATE on the schema only while ownership changes.
GRANT CREATE ON SCHEMA app TO lumora_functions;
DO $$
DECLARE
  function_id regprocedure;
BEGIN
  FOREACH function_id IN ARRAY ARRAY[
    'app.device_binding_id()',
    'app.claim_device(bytea, bytea)',
    'app.create_challenge(uuid, bytea)',
    'app.redeem_challenge(uuid, bytea)',
    'app.issue_device_token(uuid, bytea, integer)',
    'app.resolve_device_token(bytea)',
    'app.revoke_binding(uuid, text)',
    'app.list_device_health(uuid, timestamptz, uuid, integer)',
    'app.apply_heartbeat()',
    'app.mark_reporting_incomplete()'
  ]::regprocedure[] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', function_id);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO lumora_api, lumora_functions', function_id);
    EXECUTE format('ALTER FUNCTION %s OWNER TO lumora_functions', function_id);
  END LOOP;
  -- The task that adds the compiler grants these to its role.
  FOREACH function_id IN ARRAY ARRAY[
    'app.reserve_generation(uuid, uuid)',
    'app.store_manifest(uuid, uuid, uuid, bigint, integer, text, bytea, timestamptz, timestamptz)'
  ]::regprocedure[] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', function_id);
    EXECUTE format('ALTER FUNCTION %s OWNER TO lumora_functions', function_id);
  END LOOP;
END
$$;
-- contract: takes back only the grant above
REVOKE CREATE ON SCHEMA app FROM lumora_functions;
