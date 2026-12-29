/**
 * Провайдер уведомлений по почте (SMTP).
 *
 * Сотрудникам — Telegram и/или email, покупателю — письмо.
 * SMTP выбран потому, что это стандартный транспорт почтовых хостингов
 * в РФ (Unisender, Mail.ru, Яндекс, свой relay).
 * Провайдерские SDK (Resend, SendGrid) сюда не годятся — они из России не
 * работают, а привязка к одному API стоила бы переписывания при смене
 * хостинга. Меняется только содержимое `.env`.
 *
 * Шаблонов у провайдера нет: тему, текст и HTML собирает вызывающий код
 * (`src/lib/order-email.ts`) и передаёт в `content`. Так письмо можно
 * проверить тестом без SMTP, а провайдер остаётся тонким транспортом.
 */

import { AbstractNotificationProviderService, MedusaError } from "@medusajs/framework/utils";
import type { Logger } from "@medusajs/framework/types";
import type { NotificationTypes } from "@medusajs/types";
import { bannerAttachments, bannerCid } from "../customer-email-code/email";
import { createSmtpTransport, type SmtpTransport } from "./transport";

export type EmailSmtpOptions = {
  host: string;
  port?: number;
  /** Неявный TLS (порт 465). По умолчанию выводится из порта. */
  secure?: boolean;
  user: string;
  password: string;
  /** Отправитель по умолчанию: `Mario Mikke <shop@example.ru>`. */
  from: string;
  timeoutMs?: number;
};

type InjectedDependencies = {
  logger: Logger;
};

const REQUIRED_OPTIONS = ["host", "user", "password", "from"] as const;

export class EmailSmtpNotificationProviderService extends AbstractNotificationProviderService {
  static identifier = "email-smtp";

  protected readonly logger_: Logger;
  protected readonly options_: EmailSmtpOptions;
  protected readonly transporter_: SmtpTransport;

  static validateOptions(options: Record<string, unknown>): void {
    for (const key of REQUIRED_OPTIONS) {
      const value = options[key];
      if (!value || typeof value !== "string") {
        throw new MedusaError(
          MedusaError.Types.INVALID_ARGUMENT,
          `email-smtp: требуется ${key} (SMTP_${key.toUpperCase()})`,
        );
      }
    }
  }

  constructor(container: InjectedDependencies, options: EmailSmtpOptions) {
    super();
    this.logger_ = container.logger;
    this.options_ = options;

    this.transporter_ = createSmtpTransport(options);
  }

  async send(
    notification: NotificationTypes.ProviderSendNotificationDTO,
  ): Promise<NotificationTypes.ProviderSendNotificationResultsDTO> {
    const to = notification.to?.trim();
    if (!to) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "email-smtp: не указан адрес получателя",
      );
    }

    if (!/^[^\s,;<>@:"()]+@[^\s,;<>@:"()]+$/.test(to)) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "email-smtp: нужен один адрес получателя");
    }

    const text = notification.content?.text?.trim() ? notification.content.text : undefined;
    const html = notification.content?.html?.trim() ? notification.content.html : undefined;

    if (!text && !html) {
      // Пустое письмо не отправляем, но и не бросаем. В канал `email` пишет не
      // только наш подписчик: штатный `configurable-notifications` Medusa на
      // каждый `order.created` создаёт уведомление без `content` — с ошибкой
      // журнал уведомлений краснел бы на каждом заказе, а покупатель всё равно
      // получил бы пустой конверт.
      this.logger_.warn(
        `email-smtp: уведомление без содержимого (шаблон ${
          notification.template || "не указан"
        }) — письмо не отправлено`,
      );
      return {};
    }

    const subject = notification.content?.subject?.trim();

    try {
      const attachments = mapAttachments(notification.attachments);
      const branded = html?.includes(`src="cid:${bannerCid}"`);
      const info = await this.transporter_.sendMail({
        from: notification.from?.trim() || this.options_.from,
        to,
        subject: subject || "Уведомление",
        text,
        html,
        attachments: branded ? [...bannerAttachments(), ...(attachments ?? [])] : attachments,
      });

      if (info.accepted.length !== 1 || info.rejected.length) {
        throw new Error("SMTP recipient not accepted");
      }
      return { id: info.messageId ? String(info.messageId) : undefined };
    } catch (error) {
      // The relay can echo addresses, credentials and message bodies in its response.
      const code = error && typeof error === "object" && "responseCode" in error ? error.responseCode : undefined;
      const reason = typeof code === "number" && Number.isInteger(code) && code >= 400 && code < 600 ? ` (SMTP ${code})` : "";
      throw new MedusaError(MedusaError.Types.UNEXPECTED_STATE, `email-smtp: письмо не отправлено${reason}`);
    }
  }
}

/**
 * Вложения Medusa в формат nodemailer.
 *
 * Medusa хранит содержимое вложения строкой base64 (так же его понимают
 * SendGrid и Resend), а nodemailer по умолчанию считает строку текстом — без
 * явного `encoding` вложение приехало бы к покупателю нечитаемым.
 */
export function mapAttachments(
  attachments: NotificationTypes.ProviderSendNotificationDTO["attachments"],
) {
  if (!Array.isArray(attachments) || attachments.length === 0) {
    return undefined;
  }

  return attachments.map((attachment) => ({
    filename: attachment.filename,
    content: attachment.content,
    encoding: "base64" as const,
    contentType: attachment.content_type,
    contentDisposition: attachment.disposition === "inline" ? ("inline" as const) : undefined,
    cid: attachment.id ?? undefined,
  }));
}

export default EmailSmtpNotificationProviderService;
