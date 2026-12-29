import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { readTrackingToken } from "../../../lib/order-tracking-link";
import { customerShipments } from "../../../lib/customer-shipment";

export async function POST(req: MedusaRequest<{ token?: unknown }> & {
  publishable_key_context?: { sales_channel_ids?: string[] };
}, res: MedusaResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  const id = readTrackingToken(req.body?.token);
  if (!id) { res.status(404).end(); return; }
  const channels = req.publishable_key_context?.sales_channel_ids;
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY);
  const { data } = await query.graph({
    entity: "order", filters: { id, ...(channels?.length ? { sales_channel_id: channels } : {}) },
    fields: ["id", "display_id", "status", "fulfillments.provider_id", "fulfillments.data", "fulfillments.canceled_at", "fulfillments.delivered_at"],
  });
  const order = data[0];
  if (!order || order.id !== id) { res.status(404).end(); return; }
  res.json({ display_id: order.display_id, status: order.status, shipments: customerShipments(order.fulfillments) });
}
