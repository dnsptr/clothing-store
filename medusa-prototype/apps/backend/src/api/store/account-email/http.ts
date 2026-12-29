import { createHash, timingSafeEqual } from "node:crypto";
import { isIP, SocketAddress } from "node:net";
import { errorHandler, getHttpResponseFromError } from "@medusajs/framework/http";
import type {
  MedusaNextFunction, MedusaRequest, MedusaResponse,
} from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";

const email = z.string().max(254)
  .refine((value) => !/[\r\n]/.test(value)).transform((value) => value.trim().toLowerCase())
  .pipe(z.string().email());
export const RequestCode = z.object({ email }).strict();
const name = z.string().trim().max(80).refine((value) => !value.includes("\0"));
export const VerifyCode = z.object({
  email,
  code: z.string().length(6).regex(/^[0-9]{6}$/),
  password: z.string().min(8).max(128),
  consent: z.literal(true),
  first_name: name.refine((value) => value.length > 0),
  last_name: name.optional().default(""),
}).strict();

export const ResetPassword = z.union([RequestCode, VerifyCode.pick({ email: true, code: true, password: true })]);
const change = RequestCode.extend({ current: email, customer_id: z.string().min(1).max(128) });
export const ChangeEmail = z.union([change, change.extend({
  code: VerifyCode.shape.code, password: z.string().min(1).max(128),
})]);

export function authenticateAccountBridge(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "no-store");
  const secret = process.env.ACCOUNT_EMAIL_CODE_SECRET;
  if (!secret || secret.length < 32 || /[^!-~]/.test(secret)) {
    res.status(secret ? 503 : 401).json({ message: "Email registration unavailable" });
    return null;
  }
  const supplied = /^Bearer ([^\s]+)$/i.exec(req.get("authorization") ?? "")?.[1];
  if (!supplied || !timingSafeEqual(createHash("sha256").update(secret).digest(), createHash("sha256").update(supplied).digest())) {
    res.status(401).json({ message: "Unauthorized" });
    return null;
  }
  const address = req.get("x-account-client-ip") ?? "";
  const version = address.includes("%") ? 0 : isIP(address);
  if (!version) {
    res.status(401).json({ message: "Unauthorized" });
    return null;
  }
  const normalized = new SocketAddress({ address, family: version === 4 ? "ipv4" : "ipv6" }).address;
  const mapped = normalized.startsWith("::ffff:") ? normalized.slice(7) : "";
  if (version === 4) return { secret, ip: normalized };
  if (isIP(mapped) === 4) return { secret, ip: mapped };
  const mappedHex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(mapped);
  if (mappedHex) {
    const high = Number.parseInt(mappedHex[1], 16);
    const low = Number.parseInt(mappedHex[2], 16);
    return { secret, ip: `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}` };
  }
  // IPv6 privacy addresses rotate. Rate-limit an IPv6 /64, not individual hosts.
  const [prefix, suffix] = normalized.split("::");
  const groups = prefix ? prefix.split(":") : [];
  if (suffix !== undefined) {
    const right = suffix ? suffix.split(":") : [];
    const dotted = right.some((group) => group.includes(".")) ? 1 : 0;
    groups.push(...Array<string>(8 - groups.length - right.length - dotted).fill("0"), ...right);
  }
  return { secret, ip: groups.slice(0, 4).join(":") };
}

export function respondLimited(res: MedusaResponse, retryAfter: number) {
  res.setHeader("Retry-After", String(retryAfter));
  res.status(429).json({ message: "Too many requests" });
}

const defaultErrorHandler = errorHandler();
export function accountEmailErrorHandler(error: unknown, req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  // Body parsing and the Store publishable-key middleware can fail before the handler.
  if (req.method !== "POST" || !/^\/store\/account-email\/(request|verify|reset|change)\/?$/i.test(req.originalUrl.split("?", 1)[0])) {
    return defaultErrorHandler(error, req, res, next);
  }
  res.setHeader("Cache-Control", "no-store");
  const { statusCode } = getHttpResponseFromError(error);
  // Never log parser or provider exceptions (they can contain codes, passwords, or addresses).
  res.status(statusCode >= 500 ? 503 : statusCode).json({ message: "Email code request could not be processed" });
}

export function rejectNativeCustomerRegistration(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  if (!process.env.ACCOUNT_EMAIL_CODE_SECRET ||
    (req.params.actor_type && req.params.actor_type.toLowerCase() !== "customer")) return next();
  res.setHeader("Cache-Control", "no-store");
  res.status(403).json({ message: "Use a registration email code" });
}

