import { Badge, Input } from "@medusajs/ui"
import { resolveMediaPreviewUrl } from "../lib/media"

export type ColorSetting = {
  color: string; label: string; hex: string; photos: string[]
  ids: string[]; hidden: boolean; pending: boolean; blocked: boolean
}

export function readColors(rows: { id: string; color: string; review: boolean }[], meta: Record<string, unknown>): ColorSetting[] {
  const saved = Array.isArray(meta.color_editor) ? meta.color_editor : []
  const ids = (key: string) => new Set(Array.isArray(meta[key]) ? meta[key] : [])
  const manual = ids("editor_paused_ids"), approved = ids("editor_approved_ids"), paused = ids("onec_paused_variants")
  return [...new Set(rows.map(r => r.color).filter(Boolean))].map(color => {
    const group = rows.filter(r => r.color === color).map(r => r.id)
    const value = saved.find(v => v?.color === color)
    const pending = rows.some(v => v.color === color && v.review && !approved.has(v.id))
    return {
      color, ids: group, label: typeof value?.label === "string" ? value.label : "",
      hex: /^#[a-f0-9]{6}$/i.test(value?.hex) ? value.hex : "",
      photos: Array.isArray(value?.photos) ? value.photos.filter((url: unknown) => typeof url === "string") : [],
      pending, hidden: pending || group.some(id => manual.has(id)),
      blocked: group.some(id => paused.has(id) && !manual.has(id)),
    }
  })
}

export function ColorEditor({colors, images, storefront, change}: {
  colors: ColorSetting[]; images: string[]; storefront: string; change: (next: ColorSetting[]) => void
}) {
  return <div>{colors.map(c => {
    const edit = (patch: Partial<ColorSetting>) => change(colors.map(v => v === c ? {...v,...patch} : v))
    const photos = c.photos.filter(url => images.includes(url))
    return <details key={c.color} className="border-b border-ui-border-base py-3">
      <summary className="cursor-pointer text-sm">{c.color} · {c.ids.length} вар. · {photos.length ? "Фото: " + photos.length : "Общая галерея"}{" "}
        {c.pending && <Badge color="orange">На проверке</Badge>}
        {c.blocked && <Badge color="red">Есть ограничения 1С</Badge>}
        {c.hidden && <Badge>Скрыт</Badge>}
      </summary>
      <div className="mt-3 flex flex-wrap items-end gap-4 text-sm">
        <label>Название на сайте<Input maxLength={80} placeholder={c.color} value={c.label} onChange={e => edit({label:e.target.value})}/></label>
        <label>Оттенок <input type="color" value={c.hex || "#808080"} onChange={e => edit({hex:e.target.value})}/></label>
        <label><input type="checkbox" checked={!c.hidden} disabled={c.pending && !photos.length && c.hidden} onChange={e => edit({hidden:!e.target.checked})}/> {c.pending ? "Подтвердить цвет" : "Показывать на сайте"}</label>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {images.map((url,i) => {
          const pos = photos.indexOf(url)
          return <button type="button" key={url} aria-pressed={pos >= 0} title={pos >= 0 ? "Убрать из галереи цвета" : "Добавить в конец галереи цвета"}
            onClick={() => edit({photos: pos < 0 ? [...photos,url] : photos.filter(u => u !== url)})}
            className={pos >= 0 ? "border-2 border-ui-border-interactive" : "border border-ui-border-base"}>
            <img className="h-24 w-20 object-cover" alt={`Фото ${i+1}`} src={resolveMediaPreviewUrl(url, storefront)}/>
            <span className="text-xs">{pos === 0 ? "Главное" : pos > 0 ? pos + 1 : "Выбрать"}</span>
          </button>
        })}
      </div>
    </details>
  })}</div>
}
