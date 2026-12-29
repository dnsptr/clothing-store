import { useEffect, useMemo, useRef, useState } from "react";
import type { CdekDeliveryPoint } from "../../lib/cdek";
import type { YandexDeliveryPoint } from "../../lib/yandex-delivery";
import styles from "./PickupPicker.module.css";

type Point = CdekDeliveryPoint | YandexDeliveryPoint;

type Props<T extends Point> = {
  carrier: "СДЭК" | "Яндекс Маркет";
  points: readonly T[];
  selected: T | null;
  onSelect: (point: T) => void;
};

function details(point: Point) {
  if ("code" in point) {
    return [point.nearest_metro_station && `м. ${point.nearest_metro_station}`, point.work_time].filter(Boolean).join(" · ");
  }
  return [point.isFittingAllowed && "Есть примерочная", point.phone].filter(Boolean).join(" · ");
}

function normalize(text: string) {
  return text.toLowerCase().replaceAll("ё", "е").replace(/[,\.]/g, " ").replace(/\s+/g, " ").trim();
}

function MapView<T extends Point>({ points, preview }: {
  points: readonly T[];
  preview: (point: T) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [unavailable, setUnavailable] = useState(false);
  const markers = useMemo(() => points.flatMap(point => {
    const { latitude, longitude } = point.location;
    if (latitude === undefined || longitude === undefined || !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) || Math.abs(latitude) > 85.05 || Math.abs(longitude) > 180 ||
        (latitude === 0 && longitude === 0)) return [];
    return [{ latitude, longitude, address: point.location.address, point }];
  }), [points]);

  useEffect(() => {
    const node = container.current;
    if (!node || !markers.length || unavailable) return;
    let active = true;
    let dispose: (() => void) | undefined;
    const fail = () => { if (active) setUnavailable(true); };
    import("./pickupMap").then(({ mountMap }) => {
      if (active) dispose = mountMap(node, markers, preview, fail);
    }).catch(fail);
    return () => { active = false; dispose?.(); };
  }, [markers, preview, unavailable]);

  if (unavailable || !markers.length) return (
    <p className={styles.notice} role="status">
      {unavailable ? "Не удалось загрузить карту." : "Для этих пунктов нет координат."} Выберите адрес во вкладке «Списком».
    </p>
  );
  return <>
    {markers.length < points.length && <p className={styles.notice}>Пункты без координат доступны в списке.</p>}
    <div className={styles.map} ref={container} role="region" aria-label="Карта пунктов выдачи" />
  </>;
}

function PickerDialog<T extends Point>({ carrier, points, selected, onSelect, onDismiss }: Props<T> & { onDismiss: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [map, setMap] = useState(false);
  const [preview, setPreview] = useState<T | null>(null);
  const [limit, setLimit] = useState(40);
  const previous = useRef<HTMLElement | null>(null);
  const confirm = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  useEffect(() => {
    if (preview) confirm.current?.focus();
    else previous.current?.focus({ preventScroll: true });
  }, [preview]);

  const matches = useMemo(() => {
    const search = normalize(query);
    if (!search) return points;
    const parts = search.split(" ");
    return points.filter(point => {
      const address = normalize([point.name, point.location.address,
        "code" in point ? `${point.code} ${point.nearest_metro_station ?? ""}` : point.id].join(" "));
      return parts.every(part => address.includes(part));
    });
  }, [points, query]);

  function close() {
    dialog.current?.close();
    onDismiss();
  }

  return (
    <dialog ref={dialog} className={styles.dialog} aria-label="Выберите пункт выдачи"
      onCancel={event => { event.preventDefault(); if (preview) setPreview(null); else close(); }}
      onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <div className={styles.panel}>
        <header className={styles.header}>
          {preview && <button type="button" aria-label="Назад к пунктам" onClick={() => setPreview(null)}>‹</button>}
          <div><h2>Выберите пункт выдачи</h2><small>{carrier} · {points[0].location.city}</small></div>
          <button type="button" aria-label="Закрыть" onClick={close}>×</button>
        </header>
        <div className={styles.results} inert={!!preview} onFocus={event => { previous.current = event.target; }}>
          <input type="search" aria-label="Поиск пункта выдачи" value={query} placeholder={carrier === "СДЭК" ? "Адрес, метро или код ПВЗ" : "Адрес или название ПВЗ"}
            onChange={event => { setQuery(event.target.value); setLimit(40); }}
            onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} />
          <div className={styles.switch}>
            <button type="button" aria-pressed={!map} onClick={() => setMap(false)}>Списком · {matches.length}</button>
            <button type="button" aria-pressed={map} onClick={() => setMap(true)}>На карте</button>
          </div>
          {!matches.length ? <p className={styles.notice} role="status">По вашему запросу ничего не найдено</p>
            : map ? <MapView points={matches} preview={setPreview} /> : (
              <div className={styles.list} key={query}>
                {matches.slice(0, limit).map(point => (
                  <button type="button" key={"code" in point ? point.code : point.id} className={styles.row} aria-current={point === selected} onClick={() => setPreview(point)}>
                    <strong>{point.name}</strong>
                    <span>{point.location.address}</span>
                    <small>{point.type === "terminal" || point.type === "POSTAMAT" ? "Постамат" : "ПВЗ"} · {"code" in point && `${point.code} · `}{details(point) || carrier}</small>
                  </button>
                ))}
                {matches.length > limit && <button type="button" className={styles.more} onClick={() => setLimit(limit + 40)}>Показать ещё</button>}
              </div>
            )}
        </div>
        {preview && <section className={styles.detail}>
          <div>
            <h3>{preview.name}</h3>
            <small>Адрес</small>
            <p>{"code" in preview ? preview.location.address_full || preview.location.address : preview.location.address}</p>
            {details(preview) && <><small>{"code" in preview ? "Время работы и метро" : "Информация"}</small><p>{details(preview)}</p></>}
            <p>{"code" in preview ? preview.note : preview.instruction}</p>
          </div>
          <button type="button" ref={confirm} onClick={() => { onSelect(preview); close(); }}>Выбрать этот пункт выдачи</button>
        </section>}
      </div>
    </dialog>
  );
}

export default function PickupPicker<T extends Point>(props: Props<T>) {
  const [open, setOpen] = useState(false);
  const { selected, carrier } = props;
  return <div className={styles.summary}>
    {selected && <div>
      <small>{carrier === "СДЭК" ? "Выбранный пункт выдачи:" : "Выбранный пункт Яндекс Маркет:"}</small>
      <strong>{selected.name}</strong>
      <span>{selected.location.address}</span>
      <small>{details(selected)}</small>
    </div>}
    <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      {!selected && <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>}
      {selected ? "Изменить" : "Выбрать пункт выдачи"}
    </button>
    {open && <PickerDialog {...props} onDismiss={() => setOpen(false)} />}
  </div>;
}
