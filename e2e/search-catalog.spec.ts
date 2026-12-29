import { expect, test } from "@playwright/test";

test("search documents and product markup match the published catalog", async ({ request }) => {
  const robots = await request.get("/robots.txt");
  expect(robots.status()).toBe(200);
  expect(await robots.text()).toContain("/sitemap.xml");
  const map = await request.get("/sitemap.xml");
  expect(map.headers()["content-type"]).toContain("application/xml");
  expect(await map.text()).toContain("/product/baseline-coat</loc>");
  const feed = await request.get("/yandex.xml");
  expect(feed.status()).toBe(200);
  expect(await feed.text()).toContain("/product/baseline-coat?variant=variant_baseline");
  const product = await request.get("/product/baseline-coat?variant=variant_baseline");
  const html = await product.text();
  const raw = html.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)?.[1];
  expect(JSON.parse(raw ?? "null")).toMatchObject({
    "@type": "Product", offers: { price: 1899, priceCurrency: "RUB", availability: "https://schema.org/InStock" },
  });
});
