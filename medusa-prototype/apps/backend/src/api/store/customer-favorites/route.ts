import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";

const table = "customer_favorites";
const ids = z.array(z.string().regex(/^[A-Za-z0-9_-]{1,100}$/)).max(200);
const patch = z.object({
  owner: z.string().min(1).max(128),
  add: ids.max(30),
  remove: ids.max(30),
}).strict();

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  const owner = req.auth_context?.actor_id;
  if (!owner) { res.status(401).end(); return; }
  const db = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION);
  const row = await db(table).where({ id: owner }).whereNull("deleted_at").first("products");
  res.json({ owner, products: ids.parse(row?.products ?? []) });
}

export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  const owner = req.auth_context?.actor_id;
  if (!owner) { res.status(401).end(); return; }
  const body = patch.safeParse(req.body);
  if (!body.success) { res.status(400).end(); return; }
  // Reject a queued write after account switching. Only the authenticated
  // principal selects the database row.
  if (body.data.owner !== owner) { res.status(409).end(); return; }
  const db = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION);
  const products = await db.transaction(async trx => {
    await trx(table).insert({ id: owner, products: "[]" }).onConflict("id").ignore();
    const row = await trx(table).where({ id: owner }).whereNull("deleted_at").forUpdate().first("products");
    if (!row) return null;
    const updated = new Set(ids.parse(row.products));
    for (const id of body.data.remove) updated.delete(id);
    for (const id of body.data.add) updated.add(id);
    if (updated.size > 200) return null;
    await trx(table).where({ id: owner }).update({ products: JSON.stringify([...updated]), updated_at: trx.fn.now() });
    return [...updated];
  });
  if (!products) { res.status(409).end(); return; }
  res.json({ owner, products });
}
