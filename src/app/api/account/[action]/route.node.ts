import { isIP } from "node:net";
import { NextRequest, NextResponse } from "next/server";
import { AccountError } from "@/lib/account";
import { createAccountService } from "@/lib/account-server";

const COOKIE = "mm_customer_session";
const cookieOptions = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/", maxAge: 86400 };
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };
type Context = { params: Promise<{ action: string }> };
const service = createAccountService();

function reply(value: unknown, status = 200) { return NextResponse.json(value, { status, headers }); }
function sessionReply(value: Record<string, unknown>, status = 200) {
  return reply({ ...value, ...(service.emailCodeEnabled ? { emailCodeEnabled: true } : {}) }, status);
}
function failure(error: unknown, respond: typeof sessionReply = reply) {
  return respond({ message: error instanceof AccountError ? error.message : "Не удалось выполнить запрос. Попробуйте ещё раз." }, error instanceof AccountError ? error.status : 500);
}
function clearCookie(response: NextResponse) { response.cookies.set(COOKIE, "", { ...cookieOptions, maxAge: 0 }); return response; }

function isSameOrigin(request: NextRequest): boolean {
  if (request.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host || /[\\/?#@,%\s]/.test(host)) return false;
  try {
    const source = new URL(origin);
    if (source.protocol !== "https:" && (process.env.NODE_ENV === "production" || source.protocol !== "http:")) return false;
    if (source.origin !== origin) return false;
    // NextURL can describe the internal HTTP listener behind a TLS proxy.
    // Compare the actual Host authority; forwarded headers are not trusted.
    return source.origin === new URL(`${source.protocol}//${host}`).origin;
  } catch {
    return false;
  }
}

function accountClientIp(request: NextRequest): string {
  // Only enable this behind a loopback-only listener with Caddy overwriting the header.
  const ip = process.env.TRUST_STOREFRONT_CADDY === "1"
    ? request.headers.get("x-storefront-client-ip")
    : process.env.VERCEL === "1" ? request.headers.get("x-forwarded-for") : null;
  return ip && !ip.includes("%") && isIP(ip) ? ip : "127.0.0.1";
}

async function accountBody(request: NextRequest): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let size = 0;
  let body = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return body + decoder.decode();
      size += value.byteLength;
      if (size > 4096) {
        void reader.cancel().catch(() => {});
        throw new AccountError("Слишком большой запрос.", 413);
      }
      body += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export async function GET(request: NextRequest, context: Context) {
  const { action } = await context.params;
  if (!["session", "orders", "addresses", "favorites", "returns"].includes(action)) return reply({ message: "Страница не найдена." }, 404);
  const token = request.cookies.get(COOKIE)?.value;
  if (action === "favorites" && !token) return reply({ owner: null, products: [] });
  if (!token) return action === "session" ? sessionReply({ customer: null }) : reply({ message: "Необходимо войти в личный кабинет." }, 401);
  try {
    if (action === "favorites") return reply(await service.favorites(token));
    if (action === "session") return sessionReply({ customer: await service.customer(token) });
    if (action === "returns") return reply(await service.returns(token, request.nextUrl.searchParams.get("order_id") || ""));
    const offset = Number(request.nextUrl.searchParams.get("offset") || 0);
    return reply(action === "addresses" ? await service.addresses(token, offset) : await service.orders(token, offset));
  } catch (error) {
    if (error instanceof AccountError && error.status === 401) return clearCookie(action === "session" ? sessionReply({ customer: null }) : failure(error));
    return failure(error, action === "session" ? sessionReply : reply);
  }
}

export async function POST(request: NextRequest, context: Context) {
  const { action } = await context.params;
  if (!["login", "register", "request-code", "request-reset", "reset", "request-change", "change-email", "logout", "profile", "cart", "save-address", "remove-address", "favorites", "returns"].includes(action)) return reply({ message: "Страница не найдена." }, 404);
  const codeAction = ["request-code", "request-reset", "reset", "request-change", "change-email"].includes(action);
  const verifiedRegistration = action === "register" && service.emailCodeEnabled;
  if (!isSameOrigin(request)) return reply({ message: "Недопустимый источник запроса." }, 403);
  if (codeAction && !service.emailCodeEnabled) return reply({ message: "Страница не найдена." }, 404);
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return reply({ message: "Ожидается JSON." }, 415);
  try {
    const raw = await accountBody(request);
    let body: Record<string, unknown>;
    try { body = JSON.parse(raw); } catch { return reply({ message: "Некорректный запрос." }, 400); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return reply({ message: "Некорректный запрос." }, 400);
    if (action === "logout") return clearCookie(reply({ success: true }));
    if (action === "request-code" || action === "request-reset") return reply(await service.requestCode(body, accountClientIp(request), action === "request-reset"));
    if (action === "reset") return clearCookie(reply(await service.resetPassword(body, accountClientIp(request))));
    if (action === "login" || action === "register") {
      const { token, customer } = action === "login" ? await service.login(body) : await service.register(body, accountClientIp(request));
      const response = reply({ customer });
      response.cookies.set(COOKIE, token, cookieOptions);
      return response;
    }
    const token = request.cookies.get(COOKIE)?.value;
    if (action === "cart") {
      return reply(await service.cart(token, body));
    }
    if (!token) return reply({ message: "Необходимо войти в личный кабинет." }, 401);
    if (action === "request-change" || action === "change-email") {
      const confirm = action === "change-email";
      const result = reply(await service.changeEmail(token, body, accountClientIp(request), confirm));
      return confirm ? clearCookie(result) : result;
    }
    if (action === "favorites") return reply(await service.favorites(token, body));
    if (action === "returns") return reply(await service.returns(token, typeof body.order_id === "string" ? body.order_id : "", body));
    if (action === "save-address") return reply(await service.saveAddress(token, body));
    if (action === "remove-address") return reply(await service.removeAddress(token, body));
    return reply({ customer: await service.profile(token, body) });
  } catch (error) {
    return !codeAction && !verifiedRegistration && error instanceof AccountError && error.status === 401 ? clearCookie(failure(error)) : failure(error);
  }
}
