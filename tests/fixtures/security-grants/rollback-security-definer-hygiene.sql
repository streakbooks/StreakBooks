-- Disposable replay rollback for 20261203130000_security_definer_execute_hardening.sql.
GRANT EXECUTE ON FUNCTION public.document_internal_notes_before_insert() TO PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.list_company_app_install_requests(uuid) TO PUBLIC, anon;
ALTER FUNCTION public.realestate_internal_status_allowed(text,text) RESET search_path;
DO $$
BEGIN
  IF has_function_privilege('anon', 'public.document_internal_notes_before_insert()', 'EXECUTE') IS FALSE
     OR has_function_privilege('anon', 'public.list_company_app_install_requests(uuid)', 'EXECUTE') IS FALSE
     OR (SELECT proconfig IS NOT NULL FROM pg_proc WHERE oid='public.realestate_internal_status_allowed(text,text)'::regprocedure)
  THEN RAISE EXCEPTION 'security hygiene rollback did not restore the captured synthetic baseline'; END IF;
END
$$;
