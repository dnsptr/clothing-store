type Consent = "analytics" | "necessary";
type CounterCommand = (id: number, command: string, ...args: unknown[]) => void;
declare global {
  interface Window {
    ym?: CounterCommand & { a?: Parameters<CounterCommand>[]; l?: number };
    mmEcommerce?: unknown[];
    [key: `disableYaCounter${number}`]: boolean | undefined;
  }
}

const key = "mm-analytics-consent-v1";
const preferenceEvent = "mm-analytics-preference";
const configuredId = process.env.NEXT_PUBLIC_YANDEX_METRIKA_ID ?? "";
export const metricaId = /^[1-9]\d{0,14}$/.test(configuredId) ? Number(configuredId) : null;
let sessionChoice: Consent | null = null;
let initialized = false;

export function analyticsPreference(): Consent | null {
  if (typeof window === "undefined") return null;
  if (sessionChoice) return sessionChoice;
  try {
    const stored = window.localStorage.getItem(key);
    if (stored === "analytics" || stored === "necessary") return stored;
  } catch { /* Storage can be blocked. */ }
  return null;
}

function syncCounterPreference() {
  if (!metricaId) return;
  const browser = window;
  const enabled = analyticsPreference() === "analytics";
  browser[`disableYaCounter${metricaId}`] = !enabled;
  if (!enabled) browser.mmEcommerce?.splice(0);
}

export function setAnalyticsPreference(choice: Consent) {
  sessionChoice = choice;
  try { window.localStorage.setItem(key, choice); } catch { /* Keep the choice for this tab. */ }
  syncCounterPreference();
  window.dispatchEvent(new Event(preferenceEvent));
}

export function subscribeAnalyticsPreference(update: () => void) {
  const handleStorage = (event: StorageEvent) => {
    if (event.key !== key && event.key !== null) return;
    sessionChoice = null;
    syncCounterPreference();
    update();
  };
  window.addEventListener("storage", handleStorage);
  window.addEventListener(preferenceEvent, update);
  return () => {
    window.removeEventListener("storage", handleStorage);
    window.removeEventListener(preferenceEvent, update);
  };
}

export function initMetrica(): boolean {
  if (!metricaId || typeof window === "undefined" || analyticsPreference() !== "analytics") return false;
  try {
    syncCounterPreference();
    if (initialized) return true;
    if (!window.ym) {
      const queue: NonNullable<Window["ym"]> = (...args) => { (queue.a ??= []).push(args); };
      queue.l = Date.now();
      window.ym = queue;
    }
    window.mmEcommerce ??= [];
    window.ym(metricaId, "init", { ecommerce: "mmEcommerce", defer: true, clickmap: false, trackLinks: false, webvisor: false, disableYtm: true });
    initialized = true;
    return true;
  } catch {
    return false;
  }
}

export function trackMetricaHit(path: string) {
  if (!metricaId || typeof window === "undefined" || !initialized || analyticsPreference() !== "analytics") return;
  const cleanPath = path.split(/[?#]/, 1)[0];
  if (!cleanPath.startsWith("/") || cleanPath.startsWith("//") || /^\/(?:account|checkout|api|order)(?:\/|$)/.test(cleanPath)) return;
  try { window.ym?.(metricaId, "hit", new URL(cleanPath, window.location.origin).href, { referer: "" }); } catch { /* Analytics must not interrupt navigation. */ }
}

export function trackCheckoutStart() {
  if (!metricaId || !initMetrica()) return false;
  try { window.ym?.(metricaId, "reachGoal", "checkout_start"); return true; } catch { return false; }
}

export function trackMetricaProduct(action: "detail" | "add", product: { id: string; name: string; price: number; category?: string; quantity?: number }) {
  if (!product.id || !product.name || !Number.isFinite(product.price) || product.price < 0 || !initMetrica()) return false;
  try {
    window.mmEcommerce?.push({ ecommerce: {
      currencyCode: "RUB",
      [action]: { products: [{ id: product.id, name: product.name, price: product.price, category: product.category,
        ...(action === "add" ? { quantity: product.quantity ?? 1 } : {}) }] },
    } });
    return true;
  } catch { return false; }
}
