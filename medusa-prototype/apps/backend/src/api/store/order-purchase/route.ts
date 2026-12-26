import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { readPurchase } from "../../../lib/order-purchase";
import type { ReceiptQuery } from "../../../modules/tbank/lib/receipt-source";

// requireCheckoutAccess verifies the original cart credential before this read.
export async function POST(req: MedusaRequest<{ cart_id: string }> & {
  publishable_key_context?: { sales_channel_ids?: string[] };
}, res: MedusaResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  const purchase = await readPurchase(req.scope.resolve<ReceiptQuery>("query"), req.body.cart_id,
    req.publishable_key_context?.sales_channel_ids);
  if (!purchase) { res.status(404).end(); return; }
  res.json({ purchase });
}
