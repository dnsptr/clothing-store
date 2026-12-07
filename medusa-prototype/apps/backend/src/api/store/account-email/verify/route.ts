import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { registerVerifiedAccount } from "../../../../modules/customer-email-code/account";
import { consumeAccountEmailCode } from "../../../../modules/customer-email-code/state";
import { authenticateAccountBridge, respondLimited, VerifyCode } from "../http";

export const AUTHENTICATE = false;

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const bridge = authenticateAccountBridge(req, res);
  if (!bridge) return;
  const input = VerifyCode.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ message: "Invalid registration data" });
    return;
  }
  const db = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION);
  const { email, code, password, first_name, last_name } = input.data;
  const attempt = await consumeAccountEmailCode(db, bridge.secret, email, bridge.ip, code);
  if (attempt.kind === "limited") return respondLimited(res, attempt.retryAfter);
  if (attempt.kind === "valid") {
    const registration = await registerVerifiedAccount(req.scope, { email, password, first_name, last_name }, attempt.verifiedAt);
    if (registration.kind === "registered") {
      res.status(200).json({ token: registration.token });
    } else if (registration.kind === "conflict") {
      res.status(409).json({ message: "Email already registered" });
    } else {
      res.status(503).json({ message: "Email registration unavailable" });
    }
    return;
  }
  res.status(401).json({ message: "Invalid or expired code" });
}
