-- Enforce record scope and module permissions inside the SECURITY DEFINER RPC.
-- The server-function checks are defense in depth; this function is also a
-- callable PostgREST endpoint and must not rely on the TypeScript adapter.

CREATE OR REPLACE FUNCTION public.messaging_open_record_discussion(
  _company_id UUID,
  _record_type TEXT,
  _record_id UUID,
  _visibility TEXT DEFAULT 'internal',
  _title TEXT DEFAULT NULL,
  _deep_link_path TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid UUID := auth.uid();
  _conversation_id UUID;
  _settings public.messaging_settings;
  _vis TEXT := COALESCE(_visibility, 'internal');
  _required_permission TEXT;
  _safe_deep_link_path TEXT;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF NOT public.is_company_member(_company_id) THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF NOT public.has_company_permission(_company_id, 'messaging.link_records') THEN
    RAISE EXCEPTION 'missing messaging.link_records';
  END IF;
  IF _record_id IS NULL THEN RAISE EXCEPTION 'record required'; END IF;

  _required_permission := CASE _record_type
    WHEN 'sales_invoice' THEN 'sales.view'
    WHEN 'sales_quote' THEN 'sales.view'
    WHEN 'sales_credit_note' THEN 'sales.view'
    WHEN 'sales_receipt' THEN 'sales.view'
    WHEN 'journal' THEN 'banking.view'
    WHEN 'purchase_order' THEN 'purchases.view'
    WHEN 'purchase_bill' THEN 'purchases.view'
    WHEN 'supplier_payment' THEN 'purchases.view'
    WHEN 'expense_claim' THEN 'expenses.view'
    WHEN 'hr_leave_request' THEN 'hr.leave.manage'
    WHEN 'contact' THEN 'contacts.manage'
    WHEN 'advisor_engagement' THEN 'messaging.create'
    ELSE NULL
  END;
  IF _required_permission IS NULL THEN
    RAISE EXCEPTION 'unsupported record type';
  END IF;
  IF NOT public.has_company_permission(_company_id, _required_permission) THEN
    RAISE EXCEPTION 'missing record view permission';
  END IF;

  IF _vis IN ('customer', 'vendor') THEN
    RAISE EXCEPTION 'external discussions must use the authorized portal flow';
  END IF;
  IF _vis NOT IN ('internal', 'hr_private', 'advisor') THEN
    RAISE EXCEPTION 'invalid record discussion visibility';
  END IF;
  IF _vis = 'hr_private' AND _record_type <> 'hr_leave_request' THEN
    RAISE EXCEPTION 'hr_private visibility is not allowed for this record type';
  END IF;
  IF _vis = 'advisor' AND _record_type <> 'advisor_engagement' THEN
    RAISE EXCEPTION 'advisor visibility is not allowed for this record type';
  END IF;

  _safe_deep_link_path := CASE _record_type
    WHEN 'sales_invoice' THEN '/sales/invoices/' || _record_id::text
    WHEN 'sales_quote' THEN '/sales/quotes/' || _record_id::text
    WHEN 'sales_credit_note' THEN '/sales/credit-notes/' || _record_id::text
    WHEN 'sales_receipt' THEN '/sales/receipts/' || _record_id::text
    WHEN 'journal' THEN '/banking/journal/' || _record_id::text
    WHEN 'purchase_order' THEN '/purchases/orders/' || _record_id::text
    WHEN 'purchase_bill' THEN '/purchases/bills/' || _record_id::text
    WHEN 'supplier_payment' THEN '/purchases/payments/' || _record_id::text
    WHEN 'expense_claim' THEN '/expense-management/claims/' || _record_id::text
    WHEN 'hr_leave_request' THEN '/hr/leave/' || _record_id::text
    WHEN 'contact' THEN '/contacts/' || _record_id::text
    WHEN 'advisor_engagement' THEN '/advisors-admin/engagements?id=' || _record_id::text
  END;

  _settings := public.messaging_ensure_settings(_company_id);
  IF NOT _settings.enabled THEN RAISE EXCEPTION 'messaging disabled'; END IF;

  SELECT rl.conversation_id INTO _conversation_id
  FROM public.messaging_record_links rl
  JOIN public.messaging_conversations c ON c.id = rl.conversation_id
  WHERE rl.company_id = _company_id
    AND rl.record_type = _record_type
    AND rl.record_id = _record_id
    AND c.visibility = _vis
  LIMIT 1;

  IF _conversation_id IS NOT NULL THEN
    INSERT INTO public.messaging_conversation_members (
      company_id, conversation_id, participant_kind, user_id, member_role, status
    ) VALUES (_company_id, _conversation_id, 'member', _uid, 'member', 'active')
    ON CONFLICT DO NOTHING;
    UPDATE public.messaging_conversation_members
    SET status = 'active', left_at = NULL
    WHERE conversation_id = _conversation_id AND user_id = _uid;
    RETURN _conversation_id;
  END IF;

  INSERT INTO public.messaging_conversations (
    company_id, conversation_type, visibility, title, created_by
  ) VALUES (
    _company_id, 'record', _vis,
    COALESCE(NULLIF(btrim(_title), ''), _record_type || ' discussion'),
    _uid
  ) RETURNING id INTO _conversation_id;

  INSERT INTO public.messaging_conversation_members (
    company_id, conversation_id, participant_kind, user_id, member_role, status
  ) VALUES (_company_id, _conversation_id, 'member', _uid, 'owner', 'active');

  INSERT INTO public.messaging_record_links (
    company_id, conversation_id, record_type, record_id, deep_link_path, created_by
  ) VALUES (
    _company_id, _conversation_id, _record_type, _record_id, _safe_deep_link_path, _uid
  );

  PERFORM public.messaging_write_audit(
    _company_id, 'conversation.open_record', 'messaging_conversations', _conversation_id::text,
    jsonb_build_object('record_type', _record_type, 'record_id', _record_id, 'visibility', _vis)
  );
  RETURN _conversation_id;
END;
$$;

REVOKE ALL ON FUNCTION public.messaging_open_record_discussion(UUID, TEXT, UUID, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.messaging_open_record_discussion(UUID, TEXT, UUID, TEXT, TEXT, TEXT)
  TO authenticated;

-- Repair paths created before the RPC derived them from the record type.
UPDATE public.messaging_record_links
SET deep_link_path = CASE record_type
  WHEN 'sales_invoice' THEN '/sales/invoices/' || record_id::text
  WHEN 'sales_quote' THEN '/sales/quotes/' || record_id::text
  WHEN 'sales_credit_note' THEN '/sales/credit-notes/' || record_id::text
  WHEN 'sales_receipt' THEN '/sales/receipts/' || record_id::text
  WHEN 'journal' THEN '/banking/journal/' || record_id::text
  WHEN 'purchase_order' THEN '/purchases/orders/' || record_id::text
  WHEN 'purchase_bill' THEN '/purchases/bills/' || record_id::text
  WHEN 'supplier_payment' THEN '/purchases/payments/' || record_id::text
  WHEN 'expense_claim' THEN '/expense-management/claims/' || record_id::text
  WHEN 'hr_leave_request' THEN '/hr/leave/' || record_id::text
  WHEN 'contact' THEN '/contacts/' || record_id::text
  WHEN 'advisor_engagement' THEN '/advisors-admin/engagements?id=' || record_id::text
END
WHERE record_type IN (
  'sales_invoice', 'sales_quote', 'sales_credit_note', 'sales_receipt', 'journal',
  'purchase_order', 'purchase_bill', 'supplier_payment', 'expense_claim',
  'hr_leave_request', 'contact', 'advisor_engagement'
)
AND deep_link_path IS DISTINCT FROM CASE record_type
  WHEN 'sales_invoice' THEN '/sales/invoices/' || record_id::text
  WHEN 'sales_quote' THEN '/sales/quotes/' || record_id::text
  WHEN 'sales_credit_note' THEN '/sales/credit-notes/' || record_id::text
  WHEN 'sales_receipt' THEN '/sales/receipts/' || record_id::text
  WHEN 'journal' THEN '/banking/journal/' || record_id::text
  WHEN 'purchase_order' THEN '/purchases/orders/' || record_id::text
  WHEN 'purchase_bill' THEN '/purchases/bills/' || record_id::text
  WHEN 'supplier_payment' THEN '/purchases/payments/' || record_id::text
  WHEN 'expense_claim' THEN '/expense-management/claims/' || record_id::text
  WHEN 'hr_leave_request' THEN '/hr/leave/' || record_id::text
  WHEN 'contact' THEN '/contacts/' || record_id::text
  WHEN 'advisor_engagement' THEN '/advisors-admin/engagements?id=' || record_id::text
END;
