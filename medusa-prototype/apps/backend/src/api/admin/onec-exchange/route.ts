import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { exchangeConfig, ExchangeStore } from "../../../lib/onec/exchange";
import { ONEC_CATALOG_ARTICLES } from "../../../lib/onec/scope";

export async function GET(_req: MedusaRequest, res: MedusaResponse): Promise<void> {
  res.setHeader("Cache-Control", "no-store");
  try {
    const config = exchangeConfig();
    const store = new ExchangeStore(config);
    const history = config.enabled ? await store.locked(() => store.history(), 1500) : { sessions: [] };
    res.json({ enabled: config.enabled, mode: "dry_run", ...(config.enabled ? { authority: "1c", articles: ONEC_CATALOG_ARTICLES } : {}), ...history });
  } catch {
    res.status(503).json({ message: "Журнал обмена недоступен. Проверьте настройки и доступ к хранилищу." });
  }
}
