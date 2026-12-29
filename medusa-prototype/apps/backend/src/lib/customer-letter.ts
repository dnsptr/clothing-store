export function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export function storefrontLink(path: string, origin = process.env.STOREFRONT_URL) {
  try {
    if (!origin) return;
    const base = new URL(origin);
    const link = new URL(path, base);
    if (link.protocol === "https:" && !link.username && !link.password && link.origin === base.origin) return link.href;
  } catch { /* Leave the message usable without a link. */ }
}

type Letter = {
  title: string;
  section: string;
  lines: Array<string | undefined | false>;
  detailsHtml?: string;
  action?: { url?: string; label: string };
  footer?: string;
};

// Only detailsHtml is trusted markup, assembled by the order renderer.
export function customerLetter({ title, section, lines, detailsHtml, action, footer }: Letter) {
  const esc = escapeHtml;
  const paragraphs = lines.filter((line): line is string => !!line).map(line =>
    `<p style="margin:0 0 14px;font:15px/23px Arial,Helvetica,sans-serif;color:#594b42;">${esc(line).replace(/\r?\n/g, "<br>")}</p>`).join("");
  const button = action?.url && /^https:\/\//i.test(action.url)
    ? `<a href="${esc(action.url)}" style="display:inline-block;margin:12px 0 4px;background:#4f3e35;color:#ffffff;text-decoration:none;padding:15px 26px;font:14px/20px Arial,Helvetica,sans-serif;">${esc(action.label)}</a>` : "";
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#f3f1ec;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f3f1ec"><tr><td align="center" style="padding:20px 6px;">
<!--[if mso]><table role="presentation" width="600"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="max-width:600px;font:15px/22px Arial,Helvetica,sans-serif;color:#4f3e35;">
<tr><td align="center" bgcolor="#f8f7f4" style="font:24px/48px Georgia,serif;"><img src="cid:account-banner@mariomikke.shop" alt="Mario Mikke" width="600" style="display:block;width:100%;max-width:600px;height:auto;border:0;"></td></tr>
<tr><td align="center" style="padding:32px 5% 22px;overflow-wrap:anywhere;">
<div style="color:#846653;font:11px/16px Arial,Helvetica,sans-serif;letter-spacing:2px;text-transform:uppercase;">${esc(section)}</div>
<h1 style="font:normal 30px/36px Georgia,'Times New Roman',serif;color:#382a23;margin:12px 0 18px;">${esc(title)}</h1>
${paragraphs}${detailsHtml ?? ""}${button}
</td></tr>
<tr><td align="center" style="padding:0 6% 28px;color:#776e67;font:13px/20px Arial,Helvetica,sans-serif;overflow-wrap:anywhere;">${esc(footer ?? "Если у вас есть вопросы, ответьте на это письмо.").replace(/\n/g, "<br>")}</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
}
