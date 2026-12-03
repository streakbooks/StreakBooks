-- Tighten anonymous execution on internal helpers and pin the immutable status helper's path.
-- The trigger is invoked by INSERT on document_internal_notes; clients must not call it as RPC.
-- The marketplace reader performs its own company and permission checks and remains available
-- to authenticated callers only.
--
-- Live pre-state (qugoaaizclvkzesptovm, 2026-12-03):
-- document_internal_notes_before_insert() definition md5 8fbb0d13f8a2fff3053cca7e560ae22a;
-- list_company_app_install_requests(uuid) definition md5 d483bbd48c8caf963b8ba0e067d3d206;
-- realestate_internal_status_allowed(text,text) definition md5 aa41dfaf1dd276e9521886cd6e85df4d.
-- Exact definitions and effective grants were captured in docs/security/SECURITY_REVIEW.md.
--
-- Rollback on a disposable database: GRANT EXECUTE ON FUNCTION
-- public.document_internal_notes_before_insert() TO PUBLIC, anon, authenticated, service_role;
-- GRANT EXECUTE ON FUNCTION public.list_company_app_install_requests(uuid) TO PUBLIC, anon;
-- ALTER FUNCTION public.realestate_internal_status_allowed(text,text) RESET search_path;

BEGIN;

REVOKE ALL ON FUNCTION public.document_internal_notes_before_insert() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.list_company_app_install_requests(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_company_app_install_requests(uuid) TO authenticated;
ALTER FUNCTION public.realestate_internal_status_allowed(text,text) SET search_path = '';

COMMIT;
