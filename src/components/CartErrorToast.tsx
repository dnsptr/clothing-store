"use client";

import { useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCart } from "../context/CartContext";
import styles from "./CartErrorToast.module.css";

export default function CartErrorToast() {
  const { cartError, dismissCartError, cartAddition, dismissCartAddition } = useCart();
  const pathname = usePathname();
  useEffect(() => {
    if (!cartAddition) return;
    const timer = window.setTimeout(dismissCartAddition, 5500);
    return () => window.clearTimeout(timer);
  }, [cartAddition, dismissCartAddition]);
  if (!cartError && !cartAddition) return null;

  return (
    <div className={`${styles.toast} ${!cartError ? styles.success : ""}`}>
      <div className={styles.message} role={cartError ? "alert" : "status"}>
        {cartError || <><strong>Товар добавлен в корзину</strong><br />{cartAddition?.productName}</>}
        {!cartError && pathname !== "/cart" && <Link href="/cart" className={styles.cartLink} onClick={dismissCartAddition}>Перейти в корзину</Link>}
      </div>
      <button
        type="button"
        className={styles.dismiss}
        onClick={cartError ? dismissCartError : dismissCartAddition}
        aria-label="Закрыть сообщение"
      >
        ×
      </button>
    </div>
  );
}
