import { defineRouteConfig } from "@medusajs/admin-sdk"
import { DocumentText } from "@medusajs/icons"
import { Button, Container, Heading, Input, Textarea } from "@medusajs/ui"
import { useState, useEffect } from "react"
import { Link } from "react-router-dom"
import { sdk } from "../../lib/sdk"
import type { Case, Action, Status } from "../../../lib/return-case"

type Row = Omit<Case, "request_key" | "customer_id"> & { can_book: boolean }
type Result = { cases: Row[]; more: boolean }
const labels: Record<Status, string> = {
  requested: "Новая заявка", approved: "Согласована", booking: "Проверить СДЭК", booked: "Ожидает номера",
  waybill: "Накладная готова", received: "Принята в магазине", refunded: "Деньги возвращены", declined: "Отклонена",
}
const reasons = { size: "Размер", fit: "Фасон", defect: "Дефект", wrong: "Другой товар", other: "Другое" }
const date = (value: string | Date) => new Date(value).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" })

function ReturnCard({ row, run, busy }: { row: Row; run: (action: Action) => void; busy: boolean }) {
  const { status, payload } = row
  const [message, setMessage] = useState("")
  const [code, setCode] = useState("")
  const cdek = payload.method === "cdek"
  const order = <Link className="text-ui-fg-interactive" to={"/orders/" + row.order_id}>Заказ №{row.display_id}</Link>
  return <Container className="flex flex-col gap-3 text-sm">
    <div className="flex flex-wrap justify-between gap-2">
      <Heading level="h2">{order} · {labels[status]}</Heading>
      <span>{cdek ? "СДЭК" : "В магазине"} · {row.created_at && date(row.created_at)}</span>
    </div>
    {payload.items.map(item => <div key={item.id} className="flex flex-wrap justify-between gap-2 border-b pb-2">
      <strong>{item.title} × {item.quantity}</strong><span>{reasons[item.reason]}</span>
    </div>)}
    {payload.message && <p className="whitespace-pre-line">Ответ покупателю — {payload.message}</p>}
    {payload.number && <p>Обратная накладная СДЭК №{payload.number}</p>}
    {row.refund_id && <p>Возвращено {Number(payload.amount) / 100} ₽ · {row.refund_id}</p>}
    {status === "requested" && <>
      <Textarea aria-label="Ответ покупателю" placeholder="Напишите покупателю, куда и как передать вещи, или объясните причину отказа"
        maxLength={600} value={message} onChange={e => setMessage(e.target.value)} />
      <div className="flex gap-2">
        <Button disabled={busy || !message.trim()} onClick={() => run({ action: "approve", message })}>Согласовать</Button>
        <Button variant="secondary" disabled={busy || !message.trim()} onClick={() => run({ action: "decline", message })}>Отклонить</Button>
      </div>
    </>}
    {cdek && ["approved", "booking", "booked"].includes(status) && <>
      {status === "approved" && row.can_book && <Button disabled={busy} onClick={() => {
        if (window.confirm("Создать в СДЭК обратную отправку всего заказа №" + row.display_id + " по договорному тарифу?")) run({ action: "book" })
      }}>Создать обратную отправку СДЭК</Button>}
      {status === "booking" && <p>Проверьте результат в СДЭК. Повторно отправлять запрос нельзя. Внести номер можно через две минуты.</p>}
      {status === "booked" && <Button disabled={busy} onClick={() => run({ action: "refresh" })}>Получить номер из СДЭК</Button>}
      <p>Для ручного ввода проверьте отправителя, состав и получателя в кабинете СДЭК. Номер увидит покупатель.</p>
      <div className="flex flex-wrap gap-2">
        <Input aria-label="Обратная накладная" placeholder="Номер обратной накладной" value={code} onChange={e => setCode(e.target.value.trim())} />
        <Button variant="secondary" disabled={busy || !/^\d{6,30}$/.test(code)} onClick={() => run({ action: "waybill", number: code })}>Передать номер покупателю</Button>
      </div>
    </>}
    {((!cdek && status === "approved") || status === "waybill") && <Button disabled={busy} onClick={() => {
      if (window.confirm("Все указанные вещи получены и проверены? Остатки и выплата оформляются отдельно.")) run({ action: "receive" })
    }}>Подтвердить приём всех вещей</Button>}
    {status === "received" && <>
      <p>Откройте {order} и проверьте предыдущие выплаты. Скопируйте код подтверждённой операции из блока Т-Банка. Привязка проверит чек и состав заявки. Она не списывает деньги.</p>
      <Input aria-label="Код операции Т-Банка" placeholder="tbref_…" value={code} onChange={e => setCode(e.target.value.trim())} />
      <Button disabled={busy || !/^tbref_[\w-]+$/.test(code)} onClick={() => run({ action: "settle", operation: code })}>Привязать подтверждённый возврат</Button>
    </>}
    <div className="flex flex-wrap items-start justify-between gap-2 text-ui-fg-subtle">
      <details><summary className="cursor-pointer">История заявки</summary>
        <p>{row.id}</p>
        {payload.history.map(event => <p key={event.status}>{date(event.at)} · {labels[event.status]} · {event.by}</p>)}
      </details>
      {!["booking", "booked"].includes(status) && <Button size="small" variant="transparent" disabled={busy} onClick={() => run({ action: "notify" })}>Повторить попытку уведомления</Button>}
    </div>
  </Container>
}

const Page = () => {
  const [filter, setFilter] = useState({ order: "", status: "active", offset: 0 })
  const [order, setOrder] = useState("")
  const [data, setData] = useState<Result>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  useEffect(() => {
    let current = true
    sdk.client.fetch<Result>("/admin/customer-returns", { query: filter })
      .then(result => { if (current) setData(result) })
      .catch(() => { if (current) setError("Не удалось загрузить журнал. Проверьте права доступа и подключение.") })
    return () => { current = false }
  }, [filter])
  function reload(patch: Partial<typeof filter>) {
    setError("")
    setData(undefined)
    setFilter(prev => ({ ...prev, ...patch }))
  }
  async function change(row: Row, action: Action) {
    setSaving(true)
    setNotice("")
    try {
      const result = await sdk.client.fetch<{ notified: boolean | null }>("/admin/customer-returns/" + row.id, { method: "POST", body: action })
      setNotice("Заказ №" + row.display_id + (result.notified === false ? " · Изменения сохранены. Проверьте отправку письма." : " · Готово"))
      reload({ offset: data?.cases.length === 1 ? Math.max(filter.offset - 25, 0) : filter.offset })
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Проверьте состояние заявки.")
      if (action.action === "book") reload({})
    } finally { setSaving(false) }
  }
  return <div className="flex flex-col gap-3">
    <Container className="flex flex-col gap-3">
      <Heading>Возвраты и претензии</Heading>
      <form className="flex flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); setNotice(""); reload({ order, offset: 0 }) }}>
        <div><Input aria-label="Номер заказа" placeholder="Номер заказа" value={order} pattern="[0-9]{0,9}" onChange={e => setOrder(e.target.value)} /></div>
        <Button type="submit" disabled={saving}>Обновить</Button>
        <Button type="button" disabled={saving} variant="secondary" onClick={() => reload({ status: filter.status === "active" ? "all" : "active", offset: 0 })}>
          {filter.status === "active" ? "Показать также закрытые" : "Только открытые"}
        </Button>
      </form>
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p>Загружаем заявки…</p>}
      {data && !data.cases.length && <p>По выбранным условиям заявок нет.</p>}
    </Container>
    {data?.cases.map(row => <ReturnCard key={row.id + row.status} row={row} busy={saving} run={action => void change(row, action)} />)}
    {data && <div className="flex justify-between">
      <Button variant="secondary" disabled={saving || !filter.offset} onClick={() => reload({ offset: filter.offset - 25 })}>Назад</Button>
      <Button variant="secondary" disabled={saving || !data.more} onClick={() => reload({ offset: filter.offset + 25 })}>Далее</Button>
    </div>}
  </div>
}

export const config = defineRouteConfig({ label: "Возвраты и претензии", icon: DocumentText, rank: 30 })
export default Page
