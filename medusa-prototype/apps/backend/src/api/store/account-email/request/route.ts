import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { sendAccountEmailCode } from "../../../../modules/customer-email-code/mailer";
import { invalidateAccountEmailCode, reserveAccountEmailCode } from "../../../../modules/customer-email-code/state";
import { authenticateAccountBridge, RequestCode, respondLimited } from "../http";

export const AUTHENTICATE = false;

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const bridge = authenticateAccountBridge(req, res);
  if (!bridge) return;
  const input = RequestCode.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ message: "Invalid email" });
    return;
  }
  const db = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION);
  const { email } = input.data;
  const challenge = await reserveAccountEmailCode(db, bridge.secret, email, bridge.ip);
  if (challenge.kind === "limited") return respondLimited(res, challenge.retryAfter);

  if (!await sendAccountEmailCode(email, challenge.code)) {
    await invalidateAccountEmailCode(db, challenge.id, challenge.nonce);
    res.status(503).json({ message: "Email code delivery unavailable" });
    return;
  }
  res.status(200).json({ ok: true });
}
