import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { missing, orderId, readOrder, database, table, remaining, createCase, customerCase, createSchema, type Case } from "../../../lib/return-case";
import { notifyReturn } from "../../../lib/return-operations";

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  const owner = req.auth_context?.actor_id;
  const id = orderId.safeParse(req.query.order_id);
  if (!owner || !id.success) missing();
  const order = await readOrder(req.scope, id.data, owner, req.publishable_key_context?.sales_channel_ids);
  const rows = await database(req.scope)<Case>(table).where({ order_id: order.id }).whereNull("deleted_at").orderBy("created_at", "desc");
  res.json({ available: remaining(order, rows), cases: rows.filter(row => row.customer_id === owner).map(customerCase) });
}

export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  const input = createSchema.safeParse(req.body);
  if (!input.success) { res.status(400).json({ message: "Проверьте товары и причины возврата." }); return; }
  const { row, fresh } = await createCase(req.scope, input.data, req.auth_context.actor_id, req.publishable_key_context?.sales_channel_ids);
  if (fresh) await notifyReturn(req.scope, row);
  res.status(fresh ? 201 : 200).json({ request: customerCase(row) });
}
