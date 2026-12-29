import "server-only";
import { parseShipment, AccountError, type AccountAddress, type AccountCustomer, type AccountOrder } from "./account";

type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue => value !== null && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : {};
const text = (value: unknown) => typeof value === "string" ? value : "";
const amount = (value: unknown) => (typeof value === "string" && value.trim() !== "" || typeof value === "number") && Number.isFinite(Number(value)) ? Number(value) : null;
const addressLimits = { address_name: 80, first_name: 80, last_name: 80, phone: 32, postal_code: 16, city: 100, address_1: 200, address_2: 100 };
const addressFields = Object.keys(addressLimits) as (keyof typeof addressLimits)[];
const addressPath = "/store/customers/me/addresses";

function addressInput(input: RecordValue) {
  const fields = Object.fromEntries(addressFields.map(key => [key, text(input[key]).trim()]));
  if (addressFields.some(key => fields[key].length > addressLimits[key]) || !fields.first_name || !fields.city || !fields.address_1) {
    throw new AccountError("Проверьте имя получателя, город и адрес.");
  }
  if (fields.phone && (!/^\+?[\d\s()\-]+$/.test(fields.phone) || !/^\d{10,15}$/.test(fields.phone.replace(/\D/g, "")))) {
    throw new AccountError("Проверьте номер телефона.");
  }
  if (fields.postal_code && !/^\d{6}$/.test(fields.postal_code)) throw new AccountError("Укажите почтовый индекс из шести цифр.");
  return { ...fields, country_code: "ru" };
}

function addressId(value: unknown) {
  const id = text(value);
  if (!/^[a-z][a-z0-9_]{2,100}$/i.test(id)) throw new AccountError("Некорректный адрес.");
  return id;
}

function accountEmail(value: unknown) {
  const email = text(value).trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AccountError("Укажите корректный email.");
  return email;
}

function credentials(input: RecordValue, newPassword: boolean) {
  const email = accountEmail(input.email);
  const password = text(input.password);
  if (!password || password.length > 128 || (newPassword && password.length < 8)) throw new AccountError(newPassword ? "Пароль должен содержать от 8 до 128 символов." : "Укажите пароль.");
  if (newPassword && password !== input.password_confirmation) throw new AccountError("Пароли не совпадают.");
  return { email, password };
}

export function accountCredentials(input: RecordValue, registration = false) {
  const validated = credentials(input, registration);
  if (registration && input.consent !== true) throw new AccountError("Для регистрации необходимо согласие на обработку персональных данных.");
  return validated;
}

export function accountProfile(input: RecordValue) {
  const first_name = text(input.first_name).trim();
  const last_name = text(input.last_name).trim();
  const phone = text(input.phone).trim();
  if (!first_name || first_name.length > 80 || last_name.length > 80) throw new AccountError("Укажите имя длиной до 80 символов.");
  if (phone && (phone.length > 32 || !/^\+?[\d\s()\-]+$/.test(phone) || phone.replace(/\D/g, "").length < 10 || phone.replace(/\D/g, "").length > 15)) throw new AccountError("Проверьте номер телефона.");
  return { first_name, last_name, phone };
}

function customerFrom(value: unknown): AccountCustomer {
  const customer = record(record(value).customer);
  if (!text(customer.id) || !text(customer.email)) throw new AccountError("Не удалось загрузить профиль.", 502);
  return { id: text(customer.id), email: text(customer.email), first_name: text(customer.first_name), last_name: text(customer.last_name), phone: text(customer.phone) };
}

function tokenFrom(value: unknown): string {
  const token = text(record(value).token);
  if (!token) throw new AccountError("Не удалось завершить вход.", 502);
  return token;
}

export function createAccountService(fetcher: typeof fetch = fetch, env: NodeJS.ProcessEnv = process.env) {
  const base = (env.MEDUSA_BACKEND_URL || env.NEXT_PUBLIC_MEDUSA_BACKEND_URL || "").replace(/\/$/, "");
  const key = env.MEDUSA_PUBLISHABLE_KEY || env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY;
  const emailCodeEnabled = () => Boolean(env.ACCOUNT_EMAIL_CODE_SECRET);

  async function request(endpoint: string, token?: string, body?: unknown, cartAccessToken?: string, method = body === undefined ? "GET" : "POST", clientIp?: string) {
    if (!base || !key || (env.DATA_MODE || env.NEXT_PUBLIC_DATA_MODE) !== "medusa") throw new AccountError("Личный кабинет временно недоступен. Попробуйте позже.", 503);
    let response: Response;
    try {
      response = await fetcher(base + endpoint, {
        method,
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          "x-publishable-api-key": key,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(cartAccessToken ? { "x-cart-access-token": cartAccessToken } : {}),
          ...(clientIp ? { "x-account-client-ip": clientIp } : {}),
        },
        ...(clientIp ? { redirect: "error" as const } : {}),
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(endpoint.startsWith("/store/customer-shipments?") ? 3000 : 15000),
      });
    } catch { throw new AccountError("Сервис временно недоступен. Попробуйте ещё раз.", 503); }
    if (!response.ok) {
      if (endpoint.startsWith("/store/customer-returns") && response.status === 409) throw new AccountError("Состав заказа изменился или заявка уже принята. Обновите список возвратов.", 409);
      if (response.status === 401 || response.status === 403) throw new AccountError("Необходимо войти в личный кабинет.", 401);
      if (response.status === 429) throw new AccountError("Слишком много попыток. Попробуйте немного позже.", 429);
      if (response.status >= 500) throw new AccountError("Сервис временно недоступен. Попробуйте ещё раз.", 503);
      throw new AccountError("Не удалось сохранить данные. Проверьте поля и попробуйте ещё раз.", response.status);
    }
    try { return record(await response.json()); } catch { throw new AccountError("Сервис вернул некорректный ответ.", 502); }
  }

  const customer = async (token: string) => customerFrom(await request("/store/customers/me", token));

  async function emailCodeRequest(action: "request" | "verify" | "reset" | "change", body: RecordValue, clientIp: string) {
    const emailSecret = env.ACCOUNT_EMAIL_CODE_SECRET;
    if (!emailSecret) throw new AccountError("Страница не найдена.", 404);
    if (emailSecret.length < 32) throw new AccountError("Личный кабинет временно недоступен. Попробуйте позже.", 503);
    try {
      return await request(`/store/account-email/${action}`, emailSecret, body, undefined, "POST", clientIp);
    } catch (error) {
      if (error instanceof AccountError) {
        if (error.status === 401) {
          throw new AccountError(action === "verify" ? "Неверный или просроченный код." : "Не удалось запросить код. Попробуйте позже.", 401);
        }
        if (action === "change" && error.status === 422) throw new AccountError("Проверьте текущий пароль и запросите новый код.", 422);
        if (action === "change" && error.status === 409) throw new AccountError("Не удалось изменить email. Укажите другой адрес.", 409);
        if ((action === "reset" || action === "change") && body.code && error.status === 400) {
          throw new AccountError("Неверный или просроченный код.", 400);
        }
        if (action === "verify" && error.status === 409) {
          throw new AccountError("Этот email уже зарегистрирован. Войдите с паролем.", 409);
        }
      }
      throw error;
    }
  }

  async function changeEmail(token: string, input: RecordValue, clientIp: string, confirm: boolean) {
    const email = accountEmail(input.email);
    const owner = await customer(token);
    const current = accountEmail(owner.email);
    if (email === current) throw new AccountError("Укажите другой email.");
    const body: RecordValue = { current, customer_id: owner.id, email };
    if (confirm) {
      const code = text(input.code);
      if (!/^\d{6}$/.test(code) || code.length !== 6) throw new AccountError("Введите шестизначный код.");
      body.code = code;
      body.password = credentials(input, false).password;
    }
    const result = await emailCodeRequest("change", body, clientIp);
    if (result.ok !== true) throw new AccountError("Попробуйте ещё раз позже.", 503);
    return { ok: true };
  }

  async function resetPassword(input: RecordValue, clientIp: string) {
    const validated = credentials(input, true);
    const code = text(input.code);
    if (!/^\d{6}$/.test(code) || code.length !== 6) throw new AccountError("Введите шестизначный код.");
    const result = await emailCodeRequest("reset", { ...validated, code }, clientIp);
    if (result.ok !== true) throw new AccountError("Не удалось изменить пароль. Попробуйте позже.", 503);
    return { ok: true };
  }

  async function requestCode(input: RecordValue, clientIp: string, reset = false) {
    const result = await emailCodeRequest(reset ? "reset" : "request", { email: accountEmail(input.email) }, clientIp);
    if (result.ok !== true) throw new AccountError("Не удалось запросить код. Попробуйте позже.", 503);
    return { ok: true };
  }

  async function login(input: RecordValue) {
    const credentials = accountCredentials(input);
    let token: string;
    try { token = tokenFrom(await request("/auth/customer/emailpass", undefined, credentials)); }
    catch (error) {
      if (error instanceof AccountError && error.status === 401) throw new AccountError("Неверный email или пароль.", 401);
      throw error;
    }
    try { return { token, customer: await customer(token) }; }
    catch (error) {
      if (!(error instanceof AccountError) || error.status !== 401) throw error;
      if (emailCodeEnabled()) throw new AccountError("Неверный email или пароль.", 401);
      // Recover an identity if account creation was interrupted after signup.
      await request("/store/customers", token, { email: credentials.email });
      token = tokenFrom(await request("/auth/token/refresh", token, {}));
      return { token, customer: await customer(token) };
    }
  }

  async function register(input: RecordValue, clientIp: string) {
    const credentials = accountCredentials(input, true);
    const profile = accountProfile(input);
    if (emailCodeEnabled()) {
      const code = text(input.code);
      if (code.length !== 6 || !/^\d{6}$/.test(code)) throw new AccountError("Введите шестизначный код.");
      const { first_name, last_name } = profile;
      const token = tokenFrom(await emailCodeRequest("verify", { ...credentials, code, consent: true, first_name, last_name }, clientIp));
      return { token, customer: await customer(token) };
    }
    let token: string;
    try { token = tokenFrom(await request("/auth/customer/emailpass/register", undefined, credentials)); }
    catch (error) {
      if (error instanceof AccountError && [400, 401, 409, 422].includes(error.status)) throw new AccountError("Не удалось зарегистрировать этот email. Если аккаунт уже есть, войдите с вашим паролем.", 409);
      throw error;
    }
    await request("/store/customers", token, {
      email: credentials.email, ...profile,
      metadata: { registration_consent: { accepted: true, accepted_at: new Date().toISOString(), document: "/info/consent", policy: "/info/privacy", source: "storefront-account" } },
    });
    token = tokenFrom(await request("/auth/token/refresh", token, {}));
    return { token, customer: await customer(token) };
  }

  async function profile(token: string, input: RecordValue) {
    return customerFrom(await request("/store/customers/me", token, accountProfile(input)));
  }

  async function returns(token: string, id: string, input?: RecordValue) {
    if (!/^order_[\w-]{1,100}$/.test(id)) throw new AccountError("Заказ не найден.", 404);
    if (!input) return request("/store/customer-returns?order_id=" + encodeURIComponent(id), token);
    const items = Array.isArray(input.items) ? input.items.map(value => {
      const { id, quantity, reason } = record(value);
      return { id, quantity, reason };
    }) : [];
    return request("/store/customer-returns", token, { order_id: id, key: input.key, method: input.method, items });
  }

  async function favorites(token: string, input?: RecordValue) {
    const valid = (value: unknown, limit: number): value is string[] => Array.isArray(value) &&
      value.length <= limit && value.every(id => typeof id === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(id));
    if (input && (!text(input.owner) || !valid(input.add, 30) || !valid(input.remove, 30))) {
      throw new AccountError("Проверьте список избранного.");
    }
    const result = await request("/store/customer-favorites", token, input && {
      owner: input.owner, add: input.add, remove: input.remove,
    });
    if (!text(result.owner) || !valid(result.products, 200) || (input && result.owner !== input.owner)) {
      throw new AccountError("Не удалось обновить избранное.", 502);
    }
    return { owner: text(result.owner), products: result.products };
  }

  async function orders(token: string, offset: number) {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) throw new AccountError("Некорректная страница заказов.");
    const query = new URLSearchParams({ limit: "20", offset: String(offset), order: "-created_at", fields: "id,display_id,status,created_at,total,currency_code,shipping_total,discount_total,items.id,items.product_id,items.variant_id,items.title,items.variant_title,items.quantity,items.unit_price,items.total,shipping_methods.name" });
    const data = await request(`/store/orders?${query}`, token);
    if (!Array.isArray(data.orders) || typeof data.count !== "number" || !Number.isSafeInteger(data.count) || data.count < 0) throw new AccountError("Не удалось загрузить заказы.", 502);
    const orders: AccountOrder[] = data.orders.map(value => {
      const row = record(value);
      if (!text(row.id) || !Number.isFinite(Number(row.total)) || !Number.isSafeInteger(Number(row.display_id)) || !Number.isFinite(Date.parse(text(row.created_at)))) throw new AccountError("Не удалось прочитать данные заказа.", 502);
      return { id: text(row.id), display_id: Number(row.display_id), created_at: text(row.created_at), status: text(row.status), total: Number(row.total), currency_code: text(row.currency_code),
        shipping_total: amount(row.shipping_total), discount_total: amount(row.discount_total),
        shipping_methods: (Array.isArray(row.shipping_methods) ? row.shipping_methods : []).map(value => text(record(value).name)).filter(Boolean),
        items: (Array.isArray(row.items) ? row.items : []).map(value => { const item = record(value); return { id: text(item.id), ...(text(item.product_id) ? { product_id: text(item.product_id) } : {}), ...(text(item.variant_id) ? { variant_id: text(item.variant_id) } : {}), title: text(item.title), variant_title: text(item.variant_title), quantity: Number(item.quantity), unit_price: Number(item.unit_price), total: amount(item.total) }; }),
      };
    });
    if (orders.length) {
      const ids = encodeURIComponent(orders.map(order => order.id).join(","));
      // Older backends and tracking outages must not prevent access to order history.
      const result = await request("/store/customer-shipments?ids=" + ids, token).catch(() => null);
      if (Array.isArray(result?.shipments)) {
        for (const value of result.shipments) {
          const order = orders.find(item => item.id === record(value).order_id);
          const shipment = parseShipment(value);
          if (order && shipment) (order.shipments ??= []).push(shipment);
        }
      }
    }
    return { orders, count: data.count };
  }

  async function addresses(token: string, offset: number) {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) throw new AccountError("Некорректная страница адресов.");
    const query = new URLSearchParams({ limit: "20", offset: String(offset), order: "-created_at", fields: ["id", ...addressFields, "country_code"].join(",") });
    const data = await request(`${addressPath}?${query}`, token);
    if (!Array.isArray(data.addresses) || typeof data.count !== "number" || !Number.isSafeInteger(data.count) || data.count < 0) {
      throw new AccountError("Не удалось загрузить адреса.", 502);
    }
    return {
      count: data.count,
      addresses: data.addresses.map(value => {
        const row = record(value);
        const id = text(row.id);
        if (!id) throw new AccountError("Не удалось прочитать данные адреса.", 502);
        return { id, country_code: text(row.country_code), ...Object.fromEntries(addressFields.map(key => [key, text(row[key])])) } as AccountAddress;
      }),
    };
  }

  async function saveAddress(token: string, input: RecordValue) {
    const path = input.id === undefined ? addressPath : `${addressPath}/${addressId(input.id)}`;
    await request(path, token, addressInput(input));
    return { success: true };
  }

  async function removeAddress(token: string, input: RecordValue) {
    await request(`${addressPath}/${addressId(input.id)}`, token, undefined, undefined, "DELETE");
    return { success: true };
  }

  async function cart(token: string | undefined, input: RecordValue) {
    const id = text(input.cart_id);
    if (id && !/^cart_[a-zA-Z0-9]+$/.test(id)) throw new AccountError("Некорректная корзина.");
    if (id && !token) return { linked: false };
    const capability = id ? text(input.cart_access_token) : "";
    if (id && !/^[a-f0-9]{64}$/.test(capability)) throw new AccountError("Ключ доступа к корзине отсутствует. Создайте новую корзину.", 403);
    const owner = token ? await customer(token) : null;
    if (id) {
      const previous = record((await request(`/store/carts/${id}`, token, undefined, capability)).cart);
      const ownerId = previous.customer_id;
      if (previous.id !== id || (ownerId !== null && (typeof ownerId !== "string" || !ownerId.trim()))) throw new AccountError("Не удалось проверить владельца корзины.", 502);
      if (ownerId !== null && ownerId !== owner?.id) throw new AccountError("Эта корзина связана с другим аккаунтом. Выйдите из кабинета и создайте новую корзину.", 409);
      await request(`/store/carts/${id}/customer`, token, {}, capability);
      return { linked: true };
    }
    const region = env.MEDUSA_REGION_ID || env.NEXT_PUBLIC_MEDUSA_REGION_ID || text(input.region_id);
    if (region && !/^reg_[a-zA-Z0-9]+$/.test(region)) throw new AccountError("Некорректный регион.");
    const result = await request("/store/carts", undefined, region ? { region_id: region } : {});
    const cartId = text(record(result.cart).id);
    if (!cartId) throw new AccountError("Не удалось создать корзину.", 502);
    const createdCapability = text(result.cart_access_token);
    if (!/^[a-f0-9]{64}$/.test(createdCapability)) throw new AccountError("Не удалось получить ключ доступа к корзине.", 502);
    if (token) {
      const linked = await request(`/store/carts/${cartId}/customer`, token, {}, createdCapability);
      return { ...linked, cart_access_token: createdCapability };
    }
    return result;
  }

  return { get emailCodeEnabled() { return emailCodeEnabled(); }, customer, login, register, requestCode, resetPassword, changeEmail, profile, orders, favorites, returns, addresses, saveAddress, removeAddress, cart };
}
