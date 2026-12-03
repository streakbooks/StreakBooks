import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight, GraduationCap, School, Users } from "lucide-react";
import { CompanyEmptyState } from "@/components/common/company-empty";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { EmptyState, LoadingState } from "@/components/common/states";
import { EducationSubnav } from "@/components/education/EducationSubnav";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ListWorkspace } from "@/components/workspace/ListWorkspace";
import { useActiveCompany } from "@/hooks/use-active-company";
import { useCan } from "@/hooks/use-can";
import { friendlyAuthError } from "@/lib/auth-helpers";
import { educationSection, type EducationSectionKey } from "@/lib/education/sections";
import {
  createEducationAcademicYear,
  createEducationAdmission,
  createEducationCampus,
  decideEducationAdmission,
  enrolEducationAdmission,
  getEducationWorkspace,
  saveEducationSettings,
  setEducationAcademicYearStatus,
} from "@/lib/education/education.functions";
import type {
  EducationAdmission,
  EducationCampus,
  EducationWorkspace,
  EducationYear,
} from "@/lib/education/types";
import type { Permission } from "@/lib/permissions";
import { toast } from "sonner";

const TITLES: Record<EducationSectionKey, string> = {
  overview: "School & Education",
  admissions: "Admissions",
  students: "Students",
  academics: "Academics",
  settings: "Institution settings",
};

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
    queryClient.invalidateQueries({ queryKey: ["education-workspace", company?.id] });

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
  if (sectionKey === "settings")
    return <InstitutionSettings companyId={companyId} workspace={workspace} refresh={refresh} />;
  if (sectionKey === "academics")
    return (
      <AcademicsPanel companyId={companyId} workspace={workspace} refresh={refresh} can={can} />
    );
  if (sectionKey === "admissions")
    return (
      <AdmissionsPanel companyId={companyId} workspace={workspace} refresh={refresh} can={can} />
    );
  if (sectionKey === "students") return <StudentsPanel workspace={workspace} />;
  return <OverviewPanel workspace={workspace} can={can} />;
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
}: {
  companyId: string;
  workspace: EducationWorkspace;
  refresh: () => unknown;
  can: (permission: Permission) => boolean;
}) {
  const addYear = useServerFn(createEducationAcademicYear);
  const setYear = useServerFn(setEducationAcademicYearStatus);
  const [campusId, setCampusId] = useState(workspace.campuses[0]?.id ?? "");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [startsOn, setStartsOn] = useState("");
  const [endsOn, setEndsOn] = useState("");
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
  return (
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
            <CardDescription>Create an independent academic calendar for a campus.</CardDescription>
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
  );
}

function AcademicYearRow({
  year,
  campuses,
  canManage,
  pending,
  onActivate,
}: {
  year: EducationYear;
  campuses: EducationCampus[];
  canManage: boolean;
  pending: boolean;
  onActivate: () => void;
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
        ) : (
          "—"
        )}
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
        {application.applicant_first_name || application.applicant_last_name
          ? [application.applicant_first_name, application.applicant_last_name]
              .filter(Boolean)
              .join(" ")
          : "Restricted"}
      </td>
      <td>
        {application.guardian_name ?? "Restricted"}
        {application.guardian_email ? (
          <span className="block text-xs text-muted-foreground">{application.guardian_email}</span>
        ) : null}
      </td>
      <td>{application.submitted_on}</td>
      <td className="capitalize">{application.status.replaceAll("_", " ")}</td>
      <td>{action}</td>
    </tr>
  );
}

function StudentsPanel({ workspace }: { workspace: EducationWorkspace }) {
  const enrolmentByStudent = new Map(workspace.enrolments.map((row) => [row.student_id, row]));
  const campusById = new Map(workspace.campuses.map((campus) => [campus.id, campus.name]));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Student directory</CardTitle>
        <CardDescription>
          Student records are created by enrolling an accepted application. This foundation stores
          only core identity and enrolment state.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {workspace.students.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead>
                <tr className="border-b text-xs text-muted-foreground">
                  <th className="pb-2">Student number</th>
                  <th className="pb-2">Student</th>
                  <th className="pb-2">Campus</th>
                  <th className="pb-2">Status</th>
                  <th className="pb-2">Enrolment</th>
                </tr>
              </thead>
              <tbody>
                {workspace.students.map((student) => (
                  <tr key={student.id} className="border-b border-border/60">
                    <td className="py-3 font-mono text-xs">{student.student_number}</td>
                    <td>
                      {student.first_name || student.last_name
                        ? [student.first_name, student.last_name].filter(Boolean).join(" ")
                        : "Restricted"}
                    </td>
                    <td>{campusById.get(student.campus_id) ?? "—"}</td>
                    <td className="capitalize">{student.status}</td>
                    <td className="capitalize">
                      {enrolmentByStudent.get(student.id)?.status ?? "—"}
                    </td>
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
      <select
        id={id}
        className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={!options.length}
      >
        <option value="">
          {options.length ? `Choose ${label.toLowerCase()}` : `No ${label.toLowerCase()} available`}
        </option>
        {options.map(([optionValue, optionLabel]) => (
          <option key={optionValue} value={optionValue}>
            {optionLabel}
          </option>
        ))}
      </select>
    </div>
  );
}
