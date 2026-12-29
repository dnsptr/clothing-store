import { fetchMedusaProducts, isCheckoutEnabled, isMedusaConfigured } from "./medusa";
import { sitemapXml, yandexXml } from "./catalog-seo";
import { INFO_PAGES } from "./infoPages";
import type { Product } from "./product";

// Avoid fetching the entire catalog separately for concurrent crawler requests.
let pending: Promise<Product[]> | undefined;
async function loadCatalog() {
  const products: Product[] = [];
  const signal = AbortSignal.timeout(20_000);
  const limit = 100;
  for (let offset = 0; offset < 49_000; offset += limit) {
    const page = await fetchMedusaProducts({ limit, offset }, signal, 300);
    products.push(...page.products);
    if (offset + limit >= page.count) return products;
  }
  throw new Error("Catalog needs a sitemap index");
}

export async function searchDocument(type: "sitemap" | "yandex") {
  if (!isMedusaConfigured || (type === "yandex" && !isCheckoutEnabled)) {
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  try {
    pending ??= loadCatalog().finally(() => { pending = undefined; });
    const products = await pending;
    const xml = type === "yandex" ? yandexXml(products) : sitemapXml(products, INFO_PAGES.map(page => page.slug));
    return new Response(xml, { headers: {
      "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=60, s-maxage=300",
    } });
  } catch {
    // Don't replace a healthy search index with an empty file during an API outage.
    return new Response(null, { status: 503, headers: { "Retry-After": "300", "Cache-Control": "no-store" } });
  }
}
