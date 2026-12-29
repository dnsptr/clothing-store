import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

// Separate purpose and key from bank return tokens. No order IDs or email addresses in clear text.
function trackingKey() {
  const secret = process.env.ORDER_TRACKING_SECRET || process.env.JWT_SECRET;
  if (!secret || secret.trim().length < 32) return null;
  return Buffer.from(hkdfSync("sha256", secret, "", "store/order-tracking/v1", 32));
}

export function issueTrackingToken(id: string) {
  const key = trackingKey();
  if (!key || !/^order_[\w-]{1,100}$/.test(id)) return null;
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const body = JSON.stringify([id, Date.now() + 30 * 86400_000]);
  return Buffer.concat([nonce, cipher.update(body, "utf8"), cipher.final(), cipher.getAuthTag()]).toString("base64url");
}

export function readTrackingToken(token: unknown): string | null {
  const key = trackingKey();
  if (!key || typeof token !== "string" || !/^[\w-]{64,256}$/.test(token)) return null;
  const bytes = Buffer.from(token, "base64url");
  if (bytes.toString("base64url") !== token) return null;
  try {
    const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
    cipher.setAuthTag(bytes.subarray(-16));
    const [id, expires] = JSON.parse(Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString("utf8"));
    return typeof id === "string" && /^order_[\w-]{1,100}$/.test(id) && Number.isSafeInteger(expires) && expires > Date.now() ? id : null;
  } catch { return null; }
}

export function trackingUrl(orderId: string): string | undefined {
  const token = issueTrackingToken(orderId);
  if (!token || !process.env.STOREFRONT_URL) return;
  try {
    const url = new URL("/order", process.env.STOREFRONT_URL);
    if (url.protocol !== "https:" || url.username || url.password) return;
    url.hash = token;
    return url.href;
  } catch { return; }
}
