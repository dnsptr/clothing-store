import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { issueTrackingToken } from "../../../lib/order-tracking-link";

// Only a valid original cart capability can be exchanged. Bank links are never accepted.
export async function POST(req: MedusaRequest<{ cart_id: string }> & {
  publishable_key_context?: { sales_channel_ids?: string[] };
}, res: MedusaResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY);
  const { data } = await query.graph({ entity: "order_cart", fields: ["cart_id", "order_id"], filters: { cart_id: req.body.cart_id } });
  const link = data.length === 1 && data[0].cart_id === req.body.cart_id ? data[0] : null;
  const token = link?.order_id && issueTrackingToken(link.order_id);
  if (!token) { res.status(404).end(); return; }
  // An unavailable display number should not block an already issued tracking link.
  const channels = req.publishable_key_context?.sales_channel_ids;
  const order = await query.graph({ entity: "order", fields: ["id", "display_id"],
    filters: { id: link.order_id, ...(channels?.length ? { sales_channel_id: channels } : {}) } })
    .catch(() => null);
  const row = order?.data[0];
  const number = row?.id === link.order_id ? row?.display_id : undefined;
  res.json({ token, ...(typeof number === "number" && Number.isSafeInteger(number) && number > 0 ? { display_id: number } : {}) });
}
