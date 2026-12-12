import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";

// Run against Next in mock mode with NEXT_PUBLIC_YANDEX_METRIKA_ID unset.
const baseURL = process.env.SMOKE_BASE_URL || "http://127.0.0.1:4189";
const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const width of [320, 390, 412, 1024, 1440]) {
    const page = await browser.newPage({ baseURL, viewport: { width, height: 800 }, isMobile: width < 900, hasTouch: width < 900 });
    page.setDefaultTimeout(20000);
    const analyticsRequests = [];
    await page.route(/https:\/\/mc\.yandex\.ru\//, async (route) => {
      analyticsRequests.push(route.request().url());
      await route.abort();
    });
    await page.addInitScript(() => {
      localStorage.setItem("clothing-store-favorites", JSON.stringify(["1", "4"]));
    });
    const collection = await page.goto("/collection/linen-look", { timeout: 90000 });
    assert(collection?.ok(), "The collection fixture did not load");
    // The local Next dev indicator is not part of the production site.
    await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });

    const cookieBanner = page.getByRole("complementary", { name: "Настройки cookie" });
    await expect(cookieBanner).toBeVisible();
    await expect(cookieBanner.getByRole("button", { name: "Разрешить аналитику" })).toHaveCount(0);
    const openMenu = page.getByRole("button", { name: "Открыть меню" });
    if (width <= 768) await openMenu.tap();
    else await openMenu.click();
    const menu = page.getByRole("navigation", { name: "Главное меню" });
    const clothing = menu.getByRole("button", { name: "Одежда" });
    const back = menu.getByRole("button", { name: "Назад" });
    if (width <= 768) {
      await clothing.tap();
      await expect(back).toBeInViewport({ ratio: 1 });
      await expect(menu.getByRole("link", { name: "Трикотаж", exact: true })).toBeInViewport({ ratio: 1 });
      assert.equal(await menu.evaluate((drawer) => drawer.scrollLeft), 0);
      await expect(clothing).toBeHidden();
      await back.tap();
      await expect(clothing).toBeFocused();
      await clothing.tap();
    } else {
      await clothing.click();
      await expect(back).toBeInViewport({ ratio: 1 });
      await expect(clothing).toBeInViewport({ ratio: 1 });
      await back.click();
      await clothing.click();
    }
    await menu.getByRole("link", { name: "Трикотаж", exact: true }).click();
    await expect(page).toHaveURL(/category=knitwear/);
    await expect(page.getByRole("heading", { name: "Трикотаж", exact: true })).toBeVisible();
    if (width < 900) {
      const filters = page.getByRole("button", { name: "Размер", exact: true });
      await filters.scrollIntoViewIfNeeded();
      await page.evaluate(() => window.scrollTo({ top: 650, behavior: "instant" }));
      await expect.poll(async () => (await filters.boundingBox())?.y).toBeLessThan(0);
    }

    await page.goto("/collection/linen-look", { timeout: 90000 });
    await expect(page.locator("h1")).toBeVisible();
    const header = await page.locator("header").first().boundingBox();
    const hero = await page.locator("section").first().boundingBox();
    assert(hero && header && hero.y >= header.y + header.height - 1, "Collection image starts under the fixed header");

    await page.goto("/favorites", { timeout: 90000 });
    await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
    const favorites = page.getByRole("region", { name: "Избранные товары" });
    const singleSize = favorites.locator("article").filter({ hasText: "Сумка-шопер" });
    await expect(singleSize.getByText("One Size", { exact: true })).toBeVisible();
    await expect(singleSize.getByRole("button", { name: "One Size" })).toHaveCount(0);
    const multiSize = favorites.locator("article").filter({ hasText: "Комплект с брюками" });
    await expect(multiSize.getByRole("button", { name: "Выберите размер" })).toBeDisabled();
    await multiSize.getByRole("button", { name: "M", exact: true }).click();
    await multiSize.getByRole("button", { name: "Добавить в корзину" }).click();
    const toast = page.getByRole("status").filter({ hasText: "Товар добавлен в корзину" });
    await expect(toast).toBeVisible();
    const noticeBox = await toast.boundingBox();
    const bannerBox = await cookieBanner.boundingBox();
    assert(noticeBox && bannerBox && noticeBox.y + noticeBox.height <= bannerBox.y, "Toast and cookie banner overlap");
    await cookieBanner.getByRole("button", { name: "Понятно" }).click();

    await page.getByRole("link", { name: "Корзина", exact: true }).click();
    const orderItems = page.getByRole("region", { name: "Товары в корзине" });
    await expect(orderItems.getByText("M", { exact: true })).toBeVisible();
    const summary = page.getByRole("complementary", { name: "Итог заказа" });
    const recommendations = page.getByRole("region", { name: "Дополните заказ" });
    const itemsBox = await orderItems.boundingBox();
    const totalsBox = await summary.boundingBox();
    const recommendationsBox = await recommendations.boundingBox();
    assert(itemsBox && totalsBox && recommendationsBox);
    if (width < 900) {
      assert(itemsBox.y + itemsBox.height <= totalsBox.y, "Cart totals precede items");
      assert(totalsBox.y + totalsBox.height <= recommendationsBox.y, "Recommendations precede the totals");
    }
    await expect(page.getByRole("link", { name: "Разработка сайта: PYX Studio" })).toHaveAttribute("href", "https://pyxstudio.ru/");
    await expect(page.getByRole("link", { name: "Mario_mikke@mail.ru" })).toHaveAttribute("href", "mailto:Mario_mikke@mail.ru");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "Page scrolls sideways");
    if (process.env.SMOKE_SCREENSHOT_DIR) {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await page.screenshot({ path: `${process.env.SMOKE_SCREENSHOT_DIR}/feedback-cart-${width}.png` });
    }
    await expect(cookieBanner).toHaveCount(0);
    await page.getByRole("button", { name: "Настройки cookie" }).click();
    await expect(cookieBanner).toBeVisible();
    assert.equal(analyticsRequests.length, 0);
    console.log(`Storefront feedback flows passed at ${width}px`);
    await page.close();
  }
} finally {
  await browser.close();
}
