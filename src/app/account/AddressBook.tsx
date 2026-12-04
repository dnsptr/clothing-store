"use client";

import { useEffect, useState, type FormEvent } from "react";
import { accountRequest, AccountError, type AccountAddress } from "../../lib/account";
import styles from "./account.module.css";

type AddressPage = { addresses: AccountAddress[]; count: number };
const fields = [
  ["address_name", "Название адреса", 80, "off"],
  ["first_name", "Имя получателя", 80, "given-name", true],
  ["last_name", "Фамилия", 80, "family-name"],
  ["phone", "Телефон", 32, "tel"],
  ["postal_code", "Индекс", 6, "postal-code"],
  ["city", "Город", 100, "address-level2", true],
  ["address_1", "Улица и дом", 200, "address-line1", true],
  ["address_2", "Квартира или офис", 100, "address-line2"],
] as const;

export default function AddressBook({ onExpired }: { onExpired: () => void }) {
  const [data, setData] = useState<AddressPage>();
  const [edit, setEdit] = useState<AccountAddress | "new">();
  const [deleting, setDeleting] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    accountRequest<AddressPage>("addresses", undefined, controller.signal).then(result => {
      if (!controller.signal.aborted) setData(result);
    }).catch(error => {
      if (controller.signal.aborted) return;
      if (error instanceof AccountError && error.status === 401) onExpired();
      else setError("Не удалось загрузить адреса. Попробуйте ещё раз.");
    });
    return () => controller.abort();
  }, [retry, onExpired]);

  const refresh = () => { setData(undefined); setError(""); setRetry(value => value + 1); };
  const open = (address: AccountAddress | "new") => { setEdit(address); setError(""); setNotice(""); setDeleting(undefined); };
  function report(error: unknown) {
    if (error instanceof AccountError && error.status === 401) onExpired();
    else setError(error instanceof Error ? error.message : "Не удалось выполнить запрос.");
  }

  async function mutate(action: string, input: object, message: string) {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await accountRequest(action, input);
      setEdit(undefined); setDeleting(undefined); setNotice(message); refresh();
    } catch (error) { report(error); }
    finally { setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = Object.fromEntries(new FormData(event.currentTarget));
    void mutate("save-address", edit && edit !== "new" ? { ...input, id: edit.id } : input, "Адрес сохранён");
  }

  async function more() {
    if (!data || busy) return;
    setBusy(true); setError("");
    try {
      const next = await accountRequest<AddressPage>(`addresses?offset=${data.addresses.length}`);
      setData({ count: next.count, addresses: [...data.addresses, ...next.addresses] });
    } catch (error) { report(error); }
    finally { setBusy(false); }
  }

  return <section className={styles.profile} aria-labelledby="address-book-title">
    <h2 id="address-book-title">Адреса</h2>
    {notice && <p className={styles.helperText} role="status">{notice}</p>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    {!data && (error ? <button className={styles.methodButton} type="button" onClick={refresh}>Повторить</button> : <p className={styles.helperText} role="status">Загружаем адреса…</p>)}
    {data && !edit && !data.addresses.length && <p className={styles.helperText}>У вас пока нет сохранённых адресов.</p>}
    {data && !edit && <button className={styles.methodButton} type="button" onClick={() => open("new")} disabled={busy}>Добавить адрес</button>}
    {edit && <form className={styles.form} key={edit === "new" ? edit : edit.id} onSubmit={submit}>
      <fieldset className={styles.fields} disabled={busy}>
        <legend>{edit === "new" ? "Новый адрес" : "Редактирование адреса"}</legend>
        {fields.map(([name, label, maxLength, autoComplete, required]) => (
          <label key={name} className={styles.field}>{label}
            <input className={styles.input} name={name} autoComplete={autoComplete} maxLength={maxLength} required={required}
              type={name === "phone" ? "tel" : "text"} inputMode={name === "postal_code" ? "numeric" : undefined}
              pattern={name === "postal_code" ? "[0-9]{6}" : undefined} defaultValue={edit === "new" ? "" : edit[name]} />
          </label>
        ))}
        <div className={styles.addressActions}>
          <button className={styles.primaryButton} type="submit">{busy ? "Сохраняем…" : "Сохранить адрес"}</button>
          <button className={styles.methodButton} type="button" onClick={() => { setEdit(undefined); setError(""); }}>Отмена</button>
        </div>
      </fieldset>
    </form>}
    {!edit && data?.addresses.map(address => <article className={styles.address} key={address.id}>
      <h3>{address.address_name || address.city}</h3>
      <p>{[address.postal_code, address.city, address.address_1, address.address_2].filter(Boolean).join(", ")}</p>
      <p>{[address.first_name, address.last_name].filter(Boolean).join(" ")}{address.phone && `, ${address.phone}`}</p>
      {deleting === address.id && <p>Удалить этот адрес?</p>}
      <div className={styles.addressActions}>
        {deleting === address.id ? <>
          <button className={styles.methodButton} type="button" disabled={busy} onClick={() => void mutate("remove-address", { id: address.id }, "Адрес удалён")}>Да, удалить</button>
          <button className={styles.methodButton} type="button" disabled={busy} onClick={() => setDeleting(undefined)}>Отмена</button>
        </> : <>
          <button className={styles.methodButton} type="button" disabled={busy} onClick={() => open(address)}>Изменить</button>
          <button className={styles.methodButton} type="button" disabled={busy} onClick={() => { setDeleting(address.id); setError(""); setNotice(""); }}>Удалить</button>
        </>}
      </div>
    </article>)}
    {!edit && data && data.addresses.length < data.count && <button className={styles.methodButton} type="button" disabled={busy} onClick={() => void more()}>Показать ещё</button>}
  </section>;
}
