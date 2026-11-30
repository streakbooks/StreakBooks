-- Journal Entries: saved drafts, duplicate action and journal table grant hygiene.
--
-- Drafts live in their own table (owner decision 2026-11-30): they never take a journal number,
-- can be dated in any period (closed, locked or future), and never touch the ledger. Posting a
-- draft goes through public.post_journal, the single posting path, with the idempotency key
-- 'journal-draft:<draft id>'. The draft row is locked FOR UPDATE while posting, so concurrent or
-- repeated submissions post exactly once; any failure rolls back both the journal and the draft.
--
-- Writes happen only through the SECURITY DEFINER functions below; app users may only SELECT
-- (RLS: company members). journal_draft_events is append-only history.
--
-- Also revokes the unused direct INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER grants on
-- public.journals and public.journal_lines from anon and authenticated (no app code or invoker
-- function writes them; posting runs inside definer functions). anon loses SELECT too.
--
-- Additive. No existing row is changed.
--
-- Rollback (verified on a disposable replay):
--   DROP FUNCTION IF EXISTS public.post_journal_draft(uuid, uuid, integer);
--   DROP FUNCTION IF EXISTS public.delete_journal_draft(uuid, uuid, integer);
--   DROP FUNCTION IF EXISTS public.duplicate_journal_draft(uuid, text, uuid, date);
--   DROP FUNCTION IF EXISTS public.save_journal_draft(uuid, uuid, integer, jsonb);
--   DROP FUNCTION IF EXISTS private.journal_draft_require(uuid);
--   DROP FUNCTION IF EXISTS private.journal_draft_normalise_lines(uuid, jsonb);
--   DROP FUNCTION IF EXISTS private.journal_draft_log(uuid, uuid, text, integer, jsonb, uuid);
--   DROP TABLE IF EXISTS public.journal_draft_events;
--   DROP TABLE IF EXISTS public.journal_drafts;
--   The journal grant revocation is deliberately not reverted (security hygiene).

CREATE TABLE IF NOT EXISTS public.journal_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'posted', 'deleted')),
  journal_date date NOT NULL CHECK (journal_date BETWEEN DATE '1900-01-01' AND DATE '2200-12-31'),
  memo text CHECK (memo IS NULL OR char_length(memo) <= 500),
  reference text CHECK (reference IS NULL OR char_length(reference) <= 100),
  currency_code text CHECK (currency_code IS NULL OR currency_code ~ '^[A-Z]{3}$'),
  lines jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(lines) = 'array'),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  source_draft_id uuid REFERENCES public.journal_drafts(id) ON DELETE SET NULL,
  source_journal_id uuid REFERENCES public.journals(id) ON DELETE SET NULL,
  posted_journal_id uuid UNIQUE REFERENCES public.journals(id) ON DELETE RESTRICT,
  posted_at timestamptz,
  posted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  deleted_at timestamptz,
  deleted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT journal_drafts_posted_link CHECK ((status = 'posted') = (posted_journal_id IS NOT NULL)),
  CONSTRAINT journal_drafts_deleted_stamp CHECK ((status = 'deleted') = (deleted_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS journal_drafts_company_status_idx
  ON public.journal_drafts (company_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.journal_draft_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  draft_id uuid NOT NULL REFERENCES public.journal_drafts(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('created', 'updated', 'duplicated', 'deleted', 'posted')),
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  version integer NOT NULL,
  snapshot jsonb NOT NULL,
  journal_id uuid REFERENCES public.journals(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS journal_draft_events_draft_idx
  ON public.journal_draft_events (company_id, draft_id, created_at);

ALTER TABLE public.journal_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.journal_draft_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS journal_drafts_member_select ON public.journal_drafts;
CREATE POLICY journal_drafts_member_select ON public.journal_drafts
  FOR SELECT TO authenticated USING (public.is_company_member(company_id));
DROP POLICY IF EXISTS journal_draft_events_member_select ON public.journal_draft_events;
CREATE POLICY journal_draft_events_member_select ON public.journal_draft_events
  FOR SELECT TO authenticated USING (public.is_company_member(company_id));

REVOKE ALL ON public.journal_drafts, public.journal_draft_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.journal_drafts, public.journal_draft_events TO authenticated;
GRANT ALL ON public.journal_drafts, public.journal_draft_events TO service_role;

-- Sensitive ledger tables: reads only for app users; posting runs in definer functions.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.journals, public.journal_lines FROM anon, authenticated;
REVOKE SELECT ON public.journals, public.journal_lines FROM anon;

-- Permission: the same rule as manual posting.
CREATE OR REPLACE FUNCTION private.journal_draft_require(_company_id uuid)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not signed in' USING ERRCODE = '42501';
  END IF;
  IF NOT (
    public.has_company_permission(_company_id, 'journals.manual')
    OR public.has_company_permission(_company_id, 'accounting.post')
  ) THEN
    RAISE EXCEPTION 'You do not have permission to manage journal drafts' USING ERRCODE = '42501';
  END IF;
END;
$$;

-- Canonical draft lines: [{account_id, description, debit_minor, credit_minor}]. Amounts are
-- whole minor units (bigint); a line may be incomplete while drafting (zero amounts) but never
-- has both a debit and a credit. Accounts must belong to the company.
CREATE OR REPLACE FUNCTION private.journal_draft_normalise_lines(_company_id uuid, _lines jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  _line jsonb;
  _n integer := 0;
  _account uuid;
  _debit bigint;
  _credit bigint;
  _description text;
  _out jsonb := '[]'::jsonb;
BEGIN
  IF _lines IS NULL OR jsonb_typeof(_lines) <> 'array' THEN
    RAISE EXCEPTION 'Lines must be a list' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(_lines) > 500 THEN
    RAISE EXCEPTION 'A journal can have at most 500 lines' USING ERRCODE = '22023';
  END IF;
  FOR _line IN SELECT value FROM jsonb_array_elements(_lines) LOOP
    _n := _n + 1;
    IF jsonb_typeof(_line) <> 'object' THEN
      RAISE EXCEPTION 'Line % is not valid', _n USING ERRCODE = '22023';
    END IF;
    IF COALESCE(_line->>'debit_minor', '0') !~ '^[0-9]{1,16}$'
       OR COALESCE(_line->>'credit_minor', '0') !~ '^[0-9]{1,16}$' THEN
      RAISE EXCEPTION 'Line % amounts must be whole, non-negative minor units', _n USING ERRCODE = '22023';
    END IF;
    _debit := COALESCE((_line->>'debit_minor')::bigint, 0);
    _credit := COALESCE((_line->>'credit_minor')::bigint, 0);
    IF _debit > 0 AND _credit > 0 THEN
      RAISE EXCEPTION 'Line % cannot have both a debit and a credit', _n USING ERRCODE = '22023';
    END IF;
    _description := NULLIF(btrim(COALESCE(_line->>'description', '')), '');
    IF char_length(_description) > 300 THEN
      RAISE EXCEPTION 'Line % description is longer than 300 characters', _n USING ERRCODE = '22023';
    END IF;
    _account := NULL;
    IF NULLIF(_line->>'account_id', '') IS NOT NULL THEN
      IF (_line->>'account_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'Line % account is not valid', _n USING ERRCODE = '22023';
      END IF;
      _account := (_line->>'account_id')::uuid;
      IF NOT EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = _account AND a.company_id = _company_id) THEN
        RAISE EXCEPTION 'Line % account is not in this organisation', _n USING ERRCODE = '22023';
      END IF;
    END IF;
    -- Fully empty lines are dropped.
    IF _account IS NULL AND _debit = 0 AND _credit = 0 AND _description IS NULL THEN
      CONTINUE;
    END IF;
    _out := _out || jsonb_build_array(jsonb_build_object(
      'account_id', _account, 'description', _description,
      'debit_minor', _debit, 'credit_minor', _credit));
  END LOOP;
  RETURN _out;
END;
$$;

CREATE OR REPLACE FUNCTION private.journal_draft_log(
  _company_id uuid, _draft_id uuid, _action text, _version integer, _snapshot jsonb, _journal_id uuid
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO public.journal_draft_events (company_id, draft_id, action, actor_id, version, snapshot, journal_id)
  VALUES (_company_id, _draft_id, _action, auth.uid(), _version, _snapshot, _journal_id);
$$;

CREATE OR REPLACE FUNCTION public.save_journal_draft(
  _company_id uuid, _draft_id uuid, _expected_version integer, _payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  _date date;
  _memo text := NULLIF(btrim(COALESCE(_payload->>'memo', '')), '');
  _reference text := NULLIF(btrim(COALESCE(_payload->>'reference', '')), '');
  _currency text := NULLIF(upper(btrim(COALESCE(_payload->>'currency_code', ''))), '');
  _lines jsonb;
  _row public.journal_drafts;
BEGIN
  PERFORM private.journal_draft_require(_company_id);
  IF _payload IS NULL OR jsonb_typeof(_payload) <> 'object' THEN
    RAISE EXCEPTION 'Draft details are missing' USING ERRCODE = '22023';
  END IF;
  BEGIN
    _date := (_payload->>'journal_date')::date;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'Journal date is not a valid date' USING ERRCODE = '22023';
  END;
  IF _date IS NULL THEN RAISE EXCEPTION 'Journal date is required' USING ERRCODE = '22023'; END IF;
  IF char_length(_memo) > 500 THEN RAISE EXCEPTION 'Memo is longer than 500 characters' USING ERRCODE = '22023'; END IF;
  IF char_length(_reference) > 100 THEN RAISE EXCEPTION 'Reference is longer than 100 characters' USING ERRCODE = '22023'; END IF;
  IF _currency IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.currency_decimals d WHERE d.code = _currency) THEN
    RAISE EXCEPTION 'Unsupported currency %', _currency USING ERRCODE = '22023';
  END IF;
  _lines := private.journal_draft_normalise_lines(_company_id, COALESCE(_payload->'lines', '[]'::jsonb));

  IF _draft_id IS NULL THEN
    INSERT INTO public.journal_drafts (company_id, journal_date, memo, reference, currency_code, lines, created_by, updated_by)
    VALUES (_company_id, _date, _memo, _reference, _currency, _lines, auth.uid(), auth.uid())
    RETURNING * INTO _row;
    PERFORM private.journal_draft_log(_company_id, _row.id, 'created', _row.version, to_jsonb(_row), NULL);
  ELSE
    SELECT * INTO _row FROM public.journal_drafts
    WHERE id = _draft_id AND company_id = _company_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Draft not found' USING ERRCODE = 'P0002'; END IF;
    IF _row.status <> 'draft' THEN
      RAISE EXCEPTION 'This draft is % and can no longer be edited', _row.status USING ERRCODE = '55000';
    END IF;
    IF _expected_version IS DISTINCT FROM _row.version THEN
      RAISE EXCEPTION 'This draft was changed by someone else. Reload it and try again.' USING ERRCODE = '40001';
    END IF;
    UPDATE public.journal_drafts
    SET journal_date = _date, memo = _memo, reference = _reference, currency_code = _currency,
        lines = _lines, version = version + 1, updated_by = auth.uid(), updated_at = now()
    WHERE id = _row.id
    RETURNING * INTO _row;
    PERFORM private.journal_draft_log(_company_id, _row.id, 'updated', _row.version, to_jsonb(_row), NULL);
  END IF;
  RETURN jsonb_build_object('id', _row.id, 'version', _row.version);
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_journal_draft(_company_id uuid, _draft_id uuid, _expected_version integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  _row public.journal_drafts;
BEGIN
  PERFORM private.journal_draft_require(_company_id);
  SELECT * INTO _row FROM public.journal_drafts WHERE id = _draft_id AND company_id = _company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Draft not found' USING ERRCODE = 'P0002'; END IF;
  IF _row.status <> 'draft' THEN
    RAISE EXCEPTION 'This draft is % and cannot be deleted', _row.status USING ERRCODE = '55000';
  END IF;
  IF _expected_version IS DISTINCT FROM _row.version THEN
    RAISE EXCEPTION 'This draft was changed by someone else. Reload it and try again.' USING ERRCODE = '40001';
  END IF;
  UPDATE public.journal_drafts
  SET status = 'deleted', deleted_at = now(), deleted_by = auth.uid(), version = version + 1,
      updated_by = auth.uid(), updated_at = now()
  WHERE id = _row.id
  RETURNING * INTO _row;
  PERFORM private.journal_draft_log(_company_id, _row.id, 'deleted', _row.version, to_jsonb(_row), NULL);
  RETURN jsonb_build_object('id', _row.id, 'version', _row.version);
END;
$$;

-- Copies a draft or a posted journal into a new draft (no posting, no journal number).
CREATE OR REPLACE FUNCTION public.duplicate_journal_draft(
  _company_id uuid, _source_kind text, _source_id uuid, _journal_date date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  _src public.journal_drafts;
  _j public.journals;
  _lines jsonb;
  _row public.journal_drafts;
  _date date := COALESCE(_journal_date, current_date);
BEGIN
  PERFORM private.journal_draft_require(_company_id);
  IF _source_kind = 'draft' THEN
    SELECT * INTO _src FROM public.journal_drafts WHERE id = _source_id AND company_id = _company_id;
    IF NOT FOUND OR _src.status = 'deleted' THEN RAISE EXCEPTION 'Draft not found' USING ERRCODE = 'P0002'; END IF;
    INSERT INTO public.journal_drafts (company_id, journal_date, memo, reference, currency_code, lines,
      source_draft_id, created_by, updated_by)
    VALUES (_company_id, _date, _src.memo, _src.reference, _src.currency_code, _src.lines,
      _src.id, auth.uid(), auth.uid())
    RETURNING * INTO _row;
  ELSIF _source_kind = 'journal' THEN
    SELECT * INTO _j FROM public.journals WHERE id = _source_id AND company_id = _company_id;
    IF NOT FOUND OR _j.status <> 'posted' THEN RAISE EXCEPTION 'Posted journal not found' USING ERRCODE = 'P0002'; END IF;
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'account_id', l.account_id, 'description', l.description,
             'debit_minor', l.debit_minor, 'credit_minor', l.credit_minor) ORDER BY l.line_no), '[]'::jsonb)
      INTO _lines
    FROM public.journal_lines l WHERE l.journal_id = _j.id AND l.company_id = _company_id;
    INSERT INTO public.journal_drafts (company_id, journal_date, memo, currency_code, lines,
      source_journal_id, created_by, updated_by)
    VALUES (_company_id, _date, _j.memo, _j.currency_code::text, _lines, _j.id, auth.uid(), auth.uid())
    RETURNING * INTO _row;
  ELSE
    RAISE EXCEPTION 'Unknown source kind' USING ERRCODE = '22023';
  END IF;
  PERFORM private.journal_draft_log(_company_id, _row.id, 'duplicated', _row.version, to_jsonb(_row), _row.source_journal_id);
  RETURN jsonb_build_object('id', _row.id, 'version', _row.version);
END;
$$;

CREATE OR REPLACE FUNCTION public.post_journal_draft(_company_id uuid, _draft_id uuid, _expected_version integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  _row public.journal_drafts;
  _lines jsonb;
  _journal_id uuid;
  _payload jsonb;
BEGIN
  PERFORM private.journal_draft_require(_company_id);
  -- Serialises concurrent submissions of the same draft.
  SELECT * INTO _row FROM public.journal_drafts WHERE id = _draft_id AND company_id = _company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Draft not found' USING ERRCODE = 'P0002'; END IF;
  IF _row.status = 'posted' THEN
    RETURN jsonb_build_object('journal_id', _row.posted_journal_id,
      'journal_number', (SELECT journal_number FROM public.journals WHERE id = _row.posted_journal_id),
      'already_posted', true);
  END IF;
  IF _row.status = 'deleted' THEN
    RAISE EXCEPTION 'This draft was deleted' USING ERRCODE = '55000';
  END IF;
  IF _expected_version IS DISTINCT FROM _row.version THEN
    RAISE EXCEPTION 'This draft was changed by someone else. Reload it and try again.' USING ERRCODE = '40001';
  END IF;
  IF COALESCE((SELECT w.accounting_require_journal_memo FROM public.company_workflow_settings w
               WHERE w.company_id = _company_id), false)
     AND _row.memo IS NULL THEN
    RAISE EXCEPTION 'A journal memo is required by organisation settings.' USING ERRCODE = '22023';
  END IF;
  SELECT COALESCE(jsonb_agg(l ORDER BY o), '[]'::jsonb) INTO _lines
  FROM jsonb_array_elements(_row.lines) WITH ORDINALITY AS t(l, o)
  WHERE COALESCE((l->>'debit_minor')::bigint, 0) > 0 OR COALESCE((l->>'credit_minor')::bigint, 0) > 0
     OR NULLIF(l->>'account_id', '') IS NOT NULL;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(_lines) l WHERE NULLIF(l->>'account_id', '') IS NULL) THEN
    RAISE EXCEPTION 'Every line with an amount needs an account' USING ERRCODE = '22023';
  END IF;
  IF (SELECT COALESCE(sum((l->>'debit_minor')::bigint), 0) FROM jsonb_array_elements(_lines) l)
     <> (SELECT COALESCE(sum((l->>'credit_minor')::bigint), 0) FROM jsonb_array_elements(_lines) l) THEN
    RAISE EXCEPTION 'Debits and credits must be equal before posting' USING ERRCODE = '22023';
  END IF;
  _payload := jsonb_build_object(
    'company_id', _company_id,
    'journal_date', _row.journal_date,
    'source_type', 'manual',
    'idempotency_key', 'journal-draft:' || _row.id::text,
    'lines', _lines
  )
  || CASE WHEN _row.memo IS NOT NULL THEN jsonb_build_object('memo', _row.memo) ELSE '{}'::jsonb END
  || CASE WHEN _row.currency_code IS NOT NULL THEN jsonb_build_object('currency_code', _row.currency_code) ELSE '{}'::jsonb END;
  -- The one posting path: balance, period, lock dates, accounts, currency and numbering.
  _journal_id := public.post_journal(_payload);
  UPDATE public.journal_drafts
  SET status = 'posted', posted_journal_id = _journal_id, posted_at = now(), posted_by = auth.uid(),
      version = version + 1, updated_by = auth.uid(), updated_at = now()
  WHERE id = _row.id
  RETURNING * INTO _row;
  PERFORM private.journal_draft_log(_company_id, _row.id, 'posted', _row.version, to_jsonb(_row), _journal_id);
  RETURN jsonb_build_object('journal_id', _journal_id,
    'journal_number', (SELECT journal_number FROM public.journals WHERE id = _journal_id),
    'already_posted', false);
END;
$$;

REVOKE ALL ON FUNCTION private.journal_draft_require(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.journal_draft_normalise_lines(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.journal_draft_log(uuid, uuid, text, integer, jsonb, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.save_journal_draft(uuid, uuid, integer, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delete_journal_draft(uuid, uuid, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.duplicate_journal_draft(uuid, text, uuid, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.post_journal_draft(uuid, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_journal_draft(uuid, uuid, integer, jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.delete_journal_draft(uuid, uuid, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.duplicate_journal_draft(uuid, text, uuid, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.post_journal_draft(uuid, uuid, integer) TO authenticated, service_role;
