import type { BigNumberInput } from "@medusajs/framework/types";
import { rublesToKopecks } from "../modules/tbank/lib/money";
import { TBANK_PAYMENT_PROVIDER_ID } from "../modules/tbank/provider-id";
import type { ReceiptQuery } from "../modules/tbank/lib/receipt-source";

type Order = {
  id: string;
  display_id: number;
  currency_code: string;
  status: string;
  canceled_at?: Date | null;
  total: BigNumberInput;
  shipping_total: BigNumberInput;
  items: { product_id: string; total: BigNumberInput; quantity: number }[];
  payment_collections: { payments: {
    provider_id: string;
    captures: { amount: BigNumberInput }[];
    refunds: { amount: BigNumberInput }[];
  }[] }[];
};

// This projection is for analytics only. Never infer a sale from a redirect, a
// cart subtotal, an authorization or the current contents of the browser cart.
export function purchaseSummary(order: Order) {
  if (!Number.isSafeInteger(order.display_id) || order.display_id <= 0 ||
      order.currency_code !== "rub" || order.canceled_at || order.status === "canceled" ||
      !order.items?.length || !order.payment_collections?.length) return null;
  try {
    const total = rublesToKopecks(order.total);
    const shipping = rublesToKopecks(order.shipping_total);
    const payments = order.payment_collections.flatMap(c => c.payments);
    if (!payments.length || payments.some(p => !Array.isArray(p.refunds) || p.refunds.length || !Array.isArray(p.captures))) return null;
    const paid = payments.filter(p => p.captures.length);
    if (total <= 0 || paid.length !== 1 || paid[0].provider_id !== TBANK_PAYMENT_PROVIDER_ID ||
        paid[0].captures.reduce((sum, c) => sum + rublesToKopecks(c.amount), 0) !== total) return null;

    let accounted = shipping;
    const products: { id: string; price: number; quantity: number }[] = [];
    for (const item of order.items) {
      const id = item.product_id;
      const quantity = Number(item.quantity);
      if (typeof id !== "string" || !/^prod_[\w-]{1,100}$/.test(id) || !Number.isSafeInteger(quantity) || quantity <= 0) return null;
      const amount = rublesToKopecks(item.total);
      accounted += amount;
      // Preserve the line discount to the last kopeck when it cannot be split evenly.
      const unit = Math.floor(amount / quantity);
      const extra = amount % quantity;
      if (extra) products.push({ id, price: (unit + 1) / 100, quantity: extra });
      products.push({ id, price: unit / 100, quantity: quantity - extra });
    }
    if (accounted !== total) return null;
    return { id: "mm-" + order.display_id, revenue: total / 100, products };
  } catch {
    return null;
  }
}

export async function readPurchase(query: ReceiptQuery, cartId: string, channels?: string[]) {
  const links = await query.graph<{ cart_id: string; order_id: string }>({
    entity: "order_cart", fields: ["cart_id", "order_id"], filters: { cart_id: cartId },
  });
  const link = links.data[0];
  if (links.data.length !== 1 || link?.cart_id !== cartId || !link.order_id) return null;
  const { data } = await query.graph<Order>({
    entity: "order",
    filters: { id: link.order_id, ...(channels?.length ? { sales_channel_id: channels } : {}) },
    fields: ["id", "display_id", "status", "currency_code", "canceled_at", "total", "shipping_total",
      "items.*", "items.tax_lines.*", "items.adjustments.*",
      "shipping_methods.*", "shipping_methods.tax_lines.*", "shipping_methods.adjustments.*",
      "payment_collections.payments.provider_id", "payment_collections.payments.captures.amount",
      "payment_collections.payments.refunds.amount"],
  });
  return data.length === 1 && data[0]?.id === link.order_id ? purchaseSummary(data[0]) : null;
}
