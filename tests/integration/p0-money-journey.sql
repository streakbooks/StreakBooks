-- First-release P0 money journey on the FULL migration replay, run as signed-in users through the
-- same RPCs and journal shapes the app uses:
--   company setup -> customer/supplier -> invoice draft + authorisation journal -> customer
--   receipt allocated to the invoice -> bill journal -> supplier payment journal -> trial balance,
--   profit and loss, balance sheet, AR/AP balances; idempotency, unbalanced and locked-period
--   refusals; and a second organisation that can see none of it.
\set ON_ERROR_STOP 1
SET client_min_messages = notice;
CREATE FUNCTION pg_temp.ok(_c boolean, _l text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF NOT coalesce(_c, false) THEN RAISE EXCEPTION 'FAIL %', _l; END IF; RAISE NOTICE 'PASS %', _l; END $$;
CREATE FUNCTION pg_temp.err(_sql text, _msg text, _l text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE _sql;
  EXCEPTION WHEN others THEN
    IF _msg IS NOT NULL AND position(lower(_msg) IN lower(SQLERRM)) = 0 THEN
      RAISE EXCEPTION 'FAIL %: expected "%" got % (%)', _l, _msg, SQLSTATE, SQLERRM;
    END IF;
    RAISE NOTICE 'PASS %', _l; RETURN;
  END;
  RAISE EXCEPTION 'FAIL %: expected an error but succeeded', _l;
END $$;
CREATE FUNCTION pg_temp.as_user(_uid uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated', 'aal', 'aal1',
    'session_id', ('e' || substr(_uid::text, 2))::uuid, 'iat', extract(epoch from now())::bigint)::text, false) $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, anon;
CREATE TEMP TABLE ids (k text PRIMARY KEY, v uuid);
GRANT SELECT, INSERT, UPDATE ON ids TO authenticated;

SELECT set_config('linkbooks.trusted', 'on', false);
INSERT INTO auth.users (id, email) VALUES
  ('db000000-0000-4000-8000-0000000000a1', 'owner-a@journey.test'),
  ('db000000-0000-4000-8000-0000000000b1', 'owner-b@journey.test');
INSERT INTO auth.sessions (id, user_id, aal)
  SELECT ('e' || substr(id::text, 2))::uuid, id, 'aal1' FROM auth.users WHERE email LIKE '%@journey.test';
SELECT set_config('linkbooks.trusted', 'off', false);

-- 1-2. Each owner creates an organisation; the chart of accounts and periods are seeded.
SET ROLE authenticated;
SELECT pg_temp.as_user('db000000-0000-4000-8000-0000000000b1');
INSERT INTO ids SELECT 'company_b', public.create_company('Journey Beta', 'GB', 'GBP', 12::smallint, 31::smallint, 'Europe/London', NULL);
SELECT pg_temp.as_user('db000000-0000-4000-8000-0000000000a1');
INSERT INTO ids SELECT 'company_a', public.create_company('Journey Alpha', 'GB', 'GBP', 12::smallint, 31::smallint, 'Europe/London', NULL);
INSERT INTO ids SELECT a.code, a.id FROM public.accounts a
 WHERE a.company_id = (SELECT v FROM ids WHERE k = 'company_a') AND a.code IN ('1000', '1100', '2000', '2100', '4000', '6000');
SELECT pg_temp.ok((SELECT count(*) FROM ids WHERE k IN ('1000', '1100', '2000', '2100', '4000', '6000')) = 6,
  'A new organisation gets a chart of accounts with bank, AR, AP, tax, sales and expense accounts');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM public.accounting_periods p WHERE p.company_id = (SELECT v FROM ids WHERE k = 'company_a')
  AND current_date BETWEEN p.start_date AND p.end_date), 'Accounting periods cover today');

-- 8. Customer and supplier.
INSERT INTO public.contacts (company_id, kind, name) VALUES
  ((SELECT v FROM ids WHERE k = 'company_a'), 'customer', 'Harbour Cafe'),
  ((SELECT v FROM ids WHERE k = 'company_a'), 'supplier', 'Paper Supplies Ltd');
INSERT INTO ids SELECT CASE c.kind::text WHEN 'customer' THEN 'customer' ELSE 'supplier' END, c.id FROM public.contacts c
 WHERE c.company_id = (SELECT v FROM ids WHERE k = 'company_a');

-- 9. Invoice: draft through the app's RPC, then the authorisation journal (DR AR 1,200 / CR sales 1,000 / CR tax 200).
INSERT INTO ids SELECT 'invoice', (public.save_sales_document_draft(jsonb_build_object(
  'kind', 'invoice', 'company_id', (SELECT v FROM ids WHERE k = 'company_a'), 'contact_id', (SELECT v FROM ids WHERE k = 'customer'),
  'doc_date', current_date, 'due_date', current_date + 14, 'currency_code', 'GBP',
  'lines', jsonb_build_array(jsonb_build_object('account_id', (SELECT v FROM ids WHERE k = '4000'), 'description', 'Catering',
    'quantity', 1, 'unit_price_minor', 100000, 'tax_rate_bps', 2000,
    'net_minor', 100000, 'tax_minor', 20000, 'gross_minor', 120000)))) ->> 'id')::uuid;
SELECT pg_temp.ok((SELECT total_minor = 120000 AND subtotal_minor = 100000 AND tax_minor = 20000 AND status = 'draft'
  FROM public.sales_invoices WHERE id = (SELECT v FROM ids WHERE k = 'invoice')),
  'The draft invoice stores exact integer totals');
CREATE TEMP TABLE invoice_payload AS SELECT jsonb_build_object(
  'company_id', (SELECT v FROM ids WHERE k = 'company_a'), 'journal_date', current_date, 'currency_code', 'GBP',
  'source_type', 'sales_invoice', 'source_id', (SELECT v FROM ids WHERE k = 'invoice'),
  'idempotency_key', 'sales_invoice:' || (SELECT v FROM ids WHERE k = 'invoice') || ':authorise',
  'lines', jsonb_build_array(
    jsonb_build_object('account_id', (SELECT v FROM ids WHERE k = '1100'), 'description', 'AR', 'debit_minor', 120000, 'credit_minor', 0),
    jsonb_build_object('account_id', (SELECT v FROM ids WHERE k = '4000'), 'description', 'Catering', 'debit_minor', 0, 'credit_minor', 100000),
    jsonb_build_object('account_id', (SELECT v FROM ids WHERE k = '2100'), 'description', 'Output tax', 'debit_minor', 0, 'credit_minor', 20000))) AS p;
GRANT SELECT ON invoice_payload TO authenticated;
INSERT INTO ids SELECT 'invoice_journal', public.post_journal((SELECT p FROM invoice_payload));
SELECT pg_temp.ok(public.post_journal((SELECT p FROM invoice_payload)) = (SELECT v FROM ids WHERE k = 'invoice_journal')
  AND (SELECT count(*) FROM public.journals j WHERE j.source_id = (SELECT v FROM ids WHERE k = 'invoice')) = 1,
  'Re-posting with the same idempotency key returns the same journal, never a second one');
UPDATE public.sales_invoices SET status = 'authorised', posted_journal_id = (SELECT v FROM ids WHERE k = 'invoice_journal'),
  authorised_at = now() WHERE id = (SELECT v FROM ids WHERE k = 'invoice') AND status = 'draft';

SELECT pg_temp.err($$SELECT public.post_journal(jsonb_build_object('company_id', (SELECT v FROM ids WHERE k = 'company_a'),
  'journal_date', current_date, 'currency_code', 'GBP', 'idempotency_key', 'unbalanced-1',
  'lines', jsonb_build_array(
    jsonb_build_object('account_id', (SELECT v FROM ids WHERE k = '1000'), 'debit_minor', 100, 'credit_minor', 0),
    jsonb_build_object('account_id', (SELECT v FROM ids WHERE k = '4000'), 'debit_minor', 0, 'credit_minor', 99))))$$,
  'balance', 'An unbalanced journal is refused');

-- 9. Receipt of 1,000 allocated to the invoice (partly paid, 200 outstanding).
SELECT pg_temp.err($$SELECT public.record_customer_receipt(jsonb_build_object('company_id', (SELECT v FROM ids WHERE k = 'company_a'),
  'contact_id', (SELECT v FROM ids WHERE k = 'customer'), 'receipt_date', current_date, 'currency_code', 'GBP',
  'bank_account_id', (SELECT v FROM ids WHERE k = '1000'), 'amount_minor', 130000,
  'allocations', jsonb_build_array(jsonb_build_object('invoice_id', (SELECT v FROM ids WHERE k = 'invoice'), 'amount_minor', 130000))))$$,
  'outstanding', 'A receipt cannot be allocated beyond the invoice''s outstanding balance');
SELECT pg_temp.ok(public.record_customer_receipt(jsonb_build_object('company_id', (SELECT v FROM ids WHERE k = 'company_a'),
  'contact_id', (SELECT v FROM ids WHERE k = 'customer'), 'receipt_date', current_date, 'currency_code', 'GBP',
  'bank_account_id', (SELECT v FROM ids WHERE k = '1000'), 'amount_minor', 100000, 'reference', 'BACS 1',
  'allocations', jsonb_build_array(jsonb_build_object('invoice_id', (SELECT v FROM ids WHERE k = 'invoice'), 'amount_minor', 100000))))
  IS NOT NULL, 'A customer receipt is recorded and allocated');
SELECT pg_temp.ok((SELECT amount_paid_minor = 100000 AND total_minor - amount_paid_minor - coalesce(amount_credited_minor, 0) = 20000
  FROM public.sales_invoices WHERE id = (SELECT v FROM ids WHERE k = 'invoice')),
  'The invoice shows 1,000 paid and 200 outstanding');

-- 10. Bill: saved, then its authorisation journal (DR expense 500 / CR AP 500) exactly as the purchases engine
-- posts it, then a supplier payment allocated to the bill through record_supplier_payment.
INSERT INTO public.purchase_bills (company_id, contact_id, bill_number, bill_date, due_date, currency_code, status,
  subtotal_minor, tax_minor, total_minor, created_by)
VALUES ((SELECT v FROM ids WHERE k = 'company_a'), (SELECT v FROM ids WHERE k = 'supplier'), 'PS-1001', current_date,
  current_date + 30, 'GBP', 'draft', 50000, 0, 50000, auth.uid());
INSERT INTO ids SELECT 'bill', b.id FROM public.purchase_bills b WHERE b.company_id = (SELECT v FROM ids WHERE k = 'company_a');
INSERT INTO public.purchase_bill_lines (company_id, bill_id, line_no, description, account_id, quantity, unit_price_minor,
  net_minor, tax_minor)
VALUES ((SELECT v FROM ids WHERE k = 'company_a'), (SELECT v FROM ids WHERE k = 'bill'), 1, 'Paper', (SELECT v FROM ids WHERE k = '6000'),
  1, 50000, 50000, 0);
INSERT INTO ids SELECT 'bill_journal', public.post_journal(jsonb_build_object('company_id', (SELECT v FROM ids WHERE k = 'company_a'),
  'journal_date', current_date, 'currency_code', 'GBP', 'source_type', 'purchase_bill', 'source_id', (SELECT v FROM ids WHERE k = 'bill'),
  'idempotency_key', 'purchase_bill:' || (SELECT v FROM ids WHERE k = 'bill') || ':authorise',
  'lines', jsonb_build_array(
    jsonb_build_object('account_id', (SELECT v FROM ids WHERE k = '6000'), 'description', 'Paper', 'debit_minor', 50000, 'credit_minor', 0),
    jsonb_build_object('account_id', (SELECT v FROM ids WHERE k = '2000'), 'description', 'AP', 'debit_minor', 0, 'credit_minor', 50000))));
UPDATE public.purchase_bills SET status = 'authorised', posted_journal_id = (SELECT v FROM ids WHERE k = 'bill_journal')
 WHERE id = (SELECT v FROM ids WHERE k = 'bill') AND status = 'draft';
SELECT pg_temp.ok((SELECT status::text FROM public.purchase_bills WHERE id = (SELECT v FROM ids WHERE k = 'bill')) = 'authorised',
  'A bill is authorised with its journal');
SELECT pg_temp.ok(public.record_supplier_payment(jsonb_build_object('company_id', (SELECT v FROM ids WHERE k = 'company_a'),
  'contact_id', (SELECT v FROM ids WHERE k = 'supplier'), 'payment_date', current_date, 'currency_code', 'GBP',
  'bank_account_id', (SELECT v FROM ids WHERE k = '1000'), 'amount_minor', 50000, 'reference', 'Faster payment',
  'idempotency_key', 'journey-supplier-payment-1',
  'allocations', jsonb_build_array(jsonb_build_object('bill_id', (SELECT v FROM ids WHERE k = 'bill'), 'amount_minor', 50000))))
  IS NOT NULL, 'A supplier payment is recorded and allocated to the bill');
SELECT pg_temp.ok((SELECT amount_paid_minor = 50000 AND status::text = 'paid' FROM public.purchase_bills
  WHERE id = (SELECT v FROM ids WHERE k = 'bill')), 'The bill is fully paid');

-- 11-12. Reports from the posted ledger.
CREATE TEMP TABLE tb AS
SELECT a.code, a.account_type::text AS type, b.debit_minor, b.credit_minor
  FROM public.ledger_balances((SELECT v FROM ids WHERE k = 'company_a'), date_trunc('year', current_date)::date, current_date, true) b
  JOIN public.accounts a ON a.id = b.account_id;
GRANT SELECT ON tb TO authenticated;
SELECT pg_temp.ok((SELECT sum(debit_minor) = sum(credit_minor) FROM tb), 'The trial balance balances');
SELECT pg_temp.ok((SELECT debit_minor - credit_minor FROM tb WHERE code = '1000') = 50000
  AND (SELECT debit_minor - credit_minor FROM tb WHERE code = '1100') = 20000
  AND (SELECT credit_minor - debit_minor FROM tb WHERE code = '2000') = 0
  AND (SELECT credit_minor - debit_minor FROM tb WHERE code = '2100') = 20000,
  'Bank 500, receivables 200 (the open invoice), payables 0 and tax payable 200');
SELECT pg_temp.ok((SELECT sum(credit_minor - debit_minor) FROM tb WHERE type = 'income') = 100000
  AND (SELECT sum(debit_minor - credit_minor) FROM tb WHERE type = 'expense') = 50000,
  'Profit and loss: sales 1,000 less expenses 500 = profit 500');
SELECT pg_temp.ok((SELECT sum(debit_minor - credit_minor) FROM tb WHERE type = 'asset')
  = (SELECT sum(credit_minor - debit_minor) FROM tb WHERE type IN ('liability', 'equity'))
    + (SELECT sum(credit_minor - debit_minor) FROM tb WHERE type IN ('income', 'expense')),
  'Balance sheet: assets equal liabilities plus equity plus current-year profit');
SELECT pg_temp.ok((SELECT sum(debit_minor) FROM public.report_filtered_balances((SELECT v FROM ids WHERE k = 'company_a'),
  date_trunc('year', current_date)::date, current_date, '{"logic":"and","clauses":[]}'::jsonb)) = (SELECT sum(debit_minor) FROM tb),
  'The report engine reads the same posted ledger');

-- Period rules: a closed period refuses postings.
RESET ROLE;
SELECT set_config('linkbooks.trusted', 'on', false);
UPDATE public.accounting_periods SET status = 'closed'
 WHERE company_id = (SELECT v FROM ids WHERE k = 'company_a') AND current_date - 400 BETWEEN start_date AND end_date;
SELECT set_config('linkbooks.trusted', 'off', false);
SET ROLE authenticated;
SELECT pg_temp.err($$SELECT public.post_journal(jsonb_build_object('company_id', (SELECT v FROM ids WHERE k = 'company_a'),
  'journal_date', current_date - 400, 'currency_code', 'GBP', 'idempotency_key', 'closed-period-1',
  'lines', jsonb_build_array(
    jsonb_build_object('account_id', (SELECT v FROM ids WHERE k = '6000'), 'debit_minor', 100, 'credit_minor', 0),
    jsonb_build_object('account_id', (SELECT v FROM ids WHERE k = '1000'), 'debit_minor', 0, 'credit_minor', 100))))$$,
  'period', 'Posting into a closed or missing period is refused');

-- 13. Tenant isolation: the second organisation's owner sees and changes nothing of the first.
SELECT pg_temp.as_user('db000000-0000-4000-8000-0000000000b1');
SELECT pg_temp.ok((SELECT count(*) FROM public.sales_invoices WHERE company_id = (SELECT v FROM ids WHERE k = 'company_a')) = 0
  AND (SELECT count(*) FROM public.journals WHERE company_id = (SELECT v FROM ids WHERE k = 'company_a')) = 0
  AND (SELECT count(*) FROM public.journal_lines l JOIN public.accounts a ON a.id = l.account_id
        WHERE a.company_id = (SELECT v FROM ids WHERE k = 'company_a')) = 0
  AND (SELECT count(*) FROM public.contacts WHERE company_id = (SELECT v FROM ids WHERE k = 'company_a')) = 0
  AND (SELECT count(*) FROM public.accounts WHERE company_id = (SELECT v FROM ids WHERE k = 'company_a')) = 0,
  'Another organisation cannot read invoices, journals, ledger lines, contacts or accounts');
SELECT pg_temp.err($$SELECT public.post_journal(jsonb_build_object('company_id', (SELECT v FROM ids WHERE k = 'company_a'),
  'journal_date', current_date, 'currency_code', 'GBP', 'idempotency_key', 'cross-tenant-1',
  'lines', jsonb_build_array(
    jsonb_build_object('account_id', (SELECT v FROM ids WHERE k = '6000'), 'debit_minor', 100, 'credit_minor', 0),
    jsonb_build_object('account_id', (SELECT v FROM ids WHERE k = '1000'), 'debit_minor', 0, 'credit_minor', 100))))$$,
  'access', 'Another organisation cannot post to this ledger');
SELECT pg_temp.err($$SELECT public.record_customer_receipt(jsonb_build_object('company_id', (SELECT v FROM ids WHERE k = 'company_a'),
  'contact_id', (SELECT v FROM ids WHERE k = 'customer'), 'receipt_date', current_date, 'currency_code', 'GBP',
  'bank_account_id', (SELECT v FROM ids WHERE k = '1000'), 'amount_minor', 100, 'allocations', '[]'::jsonb))$$,
  'access', 'Another organisation cannot record receipts here');
RESET ROLE;
CREATE TEMP TABLE before_status AS SELECT status::text AS s FROM public.sales_invoices WHERE id = (SELECT v FROM ids WHERE k = 'invoice');
GRANT SELECT ON before_status TO authenticated;
SET ROLE authenticated;
CREATE TEMP TABLE cross_update AS SELECT 0 AS n;
GRANT SELECT, UPDATE ON cross_update TO authenticated;
WITH u AS (UPDATE public.sales_invoices SET status = 'void' WHERE id = (SELECT v FROM ids WHERE k = 'invoice') RETURNING 1)
UPDATE cross_update SET n = (SELECT count(*) FROM u);
RESET ROLE;
SELECT pg_temp.ok((SELECT n FROM cross_update) = 0
  AND (SELECT status::text FROM public.sales_invoices WHERE id = (SELECT v FROM ids WHERE k = 'invoice')) = (SELECT s FROM before_status),
  'Another organisation cannot change an invoice (0 rows updated, status unchanged)');
SET ROLE authenticated;
SELECT pg_temp.err($$SELECT * FROM public.ledger_balances((SELECT v FROM ids WHERE k = 'company_a'),
  date_trunc('year', current_date)::date, current_date, true)$$, 'access', 'Another organisation cannot run this ledger''s reports');
RESET ROLE;
