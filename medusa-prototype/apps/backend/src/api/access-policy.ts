import { authenticate } from "@medusajs/framework/http";
import type { AuthenticatedMedusaRequest, MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { limitPasswordLogin } from "../modules/customer-email-code/state";

export async function throttleLogin(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  const email = (req.body as { email?: unknown } | undefined)?.email;
  if (typeof email !== "string" || !email.trim()) return next();
  const secret = req.scope.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig.http.jwtSecret;
  if (!secret) {
    res.status(503).json({ message: "Login unavailable" });
    return;
  }
  const retry = await limitPasswordLogin(req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION),
    String(secret), email.trim().toLowerCase());
  if (!retry) return next();
  res.setHeader("Retry-After", String(retry));
  res.setHeader("Cache-Control", "no-store");
  res.status(429).json({ message: "Too many attempts. Try again later." });
}

const staff = authenticate("user", ["session", "bearer"], { requireMfa: true });

export function requireStaffMfa(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  if (process.env.STAFF_REQUIRE_MFA !== "true") return next();
  // Native requireMfa checks the challenge only for identities already enrolled.
  // This opt-in policy also denies administrative access to unenrolled users.
  return staff(req, res, (error?: unknown) => {
    if (error) return next(error);
    const actor = (req as AuthenticatedMedusaRequest).auth_context;
    if (actor?.actor_type !== "user" || !actor.mfa_enabled || !actor.mfa_challenge_completed_at) {
      res.status(403).json({ message: "Staff MFA required" });
      return;
    }
    next();
  });
}
