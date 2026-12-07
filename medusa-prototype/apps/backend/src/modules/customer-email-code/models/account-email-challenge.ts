import { model } from "@medusajs/framework/utils";

export default model.define("account_email_challenge", {
  id: model.id().primaryKey(),
  nonce: model.text(),
  digest: model.text(),
  expires_at: model.dateTime(),
  resend_at: model.dateTime(),
  consumed_at: model.dateTime().nullable(),
  failures: model.number().default(0),
}).indexes([{ on: ["expires_at"] }]);
