/**
 * Письмо покупателю о принятом заказе.
 *
 * Отдельная чистая функция по той же причине, что и текст для менеджеров
 * (`order-message.ts`): почтовый провайдер сменится — Unisender, Яндекс, свой
 * relay, — а требования к содержанию письма останутся. Здесь их и тестируем,
 * без SMTP и без контейнера.
 *
 * Читает это письмо покупатель, а не сотрудник. Ему нужно убедиться, что заказ
 * принят именно тот: номер, что купил, за сколько, куда везём, что будет
 * дальше и куда писать, если что-то не так. Внутренних сведений (id заказа в
 * базе, статусы, суммы налогов) здесь нет.
 *
 * Шаблонизатора нет намеренно. Одно письмо не оправдывает ни react-email, ни
 * handlebars: зависимость пришлось бы поддерживать, а собрать текст и таблицу
 * строками — тридцать строк кода, которые целиком видны в тесте.
 */

import { customerLetter, escapeHtml, storefrontLink } from "./customer-letter";
export { escapeHtml } from "./customer-letter";
import {
  customerName,
  formatAddress,
  formatAmount,
  orderNumber,
  type MoneyValue,
  type OrderForMessage,
} from "./order-message";

/** Позиция заказа в письме: к полям для менеджера добавлена сумма строки. */
export type OrderEmailItem = {
  thumbnail?: string | null;
  title?: string | null;
  variant_title?: string | null;
  quantity?: number | null;
  unit_price?: MoneyValue;
  /** Сумма позиции с учётом скидок и налога — её считает Medusa, не мы. */
  total?: MoneyValue;
};

/** Минимум полей заказа, от которого зависит письмо. */
export interface OrderForEmail extends Omit<OrderForMessage, "items"> {
  items?: OrderEmailItem[] | null;
  /** Сумма товаров без доставки. */
  item_total?: MoneyValue;
  subtotal?: MoneyValue;
  shipping_total?: MoneyValue;
}

/**
 * Контакты магазина в подписи.
 *
 * Приходят снаружи, а не зашиты в код: адрес отправителя и адрес витрины
 * задаются переменными окружения и на разных стендах разные. Пустые значения
 * просто не попадают в письмо — выдумывать почтовый ящик, которого нет, хуже,
 * чем обойтись без него: покупатель напишет в пустоту.
 */
export type ShopContacts = {
  name?: string | null;
  email?: string | null;
  url?: string | null;
  trackingUrl?: string;
};

const DEFAULT_SHOP_NAME = "Mario Mikke";

// Historic uploads retain their .shop URLs. This exception is only for
// catalog images, never for a link containing an order access token.
function orderThumbnail(path: string, storefront: string) {
  const local = storefrontLink(path, storefront);
  if (local) return local;
  try {
    const url = new URL(path);
    if (url.username || url.password || url.search || url.hash) return;
    if (url.origin !== "https://api.mariomikke.ru" && url.origin !== "https://api.mariomikke.shop") return;
    if (/^\/static\/.+\.(?:webp|jpe?g|png|avif)$/i.test(url.pathname)) return url.href;
  } catch { /* Missing or malformed media must not prevent order confirmation. */ }
}

const WHAT_NEXT =
  "Мы соберём заказ. Менеджер свяжется с вами по телефону, " +
  "чтобы сообщить о готовности самовывоза или согласовать доставку.";

const CONTACT_INVITE =
  "Если нужно что-то уточнить или изменить в заказе, ответьте на это письмо — мы на связи.";

/**
 * Адрес из значения вида `Mario Mikke <shop@example.ru>`.
 *
 * SMTP_FROM почти всегда задают с отображаемым именем, а в подписи письма
 * покупателю нужен только адрес: «напишите нам на Mario Mikke <shop@…>» —
 * не адрес, а мусор.
 */
export function extractEmailAddress(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;

  const angled = trimmed.match(/<([^<>]+)>/);
  const address = (angled ? angled[1] : trimmed).trim();
  return address.includes("@") ? address : undefined;
}

function shopName(shop: ShopContacts): string {
  return shop.name?.trim() || DEFAULT_SHOP_NAME;
}

/** Тема письма: магазин и номер заказа — по ним письмо ищут в почте. */
export function buildOrderEmailSubject(order: OrderForEmail, shop: ShopContacts = {}): string {
  return `${shopName(shop)}: заказ ${orderNumber(order)} принят`;
}

function greeting(order: OrderForEmail): string {
  const firstName = order.shipping_address?.first_name?.trim();
  return firstName ? `Здравствуйте, ${firstName}!` : "Здравствуйте!";
}

/** Название позиции с вариантом: «Пальто из шерсти, ONE SIZE». */
function itemName(item: OrderEmailItem): string {
  const title = item.title?.trim() || "без названия";
  const variant = item.variant_title?.trim();
  return variant ? `${title}, ${variant}` : title;
}

/**
 * Сумма товаров.
 *
 * `item_total` считает Medusa; `subtotal` — запасной вариант для заказов,
 * прочитанных без него. Перемножать цену на количество самим нельзя: скидки и
 * налог в эту арифметику не входят, и покупатель увидел бы сумму, которой нет
 * ни в одном документе.
 */
function itemsAmount(order: OrderForEmail): MoneyValue {
  return order.item_total ?? order.subtotal;
}

/** Способ доставки, как он назван в заказе. */
function deliveryMethod(order: OrderForEmail): string | undefined {
  return order.shipping_methods?.[0]?.name?.trim() || undefined;
}

/** Получатель и телефон одной строкой; пусто, если ни того, ни другого нет. */
function recipientLine(order: OrderForEmail): string | undefined {
  const name = customerName(order);
  const phone = order.shipping_address?.phone?.trim();
  const parts = [name === "—" ? undefined : name, phone].filter(Boolean);
  return parts.length > 0 ? `Получатель: ${parts.join(", ")}` : undefined;
}

function signatureLines(shop: ShopContacts): string[] {
  return [shopName(shop), shop.email?.trim(), shop.url?.trim()].filter(
    (line): line is string => Boolean(line),
  );
}

/**
 * Текстовая версия письма.
 *
 * Отправляется всегда рядом с HTML: часть почтовых клиентов и фильтров
 * показывает именно её, а письмо без текстовой части чаще попадает в спам.
 */
export function buildOrderEmailText(order: OrderForEmail, shop: ShopContacts = {}): string {
  const currency = order.currency_code ?? "RUB";
  const items = order.items ?? [];

  const lines: string[] = [
    greeting(order),
    "",
    `Мы получили ваш заказ ${orderNumber(order)}. Оплата подтверждена; заказ ожидает сборки.`,
    "",
    "Состав заказа:",
  ];

  if (items.length === 0) {
    // Такого быть не должно, но пустой раздел выглядел бы как ошибка вёрстки,
    // а покупатель должен понимать, что видит.
    lines.push("  позиции не переданы");
  } else {
    for (const item of items) {
      const quantity = item.quantity ?? 0;
      const price = `${quantity} × ${formatAmount(item.unit_price, currency)}`;
      const total =
        item.total === null || item.total === undefined
          ? ""
          : ` = ${formatAmount(item.total, currency)}`;
      lines.push(`  ${itemName(item)} — ${price}${total}`);
    }
  }

  lines.push(
    "",
    `Товары: ${formatAmount(itemsAmount(order), currency)}`,
    `Доставка: ${formatAmount(order.shipping_total, currency)}`,
    `Итого: ${formatAmount(order.total, currency)}`,
    "",
    "Доставка:",
  );

  const method = deliveryMethod(order);
  if (method) {
    lines.push(`  ${method}`);
  }
  lines.push(`  ${formatAddress(order.shipping_address)}`);

  const recipient = recipientLine(order);
  if (recipient) {
    lines.push(`  ${recipient}`);
  }

  if (shop.trackingUrl) lines.push("", "Статус заказа (ссылка на 30 дней)", shop.trackingUrl);
  lines.push("", "Что дальше:", `  ${WHAT_NEXT}`, "", CONTACT_INVITE, "", ...signatureLines(shop));

  return lines.join("\n");
}

const CELL = 'style="padding:12px 4px;border-bottom:1px solid #e8dfd3;text-align:left;overflow-wrap:anywhere;"';
const RIGHT = 'style="padding:12px 4px;border-bottom:1px solid #e8dfd3;text-align:right;white-space:nowrap;"';

export function buildOrderEmailHtml(order: OrderForEmail, shop: ShopContacts = {}): string {
  const currency = order.currency_code ?? "RUB";
  const items = order.items ?? [];
  const esc = escapeHtml;

  const rows =
    items.length === 0
      ? `<tr><td colspan="3" ${CELL}>позиции не переданы</td></tr>`
      : items
          .map((item) => {
            const quantity = item.quantity ?? 0;
            const photo = item.thumbnail && shop.url ? orderThumbnail(item.thumbnail, shop.url) : undefined;
            const total = item.total == null ? "" : formatAmount(item.total, currency);
            const thumb = photo ? `<td width="48" ${CELL}><img width="44" src="${esc(photo)}" alt="" style="width:44px;height:auto;display:block;"></td>` : "";
            return `<tr>${thumb}<td ${photo ? "" : 'colspan="2"'} ${CELL}>${esc(itemName(item))}<br>
              <span style="font-size:13px;color:#776457;">${quantity} × ${esc(formatAmount(item.unit_price, currency))}</span></td>
              <td ${RIGHT}>${esc(total)}</td></tr>`;
          })
          .join("");

  const totalsRow = (label: string, value: MoneyValue, bold = false) => {
    const text = esc(formatAmount(value, currency));
    const cell = bold ? `<strong>${text}</strong>` : text;
    const name = bold ? `<strong>${esc(label)}</strong>` : esc(label);
    return (
      `<tr><td colspan="2" ${CELL}>${name}</td>` +
      `<td ${RIGHT}>${cell}</td></tr>`
    );
  };

  const deliveryLines = [
    deliveryMethod(order),
    formatAddress(order.shipping_address),
    recipientLine(order),
  ]
    .filter((line): line is string => Boolean(line))
    .map((line) => esc(line))
    .join("<br />");

  return customerLetter({
    title: `Заказ ${orderNumber(order)}`, section: "Оплата подтверждена",
    lines: [greeting(order), "Спасибо за покупку! Скоро начнём сборку."],
    detailsHtml: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font:14px/21px Arial,Helvetica,sans-serif;color:#4f3e35;">
      <tbody>${rows}${totalsRow("Товары", itemsAmount(order))}${totalsRow("Доставка", order.shipping_total)}${totalsRow("Итого", order.total, true)}</tbody>
      </table>
      <div style="background:#f8f6f1;margin:20px 0;padding:16px;text-align:left;font:14px/22px Arial,Helvetica,sans-serif;"><strong>Доставка</strong><br>${deliveryLines}</div>
      <p style="font:14px/21px Arial,Helvetica,sans-serif;margin:0;">${esc(WHAT_NEXT)}</p>`,
    action: { url: shop.trackingUrl, label: "Посмотреть заказ" },
    footer: [shop.trackingUrl && "Ссылка на заказ действует 30 дней.", CONTACT_INVITE, ...signatureLines(shop)].filter(Boolean).join("\n"),
  });
}

/** Письмо целиком: тема, текст и HTML собираются из одного и того же заказа. */
export function buildOrderEmail(
  order: OrderForEmail,
  shop: ShopContacts = {},
): { subject: string; text: string; html: string } {
  return {
    subject: buildOrderEmailSubject(order, shop),
    text: buildOrderEmailText(order, shop),
    html: buildOrderEmailHtml(order, shop),
  };
}
