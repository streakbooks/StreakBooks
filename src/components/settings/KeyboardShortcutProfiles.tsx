import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { friendlyAuthError } from "@/lib/auth-helpers";
import { getShortcutProfiles, saveShortcutProfiles } from "@/lib/shortcuts/preferences.functions";
import {
  MAX_SHORTCUT_PROFILES,
  validateShortcutProfiles,
  type ShortcutProfile,
} from "@/lib/shortcuts/profiles";
import type { ShortcutPreferences } from "@/lib/shortcuts/keybindings";

export function KeyboardShortcutProfiles({
  userId,
  bindings,
  disabled,
  onApply,
}: {
  userId: string;
  bindings: ShortcutPreferences;
  disabled: boolean;
  onApply: (bindings: ShortcutPreferences) => void;
}) {
  const client = useQueryClient();
  const get = useServerFn(getShortcutProfiles);
  const save = useServerFn(saveShortcutProfiles);
  const queryKey = ["keyboard-shortcut-profiles", userId] as const;
  const query = useQuery({ queryKey, queryFn: () => get({ data: {} }) });
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const mutation = useMutation({
    mutationFn: (profiles: ShortcutProfile[]) =>
      save({ data: { value: profiles, revision: query.data?.revision ?? null } }),
    onSuccess: (profiles) => {
      client.setQueryData(queryKey, profiles);
      setName("");
      toast.success("Shortcut profiles saved");
    },
    onError: (err) => {
      setError(friendlyAuthError(err));
      void query.refetch();
    },
  });
  const profiles = query.data?.value ?? [];
  const busy = disabled || !query.isSuccess || query.data.invalid || mutation.isPending;
  function update(next: ShortcutProfile[]) {
    if (busy) return;
    setError("");
    try {
      mutation.mutate(validateShortcutProfiles(next));
    } catch (err) {
      setError(friendlyAuthError(err));
    }
  }
  return (
    <section className="space-y-3 rounded-lg border p-3" aria-label="Custom shortcut profiles">
      <h3 className="text-sm font-medium">Shortcut profiles</h3>
      <p className="text-xs text-muted-foreground">
        Save named snapshots of your current shortcuts and apply them on another device. Applying a
        profile replaces the active bindings; later edits do not change saved snapshots.
      </p>
      {query.isPending ? <p role="status">Loading profiles…</p> : null}
      {query.isError || query.data?.invalid ? (
        <div role="alert">
          Could not load profiles.{" "}
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            Retry
          </Button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && name.trim()) update([...profiles, { name, bindings }]);
        }}
      >
        <Input
          aria-label="New profile name"
          placeholder="e.g. Bookkeeper"
          maxLength={60}
          value={name}
          onChange={(event) => setName(event.target.value)}
          className="max-w-xs"
          disabled={busy}
        />
        <Button
          type="submit"
          variant="outline"
          size="sm"
          disabled={busy || !name.trim() || profiles.length >= MAX_SHORTCUT_PROFILES}
        >
          Save current as profile
        </Button>
      </form>
      {query.isSuccess && !profiles.length ? (
        <p className="text-xs text-muted-foreground">No saved profiles.</p>
      ) : null}
      {profiles.map((profile) => (
        <div key={profile.name} className="flex flex-wrap items-center gap-2 border-t pt-2">
          <span className="min-w-0 flex-1 break-all text-sm">{profile.name}</span>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => {
              if (window.confirm("Replace your current shortcuts with this profile?"))
                onApply(profile.bindings);
            }}
          >
            Apply
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              if (window.confirm("Replace the saved profile with your current shortcuts?"))
                update(
                  profiles.map((item) =>
                    item.name === profile.name ? { ...item, bindings } : item,
                  ),
                );
            }}
          >
            Update
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              if (window.confirm("Delete this saved shortcut profile?"))
                update(profiles.filter((item) => item.name !== profile.name));
            }}
          >
            Delete
          </Button>
        </div>
      ))}
      {mutation.isPending ? <p role="status">Saving profiles…</p> : null}
    </section>
  );
}
