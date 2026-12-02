import { defineRouteConfig } from "@medusajs/admin-sdk"
import { ArrowPath, Buildings } from "@medusajs/icons"
import { Badge, Button, Checkbox, Container, Heading, IconButton, Input, Label, Table, Tabs, Tooltip } from "@medusajs/ui"
import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { Link } from "react-router-dom"
import type { StockSnapshot } from "../../../lib/onec/stock-snapshot"
import { sdk } from "../../lib/sdk"
import { StockReconciliationPanel } from "../../components/stock-reconciliation"

type Response = { state: "disabled" | "empty"; snapshot: null } | { state: "ready"; snapshot: StockSnapshot }
const PAGE_SIZE = 25
const formatQuantity = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 20 })

const Snapshot = () => {
  const [search, setSearch] = useState("")
  const [issuesOnly, setIssuesOnly] = useState(false)
  const [page, setPage] = useState(0)
  const { data, isPending, isFetching, isError, refetch } = useQuery({
    queryKey: ["onec-stock-snapshot"],
    queryFn: () => sdk.client.fetch<Response>("/admin/onec-exchange/stock"),
    retry: false,
  })
  const snapshot = data?.snapshot
  const needle = search.trim().toLocaleLowerCase("ru")
  const rows = snapshot?.rows.filter(row => {
    const text = [row.article, row.name, ...row.properties.map(property => property.value)].join(" ").toLocaleLowerCase("ru")
    return text.includes(needle) && (!issuesOnly || row.quantities.some(value => value === null || value < 0))
  }) ?? []
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / PAGE_SIZE) - 1))
  const offset = current * PAGE_SIZE

  return (
    <div className="min-w-0 divide-y">
      <header className="flex flex-wrap items-start justify-between gap-3 px-6 py-4">
        <div className="space-y-2">
          <Badge color="grey">Снимок 1С · Только чтение</Badge>
        </div>
        <Tooltip content="Обновить снимок">
          <IconButton aria-label="Обновить снимок" disabled={isFetching} onClick={() => void refetch()}>
            <ArrowPath />
          </IconButton>
        </Tooltip>
      </header>
      <div className="flex flex-wrap gap-x-4 gap-y-2 px-6 py-3 text-sm">
        <Link className="text-ui-fg-interactive underline" to="/integrations">Журнал обмена</Link>
        <Link className="text-ui-fg-interactive underline" to="/inventory">Остатки Medusa</Link>
        <Link className="text-ui-fg-interactive underline" to="/reservations">Резервы Medusa</Link>
      </div>
      {isError && <p role="alert" className="px-6 py-4 text-ui-fg-error">Не удалось обновить снимок 1С.</p>}
      {isPending && <p role="status" className="px-6 py-4">Загрузка…</p>}
      {data && !snapshot && (
        <p className="px-6 py-4 text-ui-fg-subtle">
          {data.state === "disabled" ? "Приём обмена 1С выключен." : "Нет проверенных файлов с предложениями 1С."}
        </p>
      )}
      {snapshot && <>
        <div className="space-y-2 px-6 py-4 text-sm">
          {snapshot.generatedAt && <p className="break-all">Сформирован в 1С: {snapshot.generatedAt.replace("T", " ")}</p>}
          <p>Получен: {new Date(snapshot.receivedAt).toLocaleString("ru-RU")}</p>
          <p className="text-ui-fg-subtle">Последний файл предложений. Он может содержать только часть каталога.</p>
          {snapshot.warehouses.some(warehouse => !warehouse.inFile) && (
            <p className="text-ui-fg-error">Не подтверждены в файле: {snapshot.warehouses.filter(warehouse => !warehouse.inFile).map(warehouse => warehouse.name).join(", ")}.</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3 px-6 py-4">
          <div className="w-full sm:w-72">
            <Input aria-label="Поиск по выгрузке" placeholder="Товар, артикул, цвет или размер" value={search} onChange={event => { setSearch(event.target.value); setPage(0) }} />
          </div>
          <div className="flex items-center gap-2">
            <Checkbox id="onec-stock-issues" checked={issuesOnly} onCheckedChange={value => { setIssuesOnly(value === true); setPage(0) }} />
            <Label htmlFor="onec-stock-issues">Отрицательные и отсутствующие данные</Label>
          </div>
        </div>
        <div className="overflow-x-auto">
          <Table aria-label="Количество по складам из выгрузки 1С" className="min-w-[700px]">
            <Table.Header><Table.Row>
              <Table.HeaderCell>Товар / вариант</Table.HeaderCell>
              {snapshot.warehouses.map(warehouse => <Table.HeaderCell key={warehouse.key}>{warehouse.name}</Table.HeaderCell>)}
              <Table.HeaderCell>Резерв</Table.HeaderCell>
            </Table.Row></Table.Header>
            <Table.Body>
              {rows.slice(offset, offset + PAGE_SIZE).map(row => (
                <Table.Row key={row.key}>
                  <Table.Cell className="w-2/5 whitespace-normal break-words py-3">
                    <span className="block font-medium">{row.name || "Без названия"}</span>
                    <span className="block text-ui-fg-subtle">{[row.article, ...row.properties.map(property => property.value)].filter(Boolean).join(" · ")}</span>
                  </Table.Cell>
                  {row.quantities.map((value, index) => (
                    <Table.Cell key={snapshot.warehouses[index].key} className="tabular-nums">
                      {value === null ? <span className="text-ui-fg-subtle">Нет данных</span>
                        : value < 0 ? <Badge color="red">{formatQuantity.format(value)}</Badge>
                          : formatQuantity.format(value)}
                    </Table.Cell>
                  ))}
                  <Table.Cell className="text-ui-fg-subtle">Не передаётся</Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        </div>
        {!rows.length && <p className="px-6 py-4 text-ui-fg-subtle">{snapshot.rows.length ? "Нет совпадений." : "В файле нет строк с товарами."}</p>}
        <div className="flex flex-wrap items-center gap-3 px-6 py-4 text-sm">
          <Button size="small" variant="secondary" disabled={current === 0} onClick={() => setPage(current - 1)}>Назад</Button>
          <span>{rows.length ? `${offset + 1}–${Math.min(offset + PAGE_SIZE, rows.length)} из ${rows.length}` : "0 строк"}</span>
          <Button size="small" variant="secondary" disabled={offset + PAGE_SIZE >= rows.length} onClick={() => setPage(current + 1)}>Далее</Button>
        </div>
      </>}
    </div>
  )
}

const Page = () => (
  <Container className="divide-y p-0">
    <Heading level="h1" className="px-6 py-4">Остатки и резервы</Heading>
    <Tabs defaultValue="snapshot">
      <Tabs.List className="px-6 py-2">
        <Tabs.Trigger value="snapshot">Снимок 1С</Tabs.Trigger>
        <Tabs.Trigger value="reconciliation">Сверка с Medusa</Tabs.Trigger>
      </Tabs.List>
      <Tabs.Content value="snapshot"><Snapshot /></Tabs.Content>
      <Tabs.Content value="reconciliation"><StockReconciliationPanel /></Tabs.Content>
    </Tabs>
  </Container>
)
export const config = defineRouteConfig({ label: "Остатки и резервы", icon: Buildings, rank: 60 })
export default Page
