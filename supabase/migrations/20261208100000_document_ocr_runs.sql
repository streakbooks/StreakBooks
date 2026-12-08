-- Which OCR provider and engine processed a company document ("Processed by" provenance).
-- Additive only: a new append-only table and two checked RPCs. No backfill, no change to
-- document_reviews, its triggers, optimistic versions or existing row-level security.
-- Rows hold the provider and engine identifiers only: never extracted text or field values.

CREATE TABLE IF NOT EXISTS public.document_ocr_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  attachment_id uuid NOT NULL,
  provider text NOT NULL CHECK (provider IN ('local', 'azure')),
  engine text NOT NULL CHECK (engine ~ '^[a-z0-9][a-z0-9_.+-]{0,199}$'),
  -- Azure only: the provider's analyze result id, so one Azure job is recorded at most once.
  source_ref text CHECK (
    source_ref IS NULL
    OR source_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ),
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT document_ocr_runs_source_ref_azure_only
    CHECK ((provider = 'azure') = (source_ref IS NOT NULL)),
  CONSTRAINT document_ocr_runs_attachment_same_company
    FOREIGN KEY (company_id, attachment_id)
    REFERENCES public.document_attachments(company_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS document_ocr_runs_attachment_recent
  ON public.document_ocr_runs(company_id, attachment_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS document_ocr_runs_azure_job_once
  ON public.document_ocr_runs(company_id, attachment_id, source_ref)
  WHERE source_ref IS NOT NULL;

ALTER TABLE public.document_ocr_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.document_ocr_runs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.document_ocr_runs TO authenticated;

-- Readable by anyone who can view the company document; no direct writes for any client role.
DROP POLICY IF EXISTS document_ocr_runs_read ON public.document_ocr_runs;
CREATE POLICY document_ocr_runs_read ON public.document_ocr_runs FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.document_attachments a
    WHERE a.company_id = document_ocr_runs.company_id
      AND a.id = document_ocr_runs.attachment_id
      AND a.entity_type = 'company'
      AND a.deleted_at IS NULL
      AND public.can_access_attachment(a.company_id, a.entity_type, 'view')
  ));

-- Local (in-browser) runs: the caller must be able to manage the company document (the same right
-- the review form requires); the actor is always the authenticated user. Clients can only ever
-- record provider 'local' through this function.
CREATE OR REPLACE FUNCTION public.record_local_document_ocr_run(
  _company_id uuid,
  _attachment_id uuid,
  _engine text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  _id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT private.mfa_requirement_met() THEN
    RAISE EXCEPTION 'OCR provenance permission required' USING errcode = '42501';
  END IF;
  IF _engine IS NULL OR _engine !~ '^streakbooks-local-[a-z0-9_.+-]{1,180}$' THEN
    RAISE EXCEPTION 'Invalid local OCR engine' USING errcode = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.document_attachments a
    WHERE a.company_id = _company_id
      AND a.id = _attachment_id
      AND a.entity_type = 'company'
      AND a.deleted_at IS NULL
  ) OR NOT public.can_access_attachment(_company_id, 'company', 'manage') THEN
    RAISE EXCEPTION 'Document not found or access denied' USING errcode = '42501';
  END IF;
  INSERT INTO public.document_ocr_runs (company_id, attachment_id, provider, engine, actor_user_id)
  VALUES (_company_id, _attachment_id, 'local', _engine, auth.uid())
  RETURNING id INTO _id;
  RETURN _id;
END;
$$;
REVOKE ALL ON FUNCTION public.record_local_document_ocr_run(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_local_document_ocr_run(uuid, uuid, text)
  TO authenticated, service_role;

-- Azure runs: callable by the server only (service_role), after it has verified the signed job
-- token, the user's MANAGE permission and Azure's own completed result. Users cannot fabricate
-- an Azure completion. Idempotent per Azure result: returns NULL when already recorded.
CREATE OR REPLACE FUNCTION public.record_azure_document_ocr_run(
  _company_id uuid,
  _attachment_id uuid,
  _engine text,
  _source_ref text,
  _actor_user_id uuid
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  _id uuid;
BEGIN
  IF _engine IS NULL OR _engine NOT IN ('prebuilt-invoice', 'prebuilt-receipt', 'prebuilt-layout') THEN
    RAISE EXCEPTION 'Invalid Azure OCR model' USING errcode = '22023';
  END IF;
  IF _source_ref IS NULL
    OR _source_ref !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'Invalid Azure result reference' USING errcode = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.document_attachments a
    WHERE a.company_id = _company_id
      AND a.id = _attachment_id
      AND a.entity_type = 'company'
      AND a.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Document not found' USING errcode = '42501';
  END IF;
  INSERT INTO public.document_ocr_runs
    (company_id, attachment_id, provider, engine, source_ref, actor_user_id)
  VALUES (_company_id, _attachment_id, 'azure', _engine, lower(_source_ref), _actor_user_id)
  ON CONFLICT (company_id, attachment_id, source_ref) WHERE source_ref IS NOT NULL DO NOTHING
  RETURNING id INTO _id;
  RETURN _id;
END;
$$;
REVOKE ALL ON FUNCTION public.record_azure_document_ocr_run(uuid, uuid, text, text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_azure_document_ocr_run(uuid, uuid, text, text, uuid)
  TO service_role;

COMMENT ON TABLE public.document_ocr_runs
  IS 'Append-only OCR provenance: provider and engine identifiers only, never document content.';

NOTIFY pgrst, 'reload schema';
