// 邮件通知：优先 Resend（只需一个 API Key，不要求自己有域名），
// 其次 Cloudflare 的 send_email binding（要求域名已接 Email Routing）。
// 两者都没配就静默跳过——工单照样入库，在 /admin 里能看到。
//
// 需要的环境变量（都在 Cloudflare → Settings → Variables and Secrets）：
//   TICKET_EMAIL      收件地址，必填
//   RESEND_API_KEY    Resend 的 key，二选一
//   MAIL_FROM         发件人；用 Resend 测试域名时必须是 onboarding@resend.dev
//   EMAIL (binding)   Cloudflare send_email binding，二选一

export async function sendMail(env, { subject, text }) {
  const to = (env.TICKET_EMAIL || "").trim();
  if (!to) return { ok: false, reason: "no_recipient" };

  if (env.RESEND_API_KEY) {
    const from = (env.MAIL_FROM || "LyricAlign <onboarding@resend.dev>").trim();
    try {
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          authorization: `Bearer ${env.RESEND_API_KEY}`,
          "content-type": "application/json",
          // Resend 也不喜欢空 UA
          "user-agent": "LyricAlign-Tickets/1.0",
        },
        body: JSON.stringify({ from, to: [to], subject, text }),
      });
      if (r.ok) return { ok: true, via: "resend" };
      const detail = (await r.text().catch(() => "")).slice(0, 300);
      console.error("resend failed", r.status, detail);
      return { ok: false, reason: `resend_${r.status}`, detail };
    } catch (e) {
      console.error("resend error", e);
      return { ok: false, reason: "resend_error", detail: String(e).slice(0, 200) };
    }
  }

  if (env.EMAIL) {
    try {
      await env.EMAIL.send({
        to,
        from: (env.MAIL_FROM || "tickets@lyricalign.com").trim(),
        subject,
        text,
      });
      return { ok: true, via: "binding" };
    } catch (e) {
      console.error("binding mail failed", e);
      return { ok: false, reason: "binding_error", detail: String(e).slice(0, 200) };
    }
  }

  return { ok: false, reason: "unconfigured" };
}
