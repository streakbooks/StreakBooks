import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { friendlyAuthError } from "@/lib/auth-helpers";
import { industryInput, type Industry } from "@/lib/platform/product-catalogue";
import { saveIndustry } from "@/lib/platform/product-catalogue.functions";

const fieldClass =
  "mt-1 flex h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function suggestIndustryCode(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return /^[a-z]/.test(slug) ? slug : slug ? `i_${slug}`.slice(0, 40) : "";
}

/**
 * Create an industry, or edit its name, description and order. Status changes are separate,
 * confirmed actions on the industry page. The server checks the version, code and audit reason.
 */
export function IndustryFormDialog({
  industry,
  onClose,
  onSaved,
}: {
  industry: Industry | null;
  onClose: () => void;
  onSaved: (code: string) => void | Promise<void>;
}) {
  const save = useServerFn(saveIndustry);
  const creating = industry === null;
  const [name, setName] = useState(industry?.name ?? "");
  const [code, setCode] = useState(industry?.code ?? "");
  const [codeEdited, setCodeEdited] = useState(false);
  const [description, setDescription] = useState(industry?.description ?? "");
  const [status, setStatus] = useState<"draft" | "active">("draft");
  const [sortOrder, setSortOrder] = useState(String(industry?.sortOrder ?? 100));
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    const parsed = industryInput.safeParse({
      code: industry ? industry.code : code,
      name,
      description,
      status: industry ? industry.status : status,
      sortOrder: /^\d+$/.test(sortOrder) ? Number(sortOrder) : -1,
      expectedVersion: industry ? industry.version : null,
      reason,
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(
        issue?.path[0] === "sortOrder"
          ? "Display order must be a whole number from 0 to 10000."
          : (issue?.message ?? "Check the form."),
      );
      return;
    }
    setPending(true);
    setError(null);
    try {
      const result = await save({ data: parsed.data });
      await onSaved(result.code);
    } catch (failure) {
      setError(friendlyAuthError(failure));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{industry ? `Edit ${industry.name}` : "New industry"}</DialogTitle>
          <DialogDescription>
            {creating
              ? "New industries start with every feature eligible. Restrict features on the industry page."
              : "Changes are recorded in the industry history with your reason."}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4 text-sm"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <fieldset className="grid gap-3">
            <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Identity
            </legend>
            <label>
              Name
              <Input
                className="mt-1"
                value={name}
                maxLength={80}
                required
                onChange={(event) => {
                  setName(event.target.value);
                  if (creating && !codeEdited) setCode(suggestIndustryCode(event.target.value));
                }}
              />
            </label>
            {creating ? (
              <label>
                Code
                <Input
                  className="mt-1 font-mono"
                  value={code}
                  maxLength={40}
                  required
                  onChange={(event) => {
                    setCodeEdited(true);
                    setCode(event.target.value.trim().toLowerCase());
                  }}
                />
                <span className="mt-1 block text-xs text-muted-foreground">
                  Permanent identifier. Lowercase letters, digits and underscores.
                </span>
              </label>
            ) : null}
            <label>
              Description
              <Textarea
                className="mt-1"
                rows={3}
                maxLength={500}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            </label>
          </fieldset>
          <fieldset className="grid gap-3 sm:grid-cols-2">
            <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Availability
            </legend>
            {creating ? (
              <label>
                Status
                <select
                  className={fieldClass}
                  value={status}
                  onChange={(event) =>
                    setStatus(event.target.value === "active" ? "active" : "draft")
                  }
                >
                  <option value="draft">Draft (not offered to customers)</option>
                  <option value="active">Active (customers can choose it)</option>
                </select>
              </label>
            ) : null}
            <label>
              Display order
              <Input
                className="mt-1"
                inputMode="numeric"
                value={sortOrder}
                onChange={(event) => setSortOrder(event.target.value.trim())}
              />
            </label>
          </fieldset>
          <label>
            Reason (recorded in the audit log)
            <Input
              className="mt-1"
              value={reason}
              maxLength={1000}
              required
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          {error ? (
            <p
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive-soft p-2 text-destructive-ink"
            >
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : creating ? "Create industry" : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
