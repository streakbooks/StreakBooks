-- Customer subscription history: show staff trial extensions and commercial offers.
--
-- QA (4 Dec 2026): Settings → Subscription → History showed only "Free trial started" after staff
-- extended the trial and prepared, and the customer declined, offers. Those actions were in the
-- platform audit log but never reached billing.subscription_events, which feeds the customer history.
--
-- Triggers (not function rewrites) record them, so no existing RPC changes:
--   billing.trial_extensions INSERT          → 'trial_extended'
--   billing.commercial_offers INSERT          → 'offer_received'
--   billing.commercial_offers status change   → 'offer_accepted' | 'offer_declined' | 'offer_withdrawn'
-- Only new rows are affected; nothing is backfilled.
--
-- Rollback:
--   DROP TRIGGER trial_extension_history ON billing.trial_extensions;
--   DROP TRIGGER commercial_offer_history ON billing.commercial_offers;
--   DROP FUNCTION billing.trial_extension_history(), billing.commercial_offer_history();
--   Rows already written stay (subscription_events is immutable), so keep the widened CHECK list.

ALTER TABLE billing.subscription_events DROP CONSTRAINT IF EXISTS subscription_events_event_type_check;
ALTER TABLE billing.subscription_events ADD CONSTRAINT subscription_events_event_type_check CHECK (event_type IN (
  'created', 'status_changed', 'plan_changed', 'updated', 'trial_started', 'trial_expired',
  'cancellation_scheduled', 'cancellation_reversed', 'cancelled', 'paused', 'resumed', 'downgrade_applied',
  'past_due_alert', 'activated', 'renewed', 'payment_failed', 'plan_change_requested',
  'trial_extended', 'offer_received', 'offer_accepted', 'offer_declined', 'offer_withdrawn'));

CREATE OR REPLACE FUNCTION billing.trial_extension_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO billing.subscription_events (company_id, billing_account_id, event_type, from_status, to_status,
    source, actor_user_id, effective_at, details)
  VALUES (NEW.company_id,
    (SELECT l.billing_account_id FROM billing.billing_account_companies l WHERE l.company_id = NEW.company_id),
    'trial_extended', 'trialing', 'trialing',
    CASE WHEN NEW.source = 'manual' THEN 'platform' ELSE 'system' END,
    NEW.created_by, NEW.new_ends_at,
    jsonb_build_object('previousEndsAt', NEW.previous_ends_at, 'newEndsAt', NEW.new_ends_at));
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION billing.commercial_offer_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  kind text;
  who uuid;
  from_actor text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    kind := 'offer_received'; who := NEW.created_by; from_actor := 'platform';
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    kind := CASE NEW.status WHEN 'accepted' THEN 'offer_accepted' WHEN 'rejected' THEN 'offer_declined'
                            WHEN 'withdrawn' THEN 'offer_withdrawn' END;
    who := CASE NEW.status WHEN 'withdrawn' THEN NEW.withdrawn_by ELSE NEW.decided_by END;
    from_actor := CASE NEW.status WHEN 'withdrawn' THEN 'platform' ELSE 'customer' END;
  END IF;
  IF kind IS NULL THEN RETURN NEW; END IF;  -- 'completed' is recorded by the plan change itself
  INSERT INTO billing.subscription_events (company_id, billing_account_id, event_type, from_plan, to_plan,
    source, actor_user_id, effective_at, details)
  VALUES (NEW.company_id,
    (SELECT l.billing_account_id FROM billing.billing_account_companies l WHERE l.company_id = NEW.company_id),
    kind, NEW.from_plan_code, NEW.plan_code, from_actor, who, now(),
    jsonb_build_object('offerId', NEW.id, 'expiresAt', NEW.expires_at));
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION billing.trial_extension_history(), billing.commercial_offer_history() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trial_extension_history ON billing.trial_extensions;
CREATE TRIGGER trial_extension_history AFTER INSERT ON billing.trial_extensions
  FOR EACH ROW EXECUTE FUNCTION billing.trial_extension_history();
DROP TRIGGER IF EXISTS commercial_offer_history ON billing.commercial_offers;
CREATE TRIGGER commercial_offer_history AFTER INSERT OR UPDATE OF status ON billing.commercial_offers
  FOR EACH ROW EXECUTE FUNCTION billing.commercial_offer_history();
