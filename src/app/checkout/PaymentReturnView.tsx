import type { ReactNode } from "react";
import Link from "next/link";
import styles from "./checkout.module.css";
import type { PaymentReturnState } from "./paymentReturnState";

type ReturnIconKind = "success" | "failed" | "delayed" | "unverified";

function ReturnIcon({ kind }: { readonly kind: ReturnIconKind }) {
  const iconClassName = kind === "success"
    ? styles.returnIconSuccess
    : kind === "failed"
      ? styles.returnIconFailed
      : styles.returnIconNeutral;

  if (kind === "success") {
    return (
      <div className={`${styles.returnIcon} ${iconClassName}`} aria-hidden="true">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M20 6L9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
    );
  }

  if (kind === "failed") {
    return (
      <div className={`${styles.returnIcon} ${iconClassName}`} aria-hidden="true">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M18 6L6 18M6 6l12 12" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
    );
  }

  return (
    <div className={`${styles.returnIcon} ${iconClassName}`} aria-hidden="true">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="12" cy="12" r="10" />
        <path
          d={kind === "delayed" ? "M12 6v6l4 2" : "M12 16v-4M12 8h.01"}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

function ReturnActions({ children, support = true }: { readonly children: ReactNode; readonly support?: boolean }) {
  return <div className={styles.returnActions}>{children}
    {support && <Link href="/info/contacts" className={styles.returnButtonSecondary}>Связаться с магазином</Link>}
  </div>;
}

function contentFor(state: PaymentReturnState, recheck: () => void): ReactNode {
  const checkButton = <button type="button" className={styles.submitBtn} onClick={recheck}>Проверить статус</button>;
  switch (state.kind) {
    case "verifying":
      return (
        <>
          <div className={styles.returnSpinner} aria-hidden="true" />
          <h2 className={styles.returnTitle}>Проверяем статус оплаты...</h2>
          <p className={styles.returnText}>
            Пожалуйста, не закрывайте страницу. Мы получаем официальное подтверждение от платёжной системы.
          </p>
        </>
      );
    case "order_processing":
      return (
        <>
          <div className={styles.returnSpinner} aria-hidden="true" />
          <h2 className={styles.returnTitle}>Оплата подтверждена, формируем заказ...</h2>
          <p className={styles.returnText}>
            Платёж успешно принят. Завершаем регистрацию заказа и готовим подтверждение.
          </p>
        </>
      );
    case "success":
      return (
        <>
          <ReturnIcon kind="success" />
          <h2 className={styles.returnTitle}>Оплата прошла успешно! Заказ оформлен.</h2>
          <p className={styles.returnText}>
            {state.orderNumber && <><strong>Заказ № {state.orderNumber}</strong><br /></>}
            Спасибо за покупку! Мы приступим к сборке заказа.
          </p>
          <ReturnActions support={false}>
            {state.trackingToken
              ? <a href={`/order#${state.trackingToken}`} className={styles.submitBtn}>Посмотреть заказ</a>
              : <Link href="/account#orders" className={styles.submitBtn}>Мои заказы</Link>}
            <Link href="/catalog">Продолжить покупки</Link>
          </ReturnActions>
        </>
      );
    case "failed":
      return (
        <>
          <ReturnIcon kind="failed" />
          <h2 className={styles.returnTitle}>Оплата не была завершена или была отменена</h2>
          <p className={styles.returnText}>
            Если в банковском приложении видно списание, свяжитесь с магазином перед повторной оплатой.
          </p>
          <ReturnActions>
            <Link href="/checkout" className={styles.submitBtn}>Вернуться к оформлению</Link>
          </ReturnActions>
        </>
      );
    case "timeout":
      return (
        <>
          <ReturnIcon kind="delayed" />
          <h2 className={styles.returnTitle}>Ожидаем подтверждения оплаты</h2>
          <p className={styles.returnText}>
            Ответ пока не получен. Не оплачивайте заказ повторно. Проверьте статус через минуту.
          </p>
          <ReturnActions>
            {checkButton}
          </ReturnActions>
        </>
      );
    case "order_delayed":
      return (
        <>
          <ReturnIcon kind="delayed" />
          <h2 className={styles.returnTitle}>Оплата принята, заказ формируется</h2>
          <p className={styles.returnText}>
            Мы получили оплату и завершаем оформление заказа. Повторно платить не нужно.
          </p>
          <ReturnActions>
            {checkButton}
            <Link href="/catalog" className={styles.returnButtonSecondary}>Перейти в каталог</Link>
          </ReturnActions>
        </>
      );
    case "unavailable":
    case "unverified":
      return (
        <>
          <ReturnIcon kind="unverified" />
          <h2 className={styles.returnTitle}>Статус платежа не подтверждён</h2>
          <p className={styles.returnText}>
            {state.kind === "unavailable"
              ? "Проверка временно недоступна или срок ссылки истёк."
              : "Не удалось определить платёж. Откройте страницу возврата из банка в исходной вкладке."}
            {" "}Если деньги списаны, не платите повторно и свяжитесь с магазином.
          </p>
          <ReturnActions>
            {state.kind === "unavailable" && checkButton}
            <Link href="/catalog" className={styles.returnButtonSecondary}>Перейти в каталог</Link>
          </ReturnActions>
        </>
      );
  }
}

export function PaymentReturnView({ state, recheck }: { readonly state: PaymentReturnState; readonly recheck: () => void }) {
  return (
    <div className={styles.returnContainer} role="status" aria-live="polite">
      {contentFor(state, recheck)}
    </div>
  );
}
