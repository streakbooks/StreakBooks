-- Minimal shape of the existing payroll employee directory for the Education fixture.
-- Production uses the full public.payroll_employees table and its existing RLS.
CREATE TABLE public.payroll_employees (
  id UUID PRIMARY KEY,
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  designation TEXT,
  status TEXT NOT NULL CHECK (status IN ('active','archived','terminated')),
  archived_at TIMESTAMPTZ
);
INSERT INTO public.payroll_employees(id, company_id, first_name, last_name, designation, status)
VALUES
  ('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'Tara', 'Shah', 'Teacher', 'active'),
  ('30000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002', 'Other', 'Company', 'Teacher', 'active'),
  ('30000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000001', 'Away', 'Teacher', 'Teacher', 'active'),
  ('30000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000001', 'Sam', 'Substitute', 'Teacher', 'active');

CREATE TABLE public.hr_leave_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL,
  employee_id UUID NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  status TEXT NOT NULL
);
INSERT INTO public.hr_leave_requests(company_id, employee_id, start_date, end_date, status)
SELECT '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000003',
  date_trunc('week', timezone('America/New_York', now())::DATE)::DATE + 7,
  date_trunc('week', timezone('America/New_York', now())::DATE)::DATE + 7,
  'approved';
