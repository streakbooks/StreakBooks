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
              <Button asChild>
                <Link to="/education" search={{ section: "settings" }}>
                  Set up institution
                </Link>
              </Button>
            ) : (
              <p className="text-sm text-muted-foreground">
                Ask an organisation admin to complete institution setup.
              </p>
            )}
          </CardContent>
        </Card>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-3">
        {metrics.map(({ label, value, icon: Icon }) => (
          <Card key={label}>
            <CardContent className="flex items-center justify-between p-5">
              <div>
                <p className="text-sm text-muted-foreground">{label}</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">{value ?? "Restricted"}</p>
              </div>
              <Icon className="size-5 text-primary" aria-hidden />
            </CardContent>
          </Card>
        ))}
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Next setup steps</CardTitle>
          <CardDescription>
            The foundation currently covers institution setup, admissions and initial enrolment.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-2 sm:grid-cols-2">
          <NextStep
            title="Review academic years"
            to="academics"
            detail={`${workspace.academic_years.length} academic years configured`}
          />
          {can("education.admissions.view") ? (
            <NextStep
              title="Open admissions"
              to="admissions"
              detail={`${workspace.admissions.filter((item) => item.status !== "enrolled").length} applications in the queue`}
            />
          ) : null}
          {can("education.students.view") ? (
            <NextStep
              title="View students"
              to="students"
              detail={`${workspace.students.length} student records`}
            />
          ) : null}
        </CardContent>
      </Card>
      {!workspace.campuses.length ? (
        <EmptyState
          title="No campus records"
          description="Create the first campus in Institution settings to open academic-year and admission workflows."
        />
      ) : null}
    </div>
  );
}

function NextStep({ title, to, detail }: { title: string; to: string; detail: string }) {
  return (
    <Link
      to="/education"
      search={{ section: to as EducationSectionKey }}
      className="flex min-h-16 items-center justify-between rounded-lg border border-border/70 p-3 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span>
        <span className="block text-sm font-medium">{title}</span>
        <span className="text-xs text-muted-foreground">{detail}</span>
      </span>
      <ArrowRight className="size-4 text-muted-foreground" aria-hidden />
    </Link>
  );
}

function InstitutionSettings({
  companyId,
  workspace,
  refresh,
}: {
  companyId: string;
  workspace: EducationWorkspace;
  refresh: () => unknown;
}) {
  const saveSettings = useServerFn(saveEducationSettings);
  const addCampus = useServerFn(createEducationCampus);
  const [name, setName] = useState(workspace.settings?.institution_name ?? "");
  const [kind, setKind] = useState(workspace.settings?.institution_kind ?? "school");
  const [country, setCountry] = useState(workspace.settings?.country_code ?? "IN");
  const [currency, setCurrency] = useState(workspace.settings?.base_currency ?? "INR");
  const [timezone, setTimezone] = useState(workspace.settings?.timezone ?? "Asia/Kolkata");
  const [campusCode, setCampusCode] = useState("");
  const [campusName, setCampusName] = useState("");
  const settingsMutation = useMutation({
    mutationFn: () =>
      saveSettings({
        data: {
          companyId,
          payload: {
            institution_name: name,
            institution_kind: kind,
            country_code: country,
            base_currency: currency,
            timezone,
          },
        },
      }),
    onSuccess: async () => {
      toast.success("Institution settings saved");
      await refresh();
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  const campusMutation = useMutation({
    mutationFn: () =>
      addCampus({ data: { companyId, payload: { code: campusCode, name: campusName } } }),
    onSuccess: async () => {
      toast.success("Campus added");
      setCampusCode("");
      setCampusName("");
      await refresh();
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Institution identity</CardTitle>
          <CardDescription>
            These defaults establish the institution context. Financial and statutory settings
            remain in StreakBooks Accounting.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-3"
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              settingsMutation.mutate();
            }}
          >
            <Field label="Institution name" value={name} onChange={setName} required />
            <div className="grid gap-3 sm:grid-cols-2">
              <SelectField
                label="Institution type"
                value={kind}
                onChange={setKind}
                options={[
                  ["preschool", "Preschool"],
                  ["school", "School"],
                  ["college", "College"],
                  ["university", "University"],
                  ["training_centre", "Training centre"],
                  ["academy", "Academy"],
                  ["other", "Other"],
                ]}
              />
              <Field
                label="Country code"
                value={country}
                onChange={setCountry}
                required
                maxLength={2}
              />
              <Field
                label="Base currency"
                value={currency}
                onChange={setCurrency}
                required
                maxLength={3}
              />
              <Field label="Time zone" value={timezone} onChange={setTimezone} required />
            </div>
            <Button type="submit" disabled={settingsMutation.isPending || !name.trim()}>
              {settingsMutation.isPending ? "Saving…" : "Save institution settings"}
            </Button>
          </form>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Campuses</CardTitle>
          <CardDescription>
            Campus codes are unique within this StreakBooks organisation.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <form
            className="grid gap-3"
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              campusMutation.mutate();
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label="Campus code"
                value={campusCode}
                onChange={setCampusCode}
                required
                maxLength={24}
              />
              <Field
                label="Campus name"
                value={campusName}
                onChange={setCampusName}
                required
                maxLength={160}
              />
            </div>
            <Button
              type="submit"
              variant="outline"
              disabled={campusMutation.isPending || !campusCode.trim() || !campusName.trim()}
            >
              {campusMutation.isPending ? "Adding…" : "Add campus"}
            </Button>
          </form>
          {workspace.campuses.length ? (
            <ul className="divide-y divide-border/70">
              {workspace.campuses.map((campus) => (
                <li key={campus.id} className="flex justify-between py-3 text-sm">
                  <span>
                    <strong>{campus.name}</strong>
                    <span className="ml-2 text-muted-foreground">{campus.code}</span>
                  </span>
                  <span className="text-muted-foreground">{campus.status}</span>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState
              title="No campuses yet"
              description="Add a campus to attach academic years and applications."
              compact
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function AcademicsPanel({
  companyId,
  workspace,
  refresh,
  can,
  catalogue,
}: {
  companyId: string;
  workspace: EducationWorkspace;
  refresh: () => unknown;
  can: (permission: Permission) => boolean;
  catalogue: EducationAcademicCatalogue | null;
}) {
  const addYear = useServerFn(createEducationAcademicYear);
  const setYear = useServerFn(setEducationAcademicYearStatus);
  const saveTerm = useServerFn(saveEducationAcademicTerm);
  const setTerm = useServerFn(setEducationAcademicTermStatus);
  const [campusId, setCampusId] = useState(workspace.campuses[0]?.id ?? "");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [startsOn, setStartsOn] = useState("");
  const [endsOn, setEndsOn] = useState("");
  const [termYearId, setTermYearId] = useState(workspace.academic_years[0]?.id ?? "");
  const [termId, setTermId] = useState("");
  const [termNumber, setTermNumber] = useState("1");
  const [termCode, setTermCode] = useState("");
  const [termName, setTermName] = useState("");
  const [termStartsOn, setTermStartsOn] = useState("");
  const [termEndsOn, setTermEndsOn] = useState("");
  const createMutation = useMutation({
    mutationFn: () =>
      addYear({
        data: {
          companyId,
          payload: { campus_id: campusId, code, name, starts_on: startsOn, ends_on: endsOn },
        },
      }),
    onSuccess: async () => {
      toast.success("Academic year created");
      setCode("");
      setName("");
      await refresh();
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  const statusMutation = useMutation({
    mutationFn: (vars: { id: string; status: string }) =>
      setYear({ data: { companyId, payload: { academic_year_id: vars.id, status: vars.status } } }),
    onSuccess: async () => {
      toast.success("Academic-year status updated");
      await refresh();
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  const termYear = workspace.academic_years.find((year) => year.id === termYearId);
  const termMutation = useMutation({
    mutationFn: () =>
      saveTerm({
        data: {
          companyId,
          payload: {
            academic_year_id: termYearId,
            ...(termId ? { term_id: termId } : {}),
            term_number: Number(termNumber),
            code: termCode,
            name: termName,
            starts_on: termStartsOn,
            ends_on: termEndsOn,
          },
        },
      }),
    onSuccess: async () => {
      toast.success(termId ? "Academic term updated" : "Academic term created");
      resetTermForm();
      await refresh();
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  const termStatusMutation = useMutation({
    mutationFn: (vars: { yearId: string; id: string; status: string }) =>
      setTerm({
        data: {
          companyId,
          payload: { academic_year_id: vars.yearId, term_id: vars.id, status: vars.status },
        },
      }),
    onSuccess: async () => {
      toast.success("Academic-term status updated");
      await refresh();
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  function resetTermForm() {
    setTermId("");
    setTermNumber("1");
    setTermCode("");
    setTermName("");
    setTermStartsOn("");
    setTermEndsOn("");
  }
  function editTerm(term: EducationTerm) {
    setTermYearId(term.academic_year_id);
    setTermId(term.id);
    setTermNumber(String(term.term_number));
    setTermCode(term.code);
    setTermName(term.name);
    setTermStartsOn(term.starts_on);
    setTermEndsOn(term.ends_on);
  }
  return (
    <div className="grid gap-4">
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <Card>
          <CardHeader>
            <CardTitle>Academic years</CardTitle>
            <CardDescription>
              Academic year boundaries are independent of StreakBooks accounting periods. Only one
              active year may overlap for a campus.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {workspace.academic_years.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[40rem] text-left text-sm">
                  <thead>
                    <tr className="border-b text-xs text-muted-foreground">
                      <th className="pb-2">Academic year</th>
                      <th className="pb-2">Campus</th>
                      <th className="pb-2">Dates</th>
                      <th className="pb-2">Status</th>
                      <th className="pb-2">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {workspace.academic_years.map((year) => (
                      <AcademicYearRow
                        key={year.id}
                        year={year}
                        campuses={workspace.campuses}
                        canManage={can("education.academics.manage")}
                        pending={statusMutation.isPending}
                        onActivate={() => statusMutation.mutate({ id: year.id, status: "active" })}
                        {...(year.status === "active" &&
                        workspace.academic_terms
                          .filter((term) => term.academic_year_id === year.id)
                          .every((term) => term.status === "closed") &&
                        catalogue !== null &&
                        catalogue.class_sections
                          .filter((item) => item.academic_year_id === year.id)
                          .every((item) => item.status === "closed")
                          ? {
                              onClose: () =>
                                statusMutation.mutate({ id: year.id, status: "closed" }),
                            }
                          : {})}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState
                title="No academic years"
                description="Create the first academic year for a campus."
                compact
              />
            )}
          </CardContent>
        </Card>
        {can("education.academics.manage") ? (
          <Card>
            <CardHeader>
              <CardTitle>New academic year</CardTitle>
              <CardDescription>
                Create an independent academic calendar for a campus.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form
                className="grid gap-3"
                onSubmit={(event: FormEvent) => {
                  event.preventDefault();
                  createMutation.mutate();
                }}
              >
                <SelectField
                  label="Campus"
                  value={campusId}
                  onChange={setCampusId}
                  options={workspace.campuses.map((campus) => [campus.id, campus.name])}
                />
                <Field label="Code" value={code} onChange={setCode} required maxLength={24} />
                <Field label="Name" value={name} onChange={setName} required maxLength={160} />
                <div className="grid grid-cols-2 gap-3">
                  <Field
                    label="Starts"
                    value={startsOn}
                    onChange={setStartsOn}
                    required
                    type="date"
                  />
                  <Field label="Ends" value={endsOn} onChange={setEndsOn} required type="date" />
                </div>
                <Button
                  type="submit"
                  disabled={
                    !campusId ||
                    !code.trim() ||
                    !name.trim() ||
                    !startsOn ||
                    !endsOn ||
                    createMutation.isPending
                  }
                >
                  Create academic year
                </Button>
              </form>
            </CardContent>
          </Card>
        ) : null}
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <Card>
          <CardHeader>
            <CardTitle>Academic terms</CardTitle>
            <CardDescription>
              Terms stay within their academic year, cannot overlap, and only one term may be active
              at a time.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {workspace.academic_terms.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[44rem] text-left text-sm">
                  <thead>
                    <tr className="border-b text-xs text-muted-foreground">
                      <th className="pb-2">Term</th>
                      <th className="pb-2">Academic year</th>
                      <th className="pb-2">Dates</th>
                      <th className="pb-2">Status</th>
                      <th className="pb-2">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {workspace.academic_terms.map((term) => (
                      <tr key={term.id} className="border-b border-border/60">
                        <td className="py-3">
                          <strong>{term.name}</strong>
                          <span className="ml-2 text-xs text-muted-foreground">{term.code}</span>
                        </td>
                        <td>
                          {workspace.academic_years.find(
                            (year) => year.id === term.academic_year_id,
                          )?.name ?? "—"}
                        </td>
                        <td>
                          {term.starts_on} – {term.ends_on}
                        </td>
                        <td className="capitalize">{term.status}</td>
                        <td className="flex flex-wrap gap-2 py-2">
                          {can("education.academics.manage") && term.status === "draft" ? (
                            <>
                              <Button size="sm" variant="outline" onClick={() => editTerm(term)}>
                                Edit
                              </Button>
                              {workspace.academic_years.find(
                                (year) => year.id === term.academic_year_id,
                              )?.status === "active" ? (
                                <Button
                                  size="sm"
                                  disabled={termStatusMutation.isPending}
                                  onClick={() =>
                                    termStatusMutation.mutate({
                                      yearId: term.academic_year_id,
                                      id: term.id,
                                      status: "active",
                                    })
                                  }
                                >
                                  Activate
                                </Button>
                              ) : null}
                            </>
                          ) : null}
                          {can("education.academics.manage") && term.status === "active" ? (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={termStatusMutation.isPending}
                              onClick={() =>
                                termStatusMutation.mutate({
                                  yearId: term.academic_year_id,
                                  id: term.id,
                                  status: "closed",
                                })
                              }
                            >
                              Close
                            </Button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState
                title="No academic terms"
                description="Add terms to an academic year to build its teaching calendar."
                compact
              />
            )}
          </CardContent>
        </Card>
        {can("education.academics.manage") ? (
          <Card>
            <CardHeader>
              <CardTitle>{termId ? "Edit academic term" : "New academic term"}</CardTitle>
              <CardDescription>
                Term dates must fit inside the selected academic year.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form
                className="grid gap-3"
                onSubmit={(event: FormEvent) => {
                  event.preventDefault();
                  termMutation.mutate();
                }}
              >
                <SelectField
                  label="Term academic year"
                  value={termYearId}
                  onChange={(value) => {
                    setTermYearId(value);
                    resetTermForm();
                  }}
                  options={workspace.academic_years
                    .filter((year) => year.status !== "closed")
                    .map((year) => [year.id, year.name])}
                />
                <Field
                  label="Term number"
                  value={termNumber}
                  onChange={setTermNumber}
                  required
                  type="number"
                  maxLength={2}
                />
                <Field
                  label="Term code"
                  value={termCode}
                  onChange={setTermCode}
                  required
                  maxLength={24}
                />
                <Field
                  label="Term name"
                  value={termName}
                  onChange={setTermName}
                  required
                  maxLength={160}
                />
                <div className="grid grid-cols-2 gap-3">
                  <Field
                    label="Term starts"
                    value={termStartsOn}
                    onChange={setTermStartsOn}
                    required
                    type="date"
                  />
                  <Field
                    label="Term ends"
                    value={termEndsOn}
                    onChange={setTermEndsOn}
                    required
                    type="date"
                  />
                </div>
                {termYear ? (
                  <p className="text-xs text-muted-foreground">
                    Year range: {termYear.starts_on} – {termYear.ends_on}
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="submit"
                    disabled={
                      !termYearId ||
                      !termNumber ||
                      Number(termNumber) < 1 ||
                      Number(termNumber) > 20 ||
                      !termCode.trim() ||
                      !termName.trim() ||
                      !termStartsOn ||
                      !termEndsOn ||
                      termMutation.isPending
                    }
                  >
                    {termId ? "Save term" : "Create term"}
                  </Button>
                  {termId ? (
                    <Button type="button" variant="outline" onClick={resetTermForm}>
                      Cancel edit
                    </Button>
                  ) : null}
                </div>
              </form>
            </CardContent>
          </Card>
        ) : null}
      </div>
    </div>
  );
}

function AcademicCataloguePanel({
  companyId,
  workspace,
  refresh,
  can,
  onCatalogueChange,
}: {
  companyId: string;
  workspace: EducationWorkspace;
  refresh: () => unknown;
  can: (permission: Permission) => boolean;
  onCatalogueChange: (catalogue: EducationAcademicCatalogue | null) => void;
}) {
  const fetchCatalogue = useServerFn(getEducationAcademicCatalogue);
  const createClass = useServerFn(createEducationClassSection);
  const setClassStatus = useServerFn(setEducationClassSectionStatus);
  const createSubject = useServerFn(createEducationSubject);
  const assignSubject = useServerFn(assignEducationClassSubject);
  const catalogueQuery = useQuery({
    queryKey: ["education-academic-catalogue", companyId],
    queryFn: () => fetchCatalogue({ data: { companyId } }),
    retry: false,
  });
  const catalogue = catalogueQuery.data as EducationAcademicCatalogue | undefined;
  useEffect(() => {
    onCatalogueChange(catalogue ?? null);
  }, [catalogue, onCatalogueChange]);
  const openYears = workspace.academic_years.filter((year) => year.status !== "closed");
  const [yearId, setYearId] = useState(
    openYears.find((year) => year.status === "active")?.id ?? openYears[0]?.id ?? "",
  );
  const [classCode, setClassCode] = useState("");
  const [className, setClassName] = useState("");
  const [gradeLevel, setGradeLevel] = useState("");
  const [capacity, setCapacity] = useState("30");
  const [subjectCode, setSubjectCode] = useState("");
  const [subjectName, setSubjectName] = useState("");
  const [subjectGroup, setSubjectGroup] = useState("");
  const [classSectionId, setClassSectionId] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [teacherEmployeeId, setTeacherEmployeeId] = useState("");
  const [weeklyPeriods, setWeeklyPeriods] = useState("5");
  const selectedYearId = openYears.some((year) => year.id === yearId)
    ? yearId
    : (openYears[0]?.id ?? "");

  const refreshCatalogue = async () => {
    await Promise.all([refresh(), catalogueQuery.refetch()]);
  };
  const classMutation = useMutation({
    mutationFn: () => {
      const year = workspace.academic_years.find((item) => item.id === selectedYearId);
      return createClass({
        data: {
          companyId,
          payload: {
            campus_id: year?.campus_id,
            academic_year_id: selectedYearId,
            code: classCode,
            name: className,
            grade_level: gradeLevel,
            capacity: Number(capacity),
          },
        },
      });
    },
    onSuccess: async () => {
      toast.success("Class section created");
      setClassCode("");
      setClassName("");
      setGradeLevel("");
      await refreshCatalogue();
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  const classStatusMutation = useMutation({
    mutationFn: (vars: { id: string; status: string }) =>
      setClassStatus({
        data: { companyId, payload: { class_section_id: vars.id, status: vars.status } },
      }),
    onSuccess: refreshCatalogue,
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  const subjectMutation = useMutation({
    mutationFn: () =>
      createSubject({
        data: {
          companyId,
          payload: { code: subjectCode, name: subjectName, subject_group: subjectGroup },
        },
      }),
    onSuccess: async () => {
      toast.success("Subject created");
      setSubjectCode("");
      setSubjectName("");
      setSubjectGroup("");
      await refreshCatalogue();
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  const assignmentMutation = useMutation({
    mutationFn: () =>
      assignSubject({
        data: {
          companyId,
          payload: {
            class_section_id: classSectionId,
            subject_id: subjectId,
            weekly_periods: Number(weeklyPeriods),
            ...(can("payroll.view") && teacherEmployeeId
              ? { teacher_employee_id: teacherEmployeeId }
              : {}),
          },
        },
      }),
    onSuccess: async () => {
      toast.success("Subject assigned to class");
      setTeacherEmployeeId("");
      await refreshCatalogue();
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  const unassignTeacherMutation = useMutation({
    mutationFn: (assignment: EducationAcademicCatalogue["class_subjects"][number]) =>
      assignSubject({
        data: {
          companyId,
          payload: {
            class_section_id: assignment.class_section_id,
            subject_id: assignment.subject_id,
            weekly_periods: assignment.weekly_periods,
            clear_teacher: true,
          },
        },
      }),
    onSuccess: async () => {
      toast.success("Teacher unassigned");
      await refreshCatalogue();
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });

  if (catalogueQuery.isPending) return <LoadingState rows={3} />;
  if (catalogueQuery.isError)
    return (
      <QueryErrorState
        queries={[catalogueQuery]}
        title="Academic catalogue is unavailable"
        description={friendlyAuthError(catalogueQuery.error)}
      />
    );
  if (!catalogue) return null;

  const busy =
    classMutation.isPending ||
    subjectMutation.isPending ||
    assignmentMutation.isPending ||
    unassignTeacherMutation.isPending;
  return (
    <div className="grid gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Classes and sections</CardTitle>
          <CardDescription>
            Set capacity per section and activate classes only after the academic year is active.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5">
          {catalogue.class_sections.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[48rem] text-left text-sm">
                <thead>
                  <tr className="border-b text-xs text-muted-foreground">
                    <th className="pb-2">Class / section</th>
                    <th className="pb-2">Year</th>
                    <th className="pb-2">Capacity</th>
                    <th className="pb-2">Status</th>
                    <th className="pb-2">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {catalogue.class_sections.map((item) => {
                    const academicYear = workspace.academic_years.find(
                      (year) => year.id === item.academic_year_id,
                    );
                    return (
                      <tr key={item.id} className="border-b border-border/60">
                        <td className="py-3">
                          <strong>{item.name}</strong>
                          <span className="ml-2 text-xs text-muted-foreground">{item.code}</span>
                          <span className="block text-xs text-muted-foreground">
                            {item.grade_level}
                          </span>
                        </td>
                        <td>{academicYear?.name ?? "—"}</td>
                        <td>{item.capacity}</td>
                        <td className="capitalize">{item.status}</td>
                        <td className="flex flex-wrap gap-2 py-2">
                          {can("education.academics.manage") &&
                          item.status === "draft" &&
                          academicYear?.status === "active" ? (
                            <Button
                              size="sm"
                              disabled={classStatusMutation.isPending}
                              onClick={() =>
                                classStatusMutation.mutate({ id: item.id, status: "active" })
                              }
                            >
                              Activate
                            </Button>
                          ) : null}
                          {can("education.academics.manage") && item.status === "draft" ? (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={classStatusMutation.isPending}
                              onClick={() =>
                                classStatusMutation.mutate({ id: item.id, status: "closed" })
                              }
                            >
                              Archive
                            </Button>
                          ) : null}
                          {can("education.academics.manage") && item.status === "active" ? (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={classStatusMutation.isPending}
                              onClick={() =>
                                classStatusMutation.mutate({ id: item.id, status: "closed" })
                              }
                            >
                              Close
                            </Button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              title="No classes or sections"
              description="Create a class section for an open academic year."
              compact
            />
          )}
          {can("education.academics.manage") ? (
            <form
              className="grid gap-3 border-t border-border/60 pt-4 md:grid-cols-2 xl:grid-cols-5"
              onSubmit={(event: FormEvent) => {
                event.preventDefault();
                classMutation.mutate();
              }}
            >
              <SelectField
                label="Class academic year"
                value={selectedYearId}
                onChange={setYearId}
                options={openYears.map((year) => [year.id, year.name])}
              />
              <Field
                label="Class code"
                value={classCode}
                onChange={setClassCode}
                required
                maxLength={24}
              />
              <Field
                label="Class name"
                value={className}
                onChange={setClassName}
                required
                maxLength={120}
              />
              <Field
                label="Grade level"
                value={gradeLevel}
                onChange={setGradeLevel}
                required
                maxLength={48}
              />
              <div className="grid gap-1.5">
                <Field
                  label="Class capacity"
                  value={capacity}
                  onChange={setCapacity}
                  required
                  type="number"
                />
                <Button
                  type="submit"
                  disabled={
                    !selectedYearId ||
                    !classCode.trim() ||
                    !className.trim() ||
                    !gradeLevel.trim() ||
                    Number(capacity) < 1 ||
                    Number(capacity) > 2000 ||
                    busy
                  }
                >
                  Create class
                </Button>
              </div>
            </form>
          ) : null}
        </CardContent>
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Subjects</CardTitle>
            <CardDescription>
              Maintain a shared subject catalogue for the institution.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            {catalogue.subjects.length ? (
              <ul className="divide-y divide-border/70">
                {catalogue.subjects.map((subject) => (
                  <li
                    key={subject.id}
                    className="flex items-center justify-between gap-3 py-3 text-sm"
                  >
                    <span>
                      <strong>{subject.name}</strong>
                      <span className="ml-2 text-xs text-muted-foreground">{subject.code}</span>
                    </span>
                    <span className="text-muted-foreground">{subject.subject_group ?? "—"}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState
                title="No subjects"
                description="Add subjects before assigning them to classes."
                compact
              />
            )}
            {can("education.academics.manage") ? (
              <form
                className="grid gap-3 border-t border-border/60 pt-4"
                onSubmit={(event: FormEvent) => {
                  event.preventDefault();
                  subjectMutation.mutate();
                }}
              >
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field
                    label="Subject code"
                    value={subjectCode}
                    onChange={setSubjectCode}
                    required
                    maxLength={24}
                  />
                  <Field
                    label="Subject name"
                    value={subjectName}
                    onChange={setSubjectName}
                    required
                    maxLength={120}
                  />
                  <Field
                    label="Subject group"
                    value={subjectGroup}
                    onChange={setSubjectGroup}
                    maxLength={64}
                  />
                </div>
                <Button
                  type="submit"
                  className="sm:justify-self-start"
                  disabled={!subjectCode.trim() || !subjectName.trim() || busy}
                >
                  Create subject
                </Button>
              </form>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Class subjects</CardTitle>
            <CardDescription>
              Set the subject load in weekly periods for each section.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            {catalogue.class_subjects.length ? (
              <ul className="divide-y divide-border/70">
                {catalogue.class_subjects.map((assignment) => {
                  const classSection = catalogue.class_sections.find(
                    (item) => item.id === assignment.class_section_id,
                  );
                  return (
                    <li
                      key={assignment.id}
                      className="flex items-center justify-between gap-3 py-3 text-sm"
                    >
                      <span>
                        <strong>{classSection?.name ?? "Class"}</strong>
                        <span className="ml-2">{assignment.subject_name}</span>
                        {assignment.teacher_name ? (
                          <span className="ml-2 text-muted-foreground">
                            · {assignment.teacher_name}
                          </span>
                        ) : null}
                      </span>
                      <span className="flex items-center gap-2 text-muted-foreground">
                        {assignment.weekly_periods} / week
                        {can("education.academics.manage") &&
                        can("payroll.view") &&
                        assignment.teacher_employee_id ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={unassignTeacherMutation.isPending}
                            onClick={() => unassignTeacherMutation.mutate(assignment)}
                          >
                            Unassign teacher
                          </Button>
                        ) : null}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyState
                title="No subject assignments"
                description="Assign active subjects to a class section."
                compact
              />
            )}
            {can("education.academics.manage") ? (
              <form
                className="grid gap-3 border-t border-border/60 pt-4"
                onSubmit={(event: FormEvent) => {
                  event.preventDefault();
                  assignmentMutation.mutate();
                }}
              >
                <SelectField
                  label="Subject class"
                  value={classSectionId}
                  onChange={(value) => {
                    setClassSectionId(value);
                    setTeacherEmployeeId("");
                  }}
                  options={catalogue.class_sections
                    .filter((item) => item.status !== "closed")
                    .map((item) => [item.id, `${item.name} (${item.code})`])}
                />
                <SelectField
                  label="Assigned subject"
                  value={subjectId}
                  onChange={(value) => {
                    setSubjectId(value);
                    setTeacherEmployeeId("");
                  }}
                  options={catalogue.subjects
                    .filter((item) => item.status === "active")
                    .map((item) => [item.id, `${item.name} (${item.code})`])}
                />
                {can("payroll.view") ? (
                  <>
                    <SelectField
                      label="Assigned teacher"
                      value={teacherEmployeeId}
                      onChange={setTeacherEmployeeId}
                      options={catalogue.teachers.map((teacher) => [
                        teacher.id,
                        `${teacher.first_name} ${teacher.last_name}${teacher.designation ? ` · ${teacher.designation}` : ""}`,
                      ])}
                    />
                    <p className="text-xs text-muted-foreground">
                      Leave blank to keep the current teacher. Only active payroll employees are
                      listed.
                    </p>
                  </>
                ) : null}
                <Field
                  label="Weekly periods"
                  value={weeklyPeriods}
                  onChange={setWeeklyPeriods}
                  required
                  type="number"
                />
                <Button
                  type="submit"
                  disabled={
                    !classSectionId ||
                    !subjectId ||
                    Number(weeklyPeriods) < 1 ||
                    Number(weeklyPeriods) > 50 ||
                    busy
                  }
                >
                  Save class subject
                </Button>
              </form>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function AcademicYearRow({
  year,
  campuses,
  canManage,
  pending,
  onActivate,
  onClose,
}: {
  year: EducationYear;
  campuses: EducationCampus[];
  canManage: boolean;
  pending: boolean;
  onActivate: () => void;
  onClose?: () => void;
}) {
  const campus = campuses.find((item) => item.id === year.campus_id)?.name ?? "Campus";
  return (
    <tr className="border-b border-border/60">
      <td className="py-3">
        <strong>{year.name}</strong>
        <span className="ml-2 text-xs text-muted-foreground">{year.code}</span>
      </td>
      <td>{campus}</td>
      <td>
        {year.starts_on} – {year.ends_on}
      </td>
      <td className="capitalize">{year.status.replaceAll("_", " ")}</td>
      <td>
        {year.status === "draft" && canManage ? (
          <Button size="sm" variant="outline" disabled={pending} onClick={onActivate}>
            Activate
          </Button>
        ) : null}
        {year.status === "active" && canManage && onClose ? (
          <Button size="sm" variant="outline" disabled={pending} onClick={onClose}>
            Close year
          </Button>
        ) : null}
        {year.status === "closed" || (year.status === "active" && !onClose) || !canManage
          ? "—"
          : null}
      </td>
    </tr>
  );
}

function AdmissionsPanel({
  companyId,
  workspace,
  refresh,
  can,
}: {
  companyId: string;
  workspace: EducationWorkspace;
  refresh: () => unknown;
  can: (permission: Permission) => boolean;
}) {
  const createApplication = useServerFn(createEducationAdmission);
  const decideApplication = useServerFn(decideEducationAdmission);
  const enrolApplication = useServerFn(enrolEducationAdmission);
  const [campusId, setCampusId] = useState(workspace.campuses[0]?.id ?? "");
  const years = workspace.academic_years.filter(
    (year) => year.campus_id === campusId && ["draft", "active"].includes(year.status),
  );
  const [yearId, setYearId] = useState(years[0]?.id ?? "");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [guardianName, setGuardianName] = useState("");
  const [guardianEmail, setGuardianEmail] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const mutation = useMutation({
    mutationFn: () =>
      createApplication({
        data: {
          companyId,
          payload: {
            campus_id: campusId,
            academic_year_id: yearId,
            first_name: firstName,
            last_name: lastName,
            guardian_name: guardianName,
            guardian_email: guardianEmail,
            idempotency_key: idempotencyKey,
          },
        },
      }),
    onSuccess: async () => {
      toast.success("Application recorded");
      setFirstName("");
      setLastName("");
      setGuardianName("");
      setGuardianEmail("");
      setIdempotencyKey(crypto.randomUUID());
      await refresh();
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  const decision = useMutation({
    mutationFn: (vars: { id: string; status: string }) =>
      decideApplication({
        data: { companyId, payload: { admission_id: vars.id, status: vars.status } },
      }),
    onSuccess: async () => {
      toast.success("Application updated");
      await refresh();
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  const enrolment = useMutation({
    mutationFn: (id: string) =>
      enrolApplication({ data: { companyId, payload: { admission_id: id } } }),
    onSuccess: async (result) => {
      toast.success(`Student ${result["student_number"] ?? "record"} enrolled`);
      await refresh();
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  return (
    <div className="grid gap-4">
      {can("education.admissions.manage") ? (
        <Card>
          <CardHeader>
            <CardTitle>Record an application</CardTitle>
            <CardDescription>
              Internal admission intake for an active campus and academic year. Online forms and
              document collection are not part of this batch.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="grid gap-3"
              onSubmit={(event: FormEvent) => {
                event.preventDefault();
                mutation.mutate();
              }}
            >
              <div className="grid gap-3 md:grid-cols-2">
                <SelectField
                  label="Campus"
                  value={campusId}
                  onChange={(value) => {
                    setCampusId(value);
                    setYearId("");
                  }}
                  options={workspace.campuses
                    .filter((campus) => campus.status === "active")
                    .map((campus) => [campus.id, campus.name])}
                />
                <SelectField
                  label="Academic year"
                  value={yearId}
                  onChange={setYearId}
                  options={years.map((year) => [year.id, year.name])}
                />
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <Field
                  label="Applicant first name"
                  value={firstName}
                  onChange={setFirstName}
                  required
                />
                <Field
                  label="Applicant last name"
                  value={lastName}
                  onChange={setLastName}
                  required
                />
                <Field
                  label="Guardian name"
                  value={guardianName}
                  onChange={setGuardianName}
                  required
                />
                <Field
                  label="Guardian email"
                  value={guardianEmail}
                  onChange={setGuardianEmail}
                  required
                  type="email"
                />
              </div>
              <Button
                type="submit"
                disabled={
                  !campusId ||
                  !yearId ||
                  !firstName.trim() ||
                  !lastName.trim() ||
                  !guardianName.trim() ||
                  !guardianEmail.trim() ||
                  mutation.isPending
                }
              >
                {mutation.isPending ? "Saving…" : "Record application"}
              </Button>
            </form>
          </CardContent>
        </Card>
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle>Application queue</CardTitle>
          <CardDescription>
            Applicant and guardian contact information is restricted by education permissions.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {workspace.admissions.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[52rem] text-left text-sm">
                <thead>
                  <tr className="border-b text-xs text-muted-foreground">
                    <th className="pb-2">Application</th>
                    <th className="pb-2">Applicant</th>
                    <th className="pb-2">Guardian</th>
                    <th className="pb-2">Submitted</th>
                    <th className="pb-2">Status</th>
                    <th className="pb-2">Next action</th>
                  </tr>
                </thead>
                <tbody>
                  {workspace.admissions.map((application) => (
                    <AdmissionRow
                      key={application.id}
                      application={application}
                      canManage={
                        can("education.admissions.manage") && can("education.students.manage")
                      }
                      pending={decision.isPending || enrolment.isPending}
                      decide={(status) => decision.mutate({ id: application.id, status })}
                      enrol={() => enrolment.mutate(application.id)}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              title="No applications yet"
              description={
                can("education.admissions.manage")
                  ? "Applications will appear here after intake is recorded."
                  : "No application records are available to this role."
              }
              compact
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function AdmissionRow({
  application,
  canManage,
  pending,
  decide,
  enrol,
}: {
  application: EducationAdmission;
  canManage: boolean;
  pending: boolean;
  decide: (status: string) => void;
  enrol: () => void;
}) {
  let action = <span className="text-xs text-muted-foreground">—</span>;
  if (canManage && ["submitted", "under_review", "waitlisted"].includes(application.status))
    action = (
      <div className="flex gap-1">
        <Button
          size="sm"
          variant="outline"
          disabled={pending}
          onClick={() => decide(application.status === "submitted" ? "under_review" : "offered")}
        >
          {application.status === "submitted" ? "Review" : "Offer"}
        </Button>
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => decide("waitlisted")}>
          Waitlist
        </Button>
      </div>
    );
  else if (canManage && application.status === "offered")
    action = (
      <Button size="sm" variant="outline" disabled={pending} onClick={() => decide("accepted")}>
        Accept offer
      </Button>
    );
  else if (canManage && application.status === "accepted")
    action = (
      <Button size="sm" disabled={pending} onClick={enrol}>
        Enrol student
      </Button>
    );
  return (
    <tr className="border-b border-border/60">
      <td className="py-3 font-mono text-xs">{application.application_number}</td>
      <td>
        {application.applicant_first_name} {application.applicant_last_name}
      </td>
      <td>
        {application.guardian_name}
        <span className="block text-xs text-muted-foreground">{application.guardian_email}</span>
      </td>
      <td>{application.submitted_on}</td>
      <td className="capitalize">{application.status.replaceAll("_", " ")}</td>
      <td>{action}</td>
    </tr>
  );
}

function EducationAttendancePanel({
  companyId,
  can,
}: {
  companyId: string;
  can: (permission: Permission) => boolean;
}) {
  const queryClient = useQueryClient();
  const fetchCatalogue = useServerFn(getEducationAcademicCatalogue);
  const fetchRegister = useServerFn(getEducationAttendanceRegister);
  const saveAttendance = useServerFn(saveEducationDailyAttendance);
  const [classSectionId, setClassSectionId] = useState("");
  const [attendanceDate, setAttendanceDate] = useState(localDateToday());
  const [draft, setDraft] = useState<Record<string, string>>({});
  const catalogueQuery = useQuery({
    queryKey: ["education-academic-catalogue", companyId],
    queryFn: () => fetchCatalogue({ data: { companyId } }),
    retry: false,
  });
  const catalogue = catalogueQuery.data as EducationAcademicCatalogue | undefined;
  const registerQuery = useQuery({
    queryKey: ["education-attendance-register", companyId, classSectionId, attendanceDate],
    queryFn: () => fetchRegister({ data: { companyId, classSectionId, attendanceDate } }),
    enabled: Boolean(classSectionId && attendanceDate),
    retry: false,
  });
  const register = registerQuery.data as EducationAttendanceRegister | undefined;
  useEffect(() => {
    setDraft(
      Object.fromEntries(
        (register?.roster ?? []).map((row) => [row.enrolment_id, row.status ?? ""]),
      ),
    );
  }, [register]);
  const mutation = useMutation({
    mutationFn: () =>
      saveAttendance({
        data: {
          companyId,
          payload: {
            class_section_id: classSectionId,
            attendance_date: attendanceDate,
            entries: (register?.roster ?? []).map((row) => ({
              enrolment_id: row.enrolment_id,
              status: draft[row.enrolment_id],
            })),
          },
        },
      }),
    onSuccess: async (result) => {
      toast.success(
        result["status"] === "unchanged" ? "Attendance is already up to date" : "Attendance saved",
      );
      await queryClient.invalidateQueries({
        queryKey: ["education-attendance-register", companyId, classSectionId, attendanceDate],
      });
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  const classes = (catalogue?.class_sections ?? []).filter(
    (item) => item.status === "active" || item.id === classSectionId,
  );
  const complete = Boolean(
    register?.roster.length &&
    register.roster.every((row) =>
      ["present", "absent", "late", "excused"].includes(draft[row.enrolment_id] ?? ""),
    ),
  );
  const counts = (status: string) =>
    register?.roster.filter((row) => (draft[row.enrolment_id] ?? row.status) === status).length ??
    0;
  const canManage = can("education.attendance.manage");
  const staffWorkflowAccess = educationStaffWorkflowAccess(can);
  return (
    <div className="grid gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Daily student attendance</CardTitle>
          <CardDescription>
            Submit one complete class register per date. Correcting a register is audited and
            preserves the original submission history.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="Class section"
            value={classSectionId}
            onChange={setClassSectionId}
            options={classes.map((item) => [`${item.id}`, `${item.name} (${item.code})`] as const)}
          />
          <Field
            label="Attendance date"
            value={attendanceDate}
            onChange={setAttendanceDate}
            type="date"
            required
          />
          {staffWorkflowAccess.attendance || staffWorkflowAccess.leave ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm sm:col-span-2">
              <span className="text-muted-foreground">
                Staff workflows use the existing HR records:
              </span>
              {staffWorkflowAccess.attendance ? (
                <Link
                  to="/hr/$section"
                  params={{ section: "attendance" }}
                  className="font-medium text-primary underline-offset-4 hover:underline"
                >
                  Staff attendance
                </Link>
              ) : null}
              {staffWorkflowAccess.leave ? (
                <Link
                  to="/hr/$section"
                  params={{ section: "leave" }}
                  className="font-medium text-primary underline-offset-4 hover:underline"
                >
                  Leave requests
                </Link>
              ) : null}
            </div>
          ) : null}
        </CardContent>
      </Card>
      {catalogueQuery.isError ? (
        <QueryErrorState
          queries={[catalogueQuery]}
          title="Class sections are unavailable"
          description={friendlyAuthError(catalogueQuery.error)}
        />
      ) : null}
      {!classSectionId ? (
        <EmptyState
          title="Choose a class section"
          description="Select an active class to load its attendance roster."
        />
      ) : !attendanceDate ? (
        <EmptyState
          title="Choose an attendance date"
          description="Select a date to load the class register."
        />
      ) : registerQuery.isPending ? (
        <LoadingState rows={4} />
      ) : registerQuery.isError ? (
        <QueryErrorState
          queries={[registerQuery]}
          title="Attendance register is unavailable"
          description={friendlyAuthError(registerQuery.error)}
        />
      ) : register ? (
        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-4">
            <div>
              <CardTitle>{register.class_name} attendance</CardTitle>
              <CardDescription>
                {register.class_code} · {register.attendance_date}
                {register.submitted_at
                  ? ` · Last saved ${new Date(register.submitted_at).toLocaleString()}`
                  : " · Not submitted"}
              </CardDescription>
            </div>
            {canManage ? (
              <Button
                type="button"
                disabled={!register.can_submit || !complete || mutation.isPending}
                onClick={() => mutation.mutate()}
              >
                {register.session_id ? "Save corrections" : "Submit attendance"}
              </Button>
            ) : null}
          </CardHeader>
          <CardContent className="grid gap-4">
            {!register.can_submit ? (
              <p className="text-sm text-muted-foreground">
                Attendance can be submitted for dates in an active academic year, up to today in the
                organisation timezone.
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2 text-sm" aria-label="Attendance summary">
              {(["present", "absent", "late", "excused"] as const).map((status) => (
                <span key={status} className="rounded-full bg-muted px-3 py-1 capitalize">
                  {status}: {counts(status)}
                </span>
              ))}
            </div>
            {register.roster.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[36rem] text-left text-sm">
                  <thead>
                    <tr className="border-b text-xs text-muted-foreground">
                      <th className="pb-2">Student number</th>
                      <th className="pb-2">Student</th>
                      <th className="pb-2">Attendance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {register.roster.map((student) => (
                      <tr key={student.enrolment_id} className="border-b border-border/60">
                        <td className="py-3 font-mono text-xs">{student.student_number}</td>
                        <td>
                          {student.first_name} {student.last_name}
                        </td>
                        <td className="min-w-48 py-2">
                          {canManage ? (
                            <select
                              aria-label={`Attendance for ${student.first_name} ${student.last_name}`}
                              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                              value={draft[student.enrolment_id] ?? ""}
                              disabled={!register.can_submit || mutation.isPending}
                              onChange={(event) =>
                                setDraft((current) => ({
                                  ...current,
                                  [student.enrolment_id]: event.target.value,
                                }))
                              }
                            >
                              <option value="">Choose status</option>
                              <option value="present">Present</option>
                              <option value="absent">Absent</option>
                              <option value="late">Late</option>
                              <option value="excused">Excused</option>
                            </select>
                          ) : (
                            <span className="capitalize">{student.status ?? "Not marked"}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState
                title="No active students in this class"
                description="Class attendance appears after students have active section placements."
                compact
              />
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

function EducationFeesPanel({
  companyId,
  workspace,
  can,
}: {
  companyId: string;
  workspace: EducationWorkspace;
  can: (permission: Permission) => boolean;
}) {
  const queryClient = useQueryClient();
  const fetchFees = useServerFn(getEducationFeeWorkspace);
  const fetchScholarships = useServerFn(getEducationScholarshipWorkspace);
  const fetchOptions = useServerFn(getEducationFeeOptions);
  const fetchCatalogue = useServerFn(getEducationAcademicCatalogue);
  const saveItem = useServerFn(saveEducationFeeItem);
  const savePlan = useServerFn(saveEducationFeePlan);
  const saveInstallment = useServerFn(saveEducationFeeInstallment);
  const activatePlan = useServerFn(activateEducationFeePlan);
  const saveBilling = useServerFn(saveEducationStudentBillingContact);
  const generateInvoice = useServerFn(generateEducationFeeInvoice);
  const requestScholarship = useServerFn(requestEducationScholarshipAward);
  const setScholarshipStatus = useServerFn(setEducationScholarshipStatus);
  const recordReceipt = useServerFn(recordSalesReceipt);
  const fetchSalesConfig = useServerFn(getSalesDocumentConfig);
  const fetchDepositAccounts = useServerFn(listDepositAccounts);
  const [itemCode, setItemCode] = useState("");
  const [itemName, setItemName] = useState("");
  const [itemAccountId, setItemAccountId] = useState("");
  const [itemTaxCodeId, setItemTaxCodeId] = useState("");
  const [planCode, setPlanCode] = useState("");
  const [planName, setPlanName] = useState("");
  const [planYearId, setPlanYearId] = useState("");
  const [planCampusId, setPlanCampusId] = useState("");
  const [planClassId, setPlanClassId] = useState("");
  const [installmentPlanId, setInstallmentPlanId] = useState("");
  const [installmentNumber, setInstallmentNumber] = useState("1");
  const [installmentName, setInstallmentName] = useState("");
  const [installmentDueDate, setInstallmentDueDate] = useState("");
  const [installmentLines, setInstallmentLines] = useState([
    { feeItemId: "", description: "", amountMinor: "" },
  ]);
  const [billingSelections, setBillingSelections] = useState<Record<string, string>>({});
  const [scholarshipStudentId, setScholarshipStudentId] = useState("");
  const [scholarshipYearId, setScholarshipYearId] = useState("");
  const [scholarshipName, setScholarshipName] = useState("");
  const [scholarshipPercent, setScholarshipPercent] = useState("");
  const [scholarshipCap, setScholarshipCap] = useState("");
  const [scholarshipReason, setScholarshipReason] = useState("");
  const [paymentDraft, setPaymentDraft] = useState<{
    idempotencyKey: string;
    invoiceId: string;
    invoiceNumber: string | null;
    contactId: string;
    studentName: string;
    currencyCode: string;
    outstandingMinor: number;
    receiptDate: string;
    amount: string;
    bankAccountId: string;
    reference: string;
  } | null>(null);
  const feesQuery = useQuery({
    queryKey: ["education-fees", companyId],
    queryFn: () => fetchFees({ data: { companyId } }),
    retry: false,
  });
  const scholarshipQuery = useQuery({
    queryKey: ["education-scholarships", companyId],
    queryFn: () => fetchScholarships({ data: { companyId } }),
    retry: false,
  });
  const canManage = can("education.fees.manage");
  const optionsQuery = useQuery({
    queryKey: ["education-fee-options", companyId],
    queryFn: () => fetchOptions({ data: { companyId } }),
    enabled: canManage,
    retry: false,
  });
  const fees = feesQuery.data as EducationFeeWorkspace | undefined;
  const scholarships = scholarshipQuery.data as EducationScholarshipWorkspace | undefined;
  const options = optionsQuery.data as EducationFeeOptions | undefined;
  const canCollect = can("sales.payment");
  const receiptSetupQuery = useQuery({
    queryKey: ["education-receipt-setup", companyId],
    queryFn: async () => {
      const [config, deposits] = await Promise.all([
        fetchSalesConfig({ data: { companyId } }),
        fetchDepositAccounts({ data: { companyId } }),
      ]);
      return { config, deposits };
    },
    enabled: canCollect,
    retry: false,
  });
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["education-fees", companyId] });
  };
  const actionMutation = useMutation({
    mutationFn: async (action: {
      kind: "item" | "plan" | "installment" | "activate" | "billing" | "invoice";
      data: Record<string, unknown>;
    }) => {
      if (action.kind === "item") return saveItem({ data: { companyId, payload: action.data } });
      if (action.kind === "plan") return savePlan({ data: { companyId, payload: action.data } });
      if (action.kind === "installment")
        return saveInstallment({ data: { companyId, payload: action.data } });
      if (action.kind === "activate")
        return activatePlan({ data: { companyId, planId: String(action.data["planId"]) } });
      if (action.kind === "billing")
        return saveBilling({ data: { companyId, payload: action.data } });
      return generateInvoice({
        data: {
          companyId,
          enrolmentId: String(action.data["enrolmentId"]),
          installmentId: String(action.data["installmentId"]),
        },
      });
    },
    onSuccess: async (result, action) => {
      await refresh();
      if (action.kind === "invoice") {
        toast.success(
          "replayed" in result && result.replayed
            ? "This fee installment already has an invoice"
            : "Sales invoice draft created",
        );
      } else {
        toast.success(action.kind === "activate" ? "Fee plan activated" : "Education fees saved");
      }
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  const receiptMutation = useMutation({
    mutationFn: async () => {
      if (!paymentDraft) throw new Error("Choose an outstanding invoice first.");
      if (!paymentDraft.contactId)
        throw new Error("Assign a billing customer before recording payment.");
      if (!paymentDraft.bankAccountId)
        throw new Error("Choose the bank or cash account that received the payment.");
      const amountMinorValue = parseAmountToMinor(paymentDraft.amount, paymentDraft.currencyCode);
      if (amountMinorValue <= 0n) throw new Error("Enter a payment amount greater than zero.");
      if (amountMinorValue > BigInt(paymentDraft.outstandingMinor))
        throw new Error("Payment exceeds the invoice outstanding balance.");
      if (amountMinorValue > BigInt(Number.MAX_SAFE_INTEGER))
        throw new Error("Payment amount is too large.");
      const amountMinor = Number(amountMinorValue);
      return recordReceipt({
        data: {
          idempotencyKey: paymentDraft.idempotencyKey,
          companyId,
          contactId: paymentDraft.contactId,
          receiptDate: paymentDraft.receiptDate,
          amountMinor,
          bankAccountId: paymentDraft.bankAccountId,
          currencyCode: paymentDraft.currencyCode,
          fxRateToBase: 1,
          reference: paymentDraft.reference,
          memo: `Education fee · ${paymentDraft.studentName} · ${paymentDraft.invoiceNumber ?? "Invoice"}`,
          allocations: [{ invoiceId: paymentDraft.invoiceId, amountMinor }],
        },
      });
    },
    onSuccess: async (receipt) => {
      if (paymentDraft)
        clearEducationReceiptIdempotencyKey(
          companyId,
          paymentDraft.invoiceId,
          paymentDraft.idempotencyKey,
        );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["education-fees", companyId] }),
        queryClient.invalidateQueries({ queryKey: ["sales-receipts", companyId] }),
        queryClient.invalidateQueries({ queryKey: ["sales-invoices", companyId] }),
        queryClient.invalidateQueries({ queryKey: ["sales-invoice", companyId] }),
        queryClient.invalidateQueries({ queryKey: ["open-invoices", companyId] }),
      ]);
      setPaymentDraft(null);
      toast.success(`Payment recorded and allocated in Sales. Receipt ${receipt.id}.`);
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  const scholarshipMutation = useMutation({
    mutationFn: async (action: { awardId?: string; status?: string }) => {
      if (action.awardId && action.status) {
        return setScholarshipStatus({
          data: { companyId, awardId: action.awardId, status: action.status },
        });
      }
      const percent = Number(scholarshipPercent);
      if (!Number.isFinite(percent) || percent <= 0 || percent > 100)
        throw new Error("Enter a discount from 0.01% to 100%.");
      const capMinor = scholarshipCap.trim()
        ? Number(parseAmountToMinor(scholarshipCap, options?.base_currency ?? "USD"))
        : null;
      if (capMinor !== null && (!Number.isSafeInteger(capMinor) || capMinor <= 0))
        throw new Error("Enter an annual cap greater than zero.");
      return requestScholarship({
        data: {
          companyId,
          payload: {
            student_id: scholarshipStudentId,
            academic_year_id: scholarshipYearId,
            name: scholarshipName,
            discount_bps: Math.round(percent * 100),
            annual_cap_minor: capMinor,
            reason: scholarshipReason,
          },
        },
      });
    },
    onSuccess: async (_result, action) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["education-scholarships", companyId] }),
        queryClient.invalidateQueries({ queryKey: ["education-fees", companyId] }),
      ]);
      toast.success(
        action.awardId ? "Scholarship status updated" : "Scholarship submitted for review",
      );
      if (!action.awardId) {
        setScholarshipName("");
        setScholarshipPercent("");
        setScholarshipCap("");
        setScholarshipReason("");
      }
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  const academicOptions = workspace.academic_years
    .filter((year) => year.status !== "closed")
    .map((year) => [year.id, `${year.name} (${year.code})`] as const);
  const campusOptions = workspace.campuses
    .filter((campus) => campus.status === "active")
    .map((campus) => [campus.id, `${campus.name} (${campus.code})`] as const);
  const classesQuery = useQuery({
    queryKey: ["education-academic-catalogue", companyId],
    queryFn: () => fetchCatalogue({ data: { companyId } }),
    retry: false,
  });
  const classSections = classesQuery.data?.class_sections ?? [];
  const classOptions = [
    ["", "All class sections"] as const,
    ...classSections
      .filter(
        (section) =>
          section.status === "active" &&
          (!planYearId || section.academic_year_id === planYearId) &&
          (!planCampusId || section.campus_id === planCampusId),
      )
      .map((section) => [section.id, `${section.name} (${section.code})`] as const),
  ];

  const submitItem = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    actionMutation.mutate({
      kind: "item",
      data: {
        code: itemCode,
        name: itemName,
        revenue_account_id: itemAccountId,
        tax_code_id: itemTaxCodeId || null,
      },
    });
  };
  const submitPlan = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    actionMutation.mutate({
      kind: "plan",
      data: {
        code: planCode,
        name: planName,
        academic_year_id: planYearId,
        campus_id: planCampusId,
        class_section_id: planClassId || null,
        currency_code: options?.base_currency ?? workspace.settings?.base_currency ?? "USD",
      },
    });
  };
  const submitInstallment = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    let lines: { fee_item_id: string; description: string; amount_minor: string }[];
    try {
      lines = installmentLines.map((line) => ({
        fee_item_id: line.feeItemId,
        description: line.description,
        amount_minor: parseAmountToMinor(
          line.amountMinor,
          options?.base_currency ?? workspace.settings?.base_currency ?? "USD",
        ).toString(),
      }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Enter a valid fee amount.");
      return;
    }
    actionMutation.mutate({
      kind: "installment",
      data: {
        fee_plan_id: installmentPlanId,
        installment_number: Number(installmentNumber),
        name: installmentName,
        due_date: installmentDueDate,
        lines,
      },
    });
  };
  const submitScholarship = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (
      !scholarshipStudentId ||
      !scholarshipYearId ||
      !scholarshipName.trim() ||
      !scholarshipReason.trim()
    ) {
      toast.error("Complete the student, year, scholarship name and reason.");
      return;
    }
    scholarshipMutation.mutate({});
  };
  const eligibleInstallments = (student: EducationFeeWorkspace["billing_students"][number]) =>
    (fees?.plans ?? [])
      .filter(
        (plan) =>
          plan.status === "active" &&
          plan.academic_year_id === student.academic_year_id &&
          plan.campus_id === student.campus_id &&
          (!plan.class_section_id || plan.class_section_id === student.class_section_id),
      )
      .flatMap((plan) => plan.installments.map((installment) => ({ plan, installment })));

  if (feesQuery.isPending) return <LoadingState rows={5} />;
  if (feesQuery.isError)
    return (
      <QueryErrorState
        queries={[feesQuery]}
        title="Fee workspace is unavailable"
        description={friendlyAuthError(feesQuery.error)}
      />
    );

  const issuedInvoices =
    fees?.plans.flatMap((plan) =>
      plan.installments.flatMap((installment) => installment.invoices),
    ) ?? [];
  const outstandingMinor = issuedInvoices
    .filter((invoice) => invoice.invoice_status !== "void")
    .reduce(
      (sum, invoice) =>
        sum + invoice.total_minor - invoice.amount_paid_minor - invoice.amount_credited_minor,
      0,
    );
  const currency = options?.base_currency ?? workspace.settings?.base_currency ?? "USD";

  return (
    <div className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-sm text-muted-foreground">Active fee plans</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">
              {fees?.plans.filter((plan) => plan.status === "active").length ?? 0}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-sm text-muted-foreground">Sales invoices linked</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{issuedInvoices.length}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-sm text-muted-foreground">Outstanding on linked invoices</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">
              {formatMinorAmount(BigInt(outstandingMinor), currency)}
            </p>
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Student billing and Sales invoices</CardTitle>
          <CardDescription>
            Fee plans create standard StreakBooks Sales invoice drafts. Sales authorisation posts to
            the general ledger; customer receipts and allocations stay in Sales and Banking.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          {fees?.billing_students.length ? (
            fees.billing_students.map((student) => {
              const installments = eligibleInstallments(student);
              const selectedContact =
                billingSelections[student.student_id] ?? student.billing_contact_id ?? "";
              return (
                <div
                  key={student.enrolment_id}
                  className="grid gap-3 rounded-lg border border-border/70 p-3 md:grid-cols-[minmax(12rem,1fr)_minmax(14rem,1fr)_minmax(18rem,2fr)] md:items-start"
                >
                  <div>
                    <p className="font-medium">{student.student_name}</p>
                    <p className="text-xs text-muted-foreground">
                      {student.student_number} · {student.class_name ?? "No class placement"}
                    </p>
                    {can("sales.view") && student.billing_contact_id ? (
                      <Link
                        className="mt-1 inline-block text-xs text-primary underline-offset-4 hover:underline"
                        to="/sales/statements"
                        search={{ contactId: student.billing_contact_id }}
                      >
                        View customer statement
                      </Link>
                    ) : null}
                  </div>
                  <div className="grid gap-1.5">
                    {canManage ? (
                      <>
                        <Label htmlFor={`billing-contact-${student.student_id}`}>
                          Accounts receivable customer
                        </Label>
                        <LookupSelect
                          id={`billing-contact-${student.student_id}`}
                          ariaLabel="Accounts receivable customer"
                          className="w-full"
                          value={selectedContact}
                          placeholder="Choose a customer"
                          allowClear
                          disabled={optionsQuery.isPending || actionMutation.isPending}
                          onChange={(contactId) =>
                            setBillingSelections((current) => ({
                              ...current,
                              [student.student_id]: contactId,
                            }))
                          }
                          options={(options?.customers ?? []).map((contact) => ({
                            id: contact.id,
                            label: contact.name,
                            description: contact.email,
                          }))}
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="w-fit"
                          disabled={!selectedContact || actionMutation.isPending}
                          onClick={() =>
                            actionMutation.mutate({
                              kind: "billing",
                              data: {
                                student_id: student.student_id,
                                billing_contact_id: selectedContact,
                              },
                            })
                          }
                        >
                          Save billing customer
                        </Button>
                      </>
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        {student.billing_contact_name ?? "Billing customer not assigned"}
                      </p>
                    )}
                  </div>
                  <div className="grid gap-2">
                    {installments.length ? (
                      installments.map(({ plan, installment }) => {
                        const existing = installment.invoices.find(
                          (invoice) => invoice.enrolment_id === student.enrolment_id,
                        );
                        const billingStudent = fees?.billing_students.find(
                          (candidate) => candidate.enrolment_id === student.enrolment_id,
                        );
                        const invoiceOutstanding = existing
                          ? existing.total_minor -
                            existing.amount_paid_minor -
                            existing.amount_credited_minor
                          : 0;
                        return (
                          <div
                            key={`${installment.id}-${student.enrolment_id}`}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/45 px-3 py-2"
                          >
                            <span className="text-sm">
                              {plan.name} · {installment.name} · due {installment.due_date}
                            </span>
                            {existing ? (
                              <span className="flex flex-wrap items-center gap-2 text-sm">
                                <span className="rounded-full bg-background px-2 py-1 capitalize">
                                  {existing.invoice_status.replaceAll("_", " ")}
                                </span>
                                {can("sales.view") ? (
                                  <Link
                                    className="text-primary underline-offset-4 hover:underline"
                                    to="/sales/invoices/$invoiceId"
                                    params={{ invoiceId: existing.sales_invoice_id }}
                                  >
                                    {existing.invoice_number ?? "Open invoice"}
                                  </Link>
                                ) : null}
                                {canCollect &&
                                ["authorised", "partly_paid"].includes(existing.invoice_status) &&
                                invoiceOutstanding > 0 ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={
                                      !billingStudent?.billing_contact_id ||
                                      receiptSetupQuery.isPending
                                    }
                                    onClick={() =>
                                      setPaymentDraft({
                                        idempotencyKey: getEducationReceiptIdempotencyKey(
                                          companyId,
                                          existing.sales_invoice_id,
                                        ),
                                        invoiceId: existing.sales_invoice_id,
                                        invoiceNumber: existing.invoice_number,
                                        contactId: billingStudent?.billing_contact_id ?? "",
                                        studentName: student.student_name,
                                        currencyCode: existing.currency_code,
                                        outstandingMinor: invoiceOutstanding,
                                        receiptDate:
                                          receiptSetupQuery.data?.config.today ?? localDateToday(),
                                        amount: minorToDecimalString(
                                          BigInt(invoiceOutstanding),
                                          existing.currency_code,
                                        ),
                                        bankAccountId:
                                          receiptSetupQuery.data?.deposits.length === 1
                                            ? receiptSetupQuery.data.deposits[0]!.id
                                            : "",
                                        reference: "",
                                      })
                                    }
                                  >
                                    Record payment
                                  </Button>
                                ) : null}
                              </span>
                            ) : (
                              <Button
                                type="button"
                                size="sm"
                                disabled={
                                  !canManage ||
                                  !can("sales.draft") ||
                                  !student.billing_contact_id ||
                                  actionMutation.isPending
                                }
                                onClick={() =>
                                  actionMutation.mutate({
                                    kind: "invoice",
                                    data: {
                                      enrolmentId: student.enrolment_id,
                                      installmentId: installment.id,
                                    },
                                  })
                                }
                              >
                                Create invoice draft
                              </Button>
                            )}
                          </div>
                        );
                      })
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        No active fee plan applies to this placement.
                      </p>
                    )}
                  </div>
                </div>
              );
            })
          ) : (
            <EmptyState
              title="No active student enrolments"
              description="Fee billing appears after a student has an active enrolment."
              compact
            />
          )}
          {!can("sales.draft") ? (
            <p className="text-sm text-muted-foreground">
              Creating invoice drafts also requires Sales draft permission. Authorisation and
              payment use the existing Sales, accounting and Banking permissions.
            </p>
          ) : null}
        </CardContent>
      </Card>
      {paymentDraft && canCollect ? (
        <Card>
          <CardHeader>
            <CardTitle>Record fee payment</CardTitle>
            <CardDescription>
              Creates a Sales customer receipt, posts through the authorised bank/AR journal
              workflow, and allocates it to {paymentDraft.studentName}’s invoice{" "}
              {paymentDraft.invoiceNumber ?? ""}.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {receiptSetupQuery.isError ? (
              <QueryErrorState
                queries={[receiptSetupQuery]}
                title="Sales receipt options are unavailable"
                description={friendlyAuthError(receiptSetupQuery.error)}
              />
            ) : receiptSetupQuery.isPending ? (
              <LoadingState rows={2} />
            ) : receiptSetupQuery.data.deposits.length === 0 ? (
              <EmptyState
                title="No bank or cash account is available"
                description="Add an active deposit account in Banking or the chart of accounts before collecting fees."
                compact
              />
            ) : (
              <form
                className="grid gap-3 md:grid-cols-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  receiptMutation.mutate();
                }}
              >
                <div className="grid gap-1.5">
                  <Label htmlFor="education-receipt-date">Receipt date</Label>
                  <Input
                    id="education-receipt-date"
                    type="date"
                    value={paymentDraft.receiptDate}
                    onChange={(event) =>
                      setPaymentDraft({ ...paymentDraft, receiptDate: event.target.value })
                    }
                    required
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="education-deposit-account">Deposit to</Label>
                  <LookupSelect
                    id="education-deposit-account"
                    ariaLabel="Deposit to"
                    className="w-full"
                    value={paymentDraft.bankAccountId}
                    placeholder="Choose bank or cash account"
                    required
                    allowClear={false}
                    onChange={(bankAccountId) =>
                      setPaymentDraft({ ...paymentDraft, bankAccountId })
                    }
                    options={receiptSetupQuery.data.deposits.map((account) => ({
                      id: account.id,
                      label: `${account.code} · ${account.name}`,
                      code: account.code,
                      name: account.name,
                    }))}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="education-payment-amount">
                    Amount received ({paymentDraft.currencyCode})
                  </Label>
                  <Input
                    id="education-payment-amount"
                    inputMode="decimal"
                    value={paymentDraft.amount}
                    onChange={(event) =>
                      setPaymentDraft({ ...paymentDraft, amount: event.target.value })
                    }
                    required
                  />
                  <p className="text-xs text-muted-foreground">
                    Outstanding:{" "}
                    {formatMinorAmount(
                      BigInt(paymentDraft.outstandingMinor),
                      paymentDraft.currencyCode,
                    )}
                    . Partial payments are supported.
                  </p>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="education-payment-reference">Payment reference</Label>
                  <Input
                    id="education-payment-reference"
                    value={paymentDraft.reference}
                    onChange={(event) =>
                      setPaymentDraft({ ...paymentDraft, reference: event.target.value })
                    }
                    maxLength={80}
                  />
                </div>
                <div className="flex flex-wrap gap-2 md:col-span-2">
                  <Button
                    type="submit"
                    disabled={
                      receiptMutation.isPending ||
                      !paymentDraft.contactId ||
                      !paymentDraft.bankAccountId
                    }
                  >
                    {receiptMutation.isPending ? "Recording…" : "Record and allocate payment"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={receiptMutation.isPending}
                    onClick={() => setPaymentDraft(null)}
                  >
                    Cancel
                  </Button>
                </div>
              </form>
            )}
          </CardContent>
        </Card>
      ) : null}
      {canManage ? (
        <div className="grid gap-4 xl:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Fee items and ledger mapping</CardTitle>
              <CardDescription>
                Each fee item is mapped to an active income account and optional sales tax code. The
                posting engine uses the normal invoice authorisation flow.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4">
              <form className="grid gap-3 sm:grid-cols-2" onSubmit={submitItem}>
                <Field
                  label="Item code"
                  value={itemCode}
                  onChange={setItemCode}
                  required
                  maxLength={24}
                />
                <Field
                  label="Fee item name"
                  value={itemName}
                  onChange={setItemName}
                  required
                  maxLength={120}
                />
                <SelectField
                  label="Revenue account"
                  value={itemAccountId}
                  onChange={setItemAccountId}
                  options={(options?.accounts ?? []).map((account) => [
                    account.id,
                    `${account.code} · ${account.name}`,
                  ])}
                />
                <SelectField
                  label="Sales tax code (optional)"
                  value={itemTaxCodeId}
                  onChange={setItemTaxCodeId}
                  options={[
                    ["", "No tax code"],
                    ...(options?.tax_codes ?? []).map(
                      (tax) => [tax.id, `${tax.code} · ${tax.name}`] as const,
                    ),
                  ]}
                />
                <div className="sm:col-span-2">
                  <Button type="submit" disabled={actionMutation.isPending || !itemAccountId}>
                    Add fee item
                  </Button>
                </div>
              </form>
              {fees?.items.length ? (
                <ul className="grid gap-2 text-sm">
                  {fees.items.map((item) => (
                    <li
                      key={item.id}
                      className="flex flex-wrap justify-between gap-2 border-t pt-2"
                    >
                      <span>
                        {item.code} · {item.name}
                      </span>
                      <span className="text-muted-foreground">
                        {item.revenue_account_code} · {item.tax_code ?? "No tax"} · {item.status}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState
                  title="No fee items configured"
                  description="Add tuition, registration or other fee items."
                  compact
                />
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Academic fee plans</CardTitle>
              <CardDescription>
                Plans can target a campus and academic year, with an optional class section and any
                number of dated installments. Plan currency follows the organisation base currency.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-5">
              <form className="grid gap-3 sm:grid-cols-2" onSubmit={submitPlan}>
                <Field
                  label="Plan code"
                  value={planCode}
                  onChange={setPlanCode}
                  required
                  maxLength={24}
                />
                <Field
                  label="Plan name"
                  value={planName}
                  onChange={setPlanName}
                  required
                  maxLength={160}
                />
                <SelectField
                  label="Academic year"
                  value={planYearId}
                  onChange={setPlanYearId}
                  options={academicOptions}
                />
                <SelectField
                  label="Campus"
                  value={planCampusId}
                  onChange={setPlanCampusId}
                  options={campusOptions}
                />
                <SelectField
                  label="Class section (optional)"
                  value={planClassId}
                  onChange={setPlanClassId}
                  options={classOptions}
                />
                <div className="self-end">
                  <Button type="submit" disabled={actionMutation.isPending}>
                    Create draft plan
                  </Button>
                </div>
              </form>
              <form className="grid gap-3 border-t pt-4" onSubmit={submitInstallment}>
                <h3 className="font-medium">Add an installment</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <SelectField
                    label="Draft fee plan"
                    value={installmentPlanId}
                    onChange={setInstallmentPlanId}
                    options={(fees?.plans ?? [])
                      .filter((plan) => plan.status === "draft")
                      .map((plan) => [plan.id, `${plan.name} (${plan.code})`] as const)}
                  />
                  <Field
                    label="Installment number"
                    type="number"
                    value={installmentNumber}
                    onChange={setInstallmentNumber}
                    required
                  />
                  <Field
                    label="Installment name"
                    value={installmentName}
                    onChange={setInstallmentName}
                    required
                    maxLength={120}
                  />
                  <Field
                    label="Due date"
                    type="date"
                    value={installmentDueDate}
                    onChange={setInstallmentDueDate}
                    required
                  />
                </div>
                <div className="grid gap-3">
                  {installmentLines.map((line, index) => (
                    <div key={index} className="grid gap-3 sm:grid-cols-3">
                      <SelectField
                        label={`Fee item ${index + 1}`}
                        value={line.feeItemId}
                        onChange={(value) =>
                          setInstallmentLines((current) =>
                            current.map((entry, lineIndex) =>
                              lineIndex === index ? { ...entry, feeItemId: value } : entry,
                            ),
                          )
                        }
                        options={(fees?.items ?? [])
                          .filter((item) => item.status === "active")
                          .map((item) => [item.id, `${item.code} · ${item.name}`] as const)}
                      />
                      <Field
                        label={`Amount ${index + 1}`}
                        type="number"
                        value={line.amountMinor}
                        onChange={(value) =>
                          setInstallmentLines((current) =>
                            current.map((entry, lineIndex) =>
                              lineIndex === index ? { ...entry, amountMinor: value } : entry,
                            ),
                          )
                        }
                        required
                      />
                      <Field
                        label={`Invoice description ${index + 1}`}
                        value={line.description}
                        onChange={(value) =>
                          setInstallmentLines((current) =>
                            current.map((entry, lineIndex) =>
                              lineIndex === index ? { ...entry, description: value } : entry,
                            ),
                          )
                        }
                        maxLength={240}
                      />
                    </div>
                  ))}
                  <Button
                    type="button"
                    variant="outline"
                    className="w-fit"
                    disabled={installmentLines.length >= 100}
                    onClick={() =>
                      setInstallmentLines((current) => [
                        ...current,
                        { feeItemId: "", description: "", amountMinor: "" },
                      ])
                    }
                  >
                    Add fee line
                  </Button>
                </div>
                <Button
                  type="submit"
                  className="w-fit"
                  disabled={actionMutation.isPending || !installmentPlanId}
                >
                  Save installment
                </Button>
              </form>
              <div className="grid gap-2 border-t pt-4">
                <h3 className="font-medium">Fee plan status</h3>
                {(fees?.plans ?? []).length ? (
                  fees!.plans.map((plan) => (
                    <div
                      key={plan.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/45 px-3 py-2"
                    >
                      <span className="text-sm">
                        {plan.code} · {plan.name} · {plan.status} · {plan.installments.length}{" "}
                        installments
                      </span>
                      {plan.status === "draft" ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={actionMutation.isPending || !plan.installments.length}
                          onClick={() =>
                            actionMutation.mutate({ kind: "activate", data: { planId: plan.id } })
                          }
                        >
                          Activate plan
                        </Button>
                      ) : null}
                    </div>
                  ))
                ) : (
                  <p className="text-sm text-muted-foreground">No fee plans configured.</p>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      ) : null}
      {canManage ? (
        <Card>
          <CardHeader>
            <CardTitle>Scholarships and fee concessions</CardTitle>
            <CardDescription>
              Requests need a second authorised reviewer. Approved discounts are applied to future
              invoice drafts through Sales, with tax recalculated on the reduced taxable amount.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-5">
            <form className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" onSubmit={submitScholarship}>
              <SelectField
                label="Student"
                value={scholarshipStudentId}
                onChange={setScholarshipStudentId}
                options={[
                  ["", "Choose a student"],
                  ...(fees?.billing_students ?? []).map(
                    (student) =>
                      [
                        student.student_id,
                        `${student.student_name} · ${student.student_number}`,
                      ] as const,
                  ),
                ]}
              />
              <SelectField
                label="Academic year"
                value={scholarshipYearId}
                onChange={setScholarshipYearId}
                options={[
                  ["", "Choose an active year"],
                  ...workspace.academic_years
                    .filter((year) => year.status === "active")
                    .map((year) => [year.id, year.name] as const),
                ]}
              />
              <Field
                label="Scholarship or concession"
                value={scholarshipName}
                onChange={setScholarshipName}
                required
                maxLength={120}
              />
              <Field
                label="Discount percent"
                type="number"
                value={scholarshipPercent}
                onChange={setScholarshipPercent}
                required
              />
              <Field
                label={`Annual cap (${options?.base_currency ?? "base currency"}, optional)`}
                type="number"
                value={scholarshipCap}
                onChange={setScholarshipCap}
              />
              <Field
                label="Reason and supporting decision"
                value={scholarshipReason}
                onChange={setScholarshipReason}
                required
                maxLength={1000}
              />
              <div className="sm:col-span-2 xl:col-span-3">
                <Button type="submit" disabled={scholarshipMutation.isPending}>
                  {scholarshipMutation.isPending ? "Submitting…" : "Submit for independent review"}
                </Button>
              </div>
            </form>
            {scholarshipQuery.isError ? (
              <QueryErrorState
                queries={[scholarshipQuery]}
                title="Scholarship records are unavailable"
                description={friendlyAuthError(scholarshipQuery.error)}
              />
            ) : scholarships?.awards.length ? (
              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full min-w-[760px] text-sm">
                  <thead className="bg-muted/45 text-left text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">Student and award</th>
                      <th className="px-3 py-2 font-medium">Discount</th>
                      <th className="px-3 py-2 font-medium">Annual use</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                      <th className="px-3 py-2 font-medium">Review action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {scholarships.awards.map((award) => {
                      const cap = award.annual_cap_minor;
                      const nextStatus =
                        award.status === "pending"
                          ? "approved"
                          : award.status === "approved"
                            ? "suspended"
                            : award.status === "suspended"
                              ? "approved"
                              : null;
                      return (
                        <tr key={award.id} className="border-t align-top">
                          <td className="px-3 py-3">
                            <div className="font-medium">{award.student_name}</div>
                            <div className="text-muted-foreground">
                              {award.student_number} · {award.academic_year} · {award.name}
                            </div>
                            <div className="mt-1 max-w-lg text-xs text-muted-foreground">
                              {award.reason}
                            </div>
                          </td>
                          <td className="px-3 py-3">{(award.discount_bps / 100).toFixed(2)}%</td>
                          <td className="px-3 py-3">
                            {formatMinorAmount(
                              BigInt(award.used_minor),
                              options?.base_currency ?? "USD",
                            )}
                            {cap === null
                              ? " · uncapped"
                              : ` / ${formatMinorAmount(BigInt(cap), options?.base_currency ?? "USD")}`}
                          </td>
                          <td className="px-3 py-3 capitalize">
                            {award.status}
                            {award.reviewed_at ? (
                              <div className="text-xs text-muted-foreground">
                                Independently reviewed
                              </div>
                            ) : null}
                          </td>
                          <td className="px-3 py-3">
                            {nextStatus ? (
                              <div className="flex flex-wrap gap-2">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={scholarshipMutation.isPending}
                                  onClick={() =>
                                    scholarshipMutation.mutate({
                                      awardId: award.id,
                                      status: nextStatus,
                                    })
                                  }
                                >
                                  {nextStatus === "approved"
                                    ? award.status === "suspended"
                                      ? "Reactivate"
                                      : "Approve"
                                    : "Suspend"}
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  disabled={scholarshipMutation.isPending}
                                  onClick={() =>
                                    scholarshipMutation.mutate({
                                      awardId: award.id,
                                      status: "cancelled",
                                    })
                                  }
                                >
                                  {award.status === "pending" ? "Decline" : "Cancel"}
                                </Button>
                              </div>
                            ) : (
                              <span className="text-muted-foreground">No further actions</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState
                title="No scholarship awards yet"
                description="Submit a documented request to start the independent review workflow."
                compact
              />
            )}
          </CardContent>
        </Card>
      ) : null}
      {optionsQuery.isError ? (
        <QueryErrorState
          queries={[optionsQuery]}
          title="Fee configuration options are unavailable"
          description={friendlyAuthError(optionsQuery.error)}
        />
      ) : null}
    </div>
  );
}

function localDateToday() {
  const today = new Date();
  today.setMinutes(today.getMinutes() - today.getTimezoneOffset());
  return today.toISOString().slice(0, 10);
}

function nextWeekdayDate(weekday: number) {
  const [year = 0, month = 1, day = 1] = localDateToday().split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const currentWeekday = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + ((weekday - currentWeekday + 7) % 7));
  return date.toISOString().slice(0, 10);
}

function StudentsPanel({
  companyId,
  workspace,
  refresh,
  can,
}: {
  companyId: string;
  workspace: EducationWorkspace;
  refresh: () => unknown;
  can: (permission: Permission) => boolean;
}) {
  const queryClient = useQueryClient();
  const fetchCatalogue = useServerFn(getEducationAcademicCatalogue);
  const assignClass = useServerFn(assignEducationStudentClass);
  const addGuardian = useServerFn(addEducationStudentGuardian);
  const changeStudentLifecycle = useServerFn(changeEducationStudentLifecycle);
  const fetchStudentLifecycle = useServerFn(getEducationStudentLifecycle);
  const fetchStudentProfile = useServerFn(getEducationStudentProfile);
  const exportTranscript = useServerFn(exportEducationStudentTranscript);
  const fetchStudentScholarshipHistory = useServerFn(getEducationStudentScholarshipHistory);
  const [guardianStudentId, setGuardianStudentId] = useState("");
  const [guardianName, setGuardianName] = useState("");
  const [guardianEmail, setGuardianEmail] = useState("");
  const [guardianPhone, setGuardianPhone] = useState("");
  const [guardianRelationship, setGuardianRelationship] = useState("guardian");
  const [lifecycleStudentId, setLifecycleStudentId] = useState("");
  const [lifecycleEnrolmentId, setLifecycleEnrolmentId] = useState("");
  const [lifecycleAction, setLifecycleAction] = useState<"transfer" | "withdrawal">("transfer");
  const [destinationYearId, setDestinationYearId] = useState("");
  const [destinationClassId, setDestinationClassId] = useState("");
  const [lifecycleDate, setLifecycleDate] = useState(localDateToday());
  const [lifecycleReason, setLifecycleReason] = useState("");
  const [lifecycleRequestId, setLifecycleRequestId] = useState(() => crypto.randomUUID());
  const [profileStudentId, setProfileStudentId] = useState("");
  const catalogueQuery = useQuery({
    queryKey: ["education-academic-catalogue", companyId],
    queryFn: () => fetchCatalogue({ data: { companyId } }),
    retry: false,
  });
  const catalogue = catalogueQuery.data as EducationAcademicCatalogue | undefined;
  const canPlaceStudents = can("education.students.manage") && can("education.academics.manage");
  const assignment = useMutation({
    mutationFn: (placement: { enrolmentId: string; classSectionId: string }) =>
      assignClass({
        data: {
          companyId,
          payload: {
            enrolment_id: placement.enrolmentId,
            class_section_id: placement.classSectionId || null,
          },
        },
      }),
    onSuccess: async () => {
      toast.success("Student class placement saved");
      await Promise.all([
        refresh(),
        queryClient.invalidateQueries({ queryKey: ["education-academic-catalogue", companyId] }),
      ]);
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  const guardianMutation = useMutation({
    mutationFn: () =>
      addGuardian({
        data: {
          companyId,
          payload: {
            student_id: guardianStudentId,
            full_name: guardianName,
            email: guardianEmail,
            phone: guardianPhone,
            relationship: guardianRelationship,
          },
        },
      }),
    onSuccess: async (result) => {
      toast.success(
        result["status"] === "unchanged"
          ? "This family contact is already linked"
          : "Family contact linked",
      );
      setGuardianName("");
      setGuardianEmail("");
      setGuardianPhone("");
      setGuardianRelationship("guardian");
      await queryClient.invalidateQueries({ queryKey: ["education-workspace", companyId] });
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  const lifecycleHistoryQuery = useQuery({
    queryKey: ["education-student-lifecycle", companyId, lifecycleStudentId],
    queryFn: async () =>
      (await fetchStudentLifecycle({
        data: { companyId, studentId: lifecycleStudentId },
      })) as EducationStudentLifecycleEvent[],
    enabled: Boolean(lifecycleStudentId) && can("education.students.view"),
    retry: false,
  });
  const studentProfileQuery = useQuery({
    queryKey: ["education-student-profile", companyId, profileStudentId],
    queryFn: () => fetchStudentProfile({ data: { companyId, studentId: profileStudentId } }),
    enabled: Boolean(profileStudentId),
    retry: false,
  });
  const transcriptExportMutation = useMutation({
    mutationFn: (studentId: string) => exportTranscript({ data: { companyId, studentId } }),
    onSuccess: (result) => {
      downloadCsv(result.filename, result.csv);
      toast.success(`Transcript exported (${result.rowCount} published results).`);
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  const studentScholarshipsQuery = useQuery({
    queryKey: ["education-student-scholarships", companyId, profileStudentId],
    queryFn: () =>
      fetchStudentScholarshipHistory({ data: { companyId, studentId: profileStudentId } }),
    enabled: Boolean(profileStudentId) && studentProfileQuery.data?.access.fees === true,
    retry: false,
  });
  const lifecycleMutation = useMutation({
    mutationFn: () =>
      changeStudentLifecycle({
        data: {
          companyId,
          payload: {
            event_type: lifecycleAction,
            source_enrolment_id: lifecycleEnrolmentId,
            destination_academic_year_id: lifecycleAction === "transfer" ? destinationYearId : null,
            destination_class_section_id:
              lifecycleAction === "transfer" ? destinationClassId || null : null,
            effective_on: lifecycleDate,
            reason: lifecycleReason,
            request_id: lifecycleRequestId,
          },
        },
      }),
    onSuccess: async () => {
      toast.success(
        lifecycleAction === "transfer"
          ? "Student transfer recorded"
          : "Student withdrawal recorded",
      );
      setLifecycleRequestId(crypto.randomUUID());
      setLifecycleReason("");
      await Promise.all([
        refresh(),
        queryClient.invalidateQueries({ queryKey: ["education-student-lifecycle", companyId] }),
        queryClient.invalidateQueries({ queryKey: ["education-academic-catalogue", companyId] }),
        queryClient.invalidateQueries({ queryKey: ["education-attendance-register", companyId] }),
        queryClient.invalidateQueries({ queryKey: ["education-fee-workspace", companyId] }),
      ]);
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  const enrolmentByStudent = new Map(workspace.enrolments.map((row) => [row.student_id, row]));
  const activeEnrolments = workspace.enrolments.filter((row) => row.status === "active");
  const selectedLifecycleEnrolment = activeEnrolments.find(
    (row) => row.id === lifecycleEnrolmentId,
  );
  const lifecycleYears = workspace.academic_years.filter(
    (year) => year.status === "active" && year.campus_id !== selectedLifecycleEnrolment?.campus_id,
  );
  const lifecycleClasses = (catalogue?.class_sections ?? []).filter(
    (section) => section.status === "active" && section.academic_year_id === destinationYearId,
  );
  const campusById = new Map(workspace.campuses.map((campus) => [campus.id, campus.name]));
  const classById = new Map((catalogue?.class_sections ?? []).map((row) => [row.id, row]));
  const occupancy = new Map<string, number>();
  for (const enrolment of workspace.enrolments) {
    if (enrolment.status === "active" && enrolment.class_section_id) {
      occupancy.set(
        enrolment.class_section_id,
        (occupancy.get(enrolment.class_section_id) ?? 0) + 1,
      );
    }
  }
  const guardiansByStudent = new Map<string, EducationWorkspace["guardians"]>();
  for (const guardian of workspace.guardians) {
    const studentGuardians = guardiansByStudent.get(guardian.student_id) ?? [];
    studentGuardians.push(guardian);
    guardiansByStudent.set(guardian.student_id, studentGuardians);
  }
  return (
    <div className="grid gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Student directory</CardTitle>
          <CardDescription>
            Student records are created by enrolling an accepted application. Primary and secondary
            relationship links are stored, but identity verification and portal access are not
            enabled.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {catalogueQuery.isError ? (
            <QueryErrorState
              queries={[catalogueQuery]}
              title="Class placement options are unavailable"
              description={friendlyAuthError(catalogueQuery.error)}
            />
          ) : null}
          {workspace.students.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[60rem] text-left text-sm">
                <thead>
                  <tr className="border-b text-xs text-muted-foreground">
                    <th className="pb-2">Student number</th>
                    <th className="pb-2">Student</th>
                    <th className="pb-2">Family contacts</th>
                    <th className="pb-2">Campus</th>
                    <th className="pb-2">Status</th>
                    <th className="pb-2">Enrolment</th>
                    <th className="pb-2">Class section</th>
                  </tr>
                </thead>
                <tbody>
                  {workspace.students.map((student) => (
                    <tr key={student.id} className="border-b border-border/60">
                      <td className="py-3 font-mono text-xs">{student.student_number}</td>
                      <td>
                        {student.first_name} {student.last_name}
                        <Button
                          type="button"
                          variant="link"
                          size="sm"
                          className="block h-auto px-0 py-1"
                          onClick={() => setProfileStudentId(student.id)}
                        >
                          View student profile
                        </Button>
                      </td>
                      <td>
                        {guardiansByStudent.get(student.id)?.length ? (
                          <ul className="grid gap-1">
                            {guardiansByStudent.get(student.id)!.map((link) => (
                              <li key={link.guardian_id}>
                                <span>
                                  {link.full_name}
                                  <span className="ml-1 text-xs text-muted-foreground">
                                    · {link.is_primary ? "Primary" : link.relationship}
                                  </span>
                                </span>
                                <span className="block text-xs text-muted-foreground">
                                  {link.email}
                                </span>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>{campusById.get(student.campus_id) ?? "—"}</td>
                      <td className="capitalize">{student.status}</td>
                      {(() => {
                        const enrolment = enrolmentByStudent.get(student.id);
                        const currentClass = enrolment?.class_section_id
                          ? classById.get(enrolment.class_section_id)
                          : null;
                        const options = (catalogue?.class_sections ?? [])
                          .filter(
                            (candidate) =>
                              candidate.campus_id === enrolment?.campus_id &&
                              candidate.academic_year_id === enrolment?.academic_year_id &&
                              candidate.status === "active",
                          )
                          .map((candidate) => {
                            const occupied = occupancy.get(candidate.id) ?? 0;
                            const available = Math.max(0, candidate.capacity - occupied);
                            return [
                              candidate.id,
                              `${candidate.name} (${candidate.code}) · ${available} seats left`,
                            ] as const;
                          });
                        return (
                          <>
                            <td className="capitalize">{enrolment?.status ?? "—"}</td>
                            <td className="min-w-52 py-2">
                              {canPlaceStudents && enrolment?.status === "active" ? (
                                <LookupSelect
                                  ariaLabel={`Class section for ${student.first_name} ${student.last_name}`}
                                  className="w-full"
                                  value={enrolment.class_section_id ?? ""}
                                  placeholder="Unassigned"
                                  allowClear
                                  disabled={
                                    assignment.isPending ||
                                    catalogueQuery.isPending ||
                                    catalogueQuery.isError
                                  }
                                  onChange={(classSectionId) =>
                                    assignment.mutate({
                                      enrolmentId: enrolment.id,
                                      classSectionId,
                                    })
                                  }
                                  options={options.map(([id, label]) => {
                                    const section = classById.get(id)!;
                                    const occupied = occupancy.get(id) ?? 0;
                                    const isCurrent = id === enrolment.class_section_id;
                                    const disabled = !isCurrent && occupied >= section.capacity;
                                    return {
                                      id,
                                      label,
                                      disabled,
                                      disabledReason: disabled ? "Class is at capacity" : undefined,
                                    };
                                  })}
                                />
                              ) : (
                                (currentClass?.name ?? "Unassigned")
                              )}
                            </td>
                          </>
                        );
                      })()}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              title="No enrolled students"
              description="Accepted applications become student records when enrolled."
              compact
            />
          )}
        </CardContent>
      </Card>
      {profileStudentId ? (
        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-4">
            <div>
              <CardTitle>
                {studentProfileQuery.data
                  ? `${studentProfileQuery.data.student.first_name} ${studentProfileQuery.data.student.last_name}`
                  : "Student 360 profile"}
              </CardTitle>
              <CardDescription>
                Personal details and linked school records are shown according to your existing
                permissions.
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-2">
              {can("education.students.view") && can("education.exams.view") ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={
                    transcriptExportMutation.isPending ||
                    studentProfileQuery.data?.access.exams !== true
                  }
                  onClick={() => transcriptExportMutation.mutate(profileStudentId)}
                >
                  {transcriptExportMutation.isPending ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Download className="size-4" />
                  )}
                  Export transcript
                </Button>
              ) : null}
              <Button type="button" variant="outline" onClick={() => setProfileStudentId("")}>
                Close profile
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {studentProfileQuery.isPending ? (
              <LoadingState rows={4} />
            ) : studentProfileQuery.isError ? (
              <QueryErrorState
                queries={[studentProfileQuery]}
                title="Student profile is unavailable"
                description={friendlyAuthError(studentProfileQuery.error)}
              />
            ) : studentProfileQuery.data ? (
              <StudentProfileDetails
                profile={studentProfileQuery.data}
                currencyCode={workspace.settings?.base_currency ?? "USD"}
                scholarshipHistory={studentScholarshipsQuery.data}
                scholarshipHistoryPending={studentScholarshipsQuery.isPending}
                scholarshipHistoryFailed={studentScholarshipsQuery.isError}
              />
            ) : null}
          </CardContent>
        </Card>
      ) : null}
      {can("education.students.manage") ? (
        <Card>
          <CardHeader>
            <CardTitle>Link a family contact</CardTitle>
            <CardDescription>
              Add a secondary guardian relationship. An existing guardian record in this
              organisation with the same email is reused; this link does not verify identity or
              grant portal access.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="grid gap-3 md:grid-cols-2 xl:grid-cols-5"
              onSubmit={(event: FormEvent) => {
                event.preventDefault();
                guardianMutation.mutate();
              }}
            >
              <SelectField
                label="Student"
                value={guardianStudentId}
                onChange={setGuardianStudentId}
                options={workspace.students.map((student) => [
                  student.id,
                  `${student.first_name} ${student.last_name} · ${student.student_number}`,
                ])}
              />
              <Field
                label="Guardian name"
                value={guardianName}
                onChange={setGuardianName}
                required
                maxLength={160}
              />
              <Field
                label="Guardian email"
                value={guardianEmail}
                onChange={setGuardianEmail}
                required
                type="email"
                maxLength={320}
              />
              <Field
                label="Guardian phone"
                value={guardianPhone}
                onChange={setGuardianPhone}
                maxLength={40}
              />
              <SelectField
                label="Relationship"
                value={guardianRelationship}
                onChange={setGuardianRelationship}
                options={[
                  ["mother", "Mother"],
                  ["father", "Father"],
                  ["guardian", "Guardian"],
                  ["stepparent", "Stepparent"],
                  ["grandparent", "Grandparent"],
                  ["foster_parent", "Foster parent"],
                  ["other", "Other"],
                ]}
              />
              <Button
                type="submit"
                className="md:col-span-2 xl:col-span-5 xl:justify-self-start"
                disabled={
                  !guardianStudentId ||
                  !guardianName.trim() ||
                  !guardianEmail.trim() ||
                  guardianMutation.isPending
                }
              >
                {guardianMutation.isPending ? "Linking…" : "Link family contact"}
              </Button>
            </form>
          </CardContent>
        </Card>
      ) : null}
      {can("education.students.manage") ? (
        <Card>
          <CardHeader>
            <CardTitle>Transfer or withdraw a student</CardTitle>
            <CardDescription>
              The action closes the current enrolment and records an auditable history entry.
              Transfers require academic management permission and a destination year at another
              active campus.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-6">
            <form
              className="grid gap-3 md:grid-cols-2 xl:grid-cols-4"
              onSubmit={(event: FormEvent) => {
                event.preventDefault();
                lifecycleMutation.mutate();
              }}
            >
              <SelectField
                label="Student"
                value={lifecycleStudentId}
                onChange={(studentId) => {
                  setLifecycleStudentId(studentId);
                  setLifecycleEnrolmentId(
                    activeEnrolments.find((row) => row.student_id === studentId)?.id ?? "",
                  );
                }}
                options={workspace.students
                  .filter(
                    (student) =>
                      student.status === "active" &&
                      activeEnrolments.some((row) => row.student_id === student.id),
                  )
                  .map((student) => [
                    student.id,
                    `${student.first_name} ${student.last_name} · ${student.student_number}`,
                  ])}
              />
              <SelectField
                label="Action"
                value={lifecycleAction}
                onChange={(value) => setLifecycleAction(value as "transfer" | "withdrawal")}
                options={[
                  ["transfer", "Transfer to another campus"],
                  ["withdrawal", "Withdraw from school"],
                ]}
              />
              {lifecycleAction === "transfer" ? (
                <>
                  <SelectField
                    label="Destination academic year"
                    value={destinationYearId}
                    onChange={(value) => {
                      setDestinationYearId(value);
                      setDestinationClassId("");
                    }}
                    options={lifecycleYears.map((year) => [
                      year.id,
                      `${campusById.get(year.campus_id ?? "") ?? "Campus"} · ${year.name}`,
                    ])}
                  />
                  <SelectField
                    label="Destination class section (optional)"
                    value={destinationClassId}
                    onChange={setDestinationClassId}
                    options={lifecycleClasses.map((section) => [
                      section.id,
                      `${section.name} (${section.code})`,
                    ])}
                  />
                </>
              ) : null}
              <Field
                label="Effective date"
                type="date"
                value={lifecycleDate}
                onChange={setLifecycleDate}
                required
              />
              <Field
                label="Reason"
                value={lifecycleReason}
                onChange={setLifecycleReason}
                required
                maxLength={500}
              />
              <Button
                type="submit"
                className="md:col-span-2 xl:col-span-4 xl:justify-self-start"
                disabled={
                  !lifecycleStudentId ||
                  !lifecycleEnrolmentId ||
                  !lifecycleDate ||
                  !lifecycleReason.trim() ||
                  (lifecycleAction === "transfer" &&
                    (!can("education.academics.manage") || !destinationYearId)) ||
                  lifecycleMutation.isPending
                }
              >
                {lifecycleMutation.isPending
                  ? "Saving…"
                  : lifecycleAction === "transfer"
                    ? "Record transfer"
                    : "Record withdrawal"}
              </Button>
            </form>
            {lifecycleAction === "transfer" && !can("education.academics.manage") ? (
              <p className="text-sm text-muted-foreground">
                Academic management permission is required to transfer students.
              </p>
            ) : null}
            <section aria-labelledby="student-lifecycle-history-title" className="grid gap-2">
              <h3 id="student-lifecycle-history-title" className="font-medium">
                Lifecycle history
              </h3>
              {lifecycleHistoryQuery.isError ? (
                <QueryErrorState
                  queries={[lifecycleHistoryQuery]}
                  title="Lifecycle history is unavailable"
                  description={friendlyAuthError(lifecycleHistoryQuery.error)}
                />
              ) : lifecycleHistoryQuery.isPending && lifecycleStudentId ? (
                <LoadingState rows={1} />
              ) : lifecycleHistoryQuery.data?.length ? (
                <ul className="grid gap-2">
                  {lifecycleHistoryQuery.data.map((entry) => (
                    <li key={entry.id} className="rounded-md border p-3 text-sm">
                      <span className="font-medium capitalize">{entry.event_type}</span>
                      <span className="ml-2 text-muted-foreground">{entry.effective_on}</span>
                      <p className="mt-1">
                        {entry.from_campus} · {entry.from_academic_year}
                        {entry.from_class ? ` · ${entry.from_class}` : ""}
                      </p>
                      {entry.to_campus ? (
                        <p>
                          To {entry.to_campus} · {entry.to_academic_year}
                          {entry.to_class ? ` · ${entry.to_class}` : ""}
                        </p>
                      ) : null}
                      <p className="text-muted-foreground">{entry.reason}</p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Select a student to review transfer and withdrawal history.
                </p>
              )}
            </section>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

function StudentProfileDetails({
  profile,
  currencyCode,
  scholarshipHistory,
  scholarshipHistoryPending,
  scholarshipHistoryFailed,
}: {
  profile: EducationStudentProfile;
  currencyCode: string;
  scholarshipHistory?: EducationStudentScholarshipHistory | undefined;
  scholarshipHistoryPending: boolean;
  scholarshipHistoryFailed: boolean;
}) {
  const student = profile.student;
  return (
    <div className="grid gap-4">
      <section
        className="grid gap-3 rounded-lg border p-4 sm:grid-cols-2 xl:grid-cols-4"
        aria-label="Personal and admission details"
      >
        <div>
          <p className="text-xs text-muted-foreground">Student number</p>
          <p className="font-mono text-sm">{student.student_number}</p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">Preferred name</p>
          <p className="text-sm">{student.preferred_name || "—"}</p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">Date of birth</p>
          <p className="text-sm">{student.date_of_birth || "—"}</p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">Current campus and status</p>
          <p className="text-sm">
            {student.campus_name} · <span className="capitalize">{student.status}</span>
          </p>
        </div>
        <div className="sm:col-span-2 xl:col-span-4">
          <p className="text-xs text-muted-foreground">Admission</p>
          <p className="text-sm">
            {student.admission
              ? `${student.admission.application_number} · ${student.admission.submitted_on} · ${student.admission.status}`
              : "No linked admission record"}
          </p>
        </div>
      </section>

      <div className="grid gap-4 xl:grid-cols-2">
        <ProfileSection title="Parents and guardians">
          {profile.guardians.length ? (
            <ul className="grid gap-2">
              {profile.guardians.map((guardian) => (
                <li key={guardian.guardian_id} className="rounded-md border p-3 text-sm">
                  <p className="font-medium">
                    {guardian.full_name} · {guardian.is_primary ? "Primary" : guardian.relationship}
                  </p>
                  <p>
                    {guardian.email}
                    {guardian.phone ? ` · ${guardian.phone}` : ""}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <ProfileEmpty text="No guardian relationships are recorded." />
          )}
          <h4 className="mt-4 font-medium">Linked siblings</h4>
          {profile.siblings.length ? (
            <ul className="mt-2 grid gap-1 text-sm">
              {profile.siblings.map((sibling) => (
                <li key={sibling.id}>
                  {sibling.first_name} {sibling.last_name} · {sibling.student_number}
                </li>
              ))}
            </ul>
          ) : (
            <ProfileEmpty text="No siblings are linked through a shared guardian." />
          )}
        </ProfileSection>

        <ProfileSection title="Academic enrolment history">
          {profile.enrolments.length ? (
            <ul className="grid gap-2">
              {profile.enrolments.map((enrolment) => (
                <li key={enrolment.id} className="rounded-md border p-3 text-sm">
                  <p className="font-medium">
                    {enrolment.academic_year} · {enrolment.campus_name}
                  </p>
                  <p>
                    {enrolment.class_name
                      ? `${enrolment.class_name} (${enrolment.class_code})`
                      : "Class not assigned"}
                  </p>
                  <p className="text-muted-foreground">
                    Enrolled {enrolment.enrolled_on} ·{" "}
                    <span className="capitalize">{enrolment.status}</span>
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <ProfileEmpty text="No enrolments are recorded." />
          )}
        </ProfileSection>

        <ProfileSection title="Attendance history">
          {!profile.access.attendance ? (
            <ProfileEmpty text="Attendance records require education attendance view permission." />
          ) : profile.attendance.length ? (
            <div className="max-h-72 overflow-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b text-muted-foreground">
                    <th className="py-2">Date</th>
                    <th>Class</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {profile.attendance.map((entry, index) => (
                    <tr
                      key={`${entry.attendance_date}-${entry.class_code}-${index}`}
                      className="border-b border-border/60"
                    >
                      <td className="py-2">{entry.attendance_date}</td>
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
