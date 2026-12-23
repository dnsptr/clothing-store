import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { parseTbankEnvironment } from "../../../modules/tbank/config";
import { openPaymentReturn } from "../../../modules/tbank/lib/payment-return";
import { TBANK_NOTIFICATION_MODULE } from "../../../modules/tbank-notifications/module-id";
import {
  readPaymentStatus, type PaymentAttemptReader, type PaymentStatusQuery,
} from "../../../modules/tbank/services/payment-status";

// POST keeps this read-only credential out of Store API request URLs.
export async function POST(req: MedusaRequest<{ token?: unknown }>, res: MedusaResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  const config = parseTbankEnvironment(process.env);
  const scope = config.enabled && openPaymentReturn(config.options, req.body?.token);
  if (!scope) {
    res.status(404).end();
    return;
  }
  const result = await readPaymentStatus({
    query: req.scope.resolve<PaymentStatusQuery>("query"),
    attempts: req.scope.resolve<PaymentAttemptReader>(TBANK_NOTIFICATION_MODULE),
  }, scope.cartId, scope.sessionId);
  if (result.kind === "not_found") {
    res.status(404).end();
    return;
  }
  res.json(result.value);
}
