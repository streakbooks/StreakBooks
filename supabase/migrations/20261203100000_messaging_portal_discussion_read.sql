-- The membership status hook is trigger-only and must not be callable as an API RPC.
REVOKE ALL ON FUNCTION public.messaging_on_company_member_status() FROM PUBLIC, anon, authenticated;

-- Read portal record-discussion messages only for the authenticated portal membership
-- that is an active participant in the record-linked customer/vendor conversation.

CREATE OR REPLACE FUNCTION public.messaging_portal_list_thread(
  _membership_id UUID,
  _conversation_id UUID
)
RETURNS SETOF public.messaging_messages
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid UUID := auth.uid();
  _membership public.portal_memberships;
  _visibility TEXT;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;

  SELECT * INTO _membership
  FROM public.portal_memberships
  WHERE id = _membership_id
    AND status = 'active'
    AND user_id = _uid;
  IF NOT FOUND THEN RAISE EXCEPTION 'portal access denied'; END IF;

  _visibility := CASE _membership.portal_role
    WHEN 'customer' THEN 'customer'
    WHEN 'supplier' THEN 'vendor'
    ELSE NULL
  END;
  IF _visibility IS NULL THEN RAISE EXCEPTION 'portal role not supported'; END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.messaging_settings s
    WHERE s.company_id = _membership.company_id
      AND s.enabled IS TRUE
      AND (
        (_visibility = 'customer' AND s.allow_customer IS TRUE)
        OR (_visibility = 'vendor' AND s.allow_vendor IS TRUE)
      )
  ) THEN
    RAISE EXCEPTION 'portal messaging disabled';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.messaging_conversations c
    JOIN public.messaging_conversation_members cm
      ON cm.conversation_id = c.id
     AND cm.company_id = c.company_id
    JOIN public.messaging_record_links rl
      ON rl.conversation_id = c.id
     AND rl.company_id = c.company_id
    WHERE c.id = _conversation_id
      AND c.company_id = _membership.company_id
      AND c.visibility = _visibility
      AND cm.portal_membership_id = _membership.id
      AND cm.user_id = _uid
      AND cm.status = 'active'
      AND (
        (
          _visibility = 'customer'
          AND rl.record_type = 'sales_invoice'
          AND EXISTS (
            SELECT 1
            FROM public.sales_invoices i
            WHERE i.id = rl.record_id
              AND i.company_id = _membership.company_id
              AND i.contact_id = _membership.contact_id
          )
        )
        OR (
          _visibility = 'vendor'
          AND rl.record_type = 'purchase_order'
          AND EXISTS (
            SELECT 1
            FROM public.purchase_orders po
            WHERE po.id = rl.record_id
              AND po.company_id = _membership.company_id
              AND po.contact_id = _membership.contact_id
          )
        )
      )
  ) THEN
    RAISE EXCEPTION 'conversation unavailable';
  END IF;

  RETURN QUERY
  SELECT recent.*
  FROM (
    SELECT m.*
    FROM public.messaging_messages m
    WHERE m.company_id = _membership.company_id
      AND m.conversation_id = _conversation_id
    ORDER BY m.seq DESC
    LIMIT 200
  ) AS recent
  ORDER BY recent.seq ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.messaging_portal_list_thread(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.messaging_portal_list_thread(UUID, UUID) TO authenticated;
