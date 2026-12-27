import { test, expect } from "@playwright/test";
test("customer journey", async ({ page }) => {
  page.on("pageerror", (e) => console.error(e.message));
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in", exact: true }).click();
  await page.getByText("Create account").click();
  const email = crypto.randomUUID() + "@example.test",
    password = crypto.randomUUID();
  async function credentials() {
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByText("Continue").click();
    await page.waitForURL("/");
    await expect(page.getByRole("link", { name: "Profile" })).toBeVisible();
  }
  await credentials();
  await page.getByRole("button", { name: "Concerts" }).click();
  await page.waitForURL(/category=Concerts/);
  await expect(page.getByLabel("Sort this page")).toBeVisible();
  await page
    .getByRole("heading", { name: "Afterglow Live", exact: true })
    .click();
  await page.getByRole("link", { name: "Book Tickets" }).click();
  await page
    .getByRole("button", { name: /^A\d+ AVAILABLE/ })
    .first()
    .click();
  await page.getByText("Start checkout").click();
  await page.getByText("Simulate payment").click();
  await expect(page.getByText("Digital ticket")).toBeVisible();
  if (process.env.RESULTS)
    await page.screenshot({ path: process.env.RESULTS + "/ticket.png" });
  await page.getByRole("link", { name: "Profile", exact: true }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page.getByRole("link", { name: "Sign in", exact: true }).click();
  await credentials();
  await page.getByText("My bookings", { exact: true }).click();
  await expect(page.getByText("CONFIRMED")).toBeVisible();
});
