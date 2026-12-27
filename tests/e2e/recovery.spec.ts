import { test, expect, type Page } from "@playwright/test";
const origin = process.env.ORIGIN!;
async function register(page: Page) {
  await page.goto("/account");
  await page.getByText("Create account").click();
  const password = crypto.randomUUID();
  await page.getByLabel("Email").fill(crypto.randomUUID() + "@example.test");
  await page.getByLabel("Password").fill(password);
  await page.getByText("Continue").click();
  await page.waitForURL("/");
  await expect(
    page.getByRole("link", { name: "Profile", exact: true }),
  ).toBeVisible();
  return password;
}
test("account edit revokes other sessions", async ({ page, browser }) => {
  const password = await register(page);
  const other = await browser.newContext({
    storageState: await page.context().storageState(),
  });
  await page.getByRole("link", { name: "Profile", exact: true }).click();
  await page.getByText("Edit account").click();
  await page.getByLabel("Email").fill(crypto.randomUUID() + "@example.test");
  await page.getByLabel("Current password").fill(password);
  await page.getByText("Save and sign out everywhere").click();
  await expect(page.getByText("Create account")).toBeVisible();
  expect((await other.request.get(origin + "/api/v1/auth/me")).status()).toBe(
    401,
  );
  await other.close();
});
test("admin form, queue, live release, reconnect, decline and expiry", async ({
  page,
  browser,
}) => {
  const request = page.request;
  async function post(path: string, data: object) {
    const res = await request.post(origin + "/api/v1/" + path, {
      headers: { Origin: origin },
      data,
    });
    expect(res.ok(), path + " " + res.status()).toBeTruthy();
    return res.json();
  }
  await post("auth/login", {
    email: "admin@example.test",
    password: process.env.ADMIN_PASSWORD,
  });
  await page.goto("/admin");
  const name = "Show " + crypto.randomUUID().slice(0, 8);
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Category", { exact: true }).fill("New category");
  await page.getByLabel("Room capacity", { exact: false }).fill("1");
  await page.getByLabel("Hold seconds").fill("40");
  const saved = page.waitForResponse(
    (r) => r.url().endsWith("/admin/events") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const { id } = await (await saved).json();
  expect(id).toBeTruthy();
  const path = "admin/events/" + id;
  await post(path, { state: "PUBLISHED" });
  await post(path, { state: "SALES_OPEN" });
  const customer = await browser.newPage(),
    observer = await browser.newPage();
  await register(customer);
  await observer.goto("/event/" + id + "/seats");
  await customer
    .getByRole("button", { name: "New category", exact: true })
    .click();
  await customer.getByRole("heading", { name, exact: true }).click();
  await customer.getByRole("link", { name: "Book Tickets" }).click();
  await customer
    .getByRole("button", { name: "Join waiting room", exact: true })
    .click();
  const first = customer.getByRole("button", { name: /^A001 AVAILABLE/ });
  await first.click();
  await customer.getByText("Start checkout").click();
  await expect(
    observer.getByRole("button", { name: "A001 HELD" }),
  ).toBeVisible();
  await observer.context().setOffline(true);
  await customer.route("**/confirm", (route) =>
    route.continue({
      headers: { ...route.request().headers(), "X-Simulation": "decline" },
    }),
  );
  await customer.getByText("Simulate payment").click();
  await expect(customer.getByText("PAYMENT_FAILED").first()).toBeVisible();
  await observer.context().setOffline(false);
  await expect(
    observer.getByRole("button", { name: "A001 AVAILABLE" }),
  ).toBeVisible();
  await post(path, { duration: 3 });
  await customer.goto("/event/" + id + "/seats");
  await first.click();
  await customer.getByText("Start checkout").click();
  await expect(customer.getByText("EXPIRED", { exact: true })).toBeVisible({
    timeout: 16000,
  });
  await customer.close();
  await observer.close();
});
