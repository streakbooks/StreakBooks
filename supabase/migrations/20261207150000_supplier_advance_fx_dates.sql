CREATE OR REPLACE FUNCTION public.fx_realise_allocation(_kind TEXT, _alloc_id UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  _company UUID;
  _doc UUID;
  _amt BIGINT;
  _ccy CHAR(3);
  _base CHAR(3);
  _date DATE;
  _settle_j UUID;
  _doc_j UUID;
  _settle_rate NUMERIC;
  _doc_rate NUMERIC;
  _orig BIGINT;
  _settle BIGINT;
  _gl BIGINT;
  _ctrl UUID;
  _fx_acct UUID;
  _jid UUID;
  _existing public.fx_realised_postings%ROWTYPE;
  _lines JSONB;
  _label TEXT;
BEGIN
  SELECT * INTO _existing FROM public.fx_realised_postings WHERE kind = _kind AND allocation_id = _alloc_id;
  IF FOUND THEN RETURN _existing.journal_id; END IF;

  IF _kind = 'sales' THEN
    SELECT a.company_id, a.invoice_id, a.amount_minor, COALESCE(a.allocated_on, r.receipt_date),
           r.posted_journal_id, r.currency_code, i.posted_journal_id
      INTO _company, _doc, _amt, _date, _settle_j, _ccy, _doc_j
    FROM public.sales_receipt_allocations a
    JOIN public.sales_receipts r ON r.id = a.receipt_id AND r.status = 'posted'
    JOIN public.sales_invoices i ON i.id = a.invoice_id
    WHERE a.id = _alloc_id AND a.reversed_on IS NULL;
    _label := 'customer receipt';
  ELSIF _kind = 'purchases' THEN
    SELECT a.company_id, a.bill_id, a.amount_minor, a.allocated_on,
           p.posted_journal_id, p.currency_code, b.posted_journal_id, p.fx_rate_to_base, b.fx_rate_to_base
      INTO _company, _doc, _amt, _date, _settle_j, _ccy, _doc_j, _settle_rate, _doc_rate
    FROM public.supplier_payment_allocations a
    JOIN public.supplier_payments p ON p.id = a.payment_id AND p.company_id = a.company_id AND p.status::TEXT = 'paid'
    JOIN public.purchase_bills b ON b.id = a.bill_id AND b.company_id = a.company_id
    WHERE a.id = _alloc_id;
    _label := 'supplier payment';
  ELSE
    RAISE EXCEPTION 'Unknown FX allocation kind %', _kind;
  END IF;

  IF _company IS NULL OR _settle_j IS NULL OR _doc_j IS NULL THEN RETURN NULL; END IF;

  SELECT base_currency INTO _base FROM public.companies WHERE id = _company;
  IF upper(_ccy::TEXT) = upper(_base::TEXT) THEN RETURN NULL; END IF;

  IF _kind = 'sales' THEN
  SELECT fx_rate_to_base INTO _settle_rate FROM public.journals WHERE id = _settle_j;
  SELECT fx_rate_to_base INTO _doc_rate FROM public.journals WHERE id = _doc_j;
  ELSE
    -- The payment journal is denominated in base currency and carries rate 1.
    SELECT coalesce(_doc_rate,j.fx_rate_to_base) INTO _doc_rate FROM public.journals j
      WHERE j.id=_doc_j AND j.company_id=_company;
    IF _settle_rate IS NULL OR _settle_rate<=0 OR _doc_rate IS NULL OR _doc_rate<=0 THEN
      RAISE EXCEPTION 'Missing foreign settlement or bill rate';
    END IF;
  END IF;
  IF _settle_rate IS NULL OR _doc_rate IS NULL THEN RETURN NULL; END IF;

  _orig := public.fx_to_base_minor(_amt, _doc_rate, _ccy, _base);
  _settle := public.fx_to_base_minor(_amt, _settle_rate, _ccy, _base);
  -- Receipts: receiving more base than booked is a gain. Payments: paying less base than booked is a gain.
  _gl := CASE WHEN _kind = 'sales' THEN _settle - _orig ELSE _orig - _settle END;

  IF _gl = 0 THEN
    INSERT INTO public.fx_realised_postings (
      company_id, kind, allocation_id, document_id, currency_code, settled_minor,
      document_rate, settlement_rate, gain_loss_base_minor, journal_id
    ) VALUES (_company, _kind, _alloc_id, _doc, _ccy, _amt, _doc_rate, _settle_rate, 0, NULL)
    ON CONFLICT (kind, allocation_id) DO NOTHING;
    RETURN NULL;
  END IF;

  _ctrl := public.ledger_control_account(_company, CASE WHEN _kind = 'sales' THEN 'ar' ELSE 'ap' END);
  IF _ctrl IS NULL THEN
    RAISE EXCEPTION 'The % control account is missing, so realised FX cannot be posted', CASE WHEN _kind = 'sales' THEN 'receivables' ELSE 'payables' END;
  END IF;
  _fx_acct := public.ensure_fx_account(_company, CASE WHEN _gl > 0 THEN 'realised_gain' ELSE 'realised_loss' END);

  IF _gl > 0 THEN
    _lines := jsonb_build_array(
      jsonb_build_object('account_id', _ctrl, 'description', 'Realised FX', 'debit_minor', _gl, 'credit_minor', 0),
      jsonb_build_object('account_id', _fx_acct, 'description', 'Realised FX gain', 'debit_minor', 0, 'credit_minor', _gl));
  ELSE
    _lines := jsonb_build_array(
      jsonb_build_object('account_id', _fx_acct, 'description', 'Realised FX loss', 'debit_minor', -_gl, 'credit_minor', 0),
      jsonb_build_object('account_id', _ctrl, 'description', 'Realised FX', 'debit_minor', 0, 'credit_minor', -_gl));
  END IF;

  _jid := public.post_journal(jsonb_build_object(
    'company_id', _company,
    'journal_date', _date,
    'memo', 'Realised FX on ' || _label || ' (' || _ccy || ' booked at ' || _doc_rate::TEXT || ', settled at ' || _settle_rate::TEXT || ')',
    'currency_code', _base,
    'fx_rate_to_base', 1,
    'source_type', 'fx_realised',
    'source_id', _alloc_id,
    'idempotency_key', 'fx_realised:' || _kind || ':' || _alloc_id::TEXT || ':post',
    'lines', _lines
  ));

  INSERT INTO public.fx_journal_tags (journal_id, company_id, currency_code, kind)
  VALUES (_jid, _company, _ccy, 'realised') ON CONFLICT (journal_id) DO NOTHING;

  INSERT INTO public.fx_realised_postings (
    company_id, kind, allocation_id, document_id, currency_code, settled_minor,
    document_rate, settlement_rate, gain_loss_base_minor, journal_id
  ) VALUES (_company, _kind, _alloc_id, _doc, _ccy, _amt, _doc_rate, _settle_rate, _gl, _jid)
  ON CONFLICT (kind, allocation_id) DO NOTHING;

  RETURN _jid;
END;
$$;

CREATE OR REPLACE FUNCTION public.reverse_supplier_payment(payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  _uid UUID := auth.uid();
  _company UUID := NULLIF(payload->>'company_id', '')::UUID;
  _pay RECORD;
  _alloc RECORD;
  _reason TEXT := NULLIF(left(trim(COALESCE(payload->>'reason', '')), 500), '');
  _date DATE;
  _vj UUID;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF _company IS NULL THEN RAISE EXCEPTION 'company_id is required'; END IF;
  IF NOT public.is_company_member(_company) THEN
    RAISE EXCEPTION 'You do not have access to that organisation';
  END IF;
  IF NOT public.has_company_permission(_company, 'purchases.payment') THEN
    RAISE EXCEPTION 'You do not have permission to reverse supplier payments';
  END IF;
  IF _reason IS NULL OR length(_reason) < 3 THEN
    RAISE EXCEPTION 'A void reason is required (at least 3 characters)';
  END IF;

  SELECT * INTO _pay FROM public.supplier_payments
  WHERE id = NULLIF(payload->>'payment_id', '')::UUID AND company_id = _company FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment not found'; END IF;
  IF _pay.status::TEXT = 'void' THEN RAISE EXCEPTION 'Payment is already voided'; END IF;
  IF _pay.posted_journal_id IS NULL THEN RAISE EXCEPTION 'Payment has no posted journal to reverse'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.money_document_credit_uses u
    JOIN public.money_documents d ON d.id = u.document_id
    WHERE u.source_kind = 'supplier_payment' AND u.source_id = _pay.id AND d.status <> 'void'
  ) THEN
    RAISE EXCEPTION 'This payment has been refunded. Void the refund first.';
  END IF;

  _date := COALESCE(NULLIF(payload->>'void_date', '')::DATE, CURRENT_DATE);
  IF _date < _pay.payment_date THEN
    RAISE EXCEPTION 'Void date cannot be before the payment date';
  END IF;
  IF _date > CURRENT_DATE THEN
    RAISE EXCEPTION 'Void date cannot be in the future';
  END IF;

  FOR _alloc IN
    SELECT a.bill_id, a.amount_minor FROM public.supplier_payment_allocations a
    WHERE a.payment_id = _pay.id ORDER BY a.bill_id
  LOOP
    PERFORM 1 FROM public.purchase_bills WHERE id = _alloc.bill_id FOR UPDATE;
  END LOOP;
  FOR _alloc IN
    SELECT a.id, a.allocated_on, a.bill_id, a.amount_minor FROM public.supplier_payment_allocations a WHERE a.payment_id = _pay.id
  LOOP
    IF _alloc.allocated_on > _date THEN RAISE EXCEPTION 'Void date cannot precede an allocation'; END IF;
    PERFORM public.fx_reverse_realised('purchases',_alloc.id,_date);
    UPDATE public.purchase_bills
    SET amount_paid_minor = GREATEST(0, amount_paid_minor - _alloc.amount_minor),
        status = (CASE
                   WHEN status::TEXT = 'void' THEN status::TEXT
                   WHEN GREATEST(0, amount_paid_minor - _alloc.amount_minor) + amount_credited_minor >= total_minor THEN 'paid'
                   WHEN GREATEST(0, amount_paid_minor - _alloc.amount_minor) + amount_credited_minor > 0 THEN 'partly_paid'
                   ELSE 'authorised' END)::public.purchase_doc_status,
        updated_at = now()
    WHERE id = _alloc.bill_id;
  END LOOP;
  DELETE FROM public.supplier_payment_allocations WHERE payment_id = _pay.id;

  _vj := public.reverse_journal_on(_pay.posted_journal_id, _date, 'supplier_payment:' || _pay.id::TEXT || ':void');

  UPDATE public.supplier_payments
  SET status = 'void',
      unallocated_minor = 0,
      void_journal_id = _vj,
      void_reason = _reason,
      void_date = _date,
      voided_at = now(),
      updated_at = now()
  WHERE id = _pay.id;

  PERFORM public.record_audit_event(
    _company, 'supplier_payment.reverse', 'supplier_payment', _pay.id,
    jsonb_build_object('void_journal_id', _vj, 'reason', _reason, 'void_date', _date)
  );
  RETURN jsonb_build_object('id', _pay.id, 'void_journal_id', _vj, 'void_date', _date);
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_fx_purchase_alloc_insert()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.supplier_payments p WHERE p.id = NEW.payment_id AND p.status::TEXT = 'paid') THEN
    PERFORM public.fx_realise_allocation('purchases', NEW.id);
  END IF;
  RETURN NEW;
END;
$$;
