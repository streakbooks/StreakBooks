import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { Check, Minus, Plus, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { LoadingState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/StatusBadge";
import { TableCard } from "@/components/common/table-card";
import { Panel, Pill, RecordTabs } from "@/components/platform/admin-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ListWorkspace } from "@/components/workspace/ListWorkspace";
import { friendlyAuthError } from "@/lib/auth-helpers";
import {
  accessHistoryTitle,
  builtinRoleLabels,
  groupCatalogue,
  saveRoleInput,
  withViewPermissions,
  type AccessOverview,
  type AccessTab,
} from "@/lib/platform/access";
import {
  assignPlatformRole,
  getAccessOverview,
  revokePlatformRole,
  savePlatformRole,
} from "@/lib/platform/access.functions";
import { recordTabClass } from "@/lib/platform/admin-ui-classes";
import { formatDay, formatInstant } from "@/lib/platform/subscription-format";

const tabLabels: Record<AccessTab, string> = {
  staff: "Staff access",
  roles: "Roles and permissions",
  history: "Access history",
};
const fieldClass =
  "mt-1 flex h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

type Pending =
  | { kind: "role"; id: string | null; name: string; permissions: string[] }
  | { kind: "assign"; userId: string; name: string }
  | { kind: "revoke"; assignmentId: string; label: string };

/** Who can do what in Platform Admin. Only platform owners change roles; every change is audited. */
export function PlatformAccessScreen({ tab }: { tab: AccessTab }) {
  const cache = useQueryClient();
  const load = useServerFn(getAccessOverview);
  const save = useServerFn(savePlatformRole);
  const assign = useServerFn(assignPlatformRole);
  const revoke = useServerFn(revokePlatformRole);
  const query = useQuery({ queryKey: ["platform", "access"], queryFn: () => load(), retry: false });
  const [pending, setPending] = useState<Pending | null>(null);
  const [roleId, setRoleId] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (query.isError) return <QueryErrorState queries={[query]} title="Could not load access" />;
  const data = query.data;

  function open(next: Pending) {
    setReason("");
    setError(null);
    setRoleId(data?.customRoles[0]?.id ?? "");
    setPending(next);
  }

  async function confirm() {
    if (!pending || !data) return;
    setBusy(true);
    setError(null);
    try {
      if (pending.kind === "role") {
        const parsed = saveRoleInput.safeParse({
          id: pending.id,
          name: pending.name,
          permissions: withViewPermissions(pending.permissions, data.catalogue),
          reason,
        });
        if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Check the role.");
        await save({ data: parsed.data });
        toast.success(`Role ${parsed.data.name} saved.`);
      } else if (pending.kind === "assign") {
        if (!roleId) throw new Error("Choose a role.");
        await assign({ data: { userId: pending.userId, roleId, reason: reason.trim() } });
        toast.success(`Role assigned to ${pending.name}.`);
      } else {
        await revoke({ data: { id: pending.assignmentId, reason: reason.trim() } });
        toast.success("Role removed. It stops applying on the user's next request.");
      }
      setPending(null);
      await cache.invalidateQueries({ queryKey: ["platform", "access"] });
    } catch (failure) {
      setError(friendlyAuthError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ListWorkspace
      title="Roles and permissions"
      description="Who can do what in Platform Admin. Every permission needs an MFA session. Only platform owners change roles, and every change is audited with a reason."
      actions={
        data?.canManage && tab === "roles" ? (
          <Button
            type="button"
            size="sm"
            className="gap-2"
            onClick={() => open({ kind: "role", id: null, name: "", permissions: [] })}
          >
            <Plus className="size-4" aria-hidden /> New role
          </Button>
        ) : undefined
      }
      subnav={
        <RecordTabs label="Access sections">
          {(Object.keys(tabLabels) as AccessTab[]).map((item) => (
            <Link
              key={item}
              to="/platform/access"
              search={{ tab: item === "staff" ? undefined : item }}
              aria-current={tab === item ? "page" : undefined}
              className={recordTabClass(tab === item)}
            >
              {tabLabels[item]}
            </Link>
          ))}
        </RecordTabs>
      }
    >
      {!data ? (
        <LoadingState rows={6} />
      ) : tab === "staff" ? (
        <StaffTab data={data} onAssign={open} />
      ) : tab === "roles" ? (
        <RolesTab data={data} onEdit={open} />
      ) : (
        <Panel title="Access history" description="Role and staff-account changes, newest first.">
          {data.history.length === 0 ? (
            <p className="text-sm text-muted-foreground">No access changes recorded.</p>
          ) : (
            <ol className="space-y-0 border-l pl-4" aria-label="Access history">
              {data.history.map((h) => (
                <li key={h.id} className="relative pb-3 last:pb-0">
                  <span
                    className="absolute -left-[21px] top-1.5 size-2.5 rounded-full border-2 border-background bg-primary"
                    aria-hidden
                  />
                  <p className="text-sm font-medium">{accessHistoryTitle(h)}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatInstant(h.at)} · {h.actor ?? "System"} · {h.reason}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      )}

      {pending && data ? (
        <ConfirmDialog
          open
          onOpenChange={(v) => {
            if (!v) setPending(null);
          }}
          title={
            pending.kind === "role"
              ? pending.id
                ? `Edit ${pending.name}`
                : "New platform role"
              : pending.kind === "assign"
                ? `Assign a role to ${pending.name}`
                : `Remove ${pending.label}?`
          }
          description={
            pending.kind === "role"
              ? "Changes apply to everyone with this role on their next request. Choosing manage also grants view."
              : pending.kind === "assign"
                ? "The user gets the role's permissions on their next request, with an MFA session."
                : "The user loses this role's permissions on their next request."
          }
          confirmLabel={
            pending.kind === "role"
              ? "Save role"
              : pending.kind === "assign"
                ? "Assign"
                : "Remove role"
          }
          tone={pending.kind === "revoke" ? "destructive" : "default"}
          pending={busy}
          onConfirm={confirm}
        >
          <div className="grid max-h-[55vh] gap-3 overflow-y-auto text-sm">
            {pending.kind === "role" ? (
              <>
                <label>
                  Role name
                  <Input
                    className="mt-1"
                    maxLength={60}
                    value={pending.name}
                    onChange={(e) => setPending({ ...pending, name: e.target.value })}
                  />
                </label>
                {groupCatalogue(data.catalogue)
                  .map((group) => ({
                    ...group,
                    entries: group.entries.filter((e) => e.key !== "roles.manage"),
                  }))
                  .filter((group) => group.entries.length > 0)
                  .map((group) => (
                    <fieldset key={group.area} className="rounded-md border p-2">
                      <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        {group.area}
                      </legend>
                      {group.entries.map((entry) => (
                        <label key={entry.key} className="flex items-start gap-2 py-0.5">
                          <input
                            type="checkbox"
                            className="mt-1"
                            checked={pending.permissions.includes(entry.key)}
                            onChange={() =>
                              setPending({
                                ...pending,
                                permissions: pending.permissions.includes(entry.key)
                                  ? pending.permissions.filter((k) => k !== entry.key)
                                  : [...pending.permissions, entry.key],
                              })
                            }
                          />
                          <span>
                            {entry.label}
                            {entry.privileged ? (
                              <span className="ml-1 text-xs text-warning-ink">(privileged)</span>
                            ) : null}
                            <span className="block font-mono text-xs text-muted-foreground">
                              {entry.key}
                            </span>
                          </span>
                        </label>
                      ))}
                    </fieldset>
                  ))}
              </>
            ) : null}
            {pending.kind === "assign" ? (
              <label>
                Role
                <select
                  className={fieldClass}
                  value={roleId}
                  onChange={(e) => setRoleId(e.target.value)}
                >
                  {/* lookup-fixed-enum: platform custom roles from platform_access_overview. */}
                  {data.customRoles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <label>
              Reason (recorded in the audit log)
              <Input
                className="mt-1"
                maxLength={1000}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            {error ? (
              <p role="alert" className="text-destructive-ink">
                {error}
              </p>
            ) : null}
          </div>
        </ConfirmDialog>
      ) : null}
    </ListWorkspace>
  );
}

function StaffTab({ data, onAssign }: { data: AccessOverview; onAssign: (p: Pending) => void }) {
  const withoutMfa = data.staff.filter((s) => !s.mfa).length;
  return (
    <Panel
      title="Staff with platform access"
      description="Everyone with a built-in or custom platform role. Platform Admin refuses every request without an MFA session."
    >
      {withoutMfa > 0 ? (
        <p className="flex items-center gap-2 rounded-lg bg-warning-soft p-3 text-sm text-warning-ink">
          <ShieldAlert className="size-4" aria-hidden />
          {withoutMfa} staff member{withoutMfa === 1 ? " has" : "s have"} no verified MFA factor and
          cannot use Platform Admin until they enrol.
        </p>
      ) : null}
      <TableCard>
        <Table aria-label="Platform staff">
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Built-in role</TableHead>
              <TableHead>Custom roles</TableHead>
              <TableHead>MFA</TableHead>
              <TableHead>Account</TableHead>
              <TableHead>Last active</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.staff.map((s) => (
              <TableRow key={s.userId}>
                <TableCell>
                  <span className="font-medium">{s.name}</span>
                  {s.userId === data.me ? <Pill>You</Pill> : null}
                  <span className="block text-xs text-muted-foreground">{s.email}</span>
                </TableCell>
                <TableCell>
                  {s.builtinRole ? (builtinRoleLabels[s.builtinRole] ?? s.builtinRole) : "—"}
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap items-center gap-1">
                    {s.customRoles.map((r) => (
                      <span
                        key={r.assignmentId}
                        className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs"
                      >
                        {r.name}
                        {data.canManage ? (
                          <button
                            type="button"
                            aria-label={`Remove ${r.name} from ${s.name}`}
                            className="rounded-full hover:bg-muted"
                            onClick={() =>
                              onAssign({
                                kind: "revoke",
                                assignmentId: r.assignmentId,
                                label: `${r.name} from ${s.name}`,
                              })
                            }
                          >
                            <Minus className="size-3" aria-hidden />
                          </button>
                        ) : null}
                      </span>
                    ))}
                    {data.canManage && data.customRoles.length > 0 ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-xs"
                        onClick={() => onAssign({ kind: "assign", userId: s.userId, name: s.name })}
                      >
                        Assign role
                      </Button>
                    ) : null}
                  </div>
                </TableCell>
                <TableCell>
                  <StatusBadge
                    status={s.mfa ? "active" : "pending"}
                    label={s.mfa ? "Verified" : "Not enrolled"}
                  />
                </TableCell>
                <TableCell className="capitalize">{s.status}</TableCell>
                <TableCell>
                  {(s.lastActiveAt ?? s.lastSignInAt)
                    ? formatDay((s.lastActiveAt ?? s.lastSignInAt)!)
                    : "Never"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableCard>
    </Panel>
  );
}

function RolesTab({ data, onEdit }: { data: AccessOverview; onEdit: (p: Pending) => void }) {
  const roles = [
    ...data.builtinRoles.map((r) => ({
      key: r.role,
      name: r.label,
      permissions: r.permissions,
      detail: `Built-in · ${r.holders} staff`,
      custom: null as AccessOverview["customRoles"][number] | null,
    })),
    ...data.customRoles.map((r) => ({
      key: r.id,
      name: r.name,
      permissions: r.permissions,
      detail: `Custom · ${r.assignments} staff`,
      custom: r,
    })),
  ];
  return (
    <Panel
      title="Permission matrix"
      description="What each role allows. Built-in roles are fixed. Privileged permissions change data or access."
    >
      <TableCard>
        <Table aria-label="Permission matrix">
          <TableHeader>
            <TableRow>
              <TableHead className="min-w-64">Permission</TableHead>
              {roles.map((r) => (
                <TableHead key={r.key} className="text-center">
                  <span className="block">{r.name}</span>
                  <span className="block text-xs font-normal text-muted-foreground">
                    {r.detail}
                  </span>
                  {r.custom && data.canManage ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-6 px-2 text-xs"
                      onClick={() =>
                        onEdit({
                          kind: "role",
                          id: r.custom!.id,
                          name: r.custom!.name,
                          permissions: r.custom!.permissions,
                        })
                      }
                    >
                      Edit
                    </Button>
                  ) : null}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.catalogue.map((entry) => (
              <TableRow key={entry.key}>
                <TableCell>
                  {entry.label}
                  {entry.privileged ? <Pill tone="warning">Privileged</Pill> : null}
                  <span className="block font-mono text-xs text-muted-foreground">{entry.key}</span>
                </TableCell>
                {roles.map((r) => (
                  <TableCell key={r.key} className="text-center">
                    {r.permissions.includes(entry.key) ? (
                      <Check className="mx-auto size-4 text-success" aria-label="Allowed" />
                    ) : (
                      <span className="sr-only">Not allowed</span>
                    )}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableCard>
    </Panel>
  );
}
