import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { SHORTCUT_PROFILES_KEY, validateShortcutProfiles, type ShortcutProfile } from "./profiles";
import {
  SHORTCUT_PREFERENCE_KEY,
  validatePreferences,
  type ShortcutPreferences,
} from "./keybindings";

export const getShortcutPreferences = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator(() => ({}))
  .handler(async ({ context }): Promise<ShortcutPreferences> => {
    const { data, error } = await context.supabase
      .from("user_global_preferences" as never)
      .select("preference_value" as never)
      .eq("user_id" as never, context.userId as never)
      .eq("preference_key" as never, SHORTCUT_PREFERENCE_KEY as never)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data
      ? validatePreferences((data as { preference_value: unknown }).preference_value)
      : {};
  });

export const saveShortcutPreferences = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => validatePreferences(input))
  .handler(async ({ data, context }): Promise<ShortcutPreferences> => {
    const { error } = await context.supabase.from("user_global_preferences" as never).upsert(
      {
        user_id: context.userId,
        preference_key: SHORTCUT_PREFERENCE_KEY,
        preference_value: data,
        updated_at: new Date().toISOString(),
      } as never,
      { onConflict: "user_id,preference_key" } as never,
    );
    if (error) throw new Error(error.message);
    return data;
  });

export const getShortcutProfiles = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator(() => ({}))
  .handler(async ({ context }): Promise<ShortcutProfile[]> => {
    const { data, error } = await context.supabase
      .from("user_global_preferences" as never)
      .select("preference_value" as never)
      .eq("user_id" as never, context.userId as never)
      .eq("preference_key" as never, SHORTCUT_PROFILES_KEY as never)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data
      ? validateShortcutProfiles((data as { preference_value: unknown }).preference_value)
      : [];
  });

export const saveShortcutProfiles = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => validateShortcutProfiles(input))
  .handler(async ({ data, context }): Promise<ShortcutProfile[]> => {
    const { error } = await context.supabase.from("user_global_preferences" as never).upsert(
      {
        user_id: context.userId,
        preference_key: SHORTCUT_PROFILES_KEY,
        preference_value: data,
        updated_at: new Date().toISOString(),
      } as never,
      { onConflict: "user_id,preference_key" } as never,
    );
    if (error) throw new Error(error.message);
    return data;
  });
