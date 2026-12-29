import { useState } from "react";
import { Button } from "@medusajs/ui";
import type { HandoffOrigin } from "../../lib/carrier-handoff";
import { sdk } from "../lib/sdk";
import { statuses, yandexCompleted } from "../../lib/carrier-status";

type Tracking = { status: string; number?: string; url?: string; checked_at: string };
export type AdminShipment = {
  id: string;
  origin: HandoffOrigin | null;
  reference: { carrier: "cdek" | "yandex" | "pickup"; id: string; store?: { name: string } } | null;
  tracking: Tracking | null;
  can_cancel: boolean;
};

export function ShipmentActions({ orderId, shipment }: { orderId: string; shipment: AdminShipment }) {
  const [tracking, setTracking] = useState(shipment.tracking);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const { reference, origin } = shipment;
  const cdek = reference?.carrier === "cdek";
  const path = `/admin/orders/${orderId}/carrier/${shipment.id}`;
  const cancelled = tracking?.status === "REMOVED" || tracking?.status === "CANCELLED";
  const canCancel = shipment.can_cancel && (!tracking || cancelled ||
    (cdek ? tracking.status === "CREATED" : !yandexCompleted.has(tracking.status)));

  async function run(action: "refresh" | "waybill" | "cancel" | "pickup-ready") {
    if (busy) return;
    if (action === "pickup-ready" && !window.confirm("Заказ проверен и готов к выдаче в этом магазине? Покупатель увидит статус готовности.")) return;
    if (action === "cancel" && !window.confirm(
      `Отменить отправление ${cdek ? "СДЭК" : "Яндекса"} ${tracking?.number ?? reference?.id}? Это изменит резерв в магазине. Возврат денег оформляется отдельно.`
    )) return;
    setError("");
    setBusy(action);
    try {
      if (action === "cancel") {
        await sdk.client.fetch(`/admin/orders/${orderId}/fulfillments/${shipment.id}/cancel`, { method: "POST", body: {} });
        window.location.reload();
      } else if (action === "refresh" || action === "pickup-ready") {
        const response = await sdk.client.fetch<{ tracking: Tracking }>(path, { method: "POST", body: { action } });
        setTracking(response.tracking);
      } else {
        for (let attempt = 0; attempt < 5; attempt++) {
          if (attempt) await new Promise((resolve) => setTimeout(resolve, 1500));
          const response = await sdk.client.fetch<Response>(path, { method: "POST", body: { action }, headers: { accept: "application/pdf" } });
          if (response.status === 202) continue;
          if (!response.ok || !response.headers.get("content-type")?.startsWith("application/pdf")) break;
          const link = document.createElement("a");
          link.href = URL.createObjectURL(await response.blob());
          link.download = `cdek-${shipment.id}.pdf`;
          link.click();
          window.setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
          return;
        }
        setError("СДЭК ещё готовит накладную. Нажмите кнопку повторно через минуту.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Проверьте статус отправления в кабинете перевозчика.");
    } finally { setBusy(""); }
  }

  if (reference?.carrier === "pickup") return <section className="space-y-2 border-t pt-3">
    <p className="text-sm">Самовывоз · {reference.store?.name}</p>
    {!shipment.can_cancel ? <p>Передано на выдачу</p> : tracking?.status === "PICKUP_READY" ? <p>Готов к самовывозу</p> :
      <Button variant="secondary" disabled={!!busy} isLoading={!!busy} onClick={() => void run("pickup-ready")}>Подтвердить готовность к выдаче</Button>}
    {error && <p role="alert" className="text-ui-fg-error text-sm">{error}</p>}
  </section>;
  return <section className="space-y-2 border-t pt-3">
    {origin && <p className="text-sm">Пункт сдачи: {origin.name} — {origin.address} ({origin.id})</p>}
    {reference && <>
      <p className="text-sm">{cdek ? "СДЭК" : "Яндекс"} · {tracking ? statuses[tracking.status] ?? tracking.status : "Ожидает проверки"}</p>
      {tracking && <p className="text-ui-fg-subtle text-sm">Проверено {new Date(tracking.checked_at).toLocaleString("ru-RU")}</p>}
      <p className="text-sm">{cdek ? "Номер накладной" : "Номер заявки"}: {tracking?.number ?? (cdek ? "ещё не присвоен" : reference.id)}</p>
      {tracking?.url && <a className="text-ui-fg-interactive text-sm" href={tracking.url} target="_blank" rel="noopener noreferrer">Отследить в Яндексе ↗</a>}
      {cancelled && <p className="text-sm">Завершите отмену в магазине для сверки остатков.</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" disabled={!!busy} isLoading={busy === "refresh"} onClick={() => void run("refresh")}>Обновить статус</Button>
        {cdek && !cancelled && <Button variant="secondary" disabled={!!busy} isLoading={busy === "waybill"} onClick={() => void run("waybill")}>Накладная PDF</Button>}
        {canCancel && <Button variant="danger" disabled={!!busy} isLoading={busy === "cancel"} onClick={() => void run("cancel")}>{cancelled ? "Завершить отмену" : "Отменить отправление"}</Button>}
      </div>
      {error && <p role="alert" className="text-ui-fg-error text-sm">{error}</p>}
    </>}
  </section>;
}
