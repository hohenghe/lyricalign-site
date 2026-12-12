import { enc, b64url, sha256Hex, safeEqual } from "./util.js";

const COOKIE = "la_admin";
const TTL_MS = 8 * 60 * 60 * 1000; // 8 小时

async function sign(secret, payload) {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  return b64url(sig);
}

/** 密码只存在 Cloudflare 环境变量里；这里只做哈希后定长比较。 */
export async function checkPassword(env, input) {
  if (!env.ADMIN_PASSWORD) return { ok: false, reason: "unconfigured" };
  const a = await sha256Hex(String(input ?? ""));
  const b = await sha256Hex(String(env.ADMIN_PASSWORD));
  return { ok: safeEqual(a, b), reason: "" };
}

export function secretOf(env) {
  // 优先用独立 secret；没设就退化成从密码派生，保证换密码即失效旧会话
  return env.ADMIN_SESSION_SECRET || `la:${env.ADMIN_PASSWORD || ""}`;
}

export async function issueToken(env) {
  const exp = Date.now() + TTL_MS;
  const sig = await sign(secretOf(env), String(exp));
  return `${exp}.${sig}`;
}

export async function verifyToken(env, token) {
  if (!token) return false;
  const [expStr, sig] = String(token).split(".");
  if (!expStr || !sig) return false;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;
  const expect = await sign(secretOf(env), String(exp));
  return safeEqual(sig, expect);
}

export function readCookie(request, name = COOKIE) {
  const raw = request.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) {
      // 恶意 Cookie（比如单独的 %）会让 decodeURIComponent 抛错，
      // 不能让它变成 500——当成「没登录」就好。
      try {
        return decodeURIComponent(v.join("="));
      } catch {
        return "";
      }
    }
  }
  return "";
}

/**
 * Secure 只在 https 下加：生产必须 Secure，但本地 http://127.0.0.1 调试时
 * 浏览器不会回传 Secure cookie，会把"登录成功但立刻 401"变成一个假 bug。
 */
export function cookieHeader(token, { secure = true, maxAgeSec = TTL_MS / 1000 } = {}) {
  const sec = secure ? "; Secure" : "";
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly${sec}; SameSite=Strict; Max-Age=${maxAgeSec}`;
}

export function clearCookieHeader({ secure = true } = {}) {
  const sec = secure ? "; Secure" : "";
  return `${COOKIE}=; Path=/; HttpOnly${sec}; SameSite=Strict; Max-Age=0`;
}

export async function requireAdmin(env, request) {
  const token = readCookie(request);
  return verifyToken(env, token);
}
