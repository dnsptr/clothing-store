import { defineRouteConfig } from "@medusajs/admin-sdk"
import { Users } from "@medusajs/icons"
import { Alert, Button, Container, Heading, Text } from "@medusajs/ui"
import { useState } from "react"
import { WorkspaceSection } from "../../components/workspace-section"
import { sdk } from "../../lib/sdk"

const labels: Record<string, string> = {
  "product.create": "Товар создан",
  "product.update": "Карточка изменена",
  "product.delete": "Товар удалён",
  "product.variant.write": "Вариант изменён",
  "product.variant.delete": "Вариант удалён",
  "site_content.change": "Контент сайта изменён",
  "order.cancel": "Заказ отменён",
  "order.complete": "Заказ завершён",
  "order.fulfillment.create": "Создано отправление",
}

type PageData = { actions: { id: string; actor_id: string; action: string; target_id: string | null; created_at: string }[]; count: number }

const Page = () => {
  const [data, setData] = useState<PageData>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function load(offset = 0) {
    if (busy) return
    setBusy(true); setError("")
    try {
      const next = await sdk.client.fetch<PageData>("/admin/staff-audit", { query: { offset } })
      setData(previous => offset && previous ? { ...next, actions: [...previous.actions, ...next.actions] } : next)
    } catch (error) {
      const status = (error as { status?: number })?.status
      if (status === 401 || status === 403 || status === 404) setData(undefined)
      setError(status === 401 || status === 403 || status === 404 ? "Журнал недоступен для этой учётной записи." : status === 503 ? "Журнал не подключён." : "Не удалось загрузить журнал.")
    } finally { setBusy(false) }
  }
  return <div className="flex flex-col gap-4">
    <WorkspaceSection section="team" />
    <Container className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Heading level="h2">Журнал действий</Heading>
        <Button size="small" variant="secondary" disabled={busy} onClick={() => void load()}>{busy ? "Загрузка…" : data ? "Обновить" : "Открыть журнал"}</Button>
      </div>
      {error && <Alert variant="warning">{error}</Alert>}
      {data && !data.actions.length && <Text className="text-ui-fg-subtle">Действий пока нет.</Text>}
      {data && data.actions.length > 0 && <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-sm">
          <caption className="sr-only">Журнал действий сотрудников</caption>
          <thead className="text-ui-fg-subtle"><tr><th className="py-2">Дата</th><th>Сотрудник</th><th>Действие</th><th>Объект</th></tr></thead>
          <tbody>{data.actions.map(row => <tr key={row.id} className="border-t border-ui-border-base">
            <td className="py-2">{new Date(row.created_at).toLocaleString("ru-RU")}</td>
            <td className="break-all pr-2">{row.actor_id}</td>
            <td className="pr-2">{labels[row.action] ?? row.action}</td>
            <td className="break-all">{row.target_id ?? "—"}</td>
          </tr>)}</tbody>
        </table>
      </div>}
      {data && data.actions.length < data.count && <Button size="small" variant="secondary" disabled={busy} onClick={() => void load(data.actions.length)}>Показать ещё</Button>}
    </Container>
  </div>
}
export const config = defineRouteConfig({ label: "Сотрудники и доступ", icon: Users, rank: 120 })
export default Page
