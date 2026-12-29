import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { customerShipments } from "../../../lib/customer-shipment";

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const customerId = req.auth_context?.actor_id;
  if (!customerId) throw new MedusaError(MedusaError.Types.UNAUTHORIZED, "Войдите в аккаунт.");
  const ids = typeof req.query.ids === "string" ? req.query.ids.split(",") : [];
  if (!ids.length || ids.length > 20 || ids.some(id => !/^order_[\w-]{1,100}$/.test(id))) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "Некорректный список заказов.");
  }
  const channels = req.publishable_key_context?.sales_channel_ids;
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY);
  const { data } = await query.graph({
    entity: "order",
    filters: { id: ids, customer_id: customerId, ...(channels?.length ? { sales_channel_id: channels } : {}) },
    fields: ["id", "customer_id", "fulfillments.provider_id", "fulfillments.data", "fulfillments.canceled_at", "fulfillments.delivered_at"],
  });
  // This route only reads saved events. Never expose carrier requests, documents or warehouse data.
  const shipments = data.flatMap(order => {
    if (order.customer_id !== customerId || !ids.includes(order.id)) return [];
    return customerShipments(order.fulfillments).map(shipment => ({ order_id: order.id, ...shipment }));
  });
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ shipments });
}
