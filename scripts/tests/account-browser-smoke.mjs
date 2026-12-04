import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";

// Start Next in Medusa mode against a local stub, with NEXT_PUBLIC_YANDEX_METRIKA_ID=123456.
const base = process.env.SMOKE_BASE_URL || "http://localhost:4187";
const widths = process.env.SMOKE_WIDTH ? [Number(process.env.SMOKE_WIDTH)] : [1440, 390];
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const width of widths) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const customer = { id: "cus_fixture", first_name: "Ирина", last_name: "", email: "fixture@example.test", phone: "" };
    let rows = [];
    let tags = 0;
    await page.route("https://mc.yandex.ru/**", async route => {
      tags++;
      await route.fulfill({ contentType: "application/javascript", body: "/* fixture only */" });
    });
    await page.route("**/api/account/**", async route => {
      const request = route.request();
      const action = new URL(request.url()).pathname.split("/").at(-1);
      if (action === "session") return route.fulfill({ json: { customer } });
      if (action === "addresses") return route.fulfill({ json: { addresses: rows, count: rows.length } });
      if (action === "save-address") rows = [{ ...request.postDataJSON(), id: "cuaddr_fixture", country_code: "ru" }];
      if (action === "remove-address") rows = [];
      return route.fulfill({ json: { success: true } });
    });
    await page.goto(base + "/account", { timeout: 180000 });
    await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
    await page.getByRole("button", { name: "Только необходимые" }).click({ timeout: 60000 });
    assert.equal(tags, 0);
    await page.getByRole("button", { name: "Адреса", exact: true }).click();
    await page.getByRole("button", { name: "Добавить адрес", exact: true }).click();
    await page.getByLabel("Название адреса").fill("Дом");
    await page.getByLabel("Имя получателя").fill("Ирина");
    await page.getByLabel("Город").fill("Москва");
    await page.getByLabel("Улица и дом").fill("Тестовая, 1");
    await page.getByRole("button", { name: "Сохранить адрес" }).click();
    await page.getByRole("heading", { name: "Дом" }).waitFor();
    await page.getByRole("button", { name: "Изменить" }).click();
    await page.getByLabel("Улица и дом").fill("Тестовая, 2");
    await page.getByRole("button", { name: "Сохранить адрес" }).click();
    await page.getByText("Москва, Тестовая, 2", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "horizontal overflow");
    await page.getByRole("button", { name: "Удалить", exact: true }).click();
    await page.getByRole("button", { name: "Да, удалить" }).click();
    await page.getByText("У вас пока нет сохранённых адресов.").waitFor();
    await page.evaluate(() => window.dispatchEvent(new Event("mm-open-cookie-settings")));
    await page.getByRole("button", { name: "Разрешить аналитику" }).click();
    await expect.poll(() => tags, { timeout: 15000 }).toBe(1);
    await page.evaluate(() => window.dispatchEvent(new Event("mm-open-cookie-settings")));
    await page.getByRole("button", { name: "Только необходимые" }).click();
    assert.equal(await page.evaluate(() => window.disableYaCounter123456), true);
    await page.close();
    console.log("Account and consent flow passed at " + width + "px");
  }
} finally {
  await browser.close();
}
