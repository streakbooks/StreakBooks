-- The bills workspace created a second identical index originally introduced by
-- the Purchases module. Keep purchase_bills_company_status_idx as the canonical
-- index and remove only the redundant duplicate to reduce write/storage overhead.
DROP INDEX IF EXISTS public.purchase_bills_company_status_due_idx;
