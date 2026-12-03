-- Synthetic fixture for 20261130120000_revoke_internal_definer_execute.sql.
-- Recreates the hosted signatures (verified 2026-11-30) with stub bodies and Supabase's default
-- grants (PUBLIC plus explicit anon/authenticated/service_role), so the migration's REVOKE and
-- GRANT statements are exercised against the exact identities they target.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE TABLE public.audit_sink (id bigserial PRIMARY KEY, company_id uuid, action text);
CREATE FUNCTION public.billing_migration_by_checkout(_checkout_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$ BEGIN RETURN NULL; END $$;
CREATE FUNCTION public.billing_migration_by_new_subscription(_subscription_id text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$ BEGIN RETURN NULL; END $$;
CREATE FUNCTION public.billing_migration_by_old_subscription(_subscription_id text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$ BEGIN RETURN NULL; END $$;
CREATE FUNCTION public.billing_migration_due(_limit integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$ BEGIN RETURN NULL; END $$;
CREATE FUNCTION public.billing_migration_get(_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$ BEGIN RETURN NULL; END $$;
CREATE FUNCTION public.billing_migration_insert(_company_id uuid, _actor uuid, _mandate_kind text, _old_sub_id text, _from_plan text, _to_plan text, _from_interval text, _to_interval text, _currency text, _from_amount integer, _to_amount integer, _prorated integer, _upfront integer, _upfront_enabled boolean, _plan_price_id uuid, _idempotency_key text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$ BEGIN RETURN NULL; END $$;
CREATE FUNCTION public.billing_migration_open_for_company(_company_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$ BEGIN RETURN NULL; END $$;
CREATE FUNCTION public.billing_migration_transition(_id uuid, _from_statuses text[], _to_status text, _patch jsonb DEFAULT '{}'::jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$ BEGIN RETURN NULL; END $$;
CREATE FUNCTION public.billing_company_for_provider_subscription(_provider text, _subscription_id text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT NULL::uuid $$;
CREATE FUNCTION public.messaging_write_audit(_company_id uuid, _action text, _entity_type text, _entity_id text, _detail jsonb DEFAULT '{}'::jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'public' AS $$ BEGIN INSERT INTO public.audit_sink (company_id, action) VALUES (_company_id, _action); END $$;
CREATE FUNCTION public.messaging_next_seq(_conversation_id uuid) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'public' AS $$ BEGIN RETURN 1; END $$;
CREATE FUNCTION public.next_journal_number(_company_id uuid) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'public' AS $$ BEGIN RETURN 1; END $$;
CREATE FUNCTION public.payroll_seed_default_components(_company_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'public' AS $$ BEGIN RETURN; END $$;

-- Live functions covered by 20261203130000_security_definer_execute_hardening.sql.
CREATE FUNCTION public.document_internal_notes_before_insert() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'public' AS $$ BEGIN RETURN NEW; END $$;
CREATE FUNCTION public.list_company_app_install_requests(_company_id uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = 'public' AS $$ SELECT '[]'::jsonb $$;
CREATE FUNCTION public.realestate_internal_status_allowed(_from text, _to text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT (_from, _to) IN (('planned', 'available')) $$;

-- Stand-in for an existing definer caller such as messaging_send_message (owned by postgres).
CREATE FUNCTION public.fixture_definer_caller(_company_id uuid) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'public' AS $$
BEGIN
  PERFORM public.messaging_write_audit(_company_id, 'message.sent', 'message', 'm1');
  PERFORM public.payroll_seed_default_components(_company_id);
  RETURN public.messaging_next_seq(_company_id) + public.next_journal_number(_company_id);
END $$;

-- Supabase's default privileges grant EXECUTE on new public functions to these roles.
DO $$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.prokind = 'f' LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', f);
  END LOOP;
END $$;
