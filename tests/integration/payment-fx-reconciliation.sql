RESET ROLE;
INSERT INTO public.accounts(id,company_id,code,account_type) VALUES
 (gen_random_uuid(),'10000000-0000-4000-8000-000000000001','7700','income'),
 (gen_random_uuid(),'10000000-0000-4000-8000-000000000001','7710','expense');
INSERT INTO public.purchase_bills(id,company_id,contact_id,bill_date,due_date,currency_code,status,total_minor,fx_rate_to_base,created_by)
SELECT ('81000000-0000-4000-8000-00000000000'||i)::uuid,'10000000-0000-4000-8000-000000000001',
 '30000000-0000-4000-8000-000000000001','2026-11-05','2026-11-30','USD','authorised',10000,0.80,'00000000-0000-4000-8000-000000000001'
 FROM generate_series(1,2) i;
SET ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001"}',false);
DO $$
DECLARE c uuid:='10000000-0000-4000-8000-000000000001'; bill uuid; payload jsonb; result jsonb; delta integer;
BEGIN
 FOR i IN 1..2 LOOP
  bill:=('81000000-0000-4000-8000-00000000000'||i)::uuid;
  delta:=CASE WHEN i=1 THEN 500 ELSE -500 END;
  payload:=jsonb_build_object('company_id',c,'contact_id','30000000-0000-4000-8000-000000000001',
   'bank_account_id','20000000-0000-4000-8000-000000000099','payment_date','2026-11-10','currency_code','USD',
   'fx_rate_to_base',CASE WHEN i=1 THEN 0.75 ELSE 0.85 END,'reference','USD-FX-'||i,'amount_minor',10000,
   'idempotency_key','usd-payment-'||i,'allocations',jsonb_build_array(jsonb_build_object('bill_id',bill,'amount_minor',10000)));
  result:=public.record_supplier_payment(payload);
  PERFORM public.po_test_assert((result->>'realised_fx_minor')::integer=delta,'realised difference at settlement '||i);
  PERFORM public.po_test_assert(public.record_supplier_payment(payload)->>'journal_id'=result->>'journal_id','FX replay returns same journal '||i);
  PERFORM public.po_test_assert(EXISTS(SELECT FROM public.purchase_bills WHERE id=bill AND amount_paid_minor=10000 AND status='paid'),'USD bill settled in transaction currency '||i);
 END LOOP;
END $$;
RESET ROLE;
DO $$ DECLARE delta integer;
BEGIN
 FOR i IN 1..2 LOOP
  delta:=CASE WHEN i=1 THEN 500 ELSE -500 END;
  PERFORM public.po_test_assert((SELECT count(*)=3 AND sum(l.debit_minor)=sum(l.credit_minor)
    AND sum(l.debit_minor) FILTER(WHERE a.code='2000')=8000
    AND sum(l.credit_minor) FILTER(WHERE a.code='1000')=8000-delta
    AND sum(l.credit_minor-l.debit_minor) FILTER(WHERE a.code=CASE WHEN i=1 THEN '7700' ELSE '7710' END)=delta
    FROM public.supplier_payments p JOIN public.journals j ON j.id=p.posted_journal_id AND j.source_id=p.id
    JOIN public.journal_lines l ON l.journal_id=j.id JOIN public.accounts a ON a.id=l.account_id
    WHERE p.reference='USD-FX-'||i AND j.currency_code='GBP' AND p.currency_code='USD' AND p.realised_fx_minor=delta),
    'GBP ledger balances AP, bank and realised FX '||i);
 END LOOP;
END $$;
