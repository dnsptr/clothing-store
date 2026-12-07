import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport";
import type { EmailSmtpOptions } from "./service";

export type SmtpTransport = Transporter<SMTPTransport.SentMessageInfo, SMTPTransport.Options>;

export function createSmtpTransport(options: EmailSmtpOptions): SmtpTransport {
  const port = options.port ?? 587;
  const timeout = options.timeoutMs ?? 15_000;
  const secure = options.secure ?? port === 465;

  const config: SMTPTransport.Options = {
    host: options.host,
    port,
    secure,
    // SMTP credentials and mail contents must never fall back to plaintext.
    requireTLS: !secure,
    auth: { user: options.user, pass: options.password },
    connectionTimeout: timeout,
    greetingTimeout: timeout,
    socketTimeout: timeout,
  };
  return nodemailer.createTransport(config);
}
