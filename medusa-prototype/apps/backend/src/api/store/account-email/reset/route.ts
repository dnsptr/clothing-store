import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { sendPasswordChanged, sendResetCode } from "../../../../modules/customer-email-code/mailer";
import { changeVerifiedPassword, resetKey, resetTarget } from "../../../../modules/customer-email-code/reset";
import { consumeAccountEmailCode, invalidateAccountEmailCode, reserveAccountEmailCode } from "../../../../modules/customer-email-code/state";
import { authenticateAccountBridge, ResetPassword, respondLimited } from "../http";

export const AUTHENTICATE = false;

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const bridge = authenticateAccountBridge(req, res);
  if (!bridge) return;
  const input = ResetPassword.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ message: "Invalid reset data" });
    return;
  }
  const db = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION);
  const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER);
  const { email } = input.data;
  const target = await resetTarget(db, email);
  const key = resetKey(email, target);
  if (!("code" in input.data)) {
    const challenge = await reserveAccountEmailCode(db, bridge.secret, key, bridge.ip);
    if (challenge.kind === "limited") return respondLimited(res, challenge.retryAfter);
    // Apply the same quotas and respond before SMTP for every address.
    res.status(200).json({ ok: true });
    if (target && !await sendResetCode(email, challenge.code)) {
      logger.warn("Password reset email not accepted by SMTP");
      await invalidateAccountEmailCode(db, challenge.id, challenge.nonce)
        .catch(() => logger.error("Failed to invalidate undelivered password reset code"));
    }
    return;
  }
  const attempt = await consumeAccountEmailCode(db, bridge.secret, key, bridge.ip, input.data.code);
  if (attempt.kind === "limited") return respondLimited(res, attempt.retryAfter);
  if (!target || attempt.kind !== "valid") {
    res.status(400).json({ message: "Invalid or expired reset code" });
    return;
  }
  if (!await changeVerifiedPassword(req.scope, email, input.data.password, key)) {
    res.status(503).json({ message: "Password change unavailable" });
    return;
  }
  res.status(200).json({ ok: true });
  if (!await sendPasswordChanged(email)) logger.warn("Password change notice not accepted by SMTP");
}
