import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, mkdtemp, realpath, rm, utimes, writeFile } from "node:fs/promises";
import { backup } from "../../medusa-prototype/scripts/store-backup.mjs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkStore, databaseIssues, notification, freshBackup } from "../../medusa-prototype/scripts/store-monitor.mjs";
import { productJsonLd, sitemapXml, yandexXml, siteOrigin } from "../../src/lib/catalog-seo.ts";

const variant = { variantId: "variant_TEST", sku: "coat-test", price: 2500, available: true, options: { Цвет: "Синий", Размер: "M" } };
const product = {
  id: "coat", productId: "prod_1", name: "Пальто & </script>", images: ["/coat.webp"],
  variants: [variant, { ...variant, variantId: "variant_2", sku: "coat-2", available: false, options: { Размер: "L" } }],
};

test("structured data matches each variant URL, safely serializes markup and respects closed checkout", () => {
  const raw = productJsonLd(product, true);
  assert.ok(!raw.includes("</script>"));
  const group = JSON.parse(raw);
  assert.deepEqual(group.variesBy, ["https://schema.org/size"]);
  assert.equal(group.hasVariant[0].offers.url, siteOrigin + "/product/coat?variant=variant_TEST");
  assert.equal(group.hasVariant[1].offers.availability, "https://schema.org/OutOfStock");
  assert.equal(JSON.parse(productJsonLd(product, false)).hasVariant[0].offers, undefined);
  assert.equal(productJsonLd({ ...product, isPreview: true }, true), null);
  const single = JSON.parse(productJsonLd({ ...product, variants: [variant] }, true));
  assert.equal(single["@type"], "Product");
  assert.equal(single.offers.priceCurrency, "RUB");
});

test("YML filters preview, sold-out and invalid media and escapes markup", () => {
  const feed = yandexXml([product, { ...product, isPreview: true }, { ...product, images: ["javascript:alert(1)"] }]);
  assert.equal(feed.match(/<offer /g).length, 1);
  assert.match(feed, /Пальто &amp; &lt;\/script&gt;/);
  assert.match(feed, /<price>2500<\/price>/);
  assert.match(feed, /variant=variant_TEST/);
  assert.doesNotMatch(feed, /variant_2|javascript/);
  assert.throws(() => yandexXml([product, product]), /duplicate/);
});

test("sitemap emits each canonical URL once and excludes preview and private routes", () => {
  const map = sitemapXml([product, product, { ...product, id: "future", isPreview: true }], ["delivery"]);
  assert.equal(map.match(/\/product\/coat/g).length, 1);
  assert.match(map, /\/info\/delivery/);
  assert.doesNotMatch(map, /future|account|checkout|variant=/);
});

test("network outages, expiring certificates and SQL errors are separate and do not expose raw failures", async () => {
  const result = await checkStore({ MONITOR_DB: "true" }, async ([url]) => {
    if (url.endsWith("/catalog")) throw Error("sensitive customer information");
    return !url.endsWith("/health");
  }, async () => { throw Error("password"); });
  assert.equal(result.length, 3);
  assert.match(result.join(), /TLS/);
  assert.match(result.join(), /catalog/);
  assert.doesNotMatch(result.join(), /sensitive|password/);
});

test("reject malformed results, suppress duplicates and report recovery once", () => {
  const sample = { order_missing: 1, receipt_missing: 2, manual_review: 0, queue_overdue: 0, fiscal_review: 0 };
  const alerts = databaseIssues(JSON.stringify(sample));
  assert.equal(alerts.length, 2);
  assert.throws(() => databaseIssues("{}"));
  const issue = notification(null, alerts, 0);
  assert.equal(notification(issue, alerts, 60000), null);
  assert.ok(notification(issue, alerts, 3600000));
  const recovery = notification(issue, [], 70000);
  assert.equal(recovery.key, "");
  assert.equal(notification(recovery, [], 80000), null);
});

test("backups must be recent, non-empty and complete", async () => {
  const dir = await mkdtemp(join(tmpdir(), "monitor-test-"));
  const file = join(dir, "medusa_20261229_010203.dump.gz");
  try {
    await writeFile(file + ".part", "partial");
    await writeFile(file, "");
    assert.equal(await freshBackup(dir, Date.now()), false);
    await writeFile(file, "non-empty");
    assert.equal(await freshBackup(dir, Date.now() + 1000), true);
    assert.equal(await freshBackup(dir, Date.now() + 27 * 3600000), false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("off-site job only marks success after compression and repository checks", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "backup-test-")));
  const env = { BACKUP_SOURCE: root, BACKUP_SUCCESS_FILE: join(root, "success"), MONITOR_PUBLIC: "false",
    RESTIC_REPOSITORY_FILE: "fixture-repo", RESTIC_PASSWORD_FILE: "fixture-key" };
  try {
    await mkdir(join(root, "static"));
    await mkdir(join(root, "backups"));
    const file = join(root, "backups", "medusa_20261229_010203.dump.gz");
    await writeFile(file, "fixture");
    const calls = [];
    await assert.rejects(backup(env, async (bin, args) => {
      if (args[0] === "check") throw Error("failed check");
    }));
    assert.equal((await checkStore(env)).length, 1);
    await backup(env, async (bin, args) => calls.push([bin, ...args]));
    assert.deepEqual(calls.map(c => c.slice(0, 2)), [["gzip", "-t"], ["restic", "backup"], ["restic", "check"]]);
    assert.deepEqual(calls[1].slice(-2), [file, join(root, "static")]);
    assert.deepEqual(await checkStore(env), []);
    const stale = new Date(Date.now() - 27 * 3600000);
    await utimes(env.BACKUP_SUCCESS_FILE, stale, stale);
    assert.equal((await checkStore(env)).length, 1);
    await writeFile(env.BACKUP_SUCCESS_FILE, "");
    assert.equal((await checkStore(env)).length, 1);
  } finally { await rm(root, { recursive: true, force: true }); }
});
