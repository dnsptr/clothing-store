import { buildPreview, type parseCatalog, type parseOffers, type StoreProduct } from "./preview"
import { scopeCatalog } from "./scope"

export function stockApprovedBindings(
  catalog: ReturnType<typeof parseCatalog>,
  offers: ReturnType<typeof parseOffers>,
  products: StoreProduct[],
): ReadonlyMap<string, string> {
  const scoped = scopeCatalog(catalog, offers)
  // buildPreview verifies catalog identity and timestamp, as well as color,
  // size, duplicate claims and the persisted variant binding.
  const preview = buildPreview(scoped.catalog, scoped.offers, products)
  return new Map(preview.rows.flatMap(row =>
    row.status === "linked" && row.method === "stored_id" && row.target
      ? [[row.sourceOfferId, row.target.variantId] as const] : [],
  ))
}
