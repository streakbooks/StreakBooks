-- Store human-confirmed document review field changes as tenant-scoped IDP learning evidence.
-- This captures accepted changes only; it does not approve, post, or alter accounting records.

CREATE UNIQUE INDEX IF NOT EXISTS document_reviews_company_id_id_unique
  ON public.document_reviews(company_id, id);

CREATE TABLE IF NOT EXISTS public.document_idp_correction_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  review_id uuid NOT NULL,
  attachment_id uuid NOT NULL,
  review_version integer NOT NULL CHECK (review_version >= 2),
  field_key text NOT NULL CHECK (field_key IN (
    'document_type', 'reference', 'supplier_name', 'document_date', 'currency_code', 'total_minor'
  )),
  previous_value text,
  accepted_value text NOT NULL CHECK (char_length(accepted_value) <= 3000),
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT document_idp_corrections_review_version_field_unique
    UNIQUE (review_id, review_version, field_key),
  CONSTRAINT document_idp_corrections_attachment_same_company
    FOREIGN KEY (company_id, attachment_id)
    REFERENCES public.document_attachments(company_id, id) ON DELETE CASCADE,
  CONSTRAINT document_idp_corrections_review_same_company
    FOREIGN KEY (company_id, review_id)
    REFERENCES public.document_reviews(company_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS document_idp_corrections_company_field_recent
  ON public.document_idp_correction_events(company_id, field_key, created_at DESC);
CREATE INDEX IF NOT EXISTS document_idp_corrections_review_history
  ON public.document_idp_correction_events(company_id, review_id, created_at DESC);

ALTER TABLE public.document_idp_correction_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.document_idp_correction_events FROM PUBLIC, anon;
GRANT SELECT ON public.document_idp_correction_events TO authenticated;

DROP POLICY IF EXISTS document_idp_corrections_read ON public.document_idp_correction_events;
CREATE POLICY document_idp_corrections_read
  ON public.document_idp_correction_events FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.document_attachments a
    WHERE a.company_id = document_idp_correction_events.company_id
      AND a.id = document_idp_correction_events.attachment_id
      AND a.entity_type = 'company'
      AND a.deleted_at IS NULL
      AND public.can_access_attachment(a.company_id, a.entity_type, 'view')
  ));

CREATE SCHEMA IF NOT EXISTS private;
CREATE OR REPLACE FUNCTION private.record_document_idp_corrections()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  _field text;
  _old text;
  _new text;
BEGIN
  FOREACH _field IN ARRAY ARRAY[
    'document_type', 'reference', 'supplier_name', 'document_date', 'currency_code', 'total_minor'
  ] LOOP
    _old := CASE _field
      WHEN 'document_type' THEN OLD.document_type
      WHEN 'reference' THEN OLD.reference
      WHEN 'supplier_name' THEN OLD.supplier_name
      WHEN 'document_date' THEN OLD.document_date::text
      WHEN 'currency_code' THEN OLD.currency_code
      WHEN 'total_minor' THEN OLD.total_minor::text
    END;
    _new := CASE _field
      WHEN 'document_type' THEN NEW.document_type
      WHEN 'reference' THEN NEW.reference
      WHEN 'supplier_name' THEN NEW.supplier_name
      WHEN 'document_date' THEN NEW.document_date::text
      WHEN 'currency_code' THEN NEW.currency_code
      WHEN 'total_minor' THEN NEW.total_minor::text
    END;
    IF _old IS DISTINCT FROM _new AND _new IS NOT NULL AND auth.uid() IS NOT NULL THEN
      INSERT INTO public.document_idp_correction_events (
        company_id, review_id, attachment_id, review_version, field_key,
        previous_value, accepted_value, actor_user_id
      ) VALUES (
        NEW.company_id, NEW.id, NEW.attachment_id, NEW.version, _field,
        _old, _new, auth.uid()
      );
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.record_document_idp_corrections()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS document_reviews_idp_learning ON public.document_reviews;
CREATE TRIGGER document_reviews_idp_learning
  AFTER UPDATE ON public.document_reviews
  FOR EACH ROW EXECUTE FUNCTION private.record_document_idp_corrections();
