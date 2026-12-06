DO $$
DECLARE target_order uuid; event_count bigint; current_version integer;
BEGIN
  SELECT value INTO target_order FROM public.po_test_context WHERE key='supplier_confirmation_order';
  SELECT count(*) INTO event_count FROM public.purchase_order_events
    WHERE purchase_order_events.order_id=target_order AND action='supplier_confirmation';
  SELECT version INTO current_version FROM public.purchase_orders WHERE id=target_order;
  PERFORM public.po_test_assert(event_count=1,'concurrent identical confirmation requests append one event');
  PERFORM public.po_test_assert(current_version=5,'concurrent retries increment the order version once');
END $$;
