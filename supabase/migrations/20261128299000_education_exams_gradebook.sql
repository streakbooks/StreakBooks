-- Assessments and published mark snapshots stay within the existing Education tenant.
SET LOCAL lock_timeout = '5s';

INSERT INTO public.role_permissions (role, permission)
SELECT role::public.company_role, permission
FROM (VALUES ('owner'), ('admin')) roles(role)
CROSS JOIN (VALUES ('education.exams.view'), ('education.exams.manage')) permissions(permission)
ON CONFLICT DO NOTHING;

CREATE UNIQUE INDEX education_terms_company_year_id_uidx ON public.education_academic_terms(company_id,academic_year_id,id);
CREATE UNIQUE INDEX education_class_subjects_company_class_id_uidx ON public.education_class_subjects(company_id,class_section_id,id);

CREATE TABLE public.education_grade_scales (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  academic_year_id UUID NOT NULL, code TEXT NOT NULL, name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','archived')),
  created_by UUID NOT NULL DEFAULT auth.uid(), updated_by UUID NOT NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(company_id,id), UNIQUE(company_id,academic_year_id,code),
  FOREIGN KEY(company_id,academic_year_id) REFERENCES public.education_academic_years(company_id,id) ON DELETE RESTRICT,
  CHECK(length(trim(code)) BETWEEN 1 AND 24), CHECK(length(trim(name)) BETWEEN 1 AND 120)
);
CREATE UNIQUE INDEX education_grade_scales_one_active_year_uidx ON public.education_grade_scales(company_id,academic_year_id) WHERE status='active';

CREATE TABLE public.education_grade_bands (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), company_id UUID NOT NULL, grade_scale_id UUID NOT NULL,
  code TEXT NOT NULL, label TEXT NOT NULL, minimum_percent NUMERIC(5,2) NOT NULL CHECK(minimum_percent BETWEEN 0 AND 100),
  grade_point NUMERIC(4,2) CHECK(grade_point BETWEEN 0 AND 10), is_passing BOOLEAN NOT NULL DEFAULT true,
  UNIQUE(company_id,id), UNIQUE(company_id,grade_scale_id,code), UNIQUE(company_id,grade_scale_id,minimum_percent),
  FOREIGN KEY(company_id,grade_scale_id) REFERENCES public.education_grade_scales(company_id,id) ON DELETE CASCADE,
  CHECK(length(trim(code)) BETWEEN 1 AND 12), CHECK(length(trim(label)) BETWEEN 1 AND 40)
);

CREATE TABLE public.education_assessments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  academic_year_id UUID NOT NULL, term_id UUID, class_section_id UUID NOT NULL, class_subject_id UUID NOT NULL,
  code TEXT NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL CHECK(category IN ('exam','quiz','assignment','project','practical','other')),
  scheduled_on DATE NOT NULL, max_marks NUMERIC(9,2) NOT NULL CHECK(max_marks>0), passing_marks NUMERIC(9,2) NOT NULL CHECK(passing_marks>=0 AND passing_marks<=max_marks),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','scheduled','published','cancelled')),
  grade_scale_id UUID, published_by UUID, published_at TIMESTAMPTZ,
  created_by UUID NOT NULL DEFAULT auth.uid(), updated_by UUID NOT NULL DEFAULT auth.uid(), created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(company_id,id), UNIQUE(company_id,academic_year_id,code),
  FOREIGN KEY(company_id,academic_year_id) REFERENCES public.education_academic_years(company_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(company_id,academic_year_id,term_id) REFERENCES public.education_academic_terms(company_id,academic_year_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(company_id,class_section_id) REFERENCES public.education_class_sections(company_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(company_id,class_section_id,class_subject_id) REFERENCES public.education_class_subjects(company_id,class_section_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(company_id,grade_scale_id) REFERENCES public.education_grade_scales(company_id,id) ON DELETE RESTRICT,
  CHECK(length(trim(code)) BETWEEN 1 AND 24), CHECK(length(trim(name)) BETWEEN 1 AND 160),
  CHECK((status='published')=(published_at IS NOT NULL))
);

CREATE TABLE public.education_assessment_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), company_id UUID NOT NULL, assessment_id UUID NOT NULL, enrolment_id UUID NOT NULL,
  result_status TEXT NOT NULL CHECK(result_status IN ('graded','absent','exempt')), marks NUMERIC(9,2), grade_code TEXT, grade_point NUMERIC(4,2), is_passing BOOLEAN,
  updated_by UUID NOT NULL DEFAULT auth.uid(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(company_id,id), UNIQUE(company_id,assessment_id,enrolment_id),
  FOREIGN KEY(company_id,assessment_id) REFERENCES public.education_assessments(company_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(company_id,enrolment_id) REFERENCES public.education_enrolments(company_id,id) ON DELETE RESTRICT,
  CHECK((result_status='graded' AND marks IS NOT NULL AND marks>=0) OR (result_status<>'graded' AND marks IS NULL))
);

ALTER TABLE public.education_grade_scales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.education_grade_bands ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.education_assessments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.education_assessment_results ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.education_grade_scales,public.education_grade_bands,public.education_assessments,public.education_assessment_results FROM anon,authenticated;

CREATE OR REPLACE FUNCTION public.education_save_grade_scale(_company_id UUID,_payload JSONB) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE _scale UUID; _year UUID; _bands JSONB; _item JSONB; _count INT:=0; _last NUMERIC:=101;
BEGIN
 PERFORM public.education_require(_company_id,'education.exams.manage');
 _year:=NULLIF(_payload->>'academic_year_id','')::UUID; _bands:=_payload->'bands';
 IF NOT EXISTS(SELECT 1 FROM public.education_academic_years WHERE company_id=_company_id AND id=_year AND status='active') THEN RAISE EXCEPTION 'Choose an active academic year'; END IF;
 INSERT INTO public.education_grade_scales(company_id,academic_year_id,code,name,updated_by)
 VALUES(_company_id,_year,upper(trim(_payload->>'code')),trim(_payload->>'name'),auth.uid()) RETURNING id INTO _scale;
 IF jsonb_typeof(_bands)<>'array' THEN RAISE EXCEPTION 'Add grade bands'; END IF;
 FOR _item IN SELECT value FROM jsonb_array_elements(_bands) LOOP
  _count:=_count+1;
  IF _count>20 THEN RAISE EXCEPTION 'A grade scale can contain at most 20 bands'; END IF;
  IF (_item->>'minimum_percent')::NUMERIC >= _last THEN RAISE EXCEPTION 'Grade thresholds must descend without duplicates'; END IF;
  _last:=(_item->>'minimum_percent')::NUMERIC;
  INSERT INTO public.education_grade_bands(company_id,grade_scale_id,code,label,minimum_percent,grade_point,is_passing)
  VALUES(_company_id,_scale,upper(trim(_item->>'code')),trim(_item->>'label'),_last,NULLIF(_item->>'grade_point','')::NUMERIC,COALESCE((_item->>'is_passing')::BOOLEAN,true));
 END LOOP;
 IF _count<2 OR _last<>0 THEN RAISE EXCEPTION 'Add at least two bands and include a 0 percent band'; END IF;
 INSERT INTO public.education_audit_log(company_id,action,entity_type,entity_id) VALUES(_company_id,'grade_scale.created','grade_scale',_scale);
 RETURN jsonb_build_object('id',_scale,'status','draft');
END $$;

CREATE OR REPLACE FUNCTION public.education_activate_grade_scale(_company_id UUID,_scale_id UUID) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE _year UUID;
BEGIN
 PERFORM public.education_require(_company_id,'education.exams.manage');
 SELECT academic_year_id INTO _year FROM public.education_grade_scales WHERE company_id=_company_id AND id=_scale_id FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.education_academic_years WHERE company_id=_company_id AND id=_year AND status='active') THEN RAISE EXCEPTION 'Grade scale or active academic year not found'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.education_grade_bands WHERE company_id=_company_id AND grade_scale_id=_scale_id) THEN RAISE EXCEPTION 'Grade scale has no bands'; END IF;
 UPDATE public.education_grade_scales SET status='archived',updated_at=now(),updated_by=auth.uid() WHERE company_id=_company_id AND academic_year_id=_year AND status='active';
 UPDATE public.education_grade_scales SET status='active',updated_at=now(),updated_by=auth.uid() WHERE company_id=_company_id AND id=_scale_id;
 INSERT INTO public.education_audit_log(company_id,action,entity_type,entity_id,details) VALUES(_company_id,'grade_scale.activated','grade_scale',_scale_id,jsonb_build_object('academic_year_id',_year));
 RETURN jsonb_build_object('id',_scale_id,'status','active');
END $$;

CREATE OR REPLACE FUNCTION public.education_save_assessment(_company_id UUID,_payload JSONB) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE _year UUID; _class UUID; _subject UUID; _term UUID; _id UUID; _date DATE;
BEGIN
 PERFORM public.education_require(_company_id,'education.exams.manage');
 _year:=NULLIF(_payload->>'academic_year_id','')::UUID; _class:=NULLIF(_payload->>'class_section_id','')::UUID; _subject:=NULLIF(_payload->>'class_subject_id','')::UUID; _term:=NULLIF(_payload->>'term_id','')::UUID; _date:=(_payload->>'scheduled_on')::DATE;
 IF NOT EXISTS(SELECT 1 FROM public.education_academic_years WHERE company_id=_company_id AND id=_year AND status='active' AND _date BETWEEN starts_on AND ends_on) THEN RAISE EXCEPTION 'Assessment date must be inside an active academic year'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.education_class_sections WHERE company_id=_company_id AND id=_class AND academic_year_id=_year AND status='active') THEN RAISE EXCEPTION 'Choose an active class for this academic year'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.education_class_subjects WHERE company_id=_company_id AND id=_subject AND class_section_id=_class) THEN RAISE EXCEPTION 'Choose a subject assigned to this class'; END IF;
 IF _term IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.education_academic_terms WHERE company_id=_company_id AND id=_term AND academic_year_id=_year AND status='active' AND _date BETWEEN starts_on AND ends_on) THEN RAISE EXCEPTION 'Assessment date must be inside the selected active term'; END IF;
 INSERT INTO public.education_assessments(company_id,academic_year_id,term_id,class_section_id,class_subject_id,code,name,category,scheduled_on,max_marks,passing_marks,created_by,updated_by)
 VALUES(_company_id,_year,_term,_class,_subject,upper(trim(_payload->>'code')),trim(_payload->>'name'),_payload->>'category',_date,(_payload->>'max_marks')::NUMERIC,(_payload->>'passing_marks')::NUMERIC,auth.uid(),auth.uid()) RETURNING id INTO _id;
 INSERT INTO public.education_audit_log(company_id,action,entity_type,entity_id) VALUES(_company_id,'assessment.created','assessment',_id);
 RETURN jsonb_build_object('id',_id,'status','draft');
END $$;

CREATE OR REPLACE FUNCTION public.education_schedule_assessment(_company_id UUID,_assessment_id UUID) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 PERFORM public.education_require(_company_id,'education.exams.manage');
 UPDATE public.education_assessments SET status='scheduled',updated_at=now(),updated_by=auth.uid() WHERE company_id=_company_id AND id=_assessment_id AND status='draft';
 IF NOT FOUND THEN RAISE EXCEPTION 'Only a draft assessment can be scheduled'; END IF;
 RETURN jsonb_build_object('id',_assessment_id,'status','scheduled');
END $$;

CREATE OR REPLACE FUNCTION public.education_save_assessment_results(_company_id UUID,_assessment_id UUID,_payload JSONB) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE _exam public.education_assessments%ROWTYPE; _entry JSONB; _enrolment UUID; _count INT:=0;
BEGIN
 PERFORM public.education_require(_company_id,'education.exams.manage');
 SELECT * INTO _exam FROM public.education_assessments WHERE company_id=_company_id AND id=_assessment_id FOR UPDATE;
 IF NOT FOUND OR _exam.status<>'scheduled' THEN RAISE EXCEPTION 'Results can be entered only for a scheduled assessment'; END IF;
 IF jsonb_typeof(_payload)<>'array' THEN RAISE EXCEPTION 'Results must be a roster array'; END IF;
 FOR _entry IN SELECT value FROM jsonb_array_elements(_payload) LOOP
  _enrolment:=(_entry->>'enrolment_id')::UUID; _count:=_count+1;
  IF NOT EXISTS(SELECT 1 FROM public.education_enrolments WHERE company_id=_company_id AND id=_enrolment AND academic_year_id=_exam.academic_year_id AND class_section_id=_exam.class_section_id AND status='active') THEN RAISE EXCEPTION 'Result enrolment is outside this active class roster'; END IF;
  IF _entry->>'result_status'='graded' AND ((_entry->>'marks')::NUMERIC<0 OR (_entry->>'marks')::NUMERIC>_exam.max_marks) THEN RAISE EXCEPTION 'Marks must be between zero and the maximum'; END IF;
  INSERT INTO public.education_assessment_results(company_id,assessment_id,enrolment_id,result_status,marks,updated_by)
  VALUES(_company_id,_assessment_id,_enrolment,_entry->>'result_status',NULLIF(_entry->>'marks','')::NUMERIC,auth.uid())
  ON CONFLICT(company_id,assessment_id,enrolment_id) DO UPDATE SET result_status=EXCLUDED.result_status,marks=EXCLUDED.marks,updated_by=auth.uid(),updated_at=now();
 END LOOP;
 IF _count<>(SELECT count(*) FROM public.education_enrolments WHERE company_id=_company_id AND academic_year_id=_exam.academic_year_id AND class_section_id=_exam.class_section_id AND status='active') OR _count<>(SELECT count(DISTINCT (value->>'enrolment_id')) FROM jsonb_array_elements(_payload)) THEN RAISE EXCEPTION 'Submit one result status for every enrolled student'; END IF;
 INSERT INTO public.education_audit_log(company_id,action,entity_type,entity_id,details) VALUES(_company_id,'assessment.results_saved','assessment',_assessment_id,jsonb_build_object('student_count',_count));
 RETURN jsonb_build_object('id',_assessment_id,'status','scheduled');
END $$;

CREATE OR REPLACE FUNCTION public.education_publish_assessment(_company_id UUID,_assessment_id UUID) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE _exam public.education_assessments%ROWTYPE; _scale UUID; _count INT;
BEGIN
 PERFORM public.education_require(_company_id,'education.exams.manage');
 SELECT * INTO _exam FROM public.education_assessments WHERE company_id=_company_id AND id=_assessment_id FOR UPDATE;
 IF NOT FOUND OR _exam.status<>'scheduled' THEN RAISE EXCEPTION 'Only scheduled assessments can be published'; END IF;
 SELECT id INTO _scale FROM public.education_grade_scales WHERE company_id=_company_id AND academic_year_id=_exam.academic_year_id AND status='active';
 IF _scale IS NULL THEN RAISE EXCEPTION 'Activate a grade scale before publishing'; END IF;
 SELECT count(*) INTO _count FROM public.education_enrolments WHERE company_id=_company_id AND academic_year_id=_exam.academic_year_id AND class_section_id=_exam.class_section_id AND status='active';
 IF _count=0 OR _count<>(SELECT count(*) FROM public.education_assessment_results WHERE company_id=_company_id AND assessment_id=_assessment_id) THEN RAISE EXCEPTION 'Complete the entire enrolled class roster before publishing'; END IF;
 IF EXISTS(SELECT 1 FROM public.education_assessment_results r WHERE r.company_id=_company_id AND r.assessment_id=_assessment_id AND r.result_status='graded' AND NOT EXISTS(SELECT 1 FROM public.education_grade_bands b WHERE b.company_id=_company_id AND b.grade_scale_id=_scale AND (r.marks/_exam.max_marks*100)>=b.minimum_percent)) THEN RAISE EXCEPTION 'Grade scale does not cover all marks'; END IF;
 UPDATE public.education_assessment_results r SET
  grade_code=(SELECT x.code FROM public.education_grade_bands x WHERE x.company_id=_company_id AND x.grade_scale_id=_scale AND x.minimum_percent<=r.marks/_exam.max_marks*100 ORDER BY x.minimum_percent DESC LIMIT 1),
  grade_point=(SELECT x.grade_point FROM public.education_grade_bands x WHERE x.company_id=_company_id AND x.grade_scale_id=_scale AND x.minimum_percent<=r.marks/_exam.max_marks*100 ORDER BY x.minimum_percent DESC LIMIT 1),
  is_passing=(r.marks>=_exam.passing_marks AND (SELECT x.is_passing FROM public.education_grade_bands x WHERE x.company_id=_company_id AND x.grade_scale_id=_scale AND x.minimum_percent<=r.marks/_exam.max_marks*100 ORDER BY x.minimum_percent DESC LIMIT 1))
 WHERE r.company_id=_company_id AND r.assessment_id=_assessment_id AND r.result_status='graded';
 UPDATE public.education_assessments SET status='published',grade_scale_id=_scale,published_by=auth.uid(),published_at=now(),updated_by=auth.uid(),updated_at=now() WHERE company_id=_company_id AND id=_assessment_id;
 INSERT INTO public.education_audit_log(company_id,action,entity_type,entity_id,details) VALUES(_company_id,'assessment.published','assessment',_assessment_id,jsonb_build_object('grade_scale_id',_scale,'student_count',_count));
 RETURN jsonb_build_object('id',_assessment_id,'status','published');
END $$;

CREATE OR REPLACE FUNCTION public.education_exams_workspace(_company_id UUID) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 PERFORM public.education_require(_company_id,'education.exams.view'); PERFORM public.education_require(_company_id,'education.students.view');
 RETURN jsonb_build_object(
  'scales',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',s.id,'academic_year_id',s.academic_year_id,'code',s.code,'name',s.name,'status',s.status,'bands',(SELECT jsonb_agg(to_jsonb(b) ORDER BY b.minimum_percent DESC) FROM public.education_grade_bands b WHERE b.company_id=s.company_id AND b.grade_scale_id=s.id)) ORDER BY s.created_at DESC) FROM public.education_grade_scales s WHERE s.company_id=_company_id),'[]'::jsonb),
  'assessments',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',a.id,'academic_year_id',a.academic_year_id,'class_section_id',a.class_section_id,'class_subject_id',a.class_subject_id,'class_name',c.name,'subject_name',sub.name,'code',a.code,'name',a.name,'category',a.category,'scheduled_on',a.scheduled_on,'max_marks',a.max_marks,'passing_marks',a.passing_marks,'status',a.status,'result_count',(SELECT count(*) FROM public.education_assessment_results r WHERE r.company_id=a.company_id AND r.assessment_id=a.id),'roster',(SELECT COALESCE(jsonb_agg(jsonb_build_object('enrolment_id',e.id,'student_number',st.student_number,'first_name',st.first_name,'last_name',st.last_name,'result_status',r.result_status,'marks',r.marks,'grade_code',r.grade_code,'is_passing',r.is_passing) ORDER BY st.student_number),'[]'::jsonb) FROM public.education_enrolments e JOIN public.education_students st ON st.company_id=e.company_id AND st.id=e.student_id LEFT JOIN public.education_assessment_results r ON r.company_id=e.company_id AND r.enrolment_id=e.id AND r.assessment_id=a.id WHERE e.company_id=a.company_id AND e.academic_year_id=a.academic_year_id AND e.class_section_id=a.class_section_id AND e.status='active')) ORDER BY a.scheduled_on DESC) FROM public.education_assessments a JOIN public.education_class_sections c ON c.company_id=a.company_id AND c.id=a.class_section_id JOIN public.education_class_subjects cs ON cs.company_id=a.company_id AND cs.id=a.class_subject_id JOIN public.education_subjects sub ON sub.company_id=cs.company_id AND sub.id=cs.subject_id WHERE a.company_id=_company_id),'[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.education_student_report_card(_company_id UUID,_enrolment_id UUID,_academic_year_id UUID) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE _student JSONB; _results JSONB; _summary JSONB;
BEGIN
 PERFORM public.education_require(_company_id,'education.exams.view'); PERFORM public.education_require(_company_id,'education.students.view');
 SELECT jsonb_build_object('enrolment_id',e.id,'student_number',s.student_number,'first_name',s.first_name,'last_name',s.last_name,'class_name',c.name,'academic_year_id',e.academic_year_id)
 INTO _student FROM public.education_enrolments e JOIN public.education_students s ON s.company_id=e.company_id AND s.id=e.student_id JOIN public.education_class_sections c ON c.company_id=e.company_id AND c.id=e.class_section_id
 WHERE e.company_id=_company_id AND e.id=_enrolment_id AND e.academic_year_id=_academic_year_id;
 IF _student IS NULL THEN RAISE EXCEPTION 'Student enrolment not found'; END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('assessment_id',a.id,'assessment_name',a.name,'subject_name',sub.name,'scheduled_on',a.scheduled_on,'max_marks',a.max_marks,'result_status',r.result_status,'marks',r.marks,'grade_code',r.grade_code,'grade_point',r.grade_point,'is_passing',r.is_passing) ORDER BY a.scheduled_on), '[]'::jsonb)
 INTO _results FROM public.education_assessment_results r JOIN public.education_assessments a ON a.company_id=r.company_id AND a.id=r.assessment_id AND a.status='published' JOIN public.education_class_subjects cs ON cs.company_id=a.company_id AND cs.id=a.class_subject_id JOIN public.education_subjects sub ON sub.company_id=cs.company_id AND sub.id=cs.subject_id WHERE r.company_id=_company_id AND r.enrolment_id=_enrolment_id AND a.academic_year_id=_academic_year_id;
 SELECT jsonb_build_object('assessments',count(*) FILTER(WHERE r.result_status='graded'),
   'average_percent',round(avg(r.marks/a.max_marks*100) FILTER(WHERE r.result_status='graded'),2),
   'passed',count(*) FILTER(WHERE r.result_status='graded' AND r.is_passing),
   'not_passed',count(*) FILTER(WHERE r.result_status='graded' AND NOT r.is_passing))
 INTO _summary FROM public.education_assessment_results r JOIN public.education_assessments a ON a.company_id=r.company_id AND a.id=r.assessment_id AND a.status='published'
 WHERE r.company_id=_company_id AND r.enrolment_id=_enrolment_id AND a.academic_year_id=_academic_year_id;
 RETURN _student||jsonb_build_object('results',_results,'summary',_summary);
END $$;

REVOKE ALL ON FUNCTION public.education_save_grade_scale(UUID,JSONB),public.education_activate_grade_scale(UUID,UUID),public.education_save_assessment(UUID,JSONB),public.education_schedule_assessment(UUID,UUID),public.education_save_assessment_results(UUID,UUID,JSONB),public.education_publish_assessment(UUID,UUID),public.education_exams_workspace(UUID),public.education_student_report_card(UUID,UUID,UUID) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.education_save_grade_scale(UUID,JSONB),public.education_activate_grade_scale(UUID,UUID),public.education_save_assessment(UUID,JSONB),public.education_schedule_assessment(UUID,UUID),public.education_save_assessment_results(UUID,UUID,JSONB),public.education_publish_assessment(UUID,UUID),public.education_exams_workspace(UUID),public.education_student_report_card(UUID,UUID,UUID) TO authenticated;
