import { customerLetter, storefrontLink } from "./customer-letter";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { getPublicCdekClient } from "../modules/cdek/public-api";
import { getTbankRefundPreview } from "../modules/tbank/services/refund-operations";
import type { OperationRow } from "../modules/tbank/lib/refund-ledger";
import type { RefundPreview } from "../modules/tbank/refund-contracts";
import { conflict, database, fullCdekOrder, lineName, missing, readOrder, table, type Action, type Case, type Status } from "./return-case";

export function matchesRefund(row: Case, preview: RefundPreview, op: OperationRow) {
  if (preview.order_id !== row.order_id || preview.payment_id !== op.payment_id || op.kind !== "refund" ||
      op.state !== "succeeded" || op.fiscal_state !== "succeeded" || !op.native_refund_id ||
      !preview.operations.some(o => o.id === op.id && o.native_refund_id === op.native_refund_id)) return false;
  const counts = new Map<string, number>();
  for (const item of row.payload.items) counts.set(item.title, (counts.get(item.title) ?? 0) + item.quantity);
  for (const part of op.selections) {
    const line = preview.lines.find(l => l.line_index === part.line_index);
    if (!line || !Number.isSafeInteger(part.quantity) || part.quantity < 1) return false;
    if (line.payment_object === "service") continue;
    if ((counts.get(line.name) ?? 0) < part.quantity) return false;
    counts.set(line.name, counts.get(line.name)! - part.quantity);
  }
  return counts.size > 0 && [...counts.values()].every(n => n === 0);
}

const messages: Record<Status, string> = {
  requested: "Заявка на возврат принята. Дождитесь инструкций магазина.",
  approved: "Заявка согласована.", booking: "Проверяем оформление СДЭК.", booked: "Ожидаем номер СДЭК.",
  waybill: "Обратная накладная готова. Назовите её номер сотруднику СДЭК.",
  received: "Магазин принял вещи. Сообщим отдельно о возврате денег.",
  declined: "Заявка отклонена.", refunded: "Возврат подтверждён банком. Срок зачисления зависит от вашего банка.",
};

export async function notifyReturn(scope: MedusaContainer, row: Case) {
  // A local notification provider logs mail without delivering it. Leave the key free for a real retry.
  if (!["SMTP_HOST", "SMTP_USER", "SMTP_PASSWORD", "SMTP_FROM"].every(key => process.env[key]?.trim())) return false;
  try {
    const order = await readOrder(scope, row.order_id, row.customer_id);
    const { message, amount, number } = row.payload;
    const subject = `Возврат по заказу №${row.display_id}`;
    const details = [
      ["approved", "declined"].includes(row.status) && message, row.status === "waybill" && number,
      amount ? `Сумма — ${(amount / 100).toFixed(2)} ₽` : undefined, "Подробности доступны в разделе «Мои заказы»."];
    const text = [subject, messages[row.status], ...details].filter(Boolean).join("\n\n");
    const [title, ...instructions] = messages[row.status].split(". ");
    const html = customerLetter({ section: subject, title: title.replace(/\.$/, ""),
      lines: [instructions.join(". "), ...details],
      action: { url: storefrontLink("/account#orders"), label: "Мои заказы" } });
    const recipients = [{ to: order.email, channel: "buyer", text }];
    if (row.status === "requested" && process.env.ORDER_NOTIFICATION_EMAIL) {
      recipients.push({ to: process.env.ORDER_NOTIFICATION_EMAIL, channel: "staff", text: subject + "\nПроверьте журнал возвратов." });
    }
    await Promise.all(recipients.map(({ to, channel, text }) => {
      if (!to || !/^[^\s,;<>@]+@[^\s,;<>@]+$/.test(to)) conflict("Проверьте адрес уведомлений.");
      return scope.resolve(Modules.NOTIFICATION).createNotifications({
        channel: "email", to, template: "customer-return", content: { subject, text, html: channel === "buyer" ? html : undefined },
        resource_id: row.order_id, resource_type: "order", idempotency_key: [row.id, row.status, channel].join(":"),
      });
    }));
    return true;
  } catch {
    scope.resolve(ContainerRegistrationKeys.LOGGER).warn(`Return notification pending for ${row.id}`);
    return false;
  }
}

export async function operate(scope: MedusaContainer, id: string, action: Action, actor: string) {
  const db = database(scope);
  const initial = await db<Case>(table).where({ id }).whereNull("deleted_at").first();
  if (!initial || !actor) missing();
  const order = await readOrder(scope, initial.order_id, initial.customer_id);
  const payload = { ...initial.payload };
  const requireState = (...states: Status[]) => {
    if (!states.includes(initial.status)) conflict("Состояние заявки изменилось. Обновите журнал.");
  };
  async function save(status: Status, from = initial!.status) {
    payload.history = [...payload.history, { status, by: actor, at: new Date().toISOString() }];
    const changes = { payload, status, updated_at: new Date(),
      ...(action.action === "settle" ? { refund_id: action.operation } : {}) };
    const rows = await db<Case>(table).where({ id, status: from }).whereNull("deleted_at").update(changes).returning("*");
    if (rows.length !== 1) conflict("Заявка уже изменена. Обновите журнал.");
    return rows[0] as Case;
  }
  if (action.action === "notify") {
    if (["booking", "booked"].includes(initial.status)) conflict("Дождитесь номера накладной.");
    return initial;
  }
  if (action.action === "approve" || action.action === "decline") {
    requireState("requested");
    payload.message = action.message;
    return save(action.action === "approve" ? "approved" : "declined");
  }
  if (action.action === "receive") {
    requireState("approved", "waybill");
    if (payload.method === "cdek" && !payload.number) conflict("Сначала укажите обратную накладную.");
    return save("received");
  }
  if (action.action === "settle") {
    requireState("received");
    const op = await db<OperationRow>("tbank_refund_operation").where({ id: action.operation, kind: "refund" }).whereNull("deleted_at").first();
    if (!op || await db(table).where({ refund_id: action.operation }).first()) conflict("Операция недоступна или уже связана с заявкой.");
    const preview = await getTbankRefundPreview(scope, op.payment_id);
    if (!matchesRefund(initial, preview, op) || payload.items.some(item =>
      order.items.filter(line => lineName(line) === item.title).length !== 1 ||
      !order.items.some(line => line.id === item.id && lineName(line) === item.title))) {
      conflict("Проверьте заказ, позиции, количество, подтверждение банка и фискализацию. Выплата не создавалась.");
    }
    payload.amount = Number(op.amount_kopecks);
    return save("refunded");
  }
  if (payload.method !== "cdek") conflict("Выбран возврат в магазине.");
  if (action.action === "waybill") {
    requireState("approved", "booking", "booked");
    if (initial.status === "booking" && Date.now() - new Date(initial.updated_at!).getTime() < 120000) {
      conflict("Запрос ещё обрабатывается. Проверьте кабинет СДЭК через две минуты.");
    }
    payload.number = action.number;
    return save("waybill");
  }
  const client = getPublicCdekClient();
  if (!client) conflict("СДЭК отключён. Укажите номер из кабинета перевозчика.");
  if (action.action === "book") {
    requireState("approved");
    const tariff = Number(process.env.CDEK_CUSTOMER_RETURN_TARIFF);
    if (!Number.isSafeInteger(tariff) || tariff <= 0 || !payload.original || fullCdekOrder(order, payload.items) !== payload.original) {
      conflict("Для этой заявки требуется накладная из кабинета СДЭК.");
    }
    const original = await client.getOrder(payload.original).catch(() => null);
    if (original?.status !== "DELIVERED") conflict("СДЭК ещё не подтвердил вручение.");
    // Commit the guard before the external write. A timeout must not create another shipment.
    await save("booking");
    payload.reverse = await client.registerCustomerReturn(payload.original, tariff).catch(() =>
      conflict("Ответ СДЭК требует проверки. Сверьте заявку в кабинете и внесите номер вручную. Не создавайте вторую накладную."));
    return save("booked", "booking");
  }
  requireState("booked");
  if (!payload.reverse || payload.reverse === payload.original) conflict("Проверьте обратную накладную.");
  const info = await client.getOrder(payload.reverse).catch(() => null);
  if (!info || info.cancellation_pending || ["REMOVED", "CANCELLED", "NOT_DELIVERED"].includes(info.status) ||
      !info.cdek_number || !/^\d{6,30}$/.test(info.cdek_number)) {
    conflict("СДЭК пока не подтвердил обратную накладную. Проверьте позже.");
  }
  payload.number = info.cdek_number;
  payload.carrier_status = info.status;
  return save("waybill");
}
