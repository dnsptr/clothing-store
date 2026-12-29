import type { IFulfillmentModuleService, MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { CDEK_FULFILLMENT_PROVIDER_ID, YANDEX_FULFILLMENT_PROVIDER_ID } from "../modules/cdek/shipping-options";
import { needsRefresh, syncShipment } from "../lib/carrier-tracking";

// Stable ordering keeps a failing carrier from starving the next batch.
// After a restart a fresh scan is safe because successful checks are persisted.
let cursor: string | undefined;
export default async function carrierTrackingJob(container: MedusaContainer) {
  const providers: string[] = [];
  if (process.env.CDEK_ENABLED === "true") providers.push(CDEK_FULFILLMENT_PROVIDER_ID);
  if (process.env.YANDEX_DELIVERY_ENABLED === "true") providers.push(YANDEX_FULFILLMENT_PROVIDER_ID);
  if (!providers.length) return;
  const service = container.resolve<IFulfillmentModuleService>(Modules.FULFILLMENT);
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const ids: string[] = [];
  for (let page = 0; page < 10; page++) {
    const rows = await service.listFulfillments({
      provider_id: providers, canceled_at: { $exists: false }, delivered_at: { $exists: false },
      ...(cursor ? { id: { $gt: cursor } } : {}),
    }, { take: 100, order: { id: "ASC" } });
    for (const row of rows) {
      cursor = row.id;
      if (needsRefresh(row)) ids.push(row.id);
      if (ids.length === 30) break;
    }
    if (ids.length === 30) break;
    if (rows.length < 100) { cursor = undefined; break; }
  }
  for (let offset = 0; offset < ids.length; offset += 3) {
    await Promise.all(ids.slice(offset, offset + 3).map(async (id) => {
      try { await syncShipment(container, id, "scheduled"); }
      catch { logger.warn(`Carrier tracking unavailable for fulfillment ${id}`); }
    }));
  }
}
export const config = { name: "carrier-tracking", schedule: "*/5 * * * *" };
