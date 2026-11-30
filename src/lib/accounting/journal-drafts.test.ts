import { describe, expect, it } from "vitest";
import {
  draftPostingBlockers,
  draftTotals,
  isDraftEventAction,
  readDraftLines,
} from "@/lib/accounting/journal-drafts";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

describe("journal draft helpers", () => {
  it("totals whole minor units exactly, beyond float precision", () => {
    const big = Number.MAX_SAFE_INTEGER;
    const totals = draftTotals([
      { accountId: A, description: "", debitMinor: big, creditMinor: 0 },
      { accountId: B, description: "", debitMinor: big, creditMinor: 0 },
      { accountId: A, description: "", debitMinor: 0, creditMinor: big },
    ]);
    expect(totals.debit).toBe(BigInt(big) * 2n);
    expect(totals.difference).toBe(BigInt(big));
    expect(totals.balanced).toBe(false);
  });

  it("lists every reason a draft cannot post yet", () => {
    expect(
      draftPostingBlockers([{ accountId: "", description: "", debitMinor: 100, creditMinor: 0 }]),
    ).toEqual([
      "Every line with an amount needs an account.",
      "Add at least two lines with amounts.",
      "Debits and credits must be equal.",
    ]);
    expect(
      draftPostingBlockers([
        { accountId: A, description: "", debitMinor: 100, creditMinor: 0 },
        { accountId: B, description: "", debitMinor: 0, creditMinor: 100 },
      ]),
    ).toEqual([]);
  });

  it("rejects stored lines it cannot read exactly instead of guessing", () => {
    expect(
      readDraftLines([
        { account_id: A, debit_minor: 1250, credit_minor: 0, description: "Boiler" },
        { account_id: B, debit_minor: 12.5, credit_minor: 0 },
        { account_id: B, debit_minor: -1, credit_minor: 0 },
        { account_id: B, debit_minor: "300", credit_minor: null },
        "not a line",
      ]),
    ).toEqual([
      { accountId: A, description: "Boiler", debitMinor: 1250, creditMinor: 0 },
      { accountId: B, description: "", debitMinor: 300, creditMinor: 0 },
    ]);
    expect(readDraftLines(null)).toEqual([]);
  });

  it("knows the audited draft actions", () => {
    expect(isDraftEventAction("posted")).toBe(true);
    expect(isDraftEventAction("reversed")).toBe(false);
  });
});
