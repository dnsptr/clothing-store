import { execFile } from "node:child_process";
import { lstat, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import { get } from "node:https";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const minute = 60_000;
const messages = {
  order_missing: "Оплата без связанного заказа более 5 минут",
  receipt_missing: "Нет подтверждения чека предоплаты более 30 минут",
  manual_review: "Банк или касса требуют ручной проверки",
  fiscal_review: "Проверьте возвраты и закрывающие чеки",
  queue_overdue: "Задержка обработки банковских событий",
};
const endpoints = {
  home: ["https://mariomikke.ru/", /<main[ >]/i],
  catalog: ["https://mariomikke.ru/catalog", /<html[ >]/i],
  account: ["https://mariomikke.ru/api/account/session", /"customer"\s*:\s*null/],
  api: ["https://api.mariomikke.ru/health", /^OK\s*$/i],
};

function probe([url, expected]) {
  return new Promise((resolve, reject) => {
    const req = get(url, { agent: false, signal: AbortSignal.timeout(10_000) }, res => {
      const expiration = Date.parse(res.socket.getPeerCertificate().valid_to);
      let body = "";
      res.setEncoding("utf8");
      res.on("data", chunk => {
        if (body.length + chunk.length > 2_000_000) res.destroy(new Error("Response too large"));
        else body += chunk;
      });
      res.on("error", reject);
      res.on("end", () => {
        if (res.statusCode !== 200 || !expected.test(body)) return reject(new Error("Unexpected response"));
        resolve(expiration > Date.now() + 14 * 86400_000);
      });
    });
    req.on("error", reject);
  });
}

export function databaseIssues(raw) {
  const values = JSON.parse(raw);
  return Object.entries(messages).flatMap(([key, message]) => {
    if (!Number.isSafeInteger(values[key]) || values[key] < 0) throw new Error("Invalid counters");
    return values[key] ? [message + " (" + values[key] + ")"] : [];
  });
}

async function database(env) {
  if (!env.PGUSER || !env.PGDATABASE || !env.PGHOST) throw new Error("Missing monitor database");
  const file = fileURLToPath(new URL("./store-health.sql", import.meta.url));
  const { stdout } = await promisify(execFile)("psql", ["-X", "-w", "-qAt", "-v", "ON_ERROR_STOP=1", "-f", file], {
    timeout: 15_000, windowsHide: true,
    env: { ...env, PGOPTIONS: "-c default_transaction_read_only=on -c statement_timeout=10000", PGCONNECT_TIMEOUT: "4" },
  });
  return databaseIssues(stdout);
}

export async function freshBackup(dir, now) {
  for (const name of (await readdir(dir)).filter(n => /^medusa_\d{8}_\d{6}\.dump\.gz$/.test(n)).sort().reverse()) {
    const info = await stat(join(dir, name));
    if (info.isFile() && info.size > 0 && info.mtimeMs <= now && now - info.mtimeMs < 26 * 3600_000) return true;
  }
  return false;
}

export async function checkStore(env, request = probe, query = database) {
  const issues = [];
  if (env.MONITOR_PUBLIC !== "false") {
    await Promise.all(Object.entries(endpoints).map(async ([name, target]) => {
      try {
        if (!await request(target)) issues.push("Проверить срок TLS — " + name);
      } catch { issues.push("Недоступен сервис — " + name); }
    }));
  }
  if (env.MONITOR_DB === "true") {
    try { issues.push(...await query(env)); }
    catch { issues.push("Не удалось проверить платежи в базе"); }
  }
  if (env.MONITOR_BACKUP_DIR) {
    try {
      if (!await freshBackup(env.MONITOR_BACKUP_DIR, Date.now())) issues.push("Нет свежей копии БД за 26 часов");
    } catch { issues.push("Каталог резервных копий недоступен"); }
  }
  if (env.BACKUP_SUCCESS_FILE) {
    // The marker is private to the backup user. Only metadata is needed.
    const time = await lstat(env.BACKUP_SUCCESS_FILE)
      .then(info => info.isFile() && info.size > 0 ? info.mtimeMs : NaN).catch(() => NaN);
    const age = Date.now() - time;
    if (!Number.isFinite(age) || age < 0 || age > 26 * 3600_000) issues.push("Нет подтверждения внешней копии за 26 часов");
  }
  return issues.sort();
}

export function notification(previous, issues, now) {
  const key = issues.join("\n");
  if (!key && !previous?.key) return null;
  if (previous?.key === key && now - previous.sent < 60 * minute) return null;
  return { key, sent: now, text: key || "Проверки снова проходят" };
}

async function run(env) {
  if (env.MONITOR_PUBLIC === "false" && env.MONITOR_DB !== "true" && !env.MONITOR_BACKUP_DIR && !env.BACKUP_SUCCESS_FILE) throw new Error();
  const issues = await checkStore(env);
  console.log(issues.join("\n") || "OK");
  process.exitCode = issues.length ? 1 : 0;
  if (!env.MONITOR_BOT_TOKEN && !env.MONITOR_CHAT_ID) return;
  if (!env.MONITOR_BOT_TOKEN || !env.MONITOR_CHAT_ID || !env.MONITOR_STATE) throw new Error();
  const state = env.MONITOR_STATE;
  const previous = await readFile(state, "utf8").then(JSON.parse).catch(err => {
    if (err.code !== "ENOENT") throw err;
    return null;
  });
  const update = notification(previous, issues, Date.now());
  if (!update) return;
  const result = await fetch("https://api.telegram.org/bot" + env.MONITOR_BOT_TOKEN + "/sendMessage", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: env.MONITOR_CHAT_ID, text: "Mario Mikke · " + update.text }),
  });
  if (!result.ok || !(await result.json()).ok) throw new Error();
  await writeFile(state + ".tmp", JSON.stringify({ key: update.key, sent: update.sent }), { mode: 0o600 });
  await rename(state + ".tmp", state);
}

if (import.meta.main) run(process.env).catch(() => {
  console.error("Monitor configuration, state or notification failure");
  process.exitCode = 2;
});
