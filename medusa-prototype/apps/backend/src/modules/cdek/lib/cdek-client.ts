import { z } from "@medusajs/framework/zod";

import type { CdekProviderOptions } from "../config";
import {
  CDEK_TARIFF_PVZ,
} from "../provider-id";
import {
  cityCodeSchema,
  citySchema,
  createOrderInputSchema,
  deliveryPointSchema,
  errorResponseSchema,
  identifierSchema,
  orderDetailsSchema,
  orderResponseSchema,
  shipmentIdSchema,
  waybillSchema,
  packageSchema,
  supportedTariffCodeSchema,
  tariffResponseSchema,
  tokenResponseSchema,
} from "./cdek-schemas";
import type {
  CdekCity,
  CdekDeliveryPoint,
  CdekOrderResponse,
  CdekOrderPackage,
  CdekPackage,
} from "./cdek-schemas";

export type {
  CdekCity,
  CdekDeliveryPoint,
  CdekOrderResponse,
  CdekPackage,
} from "./cdek-schemas";

export interface CdekTariffResult {
  tariff_code: number;
  tariff_name: string;
  delivery_sum: number;
  period_min: number;
  period_max: number;
  delivery_date_min?: string;
  delivery_date_max?: string;
}

export interface CdekRecipient {
  name: string;
  phones: Array<{ number: string }>;
  email?: string;
}

export interface CdekOrderParams {
  orderNumber: string;
  tariffCode: number;
  shipmentPoint: string;
  recipient: CdekRecipient;
  packages: CdekOrderPackage[];
  deliveryPoint?: string;
  toAddress?: { cityCode: number; address: string };
  comment?: string;
}

export interface CdekOrderDetails {
  uuid: string;
  cdek_number?: string;
  status: string;
  status_name?: string;
  status_at?: string;
  cancellation_pending?: boolean;
}

function latest<T extends { date_time: string }>(history: T[]): T {
  return history.reduce((a, b) => Date.parse(b.date_time) > Date.parse(a.date_time) ? b : a);
}

export class CdekApiError extends Error {
  readonly name = "CdekApiError";

  constructor(
    message: string,
    readonly status?: number,
    readonly errors?: unknown,
  ) {
    super(message);
  }
}

function parseCarrierResponse<T>(schema: z.ZodType<T>, payload: unknown, operation: string): T {
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new CdekApiError(`CDEK ${operation} response is invalid`);
  return parsed.data;
}

function parseCarrierInput<T>(schema: z.ZodType<T>, value: unknown, operation: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new CdekApiError(`CDEK ${operation} request is invalid`);
  return parsed.data;
}

export class CdekClient {
  private cachedToken: string | null = null;
  private tokenExpiresAt = 0;
  private tokenPromise: Promise<string> | null = null;

  constructor(private readonly options: CdekProviderOptions) {}

  private async getAccessToken(): Promise<string> {
    if (this.cachedToken && Date.now() < this.tokenExpiresAt) return this.cachedToken;
    if (this.tokenPromise) return this.tokenPromise;

    this.tokenPromise = (async () => {
      try {
        const body = new URLSearchParams({
          grant_type: "client_credentials",
          client_id: this.options.clientId,
          client_secret: this.options.clientSecret,
        });
        const response = await fetch(`${this.options.apiBaseUrl}/oauth/token`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "MarioMikkeStore/1.0" },
          body: body.toString(),
          signal: AbortSignal.timeout(15_000),
        });
        const payload = await this.readPayload(response, "OAuth");
        if (!response.ok) {
          throw new CdekApiError(`CDEK OAuth failed with HTTP ${response.status}`, response.status, payload);
        }
        const token = parseCarrierResponse(tokenResponseSchema, payload, "OAuth");
        this.cachedToken = token.access_token;
        this.tokenExpiresAt = Date.now() + Math.max(10, token.expires_in - 60) * 1_000;
        return this.cachedToken;
      } finally {
        this.tokenPromise = null;
      }
    })();
    return this.tokenPromise;
  }

  private async readPayload(response: Response, operation: string): Promise<unknown> {
    const text = await response.text();
    try {
      return text ? JSON.parse(text) : null;
    } catch {
      throw new CdekApiError(`CDEK ${operation} returned non-JSON HTTP ${response.status}`, response.status);
    }
  }

  private async send(endpoint: string, init: RequestInit): Promise<Response> {
    let token = await this.getAccessToken();
    const url = `${this.options.apiBaseUrl}${endpoint}`;
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    headers.set("Content-Type", "application/json");
    headers.set("User-Agent", "MarioMikkeStore/1.0");
    const send = () => fetch(url, { ...init, headers, redirect: "error", signal: AbortSignal.timeout(15_000) });
    let response = await send();
    if (response.status === 401) {
      this.cachedToken = null;
      this.tokenExpiresAt = 0;
      token = await this.getAccessToken();
      headers.set("Authorization", `Bearer ${token}`);
      response = await send();
    }
    return response;
  }

  private async request(endpoint: string, init: RequestInit = {}): Promise<unknown> {
    const response = await this.send(endpoint, init);
    const payload = await this.readPayload(response, endpoint);
    if (!response.ok) {
      const error = errorResponseSchema.safeParse(payload);
      const message = error.success
        ? error.data.errors?.[0]?.message ?? error.data.message ?? "CDEK request failed"
        : "CDEK request failed";
      throw new CdekApiError(`CDEK request to ${endpoint} failed (${response.status}): ${message}`, response.status, payload);
    }
    return payload;
  }

  async searchCities(query: string, limit = 20): Promise<CdekCity[]> {
    const trimmed = query.trim();
    if (!trimmed) return [];
    const size = parseCarrierInput(z.number().int().positive().max(100), limit, "city search");
    const queryParams = new URLSearchParams({ city: trimmed, country_codes: "RU", size: String(size), lang: "rus" });
    return parseCarrierResponse(z.array(citySchema).max(1_000), await this.request(`/location/cities?${queryParams.toString()}`), "city search");
  }

  async getDeliveryPoints(cityCode: number, type?: "PVZ" | "POSTAMAT" | "ALL"): Promise<CdekDeliveryPoint[]> {
    const destinationCityCode = parseCarrierInput(cityCodeSchema, cityCode, "delivery point search");
    const params = new URLSearchParams({ city_code: String(destinationCityCode), is_handout: "true", lang: "rus" });
    if (type && type !== "ALL") params.set("type", type);
    return parseCarrierResponse(z.array(deliveryPointSchema).max(1_000), await this.request(`/deliverypoints?${params.toString()}`), "delivery point search");
  }

  async getReceptionPoints(cityCode: number, pointCode: string): Promise<CdekDeliveryPoint[]> {
    const city = parseCarrierInput(cityCodeSchema, cityCode, "reception point search");
    const code = parseCarrierInput(identifierSchema, pointCode, "reception point search");
    const params = new URLSearchParams({
      city_code: String(city), code, type: "PVZ", is_reception: "true", lang: "rus",
    });
    return parseCarrierResponse(
      z.array(deliveryPointSchema).max(1_000),
      await this.request(`/deliverypoints?${params.toString()}`),
      "reception point search",
    );
  }

  async calculateTariff(params: { toCityCode: number; tariffCode: number; fromCityCode?: number; packages: CdekPackage[] }): Promise<CdekTariffResult> {
    const toCityCode = parseCarrierInput(cityCodeSchema, params.toCityCode, "tariff");
    const fromCityCode = parseCarrierInput(cityCodeSchema, params.fromCityCode ?? this.options.fromCityCode, "tariff");
    const tariffCode = parseCarrierInput(supportedTariffCodeSchema, params.tariffCode, "tariff");
    const packages = parseCarrierInput(z.array(packageSchema).min(1).max(100), params.packages, "tariff");
    const now = new Date(Date.now() + 3 * 60 * 60 * 1_000);
    const pad = (value: number) => String(value).padStart(2, "0");
    const date = `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())}T${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())}:${pad(now.getUTCSeconds())}+0300`;
    const response = parseCarrierResponse(tariffResponseSchema, await this.request("/calculator/tariff", {
      method: "POST",
      body: JSON.stringify({ date, type: 1, currency: 1, lang: "rus", tariff_code: tariffCode, from_location: { code: fromCityCode }, to_location: { code: toCityCode }, packages }),
    }), "tariff");
    const tariffName = tariffCode === CDEK_TARIFF_PVZ
      ? "СДЭК — Доставка в пункт выдачи (ПВЗ)"
      : "СДЭК — Курьерская доставка до двери";
    return { tariff_code: tariffCode, tariff_name: tariffName, delivery_sum: response.delivery_sum, period_min: response.period_min, period_max: response.period_max, delivery_date_min: response.delivery_date_range?.min, delivery_date_max: response.delivery_date_range?.max };
  }

  async createOrder(params: CdekOrderParams): Promise<CdekOrderResponse> {
    const order = parseCarrierInput(createOrderInputSchema, params, "order creation");
    const response = parseCarrierResponse(orderResponseSchema, await this.request("/orders", {
      method: "POST",
      body: JSON.stringify({
        type: 1,
        number: order.orderNumber,
        tariff_code: order.tariffCode,
        shipment_point: order.shipmentPoint,
        delivery_recipient_cost: { value: 0 },
        sender: { name: "ИП Заманов Рауф Рафикович" },
        recipient: order.recipient,
        packages: order.packages,
        ...(order.deliveryPoint ? { delivery_point: order.deliveryPoint } : {}),
        ...(order.toAddress ? { to_location: { code: order.toAddress.cityCode, address: order.toAddress.address } } : {}),
        ...(order.comment ? { comment: order.comment } : {}),
      }),
    }), "order creation");
    const rejectedRequest = response.requests.find((request) => request.state !== "ACCEPTED");
    const acceptedRequest = response.requests.some((request) => request.state === "ACCEPTED");
    if (!acceptedRequest || rejectedRequest) {
      throw new CdekApiError(`CDEK rejected order creation${rejectedRequest ? `: ${rejectedRequest.state}` : ""}`, undefined, response);
    }
    return response;
  }

  async getOrder(uuid: string): Promise<CdekOrderDetails> {
    const orderUuid = parseCarrierInput(shipmentIdSchema, uuid, "order status");
    const response = parseCarrierResponse(orderDetailsSchema, await this.request(`/orders/${encodeURIComponent(orderUuid)}`), "order status");
    if (response.entity.uuid !== orderUuid) throw new CdekApiError("CDEK returned a different shipment");
    const current = latest(response.entity.statuses);
    return { uuid: response.entity.uuid, cdek_number: response.entity.cdek_number,
      status: current.code, status_name: current.name, status_at: current.date_time,
      cancellation_pending: response.requests?.some((r) => r.type === "DELETE" && r.state === "ACCEPTED") };
  }

  async registerCustomerReturn(uuid: string, tariff: number): Promise<string> {
    const original = parseCarrierInput(shipmentIdSchema, uuid, "customer return");
    const tariff_code = parseCarrierInput(z.number().int().positive(), tariff, "return tariff");
    const result = parseCarrierResponse(orderResponseSchema, await this.request(`/orders/${original}/clientReturn`, {
      method: "POST", body: JSON.stringify({ tariff_code }),
    }), "customer return");
    if (result.requests.some(r => !["ACCEPTED", "SUCCESSFUL"].includes(r.state) ||
      (Array.isArray(r.errors) && r.errors.length))) throw new CdekApiError("CDEK rejected return");
    const related = z.array(z.object({ type: z.string(), uuid: shipmentIdSchema })).optional().parse(result.related_entities);
    const returns = related?.filter(item => item.type === "return_order" && item.uuid !== original) ?? [];
    if (returns.length > 1 || (result.entity.uuid === original && !returns.length) ||
      (result.entity.uuid !== original && returns.length && returns[0].uuid !== result.entity.uuid)) {
      throw new CdekApiError("Ambiguous return identity");
    }
    return parseCarrierResponse(shipmentIdSchema, result.entity.uuid === original ? returns[0].uuid : result.entity.uuid, "return order");
  }

  async cancelOrder(uuid: string): Promise<void> {
    const order = await this.getOrder(uuid);
    if (order.status === "REMOVED") return;
    if (order.status !== "CREATED") throw new CdekApiError("CDEK order is not cancellable");
    if (!order.cancellation_pending) {
      const result = parseCarrierResponse(orderResponseSchema,
        await this.request(`/orders/${uuid}`, { method: "DELETE" }), "order deletion");
      if (result.entity.uuid !== uuid || result.requests.some((r) =>
        r.type !== "DELETE" || !["ACCEPTED", "SUCCESSFUL"].includes(r.state) || (Array.isArray(r.errors) && r.errors.length))) {
        throw new CdekApiError("CDEK rejected cancellation");
      }
      if (result.requests.every((r) => r.state === "SUCCESSFUL")) return;
    }
    // A 202 acknowledges the request only. Never release inventory on that alone.
    for (const delay of [350, 800]) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      if ((await this.getOrder(uuid)).status === "REMOVED") return;
    }
    throw new CdekApiError("CDEK cancellation is not confirmed");
  }

  async createWaybill(uuid: string): Promise<string> {
    const order_uuid = parseCarrierInput(shipmentIdSchema, uuid, "waybill");
    const result = parseCarrierResponse(orderResponseSchema, await this.request("/print/orders", {
      method: "POST", body: JSON.stringify({ orders: [{ order_uuid }], copy_count: 2 }),
    }), "waybill");
    if (result.requests.some((r) => !["ACCEPTED", "SUCCESSFUL"].includes(r.state))) {
      throw new CdekApiError("CDEK rejected waybill");
    }
    return parseCarrierResponse(shipmentIdSchema, result.entity.uuid, "waybill");
  }

  async readWaybill(uuid: string, printId: string): Promise<Buffer | "pending" | "expired"> {
    const id = parseCarrierInput(shipmentIdSchema, printId, "waybill");
    const path = `/print/orders/${id}`;
    const { entity } = parseCarrierResponse(waybillSchema, await this.request(path), "waybill");
    if (entity.uuid !== id || entity.orders[0]?.order_uuid !== uuid) {
      throw new CdekApiError("CDEK returned a different waybill");
    }
    const state = latest(entity.statuses).code;
    if (state === "REMOVED" || state === "INVALID") return "expired";
    if (state === "ACCEPTED" || state === "PROCESSING") return "pending";
    if (state !== "READY") throw new CdekApiError("Unknown CDEK print status");
    // Never follow a URL supplied in carrier data with our bearer token.
    const response = await this.send(`${path}.pdf`, { headers: { Accept: "application/pdf" } });
    if (!response.ok || !response.body) throw new CdekApiError("CDEK PDF unavailable");
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 10 * 1024 * 1024) {
        await reader.cancel();
        throw new CdekApiError("CDEK PDF too large");
      }
      chunks.push(value);
    }
    const pdf = Buffer.concat(chunks);
    if (!pdf.subarray(0, 5).equals(Buffer.from("%PDF-"))) throw new CdekApiError("Invalid CDEK PDF");
    return pdf;
  }
}
