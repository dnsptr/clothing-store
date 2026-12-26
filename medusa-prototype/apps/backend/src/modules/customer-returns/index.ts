import { MedusaService, Module, model } from "@medusajs/framework/utils";

const ReturnCase = model.define({ name: "ReturnCase", tableName: "customer_return_case" }, {
  id: model.id({ prefix: "rma" }).primaryKey(),
  order_id: model.text(),
  customer_id: model.text(),
  request_key: model.text(),
  display_id: model.number(),
  status: model.text(),
  payload: model.json(),
  refund_id: model.text().nullable(),
}).indexes([
  { on: ["order_id", "request_key"], unique: true },
  { on: ["refund_id"], unique: true },
  { on: ["status", "created_at"] },
]);

class ReturnsService extends MedusaService({ ReturnCase }) {}
export default Module("customerReturns", { service: ReturnsService });
