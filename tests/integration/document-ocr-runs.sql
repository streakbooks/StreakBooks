-- OCR provenance (document_ocr_runs): local runs via a checked user RPC, Azure runs only via the
-- server (service_role) and at most once per Azure result, validation, append-only rows,
-- manage-only recording, view-only reading and two-company isolation. Runs on the FULL
-- migration replay as the `authenticated` role with JWT claims. Synthetic users and companies only.
\set ON_ERROR_STOP 1
SET client_min_messages = notice;
CREATE FUNCTION pg_temp.ok(_c boolean, _l text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF NOT coalesce(_c, false) THEN RAISE EXCEPTION 'FAIL %', _l; END IF; RAISE NOTICE 'PASS %', _l; END $$;
CREATE FUNCTION pg_temp.err(_sql text, _state text, _l text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE _sql;
  EXCEPTION WHEN others THEN
    IF SQLSTATE <> _state THEN
      RAISE EXCEPTION 'FAIL %: expected % got % (%)', _l, _state, SQLSTATE, SQLERRM;
    END IF;
    RAISE NOTICE 'PASS %', _l; RETURN;
  END;
  RAISE EXCEPTION 'FAIL %: expected % but succeeded', _l, _state;
END $$;
CREATE FUNCTION pg_temp.as_user(_uid uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated', 'aal', 'aal1',
    'iat', extract(epoch from now())::bigint)::text, false) $$;
CREATE FUNCTION pg_temp.runs_total() RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$
  SELECT count(*) FROM public.document_ocr_runs $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, anon;

SELECT set_config('linkbooks.trusted', 'on', false);
INSERT INTO auth.users (id, email) VALUES
  ('c1000000-0000-4000-8000-0000000000a1', 'owner-a@ocr.test'),
  ('c1000000-0000-4000-8000-0000000000a4', 'viewer-a@ocr.test'),
  ('c1000000-0000-4000-8000-0000000000b1', 'owner-b@ocr.test');
INSERT INTO public.companies (id, name, country_code, base_currency, fiscal_year_end_month, fiscal_year_end_day, timezone, created_by) VALUES
  ('c1000000-0000-4000-8000-00000000c0a1', 'OCR Tenant A', 'GB', 'GBP', 12, 31, 'UTC', 'c1000000-0000-4000-8000-0000000000a1'),
  ('c1000000-0000-4000-8000-00000000c0b1', 'OCR Tenant B', 'GB', 'GBP', 12, 31, 'UTC', 'c1000000-0000-4000-8000-0000000000b1');
INSERT INTO public.company_members (company_id, user_id, role, status) VALUES
  ('c1000000-0000-4000-8000-00000000c0a1', 'c1000000-0000-4000-8000-0000000000a1', 'owner', 'active'),
  ('c1000000-0000-4000-8000-00000000c0a1', 'c1000000-0000-4000-8000-0000000000a4', 'read_only', 'active'),
  ('c1000000-0000-4000-8000-00000000c0b1', 'c1000000-0000-4000-8000-0000000000b1', 'owner', 'active');
INSERT INTO public.document_attachments (id, company_id, entity_type, entity_id, file_name, storage_path, size_bytes, uploaded_by) VALUES
  ('c1000000-0000-4000-8000-0000000f00a1', 'c1000000-0000-4000-8000-00000000c0a1', 'company', 'c1000000-0000-4000-8000-00000000c0a1', 'bill.pdf',
   'c1000000-0000-4000-8000-00000000c0a1/company/c1000000-0000-4000-8000-00000000c0a1/bill.pdf', 3, 'c1000000-0000-4000-8000-0000000000a1'),
  ('c1000000-0000-4000-8000-0000000f00b1', 'c1000000-0000-4000-8000-00000000c0b1', 'company', 'c1000000-0000-4000-8000-00000000c0b1', 'b.pdf',
   'c1000000-0000-4000-8000-00000000c0b1/company/c1000000-0000-4000-8000-00000000c0b1/b.pdf', 3, 'c1000000-0000-4000-8000-0000000000b1');
SELECT set_config('linkbooks.trusted', 'off', false);

SET ROLE authenticated;

-- A manager records a local run; the actor is the authenticated user.
SELECT pg_temp.as_user('c1000000-0000-4000-8000-0000000000a1');
SELECT pg_temp.ok(public.record_local_document_ocr_run('c1000000-0000-4000-8000-00000000c0a1',
  'c1000000-0000-4000-8000-0000000f00a1',
  'streakbooks-local-paddleocr-ppocrv5+streakbooks-local-tesseract-eng') IS NOT NULL, 'manager records a local run');
SELECT pg_temp.ok((SELECT count(*) FROM public.document_ocr_runs
  WHERE attachment_id = 'c1000000-0000-4000-8000-0000000f00a1' AND provider = 'local'
    AND actor_user_id = 'c1000000-0000-4000-8000-0000000000a1') = 1, 'local run readable and attributed');

-- Users cannot fabricate an Azure completion: the Azure RPC is server-only.
SELECT pg_temp.err($$SELECT public.record_azure_document_ocr_run('c1000000-0000-4000-8000-00000000c0a1',
  'c1000000-0000-4000-8000-0000000f00a1', 'prebuilt-invoice', '55555555-5555-4555-8555-555555555555',
  'c1000000-0000-4000-8000-0000000000a1')$$, '42501', 'users cannot record Azure runs');
-- Invalid engines (including free text or Azure model names) are refused on the local path.
SELECT pg_temp.err($$SELECT public.record_local_document_ocr_run('c1000000-0000-4000-8000-00000000c0a1',
  'c1000000-0000-4000-8000-0000000f00a1', 'prebuilt-invoice')$$, '22023', 'Azure model refused as local engine');
SELECT pg_temp.err($$SELECT public.record_local_document_ocr_run('c1000000-0000-4000-8000-00000000c0a1',
  'c1000000-0000-4000-8000-0000000f00a1', 'Total due 1,234.00 to ACME')$$, '22023', 'document text refused as engine');

-- Another company's document cannot be recorded against, even by naming the wrong company.
SELECT pg_temp.err($$SELECT public.record_local_document_ocr_run('c1000000-0000-4000-8000-00000000c0a1',
  'c1000000-0000-4000-8000-0000000f00b1', 'streakbooks-local-pdfjs-text')$$, '42501', 'cross-company attachment refused');
SELECT pg_temp.err($$SELECT public.record_local_document_ocr_run('c1000000-0000-4000-8000-00000000c0b1',
  'c1000000-0000-4000-8000-0000000f00b1', 'streakbooks-local-pdfjs-text')$$, '42501', 'non-member company refused');

-- Direct writes are not possible for clients; history is append-only.
SELECT pg_temp.err($$INSERT INTO public.document_ocr_runs (company_id, attachment_id, provider, engine)
  VALUES ('c1000000-0000-4000-8000-00000000c0a1', 'c1000000-0000-4000-8000-0000000f00a1', 'local', 'streakbooks-local-pdfjs-text')$$,
  '42501', 'direct insert refused');
SELECT pg_temp.err($$UPDATE public.document_ocr_runs SET engine = 'streakbooks-local-pdfjs-text'$$, '42501', 'update refused');
SELECT pg_temp.err($$DELETE FROM public.document_ocr_runs$$, '42501', 'delete refused');

-- The server (service_role) records an Azure completion once per Azure result.
RESET ROLE;
SET ROLE service_role;
SELECT pg_temp.ok(public.record_azure_document_ocr_run('c1000000-0000-4000-8000-00000000c0a1',
  'c1000000-0000-4000-8000-0000000f00a1', 'prebuilt-invoice', '55555555-5555-4555-8555-555555555555',
  'c1000000-0000-4000-8000-0000000000a1') IS NOT NULL, 'server records an Azure run');
SELECT pg_temp.ok(public.record_azure_document_ocr_run('c1000000-0000-4000-8000-00000000c0a1',
  'c1000000-0000-4000-8000-0000000f00a1', 'prebuilt-invoice', '55555555-5555-4555-8555-555555555555',
  'c1000000-0000-4000-8000-0000000000a1') IS NULL, 'repeated check of the same Azure job is not recorded twice');
SELECT pg_temp.err($$SELECT public.record_azure_document_ocr_run('c1000000-0000-4000-8000-00000000c0a1',
  'c1000000-0000-4000-8000-0000000f00b1', 'prebuilt-invoice', '66666666-6666-4666-8666-666666666666',
  'c1000000-0000-4000-8000-0000000000a1')$$, '42501', 'server cannot attach a run to another company''s file');
SELECT pg_temp.err($$SELECT public.record_azure_document_ocr_run('c1000000-0000-4000-8000-00000000c0a1',
  'c1000000-0000-4000-8000-0000000f00a1', 'gpt-vision', '77777777-7777-4777-8777-777777777777',
  'c1000000-0000-4000-8000-0000000000a1')$$, '22023', 'unknown Azure model refused');
RESET ROLE;
SET ROLE authenticated;

-- A read-only member can see provenance but cannot record runs.
SELECT pg_temp.as_user('c1000000-0000-4000-8000-0000000000a4');
SELECT pg_temp.ok((SELECT count(*) FROM public.document_ocr_runs
  WHERE attachment_id = 'c1000000-0000-4000-8000-0000000f00a1') = 2, 'viewer reads provenance');
SELECT pg_temp.err($$SELECT public.record_local_document_ocr_run('c1000000-0000-4000-8000-00000000c0a1',
  'c1000000-0000-4000-8000-0000000f00a1', 'streakbooks-local-pdfjs-text')$$, '42501', 'viewer cannot record');

-- The other tenant sees nothing from tenant A.
SELECT pg_temp.as_user('c1000000-0000-4000-8000-0000000000b1');
SELECT pg_temp.ok((SELECT count(*) FROM public.document_ocr_runs) = 0, 'cross-tenant read isolation');

RESET ROLE;
SELECT pg_temp.ok(pg_temp.runs_total() = 2, 'only the two valid runs were stored');
SELECT 'document_ocr_runs: checked writes, validation, append-only and tenant isolation passed.' AS result;
