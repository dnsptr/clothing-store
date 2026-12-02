import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { exchangeConfig, ExchangeStore } from "../../../../lib/onec/exchange"
import { parseOffers } from "../../../../lib/onec/preview"
import { reconcileStock } from "../../../../lib/onec/stock-reconciliation"
import { buildStockSnapshot, readLatestStockFile } from "../../../../lib/onec/stock-snapshot"
import { readStockState } from "../../../../lib/onec/read-stock-state"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "no-store")
  try {
    const config = exchangeConfig()
    if (!config.enabled) {
      res.json({ state: "disabled", report: null })
      return
    }
    const file = await readLatestStockFile(new ExchangeStore(config))
    if (!file) {
      res.json({ state: "empty", report: null })
      return
    }
    const data = parseOffers(file.bytes)
    const snapshot = buildStockSnapshot(data, file.source.receivedAt)
    const { variants, locations, levels } = await readStockState(req.scope, snapshot, data.catalogId)
    res.json({ state: "ready", report: reconcileStock(snapshot, data.catalogId, variants, locations, levels) })
  } catch {
    res.status(503).json({ message: "Не удалось построить сверку остатков. Повторите попытку позже." })
  }
}
