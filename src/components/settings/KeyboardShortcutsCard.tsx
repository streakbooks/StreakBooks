import { useRef, useState } from "react";
import { KeyboardShortcutProfiles } from "./KeyboardShortcutProfiles";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { friendlyAuthError } from "@/lib/auth-helpers";
import { shortcutQueryKey, useShortcutPreferences } from "@/hooks/use-keyboard-shortcuts";
import { saveShortcutPreferences } from "@/lib/shortcuts/preferences.functions";
import {
  bindingFromEvent,
  editShortcutBinding,
  effectiveBindings,
  exportShortcuts,
  importShortcuts,
  resetCategory,
  SHORTCUT_ACTIONS,
  validatePreferences,
  type ShortcutId,
  type ShortcutPreferences,
} from "@/lib/shortcuts/keybindings";

export function KeyboardShortcutsCard({ userId }: { userId: string }) {
  const query = useShortcutPreferences(userId);
  const client = useQueryClient();
  const save = useServerFn(saveShortcutPreferences);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All");
  const [recording, setRecording] = useState<{ id: ShortcutId; previous: string | null } | null>(
    null,
  );
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const mutation = useMutation({
    mutationFn: (preferences: ShortcutPreferences) =>
      save({ data: { value: preferences, revision: query.data?.revision ?? null } }),
    onSuccess: (preferences) => {
      client.setQueryData(shortcutQueryKey(userId), preferences);
      toast.success("Keyboard shortcuts saved");
    },
    onError: (err) => {
      setError(friendlyAuthError(err));
      void query.refetch();
    },
  });
  function update(next: ShortcutPreferences, recover = false) {
    if ((!query.isSuccess && !recover) || mutation.isPending) return;
    setError("");
    try {
      mutation.mutate(validatePreferences(next));
      setRecording(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid shortcut.");
    }
  }
  const prefs = query.data?.value ?? {};
  const disabled = !query.isSuccess || query.data.invalid || mutation.isPending;
  const visibleActions = SHORTCUT_ACTIONS.filter(
    (action) =>
      (category === "All" || category === action.category) &&
      (
        action.label +
        " " +
        action.description +
        " " +
        effectiveBindings(prefs, action.id).join(" ")
      )
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Keyboard shortcuts</CardTitle>
        <CardDescription>
          Personalize supported shortcuts across your devices. Some combinations are reserved by
          your browser or operating system.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {query.isPending ? <p role="status">Loading shortcuts…</p> : null}
        {query.isError || query.data?.invalid ? (
          <div role="alert" className="flex flex-wrap items-center gap-2">
            Could not load saved shortcuts.
            <Button variant="outline" onClick={() => void query.refetch()}>
              Retry
            </Button>
            <Button
              variant="outline"
              disabled={mutation.isPending || !query.isSuccess}
              onClick={() => {
                if (window.confirm("Replace your saved shortcut preferences with defaults?"))
                  update({}, true);
              }}
            >
              Restore defaults
            </Button>
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <Input
            aria-label="Search keyboard shortcuts"
            placeholder="Search shortcuts…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="max-w-sm"
          />
          <Button variant="outline" disabled={disabled} onClick={() => update({})}>
            Reset defaults
          </Button>
          <Button
            variant="outline"
            disabled={disabled || category === "All"}
            onClick={() => {
              try {
                update(resetCategory(prefs, category));
              } catch (err) {
                setError(friendlyAuthError(err));
              }
            }}
          >
            Reset category
          </Button>
          <Button
            variant="outline"
            disabled={disabled}
            onClick={() => {
              const url = URL.createObjectURL(
                new Blob([exportShortcuts(prefs)], { type: "application/json" }),
              );
              const link = document.createElement("a");
              link.href = url;
              link.download = "streakbooks-keyboard-shortcuts.json";
              link.click();
              window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            }}
          >
            Export
          </Button>
          <Button variant="outline" disabled={disabled} onClick={() => fileInput.current?.click()}>
            Import
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={async (event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file || disabled) return;
              try {
                if (file.size > 65536) throw new Error("Shortcut file is too large.");
                const imported = importShortcuts(await file.text());
                if (
                  window.confirm(
                    "Replace your current keyboard shortcut preferences with this file?",
                  )
                )
                  update(imported);
              } catch (err) {
                setError(friendlyAuthError(err));
              }
            }}
          />
        </div>
        <KeyboardShortcutProfiles
          userId={userId}
          bindings={prefs}
          disabled={disabled}
          onApply={update}
        />
        <div className="flex flex-wrap gap-2" aria-label="Shortcut categories">
          {["All", ...new Set(SHORTCUT_ACTIONS.map((action) => action.category))].map((item) => (
            <Button
              key={item}
              size="sm"
              variant={category === item ? "default" : "outline"}
              aria-pressed={category === item}
              onClick={() => {
                setCategory(item);
                setRecording(null);
              }}
            >
              {item}
            </Button>
          ))}
        </div>
        {visibleActions.length === 0 ? (
          <p role="status" className="text-sm text-muted-foreground">
            No matching shortcuts.
          </p>
        ) : null}
        {visibleActions.map((action) => {
          const bindings = effectiveBindings(prefs, action.id);
          return (
            <section key={action.id} className="space-y-2 border-t pt-3">
              <div className="font-medium">{action.label}</div>
              <p className="text-sm text-muted-foreground">{action.description}</p>
              <div className="flex flex-wrap items-center gap-2">
                {bindings.length === 0 ? (
                  <span className="text-sm text-muted-foreground">Unassigned / disabled</span>
                ) : null}
                {bindings.map((binding) => (
                  <div key={binding} className="inline-flex items-center gap-1">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={disabled}
                      aria-label={`Edit ${binding} for ${action.label}`}
                      onClick={() => {
                        setRecording({ id: action.id, previous: binding });
                        setError("");
                      }}
                    >
                      {binding}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={disabled}
                      aria-label={`Remove ${binding} for ${action.label}`}
                      onClick={() =>
                        update({
                          ...prefs,
                          [action.id]: bindings.filter((item) => item !== binding),
                        })
                      }
                    >
                      ×
                    </Button>
                  </div>
                ))}
                <Button
                  variant="outline"
                  size="sm"
                  disabled={disabled || bindings.length >= 4}
                  onClick={() => {
                    setRecording({ id: action.id, previous: null });
                    setError("");
                  }}
                >
                  Add shortcut
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={disabled}
                  onClick={() => {
                    const next = { ...prefs };
                    delete next[action.id];
                    update(next);
                  }}
                >
                  Reset
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={disabled || !bindings.length}
                  onClick={() => update({ ...prefs, [action.id]: [] })}
                >
                  Disable
                </Button>
              </div>
              {recording?.id === action.id ? (
                <div className="flex items-center gap-2">
                  <Input
                    autoFocus
                    readOnly
                    data-shortcut-recorder=""
                    aria-label={`Record shortcut for ${action.label}`}
                    placeholder="Press a key combination…"
                    onKeyDown={(event) => {
                      if (event.key === "Tab") return;
                      event.preventDefault();
                      event.stopPropagation();
                      if (event.key === "Escape") {
                        setRecording(null);
                        return;
                      }
                      if (["Control", "Alt", "Shift", "Meta"].includes(event.key)) return;
                      const binding = bindingFromEvent(event.nativeEvent);
                      if (!binding) {
                        setError("Choose a supported, non-reserved modified letter shortcut.");
                        return;
                      }
                      try {
                        update(editShortcutBinding(prefs, action.id, recording.previous, binding));
                      } catch (err) {
                        setError(err instanceof Error ? err.message : "Invalid shortcut.");
                      }
                    }}
                  />
                  <Button variant="outline" onClick={() => setRecording(null)}>
                    Cancel
                  </Button>
                </div>
              ) : null}
            </section>
          );
        })}
        {mutation.isPending ? <p role="status">Saving shortcuts…</p> : null}
      </CardContent>
    </Card>
  );
}
