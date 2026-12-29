import { randomUUID } from "node:crypto";
import type { Knex } from "@medusajs/framework/mikro-orm/knex";
import type { AuthContext } from "@medusajs/framework/http";

// Medusa copies auth_identity.app_metadata into both JWTs and cookie sessions.
// No marker is needed until a customer first changes their credentials.
const version = "mm_session_version";

export async function revokeCustomerSessions(tx: Knex, identity: string) {
  const updated = await tx("auth_identity").where({ id: identity }).whereNull("deleted_at").update({
    app_metadata: tx.raw("app_metadata || ?::jsonb", [JSON.stringify({ [version]: randomUUID() })]),
    updated_at: tx.fn.now(),
  });
  if (updated !== 1) throw new Error("Could not revoke customer sessions");
}

export async function customerSessionsCurrent(db: Knex, contexts: AuthContext[]) {
  const ids = [...new Set(contexts.map(context => context.auth_identity_id))];
  if (ids.some(id => !id)) return false;
  const rows = await db("auth_identity").select("id", "app_metadata").whereIn("id", ids).whereNull("deleted_at");
  return contexts.every(context => {
    const identity = rows.find(row => row.id === context.auth_identity_id);
    return identity && (!context.actor_id || identity.app_metadata?.customer_id === context.actor_id)
      && identity.app_metadata?.[version] === context.app_metadata?.[version];
  });
}
