import styles from "./checkout.module.css";

export default function PaymentMethods() {
  return (
    <section className={styles.payment} aria-labelledby="checkout-payment">
      <h2 className={styles.sectionTitle} id="checkout-payment">Способ оплаты</h2>
      <p>Выберите способ на защищённой странице Т‑Банка после подтверждения заказа.</p>
      <details name="payment-info" open>
        <summary>
          <svg width="24" height="24" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5" fill="none" aria-hidden="true">
            <rect x="2" y="4.5" width="20" height="15" rx="2"/><path d="M2 9h20M6 15h5"/>
          </svg>
          Банковской картой онлайн
          <span className={styles.networks}>
            <svg viewBox="0 0 48 24" role="img" aria-label="Мир">
              <path fill="#078553" d="M3 18V6h5l2 7 2-7h5v12h-4v-7l-2 7H9l-2-7v7zm16 0V6h4v7l5-7h4v12h-4v-7l-5 7zm15 0v-7h11q-1 4-5 4h-2v3z"/>
              <path fill="#129bce" d="M33 6h8q4 0 4 4h-6q-4 0-6-4"/>
            </svg>
            <svg viewBox="0 0 48 24" role="img" aria-label="Visa">
              <text x="3" y="18" fontFamily="Arial, sans-serif" fontStyle="italic" fontSize="17" fontWeight="900" fill="#183388">VISA</text>
            </svg>
            <svg viewBox="0 0 48 24" role="img" aria-label="Mastercard">
              <circle cx="18" cy="12" r="10" fill="#eb001b"/><circle cx="30" cy="12" r="10" fill="#f79e1b"/><path d="M24 4a10 10 0 0 1 0 16 10 10 0 0 1 0-16" fill="#ff5f00"/>
            </svg>
          </span>
        </summary>
        <p>Введите данные карты на странице банка и подтвердите платёж. Магазин не получает реквизиты карты.</p>
      </details>
      <details name="payment-info">
        <summary>
          <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
            <path fill="#663b93" d="M2 3v8l5 4V8z"/><path fill="#da206e" d="M2 3l14 7-5 2-4-4z"/>
            <path fill="#f9b500" d="M7 1l5 3v4L7 6z"/><path fill="#64b22e" d="M7 8l9-4v5l-5 3z"/>
            <path fill="#14952b" d="M16 4l6 4-6 4V9z"/><path fill="#009bd5" d="M2 21V10l5 5v3z"/>
            <path fill="#0064ae" d="M2 21l9-9 5 2z"/><path fill="#f58020" d="M7 23v-5l5-3v5z"/>
            <path fill="#00a99b" d="M11 12l5-3 6 3-6 4z"/>
          </svg>
          СБП
          <small>Если доступна у банка</small>
        </summary>
        <p>Если на странице банка есть СБП, выберите её и подтвердите перевод в приложении банка. На компьютере отсканируйте QR-код телефоном.</p>
      </details>
    </section>
  );
}
