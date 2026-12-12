/**
 * 通用滑动窗口限流（数据库记账）。
 *
 * 为什么不用内存：Cloudflare 的 isolate 之间不共享内存，Node 侧也可能多实例，
 * 只有数据库里的计数是全局一致的。本站量级下，每次多一两条小查询完全可以接受。
 *
 * 表结构见 schema.sql / server/d1.mjs：
 *   rate_events(bucket, key, at)
 *
 * 失败策略是 fail-open：查库出错（比如 D1 还没执行迁移）时放行并打日志。
 * 宁可限流暂时不生效，也不能因为少一张表就让建单/查询整站 503。
 */
import { sha256Hex, clientIp } from "./util.js";

/** 同一个限流桶里的 key：IP 的哈希，不落明文。 */
export async function rateKey(env, request) {
  return sha256Hex("la:ip:" + clientIp(request, env));
}

async function countRecent(env, bucket, key, windowMs) {
  try {
    const row = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM rate_events WHERE bucket = ? AND key = ? AND at > ?`
    )
      .bind(bucket, key, Date.now() - windowMs)
      .first();
    return Number(row?.n || 0);
  } catch (e) {
    console.error("rate check failed:", e && e.message);
    return 0;
  }
}

/** 返回 { limited, key }；key 可以直接传给 recordRate。 */
export async function isLimited(env, bucket, request, max, windowMs) {
  const key = await rateKey(env, request);
  const n = await countRecent(env, bucket, key, windowMs);
  return { limited: n >= max, key };
}

/** 记录一次事件。清理 24 小时前的旧行，1/50 概率执行，避免每请求都扫表。 */
export async function recordRate(env, bucket, key) {
  const now = Date.now();
  try {
    await env.DB.prepare(`INSERT INTO rate_events (bucket, key, at) VALUES (?, ?, ?)`)
      .bind(bucket, key, now)
      .run();
    // 用加密随机数决定要不要清理（只是概率，不参与任何安全判定，
    // 但免得静态扫描把 Math.random 当成密钥材料）。
    const dice = crypto.getRandomValues(new Uint8Array(1))[0];
    if (dice < 6) {
      await env.DB.prepare(`DELETE FROM rate_events WHERE at < ?`)
        .bind(now - 86400000)
        .run();
    }  } catch (e) {
    console.error("rate record failed:", e && e.message);
  }
}
