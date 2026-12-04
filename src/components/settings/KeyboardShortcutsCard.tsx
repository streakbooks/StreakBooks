import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { friendlyAuthError } from "@/lib/auth-helpers";
import { shortcutQueryKey, useShortcutPreferences } from "@/hooks/use-keyboard-shortcuts";
import { saveShortcutPreferences } from "@/lib/shortcuts/preferences.functions";
import { bindingFromEvent, effectiveBindings, SHORTCUT_ACTIONS, validatePreferences, type ShortcutId, type ShortcutPreferences } from "@/lib/shortcuts/keybindings";

export function KeyboardShortcutsCard({ userId }: { userId: string }) {
  const query = useShortcutPreferences(userId);
  const client = useQueryClient();
  const save = useServerFn(saveShortcutPreferences);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All");
  const [recording, setRecording] = useState<ShortcutId | null>(null);
  const [error, setError] = useState("");
  const mutation = useMutation({
    mutationFn: (preferences: ShortcutPreferences) => save({ data: preferences }),
    onSuccess: (preferences) => {
      client.setQueryData(shortcutQueryKey(userId), preferences);
      toast.success("Keyboard shortcuts saved");
    },
    onError: (err) => setError(friendlyAuthError(err)),
  });
  function update(next: ShortcutPreferences) {
    if (!query.isSuccess || mutation.isPending) return;
    setError("");
    try {
      mutation.mutate(validatePreferences(next));
      setRecording(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid shortcut.");
    }
  }
  const prefs = query.data ?? {};
  const disabled = !query.isSuccess || mutation.isPending;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Keyboard shortcuts</CardTitle>
        <CardDescription>
          Personalize supported shortcuts across your devices. Some combinations are reserved by your browser or operating system.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {query.isPending ? <p role="status">Loading shortcuts…</p> : null}
        {query.isError ? <div role="alert">Could not load shortcuts. <Button variant="outline" onClick={() => void query.refetch()}>Retry</Button></div> : null}
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <div className="flex flex-wrap items-center gap-2">
          <Input aria-label="Search keyboard shortcuts" placeholder="Search shortcuts…" value={search} onChange={(event) => setSearch(event.target.value)} className="max-w-sm" />
          <Button variant="outline" disabled={disabled} onClick={() => update({})}>Reset defaults</Button>
        </div>
        <div className="flex flex-wrap gap-2" aria-label="Shortcut categories">
          {["All", ...new Set(SHORTCUT_ACTIONS.map((action) => action.category))].map((item) => (
            <Button key={item} size="sm" variant={category === item ? "default" : "outline"} aria-pressed={category === item} onClick={() => { setCategory(item); setRecording(null); }}>{item}</Button>
          ))}
        </div>
        {SHORTCUT_ACTIONS.filter((action) => (category === "All" || category === action.category) && (action.label + " " + action.description + " " + effectiveBindings(prefs, action.id).join(" ")).toLowerCase().includes(search.trim().toLowerCase())).map((action) => {
          const bindings = effectiveBindings(prefs, action.id);
          return (
            <section key={action.id} className="space-y-2 border-t pt-3">
              <div className="font-medium">{action.label}</div>
              <p className="text-sm text-muted-foreground">{action.description}</p>
              <div className="flex flex-wrap items-center gap-2">
                {bindings.length === 0 ? <span className="text-sm text-muted-foreground">Disabled</span> : null}
                {bindings.map((binding) => (
                  <Button key={binding} variant="outline" size="sm" disabled={disabled} aria-label={`Remove ${binding} for ${action.label}`} onClick={() => update({ ...prefs, [action.id]: bindings.filter((item) => item !== binding) })}>{binding} ×</Button>
                ))}
                <Button variant="outline" size="sm" disabled={disabled || bindings.length >= 4} onClick={() => { setRecording(action.id); setError(""); }}>Add shortcut</Button>
                <Button variant="ghost" size="sm" disabled={disabled} onClick={() => { const next = { ...prefs }; delete next[action.id]; update(next); }}>Reset</Button>
                <Button variant="ghost" size="sm" disabled={disabled || !bindings.length} onClick={() => update({ ...prefs, [action.id]: [] })}>Disable</Button>
              </div>
              {recording === action.id ? (
                <div className="flex items-center gap-2">
                  <Input autoFocus readOnly data-shortcut-recorder="" aria-label={`Record shortcut for ${action.label}`} placeholder="Press a key combination…" onKeyDown={(event) => {
                    if (event.key === "Tab") return;
                    event.preventDefault();
                    event.stopPropagation();
                    if (event.key === "Escape") { setRecording(null); return; }
                    if (["Control", "Alt", "Shift", "Meta"].includes(event.key)) return;
                    const binding = bindingFromEvent(event.nativeEvent);
                    if (!binding) { setError("Choose a supported, non-reserved modified letter shortcut."); return; }
                    update({ ...prefs, [action.id]: [...bindings, binding] });
                  }} />
                  <Button variant="outline" onClick={() => setRecording(null)}>Cancel</Button>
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
