import { checkoutBox, packUnits, savedBox, type Dimensions, type PackingBox } from "../carrier-packing";
import { YandexDeliveryApiError, YandexDeliveryClient } from "../../modules/yandex-delivery/lib/yandex-client";

const box: PackingBox = { inner: [30, 25, 20], outer: [32, 27, 22], tareGrams: 100, maxGrossGrams: 1500 };
const unit = { length: 25, width: 30, height: 10, weight: 700 };
const pack = (...units: Dimensions[]) => packUnits(units, item => item, box);

describe("warehouse packing", () => {
  const previous = process.env.CARRIER_PACKING_BOX;
  afterEach(() => {
    if (previous === undefined) delete process.env.CARRIER_PACKING_BOX;
    else process.env.CARRIER_PACKING_BOX = previous;
  });

  it("uses a measured box exactly at the limits and keeps the remaining single item in its original packaging", () => {
    expect(pack(unit, unit, unit)).toEqual([
      { dimensions: { weight: 1500, length: 32, width: 27, height: 22 }, units: [unit, unit] },
      { dimensions: unit, units: [unit] },
    ]);
  });

  it.each([{ weight: 701 }, { height: 11 }, { length: 26 }, { width: 31 }])("splits on overflow %j", change => {
    const other = { ...unit, ...change };
    expect(pack(unit, other).map(p => p.dimensions)).toEqual([unit, other]);
  });

  it("cannot put a second item in an oversized single shipment", () => {
    const coat = { ...unit, length: 46 };
    expect(pack(coat, unit, unit, coat).map(p => p.units)).toEqual([[coat], [unit, unit], [coat]]);
  });

  it("only consolidates explicitly configured checkouts and preserves the paid box", () => {
    process.env.CARRIER_PACKING_BOX = "";
    expect(checkoutBox()).toBeUndefined();
    process.env.CARRIER_PACKING_BOX = JSON.stringify(box);
    expect(checkoutBox()).toEqual(box);
    expect(savedBox({})).toBeUndefined();
    process.env.CARRIER_PACKING_BOX = "";
    expect(savedBox({ packing_box_v1: box })).toEqual(box);
    expect(() => savedBox({ packing_box_v1: null })).toThrow();
    expect(packUnits([unit, unit], item => item)).toHaveLength(2);
  });

  it.each(["broken", "null", ...[
    { inner: [35, 25, 20] }, { outer: [105, 27, 22] }, { tareGrams: -1 },
    { tareGrams: 1500 }, { maxGrossGrams: 30001 }, { extra: true },
  ].map(change => JSON.stringify({ ...box, ...change }))])("rejects invalid carton %s", value => {
    process.env.CARRIER_PACKING_BOX = value;
    expect(() => checkoutBox()).toThrow("Invalid CARRIER_PACKING_BOX");
  });

  it("counts outer packaging towards the Yandex gross order limit before quoting", async () => {
    const client = new YandexDeliveryClient({ apiBaseUrl: "https://example.test", token: "fixture", pvzPriceRub: 350 });
    const places = Array.from({ length: 14 }, (_, i) => ({
      groupId: "a".repeat(64), unitIndex: i + 1, weightGrossGrams: 14200, dxCm: 20, dyCm: 15, dzCm: 10,
    }));
    await expect(client.calculatePricing({ sourceStationId: "from", destinationStationId: "to", assessedPriceRub: 1000,
      places, box: { ...box, maxGrossGrams: 30000, tareGrams: 200 } })).rejects.toThrow(YandexDeliveryApiError);
  });
});
