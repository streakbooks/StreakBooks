// Deterministic browser fixtures. Production authorization and RPC tests are separate.
const scenario = () => new URLSearchParams(window.location.search);
export const useServerFn = <T>(fn: T): T => fn;
export const createMiddleware = (_options: unknown) => ({
  server: (handler: unknown) => handler,
});
export function createServerFn(_options: unknown) {
  let validate = (value: unknown) => value;
  const chain = {
    middleware: (_middleware: unknown[]) => chain,
    validator: (fn: (value: unknown) => unknown) => {
      validate = fn;
      return chain;
    },
    inputValidator: (fn: (value: unknown) => unknown) => {
      validate = fn;
      return chain;
    },
    handler:
      (fn: (args: { data: unknown; context: unknown }) => unknown) =>
      (args: { data: unknown; context: unknown }) =>
        fn({ ...args, data: validate(args.data) }),
  };
  return chain;
}
export function useActiveCompany() {
  return {
    company: {
      id: "fixture-company",
      name: "Acme Studio",
      base_currency: "GBP",
      role: "owner",
      country_code: "GB",
      permissions: ["purchases.payment", "accounts.manage"],
    },
    isPending: false,
  };
}
export function usePortal() {
  return {
    current: {
      membership_id: "fixture-membership",
      company_name: "Acme Studio",
      contact_name: "River & Co",
      currency: "GBP",
      locale: "en-GB",
      date_format: "DD/MM/YYYY",
      enabled: true,
    },
    memberships: [],
    isPending: false,
  };
}
export const supabase = { auth: { mfa: {}, getUser: async () => ({ data: { user: null } }) } };
let failed = false;
export async function listBills() {
  if (scenario().get("bills") === "error" && !failed) {
    failed = true;
    throw new Error("Bills are temporarily unavailable");
  }
  return {
    rows:
      scenario().get("bills") === "empty"
        ? []
        : [
            {
              id: "bill-one",
              contact_id: "supplier-one",
              contacts: { name: "Northfield" },
              bill_number: "BILL-100",
              supplier_invoice_number: "NF-100",
              due_date: "2026-11-04",
              currency_code: "GBP",
              total_minor: 1200,
              amount_paid_minor: 0,
              amount_credited_minor: 0,
            },
          ],
  };
}
export async function listPaymentAccounts() {
  if (scenario().get("accounts") === "error")
    throw new Error("Accounts are temporarily unavailable");
  return [
    {
      id: "bank-one",
      code: "1000",
      name: "Operating bank",
      kind: "bank",
      is_active: true,
      is_system: false,
      allow_direct_posting: true,
    },
  ];
}
export async function createBatchPayment() {
  throw new Error("Fixture prevents financial posting");
}
export async function getSupplierIntelligence() {
  return {
    contact: { id: "supplier-one", name: "Northfield", email: "north@example.test" },
    outstandingMinor: 1200,
    overdueMinor: 0,
    openBillCount: 1,
    availableCreditsMinor: 0,
    unappliedPrepaymentsMinor: 0,
    recentBills: [],
    credits: [],
    payments: [],
    openOrders: [],
    recentPayments: [],
    recentNotes: [],
  };
}
export async function getPortalInvoice() {
  const mode = scenario().get("checkout") ?? "instructions";
  return {
    invoice: {
      id: "invoice-one",
      invoice_number: "INV-100",
      invoice_date: "2026-11-04",
      due_date: "2026-11-30",
      currency_code: "GBP",
      total_minor: 1200,
      net_minor: 1000,
      tax_minor: 200,
      status: "authorised",
    },
    branding: {},
    lines: [],
    payable_minor: 1200,
    settlement_ready: scenario().get("settlement") !== "missing",
    checkout_mode: mode,
    checkout_live: scenario().get("live") === "true",
  };
}
export async function startPortalPayment() {
  throw new Error("Fixture prevents payment initiation");
}
export async function downloadPortalFile() {
  return {};
}
export async function getPortalHome() {
  return {};
}
export async function getPortalStatement() {
  return {};
}
export async function listPortalCredits() {
  return [];
}
export async function listPortalFiles() {
  return [];
}
export async function listPortalInvoices() {
  return [];
}
export async function listPortalMessages() {
  return [];
}
export async function listPortalNotifications() {
  return [];
}
export async function listPortalReceipts() {
  return [];
}
export async function postPortalMessage() {
  return {};
}
export async function uploadPortalFile() {
  return {};
}
export const RESPONSIBILITIES = ["bookkeeper", "reviewer", "relationship_manager"];
export async function listAssignableFirmMembers() {
  return [
    { user_id: "person-one", full_name: "Alex North", email: "alex@example.test" },
    { user_id: "person-two", full_name: "Maya River", email: "maya@example.test" },
  ];
}
export async function listCandidateFirmColleagues() {
  return [{ user_id: "candidate-one", full_name: "Sam Green", email: "sam@example.test" }];
}
export async function listFirmClientAssignments() {
  return [];
}
export async function addExistingFirmColleague() {
  throw new Error("Fixture prevents membership writes");
}
export async function removeFirmAssignment() {
  throw new Error("Fixture prevents membership writes");
}
export async function saveFirmAssignment() {
  throw new Error("Fixture prevents membership writes");
}

export const useCanDo = (_permission: string) => scenario().get("readonly") !== "true";
export async function getContactImportTemplate() {
  return { csv: "name,email\nExample,example@example.test" };
}
// Browser-local import response only; no contact record or remote write is made.
export async function importContactsCsv() {
  return {
    created: 1,
    skipped: 0,
    failed: 1,
    errors: [{ row: 3, message: "Email address is invalid" }],
  };
}

export function useCan() {
  return { can: useCanDo, role: "owner", ready: true };
}

// New unified portal messaging stays non-operational in this isolated UI fixture.
export async function listPortalMessagingDiscussion() {
  return [];
}

export async function portalOpenInvoiceDiscussion() {
  throw new Error("Fixture prevents portal messaging writes");
}
export async function portalSendMessagingMessage() {
  throw new Error("Fixture prevents portal messaging writes");
}

const chartAccounts = [
  { id: "cash", code: "1000", name: "Cash", parentId: null },
  { id: "operating", code: "1010", name: "Operating bank", parentId: "cash" },
  { id: "petty", code: "1020", name: "Petty cash", parentId: "cash" },
].map((account) => ({
  ...account,
  accountType: "asset",
  normalBalance: "debit",
  description: "",
  isActive: true,
  debitMinor: 1200,
  creditMinor: 0,
  ytdDebitMinor: 1200,
  ytdCreditMinor: 0,
  transactionCount: 1,
}));

export async function listChartAccounts() {
  return {
    accounts: chartAccounts,
    review: { misclassified: [], duplicates: [] },
    balanceLabel: "Financial year to date",
  };
}

export async function listTaxCodes() {
  return [];
}

// Account detail fixture: in-memory state only; restore flips a local flag, nothing is posted.
const detailState = { archived: false };
export async function getChartAccountDetail({ data }: { data: { accountId: string } }) {
  if (data.accountId === "missing") throw new Error("Account was not found.");
  const archived =
    scenario().get("archived") === "true" ? !detailState.archived : detailState.archived;
  return {
    account: {
      id: data.accountId,
      code: "1010",
      name: "Operating bank",
      description: "Main operating account",
      accountType: "asset",
      accountKind: "bank",
      subtype: "bank",
      normalBalance: "debit",
      parentId: "cash",
      isHeader: false,
      isSystem: false,
      isPostable: true,
      isControl: false,
      isActive: !archived,
      isLocked: false,
      defaultTaxCodeId: null,
      currencyCode: "",
      isPaymentEnabled: true,
      showOnDashboardWatchlist: false,
      showInExpenseClaims: false,
      bankName: "Example Bank",
      accountNumberMasked: "•••• 4321",
      detailType: "",
      systemKey: "",
      debitMinor: 250000,
      creditMinor: 40000,
      ytdDebitMinor: 150000,
      ytdCreditMinor: 40000,
      transactionCount: 3,
    },
    archivedAt: archived ? "2026-11-20T10:00:00.000Z" : null,
    createdAt: "2026-01-04T09:00:00.000Z",
    updatedAt: "2026-11-02T12:30:00.000Z",
    parent: { id: "cash", code: "1000", name: "Cash", isActive: true },
    children: [],
    taxCodeName: null,
    baseCurrency: "GBP",
    balanceMinor: 210000,
    fiscalYear: { start: "2026-01-01", end: "2026-12-31" },
    history: [
      {
        id: "h2",
        action: "UPDATE",
        actorName: "Priya Shah",
        createdAt: "2026-11-02T12:30:00.000Z",
        changes: [
          { field: "description", label: "Description", from: "—", to: "Main operating account" },
        ],
      },
      {
        id: "h1",
        action: "INSERT",
        actorName: "Priya Shah",
        createdAt: "2026-01-04T09:00:00.000Z",
        changes: [],
      },
    ],
    historyTruncated: false,
  };
}
export async function getChartAccountActivity({
  data,
}: {
  data: { from: string; to: string; page: number };
}) {
  const empty = scenario().get("activity") === "empty";
  const all = empty
    ? []
    : Array.from({ length: 30 }, (_, i) => ({
        lineId: `line-${i}`,
        journalId: `journal-${i}`,
        journalNumber: 100 + i,
        date: `2026-0${1 + (i % 9)}-1${i % 10}`,
        memo: `Receipt ${i + 1}`,
        description: "",
        sourceType: "manual",
        debitMinor: 5000,
        creditMinor: 0,
        runningBalanceMinor: 60000 + (i + 1) * 5000,
      }));
  const pageSize = 25;
  return {
    openingBalanceMinor: 60000,
    closingBalanceMinor: 60000 + all.length * 5000,
    totalCount: all.length,
    page: data.page,
    pageSize,
    rows: all.slice(data.page * pageSize, data.page * pageSize + pageSize),
  };
}
export async function restoreChartAccount() {
  detailState.archived = !detailState.archived;
  return { ok: true as const };
}

async function isolatedChartMutation() {
  throw new Error("The chart fixture does not write to a ledger.");
}

export {
  isolatedChartMutation as ensureLedgerMasters,
  isolatedChartMutation as archiveChartAccount,
  isolatedChartMutation as copyChartAccounts,
  isolatedChartMutation as importChartAccounts,
  isolatedChartMutation as mergeChartAccounts,
  isolatedChartMutation as previewMergeChartAccounts,
  isolatedChartMutation as saveChartAccount,
  isolatedChartMutation as suggestChartAccount,
};

// Journal editor fixture accounts (accounting.functions is aliased to this module).
export async function listAccounts() {
  return [
    {
      id: "rent",
      code: "6100",
      name: "Rent",
      is_postable: true,
      is_active: true,
      account_type: "expense",
      account_kind: "expense",
    },
    {
      id: "accruals",
      code: "2300",
      name: "Accruals",
      is_postable: true,
      is_active: true,
      account_type: "liability",
      account_kind: "current_liability",
    },
  ];
}
export async function postManualJournal() {
  throw new Error("The fixture posts only through drafts.");
}
