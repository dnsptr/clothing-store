"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { accountRequest, type AccountOrder } from "../../lib/account";
import styles from "./returns.module.css";

const reasons = { size: "Не подошёл размер", fit: "Не подошёл фасон", defect: "Обнаружен дефект", wrong: "Пришёл другой товар", other: "Другая причина" };
const statuses = {
  requested: "На рассмотрении", approved: "Согласовано", booking: "Проверяем отправку СДЭК",
  booked: "Ожидаем номер накладной", waybill: "Накладная готова", received: "Магазин принял вещи",
  refunded: "Банк подтвердил возврат", declined: "Заявка отклонена",
};
type ReturnList = {
  available: { id: string; quantity: number }[];
  cases: {
    id: string; created_at: string; method: "store" | "cdek"; status: keyof typeof statuses;
    items: { id: string; title: string; quantity: number; reason: keyof typeof reasons }[];
    message?: string; amount?: number; number?: string;
  }[];
};

export default function OrderReturns({ order }: { order: AccountOrder }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<ReturnList>();
  const [checked, setChecked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const last = useRef<{ body: string; key: string } | null>(null);

  async function load() {
    setBusy(true);
    setError("");
    try {
      const result = await accountRequest<ReturnList>("returns?order_id=" + encodeURIComponent(order.id));
      setData(result);
      setChecked([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить возвраты.");
    } finally { setBusy(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !checked.length) return;
    const values = new FormData(event.currentTarget);
    const items = checked.map(id => ({ id, quantity: Number(values.get("qty-" + id)), reason: values.get("reason-" + id) }));
    const body = { order_id: order.id, method: values.get("method"), items };
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const encoded = JSON.stringify(body);
      if (last.current?.body !== encoded) last.current = { body: encoded, key: crypto.randomUUID() };
      await accountRequest("returns", { ...body, key: last.current.key });
      // Reuse a key only until the server confirms the submission. Two identical units
      // can be returned separately, even without leaving the order details.
      last.current = null;
      setNotice("Заявка принята. Дождитесь инструкций магазина перед отправкой.");
      setData(undefined);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось отправить заявку.");
    } finally { setBusy(false); }
  }

  return <section className={styles.panel}>
    <button className={styles.toggle} type="button" aria-expanded={open} disabled={busy}
      onClick={() => { setOpen(!open); if (!open) { setNotice(""); void load(); } }}>
      Возвраты по заказу <span aria-hidden>{open ? "−" : "+"}</span>
    </button>
    {open && <div className={styles.stack} aria-busy={busy}>
      {notice && <p role="status">{notice}</p>}
      {busy && <p role="status">Обновляем…</p>}
      {error && <p role="alert">{error}</p>}
      {data?.cases.map(row => <article key={row.id} className={styles.card}>
        <strong>{statuses[row.status]}</strong> · {new Date(row.created_at).toLocaleDateString("ru-RU")}
        {row.items.map(i => <p key={i.id}>{i.title} × {i.quantity} · {reasons[i.reason]}</p>)}
        <p>{row.method === "store" ? "В магазине" : "Через СДЭК"}{row.number && " · Обратная накладная №" + row.number}</p>
        {row.message && ["approved", "booking", "booked", "waybill", "declined"].includes(row.status) && <p>{row.message}</p>}
        {row.status === "waybill" && <p>Покажите номер накладной сотруднику СДЭК.</p>}
        {row.amount != null && <p>{(row.amount / 100).toLocaleString("ru-RU")} ₽ · Срок зачисления зависит от вашего банка.</p>}
      </article>)}
      {data && (data.available.length ? <form onSubmit={submit}>
        <fieldset className={styles.stack} disabled={busy}>
          <legend>Оформить возврат</legend>
          {data.available.map(({ id, quantity }) => {
            const item = order.items.find(i => i.id === id);
            if (!item) return null;
            const selected = checked.includes(id);
            return <div key={id} className={styles.line}>
              <label><input type="checkbox" checked={selected} onChange={() => setChecked(selected ? checked.filter(value => value !== id) : [...checked, id])} />
                {[item.title, item.variant_title].filter(Boolean).join(" · ")}</label>
              {selected && <div className={styles.fields}>
                <label>Количество<input name={"qty-" + id} type="number" min={1} max={quantity} required defaultValue={1} /></label>
                <label>Причина<select name={"reason-" + id} required defaultValue="">
                  <option value="" disabled>Выберите причину</option>
                  {Object.entries(reasons).map(([key, title]) => <option value={key} key={key}>{title}</option>)}
                </select></label>
              </div>}
            </div>;
          })}
          <label>Как удобнее вернуть вещи?
            <select name="method" required defaultValue="">
              <option value="" disabled>Выберите способ</option>
              <option value="cdek">Через СДЭК</option><option value="store">В магазине</option>
            </select>
          </label>
          <p>Магазин подтвердит способ возврата и пришлёт инструкции. Деньги вернут после приёмки и проверки вещей.</p>
          <button type="submit" className={styles.submit} disabled={!checked.length || checked.length > 20}>Отправить заявку</button>
          {checked.length > 20 && <p role="alert">В одной заявке может быть до 20 позиций.</p>}
        </fieldset>
      </form> : <p>Нет доступных позиций. Здесь появятся полученные вещи, для которых ещё не оформлен возврат.</p>)}
      <div className={styles.links}>
        <button type="button" disabled={busy} onClick={() => { setNotice(""); void load(); }}>Обновить список</button>
        <Link href="/info/contacts">Связаться с магазином</Link>
      </div>
    </div>}
  </section>;
}
