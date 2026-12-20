/**
 * LyricAlign 站点 Worker。
 *
 *   /dl/:file            → R2_BASE 优先，public/dl 本地回退（支持 Range/HEAD）
 *   /files/:path         → R2 静态图片/文档的同源代理（支持 Range/HEAD）
 *   /api/tickets         → 新建工单（multipart，可带日志附件）
 *   /api/ticket/:id      → 凭工单号查询
 *   /api/ticket/:id/att/:i → 凭工单号取附件
 *   /api/beacon          → 页面浏览量
 *   /admin/api/*         → 管理端（Cookie 鉴权，密码在环境变量）
 *   其他                  → 静态资源（public/）
 */

import { json, fail, html } from "./lib/util.js";
import { bump, stats } from "./lib/metrics.js";
import {
  canonicalPage,
  recordPageView,
  recordDownload,
  recordBeacon,
  overview as analyticsOverview,
  pagesReport,
  sourcesReport,
} from "./lib/analytics.js";
import { createTicket, getTicket, KIND_ZH } from "./lib/tickets.js";
import { sendMail } from "./lib/mail.js";
import { attachmentHeaders } from "./lib/upload.js";
import { isLimited, recordRate } from "./lib/ratelimit.js";
import {
  checkPassword,
  issueToken,
  verifyToken,
  requireAdmin,
  cookieHeader,
  clearCookieHeader,
  readCookie,
} from "./lib/auth.js";

const ALLOW_DL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.(exe|7z|zip|msi|dmg|AppImage)$/;
// R2 自定义域名会按完整 URL 在 Cloudflare 边缘缓存对象（max-age=14400）。同名安装包
// 覆盖上传后，HEAD 能拿到新对象，但不带查询串的 GET/Range 仍命中旧缓存。R2 忽略
// 未知查询参数，这里带一个进程级 revision：新部署/重启后立刻回源到新对象。
const R2_FETCH_REV = Date.now().toString(36);
// R2 静态文件：允许子目录、扩展名不限；拒绝空格/引号/查询串，再单独拒 .. 段。
const ALLOW_FILE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$/;
const TICKET_RE = /^LA-\d{6}-[A-Z0-9]{4,8}$/;

const ALLOWED_METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);

// 附件总上限 5 MB，multipart 本身还有 boundary/字段开销，留 1 MB 余量。
const MAX_BODY_BYTES = 6 * 1024 * 1024;

// 无扩展名入口 → 静态文件。只来自这张静态表，不含任何用户输入。
// 页面统计的白名单在 lib/analytics.js 的 canonicalPage 里；它同时把旧路径
// （/index.html、/feedback.html）归一到新路径，历史和新数据才能合并。
const ALIAS = new Map([
  ["/", "/index.html"],
  ["/admin", "/admin/index.html"],
  ["/admin/", "/admin/index.html"],
  ["/admin/overview", "/admin/index.html"],
  ["/admin/traffic", "/admin/traffic.html"],
  ["/admin/pages", "/admin/pages.html"],
  ["/admin/tickets", "/admin/tickets.html"],
  ["/feedback", "/feedback.html"],
  ["/ticket", "/ticket.html"],
]);

/**
 * 先按上限把 body 收进内存，再重建 Request。
 *
 * 业务代码里的 request.formData() / request.json() 都是「读完才算」的，
 * 附件大小检查又在解析之后，等于让匿名请求随便分配内存。
 * Node 侧没有平台级 body 上限（实测 8 MB 会直接放行），所以两边都从这里兜住。
 */
async function readBodyCapped(request, max) {
  const declared = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(declared) && declared > max) return { tooLarge: true };
  if (!request.body) return { tooLarge: false, bytes: new Uint8Array(0) };

  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        try { await reader.cancel(); } catch { /* 客户端可能已经断开 */ }
        return { tooLarge: true };
      }
      chunks.push(value);
    }
  } catch {
    // 读失败就当空 body 交给下游，formData/json 会把它变成 400
    return { tooLarge: false, bytes: new Uint8Array(0) };
  }

  const bytes = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { bytes.set(c, off); off += c.byteLength; }
  return { tooLarge: false, bytes };
}

/* ------------------------------ 访问统计 ------------------------------ */

/** 统计是附赠，不能拖慢页面；Worker 用 waitUntil，Node 直接后台跑。 */
function inBackground(ctx, promise) {
  if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(promise);
  else promise.catch(() => {});
}

/**
 * 页面浏览只在「GET + 公开页面 + 200/304」时记。
 * 跳过预取与子资源请求，避免一次导航被记成好几次。
 * 机器人没有 JS 也会经过这里——这正是要统计它们的原因。
 */
function trackPageView(request, env, path, status, ctx) {
  if (!env.DB || request.method !== "GET") return;
  if (status !== 200 && status !== 304) return;
  const page = canonicalPage(path);
  if (!page) return;
  const dest = (request.headers.get("sec-fetch-dest") || "").toLowerCase();
  if (dest && dest !== "document" && dest !== "iframe") return;
  const purpose = (request.headers.get("sec-purpose") || request.headers.get("purpose") || "").toLowerCase();
  if (purpose.includes("prefetch") || purpose.includes("prerender")) return;
  inBackground(ctx, recordPageView(env, request, page, status));
}

function daysParam(request, fallback = 30) {
  const url = new URL(request.url);
  return Math.min(365, Math.max(1, Number(url.searchParams.get("days") || fallback) || fallback));
}

/**
 * 静态资源请求。
 *
 * env.ASSETS 不是网络客户端：Worker 上绑定到 public/，Node 上是
 * server/assets.mjs 读本地文件，都不会解析外部 URL、也不会访问内网。
 * 这里仍显式把目标归一成当前站点的 origin，只保留 path/query，
 * 避免 absolute-form 或跨域 URL 被原样带进静态层（纵深防御）。
 */
function localAssetRequest(request, target) {
  const url = new URL(target.pathname + target.search, target.origin);
  // 显式白名单：只接受 http(s) 且与当前请求同源的目标。
  // env.ASSETS 本身不发网络请求，这两条是纵深防御。
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("unsupported static asset scheme");
  }
  if (url.origin !== new URL(request.url).origin) {
    throw new Error("cross-origin static asset request");
  }
  if (url.pathname.includes("\0")) throw new Error("bad static asset path");
  return new Request(url, request);
}

/* ------------------------------ 安装包 ------------------------------ */

function page(status, zh, en) {
  return html(
    `<!doctype html><meta charset="utf-8"><title>LyricAlign</title>` +
      `<body style="font:16px/1.7 system-ui;background:#0f1115;color:#e6e9ee;padding:48px;max-width:680px;margin:auto">` +
      `<h1 style="font-size:20px">下载暂时不可用</h1><p>${zh}</p>` +
      `<p style="color:#98a2b3">${en}</p>` +
      `<p><a href="/download.html" style="color:#4f9cf9">← 返回下载页</a></p></body>`,
    status
  );
}

function fileHeaders(name, size, etag) {
  const h = new Headers();
  h.set("content-type", "application/octet-stream");
  h.set("content-disposition", `attachment; filename="${name}"`);
  h.set("accept-ranges", "bytes");
  h.set("cache-control", "public, max-age=31536000, immutable");
  h.set("x-content-type-options", "nosniff");
  if (size != null) h.set("content-length", String(size));
  if (etag) h.set("etag", etag);
  return h;
}

async function fromBucket(bucket, name, request) {
  const hasRange = Boolean(request.headers.get("range"));
  const obj = await bucket.get(name, hasRange ? { range: request.headers } : undefined);
  if (!obj) return page(404, `安装包 <code>${name}</code> 在存储桶里找不到。`, `Installer <code>${name}</code> was not found.`);
  if (obj.range) {
    const { offset, length } = obj.range;
    const h = fileHeaders(name, length, obj.httpEtag);
    h.set("content-range", `bytes ${offset}-${offset + length - 1}/${obj.size}`);
    return new Response(obj.body, { status: 206, headers: h });
  }
  return new Response(obj.body, { status: 200, headers: fileHeaders(name, obj.size, obj.httpEtag) });
}

async function fromUrl(base, name, request, opts = {}) {
  const download = opts.download !== false;

  // 纵深防御：base 来自服务端 env，name 已经过 ALLOW_DL / ALLOW_FILE。
  // 这里再把解析后的目标锁死在配置的 origin + 路径下，避免以后放宽文件名规则时变成 SSRF。
  let baseUrl;
  try {
    baseUrl = new URL(base.endsWith("/") ? base : base + "/");
  } catch {
    return page(503, "对象存储地址配置不合法。", "Invalid R2_BASE configuration.");
  }
  if (baseUrl.protocol !== "http:" && baseUrl.protocol !== "https:") {
    return page(503, "对象存储地址只支持 http(s)。", "R2_BASE must be http(s).");
  }
  const target = new URL(name, baseUrl);
  if (target.origin !== baseUrl.origin || !target.pathname.startsWith(baseUrl.pathname)) {
    return page(400, "文件名不合法。", "Invalid file name.");
  }
  const upstreamUrl = new URL(target);
  upstreamUrl.searchParams.set("la-rev", R2_FETCH_REV);

  // Range / 条件请求要透传给 R2；否则大文件每次都会整包拉，206/304 也丢了。
  const headers = { "user-agent": "LyricAlign-R2-Proxy" };
  const range = request.headers.get("range");
  if (range) headers.range = range;
  const inm = request.headers.get("if-none-match");
  if (inm) headers["if-none-match"] = inm;
  const ims = request.headers.get("if-modified-since");
  if (ims) headers["if-modified-since"] = ims;

  let upstream;
  try {
    upstream = await fetch(upstreamUrl, {
      method: request.method === "HEAD" ? "HEAD" : "GET",
      headers,
      cf: { cacheEverything: true, cacheTtl: 31536000 },
    });
  } catch {
    return page(502, "对象存储暂时不可用。", "Object storage is temporarily unavailable.");
  }

  if (upstream.status === 304) {
    const h = relayHeaders(upstream, name, download);
    h.delete("content-length");
    return new Response(null, { status: 304, headers: h });
  }
  if (upstream.status === 206) {
    return new Response(request.method === "HEAD" ? null : upstream.body, {
      status: 206,
      headers: relayHeaders(upstream, name, download),
    });
  }
  if (upstream.ok) {
    return new Response(request.method === "HEAD" ? null : upstream.body, {
      status: 200,
      headers: relayHeaders(upstream, name, download),
    });
  }
  if (upstream.status === 404) {
    return page(404, `文件 <code>${name}</code> 在对象存储里找不到。`, `File <code>${name}</code> was not found.`);
  }
  return page(upstream.status === 403 ? 403 : 502, "对象存储返回了错误。", "Object storage returned an error.");
}

const R2_TYPES = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp",
  gif: "image/gif", svg: "image/svg+xml", ico: "image/x-icon", avif: "image/avif",
  pdf: "application/pdf", txt: "text/plain; charset=utf-8",
  json: "application/json; charset=utf-8", zip: "application/zip",
  "7z": "application/x-7z-compressed", mp4: "video/mp4", webm: "video/webm",
  mp3: "audio/mpeg", wav: "audio/wav", lrc: "text/plain; charset=utf-8",
};

function extType(name) {
  const s = String(name || "");
  const dot = s.lastIndexOf(".");
  if (dot < 0) return "application/octet-stream";
  return R2_TYPES[s.slice(dot + 1).toLowerCase()] || "application/octet-stream";
}

/** 把 R2 的响应头转成浏览器能直接吃的形状；下载强制 octet-stream + attachment。 */
function relayHeaders(upstream, name, download) {
  const h = new Headers();
  const ct = upstream.headers.get("content-type");
  const generic = !ct || ct === "application/octet-stream" || ct === "binary/octet-stream";
  h.set("content-type", download ? "application/octet-stream" : (generic ? extType(name) : ct));
  if (download) h.set("content-disposition", `attachment; filename="${name}"`);
  const len = upstream.headers.get("content-length");
  if (len) h.set("content-length", len);
  const etag = upstream.headers.get("etag");
  if (etag) h.set("etag", etag);
  const lm = upstream.headers.get("last-modified");
  if (lm) h.set("last-modified", lm);
  const cr = upstream.headers.get("content-range");
  if (cr) h.set("content-range", cr);
  const cd = upstream.headers.get("content-disposition");
  if (!download && cd) h.set("content-disposition", cd);
  h.set("accept-ranges", "bytes");
  h.set("x-content-type-options", "nosniff");
  h.set("cache-control", download
    ? "public, max-age=31536000, immutable"
    : (upstream.headers.get("cache-control") || "public, max-age=86400"));
  return h;
}

async function handleDownload(name, env, request) {
  if (!ALLOW_DL.test(name)) return page(400, "文件名不合法。", "Invalid file name。".replace("。", "."));

  const base = (env.R2_BASE || "").replace(/\/+$/, "");
  let r2miss = null;

  // 生产 NorthFlank：R2 优先。public/dl 只作为「还没传完」时的本地回退，
  // 确认 R2 上有文件后可以把这个 exe 从仓库里删掉。
  if (base) {
    const r = await fromUrl(base, name, request, { download: true });
    if (r.status !== 404) return r;
    r2miss = r;
  }

  // 本地磁盘（Docker 镜像里的 public/dl）
  if (env.DL_FROM_DISK && env.ASSETS) {
    const localReq = localAssetRequest(request, new URL(request.url));
    const local = await env.ASSETS.fetch(localReq);
    if (local.status !== 404) return local;
  }

  // Cloudflare Worker 的 R2 binding（历史/本地；不再部署）
  if (!env.DL_FROM_DISK && env.BUCKET && typeof env.BUCKET.get === "function") {
    return fromBucket(env.BUCKET, name, request);
  }

  if (r2miss) return r2miss;

  return page(
    503,
    "站点还没接对象存储：设置 <code>R2_BASE</code> 指向公开 R2 域名，或把文件放进 <code>public/dl/</code>。",
    "No object storage: set R2_BASE or put the file in public/dl/."
  );
}

/* ------------------------------ 管理端 ------------------------------ */

async function adminApi(request, env, path, method) {
  if (path === "/admin/api/login" && method === "POST") {
    // 登录失败限速：20 次 / 15 分钟 / IP。之前只记账不判定，
    // 等于把密码交给暴力破解。
    const rl = await isLimited(env, "login", request, 20, 15 * 60 * 1000);
    if (rl.limited) {
      return fail(429, "rate_limited", "尝试太频繁，请 15 分钟后再试", { "retry-after": "900" });
    }
    const body = await request.json().catch(() => ({}));
    const verdict = await checkPassword(env, body.password);
    if (verdict.reason === "unconfigured") {
      return fail(503, "admin_unconfigured", "还没设置 ADMIN_PASSWORD 环境变量");
    }
    if (!verdict.ok) {
      await bump(env, "login_fail");
      await recordRate(env, "login", rl.key);
      return fail(401, "bad_password", "密码不对");
    }
    const token = await issueToken(env);
    const secure = new URL(request.url).protocol === "https:";
    return json({ ok: true }, 200, { "set-cookie": cookieHeader(token, { secure }) });
  }

  if (path === "/admin/api/logout" && method === "POST") {
    const secure = new URL(request.url).protocol === "https:";
    return json({ ok: true }, 200, { "set-cookie": clearCookieHeader({ secure }) });
  }

  // 以下都要登录
  if (!(await requireAdmin(env, request))) return fail(401, "unauthorized", "请先登录");

  if (path === "/admin/api/me") return json({ ok: true });

  // 邮件通道诊断：告诉站长"到底哪一步没配上"，不泄露 key 明文
  if (path === "/admin/api/mail/diag") {
    const url = new URL(request.url);
    const key = (env.RESEND_API_KEY || "").trim();
    const out = {
      ok: true,
      ticket_email: (env.TICKET_EMAIL || "").trim() || null,
      resend_key: key ? `${key.slice(0, 3)}…${key.slice(-4)}（${key.length} 字符）` : null,
      mail_from: (env.MAIL_FROM || "").trim() || "(默认 onboarding@resend.dev)",
      binding: !!env.EMAIL,
    };
    if (url.searchParams.get("send") === "1") {
      const to = out.ticket_email;
      if (!to) out.result = { ok: false, reason: "no_recipient", hint: "没设 TICKET_EMAIL" };
      else if (!key && !env.EMAIL) out.result = { ok: false, reason: "unconfigured", hint: "RESEND_API_KEY 与 EMAIL binding 都没有" };
      else {
        const r = await sendMail(env, {
          subject: "[LyricAlign] 邮件通道自检",
          text: `这是一封自检邮件。\n\n发件人：${out.mail_from}\n通道：${key ? "Resend" : "Cloudflare send_email"}\n时间：${new Date().toISOString()}\n`,
        });
        out.result = r;
      }
    }
    return json(out);
  }

  if (path === "/admin/api/stats") {
    const url = new URL(request.url);
    const days = Math.min(90, Math.max(1, Number(url.searchParams.get("days") || 14)));
    return json({ ok: true, ...(await stats(env, days)) });
  }

  // 访问分析：曲线、页面点击、来源地与真人/机器人初判。
  // 全部走 requireAdmin，数据只对登录后的后台可见。
  if (path === "/admin/api/analytics/overview") {
    const days = daysParam(request);
    return json({ ok: true, days, ...(await analyticsOverview(env, days)) });
  }
  if (path === "/admin/api/analytics/pages") {
    const days = daysParam(request);
    return json({ ok: true, days, ...(await pagesReport(env, days)) });
  }
  if (path === "/admin/api/analytics/sources") {
    const days = daysParam(request);
    return json({ ok: true, days, ...(await sourcesReport(env, days)) });
  }

  if (path === "/admin/api/tickets") {
    const url = new URL(request.url);
    const status = url.searchParams.get("status") || "";
    const q = (url.searchParams.get("q") || "").trim();
    const page = Math.max(1, Number(url.searchParams.get("page") || 1));
    const size = 20;
    const where = [];
    const args = [];
    if (status && status !== "all") {
      where.push("status = ?");
      args.push(status);
    }
    if (q) {
      where.push("(id LIKE ? OR subject LIKE ? OR body LIKE ?)");
      const like = `%${q}%`;
      args.push(like, like, like);
    }
    const cond = where.length ? "WHERE " + where.join(" AND ") : "";
    const total = await env.DB.prepare(`SELECT COUNT(*) AS n FROM tickets ${cond}`).bind(...args).first();
    const { results } = await env.DB.prepare(
      `SELECT id, created_at, kind, subject, status, contact, attachments, app_version
         FROM tickets ${cond} ORDER BY created_at DESC LIMIT ? OFFSET ?`
    )
      .bind(...args, size, (page - 1) * size)
      .all();
    return json({
      ok: true,
      total: total?.n ?? 0,
      page,
      size,
      items: (results || []).map((r) => ({
        ...r,
        kindZh: KIND_ZH[r.kind] || r.kind,
        attachments: r.attachments ? JSON.parse(r.attachments) : [],
      })),
    });
  }

  const mDetail = path.match(/^\/admin\/api\/ticket\/(LA-\d{6}-[A-Z0-9]{4,8})$/);
  if (mDetail && method === "GET") {
    const t = await getTicket(env, mDetail[1]);
    if (!t) return fail(404, "not_found", "工单不存在");
    return json({ ok: true, ticket: t });
  }

  const mReply = path.match(/^\/admin\/api\/ticket\/(LA-\d{6}-[A-Z0-9]{4,8})\/reply$/);
  if (mReply && method === "POST") {
    const body = await request.json().catch(() => ({}));
    const text = String(body.body || "").trim().slice(0, 8000);
    if (text.length < 1) return fail(400, "empty", "回复不能为空");
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO ticket_replies (ticket_id, created_at, author, body) VALUES (?, ?, 'admin', ?)`
    )
      .bind(mReply[1], now, text)
      .run();
    await env.DB.prepare(`UPDATE tickets SET status = 'replied', updated_at = ? WHERE id = ?`)
      .bind(now, mReply[1])
      .run();
    return json({ ok: true });
  }

  const mStatus = path.match(/^\/admin\/api\/ticket\/(LA-\d{6}-[A-Z0-9]{4,8})\/status$/);
  if (mStatus && method === "POST") {
    const body = await request.json().catch(() => ({}));
    const s = String(body.status || "");
    if (!["open", "replied", "closed"].includes(s)) return fail(400, "bad_status", "状态不合法");
    await env.DB.prepare(`UPDATE tickets SET status = ?, updated_at = ? WHERE id = ?`)
      .bind(s, Date.now(), mStatus[1])
      .run();
    return json({ ok: true });
  }

  return fail(404, "no_route", "没有这个接口");
}


/* --------------------- 域名无关的 SEO 输出 --------------------- */

/**
 * HTML 里所有绝对链接写成 __ORIGIN__，这里按请求的真实域名替换。
 * 好处：绑 .cc.cd、换域名、加 www，都不需要改一行 HTML，
 * canonical / og:url / sitemap 自动跟随，不会出现「canonical 指向旧域名」这种 SEO 硬伤。
 */
async function injectOrigin(response, request) {
  const ct = response.headers.get("content-type") || "";
  if (!ct.includes("text/html")) return response;
  // 304/204 不能带 body，也不能读 body（读了就废了）
  if (response.status === 304 || response.status === 204) return response;

  const body = await response.text();
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  // assets 可能带 gzip/br，body 已被我们解成明文，编码头必须去掉
  headers.delete("content-encoding");

  const origin = new URL(request.url).origin;
  const out = body.includes("__ORIGIN__") ? body.replaceAll("__ORIGIN__", origin) : body;
  return new Response(out, { status: response.status, headers });
}

const SITEMAP_PAGES = [
  ["/", "1.0", "weekly"],
  ["/download.html", "0.9", "weekly"],
  ["/docs.html", "0.8", "monthly"],
  ["/changelog.html", "0.5", "weekly"],
  ["/feedback", "0.4", "monthly"],
];

function sitemap(origin) {
  const today = new Date().toISOString().slice(0, 10);
  const urls = SITEMAP_PAGES.map(
    ([u, pri, freq]) =>
      `  <url><loc>${origin}${u}</loc><lastmod>${today}</lastmod>` +
      `<changefreq>${freq}</changefreq><priority>${pri}</priority></url>`
  ).join("\n");
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`
  );
}

function robotsTxt(origin) {
  return [
    "User-agent: *",
    "Allow: /",
    "Disallow: /admin",
    "Disallow: /admin.html",
    "Disallow: /admin/api/",
    "Disallow: /api/",
    "Disallow: /ticket",
    "Disallow: /ticket.html",
    "",
    `Sitemap: ${origin}/sitemap.xml`,
    "",
  ].join("\n");
}

/* ------------------------------ 主路由 ------------------------------ */

async function handle(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    // Fetch 的 Request 构造器不接受 TRACE/CONNECT/TRACK，提前拦成 405，
    // 别让它掉进 catch 变成 500。
    if (!ALLOWED_METHODS.has(method)) {
      return new Response("Method Not Allowed", {
        status: 405,
        headers: { allow: "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS" },
      });
    }

    let req = request;
    if (method !== "GET" && method !== "HEAD") {
      try {
        const capped = await readBodyCapped(request, MAX_BODY_BYTES);
        if (capped.tooLarge) return fail(413, "body_too_large", "请求体过大（上限 6 MB）");
        req = new Request(request.url, {
          method,
          headers: request.headers,
          body: capped.bytes.byteLength ? capped.bytes : null,
        });
      } catch {
        return fail(400, "bad_body", "请求体读取失败，请重试");
      }
    }

    try {
      // 安装包
      const dl = path.match(/^\/dl\/([^/]+)$/);
      if (dl) {
        let name;
        try {
          name = decodeURIComponent(dl[1]);
        } catch {
          return page(400, "文件名不合法。", "Invalid file name.");
        }
        if (method === "HEAD") {
          const r = await handleDownload(name, env, req);
          return new Response(null, { status: r.status, headers: r.headers });
        }
        if (method !== "GET") return new Response("Method Not Allowed", { status: 405 });
        const r = await handleDownload(name, env, req);
        // 只统计真实存在的文件，别让 /dl/随便编.exe 把 metrics 撑爆。
        // 分段下载只有从第 0 字节开始那一次算「一次下载」，否则一个文件会被
        // 下载器记成七八次。同一访客同一天同一个文件还会在 recordDownload 里去重。
        if (r.status === 200 || r.status === 206) {
          const range = (req.headers.get("range") || "").trim();
          const startsAtZero = r.status === 200 || !range || /^bytes=0-/i.test(range);
          if (startsAtZero) inBackground(ctx, recordDownload(env, req, name, r.status));
        }
        return r;
      }

      // R2 静态文件（图片 / 文档）：同源代理，避免把 R2 域名写进 CSP 和 HTML。
      // 只读；名字先过 ALLOW_FILE，再拒 .. 段，fromUrl 还会锁 origin + 路径前缀。
      const files = path.match(/^\/files\/(.+)$/);
      if (files) {
        if (method !== "GET" && method !== "HEAD") {
          return new Response("Method Not Allowed", { status: 405, headers: { allow: "GET, HEAD" } });
        }
        let name;
        try {
          name = decodeURIComponent(files[1]);
        } catch {
          return fail(400, "bad_file", "文件名不合法");
        }
        if (!ALLOW_FILE.test(name) || name.split("/").includes("..")) {
          return fail(400, "bad_file", "文件名不合法");
        }
        const base = (env.R2_BASE || "").replace(/\/+$/, "");
        if (!base) return fail(503, "r2_unconfigured", "R2_BASE 未配置");
        return fromUrl(base, name, req, { download: false });
      }

      // 数据库没连上时，接口要明确说「没配库」，而不是抛 500 让人猜。
      // 登录/登出/me 不查库，放行——否则库挂了连后台都进不去，没法排查。
      // /api/status 同理，而且更要紧：它就是用来查「变量到底注入没有」的接口，
      // 被自己的守卫挡在门外，库一挂就彻底看不到配置状态，只能靠猜。
      const DB_FREE = new Set([
        "/api/status",
        "/admin/api/login",
        "/admin/api/logout",
        "/admin/api/me",
      ]);
      if (!env.DB && !DB_FREE.has(path) && (path.startsWith("/api/") || path.startsWith("/admin/api/"))) {
        return fail(
          503,
          "db_unconfigured",
          "数据库没连上：检查 DATABASE_URL 是否已注入（NorthFlank → Postgres addon → 连接串）"
        );
      }

      // 站点地图与 robots：按请求域名动态生成，换域名不用改文件
      if (path === "/sitemap.xml" && method === "GET") {
        const origin = url.origin;
        return new Response(sitemap(origin), {
          headers: {
            "content-type": "application/xml; charset=utf-8",
            "cache-control": "public, max-age=3600",
          },
        });
      }
      if (path === "/robots.txt" && method === "GET") {
        const origin = url.origin;
        return new Response(robotsTxt(origin), {
          headers: {
            "content-type": "text/plain; charset=utf-8",
            "cache-control": "public, max-age=3600",
          },
        });
      }

      // 匿名可读的配置状态：只回布尔，不回任何值。
      // 用途：在 Cloudflare / NorthFlank 改完变量后，浏览器打开 /api/status 一眼看出有没有生效。
      if (path === "/api/status") {
        const k = (env.RESEND_API_KEY || "").trim();
        const got = {
          ADMIN_PASSWORD: !!(env.ADMIN_PASSWORD || "").trim(),
          ADMIN_SESSION_SECRET: !!(env.ADMIN_SESSION_SECRET || "").trim(),
          TICKET_EMAIL: !!(env.TICKET_EMAIL || "").trim(),
          RESEND_API_KEY: !!k,
        };
        const missing = Object.keys(got).filter((n) => !got[n]);
        // NorthFlank 的 Node 入口会设 DL_FROM_DISK:true；Worker 上是 undefined。
        const runtime = env.DL_FROM_DISK ? "northflank-node" : "cloudflare-worker";
        const out = {
          ok: true,
          worker: "lyricalign-site",
          runtime,
          env: env.ENVIRONMENT || "production",
          configured: got,
          send_email_binding: !!env.EMAIL,
          db: !!env.DB,
          d1: !!env.DB,
          r2: !!env.BUCKET,
        };
        if (missing.length) {
          out.hint = `以下变量没有读到：${missing.join("、")}。` +
            (runtime === "northflank-node"
              ? "在 NorthFlank → 服务 → Environment 里加完变量后必须重新部署（Redeploy）才生效。"
              : "在 Cloudflare → Worker → Settings → Variables and Secrets 里加完后，必须点页面底部的 Deploy 才会生效；" +
                "另外明文 Variable 会在下次 wrangler deploy 时被覆盖，建议四项全用 Secret 类型。");
        } else if (!env.DB) {
          out.hint = runtime === "northflank-node"
            ? "变量都读到了，但没有库：NorthFlank 里给服务加 Postgres addon 并关联，把连接串注入成 DATABASE_URL。"
            : "变量都读到了，但没有 D1 绑定：检查 wrangler.jsonc 的 d1_databases。";
        } else {
          out.hint = "全部变量与数据库已就绪。";
        }
        return json(out);
      }

      // 新建工单
      if (path === "/api/tickets" && method === "POST") {
        const r = await createTicket(env, req);
        if (r.status === 201 && r.body.ok) await bump(env, "ticket", "-");
        // 只回传"发没发出去"，不回传服务商错误详情，避免泄露配置
        if (r.body && r.body.ok && r.mail) {
          r.body.mail = { ok: !!r.mail.ok, reason: r.mail.reason || (r.mail.ok ? "sent" : "unknown") };
        }
        const extra = r.status === 429 ? { "retry-after": "3600" } : {};
        return json(r.body, r.status, extra);
      }

      // 查询工单 / 取附件：两条路由共用一个限流桶。
      // 工单号即使有 40 bit，也要防「拿一张单号字典跑全空间」；
      // 120 次 / 10 分钟对正常用户足够，对枚举来说太慢。
      const mTicket = path.match(/^\/api\/ticket\/([^/]+)$/);
      const mAtt = path.match(/^\/api\/ticket\/([^/]+)\/att\/(\d+)$/);
      if ((mTicket || mAtt) && method === "GET") {
        const rl = await isLimited(env, "lookup", req, 120, 10 * 60 * 1000);
        if (rl.limited) {
          return fail(429, "rate_limited", "查询太频繁，请 10 分钟后再试", { "retry-after": "600" });
        }
        await recordRate(env, "lookup", rl.key);
      }

      if (mTicket && method === "GET") {
        const id = mTicket[1].toUpperCase();
        if (!TICKET_RE.test(id)) return fail(400, "bad_id", "工单号格式不对");
        const t = await getTicket(env, id);
        if (!t) return fail(404, "not_found", "没有这个工单，检查一下工单号");
        delete t.contact;
        return json({ ok: true, ticket: t });
      }

      // 取附件（凭工单号）
      if (mAtt && method === "GET") {
        const id = mAtt[1].toUpperCase();
        if (!TICKET_RE.test(id)) return fail(400, "bad_id", "工单号格式不对");
        const t = await getTicket(env, id, { withReplies: false });
        if (!t) return fail(404, "not_found", "工单不存在");
        const item = t.attachments[Number(mAtt[2])];
        if (!item) return fail(404, "no_file", "没有这个附件");
        const obj = await env.BUCKET.get(item.key);
        if (!obj) return fail(404, "no_file", "附件已被清理");
        return new Response(obj.body, { status: 200, headers: attachmentHeaders(item.name) });
      }

      // 页面浏览。服务端已经在返回 HTML 时记了一次，beacon 不再加 pv，
      // 只把「这个客户端确实执行了 JS」作为真人信号写回最近那条记录。
      if (path === "/api/beacon" && method === "POST") {
        const body = await req.json().catch(() => ({}));
        const raw = String(body.path || "/").slice(0, 160);
        const clean = raw.split(/[?#]/)[0];
        const tracked = canonicalPage(clean);
        if (tracked) inBackground(ctx, recordBeacon(env, req, tracked));
        return json({ ok: true });
      }

      // 管理端
      if (path.startsWith("/admin/api/")) {
        return await adminApi(req, env, path, method);
      }

      // 友好的无扩展名入口。dest 只来自上面的静态表；ASSETS 是绑定到
      // 本地 public/ 的静态资源，不会发起网络请求。
      const dest = ALIAS.get(path);
      if (dest) {
        const assetReq = localAssetRequest(req, new URL(dest, url.origin));
        const r = await env.ASSETS.fetch(assetReq);
        trackPageView(req, env, path, r.status, ctx);
        return injectOrigin(r, req);
      }

      // localAssetRequest 已限定为同源 http(s) 路径；env.ASSETS 只读 public/，
      // 不是网络客户端，目标不可能是内网地址。
      const assetReq = localAssetRequest(req, url);
      const r = await env.ASSETS.fetch(assetReq);
      trackPageView(req, env, path, r.status, ctx);
      return injectOrigin(r, req);
    } catch (e) {
      console.error("worker error", e);
      return fail(500, "internal", "服务器出错了，请稍后再试");
    }
}

export { handle };
export default { fetch: handle };
