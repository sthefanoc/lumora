-- CreateTable
CREATE TABLE "audit_events" (
    "organization_id" UUID NOT NULL,
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),
    "actor_user_id" UUID,
    "actor_operator_id" UUID,
    "action" TEXT NOT NULL,
    "target_type" TEXT NOT NULL,
    "target_id" UUID NOT NULL,
    "details" JSONB NOT NULL DEFAULT '{}',
    "request_id" TEXT,

    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("organization_id","id")
);

-- CreateTable
CREATE TABLE "platform_audit_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),
    "operator_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "request_id" TEXT,

    CONSTRAINT "platform_audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "issuer" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "console_language" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organizations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memberships" (
    "organization_id" UUID NOT NULL,
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID,
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "invited_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),

    CONSTRAINT "memberships_pkey" PRIMARY KEY ("organization_id","id")
);

-- CreateTable
CREATE TABLE "membership_venues" (
    "organization_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "venue_id" UUID NOT NULL,

    CONSTRAINT "membership_venues_pkey" PRIMARY KEY ("organization_id","membership_id","venue_id")
);

-- CreateTable
CREATE TABLE "invitations" (
    "organization_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "token_hash" BYTEA NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL DEFAULT (now() + '7 days'::interval),

    CONSTRAINT "invitations_pkey" PRIMARY KEY ("organization_id","membership_id")
);

-- CreateTable
CREATE TABLE "platform_operators" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "issuer" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),
    "removed_at" TIMESTAMPTZ(3),

    CONSTRAINT "platform_operators_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "access_grants" (
    "organization_id" UUID NOT NULL,
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "operator_id" UUID NOT NULL,
    "granted_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "ended_at" TIMESTAMPTZ(3),

    CONSTRAINT "access_grants_pkey" PRIMARY KEY ("organization_id","id")
);

-- CreateTable
CREATE TABLE "venues" (
    "organization_id" UUID NOT NULL,
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "time_zone" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "hours" JSONB NOT NULL,
    "branding_name" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),

    CONSTRAINT "venues_pkey" PRIMARY KEY ("organization_id","id")
);

-- CreateTable
CREATE TABLE "screens" (
    "organization_id" UUID NOT NULL,
    "venue_id" UUID NOT NULL,
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "placement" TEXT NOT NULL,
    "orientation" TEXT NOT NULL,
    "last_contact_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),

    CONSTRAINT "screens_pkey" PRIMARY KEY ("organization_id","id")
);

-- CreateTable
CREATE TABLE "screen_groups" (
    "organization_id" UUID NOT NULL,
    "venue_id" UUID NOT NULL,
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT statement_timestamp(),

    CONSTRAINT "screen_groups_pkey" PRIMARY KEY ("organization_id","id")
);

-- CreateTable
CREATE TABLE "screen_group_members" (
    "organization_id" UUID NOT NULL,
    "venue_id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "screen_id" UUID NOT NULL,

    CONSTRAINT "screen_group_members_pkey" PRIMARY KEY ("organization_id","group_id","screen_id")
);

-- CreateIndex
CREATE INDEX "audit_events_organization_id_occurred_at_id_idx" ON "audit_events"("organization_id", "occurred_at", "id");

-- CreateIndex
CREATE UNIQUE INDEX "users_issuer_subject_key" ON "users"("issuer", "subject");

-- CreateIndex
CREATE INDEX "memberships_user_id_idx" ON "memberships"("user_id");

-- CreateIndex
CREATE INDEX "memberships_organization_id_invited_by_idx" ON "memberships"("organization_id", "invited_by");

-- CreateIndex
CREATE UNIQUE INDEX "memberships_organization_id_user_id_key" ON "memberships"("organization_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "invitations_token_hash_key" ON "invitations"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "platform_operators_issuer_subject_key" ON "platform_operators"("issuer", "subject");

-- CreateIndex
CREATE INDEX "access_grants_operator_id_idx" ON "access_grants"("operator_id");

-- CreateIndex
CREATE UNIQUE INDEX "screens_organization_id_venue_id_id_key" ON "screens"("organization_id", "venue_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "screen_groups_organization_id_venue_id_id_key" ON "screen_groups"("organization_id", "venue_id", "id");

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_organization_id_invited_by_fkey" FOREIGN KEY ("organization_id", "invited_by") REFERENCES "memberships"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "membership_venues" ADD CONSTRAINT "membership_venues_organization_id_membership_id_fkey" FOREIGN KEY ("organization_id", "membership_id") REFERENCES "memberships"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "membership_venues" ADD CONSTRAINT "membership_venues_organization_id_venue_id_fkey" FOREIGN KEY ("organization_id", "venue_id") REFERENCES "venues"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_organization_id_membership_id_fkey" FOREIGN KEY ("organization_id", "membership_id") REFERENCES "memberships"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "access_grants" ADD CONSTRAINT "access_grants_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "access_grants" ADD CONSTRAINT "access_grants_operator_id_fkey" FOREIGN KEY ("operator_id") REFERENCES "platform_operators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "access_grants" ADD CONSTRAINT "access_grants_granted_by_fkey" FOREIGN KEY ("granted_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "venues" ADD CONSTRAINT "venues_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "screens" ADD CONSTRAINT "screens_organization_id_venue_id_fkey" FOREIGN KEY ("organization_id", "venue_id") REFERENCES "venues"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "screen_groups" ADD CONSTRAINT "screen_groups_organization_id_venue_id_fkey" FOREIGN KEY ("organization_id", "venue_id") REFERENCES "venues"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "screen_group_members" ADD CONSTRAINT "screen_group_members_organization_id_venue_id_group_id_fkey" FOREIGN KEY ("organization_id", "venue_id", "group_id") REFERENCES "screen_groups"("organization_id", "venue_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "screen_group_members" ADD CONSTRAINT "screen_group_members_organization_id_venue_id_screen_id_fkey" FOREIGN KEY ("organization_id", "venue_id", "screen_id") REFERENCES "screens"("organization_id", "venue_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;


-- The statements above are generated from prisma/schema. Everything below is
-- written by hand. Decision 0007 describes the access model.

-- Roles are shared by all databases of a cluster and cannot sign in. A
-- deployment creates its own login role as a member of lumora_api.
DO $$
DECLARE
  role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['lumora_api', 'lumora_functions'] LOOP
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN', role_name);
    END IF;
  END LOOP;
  -- Needed to give the functions below to their owner.
  IF NOT pg_has_role(current_user, 'lumora_functions', 'SET') THEN
    GRANT lumora_functions TO CURRENT_USER;
  END IF;
END
$$;

-- Value checks

ALTER TABLE public.users
  ADD CONSTRAINT users_issuer_check CHECK (issuer <> ''),
  ADD CONSTRAINT users_subject_check CHECK (subject <> ''),
  ADD CONSTRAINT users_console_language_check CHECK (console_language IN ('pt-BR', 'en', 'es', 'fr'));
ALTER TABLE public.platform_operators
  ADD CONSTRAINT platform_operators_issuer_check CHECK (issuer <> ''),
  ADD CONSTRAINT platform_operators_subject_check CHECK (subject <> '');
ALTER TABLE public.organizations
  ADD CONSTRAINT organizations_name_check CHECK (char_length(name) BETWEEN 1 AND 100);
ALTER TABLE public.memberships
  ADD CONSTRAINT memberships_name_check CHECK (char_length(name) BETWEEN 1 AND 100),
  ADD CONSTRAINT memberships_role_check CHECK (role IN ('administrator', 'editor')),
  -- Removing the inviter removes open invitations, but never accepted members.
  ADD CONSTRAINT memberships_invited_by_check CHECK (user_id IS NULL OR invited_by IS NULL);
ALTER TABLE public.invitations
  ADD CONSTRAINT invitations_token_hash_check CHECK (octet_length(token_hash) = 32);
ALTER TABLE public.access_grants
  ADD CONSTRAINT access_grants_expires_at_check
    CHECK (expires_at > created_at AND expires_at <= created_at + interval '24 hours');
ALTER TABLE public.venues
  ADD CONSTRAINT venues_name_check CHECK (char_length(name) BETWEEN 1 AND 60),
  ADD CONSTRAINT venues_branding_name_check CHECK (char_length(branding_name) BETWEEN 1 AND 60),
  ADD CONSTRAINT venues_locale_check CHECK (locale IN ('pt-BR', 'en', 'es', 'fr'));
ALTER TABLE public.screens
  ADD CONSTRAINT screens_placement_check CHECK (char_length(placement) BETWEEN 1 AND 60),
  ADD CONSTRAINT screens_orientation_check CHECK (orientation IN ('portrait', 'landscape'));
ALTER TABLE public.screen_groups
  ADD CONSTRAINT screen_groups_name_check CHECK (char_length(name) BETWEEN 1 AND 60);
ALTER TABLE public.audit_events
  ADD CONSTRAINT audit_events_actor_check CHECK (num_nonnulls(actor_user_id, actor_operator_id) = 1);

-- Context helpers
--
-- Every transaction sets lumora.context, and with it the verified issuer and
-- subject. These helpers check the rest against the database on every
-- statement, so a forged organization ID or a revoked membership gives no
-- access. They return facts about the current context only.

CREATE SCHEMA app;

CREATE FUNCTION app.context() RETURNS text
LANGUAGE sql STABLE
RETURN nullif(current_setting('lumora.context', true), '');

CREATE FUNCTION app.requested_organization_id() RETURNS uuid
LANGUAGE sql STABLE
RETURN nullif(current_setting('lumora.organization_id', true), '')::uuid;

-- The signed-in user, if a user record exists.
CREATE FUNCTION app.user_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT u.id FROM public.users u
  WHERE u.issuer = current_setting('lumora.issuer', true)
    AND u.subject = current_setting('lumora.subject', true);
END;

-- The signed-in person as a platform operator, if they are one.
CREATE FUNCTION app.operator_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT o.id FROM public.platform_operators o
  WHERE o.issuer = current_setting('lumora.issuer', true)
    AND o.subject = current_setting('lumora.subject', true)
    AND o.removed_at IS NULL;
END;

-- 'administrator', 'editor' or 'operator' in the requested organization, or
-- null without access.
CREATE FUNCTION app.access() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT CASE app.context()
    WHEN 'member' THEN (
      SELECT m.role FROM public.memberships m
      WHERE m.organization_id = app.requested_organization_id()
        AND m.user_id = app.user_id())
    WHEN 'grant' THEN (
      SELECT 'operator' FROM public.access_grants g
      WHERE g.organization_id = app.requested_organization_id()
        AND g.operator_id = app.operator_id()
        AND g.ended_at IS NULL
        AND g.expires_at > statement_timestamp()
        -- A grant does not outlast the rights of the person who gave it.
        AND EXISTS (
          SELECT FROM public.memberships m
          WHERE m.organization_id = g.organization_id
            AND m.user_id = g.granted_by
            AND m.role = 'administrator')
      LIMIT 1)
  END;
END;

-- The requested organization once access to it is confirmed, otherwise null.
CREATE FUNCTION app.organization_id() RETURNS uuid
LANGUAGE sql STABLE
RETURN CASE WHEN app.access() IS NOT NULL THEN app.requested_organization_id() END;

CREATE FUNCTION app.is_administrator() RETURNS boolean
LANGUAGE sql STABLE
RETURN coalesce(app.access() = 'administrator', false);

CREATE FUNCTION app.reads_all_venues() RETURNS boolean
LANGUAGE sql STABLE
RETURN coalesce(app.access() IN ('administrator', 'operator'), false);

-- The caller's membership of the requested organization.
CREATE FUNCTION app.membership_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT m.id FROM public.memberships m
  WHERE app.context() = 'member'
    AND m.organization_id = app.requested_organization_id()
    AND m.user_id = app.user_id();
END;

-- Venues of the requested organization assigned to the calling editor.
CREATE FUNCTION app.assigned_venue_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT coalesce(array_agg(v.venue_id), '{}')
  FROM public.memberships m
  JOIN public.membership_venues v
    ON v.organization_id = m.organization_id AND v.membership_id = m.id
  WHERE app.context() = 'member'
    AND m.organization_id = app.requested_organization_id()
    AND m.user_id = app.user_id();
END;

-- An organization that has an active administrator always keeps one. The lock
-- lets the second of two concurrent changes see the result of the first.
CREATE FUNCTION app.keep_administrator() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(
    hashtextextended('memberships ' || OLD.organization_id::text, 0));
  IF NOT EXISTS (
    SELECT FROM public.memberships m
    WHERE m.organization_id = OLD.organization_id
      AND m.role = 'administrator' AND m.user_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'LU001', MESSAGE = 'last administrator';
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER keep_administrator_on_delete AFTER DELETE ON public.memberships
  FOR EACH ROW WHEN (OLD.role = 'administrator' AND OLD.user_id IS NOT NULL)
  EXECUTE FUNCTION app.keep_administrator();
CREATE TRIGGER keep_administrator_on_update AFTER UPDATE ON public.memberships
  FOR EACH ROW WHEN (OLD.role = 'administrator' AND OLD.user_id IS NOT NULL
    AND (NEW.role <> 'administrator' OR NEW.user_id IS NULL))
  EXECUTE FUNCTION app.keep_administrator();

-- Restricted functions of decision 0007

-- Consumes one invitation and connects its membership to the caller. It is
-- valid only while its inviter is an administrator. The operator, who invites
-- the first administrator, is no member and leaves invited_by empty.
CREATE FUNCTION app.accept_invitation(p_token_hash bytea)
RETURNS TABLE (outcome text, accepted_organization_id uuid, accepted_membership_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_user_id uuid := app.user_id();
BEGIN
  IF app.context() IS DISTINCT FROM 'identity' OR v_user_id IS NULL THEN
    RAISE insufficient_privilege USING MESSAGE = 'A signed-in user is required';
  END IF;

  BEGIN
    DELETE FROM public.invitations i
    USING public.memberships m
    WHERE i.token_hash = p_token_hash AND i.expires_at > statement_timestamp()
      AND m.organization_id = i.organization_id AND m.id = i.membership_id
      AND (m.invited_by IS NULL OR EXISTS (
        SELECT FROM public.memberships inviter
        WHERE inviter.organization_id = m.organization_id
          AND inviter.id = m.invited_by
          AND inviter.role = 'administrator'
          AND inviter.user_id IS NOT NULL))
    RETURNING i.organization_id, i.membership_id
    INTO accepted_organization_id, accepted_membership_id;

    UPDATE public.memberships m SET user_id = v_user_id, invited_by = NULL
    WHERE m.organization_id = accepted_organization_id
      AND m.id = accepted_membership_id
      AND m.user_id IS NULL;

    IF NOT FOUND THEN
      RETURN QUERY SELECT 'invalid'::text, NULL::uuid, NULL::uuid;
      RETURN;
    END IF;
  EXCEPTION WHEN unique_violation THEN
    -- The rollback of this block keeps the invitation.
    RETURN QUERY SELECT 'already_member'::text, NULL::uuid, NULL::uuid;
    RETURN;
  END;

  INSERT INTO public.audit_events
    (organization_id, actor_user_id, action, target_type, target_id, request_id)
  VALUES
    (accepted_organization_id, v_user_id, 'invitation.accepted', 'membership',
     accepted_membership_id, nullif(current_setting('lumora.request_id', true), ''));

  outcome := 'accepted';
  RETURN NEXT;
END
$$;

-- Creates an organization and the invitation of its first administrator.
CREATE FUNCTION app.create_organization(
  p_name text, p_administrator_name text, p_token_hash bytea)
RETURNS TABLE (
  organization_id uuid, created_at timestamptz,
  membership_id uuid, invitation_expires_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_operator_id uuid := app.operator_id();
  v_organization_id uuid := gen_random_uuid();
  v_membership_id uuid := gen_random_uuid();
BEGIN
  IF app.context() IS DISTINCT FROM 'identity' OR v_operator_id IS NULL THEN
    RAISE insufficient_privilege USING MESSAGE = 'A platform operator is required';
  END IF;

  INSERT INTO public.organizations (id, name) VALUES (v_organization_id, p_name);
  INSERT INTO public.memberships (organization_id, id, name, role)
  VALUES (v_organization_id, v_membership_id, p_administrator_name, 'administrator');
  INSERT INTO public.invitations (organization_id, membership_id, token_hash)
  VALUES (v_organization_id, v_membership_id, p_token_hash);
  INSERT INTO public.audit_events
    (organization_id, actor_operator_id, action, target_type, target_id, request_id)
  VALUES
    (v_organization_id, v_operator_id, 'organization.created', 'organization',
     v_organization_id, nullif(current_setting('lumora.request_id', true), ''));

  RETURN QUERY
  SELECT o.id, o.created_at, i.membership_id, i.expires_at
  FROM public.organizations o
  JOIN public.invitations i ON i.organization_id = o.id
  WHERE o.id = v_organization_id;
END
$$;

-- Replaces the expired invitation of the first administrator. It cannot reach an
-- organization that has a member, because a member can invite others.
CREATE FUNCTION app.reissue_first_invitation(p_organization_id uuid, p_token_hash bytea)
RETURNS TABLE (outcome text, membership_id uuid, invitation_expires_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_operator_id uuid := app.operator_id();
  v_membership_id uuid;
  v_expires_at timestamptz;
BEGIN
  IF app.context() IS DISTINCT FROM 'identity' OR v_operator_id IS NULL THEN
    RAISE insufficient_privilege USING MESSAGE = 'A platform operator is required';
  END IF;

  IF NOT EXISTS (SELECT FROM public.organizations o WHERE o.id = p_organization_id) THEN
    RETURN QUERY SELECT 'unknown'::text, NULL::uuid, NULL::timestamptz;
    RETURN;
  END IF;
  IF EXISTS (
    SELECT FROM public.memberships m
    WHERE m.organization_id = p_organization_id AND m.user_id IS NOT NULL
  ) THEN
    RETURN QUERY SELECT 'has_member'::text, NULL::uuid, NULL::timestamptz;
    RETURN;
  END IF;

  UPDATE public.invitations i
  SET token_hash = p_token_hash, expires_at = statement_timestamp() + interval '7 days'
  WHERE i.organization_id = p_organization_id AND i.expires_at <= statement_timestamp()
  RETURNING i.membership_id, i.expires_at INTO v_membership_id, v_expires_at;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_expired'::text, NULL::uuid, NULL::timestamptz;
    RETURN;
  END IF;

  INSERT INTO public.audit_events
    (organization_id, actor_operator_id, action, target_type, target_id, request_id)
  VALUES
    (p_organization_id, v_operator_id, 'invitation.reissued', 'membership',
     v_membership_id, nullif(current_setting('lumora.request_id', true), ''));
  RETURN QUERY SELECT 'reissued'::text, v_membership_id, v_expires_at;
END
$$;

-- Returns IDs, names and dates, oldest first, after an optional position.
CREATE FUNCTION app.list_organizations(
  p_after_created_at timestamptz, p_after_id uuid, p_limit integer)
RETURNS TABLE (id uuid, name text, created_at timestamptz)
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
  VALUES (v_operator_id, 'organizations.listed',
          nullif(current_setting('lumora.request_id', true), ''));

  RETURN QUERY
  SELECT o.id, o.name, o.created_at
  FROM public.organizations o
  WHERE p_after_id IS NULL OR (o.created_at, o.id) > (p_after_created_at, p_after_id)
  ORDER BY o.created_at, o.id
  LIMIT least(p_limit, 101);
END
$$;

-- Row policies
--
-- FORCE applies them to the table owner as well. Without a matching policy
-- nothing is visible.

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'users', 'organizations', 'memberships', 'membership_venues', 'invitations',
    'platform_operators', 'access_grants', 'venues', 'screens', 'screen_groups',
    'screen_group_members', 'audit_events', 'platform_audit_events'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', table_name);
  END LOOP;
END
$$;

-- Identity context: the caller's own records.

CREATE POLICY identity_select ON public.users FOR SELECT TO lumora_api
  USING (app.context() = 'identity' AND id = (SELECT app.user_id()));
CREATE POLICY identity_insert ON public.users FOR INSERT TO lumora_api
  WITH CHECK (app.context() = 'identity'
    AND issuer = current_setting('lumora.issuer', true)
    AND subject = current_setting('lumora.subject', true));
CREATE POLICY identity_update ON public.users FOR UPDATE TO lumora_api
  USING (app.context() = 'identity' AND id = (SELECT app.user_id()));
CREATE POLICY identity_select ON public.memberships FOR SELECT TO lumora_api
  USING (app.context() = 'identity' AND user_id = (SELECT app.user_id()));
CREATE POLICY identity_select ON public.membership_venues FOR SELECT TO lumora_api
  USING (app.context() = 'identity' AND EXISTS (
    SELECT FROM public.memberships m
    WHERE m.organization_id = membership_venues.organization_id
      AND m.id = membership_venues.membership_id));
CREATE POLICY identity_select ON public.organizations FOR SELECT TO lumora_api
  USING (app.context() = 'identity' AND EXISTS (
    SELECT FROM public.memberships m WHERE m.organization_id = organizations.id));
CREATE POLICY identity_select ON public.platform_operators FOR SELECT TO lumora_api
  USING (app.context() = 'identity' AND id = (SELECT app.operator_id()));
CREATE POLICY identity_select ON public.access_grants FOR SELECT TO lumora_api
  USING (app.context() = 'identity' AND operator_id = (SELECT app.operator_id()));

-- Member and operator grant contexts: reading.

CREATE POLICY tenant_select ON public.organizations FOR SELECT TO lumora_api
  USING (id = (SELECT app.organization_id()));
CREATE POLICY tenant_select ON public.memberships FOR SELECT TO lumora_api
  USING (organization_id = (SELECT app.organization_id())
    AND (SELECT app.reads_all_venues()));
CREATE POLICY tenant_select ON public.membership_venues FOR SELECT TO lumora_api
  USING (organization_id = (SELECT app.organization_id())
    AND (SELECT app.reads_all_venues()));
CREATE POLICY tenant_select ON public.invitations FOR SELECT TO lumora_api
  USING (organization_id = (SELECT app.organization_id())
    AND (SELECT app.reads_all_venues()));
CREATE POLICY tenant_select ON public.access_grants FOR SELECT TO lumora_api
  USING (organization_id = (SELECT app.organization_id())
    AND (SELECT app.reads_all_venues()));
CREATE POLICY tenant_select ON public.audit_events FOR SELECT TO lumora_api
  USING (organization_id = (SELECT app.organization_id())
    AND (SELECT app.reads_all_venues()));
CREATE POLICY tenant_select ON public.venues FOR SELECT TO lumora_api
  USING (organization_id = (SELECT app.organization_id())
    AND ((SELECT app.reads_all_venues())
      OR id = ANY ((SELECT app.assigned_venue_ids())::uuid[])));
CREATE POLICY tenant_select ON public.screens FOR SELECT TO lumora_api
  USING (organization_id = (SELECT app.organization_id())
    AND ((SELECT app.reads_all_venues())
      OR venue_id = ANY ((SELECT app.assigned_venue_ids())::uuid[])));
CREATE POLICY tenant_select ON public.screen_groups FOR SELECT TO lumora_api
  USING (organization_id = (SELECT app.organization_id())
    AND ((SELECT app.reads_all_venues())
      OR venue_id = ANY ((SELECT app.assigned_venue_ids())::uuid[])));
CREATE POLICY tenant_select ON public.screen_group_members FOR SELECT TO lumora_api
  USING (organization_id = (SELECT app.organization_id())
    AND ((SELECT app.reads_all_venues())
      OR venue_id = ANY ((SELECT app.assigned_venue_ids())::uuid[])));

-- Member context: administrators write.

DO $$
DECLARE
  rule record;
  condition constant text :=
    '(organization_id = (SELECT app.organization_id()) AND (SELECT app.is_administrator()))';
BEGIN
  FOR rule IN
    SELECT * FROM (VALUES
      ('memberships', ARRAY['UPDATE', 'DELETE']),
      ('membership_venues', ARRAY['INSERT', 'DELETE']),
      ('invitations', ARRAY['INSERT']),
      ('access_grants', ARRAY['UPDATE']),
      ('venues', ARRAY['INSERT', 'UPDATE']),
      ('screens', ARRAY['INSERT', 'UPDATE']),
      ('screen_groups', ARRAY['INSERT', 'UPDATE', 'DELETE']),
      ('screen_group_members', ARRAY['INSERT', 'DELETE'])
    ) AS rules (table_name, commands)
  LOOP
    FOR i IN 1 .. array_length(rule.commands, 1) LOOP
      EXECUTE format(
        'CREATE POLICY administrator_%s ON public.%I FOR %s TO lumora_api %s %s',
        lower(rule.commands[i]), rule.table_name, rule.commands[i],
        CASE rule.commands[i] WHEN 'INSERT' THEN 'WITH CHECK' ELSE 'USING' END,
        condition);
    END LOOP;
  END LOOP;
END
$$;
-- Only accepting an invitation can connect a user.
CREATE POLICY administrator_insert ON public.memberships FOR INSERT TO lumora_api
  WITH CHECK (organization_id = (SELECT app.organization_id())
    AND (SELECT app.is_administrator())
    AND user_id IS NULL
    AND invited_by = (SELECT app.membership_id()));
CREATE POLICY administrator_insert ON public.access_grants FOR INSERT TO lumora_api
  WITH CHECK (organization_id = (SELECT app.organization_id())
    AND (SELECT app.is_administrator())
    AND granted_by = (SELECT app.user_id()));

-- The recorded actor is always the caller. An operator can record only the use
-- of a grant.
CREATE POLICY actor_insert ON public.audit_events FOR INSERT TO lumora_api
  WITH CHECK (organization_id = (SELECT app.organization_id())
    AND CASE app.context()
      WHEN 'member' THEN actor_user_id = (SELECT app.user_id())
      WHEN 'grant' THEN actor_operator_id = (SELECT app.operator_id())
        AND action = 'access_grant.used'
      ELSE false
    END);

-- The owner of the functions gets only what they need.

CREATE POLICY functions_select ON public.users FOR SELECT TO lumora_functions USING (true);
CREATE POLICY functions_select ON public.platform_operators FOR SELECT TO lumora_functions USING (true);
CREATE POLICY functions_select ON public.access_grants FOR SELECT TO lumora_functions USING (true);
CREATE POLICY functions_select ON public.memberships FOR SELECT TO lumora_functions USING (true);
CREATE POLICY functions_select ON public.membership_venues FOR SELECT TO lumora_functions USING (true);
CREATE POLICY functions_select ON public.organizations FOR SELECT TO lumora_functions USING (true);
CREATE POLICY functions_select ON public.invitations FOR SELECT TO lumora_functions USING (true);
CREATE POLICY functions_insert ON public.organizations FOR INSERT TO lumora_functions WITH CHECK (true);
CREATE POLICY functions_insert ON public.memberships FOR INSERT TO lumora_functions
  WITH CHECK (role = 'administrator' AND user_id IS NULL AND invited_by IS NULL);
CREATE POLICY functions_update ON public.memberships FOR UPDATE TO lumora_functions
  USING (user_id IS NULL) WITH CHECK (user_id = app.user_id());
CREATE POLICY functions_insert ON public.invitations FOR INSERT TO lumora_functions WITH CHECK (true);
CREATE POLICY functions_update ON public.invitations FOR UPDATE TO lumora_functions
  USING (expires_at <= statement_timestamp())
  WITH CHECK (expires_at > statement_timestamp());
CREATE POLICY functions_delete ON public.invitations FOR DELETE TO lumora_functions USING (true);
CREATE POLICY functions_insert ON public.audit_events FOR INSERT TO lumora_functions
  WITH CHECK (action IN ('organization.created', 'invitation.accepted', 'invitation.reissued'));
CREATE POLICY functions_insert ON public.platform_audit_events FOR INSERT TO lumora_functions
  WITH CHECK (operator_id = app.operator_id());

-- The schema owner manages operators through the deployment command.

CREATE POLICY deployment_all ON public.platform_operators TO CURRENT_USER USING (true);
CREATE POLICY deployment_select ON public.access_grants FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY deployment_update ON public.access_grants FOR UPDATE TO CURRENT_USER
  USING (true) WITH CHECK (ended_at IS NOT NULL);
CREATE POLICY deployment_select ON public.platform_audit_events FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY deployment_insert ON public.platform_audit_events FOR INSERT TO CURRENT_USER
  WITH CHECK (action IN ('operator.added', 'operator.removed'));

-- Privileges
--
-- Grants name columns where a policy cannot limit a write. IDs, timestamps and
-- the hash of an invitation stay out of reach.

GRANT USAGE ON SCHEMA public, app TO lumora_api, lumora_functions;

GRANT SELECT, INSERT (issuer, subject, console_language), UPDATE (console_language)
  ON public.users TO lumora_api;
GRANT SELECT ON public.organizations, public.platform_operators TO lumora_api;
GRANT SELECT, INSERT (organization_id, name, role, invited_by), UPDATE (name, role), DELETE
  ON public.memberships TO lumora_api;
GRANT SELECT, INSERT, DELETE ON public.membership_venues TO lumora_api;
GRANT SELECT (organization_id, membership_id, expires_at),
  INSERT (organization_id, membership_id, token_hash)
  ON public.invitations TO lumora_api;
GRANT SELECT, INSERT (organization_id, operator_id, granted_by, expires_at), UPDATE (ended_at)
  ON public.access_grants TO lumora_api;
GRANT SELECT,
  INSERT (organization_id, name, time_zone, locale, hours, branding_name, version),
  UPDATE (name, time_zone, locale, hours, branding_name, version, updated_at)
  ON public.venues TO lumora_api;
GRANT SELECT, INSERT (organization_id, venue_id, placement, orientation, version),
  UPDATE (placement, orientation, version, updated_at)
  ON public.screens TO lumora_api;
GRANT SELECT, INSERT (organization_id, venue_id, name, version), UPDATE (name, version, updated_at), DELETE
  ON public.screen_groups TO lumora_api;
GRANT SELECT, INSERT, DELETE ON public.screen_group_members TO lumora_api;
GRANT SELECT,
  INSERT (organization_id, actor_user_id, actor_operator_id, action, target_type,
          target_id, details, request_id)
  ON public.audit_events TO lumora_api;

GRANT SELECT ON public.users, public.platform_operators, public.access_grants,
  public.membership_venues TO lumora_functions;
GRANT SELECT, INSERT ON public.organizations TO lumora_functions;
GRANT SELECT, INSERT, UPDATE (user_id, invited_by) ON public.memberships TO lumora_functions;
GRANT SELECT, INSERT, UPDATE (token_hash, expires_at), DELETE ON public.invitations TO lumora_functions;
GRANT INSERT ON public.audit_events, public.platform_audit_events TO lumora_functions;

-- The new owner needs CREATE on the schema only while ownership changes.
GRANT CREATE ON SCHEMA app TO lumora_functions;
DO $$
DECLARE
  function_id regprocedure;
BEGIN
  FOR function_id IN
    SELECT oid FROM pg_proc WHERE pronamespace = 'app'::regnamespace
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', function_id);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO lumora_api, lumora_functions', function_id);
    IF (SELECT prosecdef FROM pg_proc WHERE oid = function_id) THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO lumora_functions', function_id);
    END IF;
  END LOOP;
END
$$;
REVOKE CREATE ON SCHEMA app FROM lumora_functions;
