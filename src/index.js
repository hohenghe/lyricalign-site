/**
 * LyricAlign 站点 Worker。
 *
 * 结构：
 *   /dl/:file   → 从 R2 取安装包（私有桶，无密钥，支持 Range 断点续传）
 *   其他路径     → 交给静态资源绑定 ASSETS（public/ 目录）
 *
 * 为什么不用 Pages Functions 了：这个仓库在 Cloudflare 上被创建成
 * Worker 项目（部署命令 `wrangler deploy`），Pages 的 functions/ 目录
 * 在 Worker 里不生效，必须显式写成 Worker 代码。
 */

const ALLOW = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.(exe|7z|zip|msi|dmg|AppImage)$/;

function page(status, zh, en) {
  return new Response(
    `<!doctype html><meta charset="utf-8"><title>LyricAlign</title>` +
      `<body style="font:16px/1.7 system-ui;background:#0f1115;color:#e6e9ee;padding:48px;max-width:680px;margin:auto">` +
      `<h1 style="font-size:20px">下载暂时不可用</h1><p>${zh}</p>` +
      `<p style="color:#98a2b3">${en}</p>` +
      `<p><a href="/download.html" style="color:#4f9cf9">← 返回下载页</a></p></body>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } }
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
  if (!obj) {
    return page(404, `安装包 <code>${name}</code> 在存储桶里找不到。`, `Installer <code>${name}</code> was not found in the bucket.`);
  }
  if (obj.range) {
    const { offset, length } = obj.range;
    const h = fileHeaders(name, length, obj.httpEtag);
    h.set("content-range", `bytes ${offset}-${offset + length - 1}/${obj.size}`);
    return new Response(obj.body, { status: 206, headers: h });
  }
  return new Response(obj.body, { status: 200, headers: fileHeaders(name, obj.size, obj.httpEtag) });
}

async function fromUrl(base, name) {
  const upstream = await fetch(base + "/" + name, {
    cf: { cacheEverything: true, cacheTtl: 31536000 },
    headers: { "user-agent": "LyricAlign-Worker-Proxy" },
  });
  if (!upstream.ok) {
    return page(
      upstream.status === 404 ? 404 : 502,
      `安装包 <code>${name}</code> 在存储桶里找不到。`,
      `Installer <code>${name}</code> was not found in the bucket.`
    );
  }
  const h = fileHeaders(name, upstream.headers.get("content-length"), upstream.headers.get("etag"));
  h.delete("set-cookie");
  return new Response(upstream.body, { status: 200, headers: h });
}

async function handleDownload(name, env, request) {
  if (!ALLOW.test(name)) return page(400, "文件名不合法。", "Invalid file name.");

  if (env.BUCKET && typeof env.BUCKET.get === "function") {
    return fromBucket(env.BUCKET, name, request);
  }
  const base = (env.R2_BASE || "").replace(/\/+$/, "");
  if (!base) {
    return page(
      503,
      "站点还没接对象存储：绑定 R2 桶（变量名 <code>BUCKET</code>）或设置环境变量 <code>R2_BASE</code>。",
      "No storage attached yet: bind an R2 bucket named <code>BUCKET</code>, or set <code>R2_BASE</code>."
    );
  }
  return fromUrl(base, name);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const m = url.pathname.match(/^\/dl\/([^/]+)$/);
    if (m) {
      const name = decodeURIComponent(m[1]);
      if (request.method === "HEAD") {
        const r = await handleDownload(name, env, request);
        return new Response(null, { status: r.status, headers: r.headers });
      }
      if (request.method !== "GET") return new Response("Method Not Allowed", { status: 405 });
      return handleDownload(name, env, request);
    }
    return env.ASSETS.fetch(request);
  },
};
