import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, generateJwtToken, Modules } from "@medusajs/framework/utils";
import { sendAccountNotice, sendChangeCode, sendAccountEmailCode, sendPasswordChanged, sendResetCode } from "../../src/modules/customer-email-code/mailer";

jest.mock("../../src/modules/customer-email-code/mailer", () => ({ sendAccountEmailCode: jest.fn(), sendAccountNotice: jest.fn(), sendChangeCode: jest.fn(), sendResetCode: jest.fn(), sendPasswordChanged: jest.fn() }));
jest.setTimeout(180_000);

const secret = "isolated-test-bridge-secret-not-for-deployment";
const password = "isolated-password-fixture";
const codeSender = jest.mocked(sendAccountEmailCode);
const verifyPath = "/store/account-email/verify";
const resetPath = "/store/account-email/reset";
const resetSender = jest.mocked(sendResetCode);
const requestPath = "/store/account-email/request";
const profile = { first_name: "  Ирина  ", last_name: "" };
const claims = (token: string) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));

function codeSentTo(email: string) {
  const sent = codeSender.mock.calls.filter(([recipient]) => recipient === email).at(-1)?.[1];
  expect(sent).toMatch(/^[0-9]{6}$/);
  return sent!;
}

describe("Verified registration with the native Medusa customer and auth modules", () => {
  // The runner loads configuration before applying its `env` option.
  const previous = process.env.ACCOUNT_EMAIL_CODE_SECRET;
  beforeAll(() => { process.env.ACCOUNT_EMAIL_CODE_SECRET = secret; });
  afterAll(() => {
    if (previous === undefined) delete process.env.ACCOUNT_EMAIL_CODE_SECRET;
    else process.env.ACCOUNT_EMAIL_CODE_SECRET = previous;
  });

  medusaIntegrationTestRunner({ testSuite: ({ api, getContainer }) => {
    let key: string;
    const post = (path: string, data: unknown, auth = `Bearer ${secret}`, ip = "192.0.2.1") => api.post(path, data, {
      headers: { "x-publishable-api-key": key, authorization: auth, "x-account-client-ip": ip },
      validateStatus: () => true,
    });
    const request = (email: string, ip?: string) => post(requestPath, { email }, undefined, ip);
    const registration = (email: string, code: string) => ({ email, code, password, consent: true, ...profile });
    const verify = (email: string, code: string) => post(verifyPath, registration(email, code));
    const login = (email: string, suppliedPassword = password) => post("/auth/customer/emailpass", { email, password: suppliedPassword });
    const get = (path: string, token: string) => api.get(path, {
      headers: { "x-publishable-api-key": key, authorization: `Bearer ${token}` },
      validateStatus: () => true,
    });

    beforeEach(async () => {
      jest.mocked(sendChangeCode).mockReset().mockResolvedValue(true);
      jest.mocked(sendAccountNotice).mockReset().mockResolvedValue(true);
      resetSender.mockReset().mockResolvedValue(true);
      jest.mocked(sendPasswordChanged).mockReset().mockResolvedValue(true);
      codeSender.mockReset().mockResolvedValue(true);
      const publishable = await getContainer().resolve(Modules.API_KEY).createApiKeys({
        title: "OTP test", type: "publishable", created_by: "otp-test",
      });
      key = publishable.token;
    });

    it("throttles repeated password attempts across case changes without storing the address", async () => {
      const email = "throttle@example.test";
      for (let i = 0; i < 12; i++) expect((await login(email)).status).toBe(401);
      const denied = await login(email.toUpperCase());
      expect(denied.status).toBe(429);
      expect(Number(denied.headers["retry-after"])).toBeGreaterThan(0);
      const db = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
      const rows = await db("account_email_rate").whereLike("id", "login:%");
      expect(JSON.stringify(rows)).not.toContain(email);
      await db("account_email_rate").whereLike("id", "login:%").update({ expires_at: new Date(0) });
      expect((await login(email)).status).toBe(401);
    });

    it("verifies the deployment bridge without generating a code", async () => {
      const probe = (token: string) => api.get(requestPath, {
        headers: { "x-publishable-api-key": key, authorization: `Bearer ${token}`, "x-account-client-ip": "127.0.0.1" },
        validateStatus: () => true,
      });
      expect((await probe("wrong")).status).toBe(401);
      const result = await probe(secret);
      expect(result.status).toBe(200);
      expect(result.data).toEqual({ emailCodeEnabled: true });
      expect(result.headers["cache-control"]).toContain("no-store");
      expect(codeSender).not.toHaveBeenCalled();
    });

    it("changes only a linked customer's password once without issuing a login token", async () => {
      const email = "reset@example.test";
      const next = "new-password-test-fixture";
      await request(email);
      const registered = await verify(email, codeSentTo(email));
      const otherDevice = (await login(email)).data.token;
      const session = await post("/auth/session", {}, `Bearer ${otherDevice}`);
      expect(session.status).toBe(200);
      const cookie = session.headers["set-cookie"]!.map((value: string) => value.split(";")[0]).join("; ");
      const current = () => api.get("/store/customers/me", {
        headers: { "x-publishable-api-key": key, cookie }, validateStatus: () => true,
      });
      expect((await current()).status).toBe(200);
      const reset = (code: string) => post(resetPath, { email, code, password: next });
      expect((await post(resetPath, { email }, "Bearer wrong")).status).toBe(401);
      expect((await reset(codeSentTo(email))).status).toBe(400);
      expect((await post(resetPath, { email: email.toUpperCase() })).data).toEqual({ ok: true });
      expect((await post(resetPath, { email })).status).toBe(429);
      expect(resetSender).toHaveBeenCalledWith(email, expect.stringMatching(/^\d{6}$/));
      const code = resetSender.mock.calls[0][1];
      expect((await post(resetPath, { email, code, password: "short" })).status).toBe(400);
      expect((await verify(email, code)).status).toBe(401);
      const results = await Promise.all([reset(code), reset(code)]);
      expect(results.map(r => r.status).sort()).toEqual([200, 400]);
      expect(results.find(r => r.status === 200)?.data).toEqual({ ok: true });
      expect((await current()).status).toBe(401);
      for (const old of [registered.data.token, otherDevice]) {
        expect((await get("/store/customers/me", old)).status).toBe(401);
        expect((await post("/auth/token/refresh", {}, `Bearer ${old}`)).status).toBe(401);
        expect((await post("/auth/session", {}, `Bearer ${old}`)).status).toBe(401);
      }
      expect((await login(email)).status).toBe(401);
      const logged = await login(email, next);
      expect(logged.status).toBe(200);
      expect((await get("/store/customers/me", logged.data.token)).status).toBe(200);
      expect((await post("/auth/token/refresh", {}, `Bearer ${logged.data.token}`)).status).toBe(200);
      expect(claims(logged.data.token).actor_id).toBe(claims(registered.data.token).actor_id);
      expect(sendPasswordChanged).toHaveBeenCalledTimes(1);
      expect(sendPasswordChanged).toHaveBeenCalledWith(email);
    });

    it("uses the same response and cooldown for unknown addresses and guests", async () => {
      await getContainer().resolve(Modules.CUSTOMER).createCustomers({ email: "guest-reset@example.test", has_account: false });
      for (const email of ["guest-reset@example.test", "absent@example.test"]) {
        expect((await post(resetPath, { email })).data).toEqual({ ok: true });
        expect((await post(resetPath, { email })).status).toBe(429);
        expect((await post(resetPath, { email, code: "111111", password })).status).toBe(400);
      }
      expect(resetSender).not.toHaveBeenCalled();
    });

    it("moves only a verified login and customer together after reauthentication", async () => {
      const current = "old@example.test";
      const other = "taken@example.test";
      const email = "next@example.test";
      const path = "/store/account-email/change";
      await request(current);
      const token = (await verify(current, codeSentTo(current))).data.token;
      const customer_id = claims(token).actor_id;
      const body = { email, current, customer_id };
      expect((await post(path, body, "Bearer wrong")).status).toBe(401);
      expect((await post(path, { ...body, customer_id: "another" })).status).toBe(409);
      const attempt = async (target: string, pass = password) => {
        const input = { ...body, email: target };
        expect((await post(path, input)).status).toBe(200);
        const code = jest.mocked(sendChangeCode).mock.calls.at(-1)![1];
        return post(path, { ...input, code, password: pass });
      };
      expect((await attempt("wrong@example.test", "wrong-pass")).status).toBe(422);
      await request(other);
      await verify(other, codeSentTo(other));
      expect((await attempt(other)).status).toBe(409);
      expect((await login(current)).status).toBe(200);
      expect((await get("/store/customers/me", token)).status).toBe(200);
      expect((await attempt(email)).status).toBe(200);
      expect((await get("/store/customers/me", token)).status).toBe(401);
      expect((await post("/auth/token/refresh", {}, `Bearer ${token}`)).status).toBe(401);
      expect((await login(current)).status).toBe(401);
      const logged = await login(email);
      expect(claims(logged.data.token).actor_id).toBe(customer_id);
      expect((await get("/store/customers/me", logged.data.token)).data.customer.email).toBe(email);
      expect(sendAccountNotice).toHaveBeenCalledWith(current, expect.any(String), expect.any(String));
    });

    it("isolates favorite lists, merges simultaneous device updates and rejects stale owners", async () => {
      const path = "/store/customer-favorites";
      const signup = async (email: string) => {
        await request(email);
        const result = await verify(email, codeSentTo(email));
        const token = result.data.token;
        const owner = (await get("/store/customers/me", token)).data.customer.id;
        return { owner, token };
      };
      const first = await signup("first@example.test");
      const second = await signup("second@example.test");
      const update = (add: string[], remove: string[] = [], token = first.token) =>
        post(path, { owner: first.owner, add, remove }, "Bearer " + token);
      expect((await get(path, "invalid")).status).toBe(401);
      expect((await update(["bad/id"])).status).toBe(400);
      const otherDevice = (await login("first@example.test")).data.token;
      const writes = await Promise.all([update(["1453-1"]), update(["1351"], [], otherDevice)]);
      expect(writes.map(r => r.status)).toEqual([200, 200]);
      expect((await get(path, first.token)).data.products.sort()).toEqual(["1351", "1453-1"]);
      expect((await update(["1351"], ["1453-1"])).data.products).toEqual(["1351"]);
      expect((await update(["1351"], [], second.token)).status).toBe(409);
      expect((await get(path, second.token)).data.products).toEqual([]);
      expect((await get(path, otherDevice)).data.products).toEqual(["1351"]);
    });

    it("rejects an existing registered address with a valid code without touching credentials or native sessions", async () => {
      const container = getContainer();
      const email = "existing@example.test";
      const customers = container.resolve(Modules.CUSTOMER);
      const customer = await customers.createCustomers({
        email: "Existing@Example.Test", has_account: true, metadata: { preserved: "yes" },
      });
      const auth = container.resolve(Modules.AUTH);
      const nativeRegistration = await auth.register("emailpass", { body: { email, password } });
      const identity = await auth.updateAuthIdentities({
        id: nativeRegistration.authIdentity!.id,
        app_metadata: { customer_id: customer.id },
      });
      const sent = await request(`  ${email.toUpperCase()}  `);
      expect([sent.status, sent.data, sent.headers["cache-control"]]).toEqual([200, { ok: true }, "no-store"]);
      const code = codeSentTo(email);
      const rejected = await post(verifyPath, { ...registration(email, code), password: "some-other-password" });
      expect(rejected.status).toBe(409);
      expect(rejected.data.token).toBeUndefined();
      expect(rejected.headers["cache-control"]).toBe("no-store");
      expect((await verify(email, code)).status).toBe(401);
      expect((await login(email, "some-other-password")).status).toBe(401);
      const signedIn = await login(email);
      expect(signedIn.status).toBe(200);
      const { token } = signedIn.data;
      expect(claims(token)).toMatchObject({ actor_type: "customer", actor_id: customer.id, auth_identity_id: identity.id });
      expect((await get("/store/customers/me", token)).data.customer.id).toBe(customer.id);
      expect((await post("/auth/session", {}, `Bearer ${token}`)).status).toBe(200);
      const refreshed = await post("/auth/token/refresh", {}, `Bearer ${token}`);
      expect(refreshed.status).toBe(200);
      expect(claims(refreshed.data.token).actor_id).toBe(customer.id);
      expect((await customers.retrieveCustomer(customer.id)).metadata).toEqual({ preserved: "yes" });
      expect(codeSender).toHaveBeenCalledTimes(1);
    });

    it("blocks direct customer signup and never promotes credentials claimed by an actorless identity", async () => {
      const container = getContainer();
      const email = "claimed@example.test";
      for (const actor of ["customer", "CUSTOMER", "%63ustomer"]) {
        const denied = await post(`/auth/${actor}/emailpass/register`, { email, password });
        expect(denied.status).toBe(403);
        expect(denied.data.token).toBeUndefined();
      }
      const auth = container.resolve(Modules.AUTH);
      const original = await auth.register("emailpass", { body: { email, password } });
      const identity = original.authIdentity!;
      const { http } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
      const legacy = generateJwtToken({
        actor_id: "", actor_type: "customer", auth_identity_id: identity.id, auth_provider: "emailpass",
      }, { secret: http.jwtSecret, expiresIn: "5m" });
      expect((await post("/store/customers", { email }, `Bearer ${legacy}`)).status).toBe(403);
      expect((await request(email)).status).toBe(200);
      const denied = await verify(email, codeSentTo(email));
      expect(denied.status).toBe(409);
      expect(denied.data.token).toBeUndefined();
      expect(await container.resolve(Modules.CUSTOMER).listCustomers({ email })).toHaveLength(0);
      const providers = await auth.listProviderIdentities({ provider: "emailpass", entity_id: email });
      expect(providers).toHaveLength(1);
      expect(providers[0].auth_identity_id).toBe(identity.id);
      expect((await auth.authenticate("emailpass", { body: { email, password } })).authIdentity?.id).toBe(identity.id);
      const refreshed = await post("/auth/token/refresh", {}, `Bearer ${legacy}`);
      expect(refreshed.status).toBe(200);
      expect(claims(refreshed.data.token).actor_id).toBe("");
      expect((await get("/store/customers/me", refreshed.data.token)).status).toBe(401);
    });

    it("leaves native staff registration, login, and refresh available", async () => {
      const container = getContainer();
      const email = "staff@example.test";
      const registered = await post("/auth/user/emailpass/register", { email, password });
      expect(registered.status).toBe(200);
      const staff = await container.resolve(Modules.USER).createUsers({ email });
      await container.resolve(Modules.AUTH).updateAuthIdentities({
        id: claims(registered.data.token).auth_identity_id, app_metadata: { user_id: staff.id },
      });
      expect((await post(resetPath, { email })).data).toEqual({ ok: true });
      expect(resetSender).not.toHaveBeenCalled();
      const signedIn = await post("/auth/user/emailpass", { email, password });
      expect(signedIn.status).toBe(200);
      expect(claims(signedIn.data.token)).toMatchObject({ actor_type: "user", actor_id: staff.id });
      const previousPolicy = process.env.STAFF_REQUIRE_MFA;
      try {
        process.env.STAFF_REQUIRE_MFA = "true";
        expect((await get("/admin/users/me", signedIn.data.token)).status).toBe(403);
      } finally {
        if (previousPolicy === undefined) delete process.env.STAFF_REQUIRE_MFA;
        else process.env.STAFF_REQUIRE_MFA = previousPolicy;
      }
      expect((await post("/auth/token/refresh", {}, `Bearer ${signedIn.data.token}`)).status).toBe(200);
      expect(codeSender).not.toHaveBeenCalled();
    });

    it("uses native customer signup when verification is disabled", async () => {
      delete process.env.ACCOUNT_EMAIL_CODE_SECRET;
      try {
        const email = "legacy@example.test";
        const native = await post("/auth/customer/emailpass/register", { email, password });
        expect(native.status).toBe(200);
        const created = await post("/store/customers", { email }, `Bearer ${native.data.token}`);
        expect(created.status).toBe(200);
        expect((await login(email)).status).toBe(200);
        expect(codeSender).not.toHaveBeenCalled();
      } finally {
        process.env.ACCOUNT_EMAIL_CODE_SECRET = secret;
      }
    });

    it("creates one verified password account with profile and consent without claiming guest orders", async () => {
      const container = getContainer();
      const customers = container.resolve(Modules.CUSTOMER);
      const orders = container.resolve(Modules.ORDER);
      const db = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
      const email = "guest@example.test";
      const guest = await customers.createCustomers({ email, metadata: { guest: true } });
      const historical = await orders.createOrders({
        email, customer_id: guest.id, currency_code: "rub", items: [{ title: "Guest order", quantity: 1, unit_price: 5 }],
      });
      expect((await login(email)).status).toBe(401);
      expect((await request(email)).status).toBe(200);
      const code = codeSentTo(email);
      expect(await customers.listCustomers({ email, has_account: true })).toHaveLength(0);
      expect(await db("provider_identity").where("entity_id", email)).toHaveLength(0);
      for (const invalid of [{ consent: false }, { password: "short" }, { first_name: " " }, { last_name: "a".repeat(81) }]) {
        const denied = await post(verifyPath, { ...registration(email, code), ...invalid });
        expect(denied.status).toBe(400);
      }
      const attempts = await Promise.all([verify(email, code), verify(email, code), verify(email, code)]);
      expect(attempts.map(({ status }: { status: number }) => status).sort()).toEqual([200, 401, 401]);
      const { token } = attempts.find(({ status }: { status: number }) => status === 200)!.data;
      const native = await get("/store/customers/me", token);
      expect(native.status).toBe(200);
      const registered = await customers.listCustomers({ email, has_account: true });
      expect(registered).toHaveLength(1);
      expect(native.data.customer.id).toBe(registered[0].id);
      expect(registered[0].id).not.toBe(guest.id);
      expect(registered[0]).toMatchObject({ first_name: "Ирина", last_name: "", has_account: true });
      const [provider] = await db("provider_identity").where({ provider: "emailpass", entity_id: email });
      expect(provider.provider_metadata.password).toEqual(expect.any(String));
      expect(provider.provider_metadata.password).not.toBe(password);
      expect(claims(token)).toMatchObject({
        actor_type: "customer", actor_id: registered[0].id, auth_identity_id: provider.auth_identity_id, auth_provider: "emailpass",
      });
      expect(registered[0].metadata?.registration_consent).toEqual({
        accepted: true, accepted_at: expect.any(String), document: "/info/consent", policy: "/info/privacy", source: "storefront-account",
      });
      expect(await customers.retrieveCustomer(guest.id)).toMatchObject({ has_account: false, metadata: { guest: true } });
      expect((await orders.retrieveOrder(historical.id)).customer_id).toBe(guest.id);
      const [row] = await db("account_email_challenge");
      expect(row.digest).toMatch(/^[a-f0-9]{64}$/);
      expect(Object.values(row)).not.toContain(code);
      expect(await db("notification").where("to", email)).toHaveLength(0);
      const signedIn = await login(email);
      expect(signedIn.status).toBe(200);
      expect((await get("/store/customers/me", signedIn.data.token)).data.customer.id).toBe(registered[0].id);
      const visibleOrders = await get("/store/orders", signedIn.data.token);
      expect(visibleOrders.status).toBe(200);
      expect(visibleOrders.data.orders).toEqual([]);
      expect((await get("/admin/users/me", token)).status).toBe(401);
      expect(codeSender).toHaveBeenCalledTimes(1);
    });

    it("rejects a case variant of a registered customer even without an emailpass identity", async () => {
      const customers = getContainer().resolve(Modules.CUSTOMER);
      const email = "ambiguous@example.test";
      await customers.createCustomers({ email: email.toUpperCase(), has_account: true });
      expect((await request(email)).status).toBe(200);
      const denied = await verify(email, codeSentTo(email));
      expect(denied.status).toBe(409);
      expect(denied.data.token).toBeUndefined();
    });

    it("consumes a verified code on native workflow failure and compensates its orphan identity", async () => {
      const container = getContainer();
      const db = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
      const email = "workflow-failure@example.test";
      const identitiesBefore = await db("auth_identity").select("id").orderBy("id");
      expect((await request(email)).status).toBe(200);
      const code = codeSentTo(email);
      await db.raw("alter table customer add constraint account_email_test_fail check (email <> 'workflow-failure@example.test')");
      try {
        const failure = await verify(email, code);
        expect(failure.status).toBe(503);
        expect(failure.headers["cache-control"]).toBe("no-store");
        expect(JSON.stringify(failure.data)).not.toContain(email);
        expect(JSON.stringify(failure.data)).not.toContain(password);
        expect(JSON.stringify(failure.data)).not.toContain(code);
        expect((await verify(email, code)).status).toBe(401);
        expect(await db("auth_identity").select("id").orderBy("id")).toEqual(identitiesBefore);
        expect(await db("provider_identity").where("entity_id", email)).toHaveLength(0);
      } finally {
        await db.raw("alter table customer drop constraint account_email_test_fail");
      }
      await db("account_email_challenge").update({ resend_at: db.raw("now() - interval '1 second'") });
      expect((await request(email)).status).toBe(200);
      expect((await post(verifyPath, { ...registration(email, codeSentTo(email)), last_name: undefined })).status).toBe(200);
    });

    it("enforces cooldown, failed guesses, expiry, and limits for email and IPv6 IP buckets", async () => {
      const db = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
      const email = "limit@example.test";
      expect((await request(email, "2001:db8:1:2::1")).status).toBe(200);
      const cooldown = await request(email.toUpperCase(), "192.0.2.123");
      expect(cooldown.status).toBe(429);
      expect(Number(cooldown.headers["retry-after"])).toBeGreaterThan(0);
      expect(codeSender).toHaveBeenCalledTimes(1);
      const code = codeSentTo(email);
      const wrong = code === "000000" ? "111111" : "000000";
      const guesses = await Promise.all(Array.from({ length: 7 }, () => verify(email, wrong)));
      expect(guesses.every(({ status }: { status: number }) => status === 401)).toBe(true);
      expect((await db("account_email_challenge").first()).failures).toBe(5);
      expect((await verify(email, code)).status).toBe(401);

      await db("account_email_challenge").update({ expires_at: db.raw("now() - interval '1 second'"), failures: 0 });
      expect((await verify(email, code)).status).toBe(401);
      await db("account_email_challenge").update({ resend_at: db.raw("now() - interval '1 second'") });
      await db("account_email_rate").whereLike("id", "send:email:%").update({ count: 5 });
      expect((await request(email, "192.0.2.8")).status).toBe(429);
      await db("account_email_rate").whereLike("id", "send:ip:%").update({ count: 20 });
      expect((await request("other@example.test", "2001:db8:1:2:abcd::2")).status).toBe(429);
      expect((await request("other@example.test", "2001:db8:1:3::2")).status).toBe(200);

      await db("account_email_rate").where({ id: "send:global" }).update({ count: 199 });
      const quota = await Promise.all([
        request("quota-a@example.test", "192.0.2.7"), request("quota-b@example.test", "192.0.2.8"),
      ]);
      expect(quota.map(({ status }: { status: number }) => status).sort()).toEqual([200, 429]);
    });

    it("keeps malformed requests and a failed SMTP attempt private and non-cacheable", async () => {
      const email = "failed@example.test";
      expect((await post(requestPath, { email }, "Bearer invalid")).status).toBe(401);
      expect((await post(requestPath, { email }, undefined, "192.0.2.1, 192.0.2.2")).status).toBe(401);
      for (const malformed of ["a@example.test,b@example.test", "Name <a@example.test>", "a@example.test\r\nBcc:b@example.test"]) {
        expect((await request(malformed)).status).toBe(400);
      }
      const large = await request(`${"a".repeat(1_100)}@example.test`);
      expect(large.status).toBe(413);
      expect(large.headers["cache-control"]).toBe("no-store");
      const missingKey = await api.post(requestPath, { email }, { validateStatus: () => true });
      expect(missingKey.headers["cache-control"]).toBe("no-store");
      expect(codeSender).not.toHaveBeenCalled();
      codeSender.mockResolvedValueOnce(false);
      const unavailable = await request(email);
      expect(unavailable.status).toBe(503);
      expect(unavailable.headers["cache-control"]).toBe("no-store");
      const code = codeSentTo(email);
      expect((await verify(email, code)).status).toBe(401);
      expect((await request(email)).status).toBe(429);
    });
  } });
});
