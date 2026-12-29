import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { actions } from "../../../../lib/return-case";
import { notifyReturn, operate } from "../../../../lib/return-operations";

export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  const input = actions.safeParse(req.validatedBody);
  if (!input.success) { res.status(400).end(); return; }
  const row = await operate(req.scope, req.params.id, input.data, req.auth_context.actor_id);
  const notified = !["booking", "booked"].includes(row.status) ? await notifyReturn(req.scope, row) : null;
  res.json({ status: row.status, notified });
}
