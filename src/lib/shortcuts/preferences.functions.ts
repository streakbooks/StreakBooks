import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { SHORTCUT_PROFILES_KEY, validateShortcutProfiles, type ShortcutProfile } from "./profiles";
import {
  SHORTCUT_PREFERENCE_KEY,
  validatePreferences,
  type ShortcutPreferences,
} from "./keybindings";

function validateWrite<T>(input: unknown, validate: (value: unknown) => T) {
  if (!input || typeof input !== "object" || !("revision" in input) || !("value" in input))
    throw new Error("Reload your shortcuts before saving.");
  const revision = input.revision;
  if (
    revision !== null &&
    (typeof revision !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})$/.test(revision) ||
      !Number.isFinite(Date.parse(revision)))
  )
    throw new Error("Invalid shortcut revision.");
  return { revision, value: validate(input.value) };
}

export const getShortcutPreferences = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator(() => ({}))
  .handler(
    async ({
      context,
    }): Promise<{ value: ShortcutPreferences; revision: string | null; invalid: boolean }> => {
      const { data, error } = await context.supabase
        .from("user_global_preferences" as never)
        .select("preference_value,updated_at" as never)
        .eq("user_id" as never, context.userId as never)
        .eq("preference_key" as never, SHORTCUT_PREFERENCE_KEY as never)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return { value: {}, revision: null, invalid: false };
      const row = data as { updated_at: string; preference_value: unknown };
      try {
        return {
          value: validatePreferences(row.preference_value),
          revision: row.updated_at,
          invalid: false,
        };
      } catch {
        return { value: {}, revision: row.updated_at, invalid: true };
      }
    },
  );
export const saveShortcutPreferences = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => validateWrite(input, validatePreferences))
  .handler(async ({ context, data }) => {
    const table = context.supabase.from("user_global_preferences" as never);
    const updated_at = new Date(
      Math.max(Date.now(), data.revision ? Date.parse(data.revision) + 1 : 0),
    ).toISOString();
    const values = { preference_value: data.value, updated_at };
    const write =
      data.revision === null
        ? table.insert({
            ...values,
            user_id: context.userId,
            preference_key: SHORTCUT_PREFERENCE_KEY,
          } as never)
        : table
            .update(values as never)
            .eq("user_id" as never, context.userId as never)
            .eq("preference_key" as never, SHORTCUT_PREFERENCE_KEY as never)
            .eq("updated_at" as never, data.revision as never);
    const result = await write.select("updated_at" as never).maybeSingle();
    if (result.error && result.error.code !== "23505") throw new Error(result.error.message);
    if (!result.data)
      throw new Error("Shortcuts changed elsewhere. Review the latest settings and retry.");
    return {
      value: data.value,
      revision: (result.data as { updated_at: string }).updated_at,
      invalid: false,
    };
  });

export const getShortcutProfiles = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator(() => ({}))
  .handler(
    async ({
      context,
    }): Promise<{ value: ShortcutProfile[]; revision: string | null; invalid: boolean }> => {
      const { data, error } = await context.supabase
        .from("user_global_preferences" as never)
        .select("preference_value,updated_at" as never)
        .eq("user_id" as never, context.userId as never)
        .eq("preference_key" as never, SHORTCUT_PROFILES_KEY as never)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return { value: [], revision: null, invalid: false };
      const row = data as { updated_at: string; preference_value: unknown };
      try {
        return {
          value: validateShortcutProfiles(row.preference_value),
          revision: row.updated_at,
          invalid: false,
        };
      } catch {
        return { value: [], revision: row.updated_at, invalid: true };
      }
    },
  );
export const saveShortcutProfiles = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => validateWrite(input, validateShortcutProfiles))
  .handler(async ({ context, data }) => {
    const table = context.supabase.from("user_global_preferences" as never);
    const updated_at = new Date(
      Math.max(Date.now(), data.revision ? Date.parse(data.revision) + 1 : 0),
    ).toISOString();
    const values = { preference_value: data.value, updated_at };
    const write =
      data.revision === null
        ? table.insert({
            ...values,
            user_id: context.userId,
            preference_key: SHORTCUT_PROFILES_KEY,
          } as never)
        : table
            .update(values as never)
            .eq("user_id" as never, context.userId as never)
            .eq("preference_key" as never, SHORTCUT_PROFILES_KEY as never)
            .eq("updated_at" as never, data.revision as never);
    const result = await write.select("updated_at" as never).maybeSingle();
    if (result.error && result.error.code !== "23505") throw new Error(result.error.message);
    if (!result.data)
      throw new Error("Shortcuts changed elsewhere. Review the latest settings and retry.");
    return {
      value: data.value,
      revision: (result.data as { updated_at: string }).updated_at,
      invalid: false,
    };
  });
