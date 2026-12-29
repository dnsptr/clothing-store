import { expect, test } from "@playwright/test";

test("registration verifies email with resend, change of address and a wrong-code retry", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const requested: unknown[] = [];
  const registrations: unknown[] = [];
  const customer = { id: "cus_1", email: "new@example.com", first_name: "Ирина", last_name: "", phone: "" };

  // Exercise the real account page and browser interactions without sending email.
  await page.route("**/api/account/*", async route => {
    const request = route.request();
    switch (new URL(request.url()).pathname) {
      case "/api/account/session":
        return route.fulfill({ json: { customer: null, emailCodeEnabled: true } });
      case "/api/account/request-code":
        requested.push(request.postDataJSON());
        return route.fulfill({ json: { ok: true } });
      case "/api/account/register": {
        const body = request.postDataJSON();
        registrations.push(body);
        return body.code === "012345"
          ? route.fulfill({ json: { customer } })
          : route.fulfill({ status: 401, json: { message: "Неверный или просроченный код." } });
      }
      default:
        return route.abort();
    }
  });

  await page.clock.install();
  await page.goto("/account");
  const account = page.getByRole("main");
  const email = account.getByLabel("Email", { exact: true });
  const code = account.getByLabel("Код из письма");
  const requestCode = account.getByRole("button", { name: "Получить код" });
  const register = account.getByRole("button", { name: "Создать аккаунт", exact: true });

  await account.getByRole("button", { name: "Зарегистрироваться", exact: true }).click();
  await expect(account.getByRole("heading", { name: "Регистрация" })).toBeVisible();
  await expect(requestCode).toBeVisible();
  await expect(account.getByLabel("Пароль", { exact: true })).toHaveCount(0);
  await email.fill("first@example.com");
  await requestCode.click();
  await expect(account.getByRole("heading", { name: "Подтвердите почту" })).toBeVisible();
  await expect(account.getByText("first@example.com", { exact: true })).toBeVisible();
  await expect(code).toBeFocused();
  await expect(code).toHaveAttribute("autocomplete", "one-time-code");
  await expect(code).toHaveAttribute("inputmode", "numeric");
  await expect(account.getByRole("button", { name: /Повторная отправка через/ })).toBeDisabled();
  await page.clock.fastForward(10_000);
  await expect(account.getByRole("button", { name: /Повторная отправка через 0:[45]\d/ })).toBeDisabled();
  await page.clock.fastForward(50_001);
  await account.getByRole("button", { name: "Отправить код повторно", exact: true }).click();
  await expect(account.getByRole("button", { name: /Повторная отправка через/ })).toBeDisabled();

  await account.getByRole("button", { name: "Изменить email" }).click();
  await expect(email).toBeFocused();
  await expect(email).toHaveValue("first@example.com");
  await email.fill(customer.email);
  await requestCode.click();
  await expect(code).toBeFocused();
  expect(requested).toEqual([{ email: "first@example.com" }, { email: "first@example.com" }, { email: customer.email }]);

  await code.fill("abc");
  await expect(code).toHaveValue("");
  await code.fill("111111");
  await expect(register).toBeEnabled();
  await account.getByLabel("Имя", { exact: true }).fill(customer.first_name);
  await account.getByLabel("Пароль", { exact: true }).fill("some strong password");
  await account.getByLabel("Повторите пароль", { exact: true }).fill("some strong password");
  await expect(account.getByRole("link", { name: "согласие на обработку персональных данных" })).toHaveAttribute("href", "/info/consent");
  await expect(account.getByRole("link", { name: "политику обработки персональных данных" })).toHaveAttribute("href", "/info/privacy");
  await register.click();
  await expect(account.getByRole("checkbox")).toBeFocused();
  expect(registrations).toEqual([]);
  await account.getByRole("checkbox").check();
  await register.click();
  await expect(account.getByRole("alert")).toHaveText("Неверный или просроченный код.");

  await code.fill("012345");
  await register.click();
  await expect(account.getByRole("heading", { name: "Личные данные" })).toBeVisible();
  const details = { email: customer.email, first_name: customer.first_name, last_name: "", password: "some strong password", password_confirmation: "some strong password", consent: true };
  expect(registrations).toEqual([
    { ...details, code: "111111" },
    { ...details, code: "012345" },
  ]);
});

test("password is the default sign-in method and remains available from registration", async ({ page }) => {
  const writes: { path: string; body: unknown }[] = [];
  const customer = { id: "cus_1", email: "existing@example.com", first_name: "Ирина", last_name: "", phone: "" };
  await page.route("**/api/account/*", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/account/session") return route.fulfill({ json: { customer: null, emailCodeEnabled: true } });
    if (path === "/api/account/favorites") return route.fulfill({ json: { owner: null, products: [] } });
    writes.push({ path, body: request.postDataJSON() });
    if (path === "/api/account/login") return route.fulfill({ json: { customer } });
    if (path === "/api/account/request-code") return route.fulfill({ json: { ok: true } });
    return route.abort();
  });

  await page.goto("/account");
  const account = page.getByRole("main");
  const back = account.getByRole("button", { name: "Назад", exact: true });
  const email = account.getByLabel("Email", { exact: true });
  const password = account.getByLabel("Пароль", { exact: true });
  await expect(account.getByRole("heading", { name: "Вход в личный кабинет" })).toBeVisible();
  await expect(password).toHaveAttribute("autocomplete", "current-password");
  await expect(account.getByRole("button", { name: "Получить код" })).toHaveCount(0);

  await account.getByRole("button", { name: "Зарегистрироваться", exact: true }).click();
  await email.fill("new@example.com");
  await account.getByRole("button", { name: "Получить код" }).click();
  await expect(account.getByLabel("Код из письма")).toBeVisible();
  await back.click();
  await expect(account.getByRole("heading", { name: "Регистрация" })).toBeVisible();
  await expect(email).toHaveValue("new@example.com");
  await back.click();
  await expect(account.getByLabel("Код из письма")).toHaveCount(0);
  await email.fill(customer.email);
  await password.fill("existing password");
  await account.getByRole("button", { name: "Показать пароль" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await account.getByRole("button", { name: "Скрыть пароль" }).click();
  await expect(password).toHaveAttribute("type", "password");
  await account.locator("form").getByRole("button", { name: "Войти", exact: true }).click();
  await expect(account.getByRole("heading", { name: "Личные данные" })).toBeVisible();
  expect(writes).toEqual([
    { path: "/api/account/request-code", body: { email: "new@example.com" } },
    { path: "/api/account/login", body: { email: customer.email, password: "existing password" } },
  ]);
});

test("customer resets a forgotten password, retries an invalid code and signs in separately", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const email = "reset@example.test";
  const password = "new-password-test-fixture";
  const submissions: unknown[] = [];
  await page.route("**/api/account/*", async route => {
    const request = route.request();
    switch (new URL(request.url()).pathname) {
      case "/api/account/session":
        return route.fulfill({ json: { customer: null, emailCodeEnabled: true } });
      case "/api/account/request-reset":
        submissions.push(request.postDataJSON());
        return route.fulfill({ json: { ok: true } });
      case "/api/account/reset":
        submissions.push(request.postDataJSON());
        return request.postDataJSON().code === "012345"
          ? route.fulfill({ json: { ok: true } })
          : route.fulfill({ status: 400, json: { message: "Неверный или просроченный код." } });
      default:
        return route.abort();
    }
  });
  await page.goto("/account");
  const account = page.getByRole("main");
  const address = account.getByLabel("Email", { exact: true });
  await address.fill(email);
  await account.getByRole("button", { name: "Забыли пароль?" }).click();
  await expect(address).toHaveValue(email);
  await account.getByRole("button", { name: "Получить код" }).click();
  const code = account.getByLabel("Код из письма");
  await expect(code).toBeFocused();
  await expect(account.getByText(/есть аккаунт/)).toBeVisible();
  await expect(account.getByRole("checkbox")).toHaveCount(0);
  await code.fill("123456");
  await account.getByLabel("Новый пароль", { exact: true }).fill(password);
  await account.getByLabel("Повторите пароль").fill(password);
  const submit = account.getByRole("button", { name: "Сохранить пароль" });
  await submit.click();
  await expect(account.getByRole("alert")).toContainText("Неверный или просроченный код");
  await code.fill("012345");
  await submit.click();
  await expect(account.getByText("Пароль изменён. Войдите с новым паролем.")).toBeVisible();
  await expect(address).toHaveValue(email);
  await expect(account.getByLabel("Пароль", { exact: true })).toHaveValue("");
  await expect(account.getByRole("button", { name: "Войти", exact: true })).toBeVisible();
  expect(submissions).toEqual([{ email }, ...["123456", "012345"].map(code => ({
    email, code, password, password_confirmation: password,
  }))]);
});

for (const changeEmail of [true, false]) {
  test("profile confirms " + (changeEmail ? "a new email" : "a new password") + " on mobile", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    const owner = { id: "cus_test", email: "current@example.test", first_name: "Анна", last_name: "", phone: "" };
    const email = changeEmail ? "next@example.test" : owner.email;
    const calls: unknown[] = [];
    await page.route("**/api/account/**", async route => {
      const req = route.request();
      const action = new URL(req.url()).pathname.split("/").pop();
      if (action === "session") return route.fulfill({ json: { customer: owner, emailCodeEnabled: true } });
      if (action === "favorites") return route.fulfill({ json: { owner: owner.id, products: [] } });
      calls.push([action, req.postDataJSON()]);
      await route.fulfill({ json: { ok: true } });
    });
    await page.goto("/account");
    await page.getByRole("button", { name: /Понятно|Только необходимые/ }).click();
    const main = page.getByRole("main");
    const label = changeEmail ? "Изменить email" : "Изменить пароль";
    await main.getByRole("button", { name: label }).click();
    if (changeEmail) await main.getByLabel("Новый email").fill(email);
    await main.getByRole("button", { name: "Получить код" }).click();
    await main.getByLabel("Код из письма").fill("001234");
    const password = "test-password";
    await main.getByLabel(changeEmail ? "Текущий пароль" : "Новый пароль", { exact: true }).fill(password);
    if (!changeEmail) await main.getByLabel("Повторите пароль").fill(password);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await main.getByRole("button", { name: label }).click();
    await expect(main.getByText(/Войдите с новым/)).toBeVisible();
    expect(calls).toEqual([
      [changeEmail ? "request-change" : "request-reset", { email }],
      [changeEmail ? "change-email" : "reset", { email, code: "001234", password, ...(!changeEmail && { password_confirmation: password }) }],
    ]);
  });
}

test("missing storefront pages offer a route back to shopping", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto("/missing-store-page");
  const main = page.getByRole("main");
  await expect(main.getByText("Ошибка 404")).toBeVisible();
  await expect(main.getByRole("link", { name: "Перейти в каталог" })).toHaveAttribute("href", "/catalog");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
