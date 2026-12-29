import { customerLetter } from "./customer-letter";
import type { INotificationModuleService, MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import { deliveryStage, type DeliveryStage } from "./carrier-status";
import { trackingUrl } from "./order-tracking-link";
import type { Tracking } from "./carrier-tracking";

const messages = {
  transit: "Отправление в пути",
  ready: "Заказ можно забрать в пункте выдачи",
  delivered: "Перевозчик подтвердил вручение",
  cancelled: "Отправление отменено",
  returning: "Посылка возвращается в магазин",
  returned: "Перевозчик сообщил о возврате посылки в магазин",
  attention: "Нужно проверить доставку",
} satisfies Partial<Record<DeliveryStage, string>>;
type Notice = keyof typeof messages;
export const shipmentEmailEnabled = () => process.env.CARRIER_EMAIL_ENABLED === "true";

export function noticeFor(status?: string): Notice | undefined {
  const stage = status && deliveryStage(status);
  return stage && stage !== "preparing" ? stage : undefined;
}

export async function sendShipmentEmail(scope: MedusaContainer, id: string, carrier: "cdek" | "yandex" | "pickup",
  notice: Notice, tracking?: Tracking, store?: { name: string; address: string; workHours: string }) {
  const query = scope.resolve(ContainerRegistrationKeys.QUERY);
  const links = await query.graph({ entity: "order_fulfillment", fields: ["fulfillment_id", "order_id"], filters: { fulfillment_id: id } });
  const link = links.data[0];
  if (links.data.length !== 1 || link?.fulfillment_id !== id || !link.order_id) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Missing shipment order");
  const { data } = await query.graph({ entity: "order", fields: ["id", "display_id", "email", "status"], filters: { id: link.order_id } });
  const order = data[0];
  if (!order || order.id !== link.order_id) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Missing order");
  const staff = notice === "attention";
  if (!staff && order.status === "canceled" && notice !== "cancelled") return;
  const to = (staff ? process.env.ORDER_NOTIFICATION_EMAIL : order.email)?.trim();
  if (!to || !/^[^\s,;<>@]+@[^\s,;<>@]+$/.test(to)) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Missing notification recipient");
  const active = notice === "ready" || notice === "transit";
  const provider = carrier === "pickup" ? "Самовывоз" : carrier === "cdek" ? "СДЭК" : "Яндекс Доставка";
  const title = store && notice === "ready" ? "Готов к самовывозу" : messages[notice];
  const subject = `Заказ №${order.display_id} · ${title}`;
  const carrierLink = active && carrier === "yandex" && /^https:\/\/dostavka\.yandex\.ru\/route\/[\w-]{1,200}$/.test(tracking?.url ?? "")
    ? tracking?.url : undefined;
  const orderLink = !staff ? trackingUrl(order.id) : undefined;
  const lines = [
    provider,
    staff && `Проверьте отправление ${id} в админке. Статус перевозчика — ${tracking?.status}.`,
    active && carrier === "cdek" && tracking?.number && /^\d{1,30}$/.test(tracking.number) && `Трек-номер СДЭК — ${tracking.number}`,
    notice === "ready" && (store ? [store.name, store.address, store.workHours].join("\n") : "Проверьте адрес, часы работы и срок хранения в сообщении перевозчика."),
    notice === "cancelled" && "Отмена отправления не подтверждает возврат денег. Свяжитесь с магазином, чтобы уточнить дальнейшие действия.",
    notice === "returned" && "Сотрудник магазина проверит состав посылки.",
  ];
  const text = [subject, ...lines, carrierLink, orderLink].filter(Boolean).join("\n\n");
  const html = staff ? undefined : customerLetter({
    title, section: `Заказ №${order.display_id}`, lines,
    action: { url: orderLink ?? carrierLink, label: active && carrier !== "pickup" ? "Отследить заказ" : "Посмотреть заказ" },
  });
  await scope.resolve<INotificationModuleService>(Modules.NOTIFICATION).createNotifications({
    to, channel: "email", template: "carrier-" + notice, content: { subject, text, html },
    resource_id: order.id, resource_type: "order", idempotency_key: `shipment:${id}:${notice}:email`,
  });
}
