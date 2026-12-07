ALTER TABLE public.organisation_config ADD CONSTRAINT po_second_threshold_valid CHECK (
 category <> 'purchases' OR NOT (document ? 'po_second_approval_minor')
 OR document->'po_second_approval_minor'='null'::jsonb
 OR (jsonb_typeof(document->'po_second_approval_minor')='number'
 AND (document->>'po_second_approval_minor')::numeric BETWEEN 0 AND 9007199254740991
 AND trunc((document->>'po_second_approval_minor')::numeric)=(document->>'po_second_approval_minor')::numeric)
);
ALTER TABLE public.purchase_orders
 ADD COLUMN second_approval_threshold_minor bigint,
 ADD COLUMN first_reviewer_id uuid REFERENCES auth.users(id),
 ADD COLUMN first_reviewed_at timestamptz,
 ADD CONSTRAINT po_distinct_reviewers CHECK (first_reviewer_id IS NULL OR
   (first_reviewer_id IS DISTINCT FROM approved_by AND first_reviewer_id IS DISTINCT FROM submitted_by
    AND first_reviewer_id IS DISTINCT FROM created_by AND first_reviewed_at IS NOT NULL));

CREATE FUNCTION private.po_second_review() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='INSERT' THEN
   NEW.second_approval_threshold_minor:=NULL;
   NEW.first_reviewer_id:=NULL;
   NEW.first_reviewed_at:=NULL;
   RETURN NEW;
 END IF;
 NEW.second_approval_threshold_minor:=OLD.second_approval_threshold_minor;
 NEW.first_reviewer_id:=OLD.first_reviewer_id;
 NEW.first_reviewed_at:=OLD.first_reviewed_at;
 IF NEW.approval_state='draft' THEN
   NEW.second_approval_threshold_minor:=NULL;
   NEW.first_reviewer_id:=NULL;
   NEW.first_reviewed_at:=NULL;
 ELSIF NEW.approval_state='pending' AND OLD.approval_state IN ('draft','rejected') THEN
   SELECT (document->>'po_second_approval_minor')::numeric::bigint INTO NEW.second_approval_threshold_minor
   FROM public.organisation_config WHERE company_id=NEW.company_id AND category='purchases';
   NEW.first_reviewer_id:=NULL;
   NEW.first_reviewed_at:=NULL;
 ELSIF OLD.approval_state='pending' AND NEW.approval_state IN ('approved','rejected')
   AND OLD.total_minor>=OLD.second_approval_threshold_minor THEN
   IF auth.uid() IS NULL OR NOT public.has_company_permission(OLD.company_id,'purchases.authorise')
     OR auth.uid() IN (OLD.created_by,OLD.submitted_by,OLD.first_reviewer_id) THEN
     RAISE EXCEPTION 'A different independent reviewer is required' USING ERRCODE='42501';
   END IF;
   IF NEW.approval_state='approved' AND OLD.first_reviewer_id IS NULL THEN
     NEW.approval_state:='pending';
     NEW.first_reviewer_id:=auth.uid();
     NEW.first_reviewed_at:=clock_timestamp();
     NEW.approved_by:=NULL;
     NEW.approved_at:=NULL;
     PERFORM public.record_audit_event(OLD.company_id,'purchase_order.first_review','purchase_order',OLD.id,
       jsonb_build_object('thresholdMinor',OLD.second_approval_threshold_minor,'currency',OLD.currency_code,'version',NEW.version));
   END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.po_second_review() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER po_second_review BEFORE INSERT OR UPDATE ON public.purchase_orders
FOR EACH ROW EXECUTE FUNCTION private.po_second_review();
NOTIFY pgrst,'reload schema';
