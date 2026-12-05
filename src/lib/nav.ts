import {
  LayoutDashboard,
  Bell,
  Landmark,
  ReceiptText,
  ShoppingCart,
  Users,
  Package,
  BookOpen,
  BarChart3,
  Sparkles,
  Settings,
  LifeBuoy,
  Briefcase,
  Building2,
  HeartHandshake,
  LandPlot,
  Dumbbell,
  Handshake,
  Percent,
  FolderOpen,
  PiggyBank,
  Warehouse,
  WalletCards,
  HandCoins,
  Store,
  Code2,
  ContactRound,
  IdCard,
  MessageSquare,
  type LucideIcon,
} from "lucide-react";
import type { Permission } from "@/lib/permissions";

export type NavGroup =
  "overview" | "money" | "records" | "accounting" | "practice" | "tools" | "footer";

export type NavItem = {
  label: string;
  to: string;
  icon: LucideIcon;
  description: string;
  /** Sidebar section. Presentation only; the flat `navItems` order still drives search. */
  group: NavGroup;
  /** UI visibility hint only; server functions and RLS enforce access. */
  permission?: Permission;
};

/** Sidebar sections in display order. `overview` and `footer` render without a heading. */
export const NAV_GROUPS: { id: NavGroup; label: string | null }[] = [
  { id: "overview", label: null },
  { id: "money", label: "Money" },
  { id: "records", label: "Records" },
  { id: "accounting", label: "Accounting" },
  { id: "practice", label: "Practice" },
  { id: "tools", label: "Tools" },
  { id: "footer", label: null },
];

export const navItems: NavItem[] = [
  {
    label: "Point of Sale",
    to: "/pos",
    icon: Store,
    group: "money",
    permission: "pos.view",
    description: "Catalogue preview and register sessions",
  },
  {
    label: "Dashboard",
    to: "/",
    icon: LayoutDashboard,
    group: "overview",
    description: "Financial position at a glance",
  },
  {
    label: "Banking",
    to: "/banking",
    icon: Landmark,
    group: "money",
    permission: "banking.view",
    description: "Accounts and reconciliation",
  },
  {
    label: "Sales",
    to: "/sales",
    icon: ReceiptText,
    group: "money",
    permission: "sales.view",
    description: "Invoices and customer payments",
  },
  {
    label: "Purchases",
    to: "/purchases",
    icon: ShoppingCart,
    group: "money",
    permission: "purchases.view",
    description: "Bills, expenses and suppliers",
  },
  {
    label: "Expenses",
    to: "/expense-management",
    icon: HandCoins,
    group: "money",
    permission: "expenses.view",
    description: "Employee claims, receipts, approvals and reimbursements",
  },
  {
    label: "CRM",
    to: "/crm",
    icon: ContactRound,
    group: "records",
    permission: "crm.view",
    description: "Leads, pipelines and customer relationships",
  },
  {
    label: "Property Management",
    to: "/property-management",
    icon: Building2,
    group: "records",
    permission: "property.view",
    description: "Portfolios, owners, rentals and owner settlement",
  },
  {
    label: "Nonprofit",
    to: "/nonprofit",
    icon: HeartHandshake,
    group: "records",
    permission: "nonprofit.view",
    description: "Funds, donations, grants and programme accounting",
  },
  {
    label: "Real Estate",
    to: "/real-estate",
    icon: LandPlot,
    group: "records",
    permission: "realestate.view",
    description: "Development inventory, sales, collections and project costs",
  },
  {
    label: "Gym & Fitness",
    to: "/gym",
    icon: Dumbbell,
    group: "records",
    permission: "gym.view",
    description: "Memberships, scheduling, collections and deferred revenue",
  },
  {
    label: "Education",
    to: "/education",
    icon: BookOpen,
    group: "records",
    permission: "education.view",
    description: "Admissions, students and academic-year setup",
  },
  {
    label: "Contacts",
    to: "/contacts",
    icon: Users,
    group: "records",
    permission: "company.view",
    description: "Customers and suppliers",
  },
  {
    label: "Products & Services",
    to: "/products-services",
    icon: Package,
    group: "records",
    permission: "products.manage",
    description: "Items you sell and buy",
  },
  {
    label: "Accounting",
    to: "/accounting",
    icon: BookOpen,
    group: "accounting",
    permission: "accounting.view",
    description: "Chart of accounts, journals, ledger",
  },
  {
    label: "Messages",
    to: "/messages",
    icon: MessageSquare,
    group: "tools",
    permission: "messaging.view",
    description: "Direct messages, groups and transaction discussions",
  },
  {
    label: "Action Center",
    to: "/notifications",
    icon: Bell,
    group: "tools",
    description: "Actionable approvals, overdue invoices, bank and document alerts",
  },
  {
    label: "Files",
    to: "/files",
    icon: FolderOpen,
    group: "records",
    permission: "company.view",
    description: "Attachments and uploaded documents",
  },
  {
    label: "Budgets",
    to: "/budgets",
    icon: PiggyBank,
    group: "accounting",
    permission: "accounting.view",
    description: "Plan income and expenses by month",
  },
  {
    label: "Fixed assets",
    to: "/fixed-assets",
    icon: Warehouse,
    group: "accounting",
    permission: "accounting.view",
    description: "Asset register and depreciation",
  },
  {
    label: "HR",
    to: "/hr",
    icon: IdCard,
    group: "records",
    permission: "hr.view",
    description: "Workforce, leave, attendance and employee lifecycle",
  },
  {
    label: "Payroll",
    to: "/payroll",
    icon: WalletCards,
    group: "accounting",
    permission: "payroll.view",
    description: "Basic Global Payroll settings and processing",
  },
  {
    label: "Reports",
    to: "/reports",
    icon: BarChart3,
    group: "accounting",
    permission: "reports.view",
    description: "Reports Centre and financial statements",
  },
  {
    label: "Find an advisor",
    to: "/advisors",
    icon: Handshake,
    group: "practice",
    description: "Browse support plans and book an advisor consultation",
  },
  {
    label: "Accountant",
    to: "/accountant",
    icon: Briefcase,
    group: "practice",
    permission: "accounting.view",
    description: "Period-end checklist and review",
  },
  {
    label: "Firm",
    to: "/firm",
    icon: Building2,
    group: "practice",
    description: "Practice and client access",
  },
  {
    label: "Advisors admin",
    to: "/advisors-admin",
    icon: ContactRound,
    group: "practice",
    description: "Advisors inquiries, clients and delivery",
  },
  {
    label: "Advisor portal",
    to: "/advisors-portal",
    icon: Handshake,
    group: "practice",
    description: "Customer Advisors plan, appointments and documents",
  },
  {
    label: "App Store",
    to: "/app-store",
    icon: Store,
    group: "tools",
    permission: "appstore.view",
    description: "Integrations marketplace and connections",
  },
  {
    label: "Developer",
    to: "/developer",
    icon: Code2,
    group: "tools",
    permission: "developer.manage_apps",
    description: "Public API, OAuth apps and partner publishing",
  },
  {
    label: "AI Assistant",
    to: "/ai-assistant",
    icon: Sparkles,
    group: "tools",
    permission: "ai.use",
    description: "Accounting guidance and review",
  },
  {
    label: "Tax",
    to: "/tax",
    icon: Percent,
    group: "accounting",
    permission: "tax.settings",
    description: "Rates, codes and tax accounts",
  },
  {
    label: "Settings",
    to: "/settings",
    icon: Settings,
    group: "footer",
    permission: "company.settings.edit",
    description: "Organisation and preferences",
  },
  {
    label: "Help",
    to: "/help",
    icon: LifeBuoy,
    group: "footer",
    description: "Guides and support",
  },
];

export type GlobalNavEntry = { label: string; to: string; permission?: Permission };
export type GlobalNavMenu = {
  id: string;
  label: string;
  icon: LucideIcon;
  permission?: Permission;
  entries: readonly GlobalNavEntry[];
};

/** Primary horizontal navigation. Entries point only at implemented route paths. */
export const GLOBAL_NAV_MENUS: readonly GlobalNavMenu[] = [
  {
    id: "home",
    label: "Home",
    icon: LayoutDashboard,
    entries: [{ label: "Dashboard", to: "/" }],
  },
  {
    id: "sales",
    label: "Sales",
    icon: ReceiptText,
    permission: "sales.view",
    entries: [
      { label: "Overview", to: "/sales" },
      { label: "Invoices", to: "/sales/invoices" },
      { label: "Quotes", to: "/sales/quotes" },
      { label: "Sales orders", to: "/sales/orders" },
      { label: "Receipts", to: "/sales/receipts" },
      { label: "Credit notes", to: "/sales/credit-notes" },
      { label: "Recurring invoices", to: "/sales/recurring" },
      { label: "Customers", to: "/sales/customers" },
      { label: "Products & services", to: "/products-services", permission: "products.manage" },
      { label: "Point of Sale", to: "/pos", permission: "pos.view" },
    ],
  },
  {
    id: "purchases",
    label: "Purchases",
    icon: ShoppingCart,
    permission: "purchases.view",
    entries: [
      { label: "Overview", to: "/purchases" },
      { label: "Purchase requests", to: "/purchases/requisitions" },
      { label: "Requests for quotation", to: "/purchases/rfqs" },
      { label: "Bills", to: "/purchases/bills" },
      { label: "Purchase orders", to: "/purchases/orders" },
      { label: "Purchase agreements", to: "/purchases/agreements" },
      { label: "Supplier credits", to: "/purchases/credit-notes" },
      { label: "Recurring bills", to: "/purchases/recurring" },
      { label: "Supplier payments", to: "/purchases/payments" },
      { label: "Employee expenses", to: "/purchases/expenses" },
      { label: "Supplier statements", to: "/purchases/statements" },
      { label: "Suppliers", to: "/purchases/suppliers" },
      { label: "Supplier portal inbox", to: "/purchases/portal-inbox" },
      { label: "Purchase settings", to: "/purchases/settings" },
    ],
  },
  {
    id: "banking",
    label: "Banking",
    icon: Landmark,
    permission: "banking.view",
    entries: [
      { label: "Bank accounts", to: "/banking" },
      { label: "Transactions", to: "/banking/transactions" },
      { label: "Reconciliation", to: "/banking/reconcile" },
      { label: "Bank rules", to: "/banking/rules" },
      { label: "Cash coding", to: "/banking/cash-coding" },
      { label: "Bank transfers", to: "/banking/transfers" },
      { label: "Receive money", to: "/banking/receive-money" },
      { label: "Spend money", to: "/banking/spend-money" },
    ],
  },
  {
    id: "accounting",
    label: "Accounting",
    icon: BookOpen,
    permission: "accounting.view",
    entries: [
      { label: "Accounting overview", to: "/accounting" },
      { label: "Fixed assets", to: "/fixed-assets" },
      { label: "Budgets", to: "/budgets" },
      { label: "Recurring journals", to: "/recurring-journals" },
      { label: "Accountant", to: "/accountant" },
    ],
  },
  {
    id: "reporting",
    label: "Reporting",
    icon: BarChart3,
    permission: "reports.view",
    entries: [
      { label: "Reports centre", to: "/reports" },
      { label: "Expense reports", to: "/expense-management/reports", permission: "expenses.view" },
    ],
  },
  {
    id: "contacts",
    label: "Contacts",
    icon: Users,
    permission: "company.view",
    entries: [
      { label: "All contacts", to: "/contacts" },
      { label: "Customers", to: "/sales/customers", permission: "sales.view" },
      { label: "Suppliers", to: "/purchases/suppliers", permission: "purchases.view" },
      { label: "Customer relationships", to: "/crm", permission: "crm.view" },
    ],
  },
  {
    id: "payroll",
    label: "Payroll",
    icon: WalletCards,
    permission: "payroll.view",
    entries: [
      { label: "Overview", to: "/payroll" },
      { label: "Employees", to: "/payroll/employees" },
      { label: "Pay runs", to: "/payroll/runs" },
      { label: "Payslips", to: "/payroll/payslips" },
      { label: "Payments", to: "/payroll/payments" },
      { label: "Payroll reports", to: "/payroll/reports" },
      { label: "Payroll settings", to: "/payroll/settings" },
      { label: "People & HR", to: "/hr", permission: "hr.view" },
    ],
  },
  {
    id: "expenses",
    label: "Expenses",
    icon: HandCoins,
    permission: "expenses.view",
    entries: [
      { label: "Overview", to: "/expense-management" },
      { label: "My expenses", to: "/expense-management/my-expenses" },
      { label: "Claims", to: "/expense-management/claims" },
      { label: "Receipts & inbox", to: "/expense-management/receipts" },
      { label: "Approvals", to: "/expense-management/approvals" },
      { label: "Reimbursements", to: "/expense-management/reimbursements" },
      { label: "Mileage", to: "/expense-management/mileage" },
    ],
  },
  {
    id: "tax",
    label: "Tax",
    icon: Percent,
    permission: "tax.settings",
    entries: [{ label: "Tax workspace", to: "/tax" }],
  },
];


export type WorkflowNavGroup = { label: string | null; entries: GlobalNavEntry[] };

/**
 * Canonical workflow order for existing primary-menu destinations.
 * Grouping is presentation only: permission/feature filtering must happen first.
 * Unknown future routes are retained in an "Other" group, never silently dropped.
 */
const WORKFLOW_GROUPS: Readonly<Record<string, readonly (readonly [string | null, readonly string[]])[]>> = {
  home: [[null, ["/"]]],
  sales: [
    [null, ["/sales"]],
    ["Pre-sales", ["/sales/quotes", "/sales/orders"]],
    ["Invoicing", ["/sales/invoices", "/sales/recurring", "/sales/credit-notes"]],
    ["Collections", ["/sales/receipts", "/sales/statements", "/sales/reminders"]],
    ["Sales management", ["/sales/customers", "/products-services", "/pos"]],
    ["Configuration", ["/sales/settings"]],
  ],
  purchases: [
    [null, ["/purchases"]],
    ["Procurement", ["/purchases/requisitions", "/purchases/rfqs", "/purchases/agreements", "/purchases/orders"]],
    ["Bills & accounts payable", ["/purchases/bills", "/purchases/recurring", "/purchases/credit-notes"]],
    ["Payments & expenses", ["/purchases/payments", "/purchases/expenses", "/purchases/employee-expenses"]],
    ["Supplier management", ["/purchases/suppliers", "/purchases/statements", "/purchases/portal-inbox"]],
    ["Configuration", ["/purchases/settings"]],
  ],
  banking: [
    [null, ["/banking"]],
    ["Bank connections", ["/banking/feeds", "/banking/import"]],
    ["Transactions", ["/banking/transactions", "/banking/receive-money", "/banking/spend-money", "/banking/transfers", "/banking/money-documents"]],
    ["Processing & automation", ["/banking/rules", "/banking/cash-coding"]],
    ["Reconciliation", ["/banking/reconcile"]],
  ],
  accounting: [
    [null, ["/accounting"]],
    ["Journals & posting", ["/recurring-journals"]],
    ["Financial management", ["/fixed-assets", "/budgets", "/projects"]],
    ["Period-end review", ["/accountant"]],
  ],
  reporting: [
    [null, ["/reports"]],
    ["Operational reports", ["/expense-management/reports"]],
  ],
  contacts: [
    [null, ["/contacts"]],
    ["Relationships", ["/sales/customers", "/purchases/suppliers", "/crm"]],
  ],
  payroll: [
    [null, ["/payroll"]],
    ["Employees & pay setup", ["/payroll/employees", "/payroll/salary-structures", "/hr"]],
    ["Payroll processing", ["/payroll/runs", "/payroll/payslips"]],
    ["Payments", ["/payroll/payments"]],
    ["Compliance & reporting", ["/payroll/reports"]],
    ["Configuration", ["/payroll/settings"]],
  ],
  expenses: [
    [null, ["/expense-management"]],
    ["Capture & requests", ["/expense-management/receipts", "/expense-management/my-expenses"]],
    ["Claims & approvals", ["/expense-management/claims", "/expense-management/approvals"]],
    ["Travel & mileage", ["/expense-management/mileage"]],
    ["Payments & settlements", ["/expense-management/reimbursements"]],
  ],
  tax: [[null, ["/tax"]]],
};

export function groupWorkflowEntries(
  menuId: string,
  entries: readonly GlobalNavEntry[],
): WorkflowNavGroup[] {
  const remaining = [...entries];
  const groups: WorkflowNavGroup[] = [];
  for (const [label, paths] of WORKFLOW_GROUPS[menuId] ?? []) {
    const selected: GlobalNavEntry[] = [];
    for (const path of paths) {
      const index = remaining.findIndex((entry) => entry.to === path);
      if (index >= 0) selected.push(...remaining.splice(index, 1));
    }
    if (selected.length) groups.push({ label, entries: selected });
  }
  if (remaining.length) {
    const configuration = groups.findIndex((group) => group.label === "Configuration");
    groups.splice(configuration < 0 ? groups.length : configuration, 0, {
      label: groups.length ? "Other" : null,
      entries: remaining,
    });
  }
  return groups;
}

export function groupWorkspaceItems(items: readonly NavItem[]) {
  return NAV_GROUPS.flatMap(({ id, label }) => {
    const entries = items.filter((item) => item.group === id);
    return entries.length ? [{ id, label, entries }] : [];
  });
}

/** Core modules have a primary menu; all other workspaces remain in the launcher. */
export const LAUNCHER_NAV_ITEMS = navItems.filter(
  (item) => !GLOBAL_NAV_MENUS.some((menu) => menu.entries.some((entry) => entry.to === item.to)),
);

/** Permission-aware view models shared by the header, sidebar and launcher. */
export function visiblePrimaryNavigation(
  can: (permission: Permission) => boolean,
): GlobalNavMenu[] {
  return GLOBAL_NAV_MENUS.flatMap((menu) => {
    if (menu.permission && !can(menu.permission)) return [];
    const entries = menu.entries.filter((entry) => !entry.permission || can(entry.permission));
    return entries.length > 0 ? [{ ...menu, entries }] : [];
  });
}

export function visibleLauncherNavigation(can: (permission: Permission) => boolean): NavItem[] {
  return LAUNCHER_NAV_ITEMS.filter((item) => !item.permission || can(item.permission));
}
