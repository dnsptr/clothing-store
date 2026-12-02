import { warehousePolicy } from "./warehouses"

export const ONEC_PAUSED_VARIANTS_KEY = "onec_paused_variants"

export function markedForRemoval(value: string) {
  return /(?:^|[^\p{L}\p{N}])(?:я[\s_-]*)?(?:удалить|к\s+удалению)(?=$|[^\p{L}\p{N}])/iu.test(value.normalize("NFKC"))
}

export function pausedVariantIds(metadata: Record<string, unknown> | null | undefined): string[] {
  const raw = metadata?.[ONEC_PAUSED_VARIANTS_KEY]
  return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string" && id.length > 0) : []
}

type OfferDescription = { name: string; properties: { name: string; value: string }[] }
type Offer = OfferDescription & { id: string; stocks: { warehouseId: string; quantity: string }[] }

export function isWithdrawnOffer(offer: OfferDescription) {
  return markedForRemoval(offer.name) || offer.properties.some(property => markedForRemoval(property.value))
}

export function hideWithoutColorOrStock(
  complete: boolean, offers: Offer[], warehouses: { id: string; name: string }[],
) {
  if (!complete || !offers.length) return false
  const targets = warehousePolicy(warehouses).targets
  if (targets.some(target => !target.matched || warehouses.filter(warehouse => warehouse.id === target.sourceId).length !== 1)) return false
  const parents = new Set(offers.filter(offer => offer.id.includes("#")).map(offer => offer.id.split("#")[0]))
  const variants = offers.filter(offer => !parents.has(offer.id))
  if (!variants.length || new Set(variants.map(offer => offer.id)).size !== variants.length) return false
  return variants.every(offer =>
    !!offer.id &&
    !offer.properties.some(property => /^цвет(?:\s*\(|$)/iu.test(property.name.trim()) && !!property.value.trim() && !markedForRemoval(property.value)) &&
    targets.every(target => {
      const entries = offer.stocks.filter(entry => entry.warehouseId === target.sourceId)
      const raw = entries.length === 1 ? entries[0].quantity.trim().replace(",", ".") : ""
      return /^[+-]?\d+(?:\.\d+)?$/.test(raw) && Number(raw) <= 0 && Math.abs(Number(raw)) <= Number.MAX_SAFE_INTEGER
    }),
  )
}
