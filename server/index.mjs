/**
 * Node 入口：把 Node 的 http 请求包成标准 `Request`，交给和 Cloudflare 版同一份业务代码
 * （`src/index.js` 的 handle），再把返回的 `Response` 写回 socket。
 *
 * 这样两边跑的是同一套路由与校验逻辑，不会出现「线上能建单、Render 上报 bad_encoding」这种漂移。
 *
 * env 里放的东西（和 Worker 的 bindings 一一对应）：
 *   DB     → D1 风格的 Postgres facade（server/d1.mjs）
 *   BUCKET → 工单附件（server/bucket.mjs，存 bytea）
 *   ASSETS → 静态文件（server/assets.mjs，带 Range/ETag）
 *   DL_DIR → 安装包目录（public/dl），由 src/index.js 的 /dl 分支直接读盘
 *   ADMIN_PASSWORD / ADMIN_SESSION_SECRET / TICKET_EMAIL / RESEND_API_KEY / MAIL_FROM
 */
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";

import { initDB, getPool } from "./d1.mjs";
import { makeBucket } from "./bucket.mjs";
import { makeAssets } from "./assets.mjs";
import { handle } from "../src/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PUBLIC = path.join(ROOT, "public");
const PORT = Number(process.env.PORT || 10000);

/**
 * Host 头白名单。
 *
 * NorthFlank 的 istio 会把客户端自带的 X-Forwarded-Host 原样透进来，
 * 之前代码优先信它，结果 canonical / og:url / sitemap 里的域名可以被任意改写。
 * 现在只用 Host（ingress 会写回真实域名），并且再过一遍白名单。
 */
const DEFAULT_HOST = "lyricsstudio.live";
const ALLOWED_HOSTS = new Set(
  [
    "lyricsstudio.live",
    "www.lyricsstudio.live",
    // 旧域名保留一段时间，方便过渡/回滚；新域名是默认值。
    "lyrics.cc.cd",
    "www.lyrics.cc.cd",
    "localhost",
    "127.0.0.1",
    "[::1]",
  ].concat(
    (process.env.ALLOWED_HOSTS || "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  )
);

function parseHost(raw) {
  const h = String(raw || "").trim().toLowerCase();
  const m = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(h);
  return m ? { name: m[1], full: m[1] + (m[2] ? ":" + m[2] : "") } : null;
}

function requestOrigin(req) {
  const cand = parseHost(req.headers.host);
  const host = cand && ALLOWED_HOSTS.has(cand.name) ? cand.full : DEFAULT_HOST;
  // X-Forwarded-Proto 只接受 http/https；其余值（或缺失）就按连接本身判断。
  const rawProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  const proto =
    rawProto === "http" || rawProto === "https"
      ? rawProto
      : req.socket && req.socket.encrypted
        ? "https"
        : "http";
  return `${proto}://${host}`;
}

const env = {
  ENVIRONMENT: process.env.NF_ENVIRONMENT || process.env.ENVIRONMENT || "production",
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || "",
  ADMIN_SESSION_SECRET: process.env.ADMIN_SESSION_SECRET || "",
  TICKET_EMAIL: process.env.TICKET_EMAIL || "",
  RESEND_API_KEY: process.env.RESEND_API_KEY || "",
  MAIL_FROM: process.env.MAIL_FROM || "",
  // 和 Worker 的环境变量保持一致：没有 BUCKET 绑定时的后备下载源。
  // Node 生产走 public/dl/ 磁盘，用不到；保留是为了两边行为不漂移。
  R2_BASE: process.env.R2_BASE || "",
  ASSETS: makeAssets(PUBLIC),
  // 安装包由静态服务直接发（public/dl/），不走 BUCKET
  DL_FROM_DISK: true,
  DB: null,
  BUCKET: null,
};

function headersFrom(req) {
  const h = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) for (const one of v) h.append(k, one);
    else if (v != null) h.set(k, v);
  }
  return h;
}

async function toWebRequest(req) {
  // 只接受 origin-form；absolute-form（GET http://evil/ HTTP/1.1）不能改写 origin。
  const target = typeof req.url === "string" && req.url.startsWith("/") ? req.url : "/";
  const url = new URL(target, requestOrigin(req));

  const method = req.method || "GET";
  const hasBody = method !== "GET" && method !== "HEAD";

  const init = { method, headers: headersFrom(req) };
  if (hasBody) {
    init.body = Readable.toWeb(req);
    init.duplex = "half";
  }
  return new Request(url, init);
}

async function writeResponse(res, response) {
  res.statusCode = response.status;
  for (const [k, v] of response.headers) {
    // 多个 set-cookie 要逐个 append，不能覆盖
    if (k.toLowerCase() === "set-cookie") res.appendHeader(k, v);
    else res.setHeader(k, v);
  }
  if (!response.body) {
    res.end();
    return;
  }
  // 流式回写。之前是 Buffer.from(await response.arrayBuffer())，
  // 每个 28 MB 安装包下载都会整包进内存，并发几路就能把容器顶到 OOM。
  const stream = Readable.fromWeb(response.body);
  await new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    stream.on("error", (e) => {
      console.error("[http] response stream error:", e && e.message);
      res.destroy(e);
      finish();
    });
    res.on("error", (e) => {
      console.error("[http] socket error:", e && e.message);
      stream.destroy();
      finish();
    });
    res.on("finish", finish);
    stream.pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  // Fetch 的 Request 不接受这几个方法，提前回 405（否则一律 500）。
  if (req.method === "TRACE" || req.method === "TRACK" || req.method === "CONNECT") {
    res.statusCode = 405;
    res.setHeader("allow", "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS");
    res.end("Method Not Allowed");
    return;
  }
  try {
    const request = await toWebRequest(req);
    const response = await handle(request, env);
    await writeResponse(res, response);
  } catch (e) {
    console.error("[http] unhandled:", e);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("content-type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ ok: false, code: "internal", message: "服务器出错了" }));
    } else {
      res.end();
    }
  } finally {
    const ms = Date.now() - started;
    if (ms > 1500) console.warn(`[slow] ${req.method} ${req.url} ${ms}ms`);
  }
});

/**
 * 连接数据库。失败不退出进程——库晚启动几秒、连接串写错一个字符，
 * 都不该让整站连静态页面都起不来。启动后持续重试，连上就把 env.DB 补上，
 * 后续请求自然开始走库；没连上的这段时间 /api/status 会如实报 db:false。
 */
async function connectDB() {
  if (!process.env.DATABASE_URL) {
    console.warn("[db] 没有 DATABASE_URL，接口会全部返回 503（/api/status 不受影响）");
    return;
  }
  for (let attempt = 1; ; attempt++) {
    try {
      const db = await initDB();
      env.DB = db;
      const pool = getPool();
      if (pool) env.BUCKET = makeBucket(pool);
      if (db) {
        console.log(`[db] ready（第 ${attempt} 次尝试）`);
        return;
      }
      return; // 没有连接串，重试也没意义
    } catch (e) {
      const wait = Math.min(30_000, 2_000 * attempt);
      console.error(`[db] 第 ${attempt} 次连接失败：${e.message}；${Math.round(wait / 1000)}s 后重试`);
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

function main() {
  // 先起 HTTP，再后台连库：健康检查与 /api/status 必须立即可用，
  // 否则库慢或挂掉时平台会判定部署失败，连诊断入口都没有。
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`[boot] listening on :${PORT}  env=${env.ENVIRONMENT}`);
    console.log(
      `[boot] secrets: admin=${!!env.ADMIN_PASSWORD} session=${!!env.ADMIN_SESSION_SECRET} mail=${!!env.RESEND_API_KEY} to=${env.TICKET_EMAIL || "-"}`
    );
  });
  connectDB().catch((e) => console.error("[db] 重试循环异常退出：", e));
}

for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, () => {
    console.log(`[exit] ${sig}`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}

try {
  main();
} catch (e) {
  // 只有监听端口失败（比如 PORT 被占）才真的退出；连库失败在 connectDB 里自行重试。
  console.error("[boot] failed:", e);
  process.exit(1);
}
