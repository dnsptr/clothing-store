import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { exchangeConfig, ExchangeStore } from "../../../../lib/onec/exchange"
import { parseOffers } from "../../../../lib/onec/preview"
import { buildStockSnapshot, latestStockSource } from "../../../../lib/onec/stock-snapshot"

export async function GET(_req: MedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "no-store")
  try {
    const config = exchangeConfig()
    if (!config.enabled) {
      res.json({ state: "disabled", snapshot: null })
      return
    }
    const store = new ExchangeStore(config)
    const file = await store.locked(async () => {
      const latest = latestStockSource(await store.journal(false))
      return latest ? store.validatedFile(latest.sessionId, latest.filename) : null
    }, 1500)
    if (!file) {
      res.json({ state: "empty", snapshot: null })
      return
    }
    res.json({ state: "ready", snapshot: buildStockSnapshot(parseOffers(file.bytes), file.source.receivedAt) })
  } catch {
    res.status(503).json({ message: "Не удалось прочитать выгрузку 1С. Обновите снимок позже." })
  }
}
