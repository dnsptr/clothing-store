import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import type { Knex } from "@medusajs/framework/mikro-orm/knex";

const CHALLENGE = "account_email_challenge";
const RATE = "account_email_rate";
const HOUR = 3_600;
const TTL = 600;
const RESEND = 60;
const MAX_FAILURES = 5;

function hmac(secret: string, use: string, value: string) {
  return createHmac("sha256", secret).update(use).update("\0").update(value).digest("hex");
}

function digestCode(secret: string, id: string, nonce: string, code: string) {
  return hmac(secret, "challenge:code", `${id}:${nonce}:${code}`);
}

function sameDigest(a: string, b: string) {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

class RateLimited extends Error {
  constructor(readonly retryAfter: number) { super("Account email rate limit"); }
}

interface Challenge {
  id: string;
  nonce: string;
  digest: string;
  resend_at: Date;
  expires_at: Date;
  consumed_at: Date | null;
  failures: number;
}

type Throttled = { kind: "limited"; retryAfter: number };

async function takeQuota(tx: Knex.Transaction, id: string, seconds: number, limit: number) {
  const { rows } = await tx.raw<{ rows: { id: string }[] }>(
    `insert into ${RATE} (id, expires_at, count) values (?, clock_timestamp() + ?::integer * interval '1 second', 1)
     on conflict (id) do update set
       count = case when ${RATE}.expires_at <= clock_timestamp() then 1 else ${RATE}.count + 1 end,
       expires_at = case when ${RATE}.expires_at <= clock_timestamp()
                         then clock_timestamp() + ?::integer * interval '1 second' else ${RATE}.expires_at end
     where ${RATE}.expires_at <= clock_timestamp() or ${RATE}.count < ?
     returning id`, [id, seconds, seconds, limit],
  );
  if (!rows.length) {
    const { rows: [row] } = await tx.raw<{ rows: { retry: number }[] }>(
      `select ceil(extract(epoch from expires_at - clock_timestamp()))::int as retry from ${RATE} where id = ?`, [id],
    );
    throw new RateLimited(Math.max(1, row.retry));
  }
}

async function removeExpired(tx: Knex.Transaction, table: typeof RATE | typeof CHALLENGE) {
  // A bounded cleanup uses the expiry index and never waits on another request's rows.
  await tx.raw(`delete from ${table} where id in (
    select id from ${table} where expires_at <= clock_timestamp()
    order by expires_at limit 25 for update skip locked
  )`);
}

// Shared across storefront instances. Count attempts, including successful ones,
// for a fixed window, without storing addresses or trusting forwarded headers.
export async function limitPasswordLogin(db: Knex, secret: string, email: string) {
  try {
    await db.transaction(async tx => {
      await takeQuota(tx, "login:" + hmac(secret, "login", email), 300, 12);
      await removeExpired(tx, RATE);
    });
    return 0;
  } catch (error) {
    if (error instanceof RateLimited) return error.retryAfter;
    throw error;
  }
}

async function postgresNow(tx: Knex.Transaction) {
  const { rows: [row] } = await tx.raw<{ rows: { now: Date }[] }>("select clock_timestamp() as now");
  return row.now.getTime();
}

export async function reserveAccountEmailCode(
  db: Knex, secret: string, email: string, ip: string,
): Promise<{ kind: "reserved"; id: string; nonce: string; code: string } | Throttled> {
  const id = hmac(secret, "challenge:email", email);
  try {
    return await db.transaction(async (tx) => {
      // Lock the shared mail budget first, including when the email row doesn't exist yet.
      await takeQuota(tx, "send:global", 24 * HOUR, 200);
      await takeQuota(tx, `send:email:${id}`, HOUR, 5);
      await takeQuota(tx, `send:ip:${hmac(secret, "ip", ip)}`, HOUR, 20);
      const existing = await tx<Challenge>(CHALLENGE).where({ id }).forUpdate().first();
      const now = await postgresNow(tx);
      if (existing && existing.resend_at.getTime() > now) {
        throw new RateLimited(Math.ceil((existing.resend_at.getTime() - now) / 1_000));
      }
      const nonce = randomUUID();
      let code: string;
      do {
        code = String(randomInt(1_000_000)).padStart(6, "0");
      } while (existing && sameDigest(existing.digest, digestCode(secret, id, existing.nonce, code)));
      const challenge: Challenge = {
        id, nonce, digest: digestCode(secret, id, nonce, code), failures: 0, consumed_at: null,
        expires_at: new Date(now + TTL * 1_000), resend_at: new Date(now + RESEND * 1_000),
      };
      await tx<Challenge>(CHALLENGE).insert(challenge).onConflict("id").merge();
      await removeExpired(tx, CHALLENGE);
      await removeExpired(tx, RATE);
      return { kind: "reserved", id, nonce, code };
    });
  } catch (error) {
    if (error instanceof RateLimited) return { kind: "limited", retryAfter: error.retryAfter };
    throw error;
  }
}

export async function invalidateAccountEmailCode(db: Knex, id: string, nonce: string) {
  await db<Challenge>(CHALLENGE).where({ id, nonce }).whereNull("consumed_at")
    .update({ consumed_at: db.raw("clock_timestamp()") });
}

export async function consumeAccountEmailCode(
  db: Knex, secret: string, email: string, ip: string, code: string,
): Promise<{ kind: "valid"; verifiedAt: Date } | { kind: "invalid" } | Throttled> {
  const id = hmac(secret, "challenge:email", email);
  try {
    return await db.transaction(async (tx) => {
      // Bound verification traffic before touching any account-specific challenge.
      await takeQuota(tx, "verify:global", HOUR, 3_000);
      await takeQuota(tx, `verify:ip:${hmac(secret, "ip", ip)}`, HOUR, 60);
      await removeExpired(tx, RATE);
      const challenge = await tx<Challenge>(CHALLENGE).where({ id }).forUpdate().first();
      if (!challenge || challenge.consumed_at || challenge.failures >= MAX_FAILURES) return { kind: "invalid" };
      await takeQuota(tx, `verify:email:${id}`, HOUR, 20);
      const now = await postgresNow(tx);
      if (challenge.expires_at.getTime() <= now) return { kind: "invalid" };
      if (!sameDigest(challenge.digest, digestCode(secret, id, challenge.nonce, code))) {
        await tx<Challenge>(CHALLENGE).where({ id }).increment("failures", 1);
        return { kind: "invalid" };
      }
      const verifiedAt = new Date(now);
      await tx<Challenge>(CHALLENGE).where({ id }).update({ consumed_at: verifiedAt });
      return { kind: "valid", verifiedAt };
    });
  } catch (error) {
    if (error instanceof RateLimited) return { kind: "limited", retryAfter: error.retryAfter };
    throw error;
  }
}
