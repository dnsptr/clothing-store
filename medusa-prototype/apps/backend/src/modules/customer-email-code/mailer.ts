import { createSmtpTransport, type SmtpTransport } from "../email-smtp/transport";
import { customerLetter, storefrontLink } from "../../lib/customer-letter";
import { bannerAttachments, codeEmail } from "./email";

let smtp: { from: string; transport: SmtpTransport } | undefined;

// Use SMTP directly so Medusa never writes the plaintext code to its notification table.
// A success here means accepted by the SMTP relay, not delivered to an inbox.
export function sendAccountEmailCode(email: string, code: string) {
  return send(email, codeEmail("registration", code));
}

export function sendResetCode(email: string, code: string) {
  return send(email, codeEmail("reset", code));
}

export function sendChangeCode(email: string, code: string) {
  return send(email, codeEmail("change", code));
}

export function sendPasswordChanged(email: string) {
  return sendAccountNotice(email, "Пароль изменён",
    "Пароль от вашего личного кабинета изменён. Если это сделали не вы, восстановите доступ через сайт и свяжитесь с поддержкой магазина.", "Пароль Mario Mikke изменён");
}

export function sendAccountNotice(email: string, title: string, text: string, subject = title + " · Mario Mikke") {
  return send(email, {
    subject,
    text, attachments: bannerAttachments(),
    html: customerLetter({ title, section: "Личный кабинет", lines: [text],
      action: { url: storefrontLink("/info/contacts"), label: "Связаться с магазином" } }),
  });
}

async function send(email: string, message: ReturnType<typeof codeEmail>): Promise<boolean> {
  try {
    if (!smtp) {
      const { SMTP_HOST: host, SMTP_USER: user, SMTP_PASSWORD: password, SMTP_FROM: from,
        SMTP_PORT: port, SMTP_SECURE: secure } = process.env;
      if (!host || !user || !password || !from) return false;
      smtp = {
        from,
        transport: createSmtpTransport({
          host, user, password, from,
          port: port ? Number(port) : undefined,
          secure: secure ? secure === "true" : undefined,
        }),
      };
    }
    const result = await smtp.transport.sendMail({
      from: smtp.from,
      to: email,
      ...message,
    });
    return result.accepted.length === 1 && result.rejected.length === 0;
  } catch {
    // SMTP errors may include provider responses with addresses, credentials, or mail content.
    return false;
  }
}
