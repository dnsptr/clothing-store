const STORAGE_KEY = "clothing-store-payment-return";
const CART_ID = /^cart_[0-9A-HJKMNP-TV-Z]{26}$/;
const RETURN_TOKEN = /^[\w-]{64,180}$/;

type CheckoutContext = {
  cartId: string;
  cartAccessToken: string;
  returnToken?: string;
  paymentConfirmed: boolean;
};

export type PaymentReturnContext =
  | { kind: "attempt"; token: string; cartId: string | null; paymentConfirmed: boolean }
  | ({ kind: "legacy" } & CheckoutContext);

export function rememberPaymentReturnContext(context: CheckoutContext): void {
  // A new return URL works without storage. Only older bank links need a cart credential.
  const stored = context.returnToken
    ? { cartId: context.cartId, returnToken: context.returnToken }
    : context;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  } catch (error) {
    if (!context.returnToken) throw error;
  }
}

function storedCheckout() {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    const value = raw && JSON.parse(raw);
    if (typeof value?.cartId === "string" && CART_ID.test(value.cartId)) return value;
  } catch {
    // The bank can open a different browser or an isolated webview.
  }
  return null;
}

// Scope reloads to this history entry. A fresh navigation must never inherit an
// earlier successful return just because the two links opened in the same tab.
function saveEntry(context: PaymentReturnContext | null) {
  const entry = context?.kind === "attempt"
    ? { token: context.token, confirmed: context.paymentConfirmed }
    : { legacyCart: context?.cartId ?? null };
  window.history.replaceState({ ...window.history.state, mmPayment: entry }, "", window.location.pathname);
}

export function getPaymentReturnContext(): PaymentReturnContext | null {
  const stored = storedCheckout();
  const tokens = new URLSearchParams(window.location.search).getAll("mm_return");
  const entry = window.location.search ? null : window.history.state?.mmPayment;
  const token = tokens.length ? tokens[0] : entry?.token;
  let context: PaymentReturnContext | null = null;
  if (tokens.length || token !== undefined) {
    if (tokens.length <= 1 && typeof token === "string" && RETURN_TOKEN.test(token)) {
      context = {
        kind: "attempt", token,
        cartId: stored?.returnToken === token ? stored.cartId : null,
        paymentConfirmed: entry?.confirmed === true,
      };
    }
  } else if (stored && !stored.returnToken && typeof stored.cartAccessToken === "string" &&
      /^[a-f0-9]{64}$/.test(stored.cartAccessToken) && typeof stored.paymentConfirmed === "boolean" &&
      (entry ? entry.legacyCart === stored.cartId : !stored.paymentConfirmed)) {
    context = { kind: "legacy", cartId: stored.cartId, cartAccessToken: stored.cartAccessToken,
      paymentConfirmed: stored.paymentConfirmed };
  }
  saveEntry(context);
  return context;
}

export function recordPaymentConfirmation(context: PaymentReturnContext) {
  context.paymentConfirmed = true;
  if (context.kind === "legacy") rememberPaymentReturnContext(context);
  saveEntry(context);
}
