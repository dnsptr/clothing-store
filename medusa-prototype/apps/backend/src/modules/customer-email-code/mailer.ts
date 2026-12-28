import { createSmtpTransport, type SmtpTransport } from "../email-smtp/transport";

let smtp: { from: string; transport: SmtpTransport } | undefined;

// Use SMTP directly so Medusa never writes the plaintext code to its notification table.
// A success here means accepted by the SMTP relay, not delivered to an inbox.
export function sendAccountEmailCode(email: string, code: string) {
  return send(email, "Код регистрации Mario Mikke",
    `Ваш код для подтверждения email при регистрации: ${code}\n\nКод действует 10 минут. Если вы его не запрашивали, просто проигнорируйте письмо.`);
}

export function sendResetCode(email: string, code: string) {
  return send(email, "Восстановление пароля Mario Mikke",
    `Код для смены пароля: ${code}\n\nКод действует 10 минут. Никому его не сообщайте. Если вы не запрашивали смену пароля, просто проигнорируйте письмо.`);
}

export function sendPasswordChanged(email: string) {
  return send(email, "Пароль Mario Mikke изменён",
    "Пароль от вашего личного кабинета изменён. Если это сделали не вы, восстановите доступ через сайт и свяжитесь с поддержкой магазина.");
}

async function send(email: string, subject: string, text: string): Promise<boolean> {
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
      subject,
      text,
    });
    return result.accepted.length === 1 && result.rejected.length === 0;
  } catch {
    // SMTP errors may include provider responses with addresses, credentials, or mail content.
    return false;
  }
}
