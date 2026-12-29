import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

type ReturnKey = { receiptSnapshotSecret: string; terminalKey: string };

// Separate key and terminal scope. The URL grants no cart access or payment actions.
function key(options: ReturnKey) {
  return Buffer.from(hkdfSync("sha256", Buffer.from(options.receiptSnapshotSecret, "base64"),
    options.terminalKey, "tbank/payment-return/v1", 32));
}

export function issuePaymentReturn(options: ReturnKey, cartId: string, sessionId: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(options), iv);
  const payload = JSON.stringify([cartId, sessionId, Date.now() + 60 * 60_000]);
  const ciphertext = Buffer.concat([cipher.update(payload, "utf8"), cipher.final()]);
  return Buffer.concat([iv, ciphertext, cipher.getAuthTag()]).toString("base64url");
}

export function openPaymentReturn(options: ReturnKey, token: unknown) {
  if (typeof token !== "string" || !/^[\w-]{64,180}$/.test(token)) return null;
  const bytes = Buffer.from(token, "base64url");
  if (bytes.toString("base64url") !== token) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key(options), bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(-16));
    const payload = Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]);
    const [cartId, sessionId, expiresAt] = JSON.parse(payload.toString("utf8"));
    if (typeof cartId !== "string" || typeof sessionId !== "string" ||
        !sessionId || !cartId || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) return null;
    return { cartId, sessionId };
  } catch {
    return null;
  }
}

export function paymentReturnUrl(base: string | undefined, token: string) {
  if (!base) return undefined;
  const url = new URL(base);
  url.searchParams.set("mm_return", token);
  if (url.href.length > 250 || token.length > 180) throw new Error("T-Bank return URL too long");
  return url.href;
}
