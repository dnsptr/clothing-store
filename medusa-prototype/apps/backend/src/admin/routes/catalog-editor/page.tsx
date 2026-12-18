import { useEffect, useState } from "react"
import { defineRouteConfig } from "@medusajs/admin-sdk"
import { ArrowPath, DocumentText, Plus } from "@medusajs/icons"
import { Badge, Button, Container, Heading, IconButton, Input, Label, Tooltip, toast } from "@medusajs/ui"
import { sdk } from "../../lib/sdk"
import { ProductEditor } from "../../components/product-editor"
import { normalizeSize } from "../../../lib/catalog-profile"
import { CATALOG_PAGE_SIZE, type CatalogFilter, type CatalogIssue, type CatalogQualityPage, type CatalogQualitySummary, type CatalogSection } from "../../../lib/catalog-quality"

const FILTER_LABELS: Record<CatalogFilter, string> = {
  all: "Все товары", incomplete: "Ошибки публикации", readyDrafts: "Готовые черновики", warnings: "Можно дополнить",
  noPhotos: "Без фотографий", noPrice: "Без цены", noComposition: "Без состава", noMeasurements: "Без обмеров",
}
const summaryFilters = ["all", "incomplete", "readyDrafts", "warnings"] satisfies (keyof CatalogQualitySummary)[]
const statusLabels: Record<string, string> = { published: "Опубликован", draft: "Черновик", proposed: "На проверке", rejected: "Отклонён" }

const CatalogEditorPage = () => {
  const [result, setResult] = useState<CatalogQualityPage | null>(null)
  const [filter, setFilter] = useState<CatalogFilter>("all")
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState("")
  const [selected, setSelected] = useState<{ id: string; section?: CatalogSection } | null>(() => {
    const id = new URLSearchParams(window.location.search).get("product")
    return id && /^prod_[a-z0-9_-]+$/i.test(id) ? { id, section: "variants" } : null
  })
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState("")
  const [article, setArticle] = useState("")
  const [sku, setSku] = useState("")
  const [color, setColor] = useState("")
  const [size, setSize] = useState("")
  const [price, setPrice] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [offset, setOffset] = useState(0)
  const [revision, setRevision] = useState(0)
  const reopen = (id: string, issue?: CatalogIssue) => setSelected({ id, section: issue?.section })
  const chooseFilter = (value: CatalogFilter) => { setFilter(value); setOffset(0) }
  useEffect(() => {
    if (selected) return
    let active = true
    setLoading(true); setError("")
    const timer = window.setTimeout(() => {
      sdk.client.fetch<CatalogQualityPage>("/admin/catalog-quality", { query: { q, offset, filter } }).then((data) => {
        if (!active) return
        if (offset > 0 && offset >= data.count) setOffset(Math.floor(Math.max(0, data.count - 1) / CATALOG_PAGE_SIZE) * CATALOG_PAGE_SIZE)
        else setResult(data)
      }).catch(() => { if (active) { setError("Не удалось загрузить товары"); setResult(null) } }).finally(() => { if (active) setLoading(false) })
    }, 250)
    return () => { active = false; window.clearTimeout(timer) }
  }, [q, offset, selected, filter, revision])
  async function create() {
    const amount = Number(price.replace(",", "."))
    if (price && (!Number.isFinite(amount) || amount <= 0 || !/^\d+([.,]\d{1,2})?$/.test(price))) { toast.error("Цена должна быть положительной суммой в рублях"); return }
    if ([sku, color, size, price].some(Boolean) && ![sku.trim(), color.trim(), size.trim()].every(Boolean)) { toast.error("Для первого варианта укажите SKU, цвет и размер. Либо оставьте все поля варианта пустыми."); return }
    setBusy(true)
    try {
      const { stores } = await sdk.admin.store.list()
      const channel = stores[0]?.default_sales_channel_id
      const hasVariant = Boolean(sku.trim() && color.trim() && size.trim())
      const normalizedSize = normalizeSize(size)
      const { product } = await sdk.admin.product.create({
        title: name.trim() || "Новый товар", status: "draft",
        metadata: { catalog_profile: { model: article.trim(), brand: "Mario Mikke" } },
        ...(channel ? { sales_channels: [{ id: channel }] } : {}),
        ...(hasVariant ? {
          options: [{ title: "Размер", values: [normalizedSize] }, { title: "Цвет", values: [color.trim()] }],
          variants: [{ title: `${color.trim()} / ${normalizedSize}`, sku: sku.trim(), manage_inventory: true, allow_backorder: false,
            options: { "Размер": normalizedSize, "Цвет": color.trim() }, prices: price ? [{ currency_code: "rub", amount }] : [] }],
        } : { options: [{ title: "Размер", values: [] }, { title: "Цвет", values: [] }], variants: [] }),
      })
      reopen(product.id); setCreating(false); setName(""); setArticle(""); setSku(""); setColor(""); setSize(""); setPrice("")
    } catch (e) { toast.error(e instanceof Error ? e.message : "Не удалось создать черновик") }
    finally { setBusy(false) }
  }
  const count = result?.count ?? 0
  return <Container className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Heading level="h1">Товары</Heading>
      {selected ? <Button variant="secondary" onClick={() => { if (window.confirm("Вернуться к списку? Несохранённые изменения карточки будут потеряны.")) setSelected(null) }}>К списку</Button> :
        <Button type="button" variant="secondary" aria-expanded={creating} aria-controls="new-product-form" onClick={() => setCreating(value => !value)}><Plus /> Новый товар</Button>}
    </div>
    {selected ? <ProductEditor key={selected.id} id={selected.id} initialSection={selected.section} /> : <>
      {creating && <form id="new-product-form" className="space-y-3 border-b pb-5" onSubmit={event => { event.preventDefault(); void create() }}>
      <div className="grid gap-3 md:grid-cols-2">
        <div><Label htmlFor="new-product-name">Наименование</Label><Input id="new-product-name" value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div><Label htmlFor="new-product-article">Модель / артикул</Label><Input id="new-product-article" value={article} onChange={(e) => setArticle(e.target.value)} /></div>
        <div><Label htmlFor="new-product-sku">SKU первого варианта</Label><Input id="new-product-sku" value={sku} onChange={(e) => setSku(e.target.value)} /></div>
        <div><Label htmlFor="new-product-price">Цена, ₽</Label><Input id="new-product-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></div>
        <div><Label htmlFor="new-product-color">Цвет</Label><Input id="new-product-color" value={color} onChange={(e) => setColor(e.target.value)} /></div>
        <div><Label htmlFor="new-product-size">Размер</Label><Input id="new-product-size" value={size} onChange={(e) => setSize(e.target.value)} /></div>
      </div><Button type="submit" disabled={busy}>Создать черновик</Button>
      </form>}
      <section aria-label="Готовность каталога" className="space-y-3 border-y py-4">
        <Heading level="h2">Готовность каталога</Heading>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          {summaryFilters.map(key => <button key={key} type="button" aria-pressed={filter === key} onClick={() => chooseFilter(key)}
            className={`min-w-0 rounded-md border px-3 py-2 text-left text-sm focus-visible:outline ${filter === key ? "border-ui-border-interactive bg-ui-bg-base" : "border-ui-border-base bg-ui-bg-subtle hover:bg-ui-bg-subtle-hover"}`}>
            <span className="block break-words">{FILTER_LABELS[key]}</span>
            <span className="mt-1 block text-lg font-semibold tabular-nums">{result ? result.summary[key] : "—"}</span>
          </button>)}
        </div>
      </section>
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 grow"><Input aria-label="Поиск по названию, артикулу или SKU" placeholder="Название, артикул или SKU" maxLength={200} value={q} onChange={e => { setQ(e.target.value); setOffset(0) }} /></div>
        <select aria-label="Фильтр готовности" className="max-w-full rounded-md border border-ui-border-base bg-ui-bg-field p-2 text-sm" value={filter} onChange={e => chooseFilter(e.target.value as CatalogFilter)}>
          {Object.entries(FILTER_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <Tooltip content="Обновить список"><IconButton type="button" aria-label="Обновить список" disabled={loading} onClick={() => setRevision(value => value + 1)}><ArrowPath /></IconButton></Tooltip>
      </div>
      {error && <p role="alert" className="text-ui-fg-error text-sm">{error}</p>}
      {!loading && !error && !count && <p className="text-ui-fg-subtle text-sm">Товары не найдены</p>}
      <ul aria-busy={loading} className="divide-y divide-ui-border-base">
        {!loading && result?.products.map(product => <li key={product.id} className="grid min-w-0 gap-2 py-4 md:grid-cols-2">
          <div className="min-w-0 space-y-1">
            <button type="button" className="break-words text-left font-medium underline-offset-2 hover:underline" onClick={() => reopen(product.id)}>{product.title.trim() || "Без названия"}</button>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {product.article && <span className="text-ui-fg-subtle break-all">Арт. {product.article}</span>}
              <Badge size="2xsmall" color={product.status === "published" ? "green" : "grey"}>{statusLabels[product.status] ?? product.status}</Badge>
              {product.preview && <Badge size="2xsmall" color="blue">Предпросмотр</Badge>}
            </div>
          </div>
          <div className="min-w-0 space-y-1 text-sm">
            {product.blockers.length ? <IssueGroup label="Ошибки публикации" issues={product.blockers} onOpen={issue => reopen(product.id, issue)} /> :
              <p className="font-medium">{product.status === "draft" ? "Готов к публикации" : "Нет ошибок публикации"}</p>}
            <IssueGroup label="Необязательные сведения" issues={product.warnings} onOpen={issue => reopen(product.id, issue)} />
          </div>
        </li>)}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3 text-sm">
        <span role="status" className="text-ui-fg-subtle">{loading ? "Загрузка…" : count ? `${offset + 1}–${Math.min(offset + CATALOG_PAGE_SIZE, count)} из ${count}` : "0 товаров"}</span>
        <div className="flex gap-2">
          <Button variant="secondary" disabled={loading || !offset} onClick={() => setOffset(offset - CATALOG_PAGE_SIZE)}>Назад</Button>
          <Button variant="secondary" disabled={loading || offset + CATALOG_PAGE_SIZE >= count} onClick={() => setOffset(offset + CATALOG_PAGE_SIZE)}>Далее</Button>
        </div>
      </div>
    </>}
  </Container>
}

function IssueGroup({ label, issues, onOpen }: { label: string; issues: CatalogIssue[]; onOpen: (issue: CatalogIssue) => void }) {
  if (!issues.length) return null
  return <details className="min-w-0">
    <summary className="cursor-pointer break-words text-ui-fg-subtle">{label}: {issues.length}</summary>
    <ul className="list-disc space-y-1 py-1 pl-5">
      {issues.map(issue => <li className="break-words" key={`${issue.section}-${issue.label}`}><button type="button" className="text-left underline underline-offset-2" onClick={() => onOpen(issue)}>{issue.label}</button></li>)}
    </ul>
  </details>
}
export const config = defineRouteConfig({ label: "Товары", icon: DocumentText, rank: 40 })
export default CatalogEditorPage
