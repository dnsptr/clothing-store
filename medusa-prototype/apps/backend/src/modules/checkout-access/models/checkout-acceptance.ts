import { model } from "@medusajs/framework/utils";

export default model.define("checkout_acceptance", {
  id: model.id({ prefix: "accept" }).primaryKey(),
  cart_id: model.text(),
  collection_id: model.text(),
  publication_id: model.text(),
  total_kopecks: model.number(),
  offer_accepted: model.boolean(),
  privacy_acknowledged: model.boolean(),
}).indexes([{ on: ["cart_id", "collection_id", "publication_id", "total_kopecks"], unique: true }]);
