import { carrierReference, readTracking } from "./carrier-tracking";
import { deliveryStage, statuses } from "./carrier-status";

type Shipment = { data?: unknown; provider_id?: string | null; canceled_at?: unknown; delivered_at?: unknown };
export function customerShipments(shipments: (Shipment | null)[] | null | undefined) {
  return (shipments ?? []).flatMap<{ carrier: "cdek" | "yandex" | "pickup"; status: string; stage?: string; checked_at?: string; url?: string; number?: string; store?: string }>(shipment => {
    if (!shipment) return [];
    const ref = carrierReference(shipment);
    if (!ref) return [];
    if (shipment.canceled_at) return [{ carrier: ref.carrier, stage: "cancelled", status: "Отправление отменено" }];
    const tracking = readTracking(shipment.data);
    if (ref.carrier === "pickup") {
      if (shipment.delivered_at) return [{ carrier: ref.carrier, stage: "delivered", status: "Выдано в магазине" }];
      const ready = tracking?.status === "PICKUP_READY";
      return [{ carrier: ref.carrier, stage: ready ? "ready" : "preparing", status: ready ? "Готов к самовывозу" : "Готовим заказ",
        store: [ref.store.name, ref.store.address, ref.store.workHours].join(" · ") }];
    }
    // Polling stops at native delivery. Do not leave a confirmed handover stuck in transit.
    if (!tracking) {
      return shipment.delivered_at
        ? [{ carrier: ref.carrier, stage: "delivered", status: "Вручено" }]
        : [{ carrier: ref.carrier, stage: "preparing", status: "Готовим отправление" }];
    }
    const savedStage = deliveryStage(tracking.status);
    const handedOver = shipment.delivered_at && (!savedStage || ["preparing", "transit", "ready"].includes(savedStage));
    const stage = handedOver ? "delivered" : savedStage;
    const active = stage !== "cancelled" && stage !== "returned" && stage !== "returning";
    return [{
      carrier: ref.carrier, stage, status: handedOver ? "Вручено" : statuses[tracking.status] ?? "Статус уточняется",
      checked_at: handedOver ? undefined : tracking.checked_at,
      ...(active && ref.carrier === "cdek" && tracking.number && /^\d{1,30}$/.test(tracking.number) ? { number: tracking.number } : {}),
      ...(active && ref.carrier === "yandex" && tracking.url ? { url: tracking.url } : {}),
    }];
  });
}
