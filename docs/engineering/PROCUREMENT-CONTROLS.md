# Procurement profiles and controls

Purchases settings use the existing `organisation_config.purchases` document, versioned Settings Centre RPC, permission gate and same-transaction settings audit. Profiles are starting presets; the requisition and three-way matching settings remain independently editable after selecting a profile.

| Profile        | Purchase requisitions | Three-way bill matching |
| -------------- | --------------------- | ----------------------- |
| Small Business | Off                   | Off                     |
| Professional   | On                    | Off                     |
| Advanced       | On                    | On                      |
| Enterprise     | On                    | On                      |

Purchase orders remain available in every profile. Three-way matching is enforced by the existing purchase bill authorization policy. Requisition activation controls the existing requisition workflow: navigation, create/search entry points and database browse/save/decision RPCs all honor the company setting. Database policy blocks disabling requisitions while any draft, pending, approved or rejected requisition remains open. Cancel or complete the requests first; cancelled and ordered requests are retained as history.

The Enterprise preset currently shares the supported procurement controls in Advanced. RFQs, purchase agreements and purchase returns are available as workflows across profiles. Four-way matching, multi-level procurement approvals, budget commitments, custom policy hierarchies, multi-entity procurement, match tolerances and exception-resolution controls from the original enterprise directive do not have complete end-to-end consumers in this checkout and are not exposed as active settings. This document should be updated when those controls gain authoritative server enforcement and consumer tests.

Configuration is company-wide and changes do not rewrite posted accounting history. No hosted migration or production workflow has been verified as part of local implementation.
## Industry capability benchmark

Official product documentation checked 4 Dec 2026. Capabilities vary by product edition and region; this is a gap assessment, not a parity claim.

| Product | Documented control | Gap identified for StreakBooks |
| --- | --- | --- |
| QuickBooks Online / Bill Pay | Conditional bill and payment-release approvals by fields such as amount, vendor or location, with sequential approver layers and role separation. [Official workflow guide](https://quickbooks.intuit.com/learn-support/en-us/help-article/manage-workflows/set-use-bill-approval-payment-release-workflows/L1IOLL9hv_US_en_US) | Configurable approval routing and separate payment-release approval are not implemented here. |
| Xero | Submit and approve purchase orders, including batch operations; bills can be created from orders, and supplier/reference duplicate warnings are documented. [PO approvals](https://central.xero.com/0/article/Submit-and-approve-purchase-orders), [bills and duplicates](https://central.xero.com/s/article/Add-and-approve-bills) | Batch actions and full duplicate/exception workflows are not implemented here. |
| Zoho Books | Configurable multi-level purchase approvals; PO-to-bill matching is documented as a BillPay add-on feature. [Purchase approvals](https://www.zoho.com/in/books/help/transaction-approval/enable-transaction-approval.html), [PO matching](https://www.zoho.com/us/books/help/billpay-addon/po-matching.html) | Multi-level approval chains and match-exception resolution remain gaps. |
| Oracle Fusion Procurement | Requisition lines can be combined or split across purchase orders under configured behavior. [Oracle Procurement guide](https://docs.oracle.com/en/cloud/saas/procurement/26b/oapro/implementing-procurement.pdf) | Requisition consolidation/splitting and the broader policy hierarchy are not implemented here. |

These findings inform the deferred-control list above. Do not enable a capability until backend enforcement, permissions, audit, accounting behavior and consumer tests are complete.