import { buildStockSnapshot, latestStockSource } from "../stock-snapshot"
import { ONEC_WAREHOUSE_TARGETS } from "../warehouses"

const warehouses: { id: string; name: string }[] = ONEC_WAREHOUSE_TARGETS.map(w => ({ id: w.sourceId, name: w.sourceName }))
const offer = (id: string, quantities: string[]) => ({
  id, name: "1916", article: "1916", totalQuantity: "105", properties: [], prices: [],
  stocks: quantities.map((quantity, i) => ({ warehouseId: warehouses[i].id, quantity })),
})
const data = (offers: ReturnType<typeof offer>[]) => ({
  catalogId: "catalog", classifierId: "classifier", generatedAt: "2026-12-02T15:54:36",
  priceTypes: [], warehouses, offers,
})

it("keeps variant rows separate and distinguishes zero, negative and missing quantities", () => {
  const result = buildStockSnapshot(data([
    offer("parent", ["99", "99", "99"]),
    offer("parent#one", ["16", "0", "-1"]),
    offer("parent#two", ["1,5", ""]),
    offer("single", ["2"]),
  ]), "2026-12-02T12:54:41Z")
  expect(result.warehouses.map(w => w.name)).toEqual(["Мосмарт", "Принц плаза", "Авеню"])
  expect(result.rows.map(row => row.quantities)).toEqual([[16, 0, -1], [1.5, null, null], [2, null, null]])
  expect(result.receivedAt).toBe("2026-12-02T12:54:41Z")
})

it("does not infer quantities for ambiguous or unconfirmed warehouse records", () => {
  const row = offer("item", ["16", "17", "0"])
  row.stocks.push(row.stocks[0], { warehouseId: "other", quantity: "120" })
  const result = buildStockSnapshot({ ...data([row]), warehouses: [warehouses[0], { ...warehouses[1], name: "Other" }, warehouses[2]] }, "")
  expect(result.rows[0].quantities).toEqual([null, null, 0])
  expect(result.warehouses[1].inFile).toBe(false)
})

it("selects the most recently updated validated offers file, not invalid files or a catalog", () => {
  const session = (id: string, updatedAt: string, offers: number, status: "validated" | "invalid" = "validated") => ({
    id, createdAt: updatedAt, updatedAt, complete: false, expired: false, mode: "dry_run" as const,
    files: [{ name: id + ".xml", bytes: 42, status, summary: { version: "2.08", products: 0, offers, warehouseElements: 0, priceTypes: 0 } }],
  })
  expect(latestStockSource([session("older", "2026-12-01", 3), session("invalid", "2026-12-04", 5, "invalid"), session("catalog", "2026-12-03", 0), session("latest", "2026-12-02", 9)])?.filename).toBe("latest.xml")
  expect(latestStockSource([])).toBeUndefined()
})
