/**
 * One mapping from a document/record status string to a display label and a colour tone.
 * Pure presentation: it never decides what a status IS, only how it looks, so every list and
 * detail page shows "Awaiting payment" or "Overdue" in the same colour and words.
 */

/**
 * Semantic presentation tones (Batch 29):
 * - neutral: draft / void / inactive
 * - warning: pending / awaiting attention (amber)
 * - info: approved / sent / partially paid / connected (blue)
 * - success: paid / active positive completion (green)
 * - complete: reconciled / settled / processing-complete (teal)
 * - danger: overdue / rejected / failed (red)
 * - ai: AI suggestions only — never document money lifecycle
 */
export type StatusTone = "neutral" | "warning" | "info" | "success" | "complete" | "danger" | "ai";

export type StatusDisplay = {
  label: string;
  tone: StatusTone;
  /** Voided documents are drawn struck-through so they are never mistaken for live ones. */
  muted?: boolean;
};

const MAP: Record<string, StatusDisplay> = {
  draft: { label: "Draft", tone: "neutral" },
  submitted: { label: "Awaiting approval", tone: "warning" },
  awaiting_approval: { label: "Awaiting approval", tone: "warning" },
  pending: { label: "Pending", tone: "warning" },
  authorised: { label: "Awaiting payment", tone: "info" },
  awaiting_payment: { label: "Awaiting payment", tone: "info" },
  approved: { label: "Approved", tone: "info" },
  partly_paid: { label: "Partly paid", tone: "info" },
  paid: { label: "Paid", tone: "success" },
  overdue: { label: "Overdue", tone: "danger" },
  void: { label: "Void", tone: "neutral", muted: true },
  voided: { label: "Void", tone: "neutral", muted: true },
  // Quotes
  sent: { label: "Sent", tone: "info" },
  accepted: { label: "Accepted", tone: "success" },
  declined: { label: "Declined", tone: "danger" },
  expired: { label: "Expired", tone: "warning" },
  converted: { label: "Converted", tone: "neutral" },
  // Banking, records
  uncategorised: { label: "For review", tone: "warning" },
  matched: { label: "Matched", tone: "info" },
  excluded: { label: "Excluded", tone: "neutral", muted: true },
  reconciled: { label: "Reconciled", tone: "complete" },
  unreconciled: { label: "Unreconciled", tone: "warning" },
  posted: { label: "Posted", tone: "success" },
  partially_paid: { label: "Partially paid", tone: "info" },
  partially_reconciled: { label: "Partially reconciled", tone: "info" },
  in_progress: { label: "In progress", tone: "info" },
  processing: { label: "Processing", tone: "info" },
  calculated: { label: "Calculated", tone: "info" },
  reviewed: { label: "Reviewed", tone: "warning" },
  payment_initiated: { label: "Payment initiated", tone: "info" },
  partially_settled: { label: "Partially settled", tone: "info" },
  issued: { label: "Issued", tone: "info" },
  verified: { label: "Verified", tone: "success" },
  unverified: { label: "Unverified", tone: "warning" },
  disposed: { label: "Disposed", tone: "neutral", muted: true },
  not_acquired: { label: "Future purchase", tone: "neutral" },
  terminated: { label: "Terminated", tone: "neutral", muted: true },
  due: { label: "Due", tone: "warning" },
  awaiting_signature: { label: "Awaiting signature", tone: "warning" },
  awaiting_client: { label: "Awaiting client", tone: "warning" },
  open: { label: "Open", tone: "info" },
  resolved: { label: "Resolved", tone: "complete" },
  delivered: { label: "Delivered", tone: "complete" },
  confirmed: { label: "Confirmed", tone: "info" },
  partially_completed: { label: "Partially completed", tone: "info" },
  validated: { label: "Validated for review", tone: "ai" },
  invalid: { label: "Invalid", tone: "danger" },
  applied: { label: "Applied", tone: "complete" },
  pending_review: { label: "Pending review", tone: "warning" },
  completed: { label: "Completed", tone: "complete" },
  complete: { label: "Complete", tone: "complete" },
  settled: { label: "Settled", tone: "complete" },
  suggested: { label: "AI suggestion", tone: "ai" },
  ai_suggested: { label: "AI suggestion", tone: "ai" },
  ai_review: { label: "AI review", tone: "ai" },
  failed: { label: "Failed", tone: "danger" },
  error: { label: "Error", tone: "danger" },
  cancelled: { label: "Cancelled", tone: "neutral", muted: true },
  canceled: { label: "Cancelled", tone: "neutral", muted: true },
  inactive: { label: "Inactive", tone: "neutral", muted: true },
  not_started: { label: "Not started", tone: "neutral" },
  awaiting_review: { label: "Awaiting review", tone: "warning" },
  awaiting_reimbursement: { label: "Awaiting reimbursement", tone: "warning" },
  reimbursed: { label: "Reimbursed", tone: "complete" },
  partially_approved: { label: "Partially approved", tone: "info" },
  reversed: { label: "Reversed", tone: "neutral", muted: true },
  rejected: { label: "Rejected", tone: "danger" },
  active: { label: "Active", tone: "success" },
  paused: { label: "Paused", tone: "neutral" },
  // App Store connections and explicit health states, supplied by authorised backend records.
  // A connected connection is not evidence of a successful sync or healthy integration.
  connected: { label: "Connected", tone: "info" },
  disconnected: { label: "Disconnected", tone: "neutral", muted: true },
  healthy: { label: "Healthy", tone: "success" },
  degraded: { label: "Degraded", tone: "warning" },
  unhealthy: { label: "Unhealthy", tone: "danger" },
  unknown: { label: "Unknown", tone: "neutral" },
  archived: { label: "Archived", tone: "neutral", muted: true },
  locked: { label: "Locked", tone: "neutral" },
  scheduled: { label: "Scheduled", tone: "info" },
  synced: { label: "Synced", tone: "success" },
  needs_attention: { label: "Needs attention", tone: "warning" },
  // Platform subscriptions and provider payments (persisted values only).
  trialing: { label: "Trial", tone: "info" },
  past_due: { label: "Payment overdue", tone: "danger" },
  complimentary: { label: "Complimentary", tone: "info" },
  succeeded: { label: "Succeeded", tone: "success" },
  partially_refunded: { label: "Partially refunded", tone: "warning" },
  refunded: { label: "Refunded", tone: "neutral" },
  partially_credited: { label: "Partially credited", tone: "warning" },
  credited: { label: "Credited", tone: "neutral" },
};

/** "partly_paid" -> "Partly paid" for statuses we have no explicit entry for. */
export function humanizeStatus(raw: string): string {
  const s = raw.replace(/[_-]+/g, " ").trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : "—";
}

/**
 * Display for a status string. Matching is case/space/underscore-insensitive
 * ("Awaiting payment" and "awaiting_payment" are the same). Unknown statuses render neutral
 * with a humanised label rather than guessing a meaning.
 */
export function statusDisplay(status: string | null | undefined): StatusDisplay {
  if (!status) return { label: "—", tone: "neutral" };
  const key = status
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  return MAP[key] ?? { label: humanizeStatus(status), tone: "neutral" };
}

/**
 * Invoice/bill status, promoting an unpaid authorised/part-paid document past its due date
 * to "overdue". `today` and `dueDate` are ISO dates (YYYY-MM-DD); ISO strings compare correctly.
 */
export function effectiveStatus(
  status: string,
  dueDate: string | null | undefined,
  today: string,
): string {
  const open = status === "authorised" || status === "partly_paid" || status === "awaiting_payment";
  if (open && dueDate && dueDate < today) return "overdue";
  return status;
}
