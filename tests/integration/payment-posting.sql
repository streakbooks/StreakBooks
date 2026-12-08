SET ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001"}',false);
DO $$ DECLARE payload jsonb:='{"company_id":"10000000-0000-4000-8000-000000000001","contact_id":"30000000-0000-4000-8000-000000000001",
 "bank_account_id":"20000000-0000-4000-8000-000000000099","payment_date":"2026-11-10","currency_code":"GBP",
 "reference":"SPAY-2001","amount_minor":480000,"idempotency_key":"fixture-supplier-payment",
 "allocations":[{"bill_id":"80000000-0000-4000-8000-000000000009","amount_minor":480000}]}';
 result jsonb; replay jsonb;
BEGIN
 result:=public.record_supplier_payment(payload);
 replay:=public.record_supplier_payment(payload);
 PERFORM public.po_test_assert(replay->>'replayed'='true' AND replay->>'journal_id'=result->>'journal_id','payment replay returns original journal');
 PERFORM public.po_test_assert(EXISTS(SELECT FROM public.supplier_payments WHERE id=(result->>'id')::uuid AND status='paid' AND unallocated_minor=0 AND posted_journal_id=(result->>'journal_id')::uuid),'posting RPC links payment despite direct write denial');
 PERFORM public.po_test_assert(EXISTS(SELECT FROM public.purchase_bills WHERE id='80000000-0000-4000-8000-000000000009' AND amount_paid_minor=480000 AND status='paid'),'payment settles bill exactly once');
END $$;
RESET ROLE;
SELECT public.po_test_assert((SELECT count(*)=2 AND sum(l.debit_minor) FILTER(WHERE a.code='2000')=480000 AND sum(l.credit_minor) FILTER(WHERE a.code='1000')=480000
 FROM public.journal_lines l JOIN public.accounts a ON a.id=l.account_id JOIN public.supplier_payments p ON p.posted_journal_id=l.journal_id WHERE p.reference='SPAY-2001'),'supplier payment debits AP and credits bank once');
