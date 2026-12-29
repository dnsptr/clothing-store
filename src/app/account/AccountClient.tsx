"use client";

import { useEffect, useRef, useState, useCallback, type FormEvent } from "react";
import Link from "next/link";
import { accountRequest, AccountError, type AccountCustomer, type AccountOrder } from "../../lib/account";
import { getStoredCartId, useCart } from "../../context/CartContext";
import { storefrontDataMode } from "../../lib/medusa";
import { getCartAccessToken } from "../../lib/cartAccess";
import { useCatalog } from "../../context/CatalogContext";
import { notifyAccountChange } from "../../context/useFavorites";
import ProductPhoto from "../../components/ProductPhoto";
import ShipmentProgress from "../../components/ShipmentProgress";
import AccountSecurity, { ResendButton } from "./AccountSecurity";
import type { Product } from "../../lib/product";
import AddressBook from "./AddressBook";
import OrderReturns from "./OrderReturns";
import styles from "./account.module.css";

const errorText = (error: unknown) => error instanceof Error ? error.message : "Не удалось выполнить запрос. Попробуйте ещё раз.";

function ConsentField() {
  return <label className={styles.consent}><input name="consent" type="checkbox" required /><span>Даю <Link href="/info/consent" target="_blank" rel="noopener noreferrer">согласие на обработку персональных данных</Link> и принимаю <Link href="/info/privacy" target="_blank" rel="noopener noreferrer">политику обработки персональных данных</Link>.</span></label>;
}

function PasswordField({ newPassword, resetting }: { newPassword: boolean; resetting: boolean }) {
  const [visible, setVisible] = useState(false);
  return <div className={styles.field}>
    <label htmlFor="account-password">{resetting ? "Новый пароль" : "Пароль"}</label>
    <div className={styles.passwordField}>
      <input id="account-password" className={styles.input} name="password" type={visible ? "text" : "password"} autoComplete={newPassword ? "new-password" : "current-password"} minLength={newPassword ? 8 : undefined} maxLength={128} required />
      <button type="button" className={styles.passwordToggle} aria-controls="account-password" aria-label={visible ? "Скрыть пароль" : "Показать пароль"} onClick={() => setVisible(!visible)}>{visible ? "Скрыть" : "Показать"}</button>
    </div>
  </div>;
}

function AuthForm({ notice, emailCodeEnabled, onSignedIn }: { notice: string; emailCodeEnabled: boolean; onSignedIn: (customer: AccountCustomer) => void }) {
  const [mode, setMode] = useState<"login" | "register" | "reset">("login");
  const [changed, setChanged] = useState(notice);
  const [email, setEmail] = useState("");
  const [enterCode, setEnterCode] = useState(false);
  const [code, setCode] = useState("");
  const registering = mode === "register";
  const resetting = mode === "reset";
  const newPassword = registering || resetting;
  const requestStep = newPassword && emailCodeEnabled && !enterCode;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [resendAt, setResendAt] = useState(0);
  const pending = useRef<AbortController | null>(null);
  const focusAfterStep = useRef(false);
  const focusField = useCallback((input: HTMLInputElement | null) => {
    if (input && focusAfterStep.current) {
      focusAfterStep.current = false;
      input.focus();
    }
  }, []);

  useEffect(() => () => pending.current?.abort(), []);


  async function run(action: (signal: AbortSignal) => Promise<void>) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    try { await action(controller.signal); }
    catch (error) { if (!controller.signal.aborted) setError(errorText(error)); }
    finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function showCode(address: string) {
    if (!enterCode) focusAfterStep.current = true;
    setEmail(address);
    setEnterCode(true);
    setCode("");
  }

  function requestCode(address: string) {
    return run(async signal => {
      try {
        await accountRequest<{ ok: true }>(resetting ? "request-reset" : "request-code", { email: address }, signal);
      } catch (error) {
        // A refresh during the cooldown must still allow entry of the first code.
        if (!signal.aborted && error instanceof AccountError && error.status === 429) {
          if (!enterCode) showCode(address);
          setResendAt(Date.now() + 60_000);
        }
        throw error;
      }
      if (signal.aborted) return;
      showCode(address);
      setResendAt(Date.now() + 60_000);
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (requestStep) {
      const address = String(data.get("email")).trim().toLowerCase();
      if (address === email && resendAt > Date.now()) {
        setError("");
        showCode(address);
      } else {
        void requestCode(address);
      }
      return;
    }
    void run(async signal => {
      if (resetting) {
        await accountRequest<{ ok: true }>("reset", {
          email, code, password: data.get("password"), password_confirmation: data.get("password_confirmation"),
        }, signal);
        if (!signal.aborted) {
          selectMode("login");
          setChanged("Пароль изменён. Войдите с новым паролем.");
          notifyAccountChange();
        }
        return;
      }
      const { customer } = await accountRequest<{ customer: AccountCustomer }>(mode, {
        email: enterCode ? email : data.get("email"), password: data.get("password"),
        ...(registering ? { first_name: data.get("first_name"), last_name: data.get("last_name"), password_confirmation: data.get("password_confirmation"), consent: data.get("consent") === "on" } : {}),
        ...(enterCode ? { code } : {}),
      }, signal);
      if (!signal.aborted) { notifyAccountChange(); onSignedIn(customer); }
    });
  }

  function changeEmail() {
    focusAfterStep.current = true;
    setEnterCode(false);
    setCode("");
    setError("");
  }

  function selectMode(nextMode: typeof mode) {
    focusAfterStep.current = true;
    setMode(nextMode);
    setChanged("");
    setResendAt(0);
    setEnterCode(false);
    setCode("");
    setError("");
  }

  return <section className={styles.loginZone} aria-labelledby="account-auth-title">
    <div className={styles.authPanel}>
      {newPassword && <button type="button" className={styles.backButton} disabled={busy} onClick={() => enterCode ? changeEmail() : selectMode("login")}><span aria-hidden="true">←</span> Назад</button>}
      <h1 id="account-auth-title">{resetting ? enterCode ? "Смена пароля" : "Восстановление пароля" : enterCode ? "Подтвердите почту" : registering ? "Регистрация" : "Вход в личный кабинет"}</h1>
      <form className={styles.form} onSubmit={submit} key={enterCode ? "verify" : mode}>
        <fieldset className={styles.fields} disabled={busy}>
          {changed && <p role="status" className={styles.authHint}>{changed}</p>}
          {requestStep && <p className={styles.authHint}>{resetting ? "Укажите почту, с которой вы зарегистрировались." : "Отправим на почту код подтверждения. Он нужен только при регистрации."}</p>}
          {!enterCode && <label className={styles.field}>Email<input ref={focusField} className={styles.input} name="email" type="email" autoComplete={registering ? "email" : "username"} defaultValue={email} maxLength={254} required /></label>}
          {enterCode && <>
            <p id="email-code-help" className={styles.authHint}>{resetting ? <>Если для <strong>{email}</strong> есть аккаунт, на эту почту придёт код.</> : <>Отправили код на <strong>{email}</strong>.</>} Код действует 10 минут. Если письма нет, проверьте папку «Спам».</p>
            <label className={styles.field}>Код из письма<input ref={focusField} className={styles.input} name="code" type="text" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} aria-describedby="email-code-help" value={code} onChange={event => setCode(event.currentTarget.value.replace(/\D/g, "").slice(0, 6))} required /></label>
          </>}
          {!requestStep && <>
            {registering && <>
              <label className={styles.field}>Имя<input className={styles.input} name="first_name" autoComplete="given-name" maxLength={80} required /></label>
              <label className={styles.field}>Фамилия<input className={styles.input} name="last_name" autoComplete="family-name" maxLength={80} /></label>
            </>}
            <PasswordField newPassword={newPassword} resetting={resetting} />
            {mode === "login" && emailCodeEnabled && <button type="button" className={styles.methodButton} onClick={event => {
              setEmail(String(new FormData(event.currentTarget.form!).get("email")).trim());
              selectMode("reset");
            }}>Забыли пароль?</button>}
            {newPassword && <>
              <p className={styles.helperText}>Не менее 8 символов</p>
              <label className={styles.field}>Повторите пароль<input className={styles.input} name="password_confirmation" type="password" autoComplete="new-password" minLength={8} maxLength={128} required /></label>
              {registering && <ConsentField />}
            </>}
          </>}
          {error && <p className={styles.error} role="alert">{error}</p>}
          <button className={styles.primaryButton} type="submit" disabled={busy || (enterCode && code.length !== 6)}>{busy ? "Подождите…" : requestStep ? "Получить код" : resetting ? "Сохранить пароль" : registering ? "Создать аккаунт" : "Войти"}</button>
          {enterCode && <div className={styles.codeActions}>
            <ResendButton key={resendAt} until={resendAt} resend={() => void requestCode(email)} />
            <button type="button" className={styles.methodButton} onClick={changeEmail}>Изменить email</button>
          </div>}
        </fieldset>
      </form>
      {mode === "login" && <button type="button" className={styles.signupButton} disabled={busy} onClick={() => selectMode("register")}>Зарегистрироваться</button>}
    </div>
  </section>;
}

function Profile({ customer, onChange, onExpired, onSecurityChange }: { onSecurityChange?: (notice: string) => void; customer: AccountCustomer; onChange: (customer: AccountCustomer) => void; onExpired: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    setBusy(true); setError(""); setSaved(false);
    try {
      const result = await accountRequest<{ customer: AccountCustomer }>("profile", { first_name: data.get("first_name"), last_name: data.get("last_name"), phone: data.get("phone") });
      onChange(result.customer); setSaved(true);
    } catch (error) {
      if (error instanceof AccountError && error.status === 401) onExpired();
      else setError(errorText(error));
    } finally { setBusy(false); }
  }
  return <section aria-labelledby="profile-title" className={styles.profile}>
    <h2 id="profile-title">Личные данные</h2>
    <p className={styles.intro}>Используем эти данные для оформления и доставки заказов.</p>
    <form className={styles.form} onSubmit={submit} onChange={() => setSaved(false)}>
      <fieldset className={styles.fields} disabled={busy}>
        <label className={styles.field}>Имя<input className={styles.input} name="first_name" autoComplete="given-name" defaultValue={customer.first_name} maxLength={80} required /></label>
        <label className={styles.field}>Фамилия<input className={styles.input} name="last_name" autoComplete="family-name" defaultValue={customer.last_name} maxLength={80} /></label>
        <label className={styles.field}>Email<input className={styles.input} type="email" autoComplete="email" value={customer.email} readOnly /></label>
        <label className={styles.field}>Телефон<input className={styles.input} name="phone" type="tel" autoComplete="tel" defaultValue={customer.phone} maxLength={32} /></label>
        {error && <p className={styles.error} role="alert">{error}</p>}
        {saved && <p className={styles.helperText} role="status">Данные сохранены</p>}
        <button className={styles.primaryButton} disabled={busy} type="submit">{busy ? "Сохраняем…" : "Сохранить изменения"}</button>
      </fieldset>
    </form>
    {onSecurityChange && <AccountSecurity email={customer.email} onDone={onSecurityChange} />}
  </section>;
}

function CopyOrder({ number }: { number: number }) {
  const [label, setLabel] = useState("Скопировать номер заказа");
  async function copy() {
    try { await navigator.clipboard.writeText(String(number)); setLabel("Номер скопирован"); }
    catch { setLabel("Выделите номер заказа вручную"); }
  }
  return <button type="button" className={styles.orderAction} onClick={copy} aria-live="polite">{label}</button>;
}

function BuyAgain({ product, variantId }: { product: Product; variantId?: string }) {
  const { addToCart } = useCart();
  const [busy, setBusy] = useState(false);
  const variant = product.variants.find(item => item.variantId === variantId && item.available);
  if (!product.available || product.isSoldOut || product.isPreview) return <small>Нет в наличии</small>;
  if (!variant) return <Link className={styles.orderAction} href={`/product/${product.id}`}>Выбрать вариант</Link>;
  const color = product.colors.find(option => option.name === variant.options.Цвет) ?? { name: variant.options.Цвет ?? "", hex: "" };
  return <button type="button" className={styles.orderAction} disabled={busy} onClick={async () => {
    setBusy(true);
    try { await addToCart({ product, selectedColor: color, selectedSize: variant.options.Размер ?? "", variantId: variant.variantId, quantity: 1 }); }
    finally { setBusy(false); }
  }}>{busy ? "Добавляем…" : `Купить снова · ${money(variant.price, "RUB")}`}</button>;
}

const statuses: Record<string, string> = { pending: "В обработке", completed: "Выполнен", canceled: "Отменён", archived: "В архиве", requires_action: "Требует внимания" };
const money = (value: number, currency: string) => new Intl.NumberFormat("ru-RU", { style: "currency", currency: /^[a-z]{3}$/i.test(currency) ? currency.toUpperCase() : "RUB", maximumFractionDigits: 2 }).format(value);

function Orders({ onExpired }: { onExpired: () => void }) {
  const { products } = useCatalog();
  const [data, setData] = useState<{ orders: AccountOrder[]; count: number } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    accountRequest<{ orders: AccountOrder[]; count: number }>("orders", undefined, controller.signal).then(setData).catch(error => {
      if (controller.signal.aborted) return;
      if (error instanceof AccountError && error.status === 401) onExpired();
      else setError(errorText(error));
    });
    return () => controller.abort();
  }, [retry, onExpired]);
  async function loadMore() {
    if (!data || busy) return;
    setBusy(true); setError("");
    try {
      const next = await accountRequest<{ orders: AccountOrder[]; count: number }>(`orders?offset=${data.orders.length}`);
      setData({ orders: [...data.orders, ...next.orders], count: next.count });
    } catch (error) {
      if (error instanceof AccountError && error.status === 401) onExpired();
      else setError(errorText(error));
    } finally { setBusy(false); }
  }
  return <section className={styles.orders} aria-labelledby="orders-title">
    <h2 id="orders-title">Мои заказы</h2>
    {!!data?.orders.length && <p className={styles.intro}>Откройте заказ, чтобы проверить доставку или оформить возврат.</p>}
    {error && <div role="alert"><p className={styles.error}>{error}</p><button className={styles.methodButton} type="button" onClick={() => { setError(""); setRetry(value => value + 1); }}>Повторить</button></div>}
    {!data && !error && <p className={styles.helperText} role="status">Загружаем заказы…</p>}
    {data?.orders.length === 0 && <div className={styles.empty}><p>Пока нет заказов</p><Link href="/catalog" className={styles.catalogLink}>Перейти в каталог</Link></div>}
    {data?.orders.map(order => <details className={styles.order} key={order.id}>
      <summary>
        <span>Заказ № {order.display_id}<small>{new Date(order.created_at).toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" })}</small></span>
        <span className={styles.orderStatus}>{order.status === "canceled" ? statuses.canceled : order.shipments?.[0]?.status || statuses[order.status] || "В обработке"}</span>
        <span>{money(order.total, order.currency_code)}</span>
        <span className={styles.disclosure} aria-hidden="true" />
      </summary>
      <CopyOrder number={order.display_id} />
      <ul>{order.items.map(item => {
        const product = item.product_id ? products.find(p => p.productId === item.product_id) : undefined;
        const description = <span>{item.title} × {item.quantity}{item.variant_title && <small>{item.variant_title}</small>}</span>;
        return <li key={item.id}>
          {product ? <div className={styles.reorder}><Link className={styles.orderProduct} href={`/product/${product.id}`}>
            {product.images[0] && <ProductPhoto src={product.images[0]} alt="" width={60} height={80} />}
            {description}
          </Link>
            <BuyAgain product={product} variantId={item.variant_id} />
          </div> : description}
          <span>{money(item.total ?? item.unit_price * item.quantity, order.currency_code)}</span>
        </li>;
      })}
        {order.shipping_total !== null && <li><span>{order.shipping_methods.join(", ") || "Доставка"}</span><span>{money(order.shipping_total, order.currency_code)}</span></li>}
        {order.discount_total !== null && order.discount_total > 0 && <li><span>Скидка в заказе</span><span>{money(order.discount_total, order.currency_code)}</span></li>}
      </ul>
      {order.shipments?.map((shipment, index) => <ShipmentProgress key={index} shipment={shipment} />)}
      {order.status !== "canceled" && <OrderReturns order={order} />}
    </details>)}
    {data && data.orders.length < data.count && <button type="button" className={styles.methodButton} disabled={busy} onClick={() => void loadMore()}>{busy ? "Загружаем…" : "Показать ещё"}</button>}
  </section>;
}

function AccountPanel({ customer, onChange, onLogout, emailCodeEnabled }: { emailCodeEnabled: boolean; customer: AccountCustomer; onChange: (customer: AccountCustomer) => void; onLogout: (notice?: string) => void }) {
  const readTab = () => ["#addresses", "#orders"].includes(window.location.hash) ? window.location.hash.slice(1) : "profile";
  const [tab, setTab] = useState(readTab);
  useEffect(() => {
    const changed = () => setTab(readTab());
    window.addEventListener("hashchange", changed);
    window.addEventListener("popstate", changed);
    return () => { window.removeEventListener("hashchange", changed); window.removeEventListener("popstate", changed); };
  }, []);
  const selectTab = (next: string) => {
    if (tab === next) return;
    window.history.pushState(null, "", "#" + next);
    setTab(next);
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const { clearCart, favoriteCount } = useCart();
  const expired = useCallback(() => { clearCart(); onLogout(); }, [clearCart, onLogout]);
  useEffect(() => {
    const cartId = getStoredCartId();
    if (!cartId) return;
    const controller = new AbortController();
    accountRequest("cart", { cart_id: cartId, cart_access_token: getCartAccessToken(cartId) }, controller.signal).catch(error => {
      if (!controller.signal.aborted) setNotice(error instanceof AccountError && error.status === 401 ? "Сессия истекла. Войдите ещё раз." : "Не удалось связать текущую корзину с аккаунтом. Попробуйте войти ещё раз.");
    });
    return () => controller.abort();
  }, []);
  async function logout() {
    setBusy(true); setError("");
    try { await accountRequest("logout", {}); clearCart(); onLogout(); }
    catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }
  return <div className={styles.accountShell}>
    <header className={styles.accountHeading}><div><h1>Личный кабинет</h1><p>{[customer.first_name, customer.last_name].filter(Boolean).join(" ") || customer.email}</p></div><button type="button" className={styles.logoutButton} onClick={() => void logout()} disabled={busy}>{busy ? "Выходим…" : "Выйти"}</button></header>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {notice && <p className={styles.helperText} role="status">{notice}</p>}
    <div className={styles.accountBody}>
      <nav className={styles.navigation} aria-label="Разделы личного кабинета">
        <button type="button" aria-current={tab === "profile" ? "page" : undefined} onClick={() => selectTab("profile")}>Личные данные</button>
        <button type="button" aria-current={tab === "addresses" ? "page" : undefined} onClick={() => selectTab("addresses")}>Адреса</button>
        <button type="button" aria-current={tab === "orders" ? "page" : undefined} onClick={() => selectTab("orders")}>Мои заказы</button>
        <Link href="/favorites">Избранное{favoriteCount > 0 && <span className={styles.favCount}> {favoriteCount}</span>}</Link>
      </nav>
      {tab === "profile" ? <Profile customer={customer} onChange={onChange} onExpired={expired} onSecurityChange={emailCodeEnabled ? onLogout : undefined} /> : tab === "addresses" ? <AddressBook onExpired={expired} /> : <Orders onExpired={expired} />}
    </div>
  </div>;
}

export default function AccountClient() {
  const [customer, setCustomer] = useState<AccountCustomer | null>(null);
  const [emailCodeEnabled, setEmailCodeEnabled] = useState(false);
  const [loading, setLoading] = useState(storefrontDataMode === "medusa");
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (storefrontDataMode !== "medusa") return;
    const controller = new AbortController();
    accountRequest<{ customer: AccountCustomer | null; emailCodeEnabled?: true }>("session", undefined, controller.signal).then(data => {
      if (!controller.signal.aborted) {
        setCustomer(data.customer);
        setEmailCodeEnabled(data.emailCodeEnabled === true);
      }
    }).catch(error => {
      if (!controller.signal.aborted) setError(errorText(error));
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [retry]);
  const [notice, setNotice] = useState("");
  const signedOut = useCallback((message = "") => { notifyAccountChange(); setNotice(message); setCustomer(null); }, []);
  if (storefrontDataMode !== "medusa") return <main className={styles.page}><section className={styles.loginZone}><div className={styles.authPanel}><h1>Личный кабинет</h1><p className={styles.helperText}>Регистрация и вход доступны на основном сайте.</p><a href="https://www.mariomikke.shop/account" className={styles.catalogLink}>Открыть личный кабинет</a></div></section></main>;
  return <main className={styles.page}>
    {loading ? <div className={styles.loginZone}><p role="status">Загружаем личный кабинет…</p></div> : error ? <section className={styles.loginZone}><div className={styles.authPanel}><h1>Личный кабинет</h1><p className={styles.error} role="alert">{error}</p><button type="button" className={styles.methodButton} onClick={() => { setLoading(true); setError(""); setRetry(value => value + 1); }}>Повторить</button></div></section> : customer ? <AccountPanel emailCodeEnabled={emailCodeEnabled} key={customer.id} customer={customer} onChange={setCustomer} onLogout={signedOut} /> : <AuthForm notice={notice} emailCodeEnabled={emailCodeEnabled} onSignedIn={setCustomer} />}
  </main>;
}
