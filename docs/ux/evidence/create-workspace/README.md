# Create New browser evidence

## Authenticated application

The local worktree ran at http://localhost:8080 with Demo Company Ltd selected and the sample-data banner visible. The review opened each action from Quick create and checked the rendered destination. The viewport was 718 CSS pixels wide. The document measured 703 px with a scrollbar, or 718 px for Purchase requisition. These checks cover opening and page width only. Spend and Receive money opened their bank selectors.

| Group | Entries observed |
| --- | --- |
| Sales | Invoice, recurring invoice, quote, sales order, sales receipt, customer credit note, receive payment, customer refund, customer statement, customer |
| Purchases | Bill, recurring bill, purchase order, purchase requisition, supplier credit, quick payment, expense claim, supplier refund, supplier |
| Banking | Spend money, receive money, transfer money, bank deposit, bank adjustment, credit card payment |
| Accounting | Manual journal, recurring journal, fixed asset |
| Items | Product / Service |
| Drawers | New Account, Project, Document upload |

The financial forms were left unposted. No demo reset or external submission was performed. The three drawers were checked for controls, separately from the 29 route width measurements.

## Isolated Chromium editor comparisons

The before and after folders contain paired screenshots and DOM measurements from the Voice fixture, with its own test header. The baseline includes the earlier workspace foundation. Each viewport was 900 px high. Values below are the rounded distance from the top of the viewport to the first grid, in pixels.

| Editor | 1920 px before → after | 768 px before → after | 390 px before → after |
| --- | --- | --- | --- |
| Invoice | 583 → 491 | 720 → 552 | 886 → 754 |
| Quote | 567 → 463 | 704 → 556 | 870 → 758 |
| Credit note | 518 → 394 | 631 → 463 | 757 → 645 |
| Bill | 471 → 455 | 609 → 593 | 849 → 833 |

The bill document width fell from 796 to 390 px on mobile and from 804 to 768 px on tablet. The mobile bill grid starts near the fold. The measurements do not establish full row visibility above fixed controls.

To reproduce with the isolated fixture, start Vite using the voice fixture configuration on 127.0.0.1 port 8081. Set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH to the local Chromium executable and run `node scripts/capture-create-workspaces.mjs review`. Use a new folder name to preserve the baseline.

## Open validation

Remaining checks include authenticated screenshot pairs at every size, saved user density and navigation combinations, document preview resizing, restricted roles, cross-company isolation, audit and ledger outcomes, third-party integrations and production smoke tests. This evidence does not certify module-wide acceptance.
