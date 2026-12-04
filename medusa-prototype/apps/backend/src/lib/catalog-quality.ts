import { profileProblems, publicationProfileProblems, readProfile, normalizeSize, type CatalogProfile } from "./catalog-profile"

export type Measurement = { size: string; label: string; value: string }
export function readMeasurements(value: unknown): Measurement[] {
  if (!Array.isArray(value)) return []
  return value.map((row) => ({
    size: typeof row?.size === "string" ? normalizeSize(row.size) : "",
    label: typeof row?.label === "string" ? row.label.trim() : "",
    value: typeof row?.value === "string" ? row.value.trim().replace(",", ".") : "",
  }))
}

export function measurementProblems(value: unknown): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > 100) return ["Обмеры: не более 100 строк"]
  const seen = new Set<string>()
  return readMeasurements(value).flatMap((row, i) => {
    const key = `${row.size.toLowerCase()}|${row.label.toLowerCase()}`
    const duplicate = seen.has(key)
    seen.add(key)
    return !row.size || row.size.length > 50 || !row.label || row.label.length > 80 ||
      !/^\d+(\.\d{1,2})?$/.test(row.value) || Number(row.value) <= 0 || Number(row.value) > 1000 || duplicate
      ? [`Обмеры, строка ${i + 1}: размер, уникальное измерение и значение от 0 до 1000 см (не включая 0)`] : []
  })
}

const TEMPLATE_KEYS = ["composition", "country", "manufacturer", "manufacturer_address", "care", "brand"] as const
export function applyProfileTemplate(target: CatalogProfile, source: unknown, overwrite = false): CatalogProfile {
  const template = readProfile(source)
  const next = { ...target }
  for (const key of TEMPLATE_KEYS) {
    if (template[key].trim() && (overwrite || !next[key].trim())) next[key] = template[key]
  }
  if ((overwrite || (!next.lining.trim() && !next.no_lining)) && (template.no_lining || template.lining.trim())) {
    next.no_lining = template.no_lining
    next.lining = template.no_lining ? "" : template.lining
  }
  return next
}

export interface QualityProduct {
  title?: string; metadata?: Record<string, unknown> | null
  images?: readonly unknown[] | null; categories?: readonly unknown[] | null
  variants?: { manage_inventory?: boolean | null; allow_backorder?: boolean | null;
    prices?: (QualityPrice | null)[] | null; price_set?: { prices?: (QualityPrice | null)[] | null } | null }[] | null
}
type QualityPrice = { currency_code?: string | null; amount?: unknown }
export type CatalogSection = "details" | "measurements" | "variants" | "photos" | "catalog"
export type CatalogIssue = { section: CatalogSection; label: string }
export const CATALOG_PAGE_SIZE = 20
export const CATALOG_FILTERS = ["all", "incomplete", "readyDrafts", "warnings", "noPhotos", "noPrice", "noComposition", "noMeasurements"] as const
export type CatalogFilter = typeof CATALOG_FILTERS[number]

export const oversizedProfile = (profile: CatalogProfile) => Object.values(profile).some(value => typeof value === "string" && value.length > 4000)

export function catalogQuality(product: QualityProduct) {
  const profile = readProfile(product.metadata?.catalog_profile)
  const raw = product.metadata?.catalog_profile as Record<string, unknown> | undefined
  const noPhotos = !product.images?.length
  const noPrice = !product.variants?.length || product.variants.some(v => !(v.prices ?? v.price_set?.prices)?.some(p => p?.currency_code === "rub" && Number(p.amount) > 0))
  const noMeasurements = !Array.isArray(raw?.measurements) || !raw.measurements.length
  const invalidProfile = publicationProfileProblems(profile)
  const blockers: CatalogIssue[] = []
  const warnings: CatalogIssue[] = []
  const add = (target: CatalogIssue[], section: CatalogSection, labels: string[]) => target.push(...labels.map(label => ({ section, label })))
  add(blockers, "measurements", measurementProblems(raw?.measurements))
  if (!product.title?.trim()) add(blockers, "details", ["Наименование"])
  if (oversizedProfile(profile)) add(blockers, "details", ["Поле карточки превышает 4000 символов"])
  add(blockers, "details", invalidProfile)
  if (noPhotos) add(blockers, "photos", ["Фото товара"])
  if (!product.categories?.length) add(blockers, "catalog", ["Категория"])
  if (!product.variants?.length) add(blockers, "variants", ["Варианты, размеры и цены"])
  else if (noPrice) add(blockers, "variants", ["Рублёвая цена вариантов"])
  if (product.metadata?.storefront_preview === true && product.variants?.some(variant => variant.manage_inventory !== true || variant.allow_backorder === true)) {
    add(blockers, "variants", ["Предпросмотр: включите учёт остатков и запретите предзаказ"])
  }
  add(warnings, "details", profileProblems(profile).filter(label => !invalidProfile.includes(label)))
  if (noMeasurements) add(warnings, "measurements", ["Обмеры не добавлены"])
  const missing = [...blockers, ...warnings.filter(issue => issue.section !== "measurements")].map(issue => issue.label)
  return { blockers, warnings, missing, noPhotos, noPrice, noComposition: !profile.composition.trim(), noMeasurements }
}

export type CatalogQualityRow = ReturnType<typeof catalogQuality> & { id: string; title: string; status: string; article: string; preview: boolean }
export type CatalogQualitySummary = Record<"all" | "incomplete" | "readyDrafts" | "warnings", number>
export type CatalogQualityPage = { products: CatalogQualityRow[]; count: number; summary: CatalogQualitySummary }
