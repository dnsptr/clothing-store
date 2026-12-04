import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const compile = file => ts.transpileModule(readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const shared = {};
vm.runInNewContext(compile('src/lib/account.ts'), { exports:shared });
const server = {};
vm.runInNewContext(compile('src/lib/account-server.ts'), { exports:server, require:name => name === './account' ? shared : {}, AbortSignal, URLSearchParams, Date, process:{env:{}}, fetch });
const customer={id:'cus_1',email:'person@example.com',first_name:'Ирина',metadata:{private:'hidden'}};
const signup={email:' Person@Example.com ',password:'a secure password',password_confirmation:'a secure password',first_name:'Ирина',consent:true};
const env={NEXT_PUBLIC_DATA_MODE:'medusa',MEDUSA_BACKEND_URL:'https://api.test',MEDUSA_PUBLISHABLE_KEY:'pk_test'};
const cartCapability = 'a'.repeat(64);
function service(responses) {
  const calls=[];
  const api=server.createAccountService(async (url,options) => {
    calls.push({url,options});
    const result=responses.shift();
    if(result instanceof Error) throw result;
    assert.ok(result,`Unexpected request ${url}`);
    return new Response(JSON.stringify(result.body),{status:result.status||200});
  },env);
  return {api,calls};
}

test('registration validates consent, matching passwords and name before contacting Medusa',async()=>{
  for(const input of [{...signup,consent:false},{...signup,password_confirmation:'different'},{...signup,password:'short',password_confirmation:'short'},{...signup,first_name:''}]) {
    const {api,calls}=service([]);
    await assert.rejects(api.register(input));assert.equal(calls.length,0);
  }
});
test('registration creates a real Medusa identity and customer, refreshes the actor token and strips internal metadata',async()=>{
  const {api,calls}=service([{body:{token:'identity-token'}},{body:{customer}},{body:{token:'customer-token'}},{body:{customer}}]);
  const result=await api.register({...signup,customer_id:'cus_other',metadata:{admin:true}});
  assert.equal(result.token,'customer-token');assert.equal(result.customer.id,'cus_1');assert.equal(result.customer.metadata,undefined);
  assert.equal(calls[0].url,'https://api.test/auth/customer/emailpass/register');
  assert.equal(JSON.parse(calls[0].options.body).email,'person@example.com');
  assert.equal(calls[1].options.headers.Authorization,'Bearer identity-token');
  const body=JSON.parse(calls[1].options.body);assert.equal(body.customer_id,undefined);assert.equal(body.password,undefined);assert.equal(body.metadata.registration_consent.accepted,true);
  assert.ok(calls.every(call=>call.options.cache==='no-store'));
});
test('duplicate email gives an actionable error without creating a second customer',async()=>{
  const {api,calls}=service([{status:401,body:{message:'Identity exists'}}]);
  await assert.rejects(api.register(signup),error=>error.status===409);assert.equal(calls.length,1);
});
test('wrong login cannot create an account or a session',async()=>{
  const {api,calls}=service([{status:401,body:{message:'Invalid password'}}]);
  await assert.rejects(api.login(signup),error=>error.status===401&&error.message.includes('Неверный'));assert.equal(calls.length,1);
});
test('an interrupted registration can be completed after authenticating with the correct password',async()=>{
  const {api,calls}=service([{body:{token:'identity-token'}},{status:401,body:{}},{body:{customer}},{body:{token:'customer-token'}},{body:{customer}}]);
  assert.equal((await api.login(signup)).customer.id,'cus_1');assert.equal(calls[2].url,'https://api.test/store/customers');
});
test('profile updates cannot replace email, customer id or internal metadata',async()=>{
  const {api,calls}=service([{body:{customer}}]);
  await api.profile('token',{first_name:' Ирина ',last_name:'Петрова',phone:'+7 (999) 123-45-67',email:'attacker@example.com',customer_id:'other',metadata:{admin:true}});
  assert.deepEqual(JSON.parse(calls[0].options.body),{first_name:'Ирина',last_name:'Петрова',phone:'+7 (999) 123-45-67'});
});
test('orders are requested through the authenticated customer endpoint, without caller-provided customer filters',async()=>{
  const {api,calls}=service([{body:{orders:[{id:'order_1',display_id:1,created_at:'2026-11-07T00:00:00Z',total:1990,currency_code:'rub',status:'pending',metadata:{private:true},items:[]}],count:1}}]);
  const result=await api.orders('customer-token',0);assert.equal(result.orders[0].metadata,undefined);
  assert.equal(new URL(calls[0].url).searchParams.get('customer_id'),null);assert.equal(calls[0].options.headers.Authorization,'Bearer customer-token');
  await assert.rejects(api.orders('token',-1));
});
test('another registered customer cart cannot be reassigned',async()=>{
  const {api,calls}=service([{body:{customer}},{body:{cart:{id:'cart_1',customer_id:'cus_other',customer:{has_account:true}}}}]);
  await assert.rejects(api.cart('token',{cart_id:'cart_1',cart_access_token:cartCapability}),error=>error.status===409);assert.equal(calls.length,2);
});
test('new carts are linked to the authenticated customer and ignore arbitrary input fields',async()=>{
  const {api,calls}=service([{body:{customer}},{body:{cart:{id:'cart_1'},cart_access_token:cartCapability}},{body:{cart:{id:'cart_1',customer_id:'cus_1'}}}]);
  const result = await api.cart('token',{region_id:'reg_1',customer_id:'other',cart_access_token:'f'.repeat(64),items:[{variant_id:'other'}]});
  assert.equal(result.cart.customer_id,'cus_1');assert.equal(result.cart_access_token,cartCapability);
  assert.deepEqual(JSON.parse(calls[1].options.body),{region_id:'reg_1'});assert.equal(calls[2].url,'https://api.test/store/carts/cart_1/customer');
});
test('guests can still create carts without an account',async()=>{
  const {api,calls}=service([{body:{cart:{id:'cart_1'},cart_access_token:cartCapability}}]);
  assert.equal((await api.cart(undefined,{})).cart.id,'cart_1');assert.equal(calls[0].options.headers.Authorization,undefined);
});
test('backend failures do not masquerade as a successful login',async()=>{
  const {api}=service([new Error('offline')]);await assert.rejects(api.login(signup),error=>error.status===503);
});

const {NextRequest}=require('next/server');
function routes(overrides={}) {
  const calls=[];
  const service={login:async()=>{calls.push('login');return {token:'private-token',customer};},customer:async()=>customer,...overrides};
  const exports={};
  vm.runInNewContext(compile('src/app/api/account/[action]/route.node.ts'),{exports,Buffer,URL,process:{env:{NODE_ENV:'production'}},require:name=>name==='next/server'?require(name):name==='@/lib/account'?shared:{createAccountService:()=>service}});
  return {...exports,calls};
}
const ctx=action=>({params:Promise.resolve({action})});
function post(action,options={}) {return new NextRequest(options.url ?? `https://shop.test/api/account/${action}`,{method:'POST',headers:{host:'shop.test',origin:'https://shop.test','content-type':'application/json',...options.headers},body:JSON.stringify(options.body??{})});}

test('address list, edits and deletion use the authenticated customer resource and strip internal fields', async () => {
  const { api, calls } = service([
    { body: { count: 1, addresses: [{ id: 'cuaddr_1', city: 'Москва', customer_id: 'cus_1', metadata: { private: true } }] } },
    { body: { customer } },
    { body: { deleted: true } },
  ]);
  const result = await api.addresses('token', 20);
  assert.equal(result.addresses[0].city, 'Москва');
  assert.equal(result.addresses[0].customer_id, undefined);
  assert.equal(result.addresses[0].metadata, undefined);
  assert.equal(new URL(calls[0].url).searchParams.get('offset'), '20');
  await api.saveAddress('token', { id: 'cuaddr_1', first_name: ' Ирина ', city: ' Москва ', address_1: 'Тест, 1', postal_code: '101000', customer_id: 'other', country_code: 'us' });
  const body = JSON.parse(calls[1].options.body);
  assert.equal(body.country_code, 'ru');
  assert.equal(body.first_name, 'Ирина');
  assert.equal(body.customer_id, undefined);
  assert.equal(calls[1].options.method, 'POST');
  assert.match(calls[1].url, /\/me\/addresses\/cuaddr_1$/);
  await api.removeAddress('token', { id: 'cuaddr_1' });
  assert.equal(calls[2].options.method, 'DELETE');
  assert.ok(calls.every(call => call.options.headers.Authorization === 'Bearer token'));
});

test('incomplete addresses and malicious address IDs stop before any backend call', async () => {
  const { api, calls } = service([]);
  await assert.rejects(api.saveAddress('token', { id: '../me', first_name: 'Ирина', city: 'Москва', address_1: 'Тест, 1' }));
  await assert.rejects(api.removeAddress('token', { id: '../customers' }));
  await assert.rejects(api.saveAddress('token', { first_name: 'Ирина', city: 'Москва' }));
  assert.equal(calls.length, 0);
});

test('address mutations reject unauthenticated and cross-origin clients', async () => {
  const route = routes({ saveAddress: () => { throw new Error('must not save'); } });
  assert.equal((await route.POST(post('save-address'), ctx('save-address'))).status, 401);
  assert.equal((await route.POST(post('save-address', { headers: { origin: 'https://other.test', cookie: 'mm_customer_session=token' } }), ctx('save-address'))).status, 403);
});

test('order details expose item and shipping summaries but omit backend metadata and contact information', async () => {
  const { api } = service([{ body: { orders: [{
    id: 'order_1', display_id: 1, created_at: '2026-11-07T00:00:00Z', total: 1450, currency_code: 'rub',
    shipping_address: { address_1: 'secret' }, shipping_total: 250, discount_total: 100,
    shipping_methods: [{ name: 'Пункт выдачи', metadata: { contact: 'secret' } }],
    items: [{ id: 'item_1', title: 'Юбка', quantity: 1, unit_price: 1300, total: 1200, variant_title: 'One Size', metadata: { secret: true } }],
  }], count: 1 } }]);
  const { orders: [order] } = await api.orders('token', 0);
  assert.equal(order.shipping_methods.join(), 'Пункт выдачи');
  assert.equal(order.shipping_total, 250);
  assert.equal(order.items[0].total, 1200);
  assert.equal(order.items[0].variant_title, 'One Size');
  assert.doesNotMatch(JSON.stringify(order), /secret/);
});
test('cross-site and originless writes are rejected before authentication',async()=>{
  const api=routes();
  assert.equal((await api.POST(post('login',{headers:{origin:'https://attacker.test'}}),ctx('login'))).status,403);
  assert.equal((await api.POST(post('login',{headers:{origin:''}}),ctx('login'))).status,403);assert.equal(api.calls.length,0);
});
test('successful login sets a secure HttpOnly cookie and never exposes the token in JSON',async()=>{
  const api=routes();const response=await api.POST(post('login'),ctx('login'));
  assert.equal(response.status,200);assert.equal((await response.json()).token,undefined);
  const cookie=response.headers.get('set-cookie');assert.match(cookie,/HttpOnly/i);assert.match(cookie,/Secure/i);assert.match(cookie,/SameSite=lax/i);assert.match(cookie,/Path=\//);
});
test('orders require a session and are never publicly cached',async()=>{
  const api=routes();const response=await api.GET(new NextRequest('https://shop.test/api/account/orders'),ctx('orders'));
  assert.equal(response.status,401);assert.match(response.headers.get('cache-control'),/no-store/);
});
test('expired sessions are cleared but backend outages keep the cookie for a retry',async()=>{
  const request=()=>new NextRequest('https://shop.test/api/account/session',{headers:{cookie:'mm_customer_session=token'}});
  const expired=await routes({customer:async()=>{throw new shared.AccountError('expired',401);}}).GET(request(),ctx('session'));
  assert.equal((await expired.json()).customer,null);assert.match(expired.headers.get('set-cookie'),/Max-Age=0/);
  const unavailable=await routes({customer:async()=>{throw new shared.AccountError('offline',503);}}).GET(request(),ctx('session'));
  assert.equal(unavailable.status,503);assert.equal(unavailable.headers.get('set-cookie'),null);
});
test('logout removes the browser session',async()=>{
  const response=await routes().POST(post('logout'),ctx('logout'));
  assert.equal(response.status,200);assert.match(response.headers.get('set-cookie'),/Max-Age=0/);
});

test('HTTPS cart writes use the public Host even when NextURL identifies the internal HTTP listener', async () => {
  const backend = guardedCartBackend();
  const request = post('cart', {
    url: 'http://127.0.0.1:3000/api/account/cart',
    headers: { host: 'localhost:19034', origin: 'https://localhost:19034', 'sec-fetch-site': 'same-origin', 'x-forwarded-host': 'attacker.test', 'x-forwarded-proto': 'http' },
  });
  assert.notEqual(request.nextUrl.origin, 'https://localhost:19034');
  const response = await routes({ cart: backend.api.cart }).POST(request, ctx('cart'));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.cart.id, 'cart_1');
  assert.equal(body.cart_access_token, backend.carts.get('cart_1').capability);
  assert.equal(response.headers.get('set-cookie'), null);
});

test('canonical Host matching accepts HTTPS default ports without using forwarded authorities', async () => {
  const response = await routes().POST(post('logout', { url: 'http://127.0.0.1:3000/api/account/logout', headers: { host: 'SHOP.TEST:443' } }), ctx('logout'));
  assert.equal(response.status, 200);
});

test('missing, malformed, cross-site and forwarded-only origins cannot create a cart', async () => {
  const backend = guardedCartBackend();
  const handler = routes({ cart: backend.api.cart });
  const cases = [
    { origin: 'null' },
    { origin: 'not a URL' },
    { origin: 'https://shop.test/' },
    { origin: 'https://shop.test/path' },
    { origin: 'https://shop.test#fragment' },
    { origin: 'https://name:password@shop.test' },
    { origin: 'http://shop.test' },
    { origin: 'https://shop.test:444' },
    { origin: 'https://attacker.test', 'x-forwarded-host': 'attacker.test', 'x-forwarded-proto': 'https' },
    { origin: 'https://attacker.test', forwarded: 'host=attacker.test;proto=https' },
    { 'sec-fetch-site': 'cross-site' },
    { host: 'shop.test/path' },
    { host: 'name@shop.test' },
    { host: 'shop.test,attacker.test' },
  ];
  for (const headers of cases) {
    const response = await handler.POST(post('cart', { headers }), ctx('cart'));
    assert.equal(response.status, 403, JSON.stringify(headers));
  }
  for (const missing of ['origin', 'host']) {
    const request = post('cart');
    request.headers.delete(missing);
    assert.equal((await handler.POST(request, ctx('cart'))).status, 403);
  }
  assert.equal(backend.carts.size, 0);
});

function guardedCartBackend() {
  const carts = new Map();
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
  async function transport(url, options = {}) {
    const parsed = new URL(url);
    const path = parsed.pathname;
    const actor = options.headers?.Authorization === 'Bearer customer-token' ? customer
      : options.headers?.Authorization === 'Bearer other-token' ? { ...customer, id: 'cus_other' } : null;
    if (path === '/store/customers/me') return actor ? json({ customer: actor }) : json({}, 401);
    if (path === '/store/carts') {
      const id = `cart_${carts.size + 1}`;
      const state = { cart: { id, customer_id: null, items: [] }, capability: String(carts.size + 1).repeat(64) };
      carts.set(id, state);
      return json({ cart: state.cart, cart_access_token: state.capability });
    }
    const match = /^\/store\/carts\/(cart_\d+)(?:\/(customer|line-items))?$/.exec(path);
    const state = match && carts.get(match[1]);
    if (!state || options.headers?.['x-cart-access-token'] !== state.capability) return json({}, 404);
    if (match[2] === 'customer') {
      if (!actor) return json({}, 401);
      state.cart.customer_id = actor.id;
    } else if (match[2] === 'line-items') {
      state.cart.items.push(JSON.parse(options.body));
    }
    if (parsed.searchParams.has('fields')) return json({ cart: { id: state.cart.id } });
    return json({ cart: state.cart });
  }
  return { transport, carts, api: server.createAccountService(transport, env) };
}

function browserCartClient(backend, session = false) {
  const storage = new Map();
  const window = { localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) } };
  const access = {};
  vm.runInNewContext(compile('src/lib/cartAccess.ts'), { exports: access, window });
  const payments = {};
  vm.runInNewContext(compile('src/lib/payment-config.ts'), { exports: payments });
  const handler = routes({ cart: backend.api.cart });
  const api = {};
  vm.runInNewContext(compile('src/lib/medusa.ts'), {
    exports: api, window, console, URL, URLSearchParams, DOMException,
    process: { env: { ...env, NODE_ENV: 'production', NEXT_PUBLIC_MEDUSA_REGION_ID: 'reg_1' } },
    require: name => name === './cartAccess' ? access : name === './payment-config' ? payments : require(name),
    fetch: (url, options) => url === '/api/account/cart'
      ? handler.POST(post('cart', { body: JSON.parse(options.body), headers: session ? { cookie: 'mm_customer_session=customer-token' } : {} }), ctx('cart'))
      : backend.transport(url, options),
  });
  return { api, access };
}

for (const session of [false, true]) {
  test(`new ${session ? 'customer' : 'guest'} cart retains its minted capability through the account route before browser mutation`, async () => {
    const backend = guardedCartBackend();
    const { api, access } = browserCartClient(backend, session);
    const cart = await api.createMedusaCart();
    assert.equal(access.getCartAccessToken(cart.id), backend.carts.get(cart.id).capability);
    await api.addMedusaCartLineItem(cart.id, 'variant_1', 2);
    assert.equal(backend.carts.get(cart.id).cart.items.length, 1);
    assert.equal(backend.carts.get(cart.id).cart.customer_id, session ? customer.id : null);
  });
}

test('existing cart linkage requires its capability and refuses another registered owner', async () => {
  const backend = guardedCartBackend();
  const created = await backend.api.cart(undefined, {});
  const input = { cart_id: created.cart.id, cart_access_token: created.cart_access_token };
  await assert.rejects(backend.api.cart('customer-token', { cart_id: created.cart.id }), error => error.status === 403);
  await assert.rejects(backend.api.cart('customer-token', { ...input, cart_access_token: 'f'.repeat(64) }), error => error.status === 404);
  assert.equal(backend.carts.get(created.cart.id).cart.customer_id, null);
  await backend.api.cart('customer-token', input);
  assert.equal(backend.carts.get(created.cart.id).cart.customer_id, customer.id);
  await backend.api.cart('customer-token', input);
  assert.equal(backend.carts.get(created.cart.id).cart.customer_id, customer.id);
  backend.carts.get(created.cart.id).cart.customer_id = 'cus_other';
  await assert.rejects(backend.api.cart('customer-token', input), error => error.status === 409);
  assert.equal(backend.carts.get(created.cart.id).cart.customer_id, 'cus_other');
});

test('foreign customer cannot claim an owned cart even with its capability and an id-only field projection', async () => {
  const backend = guardedCartBackend();
  const created = await backend.api.cart('customer-token', {});
  const response = await routes({ cart: backend.api.cart }).POST(post('cart', {
    headers: { cookie: 'mm_customer_session=other-token' },
    body: { cart_id: created.cart.id, cart_access_token: created.cart_access_token },
  }), ctx('cart'));
  assert.equal(response.status, 409);
  assert.equal(backend.carts.get(created.cart.id).cart.customer_id, customer.id);
});

test('missing or malformed ownership data fails closed before cart transfer', async () => {
  for (const cart of [
    { id: 'cart_1' },
    { id: 'cart_1', customer_id: '' },
    { id: 'cart_1', customer_id: ' ' },
    { id: 'cart_1', customer_id: 1 },
    { id: 'cart_1', customer_id: {} },
    { id: 'cart_other', customer_id: null },
    { customer_id: null },
  ]) {
    const { api, calls } = service([{ body: { customer } }, { body: { cart } }]);
    await assert.rejects(api.cart('customer-token', { cart_id: 'cart_1', cart_access_token: cartCapability }), error => error.status === 502);
    assert.equal(calls.length, 2);
  }
});

test('creation rejects absent or malformed upstream capabilities instead of returning an unusable cart', async () => {
  for (const capability of [undefined, '', 'invalid']) {
    const { api } = service([{ body: { cart: { id: 'cart_1' }, cart_access_token: capability } }]);
    await assert.rejects(api.cart(undefined, {}), error => error.status === 502);
  }
});
