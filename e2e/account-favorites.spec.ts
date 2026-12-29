import { expect, test, type Page } from "@playwright/test";

const customer = { id: "cus_fixture", email: "fixture@example.test", first_name: "Анна", last_name: "Смирнова", phone: "" };

test("guest favorites merge once, sync to a second device and disappear on logout", async ({ page, browser, baseURL }) => {
  const other = await browser.newPage({ baseURL, viewport: { width: 360, height: 780 } });
  const products = new Set(["existing"]);
  const configure = async (target: Page) => {
    let owner: string | null = customer.id;
    await target.route("**/api/account/**", async route => {
      const action = new URL(route.request().url()).pathname.split("/").pop();
      if (action === "session") return route.fulfill({ json: { customer: owner ? customer : null } });
      if (action === "logout") { owner = null; return route.fulfill({ json: { success: true } }); }
      if (action !== "favorites") return route.abort();
      if (route.request().method() === "POST") {
        const input = route.request().postDataJSON();
        expect(input.owner).toBe(owner);
        for (const id of input.add) products.add(id);
        for (const id of input.remove) products.delete(id);
      }
      return route.fulfill({ json: { owner, products: owner ? [...products] : [] } });
    });
  };
  try {
    await configure(page);
    await configure(other);
    await page.addInitScript(() => {
      if (!sessionStorage.getItem("seeded")) {
        localStorage.setItem("clothing-store-favorites", JSON.stringify(["baseline-coat"]));
        sessionStorage.setItem("seeded", "1");
      }
    });
    await page.goto("/account");
    await page.getByRole("button", { name: /Понятно|Только необходимые/ }).click();
    const favorites = page.getByRole("navigation", { name: "Разделы личного кабинета" }).getByRole("link");
    await expect(favorites).toContainText("Избранное 2");
    await expect.poll(() => page.evaluate(() => localStorage.getItem("clothing-store-favorites"))).toBe("[]");
    await other.goto("/favorites");
    await other.getByRole("button", { name: /Понятно|Только необходимые/ }).click();
    await other.getByRole("button", { name: /Удалить .* из избранного/ }).click();
    await expect.poll(() => [...products]).toEqual(["existing"]);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(favorites).toContainText("Избранное 1");
    await page.getByRole("button", { name: "Выйти", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Вход в личный кабинет" })).toBeVisible();
    await expect.poll(() => page.evaluate(() => localStorage.getItem("clothing-store-favorites"))).toBe("[]");
    expect([...products]).toEqual(["existing"]);
  } finally { await other.close(); }
});

test("profile, addresses and orders retain navigation history on small and large screens", async ({ page }) => {
  await page.route("**/api/account/**", route => {
    const action = new URL(route.request().url()).pathname.split("/").pop();
    const json = action === "session" ? { customer } : action === "favorites" ? { owner: customer.id, products: [] }
      : action === "addresses" ? { addresses: [], count: 0 } : { orders: [], count: 0 };
    return route.fulfill({ json });
  });
  await page.goto("/account");
  await page.getByRole("button", { name: /Понятно|Только необходимые/ }).click();
  for (const width of [1440, 360]) {
    await page.setViewportSize({ width, height: 850 });
    await page.getByRole("button", { name: "Адреса", exact: true }).click();
    await expect(page).toHaveURL(/#addresses$/);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Адреса" })).toBeVisible();
    await page.getByRole("button", { name: "Мои заказы" }).click();
    await expect(page.getByText("Пока нет заказов")).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("heading", { name: "Адреса" })).toBeVisible();
    await page.getByRole("button", { name: "Личные данные" }).click();
    await expect(page.getByRole("heading", { name: "Личные данные" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});
