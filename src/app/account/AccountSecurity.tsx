"use client";

import { useEffect, useState, type FormEvent } from "react";
import { AccountError, accountRequest } from "../../lib/account";
import styles from "./account.module.css";

export function ResendButton({ until, resend }: { until: number; resend: () => void }) {
  const [seconds, setSeconds] = useState(() => Math.max(0, Math.ceil((until - Date.now()) / 1000)));
  useEffect(() => {
    if (!until) return;
    const timer = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      setSeconds(remaining);
      if (!remaining) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [until]);
  return <button type="button" className={styles.methodButton} disabled={seconds > 0} onClick={resend}>
    {seconds > 0 ? `Повторная отправка через ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : "Отправить код повторно"}
  </button>;
}

export default function AccountSecurity({ email, onDone }: { email: string; onDone: (notice: string) => void }) {
  const [mode, setMode] = useState<"email" | "password" | null>(null);
  const [target, setTarget] = useState("");
  const [until, setUntil] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const changing = mode === "email";
  const title = changing ? "Изменить email" : "Изменить пароль";

  function select(next: typeof mode) {
    setMode(next);
    setError("");
    setTarget("");
    setUntil(0);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    if (!target) return requestCode(changing ? String(data.get("email")).trim().toLowerCase() : email);
    setError("");
    setBusy(true);
    try {
      await accountRequest(changing ? "change-email" : "reset", {
        email: target, code: data.get("code"), password: data.get("password"),
        ...(!changing ? { password_confirmation: data.get("password_confirmation") } : {}),
      });
      onDone(changing ? "Email изменён. Войдите с новым адресом." : "Пароль изменён. Войдите с новым паролем.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось сохранить изменения.");
    } finally { setBusy(false); }
  }

  async function requestCode(address: string) {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      await accountRequest(changing ? "request-change" : "request-reset", { email: address });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось запросить код.");
      if (!(reason instanceof AccountError && reason.status === 429)) return;
    } finally { setBusy(false); }
    setTarget(address);
    setUntil(Date.now() + 60_000);
  }

  if (!mode) return <div className={styles.security}>
    <button className={styles.methodButton} onClick={() => select("email")}>Изменить email</button>
    <button className={styles.methodButton} onClick={() => select("password")}>Изменить пароль</button>
  </div>;

  return <form className={styles.securityForm} onSubmit={submit} aria-label={title}>
    <fieldset className={styles.fields} disabled={busy}>
      <legend>{title}</legend>
      {!target && (changing
        ? <label className={styles.field}>Новый email<input className={styles.input} name="email" type="email" maxLength={254} required /></label>
        : <p className={styles.helperText}>Отправим код подтверждения на {email}.</p>)}
      {target && <>
        <p className={styles.helperText}>Введите код из письма на {target}. Код действует 10 минут.</p>
        <label className={styles.field}>Код из письма<input className={styles.input} name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required /></label>
        <label className={styles.field}>{changing ? "Текущий пароль" : "Новый пароль"}<input className={styles.input} name="password" type="password" autoComplete={changing ? "current-password" : "new-password"} maxLength={128} minLength={changing ? 1 : 8} required /></label>
        {!changing && <label className={styles.field}>Повторите пароль<input className={styles.input} name="password_confirmation" type="password" autoComplete="new-password" maxLength={128} minLength={8} required /></label>}
        <p className={styles.helperText}>После сохранения нужно будет войти заново.</p>
      </>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <button type="submit" className={styles.primaryButton}>{busy ? "Подождите…" : target ? title : "Получить код"}</button>
      <div className={styles.security}>
        {target && <ResendButton key={until} until={until} resend={() => void requestCode(target)} />}
        <button className={styles.methodButton} type="button" onClick={() => select(null)}>Отмена</button>
      </div>
    </fieldset>
  </form>;
}
