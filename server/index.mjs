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

const env = {
  ENVIRONMENT: process.env.NF_ENVIRONMENT || process.env.ENVIRONMENT || "production",
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || "",
  ADMIN_SESSION_SECRET: process.env.ADMIN_SESSION_SECRET || "",
  TICKET_EMAIL: process.env.TICKET_EMAIL || "",
  RESEND_API_KEY: process.env.RESEND_API_KEY || "",
  MAIL_FROM: process.env.MAIL_FROM || "",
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
  const proto = (req.headers["x-forwarded-proto"] || "http").split(",")[0].trim();
  const host = req.headers["x-forwarded-host"] || req.headers.host || `localhost:${PORT}`;
  const url = new URL(req.url, `${proto}://${host}`);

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
  const buf = Buffer.from(await response.arrayBuffer());
  res.setHeader("content-length", String(buf.length));
  res.end(buf);
}

const server = http.createServer(async (req, res) => {
  const started = Date.now();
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

async function main() {
  const db = await initDB();
  env.DB = db;
  const pool = getPool();
  if (pool) env.BUCKET = makeBucket(pool);

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`[boot] listening on :${PORT}  env=${env.ENVIRONMENT}`);
    console.log(`[boot] db=${db ? "ok" : "MISSING"}  bucket=${env.BUCKET ? "ok" : "MISSING"}`);
    console.log(
      `[boot] secrets: admin=${!!env.ADMIN_PASSWORD} session=${!!env.ADMIN_SESSION_SECRET} mail=${!!env.RESEND_API_KEY} to=${env.TICKET_EMAIL || "-"}`
    );
  });
}

for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, () => {
    console.log(`[exit] ${sig}`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}

main().catch((e) => {
  console.error("[boot] failed:", e);
  process.exit(1);
});
