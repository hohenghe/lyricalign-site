import { dayKey } from "./util.js";

/** 按天累加，一次 UPSERT，不写明细。失败不影响主流程。 */
export async function bump(env, kind, key = "-") {
  try {
    const d = dayKey();
    await env.DB.prepare(
      `INSERT INTO metrics (day, kind, key, hits) VALUES (?, ?, ?, 1)
       ON CONFLICT(day, kind, key) DO UPDATE SET hits = metrics.hits + 1`
    )
      .bind(d, kind, String(key).slice(0, 120))
      .run();
  } catch (e) {
    /* 统计是附赠，失败不影响主流程；但不能静默吞掉：
       Postgres 的 ON CONFLICT DO UPDATE 里未限定的 hits 会和 excluded 歧义
       （column reference "hits" is ambiguous），SQLite/D1 不报错，所以只有生产中招。 */
    console.error("metrics bump failed:", kind, e && e.message);
  }
}

export async function stats(env, days = 14) {
  const since = dayKey(Date.now() - (days - 1) * 86400000);
  const { results } = await env.DB.prepare(
    `SELECT day, kind, key, hits FROM metrics WHERE day >= ? ORDER BY day ASC`
  )
    .bind(since)
    .all();

  const byDay = {};
  const totals = { pv: 0, dl: 0, ticket: 0 };
  const topDl = {};
  const topPath = {};

  for (const r of results || []) {
    const d = (byDay[r.day] ||= { day: r.day, pv: 0, dl: 0, ticket: 0 });
    d[r.kind] = (d[r.kind] || 0) + r.hits;
    if (totals[r.kind] != null) totals[r.kind] += r.hits;
    if (r.kind === "dl") topDl[r.key] = (topDl[r.key] || 0) + r.hits;
    if (r.kind === "pv") topPath[r.key] = (topPath[r.key] || 0) + r.hits;
  }

  const sort = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 8);
  return {
    days: Object.values(byDay),
    totals,
    topDl: sort(topDl),
    topPath: sort(topPath),
  };
}
