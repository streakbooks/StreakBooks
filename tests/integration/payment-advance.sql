RESET ROLE;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001"}',false);
DO $$ DECLARE c uuid:='10000000-0000-4000-8000-000000000001'; bill uuid:=gen_random_uuid(); j uuid;
BEGIN
 INSERT INTO public.purchase_bills(id,company_id,contact_id,bill_date,due_date,currency_code,status,total_minor,fx_rate_to_base,created_by,bill_number)
 VALUES(bill,c,'30000000-0000-4000-8000-000000000001','2026-11-08','2026-11-30','USD','authorised',10000,0.80,auth.uid(),'ADV-USD');
 j:=public.post_journal(jsonb_build_object('company_id',c,'journal_date','2026-11-08','currency_code','GBP','fx_rate_to_base',1,
 'source_type','purchase_bill','source_id',bill,'memo','Advance settlement test','idempotency_key','advance-bill',
 'lines','[{"account_id":"20000000-0000-4000-8000-000000000001","debit_minor":8000,"credit_minor":0},{"account_id":"20000000-0000-4000-8000-000000000002","debit_minor":0,"credit_minor":8000}]'::jsonb));
 UPDATE public.purchase_bills SET posted_journal_id=j WHERE id=bill;
END $$;
SET ROLE authenticated;
DO $$ DECLARE c uuid:='10000000-0000-4000-8000-000000000001'; p uuid; bill uuid; result jsonb;
BEGIN
 SELECT id INTO STRICT bill FROM public.purchase_bills WHERE company_id=c AND bill_number='ADV-USD';
 result:=public.record_supplier_payment(jsonb_build_object('company_id',c,'contact_id','30000000-0000-4000-8000-000000000001',
 'bank_account_id','20000000-0000-4000-8000-000000000099','payment_date','2026-11-10','currency_code','USD',
 'fx_rate_to_base',0.75,'reference','USD-ADV','amount_minor',10000,'idempotency_key','advance-usd','allocations','[]'::jsonb));
 p:=(result->>'id')::uuid;
 PERFORM public.po_test_assert(result->>'unallocated_minor'='10000','foreign advance starts fully unapplied');
 PERFORM public.allocate_supplier_payment_atomic(c,p,10000,jsonb_build_array(jsonb_build_object('billId',bill,'amountMinor',4000)));
 PERFORM public.allocate_supplier_payment_atomic(c,p,6000,jsonb_build_array(jsonb_build_object('billId',bill,'amountMinor',6000)));
 PERFORM public.po_test_assert((SELECT count(*)=2 AND sum(gain_loss_base_minor)=500 AND min(settlement_rate)=0.75 AND min(document_rate)=0.80 FROM public.fx_realised_postings WHERE document_id=bill),'later split settlement uses actual payment and bill rates');
 PERFORM public.po_test_assert((SELECT amount_paid_minor=10000 AND status='paid' FROM public.purchase_bills WHERE id=bill),'advance fully settles USD bill');
END $$;
RESET ROLE;
SELECT public.po_test_assert((SELECT count(*)=2 AND bool_and(j.journal_date=current_date) FROM public.fx_realised_postings f JOIN public.journals j ON j.id=f.journal_id JOIN public.purchase_bills b ON b.id=f.document_id WHERE b.bill_number='ADV-USD'),'FX posted on allocation date');
SET ROLE authenticated;
DO $$ DECLARE c uuid:='10000000-0000-4000-8000-000000000001'; p uuid; payload jsonb;
BEGIN
 SELECT id INTO STRICT p FROM public.supplier_payments WHERE reference='USD-ADV';
 payload:=jsonb_build_object('company_id',c,'payment_id',p,'reason','Advance reversed','void_date',current_date);
 PERFORM public.po_test_error(format('SELECT public.reverse_supplier_payment(%L)',payload||jsonb_build_object('void_date','2026-11-10')),'%cannot precede an allocation%','void cannot predate later settlement');
 PERFORM public.reverse_supplier_payment(payload);
 PERFORM public.po_test_assert(EXISTS(SELECT FROM public.purchase_bills WHERE bill_number='ADV-USD' AND amount_paid_minor=0 AND status='authorised'),'reversal reopens bill');
END $$;
RESET ROLE;
WITH ids AS (
 SELECT posted_journal_id AS id FROM public.supplier_payments WHERE reference='USD-ADV'
 UNION ALL SELECT void_journal_id FROM public.supplier_payments WHERE reference='USD-ADV'
 UNION ALL SELECT unnest(ARRAY[f.journal_id,f.reversal_journal_id]) FROM public.fx_realised_postings f JOIN public.purchase_bills b ON b.id=f.document_id WHERE b.bill_number='ADV-USD'
), balances AS (SELECT account_id,sum(debit_minor-credit_minor) net FROM public.journal_lines WHERE journal_id IN (SELECT id FROM ids) GROUP BY account_id)
SELECT public.po_test_assert((SELECT count(DISTINCT id)=6 FROM ids) AND (SELECT count(*)=3 AND bool_and(net=0) FROM balances),'advance and FX reversals clear bank AP and gain accounts');
