import { createFileRoute } from "@tanstack/react-router";
import { MoneyDocumentPanel } from "@/components/create-new/MoneyDocumentPanel";
import { BankAccountStep } from "@/screens/banking/bank-account-step";

/**
 * Canonical Banking Receive Money entry.
 * Posts via existing `saveMoneyDocument` / `receive_money` engine — no duplicate ledger path.
 */
export const Route = createFileRoute("/_authenticated/banking/receive-money")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { bankAccountId?: string; returnTo?: string } => {
    const raw = search["bankAccountId"];
    const returnTo = search["returnTo"];
    if (typeof raw === "string" && /^[0-9a-f-]{36}$/i.test(raw)) {
      return {
        bankAccountId: raw,
        ...(typeof returnTo === "string" && returnTo.startsWith("/") && !returnTo.startsWith("//")
          ? { returnTo }
          : {}),
      };
    }
    return typeof returnTo === "string" && returnTo.startsWith("/") && !returnTo.startsWith("//")
      ? { returnTo }
      : {};
  },
  head: () => ({ meta: [{ title: "Receive money — StreakBooks" }] }),
  component: ReceiveMoneyRoute,
});

function ReceiveMoneyRoute() {
  const { bankAccountId, returnTo } = Route.useSearch();
  if (!bankAccountId) return <BankAccountStep kind="receive" {...(returnTo ? { returnTo } : {})} />;
  return (
    <MoneyDocumentPanel
      kind="receive_money"
      {...(bankAccountId ? { initialBankAccountId: bankAccountId } : {})}
      {...(returnTo ? { returnTo } : {})}
    />
  );
}
