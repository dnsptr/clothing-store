import { ContainerRegistrationKeys, generateJwtToken, Modules } from "@medusajs/framework/utils";
import type { MedusaContainer } from "@medusajs/framework/types";

// Each buyer needs a distinct, persisted identity to exercise order ownership
// checks after session validation. These fixtures never send registration mail.
export async function customerToken(container: MedusaContainer, customerId: string) {
  const { http } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
  const app_metadata = { customer_id: customerId };
  const identity = await container.resolve(Modules.AUTH).createAuthIdentities({ app_metadata });
  return generateJwtToken({
    actor_id: customerId, actor_type: "customer", auth_identity_id: identity.id, app_metadata,
  }, { secret: http.jwtSecret!, expiresIn: "5m" });
}
