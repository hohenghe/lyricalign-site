/**
 * /dl/:file —— 把 R2 里的安装包代理出去。
 *
 * 两条路，按优先级：
 *   1) R2 binding（推荐）：Pages → Settings → Functions → R2 bucket bindings
 *      绑定变量名 BUCKET。桶可以是**私有**的，代码里没有任何密钥，
 *      而且走的是 Cloudflare 内部通道，比绕公网快。
 *   2) 公开域名兜底：环境变量 R2_BASE = https://dl.example.com
 *      适合桶已经开了公开访问、又不想配 binding 的情况。
 *
 * 两种方式都不需要在网页/前端放任何 API Key。上传安装包时才需要凭据
 * （wrangler login，或 S3 的 Access Key），那是在你自己机器上跑的，
 * 不会进仓库、也不会进浏览器。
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

function baseHeaders(name, size, etag) {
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

/** R2 binding：私有桶也能用，无密钥，支持 Range。 */
async function fromBucket(bucket, name, request) {
  const hasRange = Boolean(request.headers.get("range"));
  const obj = await bucket.get(name, hasRange ? { range: request.headers } : undefined);
  if (!obj) return page(404, `安装包 <code>${name}</code> 在存储桶里找不到。`, `Installer <code>${name}</code> was not found in the bucket.`);

  if (obj.range) {
    const { offset, length } = obj.range;
    const h = baseHeaders(name, length, obj.httpEtag);
    h.set("content-range", `bytes ${offset}-${offset + length - 1}/${obj.size}`);
    return new Response(obj.body, { status: 206, headers: h });
  }
  return new Response(obj.body, { status: 200, headers: baseHeaders(name, obj.size, obj.httpEtag) });
}

/** 公开域名兜底：匿名 GET，不需要任何密钥。 */
async function fromUrl(base, name, request) {
  const upstream = await fetch(base + "/" + name, {
    cf: { cacheEverything: true, cacheTtl: 31536000 },
    headers: { "user-agent": "LyricAlign-Pages-Proxy" },
  });
  if (!upstream.ok) {
    return page(
      upstream.status === 404 ? 404 : 502,
      `安装包 <code>${name}</code> 在存储桶里找不到。`,
      `Installer <code>${name}</code> was not found in the bucket.`
    );
  }
  const h = baseHeaders(name, upstream.headers.get("content-length"), upstream.headers.get("etag"));
  h.delete("set-cookie");
  return new Response(upstream.body, { status: 200, headers: h });
}

export async function onRequestGet({ params, env, request }) {
  const name = String(params.file || "");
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
  return fromUrl(base, name, request);
}

export async function onRequestHead(args) {
  const r = await onRequestGet(args);
  return new Response(null, { status: r.status, headers: r.headers });
}
