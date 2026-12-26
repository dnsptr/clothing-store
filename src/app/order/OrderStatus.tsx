"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import ShipmentProgress from "@/components/ShipmentProgress";
import { parseShipment, type Shipment } from "@/lib/account";
import { medusaRequest } from "@/lib/medusa";
import styles from "./order.module.css";

type Order = { display_id: number; status: string; shipments: Shipment[] };

export default function OrderStatus() {
  const [order, setOrder] = useState<Order>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [round, setRound] = useState(0);
  const token = useRef("");
  useEffect(() => {
    function onLinkChange() {
      setOrder(undefined);
      setError("");
      setLoading(true);
      setRound(r => r + 1);
    }
    window.addEventListener("hashchange", onLinkChange);
    return () => window.removeEventListener("hashchange", onLinkChange);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const raw = location.hash ? location.hash.slice(1) : history.state?.trackingToken;
    token.current = typeof raw === "string" && /^[\w-]{64,256}$/.test(raw) ? raw : "";
    if (location.hash) history.replaceState({ ...history.state, trackingToken: token.current }, "", location.pathname);
    async function read() {
      try {
        if (!token.current) throw new Error();
        const result = await medusaRequest<Order>("/store/order-tracking", {
          method: "POST", body: { token: token.current },
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        });
        if (!Number.isSafeInteger(result.display_id) || !Array.isArray(result.shipments)) throw new Error();
        if (!controller.signal.aborted) setOrder({
          display_id: result.display_id, status: result.status,
          shipments: result.shipments.map(parseShipment).filter((entry): entry is Shipment => !!entry),
        });
      } catch {
        if (!controller.signal.aborted) {
          setOrder(undefined);
          setError("Не удалось открыть заказ. Проверьте соединение или откройте ссылку из последнего письма. Ссылка действует 30 дней.");
        }
      } finally { if (!controller.signal.aborted) setLoading(false); }
    }
    void read();
    return () => controller.abort();
  }, [round]);

  return <main className={styles.page}>
    <h1>{order ? "Заказ № " + order.display_id : "Статус заказа"}</h1>
    {order && <>
      {order.status === "canceled" ? <p>Заказ отменён</p> : order.status === "completed" ? <p>Заказ выполнен</p> :
        !order.shipments.length && <p>Заказ оформлен. Когда появится информация о доставке, вы увидите её здесь.</p>}
      {order.shipments.map((shipment, i) => <ShipmentProgress key={i} shipment={shipment} />)}
    </>}
    {error && <p role="alert">{error}</p>}
    {loading && <p role="status">Проверяем статус…</p>}
    <div className={styles.actions}>
      {(order || error) && <button type="button" disabled={loading} onClick={() => { setError(""); setLoading(true); setRound(r => r + 1); }}>Обновить</button>}
      <Link href="/account#orders">Мои заказы</Link>
      <Link href="/info/contacts">Связаться с магазином</Link>
    </div>
  </main>;
}
