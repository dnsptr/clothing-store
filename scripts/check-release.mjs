// Resolve the real manifests with disposable values only. Never start, pull or
// build images, read a live env file, or echo resolved environment values.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdtempSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = fileURLToPath(new URL("../medusa-prototype/", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "mm-compose-"));
const emptyEnv = join(dir, "candidate.env");
const isolated = Object.fromEntries(Object.entries(process.env)
  .filter(([name]) => /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|HOME|USERPROFILE|TEMP|TMP|ProgramFiles|LocalAppData)$/i.test(name)));
const sample = {
  CARRIER_PACKING_BOX: JSON.stringify({ inner: [30, 25, 25], outer: [32, 27, 27], tareGrams: 150, maxGrossGrams: 1900 }),
  CDEK_CUSTOMER_RETURN_TARIFF: "42", ORDER_NOTIFICATION_EMAIL: "staff@example.test",
  ORDER_TRACKING_SECRET: "test-only-tracking-secret-0123456789", CARRIER_EMAIL_ENABLED: "true",
  STAFF_AUDIT_ENABLED: "true", STAFF_AUDIT_READER_IDS: "user_fixture",
};

function check(ok, reason) {
  if (!ok) throw new Error(reason);
}

function resolveStack(name, overrides = {}) {
  const file = name === "candidate" ? emptyEnv : ".env.production.template";
  const result = spawnSync("docker", ["compose", "--env-file", file, "-f", "compose." + name + ".yml", "config", "--format", "json"], {
    cwd: root, encoding: "utf8", windowsHide: true,
    env: { ...isolated, DOCKER_CONFIG: dir, ...overrides },
  });
  check(result.status === 0, "Cannot resolve " + name + " using Docker Compose v2 with test settings");
  return JSON.parse(result.stdout);
}

try {
  writeFileSync(emptyEnv, "");
  const production = resolveStack("production");
  const baseline = production.services.medusa.environment;
  const configured = resolveStack("production", sample).services.medusa.environment;
  for (const [key, value] of Object.entries(sample)) {
    check(baseline[key] === (key.endsWith("_ENABLED") ? "false" : ""), "Unexpected default for " + key);
    check(configured[key] === value, "Setting lost in container configuration: " + key);
  }
  for (const key of ["TBANK_ENABLED", "CDEK_ENABLED", "YANDEX_DELIVERY_ENABLED", "OWN_COURIER_ENABLED", "ONEC_EXCHANGE_ENABLED"]) {
    check(baseline[key] === "false", "External integration enabled in template: " + key);
  }
  for (const name of ["postgres", "redis"]) {
    check(production.services[name].ports?.every(port => port.host_ip === "127.0.0.1"), "Check local binding for " + name);
  }
  const candidate = resolveStack("candidate", {
    ...sample, SMTP_HOST: "smtp.example.test", TBANK_ENABLED: "true", CDEK_ENABLED: "true",
    ONEC_EXCHANGE_ENABLED: "true", CANDIDATE_BACKEND_IMAGE: "local/mm:fixture",
    CANDIDATE_POSTGRES_PASSWORD: "fixture-db", CANDIDATE_REDIS_PASSWORD: "fixture-cache",
    CANDIDATE_BACKEND_URL: "https://api.example.test", CANDIDATE_STOREFRONT_URL: "https://shop.example.test",
    CANDIDATE_JWT_SECRET: "fixture-jwt", CANDIDATE_COOKIE_SECRET: "fixture-cookie",
    CANDIDATE_AUTH_MFA_ENCRYPTION_KEY: "0".repeat(64),
  });
  for (const [name, service] of Object.entries(candidate.services)) {
    check(!service.ports?.length && !service.network_mode && Object.keys(service.networks ?? {}).length > 0 &&
      Object.keys(service.networks).every(key => candidate.networks[key]?.internal === true),
      "Candidate network must be isolated: " + name);
    check((service.volumes ?? []).every(v => v.type === "volume" && !candidate.volumes[v.source]?.external &&
      candidate.volumes[v.source]?.name?.startsWith("mario-mikke-candidate_")), "Unexpected candidate volume: " + name);
  }
  const backend = candidate.services.medusa;
  check(!backend.build && backend.pull_policy === "never" && backend.image === "local/mm:fixture", "Review candidate image source");
  for (const key of ["TBANK_ENABLED", "CDEK_ENABLED", "YANDEX_DELIVERY_ENABLED", "OWN_COURIER_ENABLED", "POCHTA_ENABLED", "ONEC_EXCHANGE_ENABLED"]) {
    check(backend.environment[key] === "false", "Live integration in rehearsal: " + key);
  }
  for (const key of [...Object.keys(sample), "SMTP_HOST", "SMTP_PASSWORD", "TELEGRAM_BOT_TOKEN", "TBANK_PASSWORD"]) {
    check(!backend.environment[key] || backend.environment[key] === "false", "Unexpected setting on candidate: " + key);
  }
  console.log("Compose checks passed: production template, " + Object.keys(sample).length + " overrides and isolated candidate.");
} finally {
  rmSync(emptyEnv, { force: true });
  rmdirSync(dir);
}
