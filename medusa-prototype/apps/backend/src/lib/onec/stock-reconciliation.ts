import type { StockSnapshot } from "./stock-snapshot"
import { ONEC_WAREHOUSE_TARGETS } from "./warehouses"

export type StockVariant = {
  id: string
  sku?: string | null
  product_id?: string | null
  metadata?: Record<string, unknown> | null
  manage_inventory?: boolean
  allow_backorder?: boolean
  inventory_items?: { inventory_item_id: string; required_quantity: number }[] | null
}
export type StockLocation = { id: string; name: string; metadata?: Record<string, unknown> | null }
export type StockLevel = { inventory_item_id: string; location_id: string; stocked_quantity: number; reserved_quantity: number }
export type StockIssue =
  | "duplicate_offer" | "variant_missing" | "variant_ambiguous" | "inventory_link"
  | "inventory_shared" | "inventory_disabled" | "backorder_enabled"
  | "warehouse_unconfirmed" | "location_unmapped" | "location_ambiguous"
  | "source_missing" | "source_negative" | "source_fractional" | "source_withdrawn"
  | "level_missing" | "level_invalid" | "reserved_exceeds_source"

function group<T>(items: readonly T[], key: (item: T) => string | undefined) {
  const index = new Map<string, T[]>()
  for (const item of items) {
    const value = key(item)
    if (!value) continue
    const entries = index.get(value)
    if (entries) entries.push(item)
    else index.set(value, [item])
  }
  return index
}

const pair = (item: string, location: string) => JSON.stringify([item, location])

export function reconcileStock(
  snapshot: StockSnapshot, catalogId: string, variants: readonly StockVariant[],
  locations: readonly StockLocation[], levels: readonly StockLevel[],
) {
  const scoped = variants.filter(variant => variant.metadata?.onec_catalog_id === catalogId)
  const byOffer = group(scoped, variant => typeof variant.metadata?.onec_offer_id === "string" ? variant.metadata.onec_offer_id : undefined)
  const sourceOffers = group(snapshot.rows, row => row.offerId)
  const links = group(variants.flatMap(variant => variant.inventory_items ?? []), link => link.inventory_item_id)
  const byWarehouse = group(locations, location => typeof location.metadata?.onec_warehouse_id === "string" ? location.metadata.onec_warehouse_id : undefined)
  const byLevel = group(levels, level => pair(level.inventory_item_id, level.location_id))
  const mapped = snapshot.warehouses.map(warehouse => {
    const sourceId = ONEC_WAREHOUSE_TARGETS.find(target => target.key === warehouse.key)?.sourceId
    const bindings = sourceId ? byWarehouse.get(sourceId) ?? [] : []
    return { ...warehouse, matches: bindings.length, location: bindings.length === 1 ? bindings[0] : null }
  })
  const rows = snapshot.rows.map(row => {
    const matches = byOffer.get(row.offerId) ?? []
    const variant = matches.length === 1 ? matches[0] : null
    const link = variant?.inventory_items?.length === 1 ? variant.inventory_items[0] : null
    const itemId = link?.inventory_item_id && link.required_quantity === 1 ? link.inventory_item_id : null
    const baseIssues: StockIssue[] = []
    if ((sourceOffers.get(row.offerId)?.length ?? 0) > 1) baseIssues.push("duplicate_offer")
    if (row.withdrawn) baseIssues.push("source_withdrawn")
    if (!variant) baseIssues.push(matches.length ? "variant_ambiguous" : "variant_missing")
    else {
      if (!itemId) baseIssues.push("inventory_link")
      else if ((links.get(itemId)?.length ?? 0) !== 1) baseIssues.push("inventory_shared")
      if (variant.manage_inventory !== true) baseIssues.push("inventory_disabled")
      if (variant.allow_backorder !== false) baseIssues.push("backorder_enabled")
    }
    const cells = mapped.map((warehouse, index) => {
      const incoming = row.quantities[index] ?? null
      const issues = [...baseIssues]
      if (!warehouse.inFile) issues.push("warehouse_unconfirmed")
      if (!warehouse.location) issues.push(warehouse.matches ? "location_ambiguous" : "location_unmapped")
      if (incoming === null) issues.push("source_missing")
      else if (incoming < 0) issues.push("source_negative")
      else if (!Number.isSafeInteger(incoming)) issues.push("source_fractional")
      const candidates = itemId && warehouse.location ? byLevel.get(pair(itemId, warehouse.location.id)) ?? [] : []
      const level = candidates.length === 1 ? candidates[0] : null
      const valid = level && Number.isSafeInteger(level.stocked_quantity) && Number.isSafeInteger(level.reserved_quantity) && level.reserved_quantity >= 0
      if (itemId && warehouse.location && !valid) issues.push(candidates.length ? "level_invalid" : "level_missing")
      const stocked = valid ? level.stocked_quantity : null
      const reserved = valid ? level.reserved_quantity : null
      if (incoming !== null && incoming >= 0 && reserved !== null && reserved > incoming) issues.push("reserved_exceeds_source")
      return {
        incoming, stocked, reserved, issues,
        status: issues.length ? "blocked" as const : incoming === stocked ? "same" as const : "different" as const,
      }
    })
    return { key: row.key, offerId: row.offerId, article: row.article, name: row.name, properties: row.properties,
      productId: variant?.product_id ?? null, variantId: variant?.id ?? null, sku: variant?.sku ?? null, inventoryItemId: itemId, cells }
  })
  const counts = { blocked: 0, same: 0, different: 0 }
  for (const row of rows) for (const cell of row.cells) counts[cell.status]++
  return {
    generatedAt: snapshot.generatedAt, receivedAt: snapshot.receivedAt,
    warehouses: mapped.map(({ key, name, inFile, location, matches }) => ({ key, name, inFile, location: location?.name ?? null, locationId: location?.id ?? null, matches })),
    rows, counts,
  }
}

export type StockReconciliation = ReturnType<typeof reconcileStock>
