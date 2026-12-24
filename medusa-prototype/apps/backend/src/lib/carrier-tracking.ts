import type { IFulfillmentModuleService, ILockingModule, MedusaContainer } from "@medusajs/framework/types";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { objectRecord } from "./carrier-handoff";
import { CDEK_FULFILLMENT_PROVIDER_ID, YANDEX_FULFILLMENT_PROVIDER_ID } from "../modules/cdek/shipping-options";
import { getPublicCdekClient } from "../modules/cdek/public-api";
import { getPublicYandexProvider } from "../modules/yandex-delivery/public-api";
import { shipmentIdSchema } from "../modules/cdek/lib/cdek-schemas";

const trackingSchema = z.object({
  status: z.string().regex(/^[A-Z0-9_]{1,100}$/),
  number: z.string().max(200).optional(),
  url: z.string().regex(/^https:\/\/dostavka\.yandex\.ru\/route\/[\w-]{1,200}$/).optional(),
  event_at: z.number().finite().optional(),
  checked_at: z.string().datetime(),
});
export type Tracking = z.infer<typeof trackingSchema>;
type Shipment = { provider_id?: string | null; data?: unknown };
const finished = new Set(["DELIVERED", "REMOVED", "DELIVERY_DELIVERED", "CANCELLED", "RETURN_RETURNED", "SORTING_CENTER_RETURN_RETURNED"]);

export function carrierReference(shipment: Shipment) {
  const data = objectRecord(shipment.data);
  if (shipment.provider_id === CDEK_FULFILLMENT_PROVIDER_ID) {
    const id = shipmentIdSchema.safeParse(data.cdek_uuid);
    if (id.success) return { carrier: "cdek" as const, id: id.data };
  }
  if (shipment.provider_id === YANDEX_FULFILLMENT_PROVIDER_ID && typeof data.yandex_request_id === "string" &&
    /^[\w-]{1,200}$/.test(data.yandex_request_id)) return { carrier: "yandex" as const, id: data.yandex_request_id };
  return null;
}

export function readTracking(data: unknown): Tracking | null {
  const result = trackingSchema.safeParse(objectRecord(data).carrier_tracking);
  return result.success ? result.data : null;
}

export function needsRefresh(shipment: Shipment & { canceled_at?: unknown; delivered_at?: unknown }) {
  if (shipment.canceled_at || shipment.delivered_at || !carrierReference(shipment)) return false;
  const previous = readTracking(shipment.data);
  return !previous || (!finished.has(previous.status) && Date.parse(previous.checked_at) <= Date.now() - 240_000);
}

function unavailable() {
  return new MedusaError(MedusaError.Types.INVALID_DATA, "Не удалось получить ответ перевозчика. Повторите проверку позже.");
}

async function fetchTracking(ref: NonNullable<ReturnType<typeof carrierReference>>, old: Tracking | null) {
  const checked_at = new Date().toISOString();
  let next: Tracking;
  if (ref.carrier === "cdek") {
    const info = await getPublicCdekClient()?.getOrder(ref.id);
    if (!info) throw unavailable();
    next = { status: info.status, number: info.cdek_number ?? old?.number,
      event_at: info.status_at ? Date.parse(info.status_at) : undefined, checked_at };
  } else {
    const info = await getPublicYandexProvider()?.client.getRequestInfo(ref.id);
    if (!info) throw unavailable();
    next = { status: info.status, number: ref.id, url: info.trackingUrl ?? old?.url,
      event_at: info.timestamp ? info.timestamp * 1000 : undefined, checked_at };
  }
  if (old && ((old.event_at && next.event_at && old.event_at > next.event_at) ||
    (finished.has(old.status) && !finished.has(next.status)))) return { ...old, checked_at };
  return trackingSchema.parse(next);
}

// Fulfillment.data belongs to the provider. Keep the booking and handoff intact;
// a tracking event must never capture/refund payment, restock or issue receipts.
export async function syncShipment(scope: MedusaContainer, id: string, action: "refresh" | "waybill" | "scheduled") {
  const service = scope.resolve<IFulfillmentModuleService>(Modules.FULFILLMENT);
  const locking = scope.resolve<ILockingModule>(Modules.LOCKING);
  return locking.execute(`carrier-sync:${id}`, async () => {
    const shipment = await service.retrieveFulfillment(id);
    const ref = carrierReference(shipment);
    if (action === "scheduled" && !needsRefresh(shipment)) return null;
    if (!ref || shipment.canceled_at) throw new MedusaError(MedusaError.Types.INVALID_DATA, "Нет активного отправления перевозчика.");
    const data = objectRecord(shipment.data);
    const old = readTracking(data);
    if (action === "waybill") {
      if (ref.carrier !== "cdek" || old?.status === "REMOVED") {
        throw new MedusaError(MedusaError.Types.INVALID_DATA, "Накладная СДЭК недоступна.");
      }
      const client = getPublicCdekClient();
      if (!client) throw unavailable();
      const saved = shipmentIdSchema.safeParse(data.cdek_print_id);
      if (saved.success) {
        const document = await client.readWaybill(ref.id, saved.data).catch(() => { throw unavailable(); });
        if (document !== "expired") return document;
      }
      const printId = await client.createWaybill(ref.id).catch(() => { throw unavailable(); });
      await service.updateFulfillment(id, { data: { ...data, cdek_print_id: printId } });
      return "pending" as const;
    }
    const tracking = await fetchTracking(ref, old).catch(() => { throw unavailable(); });
    await service.updateFulfillment(id, { data: { ...data, carrier_tracking: tracking } });
    return tracking;
  }, { timeout: 60 });
}
