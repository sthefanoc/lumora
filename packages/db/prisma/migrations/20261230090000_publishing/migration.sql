-- AlterTable
ALTER TABLE "playback_events" ADD COLUMN     "scheduled" BOOLEAN;

-- AlterTable
ALTER TABLE "venues" ADD COLUMN     "logo_asset_id" UUID;

-- CreateTable
CREATE TABLE "notices" (
    "organization_id" UUID NOT NULL,
    "venue_id" UUID NOT NULL,
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),

    CONSTRAINT "notices_pkey" PRIMARY KEY ("organization_id","id")
);

-- CreateTable
CREATE TABLE "notice_revisions" (
    "organization_id" UUID NOT NULL,
    "venue_id" UUID NOT NULL,
    "notice_id" UUID NOT NULL,
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "number" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "priority" TEXT NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "author_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),

    CONSTRAINT "notice_revisions_pkey" PRIMARY KEY ("organization_id","id")
);

-- CreateTable
CREATE TABLE "campaigns" (
    "organization_id" UUID NOT NULL,
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),

    CONSTRAINT "campaigns_pkey" PRIMARY KEY ("organization_id","id")
);

-- CreateTable
CREATE TABLE "campaign_revisions" (
    "organization_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "number" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "asset_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "author_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),

    CONSTRAINT "campaign_revisions_pkey" PRIMARY KEY ("organization_id","id")
);

-- CreateTable
CREATE TABLE "campaign_decisions" (
    "organization_id" UUID NOT NULL,
    "revision_id" UUID NOT NULL,
    "decision" TEXT NOT NULL,
    "decided_by" UUID NOT NULL,
    "decided_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),

    CONSTRAINT "campaign_decisions_pkey" PRIMARY KEY ("organization_id","revision_id")
);

-- CreateTable
CREATE TABLE "publications" (
    "organization_id" UUID NOT NULL,
    "venue_id" UUID NOT NULL,
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "notice_id" UUID,
    "notice_revision_id" UUID,
    "campaign_id" UUID,
    "campaign_revision_id" UUID,
    "screen_ids" UUID[],
    "group_id" UUID,
    "group_version" INTEGER,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "published_by" UUID NOT NULL,
    "published_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),
    "ended_at" TIMESTAMPTZ(3),
    "ended_by" UUID,
    "end_reason" TEXT,

    CONSTRAINT "publications_pkey" PRIMARY KEY ("organization_id","id")
);

-- CreateTable
CREATE TABLE "publication_targets" (
    "organization_id" UUID NOT NULL,
    "venue_id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "screen_id" UUID NOT NULL,
    "first_generation" BIGINT,
    "removed_generation" BIGINT,

    CONSTRAINT "publication_targets_pkey" PRIMARY KEY ("organization_id","publication_id","screen_id")
);

-- CreateTable
CREATE TABLE "manifest_assets" (
    "organization_id" UUID NOT NULL,
    "venue_id" UUID NOT NULL,
    "screen_id" UUID NOT NULL,
    "binding_id" UUID NOT NULL,
    "generation" BIGINT NOT NULL,
    "asset_id" UUID NOT NULL,
    "digest" TEXT NOT NULL,
    "rights_expire_at" TIMESTAMPTZ(3),

    CONSTRAINT "manifest_assets_pkey" PRIMARY KEY ("organization_id","screen_id","generation","asset_id")
);

-- CreateTable
CREATE TABLE "idempotency_keys" (
    "organization_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "request_hash" BYTEA NOT NULL,
    "response" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),
    "expires_at" TIMESTAMPTZ(3) NOT NULL DEFAULT (statement_timestamp() + '24:00:00'::interval),

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("organization_id","actor_id","key")
);

-- CreateIndex
CREATE UNIQUE INDEX "notices_organization_id_venue_id_id_key" ON "notices"("organization_id", "venue_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "notice_revisions_organization_id_notice_id_number_key" ON "notice_revisions"("organization_id", "notice_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "notice_revisions_organization_id_venue_id_notice_id_id_key" ON "notice_revisions"("organization_id", "venue_id", "notice_id", "id");

-- CreateIndex
CREATE INDEX "campaign_revisions_organization_id_asset_id_idx" ON "campaign_revisions"("organization_id", "asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_revisions_organization_id_campaign_id_number_key" ON "campaign_revisions"("organization_id", "campaign_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_revisions_organization_id_campaign_id_id_key" ON "campaign_revisions"("organization_id", "campaign_id", "id");

-- CreateIndex
CREATE INDEX "publications_organization_id_venue_id_published_at_id_idx" ON "publications"("organization_id", "venue_id", "published_at", "id");

-- CreateIndex
CREATE INDEX "publications_organization_id_campaign_id_idx" ON "publications"("organization_id", "campaign_id");

-- CreateIndex
CREATE UNIQUE INDEX "publications_organization_id_venue_id_id_key" ON "publications"("organization_id", "venue_id", "id");

-- CreateIndex
CREATE INDEX "publication_targets_organization_id_screen_id_idx" ON "publication_targets"("organization_id", "screen_id");

-- CreateIndex
CREATE INDEX "manifest_assets_organization_id_asset_id_idx" ON "manifest_assets"("organization_id", "asset_id");

-- CreateIndex
CREATE INDEX "venues_organization_id_logo_asset_id_idx" ON "venues"("organization_id", "logo_asset_id");

-- AddForeignKey
ALTER TABLE "notices" ADD CONSTRAINT "notices_organization_id_venue_id_fkey" FOREIGN KEY ("organization_id", "venue_id") REFERENCES "venues"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "notice_revisions" ADD CONSTRAINT "notice_revisions_organization_id_venue_id_notice_id_fkey" FOREIGN KEY ("organization_id", "venue_id", "notice_id") REFERENCES "notices"("organization_id", "venue_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "campaign_revisions" ADD CONSTRAINT "campaign_revisions_organization_id_campaign_id_fkey" FOREIGN KEY ("organization_id", "campaign_id") REFERENCES "campaigns"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "campaign_revisions" ADD CONSTRAINT "campaign_revisions_organization_id_asset_id_fkey" FOREIGN KEY ("organization_id", "asset_id") REFERENCES "assets"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "campaign_decisions" ADD CONSTRAINT "campaign_decisions_organization_id_revision_id_fkey" FOREIGN KEY ("organization_id", "revision_id") REFERENCES "campaign_revisions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "publications" ADD CONSTRAINT "publications_organization_id_venue_id_fkey" FOREIGN KEY ("organization_id", "venue_id") REFERENCES "venues"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "publications" ADD CONSTRAINT "publications_organization_id_venue_id_notice_id_notice_rev_fkey" FOREIGN KEY ("organization_id", "venue_id", "notice_id", "notice_revision_id") REFERENCES "notice_revisions"("organization_id", "venue_id", "notice_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "publications" ADD CONSTRAINT "publications_organization_id_campaign_id_campaign_revision_fkey" FOREIGN KEY ("organization_id", "campaign_id", "campaign_revision_id") REFERENCES "campaign_revisions"("organization_id", "campaign_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "publication_targets" ADD CONSTRAINT "publication_targets_organization_id_venue_id_publication_i_fkey" FOREIGN KEY ("organization_id", "venue_id", "publication_id") REFERENCES "publications"("organization_id", "venue_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "publication_targets" ADD CONSTRAINT "publication_targets_organization_id_venue_id_screen_id_fkey" FOREIGN KEY ("organization_id", "venue_id", "screen_id") REFERENCES "screens"("organization_id", "venue_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "manifest_assets" ADD CONSTRAINT "manifest_assets_organization_id_screen_id_generation_fkey" FOREIGN KEY ("organization_id", "screen_id", "generation") REFERENCES "manifests"("organization_id", "screen_id", "generation") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "manifest_assets" ADD CONSTRAINT "manifest_assets_organization_id_asset_id_fkey" FOREIGN KEY ("organization_id", "asset_id") REFERENCES "assets"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "manifest_assets" ADD CONSTRAINT "manifest_assets_organization_id_venue_id_screen_id_binding_fkey" FOREIGN KEY ("organization_id", "venue_id", "screen_id", "binding_id") REFERENCES "bindings"("organization_id", "venue_id", "screen_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
-- contract: the prior release never writes the new column
ALTER TABLE "venues" ADD CONSTRAINT "venues_organization_id_logo_asset_id_fkey" FOREIGN KEY ("organization_id", "logo_asset_id") REFERENCES "assets"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- The statements above are generated from prisma/schema. Everything below is
-- written by hand. Decision 0015 describes publishing.

-- One publication without an end for each notice, and for each campaign in a
-- venue. Prisma does not show partial indexes.
CREATE UNIQUE INDEX publications_notice_key ON public.publications (organization_id, notice_id)
  WHERE ended_at IS NULL;
CREATE UNIQUE INDEX publications_campaign_key
  ON public.publications (organization_id, campaign_id, venue_id)
  WHERE ended_at IS NULL;

-- Value checks

ALTER TABLE public.notices ADD CONSTRAINT notices_version_check CHECK (version >= 1);
ALTER TABLE public.notice_revisions
  ADD CONSTRAINT notice_revisions_title_check CHECK (char_length(title) BETWEEN 1 AND 60),
  ADD CONSTRAINT notice_revisions_body_check CHECK (char_length(body) BETWEEN 1 AND 240),
  ADD CONSTRAINT notice_revisions_priority_check CHECK (priority IN ('normal', 'priority')),
  ADD CONSTRAINT notice_revisions_interval_check CHECK (starts_at < ends_at);
ALTER TABLE public.campaigns ADD CONSTRAINT campaigns_version_check CHECK (version >= 1);
ALTER TABLE public.campaign_revisions
  ADD CONSTRAINT campaign_revisions_name_check CHECK (char_length(name) BETWEEN 1 AND 60),
  ADD CONSTRAINT campaign_revisions_position_check CHECK (position >= 0),
  ADD CONSTRAINT campaign_revisions_interval_check CHECK (starts_at < ends_at);
ALTER TABLE public.campaign_decisions
  ADD CONSTRAINT campaign_decisions_decision_check CHECK (decision IN ('approved', 'rejected'));
ALTER TABLE public.publications
  ADD CONSTRAINT publications_content_check CHECK (
    num_nonnulls(notice_id, notice_revision_id) IN (0, 2)
    AND num_nonnulls(campaign_id, campaign_revision_id) IN (0, 2)
    AND num_nonnulls(notice_id, campaign_id) = 1),
  ADD CONSTRAINT publications_screen_ids_check
    CHECK (screen_ids IS NOT NULL AND cardinality(screen_ids) BETWEEN 1 AND 500),
  ADD CONSTRAINT publications_group_check CHECK (num_nonnulls(group_id, group_version) IN (0, 2)),
  ADD CONSTRAINT publications_interval_check CHECK (starts_at < ends_at),
  ADD CONSTRAINT publications_end_check
    CHECK (num_nonnulls(ended_at, ended_by, end_reason) IN (0, 3)),
  ADD CONSTRAINT publications_end_reason_check
    CHECK (end_reason IN ('replaced', 'incorrect', 'outdated', 'cancelled', 'other'));
ALTER TABLE public.publication_targets
  ADD CONSTRAINT publication_targets_generations_check
    CHECK (first_generation >= 1 AND removed_generation >= 1 AND first_generation < removed_generation);
ALTER TABLE public.manifest_assets
  ADD CONSTRAINT manifest_assets_digest_check CHECK (digest ~ '^[0-9a-f]{64}$');
ALTER TABLE public.idempotency_keys
  ADD CONSTRAINT idempotency_keys_key_check CHECK (char_length(key) BETWEEN 1 AND 255),
  ADD CONSTRAINT idempotency_keys_request_hash_check CHECK (octet_length(request_hash) = 32),
  ADD CONSTRAINT idempotency_keys_expires_at_check
    CHECK (expires_at <= created_at + interval '24 hours');

-- Worker context

-- The screen of the leased compile job. Null for every other kind of job, so a
-- worker that processes uploads sees no schedule.
CREATE FUNCTION app.compiled_screen_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT j.subject_id FROM public.jobs j
  WHERE j.organization_id = app.worker_organization_id()
    AND j.id = app.requested_job_id()
    AND j.kind = 'screen.compile';
END;

-- The compiler can now call the two functions below, for the screen of its
-- leased job only. Replaced functions keep their owner.

CREATE OR REPLACE FUNCTION app.reserve_generation(p_organization_id uuid, p_screen_id uuid)
RETURNS TABLE (binding_id uuid, generation bigint)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  UPDATE public.screens s SET generation = coalesce(s.generation, 0) + 1
  FROM public.bindings b
  WHERE s.organization_id = p_organization_id AND s.id = p_screen_id
    AND s.organization_id = app.worker_organization_id()
    AND s.id = app.compiled_screen_id()
    AND b.organization_id = s.organization_id AND b.screen_id = s.id
    AND b.status = 'current'
  RETURNING b.id, s.generation;
END;

CREATE OR REPLACE FUNCTION app.store_manifest(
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
    AND b.organization_id = app.worker_organization_id()
    AND b.screen_id = app.compiled_screen_id()
    AND b.id = p_binding_id AND b.status = 'current' AND s.generation = p_generation;
  RETURN FOUND;
END
$$;

-- Outbox
--
-- Each screen has at most one compile job. Triggers make it due in the
-- transaction of the change, so neither exists without the other. The compiler
-- locks the row before it reads the schedule and sets its next time in the same
-- transaction. A change therefore either is part of that schedule or waits, and
-- then makes the job due again.

-- Rows are locked in the order of their IDs. Only the triggers below call it.
CREATE FUNCTION app.queue_compilation(p_organization_id uuid, p_screen_ids uuid[])
RETURNS void
LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  INSERT INTO public.jobs (organization_id, kind, subject_id)
  SELECT p_organization_id, 'screen.compile', s.id
  FROM public.screens s
  WHERE s.organization_id = p_organization_id AND s.id = ANY (p_screen_ids)
  ORDER BY s.id
  ON CONFLICT (organization_id, kind, subject_id)
  DO UPDATE SET run_at = statement_timestamp(), attempts = 0;
END;

-- Changes of one venue's schedule follow each other. Without this lock two of
-- them could each hold a compile job that the other needs.
CREATE FUNCTION app.lock_publishing(p_venue_id uuid) RETURNS void
LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT pg_advisory_xact_lock(hashtextextended('publishing ' || p_venue_id::text, 0));
END;

-- Refuses a campaign revision without approval, creates the targets and queues
-- the screens. Nobody has the right to insert a target, so the list is final.
CREATE FUNCTION app.apply_publication() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  PERFORM app.lock_publishing(NEW.venue_id);
  IF TG_OP = 'INSERT' THEN
    IF NEW.campaign_revision_id IS NOT NULL AND NOT EXISTS (
      SELECT FROM public.campaign_decisions d
      WHERE d.organization_id = NEW.organization_id
        AND d.revision_id = NEW.campaign_revision_id
        AND d.decision = 'approved'
    ) THEN
      RAISE insufficient_privilege USING MESSAGE = 'The campaign revision is not approved';
    END IF;
    INSERT INTO public.publication_targets (organization_id, venue_id, publication_id, screen_id)
    SELECT NEW.organization_id, NEW.venue_id, NEW.id, screen_id
    FROM unnest(NEW.screen_ids) AS screen_id;
  END IF;
  PERFORM app.queue_compilation(NEW.organization_id, NEW.screen_ids);
  RETURN NULL;
END
$$;
CREATE TRIGGER apply_publication AFTER INSERT OR UPDATE ON public.publications
  FOR EACH ROW EXECUTE FUNCTION app.apply_publication();

CREATE FUNCTION app.apply_venue() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  PERFORM app.lock_publishing(NEW.id);
  PERFORM app.queue_compilation(NEW.organization_id, ARRAY(
    SELECT s.id FROM public.screens s
    WHERE s.organization_id = NEW.organization_id AND s.venue_id = NEW.id));
  RETURN NULL;
END
$$;
-- contract: only adds a compile job to changes of the prior release
CREATE TRIGGER apply_venue AFTER UPDATE ON public.venues
  FOR EACH ROW WHEN (
    (OLD.time_zone, OLD.locale, OLD.hours, OLD.branding_name, OLD.logo_asset_id)
    IS DISTINCT FROM
    (NEW.time_zone, NEW.locale, NEW.hours, NEW.branding_name, NEW.logo_asset_id))
  EXECUTE FUNCTION app.apply_venue();

-- A new device needs its first manifest. A revocation queues nothing, so that it
-- never waits for a compiler. The next run finds no device and ends the job.
CREATE FUNCTION app.apply_binding() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  PERFORM app.queue_compilation(NEW.organization_id, ARRAY[NEW.screen_id]);
  RETURN NULL;
END
$$;
-- contract: only adds a compile job to changes of the prior release
CREATE TRIGGER apply_binding AFTER UPDATE ON public.bindings
  FOR EACH ROW WHEN (OLD.status <> NEW.status AND NEW.status = 'current')
  EXECUTE FUNCTION app.apply_binding();

-- Compares a play with the schedules of its device. A clock may differ by two
-- minutes (decision 0004).
CREATE FUNCTION app.check_playback() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  NEW.scheduled := NEW.reported_started_at IS NULL AND EXISTS (
    SELECT FROM public.publication_targets t
    JOIN public.publications p
      ON p.organization_id = t.organization_id AND p.id = t.publication_id
    JOIN public.manifests m
      ON m.organization_id = t.organization_id AND m.screen_id = t.screen_id
      AND m.generation >= t.first_generation
      AND (t.removed_generation IS NULL OR m.generation < t.removed_generation)
    -- The same digest can belong to several assets with different rights.
    -- Use the exact revision and the rights recorded at compilation.
    LEFT JOIN public.campaign_revisions r
      ON r.organization_id = p.organization_id AND r.id = p.campaign_revision_id
    LEFT JOIN public.manifest_assets a
      ON a.organization_id = m.organization_id AND a.screen_id = m.screen_id
      AND a.generation = m.generation AND a.binding_id = m.binding_id
      AND a.asset_id = r.asset_id
    WHERE t.organization_id = NEW.organization_id AND t.screen_id = NEW.screen_id
      AND (p.campaign_revision_id IS NULL OR a.asset_id IS NOT NULL)
      AND NEW.revision_id IN (p.notice_revision_id, p.campaign_revision_id)
      AND m.binding_id = NEW.binding_id
      AND NEW.started_at >= greatest(p.starts_at, m.issued_at) - interval '2 minutes'
      AND NEW.started_at < least(p.ends_at, m.valid_until, a.rights_expire_at) + interval '2 minutes');
  RETURN NEW;
END
$$;
-- contract: only fills the new column for rows of the prior release
CREATE TRIGGER check_playback BEFORE INSERT ON public.playback_events
  FOR EACH ROW EXECUTE FUNCTION app.check_playback();

-- Row policies

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'notices', 'notice_revisions', 'campaigns', 'campaign_revisions', 'campaign_decisions',
    'publications', 'publication_targets', 'manifest_assets', 'idempotency_keys'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', table_name);
  END LOOP;

  -- Member and operator grant contexts: reading.
  FOREACH table_name IN ARRAY ARRAY[
    'notices', 'notice_revisions', 'publications', 'publication_targets', 'manifest_assets'
  ] LOOP
    EXECUTE format(
      'CREATE POLICY tenant_select ON public.%I FOR SELECT TO lumora_api
         USING (organization_id = (SELECT app.organization_id())
           AND ((SELECT app.reads_all_venues())
             OR venue_id = ANY ((SELECT app.assigned_venue_ids())::uuid[])))',
      table_name);
  END LOOP;
  FOREACH table_name IN ARRAY ARRAY[
    'campaigns', 'campaign_revisions', 'campaign_decisions', 'idempotency_keys'
  ] LOOP
    EXECUTE format(
      'CREATE POLICY tenant_select ON public.%I FOR SELECT TO lumora_api
         USING (organization_id = (SELECT app.organization_id())
           AND (SELECT app.reads_all_venues()))',
      table_name);
  END LOOP;
  -- What the compiler needs, only while it has a compile job.
  FOREACH table_name IN ARRAY ARRAY[
    'venues', 'screens', 'notice_revisions', 'campaign_revisions', 'campaign_decisions',
    'publications'
  ] LOOP
    EXECUTE format(
      'CREATE POLICY worker_select ON public.%I FOR SELECT TO lumora_worker
         USING (organization_id = (SELECT app.worker_organization_id())
           AND (SELECT app.compiled_screen_id()) IS NOT NULL)',
      table_name);
  END LOOP;
END
$$;

-- Editors see campaigns and media that were published in their venues. The
-- policies of publications and venues apply inside these conditions.
CREATE POLICY published_select ON public.campaigns FOR SELECT TO lumora_api
  USING (organization_id = (SELECT app.organization_id()) AND EXISTS (
    SELECT FROM public.publications p
    WHERE p.organization_id = campaigns.organization_id AND p.campaign_id = campaigns.id));
CREATE POLICY published_select ON public.campaign_revisions FOR SELECT TO lumora_api
  USING (organization_id = (SELECT app.organization_id()) AND EXISTS (
    SELECT FROM public.publications p
    WHERE p.organization_id = campaign_revisions.organization_id
      AND p.campaign_id = campaign_revisions.campaign_id
      AND p.campaign_revision_id = campaign_revisions.id));
CREATE POLICY published_select ON public.campaign_decisions FOR SELECT TO lumora_api
  USING (organization_id = (SELECT app.organization_id()) AND EXISTS (
    SELECT FROM public.campaign_revisions r
    WHERE r.organization_id = campaign_decisions.organization_id
      AND r.id = campaign_decisions.revision_id));
CREATE POLICY published_select ON public.assets FOR SELECT TO lumora_api
  USING (organization_id = (SELECT app.organization_id()) AND (
    EXISTS (
      SELECT FROM public.campaign_revisions r
      WHERE r.organization_id = assets.organization_id AND r.asset_id = assets.id)
    OR EXISTS (
      SELECT FROM public.venues v
      WHERE v.organization_id = assets.organization_id AND v.logo_asset_id = assets.id)));

-- Editors write notices of their venues. Only a member has a membership ID, so
-- an operator with a grant cannot write. The author is always the caller.
CREATE POLICY member_insert ON public.notices FOR INSERT TO lumora_api
  WITH CHECK (organization_id = (SELECT app.organization_id())
    AND ((SELECT app.reads_all_venues())
      OR venue_id = ANY ((SELECT app.assigned_venue_ids())::uuid[]))
    AND (SELECT app.membership_id()) IS NOT NULL);
CREATE POLICY member_update ON public.notices FOR UPDATE TO lumora_api
  USING (organization_id = (SELECT app.organization_id())
    AND ((SELECT app.reads_all_venues())
      OR venue_id = ANY ((SELECT app.assigned_venue_ids())::uuid[]))
    AND (SELECT app.membership_id()) IS NOT NULL);
CREATE POLICY member_insert ON public.notice_revisions FOR INSERT TO lumora_api
  WITH CHECK (organization_id = (SELECT app.organization_id())
    AND ((SELECT app.reads_all_venues())
      OR venue_id = ANY ((SELECT app.assigned_venue_ids())::uuid[]))
    AND (SELECT app.membership_id()) IS NOT NULL
    AND author_id = (SELECT app.user_id()));

CREATE POLICY administrator_insert ON public.campaigns FOR INSERT TO lumora_api
  WITH CHECK (organization_id = (SELECT app.organization_id())
    AND (SELECT app.is_administrator()));
CREATE POLICY administrator_update ON public.campaigns FOR UPDATE TO lumora_api
  USING (organization_id = (SELECT app.organization_id())
    AND (SELECT app.is_administrator()));
CREATE POLICY administrator_insert ON public.campaign_revisions FOR INSERT TO lumora_api
  WITH CHECK (organization_id = (SELECT app.organization_id())
    AND (SELECT app.is_administrator())
    AND author_id = (SELECT app.user_id()));
CREATE POLICY administrator_insert ON public.campaign_decisions FOR INSERT TO lumora_api
  WITH CHECK (organization_id = (SELECT app.organization_id())
    AND (SELECT app.is_administrator())
    AND decided_by = (SELECT app.user_id()));

-- A campaign needs an administrator. The trigger above checks its approval.
CREATE POLICY member_insert ON public.publications FOR INSERT TO lumora_api
  WITH CHECK (organization_id = (SELECT app.organization_id())
    AND ((SELECT app.reads_all_venues())
      OR venue_id = ANY ((SELECT app.assigned_venue_ids())::uuid[]))
    AND (SELECT app.membership_id()) IS NOT NULL
    AND published_by = (SELECT app.user_id())
    AND ended_at IS NULL
    AND (campaign_id IS NULL OR (SELECT app.is_administrator())));
-- Ends it, once.
CREATE POLICY member_update ON public.publications FOR UPDATE TO lumora_api
  USING (organization_id = (SELECT app.organization_id())
    AND ((SELECT app.reads_all_venues())
      OR venue_id = ANY ((SELECT app.assigned_venue_ids())::uuid[]))
    AND (SELECT app.membership_id()) IS NOT NULL
    AND ended_at IS NULL
    AND (campaign_id IS NULL OR (SELECT app.is_administrator())))
  WITH CHECK (organization_id = (SELECT app.organization_id())
    AND ((SELECT app.reads_all_venues())
      OR venue_id = ANY ((SELECT app.assigned_venue_ids())::uuid[]))
    AND ended_by = (SELECT app.user_id()));

CREATE POLICY actor_select ON public.idempotency_keys FOR SELECT TO lumora_api
  USING (organization_id = (SELECT app.organization_id())
    AND actor_id = (SELECT app.user_id()));
CREATE POLICY actor_insert ON public.idempotency_keys FOR INSERT TO lumora_api
  WITH CHECK (organization_id = (SELECT app.organization_id())
    AND (SELECT app.membership_id()) IS NOT NULL
    AND actor_id = (SELECT app.user_id()));
CREATE POLICY actor_delete ON public.idempotency_keys FOR DELETE TO lumora_api
  USING (organization_id = (SELECT app.organization_id())
    AND actor_id = (SELECT app.user_id())
    AND expires_at <= statement_timestamp());

CREATE POLICY device_select ON public.manifest_assets FOR SELECT TO lumora_api
  USING (binding_id = (SELECT app.device_binding_id()));

CREATE POLICY worker_select ON public.publication_targets FOR SELECT TO lumora_worker
  USING (organization_id = (SELECT app.worker_organization_id())
    AND screen_id = (SELECT app.compiled_screen_id()));
CREATE POLICY worker_update ON public.publication_targets FOR UPDATE TO lumora_worker
  USING (organization_id = (SELECT app.worker_organization_id())
    AND screen_id = (SELECT app.compiled_screen_id()));
CREATE POLICY worker_insert ON public.manifest_assets FOR INSERT TO lumora_worker
  WITH CHECK (organization_id = (SELECT app.worker_organization_id())
    AND screen_id = (SELECT app.compiled_screen_id()));

CREATE POLICY functions_select ON public.manifest_assets FOR SELECT TO lumora_functions
  USING (binding_id = (SELECT app.device_binding_id()));
CREATE POLICY functions_select ON public.campaign_revisions FOR SELECT TO lumora_functions
  USING (EXISTS (
    SELECT FROM public.manifest_assets a WHERE a.organization_id = campaign_revisions.organization_id
      AND a.asset_id = campaign_revisions.asset_id));
CREATE POLICY functions_select ON public.publications FOR SELECT TO lumora_functions USING (true);
CREATE POLICY functions_select ON public.campaign_decisions FOR SELECT TO lumora_functions USING (true);
CREATE POLICY functions_select ON public.publication_targets FOR SELECT TO lumora_functions USING (true);
CREATE POLICY functions_insert ON public.publication_targets FOR INSERT TO lumora_functions
  WITH CHECK (first_generation IS NULL AND removed_generation IS NULL);
CREATE POLICY functions_queue_insert ON public.jobs FOR INSERT TO lumora_functions
  WITH CHECK (kind = 'screen.compile');
CREATE POLICY functions_queue_update ON public.jobs FOR UPDATE TO lumora_functions
  USING (kind = 'screen.compile') WITH CHECK (kind = 'screen.compile');

-- Privileges
--
-- Revisions, decisions and the content of a publication have no UPDATE.

GRANT SELECT, INSERT (organization_id, venue_id, version), UPDATE (version, updated_at)
  ON public.notices TO lumora_api;
GRANT SELECT,
  INSERT (organization_id, venue_id, notice_id, number, title, body, priority, starts_at,
          ends_at, author_id)
  ON public.notice_revisions TO lumora_api;
GRANT SELECT, INSERT (organization_id, version), UPDATE (version, updated_at)
  ON public.campaigns TO lumora_api;
GRANT SELECT,
  INSERT (organization_id, campaign_id, number, name, asset_id, position, starts_at, ends_at,
          author_id)
  ON public.campaign_revisions TO lumora_api;
GRANT SELECT, INSERT (organization_id, revision_id, decision, decided_by)
  ON public.campaign_decisions TO lumora_api;
GRANT SELECT,
  INSERT (organization_id, venue_id, notice_id, notice_revision_id, campaign_id,
          campaign_revision_id, screen_ids, group_id, group_version, starts_at, ends_at,
          published_by),
  UPDATE (ended_at, ended_by, end_reason)
  ON public.publications TO lumora_api;
GRANT SELECT ON public.publication_targets, public.manifest_assets TO lumora_api;
GRANT SELECT, INSERT (organization_id, actor_id, key, request_hash, response), DELETE
  ON public.idempotency_keys TO lumora_api;
GRANT INSERT (logo_asset_id), UPDATE (logo_asset_id) ON public.venues TO lumora_api;

GRANT SELECT (organization_id, id, time_zone, locale, hours, branding_name, logo_asset_id)
  ON public.venues TO lumora_worker;
GRANT SELECT (organization_id, venue_id, id, generation) ON public.screens TO lumora_worker;
GRANT SELECT (organization_id, venue_id, notice_id, id, title, body, priority)
  ON public.notice_revisions TO lumora_worker;
GRANT SELECT (organization_id, campaign_id, id, asset_id, position)
  ON public.campaign_revisions TO lumora_worker;
GRANT SELECT (organization_id, revision_id, decision) ON public.campaign_decisions TO lumora_worker;
GRANT SELECT (organization_id, venue_id, id, notice_id, notice_revision_id, campaign_id,
              campaign_revision_id, starts_at, ends_at, published_at, ended_at)
  ON public.publications TO lumora_worker;
GRANT SELECT, UPDATE (first_generation, removed_generation)
  ON public.publication_targets TO lumora_worker;
GRANT INSERT ON public.manifest_assets TO lumora_worker;

GRANT SELECT (organization_id, id, asset_id) ON public.campaign_revisions TO lumora_functions;
GRANT SELECT (organization_id, screen_id, binding_id, generation, asset_id, rights_expire_at)
  ON public.manifest_assets TO lumora_functions;
GRANT SELECT ON public.publications, public.campaign_decisions TO lumora_functions;
GRANT SELECT, INSERT (organization_id, venue_id, publication_id, screen_id)
  ON public.publication_targets TO lumora_functions;
GRANT INSERT (organization_id, kind, subject_id), UPDATE (run_at) ON public.jobs TO lumora_functions;

-- The new owner needs CREATE on the schema only while ownership changes.
GRANT CREATE ON SCHEMA app TO lumora_functions;
DO $$
DECLARE
  function_id regprocedure;
BEGIN
  FOREACH function_id IN ARRAY ARRAY[
    'app.compiled_screen_id()',
    'app.queue_compilation(uuid, uuid[])',
    'app.lock_publishing(uuid)',
    'app.apply_publication()',
    'app.apply_venue()',
    'app.apply_binding()',
    'app.check_playback()'
  ]::regprocedure[] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', function_id);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO lumora_functions', function_id);
    EXECUTE format('ALTER FUNCTION %s OWNER TO lumora_functions', function_id);
  END LOOP;
  FOREACH function_id IN ARRAY ARRAY[
    'app.apply_publication()', 'app.apply_venue()', 'app.apply_binding()', 'app.check_playback()'
  ]::regprocedure[] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO lumora_api', function_id);
  END LOOP;
END
$$;
GRANT EXECUTE ON FUNCTION app.lock_publishing(uuid) TO lumora_api;
GRANT EXECUTE ON FUNCTION app.compiled_screen_id(),
  app.reserve_generation(uuid, uuid),
  app.store_manifest(uuid, uuid, uuid, bigint, integer, text, bytea, timestamptz, timestamptz)
  TO lumora_worker;
-- contract: takes back only the grant above
REVOKE CREATE ON SCHEMA app FROM lumora_functions;
