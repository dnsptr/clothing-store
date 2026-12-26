import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { CDEK_FULFILLMENT_PROVIDER_ID } from "../../modules/cdek/shipping-options";
import { getPublicCdekClient } from "../../modules/cdek/public-api";
import { customerShipments } from "../customer-shipment";
import { needsRefresh, syncShipment } from "../carrier-tracking";
import { issueTrackingToken, readTrackingToken, trackingUrl } from "../order-tracking-link";
import { noticeFor } from "../shipment-email";

jest.mock("../../modules/cdek/public-api", () => ({ getPublicCdekClient: jest.fn() }));

const original = process.env;
beforeEach(() => {
  process.env = { ...original, CARRIER_EMAIL_ENABLED: "true", STOREFRONT_URL: "https://shop.example.test",
    ORDER_TRACKING_SECRET: "test-secret-0123456789-0123456789-0123456789" };
});
afterEach(() => { process.env = original; jest.restoreAllMocks(); });

function fixture(pickup = false) {
  const shipment = { provider_id: CDEK_FULFILLMENT_PROVIDER_ID, data: (pickup
    ? { delivery_mode: "pickup", pickup_store_id: "store_vodny" } : { cdek_uuid: "booking" }) as Record<string, unknown> };
  const createNotifications = jest.fn().mockResolvedValue({});
  const getOrder = jest.fn().mockResolvedValue({ status: "DELIVERED", cdek_number: "1234" });
  (getPublicCdekClient as jest.Mock).mockReturnValue({ getOrder });
  const services = {
    [Modules.FULFILLMENT]: { retrieveFulfillment: async () => shipment,
      updateFulfillment: async (_id: string, value: typeof shipment) => { shipment.data = value.data; } },
    [Modules.LOCKING]: { execute: (_key: string, run: () => unknown) => run() },
    [Modules.NOTIFICATION]: { createNotifications },
    query: { graph: async ({ entity }: { entity: string }) => ({ data: entity === "order_fulfillment"
      ? [{ fulfillment_id: "ful_1", order_id: "order_a" }] : [{ id: "order_a", display_id: 47, email: "customer@example.test" }] }) },
    logger: { warn: jest.fn() },
  };
  const scope = { resolve: (key: keyof typeof services) => services[key] } as unknown as MedusaContainer;
  return { scope, shipment, createNotifications, getOrder };
}

it("shows staff-confirmed delivery even when the last poll was in transit, without hiding exceptions", () => {
  const { shipment } = fixture();
  const delivered = { ...shipment, delivered_at: new Date() };
  expect(needsRefresh(delivered)).toBe(false);
  expect(customerShipments([delivered])[0]).toMatchObject({ stage: "delivered", status: "Вручено" });
  const tracking = { status: "IN_TRANSIT", checked_at: new Date().toISOString(), number: "1234" };
  delivered.data.carrier_tracking = tracking;
  expect(customerShipments([delivered])[0]).toMatchObject({ stage: "delivered", number: "1234" });
  expect(customerShipments([delivered])[0].checked_at).toBeUndefined();
  for (const [status, stage] of [["RETURN_RETURNED", "returned"], ["REMOVED", "cancelled"], ["PARTICULARLY_DELIVERED", "attention"]]) {
    delivered.data.carrier_tracking = { ...tracking, status };
    expect(customerShipments([delivered])[0].stage).toBe(stage);
  }
});

it("limits guest access to one order, expires it and rejects tampering or weak configuration", () => {
  const now = Date.now();
  jest.spyOn(Date, "now").mockReturnValue(now);
  const token = issueTrackingToken("order_a")!;
  expect(readTrackingToken(token)).toBe("order_a");
  expect(readTrackingToken(token + "A")).toBeNull();
  expect(trackingUrl("order_a")).toMatch(/^https:\/\/shop.example.test\/order#/);
  jest.spyOn(Date, "now").mockReturnValue(now + 30 * 86400_000);
  expect(readTrackingToken(token)).toBeNull();
  process.env.ORDER_TRACKING_SECRET = "weak";
  expect(issueTrackingToken("order_a")).toBeNull();
});

it("sends a single pickup notice on staff confirmation and never contacts CDEK", async () => {
  const { shipment, scope, createNotifications, getOrder } = fixture(true);
  expect(needsRefresh(shipment)).toBe(false);
  await syncShipment(scope, "ful_1", "pickup-ready");
  await syncShipment(scope, "ful_1", "pickup-ready");
  expect(getOrder).not.toHaveBeenCalled();
  expect(createNotifications).toHaveBeenCalledTimes(1);
  expect(createNotifications.mock.calls[0][0].content.text).toContain("Водный");
  expect(customerShipments([shipment])[0]).toMatchObject({ carrier: "pickup", stage: "ready" });
  expect(customerShipments([{ ...shipment, delivered_at: new Date() }])[0].stage).toBe("delivered");
});

it("persists a failed terminal notice, retries with the same key and stops polling after success", async () => {
  const { shipment, scope, createNotifications, getOrder } = fixture();
  createNotifications.mockRejectedValueOnce(new Error("offline"));
  await expect(syncShipment(scope, "ful_1", "refresh")).resolves.toMatchObject({ status: "DELIVERED" });
  expect(needsRefresh(shipment)).toBe(true);
  await syncShipment(scope, "ful_1", "scheduled");
  expect(needsRefresh(shipment)).toBe(false);
  expect(getOrder).toHaveBeenCalledTimes(1);
  expect(createNotifications.mock.calls.map(([n]) => n.idempotency_key)).toEqual(Array(2).fill("shipment:ful_1:delivered:email"));
});

it("does not claim dispatch on booking and distinguishes transit, ready, partial and completed", () => {
  expect(["CREATED", "DELIVERY_TRANSPORTATION", "DELIVERY_ARRIVED_PICKUP_POINT", "PARTICULARLY_DELIVERED",
    "DELIVERY_TRANSMITTED_TO_RECIPIENT"].map(noticeFor)).toEqual([undefined, "transit", "ready", "attention", "delivered"]);
});

it("does not send disabled notifications or backfill them on the same status", async () => {
  const { scope, createNotifications } = fixture();
  process.env.CARRIER_EMAIL_ENABLED = "false";
  await syncShipment(scope, "ful_1", "refresh");
  process.env.CARRIER_EMAIL_ENABLED = "true";
  await syncShipment(scope, "ful_1", "refresh");
  expect(createNotifications).not.toHaveBeenCalled();
});
