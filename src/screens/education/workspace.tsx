Warning: truncated output (original token count: 52858)
Total output lines: 5198

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Download, GraduationCap, Loader2, School, Users } from "lucide-react";
import { CompanyEmptyState } from "@/components/common/company-empty";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { EmptyState, LoadingState } from "@/components/common/states";
import { EducationSubnav } from "@/components/education/EducationSubnav";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LookupSelect } from "@/components/lookup/LookupSelect";
import { ListWorkspace } from "@/components/workspace/ListWorkspace";
import { useActiveCompany } from "@/hooks/use-active-company";
import { useCan } from "@/hooks/use-can";
import { friendlyAuthError } from "@/lib/auth-helpers";
import { downloadCsv } from "@/lib/reports/csv";
import {
  formatMinorAmount,
  minorToDecimalString,
  parseAmountToMinor,
} from "@/lib/billing/domain/money";
import {
  educationSection,
  educationStaffWorkflowAccess,
  type EducationSectionKey,
} from "@/lib/education/sections";
import {
  createEducationAcademicYear,
  createEducationClassSection,
  createEducationSubject,
  createEducationAdmission,
  createEducationCampus,
  decideEducationAdmission,
  enrolEducationAdmission,
  assignEducationStudentClass,
  addEducationStudentGuardian,
  changeEducationStudentLifecycle,
  getEducationStudentLifecycle,
  getEducationStudentProfile,
  exportEducationStudentTranscript,
  getEducationStudentScholarshipHistory,
  createEducationClassroom,
  createEducationTimetableSlot,
  deleteEducationTimetableSlot,
  getEducationAttendanceRegister,
  getEducationFeeOptions,
  getEducationFeeWorkspace,
  getEducationScholarshipWorkspace,
  saveEducationFeeItem,
  saveEducationFeePlan,
  saveEducationFeeInstallment,
  activateEducationFeePlan,
  saveEducationStudentBillingContact,
  requestEducationScholarshipAward,
  setEducationScholarshipStatus,
  generateEducationFeeInvoice,
  saveEducationDailyAttendance,
  getEducationExamsWorkspace,
  activateEducationGradeScale,
  saveEducationGradeScale,
  saveEducationAssessment,
  scheduleEducationAssessment,
  saveEducationAssessmentResults,
  publishEducationAssessment,
  getEducationWorkspace,
  getEducationAcademicCatalogue,
  getEducationTimetable,
  assignEducationClassSubject,
  saveEducationAcademicTerm,
  getEducationTeacherSubstitutions,
  saveEducationTeacherSubstitution,
  saveEducationSettings,
  setEducationAcademicYearStatus,
  setEducationAcademicTermStatus,
  setEducationClassSectionStatus,
} from "@/lib/education/education.functions";
import { recordReceipt as recordSalesReceipt } from "@/lib/sales/sales-receipts.functions";
import { getSalesDocumentConfig, listDepositAccounts } from "@/lib/sales/sales-config.functions";
import type {
  EducationAcademicCatalogue,
  EducationAttendanceRegister,
  EducationFeeOptions,
  EducationFeeWorkspace,
  EducationScholarshipWorkspace,
  EducationExamsWorkspace,
  EducationAdmission,
  EducationCampus,
  EducationTimetable,
  EducationTeacherSubstitution,
  EducationWorkspace,
  EducationTerm,
  EducationYear,
  EducationStudentLifecycleEvent,
  EducationStudentProfile,
  EducationStudentScholarshipHistory,
} from "@/lib/education/types";
import type { Permission } from "@/lib/permissions";
import { toast } from "sonner";

const TITLES: Record<EducationSectionKey, string> = {
  overview: "School & Education",
  admissions: "Admissions",
  students: "Students",
  attendance: "Attendance",
  fees: "Fees & Billing",
  academics: "Academics",
  settings: "Institution settings",
  exams: "Exams & Results",
};

function educationReceiptStorageKey(companyId: string, invoiceId: string): string {
  return `streakbooks:education:receipt:${companyId}:${invoiceId}`;
}

function getEducationReceiptIdempotencyKey(companyId: string, invoiceId: string): string {
  const storageKey = educationReceiptStorageKey(companyId, invoiceId);
  try {
    const existing = window.sessionStorage.getItem(storageKey);
    if (existing && /^[0-9a-f-]{36}$/i.test(existing)) return existing;
    const requestKey = crypto.randomUUID();
    window.sessionStorage.setItem(storageKey, requestKey);
    return requestKey;
  } catch {
    return crypto.randomUUID();
  }
}

function clearEducationReceiptIdempotencyKey(
  companyId: string,
  invoiceId: string,
  requestKey: string,
): void {
  try {
    const storageKey = educationReceiptStorageKey(companyId, invoiceId);
    if (window.sessionStorage.getItem(storageKey) === requestKey)
      window.sessionStorage.removeItem(storageKey);
  } catch {
    // Storage can be unavailable in restricted browser contexts; the server still protects retries
    // made with the in-memory request key while this page remains open.
  }
}

export function EducationPage({ sectionKey }: { sectionKey: EducationSectionKey }) {
  const section = educationSection(sectionKey);
  const { company, isPending: companyPending } = useActiveCompany();
  const { can } = useCan();
  const queryClient = useQueryClient();
  const fetchWorkspace = useServerFn(getEducationWorkspace);
  const allowed = can("education.view") && can(section.permission as Permission);
  const query = useQuery({
    queryKey: ["education-workspace", company?.id],
    queryFn: () => fetchWorkspace({ data: { companyId: company!.id } }),
    enabled: Boolean(company?.id) && can("education.view") && allowed,
    retry: false,
  });
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["education-workspace", company?.id] }),
      queryClient.invalidateQueries({ queryKey: ["education-academic-catalogue", company?.id] }),
    ]);

  if (companyPending) return <LoadingState rows={5} />;
  if (!company)
    return (
      <CompanyEmptyState
        title="Choose an organisation"
        description="School records are scoped to the active organisation."
      />
    );
  if (!allowed)
    return (
      <EmptyState
        title="Access restricted"
        description="Your organisation has not granted access to this education workspace."
      />
    );
  if (sectionKey === "exams" && !can("education.students.view"))
    return (
      <EmptyState
        title="Student access required"
        description="Exam results include student identities. Ask an organisation administrator for student record access."
      />
    );

  const workspace = query.data;
  const content = query.isPending ? (
    <LoadingState rows={5} />
  ) : query.isError ? (
    <QueryErrorState
      queries={[query]}
      title="Education workspace is unavailable"
      description={friendlyAuthError(query.error)}
    />
  ) : workspace ? (
    <EducationSectionContent
      sectionKey={sectionKey}
      companyId={company.id}
      workspace={workspace}
      refresh={refresh}
      can={can}
    />
  ) : null;

  return (
    <ListWorkspace
      title={TITLES[sectionKey]}
      description={
        workspace?.settings?.institution_name ??
        "Admissions, student records and academic-year setup."
      }
      breadcrumbs={[
        { label: "Education" },
        ...(sectionKey === "overview" ? [] : [{ label: TITLES[sectionKey], to: "/education" }]),
      ]}
      subnav={<EducationSubnav current={sectionKey} />}
      className="education-workspace"
    >
      {content}
    </ListWorkspace>
  );
}

function EducationSectionContent({
  sectionKey,
  companyId,
  workspace,
  refresh,
  can,
}: {
  sectionKey: EducationSectionKey;
  companyId: string;
  workspace: EducationWorkspace;
  refresh: () => unknown;
  can: (permission: Permission) => boolean;
}) {
  const [academicCatalogue, setAcademicCatalogue] = useState<EducationAcademicCatalogue | null>(
    null,
  );
  if (sectionKey === "settings")
    return <InstitutionSettings companyId={companyId} workspace={workspace} refresh={refresh} />;
  if (sectionKey === "attendance")
    return <EducationAttendancePanel companyId={companyId} can={can} />;
  if (sectionKey === "exams")
    return <EducationExamsPanel companyId={companyId} workspace={workspace} refresh={refresh} />;
  if (sectionKey === "fees")
    return <EducationFeesPanel companyId={companyId} workspace={workspace} can={can} />;
  if (sectionKey === "academics")
    return (
      <>
        <AcademicsPanel
          companyId={companyId}
          workspace={workspace}
          refresh={refresh}
          can={can}
          catalogue={academicCatalogue}
        />
        <AcademicCataloguePanel
          companyId={companyId}
          workspace={workspace}
          refresh={refresh}
          can={can}
          onCatalogueChange={setAcademicCatalogue}
        />
        <EducationTimetablePanel
          companyId={companyId}
          workspace={workspace}
          catalogue={academicCatalogue}
          refresh={refresh}
          can={can}
        />
      </>
    );
  if (sectionKey === "admissions")
    return (
      <AdmissionsPanel companyId={companyId} workspace={workspace} refresh={refresh} can={can} />
    );
  if (sectionKey === "students")
    return (
      <StudentsPanel companyId={companyId} workspace={workspace} refresh={refresh} can={can} />
    );
  return <OverviewPanel workspace={workspace} can={can} />;
}

function EducationExamsPanel({
  companyId,
  workspace,
  refresh,
}: {
  companyId: string;
  workspace: EducationWorkspace;
  refresh: () => unknown;
}) {
  const queryClient = useQueryClient();
  const fetchExams = useServerFn(getEducationExamsWorkspace);
  const fetchCatalogue = useServerFn(getEducationAcademicCatalogue);
  const saveScale = useServerFn(saveEducationGradeScale);
  const saveAssessment = useServerFn(saveEducationAssessment);
  const schedule = useServerFn(scheduleEducationAssessment);
  const saveResults = useServerFn(saveEducationAssessmentResults);
  const publish = useServerFn(publishEducationAssessment);
  const [scaleCode, setScaleCode] = useState("STANDARD");
  const [scaleName, setScaleName] = useState("Standard grading scale");
  const [bandsText, setBandsText] = useState(
    '[{"code":"A","label":"Excellent","minimum_percent":90,"grade_point":4,"is_passing":true},{"code":"B","label":"Good","minimum_percent":80,"grade_point":3,"is_passing":true},{"code":"C","label":"Satisfactory","minimum_percent":70,"grade_point":2,"is_passing":true},{"code":"D","label":"Needs work","minimum_percent":60,"grade_point":1,"is_passing":false},{"code":"F","label":"Fail","minimum_percent":0,"grade_point":0,"is_passing":false}]',
  );
  const [examCode, setExamCode] = useState("");
  const [examName, setExamName] = useState("");
  const [classSubjectId, setClassSubjectId] = useState("");
  const [examDate, setExamDate] = useState(new Date().toISOString().slice(0, 10));
  const [maxMarks, setMaxMarks] = useState("100");
  const [passingMarks, setPassingMarks] = useState("40");
  const [marks, setMarks] = useState<Record<string, { status: string; marks: string }>>({});
  const exams = useQuery({
    queryKey: ["education-exams", companyId],
    queryFn: () => fetchExams({ data: { companyId } }),
    retry: false,
  });
  const catalogue = useQuery({
    queryKey: ["education-academic-catalogue", companyId],
    queryFn: () => fetchCatalogue({ data: { companyId } }),
    retry: false,
  });
  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["education-exams", companyId] });
  const createScale = useMutation({
    mutationFn: async () => {
      const academicYearId = workspace.academic_years.find((year) => year.status === "active")?.id;
      if (!academicYearId)
        throw new Error("Activate an academic year before creating a grade scale.");
      let bands: unknown;
      try {
        bands = JSON.parse(bandsText);
      } catch {
        throw new Error("Grade bands must be valid JSON.");
      }
      if (!Array.isArray(bands)) throw new Error("Grade bands must be a JSON array.");
      return saveScale({
        data: {
          companyId,
          payload: { academic_year_id: academicYearId, code: scaleCode, name: scaleName, bands },
        },
      });
    },
    onSuccess: () => {
      toast.success("Grade scale saved as draft.");
      void invalidate();
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  const createExam = useMutation({
    mutationFn: async () => {
      const selected = catalogue.data?.class_subjects.find((item) => item.id === classSubjectId);
      const section = catalogue.data?.class_sections.find(
        (item) => item.id === selected?.class_section_id,
      );
      if (!selected || !section) throw new Error("Choose a class subject.");
      return saveAssessment({
        data: {
          companyId,
          payload: {
            academic_year_id: section.academic_year_id,
            class_section_id: section.id,
            class_subject_id: selected.id,
            code: examCode,
            name: examName,
            category: "exam",
            scheduled_on: examDate,
            max_marks: Number(maxMarks),
            passing_marks: Number(passingMarks),
          },
        },
      });
    },
    onSuccess: () => {
      toast.success("Assessment saved as draft.");
      void invalidate();
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  if (exams.isPending || catalogue.isPending) return <LoadingState rows={4} />;
  if (exams.isError || catalogue.isError)
    return (
      <QueryErrorState
        queries={[exams, catalogue]}
        title="Exams workspace is unavailable"
        description={friendlyAuthError(exams.error ?? catalogue.error)}
      />
    );
  const submit = (event: FormEvent, action: () => void) => {
    event.preventDefault();
    action();
  };
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Grade scales</CardTitle>
          <CardDescription>
            Define percentage thresholds. The active scale is snapshotted when results publish.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <form
            className="grid gap-3 md:grid-cols-2"
            onSubmit={(event) => submit(event, () => createScale.mutate())}
          >
            <label className="space-y-1">
              <Label>Code</Label>
              <Input
                value={scaleCode}
                onChange={(event) => setScaleCode(event.target.value)}
                maxLength={24}
                required
              />
            </label>
            <label className="space-y-1">
              <Label>Name</Label>
              <Input
                value={scaleName}
                onChange={(event) => setScaleName(event.target.value)}
                maxLength={120}
                required
              />
            </label>
            <label className="space-y-1 md:col-span-2">
              <Label>Grade bands (JSON, highest threshold first and include 0%)</Label>
              <textarea
                className="min-h-36 w-full rounded-md border bg-background p-3 font-mono text-xs"
                value={bandsText}
                onChange={(event) => setBandsText(event.target.value)}
              />
            </label>
            <div>
              <Button type="submit" disabled={createScale.isPending}>
                Save grade scale
              </Button>
            </div>
          </form>
          {exams.data.scales.length ? (
            <ul className="divide-y">
              {exams.data.scales.map((scale) => (
                <li
                  key={scale.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3"
                >
                  <span>
                    <strong>{scale.name}</strong> · {scale.code} · {scale.bands.length} bands ·{" "}
                    {scale.status}
                  </span>
                  {scale.status === "draft" && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        void (async () => {
                          try {
                            await activateEducationGradeScale({
                              data: { companyId, scaleId: scale.id },
                            });
                            toast.success("Grade scale activated.");
                            void invalidate();
                          } catch (error) {
                            toast.error(friendlyAuthError(error));
                          }
                        })()
                      }
                    >
                      Activate
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState
              title="No grade scales yet"
              description="Save a grade scale, then activate it for the current academic year."
            />
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Create assessment</CardTitle>
          <CardDescription>
            Assessments attach to an active class and its assigned subject.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-3 md:grid-cols-3"
            onSubmit={(event) => submit(event, () => createExam.mutate())}
          >
            <label className="space-y-1">
              <Label>Code</Label>
              <Input
                value={examCode}
                onChange={(event) => setExamCode(event.target.value)}
                required
                maxLength={24}
              />
            </label>
            <label className="space-y-1">
              <Label>Name</Label>
              <Input
                value={examName}
                onChange={(event) => setExamName(event.target.value)}
                required
                maxLength={160}
              />
            </label>
            <label className="space-y-1">
              <Label>Class · subject</Label>
              <LookupSelect
                ariaLabel="Class and subject"
                className="w-full"
                value={classSubjectId}
                onChange={setClassSubjectId}
                required
                allowClear={false}
                placeholder="Choose class subject"
                options={catalogue.data.class_subjects.flatMap((item) => {
                  const section = catalogue.data.class_sections.find(
                    (candidate) => candidate.id === item.class_section_id,
                  );
                  return section?.status === "active"
                    ? [{ id: item.id, label: `${section.name} · ${item.subject_name}` }]
                    : [];
                })}
              />
            </label>
            <label className="space-y-1">
              <Label>Assessment date</Label>
              <Input
                type="date"
                value={examDate}
                onChange={(event) => setExamDate(event.target.value)}
                required
              />
            </label>
            <label className="space-y-1">
              <Label>Maximum marks</Label>
              <Input
                type="number"
                min="0.01"
                step="0.01"
                value={maxMarks}
                onChange={(event) => setMaxMarks(event.target.value)}
                required
              />
            </label>
            <label className="space-y-1">
              <Label>Passing marks</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={passingMarks}
                onChange={(event) => setPassingMarks(event.target.value)}
                required
              />
            </label>
            <div>
              <Button type="submit" disabled={createExam.isPending}>
                Save draft
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Assessments and results</h2>
        {exams.data.assessments.length ? (
          exams.data.assessments.map((assessment) => (
            <Card key={assessment.id}>
              <CardHeader>
                <CardTitle>{assessment.name}</CardTitle>
                <CardDescription>
                  {assessment.class_name} · {assessment.subject_name} · {assessment.scheduled_on} ·{" "}
                  {assessment.status}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <p className="text-sm text-muted-foreground">
                  {assessment.code} · {assessment.result_count}/{assessment.roster.length} results ·
                  max {assessment.max_marks} · pass {assessment.passing_marks}
                </p>
                {assessment.roster.length > 0 && assessment.status !== "published" && (
                  <div className="space-y-2">
                    {assessment.roster.map((student) => {
                      const key = `${assessment.id}:${student.enrolment_id}`;
                      const value = marks[key] ?? {
                        status: student.result_status ?? "graded",
                        marks: student.marks == null ? "" : String(student.marks),
                      };
                      return (
                        <div
                          key={key}
                          className="grid items-center gap-2 sm:grid-cols-[1fr_9rem_9rem]"
                        >
                          <span>
                            {student.first_name} {student.last_name} · {student.student_number}
                          </span>
                          <select
                            className="h-10 rounded-md border bg-background px-2"
                            value={value.status}
                            onChange={(event) =>
                              setMarks((current) => ({
                                ...current,
                                [key]: { ...value, status: event.target.value },
                              }))
                            }
                          >
                            <option value="graded">Graded</option>
                            <option value="absent">Absent</option>
                            <option value="exempt">Exempt</option>
                          </select>
                          <Input
                            aria-label={`Marks for ${student.first_name} ${student.last_name}`}
                            type="number"
                            min="0"
                            max={assessment.max_marks}
                            step="0.01"
                            disabled={value.status !== "graded"}
                            value={value.marks}
                            onChange={(event) =>
                              setMarks((current) => ({
                                ...current,
                                [key]: { ...value, marks: event.target.value },
                              }))
                            }
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  {assessment.status === "draft" && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        void (async () => {
                          try {
                            await schedule({ data: { companyId, assessmentId: assessment.id } });
                            toast.success("Assessment scheduled.");
                            void invalidate();
                          } catch (error) {
                            toast.error(friendlyAuthError(error));
                          }
                        })()
                      }
                    >
                      Schedule
                    </Button>
                  )}
                  {assessment.status === "scheduled" && (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                          void (async () => {
                            try {
                              await saveResults({
                                data: {
                                  companyId,
                                  assessmentId: assessment.id,
                                  entries: assessment.roster.map((student) => {
                                    const value = marks[
                                      `${assessment.id}:${student.enrolment_id}`
                                    ] ?? {
                                      status: student.result_status ?? "graded",
                                      marks: student.marks == null ? "" : String(student.marks),
                                    };
                                    return {
                                      enrolment_id: student.enrolment_id,
                                      result_status: value.status,
                                      marks: value.status === "graded" ? value.marks : null,
                                    };
                                  }),
                                },
                              });
                              toast.success("Assessment results saved.");
                              void invalidate();
                            } catch (error) {
                              toast.error(friendlyAuthError(error));
                            }
                          })()
                        }
                      >
                        Save marks
                      </Button>
                      <Button
                        type="button"
                        onClick={() =>
                          void (async () => {
                            try {
                              await publish({ data: { companyId, assessmentId: assessment.id } });
                              toast.success("Results published.");
                              void invalidate();
                              await refresh();
                            } catch (error) {
                              toast.error(friendlyAuthError(error));
                            }
                          })()
                        }
                      >
                        Publish results
                      </Button>
                    </>
                  )}
                </div>
                {assessment.status === "published" && (
                  <div className="space-y-1">
                    {assessment.roster.map((student) => (
                      <p key={student.enrolment_id} className="text-sm">
                        {student.first_name} {student.last_name}:{" "}
                        {student.marks ?? student.result_status} ·{" "}
                        {student.grade_code ?? (student.is_passing === false ? "Not passed" : "")}
                      </p>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          ))
        ) : (
          <EmptyState
            title="No assessments yet"
            description="Create and schedule an assessment to start a class gradebook."
          />
        )}
      </section>
    </div>
  );
}

function OverviewPanel({
  workspace,
  can,
}: {
  workspace: EducationWorkspace;
  can: (permission: Permission) => boolean;
}) {
  const metrics = [
    { label: "Campuses", value: workspace.campuses.length, icon: School },
    {
      label: "Applications",
      value: can("education.admissions.view") ? workspace.metrics.applications : null,
      icon: Users,
    },
    {
      label: "Enrolled students",
      value: can("education.students.view") ? workspace.metrics.students : null,
      icon: GraduationCap,
    },
  ];
  return (
    <div className="grid gap-4">
      {!workspace.settings ? (
        <Card>
          <CardHeader>
            <CardTitle>Start with institution setup</CardTitle>
            <CardDescription>
              Add the institution identity and first campus, then create an academic year before
              recording applications.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {can("education.settings.manage") ? (
            …37858 tokens truncated…>
                      <td>
                        {entry.class_name} · {entry.academic_year}
                      </td>
                      <td className="capitalize">{entry.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <ProfileEmpty text="No student attendance records are available." />
          )}
        </ProfileSection>

        <ProfileSection title="Published examination results">
          {!profile.access.exams ? (
            <ProfileEmpty text="Results require education examination view permission." />
          ) : profile.results.length ? (
            <div className="max-h-72 overflow-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b text-muted-foreground">
                    <th className="py-2">Assessment</th>
                    <th>Subject</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {profile.results.map((result) => (
                    <tr key={result.assessment_id} className="border-b border-border/60">
                      <td className="py-2">
                        {result.assessment}
                        <span className="block text-xs text-muted-foreground">
                          {result.scheduled_on} · {result.academic_year}
                        </span>
                      </td>
                      <td>{result.subject}</td>
                      <td>
                        {result.result_status === "graded"
                          ? `${result.marks}/${result.max_marks} · ${result.grade_code ?? "Ungraded"}`
                          : result.result_status}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <ProfileEmpty text="No published assessment results are available." />
          )}
        </ProfileSection>

        <ProfileSection title="Fee invoices and balances">
          {!profile.access.fees ? (
            <ProfileEmpty text="Fee details require education fee view permission." />
          ) : profile.invoices.length ? (
            <div className="max-h-72 overflow-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b text-muted-foreground">
                    <th className="py-2">Invoice</th>
                    <th>Due</th>
                    <th>Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {profile.invoices.map((invoice) => (
                    <tr key={invoice.id} className="border-b border-border/60">
                      <td className="py-2">
                        {invoice.invoice_number ?? "Draft"}
                        <span className="block text-xs text-muted-foreground">
                          {invoice.academic_year} · {invoice.status}
                        </span>
                      </td>
                      <td>{invoice.due_date}</td>
                      <td>
                        {formatMinorAmount(BigInt(invoice.balance_minor), invoice.currency_code)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <ProfileEmpty text="No fee invoices are linked to this student." />
          )}
        </ProfileSection>

        <ProfileSection title="Scholarships and concessions">
          {!profile.access.fees ? (
            <ProfileEmpty text="Scholarship details require education fee view permission." />
          ) : scholarshipHistoryPending ? (
            <ProfileEmpty text="Loading scholarship history…" />
          ) : scholarshipHistoryFailed ? (
            <ProfileEmpty text="Scholarship history could not be loaded." />
          ) : scholarshipHistory?.awards.length ? (
            <ul className="grid gap-2">
              {scholarshipHistory.awards.map((award) => (
                <li key={award.id} className="rounded-md border p-3 text-sm">
                  <p className="font-medium">
                    {award.name} · {award.academic_year} · {(award.discount_bps / 100).toFixed(2)}%
                  </p>
                  <p className="capitalize text-muted-foreground">
                    {award.status} · used{" "}
                    {formatMinorAmount(BigInt(award.used_minor), currencyCode)}
                    {award.annual_cap_minor === null
                      ? " · uncapped"
                      : ` of ${formatMinorAmount(BigInt(award.annual_cap_minor), currencyCode)}`}
                  </p>
                  <p>{award.reason}</p>
                  {award.applications.length ? (
                    <ul className="mt-2 grid gap-1 border-t pt-2 text-xs text-muted-foreground">
                      {award.applications.map((application) => (
                        <li key={application.sales_invoice_id}>
                          {application.invoice_number ?? "Sales invoice"} ·{" "}
                          {application.invoice_date} · {application.invoice_status} · applied{" "}
                          {formatMinorAmount(BigInt(application.discount_minor), currencyCode)}
                          {application.invoice_status === "void" ? " · cap released" : ""}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <ProfileEmpty text="No scholarship or concession awards are recorded." />
          )}
        </ProfileSection>

        <ProfileSection title="Transfers and withdrawals">
          {profile.lifecycle.length ? (
            <ul className="grid gap-2">
              {profile.lifecycle.map((event) => (
                <li key={event.id} className="rounded-md border p-3 text-sm">
                  <p className="font-medium capitalize">
                    {event.event_type} · {event.effective_on}
                  </p>
                  <p>
                    {event.from_campus} · {event.from_academic_year}
                    {event.from_class ? ` · ${event.from_class}` : ""}
                  </p>
                  {event.to_campus ? (
                    <p>
                      To {event.to_campus} · {event.to_academic_year}
                      {event.to_class ? ` · ${event.to_class}` : ""}
                    </p>
                  ) : null}
                  <p className="text-muted-foreground">{event.reason}</p>
                </li>
              ))}
            </ul>
          ) : (
            <ProfileEmpty text="No transfer or withdrawal history is recorded." />
          )}
        </ProfileSection>
      </div>
      <p className="text-xs text-muted-foreground">
        This profile only displays records available in StreakBooks today. Document storage, health
        and welfare data, transport, hostel, sponsorship arrangements and communication history are
        not configured here.
      </p>
    </div>
  );
}

function ProfileSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-lg border p-4" aria-label={title}>
      <h3 className="mb-3 font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function ProfileEmpty({ text }: { text: string }) {
  return <p className="text-sm text-muted-foreground">{text}</p>;
}

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function EducationTimetablePanel({
  companyId,
  workspace,
  catalogue,
  refresh,
  can,
}: {
  companyId: string;
  workspace: EducationWorkspace;
  catalogue: EducationAcademicCatalogue | null;
  refresh: () => unknown;
  can: (permission: Permission) => boolean;
}) {
  const queryClient = useQueryClient();
  const fetchTimetable = useServerFn(getEducationTimetable);
  const fetchSubstitutions = useServerFn(getEducationTeacherSubstitutions);
  const saveSubstitution = useServerFn(saveEducationTeacherSubstitution);
  const createClassroom = useServerFn(createEducationClassroom);
  const createSlot = useServerFn(createEducationTimetableSlot);
  const deleteSlot = useServerFn(deleteEducationTimetableSlot);
  const timetableQuery = useQuery({
    queryKey: ["education-timetable", companyId],
    queryFn: () => fetchTimetable({ data: { companyId } }),
    retry: false,
  });
  const timetable = timetableQuery.data as EducationTimetable | undefined;
  const substitutionsQuery = useQuery({
    queryKey: ["education-teacher-substitutions", companyId],
    queryFn: () => fetchSubstitutions({ data: { companyId } }),
    enabled: can("payroll.view"),
    retry: false,
  });
  const substitutions = (substitutionsQuery.data ?? []) as EducationTeacherSubstitution[];
  const [campusId, setCampusId] = useState("");
  const [roomCode, setRoomCode] = useState("");
  const [roomName, setRoomName] = useState("");
  const [roomCapacity, setRoomCapacity] = useState("30");
  const [classSubjectId, setClassSubjectId] = useState("");
  const [dayOfWeek, setDayOfWeek] = useState("1");
  const [startsAt, setStartsAt] = useState("08:00");
  const [endsAt, setEndsAt] = useState("08:45");
  const [classroomId, setClassroomId] = useState("");
  const [substitutionSlotId, setSubstitutionSlotId] = useState("");
  const [substitutionDate, setSubstitutionDate] = useState(localDateToday());
  const [substituteEmployeeId, setSubstituteEmployeeId] = useState("");
  const [substitutionReason, setSubstitutionReason] = useState("");
  const canManage = can("education.academics.manage");
  const refreshTimetable = async () => {
    await Promise.all([
      timetableQuery.refetch(),
      queryClient.invalidateQueries({ queryKey: ["education-academic-catalogue", companyId] }),
      refresh(),
    ]);
  };
  const roomMutation = useMutation({
    mutationFn: () =>
      createClassroom({
        data: {
          companyId,
          payload: {
            campus_id: campusId,
            code: roomCode,
            name: roomName,
            capacity: Number(roomCapacity),
          },
        },
      }),
    onSuccess: async () => {
      toast.success("Classroom created");
      setRoomCode("");
      setRoomName("");
      await refreshTimetable();
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  const slotMutation = useMutation({
    mutationFn: () =>
      createSlot({
        data: {
          companyId,
          payload: {
            class_subject_id: classSubjectId,
            day_of_week: Number(dayOfWeek),
            starts_at: startsAt,
            ends_at: endsAt,
            classroom_id: classroomId || null,
          },
        },
      }),
    onSuccess: async () => {
      toast.success("Timetable period scheduled");
      await refreshTimetable();
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteSlot({ data: { companyId, payload: { slot_id: id } } }),
    onSuccess: async () => {
      toast.success("Timetable period removed");
      await refreshTimetable();
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  const substitutionMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      saveSubstitution({ data: { companyId, payload } }),
    onSuccess: async (result) => {
      toast.success(
        result["status"] === "cancelled" ? "Substitution cancelled" : "Substitution saved",
      );
      setSubstitutionReason("");
      await substitutionsQuery.refetch();
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  const activeCampuses = workspace.campuses.filter((campus) => campus.status === "active");
  const sectionById = new Map((catalogue?.class_sections ?? []).map((item) => [item.id, item]));
  const activeAssignments = (catalogue?.class_subjects ?? []).filter(
    (assignment) => sectionById.get(assignment.class_section_id)?.status === "active",
  );
  const selectedAssignment = activeAssignments.find((item) => item.id === classSubjectId);
  const classSize = workspace.enrolments.filter(
    (enrolment) =>
      enrolment.status === "active" &&
      enrolment.class_section_id === selectedAssignment?.class_section_id,
  ).length;
  const roomsForClass = (timetable?.classrooms ?? []).filter(
    (room) =>
      room.status === "active" &&
      room.campus_id === sectionById.get(selectedAssignment?.class_section_id ?? "")?.campus_id &&
      (!can("education.students.view") || room.capacity >= classSize),
  );
  const slotCounts = new Map<string, number>();
  for (const slot of timetable?.slots ?? []) {
    slotCounts.set(slot.class_subject_id, (slotCounts.get(slot.class_subject_id) ?? 0) + 1);
  }
  const busy =
    roomMutation.isPending ||
    slotMutation.isPending ||
    deleteMutation.isPending ||
    substitutionMutation.isPending;
  const assignmentById = new Map(
    (catalogue?.class_subjects ?? []).map((assignment) => [assignment.id, assignment]),
  );
  const substitutionSlots = (timetable?.slots ?? []).filter(
    (slot) => assignmentById.get(slot.class_subject_id)?.teacher_employee_id,
  );
  const selectedSubstitutionSlot = substitutionSlots.find((slot) => slot.id === substitutionSlotId);
  const selectedSubstitutionAssignment = selectedSubstitutionSlot
    ? assignmentById.get(selectedSubstitutionSlot.class_subject_id)
    : undefined;
  const substituteOptions = (catalogue?.teachers ?? [])
    .filter((teacher) => teacher.id !== selectedSubstitutionAssignment?.teacher_employee_id)
    .map(
      (teacher) =>
        [
          teacher.id,
          `${teacher.first_name} ${teacher.last_name}${teacher.designation ? ` · ${teacher.designation}` : ""}`,
        ] as const,
    );
  return (
    <Card>
      <CardHeader>
        <CardTitle>Classrooms and weekly timetable</CardTitle>
        <CardDescription>
          Schedule each class-subject period once per week. Class, teacher and room overlaps are
          checked when a period is saved.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6">
        {timetableQuery.isError ? (
          <QueryErrorState
            queries={[timetableQuery]}
            title="Timetable is unavailable"
            description={friendlyAuthError(timetableQuery.error)}
          />
        ) : null}
        {canManage ? (
          <div className="grid gap-6 lg:grid-cols-2">
            <form
              className="grid content-start gap-3 rounded-lg border border-border/70 p-4"
              onSubmit={(event) => {
                event.preventDefault();
                roomMutation.mutate();
              }}
            >
              <h3 className="font-medium">Add classroom</h3>
              <SelectField
                label="Campus"
                value={campusId}
                onChange={setCampusId}
                options={activeCampuses.map((campus) => [campus.id, campus.name] as const)}
              />
              <Field
                label="Room code"
                value={roomCode}
                onChange={setRoomCode}
                required
                maxLength={24}
              />
              <Field
                label="Room name"
                value={roomName}
                onChange={setRoomName}
                required
                maxLength={120}
              />
              <Field
                label="Room capacity"
                value={roomCapacity}
                onChange={setRoomCapacity}
                type="number"
                required
              />
              <Button
                type="submit"
                disabled={
                  busy ||
                  !campusId ||
                  !roomCode.trim() ||
                  !roomName.trim() ||
                  Number(roomCapacity) < 1 ||
                  Number(roomCapacity) > 2000
                }
              >
                Add classroom
              </Button>
            </form>
            <form
              className="grid content-start gap-3 rounded-lg border border-border/70 p-4"
              onSubmit={(event) => {
                event.preventDefault();
                slotMutation.mutate();
              }}
            >
              <h3 className="font-medium">Schedule a weekly period</h3>
              <SelectField
                label="Class subject"
                value={classSubjectId}
                onChange={(id) => {
                  setClassSubjectId(id);
                  setClassroomId("");
                }}
                options={activeAssignments.map((assignment) => {
                  const section = sectionById.get(assignment.class_section_id)!;
                  const scheduled = slotCounts.get(assignment.id) ?? 0;
                  return [
                    assignment.id,
                    `${section.name} · ${assignment.subject_name} (${scheduled}/${assignment.weekly_periods})`,
                  ] as const;
                })}
              />
              <SelectField
                label="Weekday"
                value={dayOfWeek}
                onChange={setDayOfWeek}
                options={WEEKDAYS.map((day, index) => [String(index + 1), day] as const)}
              />
              <div className="grid grid-cols-2 gap-3">
                <Field
                  label="Starts at"
                  value={startsAt}
                  onChange={setStartsAt}
                  type="time"
                  required
                />
                <Field label="Ends at" value={endsAt} onChange={setEndsAt} type="time" required />
              </div>
              <SelectField
                label="Classroom (optional)"
                value={classroomId}
                onChange={setClassroomId}
                options={roomsForClass.map(
                  (room) => [room.id, `${room.name} · capacity ${room.capacity}`] as const,
                )}
              />
              <p className="text-xs text-muted-foreground">
                A room must fit the active enrolment for this class. The server rechecks capacity
                when you save.
              </p>
              <Button
                type="submit"
                disabled={
                  busy ||
                  !selectedAssignment ||
                  startsAt >= endsAt ||
                  (slotCounts.get(classSubjectId) ?? 0) >= (selectedAssignment?.weekly_periods ?? 0)
                }
              >
                Schedule period
              </Button>
              {!can("payroll.view") ? (
                <p className="text-xs text-muted-foreground">
                  Scheduling a class subject with an assigned teacher requires payroll view access.
                </p>
              ) : null}
            </form>
          </div>
        ) : null}
        {timetable?.slots.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[48rem] text-left text-sm">
              <thead>
                <tr className="border-b text-xs text-muted-foreground">
                  <th className="pb-2">Day and time</th>
                  <th className="pb-2">Class</th>
                  <th className="pb-2">Subject</th>
                  <th className="pb-2">Teacher</th>
                  <th className="pb-2">Classroom</th>
                  {canManage ? <th className="pb-2">Action</th> : null}
                </tr>
              </thead>
              <tbody>
                {timetable.slots.map((slot) => (
                  <tr key={slot.id} className="border-b border-border/60">
                    <td className="py-3">
                      {WEEKDAYS[slot.day_of_week - 1]} · {slot.starts_at.slice(0, 5)}–
                      {slot.ends_at.slice(0, 5)}
                    </td>
                    <td>{slot.class_name}</td>
                    <td>{slot.subject_name}</td>
                    <td>{slot.teacher_name ?? "—"}</td>
                    <td>{slot.classroom_name ?? "—"}</td>
                    {canManage ? (
                      <td>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => deleteMutation.mutate(slot.id)}
                        >
                          Remove
                        </Button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title="No weekly periods scheduled"
            description="Add classroom resources and schedule class-subject periods to build the weekly timetable."
            compact
          />
        )}
        {can("payroll.view") ? (
          <section
            className="grid gap-4 rounded-lg border border-border/70 p-4"
            aria-labelledby="education-substitutions-heading"
          >
            <div className="grid gap-1">
              <h3 id="education-substitutions-heading" className="font-medium">
                Teacher substitutions
              </h3>
              <p className="text-sm text-muted-foreground">
                Assign a payroll employee to one scheduled lesson. Approved HR leave and overlapping
                periods are checked before saving.
              </p>
            </div>
            {canManage ? (
              <form
                className="grid gap-3 md:grid-cols-2 xl:grid-cols-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  substitutionMutation.mutate({
                    timetable_slot_id: substitutionSlotId,
                    substitute_date: substitutionDate,
                    substitute_employee_id: substituteEmployeeId,
                    reason: substitutionReason,
                  });
                }}
              >
                <SelectField
                  label="Scheduled lesson"
                  value={substitutionSlotId}
                  onChange={(id) => {
                    setSubstitutionSlotId(id);
                    setSubstituteEmployeeId("");
                    const slot = substitutionSlots.find((item) => item.id === id);
                    if (slot) setSubstitutionDate(nextWeekdayDate(slot.day_of_week));
                  }}
                  options={substitutionSlots.map(
                    (slot) =>
                      [
                        slot.id,
                        `${slot.class_name} · ${slot.subject_name} · ${WEEKDAYS[slot.day_of_week - 1]} ${slot.starts_at.slice(0, 5)}`,
                      ] as const,
                  )}
                />
                <Field
                  label="Substitution date"
                  value={substitutionDate}
                  onChange={setSubstitutionDate}
                  type="date"
                  required
                />
                <SelectField
                  label="Substitute teacher"
                  value={substituteEmployeeId}
                  onChange={setSubstituteEmployeeId}
                  options={substituteOptions}
                />
                <Field
                  label="Reason"
                  value={substitutionReason}
                  onChange={setSubstitutionReason}
                  required
                  maxLength={500}
                />
                <div className="md:col-span-2 xl:col-span-4">
                  <Button
                    type="submit"
                    disabled={
                      busy ||
                      !selectedSubstitutionSlot ||
                      !substitutionDate ||
                      !substituteEmployeeId ||
                      !substitutionReason.trim()
                    }
                  >
                    Schedule substitute
                  </Button>
                </div>
              </form>
            ) : null}
            {substitutionsQuery.isError ? (
              <QueryErrorState
                queries={[substitutionsQuery]}
                title="Substitutions are unavailable"
                description={friendlyAuthError(substitutionsQuery.error)}
              />
            ) : substitutionsQuery.isPending ? (
              <LoadingState rows={2} />
            ) : substitutions.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[42rem] text-left text-sm">
                  <thead>
                    <tr className="border-b text-xs text-muted-foreground">
                      <th className="pb-2">Date and lesson</th>
                      <th className="pb-2">Teacher</th>
                      <th className="pb-2">Reason</th>
                      <th className="pb-2">Status</th>
                      {canManage ? <th className="pb-2">Action</th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {substitutions.map((item) => (
                      <tr key={item.id} className="border-b border-border/60">
                        <td className="py-3">
                          {item.substitute_date} · {item.class_name} · {item.subject_name} (
                          {item.starts_at.slice(0, 5)}–{item.ends_at.slice(0, 5)})
                        </td>
                        <td>
                          {item.original_teacher_name} → {item.substitute_teacher_name}
                        </td>
                        <td>{item.reason}</td>
                        <td>{item.status}</td>
                        {canManage ? (
                          <td>
                            {item.status === "scheduled" &&
                            item.substitute_date >= localDateToday() ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={busy}
                                onClick={() =>
                                  substitutionMutation.mutate({
                                    timetable_slot_id: item.timetable_slot_id,
                                    substitute_date: item.substitute_date,
                                    status: "cancelled",
                                  })
                                }
                              >
                                Cancel
                              </Button>
                            ) : (
                              "—"
                            )}
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState
                title="No recent substitutions"
                description="Scheduled replacements will appear here for payroll viewers."
                compact
              />
            )}
          </section>
        ) : canManage ? (
          <p className="text-sm text-muted-foreground">
            Teacher substitutions and payroll identities require payroll view access.
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

function Field({
  label,
  value,
  onChange,
  required,
  type = "text",
  maxLength,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  type?: string;
  maxLength?: number;
}) {
  const id = `education-${label.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}`;
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required={required}
        maxLength={maxLength}
      />
    </div>
  );
}

function SelectField({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly (readonly [string, string])[];
}) {
  const id = `education-${label.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}`;
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <LookupSelect
        id={id}
        ariaLabel={label}
        className="w-full"
        value={value}
        onChange={onChange}
        disabled={!options.length}
        placeholder={
          options.length ? `Choose ${label.toLowerCase()}` : `No ${label.toLowerCase()} available`
        }
        options={options.map(([optionValue, optionLabel]) => ({
          id: optionValue,
          label: optionLabel,
        }))}
      />
    </div>
  );
}
