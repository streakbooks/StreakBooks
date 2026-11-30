# StreakBooks — Screen inventory

> **Generated** 2026-11-30 from `src/routes/**` on `main` @ `1c2d46f` (209 route files; `/accounting/accounts/:accountId` added 2026-11-30) and `src/lib/modules/registry.ts`. Regenerate when routes change; do not hand-edit the tables.
>
> A route existing is **not** evidence that its workflow is complete — see [PRODUCT_MODULE_INVENTORY.md](./PRODUCT_MODULE_INVENTORY.md) for status. `Auth` = inside the `_authenticated` gate (UI gate only; data access is enforced by `requireSupabaseAuth` and RLS). `:param` = dynamic segment.

## Index

| Group                 | Routes | Registry module      | Registry status | In-page tabs                                                                                                                   |
| --------------------- | ------ | -------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `(home)`              | 2      | dashboard            | partial         | —                                                                                                                              |
| `accountant`          | 1      | accountant           | partial         | overview, client-work, workpapers, journals, reconciliation, period-close, tax-adjustments                                     |
| `accounting`          | 3      | accounting           | partial         | coa, industry, journals, post, periods, close, health, exceptions, conversion, fx, corrections, deferrals, cash-classification |
| `advisors`            | 8      | advisors-marketplace | partial         | —                                                                                                                              |
| `advisors-admin`      | 13     | advisors-admin       | partial         | —                                                                                                                              |
| `advisors-portal`     | 6      | advisors-portal      | partial         | —                                                                                                                              |
| `ai-assistant`        | 1      | ai-assistant         | partial         | —                                                                                                                              |
| `app-store`           | 3      | app-store            | partial         | —                                                                                                                              |
| `auth`                | 4      | auth                 | partial         | —                                                                                                                              |
| `banking`             | 16     | banking              | in-progress     | —                                                                                                                              |
| `budgets`             | 2      | budgets              | in-progress     | —                                                                                                                              |
| `contacts`            | 6      | contacts             | in-progress     | all, customers, suppliers, both, recent, updated, inactive, archived                                                           |
| `crm`                 | 3      | crm                  | in-progress     | —                                                                                                                              |
| `developer`           | 2      | developer            | partial         | —                                                                                                                              |
| `documents`           | 2      | —                    | —               | —                                                                                                                              |
| `expense-management`  | 3      | expense-management   | in-progress     | —                                                                                                                              |
| `files`               | 1      | files                | in-progress     | —                                                                                                                              |
| `firm`                | 1      | firm                 | partial         | —                                                                                                                              |
| `firm-invite`         | 1      | —                    | —               | —                                                                                                                              |
| `fixed-assets`        | 2      | fixed-assets         | partial         | dashboard, register, depreciation, types, bill-review, reconciliation                                                          |
| `forgot-password`     | 1      | —                    | —               | —                                                                                                                              |
| `help`                | 1      | help                 | partial         | —                                                                                                                              |
| `hr`                  | 3      | hr                   | in-progress     | —                                                                                                                              |
| `imports`             | 1      | —                    | —               | —                                                                                                                              |
| `invite`              | 1      | —                    | —               | —                                                                                                                              |
| `messages`            | 2      | messages             | in-progress     | —                                                                                                                              |
| `nonprofit`           | 2      | nonprofit            | in-progress     | —                                                                                                                              |
| `notifications`       | 1      | action-center        | partial         | —                                                                                                                              |
| `onboarding`          | 1      | onboarding           | partial         | —                                                                                                                              |
| `payroll`             | 12     | payroll              | partial         | —                                                                                                                              |
| `platform`            | 5      | platform             | partial         | —                                                                                                                              |
| `portal`              | 19     | —                    | —               | —                                                                                                                              |
| `pos`                 | 2      | pos                  | in-progress     | —                                                                                                                              |
| `pricing`             | 2      | —                    | —               | —                                                                                                                              |
| `products-services`   | 2      | products-services    | in-progress     | —                                                                                                                              |
| `profile`             | 1      | profile              | partial         | —                                                                                                                              |
| `projects`            | 1      | projects             | partial         | —                                                                                                                              |
| `property-management` | 2      | property-management  | in-progress     | —                                                                                                                              |
| `purchases`           | 31     | purchases            | in-progress     | —                                                                                                                              |
| `real-estate`         | 2      | real-estate          | in-progress     | —                                                                                                                              |
| `recurring-journals`  | 1      | —                    | —               | —                                                                                                                              |
| `reports`             | 3      | reports              | partial         | standard, home, custom, management, packs, adviser, drafts, published, archived, schedules, templates                          |
| `reset-password`      | 1      | —                    | —               | —                                                                                                                              |
| `sales`               | 29     | sales                | in-progress     | —                                                                                                                              |
| `settings`            | 2      | settings             | partial         | —                                                                                                                              |
| `share`               | 1      | —                    | —               | —                                                                                                                              |
| `tax`                 | 1      | tax                  | partial         | overview, registration, returns, rates, codes, mappings, packs                                                                 |

## `(home)`

| URL | Auth | Route file                            |
| --- | ---- | ------------------------------------- |
| `/` | yes  | `src/routes/_authenticated/index.tsx` |
| `/` | yes  | `src/routes/_authenticated/route.tsx` |

## `accountant`

| URL           | Auth | Route file                                 |
| ------------- | ---- | ------------------------------------------ |
| `/accountant` | yes  | `src/routes/_authenticated/accountant.tsx` |

## `accounting`

| URL                               | Auth | Route file                                                     |
| --------------------------------- | ---- | -------------------------------------------------------------- |
| `/accounting`                     | yes  | `src/routes/_authenticated/accounting.tsx`                     |
| `/accounting/accounts/:accountId` | yes  | `src/routes/_authenticated/accounting/accounts.$accountId.tsx` |
| `/accounting/journals/new`        | yes  | `src/routes/_authenticated/accounting/journals.new.tsx`        |

## `advisors`

| URL                               | Auth   | Route file                                      |
| --------------------------------- | ------ | ----------------------------------------------- |
| `/advisors`                       | public | `src/routes/advisors.tsx`                       |
| `/advisors_/:serviceCode`         | public | `src/routes/advisors_.$serviceCode.tsx`         |
| `/advisors_/agreement/:token`     | public | `src/routes/advisors_.agreement.$token.tsx`     |
| `/advisors_/book`                 | public | `src/routes/advisors_.book.tsx`                 |
| `/advisors_/checkout`             | public | `src/routes/advisors_.checkout.tsx`             |
| `/advisors_/manage/:manageToken`  | public | `src/routes/advisors_.manage.$manageToken.tsx`  |
| `/advisors_/portal/invite/:token` | public | `src/routes/advisors_.portal.invite.$token.tsx` |
| `/advisors_/proposal/:token`      | public | `src/routes/advisors_.proposal.$token.tsx`      |

## `advisors-admin`

| URL                                         | Auth | Route file                                                               |
| ------------------------------------------- | ---- | ------------------------------------------------------------------------ |
| `/advisors-admin`                           | yes  | `src/routes/_authenticated/advisors-admin.index.tsx`                     |
| `/advisors-admin`                           | yes  | `src/routes/_authenticated/advisors-admin.tsx`                           |
| `/advisors-admin/appointments`              | yes  | `src/routes/_authenticated/advisors-admin.appointments.tsx`              |
| `/advisors-admin/billing`                   | yes  | `src/routes/_authenticated/advisors-admin.billing.tsx`                   |
| `/advisors-admin/clients`                   | yes  | `src/routes/_authenticated/advisors-admin.clients.tsx`                   |
| `/advisors-admin/conversations`             | yes  | `src/routes/_authenticated/advisors-admin.conversations.tsx`             |
| `/advisors-admin/documents`                 | yes  | `src/routes/_authenticated/advisors-admin.documents.tsx`                 |
| `/advisors-admin/engagements`               | yes  | `src/routes/_authenticated/advisors-admin.engagements.tsx`               |
| `/advisors-admin/inquiries`                 | yes  | `src/routes/_authenticated/advisors-admin.inquiries.tsx`                 |
| `/advisors-admin/onboarding`                | yes  | `src/routes/_authenticated/advisors-admin.onboarding.tsx`                |
| `/advisors-admin/settings/services-pricing` | yes  | `src/routes/_authenticated/advisors-admin.settings.services-pricing.tsx` |
| `/advisors-admin/staff`                     | yes  | `src/routes/_authenticated/advisors-admin.staff.tsx`                     |
| `/advisors-admin/workspaces`                | yes  | `src/routes/_authenticated/advisors-admin.workspaces.tsx`                |

## `advisors-portal`

| URL                             | Auth | Route file                                                   |
| ------------------------------- | ---- | ------------------------------------------------------------ |
| `/advisors-portal`              | yes  | `src/routes/_authenticated/advisors-portal.index.tsx`        |
| `/advisors-portal/account`      | yes  | `src/routes/_authenticated/advisors-portal.account.tsx`      |
| `/advisors-portal/appointments` | yes  | `src/routes/_authenticated/advisors-portal.appointments.tsx` |
| `/advisors-portal/documents`    | yes  | `src/routes/_authenticated/advisors-portal.documents.tsx`    |
| `/advisors-portal/messages`     | yes  | `src/routes/_authenticated/advisors-portal.messages.tsx`     |
| `/advisors-portal/tasks`        | yes  | `src/routes/_authenticated/advisors-portal.tasks.tsx`        |

## `ai-assistant`

| URL             | Auth | Route file                                   |
| --------------- | ---- | -------------------------------------------- |
| `/ai-assistant` | yes  | `src/routes/_authenticated/ai-assistant.tsx` |

## `app-store`

| URL                        | Auth | Route file                                              |
| -------------------------- | ---- | ------------------------------------------------------- |
| `/app-store`               | yes  | `src/routes/_authenticated/app-store/index.tsx`         |
| `/app-store/:section`      | yes  | `src/routes/_authenticated/app-store/$section.tsx`      |
| `/app-store/apps/:appCode` | yes  | `src/routes/_authenticated/app-store/apps.$appCode.tsx` |

## `auth`

| URL               | Auth   | Route file                      |
| ----------------- | ------ | ------------------------------- |
| `/auth`           | public | `src/routes/auth.tsx`           |
| `/auth_/callback` | public | `src/routes/auth_.callback.tsx` |
| `/auth_/mfa`      | public | `src/routes/auth_.mfa.tsx`      |
| `/auth_/sso`      | public | `src/routes/auth_.sso.tsx`      |

## `banking`

| URL                                         | Auth | Route file                                                               |
| ------------------------------------------- | ---- | ------------------------------------------------------------------------ |
| `/banking`                                  | yes  | `src/routes/_authenticated/banking/index.tsx`                            |
| `/banking`                                  | yes  | `src/routes/_authenticated/banking/route.tsx`                            |
| `/banking/cash-coding`                      | yes  | `src/routes/_authenticated/banking/cash-coding.tsx`                      |
| `/banking/feeds`                            | yes  | `src/routes/_authenticated/banking/feeds.tsx`                            |
| `/banking/import`                           | yes  | `src/routes/_authenticated/banking/import.tsx`                           |
| `/banking/journal/:journalId`               | yes  | `src/routes/_authenticated/banking/journal.$journalId.tsx`               |
| `/banking/money-documents`                  | yes  | `src/routes/_authenticated/banking/money-documents.tsx`                  |
| `/banking/money-documents/new`              | yes  | `src/routes/_authenticated/banking/money-documents.new.tsx`              |
| `/banking/receive-money`                    | yes  | `src/routes/_authenticated/banking/receive-money.tsx`                    |
| `/banking/reconcile`                        | yes  | `src/routes/_authenticated/banking/reconcile.tsx`                        |
| `/banking/reconciliation-report/:sessionId` | yes  | `src/routes/_authenticated/banking/reconciliation-report.$sessionId.tsx` |
| `/banking/rules`                            | yes  | `src/routes/_authenticated/banking/rules.tsx`                            |
| `/banking/spend-money`                      | yes  | `src/routes/_authenticated/banking/spend-money.tsx`                      |
| `/banking/transactions`                     | yes  | `src/routes/_authenticated/banking/transactions.tsx`                     |
| `/banking/transfers`                        | yes  | `src/routes/_authenticated/banking/transfers.index.tsx`                  |
| `/banking/transfers/new`                    | yes  | `src/routes/_authenticated/banking/transfers.new.tsx`                    |

## `budgets`

| URL                  | Auth | Route file                                        |
| -------------------- | ---- | ------------------------------------------------- |
| `/budgets`           | yes  | `src/routes/_authenticated/budgets/index.tsx`     |
| `/budgets/:budgetId` | yes  | `src/routes/_authenticated/budgets/$budgetId.tsx` |

## `contacts`

| URL                    | Auth | Route file                                          |
| ---------------------- | ---- | --------------------------------------------------- |
| `/contacts`            | yes  | `src/routes/_authenticated/contacts/index.tsx`      |
| `/contacts/:contactId` | yes  | `src/routes/_authenticated/contacts/$contactId.tsx` |
| `/contacts/duplicates` | yes  | `src/routes/_authenticated/contacts/duplicates.tsx` |
| `/contacts/import`     | yes  | `src/routes/_authenticated/contacts/import.tsx`     |
| `/contacts/new`        | yes  | `src/routes/_authenticated/contacts/new.tsx`        |
| `/contacts/settings`   | yes  | `src/routes/_authenticated/contacts/settings.tsx`   |

## `crm`

| URL                  | Auth | Route file                                        |
| -------------------- | ---- | ------------------------------------------------- |
| `/crm`               | yes  | `src/routes/_authenticated/crm/index.tsx`         |
| `/crm/:section`      | yes  | `src/routes/_authenticated/crm/$section.tsx`      |
| `/crm/leads/:leadId` | yes  | `src/routes/_authenticated/crm/leads.$leadId.tsx` |

## `developer`

| URL                   | Auth | Route file                                         |
| --------------------- | ---- | -------------------------------------------------- |
| `/developer`          | yes  | `src/routes/_authenticated/developer/index.tsx`    |
| `/developer/:section` | yes  | `src/routes/_authenticated/developer/$section.tsx` |

## `documents`

| URL                          | Auth | Route file                                                |
| ---------------------------- | ---- | --------------------------------------------------------- |
| `/documents/branding`        | yes  | `src/routes/_authenticated/documents.branding.tsx`        |
| `/documents/print/:kind/:id` | yes  | `src/routes/_authenticated/documents.print.$kind.$id.tsx` |

## `expense-management`

| URL                                   | Auth | Route file                                                         |
| ------------------------------------- | ---- | ------------------------------------------------------------------ |
| `/expense-management`                 | yes  | `src/routes/_authenticated/expense-management/index.tsx`           |
| `/expense-management/:section`        | yes  | `src/routes/_authenticated/expense-management/$section.tsx`        |
| `/expense-management/claims/:claimId` | yes  | `src/routes/_authenticated/expense-management/claims.$claimId.tsx` |

## `files`

| URL      | Auth | Route file                            |
| -------- | ---- | ------------------------------------- |
| `/files` | yes  | `src/routes/_authenticated/files.tsx` |

## `firm`

| URL     | Auth | Route file                           |
| ------- | ---- | ------------------------------------ |
| `/firm` | yes  | `src/routes/_authenticated/firm.tsx` |

## `firm-invite`

| URL                   | Auth | Route file                                         |
| --------------------- | ---- | -------------------------------------------------- |
| `/firm-invite/:token` | yes  | `src/routes/_authenticated/firm-invite.$token.tsx` |

## `fixed-assets`

| URL                 | Auth | Route file                                         |
| ------------------- | ---- | -------------------------------------------------- |
| `/fixed-assets`     | yes  | `src/routes/_authenticated/fixed-assets.index.tsx` |
| `/fixed-assets/new` | yes  | `src/routes/_authenticated/fixed-assets.new.tsx`   |

## `forgot-password`

| URL                | Auth   | Route file                       |
| ------------------ | ------ | -------------------------------- |
| `/forgot-password` | public | `src/routes/forgot-password.tsx` |

## `help`

| URL     | Auth | Route file                           |
| ------- | ---- | ------------------------------------ |
| `/help` | yes  | `src/routes/_authenticated/help.tsx` |

## `hr`

| URL                         | Auth | Route file                                               |
| --------------------------- | ---- | -------------------------------------------------------- |
| `/hr`                       | yes  | `src/routes/_authenticated/hr/index.tsx`                 |
| `/hr/:section`              | yes  | `src/routes/_authenticated/hr/$section.tsx`              |
| `/hr/employees/:employeeId` | yes  | `src/routes/_authenticated/hr/employees.$employeeId.tsx` |

## `imports`

| URL        | Auth | Route file                              |
| ---------- | ---- | --------------------------------------- |
| `/imports` | yes  | `src/routes/_authenticated/imports.tsx` |

## `invite`

| URL              | Auth | Route file                                    |
| ---------------- | ---- | --------------------------------------------- |
| `/invite/:token` | yes  | `src/routes/_authenticated/invite.$token.tsx` |

## `messages`

| URL                  | Auth | Route file                                        |
| -------------------- | ---- | ------------------------------------------------- |
| `/messages`          | yes  | `src/routes/_authenticated/messages/index.tsx`    |
| `/messages/settings` | yes  | `src/routes/_authenticated/messages/settings.tsx` |

## `nonprofit`

| URL                   | Auth | Route file                                         |
| --------------------- | ---- | -------------------------------------------------- |
| `/nonprofit`          | yes  | `src/routes/_authenticated/nonprofit/index.tsx`    |
| `/nonprofit/:section` | yes  | `src/routes/_authenticated/nonprofit/$section.tsx` |

## `notifications`

| URL              | Auth | Route file                                    |
| ---------------- | ---- | --------------------------------------------- |
| `/notifications` | yes  | `src/routes/_authenticated/notifications.tsx` |

## `onboarding`

| URL           | Auth | Route file                                 |
| ------------- | ---- | ------------------------------------------ |
| `/onboarding` | yes  | `src/routes/_authenticated/onboarding.tsx` |

## `payroll`

| URL                              | Auth | Route file                                                    |
| -------------------------------- | ---- | ------------------------------------------------------------- |
| `/payroll`                       | yes  | `src/routes/_authenticated/payroll/index.tsx`                 |
| `/payroll`                       | yes  | `src/routes/_authenticated/payroll/route.tsx`                 |
| `/payroll/employees`             | yes  | `src/routes/_authenticated/payroll/employees.index.tsx`       |
| `/payroll/employees/:employeeId` | yes  | `src/routes/_authenticated/payroll/employees.$employeeId.tsx` |
| `/payroll/payments`              | yes  | `src/routes/_authenticated/payroll/payments.index.tsx`        |
| `/payroll/payslips`              | yes  | `src/routes/_authenticated/payroll/payslips.index.tsx`        |
| `/payroll/payslips/:payslipId`   | yes  | `src/routes/_authenticated/payroll/payslips.$payslipId.tsx`   |
| `/payroll/reports`               | yes  | `src/routes/_authenticated/payroll/reports.tsx`               |
| `/payroll/runs`                  | yes  | `src/routes/_authenticated/payroll/runs.index.tsx`            |
| `/payroll/runs/:runId`           | yes  | `src/routes/_authenticated/payroll/runs.$runId.tsx`           |
| `/payroll/salary-structures`     | yes  | `src/routes/_authenticated/payroll/salary-structures.tsx`     |
| `/payroll/settings`              | yes  | `src/routes/_authenticated/payroll/settings.tsx`              |

## `platform`

| URL                    | Auth | Route file                                          |
| ---------------------- | ---- | --------------------------------------------------- |
| `/platform`            | yes  | `src/routes/_authenticated/platform.index.tsx`      |
| `/platform`            | yes  | `src/routes/_authenticated/platform.tsx`            |
| `/platform/automation` | yes  | `src/routes/_authenticated/platform.automation.tsx` |
| `/platform/billing`    | yes  | `src/routes/_authenticated/platform.billing.tsx`    |
| `/platform/operations` | yes  | `src/routes/_authenticated/platform.operations.tsx` |

## `portal`

| URL                               | Auth   | Route file                                      |
| --------------------------------- | ------ | ----------------------------------------------- |
| `/portal`                         | public | `src/routes/portal/index.tsx`                   |
| `/portal`                         | public | `src/routes/portal/route.tsx`                   |
| `/portal/app`                     | public | `src/routes/portal/app/index.tsx`               |
| `/portal/app`                     | public | `src/routes/portal/app/route.tsx`               |
| `/portal/app/bank`                | public | `src/routes/portal/app/bank.tsx`                |
| `/portal/app/bills`               | public | `src/routes/portal/app/bills.tsx`               |
| `/portal/app/credits`             | public | `src/routes/portal/app/credits.tsx`             |
| `/portal/app/documents`           | public | `src/routes/portal/app/documents.tsx`           |
| `/portal/app/invoices`            | public | `src/routes/portal/app/invoices.tsx`            |
| `/portal/app/invoices/:invoiceId` | public | `src/routes/portal/app/invoices.$invoiceId.tsx` |
| `/portal/app/messages`            | public | `src/routes/portal/app/messages.tsx`            |
| `/portal/app/orders`              | public | `src/routes/portal/app/orders.tsx`              |
| `/portal/app/payments`            | public | `src/routes/portal/app/payments.tsx`            |
| `/portal/app/remittances`         | public | `src/routes/portal/app/remittances.tsx`         |
| `/portal/app/security`            | public | `src/routes/portal/app/security.tsx`            |
| `/portal/app/statement`           | public | `src/routes/portal/app/statement.tsx`           |
| `/portal/invite/:token`           | public | `src/routes/portal/invite.$token.tsx`           |
| `/portal/login`                   | public | `src/routes/portal/login.tsx`                   |
| `/portal/pay/:intentId`           | public | `src/routes/portal/pay.$intentId.tsx`           |

## `pos`

| URL              | Auth | Route file                                    |
| ---------------- | ---- | --------------------------------------------- |
| `/pos`           | yes  | `src/routes/_authenticated/pos/index.tsx`     |
| `/pos/registers` | yes  | `src/routes/_authenticated/pos/registers.tsx` |

## `pricing`

| URL                 | Auth   | Route file                        |
| ------------------- | ------ | --------------------------------- |
| `/pricing`          | public | `src/routes/pricing.tsx`          |
| `/pricing_/builder` | public | `src/routes/pricing_.builder.tsx` |

## `products-services`

| URL                      | Auth | Route file                                              |
| ------------------------ | ---- | ------------------------------------------------------- |
| `/products-services`     | yes  | `src/routes/_authenticated/products-services.index.tsx` |
| `/products-services/new` | yes  | `src/routes/_authenticated/products-services.new.tsx`   |

## `profile`

| URL        | Auth | Route file                              |
| ---------- | ---- | --------------------------------------- |
| `/profile` | yes  | `src/routes/_authenticated/profile.tsx` |

## `projects`

| URL         | Auth | Route file                               |
| ----------- | ---- | ---------------------------------------- |
| `/projects` | yes  | `src/routes/_authenticated/projects.tsx` |

## `property-management`

| URL                             | Auth | Route file                                                   |
| ------------------------------- | ---- | ------------------------------------------------------------ |
| `/property-management`          | yes  | `src/routes/_authenticated/property-management/index.tsx`    |
| `/property-management/:section` | yes  | `src/routes/_authenticated/property-management/$section.tsx` |

## `purchases`

| URL                                             | Auth | Route file                                                                   |
| ----------------------------------------------- | ---- | ---------------------------------------------------------------------------- |
| `/purchases`                                    | yes  | `src/routes/_authenticated/purchases/index.tsx`                              |
| `/purchases`                                    | yes  | `src/routes/_authenticated/purchases/route.tsx`                              |
| `/purchases/bills`                              | yes  | `src/routes/_authenticated/purchases/bills.index.tsx`                        |
| `/purchases/bills/:billId`                      | yes  | `src/routes/_authenticated/purchases/bills.$billId.tsx`                      |
| `/purchases/bills/:billId/edit`                 | yes  | `src/routes/_authenticated/purchases/bills.$billId.edit.tsx`                 |
| `/purchases/bills/new`                          | yes  | `src/routes/_authenticated/purchases/bills.new.tsx`                          |
| `/purchases/credit-notes`                       | yes  | `src/routes/_authenticated/purchases/credit-notes.index.tsx`                 |
| `/purchases/credit-notes/:creditNoteId`         | yes  | `src/routes/_authenticated/purchases/credit-notes.$creditNoteId.tsx`         |
| `/purchases/credit-notes/new`                   | yes  | `src/routes/_authenticated/purchases/credit-notes.new.tsx`                   |
| `/purchases/employee-expenses`                  | yes  | `src/routes/_authenticated/purchases/employee-expenses.tsx`                  |
| `/purchases/expense-management`                 | yes  | `src/routes/_authenticated/purchases/expense-management/index.tsx`           |
| `/purchases/expense-management/:section`        | yes  | `src/routes/_authenticated/purchases/expense-management/$section.tsx`        |
| `/purchases/expense-management/claims/:claimId` | yes  | `src/routes/_authenticated/purchases/expense-management/claims.$claimId.tsx` |
| `/purchases/expenses`                           | yes  | `src/routes/_authenticated/purchases/expenses.index.tsx`                     |
| `/purchases/expenses/:expenseId`                | yes  | `src/routes/_authenticated/purchases/expenses.$expenseId.tsx`                |
| `/purchases/expenses/new`                       | yes  | `src/routes/_authenticated/purchases/expenses.new.tsx`                       |
| `/purchases/orders`                             | yes  | `src/routes/_authenticated/purchases/orders.index.tsx`                       |
| `/purchases/orders/:orderId`                    | yes  | `src/routes/_authenticated/purchases/orders.$orderId.tsx`                    |
| `/purchases/orders/new`                         | yes  | `src/routes/_authenticated/purchases/orders.new.tsx`                         |
| `/purchases/payments`                           | yes  | `src/routes/_authenticated/purchases/payments.index.tsx`                     |
| `/purchases/payments/:paymentId`                | yes  | `src/routes/_authenticated/purchases/payments.$paymentId.tsx`                |
| `/purchases/payments/batch`                     | yes  | `src/routes/_authenticated/purchases/payments.batch.tsx`                     |
| `/purchases/payments/new`                       | yes  | `src/routes/_authenticated/purchases/payments.new.tsx`                       |
| `/purchases/portal-inbox`                       | yes  | `src/routes/_authenticated/purchases/portal-inbox.tsx`                       |
| `/purchases/recurring`                          | yes  | `src/routes/_authenticated/purchases/recurring.index.tsx`                    |
| `/purchases/recurring/:id/edit`                 | yes  | `src/routes/_authenticated/purchases/recurring.$id.edit.tsx`                 |
| `/purchases/recurring/new`                      | yes  | `src/routes/_authenticated/purchases/recurring.new.tsx`                      |
| `/purchases/requisitions`                       | yes  | `src/routes/_authenticated/purchases/requisitions.tsx`                       |
| `/purchases/settings`                           | yes  | `src/routes/_authenticated/purchases/settings.tsx`                           |
| `/purchases/statements`                         | yes  | `src/routes/_authenticated/purchases/statements.tsx`                         |
| `/purchases/suppliers`                          | yes  | `src/routes/_authenticated/purchases/suppliers.tsx`                          |

## `real-estate`

| URL                     | Auth | Route file                                           |
| ----------------------- | ---- | ---------------------------------------------------- |
| `/real-estate`          | yes  | `src/routes/_authenticated/real-estate/index.tsx`    |
| `/real-estate/:section` | yes  | `src/routes/_authenticated/real-estate/$section.tsx` |

## `recurring-journals`

| URL                   | Auth | Route file                                         |
| --------------------- | ---- | -------------------------------------------------- |
| `/recurring-journals` | yes  | `src/routes/_authenticated/recurring-journals.tsx` |

## `reports`

| URL                        | Auth | Route file                                              |
| -------------------------- | ---- | ------------------------------------------------------- |
| `/reports`                 | yes  | `src/routes/_authenticated/reports/index.tsx`           |
| `/reports/:reportId`       | yes  | `src/routes/_authenticated/reports/$reportId.tsx`       |
| `/reports/builder/:viewId` | yes  | `src/routes/_authenticated/reports/builder/$viewId.tsx` |

## `reset-password`

| URL               | Auth   | Route file                      |
| ----------------- | ------ | ------------------------------- |
| `/reset-password` | public | `src/routes/reset-password.tsx` |

## `sales`

| URL                                      | Auth | Route file                                                             |
| ---------------------------------------- | ---- | ---------------------------------------------------------------------- |
| `/sales`                                 | yes  | `src/routes/_authenticated/sales/index.tsx`                            |
| `/sales`                                 | yes  | `src/routes/_authenticated/sales/route.tsx`                            |
| `/sales/credit-notes`                    | yes  | `src/routes/_authenticated/sales/credit-notes.index.tsx`               |
| `/sales/credit-notes/:creditNoteId`      | yes  | `src/routes/_authenticated/sales/credit-notes.$creditNoteId.index.tsx` |
| `/sales/credit-notes/:creditNoteId`      | yes  | `src/routes/_authenticated/sales/credit-notes.$creditNoteId.tsx`       |
| `/sales/credit-notes/:creditNoteId/edit` | yes  | `src/routes/_authenticated/sales/credit-notes.$creditNoteId.edit.tsx`  |
| `/sales/credit-notes/new`                | yes  | `src/routes/_authenticated/sales/credit-notes.new.tsx`                 |
| `/sales/customers`                       | yes  | `src/routes/_authenticated/sales/customers.tsx`                        |
| `/sales/invoices`                        | yes  | `src/routes/_authenticated/sales/invoices.index.tsx`                   |
| `/sales/invoices/:invoiceId`             | yes  | `src/routes/_authenticated/sales/invoices.$invoiceId.index.tsx`        |
| `/sales/invoices/:invoiceId`             | yes  | `src/routes/_authenticated/sales/invoices.$invoiceId.tsx`              |
| `/sales/invoices/:invoiceId/edit`        | yes  | `src/routes/_authenticated/sales/invoices.$invoiceId.edit.tsx`         |
| `/sales/invoices/new`                    | yes  | `src/routes/_authenticated/sales/invoices.new.tsx`                     |
| `/sales/orders`                          | yes  | `src/routes/_authenticated/sales/orders.index.tsx`                     |
| `/sales/orders/new`                      | yes  | `src/routes/_authenticated/sales/orders.new.tsx`                       |
| `/sales/quotes`                          | yes  | `src/routes/_authenticated/sales/quotes.index.tsx`                     |
| `/sales/quotes/:quoteId`                 | yes  | `src/routes/_authenticated/sales/quotes.$quoteId.index.tsx`            |
| `/sales/quotes/:quoteId`                 | yes  | `src/routes/_authenticated/sales/quotes.$quoteId.tsx`                  |
| `/sales/quotes/:quoteId/edit`            | yes  | `src/routes/_authenticated/sales/quotes.$quoteId.edit.tsx`             |
| `/sales/quotes/new`                      | yes  | `src/routes/_authenticated/sales/quotes.new.tsx`                       |
| `/sales/receipts`                        | yes  | `src/routes/_authenticated/sales/receipts.index.tsx`                   |
| `/sales/receipts/:receiptId`             | yes  | `src/routes/_authenticated/sales/receipts.$receiptId.tsx`              |
| `/sales/receipts/new`                    | yes  | `src/routes/_authenticated/sales/receipts.new.tsx`                     |
| `/sales/recurring`                       | yes  | `src/routes/_authenticated/sales/recurring.index.tsx`                  |
| `/sales/recurring/:id/edit`              | yes  | `src/routes/_authenticated/sales/recurring.$id.edit.tsx`               |
| `/sales/recurring/new`                   | yes  | `src/routes/_authenticated/sales/recurring.new.tsx`                    |
| `/sales/reminders`                       | yes  | `src/routes/_authenticated/sales/reminders.tsx`                        |
| `/sales/settings`                        | yes  | `src/routes/_authenticated/sales/settings.tsx`                         |
| `/sales/statements`                      | yes  | `src/routes/_authenticated/sales/statements.tsx`                       |

## `settings`

| URL                      | Auth | Route file                                            |
| ------------------------ | ---- | ----------------------------------------------------- |
| `/settings`              | yes  | `src/routes/_authenticated/settings.tsx`              |
| `/settings/:group/:page` | yes  | `src/routes/_authenticated/settings.$group.$page.tsx` |

## `share`

| URL                     | Auth   | Route file                            |
| ----------------------- | ------ | ------------------------------------- |
| `/share/invoice/:token` | public | `src/routes/share.invoice.$token.tsx` |

## `tax`

| URL    | Auth | Route file                          |
| ------ | ---- | ----------------------------------- |
| `/tax` | yes  | `src/routes/_authenticated/tax.tsx` |
