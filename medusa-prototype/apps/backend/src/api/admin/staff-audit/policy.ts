const rules: [method: string, route: RegExp, action: string][] = [
  ["POST", /^\/admin\/products$/, "product.create"],
  ["POST", /^\/admin\/products\/(prod_[\w]+)$/, "product.update"],
  ["DELETE", /^\/admin\/products\/(prod_[\w]+)$/, "product.delete"],
  ["POST", /^\/admin\/products\/(prod_[\w]+)\/variants(?:\/variant_[\w]+)?$/, "product.variant.write"],
  ["DELETE", /^\/admin\/products\/(prod_[\w]+)\/variants\/variant_[\w]+$/, "product.variant.delete"],
  ["POST", /^\/admin\/content\/site$/, "site_content.change"],
  ["POST", /^\/admin\/orders\/(order_[\w]+)\/cancel$/, "order.cancel"],
  ["POST", /^\/admin\/orders\/(order_[\w]+)\/complete$/, "order.complete"],
  ["POST", /^\/admin\/orders\/(order_[\w]+)\/fulfillments$/, "order.fulfillment.create"],
]

export function auditAction(method: string, path: string, actor: { actor_type?: string; actor_id?: string } | undefined, status: number) {
  if (status < 200 || status >= 300 || actor?.actor_type !== "user" || !/^user_[\w]+$/.test(actor.actor_id ?? "")) return null
  for (const [verb, pattern, action] of rules) {
    const match = verb === method && pattern.exec(path.replace(/\/$/, ""))
    if (match) return { actor_id: actor.actor_id!, action, target_id: match[1] ?? null }
  }
  return null
}

export function canReadStaffAudit(actor: { actor_type?: string; actor_id?: string } | undefined, configured: string | undefined) {
  return actor?.actor_type === "user" && /^user_[\w]+$/.test(actor.actor_id ?? "") && (configured ?? "").split(",").some(id => id.trim() === actor.actor_id)
}
