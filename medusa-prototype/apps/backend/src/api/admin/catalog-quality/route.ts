import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { CATALOG_FILTERS, CATALOG_PAGE_SIZE, catalogQuality, type CatalogFilter, type CatalogQualityRow, type CatalogQualitySummary } from "../../../lib/catalog-quality"
import { readProfile } from "../../../lib/catalog-profile"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const offset = Number(req.query.offset ?? 0)
  const filter = String(req.query.filter ?? "all") as CatalogFilter
  const q = String(req.query.q ?? "").trim().toLocaleLowerCase("ru")
  if (!Number.isSafeInteger(offset) || offset < 0 || !CATALOG_FILTERS.includes(filter) || q.length > 200) {
    res.status(400).json({ message: "Некорректный фильтр каталога" }); return
  }
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const products: CatalogQualityRow[] = []
  const summary: CatalogQualitySummary = { all: 0, incomplete: 0, readyDrafts: 0, warnings: 0 }
  let count = 0
  // Compute quality before pagination so filters cover the whole catalog.
  for (let skip = 0; ; skip += 100) {
    const { data } = await query.graph({ entity: "product", fields: ["id", "title", "status", "metadata", "images.id", "categories.id",
      "variants.sku", "variants.manage_inventory", "variants.allow_backorder", "variants.price_set.prices.currency_code", "variants.price_set.prices.amount"],
      pagination: { skip, take: 100, order: { id: "ASC" } } })
    for (const product of data) {
      const article = readProfile(product.metadata?.catalog_profile).model.trim()
      const search = [product.title, article, ...(product.variants ?? []).map(v => v?.sku)].join(" ").toLocaleLowerCase("ru")
      if (q && !search.includes(q)) continue
      const quality = catalogQuality({
        title: product.title, metadata: product.metadata,
        images: product.images ?? [], categories: product.categories ?? [],
        variants: product.variants?.map(variant => ({ manage_inventory: variant?.manage_inventory, allow_backorder: variant?.allow_backorder,
          prices: variant?.price_set?.prices ?? [] })) ?? [],
      })
      const states = { incomplete: quality.blockers.length > 0, readyDrafts: product.status === "draft" && !quality.blockers.length, warnings: quality.warnings.length > 0 }
      summary.all++
      if (states.incomplete) summary.incomplete++
      if (states.readyDrafts) summary.readyDrafts++
      if (states.warnings) summary.warnings++
      if (filter !== "all" && !(filter === "incomplete" || filter === "readyDrafts" || filter === "warnings" ? states[filter] : quality[filter])) continue
      if (count >= offset && products.length < CATALOG_PAGE_SIZE) {
        products.push({ id: product.id, title: product.title, status: product.status, article, preview: product.metadata?.storefront_preview === true, ...quality })
      }
      count++
    }
    if (data.length < 100) break
  }
  res.json({ products, count, summary })
}
