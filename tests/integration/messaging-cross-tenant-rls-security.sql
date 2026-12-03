-- Messaging cross-tenant isolation smoke script (manual / CI postgres harness).
-- Does not weaken RLS. Expect denials for foreign company reads.
-- Requires two seeded companies with distinct members.

-- Example assertions (adapt IDs in harness):
-- 1) User A in company 1 cannot SELECT messaging_messages for company 2 conversation.
-- 2) Removed member cannot SELECT after status=removed.
-- 3) messaging_send_message with forged company_id fails.
-- 4) Portal customer conversation invisible to another portal contact.

DO $$
DECLARE
  _record_discussion_definition TEXT;
  _record_discussion_oid OID;
  _portal_thread_oid OID;
BEGIN
  RAISE NOTICE 'messaging-cross-tenant-rls-security: structural checks';

  IF to_regclass('public.messaging_conversations') IS NULL THEN
    RAISE EXCEPTION 'messaging_conversations missing — apply messaging migrations first';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'messaging_messages'
  ) THEN
    RAISE EXCEPTION 'messaging_messages RLS policies missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc WHERE proname = 'messaging_send_message'
  ) THEN
    RAISE EXCEPTION 'messaging_send_message RPC missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc WHERE proname = 'messaging_add_internal_members'
  ) THEN
    RAISE EXCEPTION 'messaging_add_internal_members RPC missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc WHERE proname = 'messaging_set_collaboration_flags'
  ) THEN
    RAISE EXCEPTION 'messaging_set_collaboration_flags RPC missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc WHERE proname = 'messaging_mark_unread'
  ) THEN
    RAISE EXCEPTION 'messaging_mark_unread RPC missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc WHERE proname = 'messaging_block_user'
  ) THEN
    RAISE EXCEPTION 'messaging_block_user RPC missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc WHERE proname = 'messaging_set_retention_days'
  ) THEN
    RAISE EXCEPTION 'messaging_set_retention_days RPC missing';
  END IF;

  SELECT p.oid, pg_get_functiondef(p.oid)
  INTO _record_discussion_oid, _record_discussion_definition
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'messaging_open_record_discussion'
    AND p.pronargs = 6;

  IF _record_discussion_oid IS NULL THEN
    RAISE EXCEPTION 'messaging_open_record_discussion RPC missing';
  END IF;
  IF has_function_privilege('anon', _record_discussion_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'anonymous role can execute record discussion RPC';
  END IF;

  IF has_function_privilege('anon', 'public.messaging_on_company_member_status()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.messaging_on_company_member_status()', 'EXECUTE') THEN
    RAISE EXCEPTION 'trigger-only messaging status hook is directly executable';
  END IF;

  SELECT p.oid INTO _portal_thread_oid
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'messaging_portal_list_thread'
    AND p.pronargs = 2;
  IF _portal_thread_oid IS NULL THEN
    RAISE EXCEPTION 'messaging_portal_list_thread RPC missing';
  END IF;
  IF has_function_privilege('anon', _portal_thread_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'anonymous role can execute portal discussion read RPC';
  END IF;
  IF NOT has_function_privilege('authenticated', _portal_thread_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'authenticated role cannot execute portal discussion read RPC';
  END IF;
  IF position('has_company_permission(_company_id, _required_permission)' IN _record_discussion_definition) = 0 THEN
    RAISE EXCEPTION 'record discussion RPC does not enforce module view permission';
  END IF;
  IF position('unsupported record type' IN _record_discussion_definition) = 0
     OR position('external discussions must use the authorized portal flow' IN _record_discussion_definition) = 0
     OR position('hr_private visibility is not allowed for this record type' IN _record_discussion_definition) = 0
     OR position('advisor visibility is not allowed for this record type' IN _record_discussion_definition) = 0
     OR position('_safe_deep_link_path' IN _record_discussion_definition) = 0 THEN
    RAISE EXCEPTION 'record discussion RPC does not enforce its supported record/visibility matrix';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc WHERE proname = 'messaging_report_message'
  ) THEN
    RAISE EXCEPTION 'messaging_report_message RPC missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc WHERE proname = 'messaging_rename_conversation'
  ) THEN
    RAISE EXCEPTION 'messaging_rename_conversation RPC missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc WHERE proname = 'messaging_remove_internal_member'
  ) THEN
    RAISE EXCEPTION 'messaging_remove_internal_member RPC missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc WHERE proname = 'messaging_create_channel'
  ) THEN
    RAISE EXCEPTION 'messaging_create_channel RPC missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'communication_send_claims_kind_check'
      AND pg_get_constraintdef(oid) ILIKE '%messaging_digest%'
  ) THEN
    RAISE EXCEPTION 'messaging_digest claim kind missing from communication_send_claims';
  END IF;

  -- Core tables must have RLS enabled.
  IF EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname IN (
        'messaging_conversations',
        'messaging_messages',
        'messaging_conversation_members',
        'messaging_settings',
        'messaging_attachments',
        'messaging_outbox_events'
      )
      AND c.relrowsecurity IS NOT TRUE
  ) THEN
    RAISE EXCEPTION 'One or more messaging tables are missing RLS';
  END IF;

  -- External portal flags must stay fail-closed by default in production.
  IF EXISTS (
    SELECT 1 FROM public.messaging_settings
    WHERE allow_customer IS TRUE OR allow_vendor IS TRUE
  ) THEN
    RAISE EXCEPTION 'Customer/vendor portal messaging flags are enabled; production requires fail-closed until isolation E2E';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM storage.buckets WHERE id = 'messaging-attachments'
  ) THEN
    RAISE EXCEPTION 'messaging-attachments storage bucket missing';
  END IF;

  RAISE NOTICE 'messaging security structural checks passed';
END $$;

-- Functional direct-RPC checks: module permissions and deep links are enforced
-- even when a caller bypasses the TypeScript server function.
BEGIN;
DO $$
DECLARE
  _actor UUID := gen_random_uuid();
  _company UUID := gen_random_uuid();
  _record UUID := gen_random_uuid();
  _conversation UUID;
  _deep_link TEXT;
BEGIN
  INSERT INTO auth.users (id, email, role, raw_app_meta_data, raw_user_meta_data)
  VALUES (_actor, 'streakconnect-rpc-test@example.invalid', 'authenticated', '{}'::jsonb, '{}'::jsonb);

  INSERT INTO public.companies (
    id, name, country_code, base_currency, fiscal_year_end_month,
    fiscal_year_end_day, timezone, created_by
  ) VALUES (
    _company, 'StreakConnect RPC Test', 'US', 'USD', 12, 31, 'UTC', _actor
  );

  INSERT INTO public.company_members (company_id, user_id, role, status)
  VALUES (_company, _actor, 'read_only', 'active');
  DELETE FROM public.role_permissions
  WHERE role = 'read_only' AND permission = 'purchases.view';
  INSERT INTO public.role_permissions (role, permission)
  VALUES ('read_only', 'messaging.link_records')
  ON CONFLICT DO NOTHING;
  INSERT INTO public.messaging_settings (company_id, enabled)
  VALUES (_company, true);

  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', _actor, 'role', 'authenticated')::text,
    true
  );

  BEGIN
    PERFORM public.messaging_open_record_discussion(
      _company, 'purchase_bill', _record, 'internal', 'RPC security test', '/external/path'
    );
    RAISE EXCEPTION 'unauthorized purchase-bill discussion was accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'missing record view permission' THEN RAISE; END IF;
  END;

  INSERT INTO public.role_permissions (role, permission)
  VALUES ('read_only', 'purchases.view')
  ON CONFLICT DO NOTHING;
  _conversation := public.messaging_open_record_discussion(
    _company, 'purchase_bill', _record, 'internal', 'RPC security test', 'https://example.invalid'
  );

  SELECT deep_link_path INTO _deep_link
  FROM public.messaging_record_links
  WHERE company_id = _company AND conversation_id = _conversation;
  IF _deep_link IS DISTINCT FROM '/purchases/bills/' || _record::text THEN
    RAISE EXCEPTION 'RPC did not derive its canonical record deep link';
  END IF;

  BEGIN
    PERFORM public.messaging_open_record_discussion(
      _company, 'purchase_bill', _record, 'customer', 'RPC security test', NULL
    );
    RAISE EXCEPTION 'external visibility was accepted by the record discussion RPC';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'external discussions must use the authorized portal flow' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.messaging_open_record_discussion(
      _company, 'purchase_bill', _record, 'hr_private', 'RPC security test', NULL
    );
    RAISE EXCEPTION 'cross-module restricted visibility was accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'hr_private visibility is not allowed for this record type' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.messaging_open_record_discussion(
      _company, 'unregistered_record', _record, 'internal', 'RPC security test', NULL
    );
    RAISE EXCEPTION 'unregistered record type was accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'unsupported record type' THEN RAISE; END IF;
  END;

  RAISE NOTICE 'messaging record discussion direct-RPC authorization checks passed';
END $$;
ROLLBACK;

-- Functional portal discussion RPC checks: only the bound active membership may read
-- its invoice thread; another portal contact and an internal conversation are denied.
BEGIN;
DO $$
DECLARE
  _actor_a UUID := gen_random_uuid();
  _actor_b UUID := gen_random_uuid();
  _company UUID := gen_random_uuid();
  _contact_a UUID;
  _contact_b UUID;
  _membership_a UUID;
  _membership_b UUID;
  _invoice_a UUID;
  _invoice_b UUID;
  _conversation_a UUID := gen_random_uuid();
  _conversation_b UUID := gen_random_uuid();
  _internal_conversation UUID := gen_random_uuid();
  _message_count INTEGER;
  _marker_a CONSTANT TEXT := 'portal-thread-owner-a-' || gen_random_uuid()::text;
  _marker_b CONSTANT TEXT := 'portal-thread-owner-b-' || gen_random_uuid()::text;
BEGIN
  INSERT INTO auth.users (id, email, role, raw_app_meta_data, raw_user_meta_data)
  VALUES
    (_actor_a, 'portal-rpc-a-' || _actor_a::text || '@example.invalid', 'authenticated', '{}'::jsonb, '{}'::jsonb),
    (_actor_b, 'portal-rpc-b-' || _actor_b::text || '@example.invalid', 'authenticated', '{}'::jsonb, '{}'::jsonb);

  INSERT INTO public.companies (
    id, name, country_code, base_currency, fiscal_year_end_month,
    fiscal_year_end_day, timezone, created_by
  ) VALUES (
    _company, 'Portal RPC Isolation Test', 'US', 'USD', 12, 31, 'UTC', _actor_a
  );

  INSERT INTO public.company_members (company_id, user_id, role, status)
  VALUES (_company, _actor_a, 'accountant', 'active');
  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', _actor_a, 'role', 'authenticated')::text,
    true
  );

  INSERT INTO public.contacts (company_id, name, kind)
  VALUES (_company, 'Portal Customer A', 'customer') RETURNING id INTO _contact_a;
  INSERT INTO public.contacts (company_id, name, kind)
  VALUES (_company, 'Portal Customer B', 'customer') RETURNING id INTO _contact_b;

  INSERT INTO public.sales_invoices (
    company_id, contact_id, invoice_date, due_date, currency_code, created_by
  ) VALUES
    (_company, _contact_a, current_date, current_date + 30, 'USD', _actor_a)
  RETURNING id INTO _invoice_a;
  INSERT INTO public.sales_invoices (
    company_id, contact_id, invoice_date, due_date, currency_code, created_by
  ) VALUES
    (_company, _contact_b, current_date, current_date + 30, 'USD', _actor_a)
  RETURNING id INTO _invoice_b;

  INSERT INTO public.portal_memberships (
    company_id, contact_id, user_id, email, portal_role, status
  ) VALUES
    (_company, _contact_a, _actor_a, 'portal-a@example.invalid', 'customer', 'active')
  RETURNING id INTO _membership_a;
  INSERT INTO public.portal_memberships (
    company_id, contact_id, user_id, email, portal_role, status
  ) VALUES
    (_company, _contact_b, _actor_b, 'portal-b@example.invalid', 'customer', 'active')
  RETURNING id INTO _membership_b;

  INSERT INTO public.messaging_settings (company_id, enabled, allow_customer)
  VALUES (_company, true, true);

  INSERT INTO public.messaging_conversations (
    id, company_id, conversation_type, visibility, created_by
  ) VALUES
    (_conversation_a, _company, 'customer', 'customer', _actor_a),
    (_conversation_b, _company, 'customer', 'customer', _actor_a),
    (_internal_conversation, _company, 'record', 'internal', _actor_a);

  INSERT INTO public.messaging_record_links (
    company_id, conversation_id, record_type, record_id
  ) VALUES
    (_company, _conversation_a, 'sales_invoice', _invoice_a),
    (_company, _conversation_b, 'sales_invoice', _invoice_b),
    (_company, _internal_conversation, 'sales_invoice', _invoice_a);

  INSERT INTO public.messaging_conversation_members (
    company_id, conversation_id, participant_kind, user_id, portal_membership_id, status
  ) VALUES
    (_company, _conversation_a, 'portal_customer', _actor_a, _membership_a, 'active'),
    (_company, _conversation_b, 'portal_customer', _actor_b, _membership_b, 'active'),
    (_company, _internal_conversation, 'portal_customer', _actor_a, _membership_a, 'active');

  INSERT INTO public.messaging_messages (
    company_id, conversation_id, seq, author_user_id, author_kind, body, idempotency_key
  ) VALUES
    (_company, _conversation_a, 1, _actor_a, 'portal_customer', _marker_a, gen_random_uuid()),
    (_company, _conversation_b, 1, _actor_b, 'portal_customer', _marker_b, gen_random_uuid()),
    (_company, _internal_conversation, 1, _actor_a, 'member', 'internal-only-marker', gen_random_uuid());

  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', _actor_a, 'role', 'authenticated')::text,
    true
  );

  SELECT count(*) INTO _message_count
  FROM public.messaging_portal_list_thread(_membership_a, _conversation_a)
  WHERE body = _marker_a;
  IF _message_count <> 1 THEN
    RAISE EXCEPTION 'portal member could not read their invoice discussion';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.messaging_portal_list_thread(_membership_a, _conversation_a)
    WHERE body IN (_marker_b, 'internal-only-marker')
  ) THEN
    RAISE EXCEPTION 'portal discussion returned another customer or internal content';
  END IF;

  BEGIN
    PERFORM 1 FROM public.messaging_portal_list_thread(_membership_a, _conversation_b);
    RAISE EXCEPTION 'portal member A read customer B conversation';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'conversation unavailable' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM 1 FROM public.messaging_portal_list_thread(_membership_a, _internal_conversation);
    RAISE EXCEPTION 'portal member read an internal conversation';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'conversation unavailable' THEN RAISE; END IF;
  END;

  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', _actor_b, 'role', 'authenticated')::text,
    true
  );
  BEGIN
    PERFORM 1 FROM public.messaging_portal_list_thread(_membership_b, _conversation_a);
    RAISE EXCEPTION 'portal member B read customer A conversation';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'conversation unavailable' THEN RAISE; END IF;
  END;
END $$;
ROLLBACK;
