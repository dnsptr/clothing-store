import type { ExchangeStore } from "./exchange"
import type { parseOffers } from "./preview"
import { warehousePolicy } from "./warehouses"
import { isWithdrawnOffer } from "./sale-restrictions"

export function latestStockSource(sessions: Awaited<ReturnType<ExchangeStore["journal"]>>) {
  return sessions.flatMap(session => session.files
    .filter(file => file.status === "validated" && (file.summary?.offers ?? 0) > 0)
    .map(file => ({ sessionId: session.id, filename: file.name, receivedAt: session.updatedAt })))
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))[0]
}

export async function readLatestStockFile(store: ExchangeStore) {
  return store.locked(async () => {
    const source = latestStockSource(await store.journal(false))
    return source ? store.validatedFile(source.sessionId, source.filename) : null
  }, 1500)
}

export function buildStockSnapshot(data: ReturnType<typeof parseOffers>, receivedAt: string) {
  const warehouses = warehousePolicy(data.warehouses).targets.map(({ key, sourceName, sourceId, matched }) => ({
    key, name: sourceName, sourceId, inFile: matched,
  }))
  const parentIds = new Set(data.offers.filter(offer => offer.id.includes("#")).map(offer => offer.id.split("#")[0]))
  const rows = data.offers.filter(offer => offer.id && !parentIds.has(offer.id)).map((offer, index) => {
    const quantities = warehouses.map(warehouse => {
      if (!warehouse.inFile) return null
      const entries = offer.stocks.filter(stock => stock.warehouseId === warehouse.sourceId)
      const raw = entries.length === 1 ? entries[0].quantity.trim() : ""
      if (!/^[+-]?\d+(?:[.,]\d+)?$/.test(raw)) return null
      const quantity = Number(raw.replace(",", "."))
      return Number.isFinite(quantity) && Math.abs(quantity) <= Number.MAX_SAFE_INTEGER ? quantity : null
    })
    return { key: index, offerId: offer.id, article: offer.article, name: offer.name, properties: offer.properties, quantities,
      ...(isWithdrawnOffer(offer) ? { withdrawn: true as const } : {}) }
  })
  return {
    generatedAt: data.generatedAt,
    receivedAt,
    warehouses: warehouses.map(({ key, name, inFile }) => ({ key, name, inFile })),
    rows,
  }
}

export type StockSnapshot = ReturnType<typeof buildStockSnapshot>
