import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = ts.transpileModule(readFileSync(new URL("../../src/lib/metrica.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function browser(id = "123456", storageBlocked = false) {
  const exports = {};
  const window = new EventTarget();
  const records = new Map();
  window.location = { origin: "https://shop.test" };
  window.localStorage = {
    getItem: key => { if (storageBlocked) throw new Error(); return records.get(key); },
    setItem: (key, value) => { if (storageBlocked) throw new Error(); records.set(key, value); },
  };
  vm.runInNewContext(source, { exports, process: { env: { NEXT_PUBLIC_YANDEX_METRIKA_ID: id } }, window, Event, URL });
  return { api: exports, window };
}
const product = { id: "prod_1", name: "Юбка", price: 1000 };

test("no counter and no affirmative consent independently prevent tracking", () => {
  const disabled = browser("invalid");
  disabled.api.setAnalyticsPreference("analytics");
  assert.equal(disabled.api.trackCheckoutStart(), false);
  assert.equal(disabled.window.ym, undefined);
  const denied = browser();
  assert.equal(denied.api.trackMetricaProduct("detail", product), false);
  denied.api.setAnalyticsPreference("necessary");
  assert.equal(denied.api.initMetrica(), false);
  assert.equal(denied.window.ym, undefined);
});

test("consenting initializes once, strips URLs and exports only product fields", () => {
  const { api, window } = browser();
  api.setAnalyticsPreference("analytics");
  assert.equal(api.initMetrica(), true);
  api.trackMetricaHit("/product/skirt?email=private@example.test#fragment");
  api.trackMetricaHit("/checkout/success?order=secret");
  api.trackMetricaHit("/account");
  api.trackMetricaHit("/order#sensitive");
  api.trackMetricaHit("//example.test");
  api.trackMetricaProduct("detail", product);
  api.trackMetricaProduct("add", { ...product, quantity: 2, email: "private@example.test" });
  api.trackCheckoutStart();
  const calls = window.ym.a.map(args => [...args]);
  assert.equal(calls.map(call => call[1]).join(), "init,hit,reachGoal");
  assert.equal(calls[1][2], "https://shop.test/product/skirt");
  assert.equal(calls[2][2], "checkout_start");
  assert.equal(window.mmEcommerce[0].ecommerce.detail.products[0].id, "prod_1");
  assert.equal(window.mmEcommerce[1].ecommerce.add.products[0].quantity, 2);
  assert.doesNotMatch(JSON.stringify(window.mmEcommerce), /private/);
});

test("withdrawing consent disables the counter even with blocked storage", () => {
  const { api, window } = browser("123456", true);
  api.setAnalyticsPreference("analytics");
  api.trackMetricaProduct("detail", product);
  api.setAnalyticsPreference("necessary");
  assert.equal(window.disableYaCounter123456, true);
  assert.equal(api.trackMetricaProduct("add", product), false);
  assert.equal(api.trackCheckoutStart(), false);
  assert.equal(window.mmEcommerce.length, 0);
});
