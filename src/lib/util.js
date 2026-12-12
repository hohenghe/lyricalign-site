export const enc = new TextEncoder();

export function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });
}

export function fail(status, code, message, extra = {}) {
  return json({ ok: false, code, message }, status, extra);
}

export function html(body, status = 200) {
  return new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

export function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function b64url(bytes) {
  let bin = "";
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sha256Hex(text) {
  const d = await crypto.subtle.digest("SHA-256", enc.encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** 定长比较，避免用 == 造成的时长差异。 */
export function safeEqual(a, b) {
  const x = enc.encode(String(a));
  const y = enc.encode(String(b));
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // 去掉易混的 0/O/1/I

// 工单号：LA-<yymmdd>-<8 位 base32>（40 bit）。
// 尾巴不是纯随机数，而是 HMAC(派生自 ADMIN_SESSION_SECRET 的子密钥, 随机 nonce)，
// 这样外人拿不到 secret 就无法推测别人的工单号；同时因为 nonce 每次都是新的，
// 同一秒并发建单也不会撞号。没配 secret 时退化为纯随机（仍然可用，只是可预测性略高）。
// 5 位只有 25 bit：全空间 3300 万，既可被枚举，5000 单时碰撞概率也到三成。
export async function ticketId(secret = "", now = Date.now()) {
  const d = new Date(now);
  const ymd =
    String(d.getUTCFullYear()).slice(2) +
    String(d.getUTCMonth() + 1).padStart(2, "0") +
    String(d.getUTCDate()).padStart(2, "0");
  const nonce = crypto.getRandomValues(new Uint8Array(16));
  let src = nonce;
  if (secret) {
    const base = await crypto.subtle.importKey(
      "raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
    );
    // 派生一把只用于工单号的子密钥，别和会话签名共用同一份密钥
    const sub = new Uint8Array(await crypto.subtle.sign("HMAC", base, enc.encode("lyricalign:ticket-id:v1")));
    const key = await crypto.subtle.importKey("raw", sub, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    src = new Uint8Array(await crypto.subtle.sign("HMAC", key, nonce));
  }
  return `LA-${ymd}-${base32(src, 8)}`;
}

function base32(bytes, len) {
  let val = 0, bits = 0, out = "";
  for (const b of bytes) {
    val = (val << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET[(val >>> bits) & 31];
      if (out.length >= len) return out;
    }
  }
  return out;
}

// 判断一段文本是不是「已经被写坏了的」UTF-8。
// 典型来源：Windows 终端把中文按 GBK 塞进 ANSI 参数、或某处按 Latin-1 解码过。
// 特征：出现替换字符 U+FFFD，或者混进 Ã Â Ð Ñ å 之类拉丁补充字母却没有一个汉字。
export function looksMojibake(s = "") {
  if (!s) return false;
  if (s.includes("\uFFFD")) return true;
  const latin = (s.match(/[\u00C0-\u00FF]/g) || []).length;
  const cjk = (s.match(/[\u4E00-\u9FFF]/g) || []).length;
  return latin >= 2 && cjk === 0;
}

export function dayKey(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

export function clampText(s, max) {
  const t = String(s ?? "").replace(/\r\n/g, "\n").trim();
  return t.length > max ? t.slice(0, max) : t;
}

/** 客户端已脱敏一次，这里再兜一次；两边都做，因为客户端可能被改。 */
export function scrub(text) {
  return String(text ?? "")
    .replace(/sk-[A-Za-z0-9_-]{16,}/g, "sk-***")
    .replace(/Bearer\s+\S+/gi, "Bearer ***")
    .replace(/(?:api[_-]?key["'\s:=]+)[A-Za-z0-9_-]{16,}/gi, "api_key=***")
    .replace(/[A-Za-z0-9+/]{60,}={0,2}/g, "<base64 omitted>")
    .replace(/\b[0-9a-f]{40,}\b/gi, "<hex omitted>");
}

/**
 * 取客户端 IP。
 *
 * Cloudflare（Worker）：cf-connecting-ip 由边缘写入，客户端改不了，直接用。
 * NorthFlank（Node）：没有 CF 边缘，客户端可以自己塞 cf-connecting-ip /
 * x-real-ip，所以只信 X-Forwarded-For 的「最后一个」——最右侧是直连本服务的
 * 代理追加的真实地址。取第一个等于把客户端写的值当真，限流会被伪造头绕过。
 */
export function clientIp(request, env) {
  if (!env || !env.DL_FROM_DISK) {
    const cf = request.headers.get("cf-connecting-ip");
    if (cf) return cf.trim();
  }
  const xff = (request.headers.get("x-forwarded-for") || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (xff.length) return xff[xff.length - 1];
  return request.headers.get("x-real-ip")?.trim() || "0.0.0.0";
}
