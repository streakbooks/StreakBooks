-- Chart of Accounts: complete audit history, restore guard, append-only audit log.
--
-- 1. accounts_write_audit snapshots every user-editable field (previously only code, name,
--    kind and active) and records ARCHIVE / RESTORE as their own actions. Updates that change
--    no tracked field (for example updated_at only) no longer write an audit row.
-- 2. A restored sub-account must not sit under an archived parent. archived_at (never set
--    before) now records when an account was archived and is cleared on restore.
-- 3. coa_audit_log is append-only for application users: authenticated and anon lose the
--    INSERT/UPDATE/DELETE/TRUNCATE grants (RLS already refused them; this removes the grant
--    itself, the SEC-09 pattern). Rows are written only by the SECURITY DEFINER trigger.
-- Additive and idempotent. No data is changed or removed.
--
-- Rollback (verified on the full replay: restores the previous audit function byte-for-byte):
--   DROP TRIGGER IF EXISTS trg_accounts_guard_restore ON public.accounts;
--   DROP FUNCTION IF EXISTS public.accounts_guard_restore();
--   DROP INDEX IF EXISTS public.coa_audit_log_account_created_idx;
--   -- then re-create public.accounts_write_audit() exactly as in
--   -- 20261022230000_chart_of_accounts_enterprise.sql (code/name/kind/active snapshot), and:
--   DROP FUNCTION IF EXISTS private.coa_account_snapshot(public.accounts);
--   The grant revocation (SEC-10) is deliberately not reverted; audit rows written in the new
--   format stay valid for the old reader (extra keys are ignored).

CREATE OR REPLACE FUNCTION private.coa_account_snapshot(_a public.accounts)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'code', _a.code,
    'name', _a.name,
    'description', _a.description,
    'kind', _a.account_kind,
    'type', _a.account_type::text,
    'detail_type', _a.detail_type,
    'parent_id', _a.parent_id,
    'default_tax_code_id', _a.default_tax_code_id,
    'currency_code', _a.currency_code,
    'is_header', _a.is_header,
    'active', _a.is_active,
    'is_payment_enabled', _a.is_payment_enabled,
    'show_on_dashboard_watchlist', _a.show_on_dashboard_watchlist,
    'show_in_expense_claims', _a.show_in_expense_claims,
    'bank_name', _a.bank_name,
    'account_number_masked', _a.account_number_masked
  );
$$;

REVOKE ALL ON FUNCTION private.coa_account_snapshot(public.accounts) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.accounts_write_audit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  _old jsonb;
  _new jsonb := private.coa_account_snapshot(NEW);
  _action text := TG_OP;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    _old := private.coa_account_snapshot(OLD);
    IF _old = _new THEN
      RETURN NEW;
    END IF;
    IF OLD.is_active AND NOT NEW.is_active THEN
      _action := 'ARCHIVE';
    ELSIF NOT OLD.is_active AND NEW.is_active THEN
      _action := 'RESTORE';
    END IF;
  END IF;
  INSERT INTO public.coa_audit_log (company_id, account_id, actor_id, action, old_values, new_values)
  VALUES (NEW.company_id, NEW.id, auth.uid(), _action, _old, _new);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.accounts_write_audit() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.accounts_guard_restore()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NOT OLD.is_active AND NEW.is_active AND NEW.parent_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.accounts p WHERE p.id = NEW.parent_id AND NOT p.is_active
  ) THEN
    RAISE EXCEPTION 'Restore blocked: the parent account is archived. Restore the parent first.'
      USING ERRCODE = '23514';
  END IF;
  IF NOT OLD.is_active AND NEW.is_active THEN
    NEW.archived_by := NULL;
    NEW.archived_at := NULL;
  ELSIF OLD.is_active AND NOT NEW.is_active THEN
    NEW.archived_at := coalesce(NEW.archived_at, now());
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.accounts_guard_restore() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_accounts_guard_restore ON public.accounts;
CREATE TRIGGER trg_accounts_guard_restore
  BEFORE UPDATE OF is_active ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.accounts_guard_restore();

CREATE INDEX IF NOT EXISTS coa_audit_log_account_created_idx
  ON public.coa_audit_log (company_id, account_id, created_at DESC);

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.coa_audit_log FROM anon, authenticated;
REVOKE ALL ON public.coa_audit_log FROM anon;
