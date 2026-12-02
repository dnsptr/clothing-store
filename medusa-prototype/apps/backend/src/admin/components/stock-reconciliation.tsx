import { ArrowPath } from "@medusajs/icons"
import { Badge, Button, IconButton, Input, Table, Tooltip } from "@medusajs/ui"
import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { Link } from "react-router-dom"
import type { StockIssue, StockReconciliation } from "../../lib/onec/stock-reconciliation"
import { sdk } from "../lib/sdk"

const reasons: Record<StockIssue, string> = {
  duplicate_offer: "Вариант повторяется в файле",
  source_withdrawn: "В 1С помечен к удалению. Сверьте вариант в 1С",
  variant_missing: "Вариант не привязан к 1С",
  variant_ambiguous: "Несколько вариантов с одним ID",
  inventory_link: "Нет однозначной складской позиции",
  inventory_shared: "Складская позиция общая для нескольких вариантов",
  inventory_disabled: "Учёт остатков выключен",
  backorder_enabled: "Допускается продажа без остатка",
  warehouse_unconfirmed: "Склад не подтверждён в выгрузке",
  location_unmapped: "Склад Medusa не привязан",
  location_ambiguous: "Несколько привязок склада Medusa",
  source_missing: "Нет достоверного количества в 1С",
  source_negative: "Отрицательное количество в 1С",
  source_fractional: "Количество не целое",
  level_missing: "Нет уровня остатков на складе Medusa",
  level_invalid: "Уровень остатков Medusa неоднозначен или некорректен",
  reserved_exceeds_source: "Резерв Medusa превышает количество 1С",
}
type Response = { state: "disabled" | "empty"; report: null } | { state: "ready"; report: StockReconciliation }
const SIZE = 25
const format = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 20 })
const quantity = (value: number | null) => value === null ? "Нет данных" : format.format(value)
const selectClass = "bg-ui-bg-field border-ui-border-base min-w-0 max-w-full rounded border px-2 py-1.5 text-sm"

export function StockReconciliationPanel() {
  const [warehouse, setWarehouse] = useState("")
  const [filter, setFilter] = useState("all")
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(0)
  const { data, isPending, isFetching, isError, refetch } = useQuery({
    queryKey: ["onec-stock-reconciliation"],
    queryFn: () => sdk.client.fetch<Response>("/admin/onec-exchange/reconciliation"),
    retry: false,
  })
  const report = data?.report
  const selected = report?.warehouses.find(w => w.key === warehouse) ?? report?.warehouses[0]
  const index = selected && report ? report.warehouses.indexOf(selected) : -1
  const needle = search.trim().toLocaleLowerCase("ru")
  const rows = report?.rows.flatMap(row => {
    const cell = row.cells[index]
    const text = [row.article, row.name, row.sku, ...row.properties.map(property => property.value)].join(" ").toLocaleLowerCase("ru")
    return cell && (filter === "all" || cell.status === filter) && text.includes(needle) ? [{ row, cell }] : []
  }) ?? []
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / SIZE) - 1))
  const offset = current * SIZE

  return <div className="min-w-0 divide-y">
    <div className="flex flex-wrap items-start justify-between gap-3 px-6 py-4">
      <div className="space-y-2 text-sm">
        <Badge color="grey">Сверка · Только чтение</Badge>
        {report && <>
          {report.generatedAt && <p className="break-all">Сформирован в 1С: {report.generatedAt.replace("T", " ")}</p>}
          <p>Получен: {new Date(report.receivedAt).toLocaleString("ru-RU")}</p>
        </>}
        <p className="text-ui-fg-subtle">Количество из 1С сравнивается с учётным остатком, а не с доступностью к продаже.</p>
      </div>
      <Tooltip content="Обновить сверку"><IconButton aria-label="Обновить сверку" disabled={isFetching} onClick={() => void refetch()}><ArrowPath /></IconButton></Tooltip>
    </div>
    {isError && <p role="alert" className="px-6 py-4 text-ui-fg-error">Не удалось обновить сверку. Проверьте права доступа или повторите попытку.</p>}
    {isPending && <p role="status" className="px-6 py-4">Загрузка…</p>}
    {data && !report && <p className="px-6 py-4 text-ui-fg-subtle">{data.state === "disabled" ? "Приём обмена 1С выключен." : "Нет проверенных файлов с предложениями 1С."}</p>}
    {report && selected && <>
      <div className="space-y-3 px-6 py-4 text-sm">
        <div className="flex flex-wrap gap-2" aria-label="Позиции по всем складам">
          <Badge color="grey">Совпадают: {report.counts.same}</Badge>
          <Badge color="blue">Различаются: {report.counts.different}</Badge>
          <Badge color="orange">Требуют проверки: {report.counts.blocked}</Badge>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <select aria-label="Склад 1С" className={selectClass} value={selected.key} onChange={event => { setWarehouse(event.target.value); setPage(0) }}>
            {report.warehouses.map(w => <option key={w.key} value={w.key}>{w.name}</option>)}
          </select>
          <select aria-label="Статус сверки" className={selectClass} value={filter} onChange={event => { setFilter(event.target.value); setPage(0) }}>
            <option value="all">Все статусы</option>
            <option value="different">Различаются</option>
            <option value="blocked">Требуют проверки</option>
            <option value="same">Совпадают</option>
          </select>
          <div className="w-full sm:w-72">
            <Input aria-label="Поиск по сверке" placeholder="Товар, артикул, цвет или SKU" value={search} onChange={event => { setSearch(event.target.value); setPage(0) }} />
          </div>
        </div>
        <p className="break-words">Склад Medusa: {selected.location ?? (selected.matches ? "Несколько привязок" : "Не привязан")}</p>
      </div>
      <div className="overflow-x-auto">
        <Table aria-label="Сверка остатков 1С и Medusa" className="min-w-[700px]">
          <Table.Header><Table.Row>
            <Table.HeaderCell>Товар / вариант</Table.HeaderCell>
            <Table.HeaderCell>Количество 1С</Table.HeaderCell>
            <Table.HeaderCell>Остаток Medusa</Table.HeaderCell>
            <Table.HeaderCell>Резерв Medusa</Table.HeaderCell>
            <Table.HeaderCell>Сверка</Table.HeaderCell>
          </Table.Row></Table.Header>
          <Table.Body>{rows.slice(offset, offset + SIZE).map(({ row, cell }) => (
            <Table.Row key={row.key}>
              <Table.Cell className="w-1/4 whitespace-normal break-words py-3">
                {row.productId
                  ? <Link className="font-medium text-ui-fg-interactive underline" to={`/products/${encodeURIComponent(row.productId)}`}>{row.name || "Без названия"}</Link>
                  : <span className="font-medium">{row.name || "Без названия"}</span>}
                <span className="block text-ui-fg-subtle">{[row.article, row.sku, ...row.properties.map(property => property.value)].filter(Boolean).join(" · ")}</span>
              </Table.Cell>
              <Table.Cell className="tabular-nums">{quantity(cell.incoming)}</Table.Cell>
              <Table.Cell className="tabular-nums">{quantity(cell.stocked)}</Table.Cell>
              <Table.Cell className="tabular-nums">{quantity(cell.reserved)}</Table.Cell>
              <Table.Cell className="w-1/3 whitespace-normal py-3">
                {cell.issues.length ? <ul className="list-disc space-y-0.5 pl-4 text-ui-fg-subtle">
                  {cell.issues.map(issue => <li key={issue}>{reasons[issue]}</li>)}
                </ul> : <Badge color={cell.status === "same" ? "grey" : "blue"}>{cell.status === "same" ? "Совпадает" : "Различается"}</Badge>}
              </Table.Cell>
            </Table.Row>
          ))}</Table.Body>
        </Table>
      </div>
      {!rows.length && <p className="px-6 py-4 text-sm text-ui-fg-subtle">Нет совпадений.</p>}
      <div className="flex flex-wrap items-center gap-3 px-6 py-4 text-sm">
        <Button size="small" variant="secondary" disabled={!current} onClick={() => setPage(current - 1)}>Назад</Button>
        <span>{rows.length ? `${offset + 1}–${Math.min(offset + SIZE, rows.length)} из ${rows.length}` : "0 строк"}</span>
        <Button size="small" variant="secondary" disabled={offset + SIZE >= rows.length} onClick={() => setPage(current + 1)}>Далее</Button>
      </div>
    </>}
  </div>
}
