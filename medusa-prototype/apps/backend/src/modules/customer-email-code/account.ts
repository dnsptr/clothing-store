import { randomUUID } from "node:crypto";
import type { CustomerDTO, MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { createCustomerAccountWorkflow } from "@medusajs/medusa/core-flows";
import { generateJwtTokenForAuthIdentity } from "@medusajs/medusa/api/auth/utils/generate-jwt-token";

const EMAILPASS = "emailpass";

interface Registration {
  email: string;
  password: string;
  first_name: string;
  last_name: string;
}

type RegistrationResult =
  | { kind: "registered"; token: string }
  | { kind: "conflict" }
  | { kind: "unavailable" };

// Native workflows share the app's PG pool; queue here rather than allowing a
// burst to reserve every pool connection for locks while the workflows need one.
let accountProvisioning = Promise.resolve();

export function registerVerifiedAccount(scope: MedusaContainer, input: Registration, verifiedAt: Date) {
  const result = accountProvisioning.then(() => provisionAccountEmail(scope, input, verifiedAt));
  accountProvisioning = result.then(() => undefined, () => undefined);
  return result;
}

async function provisionAccountEmail(
  scope: MedusaContainer, { email, password, first_name, last_name }: Registration, verifiedAt: Date,
): Promise<RegistrationResult> {
  const db = scope.resolve(ContainerRegistrationKeys.PG_CONNECTION);
  const auth = scope.resolve(Modules.AUTH);
  const { http } = scope.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
  const { jwtSecret, jwtExpiresIn, jwtOptions } = http;
  if (!jwtSecret) throw new Error("Medusa JWT signing is not configured");

  return db.transaction(async (tx) => {
    // Native operations use their own transactions. Serialize signup for one
    // mailbox across workers, without holding challenge or rate-limit row locks.
    await tx.raw("select pg_advisory_xact_lock(hashtextextended(?, 0))", [`account-email:${email}`]);
    const customers = () => tx<{ id: string }>("customer")
      .select("id").whereNull("deleted_at").where("has_account", true)
      .whereRaw("lower(btrim(email)) = ?", [email]);
    const credentials = () => tx<{ id: string }>("provider_identity")
      .select("id").where("provider", EMAILPASS).whereRaw("lower(btrim(entity_id)) = ?", [email]);
    if (await customers().first() || await credentials().first()) return { kind: "conflict" };

    // Emailpass register may reuse an actorless identity if the password matches.
    // Hash with the native provider under an unguessable key, then claim the
    // address using its unique constraint, even if another actor registered it.
    const pending = `account-signup:${randomUUID()}`;
    const registration = await auth.register(EMAILPASS, { body: { email: pending, password } });
    const identity = registration.authIdentity;
    const provider = identity?.provider_identities?.find(({ provider, entity_id }) =>
      provider === EMAILPASS && entity_id === pending);
    if (!registration.success || !identity || !provider) return { kind: "unavailable" };

    let customer: CustomerDTO;
    try {
      await auth.updateProviderIdentities({ id: provider.id, entity_id: email });
      const { result } = await createCustomerAccountWorkflow(scope).run({
        input: {
          authIdentityId: identity.id,
          customerData: {
            email,
            first_name,
            last_name,
            metadata: { registration_consent: {
              accepted: true, accepted_at: verifiedAt.toISOString(),
              document: "/info/consent", policy: "/info/privacy", source: "storefront-account",
            } },
          },
        },
      });
      customer = result;
    } catch {
      // The workflow compensates its customer steps. Remove only our identity
      // if it still has no actor or other provider; the FK cascades its provider.
      const orphan = await tx("auth_identity").select("id").where({ id: identity.id }).whereNull("deleted_at")
        .whereRaw("coalesce(app_metadata, '{}'::jsonb) = '{}'::jsonb").forUpdate().first();
      if (orphan && !await tx("provider_identity").where({ auth_identity_id: identity.id })
        .whereNot({ id: provider.id }).first("id")) {
        await tx("auth_identity").where({ id: identity.id }).delete();
      }
      if (await customers().first() || await credentials().whereNot({ id: provider.id }).first()) {
        return { kind: "conflict" };
      }
      return { kind: "unavailable" };
    }

    // Do not issue a session if an external customer write raced creation.
    const current = await customers().limit(2);
    if (current.length !== 1 || current[0].id !== customer.id) return { kind: "conflict" };
    const linked = await auth.retrieveAuthIdentity(identity.id, { relations: ["provider_identities"] });
    if (linked.app_metadata?.customer_id !== customer.id || linked.app_metadata.user_id != null) {
      return { kind: "unavailable" };
    }
    const token = await generateJwtTokenForAuthIdentity({
      authIdentity: linked,
      actorType: "customer",
      authProvider: EMAILPASS,
      container: scope,
    }, { secret: jwtSecret, expiresIn: jwtExpiresIn, options: jwtOptions });
    return { kind: "registered", token };
  });
}
