import type { MedusaRequest, MedusaResponse, MedusaNextFunction } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { readProfile } from "../../lib/catalog-profile"
import { catalogQuality, measurementProblems, oversizedProfile } from "../../lib/catalog-quality"

// Publication requires sellable variants; missing descriptive fields are warnings.
export async function catalogProfileGuard(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  const body = (req.body ?? {}) as Record<string, any>
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = req.params.id ? await query.graph({
    entity: "product", fields: ["id", "title", "status", "metadata", "images.*", "categories.*", "variants.*", "variants.price_set.prices.*"],
    filters: { id: req.params.id },
  }) : { data: [] }
  const current = data[0]
  const previous = current?.metadata?.catalog_profile as Record<string, unknown> | null | undefined
  const incoming = body.metadata?.catalog_profile
  const measurementErrors = measurementProblems(incoming?.measurements !== undefined ? incoming.measurements : previous?.measurements)
  if (measurementErrors.length) { res.status(400).json({ message: measurementErrors.join("; ") }); return }
  if (previous === undefined && incoming === undefined && body.status !== "published") { next(); return }
  if (incoming === null || (previous !== undefined && body.metadata === null)) { res.status(400).json({ message: "Профиль карточки нельзя удалить. Сохраните товар черновиком." }); return }
  const profile = readProfile(incoming ?? previous)
  if (oversizedProfile(profile)) {
    res.status(400).json({ message: "Поле карточки превышает 4000 символов" }); return
  }
  if ((body.status ?? current?.status) !== "published") { next(); return }
  const { blockers } = catalogQuality({
    title: body.title ?? current?.title, images: body.images ?? current?.images, categories: body.categories ?? current?.categories,
    variants: body.variants ?? current?.variants ?? [],
    metadata: { storefront_preview: body.metadata?.storefront_preview ?? current?.metadata?.storefront_preview,
      catalog_profile: { ...profile, measurements: incoming?.measurements ?? previous?.measurements } },
  })
  const missing = blockers.map(issue => issue.label)
  if (missing.length) { res.status(400).json({ message: `Карточка не готова к публикации: ${missing.join(", ")}` }); return }
  next()
}
