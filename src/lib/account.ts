export interface AccountCustomer {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  phone: string;
}

export interface Shipment {
  carrier: "cdek" | "yandex" | "pickup";
  store?: string;
  status: string;
  stage?: string;
  checked_at?: string;
  number?: string;
  url?: string;
}

export function parseShipment(value: unknown): Shipment | null {
  if (!value || typeof value !== "object") return null;
  const { carrier, status, stage, checked_at, number, url, store } = value as Record<string, unknown>;
  if ((carrier !== "cdek" && carrier !== "yandex" && carrier !== "pickup") || typeof status !== "string" || !status.trim() || status.length > 100) return null;
  const active = !["cancelled", "returned", "returning"].includes(String(stage));
  return {
    carrier, status,
    ...(active && carrier === "pickup" && typeof store === "string" && store.length <= 500 ? { store } : {}),
    ...(typeof stage === "string" && /^[a-z]{1,16}$/.test(stage) ? { stage } : {}),
    ...(typeof checked_at === "string" && Number.isFinite(Date.parse(checked_at)) ? { checked_at } : {}),
    ...(active && carrier === "cdek" && typeof number === "string" && /^\d{1,30}$/.test(number) ? { number } : {}),
    ...(active && carrier === "yandex" && typeof url === "string" && /^https:\/\/dostavka\.yandex\.ru\/route\/[\w-]{1,200}$/.test(url) ? { url } : {}),
  };
}

export interface AccountOrder {
  id: string;
  display_id: number;
  created_at: string;
  status: string;
  total: number;
  currency_code: string;
  shipping_total: number | null;
  discount_total: number | null;
  shipping_methods: string[];
  shipments?: Shipment[];
  items: { id: string; product_id?: string; variant_id?: string; title: string; variant_title: string; quantity: number; unit_price: number; total: number | null }[];
}

export interface AccountAddress {
  id: string;
  address_name: string;
  first_name: string;
  last_name: string;
  phone: string;
  postal_code: string;
  city: string;
  address_1: string;
  address_2: string;
  country_code: string;
}

export class AccountError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
    this.name = "AccountError";
  }
}

export async function accountRequest<T>(action: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try { response = await fetch(`/api/account/${action}`, {
    method: body === undefined ? "GET" : "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal,
  }); } catch (error) {
    if (signal?.aborted) throw error;
    throw new AccountError("Не удалось связаться с сервером. Проверьте подключение и попробуйте ещё раз.", 503);
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new AccountError(data?.message || "Не удалось выполнить запрос. Попробуйте ещё раз.", response.status);
  if (!data || typeof data !== "object") throw new AccountError("Не удалось получить данные. Попробуйте ещё раз.", 502);
  return data as T;
}
