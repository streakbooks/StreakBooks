-- Isolated fixture contract for blanket agreements, reusable templates and releases.
INSERT INTO public.contacts(id,company_id,name,kind,is_active)
VALUES('30000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','Second fixture supplier','supplier',true);

DO $$
DECLARE
  company uuid:='10000000-0000-4000-8000-000000000001';
  supplier uuid:='30000000-0000-4000-8000-000000000001';
  supplier_two uuid:='30000000-0000-4000-8000-000000000004';
  account uuid:='20000000-0000-4000-8000-000000000001';
  actor uuid:='00000000-0000-4000-8000-000000000001';
  approver uuid:='00000000-0000-4000-8000-000000000003';
  request uuid:='80000000-0000-4000-8000-000000000001';
  release_request uuid:='80000000-0000-4000-8000-000000000002';
  template_request uuid:='80000000-0000-4000-8000-000000000003';
  template_release_one uuid:='80000000-0000-4000-8000-000000000004';
  template_release_two uuid:='80000000-0000-4000-8000-000000000005';
  rfq_request uuid:='80000000-0000-4000-8000-000000000006';
  lines jsonb:=jsonb_build_array(jsonb_build_object('description','Laptop stands','accountId','20000000-0000-4000-8000-000000000001','quantity',5,'unitPriceMinor',5000,'discountMinor',0,'taxRateBps',2000));
  payload jsonb;
  agreement jsonb;
  rfq jsonb;
  result jsonb;
  po_count integer;
  journals_before integer;
BEGIN
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
  payload:=jsonb_build_object('requestId',request,'title','Annual laptop stand pricing','agreementType','blanket','supplierId',supplier,'currencyCode','GBP','validFrom',current_date-1,'validUntil',current_date+60,'terms','Net 30','lines',lines);
  agreement:=public.save_purchase_agreement(company,payload);
  PERFORM public.po_test_assert(agreement->>'status'='draft','blanket agreement saved as draft');
  PERFORM public.po_test_assert((agreement->>'agreement_number') LIKE 'AGR-%','agreement has its own document prefix');
  PERFORM public.po_test_error(format('SELECT public.manage_purchase_agreement(%L,%L,%s,%L,%L)',company,agreement->>'id',(agreement->>'version')::bigint,'activate','{}'),'%different authorised person%','creator cannot activate own agreement');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',approver)::text,true);
  agreement:=public.manage_purchase_agreement(company,(agreement->>'id')::uuid,(agreement->>'version')::bigint,'activate','{}');
  PERFORM public.po_test_assert(agreement#>>'{agreement,status}'='active','independent approver activates blanket agreement');

  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
  SELECT count(*) INTO journals_before FROM public.journals;
  result:=public.manage_purchase_agreement(company,(agreement#>>'{agreement,id}')::uuid,(agreement#>>'{agreement,version}')::bigint,'release',jsonb_build_object('requestId',release_request,'lines',jsonb_build_array(jsonb_build_object('lineIndex',0,'quantity',3))));
  PERFORM public.po_test_assert(result->>'purchase_order_id' IS NOT NULL,'blanket release creates a linked purchase order');
  PERFORM public.po_test_assert((SELECT status::text='draft' FROM public.purchase_orders WHERE id=(result->>'purchase_order_id')::uuid),'released purchase order stays a draft');
  PERFORM public.po_test_assert((SELECT count(*) FROM public.journals)=journals_before,'agreement release does not post a journal');
  agreement:=public.manage_purchase_agreement(company,(agreement#>>'{agreement,id}')::uuid,(agreement#>>'{agreement,version}')::bigint,'release',jsonb_build_object('requestId',release_request,'lines',jsonb_build_array(jsonb_build_object('lineIndex',0,'quantity',3))));
  PERFORM public.po_test_assert(agreement->>'purchase_order_id'=result->>'purchase_order_id','release retry returns the same purchase order');
  PERFORM public.po_test_error(format('SELECT public.manage_purchase_agreement(%L,%L,%s,%L,%L)',company,result#>>'{agreement,id}',(result#>>'{agreement,version}')::bigint,'release',jsonb_build_object('requestId','80000000-0000-4000-8000-000000000006','lines',jsonb_build_array(jsonb_build_object('lineIndex',0,'quantity',3)) )::text),'%remaining blanket quantity%','blanket release cannot exceed remaining quantity');

  payload:=jsonb_build_object('requestId',template_request,'title','Standard office equipment template','agreementType','template','currencyCode','GBP','validFrom',current_date-1,'validUntil',current_date+60,'terms','Net 14','lines',lines);
  agreement:=public.save_purchase_agreement(company,payload);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',approver)::text,true);
  agreement:=public.manage_purchase_agreement(company,(agreement->>'id')::uuid,(agreement->>'version')::bigint,'activate','{}');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
  result:=public.manage_purchase_agreement(company,(agreement#>>'{agreement,id}')::uuid,(agreement#>>'{agreement,version}')::bigint,'release',jsonb_build_object('requestId',template_release_one,'supplierId',supplier,'lines',jsonb_build_array(jsonb_build_object('lineIndex',0,'quantity',7))));
  agreement:=public.manage_purchase_agreement(company,(result#>>'{agreement,id}')::uuid,(result#>>'{agreement,version}')::bigint,'release',jsonb_build_object('requestId',template_release_two,'supplierId',supplier_two,'lines',jsonb_build_array(jsonb_build_object('lineIndex',0,'quantity',9))));
  PERFORM public.po_test_assert((SELECT count(DISTINCT supplier_id)=2 FROM public.purchase_agreement_releases WHERE agreement_id=(agreement#>>'{agreement,id}')::uuid),'reusable template creates orders for multiple suppliers without a blanket cap');

  SELECT count(*) INTO po_count FROM public.purchase_agreement_releases WHERE company_id=company;
  PERFORM public.po_test_assert(po_count=3,'agreement release rows are tenant scoped and uniquely recorded');

  rfq:=public.save_purchase_rfq(company,jsonb_build_object('requestId',rfq_request,'title','Replacement laptop stands','requestedOn',current_date,'quoteDeadline',current_date+14,'currencyCode','GBP','lines',lines));
  rfq:=public.manage_purchase_rfq(company,(rfq->>'id')::uuid,(rfq->>'version')::bigint,'open',jsonb_build_object('supplierIds',jsonb_build_array(supplier)));
  PERFORM public.po_test_assert(rfq->>'status'='open' AND EXISTS(SELECT 1 FROM public.purchase_rfq_quotes WHERE rfq_id=(rfq->>'id')::uuid),'RFQ opening creates a supplier invitation record');
END $$;
