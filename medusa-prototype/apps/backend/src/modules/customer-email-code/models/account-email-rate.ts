import { model } from "@medusajs/framework/utils";

export default model.define("account_email_rate", {
  id: model.id().primaryKey(),
  expires_at: model.dateTime(),
  count: model.number(),
}).indexes([{ on: ["expires_at"] }]);
