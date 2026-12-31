-- CreateTable
CREATE TABLE "assets" (
    "organization_id" UUID NOT NULL,
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "state" TEXT NOT NULL DEFAULT 'uploading',
    "failure_code" TEXT,
    "source_mime_type" TEXT NOT NULL,
    "source_length" INTEGER NOT NULL,
    "source_digest" TEXT NOT NULL,
    "rights_expire_at" TIMESTAMPTZ(3),
    "digest" TEXT,
    "byte_length" INTEGER,
    "mime_type" TEXT,
    "width" INTEGER,
    "height" INTEGER,
    "duration_ms" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),

    CONSTRAINT "assets_pkey" PRIMARY KEY ("organization_id","id")
);

-- CreateTable
CREATE TABLE "jobs" (
    "organization_id" UUID NOT NULL,
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "kind" TEXT NOT NULL,
    "subject_id" UUID NOT NULL,
    "run_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lease_token" UUID,
    "leased_until" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),

    CONSTRAINT "jobs_pkey" PRIMARY KEY ("organization_id","id")
);

-- CreateIndex
CREATE INDEX "assets_organization_id_digest_idx" ON "assets"("organization_id", "digest");

-- CreateIndex
CREATE INDEX "jobs_kind_run_at_idx" ON "jobs"("kind", "run_at");

-- CreateIndex
CREATE UNIQUE INDEX "jobs_organization_id_kind_subject_id_key" ON "jobs"("organization_id", "kind", "subject_id");

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;



-- The statements above are generated from prisma/schema. Everything below is
-- written by hand. Decision 0007 describes the access model.

-- The worker has its own group role, so that the API cannot claim jobs and the
-- worker cannot read people, memberships or venues.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'lumora_worker') THEN
    CREATE ROLE lumora_worker NOLOGIN;
  END IF;
END
$$;

-- Value checks

ALTER TABLE public.assets
  ADD CONSTRAINT assets_state_check CHECK (state IN ('uploading', 'processing', 'ready', 'failed')),
  ADD CONSTRAINT assets_failure_code_check CHECK ((state = 'failed') = (failure_code IS NOT NULL)),
  ADD CONSTRAINT assets_source_mime_type_check
    CHECK (source_mime_type IN ('image/jpeg', 'image/png', 'video/mp4')),
  ADD CONSTRAINT assets_source_length_check CHECK (source_length BETWEEN 1 AND 104857600),
  ADD CONSTRAINT assets_source_digest_check CHECK (source_digest ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT assets_normalized_check CHECK (
    CASE state WHEN 'ready'
      THEN num_nonnulls(digest, byte_length, mime_type, width, height, duration_ms) = 6
      ELSE num_nonnulls(digest, byte_length, mime_type, width, height, duration_ms) = 0
    END),
  ADD CONSTRAINT assets_digest_check CHECK (digest ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT assets_byte_length_check CHECK (byte_length > 0),
  ADD CONSTRAINT assets_mime_type_check CHECK (mime_type = source_mime_type),
  ADD CONSTRAINT assets_width_check CHECK (width BETWEEN 1 AND 1920),
  ADD CONSTRAINT assets_height_check CHECK (height BETWEEN 1 AND 1920),
  -- Decision 0012: a still lasts ten seconds and a clip at most thirty.
  ADD CONSTRAINT assets_duration_ms_check CHECK (
    CASE mime_type WHEN 'video/mp4' THEN duration_ms BETWEEN 1 AND 30000
      ELSE duration_ms = 10000 END);
ALTER TABLE public.jobs
  ADD CONSTRAINT jobs_kind_check CHECK (kind <> ''),
  ADD CONSTRAINT jobs_attempts_check CHECK (attempts >= 0),
  ADD CONSTRAINT jobs_lease_check CHECK ((lease_token IS NULL) = (leased_until IS NULL));

-- Worker context
--
-- The worker states the job it claimed. The database derives the organization
-- from the job and its unexpired lease on every statement, so a worker without
-- a lease, or one that lost it, sees and changes nothing.

CREATE FUNCTION app.requested_job_id() RETURNS uuid
LANGUAGE sql STABLE
RETURN nullif(current_setting('lumora.job_id', true), '')::uuid;

CREATE FUNCTION app.worker_organization_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT j.organization_id FROM public.jobs j
  WHERE app.context() = 'worker'
    AND j.organization_id = app.requested_organization_id()
    AND j.id = app.requested_job_id()
    AND j.lease_token = nullif(current_setting('lumora.lease_token', true), '')::uuid
    AND j.leased_until > statement_timestamp();
END;

-- Leases the oldest due job of the given kinds for two minutes and returns it
-- with its organization. Two workers never get the same job, and the job of a
-- worker that stopped becomes available again when its lease ends.
CREATE FUNCTION app.claim_job(p_kinds text[])
RETURNS TABLE (
  organization_id uuid, id uuid, kind text, subject_id uuid, attempt integer, lease_token uuid)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  -- Materialized, so that no plan can choose a job more than once. The others
  -- would be leased without a worker that knows of them.
  WITH next AS MATERIALIZED (
    SELECT due.organization_id, due.id FROM public.jobs due
    WHERE due.kind = ANY (p_kinds)
      AND due.run_at <= statement_timestamp()
      AND (due.leased_until IS NULL OR due.leased_until <= statement_timestamp())
    ORDER BY due.run_at
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.jobs j
  SET attempts = j.attempts + 1,
    lease_token = gen_random_uuid(),
    leased_until = statement_timestamp() + interval '2 minutes'
  FROM next
  WHERE j.organization_id = next.organization_id AND j.id = next.id
  RETURNING j.organization_id, j.id, j.kind, j.subject_id, j.attempts, j.lease_token;
END;

-- Row policies

ALTER TABLE public.assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assets FORCE ROW LEVEL SECURITY;
ALTER TABLE public.jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jobs FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_select ON public.assets FOR SELECT TO lumora_api
  USING (organization_id = (SELECT app.organization_id())
    AND (SELECT app.reads_all_venues()));
CREATE POLICY administrator_insert ON public.assets FOR INSERT TO lumora_api
  WITH CHECK (organization_id = (SELECT app.organization_id())
    AND (SELECT app.is_administrator())
    AND state = 'uploading');
-- The API only reports that an upload is complete.
CREATE POLICY administrator_update ON public.assets FOR UPDATE TO lumora_api
  USING (organization_id = (SELECT app.organization_id())
    AND (SELECT app.is_administrator())
    AND state = 'uploading')
  WITH CHECK (organization_id = (SELECT app.organization_id())
    AND (SELECT app.is_administrator())
    AND state = 'processing');
CREATE POLICY tenant_select ON public.jobs FOR SELECT TO lumora_api
  USING (organization_id = (SELECT app.organization_id())
    AND (SELECT app.reads_all_venues()));
CREATE POLICY administrator_insert ON public.jobs FOR INSERT TO lumora_api
  WITH CHECK (organization_id = (SELECT app.organization_id())
    AND (SELECT app.is_administrator()));

CREATE POLICY worker_select ON public.assets FOR SELECT TO lumora_worker
  USING (organization_id = (SELECT app.worker_organization_id()));
-- A ready or failed asset never changes.
CREATE POLICY worker_update ON public.assets FOR UPDATE TO lumora_worker
  USING (organization_id = (SELECT app.worker_organization_id())
    AND state IN ('uploading', 'processing'))
  WITH CHECK (organization_id = (SELECT app.worker_organization_id())
    AND state IN ('ready', 'failed'));
-- Only the claimed job.
CREATE POLICY worker_select ON public.jobs FOR SELECT TO lumora_worker
  USING (organization_id = (SELECT app.worker_organization_id())
    AND id = (SELECT app.requested_job_id()));
CREATE POLICY worker_update ON public.jobs FOR UPDATE TO lumora_worker
  USING (organization_id = (SELECT app.worker_organization_id())
    AND id = (SELECT app.requested_job_id()));
CREATE POLICY worker_delete ON public.jobs FOR DELETE TO lumora_worker
  USING (organization_id = (SELECT app.worker_organization_id())
    AND id = (SELECT app.requested_job_id()));

CREATE POLICY functions_select ON public.jobs FOR SELECT TO lumora_functions USING (true);
CREATE POLICY functions_update ON public.jobs FOR UPDATE TO lumora_functions
  USING (true) WITH CHECK (leased_until > statement_timestamp());

-- Privileges

GRANT USAGE ON SCHEMA public, app TO lumora_worker;

GRANT SELECT,
  INSERT (organization_id, state, source_mime_type, source_length, source_digest,
          rights_expire_at),
  UPDATE (state, updated_at)
  ON public.assets TO lumora_api;
GRANT SELECT (organization_id, id, kind, subject_id, run_at, attempts, created_at),
  INSERT (organization_id, kind, subject_id, run_at, attempts)
  ON public.jobs TO lumora_api;

GRANT SELECT,
  UPDATE (state, failure_code, digest, byte_length, mime_type, width, height, duration_ms,
          updated_at)
  ON public.assets TO lumora_worker;
GRANT SELECT, UPDATE (run_at, attempts, lease_token, leased_until), DELETE
  ON public.jobs TO lumora_worker;

GRANT SELECT, UPDATE (attempts, lease_token, leased_until) ON public.jobs TO lumora_functions;

REVOKE ALL ON FUNCTION app.requested_job_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.worker_organization_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.claim_job(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.requested_job_id() TO lumora_worker, lumora_functions;
GRANT EXECUTE ON FUNCTION app.worker_organization_id() TO lumora_worker;
GRANT EXECUTE ON FUNCTION app.claim_job(text[]) TO lumora_worker;

-- The new owner needs CREATE on the schema only while ownership changes.
GRANT CREATE ON SCHEMA app TO lumora_functions;
ALTER FUNCTION app.worker_organization_id() OWNER TO lumora_functions;
ALTER FUNCTION app.claim_job(text[]) OWNER TO lumora_functions;
-- contract: takes back only the temporary right granted above
REVOKE CREATE ON SCHEMA app FROM lumora_functions;
