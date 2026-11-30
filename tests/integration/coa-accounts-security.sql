-- Chart of Accounts: tenant isolation, permissions, MFA, database validation, archive/restore and
-- audit history, on the FULL migration replay. Calls run as the `authenticated` role with JWT
-- claims, so grants, RLS and the real helpers apply. Synthetic users and companies only.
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
CREATE FUNCTION pg_temp.updated(_sql text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE n bigint; BEGIN EXECUTE _sql; GET DIAGNOSTICS n = ROW_COUNT; RETURN n; END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, anon;

SELECT set_config('linkbooks.trusted', 'on', false);
-- Tenants: A (owner, accountant with verified MFA, read-only) and B (owner).
INSERT INTO auth.users (id, email) VALUES
  ('c0a00000-0000-4000-8000-0000000000a1', 'owner-a@coa.test'), ('c0a00000-0000-4000-8000-0000000000a2', 'accountant-a@coa.test'),
  ('c0a00000-0000-4000-8000-0000000000a3', 'viewer-a@coa.test'), ('c0a00000-0000-4000-8000-0000000000b1', 'owner-b@coa.test');
INSERT INTO auth.mfa_factors (id, user_id, status, factor_type)
  VALUES ('c0a00000-0000-4000-8000-0000000000f2', 'c0a00000-0000-4000-8000-0000000000a2', 'verified', 'totp');
INSERT INTO public.companies (id, name, country_code, base_currency, fiscal_year_end_month, fiscal_year_end_day, timezone, created_by) VALUES
  ('c0a00000-0000-4000-8000-00000000c0a1', 'COA Tenant A', 'GB', 'GBP', 12, 31, 'UTC', 'c0a00000-0000-4000-8000-0000000000a1'),
  ('c0a00000-0000-4000-8000-00000000c0b1', 'COA Tenant B', 'GB', 'GBP', 12, 31, 'UTC', 'c0a00000-0000-4000-8000-0000000000b1');
INSERT INTO public.company_members (company_id, user_id, role, status) VALUES
  ('c0a00000-0000-4000-8000-00000000c0a1', 'c0a00000-0000-4000-8000-0000000000a1', 'owner', 'active'),
  ('c0a00000-0000-4000-8000-00000000c0a1', 'c0a00000-0000-4000-8000-0000000000a2', 'accountant', 'active'),
  ('c0a00000-0000-4000-8000-00000000c0a1', 'c0a00000-0000-4000-8000-0000000000a3', 'read_only', 'active'),
  ('c0a00000-0000-4000-8000-00000000c0b1', 'c0a00000-0000-4000-8000-0000000000b1', 'owner', 'active');
INSERT INTO public.accounting_periods (company_id, name, start_date, end_date, status)
  VALUES ('c0a00000-0000-4000-8000-00000000c0a1', 'Current year', date_trunc('year', current_date)::date, (date_trunc('year', current_date) + interval '1 year - 1 day')::date, 'open');
-- Tenant B has one account of its own.
INSERT INTO public.accounts (id, company_id, code, name, account_type, account_kind)
  VALUES ('c0a00000-0000-4000-8000-0000000b0001', 'c0a00000-0000-4000-8000-00000000c0b1', '4000', 'B Sales', 'income', 'revenue');

SELECT set_config('linkbooks.trusted', 'off', false);
SET ROLE authenticated;
SELECT pg_temp.as_user('c0a00000-0000-4000-8000-0000000000a1');

-- Create and validate.
INSERT INTO public.accounts (id, company_id, code, name, account_type, account_kind, description)
  VALUES ('c0a00000-0000-4000-8000-0000000a0001', 'c0a00000-0000-4000-8000-00000000c0a1', '1200', 'Main bank', 'asset', 'bank', 'Operating account');
INSERT INTO public.accounts (id, company_id, code, name, account_type, account_kind)
  VALUES ('c0a00000-0000-4000-8000-0000000a0002', 'c0a00000-0000-4000-8000-00000000c0a1', '4000', 'Sales', 'income', 'revenue');
SELECT pg_temp.ok((SELECT account_type::text = 'asset' AND normal_balance::text = 'debit' FROM public.accounts WHERE id = 'c0a00000-0000-4000-8000-0000000a0001'),
  'Owner creates an account; class and normal balance come from the kind');
SELECT pg_temp.ok((SELECT normal_balance::text = 'credit' FROM public.accounts WHERE id = 'c0a00000-0000-4000-8000-0000000a0002'), 'Revenue is credit-normal');
SELECT pg_temp.err($$INSERT INTO public.accounts (company_id, code, name, account_type, account_kind) VALUES ('c0a00000-0000-4000-8000-00000000c0a1', '1200', 'Dup', 'asset', 'current_asset')$$,
  '23505', NULL, 'A duplicate code in the same company is refused');
SELECT pg_temp.ok(pg_temp.updated($$INSERT INTO public.accounts (company_id, code, name, account_type, account_kind) VALUES ('c0a00000-0000-4000-8000-00000000c0a1', '4001', 'Other sales', 'income', 'revenue')$$) = 1,
  'The same code can exist in another company (4000 is used by tenant B)');
SELECT pg_temp.err($$INSERT INTO public.accounts (company_id, code, name, account_type, account_kind) VALUES ('c0a00000-0000-4000-8000-00000000c0a1', '12345678901', 'Long', 'asset', 'current_asset')$$,
  '23514', NULL, 'A code longer than 10 characters is refused');
SELECT pg_temp.err($$INSERT INTO public.accounts (company_id, code, name, account_type, account_kind) VALUES ('c0a00000-0000-4000-8000-00000000c0a1', '1300', '   ', 'asset', 'current_asset')$$,
  '23514', NULL, 'A blank name is refused');
SELECT pg_temp.err($$INSERT INTO public.accounts (company_id, code, name, account_type, account_kind) VALUES ('c0a00000-0000-4000-8000-00000000c0a1', '1301', 'Bad kind', 'asset', 'cash_stash')$$,
  '23514', NULL, 'An unknown account kind is refused');
SELECT pg_temp.err($$INSERT INTO public.accounts (company_id, code, name, account_type, account_kind, parent_id) VALUES ('c0a00000-0000-4000-8000-00000000c0a1', '4100', 'Sub', 'expense', 'expense', 'c0a00000-0000-4000-8000-0000000a0002')$$,
  'P0001', 'same class as its parent', 'A sub-account must share its parent''s class');
SELECT pg_temp.err($$INSERT INTO public.accounts (company_id, code, name, account_type, account_kind, parent_id) VALUES ('c0a00000-0000-4000-8000-00000000c0a1', '4101', 'Sub', 'income', 'revenue', 'c0a00000-0000-4000-8000-0000000b0001')$$,
  'P0001', NULL, 'A parent from another company is refused');
SELECT pg_temp.err($$INSERT INTO public.accounts (company_id, code, name, account_type, account_kind, is_system) VALUES ('c0a00000-0000-4000-8000-00000000c0a1', '1302', 'Fake system', 'asset', 'current_asset', true)$$,
  'P0001', 'system account', 'A user cannot create a system account');

-- Audit: full snapshot, no-op updates skipped.
SELECT pg_temp.ok((SELECT action = 'INSERT' AND new_values ->> 'description' = 'Operating account' AND new_values ->> 'kind' = 'bank'
  AND actor_id = 'c0a00000-0000-4000-8000-0000000000a1' FROM public.coa_audit_log WHERE account_id = 'c0a00000-0000-4000-8000-0000000a0001'),
  'Creation is audited with the actor and the full snapshot');
UPDATE public.accounts SET description = 'Main operating account', bank_name = 'Example Bank' WHERE id = 'c0a00000-0000-4000-8000-0000000a0001';
SELECT pg_temp.ok((SELECT old_values ->> 'description' = 'Operating account' AND new_values ->> 'description' = 'Main operating account'
  AND new_values ->> 'bank_name' = 'Example Bank' FROM public.coa_audit_log WHERE account_id = 'c0a00000-0000-4000-8000-0000000a0001' AND action = 'UPDATE'),
  'A description or bank change is audited with before and after values');
UPDATE public.accounts SET sort_order = 5 WHERE id = 'c0a00000-0000-4000-8000-0000000a0001';
SELECT pg_temp.ok((SELECT count(*) FROM public.coa_audit_log WHERE account_id = 'c0a00000-0000-4000-8000-0000000a0001') = 2,
  'An update that changes no tracked field writes no audit row');

-- Posted activity locks the type and blocks archiving a non-zero balance sheet account.
SELECT pg_temp.ok(public.post_journal(jsonb_build_object('company_id', 'c0a00000-0000-4000-8000-00000000c0a1', 'journal_date', current_date,
  'memo', 'COA test sale', 'idempotency_key', 'coa-test-1', 'lines', jsonb_build_array(
    jsonb_build_object('account_id', 'c0a00000-0000-4000-8000-0000000a0001', 'debit_minor', 12500, 'credit_minor', 0),
    jsonb_build_object('account_id', 'c0a00000-0000-4000-8000-0000000a0002', 'debit_minor', 0, 'credit_minor', 12500)))) IS NOT NULL,
  'A balanced journal posts to the new accounts');
SELECT pg_temp.err($$UPDATE public.accounts SET account_kind = 'current_asset' WHERE id = 'c0a00000-0000-4000-8000-0000000a0001'$$,
  'P0001', 'Type locked', 'The type of an account with posted transactions cannot change');
SELECT pg_temp.err($$UPDATE public.accounts SET is_active = false WHERE id = 'c0a00000-0000-4000-8000-0000000a0001'$$,
  'P0001', 'balance is not zero', 'An asset account with a balance cannot be archived');
SELECT pg_temp.err($$UPDATE public.accounts SET is_active = false WHERE id = 'c0a00000-0000-4000-8000-0000000a0002'$$,
  'P0001', 'current financial year', 'An income account with activity this year cannot be archived');

-- Archive and restore, including parent/child ordering.
INSERT INTO public.accounts (id, company_id, code, name, account_type, account_kind, is_header)
  VALUES ('c0a00000-0000-4000-8000-0000000a0010', 'c0a00000-0000-4000-8000-00000000c0a1', '6000', 'Travel', 'expense', 'expense', true);
INSERT INTO public.accounts (id, company_id, code, name, account_type, account_kind, parent_id)
  VALUES ('c0a00000-0000-4000-8000-0000000a0011', 'c0a00000-0000-4000-8000-00000000c0a1', '6010', 'Flights', 'expense', 'expense', 'c0a00000-0000-4000-8000-0000000a0010');
SELECT pg_temp.ok((SELECT NOT is_postable FROM public.accounts WHERE id = 'c0a00000-0000-4000-8000-0000000a0010'), 'A header account is not postable');
SELECT pg_temp.err($$UPDATE public.accounts SET is_active = false WHERE id = 'c0a00000-0000-4000-8000-0000000a0010'$$,
  'P0001', 'active sub-accounts', 'A parent with active sub-accounts cannot be archived');
UPDATE public.accounts SET is_active = false, archived_by = 'c0a00000-0000-4000-8000-0000000000a1' WHERE id = 'c0a00000-0000-4000-8000-0000000a0011';
UPDATE public.accounts SET is_active = false, archived_by = 'c0a00000-0000-4000-8000-0000000000a1' WHERE id = 'c0a00000-0000-4000-8000-0000000a0010';
SELECT pg_temp.ok((SELECT archived_at IS NOT NULL AND archived_by IS NOT NULL FROM public.accounts WHERE id = 'c0a00000-0000-4000-8000-0000000a0011'),
  'Archiving records when and by whom');
SELECT pg_temp.ok((SELECT count(*) FROM public.coa_audit_log WHERE account_id = 'c0a00000-0000-4000-8000-0000000a0011' AND action = 'ARCHIVE') = 1,
  'Archiving is audited as ARCHIVE');
SELECT pg_temp.err($$UPDATE public.accounts SET is_active = true WHERE id = 'c0a00000-0000-4000-8000-0000000a0011'$$,
  '23514', 'Restore the parent first', 'A sub-account cannot be restored under an archived parent');
UPDATE public.accounts SET is_active = true WHERE id = 'c0a00000-0000-4000-8000-0000000a0010';
UPDATE public.accounts SET is_active = true WHERE id = 'c0a00000-0000-4000-8000-0000000a0011';
SELECT pg_temp.ok((SELECT is_active AND archived_at IS NULL AND archived_by IS NULL FROM public.accounts WHERE id = 'c0a00000-0000-4000-8000-0000000a0011'),
  'Restoring clears the archive stamp');
SELECT pg_temp.ok((SELECT count(*) FROM public.coa_audit_log WHERE account_id = 'c0a00000-0000-4000-8000-0000000a0011' AND action = 'RESTORE') = 1,
  'Restoring is audited as RESTORE');

-- Audit log is append-only for application users.
SELECT pg_temp.err($$INSERT INTO public.coa_audit_log (company_id, action) VALUES ('c0a00000-0000-4000-8000-00000000c0a1', 'FORGED')$$,
  '42501', NULL, 'Users cannot write audit rows');
SELECT pg_temp.err($$DELETE FROM public.coa_audit_log WHERE company_id = 'c0a00000-0000-4000-8000-00000000c0a1'$$,
  '42501', NULL, 'Users cannot delete audit rows');
SELECT pg_temp.err($$UPDATE public.coa_audit_log SET action = 'X' WHERE company_id = 'c0a00000-0000-4000-8000-00000000c0a1'$$,
  '42501', NULL, 'Users cannot edit audit rows');

-- Read-only member: can read, cannot write.
SELECT pg_temp.as_user('c0a00000-0000-4000-8000-0000000000a3');
SELECT pg_temp.ok((SELECT count(*) FROM public.accounts WHERE company_id = 'c0a00000-0000-4000-8000-00000000c0a1') = 5, 'A read-only member sees the chart');
SELECT pg_temp.ok((SELECT count(*) FROM public.coa_audit_log WHERE company_id = 'c0a00000-0000-4000-8000-00000000c0a1') > 0, 'A read-only member sees the audit history');
SELECT pg_temp.err($$INSERT INTO public.accounts (company_id, code, name, account_type, account_kind) VALUES ('c0a00000-0000-4000-8000-00000000c0a1', '7000', 'Nope', 'expense', 'expense')$$,
  '42501', NULL, 'A read-only member cannot create accounts');
SELECT pg_temp.ok(pg_temp.updated($$UPDATE public.accounts SET name = 'Hijack' WHERE company_id = 'c0a00000-0000-4000-8000-00000000c0a1'$$) = 0,
  'A read-only member cannot edit accounts');

-- MFA: an accountant with a verified factor sees nothing at aal1, everything at aal2.
SELECT pg_temp.as_user('c0a00000-0000-4000-8000-0000000000a2', 'aal1');
SELECT pg_temp.ok((SELECT count(*) FROM public.accounts) = 0, 'An MFA-enrolled member without MFA (aal1) sees no accounts');
SELECT pg_temp.as_user('c0a00000-0000-4000-8000-0000000000a2', 'aal2');
SELECT pg_temp.ok((SELECT count(*) FROM public.accounts WHERE company_id = 'c0a00000-0000-4000-8000-00000000c0a1') = 5, 'The same member at aal2 sees the chart');
SELECT pg_temp.ok(pg_temp.updated($$UPDATE public.accounts SET description = 'Edited by accountant' WHERE id = 'c0a00000-0000-4000-8000-0000000a0002'$$) = 1,
  'An accountant with MFA can edit accounts');

-- Tenant isolation.
SELECT pg_temp.as_user('c0a00000-0000-4000-8000-0000000000b1');
SELECT pg_temp.ok((SELECT count(*) FROM public.accounts WHERE company_id = 'c0a00000-0000-4000-8000-00000000c0a1') = 0, 'Tenant B cannot see tenant A accounts');
SELECT pg_temp.ok((SELECT count(*) FROM public.coa_audit_log WHERE company_id = 'c0a00000-0000-4000-8000-00000000c0a1') = 0, 'Tenant B cannot see tenant A audit history');
SELECT pg_temp.ok(pg_temp.updated($$UPDATE public.accounts SET name = 'Hijack' WHERE company_id = 'c0a00000-0000-4000-8000-00000000c0a1'$$) = 0,
  'Tenant B cannot edit tenant A accounts');
SELECT pg_temp.err($$INSERT INTO public.accounts (company_id, code, name, account_type, account_kind) VALUES ('c0a00000-0000-4000-8000-00000000c0a1', '9999', 'Injected', 'expense', 'expense')$$,
  '42501', NULL, 'Tenant B cannot create accounts in tenant A');
SELECT pg_temp.ok((SELECT count(*) FROM public.accounts WHERE company_id = 'c0a00000-0000-4000-8000-00000000c0b1') = 1, 'Tenant B still sees its own account');
RESET ROLE;

SET ROLE anon;
SELECT pg_temp.err('SELECT 1 FROM public.coa_audit_log', '42501', NULL, 'Anonymous callers cannot read the audit log');
RESET ROLE;
