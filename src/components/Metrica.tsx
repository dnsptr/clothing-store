"use client";

import Link from "next/link";
import Script from "next/script";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { analyticsPreference, initMetrica, metricaId, setAnalyticsPreference, subscribeAnalyticsPreference, trackMetricaHit } from "@/lib/metrica";
import styles from "./Metrica.module.css";

export function useAnalyticsPreference() {
  return useSyncExternalStore(subscribeAnalyticsPreference, analyticsPreference, () => null);
}

export default function Metrica() {
  const choice = useAnalyticsPreference();
  const [settings, setSettings] = useState(false);
  const pathname = usePathname();
  const lastHit = useRef("");
  useEffect(() => {
    const open = () => setSettings(true);
    window.addEventListener("mm-open-cookie-settings", open);
    return () => window.removeEventListener("mm-open-cookie-settings", open);
  }, []);
  useEffect(() => {
    if (choice !== "analytics" || pathname === "/order") { lastHit.current = ""; return; }
    if (!initMetrica()) return;
    if (!pathname || lastHit.current === pathname) return;
    lastHit.current = pathname;
    trackMetricaHit(pathname);
  }, [choice, pathname]);

  return <>
    {metricaId && pathname !== "/order" && choice === "analytics" && <Script id="mario-mikke-metrica" src="https://mc.yandex.ru/metrika/tag.js" strategy="afterInteractive" />}
    {(choice === null || settings) && <aside className={styles.banner} aria-label="Настройки cookie">
      <p>Сайт сохраняет корзину и избранное и поддерживает вход с помощью cookie и локального хранилища. {metricaId && "Аналитические cookie Яндекс.Метрики используются только с вашего согласия. "}<Link href="/info/cookies">Политика cookie</Link></p>
      <div className={styles.actions}>
        <button type="button" onClick={() => { setAnalyticsPreference("necessary"); setSettings(false); }}>{metricaId ? "Только необходимые" : "Понятно"}</button>
        {metricaId && <button type="button" onClick={() => { setAnalyticsPreference("analytics"); setSettings(false); }}>Разрешить аналитику</button>}
      </div>
    </aside>}
  </>;
}
