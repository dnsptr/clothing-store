import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { IInventoryService } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { inspectCheckoutStock } from "../../../../../modules/checkout-holds/allocation";
import { CHECKOUT_HOLD_MODULE } from "../../../../../modules/checkout-holds/contracts";
import type CheckoutHoldModuleService from "../../../../../modules/checkout-holds/service";
import type { ReceiptQuery } from "../../../../../modules/tbank/lib/receipt-source";

// The /store/carts/* middleware checks the cart's access token first.
export async function GET(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  res.setHeader("Cache-Control", "no-store");
  const state = await inspectCheckoutStock({
    query: req.scope.resolve<ReceiptQuery>(ContainerRegistrationKeys.QUERY),
    inventory: req.scope.resolve<IInventoryService>(Modules.INVENTORY),
    ledger: req.scope.resolve<CheckoutHoldModuleService>(CHECKOUT_HOLD_MODULE),
  }, req.params.id);
  res.json({ state });
}
