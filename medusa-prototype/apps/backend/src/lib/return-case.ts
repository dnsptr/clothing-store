import { randomUUID } from "node:crypto";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { carrierReference, readTracking } from "./carrier-tracking";
import { deliveryStage } from "./carrier-status";
import { buildReceiptName } from "../modules/tbank/lib/receipt-name";

export const table = "customer_return_case";
export const orderId = z.string().regex(/^order_[\w-]{1,100}$/);
export const createSchema = z.object({
  order_id: orderId,
  key: z.string().uuid(),
  method: z.enum(["cdek", "store"]),
  items: z.array(z.object({
    id: z.string().regex(/^[\w-]{1,100}$/),
    quantity: z.number().int().min(1).max(1000),
    reason: z.enum(["size", "fit", "defect", "wrong", "other"]),
  }).strict()).min(1).max(20),
}).strict();

export const actions = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve"), message: z.string().trim().min(1).max(600) }).strict(),
  z.object({ action: z.literal("decline"), message: z.string().trim().min(1).max(600) }).strict(),
  z.object({ action: z.literal("book") }).strict(),
  z.object({ action: z.literal("refresh") }).strict(),
  z.object({ action: z.literal("waybill"), number: z.string().regex(/^\d{6,30}$/) }).strict(),
  z.object({ action: z.literal("receive") }).strict(),
  z.object({ action: z.literal("notify") }).strict(),
  z.object({ action: z.literal("settle"), operation: z.string().regex(/^tbref_[\w-]+$/) }).strict(),
]);
export type Action = z.infer<typeof actions>;
export type Status = "requested" | "approved" | "booking" | "booked" | "waybill" | "received" | "refunded" | "declined";
type Item = z.infer<typeof createSchema>["items"][number] & { title: string };
export type Case = {
  id: string; customer_id: string; order_id: string; display_id: number; request_key: string; status: Status;
  refund_id?: string | null; created_at?: Date; updated_at?: Date;
  payload: {
    method: "cdek" | "store"; items: Item[]; message?: string; original?: string; reverse?: string;
    number?: string; carrier_status?: string; amount?: number;
    history: Array<{ status: Status; at: string; by: string }>;
  };
};
export const database = (scope: MedusaContainer) => scope.resolve(ContainerRegistrationKeys.PG_CONNECTION);
export function conflict(message: string): never { throw new MedusaError(MedusaError.Types.CONFLICT, message); }
export function missing(): never { throw new MedusaError(MedusaError.Types.NOT_FOUND, "Заказ или заявка не найдены."); }

type Line = {
  id: string; quantity: number; title: string; product_title?: string; variant_title?: string;
  detail?: { delivered_quantity?: number; return_requested_quantity?: number; return_received_quantity?: number };
};
type Shipment = {
  provider_id: string; canceled_at?: unknown; delivered_at?: unknown; data?: unknown;
  items?: { line_item_id?: string; quantity: number }[];
};
type Order = {
  id: string; display_id: number; customer_id: string; status: string; email?: string;
  items: Line[]; fulfillments?: Shipment[];
};

export async function readOrder(scope: MedusaContainer, id: string, owner?: string, channels?: string[]) {
  const { data } = await scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order", filters: { id, ...(owner ? { customer_id: owner } : {}), ...(channels?.length ? { sales_channel_id: channels } : {}) },
    fields: ["id", "display_id", "customer_id", "email", "status", "items.id", "items.title", "items.product_title",
      "items.variant_title", "items.quantity", "items.detail.delivered_quantity", "items.detail.return_requested_quantity",
      "items.detail.return_received_quantity", "fulfillments.provider_id", "fulfillments.canceled_at", "fulfillments.delivered_at",
      "fulfillments.data", "fulfillments.items.line_item_id", "fulfillments.items.quantity"],
  });
  const order = data[0] as unknown as Order;
  if (!order || order.id !== id || !order.customer_id || (owner && order.customer_id !== owner)) missing();
  return order;
}

export function remaining(order: Order, rows: Case[]) {
  if (order.status === "canceled") return [];
  const delivered = new Map<string, number>();
  for (const f of order.fulfillments ?? []) {
    if (!f || f.canceled_at || (!f.delivered_at && deliveryStage(readTracking(f.data)?.status ?? "") !== "delivered")) continue;
    for (const item of f.items ?? []) {
      if (item?.line_item_id) delivered.set(item.line_item_id, (delivered.get(item.line_item_id) ?? 0) + Number(item.quantity));
    }
  }
  return order.items.flatMap(line => {
    const quantity = Math.min(Number(line.quantity), Math.max(Number(line.detail?.delivered_quantity || 0), delivered.get(line.id) ?? 0));
    const native = Number(line.detail?.return_requested_quantity || 0) + Number(line.detail?.return_received_quantity || 0);
    const reserved = rows.filter(r => r.status !== "declined").flatMap(r => r.payload.items)
      .reduce((n, item) => n + (item.id === line.id ? item.quantity : 0), 0);
    // Staff may also process independent native returns outside the account journal.
    const available = quantity - native - reserved;
    return Number.isSafeInteger(available) && available > 0 ? [{ id: line.id, quantity: available }] : [];
  });
}

export function fullCdekOrder(order: Order, items: Item[]) {
  const active = order.fulfillments?.filter(f => f && !f.canceled_at) ?? [];
  if (active.length !== 1 || order.items.length !== items.length ||
    !order.items.every(line => items.find(i => i.id === line.id)?.quantity === Number(line.quantity))) return;
  // Never create a full reverse shipment on the basis of order totals alone.
  const contents = active[0].items ?? [];
  if (!contents.length || contents.some(part => !part?.line_item_id || !items.some(i => i.id === part.line_item_id)) ||
      items.some(i => contents.reduce((sum, part) => sum + (part.line_item_id === i.id ? Number(part.quantity) : 0), 0) !== i.quantity)) return;
  const ref = carrierReference(active[0]);
  if (ref?.carrier === "cdek") return ref.id;
}

export function customerCase(row: Case) {
  const { items, method, message, number, amount } = row.payload;
  return { id: row.id, status: row.status, created_at: row.created_at, items, method, message, number, amount };
}
export function lineName(line: Line) {
  return buildReceiptName(line.product_title?.trim() || line.title, line.variant_title || undefined);
}

export async function createCase(scope: MedusaContainer, input: z.infer<typeof createSchema>, owner: string, channels?: string[]) {
  if (!owner) missing();
  return database(scope).transaction(async tx => {
    await tx.raw("select pg_advisory_xact_lock(hashtextextended(?, 0))", ["customer-return:" + input.order_id]);
    const order = await readOrder(scope, input.order_id, owner, channels);
    const rows = await tx<Case>(table).where({ order_id: order.id }).whereNull("deleted_at");
    const prior = rows.find(row => row.request_key === input.key);
    if (prior) {
      if (prior.customer_id !== owner || input.method !== prior.payload.method || prior.payload.items.length !== input.items.length ||
          input.items.some((i, index) => {
            const saved = prior.payload.items[index];
            return i.id !== saved.id || i.quantity !== saved.quantity || i.reason !== saved.reason;
          })) conflict("Этот запрос уже использован для другой заявки.");
      return { row: prior, fresh: false };
    }
    const available = new Map(remaining(order, rows).map(item => [item.id, item.quantity]));
    const items = input.items.map(item => {
      if ((available.get(item.id) ?? 0) < item.quantity) conflict("Эти позиции ещё не выданы или уже заявлены к возврату.");
      available.delete(item.id);
      const line = order.items.find(l => l.id === item.id)!;
      return { ...item, title: lineName(line) };
    });
    const row: Case = {
      id: "rma_" + randomUUID(), customer_id: owner, order_id: order.id, display_id: order.display_id,
      request_key: input.key, status: "requested",
      payload: { method: input.method, items, original: input.method === "cdek" ? fullCdekOrder(order, items) : undefined,
        history: [{ status: "requested", at: new Date().toISOString(), by: owner }] },
    };
    await tx<Case>(table).insert(row);
    return { row, fresh: true };
  });
}
