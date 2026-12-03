import type { SettingsPanelId } from "./panels";
import type { SettingsCategory } from "./registry";
import type { Permission } from "@/lib/permissions";
export type SettingsDestination = {
  panel?: SettingsPanelId | undefined;
  to: string;
  section?: SettingsCategory | undefined;
  from?: "sales" | "purchases" | undefined;
  search?: Record<string, unknown> | undefined;
  /** UI visibility hint; the linked route and its server functions enforce authorization. */
  permission?: Permission | undefined;
};
export type SettingsLink = SettingsDestination & { label: string; description: string };
/** Navigation only: every destination reuses an existing settings or setup screen. */
export const MODULE_SETTINGS_LINKS: Partial<Record<SettingsCategory, SettingsLink[]>> = {
  sales: [
    {
      label: "Invoice themes & branding",
      description: "Logos, document designs, PDF layouts and default themes.",
      to: "/documents/branding",
    },
    {
      label: "Document numbering",
      description: "Invoice, quote, credit note and receipt number sequences.",
      to: "/settings",
      section: "documents",
    },
    {
      label: "Invoice reminders",
      description: "Reminder schedules, delivery history and outstanding invoices.",
      to: "/sales/reminders",
    },
    {
      label: "Customer defaults",
      panel: "customer-defaults",
      description: "Contact numbering, payment terms, groups and tags.",
      to: "/contacts/settings",
    },
    {
      label: "Customer portal",
      description: "Customer access and self-service document preferences.",
      to: "/settings",
      section: "portals",
    },
  ],
  purchases: [
    {
      label: "Document numbering",
      description: "Bill, purchase order and supplier credit number sequences.",
      to: "/settings",
      section: "documents",
    },
    {
      label: "Supplier defaults",
      panel: "supplier-defaults",
      description: "Contact numbering, payment terms, groups and tags.",
      to: "/contacts/settings",
    },
    {
      label: "Purchases configuration",
      description: "Existing bill policies and purchase preferences.",
      to: "/settings",
      section: "purchases",
    },
    {
      label: "Supplier portal",
      description: "Supplier access and document submission preferences.",
      to: "/settings",
      section: "portals",
    },
  ],
  banking: [
    {
      label: "Bank rules",
      description: "Manage transaction categorisation rules.",
      to: "/banking/rules",
    },
    {
      label: "Bank connections",
      description: "Review available feeds and their connection status.",
      to: "/banking/feeds",
    },
    {
      label: "Bank statement imports",
      description: "Import statement files and map their columns.",
      to: "/banking/import",
    },
  ],
  contacts: [
    {
      label: "Contacts defaults",
      description: "Numbering, terms, groups and tags for customers and suppliers.",
      to: "/contacts/settings",
    },
    {
      label: "CRM settings",
      description: "Pipelines, territories, and CRM workspace preferences.",
      to: "/crm/settings",
    },
  ],
  integrations: [
    {
      label: "App Store",
      description: "Install and configure marketplace integrations.",
      to: "/app-store",
    },
    {
      label: "Developer portal",
      description: "API keys, OAuth apps and webhook diagnostics.",
      to: "/developer",
    },
    {
      label: "Messaging settings",
      description: "Channels, retention and collaboration preferences.",
      to: "/messages/settings",
    },
  ],
  documents: [
    {
      label: "Invoice themes & branding",
      description: "Create and manage document layouts and branding.",
      to: "/documents/branding",
    },
    {
      label: "Sales settings",
      description: "Payment terms, quotes, invoice notes and related sales settings.",
      to: "/sales/settings",
    },
    {
      label: "Purchases settings",
      description: "Supplier terms, bill policies and related purchase settings.",
      to: "/purchases/settings",
    },
  ],
};
export const WORKSPACE_SETTINGS: Array<{
  prefix: string;
  label: string;
  destination: SettingsDestination;
  pinned?: boolean | undefined;
  rootHasSettingsLink?: boolean | undefined;
}> = [
  // Keep contextual settings destinations in one place so every navigation layout can render
  // the same final settings shortcut for a workspace.
  {
    prefix: "/expense-management",
    label: "Expenses settings",
    destination: { to: "/expense-management/settings", permission: "expenses.admin" },
  },
  {
    prefix: "/crm",
    label: "CRM settings",
    destination: { to: "/crm/settings", permission: "crm.admin" },
  },
  {
    prefix: "/property-management",
    label: "Property management settings",
    destination: { to: "/property-management/settings", permission: "property.settings.manage" },
  },
  {
    prefix: "/nonprofit",
    label: "Nonprofit settings",
    destination: { to: "/nonprofit/settings", permission: "nonprofit.admin" },
  },
  {
    prefix: "/education",
    label: "Education settings",
    destination: {
      to: "/education",
      search: { section: "settings" },
      permission: "education.settings.manage",
    },
  },
  {
    prefix: "/real-estate",
    label: "Real Estate settings",
    destination: { to: "/real-estate/settings", permission: "realestate.admin" },
  },
  {
    prefix: "/gym",
    label: "Gym & Fitness settings",
    destination: { to: "/gym/settings", permission: "gym.admin" },
  },
  {
    prefix: "/hr",
    label: "People & HR settings",
    destination: { to: "/hr/settings", permission: "hr.settings.edit" },
  },
  {
    prefix: "/pos",
    label: "Point of Sale settings",
    destination: { to: "/pos/registers", permission: "pos.settings.manage" },
  },
  {
    prefix: "/sales",
    label: "Sales settings",
    destination: { to: "/sales/settings", permission: "company.settings.edit" },
    pinned: true,
  },
  {
    prefix: "/purchases",
    label: "Purchases settings",
    destination: { to: "/purchases/settings", permission: "company.settings.edit" },
    pinned: true,
  },
  {
    prefix: "/banking",
    label: "Banking settings",
    destination: { to: "/settings", section: "banking", permission: "company.settings.edit" },
    pinned: true,
  },
  {
    prefix: "/contacts",
    label: "Contacts settings",
    rootHasSettingsLink: true,
    destination: { to: "/contacts/settings", permission: "company.settings.edit" },
  },
  {
    prefix: "/accounting",
    label: "Accounting settings",
    destination: { to: "/settings", section: "accounting", permission: "company.settings.edit" },
  },
  {
    prefix: "/products-services",
    label: "Product settings",
    destination: { to: "/settings", section: "products", permission: "company.settings.edit" },
  },
  {
    prefix: "/reports",
    label: "Report settings",
    destination: { to: "/settings", section: "reports", permission: "company.settings.edit" },
  },
  {
    prefix: "/budgets",
    label: "Report settings",
    destination: { to: "/settings", section: "reports", permission: "company.settings.edit" },
  },
  {
    prefix: "/tax",
    label: "Tax settings",
    destination: { to: "/settings", section: "tax", permission: "tax.settings" },
  },
  {
    prefix: "/projects",
    label: "Tracking & project settings",
    destination: { to: "/settings", section: "dimensions", permission: "company.settings.edit" },
  },
  {
    prefix: "/files",
    label: "Document settings",
    destination: { to: "/settings", section: "documents", permission: "company.settings.edit" },
  },
  {
    prefix: "/notifications",
    label: "Notification settings",
    destination: {
      to: "/settings",
      section: "notifications",
      permission: "company.settings.edit",
    },
  },
  {
    prefix: "/messages",
    label: "Messaging settings",
    destination: { to: "/messages/settings", permission: "messaging.manage_settings" },
  },
  {
    prefix: "/app-store",
    label: "Integration settings",
    destination: {
      to: "/settings",
      section: "integrations",
      permission: "appstore.manage_connections",
    },
  },
  {
    prefix: "/developer",
    label: "API & integration settings",
    destination: {
      to: "/settings",
      section: "integrations",
      permission: "developer.manage_apps",
    },
  },
  {
    prefix: "/advisors-admin",
    label: "Firm management settings",
    destination: { to: "/advisors-admin/settings/services-pricing" },
  },
  {
    prefix: "/fixed-assets",
    label: "Accounting settings",
    destination: { to: "/settings", section: "accounting", permission: "company.settings.edit" },
  },
  {
    prefix: "/payroll",
    label: "Payroll settings",
    destination: { to: "/payroll/settings", permission: "payroll.settings.edit" },
  },
  {
    prefix: "/accountant",
    label: "Accounting settings",
    destination: { to: "/settings", section: "accounting", permission: "company.settings.edit" },
  },
  {
    prefix: "/firm",
    label: "Organisation access settings",
    destination: { to: "/settings", section: "users", permission: "company.settings.edit" },
  },
  {
    prefix: "/ai-assistant",
    label: "Automation settings",
    destination: { to: "/settings", section: "automation", permission: "company.settings.edit" },
  },
];
export function workspaceSettingsFor(pathname: string) {
  const path = pathname.split(/[?#]/, 1)[0]!.replace(/\/+$/, "") || "/";
  return WORKSPACE_SETTINGS.find((m) => path === m.prefix || path.startsWith(m.prefix + "/"));
}
