-- Journal drafts: lifecycle, posting through post_journal, numbering, idempotency, rollback,
-- duplicate, audit history, permissions, MFA, two-company isolation and direct-write
-- restrictions. Runs on the FULL migration replay as the `authenticated` role with JWT claims.
-- Synthetic users and companies only.
\set ON_ERROR_STOP 1
SET client_min_messages = notice;
CREATE FUNCTION pg_temp.ok(_c boolean, _l text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF NOT coalesce(_c, false) THEN RAISE EXCEPTION 'FAIL %', _l; END IF; RAISE NOTICE 'PASS %', _l; END $$;
CREATE FUNCTION pg_temp.err(_sql text, _state text, _msg text, _l text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE _sql;
  EXCEPTION WHEN others THEN
    IF SQLSTATE <> _state OR (_msg IS NOT NULL AND position(_msg IN SQLERRM) = 0) THEN
      RAISE EXCEPTION 'FAIL %: expected % "%" got % (%)', _l, _state, _msg, SQLSTATE, SQLERRM;
    END IF;
    RAISE NOTICE 'PASS %', _l; RETURN;
  END;
  RAISE EXCEPTION 'FAIL %: expected % but succeeded', _l, _state;
END $$;
CREATE FUNCTION pg_temp.as_user(_uid uuid, _aal text DEFAULT 'aal1') RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated', 'aal', _aal,
    'iat', extract(epoch from now())::bigint)::text, false) $$;
-- Helpers that read outside RLS, for assertions only.
CREATE FUNCTION pg_temp.journals_in(_c uuid) RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$ SELECT count(*) FROM public.journals WHERE company_id = _c $$;
CREATE FUNCTION pg_temp.max_number(_c uuid) RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$ SELECT coalesce(max(journal_number), 0) FROM public.journals WHERE company_id = _c $$;
CREATE FUNCTION pg_temp.draft(_id uuid) RETURNS public.journal_drafts LANGUAGE sql SECURITY DEFINER AS $$ SELECT * FROM public.journal_drafts WHERE id = _id $$;
CREATE FUNCTION pg_temp.events(_id uuid, _action text) RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$ SELECT count(*) FROM public.journal_draft_events WHERE draft_id = _id AND action = _action $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, anon;
CREATE TEMP TABLE ids (k text PRIMARY KEY, v uuid);
GRANT ALL ON ids TO authenticated, anon;
CREATE FUNCTION pg_temp.id(_k text) RETURNS uuid LANGUAGE sql AS $$ SELECT v FROM ids WHERE k = _k $$;
CREATE FUNCTION pg_temp.keep(_k text, _r jsonb) RETURNS jsonb LANGUAGE sql AS $$
  INSERT INTO ids VALUES (_k, (_r->>'id')::uuid) ON CONFLICT (k) DO UPDATE SET v = excluded.v RETURNING _r $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, anon;

SELECT set_config('linkbooks.trusted', 'on', false);
INSERT INTO auth.users (id, email) VALUES
  ('a1000000-0000-4000-8000-0000000000a1', 'owner-a@jd.test'), ('a1000000-0000-4000-8000-0000000000a2', 'accountant-a@jd.test'),
  ('a1000000-0000-4000-8000-0000000000a3', 'staff-a@jd.test'), ('a1000000-0000-4000-8000-0000000000a4', 'viewer-a@jd.test'),
  ('a1000000-0000-4000-8000-0000000000a5', 'mfa-a@jd.test'), ('a1000000-0000-4000-8000-0000000000b1', 'owner-b@jd.test');
INSERT INTO auth.mfa_factors (id, user_id, status, factor_type)
  VALUES ('a1000000-0000-4000-8000-0000000000f5', 'a1000000-0000-4000-8000-0000000000a5', 'verified', 'totp');
INSERT INTO public.companies (id, name, country_code, base_currency, fiscal_year_end_month, fiscal_year_end_day, timezone, created_by) VALUES
  ('a1000000-0000-4000-8000-00000000c0a1', 'Drafts Tenant A', 'GB', 'GBP', 12, 31, 'UTC', 'a1000000-0000-4000-8000-0000000000a1'),
  ('a1000000-0000-4000-8000-00000000c0b1', 'Drafts Tenant B', 'GB', 'GBP', 12, 31, 'UTC', 'a1000000-0000-4000-8000-0000000000b1');
INSERT INTO public.company_members (company_id, user_id, role, status) VALUES
  ('a1000000-0000-4000-8000-00000000c0a1', 'a1000000-0000-4000-8000-0000000000a1', 'owner', 'active'),
  ('a1000000-0000-4000-8000-00000000c0a1', 'a1000000-0000-4000-8000-0000000000a2', 'accountant', 'active'),
  ('a1000000-0000-4000-8000-00000000c0a1', 'a1000000-0000-4000-8000-0000000000a3', 'staff', 'active'),
  ('a1000000-0000-4000-8000-00000000c0a1', 'a1000000-0000-4000-8000-0000000000a4', 'read_only', 'active'),
  ('a1000000-0000-4000-8000-00000000c0a1', 'a1000000-0000-4000-8000-0000000000a5', 'accountant', 'active'),
  ('a1000000-0000-4000-8000-00000000c0b1', 'a1000000-0000-4000-8000-0000000000b1', 'owner', 'active');
-- Tenant A: an open current year and a closed earlier year. No period exists for 2199.
INSERT INTO public.accounting_periods (company_id, name, start_date, end_date, status) VALUES
  ('a1000000-0000-4000-8000-00000000c0a1', 'Current', date_trunc('year', current_date)::date, (date_trunc('year', current_date) + interval '1 year - 1 day')::date, 'open'),
  ('a1000000-0000-4000-8000-00000000c0a1', 'Closed', (date_trunc('year', current_date) - interval '1 year')::date, (date_trunc('year', current_date) - interval '1 day')::date, 'closed'),
  ('a1000000-0000-4000-8000-00000000c0b1', 'Current', date_trunc('year', current_date)::date, (date_trunc('year', current_date) + interval '1 year - 1 day')::date, 'open');
INSERT INTO public.accounts (id, company_id, code, name, account_type, account_kind) VALUES
  ('a1000000-0000-4000-8000-0000000a0001', 'a1000000-0000-4000-8000-00000000c0a1', '1200', 'Bank', 'asset', 'bank'),
  ('a1000000-0000-4000-8000-0000000a0002', 'a1000000-0000-4000-8000-00000000c0a1', '4000', 'Sales', 'income', 'revenue'),
  ('a1000000-0000-4000-8000-0000000a0003', 'a1000000-0000-4000-8000-00000000c0a1', '6000', 'Repairs', 'expense', 'expense'),
  ('a1000000-0000-4000-8000-0000000b0001', 'a1000000-0000-4000-8000-00000000c0b1', '4000', 'B Sales', 'income', 'revenue');
SELECT set_config('linkbooks.trusted', 'off', false);
CREATE TEMP TABLE before_counts AS SELECT pg_temp.journals_in('a1000000-0000-4000-8000-00000000c0a1') n, pg_temp.max_number('a1000000-0000-4000-8000-00000000c0a1') m;
GRANT SELECT ON before_counts TO authenticated;

SET ROLE authenticated;
SELECT pg_temp.as_user('a1000000-0000-4000-8000-0000000000a1');

-- Draft lifecycle: incomplete and unbalanced drafts save without touching the ledger.
SELECT pg_temp.keep('d1', public.save_journal_draft('a1000000-0000-4000-8000-00000000c0a1', NULL, NULL, jsonb_build_object(
  'journal_date', current_date, 'memo', 'Repairs paid', 'reference', 'REF-1', 'lines', jsonb_build_array(
    jsonb_build_object('account_id', 'a1000000-0000-4000-8000-0000000a0003', 'debit_minor', 12000, 'description', 'Boiler'),
    jsonb_build_object('account_id', '', 'debit_minor', 0, 'credit_minor', 0)))));
SELECT pg_temp.ok((pg_temp.draft(pg_temp.id('d1'))).status = 'draft' AND (pg_temp.draft(pg_temp.id('d1'))).version = 1
  AND jsonb_array_length((pg_temp.draft(pg_temp.id('d1'))).lines) = 1, 'An unbalanced draft saves; empty lines are dropped');
SELECT pg_temp.ok(pg_temp.journals_in('a1000000-0000-4000-8000-00000000c0a1') = (SELECT n FROM before_counts), 'Saving a draft creates no journal and takes no number');
SELECT pg_temp.ok(public.account_balance_as_of('a1000000-0000-4000-8000-00000000c0a1', 'a1000000-0000-4000-8000-0000000a0003', current_date) = 0, 'A draft does not affect ledger balances');
SELECT pg_temp.ok(pg_temp.events(pg_temp.id('d1'), 'created') = 1, 'Draft creation is audited');
SELECT pg_temp.keep('closed', public.save_journal_draft('a1000000-0000-4000-8000-00000000c0a1', NULL, NULL, jsonb_build_object(
  'journal_date', current_date - interval '1 year', 'lines', jsonb_build_array(
    jsonb_build_object('account_id', 'a1000000-0000-4000-8000-0000000a0003', 'debit_minor', 500),
    jsonb_build_object('account_id', 'a1000000-0000-4000-8000-0000000a0001', 'credit_minor', 500)))));
SELECT pg_temp.keep('future', public.save_journal_draft('a1000000-0000-4000-8000-00000000c0a1', NULL, NULL, jsonb_build_object(
  'journal_date', '2199-06-30', 'lines', jsonb_build_array(
    jsonb_build_object('account_id', 'a1000000-0000-4000-8000-0000000a0003', 'debit_minor', 500),
    jsonb_build_object('account_id', 'a1000000-0000-4000-8000-0000000a0001', 'credit_minor', 500)))));
SELECT pg_temp.ok(pg_temp.id('closed') IS NOT NULL AND pg_temp.id('future') IS NOT NULL, 'Drafts can be dated in a closed period or a future year');

-- Validation.
SELECT pg_temp.err($$SELECT public.save_journal_draft('a1000000-0000-4000-8000-00000000c0a1', NULL, NULL, '{"journal_date":"2026-02-30","lines":[]}')$$, '22023', 'not a valid date', 'An impossible date is refused');
SELECT pg_temp.err($$SELECT public.save_journal_draft('a1000000-0000-4000-8000-00000000c0a1', NULL, NULL, jsonb_build_object('journal_date', current_date, 'lines', jsonb_build_array(jsonb_build_object('account_id', 'a1000000-0000-4000-8000-0000000b0001', 'debit_minor', 1))))$$,
  '22023', 'not in this organisation', 'Another company''s account is refused');
SELECT pg_temp.err($$SELECT public.save_journal_draft('a1000000-0000-4000-8000-00000000c0a1', NULL, NULL, jsonb_build_object('journal_date', current_date, 'lines', jsonb_build_array(jsonb_build_object('account_id', 'a1000000-0000-4000-8000-0000000a0001', 'debit_minor', 5, 'credit_minor', 5))))$$,
  '22023', 'both a debit and a credit', 'A line with both debit and credit is refused');
SELECT pg_temp.err($$SELECT public.save_journal_draft('a1000000-0000-4000-8000-00000000c0a1', NULL, NULL, jsonb_build_object('journal_date', current_date, 'lines', jsonb_build_array(jsonb_build_object('account_id', 'a1000000-0000-4000-8000-0000000a0001', 'debit_minor', '12.50'))))$$,
  '22023', 'whole, non-negative minor units', 'Fractional amounts are refused (minor units only)');
SELECT pg_temp.err($$SELECT public.save_journal_draft('a1000000-0000-4000-8000-00000000c0a1', NULL, NULL, jsonb_build_object('journal_date', current_date, 'lines', jsonb_build_array(jsonb_build_object('account_id', 'a1000000-0000-4000-8000-0000000a0001', 'debit_minor', -5))))$$,
  '22023', 'whole, non-negative minor units', 'Negative amounts are refused');
SELECT pg_temp.err($$SELECT public.save_journal_draft('a1000000-0000-4000-8000-00000000c0a1', NULL, NULL, jsonb_build_object('journal_date', current_date, 'currency_code', 'ZZZ', 'lines', '[]'::jsonb))$$,
  '22023', 'Unsupported currency', 'An unsupported currency is refused');

-- Optimistic concurrency on edits.
SELECT pg_temp.err(format($$SELECT public.save_journal_draft('a1000000-0000-4000-8000-00000000c0a1', %L, 7, '{"journal_date":"2026-01-05","lines":[]}')$$, pg_temp.id('d1')),
  '40001', 'changed by someone else', 'A stale edit is refused');
SELECT pg_temp.keep('d1', public.save_journal_draft('a1000000-0000-4000-8000-00000000c0a1', pg_temp.id('d1'), 1, jsonb_build_object(
  'journal_date', current_date, 'memo', 'Repairs paid', 'reference', 'REF-1', 'lines', jsonb_build_array(
    jsonb_build_object('account_id', 'a1000000-0000-4000-8000-0000000a0003', 'debit_minor', 12000, 'description', 'Boiler'),
    jsonb_build_object('account_id', 'a1000000-0000-4000-8000-0000000a0001', 'credit_minor', 11000)))));
SELECT pg_temp.ok((pg_temp.draft(pg_temp.id('d1'))).version = 2 AND pg_temp.events(pg_temp.id('d1'), 'updated') = 1, 'An edit with the current version saves and is audited');

-- Posting validation rolls back cleanly.
SELECT pg_temp.err(format($$SELECT public.post_journal_draft('a1000000-0000-4000-8000-00000000c0a1', %L, 2)$$, pg_temp.id('d1')),
  '22023', 'Debits and credits must be equal', 'An unbalanced draft cannot post');
SELECT pg_temp.err(format($$SELECT public.post_journal_draft('a1000000-0000-4000-8000-00000000c0a1', %L, 1)$$, pg_temp.id('closed')),
  'P0001', 'Accounting period is closed', 'A draft in a closed period cannot post');
SELECT pg_temp.err(format($$SELECT public.post_journal_draft('a1000000-0000-4000-8000-00000000c0a1', %L, 1)$$, pg_temp.id('future')),
  'P0001', 'No accounting period covers', 'A draft with no open period cannot post');
SELECT pg_temp.ok((pg_temp.draft(pg_temp.id('closed'))).status = 'draft' AND (pg_temp.draft(pg_temp.id('closed'))).version = 1
  AND pg_temp.journals_in('a1000000-0000-4000-8000-00000000c0a1') = (SELECT n FROM before_counts)
  AND pg_temp.max_number('a1000000-0000-4000-8000-00000000c0a1') = (SELECT m FROM before_counts),
  'Failed posts leave the draft unchanged and consume no journal number');

-- Memo required by organisation settings.
RESET ROLE;
INSERT INTO public.company_workflow_settings (company_id, accounting_require_journal_memo)
  VALUES ('a1000000-0000-4000-8000-00000000c0a1', true)
  ON CONFLICT (company_id) DO UPDATE SET accounting_require_journal_memo = true;
SET ROLE authenticated;
SELECT pg_temp.keep('nomemo', public.save_journal_draft('a1000000-0000-4000-8000-00000000c0a1', NULL, NULL, jsonb_build_object(
  'journal_date', current_date, 'lines', jsonb_build_array(
    jsonb_build_object('account_id', 'a1000000-0000-4000-8000-0000000a0003', 'debit_minor', 100),
    jsonb_build_object('account_id', 'a1000000-0000-4000-8000-0000000a0001', 'credit_minor', 100)))));
SELECT pg_temp.err(format($$SELECT public.post_journal_draft('a1000000-0000-4000-8000-00000000c0a1', %L, 1)$$, pg_temp.id('nomemo')),
  '22023', 'memo is required', 'The organisation memo rule applies to drafts');
RESET ROLE;
UPDATE public.company_workflow_settings SET accounting_require_journal_memo = false WHERE company_id = 'a1000000-0000-4000-8000-00000000c0a1';
SET ROLE authenticated;

-- Balanced post: one journal, the next number, idempotent retries.
SELECT pg_temp.keep('d1', public.save_journal_draft('a1000000-0000-4000-8000-00000000c0a1', pg_temp.id('d1'), 2, jsonb_build_object(
  'journal_date', current_date, 'memo', 'Repairs paid', 'reference', 'REF-1', 'lines', jsonb_build_array(
    jsonb_build_object('account_id', 'a1000000-0000-4000-8000-0000000a0003', 'debit_minor', 12000, 'description', 'Boiler'),
    jsonb_build_object('account_id', 'a1000000-0000-4000-8000-0000000a0001', 'credit_minor', 12000)))));
CREATE TEMP TABLE posted AS SELECT public.post_journal_draft('a1000000-0000-4000-8000-00000000c0a1', pg_temp.id('d1'), 3) r;
SELECT pg_temp.ok((SELECT (r->>'journal_number')::bigint FROM posted) = (SELECT m FROM before_counts) + 1
  AND NOT (SELECT (r->>'already_posted')::boolean FROM posted), 'Posting assigns the next journal number');
SELECT pg_temp.ok((SELECT status = 'posted' AND idempotency_key = 'journal-draft:' || pg_temp.id('d1') AND memo = 'Repairs paid' FROM public.journals WHERE id = (SELECT (r->>'journal_id')::uuid FROM posted)),
  'The journal is posted through post_journal with the draft idempotency key');
SELECT pg_temp.ok((SELECT count(*) = 2 AND sum(debit_minor) = 12000 AND sum(credit_minor) = 12000 FROM public.journal_lines WHERE journal_id = (SELECT (r->>'journal_id')::uuid FROM posted)),
  'Posted lines balance and match the draft');
SELECT pg_temp.ok(public.account_balance_as_of('a1000000-0000-4000-8000-00000000c0a1', 'a1000000-0000-4000-8000-0000000a0003', current_date) = 12000, 'The posted journal reaches the ledger');
SELECT pg_temp.ok((public.post_journal_draft('a1000000-0000-4000-8000-00000000c0a1', pg_temp.id('d1'), 3) ->> 'already_posted')::boolean
  AND (public.post_journal_draft('a1000000-0000-4000-8000-00000000c0a1', pg_temp.id('d1'), 99) ->> 'journal_id') = (SELECT r->>'journal_id' FROM posted)
  AND pg_temp.journals_in('a1000000-0000-4000-8000-00000000c0a1') = (SELECT n FROM before_counts) + 1,
  'Retries return the same journal and post nothing new');
SELECT pg_temp.ok((pg_temp.draft(pg_temp.id('d1'))).posted_journal_id = (SELECT (r->>'journal_id')::uuid FROM posted)
  AND pg_temp.events(pg_temp.id('d1'), 'posted') = 1, 'The draft links to its journal and posting is audited once');
SELECT pg_temp.err(format($$SELECT public.save_journal_draft('a1000000-0000-4000-8000-00000000c0a1', %L, 4, '{"journal_date":"2026-01-05","lines":[]}')$$, pg_temp.id('d1')),
  '55000', 'can no longer be edited', 'A posted draft cannot be edited');
SELECT pg_temp.err(format($$SELECT public.delete_journal_draft('a1000000-0000-4000-8000-00000000c0a1', %L, 4)$$, pg_temp.id('d1')),
  '55000', 'cannot be deleted', 'A posted draft cannot be deleted');

-- Inactive account at posting time.
SELECT pg_temp.keep('arch', public.save_journal_draft('a1000000-0000-4000-8000-00000000c0a1', NULL, NULL, jsonb_build_object(
  'journal_date', current_date, 'memo', 'x', 'lines', jsonb_build_array(
    jsonb_build_object('account_id', 'a1000000-0000-4000-8000-0000000a0002', 'credit_minor', 300),
    jsonb_build_object('account_id', 'a1000000-0000-4000-8000-0000000a0001', 'debit_minor', 300)))));
RESET ROLE;
SELECT set_config('linkbooks.trusted', 'on', false);
UPDATE public.accounts SET is_active = false WHERE id = 'a1000000-0000-4000-8000-0000000a0002';
SELECT set_config('linkbooks.trusted', 'off', false);
SET ROLE authenticated;
SELECT pg_temp.err(format($$SELECT public.post_journal_draft('a1000000-0000-4000-8000-00000000c0a1', %L, 1)$$, pg_temp.id('arch')),
  'P0001', 'is inactive', 'An inactive account blocks posting');
SELECT pg_temp.ok((pg_temp.draft(pg_temp.id('arch'))).status = 'draft', 'The draft survives a failed post');

-- Duplicate.
SELECT pg_temp.keep('dupj', public.duplicate_journal_draft('a1000000-0000-4000-8000-00000000c0a1', 'journal', (SELECT (r->>'journal_id')::uuid FROM posted), current_date));
SELECT pg_temp.ok((pg_temp.draft(pg_temp.id('dupj'))).status = 'draft'
  AND (pg_temp.draft(pg_temp.id('dupj'))).lines = (SELECT jsonb_agg(jsonb_build_object('account_id', account_id, 'description', description, 'debit_minor', debit_minor, 'credit_minor', credit_minor) ORDER BY line_no) FROM public.journal_lines WHERE journal_id = (SELECT (r->>'journal_id')::uuid FROM posted))
  AND pg_temp.journals_in('a1000000-0000-4000-8000-00000000c0a1') = (SELECT n FROM before_counts) + 1,
  'Duplicating a posted journal creates a matching draft and posts nothing');
SELECT pg_temp.keep('dupd', public.duplicate_journal_draft('a1000000-0000-4000-8000-00000000c0a1', 'draft', pg_temp.id('closed'), NULL));
SELECT pg_temp.ok((pg_temp.draft(pg_temp.id('dupd'))).lines = (pg_temp.draft(pg_temp.id('closed'))).lines
  AND (pg_temp.draft(pg_temp.id('dupd'))).source_draft_id = pg_temp.id('closed') AND pg_temp.events(pg_temp.id('dupd'), 'duplicated') = 1,
  'Duplicating a draft copies its lines and is audited');

-- Delete.
SELECT public.delete_journal_draft('a1000000-0000-4000-8000-00000000c0a1', pg_temp.id('dupd'), 1);
SELECT pg_temp.ok((pg_temp.draft(pg_temp.id('dupd'))).status = 'deleted' AND pg_temp.events(pg_temp.id('dupd'), 'deleted') = 1, 'Deleting a draft is a soft delete with history');
SELECT pg_temp.err(format($$SELECT public.post_journal_draft('a1000000-0000-4000-8000-00000000c0a1', %L, 2)$$, pg_temp.id('dupd')), '55000', 'was deleted', 'A deleted draft cannot post');
SELECT pg_temp.err(format($$SELECT public.duplicate_journal_draft('a1000000-0000-4000-8000-00000000c0a1', 'draft', %L, NULL)$$, pg_temp.id('dupd')), 'P0002', 'Draft not found', 'A deleted draft cannot be duplicated');

-- Direct writes are refused even for owners.
SELECT pg_temp.err($$INSERT INTO public.journal_drafts (company_id, journal_date) VALUES ('a1000000-0000-4000-8000-00000000c0a1', current_date)$$, '42501', NULL, 'Drafts cannot be inserted directly');
SELECT pg_temp.err(format($$UPDATE public.journal_drafts SET memo = 'x' WHERE id = %L$$, pg_temp.id('closed')), '42501', NULL, 'Drafts cannot be updated directly');
SELECT pg_temp.err($$DELETE FROM public.journal_draft_events$$, '42501', NULL, 'Draft history cannot be deleted');
SELECT pg_temp.err($$INSERT INTO public.journals (company_id, journal_number, journal_date, period_id, created_by) VALUES ('a1000000-0000-4000-8000-00000000c0a1', 999, current_date, gen_random_uuid(), 'a1000000-0000-4000-8000-0000000000a1')$$, '42501', NULL, 'Journals cannot be inserted directly');
SELECT pg_temp.err($$DELETE FROM public.journal_lines WHERE company_id = 'a1000000-0000-4000-8000-00000000c0a1'$$, '42501', NULL, 'Journal lines cannot be deleted directly');

-- Roles.
SELECT pg_temp.as_user('a1000000-0000-4000-8000-0000000000a2');
SELECT pg_temp.keep('acct', public.save_journal_draft('a1000000-0000-4000-8000-00000000c0a1', NULL, NULL, jsonb_build_object(
  'journal_date', current_date, 'memo', 'Accountant', 'lines', jsonb_build_array(
    jsonb_build_object('account_id', 'a1000000-0000-4000-8000-0000000a0003', 'debit_minor', 700),
    jsonb_build_object('account_id', 'a1000000-0000-4000-8000-0000000a0001', 'credit_minor', 700)))));
SELECT pg_temp.ok((public.post_journal_draft('a1000000-0000-4000-8000-00000000c0a1', pg_temp.id('acct'), 1) ->> 'journal_id') IS NOT NULL, 'An accountant can save and post a draft');
SELECT pg_temp.as_user('a1000000-0000-4000-8000-0000000000a3');
SELECT pg_temp.ok((SELECT count(*) FROM public.journal_drafts WHERE company_id = 'a1000000-0000-4000-8000-00000000c0a1') > 0, 'Staff can read drafts');
SELECT pg_temp.err($$SELECT public.save_journal_draft('a1000000-0000-4000-8000-00000000c0a1', NULL, NULL, '{"journal_date":"2026-01-05","lines":[]}')$$, '42501', 'permission', 'Staff cannot create drafts');
SELECT pg_temp.as_user('a1000000-0000-4000-8000-0000000000a4');
SELECT pg_temp.ok((SELECT count(*) FROM public.journal_draft_events WHERE company_id = 'a1000000-0000-4000-8000-00000000c0a1') > 0, 'Read-only members can read draft history');
SELECT pg_temp.err(format($$SELECT public.post_journal_draft('a1000000-0000-4000-8000-00000000c0a1', %L, 1)$$, pg_temp.id('closed')), '42501', 'permission', 'Read-only members cannot post');
SELECT pg_temp.err(format($$SELECT public.delete_journal_draft('a1000000-0000-4000-8000-00000000c0a1', %L, 1)$$, pg_temp.id('closed')), '42501', 'permission', 'Read-only members cannot delete');
SELECT pg_temp.err(format($$SELECT public.duplicate_journal_draft('a1000000-0000-4000-8000-00000000c0a1', 'draft', %L, NULL)$$, pg_temp.id('closed')), '42501', 'permission', 'Read-only members cannot duplicate');

-- MFA: an enrolled accountant without step-up sees and changes nothing.
SELECT pg_temp.as_user('a1000000-0000-4000-8000-0000000000a5', 'aal1');
SELECT pg_temp.ok((SELECT count(*) FROM public.journal_drafts) = 0, 'An MFA-enrolled member at aal1 sees no drafts');
SELECT pg_temp.err($$SELECT public.save_journal_draft('a1000000-0000-4000-8000-00000000c0a1', NULL, NULL, '{"journal_date":"2026-01-05","lines":[]}')$$, '42501', NULL, 'An MFA-enrolled member at aal1 cannot save');
SELECT pg_temp.as_user('a1000000-0000-4000-8000-0000000000a5', 'aal2');
SELECT pg_temp.ok((SELECT count(*) FROM public.journal_drafts WHERE company_id = 'a1000000-0000-4000-8000-00000000c0a1') > 0, 'The same member at aal2 sees drafts');

-- Two-company isolation.
SELECT pg_temp.as_user('a1000000-0000-4000-8000-0000000000b1');
SELECT pg_temp.ok((SELECT count(*) FROM public.journal_drafts WHERE company_id = 'a1000000-0000-4000-8000-00000000c0a1') = 0
  AND (SELECT count(*) FROM public.journal_draft_events WHERE company_id = 'a1000000-0000-4000-8000-00000000c0a1') = 0, 'Company B cannot see company A drafts or history');
SELECT pg_temp.err(format($$SELECT public.post_journal_draft('a1000000-0000-4000-8000-00000000c0a1', %L, 1)$$, pg_temp.id('closed')), '42501', 'permission', 'Company B cannot post company A drafts');
SELECT pg_temp.err(format($$SELECT public.post_journal_draft('a1000000-0000-4000-8000-00000000c0b1', %L, 1)$$, pg_temp.id('closed')), 'P0002', 'Draft not found', 'A company A draft id is not found under company B');
SELECT pg_temp.err(format($$SELECT public.duplicate_journal_draft('a1000000-0000-4000-8000-00000000c0b1', 'journal', %L, NULL)$$, (SELECT (r->>'journal_id')::uuid FROM posted)), 'P0002', 'not found', 'Company B cannot duplicate company A journals');
SELECT pg_temp.err($$SELECT public.save_journal_draft('a1000000-0000-4000-8000-00000000c0b1', NULL, NULL, jsonb_build_object('journal_date', current_date, 'lines', jsonb_build_array(jsonb_build_object('account_id', 'a1000000-0000-4000-8000-0000000a0001', 'debit_minor', 1))))$$,
  '22023', 'not in this organisation', 'Company B cannot reference company A accounts');
RESET ROLE;

SET ROLE anon;
SELECT pg_temp.err('SELECT 1 FROM public.journal_drafts', '42501', NULL, 'Anonymous callers cannot read drafts');
SELECT pg_temp.err('SELECT 1 FROM public.journals', '42501', NULL, 'Anonymous callers cannot read journals');
SELECT pg_temp.err($$SELECT public.save_journal_draft('a1000000-0000-4000-8000-00000000c0a1', NULL, NULL, '{}')$$, '42501', NULL, 'Anonymous callers cannot call draft functions');
RESET ROLE;
