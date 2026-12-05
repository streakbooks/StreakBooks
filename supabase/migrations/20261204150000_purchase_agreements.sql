-- Blanket purchasing agreements and reusable purchase templates.
-- Agreements do not post journals; each released purchase order remains a draft.
CREATE UNIQUE INDEX IF NOT EXISTS contacts_company_id_purchase_key ON public.contacts(company_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS purchase_orders_company_id_purchase_key ON public.purchase_orders(company_id,id);

CREATE TABLE public.purchase_agreements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  agreement_number text NOT NULL,
  request_id uuid NOT NULL,
  request_fingerprint text NOT NULL,
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 3 AND 160),
  agreement_type text NOT NULL CHECK (agreement_type IN ('blanket','template')),
  supplier_id uuid,
  currency_code text NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  valid_from date NOT NULL,
  valid_until date NOT NULL CHECK (valid_until >= valid_from),
  terms text NOT NULL DEFAULT '' CHECK (length(terms) <= 4000),
  lines jsonb NOT NULL CHECK (jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) BETWEEN 1 AND 200),
  subtotal_minor bigint NOT NULL CHECK (subtotal_minor >= 0),
  tax_minor bigint NOT NULL CHECK (tax_minor >= 0),
  total_minor bigint NOT NULL CHECK (total_minor = subtotal_minor + tax_minor),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','closed','cancelled')),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  activated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  activated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id,id),
  UNIQUE (company_id,agreement_number),
  UNIQUE (company_id,request_id),
  CHECK ((agreement_type = 'blanket') = (supplier_id IS NOT NULL)),
  FOREIGN KEY (company_id,supplier_id) REFERENCES public.contacts(company_id,id) ON DELETE RESTRICT
);
CREATE INDEX purchase_agreements_company_status ON public.purchase_agreements(company_id,status,valid_until,id);
ALTER TABLE public.purchase_agreements ENABLE ROW LEVEL SECURITY;
CREATE POLICY purchase_agreements_read ON public.purchase_agreements FOR SELECT TO authenticated
 USING (public.has_company_permission(company_id,'purchases.view'));
REVOKE ALL ON public.purchase_agreements FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.purchase_agreements TO authenticated;
CREATE TRIGGER purchase_agreements_write_guard BEFORE INSERT OR UPDATE OR DELETE ON public.purchase_agreements
 FOR EACH ROW EXECUTE FUNCTION private.platform_write_guard('purchases');

CREATE TABLE public.purchase_agreement_releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  agreement_id uuid NOT NULL,
  request_id uuid NOT NULL,
  request_fingerprint text NOT NULL,
  supplier_id uuid NOT NULL,
  purchase_order_id uuid NOT NULL,
  lines jsonb NOT NULL CHECK (jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) BETWEEN 1 AND 200),
  total_minor bigint NOT NULL CHECK (total_minor >= 0),
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id,id),
  UNIQUE (company_id,request_id),
  UNIQUE (company_id,purchase_order_id),
  FOREIGN KEY (company_id,agreement_id) REFERENCES public.purchase_agreements(company_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id,supplier_id) REFERENCES public.contacts(company_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id,purchase_order_id) REFERENCES public.purchase_orders(company_id,id) ON DELETE RESTRICT
);
CREATE INDEX purchase_agreement_releases_history ON public.purchase_agreement_releases(company_id,agreement_id,created_at DESC,id);
ALTER TABLE public.purchase_agreement_releases ENABLE ROW LEVEL SECURITY;
CREATE POLICY purchase_agreement_releases_read ON public.purchase_agreement_releases FOR SELECT TO authenticated
 USING (public.has_company_permission(company_id,'purchases.view'));
REVOKE ALL ON public.purchase_agreement_releases FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.purchase_agreement_releases TO authenticated;
CREATE TRIGGER purchase_agreement_releases_write_guard BEFORE INSERT OR UPDATE OR DELETE ON public.purchase_agreement_releases
 FOR EACH ROW EXECUTE FUNCTION private.platform_write_guard('purchases');

CREATE TABLE public.purchase_agreement_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  agreement_id uuid NOT NULL,
  action text NOT NULL CHECK (length(action) BETWEEN 1 AND 80),
  actor_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  details jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id,agreement_id) REFERENCES public.purchase_agreements(company_id,id) ON DELETE RESTRICT
);
CREATE INDEX purchase_agreement_events_history ON public.purchase_agreement_events(company_id,agreement_id,created_at DESC,id);
ALTER TABLE public.purchase_agreement_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY purchase_agreement_events_read ON public.purchase_agreement_events FOR SELECT TO authenticated
 USING (public.has_company_permission(company_id,'purchases.view'));
REVOKE ALL ON public.purchase_agreement_events FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.purchase_agreement_events TO authenticated;
CREATE TRIGGER purchase_agreement_events_write_guard BEFORE INSERT OR UPDATE OR DELETE ON public.purchase_agreement_events
 FOR EACH ROW EXECUTE FUNCTION private.platform_write_guard('purchases');

COMMENT ON TABLE public.purchase_agreements IS 'Tenant-scoped blanket purchasing agreements and reusable order templates; all writes use permission-checked RPCs.';
COMMENT ON TABLE public.purchase_agreement_releases IS 'Immutable links from agreement releases to draft purchase orders.';
COMMENT ON TABLE public.purchase_agreement_events IS 'Append-only agreement lifecycle audit history.';

CREATE OR REPLACE FUNCTION private.save_purchase_agreement(_company uuid,_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 a public.purchase_agreements;
 aid uuid:=nullif(_payload->>'id','')::uuid;
 request uuid:=nullif(_payload->>'requestId','')::uuid;
 fingerprint text:=md5(_payload::text);
 computed jsonb;
 v_title text:=trim(coalesce(_payload->>'title',''));
 v_kind text:=coalesce(_payload->>'agreementType','');
 v_supplier uuid:=nullif(_payload->>'supplierId','')::uuid;
 v_currency text:=upper(trim(coalesce(_payload->>'currencyCode','')));
 v_starts date:=nullif(_payload->>'validFrom','')::date;
 v_ends date:=nullif(_payload->>'validUntil','')::date;
 v_terms text:=coalesce(_payload->>'terms','');
BEGIN
 IF auth.uid() IS NULL OR NOT public.has_company_permission(_company,'purchases.draft') THEN
  RAISE EXCEPTION 'Purchase access denied' USING ERRCODE='42501';
 END IF;
 PERFORM pg_advisory_xact_lock_shared(hashtextextended(_company::text||':workflow-reset',0));
 IF aid IS NULL THEN
  IF request IS NULL THEN RAISE EXCEPTION 'Request ID required'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(_company::text||':agreement:'||request::text,0));
  SELECT * INTO a FROM public.purchase_agreements WHERE company_id=_company AND request_id=request;
  IF FOUND THEN
   IF a.request_fingerprint IS DISTINCT FROM fingerprint THEN RAISE EXCEPTION 'Request ID already used with different agreement data'; END IF;
   RETURN to_jsonb(a);
  END IF;
 ELSE
  SELECT * INTO a FROM public.purchase_agreements WHERE company_id=_company AND id=aid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Agreement not found'; END IF;
  IF a.version IS DISTINCT FROM (_payload->>'version')::bigint THEN RAISE EXCEPTION 'Agreement changed; reload first' USING ERRCODE='40001'; END IF;
  IF a.status<>'draft' THEN RAISE EXCEPTION 'Only draft agreements can be edited'; END IF;
 END IF;
 IF jsonb_typeof(_payload) IS DISTINCT FROM 'object' OR length(v_title) NOT BETWEEN 3 AND 160
  OR v_kind NOT IN ('blanket','template') OR (v_kind='blanket')<>(v_supplier IS NOT NULL)
  OR v_currency !~ '^[A-Z]{3}$' OR v_starts IS NULL OR v_ends IS NULL OR v_ends<v_starts OR length(v_terms)>4000 THEN
  RAISE EXCEPTION 'Invalid purchase agreement';
 END IF;
 IF v_supplier IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.contacts c WHERE c.company_id=_company AND c.id=v_supplier AND c.kind::text IN ('supplier','both') AND c.is_active) THEN
  RAISE EXCEPTION 'Choose an active supplier in this organisation';
 END IF;
 computed:=private.workflow_order_lines(_company,_payload->'lines');
 IF aid IS NULL THEN
  INSERT INTO public.document_sequences(company_id,document_type,prefix,next_number,padding)
   VALUES(_company,'purchase_agreement','AGR-',1,6) ON CONFLICT(company_id,document_type) DO NOTHING;
  INSERT INTO public.purchase_agreements(company_id,agreement_number,request_id,request_fingerprint,title,agreement_type,supplier_id,currency_code,valid_from,valid_until,terms,lines,subtotal_minor,tax_minor,total_minor,created_by)
  VALUES(_company,public.allocate_document_number(_company,'purchase_agreement'),request,fingerprint,v_title,v_kind,v_supplier,v_currency,v_starts,v_ends,v_terms,_payload->'lines',(computed->>'subtotal_minor')::bigint,(computed->>'tax_minor')::bigint,(computed->>'total_minor')::bigint,auth.uid()) RETURNING * INTO a;
 ELSE
  UPDATE public.purchase_agreements SET title=v_title,agreement_type=v_kind,supplier_id=v_supplier,currency_code=v_currency,valid_from=v_starts,valid_until=v_ends,terms=v_terms,lines=_payload->'lines',subtotal_minor=(computed->>'subtotal_minor')::bigint,tax_minor=(computed->>'tax_minor')::bigint,total_minor=(computed->>'total_minor')::bigint,version=version+1,updated_at=now()
   WHERE company_id=_company AND id=aid RETURNING * INTO a;
 END IF;
 INSERT INTO public.purchase_agreement_events(company_id,agreement_id,action,actor_user_id,details)
  VALUES(_company,a.id,CASE WHEN aid IS NULL THEN 'created' ELSE 'updated' END,auth.uid(),jsonb_build_object('version',a.version,'type',a.agreement_type));
 PERFORM public.record_audit_event(_company,CASE WHEN aid IS NULL THEN 'purchase_agreement_created' ELSE 'purchase_agreement_updated' END,'purchase_agreement',a.id,jsonb_build_object('version',a.version,'type',a.agreement_type));
 RETURN to_jsonb(a);
END $$;

CREATE OR REPLACE FUNCTION private.manage_purchase_agreement(_company uuid,_id uuid,_version bigint,_action text,_payload jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 a public.purchase_agreements;
 rel public.purchase_agreement_releases;
 prior public.purchase_agreement_releases;
 request uuid:=nullif(_payload->>'requestId','')::uuid;
 supplier uuid:=nullif(_payload->>'supplierId','')::uuid;
 source jsonb;
 po_lines jsonb;
 computed jsonb;
 po jsonb;
 order_input_lines jsonb;
 item record;
 used numeric;
 remaining numeric;
 line_index integer;
 requested_quantity numeric;
BEGIN
 IF auth.uid() IS NULL OR NOT public.has_company_permission(_company,CASE WHEN _action='activate' THEN 'purchases.authorise' ELSE 'purchases.draft' END) THEN
  RAISE EXCEPTION 'Purchase access denied' USING ERRCODE='42501';
 END IF;
 IF _action NOT IN ('activate','release','close','cancel') OR jsonb_typeof(coalesce(_payload,'{}'::jsonb)) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid agreement action'; END IF;
 PERFORM pg_advisory_xact_lock_shared(hashtextextended(_company::text||':workflow-reset',0));
 SELECT * INTO a FROM public.purchase_agreements WHERE company_id=_company AND id=_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Agreement not found'; END IF;
 IF _action='release' AND request IS NULL THEN RAISE EXCEPTION 'Release request ID required'; END IF;
 IF _action='release' THEN
  SELECT * INTO prior FROM public.purchase_agreement_releases WHERE company_id=_company AND request_id=request;
  IF FOUND THEN
   IF prior.agreement_id<>_id THEN RAISE EXCEPTION 'Request ID belongs to another agreement'; END IF;
   IF prior.request_fingerprint IS DISTINCT FROM md5(_payload::text) THEN RAISE EXCEPTION 'Release request ID was reused with different quantities'; END IF;
   RETURN jsonb_build_object('agreement',to_jsonb(a),'release',to_jsonb(prior),'purchase_order_id',prior.purchase_order_id);
  END IF;
 END IF;
 IF _version IS NULL OR a.version IS DISTINCT FROM _version THEN RAISE EXCEPTION 'Agreement changed; reload first' USING ERRCODE='40001'; END IF;
 IF _action='activate' AND a.status='draft' THEN
  IF a.valid_until<current_date THEN RAISE EXCEPTION 'Expired agreements cannot be activated'; END IF;
  IF a.created_by=auth.uid() THEN RAISE EXCEPTION 'A different authorised person must activate this agreement' USING ERRCODE='42501'; END IF;
  UPDATE public.purchase_agreements SET status='active',activated_by=auth.uid(),activated_at=now(),version=version+1,updated_at=now() WHERE company_id=_company AND id=_id RETURNING * INTO a;
  INSERT INTO public.purchase_agreement_events(company_id,agreement_id,action,actor_user_id) VALUES(_company,_id,'activated',auth.uid());
 ELSIF _action='release' AND a.status='active' AND current_date BETWEEN a.valid_from AND a.valid_until THEN
  IF a.agreement_type='blanket' THEN supplier:=a.supplier_id; END IF;
  IF supplier IS NULL OR NOT EXISTS(SELECT 1 FROM public.contacts c WHERE c.company_id=_company AND c.id=supplier AND c.kind::text IN ('supplier','both') AND c.is_active) THEN
   RAISE EXCEPTION 'Choose an active supplier in this organisation';
  END IF;
  IF jsonb_typeof(_payload->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(_payload->'lines') NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Select at least one agreement line'; END IF;
  po_lines:='[]'::jsonb;
  FOR item IN SELECT value FROM jsonb_array_elements(_payload->'lines') LOOP
   line_index:=(item.value->>'lineIndex')::integer;
   requested_quantity:=(item.value->>'quantity')::numeric;
   IF line_index IS NULL OR requested_quantity IS NULL OR line_index<0 OR requested_quantity<=0 OR requested_quantity>1000000000 OR requested_quantity<>round(requested_quantity,6) THEN RAISE EXCEPTION 'Invalid release quantity'; END IF;
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(po_lines) AS existing(value) WHERE (existing.value->>'lineIndex')::integer=line_index) THEN RAISE EXCEPTION 'An agreement line can only be released once per order'; END IF;
   SELECT value INTO source FROM jsonb_array_elements(a.lines) WITH ORDINALITY l(value,n) WHERE n=line_index+1;
   IF source IS NULL THEN RAISE EXCEPTION 'Agreement line not found'; END IF;
   IF a.agreement_type='blanket' THEN
    SELECT coalesce(sum((released->>'quantity')::numeric),0) INTO used FROM public.purchase_agreement_releases pr CROSS JOIN LATERAL jsonb_array_elements(pr.lines) released WHERE pr.company_id=_company AND pr.agreement_id=_id AND (released->>'lineIndex')::integer=line_index;
    remaining:=(source->>'quantity')::numeric-used;
    IF requested_quantity>remaining THEN RAISE EXCEPTION 'Release quantity exceeds remaining blanket quantity'; END IF;
   END IF;
   po_lines:=po_lines||jsonb_build_array(jsonb_build_object('lineIndex',line_index,'description',source->>'description','accountId',source->>'accountId','quantity',requested_quantity,'unitPriceMinor',source->'unitPriceMinor','discountMinor',source->'discountMinor','taxRateBps',source->'taxRateBps'));
  END LOOP;
  SELECT jsonb_agg(x.value - 'lineIndex' ORDER BY x.ord) INTO order_input_lines FROM jsonb_array_elements(po_lines) WITH ORDINALITY AS x(value,ord);
  computed:=private.workflow_order_lines(_company,order_input_lines);
  po:=private.save_purchase_order_atomic(_company,jsonb_build_object('requestId',request,'contactId',supplier,'orderDate',current_date,'currencyCode',a.currency_code,'memo',left(a.agreement_number||': '||a.title,500),'lines',order_input_lines));
  INSERT INTO public.purchase_agreement_releases(company_id,agreement_id,request_id,request_fingerprint,supplier_id,purchase_order_id,lines,total_minor,created_by)
   VALUES(_company,_id,request,md5(_payload::text),supplier,(po->>'id')::uuid,po_lines,(computed->>'total_minor')::bigint,auth.uid()) RETURNING * INTO rel;
  UPDATE public.purchase_agreements SET version=version+1,updated_at=now() WHERE company_id=_company AND id=_id RETURNING * INTO a;
  INSERT INTO public.purchase_agreement_events(company_id,agreement_id,action,actor_user_id,details) VALUES(_company,_id,'released',auth.uid(),jsonb_build_object('release_id',rel.id,'purchase_order_id',rel.purchase_order_id,'total_minor',rel.total_minor));
  RETURN jsonb_build_object('agreement',to_jsonb(a),'release',to_jsonb(rel),'purchase_order_id',rel.purchase_order_id);
 ELSIF _action='close' AND a.status='active' THEN
  UPDATE public.purchase_agreements SET status='closed',version=version+1,updated_at=now() WHERE company_id=_company AND id=_id RETURNING * INTO a;
  INSERT INTO public.purchase_agreement_events(company_id,agreement_id,action,actor_user_id) VALUES(_company,_id,'closed',auth.uid());
 ELSIF _action='cancel' AND a.status='draft' THEN
  UPDATE public.purchase_agreements SET status='cancelled',version=version+1,updated_at=now() WHERE company_id=_company AND id=_id RETURNING * INTO a;
  INSERT INTO public.purchase_agreement_events(company_id,agreement_id,action,actor_user_id) VALUES(_company,_id,'cancelled',auth.uid());
 ELSE RAISE EXCEPTION 'This agreement action is not allowed';
 END IF;
 PERFORM public.record_audit_event(_company,'purchase_agreement_'||_action,'purchase_agreement',a.id,jsonb_build_object('status',a.status,'version',a.version));
 RETURN jsonb_build_object('agreement',to_jsonb(a));
END $$;

CREATE OR REPLACE FUNCTION public.save_purchase_agreement(_company uuid,_payload jsonb)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT private.save_purchase_agreement(_company,_payload) $$;
CREATE OR REPLACE FUNCTION public.manage_purchase_agreement(_company uuid,_id uuid,_version bigint,_action text,_payload jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT private.manage_purchase_agreement(_company,_id,_version,_action,_payload) $$;
REVOKE ALL ON FUNCTION private.save_purchase_agreement(uuid,jsonb),public.save_purchase_agreement(uuid,jsonb),private.manage_purchase_agreement(uuid,uuid,bigint,text,jsonb),public.manage_purchase_agreement(uuid,uuid,bigint,text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.save_purchase_agreement(uuid,jsonb),public.save_purchase_agreement(uuid,jsonb),private.manage_purchase_agreement(uuid,uuid,bigint,text,jsonb),public.manage_purchase_agreement(uuid,uuid,bigint,text,jsonb) TO authenticated;

-- Extend the existing guarded demo reset to clear these dependencies before the
-- purchase-order purge. The original helper remains the owner of all prior cleanup.
ALTER FUNCTION private.reset_demo_company_with_workflows(uuid) RENAME TO reset_demo_company_before_agreements;
REVOKE ALL ON FUNCTION private.reset_demo_company_before_agreements(uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION private.reset_demo_company_with_workflows(_company uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT public.has_company_permission(_company,'demo.reset') THEN RAISE EXCEPTION 'Demo reset access denied' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(_company::text||':workflow-reset',0));
 IF NOT EXISTS(SELECT 1 FROM public.companies WHERE id=_company AND is_demo) THEN RAISE EXCEPTION 'Reset denied: company is not a demo company'; END IF;
 INSERT INTO private.po_reset_context(transaction_id,company_id) VALUES(txid_current(),_company);
 DELETE FROM public.purchase_agreement_releases WHERE company_id=_company;
 DELETE FROM public.purchase_agreement_events WHERE company_id=_company;
 DELETE FROM public.purchase_agreements WHERE company_id=_company;
 DELETE FROM public.purchase_rfq_events WHERE company_id=_company;
 DELETE FROM public.purchase_rfq_quotes WHERE company_id=_company;
 DELETE FROM public.purchase_rfqs WHERE company_id=_company;
 DELETE FROM private.po_reset_context WHERE transaction_id=txid_current() AND company_id=_company;
 PERFORM private.reset_demo_company_before_agreements(_company);
END $$;
CREATE OR REPLACE FUNCTION public.reset_demo_company(_company_id uuid)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT private.reset_demo_company_with_workflows(_company_id) $$;
REVOKE ALL ON FUNCTION private.reset_demo_company_with_workflows(uuid),public.reset_demo_company(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.reset_demo_company_with_workflows(uuid),public.reset_demo_company(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
