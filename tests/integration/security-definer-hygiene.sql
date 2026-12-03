\set ON_ERROR_STOP 1
SET client_min_messages = notice;

CREATE FUNCTION pg_temp.ok(_cond boolean, _label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF NOT coalesce(_cond, false) THEN RAISE EXCEPTION 'FAIL %', _label; END IF;
  RAISE NOTICE 'PASS %', _label;
END
$$;

SELECT pg_temp.ok(NOT has_function_privilege('anon', 'public.document_internal_notes_before_insert()', 'EXECUTE'),
  'Anonymous callers cannot execute the document trigger helper');
SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'public.document_internal_notes_before_insert()', 'EXECUTE'),
  'Signed-in callers cannot invoke the document trigger helper directly');
SELECT pg_temp.ok(NOT has_function_privilege('service_role', 'public.document_internal_notes_before_insert()', 'EXECUTE'),
  'Service-role clients cannot invoke the document trigger helper directly');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM aclexplode((SELECT proacl FROM pg_proc WHERE oid='public.document_internal_notes_before_insert()'::regprocedure)) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE'),
  'The document trigger helper is not executable by PUBLIC');
SELECT pg_temp.ok(NOT has_function_privilege('anon', 'public.list_company_app_install_requests(uuid)', 'EXECUTE'),
  'Anonymous callers cannot list company app-install requests');
SELECT pg_temp.ok(has_function_privilege('authenticated', 'public.list_company_app_install_requests(uuid)', 'EXECUTE'),
  'Authenticated callers retain the guarded marketplace RPC');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM aclexplode((SELECT proacl FROM pg_proc WHERE oid='public.list_company_app_install_requests(uuid)'::regprocedure)) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE'),
  'The marketplace RPC is not executable by PUBLIC');
SELECT pg_temp.ok((SELECT proconfig @> ARRAY['search_path=""'] FROM pg_proc WHERE oid='public.realestate_internal_status_allowed(text,text)'::regprocedure),
  'The immutable real-estate status helper has an empty pinned search_path');
SELECT pg_temp.ok(public.realestate_internal_status_allowed('planned','available') AND NOT public.realestate_internal_status_allowed('sold','reserved'),
  'Real-estate transition behavior remains unchanged');
