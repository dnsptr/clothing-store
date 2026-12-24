import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { CDEK_FULFILLMENT_PROVIDER_ID, YANDEX_FULFILLMENT_PROVIDER_ID } from "../../modules/cdek/shipping-options";
import { getPublicCdekClient } from "../../modules/cdek/public-api";
import { carrierReference, needsRefresh, readTracking, syncShipment } from "../carrier-tracking";

jest.mock("../../modules/cdek/public-api", () => ({ getPublicCdekClient: jest.fn() }));

const tracking = { status: "IN_TRANSIT", event_at: Date.parse("2026-10-10T12:00:00Z"),
  number: "1000001", checked_at: "2026-10-10T12:00:00Z" };
const shipment = { provider_id: CDEK_FULFILLMENT_PROVIDER_ID,
  data: { cdek_uuid: "booking", handoff_origin: { id: "origin" }, carrier_tracking: tracking } };
function fixture() {
  const updateFulfillment = jest.fn();
  const service = { retrieveFulfillment: async () => shipment, updateFulfillment };
  const lock = { execute: (_key: string, run: () => unknown) => run() };
  const scope = { resolve: (key: string) => key === Modules.LOCKING ? lock : service } as unknown as MedusaContainer;
  const getOrder = jest.fn();
  (getPublicCdekClient as jest.Mock).mockReturnValue({ getOrder });
  return { scope, getOrder, updateFulfillment };
}

describe("carrier tracking", () => {
  it("skips inactive, terminal, mismatched and recently checked shipments", () => {
    expect(carrierReference({ ...shipment, provider_id: YANDEX_FULFILLMENT_PROVIDER_ID })).toBeNull();
    expect(carrierReference({ ...shipment, data: { cdek_uuid: "../other" } })).toBeNull();
    expect(needsRefresh({ ...shipment, canceled_at: new Date() })).toBe(false);
    expect(needsRefresh({ ...shipment, delivered_at: new Date() })).toBe(false);
    for (const change of [{ status: "DELIVERED" }, { status: "REMOVED" }, { checked_at: new Date().toISOString() }]) {
      expect(needsRefresh({ ...shipment, data: { ...shipment.data, carrier_tracking: { ...tracking, ...change } } })).toBe(false);
    }
    expect(needsRefresh({ ...shipment, data: { cdek_uuid: "booking" } })).toBe(true);
    expect(readTracking({ carrier_tracking: { ...tracking, url: "https://example.org/" } })).toBeNull();
  });

  it("keeps the most recent event, waybill number and origin when the provider sends stale history", async () => {
    const { scope, getOrder, updateFulfillment } = fixture();
    getOrder.mockResolvedValue({ status: "CREATED", status_at: "2026-10-01T10:00:00Z" });
    await syncShipment(scope, "ful_1", "refresh");
    expect(updateFulfillment).toHaveBeenCalledWith("ful_1", { data: {
      ...shipment.data, carrier_tracking: { ...tracking, checked_at: expect.any(String) },
    } });
  });

  it("never overwrites a previous snapshot or exposes provider errors on failure", async () => {
    const { scope, getOrder, updateFulfillment } = fixture();
    getOrder.mockRejectedValue(new Error("private upstream body"));
    await expect(syncShipment(scope, "ful_1", "refresh")).rejects.toThrow("Не удалось получить ответ перевозчика");
    expect(updateFulfillment).not.toHaveBeenCalled();
  });
});
