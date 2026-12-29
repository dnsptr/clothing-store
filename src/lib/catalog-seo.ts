import type { Product, ProductVariant } from "./product";

export const siteOrigin = new URL(process.env.NEXT_PUBLIC_SITE_URL || "https://mariomikke.ru").origin;
const brand = "Mario Mikke";

function xml(text: string) {
  return text.replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

export function productUrl(product: Product, variant?: ProductVariant) {
  const path = siteOrigin + "/product/" + encodeURIComponent(product.id);
  return variant ? path + "?variant=" + encodeURIComponent(variant.variantId) : path;
}

function images(product: Product, variant: ProductVariant) {
  const photos = product.colorGalleries?.[variant.options.Цвет];
  return (Array.isArray(photos) && photos.length ? photos : product.images).flatMap(path => {
    try {
      const url = new URL(path, siteOrigin);
      if (url.protocol === "https:" && !url.username && !url.password &&
          [siteOrigin, "https://api.mariomikke.ru", "https://api.mariomikke.shop"].includes(url.origin)) return [url.href];
    } catch { /* Skip invalid media. */ }
    return [];
  });
}

function variants(product: Product) {
  if (product.isPreview) return [];
  return product.variants.filter(v => v.variantId && Number.isFinite(v.price) && v.price > 0);
}

export function productJsonLd(product: Product, salesOpen: boolean) {
  const items = variants(product);
  if (!items.length) return null;
  const common = { description: product.description, category: product.category, brand: { "@type": "Brand", name: brand } };
  const entries = items.map(v => {
    const url = productUrl(product, v);
    const { Цвет: color, Размер: size } = v.options;
    return {
      "@type": "Product", ...common, name: [product.name, color, size].filter(Boolean).join(", "),
      sku: v.sku || v.variantId, color, size, image: images(product, v), url,
      ...(salesOpen && { offers: { "@type": "Offer", url, price: v.price, priceCurrency: "RUB",
        availability: "https://schema.org/" + (v.available ? "InStock" : "OutOfStock") } }),
    };
  });
  const variesBy = (["color", "size"] as const).filter(key => new Set(entries.map(v => v[key]).filter(Boolean)).size > 1)
    .map(key => "https://schema.org/" + key);
  const data = entries.length === 1 ? entries[0] : {
    "@type": "ProductGroup", ...common, productGroupID: product.productId,
    name: product.name, url: productUrl(product), variesBy, hasVariant: entries,
  };
  return JSON.stringify({ "@context": "https://schema.org", ...data }).replaceAll("<", "\\u003c");
}

const declaration = '<?xml version="1.0" encoding="UTF-8"?>';
export function sitemapXml(products: Product[], slugs: string[]) {
  const urls = new Set([siteOrigin + "/", siteOrigin + "/catalog", ...slugs.map(s => siteOrigin + "/info/" + encodeURIComponent(s))]);
  for (const product of products) if (variants(product).length) urls.add(productUrl(product));
  return declaration + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    [...urls].map(url => "<url><loc>" + xml(url) + "</loc></url>").join("") + "</urlset>";
}

export function yandexXml(products: Product[], now = new Date()) {
  const offers: string[] = [];
  const ids = new Set<string>();
  for (const product of products) {
    for (const v of variants(product)) {
      if (!v.available) continue;
      const photos = images(product, v).filter(url => /\.(webp|png|jpe?g)$/i.test(new URL(url).pathname)).slice(0, 10);
      const url = productUrl(product, v);
      if (!photos.length || url.length > 512) continue;
      const id = v.variantId.replaceAll("_", "-");
      if (!/^[a-zA-Z0-9.-]{1,80}$/.test(id) || ids.has(id)) throw new Error("Invalid or duplicate offer ID");
      ids.add(id);
      const name = [product.name, v.options.Цвет, v.options.Размер].filter(Boolean).join(", ");
      offers.push(`<offer id="${id}" available="true"><name>${xml(Array.from(name).slice(0,150).join(""))}</name>` +
        `<vendor>${brand}</vendor><url>${xml(url)}</url><price>${v.price}</price><currencyId>RUR</currencyId><categoryId>1</categoryId>` +
        photos.map(photo => `<picture>${xml(photo)}</picture>`).join("") +
        ["Цвет", "Размер"].filter(key => v.options[key]).map(key => `<param name="${key}">${xml(v.options[key])}</param>`).join("") +
        "</offer>");
    }
  }
  return declaration + `<yml_catalog date="${now.toISOString().slice(0,19)}+00:00"><shop><name>${brand}</name><url>${xml(siteOrigin)}</url>` +
    '<currencies><currency id="RUR" rate="1"/></currencies><categories><category id="1">Одежда и аксессуары</category></categories>' +
    "<offers>" + offers.join("") + "</offers></shop></yml_catalog>";
}
