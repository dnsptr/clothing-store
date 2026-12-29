import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import paid, { config } from "../../subscribers/order-placed";
import { readTrackingToken } from "../order-tracking-link";
import { sendShipmentEmail } from "../shipment-email";
import { notifyReturn } from "../return-operations";
import type { Case } from "../return-case";

const buyer = "buyer@example.test";
const staff = "staff@example.test";
const order = { id: "order_test", display_id: 42, customer_id: "cus_one", email: buyer, status: "pending",
  currency_code: "rub", items: [], total: 1350 };
const env = process.env;
beforeEach(() => {
  process.env = { ...env, ORDER_NOTIFICATION_EMAIL: staff, TELEGRAM_CHAT_ID: "",
    STOREFRONT_URL: "https://shop.example.test", ORDER_TRACKING_SECRET: "isolated-customer-mail-unit-test-secret",
    SMTP_HOST: "smtp.example.test", SMTP_USER: "fixture", SMTP_PASSWORD: "fixture", SMTP_FROM: staff };
});
afterEach(() => { process.env = env; });

function fixture() {
  const createNotifications = jest.fn().mockResolvedValue({});
  const modules = {
    [Modules.ORDER]: { retrieveOrder: async () => order },
    [Modules.NOTIFICATION]: { createNotifications },
    [ContainerRegistrationKeys.LOGGER]: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
    [ContainerRegistrationKeys.QUERY]: { graph: async ({ entity }: { entity: string }) => ({
      data: entity === "order_fulfillment" ? [{ fulfillment_id: "ful_1", order_id: order.id }] : [order],
    }) },
  };
  const scope = { resolve: (key: keyof typeof modules) => modules[key] } as unknown as MedusaContainer;
  return { scope, createNotifications, messages: () => createNotifications.mock.calls.map(([message]) => message) };
}

function checkLink(text: string) {
  const token = /https:\/\/shop\.example\.test\/order#([\w.-]+)/.exec(text)?.[1];
  expect(readTrackingToken(token)).toBe(order.id);
}

it("sends a paid order email with a guest link only to its buyer and preserves retry keys", async () => {
  const { scope, messages, createNotifications } = fixture();
  expect(config.event).toBe("tbank.order.paid");
  const send = () => paid({ container: scope, event: { data: { id: order.id } } } as Parameters<typeof paid>[0]);
  createNotifications.mockRejectedValueOnce(new Error("staff unavailable"));
  await expect(send()).rejects.toThrow("staff unavailable");
  await send();
  const [office, customer, retryOffice, retryCustomer] = messages();
  expect(office.to).toBe(staff);
  expect(office.content.text).not.toContain("/order#");
  expect(customer).toMatchObject({ to: buyer, channel: "email", idempotency_key: "order-placed:order_test:email" });
  checkLink(customer.content.text);
  expect(customer.content.html).toContain("/order#");
  expect(retryCustomer.idempotency_key).toBe(customer.idempotency_key);
  expect(retryOffice.idempotency_key).toBe(office.idempotency_key);
});

it("separates tracking and pickup notices from staff-only delivery problems", async () => {
  const { scope, messages } = fixture();
  const tracking = { status: "IN_TRANSIT", number: "123456789", checked_at: new Date().toISOString() };
  await sendShipmentEmail(scope, "ful_1", "cdek", "transit", tracking);
  await sendShipmentEmail(scope, "ful_1", "pickup", "ready", undefined, {
    name: "Магазин", address: "Первый этаж", workHours: "10–20",
  });
  await sendShipmentEmail(scope, "ful_1", "yandex", "attention", tracking);
  const [transit, pickup, attention] = messages();
  expect(transit).toMatchObject({ to: buyer, idempotency_key: "shipment:ful_1:transit:email" });
  expect(transit.content.text).toContain(tracking.number);
  checkLink(transit.content.text);
  expect(transit.content.html).toContain("Отследить заказ");
  expect(transit.content.html).toContain(tracking.number);
  expect(attention.content.html).toBeUndefined();
  expect(pickup.to).toBe(buyer);
  expect(pickup.content.text).toContain("Первый этаж");
  expect(pickup.content.html).toContain("Первый этаж");
  expect(attention.to).toBe(staff);
  expect(attention.content.text).not.toContain("/order#");
});

it("distinguishes a return request, received goods and a confirmed refund, leaving failures pending", async () => {
  const { scope, messages, createNotifications } = fixture();
  const row: Case = { id: "ret_1", customer_id: order.customer_id, order_id: order.id, display_id: 42,
    request_key: "req", status: "requested", payload: { method: "store", items: [], history: [] } };
  expect(await notifyReturn(scope, row)).toBe(true);
  expect(await notifyReturn(scope, { ...row, status: "received" })).toBe(true);
  expect(await notifyReturn(scope, { ...row, status: "refunded", payload: { ...row.payload, amount: 12345 } })).toBe(true);
  const [requested, office, received, refunded] = messages();
  expect(requested).toMatchObject({ to: buyer, idempotency_key: "ret_1:requested:buyer" });
  expect(office).toMatchObject({ to: staff, idempotency_key: "ret_1:requested:staff" });
  expect(received.content.text).not.toContain("подтверждён банком");
  expect(refunded.content.text).toContain("подтверждён банком");
  expect(refunded.content.text).toContain("123.45 ₽");
  expect(refunded.content.html).toContain("123.45 ₽");
  expect(refunded.content.html).toContain("/account#orders");
  expect(office.content.html).toBeUndefined();
  createNotifications.mockRejectedValueOnce(new Error("offline"));
  expect(await notifyReturn(scope, { ...row, status: "approved" })).toBe(false);
  delete process.env.SMTP_HOST;
  expect(await notifyReturn(scope, row)).toBe(false);
  expect(messages()).toHaveLength(5);
});
