-- Restore exact PO pricing guards. Settings JSON retains the unused tolerance values.
DROP TRIGGER IF EXISTS guard_po_bill_line ON public.purchase_bill_lines;
DROP TRIGGER IF EXISTS guard_po_bill_header ON public.purchase_bills;
DROP TRIGGER IF EXISTS validate_four_way_setting ON public.organisation_config;

DROP FUNCTION IF EXISTS public.resolve_purchase_bill_variance_exception_atomic(uuid,uuid,text,text);
DROP FUNCTION IF EXISTS private.resolve_purchase_bill_variance_exception_atomic(uuid,uuid,text,text);
DROP FUNCTION IF EXISTS public.update_purchase_order_bill_line_price_atomic(uuid,uuid,uuid,bigint,bigint,timestamptz,text);
DROP FUNCTION IF EXISTS private.update_purchase_order_bill_line_price_atomic(uuid,uuid,uuid,bigint,bigint,timestamptz,text);
DROP TABLE IF EXISTS public.purchase_bill_variance_exceptions;
DROP FUNCTION IF EXISTS private.expected_po_bill_line_net(uuid,uuid);
DROP FUNCTION IF EXISTS private.po_bill_price_amendment_active(uuid);
DROP TABLE IF EXISTS private.po_bill_price_amendment_context;
DROP FUNCTION IF EXISTS private.po_price_tolerance_minor(uuid,bigint);
DROP FUNCTION IF EXISTS private.guard_po_bill_line();
DROP FUNCTION IF EXISTS private.guard_po_bill_header();
DROP FUNCTION IF EXISTS private.validate_purchase_order_bill(uuid,uuid);
DROP FUNCTION IF EXISTS private.validate_four_way_setting();

ALTER FUNCTION private.guard_po_bill_line_before_price_variance() RENAME TO guard_po_bill_line;
ALTER FUNCTION private.guard_po_bill_header_before_price_variance() RENAME TO guard_po_bill_header;
ALTER FUNCTION private.validate_purchase_order_bill_before_price_variance(uuid,uuid) RENAME TO validate_purchase_order_bill;
ALTER FUNCTION private.validate_four_way_setting_before_price_variance() RENAME TO validate_four_way_setting;

CREATE OR REPLACE FUNCTION public.validate_purchase_order_bill(_company uuid, _bill uuid)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT private.validate_purchase_order_bill(_company,_bill)
$$;

CREATE TRIGGER guard_po_bill_line BEFORE INSERT OR UPDATE OR DELETE ON public.purchase_bill_lines
  FOR EACH ROW EXECUTE FUNCTION private.guard_po_bill_line();
CREATE TRIGGER guard_po_bill_header BEFORE UPDATE OR DELETE ON public.purchase_bills
  FOR EACH ROW EXECUTE FUNCTION private.guard_po_bill_header();
CREATE TRIGGER validate_four_way_setting BEFORE INSERT OR UPDATE ON public.organisation_config
  FOR EACH ROW EXECUTE FUNCTION private.validate_four_way_setting();
NOTIFY pgrst, 'reload schema';
