/**
 * /dl/:file —— 把 R2 上的安装包代理出去。
 *
 * 这样做的好处：
 *   1) R2 的真实域名只出现在 Cloudflare 内部的 fetch 里，浏览器、源码、
 *      爬虫都看不到它；
 *   2) 仓库里不写死任何域名，换桶/换域名只改 Pages 的环境变量；
 *   3) 只有白名单里的文件名能取，避免被当成免费图床/网盘乱用。
 *
 * 需要配置的环境变量（Cloudflare Pages → Settings → Environment variables）：
 *   R2_BASE   例如 https://dl.example.com  或  https://pub-xxxx.r2.dev
 *
 * 未配置时返回一个可读的错误页，而不是 404。
 */

const ALLOW = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.(exe|7z|zip|msi|dmg|AppImage)$/;

function text(status, zh, en) {
  return new Response(
    `<!doctype html><meta charset="utf-8"><title>LyricAlign</title>` +
      `<body style="font:16px/1.7 system-ui;background:#0f1115;color:#e6e9ee;padding:48px;max-width:680px;margin:auto">` +
      `<h1 style="font-size:20px">下载暂时不可用</h1><p>${zh}</p>` +
      `<p style="color:#98a2b3">${en}</p>` +
      `<p><a href="/download.html" style="color:#4f9cf9">← 返回下载页</a></p></body>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } }
  );
}

export async function onRequestGet({ params, env, request }) {
  const name = String(params.file || "");
  if (!ALLOW.test(name)) {
    return text(400, "文件名不合法。", "Invalid file name.");
  }

  const base = (env.R2_BASE || "").replace(/\/+$/, "");
  if (!base) {
    return text(
      503,
      "站点还没配置 R2 存储地址（环境变量 <code>R2_BASE</code>）。",
      "The storage base (<code>R2_BASE</code>) has not been configured yet."
    );
  }

  const upstream = await fetch(base + "/" + name, {
    cf: { cacheEverything: true, cacheTtl: 31536000 },
    headers: { "user-agent": "LyricAlign-Pages-Proxy" },
  });

  if (!upstream.ok) {
    return text(
      upstream.status === 404 ? 404 : 502,
      `安装包 <code>${name}</code> 在存储桶里找不到。`,
      `Installer <code>${name}</code> was not found in the bucket.`
    );
  }

  const h = new Headers(upstream.headers);
  h.set("content-disposition", `attachment; filename="${name}"`);
  h.set("cache-control", "public, max-age=31536000, immutable");
  h.set("x-content-type-options", "nosniff");
  h.delete("set-cookie");

  return new Response(request.method === "HEAD" ? null : upstream.body, {
    status: 200,
    headers: h,
  });
}

export async function onRequestHead(args) {
  return onRequestGet(args);
}
