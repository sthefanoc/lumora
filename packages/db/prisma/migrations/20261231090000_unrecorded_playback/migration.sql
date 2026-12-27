-- AlterTable
ALTER TABLE "heartbeats" ADD COLUMN "playback_gaps" JSONB NOT NULL DEFAULT '[]';

-- DropIndex
DROP INDEX "reporting_gaps_organization_id_binding_id_reason_key";



-- The statements above are generated from prisma/schema. Everything below is
-- written by hand. docs/device-api.md describes the rules.

-- Prisma does not show partial indexes.
-- contract: replaces a wider unique index, and only the function below adds rows
CREATE UNIQUE INDEX reporting_gaps_reason_key
  ON public.reporting_gaps (organization_id, binding_id, reason)
  WHERE reason <> 'not_recorded';
-- contract: no row has this reason yet
CREATE UNIQUE INDEX reporting_gaps_not_recorded_key
  ON public.reporting_gaps (organization_id, binding_id, starts_at, ends_at)
  WHERE reason = 'not_recorded';

ALTER TABLE public.reporting_gaps DROP CONSTRAINT reporting_gaps_reason_check;
-- contract: accepts every value that the previous check accepted
ALTER TABLE public.reporting_gaps ADD CONSTRAINT reporting_gaps_reason_check
  CHECK (reason IN ('binding_revoked', 'events_lost', 'not_recorded', 'restore'));
-- contract: the default of the new column satisfies it
ALTER TABLE public.heartbeats ADD CONSTRAINT heartbeats_playback_gaps_check
  CHECK (jsonb_typeof(playback_gaps) = 'array');

GRANT INSERT (playback_gaps) ON public.heartbeats TO lumora_api;

-- Replaced functions keep their owner and privileges.
CREATE OR REPLACE FUNCTION app.apply_heartbeat() RETURNS trigger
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
    ON CONFLICT (organization_id, binding_id, reason) WHERE reason <> 'not_recorded' DO UPDATE
    SET starts_at = least(g.starts_at, excluded.starts_at),
        ends_at = greatest(g.ends_at, excluded.ends_at),
        lost_events = greatest(g.lost_events, excluded.lost_events);
  END IF;

  -- Each period stays separate, because the time between two of them is
  -- complete. The player repeats a period when the answer was lost.
  INSERT INTO public.reporting_gaps
    (organization_id, venue_id, screen_id, binding_id, reason, starts_at, ends_at)
  SELECT NEW.organization_id, NEW.venue_id, NEW.screen_id, NEW.binding_id, 'not_recorded',
    CASE WHEN r.starts_at BETWEEN b.confirmed_at AND NEW.received_at
      THEN r.starts_at ELSE b.confirmed_at END,
    CASE WHEN r.ends_at BETWEEN b.confirmed_at AND NEW.received_at
      THEN r.ends_at ELSE NEW.received_at END
  FROM public.bindings b
  CROSS JOIN LATERAL (
    SELECT (e.gap ->> 'from')::timestamptz(3) AS starts_at,
      (e.gap ->> 'to')::timestamptz(3) AS ends_at
    FROM jsonb_array_elements(NEW.playback_gaps) AS e (gap)) r
  WHERE b.organization_id = NEW.organization_id AND b.id = NEW.binding_id
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END
$$;
