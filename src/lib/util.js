export const enc = new TextEncoder();

export function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });
}

export function fail(status, code, message) {
  return json({ ok: false, code, message }, status);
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

export function ticketId(now = Date.now()) {
  const d = new Date(now);
  const ymd =
    String(d.getUTCFullYear()).slice(2) +
    String(d.getUTCMonth() + 1).padStart(2, "0") +
    String(d.getUTCDate()).padStart(2, "0");
  const buf = new Uint8Array(4);
  crypto.getRandomValues(buf);
  let tail = "";
  for (let i = 0; i < 4; i++) tail += ALPHABET[buf[i] % ALPHABET.length];
  return `LA-${ymd}-${tail}`;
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

export function clientIp(request) {
  return (
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "0.0.0.0"
  );
}
