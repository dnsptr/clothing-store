import { useCallback, useEffect, useState } from "react"
import { Link } from "react-router-dom"
import { ArrowUpMini, ArrowDownMini, Trash } from "@medusajs/icons"
import { Badge, Button, Heading, Input, Label, Textarea, toast } from "@medusajs/ui"
import { sdk } from "../lib/sdk"
import { resolveMediaPreviewUrl } from "../lib/media"
import { ColorEditor, readColors, type ColorSetting } from "./color-editor"
import { PROFILE_FIELDS, readProfile, type CatalogProfile } from "../../lib/catalog-profile"
import { applyProfileTemplate, catalogQuality, readMeasurements, measurementProblems, type CatalogSection, type Measurement } from "../../lib/catalog-quality"

interface ProductRow {
  id: string; title: string; description?: string | null; status: string; updated_at: string
  metadata?: Record<string, unknown>; thumbnail?: string | null
  images: { id: string; url: string }[]
  categories?: { id: string; name: string }[]; collection_id?: string | null
  options?: { id: string; title: string }[]
  variants?: { id: string; title: string; sku?: string; options?: { option_id: string; value: string }[]; metadata?: Record<string, unknown>; manage_inventory?: boolean; allow_backorder?: boolean; prices?: { currency_code: string; amount: number }[] }[]
}
type LabelImage = { name: string; url: string }
const sectionLabels: Record<CatalogSection, string> = {
  details: "Карточка", measurements: "Обмеры", variants: "Варианты и цены", photos: "Фотографии", catalog: "Каталог",
}
const tabs = [...Object.values(sectionLabels), "Метрики"]

export const ProductEditor = ({ id, initialSection = "details" }: { id: string; initialSection?: CatalogSection }) => {
  const [product, setProduct] = useState<ProductRow | null>(null)
  const [profile, setProfile] = useState<CatalogProfile>(readProfile(null))
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [images, setImages] = useState<string[]>([])
  const [colors, setColors] = useState<ColorSetting[]>([])
  const [labels, setLabels] = useState<LabelImage[]>([])
  const [categories, setCategories] = useState<{ id: string; name: string }[]>([])
  const [collections, setCollections] = useState<{ id: string; title: string }[]>([])
  const [categoryIds, setCategoryIds] = useState<string[]>([])
  const [collectionId, setCollectionId] = useState("")
  const [storefront, setStorefront] = useState("")
  const [tab, setTab] = useState(sectionLabels[initialSection])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [dirty, setDirty] = useState(false)
  const [measurements, setMeasurements] = useState<Measurement[]>([])
  const [templateQuery, setTemplateQuery] = useState("")
  const [templates, setTemplates] = useState<{ id: string; title: string }[]>([])
  const [templateId, setTemplateId] = useState("")
  const [overwrite, setOverwrite] = useState(false)
  const [preview, setPreview] = useState(false)

  const load = useCallback(async () => {
    setError("")
    try {
      const data = await sdk.client.fetch<{ product: ProductRow }>(`/admin/products/${id}`, {
        query: { fields: "*variants,*variants.prices,*variants.options,*options,*categories,*images,+metadata" },
      })
      const p = data.product
      setProduct(p); setTitle(p.title); setDescription(p.description ?? "")
      const option = p.options?.find(o => o.title === "Цвет")
      setColors(readColors((p.variants ?? []).map(v => ({
        id: v.id, review: v.metadata?.onec_review_required === true, color: v.options?.find(o => o.option_id === option?.id)?.value || String(v.metadata?.onec_display_color ?? ""),
      })), p.metadata ?? {}))
      setProfile(readProfile(p.metadata?.catalog_profile))
      setPreview(p.metadata?.storefront_preview === true)
      setMeasurements(readMeasurements((p.metadata?.catalog_profile as Record<string, unknown> | undefined)?.measurements))
      setImages([...(p.thumbnail ? [p.thumbnail] : []), ...p.images.map((image) => image.url)].filter((url, i, all) => all.indexOf(url) === i))
      setCategoryIds(p.categories?.map((category) => category.id) ?? [])
      setCollectionId(p.collection_id ?? ""); setDirty(false)
      const stored = p.metadata?.catalog_profile as { label_images?: LabelImage[] } | undefined
      setLabels(Array.isArray(stored?.label_images) ? stored.label_images.filter((image) => image && typeof image.url === "string" && typeof image.name === "string") : [])
      const cats = await sdk.client.fetch<{ product_categories: { id: string; name: string }[] }>("/admin/product-categories", { query: { limit: 1000 } })
      const cols = await sdk.client.fetch<{ collections: { id: string; title: string }[] }>("/admin/collections", { query: { limit: 1000 } })
      setCategories(cats.product_categories); setCollections(cols.collections)
      const content = await sdk.client.fetch<{ storefront_url: string }>("/admin/content/slides", { query: { section: "promo" } })
      setStorefront(content.storefront_url)
    } catch (e) { setError(e instanceof Error ? e.message : "Не удалось загрузить карточку") }
  }, [id])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [dirty])

  const change = (key: keyof CatalogProfile, value: string | boolean) => {
    setProfile((previous) => ({ ...previous, [key]: value })); setDirty(true)
  }
  const { blockers, warnings } = catalogQuality({ title, images, categories: categoryIds, variants: product?.variants,
    metadata: { storefront_preview: preview, catalog_profile: { ...profile, measurements } } })
  const missing = blockers.map(issue => issue.label)
  const incompleteDetails = warnings.filter(issue => issue.section === "details").map(issue => issue.label)

  async function save(status: "draft" | "published") {
    if (!product) return
    const errors = measurementProblems(measurements)
    if (errors.length) { toast.error(errors[0]); return }
    if (status === "published" && missing.length) { toast.error("Заполните карточку перед публикацией"); return }
    setBusy(true)
    try {
      const { product: current } = await sdk.client.fetch<{ product: ProductRow }>(`/admin/products/${id}`)
      if (current.updated_at !== product.updated_at) throw new Error("Товар изменён другим сотрудником. Обновите страницу и проверьте изменения.")
      const settings = colors.map(({color,label,hex,photos,hidden}) => ({color,label:label.trim(),hex,photos:photos.filter(url => images.includes(url)),hidden}))
      const names = settings.map(c => (c.label || c.color).toLowerCase())
      if (settings.some((c,i) => c.label && (names.indexOf(names[i]) !== names.lastIndexOf(names[i]) || settings.some(other => other !== c && other.color === c.label)))) throw new Error("Укажите разные названия цветов")
      if (colors.some((c,i) => c.pending && !c.hidden && !settings[i].photos.length)) throw new Error("Выберите фото перед подтверждением нового цвета")
      const manual = new Set(Array.isArray(current.metadata?.editor_paused_ids) ? current.metadata.editor_paused_ids : [])
      const paused = new Set(Array.isArray(current.metadata?.onec_paused_variants) ? current.metadata.onec_paused_variants : [])
      for (const c of colors) for (const variant of c.ids) {
        if (c.hidden && (!paused.has(variant) || manual.has(variant))) { manual.add(variant); paused.add(variant) }
        if (!c.hidden && manual.has(variant)) { manual.delete(variant); paused.delete(variant) }
      }
      await sdk.admin.product.update(id, {
        title: title.trim() || product.title, description, status,
        metadata: { ...current.metadata, ...(colors.length ? { color_editor: settings, editor_paused_ids: [...manual], onec_paused_variants: [...paused], editor_approved_ids: colors.filter(c => !c.hidden).flatMap(c => c.ids) } : {}), storefront_preview: preview, catalog_profile: { ...(current.metadata?.catalog_profile as Record<string, unknown> ?? {}), ...profile, measurements: readMeasurements(measurements), label_images: labels } },
        images: images.map((url) => ({ url })), thumbnail: images[0] ?? null,
        categories: categoryIds.map((categoryId) => ({ id: categoryId })), collection_id: collectionId || null,
      })
      toast.success(status === "draft" ? "Черновик сохранён" : "Товар опубликован")
      await load()
    } catch (e) { toast.error(e instanceof Error ? e.message : "Не удалось сохранить") }
    finally { setBusy(false) }
  }

  async function upload(files: FileList | null, internal: boolean) {
    if (!files?.length) return
    const picked = Array.from(files)
    const limit = 10 * 1024 * 1024
    if (picked.some((file) => !["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > limit)) {
      toast.error("JPEG, PNG или WebP, до 10 МБ на файл"); return
    }
    if ((internal ? labels.length : images.length) + picked.length > (internal ? 6 : 20)) {
      toast.error(internal ? "Не более 6 фото ярлыков" : "Не более 20 фотографий"); return
    }
    setBusy(true)
    try {
      if (internal) {
        const result = await sdk.admin.upload.create({ files: picked })
        setLabels((previous) => [...previous, ...result.files.map((file, index) => ({ name: picked[index]?.name ?? "Ярлык", url: file.url }))]); setDirty(true)
      } else {
        const result = await sdk.admin.upload.create({ files: picked })
        setImages((previous) => [...new Set([...previous, ...result.files.map((file) => file.url)])]); setDirty(true)
      }
    } catch (e) { toast.error(e instanceof Error ? e.message : "Не удалось загрузить") }
    finally { setBusy(false) }
  }

  function removeLabel(index: number) {
    setLabels(labels.filter((_, i) => i !== index)); setDirty(true)
  }

  async function findTemplates() {
    setBusy(true)
    try {
      const { products } = await sdk.admin.product.list({ q: templateQuery, limit: 30 })
      setTemplates(products.filter(p => p.id !== id).map(p => ({ id: p.id, title: p.title }))); setTemplateId("")
    } catch { toast.error("Не удалось найти карточки") }
    finally { setBusy(false) }
  }

  async function applyTemplate() {
    if (!templateId || (overwrite && !window.confirm("Заменить общие характеристики данными выбранной карточки?"))) return
    setBusy(true)
    try {
      const { product: source } = await sdk.admin.product.retrieve(templateId, { fields: "+metadata" })
      setProfile(previous => applyProfileTemplate(previous, source.metadata?.catalog_profile, overwrite))
      setDirty(true); toast.success("Характеристики перенесены. Проверьте и сохраните карточку.")
    } catch { toast.error("Не удалось применить шаблон") }
    finally { setBusy(false) }
  }

  if (error) return <div role="alert"><p>{error}</p><Button onClick={() => void load()}>Повторить</Button></div>
  if (!product) return <p role="status">Загрузка карточки…</p>
  return <div className="space-y-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Heading level="h2">{product.title}</Heading>
      <Badge>{product.status === "published" ? "Опубликован" : "Черновик"}</Badge>
      <Link className="text-ui-fg-interactive underline" to={`/products/${id}`} onClick={(event) => { if (dirty && !window.confirm("Перейти без сохранения изменений?")) event.preventDefault() }}>Карточка Medusa</Link>
    </div>
    <div className="flex flex-wrap gap-2" role="tablist" aria-label="Разделы товара">
      {tabs.map((item, index) => <Button key={item} variant={tab === item ? "primary" : "secondary"} role="tab" aria-selected={tab === item} tabIndex={tab === item ? 0 : -1} onClick={() => setTab(item)} onKeyDown={(event) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return
        event.preventDefault()
        const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length
        setTab(tabs[next]); event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus()
      }}>{item}</Button>)}
    </div>
    <div role="tabpanel" aria-label={tab}>
      {tab === "Карточка" && <div className="grid gap-5 md:grid-cols-2">
        <label className="flex items-center gap-2 md:col-span-2"><input type="checkbox" checked={preview} onChange={e => { setPreview(e.target.checked); setDirty(true) }} />Предпросмотр на сайте без возможности покупки</label>
        <details className="md:col-span-2">
          <summary>Характеристики из другой карточки</summary>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Input aria-label="Найти карточку-шаблон" className="max-w-sm" value={templateQuery} onChange={e => setTemplateQuery(e.target.value)} />
            <Button variant="secondary" disabled={busy} onClick={() => void findTemplates()}>Найти</Button>
            <select aria-label="Карточка-шаблон" className="bg-ui-bg-field max-w-full rounded border p-2 text-sm" value={templateId} onChange={e => setTemplateId(e.target.value)}><option value="">Выберите товар</option>{templates.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}</select>
            <label className="flex items-center gap-2"><input type="checkbox" checked={overwrite} onChange={e => setOverwrite(e.target.checked)} />Заменить заполненные характеристики</label>
            <Button disabled={busy || !templateId} onClick={() => void applyTemplate()}>Применить характеристики</Button>
          </div>
        </details>
        <div><Label htmlFor="product-title">Наименование товара</Label><Input id="product-title" value={title} onChange={(e) => { setTitle(e.target.value); setDirty(true) }} /></div>
        {PROFILE_FIELDS.map(([key, label]) => <div key={key}>
          <Label htmlFor={`profile-${key}`}>{label}</Label>
          {["composition", "lining", "care", "manufacturer_address"].includes(key)
            ? <Textarea id={`profile-${key}`} value={profile[key]} disabled={key === "lining" && profile.no_lining} onChange={(e) => change(key, e.target.value)} />
            : <Input id={`profile-${key}`} value={profile[key]} type={key === "registry_url" ? "url" : "text"} onChange={(e) => change(key, e.target.value)} />}
          {key === "lining" && <label className="mt-2 flex items-center gap-2"><input type="checkbox" checked={profile.no_lining} onChange={(e) => change("no_lining", e.target.checked)} />Без подкладки</label>}
        </div>)}
        <div className="md:col-span-2"><Label htmlFor="product-description">Описание</Label><Textarea id="product-description" value={description} onChange={(e) => { setDescription(e.target.value); setDirty(true) }} /></div>
      </div>}
      {tab === "Обмеры" && <div className="space-y-4">
        <Heading level="h3">Обмеры изделия, см</Heading>
        {measurements.map((row, index) => <div key={index} className="grid grid-cols-1 items-end gap-3 md:grid-cols-[1fr_2fr_1fr_auto]">
          {([["size", "Размер"], ["label", "Измерение"], ["value", "Сантиметры"]] as const).map(([key, label]) => <div key={key}><Label htmlFor={`measurement-${index}-${key}`}>{label}</Label><Input id={`measurement-${index}-${key}`} value={row[key]} inputMode={key === "value" ? "decimal" : "text"} disabled={busy} onChange={e => { setMeasurements(previous => previous.map((item, i) => i === index ? { ...item, [key]: e.target.value } : item)); setDirty(true) }} /></div>)}
          <button type="button" aria-label={`Удалить обмер ${index + 1}`} title="Удалить обмер" disabled={busy} onClick={() => { setMeasurements(measurements.filter((_, i) => i !== index)); setDirty(true) }}><Trash /></button>
        </div>)}
        <Button variant="secondary" disabled={busy || measurements.length >= 100} onClick={() => { setMeasurements([...measurements, { size: "", label: "", value: "" }]); setDirty(true) }}>Добавить обмер</Button>
        {measurementProblems(measurements).map(message => <p key={message} className="text-ui-fg-error text-sm">{message}</p>)}
      </div>}
      {tab === "Варианты и цены" && <div className="space-y-4">
        <ColorEditor colors={colors} images={images} storefront={storefront} change={next => { setColors(next); setDirty(true) }} />
        <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th>Цвет / размер</th><th>SKU</th><th>Цена</th></tr></thead><tbody>
          {product.variants?.map((variant) => <tr key={variant.id}><td className="py-3">{variant.title}</td><td>{variant.sku || "Не указан"}</td><td>{variant.prices?.filter((price) => price.currency_code === "rub").map((price) => `${price.amount.toLocaleString("ru-RU")} ₽`).join(", ") || "Не указана"}</td></tr>)}
        </tbody></table></div>
        <Link to={`/products/${id}`} className="text-ui-fg-interactive underline" onClick={(event) => { if (dirty && !window.confirm("Перейти без сохранения изменений?")) event.preventDefault() }}>Изменить варианты, размеры, цвета и цены</Link>
      </div>}
      {tab === "Фотографии" && <div className="space-y-6">
        <Heading level="h3">Фото товара</Heading>
        <input aria-label="Загрузить фотографии товара" type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={busy} onChange={(e) => { void upload(e.target.files, false); e.target.value = "" }} />
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">{images.map((url, index) => <div key={url} className="min-w-0 space-y-2">
          <img src={resolveMediaPreviewUrl(url, storefront)} alt={`Ракурс ${index + 1}`} className="aspect-[3/4] w-full rounded object-cover" />
          {index === 0 && <Badge>Главное фото</Badge>}
          <div className="flex gap-1">{([-1, 1] as const).map((direction) => <button key={direction} type="button" title={direction < 0 ? "Раньше" : "Позже"} aria-label={direction < 0 ? "Раньше" : "Позже"} disabled={busy || index + direction < 0 || index + direction >= images.length} onClick={() => {
            const next = [...images]; [next[index], next[index + direction]] = [next[index + direction], next[index]]; setImages(next); setDirty(true)
          }}>{direction < 0 ? <ArrowUpMini /> : <ArrowDownMini />}</button>)}<button type="button" title="Убрать из карточки" aria-label="Убрать из карточки" disabled={busy} onClick={() => { setImages(images.filter((_, i) => i !== index)); setDirty(true) }}><Trash /></button></div>
        </div>)}</div>
        <Heading level="h3">Фото этикеток и вшивных ярлыков</Heading>
        <Badge>Видны покупателям</Badge>
        <>
          <input aria-label="Загрузить фото ярлыков" type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={busy} onChange={(e) => { void upload(e.target.files, true); e.target.value = "" }} />
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3">{labels.map((image, index) => <div key={`${image.name}-${index}`}><img src={resolveMediaPreviewUrl(image.url, storefront)} alt={image.name} className="aspect-square w-full object-contain" /><button title="Убрать фото ярлыка" aria-label="Убрать фото ярлыка" disabled={busy} onClick={() => removeLabel(index)}><Trash /></button></div>)}</div>
        </>
      </div>}
      {tab === "Каталог" && <div className="space-y-5">
        <fieldset className="space-y-2"><legend>Категории</legend>{categories.map((category) => <label key={category.id} className="flex items-center gap-2"><input type="checkbox" checked={categoryIds.includes(category.id)} onChange={(e) => { setCategoryIds(e.target.checked ? [...categoryIds, category.id] : categoryIds.filter((value) => value !== category.id)); setDirty(true) }} />{category.name}</label>)}</fieldset>
        <div><Label htmlFor="product-collection">Коллекция</Label><select id="product-collection" className="bg-ui-bg-field border-ui-border-base w-full rounded border p-2 text-sm" value={collectionId} onChange={(e) => { setCollectionId(e.target.value); setDirty(true) }}><option value="">Без коллекции</option>{collections.map((collection) => <option key={collection.id} value={collection.id}>{collection.title}</option>)}</select></div>
      </div>}
      {tab === "Метрики" && <div className="space-y-3"><Heading level="h3">Яндекс.Метрика</Heading><Badge>Не подключена</Badge><p>Просмотры, добавления в корзину и конверсия недоступны до подключения счётчика и источника отчётов.</p><p className="break-all text-sm">ID товара: {id}</p></div>}
    </div>
    <div className="border-ui-border-base space-y-3 border-t pt-4">
      {!!missing.length && <details><summary>Не заполнено: {missing.length}</summary><ul className="list-disc pl-5 text-sm">{missing.map((item) => <li key={item}>{item}</li>)}</ul></details>}
      {!!incompleteDetails.length && <details><summary>Дополнительные сведения не заполнены: {incompleteDetails.length}</summary><ul className="list-disc pl-5 text-sm">{incompleteDetails.map(item => <li key={item}>{item}</li>)}</ul></details>}
      {!labels.length && <p className="text-ui-fg-subtle text-sm">Фото ярлыков ещё не добавлены.</p>}
      <div className="flex flex-wrap gap-2"><Button variant="secondary" disabled={busy} onClick={() => void save("draft")}>{product.status === "published" ? "Снять с публикации и сохранить" : "Сохранить черновик"}</Button><Button disabled={busy || missing.length > 0} onClick={() => void save("published")}>{product.status === "published" ? "Сохранить опубликованным" : "Опубликовать"}</Button>{dirty && <Badge>Есть несохранённые изменения</Badge>}</div>
    </div>
  </div>
}
