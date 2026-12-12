import { ticketId, clampText, scrub, sha256Hex, clientIp, looksMojibake } from "./util.js";
import { secretOf } from "./auth.js";
import { sendMail } from "./mail.js";
import { inspectFile, putAttachment, MAX_FILES, MAX_TOTAL_BYTES } from "./upload.js";

const KINDS = new Set(["bug", "idea", "license", "other"]);
const HOUR = 3600000;
const RATE_PER_HOUR = 5;
const GLOBAL_PER_HOUR = 60; // 单 IP 限流挡不住代理池，全站再加一道兜底

const KIND_ZH = { bug: "问题反馈", idea: "功能建议", license: "授权/购买", other: "其他" };

export async function rateLimited(env, request) {
  const ip = clientIp(request, env);
  // 用 secret 当盐：库泄露时 ip_hash 不能被离线反查成 IPv4。
  const ipHash = await sha256Hex("la:" + secretOf(env) + ":" + ip);
  const since = Date.now() - HOUR;

  // 注意：D1 的 first() 返回的是「行对象」{ n }，不是 { results }。
  // 之前按 { results } 解构，导致 n 永远是 undefined，限流从未生效。
  const mine = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM tickets WHERE ip_hash = ? AND created_at > ?`
  )
    .bind(ipHash, since)
    .first();
  if (Number(mine?.n || 0) >= RATE_PER_HOUR) return { limited: true, scope: "ip", ipHash };

  const all = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM tickets WHERE created_at > ?`
  )
    .bind(since)
    .first();
  if (Number(all?.n || 0) >= GLOBAL_PER_HOUR) return { limited: true, scope: "global", ipHash };

  return { limited: false, scope: "", ipHash };
}

export async function createTicket(env, request) {
  const ct = request.headers.get("content-type") || "";
  if (!ct.includes("multipart/form-data") && !ct.includes("application/json")) {
    return { status: 400, body: { ok: false, code: "bad_content_type", message: "请用表单提交" } };
  }

  let form = null;
  let fields = {};
  const files = [];

  if (ct.includes("multipart/form-data")) {
    try {
      form = await request.formData();
    } catch {
      return { status: 400, body: { ok: false, code: "bad_form", message: "表单解析失败，请重试" } };
    }
    for (const [k, v] of form.entries()) {
      if (typeof v === "string") fields[k] = v;
      else if (v && typeof v.arrayBuffer === "function") files.push(v);
    }
  } else {
    fields = await request.json().catch(() => ({}));
  }

  // honeypot：真人看不到这个字段
  if (String(fields.website || "").trim()) {
    return { status: 201, body: { ok: true, id: await ticketId(secretOf(env)), shadow: true } };
  }

  const kind = String(fields.kind || "other");
  const subject = clampText(fields.subject, 120);
  const body = clampText(fields.body, 8000);

  if (!KINDS.has(kind)) {
    return { status: 400, body: { ok: false, code: "bad_kind", message: "类型不合法" } };
  }
  if (subject.length < 3) {
    return { status: 400, body: { ok: false, code: "subject_short", message: "标题至少 3 个字" } };
  }
  if (body.length < 10) {
    return { status: 400, body: { ok: false, code: "body_short", message: "内容至少 10 个字" } };
  }
  // 挡住「已经被写坏」的文本：Windows 终端按 GBK 传参、或某处按 Latin-1 解码过，
  // 存进库里就变成一串 �。宁可拒收让用户用浏览器重发，也不要留一条谁都读不懂的工单。
  if (looksMojibake(subject) || looksMojibake(body)) {
    return {
      status: 400,
      body: {
        ok: false,
        code: "bad_encoding",
        message: "内容里出现了乱码字符（� 或 Ã Â 这类），通常是终端或剪贴板编码不对。请在浏览器里重新提交，或把文字先粘到记事本再复制过来。",
      },
    };
  }
  if (files.length > MAX_FILES) {
    return { status: 400, body: { ok: false, code: "too_many_files", message: `最多 ${MAX_FILES} 个附件` } };
  }

  const contact = clampText(fields.contact, 120);
  if (contact && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(contact)) {
    return { status: 400, body: { ok: false, code: "bad_contact", message: "邮箱格式不对（也可以留空）" } };
  }

  const { limited, ipHash } = await rateLimited(env, request);
  if (limited) {
    return {
      status: 429,
      body: { ok: false, code: "rate_limited", message: "提交太频繁，请过一会儿再试" },
    };
  }

  // 先校验全部附件，任何一项不合格就整单拒绝（不做半成品工单）
  const prepared = [];
  let total = 0;
  for (const f of files) {
    if (!f.name) continue;
    const buf = await f.arrayBuffer();
    total += buf.byteLength;
    if (total > MAX_TOTAL_BYTES) {
      return { status: 400, body: { ok: false, code: "too_large", message: "附件总大小超过 5 MB" } };
    }
    const verdict = inspectFile(f.name, new Uint8Array(buf));
    if (!verdict.ok) {
      return {
        status: 400,
        body: { ok: false, code: "bad_file", message: `「${f.name}」被拒：${verdict.reason}` },
      };
    }
    prepared.push({ name: f.name, bytes: new Uint8Array(buf) });
  }

  // 40 bit 的工单号理论上仍会撞，撞一次就是主键冲突 + 500。
  // 生成后先查一遍，撞了就重来（最多 4 次）。
  let id = "";
  for (let attempt = 0; attempt < 4; attempt++) {
    id = await ticketId(secretOf(env));
    const dup = await env.DB.prepare(`SELECT 1 AS x FROM tickets WHERE id = ?`).bind(id).first();
    if (!dup) break;
  }
  const now = Date.now();
  let context = "";
  if (fields.context) {
    context = scrub(typeof fields.context === "string" ? fields.context : JSON.stringify(fields.context)).slice(0, 4000);
  }

  const saved = [];
  for (let i = 0; i < prepared.length; i++) {
    saved.push(await putAttachment(env, id, i, prepared[i].name, prepared[i].bytes));
  }

  await env.DB.prepare(
    `INSERT INTO tickets
       (id, created_at, updated_at, kind, subject, body, contact, app_version, platform, context, attachments, status, ip_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`
  )
    .bind(
      id,
      now,
      now,
      kind,
      scrub(subject),
      scrub(body),
      contact || null,
      clampText(fields.app_version, 40) || null,
      clampText(fields.platform, 80) || null,
      context || null,
      saved.length ? JSON.stringify(saved.map(({ key, name, size }) => ({ key, name, size }))) : null,
      ipHash
    )
    .run();

  const mail = await notify(env, { id, kind, subject, body, contact, appVersion: fields.app_version, platform: fields.platform, attachments: saved });

  return { status: 201, body: { ok: true, id }, mail };
}

/** 发邮件到站长邮箱。没配就返回原因，绝不抛错影响建单。 */
async function notify(env, t) {
  const lines = [
    `工单号：${t.id}`,
    `类型：${KIND_ZH[t.kind] || t.kind}`,
    `标题：${t.subject}`,
    "",
    t.body,
    "",
    "——",
    `联系邮箱：${t.contact || "（未留）"}`,
    `应用版本：${t.appVersion || "-"}`,
    `系统：${t.platform || "-"}`,
    t.attachments.length ? `附件：\n${t.attachments.map((a) => `  · ${a.name} (${a.size} B)`).join("\n")}` : "附件：无",
    "",
    "在 /admin 里回复。",
  ];
  const res = await sendMail(env, {
    subject: `[LyricAlign] ${KIND_ZH[t.kind] || t.kind} · ${t.subject} · ${t.id}`,
    text: lines.join("\n"),
  });
  if (!res.ok && res.reason !== "unconfigured" && res.reason !== "no_recipient") {
    console.error("notify skipped:", res.reason, res.detail || "");
  }
}

export async function getTicket(env, id, { withReplies = true } = {}) {
  const row = await env.DB.prepare(
    `SELECT id, created_at, updated_at, kind, subject, body, contact, app_version, platform,
            context, attachments, status
       FROM tickets WHERE id = ?`
  )
    .bind(id)
    .first();
  if (!row) return null;

  const out = {
    ...row,
    attachments: row.attachments ? JSON.parse(row.attachments) : [],
  };
  if (withReplies) {
    const { results } = await env.DB.prepare(
      `SELECT author, body, created_at FROM ticket_replies WHERE ticket_id = ? ORDER BY created_at ASC`
    )
      .bind(id)
      .all();
    out.replies = results || [];
  }
  return out;
}

export { KIND_ZH, KINDS };
