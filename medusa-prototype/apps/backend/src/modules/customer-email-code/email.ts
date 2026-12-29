import { readFileSync } from "node:fs";
import { join } from "node:path";

const copy = {
  change: {
    subject: "Новый адрес почты · Mario Mikke",
    title: "Подтвердите новый email",
    instruction: "Введите код в личном кабинете, чтобы изменить адрес почты.",
    plain: "Код для изменения адреса почты",
  },
  registration: {
    subject: "Код регистрации Mario Mikke",
    title: "Подтвердите почту",
    instruction: "Введите код на сайте, чтобы завершить регистрацию.",
    plain: "Ваш код для подтверждения email при регистрации",
  },
  reset: {
    subject: "Восстановление пароля Mario Mikke",
    title: "Смена пароля",
    instruction: "Введите код на сайте, чтобы задать новый пароль.",
    plain: "Код для смены пароля",
  },
};
export type CodePurpose = keyof typeof copy;

let banner: Buffer | undefined;
function loadBanner() {
  try {
    return banner ??= readFileSync(join(__dirname, "assets", "mario-mikke.jpg"));
  } catch {
    // A missing campaign asset must never block access to the account.
    return undefined;
  }
}

export const bannerCid = "account-banner@mariomikke.shop";
export function bannerAttachments() {
  const image = loadBanner();
  return image ? [{
    filename: "mario-mikke.jpg", content: image, cid: bannerCid, contentType: "image/jpeg", contentDisposition: "inline" as const,
  }] : [];
}

export function codeEmail(purpose: CodePurpose, code: string) {
  if (!/^[0-9]{6}$/.test(code) || code.length !== 6) throw new Error("Invalid email code");
  const { subject, title, instruction, plain } = copy[purpose];
  const notice = "Никому не сообщайте этот код.";
  const ignore = "Если вы его не запрашивали, удалите письмо.";
  const text = `${plain}: ${code}\n\nКод действует 10 минут. ${notice}\n${ignore}`;
  const attachments = bannerAttachments();
  const image = attachments.length;
  const cid = bannerCid;

  // Use table layout and inline styles even when the client strips the head.
  // Keep the six digits in one text node for copying and one-time-code autofill.
  const html = `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="x-apple-disable-message-reformatting">
  <title>${subject}</title>
  <style>
    @media only screen and (max-width: 520px) {
      .page { padding: 0 !important; }
      .body { padding: 32px 20px 28px !important; }
      .title { font-size: 30px !important; line-height: 36px !important; }
      .instruction { max-width: 260px !important; }
      .digits { font-size: 38px !important; letter-spacing: 7px !important; padding-left: 7px !important; }
      .note { padding: 0 16px 30px !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background:#f3f1ec;color:#4f3e35;-webkit-text-size-adjust:100%;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${instruction} Код действует 10 минут. ${notice}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f3f1ec">
    <tr><td class="page" align="center" style="padding:32px 12px;">
      <!--[if mso]><table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="max-width:600px;background:#ffffff;font-family:Arial,Helvetica,sans-serif;">
        <tr><td align="center" bgcolor="#f8f7f4" style="font:24px/48px Georgia,'Times New Roman',serif;color:#292421;">
          ${image ? `<img src="cid:${cid}" width="600" alt="Mario Mikke" style="display:block;width:100%;max-width:600px;height:auto;border:0;color:#292421;">` : "MARIO MIKKE"}
        </td></tr>
        <tr><td class="body" align="center" style="padding:38px 32px 28px;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center">
            <tr>
              <td width="32" valign="middle"><div style="height:1px;line-height:1px;font-size:1px;background:#c9b8a8;">&nbsp;</div></td>
              <td style="padding:0 12px 0 15px;font:10px/16px Arial,Helvetica,sans-serif;letter-spacing:2.5px;color:#846653;">ЛИЧНЫЙ КАБИНЕТ</td>
              <td width="32" valign="middle"><div style="height:1px;line-height:1px;font-size:1px;background:#c9b8a8;">&nbsp;</div></td>
            </tr>
          </table>
          <h1 class="title" style="margin:14px 0 10px;font:normal 36px/42px Georgia,'Times New Roman',serif;color:#382a23;">${title}</h1>
          <p class="instruction" style="margin:0 auto 24px;font:15px/23px Arial,Helvetica,sans-serif;color:#65574f;text-wrap:balance;">${instruction}</p>
          <table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="#f8f6f1" style="max-width:360px;background:#f8f6f1;border:1px solid #e8dfd3;">
            <tr><td align="center" style="padding:18px 4px 20px;">
              <div class="digits" dir="ltr" style="font:normal 46px/54px 'Times New Roman',serif;color:#382a23;letter-spacing:10px;padding-left:10px;white-space:nowrap;font-variant-numeric:lining-nums tabular-nums;">${code}</div>
              <p style="margin:5px 0 0;font:13px/19px Arial,Helvetica,sans-serif;color:#776457;">Код действует 10&nbsp;минут</p>
            </td></tr>
          </table>
        </td></tr>
        <tr><td class="note" align="center" style="padding:0 28px 36px;font:13px/21px Arial,Helvetica,sans-serif;color:#776e67;">
          ${notice}<br>${ignore}
        </td></tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td></tr>
  </table>
</body>
</html>`;
  return { subject, text, html, attachments };
}
