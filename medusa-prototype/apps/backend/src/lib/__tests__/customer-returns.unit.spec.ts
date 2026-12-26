import { createSchema, customerCase, fullCdekOrder, remaining, type Case } from "../return-case";
import { matchesRefund, operate } from "../return-operations";
import { getPublicCdekClient } from "../../modules/cdek/public-api";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { CDEK_FULFILLMENT_PROVIDER_ID } from "../../modules/cdek/shipping-options";

jest.mock("../../modules/cdek/public-api", () => ({ getPublicCdekClient: jest.fn() }));
const line = { id: "line_1", title: "Рубашка", quantity: 3 };
const shipment = { provider_id: CDEK_FULFILLMENT_PROVIDER_ID, delivered_at: new Date(),
  data: { cdek_uuid: "original" }, items: [{ line_item_id: line.id, quantity: 3 }] };
const order = { id: "order_1", customer_id: "cus_1", display_id: 1, status: "pending", items: [line], fulfillments: [shipment] };
const item = { ...line, quantity: 1, reason: "size" as const };
const row: Case = { id: "rma_1", order_id: order.id, display_id: 1, customer_id: order.customer_id, status: "requested",
  request_key: "bbab462f-f6eb-494e-8ec2-67808dc6eab7", payload: { method: "cdek", items: [item], history: [], original: "original" } };

describe("customer returns", () => {
  it("counts delivered units once and respects both native and account reservations", () => {
    const withDetail = { ...order, items: [{ ...line, detail: { delivered_quantity: 3, return_requested_quantity: 1 } }] };
    expect(remaining(withDetail, [row])).toEqual([{ id: line.id, quantity: 1 }]);
    expect(remaining(withDetail, [{ ...row, status: "declined" }])).toEqual([{ id: line.id, quantity: 2 }]);
    expect(remaining({ ...order, status: "canceled" }, [])).toEqual([]);
    expect(remaining({ ...order, fulfillments: [{ ...shipment, canceled_at: new Date() }] }, [])).toEqual([]);
  });

  it("only automates a single complete CDEK return", () => {
    const all = [{ ...item, quantity: 3 }];
    expect(fullCdekOrder(order, all)).toBe("original");
    expect(fullCdekOrder(order, [item])).toBeUndefined();
    expect(fullCdekOrder({ ...order, fulfillments: [shipment, shipment] }, all)).toBeUndefined();
    expect(fullCdekOrder({ ...order, fulfillments: [{ ...shipment, items: [] }] }, all)).toBeUndefined();
    expect(fullCdekOrder({ ...order, fulfillments: [{ ...shipment, provider_id: "manual" }] }, all)).toBeUndefined();
  });

  it.each([true, false])("guards outbound requests before I/O, including a lost reply (%s)", async lost => {
    let current: Case = { ...row, status: "approved", payload: { ...row.payload, items: [{ ...item, quantity: 3 }] } };
    const db = () => ({
      where() { return this; }, whereNull() { return this; }, first: () => current,
      update(changes: Partial<Case>) { current = { ...current, ...changes }; return { returning: () => [current] }; },
    });
    const scope = { resolve: (key: string) => key === ContainerRegistrationKeys.PG_CONNECTION
      ? db : { graph: () => ({ data: [order] }) } } as unknown as Parameters<typeof operate>[0];
    const registerCustomerReturn = jest.fn(async () => {
      expect(current.status).toBe("booking");
      if (lost) throw new Error("timeout");
      return "reverse";
    });
    const client = { getOrder: jest.fn(async (id: string) => id === "original"
      ? { status: "DELIVERED" } : { status: "CREATED", cdek_number: "123456789" }), registerCustomerReturn };
    (getPublicCdekClient as jest.Mock).mockReturnValue(client);
    const previous = process.env.CDEK_CUSTOMER_RETURN_TARIFF;
    process.env.CDEK_CUSTOMER_RETURN_TARIFF = "42";
    try {
      const book = () => operate(scope, row.id, { action: "book" }, "staff");
      if (lost) {
        await expect(book()).rejects.toThrow();
        expect(current.status).toBe("booking");
        await expect(operate(scope, row.id, { action: "waybill", number: "123456789" }, "staff")).rejects.toThrow();
      } else {
        await expect(book()).resolves.toMatchObject({ status: "booked" });
        await expect(operate(scope, row.id, { action: "refresh" }, "staff")).resolves.toMatchObject({
          status: "waybill", payload: { number: "123456789" },
        });
      }
      await expect(book()).rejects.toThrow();
      expect(registerCustomerReturn).toHaveBeenCalledTimes(1);
    } finally {
      if (previous === undefined) delete process.env.CDEK_CUSTOMER_RETURN_TARIFF;
      else process.env.CDEK_CUSTOMER_RETURN_TARIFF = previous;
    }
  });

  it("accepts no customer-supplied accounting or staff fields and keeps internal details private", () => {
    const input = { order_id: order.id, key: row.request_key, method: "store", items: [{ id: line.id, quantity: 1, reason: item.reason }] };
    expect(createSchema.safeParse(input).success).toBe(true);
    expect(createSchema.safeParse({ ...input, status: "received" }).success).toBe(false);
    expect(createSchema.safeParse({ ...input, items: [{ ...input.items[0], quantity: -1 }] }).success).toBe(false);
    expect(createSchema.safeParse({ ...input, items: [item] }).success).toBe(false);
    expect(JSON.parse(JSON.stringify(customerCase(row)))).toEqual({ id: row.id, status: row.status, items: [item], method: "cdek" });
  });

  it("requires a matching bank, native and fiscal result for the correct order and quantity", () => {
    const op = { id: "tbref_1", payment_id: "pay_1", kind: "refund", state: "succeeded", fiscal_state: "succeeded",
      native_refund_id: "ref_1", selections: [{ line_index: 0, quantity: 1 }] } as unknown as Parameters<typeof matchesRefund>[2];
    const preview = { order_id: order.id, payment_id: op.payment_id, operations: [op],
      lines: [{ line_index: 0, name: item.title }] } as unknown as Parameters<typeof matchesRefund>[1];
    expect(matchesRefund(row, preview, op)).toBe(true);
    expect(matchesRefund(row, { ...preview, order_id: "order_2" }, op)).toBe(false);
    expect(matchesRefund(row, preview, { ...op, fiscal_state: "pending" })).toBe(false);
    expect(matchesRefund(row, preview, { ...op, selections: [{ line_index: 0, quantity: 2 }] })).toBe(false);
  });
});
