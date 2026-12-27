import { test, expect } from "@playwright/test";

test("operations navigation and measurement units", async ({ page }) => {
  const login = await page.request.post("/api/v1/auth/login", {
    headers: { Origin: process.env.ORIGIN! },
    data: { email: "admin@example.test", password: process.env.ADMIN_PASSWORD },
  });
  expect(login.ok()).toBeTruthy();
  await page.goto("/admin");
  await page.getByLabel("Filter inventory").fill("Afterglow");
  await expect(
    page.getByRole("row").filter({ hasText: "Afterglow Live" }),
  ).toBeVisible();
  const tab = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await tab("Engineering Lab");
  for (const profile of ["spike", "soak", "burst"]) {
    await page.getByLabel("Workload profile").selectOption(profile);
    await expect(
      page.getByRole("columnheader", { name: "p95 ms" }),
    ).toBeVisible();
  }
  await tab("View worker and system metrics");
  await expect(page.getByText("Operational alerts")).toBeVisible();
  await tab("Audit log");
  await expect(
    page.locator('a[href="/api/v1/admin/audit/export"]'),
  ).toBeVisible();
  await tab("Reservations");
  await expect(page.getByText("Latest reservations")).toBeVisible();
});

test("mobile search, map zoom and hold cancellation", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const signup = await page.request.post("/api/v1/auth/register", {
    headers: { Origin: process.env.ORIGIN! },
    data: {
      email: crypto.randomUUID() + "@example.test",
      password: crypto.randomUUID(),
    },
  });
  expect(signup.ok()).toBeTruthy();
  await page.goto("/");
  const search = page.getByRole("searchbox");
  await search.fill("Winter");
  await search.press("Enter");
  await page.waitForURL(/q=Winter/);
  await expect(
    page.getByRole("heading", { name: /Results for/ }),
  ).toBeVisible();
  await page.getByText("A Winter Tale", { exact: true }).first().click();
  await page.getByRole("link", { name: "Book Tickets" }).click();
  await page.getByLabel("Zoom in").click();
  await expect(page.getByLabel("Reset zoom")).toHaveText("110%");
  await page.getByLabel("Reset zoom").click();
  await page
    .getByRole("button", { name: /^A\d+ AVAILABLE/ })
    .first()
    .click();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.getByText("Start checkout").click();
  await expect(page.getByText("Simulate payment")).toBeVisible();
  if (process.env.RESULTS)
    await page.screenshot({
      path: process.env.RESULTS + "/mobile-checkout.png",
      fullPage: true,
    });
  await page.getByText("Cancel hold").click();
  await expect(page.getByText("CANCELLED", { exact: true })).toBeVisible();
});
