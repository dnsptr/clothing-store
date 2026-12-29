import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { sendAccountNotice, sendChangeCode } from "../../../../modules/customer-email-code/mailer";
import { resetTarget } from "../../../../modules/customer-email-code/reset";
import { consumeAccountEmailCode, invalidateAccountEmailCode, reserveAccountEmailCode } from "../../../../modules/customer-email-code/state";
import { authenticateAccountBridge, ChangeEmail, respondLimited } from "../http";
import { revokeCustomerSessions } from "../../../../modules/customer-email-code/session";

export const AUTHENTICATE = false;

// Only the authenticated storefront bridge supplies the current customer and mailbox.
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const bridge = authenticateAccountBridge(req, res);
  if (!bridge) return;
  const input = ChangeEmail.safeParse(req.body);
  if (!input.success || input.data.email === input.data.current) {
    res.status(400).json({ message: "Invalid address" });
    return;
  }
  const db = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION);
  const { current, customer_id, email } = input.data;
  const target = await resetTarget(db, current);
  if (!target || target.customer !== customer_id) {
    res.status(409).json({ message: "Account unavailable" });
    return;
  }
  const key = JSON.stringify(["change", current, email, customer_id, target.identity, target.provider]);
  if (!("code" in input.data)) {
    const challenge = await reserveAccountEmailCode(db, bridge.secret, key, bridge.ip);
    if (challenge.kind === "limited") return respondLimited(res, challenge.retryAfter);
    if (!await sendChangeCode(email, challenge.code)) {
      await invalidateAccountEmailCode(db, challenge.id, challenge.nonce);
      res.status(503).json({ message: "Email unavailable" });
      return;
    }
    res.json({ ok: true });
    return;
  }

  const attempt = await consumeAccountEmailCode(db, bridge.secret, key, bridge.ip, input.data.code);
  if (attempt.kind === "limited") return respondLimited(res, attempt.retryAfter);
  if (attempt.kind !== "valid") {
    res.status(400).json({ message: "Invalid code" });
    return;
  }

  const { password } = input.data;
  const auth = req.scope.resolve(Modules.AUTH);
  const result = await db.transaction(async tx => {
    // Match signup/reset locking order across both addresses. Never merge accounts.
    for (const address of [current, email].sort()) {
      await tx.raw("select pg_advisory_xact_lock(hashtextextended(?, 0))", [`account-email:${address}`]);
    }
    const credential = await tx("provider_identity").where({ id: target.provider, entity_id: current,
      auth_identity_id: target.identity, provider: "emailpass" }).forUpdate().first("id");
    const linked = await resetTarget(tx, current, true);
    if (!credential || linked?.customer !== customer_id || linked.identity !== target.identity) return "conflict";
    const verified = await auth.authenticate("emailpass", { body: { email: current, password } });
    if (!verified.success || verified.authIdentity?.id !== target.identity) return "password";
    if (await tx("provider_identity").where({ provider: "emailpass" }).whereRaw("lower(btrim(entity_id)) = ?", [email]).first("id")
      || await tx("customer").whereNull("deleted_at").where({ has_account: true }).whereRaw("lower(btrim(email)) = ?", [email]).first("id")) return "conflict";
    // One transaction keeps login and profile consistent even on a unique-key race.
    await tx("customer").where({ id: customer_id }).update({ email, updated_at: tx.fn.now() });
    await tx("provider_identity").where({ id: target.provider }).update({ entity_id: email, updated_at: tx.fn.now() });
    await revokeCustomerSessions(tx, target.identity);
    return "changed";
  }).catch(error => {
    if (error?.code === "23505") return "conflict";
    throw error;
  });
  if (result !== "changed") {
    res.status(result === "password" ? 422 : 409).json({ message: "Email change rejected" });
    return;
  }
  res.json({ ok: true });
  const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER);
  if (!await sendAccountNotice(current, "Адрес почты изменён",
    "Теперь для входа используется другой email. Если вы не меняли адрес, свяжитесь с магазином.")) {
    logger.warn("Email change notice not accepted by SMTP");
  }
}
