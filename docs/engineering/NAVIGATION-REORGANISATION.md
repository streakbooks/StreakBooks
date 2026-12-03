# StreakBooks navigation reorganisation

The shared primary menu registry is `GLOBAL_NAV_MENUS` in `src/lib/nav.ts`. Horizontal dropdowns and sidebar accordions render from that same registry. In horizontal mode, the brand and organisation selector share the first header row with one global utility toolbar; primary navigation occupies a separate second row. The utility set is rendered once at each responsive breakpoint, so notifications and other actions do not appear twice. `navItems` remains the canonical catalogue of module landing routes used by the module registry, search, breadcrumbs, favourites and recents. Modules not assigned to a core menu are exposed by the App Launcher, derived from that catalogue.

## Existing navigation mapping

| Existing entry or group                                    | New location                                 | Existing route                                     |
| ---------------------------------------------------------- | -------------------------------------------- | -------------------------------------------------- |
| Dashboard                                                  | Home                                         | `/`                                                |
| Money → Sales                                              | Sales                                        | `/sales`                                           |
| Money → Purchases                                          | Purchases                                    | `/purchases`                                       |
| Money → Banking                                            | Banking                                      | `/banking`                                         |
| Money → Expenses                                           | Expenses                                     | `/expense-management`                              |
| Point of Sale                                              | Sales                                        | `/pos`                                             |
| Records → Contacts                                         | Contacts                                     | `/contacts`                                        |
| Records → CRM                                              | Contacts → Customer relationships            | `/crm`                                             |
| Records → Products & Services                              | Sales                                        | `/products-services`                               |
| Records → HR                                               | Payroll → People & HR                        | `/hr`                                              |
| Records → Property Management                              | App Launcher                                 | `/property-management`                             |
| Records → Nonprofit                                        | App Launcher                                 | `/nonprofit`                                       |
| Records → Education                                        | App Launcher                                 | `/education`                                       |
| Records → Real Estate                                      | App Launcher                                 | `/real-estate`                                     |
| Records → Gym & Fitness                                    | App Launcher                                 | `/gym`                                             |
| Records → Files                                            | App Launcher                                 | `/files`                                           |
| Accounting → Accounting                                    | Accounting                                   | `/accounting`                                      |
| Accounting → Fixed assets                                  | Accounting                                   | `/fixed-assets`                                    |
| Accounting → Budgets                                       | Accounting                                   | `/budgets`                                         |
| Accounting → Reports                                       | Reporting                                    | `/reports`                                         |
| Payroll reports                                            | Payroll                                      | `/payroll/reports`                                 |
| Accounting → Tax                                           | Tax                                          | `/tax`                                             |
| Practice → Accountant                                      | Accounting                                   | `/accountant`                                      |
| Practice → Firm                                            | App Launcher                                 | `/firm`                                            |
| Practice → Find an advisor, Advisors admin, Advisor portal | App Launcher                                 | `/advisors`, `/advisors-admin`, `/advisors-portal` |
| Tools → Messages                                           | Global utility                               | `/messages`                                        |
| Tools → Action Center                                      | Global Alerts utility                        | `/notifications`                                   |
| Tools → AI Assistant                                       | Global AI utility and App Launcher workspace | `/ai-assistant`                                    |
| Tools → App Store and Developer                            | Global Apps utility / App Launcher           | `/app-store`, `/developer`                         |
| Footer → Settings                                          | Global Settings utility and App Launcher     | `/settings`                                        |
| Footer → Help                                              | Global Help utility and App Launcher         | `/help`                                            |
| Favourites and Recent                                      | Global header utilities                      | Browser-persisted workspace routes                 |
| Projects                                                   | App Launcher                                 | `/projects`                                        |

Core menus are ordered Home, Sales, Purchases, Banking, Accounting, Reporting, Contacts, Payroll, Expenses and Tax. Existing submenu destinations are taken from registered routes. The project currently has no standalone inventory management route; its product catalogue is explicitly non-inventory, so the navigation does not invent an inventory destination. Country-specific tax options remain within the existing Tax workspace until implemented routes exist.

## Access and persistence

- Both navigation layouts use the same menu registry, paths, labels and menu icons. The sidebar shows those entries as expandable groups; horizontal navigation uses dropdowns and moves trailing menus into More when available width is insufficient.
- The existing `personal_appearance.navigationLayout` preference stores the user's layout. Switching layouts does not navigate, so the current route and organisation context remain in place.
- Specialised modules and integrations remain available from the App Launcher; their existing route-level permissions and server-side authorization continue to apply.
- Sidebar search includes core and launcher workspaces. Favourites and recent workspace history remain browser-local conveniences; organisation/accounting data is not stored in them.

## Coverage checks

`src/lib/nav-coverage.test.ts` checks primary order and verifies that every registered module is represented by a core menu or the App Launcher. `scripts/check-native-navigation.mjs` checks all primary menu destinations against generated routes and preserves its existing module route coverage audit.
