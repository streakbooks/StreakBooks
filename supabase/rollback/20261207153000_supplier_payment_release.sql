BEGIN;
LOCK TABLE public.supplier_payment_proposals IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS(SELECT FROM public.supplier_payment_proposals) OR EXISTS(SELECT FROM public.organisation_config WHERE category='purchases' AND document->>'payment_release_required'='true')
 THEN RAISE EXCEPTION 'Preserve payment release history and active policies before rollback'; END IF;
END $$;
DROP FUNCTION public.payment_review_queue(uuid,integer);
DROP FUNCTION public.decide_supplier_payment(uuid,uuid,text,text),public.record_supplier_payment(jsonb),public.record_supplier_payment_batch(jsonb);
DROP FUNCTION private.submit_supplier_payment(jsonb,boolean);
ALTER FUNCTION private.record_supplier_payment(jsonb) SET SCHEMA public;
ALTER FUNCTION private.record_supplier_payment_batch(jsonb) SET SCHEMA public;
GRANT EXECUTE ON FUNCTION public.record_supplier_payment(jsonb),public.record_supplier_payment_batch(jsonb) TO authenticated;
DROP TABLE public.supplier_payment_proposals;
ALTER TABLE public.organisation_config DROP CONSTRAINT payment_release_boolean;
ALTER TABLE public.organisation_config DROP CONSTRAINT payment_review_threshold;
NOTIFY pgrst,'reload schema';
COMMIT;
