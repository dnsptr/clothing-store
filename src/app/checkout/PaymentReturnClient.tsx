"use client";

import { PaymentReturnView } from "./PaymentReturnView";
import { usePaymentReturnStatus } from "./usePaymentReturnStatus";

export default function PaymentReturnClient() {
  const { state, recheck } = usePaymentReturnStatus();
  return <PaymentReturnView state={state} recheck={recheck} />;
}
