import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { pausedVariantIds } from "../../lib/onec/sale-restrictions"
import type { ReceiptQuery } from "../../modules/tbank/lib/receipt-source"

const unavailable = () => new MedusaError(MedusaError.Types.CONFLICT, "Вариант больше недоступен для покупки. Удалите его из корзины.")

export async function assertOnecSaleAllowed(query: ReceiptQuery, ids: string[]) {
  const idsToCheck = [...new Set(ids)]
  if (!idsToCheck.length) return
  const { data } = await query.graph<{ id: string; product?: { status?: string; metadata?: Record<string, unknown> | null } }>({
    entity: "product_variant", filters: { id: idsToCheck }, fields: ["id", "product.status", "product.metadata"],
  })
  const found = new Map(data.map(variant => [variant.id, variant.product]))
  if (data.length !== idsToCheck.length || idsToCheck.some(id => {
    const product = found.get(id)
    return product?.status !== "published" || pausedVariantIds(product.metadata).includes(id)
  })) throw unavailable()
}

const variantId = (value: unknown) => typeof value === "string" && value ? [value] : []

export async function requireOnecSaleableAddition(req: MedusaRequest, _res: MedusaResponse, next: MedusaNextFunction) {
  const body = req.body as { variant_id?: unknown; items?: { variant_id?: unknown }[] } | undefined
  const ids = [...variantId(body?.variant_id), ...(Array.isArray(body?.items) ? body.items.flatMap(item => variantId(item?.variant_id)) : [])]
  if (ids.length) await assertOnecSaleAllowed(req.scope.resolve<ReceiptQuery>("query"), ids)
  next()
}

type Cart = { items?: { id: string; variant_id?: string | null; quantity: number }[] }
async function cartItems(query: ReceiptQuery, cartId: string) {
  const { data } = await query.graph<Cart>({ entity: "cart", filters: { id: cartId }, fields: ["items.id", "items.variant_id", "items.quantity"] })
  return data[0]?.items ?? []
}

export async function requireOnecSaleableIncrease(req: MedusaRequest, _res: MedusaResponse, next: MedusaNextFunction) {
  const quantity = (req.body as { quantity?: unknown } | undefined)?.quantity
  if (typeof quantity === "number") {
    const query = req.scope.resolve<ReceiptQuery>("query")
    const line = (await cartItems(query, req.params.id)).find(item => item.id === req.params.line_id)
    if (line && quantity > Number(line.quantity)) {
      const ids = variantId(line.variant_id)
      if (!ids.length) throw unavailable()
      await assertOnecSaleAllowed(query, ids)
    }
  }
  next()
}

export async function requireOnecSaleablePayment(req: MedusaRequest, _res: MedusaResponse, next: MedusaNextFunction) {
  const query = req.scope.resolve<ReceiptQuery>("query")
  const { data } = await query.graph<{ cart_id: string }>({
    entity: "cart_payment_collection", filters: { payment_collection_id: req.params.id }, fields: ["cart_id"],
  })
  const cartId = data[0]?.cart_id
  if (data.length !== 1 || !cartId) throw unavailable()
  const lines = await cartItems(query, cartId)
  if (lines.some(line => !line.variant_id)) throw unavailable()
  await assertOnecSaleAllowed(query, lines.flatMap(line => variantId(line.variant_id)))
  next()
}
