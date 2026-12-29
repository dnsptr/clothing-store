import type { Knex } from "@medusajs/framework/mikro-orm/knex";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { revokeCustomerSessions } from "./session";

type Target = { provider: string; identity: string; customer: string };

export async function resetTarget(db: Knex, email: string, lock = false): Promise<Target | null> {
  const identities = db("provider_identity as p")
    .join("auth_identity as a", "a.id", "p.auth_identity_id")
    .select("p.id as provider", "a.id as identity", "p.entity_id", "a.app_metadata")
    .where("p.provider", "emailpass").whereNull("a.deleted_at")
    .whereRaw("lower(btrim(p.entity_id)) = ?", [email]).limit(2);
  const accounts = db("customer").select("id").whereNull("deleted_at").where("has_account", true)
    .whereRaw("lower(btrim(email)) = ?", [email]).limit(2);
  if (lock) {
    // The provider writes its password metadata on its own connection.
    // Pin the unique emailpass key but allow that non-key update.
    identities.forKeyShare("p");
    accounts.forShare();
  }
  const providers = await identities;
  const customers = await accounts;
  if (providers.length !== 1 || customers.length !== 1) return null;
  const { provider, identity, entity_id, app_metadata } = providers[0];
  const customer = customers[0].id;
  if (entity_id !== email || app_metadata?.customer_id !== customer ||
    Object.keys(app_metadata).some(key => key !== "customer_id" && key.endsWith("_id"))) return null;
  if (lock && !await db("auth_identity").where({ id: identity }).whereNull("deleted_at")
    .whereRaw("app_metadata = ?::jsonb", [JSON.stringify(app_metadata)]).forShare().first("id")) return null;
  return { provider, identity, customer };
}

export function resetKey(email: string, target: Target | null) {
  // A registration email can never be this key. Replacing the customer or
  // credential also invalidates a code issued before the replacement.
  return JSON.stringify(["reset", email, target?.provider, target?.identity, target?.customer]);
}

export async function changeVerifiedPassword(scope: MedusaContainer, email: string, password: string, key: string) {
  const db = scope.resolve(ContainerRegistrationKeys.PG_CONNECTION);
  return db.transaction(async tx => {
    await tx.raw("select pg_advisory_xact_lock(hashtextextended(?, 0))", [`account-email:${email}`]);
    const current = await resetTarget(tx, email, true);
    if (!current || resetKey(email, current) !== key) return false;
    const result = await scope.resolve(Modules.AUTH).updateProvider("emailpass", { entity_id: email, password });
    if (!result.success || result.authIdentity?.id !== current.identity) return false;
    await revokeCustomerSessions(tx, current.identity);
    return true;
  });
}
