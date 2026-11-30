import { expect, test } from "@playwright/test";

const acme = "20000000-0000-4000-8000-0000000000a1";
const bloom = "20000000-0000-4000-8000-0000000000b1";

test("the customer reviews prices and feature changes, then accepts into the payment flow", async ({
  page,
}) => {
  await page.goto("/customer/offers");
  const card = page.getByRole("region", { name: "Move to Professional with 15% off" });
  await expect(card).toContainText("Awaiting your decision");
  await expect(card).toContainText("As discussed on our call.");
  const prices = card.getByRole("definition");
  await expect(prices.first()).toContainText("Starter");
  await expect(prices.first()).toContainText("Free trial");
  await expect(prices.nth(1)).toContainText("$49.00 per month");
  await expect(prices.nth(1)).toContainText("$7.35 off with ACME15 (first payment)");
  await expect(prices.nth(1)).toContainText("First payment $41.65");
  const changes = card.getByRole("list", { name: "Feature changes" });
  await expect(changes).toContainText("Adds Projects");
  await expect(changes).toContainText("Users: 3 → 10");
  await expect(changes).toContainText("Removes SMS reminders");
  await expect(card).toContainText("Accepting doesn't charge you");

  await card.getByRole("button", { name: "Review and accept" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Nothing changes until you complete payment");
  await dialog.getByRole("button", { name: "Accept and continue" }).click();
  await expect(
    page.getByText("Subscription flow: subscription plan=professional interval=month code=ACME15"),
  ).toBeVisible();
});

test("declining keeps the subscription and hides the offer", async ({ page }) => {
  await page.goto("/customer/offers");
  await page.getByRole("button", { name: "Decline" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByLabel("Note to StreakBooks (optional)").fill("Too expensive right now");
  await dialog.getByRole("button", { name: "Decline offer" }).click();
  await expect(page.getByRole("region", { name: "Move to Professional with 15% off" })).toHaveCount(
    0,
  );
});

test("users without billing rights do not see offers", async ({ page }) => {
  await page.goto("/customer/offers?nobilling=1");
  await expect(page.getByText("Offer from StreakBooks")).toHaveCount(0);
});

test("a failed offers request shows a retryable error", async ({ page }) => {
  await page.goto("/customer/offers?offersfail=1");
  await expect(page.getByText("Could not load offers for this business")).toBeVisible();
});

test("staff see offer history and must withdraw before preparing another", async ({ page }) => {
  await page.goto(`/platform/subscriptions/${acme}?tab=offers`);
  const offers = page.getByRole("list", { name: "Offers" });
  await expect(offers).toContainText("Move to Professional with 15% off");
  await expect(offers).toContainText("Awaiting customer");
  await expect(offers).toContainText("Customer note: Not this quarter");
  await expect(page.getByRole("button", { name: "Prepare an offer" })).toBeDisabled();

  await offers.getByRole("button", { name: "Withdraw offer" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("button", { name: "Withdraw offer" }).click();
  await expect(dialog.getByRole("alert")).toContainText("reason");
  await dialog.getByLabel("Reason (recorded in the audit log)").fill("Price changed");
  await dialog.getByRole("button", { name: "Withdraw offer" }).click();
  await expect(offers).toContainText("Withdrawal reason: Price changed");
  await expect(page.getByRole("button", { name: "Prepare an offer" })).toBeEnabled();
});

test("staff prepare an offer with validation", async ({ page }) => {
  await page.goto(`/platform/subscriptions/${bloom}?tab=offers&nooffers=1`);
  await expect(page.getByText("Bloom Studio has no offers yet.")).toBeVisible();
  await page.getByRole("button", { name: "Prepare an offer" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByLabel("Plan").selectOption("professional");
  await dialog.getByLabel("Billing").selectOption("year");
  await dialog.getByRole("button", { name: "Send offer" }).click();
  await expect(dialog.getByRole("alert")).toContainText("title");
  await dialog.getByLabel("Title shown to the customer").fill("Go yearly on Professional");
  await dialog.getByLabel("Reason (recorded in the audit log)").fill("Renewal call");
  await dialog.getByRole("button", { name: "Send offer" }).click();
  await expect(dialog).toBeHidden();
  const offers = page.getByRole("list", { name: "Offers" });
  await expect(offers).toContainText("Go yearly on Professional");
  await expect(offers).toContainText("Professional · Yearly");
  await expect(offers).toContainText("Awaiting customer");
});

test("view-only staff see offers without actions", async ({ page }) => {
  await page.goto(`/platform/subscriptions/${acme}?tab=offers&viewonly=1`);
  await expect(page.getByRole("list", { name: "Offers" })).toContainText("Move to Professional");
  await expect(page.getByRole("button", { name: "Prepare an offer" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Withdraw offer" })).toHaveCount(0);
});
