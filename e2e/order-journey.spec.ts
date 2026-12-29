import { expect, test } from "@playwright/test";

test("mobile order allows two identical partial returns, retrying a lost response only once", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const customer = { id: "cus_fixture", email: "customer@example.test", first_name: "Анна", last_name: "", phone: "" };
  const item = { id: "item_1", product_id: "prod_baseline", variant_id: "variant_baseline", title: "Рубашка", variant_title: "Белая, M", quantity: 2, unit_price: 4000, total: 8000 };
  const order = {
    id: "order_fixture", display_id: 501, status: "completed", created_at: "2026-12-01T10:00:00Z",
    total: 8000, currency_code: "rub", discount_total: null, shipping_total: null, shipping_methods: [], items: [item],
    shipments: [{ carrier: "cdek", number: "123456789", stage: "delivered", status: "Вручено" }],
  };
  const attempts: string[] = [];
  const additions: unknown[] = [];
  await page.route("**/store/carts/cart_reorder/line-items*", route => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204 });
    additions.push(route.request().postDataJSON());
    return route.fulfill({ json: { cart: { id: "cart_reorder", currency_code: "rub", total: 1899,
      items: [{ ...item, quantity: 1, unit_price: 1899, total: 1899, product_handle: "mario-mikke-baseline-coat" }] } } });
  });
  const records = new Map<string, object>();
  await page.route("**/api/account/**", async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.pathname === "/api/account/session") return route.fulfill({ json: { customer } });
    if (url.pathname === "/api/account/cart") return route.fulfill({ json: {
      cart: { id: "cart_reorder", items: [] }, cart_access_token: "a".repeat(64),
    } });
    if (url.pathname === "/api/account/orders") return route.fulfill({ json: { orders: [order], count: 1 } });
    if (url.pathname !== "/api/account/returns") return route.abort();
    if (req.method() === "GET") {
      expect(url.searchParams.get("order_id")).toBe(order.id);
      const quantity = item.quantity - records.size;
      return route.fulfill({ json: { available: quantity ? [{ id: item.id, quantity }] : [], cases: [...records.values()] } });
    }
    const body = req.postDataJSON();
    expect(body).toMatchObject({ order_id: order.id, method: "cdek", items: [{ id: item.id, quantity: 1, reason: "size" }] });
    attempts.push(body.key);
    if (!records.has(body.key)) records.set(body.key, {
      id: "rma_" + records.size, status: "requested", created_at: order.created_at,
      items: [{ ...body.items[0], title: "Рубашка, Белая, M" }], method: "cdek",
    });
    if (attempts.length === 1) return route.abort("connectionreset");
    return route.fulfill({ json: { request: records.get(body.key) } });
  });
  await page.goto("/account#orders");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await page.getByRole("button", { name: /Понятно|Только необходимые/ }).click();
  await page.getByText("Заказ № 501", { exact: false }).click();
  await expect(page.getByRole("button", { name: "Скопировать номер заказа" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Купить снова/ })).toBeVisible();
  await expect(page.getByText("Трек № 123456789")).toBeVisible();
  await page.getByRole("button", { name: "Возвраты по заказу" }).click();
  const selectItem = async () => {
    await page.getByRole("checkbox", { name: /Рубашка/ }).check();
    await page.getByLabel("Причина").selectOption("size");
    await page.getByLabel("Как удобнее вернуть вещи?").selectOption("cdek");
  };
  await selectItem();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const submit = page.getByRole("button", { name: "Отправить заявку" });
  await submit.click();
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
  await submit.click();
  await expect(page.getByText("На рассмотрении")).toHaveCount(1);
  expect(attempts[1]).toBe(attempts[0]);
  await selectItem();
  await submit.click();
  await expect.poll(() => attempts.length).toBe(3);
  expect(attempts[2]).not.toBe(attempts[1]);
  await expect(page.getByText("На рассмотрении")).toHaveCount(2);
  await page.getByRole("button", { name: /Купить снова/ }).click();
  await expect(page.getByText("Товар добавлен в корзину")).toBeVisible();
  expect(additions).toEqual([{ variant_id: "variant_baseline", quantity: 1 }]);
  await expect(page.getByText(/Нет доступных позиций/)).toBeVisible();
});

test("guest order hides the token, switches orders on a new email link and clears stale details on error", async ({ page }) => {
  const first = "a".repeat(90), second = "b".repeat(90);
  let expired = false;
  await page.route("**/store/order-tracking", async route => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204 });
    const token = route.request().postDataJSON().token;
    if (expired || ![first, second].includes(token)) return route.fulfill({ status: 404, json: {} });
    return route.fulfill({ json: { display_id: token === first ? 501 : 502, status: "pending", shipments: [
      { carrier: "cdek", number: token === first ? "123456789" : "987654321", stage: "transit", status: "В пути" },
    ] } });
  });
  await page.goto("/order#" + first);
  await page.getByRole("button", { name: /Понятно|Только необходимые/ }).click();
  await expect(page.getByText("Трек № 123456789")).toBeVisible();
  await expect(page).toHaveURL(/\/order$/);
  await page.evaluate(hash => { window.location.hash = hash; }, second);
  await expect(page.getByText("Трек № 987654321")).toBeVisible();
  await expect(page).toHaveURL(/\/order$/);
  expired = true;
  await page.getByRole("button", { name: "Обновить" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Не удалось открыть заказ" })).toBeVisible();
  await expect(page.getByText(/Трек №/)).toHaveCount(0);
});
