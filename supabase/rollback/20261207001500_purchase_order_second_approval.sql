BEGIN;
LOCK TABLE public.purchase_orders IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS(SELECT FROM public.purchase_orders WHERE second_approval_threshold_minor IS NOT NULL) OR
 EXISTS(SELECT FROM public.organisation_config WHERE category='purchases' AND document->>'po_second_approval_minor' IS NOT NULL)
 THEN RAISE EXCEPTION 'Preserve configured or submitted approval policies before rollback'; END IF;
END $$;
DROP TRIGGER po_second_review ON public.purchase_orders;
DROP FUNCTION private.po_second_review();
ALTER TABLE public.purchase_orders DROP COLUMN first_reviewer_id,DROP COLUMN first_reviewed_at,DROP COLUMN second_approval_threshold_minor;
ALTER TABLE public.organisation_config DROP CONSTRAINT po_second_threshold_valid;
NOTIFY pgrst,'reload schema';
COMMIT;
