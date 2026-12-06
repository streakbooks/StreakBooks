-- Permit controlled supplier invoice unit-price variances on unposted PO bills.
-- Defaults remain strict (zero tolerance); line changes and bill totals stay atomic.

DROP TRIGGER validate_four_way_setting ON public.organisation_config;
ALTER FUNCTION private.validate_four_way_setting() RENAME TO validate_four_way_setting_before_price_variance;
DROP TRIGGER guard_po_bill_line ON public.purchase_bill_lines;
ALTER FUNCTION private.guard_po_bill_line() RENAME TO guard_po_bill_line_before_price_variance;
DROP TRIGGER guard_po_bill_header ON public.purchase_bills;
ALTER FUNCTION private.guard_po_bill_header() RENAME TO guard_po_bill_header_before_price_variance;
ALTER FUNCTION private.validate_purchase_order_bill(uuid,uuid) RENAME TO validate_purchase_order_bill_before_price_variance;

CREATE OR REPLACE FUNCTION private.validate_four_way_setting()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v numeric;
BEGIN
  IF NEW.category <> 'purchases' THEN RETURN NEW; END IF;
  IF NEW.document ? 'four_way_matching' AND jsonb_typeof(NEW.document->'four_way_matching') <> 'boolean' THEN
    RAISE EXCEPTION 'Four-way matching setting must be a boolean';
  END IF;
  IF coalesce((NEW.document->>'four_way_matching')::boolean, false)
     AND NOT coalesce((NEW.document->>'three_way_matching')::boolean, false) THEN
    RAISE EXCEPTION 'Four-way matching requires three-way matching';
  END IF;
  IF NEW.document ? 'po_price_tolerance_minor' THEN
    IF jsonb_typeof(NEW.document->'po_price_tolerance_minor') <> 'number' THEN
      RAISE EXCEPTION 'Purchase invoice amount tolerance must be an integer';
    END IF;
    v := (NEW.document->>'po_price_tolerance_minor')::numeric;
    IF v < 0 OR v > 1000000000 OR v <> trunc(v) THEN
      RAISE EXCEPTION 'Purchase invoice amount tolerance is out of range';
    END IF;
  END IF;
  IF NEW.document ? 'po_price_tolerance_bps' THEN
    IF jsonb_typeof(NEW.document->'po_price_tolerance_bps') <> 'number' THEN
      RAISE EXCEPTION 'Purchase invoice percentage tolerance must be an integer';
    END IF;
    v := (NEW.document->>'po_price_tolerance_bps')::numeric;
    IF v < 0 OR v > 10000 OR v <> trunc(v) THEN
      RAISE EXCEPTION 'Purchase invoice percentage tolerance is out of range';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.validate_four_way_setting() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER validate_four_way_setting BEFORE INSERT OR UPDATE ON public.organisation_config
  FOR EACH ROW EXECUTE FUNCTION private.validate_four_way_setting();

CREATE OR REPLACE FUNCTION private.po_price_tolerance_minor(_company uuid, _expected bigint)
RETURNS bigint LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE amount_limit bigint; percent_limit integer;
BEGIN
  SELECT coalesce((document->>'po_price_tolerance_minor')::bigint, 0),
         coalesce((document->>'po_price_tolerance_bps')::integer, 0)
    INTO amount_limit, percent_limit
  FROM public.organisation_config
  WHERE company_id = _company AND category = 'purchases';
  amount_limit := coalesce(amount_limit, 0);
  percent_limit := coalesce(percent_limit, 0);
  IF amount_limit > 0 AND percent_limit > 0 THEN
    RETURN least(amount_limit, round(abs(_expected)::numeric * percent_limit / 10000)::bigint);
  ELSIF amount_limit > 0 THEN
    RETURN amount_limit;
  ELSIF percent_limit > 0 THEN
    RETURN round(abs(_expected)::numeric * percent_limit / 10000)::bigint;
  END IF;
  RETURN 0;
END $$;
REVOKE ALL ON FUNCTION private.po_price_tolerance_minor(uuid, bigint) FROM PUBLIC, anon, authenticated;

CREATE TABLE private.po_bill_price_amendment_context (
  transaction_id bigint PRIMARY KEY,
  company_id uuid NOT NULL,
  bill_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON private.po_bill_price_amendment_context FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION private.po_bill_price_amendment_active(_bill uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM private.po_bill_price_amendment_context c
    WHERE c.transaction_id=txid_current() AND c.bill_id=_bill AND c.actor_id=auth.uid()
  )
$$;
REVOKE ALL ON FUNCTION private.po_bill_price_amendment_active(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.expected_po_bill_line_net(_bill uuid, _line uuid)
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT trunc(source.net_minor::numeric * (coalesce(prior.quantity, 0) + line.quantity) / source.quantity)::bigint
       - trunc(source.net_minor::numeric * coalesce(prior.quantity, 0) / source.quantity)::bigint
  FROM public.purchase_bill_lines line
  JOIN public.purchase_bills bill ON bill.id = line.bill_id AND bill.company_id = line.company_id
  JOIN public.purchase_order_lines source
    ON source.id = line.purchase_order_line_id AND source.company_id = line.company_id
  LEFT JOIN LATERAL (
    SELECT sum(previous_line.quantity) AS quantity
    FROM public.purchase_bill_lines previous_line
    JOIN public.purchase_bills previous_bill
      ON previous_bill.id = previous_line.bill_id AND previous_bill.company_id = previous_line.company_id
    WHERE previous_line.company_id = line.company_id
      AND previous_line.purchase_order_line_id = line.purchase_order_line_id
      AND previous_bill.status::text <> 'void'
      AND (previous_bill.created_at < bill.created_at
        OR (previous_bill.created_at = bill.created_at AND previous_bill.id < bill.id)
        OR (previous_bill.id = bill.id AND previous_line.line_no < line.line_no))
  ) prior ON true
  WHERE bill.id = _bill AND line.id = _line AND source.quantity > 0
$$;
REVOKE ALL ON FUNCTION private.expected_po_bill_line_net(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.guard_po_bill_line()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE b public.purchase_bills; o public.purchase_orders; s public.purchase_order_lines;
        raw_net numeric; expected_net bigint; tolerance bigint; prior_qty numeric; prior_net numeric; prior_tax numeric; target_net bigint; target_tax bigint;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.purchase_order_line_id IS NOT NULL THEN
    IF NOT private.po_bill_price_amendment_active(OLD.bill_id) THEN
      RAISE EXCEPTION 'Purchase-order bill lines can only be amended through the atomic invoice-price workflow';
    END IF;
    SELECT * INTO b FROM public.purchase_bills WHERE id = OLD.bill_id AND company_id = OLD.company_id FOR UPDATE;
    IF NOT FOUND OR b.purchase_order_id IS NULL OR b.status::text <> 'draft' OR b.posted_journal_id IS NOT NULL
       OR auth.uid() IS NULL OR NOT public.has_company_permission(OLD.company_id, 'purchases.draft') THEN
      RAISE EXCEPTION 'Only authorised users may amend unposted purchase-order bill prices' USING ERRCODE = '42501';
    END IF;
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.company_id IS DISTINCT FROM OLD.company_id
       OR NEW.bill_id IS DISTINCT FROM OLD.bill_id OR NEW.line_no IS DISTINCT FROM OLD.line_no
       OR NEW.description IS DISTINCT FROM OLD.description OR NEW.account_id IS DISTINCT FROM OLD.account_id
       OR NEW.quantity IS DISTINCT FROM OLD.quantity OR NEW.tax_rate_bps IS DISTINCT FROM OLD.tax_rate_bps
       OR NEW.purchase_order_line_id IS DISTINCT FROM OLD.purchase_order_line_id THEN
      RAISE EXCEPTION 'Supplier invoice amendments may only change unit price and discount';
    END IF;
    SELECT * INTO o FROM public.purchase_orders WHERE id = b.purchase_order_id AND company_id = b.company_id FOR UPDATE;
    SELECT * INTO s FROM public.purchase_order_lines WHERE id = OLD.purchase_order_line_id AND company_id = OLD.company_id FOR UPDATE;
    IF NOT FOUND OR s.quantity <= 0 OR NEW.unit_price_minor < 0 OR NEW.discount_minor < 0 THEN
      RAISE EXCEPTION 'Invalid purchase-order invoice line';
    END IF;
    raw_net := trunc(NEW.quantity * NEW.unit_price_minor);
    expected_net := private.expected_po_bill_line_net(OLD.bill_id, OLD.id);
    tolerance := private.po_price_tolerance_minor(OLD.company_id, expected_net);
    IF NEW.discount_minor > raw_net OR NEW.net_minor <> raw_net - NEW.discount_minor
       OR (abs(NEW.net_minor - expected_net) > tolerance AND NOT private.po_bill_price_amendment_active(OLD.bill_id))
       OR NEW.tax_minor <> round(NEW.net_minor::numeric * NEW.tax_rate_bps / 10000)
       OR NEW.po_rounding_minor <> 0 OR NEW.po_tax_rounding_minor <> 0 THEN
      RAISE EXCEPTION 'Invoice line variance exceeds the configured purchase-order tolerance';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF private.po_reset_active(OLD.company_id) THEN RETURN OLD; END IF;
    SELECT * INTO b FROM public.purchase_bills WHERE id = OLD.bill_id;
    IF FOUND AND b.purchase_order_id IS NOT NULL THEN
      RAISE EXCEPTION 'Delete the unposted purchase-order bill through its authorised workflow';
    END IF;
    RETURN OLD;
  END IF;

  SELECT * INTO b FROM public.purchase_bills WHERE id = NEW.bill_id;
  IF b.purchase_order_id IS NULL THEN
    IF NEW.purchase_order_line_id IS NOT NULL OR NEW.po_rounding_minor <> 0 OR NEW.po_tax_rounding_minor <> 0 THEN
      RAISE EXCEPTION 'Order allocation requires a linked bill';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN RAISE EXCEPTION 'Purchase-order bill lines are fixed'; END IF;
  IF auth.uid() IS NULL OR NOT public.has_company_permission(b.company_id, 'purchases.draft') THEN
    RAISE EXCEPTION 'Purchase access denied' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO o FROM public.purchase_orders WHERE id = b.purchase_order_id AND company_id = b.company_id FOR UPDATE;
  IF NOT FOUND OR NEW.company_id <> b.company_id OR b.status::text <> 'draft' OR NOT b.po_allocation_verified
     OR b.contact_id <> o.contact_id OR b.currency_code <> o.currency_code THEN
    RAISE EXCEPTION 'Invalid purchase-order bill header';
  END IF;
  IF o.status::text NOT IN ('sent', 'partially_received') THEN RAISE EXCEPTION 'Order is not open for received-goods billing'; END IF;
  SELECT * INTO s FROM public.purchase_order_lines WHERE company_id = b.company_id AND order_id = o.id AND id = NEW.purchase_order_line_id FOR UPDATE;
  IF NOT FOUND OR NEW.account_id <> s.account_id OR NEW.description <> s.description
     OR NEW.unit_price_minor <> s.unit_price_minor OR NEW.tax_rate_bps <> s.tax_rate_bps OR NEW.quantity <= 0 THEN
    RAISE EXCEPTION 'Bill line must retain its source order identity and rate';
  END IF;
  IF NEW.quantity > least(s.quantity, CASE WHEN coalesce((SELECT (document->>'four_way_matching')::boolean FROM public.organisation_config WHERE company_id=b.company_id AND category='purchases'), false) THEN s.quantity_accepted ELSE s.quantity_received END) THEN
    RAISE EXCEPTION 'Cumulative billed quantity exceeds accepted or received order quantity';
  END IF;
  SELECT coalesce(sum(bl.quantity),0),coalesce(sum(bl.net_minor),0),coalesce(sum(bl.tax_minor),0)
    INTO prior_qty,prior_net,prior_tax
  FROM public.purchase_bill_lines bl JOIN public.purchase_bills pb ON pb.id=bl.bill_id AND pb.company_id=bl.company_id
  WHERE bl.company_id=b.company_id AND bl.purchase_order_line_id=s.id AND pb.status::text<>'void';
  IF prior_qty+NEW.quantity > least(s.quantity,CASE WHEN coalesce((SELECT (document->>'four_way_matching')::boolean FROM public.organisation_config WHERE company_id=b.company_id AND category='purchases'),false) THEN s.quantity_accepted ELSE s.quantity_received END) THEN
    RAISE EXCEPTION 'Cumulative billed quantity exceeds accepted or received order quantity';
  END IF;
  target_net:=trunc(s.net_minor::numeric*(prior_qty+NEW.quantity)/s.quantity)-prior_net;
  target_tax:=round(s.tax_minor::numeric*(prior_qty+NEW.quantity)/s.quantity)-prior_tax;
  raw_net:=trunc(NEW.quantity*s.unit_price_minor);
  IF NEW.net_minor<>target_net OR NEW.tax_minor<>target_tax OR target_net<0 OR target_tax<0
     OR NEW.discount_minor<>greatest(0,raw_net-target_net)
     OR NEW.po_rounding_minor<>target_net-(raw_net-NEW.discount_minor)
     OR NEW.po_tax_rounding_minor<>target_tax-round(target_net::numeric*s.tax_rate_bps/10000)
     OR to_jsonb(NEW)->>'tax_code_id' IS NOT NULL THEN
    RAISE EXCEPTION 'Bill amounts must equal the cumulative purchase-order allocation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.guard_po_bill_line() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_po_bill_line BEFORE INSERT OR UPDATE OR DELETE ON public.purchase_bill_lines
  FOR EACH ROW EXECUTE FUNCTION private.guard_po_bill_line();

CREATE OR REPLACE FUNCTION private.guard_po_bill_header()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE price_amendment boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF private.po_reset_active(OLD.company_id) THEN RETURN OLD; END IF;
    IF OLD.purchase_order_id IS NOT NULL AND (OLD.posted_journal_id IS NOT NULL OR OLD.status::text NOT IN ('draft','awaiting_approval')) THEN
      RAISE EXCEPTION 'Only unposted purchase-order drafts may be deleted';
    END IF;
    RETURN OLD;
  END IF;
  price_amendment := OLD.purchase_order_id IS NOT NULL AND private.po_bill_price_amendment_active(OLD.id);
  IF OLD.purchase_order_id IS NOT NULL AND OLD.posted_journal_id IS NOT NULL AND (
      NEW.posted_journal_id IS DISTINCT FROM OLD.posted_journal_id OR NEW.bill_date IS DISTINCT FROM OLD.bill_date
      OR NEW.fx_rate_to_base IS DISTINCT FROM OLD.fx_rate_to_base OR NEW.status::text IN ('draft','awaiting_approval')
  ) THEN RAISE EXCEPTION 'Posted purchase-order bill journal, date and exchange-rate snapshot are immutable'; END IF;
  IF OLD.purchase_order_id IS NOT NULL AND OLD.void_journal_id IS NOT NULL
      AND NEW.void_journal_id IS DISTINCT FROM OLD.void_journal_id THEN RAISE EXCEPTION 'Purchase-order bill reversal link is immutable'; END IF;
  IF OLD.purchase_order_id IS NOT NULL AND (
      NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.purchase_order_id IS DISTINCT FROM OLD.purchase_order_id
      OR NEW.contact_id IS DISTINCT FROM OLD.contact_id OR NEW.currency_code IS DISTINCT FROM OLD.currency_code
      OR NEW.tax_calculation IS DISTINCT FROM OLD.tax_calculation OR NEW.po_allocation_verified IS DISTINCT FROM OLD.po_allocation_verified
  ) THEN RAISE EXCEPTION 'Purchase-order bill supplier and commercial identity are fixed'; END IF;
  IF OLD.purchase_order_id IS NOT NULL AND (
      NEW.subtotal_minor IS DISTINCT FROM OLD.subtotal_minor OR NEW.tax_minor IS DISTINCT FROM OLD.tax_minor
      OR NEW.total_minor IS DISTINCT FROM OLD.total_minor
  ) THEN
    IF NOT price_amendment OR OLD.status::text <> 'draft' OR auth.uid() IS NULL
       OR NOT public.has_company_permission(OLD.company_id, 'purchases.draft')
       OR NEW.subtotal_minor <> (SELECT coalesce(sum(net_minor),0) FROM public.purchase_bill_lines WHERE company_id=OLD.company_id AND bill_id=OLD.id)
       OR NEW.tax_minor <> (SELECT coalesce(sum(tax_minor),0) FROM public.purchase_bill_lines WHERE company_id=OLD.company_id AND bill_id=OLD.id)
       OR NEW.total_minor <> NEW.subtotal_minor + NEW.tax_minor THEN
      RAISE EXCEPTION 'Purchase-order bill amount changes require an atomic authorised line amendment';
    END IF;
  END IF;
  IF OLD.purchase_order_id IS NULL AND NEW.purchase_order_id IS NOT NULL THEN RAISE EXCEPTION 'Create linked bills through purchase-order conversion'; END IF;
  IF OLD.purchase_order_id IS NOT NULL AND OLD.status::text='void' AND NEW.status IS DISTINCT FROM OLD.status THEN RAISE EXCEPTION 'A void purchase-order bill cannot be reactivated'; END IF;
  IF OLD.purchase_order_id IS NOT NULL AND (
      NEW.posted_journal_id IS DISTINCT FROM OLD.posted_journal_id OR NEW.void_journal_id IS DISTINCT FROM OLD.void_journal_id
      OR (NEW.status IS DISTINCT FROM OLD.status AND NEW.status::text IN ('authorised','void'))
  ) AND (auth.uid() IS NULL OR NOT public.has_company_permission(OLD.company_id,'purchases.authorise')) THEN
    RAISE EXCEPTION 'Purchase authorisation denied' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.guard_po_bill_header() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_po_bill_header BEFORE UPDATE OR DELETE ON public.purchase_bills
  FOR EACH ROW EXECUTE FUNCTION private.guard_po_bill_header();

CREATE TABLE public.purchase_bill_variance_exceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  bill_id uuid NOT NULL REFERENCES public.purchase_bills(id) ON DELETE CASCADE,
  bill_line_id uuid NOT NULL REFERENCES public.purchase_bill_lines(id) ON DELETE CASCADE,
  purchase_order_line_id uuid NOT NULL REFERENCES public.purchase_order_lines(id) ON DELETE RESTRICT,
  currency_code char(3) NOT NULL,
  expected_line_net_minor bigint NOT NULL,
  actual_line_net_minor bigint NOT NULL,
  expected_cumulative_net_minor bigint NOT NULL,
  actual_cumulative_net_minor bigint NOT NULL,
  tolerance_minor bigint NOT NULL CHECK (tolerance_minor >= 0),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 8 AND 1000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','superseded')),
  resolution_note text,
  created_by uuid NOT NULL REFERENCES auth.users(id),
  resolved_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  resolved_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX purchase_bill_variance_current_line
  ON public.purchase_bill_variance_exceptions(company_id,bill_line_id) WHERE status<>'superseded';
CREATE INDEX purchase_bill_variance_exceptions_pending
  ON public.purchase_bill_variance_exceptions(company_id,created_at)
  WHERE status='pending';
CREATE INDEX purchase_bill_variance_exceptions_order_line
  ON public.purchase_bill_variance_exceptions(company_id,purchase_order_line_id,created_at DESC);
ALTER TABLE public.purchase_bill_variance_exceptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY purchase_bill_variance_exceptions_view ON public.purchase_bill_variance_exceptions
  FOR SELECT TO authenticated USING (public.has_company_permission(company_id,'purchases.view'));
REVOKE ALL ON public.purchase_bill_variance_exceptions FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.purchase_bill_variance_exceptions TO authenticated;

CREATE OR REPLACE FUNCTION private.validate_purchase_order_bill(_company uuid, _bill uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
  DECLARE b public.purchase_bills; o public.purchase_orders; issues jsonb := '[]'; line_results jsonb; r record;
        qty numeric; net numeric; tax numeric; expected bigint; tolerance bigint; allowed_qty numeric;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_company_permission(_company, 'purchases.view') THEN
    RAISE EXCEPTION 'Purchase access denied' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO b FROM public.purchase_bills WHERE company_id = _company AND id = _bill;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bill not found'; END IF;
  IF b.purchase_order_id IS NULL THEN RETURN jsonb_build_object('applicable',false,'status','na','issues','[]'::jsonb); END IF;
  SELECT * INTO o FROM public.purchase_orders WHERE company_id = _company AND id = b.purchase_order_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Source order not found'; END IF;
  IF NOT b.po_allocation_verified THEN issues := issues || jsonb_build_array('Historical bill source lines require reconciliation.'); END IF;
  IF b.contact_id <> o.contact_id OR b.currency_code <> o.currency_code THEN issues := issues || jsonb_build_array('Bill supplier or currency differs from its order.'); END IF;
  IF EXISTS(SELECT 1 FROM public.purchase_bill_lines WHERE bill_id=b.id AND purchase_order_line_id IS NULL) THEN
    issues := issues || jsonb_build_array('Bill source order lines are missing.');
  END IF;
  FOR r IN SELECT * FROM public.purchase_order_lines WHERE company_id = _company AND order_id = o.id LOOP
    SELECT coalesce(sum(bl.quantity),0), coalesce(sum(bl.net_minor),0), coalesce(sum(bl.tax_minor),0)
      INTO qty, net, tax
    FROM public.purchase_bill_lines bl JOIN public.purchase_bills pb ON pb.id=bl.bill_id AND pb.company_id=bl.company_id
    WHERE bl.company_id=_company AND bl.purchase_order_line_id=r.id AND pb.status::text<>'void';
    allowed_qty := least(r.quantity, CASE WHEN coalesce((SELECT (document->>'four_way_matching')::boolean FROM public.organisation_config WHERE company_id=_company AND category='purchases'),false) THEN r.quantity_accepted ELSE r.quantity_received END);
    expected := trunc(r.net_minor::numeric * qty / nullif(r.quantity,0))::bigint;
    tolerance := private.po_price_tolerance_minor(_company, expected);
    IF qty > allowed_qty THEN issues := issues || jsonb_build_array('Cumulative billed quantity exceeds accepted or received order quantity.'); END IF;
    IF abs(net - expected) > tolerance AND NOT EXISTS (
      SELECT 1 FROM public.purchase_bill_variance_exceptions ex
      WHERE ex.company_id=_company AND ex.purchase_order_line_id=r.id AND ex.status='approved'
        AND ex.expected_cumulative_net_minor=expected AND ex.actual_cumulative_net_minor=net
    ) THEN issues := issues || jsonb_build_array('Cumulative invoice net amount exceeds the configured tolerance and has no current approved exception.'); END IF;
  END LOOP;
  IF b.subtotal_minor <> (SELECT coalesce(sum(net_minor),0) FROM public.purchase_bill_lines WHERE bill_id=b.id)
     OR b.tax_minor <> (SELECT coalesce(sum(tax_minor),0) FROM public.purchase_bill_lines WHERE bill_id=b.id)
     OR b.total_minor <> b.subtotal_minor + b.tax_minor THEN
    issues := issues || jsonb_build_array('Bill header and line amounts differ.');
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'lineNo',bl.line_no,'description',bl.description,'orderedQuantity',ol.quantity,
    'receivedQuantity',ol.quantity_received,'billedQuantity',bl.quantity,
    'orderedNetMinor',pricing.expected_net,'billedNetMinor',bl.net_minor,
    'status',CASE WHEN decision.passed THEN 'pass' ELSE 'fail' END,
    'detail',CASE
      WHEN ex.status='pending' THEN 'Invoice variance is awaiting independent review.'
      WHEN ex.status='rejected' THEN 'Invoice variance was rejected. Correct the invoice line.'
      WHEN ex.status='approved' AND decision.passed THEN 'Invoice line variance has a current approved exception.'
      WHEN decision.passed THEN 'Invoice line is within the configured PO price tolerance.'
      ELSE 'Invoice line exceeds the configured PO price tolerance.' END
  ) ORDER BY bl.line_no),'[]'::jsonb) INTO line_results
  FROM public.purchase_bill_lines bl
  JOIN public.purchase_order_lines ol ON ol.id=bl.purchase_order_line_id AND ol.company_id=bl.company_id
  CROSS JOIN LATERAL (SELECT private.expected_po_bill_line_net(b.id,bl.id) AS expected_net OFFSET 0) pricing
  LEFT JOIN public.purchase_bill_variance_exceptions ex ON ex.company_id=bl.company_id
    AND ex.bill_line_id=bl.id AND ex.status<>'superseded'
  CROSS JOIN LATERAL (SELECT CASE
    WHEN ex.status IN ('pending','rejected') THEN false
    WHEN ex.status='approved' THEN ex.expected_line_net_minor=pricing.expected_net AND ex.actual_line_net_minor=bl.net_minor
    ELSE abs(bl.net_minor-pricing.expected_net)<=private.po_price_tolerance_minor(_company,pricing.expected_net)
  END AS passed) decision
  WHERE bl.company_id=_company AND bl.bill_id=b.id;
  IF EXISTS (SELECT FROM jsonb_array_elements(line_results) item WHERE item->>'status'='fail') THEN
    issues := issues || jsonb_build_array('Invoice line variance requires correction or independent review.');
  END IF;
  RETURN jsonb_build_object(
    'applicable',true,'status',CASE WHEN jsonb_array_length(issues)=0 THEN 'pass' ELSE 'fail' END,
    'issues',issues,'lines',line_results,
    'totals',jsonb_build_object('orderedQuantity',(SELECT coalesce(sum(quantity),0) FROM public.purchase_order_lines WHERE company_id=_company AND order_id=o.id),'receivedQuantity',(SELECT coalesce(sum(quantity_received),0) FROM public.purchase_order_lines WHERE company_id=_company AND order_id=o.id),'billedQuantity',(SELECT coalesce(sum(quantity),0) FROM public.purchase_bill_lines WHERE company_id=_company AND bill_id=b.id),'orderedNetMinor',(SELECT coalesce(sum(net_minor),0) FROM public.purchase_order_lines WHERE company_id=_company AND order_id=o.id),'billedNetMinor',b.subtotal_minor)
  );
END $$;
REVOKE ALL ON FUNCTION private.validate_purchase_order_bill(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.validate_purchase_order_bill(uuid,uuid) TO authenticated;
CREATE OR REPLACE FUNCTION public.validate_purchase_order_bill(_company uuid, _bill uuid)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT private.validate_purchase_order_bill(_company,_bill)
$$;
REVOKE ALL ON FUNCTION public.validate_purchase_order_bill(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.validate_purchase_order_bill(uuid,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION private.update_purchase_order_bill_line_price_atomic(
  _company uuid, _bill uuid, _line uuid, _unit_price_minor bigint, _discount_minor bigint,
  _expected_updated_at timestamptz, _exception_reason text
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE b public.purchase_bills; o public.purchase_orders; line public.purchase_bill_lines; source public.purchase_order_lines;
        raw_net numeric; new_net bigint; new_tax bigint; expected bigint; tolerance bigint; cumulative_qty numeric; cumulative_net numeric;
        cumulative_expected bigint; subtotal bigint; taxes bigint; needs_exception boolean; exception_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_company_permission(_company,'purchases.draft') THEN
    RAISE EXCEPTION 'Purchase access denied' USING ERRCODE='42501';
  END IF;
  IF _unit_price_minor < 0 OR _discount_minor < 0 THEN RAISE EXCEPTION 'Invoice unit price and discount must be non-negative'; END IF;
  PERFORM pg_advisory_xact_lock_shared(hashtextextended(_company::text||':workflow-reset',0));
  SELECT * INTO b FROM public.purchase_bills WHERE company_id=_company AND id=_bill FOR UPDATE;
  IF NOT FOUND OR b.purchase_order_id IS NULL OR b.status::text<>'draft' OR b.posted_journal_id IS NOT NULL THEN
    RAISE EXCEPTION 'Only unposted purchase-order draft bills can capture invoice prices';
  END IF;
  IF b.updated_at IS DISTINCT FROM _expected_updated_at THEN RAISE EXCEPTION 'Bill changed; reload before saving' USING ERRCODE='40001'; END IF;
  SELECT * INTO o FROM public.purchase_orders WHERE company_id=_company AND id=b.purchase_order_id FOR UPDATE;
  SELECT * INTO line FROM public.purchase_bill_lines WHERE company_id=_company AND bill_id=_bill AND id=_line FOR UPDATE;
  IF NOT FOUND OR line.purchase_order_line_id IS NULL THEN RAISE EXCEPTION 'Linked purchase-order bill line not found'; END IF;
  SELECT * INTO source FROM public.purchase_order_lines WHERE company_id=_company AND id=line.purchase_order_line_id FOR UPDATE;
  IF NOT FOUND OR source.quantity<=0 THEN RAISE EXCEPTION 'Source purchase-order line not found'; END IF;
  IF EXISTS(
    SELECT 1 FROM public.purchase_bill_lines later_line JOIN public.purchase_bills later_bill ON later_bill.id=later_line.bill_id AND later_bill.company_id=later_line.company_id
    WHERE later_line.company_id=_company AND later_line.purchase_order_line_id=source.id AND later_bill.status::text<>'void'
      AND (later_bill.created_at>b.created_at OR (later_bill.created_at=b.created_at AND later_bill.id>b.id)
        OR (later_bill.id=b.id AND later_line.line_no>line.line_no))
  ) THEN RAISE EXCEPTION 'Amend the latest active bill for this purchase-order line first'; END IF;
  raw_net:=trunc(line.quantity*_unit_price_minor);
  IF _discount_minor>raw_net THEN RAISE EXCEPTION 'Invoice discount exceeds the line gross amount'; END IF;
  new_net:=(raw_net-_discount_minor)::bigint;
  new_tax:=round(new_net::numeric*line.tax_rate_bps/10000)::bigint;
  expected:=private.expected_po_bill_line_net(_bill,_line);
  tolerance:=private.po_price_tolerance_minor(_company,expected);
  SELECT coalesce(sum(bl.quantity),0),coalesce(sum(bl.net_minor),0)-line.net_minor+new_net
    INTO cumulative_qty,cumulative_net
  FROM public.purchase_bill_lines bl JOIN public.purchase_bills pb ON pb.id=bl.bill_id AND pb.company_id=bl.company_id
  WHERE bl.company_id=_company AND bl.purchase_order_line_id=source.id AND pb.status::text<>'void';
  cumulative_expected:=trunc(source.net_minor::numeric*cumulative_qty/source.quantity)::bigint;
  tolerance:=private.po_price_tolerance_minor(_company,expected);
  needs_exception:=abs(new_net-expected)>tolerance OR abs(cumulative_net-cumulative_expected)>private.po_price_tolerance_minor(_company,cumulative_expected);
  IF new_net=line.net_minor AND NOT needs_exception AND EXISTS (
    SELECT FROM public.purchase_bill_variance_exceptions WHERE company_id=_company
      AND bill_line_id=_line AND status IN ('pending','rejected')
  ) THEN RAISE EXCEPTION 'Correct the invoice amount before clearing the variance'; END IF;
  IF needs_exception AND (_exception_reason IS NULL OR length(btrim(_exception_reason))<8 OR length(btrim(_exception_reason))>1000) THEN
    RAISE EXCEPTION 'A variance reason of 8 to 1000 characters is required for an out-of-policy invoice price';
  END IF;
  UPDATE public.purchase_bill_variance_exceptions SET status='superseded',updated_at=clock_timestamp()
    WHERE company_id=_company AND bill_id=_bill AND bill_line_id=_line AND status<>'superseded';
  INSERT INTO private.po_bill_price_amendment_context(transaction_id,company_id,bill_id,actor_id)
    VALUES (txid_current(),_company,_bill,auth.uid());
  UPDATE public.purchase_bill_lines SET unit_price_minor=_unit_price_minor,discount_minor=_discount_minor,
    net_minor=new_net,tax_minor=new_tax,po_rounding_minor=0,po_tax_rounding_minor=0
  WHERE company_id=_company AND bill_id=_bill AND id=_line;
  SELECT coalesce(sum(net_minor),0),coalesce(sum(tax_minor),0) INTO subtotal,taxes
  FROM public.purchase_bill_lines WHERE company_id=_company AND bill_id=_bill;
  UPDATE public.purchase_bills SET subtotal_minor=subtotal,tax_minor=taxes,total_minor=subtotal+taxes,updated_at=clock_timestamp()
  WHERE company_id=_company AND id=_bill RETURNING * INTO b;
  DELETE FROM private.po_bill_price_amendment_context WHERE transaction_id=txid_current() AND bill_id=_bill;
  IF needs_exception THEN
    INSERT INTO public.purchase_bill_variance_exceptions(company_id,bill_id,bill_line_id,purchase_order_line_id,currency_code,
      expected_line_net_minor,actual_line_net_minor,expected_cumulative_net_minor,actual_cumulative_net_minor,
      tolerance_minor,reason,created_by)
    VALUES (_company,_bill,_line,source.id,b.currency_code,expected,new_net,cumulative_expected,cumulative_net,
      private.po_price_tolerance_minor(_company,cumulative_expected),btrim(_exception_reason),auth.uid())
    RETURNING id INTO exception_id;
    PERFORM public.record_audit_event(_company,'purchase_bill_variance_exception_submitted','purchase_bill',_bill,
      jsonb_build_object('exception_id',exception_id,'line_id',_line,'purchase_order_line_id',source.id,
        'expected_cumulative_net_minor',cumulative_expected,'actual_cumulative_net_minor',cumulative_net,'posts',false));
  END IF;
  PERFORM public.record_audit_event(_company,'purchase_order_bill_line_price_updated','purchase_bill',_bill,
    jsonb_build_object('line_id',_line,'purchase_order_line_id',source.id,'expected_net_minor',expected,'actual_net_minor',new_net,'tolerance_minor',tolerance,'exception_id',exception_id,'posts',false));
  RETURN jsonb_build_object('billId',_bill,'lineId',_line,'updatedAt',b.updated_at,'netMinor',new_net,'taxMinor',new_tax,'subtotalMinor',subtotal,'taxTotalMinor',taxes,'exceptionId',exception_id,'exceptionStatus',CASE WHEN needs_exception THEN 'pending' ELSE NULL END);
END $$;
CREATE OR REPLACE FUNCTION private.resolve_purchase_bill_variance_exception_atomic(
  _company uuid, _exception uuid, _decision text, _resolution_note text
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE ex public.purchase_bill_variance_exceptions; b public.purchase_bills; cumulative_qty numeric; cumulative_net numeric; expected bigint;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_company_permission(_company,'purchases.authorise') THEN
    RAISE EXCEPTION 'Purchase authorisation denied' USING ERRCODE='42501';
  END IF;
  IF _decision NOT IN ('approve','reject') OR _resolution_note IS NULL
     OR length(btrim(_resolution_note))<8 OR length(btrim(_resolution_note))>1000 THEN
    RAISE EXCEPTION 'Choose approve or reject and provide a resolution note of 8 to 1000 characters';
  END IF;
  SELECT * INTO ex FROM public.purchase_bill_variance_exceptions WHERE company_id=_company AND id=_exception FOR UPDATE;
  IF NOT FOUND OR ex.status<>'pending' THEN RAISE EXCEPTION 'Pending invoice variance exception not found'; END IF;
  IF ex.created_by=auth.uid() THEN RAISE EXCEPTION 'Maker-checker control: the exception creator cannot resolve it' USING ERRCODE='42501'; END IF;
  SELECT * INTO b FROM public.purchase_bills WHERE company_id=_company AND id=ex.bill_id FOR UPDATE;
  IF NOT FOUND OR b.status::text<>'draft' OR b.posted_journal_id IS NOT NULL THEN RAISE EXCEPTION 'Only draft unposted bills can have variance exceptions resolved'; END IF;
  SELECT coalesce(sum(bl.quantity),0),coalesce(sum(bl.net_minor),0) INTO cumulative_qty,cumulative_net
  FROM public.purchase_bill_lines bl JOIN public.purchase_bills pb ON pb.id=bl.bill_id AND pb.company_id=bl.company_id
  WHERE bl.company_id=_company AND bl.purchase_order_line_id=ex.purchase_order_line_id AND pb.status::text<>'void';
  SELECT trunc(pol.net_minor::numeric*cumulative_qty/pol.quantity)::bigint INTO expected
  FROM public.purchase_order_lines pol WHERE pol.company_id=_company AND pol.id=ex.purchase_order_line_id;
  IF expected IS DISTINCT FROM ex.expected_cumulative_net_minor OR cumulative_net IS DISTINCT FROM ex.actual_cumulative_net_minor THEN
    RAISE EXCEPTION 'Invoice variance changed; submit a new exception for current bill values' USING ERRCODE='40001';
  END IF;
  UPDATE public.purchase_bill_variance_exceptions SET status=CASE WHEN _decision='approve' THEN 'approved' ELSE 'rejected' END,
    resolution_note=btrim(_resolution_note),resolved_by=auth.uid(),resolved_at=clock_timestamp(),updated_at=clock_timestamp()
  WHERE company_id=_company AND id=_exception RETURNING * INTO ex;
  PERFORM public.record_audit_event(_company,'purchase_bill_variance_exception_'||_decision,'purchase_bill',ex.bill_id,
    jsonb_build_object('exception_id',_exception,'bill_line_id',ex.bill_line_id,'purchase_order_line_id',ex.purchase_order_line_id,
      'expected_cumulative_net_minor',expected,'actual_cumulative_net_minor',cumulative_net,'reason',ex.reason,
      'resolution_note',ex.resolution_note,'resolved_by',auth.uid(),'posts',false));
  RETURN jsonb_build_object('id',ex.id,'billId',ex.bill_id,'status',ex.status,'resolvedAt',ex.resolved_at);
END $$;
CREATE OR REPLACE FUNCTION public.resolve_purchase_bill_variance_exception_atomic(
  _company uuid, _exception uuid, _decision text, _resolution_note text
)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT private.resolve_purchase_bill_variance_exception_atomic(_company,_exception,_decision,_resolution_note)
$$;
CREATE OR REPLACE FUNCTION public.update_purchase_order_bill_line_price_atomic(
  _company uuid, _bill uuid, _line uuid, _unit_price_minor bigint, _discount_minor bigint,
  _expected_updated_at timestamptz, _exception_reason text
)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT private.update_purchase_order_bill_line_price_atomic(_company,_bill,_line,_unit_price_minor,_discount_minor,_expected_updated_at,_exception_reason)
$$;
REVOKE ALL ON FUNCTION private.update_purchase_order_bill_line_price_atomic(uuid,uuid,uuid,bigint,bigint,timestamptz,text), public.update_purchase_order_bill_line_price_atomic(uuid,uuid,uuid,bigint,bigint,timestamptz,text), private.resolve_purchase_bill_variance_exception_atomic(uuid,uuid,text,text), public.resolve_purchase_bill_variance_exception_atomic(uuid,uuid,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.update_purchase_order_bill_line_price_atomic(uuid,uuid,uuid,bigint,bigint,timestamptz,text), private.resolve_purchase_bill_variance_exception_atomic(uuid,uuid,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_purchase_order_bill_line_price_atomic(uuid,uuid,uuid,bigint,bigint,timestamptz,text), public.resolve_purchase_bill_variance_exception_atomic(uuid,uuid,text,text) TO authenticated;

NOTIFY pgrst, 'reload schema';
