import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { database, table, type Case } from "../../../lib/return-case";

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  const query = database(req.scope)<Case>(table).whereNull("deleted_at");
  if (req.query.status === "active") query.whereNotIn("status", ["declined", "refunded"]);
  if (req.query.order) {
    if (!/^\d{1,9}$/.test(String(req.query.order))) { res.status(400).end(); return; }
    query.where("display_id", Number(req.query.order));
  }
  const offset = Number(req.query.offset ?? 0);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) { res.status(400).end(); return; }
  const rows = await query.orderBy("created_at", "desc").orderBy("id", "desc").offset(offset).limit(26);
  const tariff = Number(process.env.CDEK_CUSTOMER_RETURN_TARIFF);
  res.json({ cases: rows.slice(0, 25).map(({ request_key, customer_id, ...row }) => ({
    ...row, can_book: Boolean(row.payload.original && process.env.CDEK_ENABLED === "true" && Number.isSafeInteger(tariff) && tariff > 0),
  })), more: rows.length > 25 });
}
