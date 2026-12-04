-- RFQ/tender foundation. All mutations are routed through permission-checked atomic RPCs.
CREATE TABLE public.purchase_rfqs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  rfq_number text NOT NULL,
  request_id uuid NOT NULL,
  request_fingerprint text NOT NULL,
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 3 AND 160),
  justification text NOT NULL DEFAULT '' CHECK (length(justification) <= 4000),
  requested_on date NOT NULL,
  quote_deadline date NOT NULL CHECK (quote_deadline >= requested_on),
  required_on date CHECK (required_on IS NULL OR required_on >= requested_on),
  currency_code text NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  lines jsonb NOT NULL CHECK (jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) BETWEEN 1 AND 200),
  subtotal_minor bigint NOT NULL CHECK (subtotal_minor >= 0),
  tax_minor bigint NOT NULL CHECK (tax_minor >= 0),
  total_minor bigint NOT NULL CHECK (total_minor = subtotal_minor + tax_minor),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','open','awarded','cancelled')),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  opened_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  opened_at timestamptz,
  awarded_quote_id uuid,
  purchase_order_id uuid REFERENCES public.purchase_orders(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id,id),
  UNIQUE (company_id,rfq_number),
  UNIQUE (company_id,request_id),
  CHECK ((status = 'awarded') = (awarded_quote_id IS NOT NULL AND purchase_order_id IS NOT NULL))
);
CREATE INDEX purchase_rfqs_company_status ON public.purchase_rfqs(company_id,status,created_at DESC,id DESC);
ALTER TABLE public.purchase_rfqs ENABLE ROW LEVEL SECURITY;
CREATE POLICY purchase_rfqs_read ON public.purchase_rfqs FOR SELECT TO authenticated
 USING (public.has_company_permission(company_id,'purchases.view'));
REVOKE ALL ON public.purchase_rfqs FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.purchase_rfqs TO authenticated;
CREATE TRIGGER purchase_rfqs_write_guard BEFORE INSERT OR UPDATE OR DELETE ON public.purchase_rfqs
 FOR EACH ROW EXECUTE FUNCTION private.platform_write_guard('purchases');

CREATE TABLE public.purchase_rfq_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  rfq_id uuid NOT NULL,
  contact_id uuid NOT NULL REFERENCES public.contacts(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'awaiting_response' CHECK (status IN ('awaiting_response','quoted','declined','selected','not_selected')),
  supplier_reference text CHECK (length(supplier_reference) <= 200),
  currency_code text NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  lines jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) <= 200),
  subtotal_minor bigint NOT NULL DEFAULT 0 CHECK (subtotal_minor >= 0),
  tax_minor bigint NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  total_minor bigint NOT NULL DEFAULT 0 CHECK (total_minor = subtotal_minor + tax_minor),
  delivery_date date,
  valid_until date,
  supplier_note text NOT NULL DEFAULT '' CHECK (length(supplier_note) <= 4000),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  responded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id,id),
  UNIQUE (company_id,rfq_id,contact_id),
  FOREIGN KEY (company_id,rfq_id) REFERENCES public.purchase_rfqs(company_id,id) ON DELETE CASCADE,
  CHECK (valid_until IS NULL OR delivery_date IS NULL OR valid_until >= delivery_date)
);
CREATE INDEX purchase_rfq_quotes_compare ON public.purchase_rfq_quotes(company_id,rfq_id,status,total_minor,delivery_date);
ALTER TABLE public.purchase_rfq_quotes ENABLE ROW LEVEL SECURITY;
CREATE POLICY purchase_rfq_quotes_read ON public.purchase_rfq_quotes FOR SELECT TO authenticated
 USING (public.has_company_permission(company_id,'purchases.view'));
REVOKE ALL ON public.purchase_rfq_quotes FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.purchase_rfq_quotes TO authenticated;
CREATE TRIGGER purchase_rfq_quotes_write_guard BEFORE INSERT OR UPDATE OR DELETE ON public.purchase_rfq_quotes
 FOR EACH ROW EXECUTE FUNCTION private.platform_write_guard('purchases');

ALTER TABLE public.purchase_rfqs ADD CONSTRAINT purchase_rfqs_awarded_quote_fk
 FOREIGN KEY (company_id,awarded_quote_id) REFERENCES public.purchase_rfq_quotes(company_id,id) ON DELETE RESTRICT;

CREATE TABLE public.purchase_rfq_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  rfq_id uuid NOT NULL,
  quote_id uuid,
  action text NOT NULL CHECK (length(action) BETWEEN 1 AND 80),
  actor_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  details jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id,rfq_id) REFERENCES public.purchase_rfqs(company_id,id) ON DELETE CASCADE,
  FOREIGN KEY (company_id,quote_id) REFERENCES public.purchase_rfq_quotes(company_id,id) ON DELETE RESTRICT
);
CREATE INDEX purchase_rfq_events_history ON public.purchase_rfq_events(company_id,rfq_id,created_at DESC,id);
ALTER TABLE public.purchase_rfq_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY purchase_rfq_events_read ON public.purchase_rfq_events FOR SELECT TO authenticated
 USING (public.has_company_permission(company_id,'purchases.view'));
REVOKE ALL ON public.purchase_rfq_events FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.purchase_rfq_events TO authenticated;
CREATE TRIGGER purchase_rfq_events_write_guard BEFORE INSERT OR UPDATE OR DELETE ON public.purchase_rfq_events
 FOR EACH ROW EXECUTE FUNCTION private.platform_write_guard('purchases');
COMMENT ON TABLE public.purchase_rfqs IS 'Supplier quotation requests; mutations must use permission-checked atomic workflows.';
COMMENT ON TABLE public.purchase_rfq_quotes IS 'Supplier bids attached to one tenant-scoped RFQ.';
COMMENT ON TABLE public.purchase_rfq_events IS 'Append-only audit history for RFQ and supplier quote lifecycle actions.';

-- Remove an invalid assumption: a supplier offer can expire before its proposed delivery date.
ALTER TABLE public.purchase_rfq_quotes DROP CONSTRAINT IF EXISTS purchase_rfq_quotes_check;

CREATE OR REPLACE FUNCTION private.save_purchase_rfq(_company uuid,_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 r public.purchase_rfqs;
 rid uuid:=nullif(_payload->>'id','')::uuid;
 request uuid:=nullif(_payload->>'requestId','')::uuid;
 fingerprint text:=md5(_payload::text);
 computed jsonb;
 v_title text:=trim(coalesce(_payload->>'title',''));
 requested date:=nullif(_payload->>'requestedOn','')::date;
 deadline date:=nullif(_payload->>'quoteDeadline','')::date;
 required date:=nullif(_payload->>'requiredOn','')::date;
 currency text:=upper(trim(coalesce(_payload->>'currencyCode','')));
BEGIN
 IF auth.uid() IS NULL OR NOT public.has_company_permission(_company,'purchases.draft') THEN
  RAISE EXCEPTION 'Purchase access denied' USING ERRCODE='42501';
 END IF;
 PERFORM pg_advisory_xact_lock_shared(hashtextextended(_company::text||':workflow-reset',0));
 IF rid IS NULL THEN
  IF request IS NULL THEN RAISE EXCEPTION 'Request ID required'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(_company::text||':rfq:'||request::text,0));
  SELECT * INTO r FROM public.purchase_rfqs WHERE company_id=_company AND request_id=request;
  IF FOUND THEN
   IF r.request_fingerprint IS DISTINCT FROM fingerprint THEN RAISE EXCEPTION 'Request ID already used with different RFQ data'; END IF;
   RETURN to_jsonb(r);
  END IF;
 ELSE
  SELECT * INTO r FROM public.purchase_rfqs WHERE company_id=_company AND id=rid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'RFQ not found'; END IF;
  IF r.version IS DISTINCT FROM (_payload->>'version')::bigint THEN RAISE EXCEPTION 'RFQ changed; reload first' USING ERRCODE='40001'; END IF;
  IF r.status<>'draft' THEN RAISE EXCEPTION 'Only draft RFQs can be edited'; END IF;
 END IF;
 IF jsonb_typeof(_payload) IS DISTINCT FROM 'object' OR length(v_title) NOT BETWEEN 3 AND 160
  OR length(coalesce(_payload->>'justification',''))>4000
  OR requested IS NULL OR deadline IS NULL OR deadline<requested
  OR (required IS NOT NULL AND required<requested) OR currency !~ '^[A-Z]{3}$' THEN
  RAISE EXCEPTION 'Invalid RFQ header';
 END IF;
 computed:=private.workflow_order_lines(_company,_payload->'lines');
 IF rid IS NULL THEN
  INSERT INTO public.document_sequences(company_id,document_type,prefix,next_number,padding)
   VALUES(_company,'purchase_rfq','RFQ-',1,4) ON CONFLICT(company_id,document_type) DO NOTHING;
  INSERT INTO public.purchase_rfqs(company_id,rfq_number,request_id,request_fingerprint,title,justification,requested_on,quote_deadline,required_on,currency_code,lines,subtotal_minor,tax_minor,total_minor,created_by)
  VALUES(_company,public.allocate_document_number(_company,'purchase_rfq'),request,fingerprint,v_title,coalesce(_payload->>'justification',''),requested,deadline,required,currency,_payload->'lines',(computed->>'subtotal_minor')::bigint,(computed->>'tax_minor')::bigint,(computed->>'total_minor')::bigint,auth.uid()) RETURNING * INTO r;
 ELSE
  UPDATE public.purchase_rfqs SET title=v_title,justification=coalesce(_payload->>'justification',''),requested_on=requested,quote_deadline=deadline,required_on=required,currency_code=currency,lines=_payload->'lines',subtotal_minor=(computed->>'subtotal_minor')::bigint,tax_minor=(computed->>'tax_minor')::bigint,total_minor=(computed->>'total_minor')::bigint,version=version+1,updated_at=now()
   WHERE company_id=_company AND id=rid RETURNING * INTO r;
 END IF;
 PERFORM public.record_audit_event(_company,CASE WHEN rid IS NULL THEN 'purchase_rfq_created' ELSE 'purchase_rfq_updated' END,'purchase_rfq',r.id,jsonb_build_object('version',r.version,'line_count',jsonb_array_length(r.lines)));
 RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION private.manage_purchase_rfq(_company uuid,_id uuid,_version bigint,_action text,_payload jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 r public.purchase_rfqs;
 q public.purchase_rfq_quotes;
 qid uuid:=nullif(_payload->>'quoteId','')::uuid;
 suppliers jsonb:=coalesce(_payload->'supplierIds','[]'::jsonb);
 source_lines jsonb;
 response_lines jsonb;
 computed jsonb;
 po jsonb;
 supplier uuid;
BEGIN
 IF auth.uid() IS NULL OR NOT public.has_company_permission(_company,CASE WHEN _action='award' THEN 'purchases.authorise' ELSE 'purchases.draft' END) THEN
  RAISE EXCEPTION 'Purchase access denied' USING ERRCODE='42501';
 END IF;
 IF _action='award' AND NOT public.has_company_permission(_company,'purchases.draft') THEN
  RAISE EXCEPTION 'Purchase draft access is required to create the awarded order' USING ERRCODE='42501';
 END IF;
 IF _action NOT IN ('open','respond','decline','award','cancel') OR jsonb_typeof(coalesce(_payload,'{}'::jsonb)) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid RFQ action'; END IF;
 PERFORM pg_advisory_xact_lock_shared(hashtextextended(_company::text||':workflow-reset',0));
 SELECT * INTO r FROM public.purchase_rfqs WHERE company_id=_company AND id=_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'RFQ not found'; END IF;
 IF _action='award' AND r.status='awarded' AND r.awarded_quote_id IS NOT NULL AND r.purchase_order_id IS NOT NULL THEN RETURN to_jsonb(r); END IF;
 IF _version IS NULL OR r.version IS DISTINCT FROM _version THEN RAISE EXCEPTION 'RFQ changed; reload first' USING ERRCODE='40001'; END IF;
 IF _action='open' AND r.status='draft' THEN
  IF jsonb_typeof(suppliers) IS DISTINCT FROM 'array' OR jsonb_array_length(suppliers) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Choose between 1 and 100 suppliers'; END IF;
  IF (SELECT count(DISTINCT value) FROM jsonb_array_elements_text(suppliers))<>jsonb_array_length(suppliers) THEN RAISE EXCEPTION 'A supplier can only be invited once'; END IF;
  FOR supplier IN SELECT value::uuid FROM jsonb_array_elements_text(suppliers) LOOP
   IF NOT EXISTS(SELECT 1 FROM public.contacts c WHERE c.company_id=_company AND c.id=supplier AND c.kind::text IN ('supplier','both') AND c.is_active) THEN RAISE EXCEPTION 'Every invited supplier must be active in this organisation'; END IF;
   INSERT INTO public.purchase_rfq_quotes(company_id,rfq_id,contact_id,currency_code,created_by) VALUES(_company,_id,supplier,r.currency_code,auth.uid());
  END LOOP;
  UPDATE public.purchase_rfqs SET status='open',opened_by=auth.uid(),opened_at=now(),version=version+1,updated_at=now() WHERE company_id=_company AND id=_id RETURNING * INTO r;
  INSERT INTO public.purchase_rfq_events(company_id,rfq_id,action,actor_user_id,details) VALUES(_company,_id,'opened',auth.uid(),jsonb_build_object('supplier_count',jsonb_array_length(suppliers)));
 ELSIF _action='respond' AND r.status='open' THEN
  SELECT * INTO q FROM public.purchase_rfq_quotes WHERE company_id=_company AND rfq_id=_id AND id=qid FOR UPDATE;
  IF NOT FOUND OR q.status NOT IN ('awaiting_response','quoted') THEN RAISE EXCEPTION 'Supplier quote is no longer editable'; END IF;
  IF q.version IS DISTINCT FROM (_payload->>'quoteVersion')::bigint THEN RAISE EXCEPTION 'Supplier quote changed; reload first' USING ERRCODE='40001'; END IF;
  source_lines:=r.lines;
  IF jsonb_typeof(_payload->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(_payload->'lines')<>jsonb_array_length(source_lines) THEN RAISE EXCEPTION 'Quote must include every requested line'; END IF;
  SELECT jsonb_agg(jsonb_build_object('description',src->>'description','accountId',src->>'accountId','quantity',src->>'quantity','unitPriceMinor',bid->'unitPriceMinor','discountMinor',coalesce(bid->'discountMinor','0'::jsonb),'taxRateBps',coalesce(bid->'taxRateBps',src->'taxRateBps','0'::jsonb)) ORDER BY n)
   INTO response_lines FROM jsonb_array_elements(source_lines) WITH ORDINALITY a(src,n) JOIN jsonb_array_elements(_payload->'lines') WITH ORDINALITY b(bid,n) USING(n);
  computed:=private.workflow_order_lines(_company,response_lines);
  UPDATE public.purchase_rfq_quotes SET status='quoted',supplier_reference=nullif(trim(_payload->>'supplierReference'),''),lines=response_lines,subtotal_minor=(computed->>'subtotal_minor')::bigint,tax_minor=(computed->>'tax_minor')::bigint,total_minor=(computed->>'total_minor')::bigint,delivery_date=nullif(_payload->>'deliveryDate','')::date,valid_until=nullif(_payload->>'validUntil','')::date,supplier_note=left(coalesce(_payload->>'note',''),4000),responded_at=now(),version=version+1,updated_at=now() WHERE company_id=_company AND id=qid RETURNING * INTO q;
  UPDATE public.purchase_rfqs SET version=version+1,updated_at=now() WHERE company_id=_company AND id=_id RETURNING * INTO r;
  INSERT INTO public.purchase_rfq_events(company_id,rfq_id,quote_id,action,actor_user_id,details) VALUES(_company,_id,qid,'quote_recorded',auth.uid(),jsonb_build_object('total_minor',q.total_minor,'version',q.version));
 ELSIF _action='decline' AND r.status='open' THEN
  UPDATE public.purchase_rfq_quotes SET status='declined',version=version+1,updated_at=now() WHERE company_id=_company AND rfq_id=_id AND id=qid AND status='awaiting_response' RETURNING * INTO q;
  IF NOT FOUND THEN RAISE EXCEPTION 'Only an unanswered supplier quote can be declined'; END IF;
  UPDATE public.purchase_rfqs SET version=version+1,updated_at=now() WHERE company_id=_company AND id=_id RETURNING * INTO r;
  INSERT INTO public.purchase_rfq_events(company_id,rfq_id,quote_id,action,actor_user_id) VALUES(_company,_id,qid,'supplier_declined',auth.uid());
 ELSIF _action='award' AND r.status='open' THEN
  SELECT * INTO q FROM public.purchase_rfq_quotes WHERE company_id=_company AND rfq_id=_id AND id=qid FOR UPDATE;
  IF NOT FOUND OR q.status<>'quoted' OR (q.valid_until IS NOT NULL AND q.valid_until<current_date) THEN RAISE EXCEPTION 'Choose a current submitted supplier quote'; END IF;
  po:=private.save_purchase_order_atomic(_company,jsonb_build_object('requestId',q.id,'contactId',q.contact_id,'orderDate',r.requested_on,'currencyCode',r.currency_code,'memo',left(r.rfq_number||': '||r.title,500),'lines',q.lines));
  UPDATE public.purchase_rfq_quotes SET status=CASE WHEN id=qid THEN 'selected' ELSE CASE WHEN status='quoted' THEN 'not_selected' ELSE status END END,version=version+1,updated_at=now() WHERE company_id=_company AND rfq_id=_id;
  UPDATE public.purchase_rfqs SET status='awarded',awarded_quote_id=qid,purchase_order_id=(po->>'id')::uuid,version=version+1,updated_at=now() WHERE company_id=_company AND id=_id RETURNING * INTO r;
  INSERT INTO public.purchase_rfq_events(company_id,rfq_id,quote_id,action,actor_user_id,details) VALUES(_company,_id,qid,'awarded',auth.uid(),jsonb_build_object('purchase_order_id',r.purchase_order_id));
 ELSIF _action='cancel' AND r.status IN ('draft','open') THEN
  UPDATE public.purchase_rfqs SET status='cancelled',version=version+1,updated_at=now() WHERE company_id=_company AND id=_id RETURNING * INTO r;
  INSERT INTO public.purchase_rfq_events(company_id,rfq_id,action,actor_user_id) VALUES(_company,_id,'cancelled',auth.uid());
 ELSE RAISE EXCEPTION 'This RFQ action is no longer allowed';
 END IF;
 PERFORM public.record_audit_event(_company,'purchase_rfq_'||_action,'purchase_rfq',r.id,jsonb_build_object('status',r.status,'version',r.version,'quote_id',qid,'purchase_order_id',r.purchase_order_id));
 RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.save_purchase_rfq(_company uuid,_payload jsonb)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT private.save_purchase_rfq(_company,_payload) $$;
CREATE OR REPLACE FUNCTION public.manage_purchase_rfq(_company uuid,_id uuid,_version bigint,_action text,_payload jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT private.manage_purchase_rfq(_company,_id,_version,_action,_payload) $$;
REVOKE ALL ON FUNCTION private.save_purchase_rfq(uuid,jsonb),public.save_purchase_rfq(uuid,jsonb),private.manage_purchase_rfq(uuid,uuid,bigint,text,jsonb),public.manage_purchase_rfq(uuid,uuid,bigint,text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.save_purchase_rfq(uuid,jsonb),public.save_purchase_rfq(uuid,jsonb),private.manage_purchase_rfq(uuid,uuid,bigint,text,jsonb),public.manage_purchase_rfq(uuid,uuid,bigint,text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
