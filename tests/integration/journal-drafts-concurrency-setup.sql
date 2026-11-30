-- Setup for the two-session concurrency check in scripts/test-full-replay-postgres.mjs.
\set ON_ERROR_STOP 1
SELECT set_config('linkbooks.trusted', 'on', false);
INSERT INTO auth.users (id, email) VALUES ('c2000000-0000-4000-8000-0000000000a1', 'owner@jd-concurrency.test');
INSERT INTO public.companies (id, name, country_code, base_currency, fiscal_year_end_month, fiscal_year_end_day, timezone, created_by)
  VALUES ('c2000000-0000-4000-8000-00000000c0a1', 'Concurrency Tenant', 'GB', 'GBP', 12, 31, 'UTC', 'c2000000-0000-4000-8000-0000000000a1');
INSERT INTO public.company_members (company_id, user_id, role, status)
  VALUES ('c2000000-0000-4000-8000-00000000c0a1', 'c2000000-0000-4000-8000-0000000000a1', 'owner', 'active');
INSERT INTO public.accounting_periods (company_id, name, start_date, end_date, status)
  VALUES ('c2000000-0000-4000-8000-00000000c0a1', 'Current', date_trunc('year', current_date)::date, (date_trunc('year', current_date) + interval '1 year - 1 day')::date, 'open');
INSERT INTO public.accounts (id, company_id, code, name, account_type, account_kind) VALUES
  ('c2000000-0000-4000-8000-0000000a0001', 'c2000000-0000-4000-8000-00000000c0a1', '1200', 'Bank', 'asset', 'bank'),
  ('c2000000-0000-4000-8000-0000000a0003', 'c2000000-0000-4000-8000-00000000c0a1', '6000', 'Repairs', 'expense', 'expense');
INSERT INTO public.journal_drafts (id, company_id, journal_date, memo, lines, created_by) VALUES
  ('c2000000-0000-4000-8000-0000000d0001', 'c2000000-0000-4000-8000-00000000c0a1', current_date, 'Concurrent', jsonb_build_array(
    jsonb_build_object('account_id', 'c2000000-0000-4000-8000-0000000a0003', 'debit_minor', 900, 'credit_minor', 0, 'description', null),
    jsonb_build_object('account_id', 'c2000000-0000-4000-8000-0000000a0001', 'debit_minor', 0, 'credit_minor', 900, 'description', null)),
   'c2000000-0000-4000-8000-0000000000a1');
