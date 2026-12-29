import { getAuthContextFromJwtToken } from "@medusajs/framework/http";
import type { AuthContext, MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { customerSessionsCurrent } from "../../../modules/customer-email-code/session";

// Native routes differ in whether they accept a bearer token, a session or
// both. Check each customer credential without overriding route authentication.
export async function rejectRevokedCustomerSession(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  const contexts: AuthContext[] = [];
  const session = req.session?.auth_context;
  if (session?.actor_type === "customer") contexts.push(session);
  if (req.headers.authorization) {
    const { http } = req.scope.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
    const bearer = getAuthContextFromJwtToken(req.headers.authorization, http.jwtSecret!, ["bearer"],
      ["customer"], http.jwtPublicKey, http.jwtVerifyOptions ?? http.jwtOptions);
    if (bearer) contexts.push(bearer);
  }
  if (!contexts.length) return next();
  res.setHeader("Cache-Control", "no-store");
  if (!await customerSessionsCurrent(req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION), contexts)) {
    res.status(401).json({ message: "Please sign in again" });
    return;
  }
  next();
}
