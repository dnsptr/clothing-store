// Resolve the real manifests with disposable values only. Never start, pull or
// build images, read a live env file, or echo resolved environment values.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = fileURLToPath(new URL("../medusa-prototype/", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "mm-compose-"));
const emptyEnv = join(dir, "candidate.env");
const accountFile = join(dir, ".env.account");
const storefrontCompose = join(dir, "storefront.compose.yml");
const bundle = join(dir, "storefront.env");
const isolated = Object.fromEntries(Object.entries(process.env)
  .filter(([name]) => /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|HOME|USERPROFILE|TEMP|TMP|ProgramFiles|LocalAppData)$/i.test(name)));
const sample = {
  ACCOUNT_EMAIL_CODE_SECRET: "test-only-account-secret-0123456789",
  CARRIER_PACKING_BOX: JSON.stringify({ inner: [30, 25, 25], outer: [32, 27, 27], tareGrams: 150, maxGrossGrams: 1900 }),
  CDEK_CUSTOMER_RETURN_TARIFF: "42", ORDER_NOTIFICATION_EMAIL: "staff@example.test",
  ORDER_TRACKING_SECRET: "test-only-tracking-secret-0123456789", CARRIER_EMAIL_ENABLED: "true",
  STAFF_AUDIT_ENABLED: "true", STAFF_AUDIT_READER_IDS: "user_fixture",
};

function check(ok, reason) {
  if (!ok) throw new Error(reason);
}

function resolveStack(name, overrides = {}) {
  const file = name === "production" ? ".env.production.template" : emptyEnv;
  const manifest = name === "storefront" ? storefrontCompose : "compose." + name + ".yml";
  const result = spawnSync("docker", ["compose", "--env-file", file, "-f", manifest, "config", "--format", "json"], {
    cwd: name === "storefront" ? dir : root, encoding: "utf8", windowsHide: true,
    env: { ...isolated, DOCKER_CONFIG: dir, ...overrides },
  });
  check(result.status === 0, "Cannot resolve " + name + " using Docker Compose v2 with test settings");
  return JSON.parse(result.stdout);
}

function checkTimeweb(backend) {
  // Resolve a copy so Compose cannot load a real account file from the checkout.
  copyFileSync(new URL("../deploy/timeweb/storefront.compose.yml", import.meta.url), storefrontCompose);
  const resolve = () => resolveStack("storefront", { STOREFRONT_TAG: "fixture" }).services.storefront.environment;
  const defaults = resolve();
  check(!defaults.ACCOUNT_EMAIL_CODE_SECRET, "Unexpected account secret in storefront");
  check(defaults.NEXT_PUBLIC_SITE_URL === backend.STOREFRONT_URL && backend.STORE_CORS.split(",").includes(backend.STOREFRONT_URL)
    && backend.AUTH_CORS.split(",").includes(backend.STOREFRONT_URL), "Storefront origin mismatch");
  writeFileSync(accountFile, "ACCOUNT_EMAIL_CODE_SECRET=" + sample.ACCOUNT_EMAIL_CODE_SECRET + "\n");
  check(resolve().ACCOUNT_EMAIL_CODE_SECRET === sample.ACCOUNT_EMAIL_CODE_SECRET, "Storefront did not load runtime account configuration");

  const prepare = fileURLToPath(new URL("./prepare-timeweb.mjs", import.meta.url));
  for (const provider of ["", "pp_tbank_tbank", "pp_system_default", "invalid"]) {
    rmSync(bundle, { force: true });
    const result = spawnSync(process.execPath, [prepare], {
      cwd: dir, windowsHide: true, env: {
        ...isolated, NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY: "pk_fixture", NEXT_PUBLIC_MEDUSA_REGION_ID: "reg_fixture",
        NEXT_PUBLIC_MEDUSA_PAYMENT_PROVIDER_ID: provider, ACCOUNT_EMAIL_CODE_SECRET: sample.ACCOUNT_EMAIL_CODE_SECRET,
      },
    });
    if (provider && provider !== "pp_tbank_tbank") {
      check(result.status === 1 && result.stderr.toString().includes("Invalid NEXT_PUBLIC_MEDUSA_PAYMENT_PROVIDER_ID"), "Unexpected provider accepted");
      continue;
    }
    check(result.status === 0, "Timeweb storefront preparation failed");
    const content = readFileSync(bundle, "utf8");
    check(content === "MEDUSA_PUBLISHABLE_KEY=pk_fixture\nMEDUSA_REGION_ID=reg_fixture\nNEXT_PUBLIC_MEDUSA_PAYMENT_PROVIDER_ID=" + provider + "\n",
      "Unexpected settings exported in storefront bundle");
  }
}

try {
  writeFileSync(emptyEnv, "");
  const production = resolveStack("production");
  const baseline = production.services.medusa.environment;
  check(baseline.STAFF_REQUIRE_MFA === "false" &&
    resolveStack("production", { STAFF_REQUIRE_MFA: "true" }).services.medusa.environment.STAFF_REQUIRE_MFA === "true",
    "Unexpected staff MFA policy");
  checkTimeweb(baseline);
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
  console.log("Release checks passed: Timeweb, production template, " + Object.keys(sample).length + " overrides and isolated candidate.");
} finally {
  for (const file of [emptyEnv, storefrontCompose, accountFile, bundle]) rmSync(file, { force: true });
  rmdirSync(dir);
}
