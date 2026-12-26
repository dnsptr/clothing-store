import type { IFulfillmentModuleService, ILockingModule, MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { objectRecord } from "./carrier-handoff";
import { CDEK_FULFILLMENT_PROVIDER_ID, YANDEX_FULFILLMENT_PROVIDER_ID } from "../modules/cdek/shipping-options";
import { getPublicCdekClient } from "../modules/cdek/public-api";
import { getPublicYandexProvider } from "../modules/yandex-delivery/public-api";
import { shipmentIdSchema } from "../modules/cdek/lib/cdek-schemas";
import { MOSCOW_PICKUP_STORES } from "../modules/cdek/fulfillment-data";
import { noticeFor, sendShipmentEmail, shipmentEmailEnabled } from "./shipment-email";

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
    if (data.delivery_mode === "pickup" && !data.cdek_uuid) {
      const store = MOSCOW_PICKUP_STORES.find(item => item.id === data.pickup_store_id);
      if (store) return { carrier: "pickup" as const, id: store.id, store };
    }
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
  const ref = carrierReference(shipment);
  if (shipment.canceled_at || shipment.delivered_at || !ref) return false;
  const previous = readTracking(shipment.data);
  if (shipmentEmailEnabled() && previous && pendingNotice(objectRecord(shipment.data), previous)) return true;
  if (ref.carrier === "pickup") return false;
  return !previous || (!finished.has(previous.status) && Date.parse(previous.checked_at) <= Date.now() - 240_000);
}

function pendingNotice(data: Record<string, unknown>, tracking: Tracking) {
  const pending = objectRecord(data.carrier_notice);
  const stage = noticeFor(tracking.status);
  return stage && pending.stage === stage && typeof pending.attempts === "number" && pending.attempts < 5
    ? { stage, attempts: pending.attempts } : null;
}

function unavailable() {
  return new MedusaError(MedusaError.Types.INVALID_DATA, "Не удалось получить ответ перевозчика. Повторите проверку позже.");
}

async function fetchTracking(ref: NonNullable<ReturnType<typeof carrierReference>>, old: Tracking | null) {
  if (ref.carrier === "pickup") throw unavailable();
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
export async function syncShipment(scope: MedusaContainer, id: string, action: "refresh" | "waybill" | "scheduled" | "pickup-ready") {
  const service = scope.resolve<IFulfillmentModuleService>(Modules.FULFILLMENT);
  const locking = scope.resolve<ILockingModule>(Modules.LOCKING);
  return locking.execute(`carrier-sync:${id}`, async () => {
    const shipment = await service.retrieveFulfillment(id);
    const ref = carrierReference(shipment);
    if (action === "scheduled" && !needsRefresh(shipment)) return null;
    if (!ref || shipment.canceled_at) throw new MedusaError(MedusaError.Types.INVALID_DATA, "Нет активного отправления перевозчика.");
    const data = objectRecord(shipment.data);
    const old = readTracking(data);
    if ((action === "pickup-ready" && (ref.carrier !== "pickup" || shipment.delivered_at || shipment.shipped_at)) ||
        (ref.carrier === "pickup" && action !== "pickup-ready" && action !== "scheduled")) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "Проверьте способ получения и состояние выдачи заказа.");
    }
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
    const retryOnly = action === "scheduled" && old && pendingNotice(data, old) &&
      (ref.carrier === "pickup" || finished.has(old.status) || Date.parse(old.checked_at) > Date.now() - 240_000);
    const tracking: Tracking = ref.carrier === "pickup" ? old ?? { status: "PICKUP_READY", checked_at: new Date().toISOString() }
      : retryOnly ? old! : await fetchTracking(ref, old).catch(() => { throw unavailable(); });
    const stage = noticeFor(tracking.status);
    const updated: Record<string, unknown> = { ...data, carrier_tracking: tracking };
    // Store the outstanding notice in the same write as the event. A later stage supersedes it.
    if (stage !== noticeFor(old?.status)) {
      delete updated.carrier_notice;
      if (stage && shipmentEmailEnabled()) updated.carrier_notice = { stage, attempts: 0 };
    }
    if (!retryOnly) await service.updateFulfillment(id, { data: { ...updated } });
    const pending = shipmentEmailEnabled() && pendingNotice(updated, tracking);
    if (pending) {
      try {
        await sendShipmentEmail(scope, id, ref.carrier, pending.stage, tracking, ref.carrier === "pickup" ? ref.store : undefined);
        delete updated.carrier_notice;
      } catch {
        updated.carrier_notice = { ...pending, attempts: pending.attempts + 1 };
        scope.resolve(ContainerRegistrationKeys.LOGGER).warn(`Shipment email pending for ${id}, attempt ${pending.attempts + 1}/5`);
      }
      await service.updateFulfillment(id, { data: updated });
    }
    return tracking;
  }, { timeout: 60 });
}
