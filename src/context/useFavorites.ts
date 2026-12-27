import { useEffect, useRef, useState } from "react";
import { AccountError, accountRequest } from "../lib/account";

export const FAVORITES_STORAGE_KEY = "clothing-store-favorites";
const identityEvent = "mm-account-updated";
const changed = "mm-favorites-updated";
type List = { owner: string | null; products: string[] };

export function notifyAccountChange() {
  window.dispatchEvent(new Event(identityEvent));
  try { localStorage.setItem(identityEvent, String(Date.now())); } catch { /* Tab only. */ }
}

function guestList(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(FAVORITES_STORAGE_KEY) || "[]");
    return Array.isArray(saved) ? [...new Set(saved.filter((id): id is string =>
      typeof id === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(id)))] : [];
  } catch { return []; }
}

export function useFavorites(remote: boolean) {
  const [favoriteProductIds, display] = useState<string[]>([]);
  const [favoritesNotice, notify] = useState("");
  const [favoritesLoading, loading] = useState(true);
  const change = useRef<(id: string, remove: boolean) => void>(() => {});
  useEffect(() => {
    let owner: string | null = null;
    let current: string[] = [];
    let version = 0;
    let queue = Promise.resolve();
    let closed = false;
    const show = (ids: string[]) => { current = ids; display(ids); };
    const persistGuest = (ids: string[]) => {
      try { localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(ids)); }
      catch { notify("Избранное доступно только до закрытия страницы."); }
    };
    const schedule = (reset = false) => {
      const job = ++version;
      if (reset) {
        owner = null;
        show(guestList());
        loading(remote);
        notify("");
      }
      if (!remote) { show(guestList()); loading(false); return; }
      queue = queue.then(async () => {
        if (closed || job !== version) return;
        try {
          let list = await accountRequest<List>("favorites");
          if (closed || job !== version) return;
          if (!list.owner) { owner = null; show(guestList()); notify(""); return; }
          owner = list.owner;
          const guest = guestList();
          const merged = [...new Set([...list.products, ...guest])];
          if (merged.length > 200) {
            show(list.products);
            notify("В избранном можно сохранить до 200 товаров. Удалите лишние и обновите страницу, чтобы добавить товары из браузера.");
            return;
          }
          show(merged);
          for (let i = 0; i < guest.length; i += 30) {
            const add = guest.slice(i, i + 30);
            list = await accountRequest<List>("favorites", { owner, add, remove: [] });
            if (closed || owner !== list.owner) return;
            persistGuest(guestList().filter(id => !add.includes(id)));
          }
          if (job === version) { show(list.products); notify(""); }
        } catch (error) {
          if (closed || job !== version) return;
          if (error instanceof AccountError && error.status === 401) {
            owner = null; show(guestList()); notify("Войдите снова для синхронизации избранного.");
          } else notify("Не удалось синхронизировать избранное. Обновите страницу для повтора.");
        } finally { if (!closed && job === version) loading(false); }
      });
    };
    change.current = (id, remove) => {
      const active = current.includes(id);
      if (remove && !active) return;
      if (!active && current.length >= 200) { notify("Можно сохранить до 200 товаров."); return; }
      const previous = current;
      const updated = active ? current.filter(value => value !== id) : [...current, id];
      show(updated);
      if (!owner) {
        persistGuest(updated);
        if (remote) schedule();
        return;
      }
      const account = owner;
      const job = ++version;
      const patch = { owner: account, add: active ? [] : [id], remove: active ? [id] : [] };
      queue = queue.then(async () => {
        if (closed || owner !== account) return;
        try {
          const list = await accountRequest<List>("favorites", patch);
          if (closed || owner !== account) return;
          if (job === version) { show(list.products); notify(""); }
          try { localStorage.setItem(changed, String(Date.now())); } catch { /* No cross-tab events. */ }
        } catch (error) {
          if (closed || owner !== account || job !== version) return;
          if (error instanceof AccountError && [401, 409].includes(error.status)) schedule(true);
          else {
            show(previous);
            notify("Изменения не сохранены. Обновите страницу и повторите попытку.");
          }
        } finally { if (!closed && job === version) loading(false); }
      });
    };
    const refresh = () => schedule();
    const reset = () => schedule(true);
    const storage = (e: StorageEvent) => {
      if (e.key === identityEvent || !e.key) reset();
      else if (e.key === changed || (!owner && e.key === FAVORITES_STORAGE_KEY)) refresh();
    };
    const start = window.setTimeout(reset, 0);
    const restore = (event: PageTransitionEvent) => { if (event.persisted) reset(); };
    window.addEventListener("pageshow", restore);
    window.addEventListener(identityEvent, reset);
    window.addEventListener("storage", storage);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => {
      closed = true;
      window.clearTimeout(start);
      window.removeEventListener("pageshow", restore);
      window.removeEventListener(identityEvent, reset);
      window.removeEventListener("storage", storage);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [remote]);
  return { favoriteProductIds, favoritesLoading, favoritesNotice,
    toggleFavorite: (id: string) => change.current(id, false),
    removeFavorite: (id: string) => change.current(id, true) };
}
