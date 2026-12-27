-- Replaced functions keep their owner and privileges.

-- Takes the lock of every membership change first. A removal locks the
-- membership before its invitation, so without this lock both could wait for
-- each other.
CREATE OR REPLACE FUNCTION app.accept_invitation(p_token_hash bytea)
RETURNS TABLE (outcome text, accepted_organization_id uuid, accepted_membership_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_user_id uuid := app.user_id();
  v_organization_id uuid;
BEGIN
  IF app.context() IS DISTINCT FROM 'identity' OR v_user_id IS NULL THEN
    RAISE insufficient_privilege USING MESSAGE = 'A signed-in user is required';
  END IF;

  SELECT i.organization_id INTO v_organization_id
  FROM public.invitations i WHERE i.token_hash = p_token_hash;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'invalid'::text, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(
    hashtextextended('memberships ' || v_organization_id::text, 0));

  -- The invitation can be gone by now. The next statement sees that.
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

-- Refuses isolation levels that would check an old snapshot after the lock. Two
-- administrators could then remove each other.
CREATE OR REPLACE FUNCTION app.keep_administrator() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF current_setting('transaction_isolation') NOT IN ('read committed', 'read uncommitted') THEN
    RAISE feature_not_supported
      USING MESSAGE = 'Changes to administrators need the isolation level READ COMMITTED';
  END IF;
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

-- Lets the upload of events learn which ones it stored.
CREATE POLICY device_select ON public.playback_events FOR SELECT TO lumora_api
  USING (binding_id = (SELECT app.device_binding_id()));
