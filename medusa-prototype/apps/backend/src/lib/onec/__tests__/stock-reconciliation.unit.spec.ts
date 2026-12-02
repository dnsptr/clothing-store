import { reconcileStock, type StockVariant } from "../stock-reconciliation"
import type { StockSnapshot } from "../stock-snapshot"
import { ONEC_WAREHOUSE_TARGETS } from "../warehouses"

const target = ONEC_WAREHOUSE_TARGETS[0]
const snapshot = (quantity: number | null): StockSnapshot => ({
  generatedAt: "2026-12-02T15:54:36", receivedAt: "2026-12-02T12:54:41Z",
  warehouses: [{ key: target.key, name: target.sourceName, inFile: true }],
  rows: [{ key: 0, offerId: "parent#one", article: "1916", name: "Юбка", properties: [], quantities: [quantity] }],
})
const variant: StockVariant = {
  id: "variant_1", product_id: "prod_1", sku: "1916-1", manage_inventory: true, allow_backorder: false,
  metadata: { onec_catalog_id: "cat", onec_offer_id: "parent#one" },
  inventory_items: [{ inventory_item_id: "item", required_quantity: 1 }],
}
const location = { id: "loc", name: "Мосмарт", metadata: { onec_warehouse_id: target.sourceId } }
const level = { inventory_item_id: "item", location_id: "loc", stocked_quantity: 16, reserved_quantity: 3 }
const report = (incoming: number | null) => reconcileStock(snapshot(incoming), "cat", [variant], [location], [level])

it("compares raw quantity with stocked quantity, without subtracting reserves", () => {
  expect(report(16).rows[0].cells[0]).toEqual({ incoming: 16, stocked: 16, reserved: 3, issues: [], status: "same" })
  expect(report(13).counts).toEqual({ blocked: 0, same: 0, different: 1 })
  expect(report(2).rows[0].cells[0].issues).toContain("reserved_exceeds_source")
})

it("blocks a withdrawn row even when stock is positive and the historical ID is linked", () => {
  const data = snapshot(16)
  data.rows[0].withdrawn = true
  const row = reconcileStock(data, "cat", [variant], [location], [level]).rows[0]
  expect(row).toMatchObject({ variantId: variant.id, cells: [{ issues: ["source_withdrawn"], status: "blocked" }] })
})

it("keeps explicit zero, missing, negatives and fractions distinct", () => {
  const zero = reconcileStock(snapshot(0), "cat", [variant], [location], [{ ...level, reserved_quantity: 0 }])
  expect(zero.rows[0].cells[0]).toMatchObject({ incoming: 0, stocked: 16, status: "different" })
  expect(report(null).rows[0].cells[0].issues).toContain("source_missing")
  expect(report(-1).rows[0].cells[0].issues).toContain("source_negative")
  expect(report(1.5).rows[0].cells[0].issues).toContain("source_fractional")
})

it("requires both the exact variant catalog namespace and explicitly tagged stock location", () => {
  const noBinding = reconcileStock(snapshot(16), "other-catalog", [variant], [{ id: "loc", name: "Мосмарт" }], [level])
  expect(noBinding.rows[0].cells[0]).toMatchObject({ stocked: null, status: "blocked", issues: ["variant_missing", "location_unmapped"] })
  expect(reconcileStock(snapshot(16), "cat", [variant, { ...variant, id: "variant_2" }], [location], [level]).rows[0].cells[0].issues).toContain("variant_ambiguous")
  expect(reconcileStock(snapshot(16), "cat", [variant], [location, { ...location, id: "loc_2" }], [level]).rows[0].cells[0].issues).toContain("location_ambiguous")
})

it("blocks shared inventory, duplicate input and missing or duplicate levels", () => {
  const repeated = snapshot(16)
  repeated.rows.push({ ...repeated.rows[0], key: 1 })
  const other = { ...variant, id: "other", metadata: null, manage_inventory: false }
  const result = reconcileStock(repeated, "cat", [variant, other], [location], [])
  expect(result.rows.map(row => row.cells[0].issues)).toEqual([
    ["duplicate_offer", "inventory_shared", "level_missing"], ["duplicate_offer", "inventory_shared", "level_missing"],
  ])
  expect(reconcileStock(snapshot(16), "cat", [variant], [location], [level, level]).rows[0].cells[0].issues).toContain("level_invalid")
})
