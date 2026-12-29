import { purchaseSummary, readPurchase } from "../order-purchase";
import { TBANK_PAYMENT_PROVIDER_ID } from "../../modules/tbank/provider-id";

const payment = { provider_id: TBANK_PAYMENT_PROVIDER_ID, captures: [{ amount: 1250.01 }], refunds: [] };
const order = {
  id: "order_fixture", display_id: 971, currency_code: "rub", status: "pending", email: "private@example.test",
  total: 1250.01, shipping_total: 350,
  items: [{ product_id: "prod_shirt", total: 900.01, quantity: 3, metadata: { private: true } }],
  payment_collections: [{ payments: [payment] }],
};

it("uses paid totals, splits the line discount precisely and only exposes catalog references", () => {
  expect(purchaseSummary(order)).toEqual({
    id: "mm-971", revenue: 1250.01,
    products: [{ id: "prod_shirt", price: 300.01, quantity: 1 }, { id: "prod_shirt", price: 300, quantity: 2 }],
  });
});

it("suppresses incomplete, mismatched, canceled and refunded orders", () => {
  for (const candidate of [
    { ...order, status: "canceled" }, { ...order, canceled_at: new Date() },
    { ...order, currency_code: "usd" }, { ...order, shipping_total: 349 }, { ...order, items: [] },
    { ...order, items: [{ ...order.items[0], quantity: 0 }] },
    { ...order, payment_collections: [] }, { ...order, payment_collections: [{ payments: [payment, payment] }] },
    ...[{ ...payment, captures: [] }, { ...payment, provider_id: "other" },
      { ...payment, captures: [{ amount: 1250 }] }, { ...payment, refunds: [{ amount: 1 }] },
    ].map(p => ({ ...order, payment_collections: [{ payments: [p] }] })),
  ]) expect(purchaseSummary(candidate)).toBeNull();
});

it("requires a single matching cart and constrains the order to the storefront channel", async () => {
  const link = { order_id: order.id, cart_id: "cart_a" };
  const graph = jest.fn().mockResolvedValueOnce({ data: [link, link] })
    .mockResolvedValueOnce({ data: [link] }).mockResolvedValueOnce({ data: [link] })
    .mockResolvedValueOnce({ data: [{ ...order, id: "order_other" }] });
  await expect(readPurchase({ graph }, "cart_a")).resolves.toBeNull();
  await expect(readPurchase({ graph }, "cart_b")).resolves.toBeNull();
  await expect(readPurchase({ graph }, "cart_a", ["sc_main"])).resolves.toBeNull();
  expect(graph).toHaveBeenLastCalledWith(expect.objectContaining({ filters: { id: order.id, sales_channel_id: ["sc_main"] } }));
});
