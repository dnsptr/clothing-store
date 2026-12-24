import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { issueTrackingToken } from "../../../lib/order-tracking-link";

// Only a valid original cart capability can be exchanged. Bank links are never accepted.
export async function POST(req: MedusaRequest<{ cart_id: string }>, res: MedusaResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY);
  const { data } = await query.graph({ entity: "order_cart", fields: ["cart_id", "order_id"], filters: { cart_id: req.body.cart_id } });
  const link = data.length === 1 && data[0].cart_id === req.body.cart_id ? data[0] : null;
  const token = link?.order_id && issueTrackingToken(link.order_id);
  if (!token) { res.status(404).end(); return; }
  res.json({ token });
}
