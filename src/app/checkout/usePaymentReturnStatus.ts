"use client";

import { useEffect, useRef, useState } from "react";
import { getStoredCartId, useCart } from "@/context/CartContext";
import { purchaseTrackingEnabled, trackMetricaPurchase } from "@/lib/metrica";
import { getMedusaPaymentStatus, getPaymentReturnStatus, medusaRequest } from "@/lib/medusa";
import { getPaymentReturnContext, recordPaymentConfirmation, type PaymentReturnContext } from "@/lib/paymentReturnContext";
import { getPaymentPollConfig } from "./paymentPollConfig";
import type { PaymentReturnState } from "./paymentReturnState";

export function usePaymentReturnStatus() {
  const { clearCart } = useCart();
  const clearCartRef = useRef(clearCart);
  const contextRef = useRef<PaymentReturnContext | null | undefined>(undefined);
  const [state, setState] = useState<PaymentReturnState>({ kind: "verifying" });
  const [round, setRound] = useState(0);

  useEffect(() => {
    clearCartRef.current = clearCart;
  }, [clearCart]);

  useEffect(() => {
    if (contextRef.current === undefined) contextRef.current = getPaymentReturnContext();
    const context = contextRef.current;
    const controller = new AbortController();
    const { intervalMs, maxAttempts } = getPaymentPollConfig();
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout>;

    async function poll() {
      if (!context) {
        setState({ kind: "unverified" });
        return;
      }
      attempts++;
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
        const result = context.kind === "attempt"
          ? await getPaymentReturnStatus(context.token, signal)
          : await getMedusaPaymentStatus(context.cartId, signal, context.cartAccessToken);
        if (controller.signal.aborted) return;
        if (!result) {
          setState({ kind: context.paymentConfirmed ? "order_delayed" : "unavailable" });
          return;
        }
        if (result.payment === "confirmed") {
          if (!context.paymentConfirmed) recordPaymentConfirmation(context);
          if (result.order === "ready") {
            setState({ kind: "success" });
            if (context.cartId) {
              // Read the original cart credential before clearCart removes it.
              const options = {
                method: "POST" as const, body: { cart_id: context.cartId },
                ...(context.kind === "legacy" ? { cartAccessToken: context.cartAccessToken } : {}),
              };
              void medusaRequest<{ token: string; display_id?: number }>("/store/order-link", {
                ...options,
                signal: AbortSignal.any([controller.signal, AbortSignal.timeout(4000)]),
              }).then(data => {
                if (!controller.signal.aborted && typeof data.token === "string" && /^[\w-]{64,256}$/.test(data.token)) {
                  const number = data.display_id;
                  setState({ kind: "success", trackingToken: data.token,
                    orderNumber: typeof number === "number" && Number.isSafeInteger(number) && number > 0 ? number : undefined });
                }
              }).catch(() => { /* Email and account remain available independently. */ });
              if (purchaseTrackingEnabled()) {
                void medusaRequest<{ purchase: unknown }>("/store/order-purchase", {
                  ...options, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(4000)]),
                }).then(data => {
                  if (!controller.signal.aborted) return trackMetricaPurchase(data.purchase);
                }).catch(() => { /* Analytics cannot affect checkout or order tracking. */ });
              }
            }
            if (context.cartId && getStoredCartId() === context.cartId) clearCartRef.current();
            return;
          }
        } else if (result.payment === "failed") {
          setState({ kind: context.paymentConfirmed ? "order_delayed" : "failed" });
          return;
        }
        setState({ kind: context.paymentConfirmed ? "order_processing" : "verifying" });
      } catch {
        if (controller.signal.aborted) return;
        // Transport errors cannot establish a failed payment.
      }
      if (attempts >= maxAttempts) {
        setState({ kind: context.paymentConfirmed ? "order_delayed" : "timeout" });
        return;
      }
      timer = setTimeout(poll, intervalMs);
    }

    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [round]);

  function recheck() {
    setState({ kind: contextRef.current?.paymentConfirmed ? "order_processing" : "verifying" });
    setRound((previous) => previous + 1);
  }

  return { state, recheck };
}
