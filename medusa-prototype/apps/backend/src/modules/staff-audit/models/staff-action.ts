import { model } from "@medusajs/framework/utils"

export default model.define("staff_action", {
  id: model.id({ prefix: "staffact" }).primaryKey(),
  actor_id: model.text(),
  action: model.text(),
  target_id: model.text().nullable(),
}).indexes([{ on: ["created_at"] }])
