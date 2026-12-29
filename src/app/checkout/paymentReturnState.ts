export type PaymentReturnState =
  | { readonly kind: "verifying" }
  | { readonly kind: "order_processing" }
  | { readonly kind: "success"; readonly trackingToken?: string; readonly orderNumber?: number }
  | { readonly kind: "failed" }
  | { readonly kind: "timeout" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "order_delayed" }
  | { readonly kind: "unverified" };
