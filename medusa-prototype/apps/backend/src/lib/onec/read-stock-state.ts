import type { IInventoryService, MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import type { StockLocation, StockVariant } from "./stock-reconciliation"
import type { StockSnapshot } from "./stock-snapshot"

export async function readStockState(scope: MedusaContainer, snapshot: StockSnapshot, catalogId: string) {
  const query = scope.resolve(ContainerRegistrationKeys.QUERY)
  const inventory = scope.resolve<IInventoryService>(Modules.INVENTORY)

  async function readAll<T>(entity: "product_variant" | "stock_location", fields: string[]) {
    const result: T[] = []
    for (let skip = 0; skip <= 10_000; skip += 250) {
      const { data: page } = await query.graph({ entity, fields, pagination: { skip, take: 250, order: { id: "ASC" } } })
      result.push(...page as T[])
      if (result.length > 10_000) break
      if (page.length < 250) return result
    }
    throw new Error("Stock reconciliation query limit exceeded")
  }

  const [variants, locations] = await Promise.all([
    readAll<StockVariant>("product_variant", [
      "id", "sku", "product_id", "metadata", "manage_inventory", "allow_backorder",
      "inventory_items.inventory_item_id", "inventory_items.required_quantity",
    ]),
    readAll<StockLocation>("stock_location", ["id", "name", "metadata"]),
  ])
  const offerIds = new Set(snapshot.rows.map(row => row.offerId))
  const inventoryIds = [...new Set(variants.filter(variant => {
    const metadata = variant.metadata
    return metadata?.onec_catalog_id === catalogId && typeof metadata.onec_offer_id === "string" && offerIds.has(metadata.onec_offer_id)
  }).flatMap(variant => variant.inventory_items?.map(item => item.inventory_item_id) ?? []))]
  const locationIds = locations.filter(location => typeof location.metadata?.onec_warehouse_id === "string").map(location => location.id)
  const levels = inventoryIds.length && locationIds.length
    ? await inventory.listInventoryLevels({ inventory_item_id: inventoryIds, location_id: locationIds }, { take: null })
    : []
  return { variants, locations, levels }
}
