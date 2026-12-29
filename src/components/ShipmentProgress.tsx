"use client";

import { useState } from "react";
import Link from "next/link";
import type { Shipment } from "@/lib/account";
import styles from "./ShipmentProgress.module.css";

const steps = ["preparing", "transit", "ready", "delivered"];
const labels = ["Подготовка", "В пути", "В пункте выдачи", "Вручено"];
const format = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default function ShipmentProgress({ shipment }: { shipment: Shipment }) {
  const [copy, setCopy] = useState("Скопировать");
  const current = steps.indexOf(shipment.stage ?? "");
  const carrier = shipment.carrier === "pickup" ? "Самовывоз" : shipment.carrier === "cdek" ? "СДЭК" : "Яндекс Доставка";
  async function copyNumber() {
    try {
      await navigator.clipboard.writeText(shipment.number!);
      setCopy("Скопировано");
    } catch { setCopy("Выделите номер вручную"); }
  }
  return <section className={styles.shipment} aria-label={carrier}>
    <div className={styles.heading}><span>{carrier}</span><strong>{shipment.status}</strong></div>
    {current >= 0 && shipment.carrier !== "pickup" && <div className={styles.progress} role="img" aria-label={labels[current]}>
      {steps.map((step, index) => <i key={step} data-filled={index <= current} />)}
    </div>}
    {shipment.store && <p>{shipment.store}</p>}
    {shipment.stage === "ready" && shipment.carrier !== "pickup" && <p>Проверьте адрес и срок хранения в сообщении перевозчика.</p>}
    {shipment.stage === "attention" && <p>Нужна помощь с доставкой? <Link href="/info/contacts">Написать или позвонить</Link></p>}
    {shipment.number && <div className={styles.row}>
      <span>Трек № {shipment.number}</span>
      <button type="button" onClick={copyNumber} aria-live="polite">{copy}</button>
    </div>}
    {shipment.url && <a href={shipment.url} target="_blank" rel="noopener noreferrer">Отследить в Яндексе ↗</a>}
    {shipment.checked_at && <time dateTime={shipment.checked_at}>Проверено {format.format(new Date(shipment.checked_at))}</time>}
  </section>;
}
