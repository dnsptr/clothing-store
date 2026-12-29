import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";

import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import {
  BANK_PAYMENT_URL,
  DEFAULT_APP_URL,
  DEFAULT_FIXTURE_URL,
  type PaymentScenario,
} from "./fixtures/payment-baseline";

const APP_URL = process.env.PAYMENT_APP_URL ?? DEFAULT_APP_URL;
const FIXTURE_URL = process.env.PAYMENT_FIXTURE_URL ?? DEFAULT_FIXTURE_URL;
const EVIDENCE_DIRECTORY = resolve(".omo/evidence/payment-lifecycle-hardening/task-1");

const CART_ITEM = {
  product: {
    id: "baseline-coat",
    productId: "prod_baseline",
    handle: "mario-mikke-baseline-coat",
    name: "Baseline coat",
    price: 1899,
    category: "Outerwear",
    categorySlug: "outerwear",
    materialSlugs: [],
    availableSizes: ["M"],
    images: [],
    colors: [{ name: "Black", hex: "#111111" }],
    options: [{ title: "Размер", values: ["M"] }],
    variants: [{
      variantId: "variant_baseline",
      sku: "BASELINE-COAT-M",
      options: { Размер: "M", Цвет: "Black" },
      price: 1899,
      available: true,
    }],
    available: true,
  },
  selectedSize: "M",
  selectedColor: { name: "Black", hex: "#111111" },
  variantId: "variant_baseline",
  lineItemId: "item_baseline",
  unitPrice: 1899,
  lineTotal: 1899,
  quantity: 1,
} as const;

type ObservationResponse = {
  readonly observations: readonly { readonly method: string; readonly path: string }[];
};

async function configureScenario(request: APIRequestContext, scenario: PaymentScenario): Promise<void> {
  const reset = await request.post(`${FIXTURE_URL}/__control/reset`);
  expect(reset.ok()).toBe(true);
  const configured = await request.post(`${FIXTURE_URL}/__control/scenario`, { data: { scenario } });
  expect(configured.ok()).toBe(true);
}

async function observations(request: APIRequestContext): Promise<ObservationResponse> {
  const response = await request.get(`${FIXTURE_URL}/__control/observations`);
  expect(response.ok()).toBe(true);
  const value: unknown = await response.json();
  if (!value || typeof value !== "object" || !("observations" in value) || !Array.isArray(value.observations)) {
    throw new TypeError("Invalid observation response from Store API fixture");
  }
  const parsed = value.observations.filter((item): item is { readonly method: string; readonly path: string } =>
    Boolean(item) && typeof item === "object" && "method" in item && typeof item.method === "string" &&
    "path" in item && typeof item.path === "string",
  );
  return { observations: parsed };
}

async function openCheckout(page: Page, initialDelivery = /Самовывоз/): Promise<void> {
  await page.addInitScript((cartItem) => {
    window.localStorage.setItem("clothing-store-cart-medusa", JSON.stringify([cartItem]));
    window.localStorage.setItem("clothing-store-medusa-cart", "cart_baseline");
    window.localStorage.setItem("clothing-store-cart-access", JSON.stringify({ cart_baseline: "a".repeat(64) }));
  }, CART_ITEM);
  await page.goto(`${APP_URL}/checkout`);
  await expect(page.locator('input[name="firstName"]')).toBeVisible();
  await expect(page.getByRole("tab", { name: initialDelivery })).toHaveAttribute("aria-selected", "true");
}

async function submitCheckout(page: Page): Promise<void> {
  await page.locator('input[name="firstName"]').fill("Anna");
  await page.locator('input[name="lastName"]').fill("Ivanova");
  await page.locator('input[name="email"]').fill("anna@example.test");
  await page.locator('input[name="phone"]').fill("+79990000000");
  await page.getByRole("checkbox", { name: /публичной оферты/ }).check();
  await page.getByRole("checkbox", { name: /политикой обработки/ }).check();
  await page.getByRole("button", { name: "Подтвердить заказ" }).click();
}

async function expectNoCartCompletion(request: APIRequestContext): Promise<void> {
  const captured = await observations(request);
  expect(captured.observations).toEqual(expect.arrayContaining([
    expect.objectContaining({ method: "POST", path: "/store/payment-collections" }),
    expect.objectContaining({ method: "POST", path: "/store/payment-collections/paycol_baseline/payment-sessions" }),
  ]));
  expect(captured.observations.some(({ path }) => path === "/store/carts/cart_baseline/complete")).toBe(false);
}

test.beforeAll(async () => {
  await mkdir(EVIDENCE_DIRECTORY, { recursive: true });
});

test("real checkout redirects a valid pending provider session without completing the cart", async ({ page, request }) => {
  // Given
  await configureScenario(request, "valid");
  await page.route(BANK_PAYMENT_URL, (route) => route.fulfill({
    contentType: "text/html",
    body: "<title>Bank fixture</title><main><h1>Bank payment boundary</h1></main>",
  }));
  await openCheckout(page);

  // When
  await Promise.all([
    page.waitForURL(BANK_PAYMENT_URL, { waitUntil: "commit", timeout: 15_000 }),
    submitCheckout(page),
  ]);

  // Then
  await expect(page).toHaveURL(BANK_PAYMENT_URL);
  await expect(page.getByRole("heading", { name: "Bank payment boundary" })).toBeVisible();
  await expectNoCartCompletion(request);
  await page.screenshot({ path: resolve(EVIDENCE_DIRECTORY, "browser-valid-redirect.png"), fullPage: true });
});

for (const scenario of ["malformed", "missing", "insecure"] as const) {
  test(`real checkout keeps the shopper on checkout for ${scenario} payment URL data`, async ({ page, request }) => {
    // Given
    await configureScenario(request, scenario);
    await openCheckout(page);

    // When
    await submitCheckout(page);

    // Then
    await expect(page).toHaveURL(`${APP_URL}/checkout`);
    await expect(page.locator("p[role='alert']")).toBeVisible();
    await expectNoCartCompletion(request);
  });
}

for (const scenario of ["wrong_status", "wrong_provider"] as const) {
  test(`real checkout enforces ${scenario} payment session gating`, async ({ page, request }) => {
    // Given
    await configureScenario(request, scenario);
    await openCheckout(page);

    // When
    await submitCheckout(page);

    // Then
    await expect(page).toHaveURL(`${APP_URL}/checkout`);
    await expect(page.locator("p[role='alert']")).toBeVisible();
    await expectNoCartCompletion(request);
  });
}

test("bank no-return leaves no verified storefront result", async ({ page, request }) => {
  // Given
  await configureScenario(request, "valid");
  await page.route(BANK_PAYMENT_URL, (route) => route.fulfill({
    contentType: "text/html",
    body: "<title>Bank fixture</title><main><h1>Awaiting bank action</h1></main>",
  }));
  await openCheckout(page);

  // When
  await submitCheckout(page);

  // Then
  await expect(page).toHaveURL(BANK_PAYMENT_URL);
  await expect(page.getByRole("heading", { name: "Awaiting bank action" })).toBeVisible();
  await expectNoCartCompletion(request);
  expect((await request.get(`${APP_URL}/payment/success`)).status()).toBe(404);
  expect((await request.get(`${APP_URL}/payment/fail`)).status()).toBe(404);
});

test("checkout ignores a previous own-courier check when a CDEK city suggestion changes the address", async ({ page, request }) => {
  await configureScenario(request, "valid");
  let checkedCity = "";
  const checkedCities: string[] = [];
  let releaseOldCheck: (() => void) | undefined;
  let oldCheckStarted = false;

  await page.route("**/store/carts/cart_baseline", async (route) => {
    if (route.request().method() === "POST") {
      const body: unknown = route.request().postDataJSON();
      if (body && typeof body === "object" && "shipping_address" in body) {
        const address = body.shipping_address;
        if (address && typeof address === "object" && "city" in address && typeof address.city === "string") {
          checkedCity = address.city;
          checkedCities.push(address.city);
        }
      }
    }
    await route.continue();
  });
  await page.route("**/store/shipping-options?**", async (route) => {
    const cityAtRequest = checkedCity;
    if (cityAtRequest === "Твер") {
      oldCheckStarted = true;
      await new Promise<void>((resolve) => { releaseOldCheck = resolve; });
    }
    await route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: {
        shipping_options: [
          { id: "shipping_cdek", name: "СДЭК ПВЗ", type: { code: "cdek-pvz" }, amount: 0 },
          ...(cityAtRequest ? [{ id: "shipping_own", name: "Курьер по Москве", type: { code: "own-courier-mkad" }, amount: 0 }] : []),
        ],
      },
    });
  });
  await page.route("**/store/cdek/cities?**", (route) => route.fulfill({
    headers: { "access-control-allow-origin": "*" },
    json: { cities: [{ code: 69, city: "Тверь", region: "Тверская область" }] },
  }));
  await page.addInitScript((cartItem) => {
    window.localStorage.setItem("clothing-store-cart-medusa", JSON.stringify([cartItem]));
    window.localStorage.setItem("clothing-store-medusa-cart", "cart_baseline");
    window.localStorage.setItem("clothing-store-cart-access", JSON.stringify({ cart_baseline: "a".repeat(64) }));
  }, CART_ITEM);
  await page.goto(`${APP_URL}/checkout`);
  await expect(page.locator('input[name="firstName"]')).toBeVisible();
  await expect(page.getByRole("tab", { name: /СДЭК ПВЗ/ })).toBeVisible();

  const ownCourierTab = page.getByRole("tab", { name: /Курьер по Москве/ });
  const checkDelivery = page.getByRole("button", { name: "Проверить доставку курьером" });
  await page.locator('input[name="zip"]').first().fill("123456");
  await page.locator('input[name="address"]').first().fill("Тверская 1");
  await checkDelivery.click();
  await expect(ownCourierTab).toBeVisible();

  const cdekCityInput = page.getByPlaceholder("Начните вводить город (напр. Москва, Санкт-Петербург)");
  await cdekCityInput.fill("Твер");
  await expect(ownCourierTab).toHaveCount(0);
  await expect(page.getByText("Тверь", { exact: true })).toBeVisible();
  await checkDelivery.click();
  await expect.poll(() => oldCheckStarted).toBe(true);
  await cdekCityInput.focus();
  await page.getByText("Тверь", { exact: true }).click();
  await expect(cdekCityInput).toHaveValue("Тверь");
  await expect(checkDelivery).toBeEnabled();
  const staleResponse = page.waitForResponse((response) =>
    response.url().includes("/store/shipping-options?") && response.status() === 200,
  );
  releaseOldCheck?.();
  await staleResponse;
  await page.evaluate(() => new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  ));
  expect(checkedCities).toEqual(["Москва", "Твер"]);
  await expect(ownCourierTab).toHaveCount(0);
});

test("mobile checkout previews a CDEK map pin without silently accepting the first address", async ({ page, request }) => {
  await configureScenario(request, "valid");
  await page.setViewportSize({ width: 390, height: 844 });
  const cors = { "access-control-allow-origin": "*" };
  await page.route("**/store/shipping-options?**", route => route.fulfill({
    headers: cors,
    json: { shipping_options: [
      { id: "shipping_cdek", name: "СДЭК ПВЗ", type: { code: "cdek-pvz" }, amount: 350 },
      { id: "shipping_baseline", name: "Самовывоз", type: { code: "pickup-store" }, amount: 0 },
    ] },
  }));
  await page.route("**/store/cdek/pvz?**", route => route.fulfill({
    headers: cors,
    json: { pvz: [
      { code: "MSK1", name: "Первый", type: "PVZ", location: { city_code: 44, city: "Москва", address: "Арбат, 10" }, work_time: "09–18" },
      { code: "MSK2", name: "Второй", type: "PVZ", location: { city_code: 44, city: "Москва", address: "Тверская, 7", latitude: 55.759, longitude: 37.61 }, work_time: "10–21", nearest_metro_station: "Охотный Ряд" },
    ] },
  }));
  await page.route("https://tile.openstreetmap.org/**", route => route.fulfill({
    contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>',
  }));
  await openCheckout(page, /СДЭК ПВЗ/);
  const open = page.getByRole("button", { name: "Выбрать пункт выдачи", exact: true });
  await expect(open).toBeVisible();
  await open.click();
  const dialog = page.getByRole("dialog", { name: "Выберите пункт выдачи" });
  await dialog.getByRole("button", { name: "На карте" }).click();
  await dialog.getByTitle("Тверская, 7").click();
  await expect(dialog.getByText("м. Охотный Ряд · 10–21", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Выбрать этот пункт выдачи" }).click();
  await expect(page.getByText("Второй", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Изменить" }).click();
  await dialog.getByRole("searchbox").fill("Арбат");
  await dialog.getByRole("button", { name: "На карте" }).click();
  await expect(dialog.getByText(/нет координат/)).toBeVisible();
  await dialog.getByRole("button", { name: /Списком/ }).click();
  await dialog.getByText("Арбат, 10").click();
  await dialog.getByRole("button", { name: "Закрыть" }).click();
  await expect(page.getByText("Второй", { exact: true })).toBeVisible();
  await page.locator("summary").filter({ hasText: "СБП" }).click();
  await expect(page.getByText(/отсканируйте QR-код/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("Yandex checkout requires a chosen city and point, ignores a late old-city response, and sends the chosen station", async ({ page, request }) => {
  await configureScenario(request, "valid");
  const points = {
    moscow: [
      { id: "station_moscow_a", name: "Пункт Тверская", type: "pickup_point", address: { full_address: "Москва, Тверская, 7", city: "Москва" }, position: { latitude: 55.759, longitude: 37.61 } },
      { id: "station_moscow_b", name: "Пункт Арбат", type: "terminal", address: { full_address: "Москва, Арбат, 10", city: "Москва" } },
    ],
    kazan: [
      { id: "station_kazan", name: "Пункт Баумана", type: "pickup_point", address: { full_address: "Казань, Баумана, 1", city: "Казань" } },
    ],
  };
  const shippingRequests: unknown[] = [];
  let releaseMoscow: (() => void) | undefined;
  let firstMoscowRequest = true;
  const cors = { "access-control-allow-origin": "*" };
  await page.route("**/store/shipping-options?**", (route) => route.fulfill({
    headers: cors,
    json: { shipping_options: [
      { id: "so_yandex_fixture", name: "Яндекс Маркет", type: { code: "yandex-pvz" }, amount: 0 },
      { id: "shipping_baseline", name: "Самовывоз", type: { code: "pickup-store" }, amount: 0 },
    ] },
  }));
  await page.route("**/store/yandex/cities?**", (route) => route.fulfill({
    headers: cors,
    json: { cities: [
      { geo_id: 213, city: "Москва" },
      { geo_id: 43, city: "Казань" },
    ] },
  }));
  await page.route("**/store/yandex/pvz?**", async (route) => {
    const geoId = new URL(route.request().url()).searchParams.get("geo_id");
    if (geoId === "213" && firstMoscowRequest) {
      firstMoscowRequest = false;
      await new Promise<void>((resolve) => { releaseMoscow = resolve; });
    }
    await route.fulfill({ headers: cors, json: { points: geoId === "213" ? points.moscow : points.kazan } });
  });
  await page.route("**/store/yandex/calculate", (route) => {
    const input = route.request().postDataJSON() as { platform_station_id: string };
    if (input.platform_station_id === "station_kazan") {
      return route.fulfill({ status: 502, headers: cors, json: { message: "Unavailable" } });
    }
    return route.fulfill({ headers: cors, json: { customer_cost: 310.75, currency: "RUB" } });
  });
  let actualShippingAmount = 300;
  let shippingApplied = false;
  // The isolated API must retain the delivery total across cart reloads and
  // payment collection creation, just like the real Medusa backend.
  await page.route(/\/store\/(?:carts\/cart_baseline(?:\?|$)|payment-collections(?:\/|$))/, async (route) => {
    if (route.request().method() === "OPTIONS") return route.continue();
    const response = await route.fetch();
    const payload = await response.json();
    if (shippingApplied && payload.cart) {
      payload.cart.shipping_total = actualShippingAmount;
      payload.cart.total = 1899 + actualShippingAmount;
    }
    if (shippingApplied && payload.payment_collection) {
      payload.payment_collection.amount = 1899 + actualShippingAmount;
      for (const session of payload.payment_collection.payment_sessions ?? []) session.amount = 1899 + actualShippingAmount;
    }
    await route.fulfill({ response, json: payload });
  });
  await page.route("**/store/carts/cart_baseline/shipping-methods", async (route) => {
    shippingRequests.push(route.request().postDataJSON());
    const original = await route.fetch();
    const payload = await original.json();
    shippingApplied = true;
    await route.fulfill({
      response: original,
      json: { cart: { ...payload.cart, shipping_total: actualShippingAmount, total: 1899 + actualShippingAmount } },
    });
  });
  await page.route(BANK_PAYMENT_URL, (route) => route.fulfill({
    contentType: "text/html",
    body: "<title>Bank fixture</title><main><h1>Bank payment boundary</h1></main>",
  }));
  await page.addInitScript((cartItem) => {
    window.localStorage.setItem("clothing-store-cart-medusa", JSON.stringify([cartItem]));
    window.localStorage.setItem("clothing-store-medusa-cart", "cart_baseline");
    window.localStorage.setItem("clothing-store-cart-access", JSON.stringify({ cart_baseline: "a".repeat(64) }));
  }, CART_ITEM);
  await page.goto(`${APP_URL}/checkout`);
  await expect(page.getByRole("tab", { name: /Яндекс Маркет/ })).toHaveAttribute("aria-selected", "true");
  const city = page.locator('input[name="yandexCity"]');
  await expect(city).toHaveValue("");
  await submitCheckout(page);
  await expect(page.getByText("Выберите город из списка", { exact: true })).toBeVisible();
  expect(shippingRequests).toHaveLength(0);

  await city.fill("Москва");
  await expect(page.getByText("Москва", { exact: true }).last()).toBeVisible();
  await page.getByText("Москва", { exact: true }).last().click();
  await expect.poll(() => releaseMoscow !== undefined).toBe(true);
  await city.fill("Казань");
  await expect(page.getByText("Казань", { exact: true }).last()).toBeVisible();
  await page.getByText("Казань", { exact: true }).last().click();
  const picker = page.getByRole("button", { name: "Выбрать пункт выдачи", exact: true });
  const confirm = page.getByRole("button", { name: "Выбрать этот пункт выдачи" });
  await picker.click();
  await expect(page.getByText("Казань, Баумана, 1")).toBeVisible();
  const staleMoscowResponse = page.waitForResponse((response) =>
    response.url().includes("/store/yandex/pvz?geo_id=213") && response.status() === 200,
  );
  releaseMoscow?.();
  await staleMoscowResponse;
  await page.evaluate(() => new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  ));
  await expect(page.getByText("Москва, Арбат, 10")).toHaveCount(0);
  await page.getByRole("dialog").getByRole("button", { name: "Закрыть" }).click();
  await page.getByRole("button", { name: "Подтвердить заказ" }).click();
  await expect(page.getByText("Выберите пункт выдачи Яндекс Маркет")).toBeVisible();
  expect(shippingRequests).toHaveLength(0);

  await picker.click();
  await page.getByText("Казань, Баумана, 1").click();
  await confirm.click();
  await expect(page.getByText("Выбранный пункт Яндекс Маркет:")).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "Не удалось рассчитать доставку Яндекс Маркет" })).toBeVisible();
  await page.getByRole("button", { name: "Подтвердить заказ" }).click();
  expect(shippingRequests).toHaveLength(0);
  await city.fill("Москва");
  await expect(page.getByText("Выбранный пункт Яндекс Маркет:")).toHaveCount(0);
  expect(shippingRequests).toHaveLength(0);
  await expect(page.getByText("Москва", { exact: true }).last()).toBeVisible();
  await page.getByText("Москва", { exact: true }).last().click();
  await picker.click();
  await expect(page.getByText("Москва, Арбат, 10")).toBeVisible();
  await page.getByText("Москва, Арбат, 10").click();
  await confirm.click();
  await expect(page.getByText("Пункт Арбат", { exact: true })).toBeVisible();
  await expect(page.getByText("310,75 ₽")).toHaveCount(2);
  await page.getByRole("button", { name: "Подтвердить заказ" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Стоимость доставки изменилась" })).toBeVisible();
  await expect(page).toHaveURL(`${APP_URL}/checkout`);
  expect((await observations(request)).observations.some(({ path }) => path.endsWith("/payment-sessions"))).toBe(false);
  expect(shippingRequests).toHaveLength(1);
  actualShippingAmount = 310.75;
  await page.route("https://tile.openstreetmap.org/**", route => route.abort());
  await page.getByRole("button", { name: "Изменить" }).click();
  await page.getByRole("button", { name: "На карте" }).click();
  await expect(page.getByText(/Не удалось загрузить карту/)).toBeVisible({ timeout: 20000 });
  await page.getByRole("button", { name: /Списком/ }).click();
  await page.getByText("Москва, Тверская, 7").click();
  await confirm.click();
  await expect(page.getByText("310,75 ₽")).toHaveCount(2);
  await page.getByRole("button", { name: "Подтвердить заказ" }).click();
  await expect(page).toHaveURL(`${APP_URL}/checkout`);
  await page.getByRole("button", { name: "Перейти к оплате" }).click();
  await expect(page).toHaveURL(BANK_PAYMENT_URL);
  expect(shippingRequests[1]).toEqual({
    option_id: "so_yandex_fixture",
    data: {
      platform_station_id: "station_moscow_a",
      pvz_name: "Пункт Тверская",
      pvz_address: "Москва, Тверская, 7",
      city: "Москва",
      geo_id: 213,
      delivery_mode: "yandex-pvz",
    },
  });
});

test("Yandex checkout drops a chosen point on reload and distinguishes unavailable points from an empty city", async ({ page, request }) => {
  await configureScenario(request, "valid");
  const cors = { "access-control-allow-origin": "*" };
  const shippingRequests: unknown[] = [];
  let pointsUnavailable = false;
  await page.route("**/store/shipping-options?**", (route) => route.fulfill({
    headers: cors,
    json: { shipping_options: [
      { id: "so_yandex_fixture", name: "Яндекс Маркет", type: { code: "yandex-pvz" }, amount: 0 },
      { id: "shipping_baseline", name: "Самовывоз", type: { code: "pickup-store" }, amount: 0 },
    ] },
  }));
  await page.route("**/store/yandex/cities?**", (route) => route.fulfill({
    headers: cors,
    json: { cities: [{ geo_id: 213, city: "Москва" }, { geo_id: 43, city: "Казань" }] },
  }));
  await page.route("**/store/yandex/pvz?**", (route) => {
    if (pointsUnavailable) return route.fulfill({ status: 503, headers: cors, json: { message: "Unavailable" } });
    return route.fulfill({
      headers: cors,
      json: { points: new URL(route.request().url()).searchParams.get("geo_id") === "43" ? [] : [
        { id: "station_moscow", name: "Пункт Тверская", type: "pickup_point", address: { full_address: "Москва, Тверская, 7", city: "Москва" } },
      ] },
    });
  });
  await page.route("**/store/carts/cart_baseline/shipping-methods", async (route) => {
    shippingRequests.push(route.request().postDataJSON());
    await route.continue();
  });
  await page.addInitScript((cartItem) => {
    window.localStorage.setItem("clothing-store-cart-medusa", JSON.stringify([cartItem]));
    window.localStorage.setItem("clothing-store-medusa-cart", "cart_baseline");
    window.localStorage.setItem("clothing-store-cart-access", JSON.stringify({ cart_baseline: "a".repeat(64) }));
  }, CART_ITEM);
  await page.goto(`${APP_URL}/checkout`);
  const city = page.locator('input[name="yandexCity"]');
  await city.fill("Москва");
  await page.getByText("Москва", { exact: true }).last().click();
  await page.getByRole("button", { name: "Выбрать пункт выдачи", exact: true }).click();
  await page.getByText("Москва, Тверская, 7").click();
  await page.getByRole("button", { name: "Выбрать этот пункт выдачи" }).click();
  await expect(page.getByText("Выбранный пункт Яндекс Маркет:")).toBeVisible();
  await page.reload();
  await expect(city).toHaveValue("");
  await expect(page.getByText("Выбранный пункт Яндекс Маркет:")).toHaveCount(0);
  await city.fill("Казань");
  await page.getByText("Казань", { exact: true }).last().click();
  await expect(page.getByText("В этом городе нет доступных пунктов выдачи Яндекс Маркет.")).toBeVisible();
  pointsUnavailable = true;
  await city.fill("Москва");
  await page.getByText("Москва", { exact: true }).last().click();
  await expect(page.getByRole("alert").filter({ hasText: "Не удалось загрузить пункты выдачи Яндекс Маркет" })).toBeVisible();
  await expect(page.getByText("В этом городе нет доступных пунктов выдачи Яндекс Маркет.")).toHaveCount(0);
  await submitCheckout(page);
  await expect(page.getByText("Выберите пункт выдачи Яндекс Маркет")).toBeVisible();
  expect(shippingRequests).toHaveLength(0);
});

test("checkout excludes legacy Russian Post options returned by the backend", async ({ page, request }) => {
  await configureScenario(request, "valid");
  await page.route("**/store/shipping-options?**", route => route.fulfill({
    headers: { "access-control-allow-origin": "*" },
    json: { shipping_options: [
      { id: "shipping_postal_legacy", name: "Почта России", type: { code: "pochta-parcel" }, amount: 350 },
      { id: "shipping_baseline", name: "Самовывоз", type: { code: "pickup-store" }, amount: 0 },
    ] },
  }));
  await openCheckout(page);
  await expect(page.getByRole("tab", { name: /почта/i })).toHaveCount(0);
});

test("checkout requires renewed consent when preparation changes the displayed pickup total", async ({ page, request }) => {
  await configureScenario(request, "valid");
  let changedPrice = false;
  await page.route("**/store/**", async route => {
    if (route.request().method() === "OPTIONS") return route.continue();
    if (route.request().method() === "POST" && new URL(route.request().url()).pathname.endsWith("/shipping-methods")) {
      changedPrice = true;
    }
    const response = await route.fetch();
    const body = await response.json();
    if (changedPrice && body.cart) {
      body.cart.total = 2499;
      body.cart.subtotal = 2499;
      body.cart.items = body.cart.items.map((item: Record<string, unknown>) => ({ ...item, unit_price: 2499, total: 2499 }));
    }
    if (changedPrice && body.payment_collection) {
      body.payment_collection.amount = 2499;
      for (const session of body.payment_collection.payment_sessions ?? []) session.amount = 2499;
    }
    await route.fulfill({ response, json: body });
  });
  await page.route(BANK_PAYMENT_URL, route => route.fulfill({
    contentType: "text/html", body: "<title>Bank fixture</title><main>Bank payment boundary</main>",
  }));
  await openCheckout(page);
  await submitCheckout(page);
  await expect(page).toHaveURL(`${APP_URL}/checkout`);
  expect((await observations(request)).observations.some(({ path }) => path.endsWith("/payment-sessions"))).toBe(false);
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(BANK_PAYMENT_URL);
  await expectNoCartCompletion(request);
});
