/**
 * 静态文件 → `ASSETS.fetch(request)` 的等价实现。
 *
 * Worker 版最后两行是 `env.ASSETS.fetch(...)`，靠 Cloudflare 的静态资源绑定。
 * 这里用 fs 读 `public/`，并补齐三件静态站该有的事：
 *   1. Range（安装包 27 MB，浏览器/下载器会要分段）
 *   2. ETag + 304（省带宽）
 *   3. 目录穿越防护（`..%2f` 一律 400）
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".exe": "application/x-msdownload",
  ".7z": "application/x-7z-compressed",
  ".zip": "application/zip",
  ".msi": "application/x-msi",
  ".dmg": "application/x-apple-diskimage",
  ".woff2": "font/woff2",
};

const NOT_FOUND_PAGE = `<!doctype html><meta charset="utf-8"><title>页面不存在 · LyricAlign</title>
<meta name="robots" content="noindex">
<body style="font:16px/1.7 -apple-system,system-ui;background:#fff;color:#1d1d1f;padding:80px 24px;max-width:640px;margin:auto">
<p style="color:#0066cc;font-size:13px;letter-spacing:.08em">404</p>
<h1 style="font-size:40px;font-weight:600;letter-spacing:-.02em;margin:8px 0 16px">这一页不在了</h1>
<p style="color:#6e6e73">地址可能打错了，或者这个文件已经换了位置。</p>
<p><a href="/" style="color:#0066cc">← 回首页</a> &nbsp; <a href="/docs.html" style="color:#0066cc">看文档</a></p>`;

/**
 * 解析 public/_headers（Cloudflare 的格式）：
 *
 *   /*
 *     X-Frame-Options: SAMEORIGIN
 *   /assets/*
 *     Cache-Control: public, max-age=604800
 *
 * Cloudflare 的 ASSETS 绑定会自动应用这个文件，Node 侧之前完全不认，
 * 于是 XFO / Referrer-Policy / Permissions-Policy 只活在备份站上。
 */
function loadHeaderRules(root) {
  try {
    const text = fs.readFileSync(path.join(root, "_headers"), "utf8");
    const rules = [];
    let cur = null;
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim() || line.trim().startsWith("#")) continue;
      if (!/^\s/.test(line)) {
        cur = { pattern: line.trim(), headers: [] };
        rules.push(cur);
      } else if (cur) {
        const i = line.indexOf(":");
        if (i > 0) cur.headers.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]);
      }
    }
    return rules;
  } catch {
    return [];
  }
}

function matchHeaderRule(pattern, pathname) {
  if (pattern === "/*") return true;
  if (pattern.endsWith("/*")) return pathname.startsWith(pattern.slice(0, -1));
  return pattern === pathname;
}

function applyHeaderRules(headers, pathname, rules) {
  for (const rule of rules) {
    if (!matchHeaderRule(rule.pattern, pathname)) continue;
    for (const [k, v] of rule.headers) {
      const lk = k.toLowerCase();
      // body 长度与类型由服务自己算，不能被配置文件覆盖
      if (lk === "content-length" || lk === "content-type") continue;
      headers[lk] = v;
    }
  }
}

export function makeAssets(rootDir) {
  const root = path.resolve(rootDir);
  const headerRules = loadHeaderRules(root);

  async function resolveFile(pathname) {
    // 解码 + 归一化；任何越界都当成不存在
    let rel;
    try {
      rel = decodeURIComponent(pathname);
    } catch {
      return { bad: true };
    }
    if (rel.includes("\0")) return { bad: true };
    const cleaned = path.posix.normalize(rel).replace(/^(\.\.\/)+/, "");
    const abs = path.join(root, cleaned);
    if (!abs.startsWith(root + path.sep) && abs !== root) return { bad: true };
    return { abs };
  }

  async function fetchFile(request) {
    const url = new URL(request.url);
    const method = request.method;
    if (method !== "GET" && method !== "HEAD") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    const { abs, bad } = await resolveFile(url.pathname);
    if (bad) return new Response("Bad Request", { status: 400 });

    let st;
    try {
      st = await fsp.stat(abs);
    } catch {
      st = null;
    }
    if (!st || !st.isFile()) {
      // 目录请求 → index.html；没有再 404
      if (st && st.isDirectory()) {
        const idx = path.join(abs, "index.html");
        try {
          st = await fsp.stat(idx);
          return serve(idx, st, request);
        } catch {
          /* fallthrough */
        }
      }
      return new Response(method === "HEAD" ? null : NOT_FOUND_PAGE, {
        status: 404,
        headers: { "content-type": "text/html; charset=utf-8", "x-robots-tag": "noindex" },
      });
    }
    return serve(abs, st, request);
  }

  async function serve(abs, st, request) {
    const ext = path.extname(abs).toLowerCase();
    const type = MIME[ext] || "application/octet-stream";
    const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;

    const base = {
      "content-type": type,
      etag,
      "last-modified": st.mtime.toUTCString(),
      "accept-ranges": "bytes",
      "x-content-type-options": "nosniff",
      "cache-control": ext === ".html" ? "public, max-age=0, must-revalidate" : "public, max-age=600",
    };
    applyHeaderRules(base, new URL(request.url).pathname, headerRules);

    const inm = request.headers.get("if-none-match");
    if (inm && inm === etag) {
      return new Response(null, { status: 304, headers: base });
    }

    const range = request.headers.get("range");
    if (range && ext !== ".html") {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (m) {
        let start = m[1] === "" ? null : Number(m[1]);
        let end = m[2] === "" ? null : Number(m[2]);
        if (start === null && end === null) {
          /* 无效，忽略 */
        } else {
          if (start === null) {
            start = Math.max(0, st.size - end);
            end = st.size - 1;
          } else if (end === null || end >= st.size) {
            end = st.size - 1;
          }
          if (start > end || start >= st.size) {
            return new Response("Range Not Satisfiable", {
              status: 416,
              headers: { "content-range": `bytes */${st.size}` },
            });
          }
          const len = end - start + 1;
          const stream =
            request.method === "HEAD"
              ? null
              : Readable.toWeb(fs.createReadStream(abs, { start, end }));
          return new Response(stream, {
            status: 206,
            headers: {
              ...base,
              "content-range": `bytes ${start}-${end}/${st.size}`,
              "content-length": String(len),
            },
          });
        }
      }
    }

    const body =
      request.method === "HEAD" ? null : Readable.toWeb(fs.createReadStream(abs));
    return new Response(body, {
      status: 200,
      headers: { ...base, "content-length": String(st.size) },
    });
  }

  return { fetch: fetchFile };
}
