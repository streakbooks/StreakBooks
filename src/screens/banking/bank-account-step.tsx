import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { ArrowRight, Landmark } from "lucide-react";
import { useActiveCompany } from "@/hooks/use-active-company";
import { listBankAccounts } from "@/lib/banking/banking.functions";
import { LoadingState, EmptyState } from "@/components/common/states";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { Button } from "@/components/ui/button";
import { Link } from "@tanstack/react-router";
import { TransactionWorkspace } from "@/components/workspace/TransactionWorkspace";

/** First step of the bank-owned spend/receive transaction flow. */
export function BankAccountStep({
  kind,
  returnTo,
}: {
  kind: "spend" | "receive";
  returnTo?: string;
}) {
  const { company } = useActiveCompany();
  const companyId = company?.id;
  const navigate = useNavigate();
  const fetchAccounts = useServerFn(listBankAccounts);
  const query = useQuery({
    queryKey: ["bank-accounts", companyId],
    enabled: Boolean(companyId),
    queryFn: () => fetchAccounts({ data: { companyId: companyId! } }),
  });
  if (!companyId) return <EmptyState title="No organisation" description="Select a company." />;
  if (query.isPending) return <LoadingState />;
  if (query.isError)
    return <QueryErrorState queries={[query]} title="Could not load bank accounts" />;
  const accounts = query.data ?? [];
  const label = kind === "spend" ? "Spend money" : "Receive money";
  return (
    <TransactionWorkspace
      fullScreen
      title={`Choose a bank account for ${label.toLowerCase()}`}
      description="Select the account first. The next step opens the full transaction form with this account selected."
      breadcrumbs={[{ label: "Banking", to: "/banking" }, { label }]}
    >
      <div className="mx-auto flex min-h-[65vh] w-full max-w-4xl flex-col gap-6 py-6">
        {accounts.length ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {accounts.map((account) => (
              <Button
                key={account.id}
                type="button"
                variant="outline"
                className="h-auto min-h-24 justify-between whitespace-normal p-4 text-left"
                onClick={() => {
                  const to = kind === "spend" ? "/banking/spend-money" : "/banking/receive-money";
                  void navigate({
                    to: to as never,
                    search: {
                      bankAccountId: account.id,
                      ...(returnTo ? { returnTo } : {}),
                    } as never,
                  });
                }}
              >
                <span className="flex items-start gap-3">
                  <Landmark className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
                  <span className="grid gap-1">
                    <span className="font-semibold">{account.name}</span>
                    <span className="text-sm text-muted-foreground">
                      {account.accounts?.code ? `${account.accounts.code} · ` : ""}
                      {account.currency_code}
                    </span>
                  </span>
                </span>
                <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
              </Button>
            ))}
          </div>
        ) : (
          <EmptyState
            title="No active bank accounts"
            description="Add or activate a bank account in Banking before recording this transaction."
            action={
              <Button asChild variant="outline">
                <Link to="/banking">Back to Banking</Link>
              </Button>
            }
          />
        )}
      </div>
    </TransactionWorkspace>
  );
}
