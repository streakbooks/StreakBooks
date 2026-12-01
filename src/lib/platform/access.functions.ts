/**
 * Platform access administration and audit search server functions. The database requires MFA,
 * a live session, roles.view / audit.view, and a platform owner for any role change.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  assignRoleInput,
  auditSearchInput,
  revokeRoleInput,
  saveRoleInput,
  type AccessOverview,
  type AuditPage,
} from "./access";

function unwrap<T>(result: { data: unknown; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  if (result.data == null) throw new Error("Empty platform response.");
  return result.data as T;
}

export const getAccessOverview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) =>
    unwrap<AccessOverview>(await context.supabase.rpc("platform_access_overview" as never)),
  );

export const savePlatformRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => saveRoleInput.parse(v))
  .handler(async ({ context, data }) =>
    unwrap<{ id: string; name: string }>(
      await context.supabase.rpc(
        "platform_save_role" as never,
        {
          _id: data.id,
          _name: data.name,
          _permissions: data.permissions,
          _reason: data.reason,
        } as never,
      ),
    ),
  );

export const assignPlatformRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => assignRoleInput.parse(v))
  .handler(async ({ context, data }) =>
    unwrap<{ id: string }>(
      await context.supabase.rpc(
        "platform_assign_role" as never,
        { _user_id: data.userId, _role_id: data.roleId, _reason: data.reason } as never,
      ),
    ),
  );

export const revokePlatformRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => revokeRoleInput.parse(v))
  .handler(async ({ context, data }) =>
    unwrap<{ id: string; revoked: boolean }>(
      await context.supabase.rpc(
        "platform_revoke_role_assignment" as never,
        { _id: data.id, _reason: data.reason } as never,
      ),
    ),
  );

export const searchAuditLog = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => auditSearchInput.parse(v))
  .handler(async ({ context, data }) =>
    unwrap<AuditPage>(
      await context.supabase.rpc(
        "platform_audit_search" as never,
        {
          _category: data.category,
          _action: data.action,
          _actor: data.actor,
          _from: data.from,
          _to: data.to,
          _page: data.page,
        } as never,
      ),
    ),
  );
