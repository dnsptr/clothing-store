import { expect, test } from "@playwright/test";
import {
  DEFAULT_APP_URL,
  DEFAULT_FIXTURE_URL,
  RETURN_CARTS,
  SAMPLE_CART_ITEM,
  seedCart,
  setPaymentStatusOverride,
  resetFixture,
} from "./fixtures/payment-return";
import { BANK_PAYMENT_URL, FIXTURE_CART_ACCESS_TOKEN } from "./fixtures/store-api-fixture";

const APP_URL = process.env.PAYMENT_APP_URL ?? DEFAULT_APP_URL;
const FIXTURE_URL = process.env.PAYMENT_FIXTURE_URL ?? DEFAULT_FIXTURE_URL;
const RELEASE_HELD_CART_HYDRATION_EVENT = "e2e:release-held-cart-hydration";
const HELD_CART_HYDRATION_ATTRIBUTE = "data-e2e-held-cart-hydration";

test.describe("Payment Return UI", () => {
  test.beforeEach(async ({ request }) => {
    await resetFixture(request, FIXTURE_URL);
  });

  for (const consent of ["necessary", "analytics"]) {
    test(`paid order reports a single private purchase only with consent (${consent})`, async ({ page }) => {
      const credential = "P".repeat(132);
      await page.addInitScript(({ choice, token, cartId, access }) => {
        localStorage.setItem("mm-analytics-consent-v1", choice);
        sessionStorage.setItem("clothing-store-payment-return", JSON.stringify({ cartId, returnToken: token }));
        localStorage.setItem("clothing-store-cart-access", JSON.stringify({ [cartId]: access }));
      }, { choice: consent, token: credential, cartId: RETURN_CARTS.ready, access: FIXTURE_CART_ACCESS_TOKEN });
      const reads: string[] = [];
      const scriptUrls: string[] = [];
      await page.route("https://mc.yandex.ru/**", async route => {
        scriptUrls.push(route.request().url());
        await route.fulfill({ contentType: "application/javascript", body: "/* offline */" });
      });
      await page.route("**/store/payment-return", route => route.fulfill({ json: { payment: "confirmed", order: "ready" } }));
      await page.route("**/store/order-link", route => route.fulfill({ json: { token: "L".repeat(100), display_id: 84 } }));
      await page.route("**/store/order-purchase", async route => {
        const req = route.request();
        expect(req.postDataJSON()).toEqual({ cart_id: RETURN_CARTS.ready });
        expect(req.headers()["x-cart-access-token"]).toBe(FIXTURE_CART_ACCESS_TOKEN);
        reads.push(req.method());
        await route.fulfill({ json: { purchase: {
          id: "mm-84", revenue: 2249, products: [{ id: "prod_baseline", price: 1899, quantity: 1 }],
          unexpected: "private@example.test",
        } } });
      });
      await page.goto(`${APP_URL}/checkout/success?mm_return=${credential}`);
      await expect(page.getByRole("link", { name: "Посмотреть заказ" })).toBeVisible();
      await expect(page.getByText("Заказ № 84", { exact: true })).toBeVisible();
      await expect(page).toHaveURL(`${APP_URL}/checkout/success`);
      const queue = () => page.evaluate(() => window.mmEcommerce ?? []);
      if (consent === "analytics") {
        await expect.poll(queue).toEqual([{ ecommerce: { currencyCode: "RUB",
          purchase: { actionField: { id: "mm-84", revenue: 2249 }, products: [{ id: "prod_baseline", price: 1899, quantity: 1 }] },
        } }]);
        expect(reads).toEqual(["POST"]);
      } else {
        expect(await queue()).toEqual([]);
        expect(reads).toEqual([]);
        expect(scriptUrls).toEqual([]);
      }
      await page.reload();
      await expect(page.getByRole("heading", { name: /Оплата прошла успешно/ })).toBeVisible();
      if (consent === "analytics") await expect.poll(() => reads.length).toBe(2);
      expect(await queue()).toEqual([]);
    });
  }

  test("a return from a different device checks only the linked attempt, including after reload", async ({ page }) => {
    const token = "R".repeat(132);
    const reads: unknown[] = [];
    await page.route("**/store/payment-return", async (route) => {
      const request = route.request();
      reads.push([request.method(), request.postDataJSON(), request.headers()["x-cart-access-token"]]);
      await route.fulfill({ json: { payment: "confirmed", order: "ready" } });
    });
    await page.goto(`${APP_URL}/checkout/fail?mm_return=${token}&Status=REJECTED`);
    const success = page.getByRole("heading", { name: /Оплата прошла успешно/ });
    await expect(success).toBeVisible();
    await expect(page).toHaveURL(`${APP_URL}/checkout/fail`);
    const before = reads.length;
    expect(before).toBeGreaterThan(0);
    await page.reload();
    await expect(success).toBeVisible();
    expect(reads.length).toBeGreaterThan(before);
    for (const read of reads) expect(read).toEqual(["POST", { token }, undefined]);
    await page.goto(`${APP_URL}/checkout/success`);
    await expect(page.getByRole("heading", { name: /Статус платежа не подтверждён/ })).toBeVisible();
  });

  test("timeout offers status recheck without a second payment or clearing a different cart", async ({ page }) => {
    await seedCart(page, RETURN_CARTS.ready);
    const token = "P".repeat(132);
    let confirmed = false;
    const unexpected: string[] = [];
    page.on("request", (req) => {
      if (/\/store\/(payment-collections|payment-status|carts\/[^/]+\/complete)/.test(req.url())) unexpected.push(req.url());
    });
    await page.route("**/store/payment-return", (route) => route.fulfill({
      json: confirmed ? { payment: "confirmed", order: "ready" } : { payment: "pending", order: "pending" },
    }));
    await page.goto(`${APP_URL}/checkout/success?mm_return=${token}`);
    await expect(page.getByRole("heading", { name: "Ожидаем подтверждения оплаты" })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole("link", { name: "Связаться с магазином" })).toHaveAttribute("href", "/info/contacts");
    await expect(page.getByRole("link", { name: "Вернуться к оформлению" })).not.toBeVisible();
    confirmed = true;
    await page.getByRole("button", { name: "Проверить статус" }).click();
    await expect(page.getByRole("heading", { name: /Оплата прошла успешно/ })).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("clothing-store-medusa-cart"))).toBe(RETURN_CARTS.ready);
    expect(unexpected).toEqual([]);
  });

  test("bad return credentials never fall back to a previously paid cart", async ({ page }) => {
    await seedCart(page, RETURN_CARTS.ready);
    const token = "D".repeat(132);
    const cartReads: string[] = [];
    page.on("request", (req) => {
      if (req.url().includes("/store/payment-status/")) cartReads.push(req.url());
    });
    await page.route("**/store/payment-return", (route) => route.fulfill({ status: 404 }));
    for (const param of ["", "invalid", token, token + "&mm_return=" + token]) {
      await page.goto(`${APP_URL}/checkout/success?mm_return=${param}&Success=true`);
      await expect(page.getByRole("heading", { name: /Статус платежа не подтверждён/ })).toBeVisible();
      await expect(page).toHaveURL(`${APP_URL}/checkout/success`);
    }
    expect(cartReads).toEqual([]);
  });

  test("matching bank token clears only the originating cart, even if the status arrives late", async ({ page }) => {
    await seedCart(page, RETURN_CARTS.pending);
    const token = "C".repeat(132);
    await page.route("**/store/payment-collections/*/payment-sessions", async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      json.payment_collection.payment_sessions[0].data.returnToken = token;
      await route.fulfill({ response, json });
    });
    await page.route(BANK_PAYMENT_URL, (route) => route.fulfill({
      status: 302, headers: { location: `${APP_URL}/checkout/success?mm_return=${token}` },
    }));
    let ready = false;
    await page.route("**/store/payment-return", (route) => route.fulfill({
      json: { payment: "confirmed", order: ready ? "ready" : "pending" },
    }));
    await page.goto(`${APP_URL}/checkout`);
    await page.locator('input[name="firstName"]').fill("Анна");
    await page.locator('input[name="lastName"]').fill("Иванова");
    await page.locator('input[name="email"]').fill("anna@example.test");
    await page.locator('input[name="phone"]').fill("+79990000000");
    await page.getByRole("checkbox", { name: /публичной оферты/ }).check();
    await page.getByRole("checkbox", { name: /политикой обработки/ }).check();
    await page.getByRole("button", { name: "Подтвердить заказ" }).click();
    await expect(page.getByRole("heading", { name: "Оплата принята, заказ формируется" })).toBeVisible({ timeout: 15000 });
    expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("clothing-store-payment-return") || "null")))
      .toEqual({ cartId: RETURN_CARTS.pending, returnToken: token });
    ready = true;
    await page.getByRole("button", { name: "Проверить статус" }).click();
    await expect(page.getByRole("heading", { name: /Оплата прошла успешно/ })).toBeVisible();
    await expect.poll(() => page.evaluate(() => localStorage.getItem("clothing-store-medusa-cart"))).toBeNull();
  });

  test("forged parameters on /checkout/success do not produce a paid state without backend confirmation", async ({
    page,
  }) => {
    // Given: cart is still pending on backend
    await seedCart(page, RETURN_CARTS.pending);

    // When: user arrives at /checkout/success with forged query params
    await page.goto(
      `${APP_URL}/checkout/success?PaymentId=forged_999&Status=CONFIRMED&Success=true`,
    );

    // Then: query parameters are stripped immediately
    await expect(page).toHaveURL(`${APP_URL}/checkout/success`);

    // And: initial state is neutral pending wording, not paid
    await expect(
      page.getByRole("heading", { name: "Проверяем статус оплаты..." }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Оплата прошла успешно! Заказ оформлен." }),
    ).not.toBeVisible();

    // And: cart is preserved while pending
    const storedCartId = await page.evaluate(() =>
      window.localStorage.getItem("clothing-store-medusa-cart"),
    );
    expect(storedCartId).toBe(RETURN_CARTS.pending);
  });

  test("URL query parameters are stripped immediately upon mount", async ({
    page,
  }) => {
    await seedCart(page, RETURN_CARTS.pending);

    await page.goto(
      `${APP_URL}/checkout/fail?PaymentId=123456&Status=REJECTED&ErrorCode=100`,
    );

    // Search string must be stripped from location
    await expect(page).toHaveURL(`${APP_URL}/checkout/fail`);
    const search = await page.evaluate(() => window.location.search);
    expect(search).toBe("");
  });

  test("backend confirmed and ready transitions to success state and clears cart exactly once", async ({
    page,
    request,
  }) => {
    // Given: cart starts in pending
    await seedCart(page, RETURN_CARTS.pending);
    await page.goto(`${APP_URL}/checkout/success`);

    // Verify initial neutral state
    await expect(
      page.getByRole("heading", { name: "Проверяем статус оплаты..." }),
    ).toBeVisible();

    // When: backend transitions to confirmed + ready
    await setPaymentStatusOverride(request, FIXTURE_URL, RETURN_CARTS.pending, {
      payment: "confirmed",
      order: "ready",
    });

    // Then: transitions to success state
    await expect(
      page.getByRole("heading", { name: "Оплата прошла успешно! Заказ оформлен." }),
    ).toBeVisible({ timeout: 10_000 });

    // And: "Продолжить покупки" action is available
    const continueShoppingLink = page.getByRole("link", { name: "Продолжить покупки" });
    await expect(continueShoppingLink).toBeVisible();
    await expect(continueShoppingLink).toHaveAttribute("href", "/catalog");

    // And: cart is cleared from storage exactly once
    await expect.poll(async () => {
      return page.evaluate(() => window.localStorage.getItem("clothing-store-medusa-cart"));
    }).toBeNull();

    await expect.poll(async () => {
      const storedCartItems = await page.evaluate(() =>
        window.localStorage.getItem("clothing-store-cart-medusa"),
      );
      return storedCartItems === null || storedCartItems === "[]";
    }).toBe(true);
  });

  test("confirmed ready cleanup cannot be overwritten by deferred cart hydration", async ({
    page,
  }) => {
    // Given: cart hydration's zero-delay callbacks cannot run until after cleanup.
    await page.addInitScript(({ heldAttribute, releaseEvent }) => {
      const originalSetTimeout = window.setTimeout;
      const heldCallbacks: (() => void)[] = [];
      let isHolding = true;

      window.setTimeout = Object.assign(
        function holdCartHydration(...timeoutArgs: Parameters<typeof window.setTimeout>): number {
          const [handler, timeout, ...args] = timeoutArgs;
          if (isHolding && timeout === 0 && typeof handler === "function") {
            heldCallbacks.push(() => handler(...args));
            window.sessionStorage.setItem(heldAttribute, "true");
            return 0;
          }

          return originalSetTimeout(...timeoutArgs);
        },
        originalSetTimeout,
      );

      window.addEventListener(releaseEvent, () => {
        isHolding = false;
        const callbacks = heldCallbacks.splice(0);
        window.sessionStorage.removeItem(heldAttribute);
        callbacks.forEach((callback) => callback());
      }, { once: true });
    }, {
      heldAttribute: HELD_CART_HYDRATION_ATTRIBUTE,
      releaseEvent: RELEASE_HELD_CART_HYDRATION_EVENT,
    });
    await seedCart(page, RETURN_CARTS.ready, [SAMPLE_CART_ITEM]);

    // When: confirmed-ready payment cleanup wins before deferred hydration.
    await page.goto(`${APP_URL}/checkout/success`);
    await expect.poll(async () => page.evaluate(
      (heldAttribute) => window.sessionStorage.getItem(heldAttribute),
      HELD_CART_HYDRATION_ATTRIBUTE,
    )).toBe("true");
    await expect(
      page.getByRole("heading", { name: "Оплата прошла успешно! Заказ оформлен." }),
    ).toBeVisible({ timeout: 10_000 });

    // Then: capability keys are removed before held hydration can run.
    await expect.poll(async () => page.evaluate(() => [
      window.localStorage.getItem("clothing-store-medusa-cart"),
      window.localStorage.getItem("medusa_cart_id"),
      window.localStorage.getItem("medusa_cart_id_v1"),
    ])).toEqual([null, null, null]);

    // And: releasing the stale callback cannot restore cart items or a capability key.
    await page.evaluate((releaseEvent) => {
      window.dispatchEvent(new Event(releaseEvent));
    }, RELEASE_HELD_CART_HYDRATION_EVENT);
    await expect.poll(async () => page.evaluate(() => {
      const storedItems = window.localStorage.getItem("clothing-store-cart-medusa");
      return storedItems === null || storedItems === "[]";
    })).toBe(true);
    await expect.poll(async () => page.evaluate(() => [
      window.localStorage.getItem("clothing-store-medusa-cart"),
      window.localStorage.getItem("medusa_cart_id"),
      window.localStorage.getItem("medusa_cart_id_v1"),
    ])).toEqual([null, null, null]);
  });

  test("backend failed state preserves cart items and offers retry link back to /checkout", async ({
    page,
  }) => {
    // Given: cart that has failed payment
    await seedCart(page, RETURN_CARTS.failed, [SAMPLE_CART_ITEM]);

    // When: arriving at /checkout/fail
    await page.goto(`${APP_URL}/checkout/fail`);

    // Then: displays honest failure message
    await expect(
      page.getByRole("heading", {
        name: "Оплата не была завершена или была отменена",
      }),
    ).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("link", { name: "Корзина" }).locator("span")).toHaveText("1");

    // And: retry button is present
    const retryLink = page.getByRole("link", { name: "Вернуться к оформлению" });
    await expect(retryLink).toBeVisible();
    await expect(retryLink).toHaveAttribute("href", "/checkout");

    // And: cart is preserved in localStorage
    const storedCartId = await page.evaluate(() =>
      window.localStorage.getItem("clothing-store-medusa-cart"),
    );
    expect(storedCartId).toBe(RETURN_CARTS.failed);

    // And: clicking retry takes user back to checkout with intact cart
    await retryLink.click();
    await expect(page).toHaveURL(`${APP_URL}/checkout`);
    await expect(page.locator('input[name="firstName"]')).toBeVisible();
  });

  test("missing or malformed cart shows neutral unverified status without leaking internals", async ({
    page,
  }) => {
    // Given: malformed cart ID in storage
    await page.addInitScript(() => {
      window.localStorage.setItem("clothing-store-medusa-cart", "invalid_cart_id");
    });

    // When: visiting return route
    await page.goto(`${APP_URL}/checkout/success`);

    // Then: renders neutral unverified state
    await expect(
      page.getByRole("heading", { name: "Статус платежа не подтверждён" }),
    ).toBeVisible();

    await expect(
      page.getByText(/Если деньги списаны, не платите повторно/),
    ).toBeVisible();

    // And: safe navigation options
    await expect(
      page.getByRole("link", { name: "Вернуться к оформлению" }),
    ).not.toBeVisible();
    await expect(
      page.getByRole("link", { name: "Перейти в каталог" }),
    ).toBeVisible();
  });

  test("backend HTTP 404 on status read renders neutral unverified status", async ({
    page,
  }) => {
    // Given: valid-format cart ID that backend returns 404 for (foreign or unknown)
    await seedCart(page, RETURN_CARTS.foreign);

    await page.goto(`${APP_URL}/checkout/success`);

    // Then: neutral unverified status is shown
    await expect(
      page.getByRole("heading", { name: "Статус платежа не подтверждён" }),
    ).toBeVisible({ timeout: 10_000 });

    await expect(
      page.getByRole("button", { name: "Проверить статус" }),
    ).toBeVisible();
  });

  test("confirmed payment with delayed order creation transitions to order_delayed and prevents payment retry", async ({
    page,
    request,
  }) => {
    await seedCart(page, RETURN_CARTS.pending);
    await setPaymentStatusOverride(request, FIXTURE_URL, RETURN_CARTS.pending, {
      payment: "confirmed",
      order: "pending",
    });

    await page.goto(`${APP_URL}/checkout/success`);

    // Must transition to order_delayed, NEVER to failed/timeout
    await expect(
      page.getByRole("heading", { name: "Оплата принята, заказ формируется" }),
    ).toBeVisible({ timeout: 5_000 });

    // Must NOT show payment retry button back to /checkout
    await expect(
      page.getByRole("link", { name: "Вернуться к оформлению" }),
    ).not.toBeVisible();

    // Must show continue button to catalog
    await expect(
      page.getByRole("link", { name: "Перейти в каталог" }),
    ).toBeVisible();
  });

  test("a confirmed payment remains non-retryable after reload when status verification is unavailable", async ({
    page,
    request,
  }) => {
    await seedCart(page, RETURN_CARTS.pending);
    await setPaymentStatusOverride(request, FIXTURE_URL, RETURN_CARTS.pending, {
      payment: "confirmed",
      order: "pending",
    });
    await page.goto(`${APP_URL}/checkout/success`);
    await expect(page.getByRole("heading", { name: "Оплата принята, заказ формируется" })).toBeVisible();
    const confirmedContext = await page.evaluate(() =>
      JSON.parse(window.sessionStorage.getItem("clothing-store-payment-return") || "null"),
    );
    expect(confirmedContext).toMatchObject({
      cartId: RETURN_CARTS.pending,
      paymentConfirmed: true,
    });

    // A different shopping cart must not replace this tab's confirmed bank-return authority.
    await page.evaluate(({ cartId, items, accessToken }) => {
      window.localStorage.setItem("clothing-store-medusa-cart", cartId);
      window.localStorage.setItem("clothing-store-cart-medusa", JSON.stringify(items));
      const capabilities = JSON.parse(window.localStorage.getItem("clothing-store-cart-access") || "{}");
      window.localStorage.setItem("clothing-store-cart-access", JSON.stringify({
        ...capabilities,
        [cartId]: accessToken,
      }));
    }, { cartId: RETURN_CARTS.failed, items: [SAMPLE_CART_ITEM], accessToken: FIXTURE_CART_ACCESS_TOKEN });
    await page.route(`**/store/payment-status/${RETURN_CARTS.pending}`, (route) => route.fulfill({
      status: 404,
      contentType: "application/json",
      body: JSON.stringify({ message: "Checkout resource not found" }),
    }));
    const unavailableStatus = page.waitForResponse((response) =>
      response.url().endsWith(`/store/payment-status/${RETURN_CARTS.pending}`) &&
      response.status() === 404,
    );
    await page.reload();
    await (await unavailableStatus).finished();
    await expect(page.getByRole("heading", { name: "Оплата принята, заказ формируется" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Вернуться к оформлению" })).not.toBeVisible();
    expect(await page.evaluate(() =>
      JSON.parse(window.sessionStorage.getItem("clothing-store-payment-return") || "null"),
    )).toEqual(confirmedContext);
    expect(await page.evaluate(() =>
      window.localStorage.getItem("clothing-store-medusa-cart"),
    )).toBe(RETURN_CARTS.failed);
  });

  test("bank return verifies its tab-bound cart even when a different cart was stored before mounting", async ({
    page,
    request,
  }) => {
    const paidCart = RETURN_CARTS.ready;
    const newCart = RETURN_CARTS.pending;
    await seedCart(page, paidCart, [SAMPLE_CART_ITEM]);
    await setPaymentStatusOverride(request, FIXTURE_URL, paidCart, { payment: "confirmed", order: "ready" });
    await page.addInitScript(({ cartId, items }) => {
      window.localStorage.setItem("clothing-store-medusa-cart", cartId);
      window.localStorage.setItem("clothing-store-cart-medusa", JSON.stringify(items));
      const access = JSON.parse(window.localStorage.getItem("clothing-store-cart-access") || "{}");
      access[cartId] = "a".repeat(64);
      window.localStorage.setItem("clothing-store-cart-access", JSON.stringify(access));
    }, { cartId: newCart, items: [SAMPLE_CART_ITEM] });
    await page.goto(`${APP_URL}/checkout/success`);
    await expect(page.getByRole("heading", { name: "Оплата прошла успешно! Заказ оформлен." })).toBeVisible();
    expect(await page.evaluate(() => window.localStorage.getItem("clothing-store-medusa-cart"))).toBe(newCart);
  });

  test("cart switching protection: concurrent new cart in localStorage is preserved when old cart payment completes", async ({
    page,
    request,
  }) => {
    const initialCart = RETURN_CARTS.pending;
    const concurrentCart = "cart_01J99999999999999999999999";

    await seedCart(page, initialCart);

    // Track the initial verification request to ensure client has hydrated and latched initialCart
    const initialPollPromise = page.waitForResponse(
      (res) => res.url().includes(`/store/payment-status/${initialCart}`),
      { timeout: 10_000 },
    );

    await page.goto(`${APP_URL}/checkout/success`);

    // Verify initial neutral state and that first poll for initial cart has started
    await expect(
      page.getByRole("heading", { name: "Проверяем статус оплаты..." }),
    ).toBeVisible();
    await initialPollPromise;

    // Shopper opens new tab and adds items creating a new cart in localStorage
    await page.evaluate(({ newCartId }) => {
      window.localStorage.setItem("clothing-store-medusa-cart", newCartId);
      window.localStorage.setItem(
        "clothing-store-cart-medusa",
        JSON.stringify([{ id: "item_new", title: "New Item" }]),
      );
    }, { newCartId: concurrentCart });

    // Initial cart succeeds on backend
    await setPaymentStatusOverride(request, FIXTURE_URL, initialCart, {
      payment: "confirmed",
      order: "ready",
    });

    // Success UI is shown for initial cart
    await expect(
      page.getByRole("heading", { name: "Оплата прошла успешно! Заказ оформлен." }),
    ).toBeVisible({ timeout: 10_000 });

    // Concurrent cart MUST NOT be cleared!
    const storedCartId = await page.evaluate(() =>
      window.localStorage.getItem("clothing-store-medusa-cart"),
    );
    expect(storedCartId).toBe(concurrentCart);
    expect(storedCartId).not.toBeNull();
  });
});
