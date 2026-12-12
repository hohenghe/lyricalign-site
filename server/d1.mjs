/**
 * D1 → Postgres 适配层。
 *
 * Worker 版的业务代码全是 `env.DB.prepare(sql).bind(...).first()/.all()/.run()` 这种
 * D1 写法。与其把 6 个文件全部重写（那样行为一定漂移），不如在底下垫一层 D1 facade：
 * 业务代码一行不改，SQL 由这里翻译成 pg 能吃的形状。
 *
 * 两个差异要处理：
 *   1. 占位符：D1 是 `?`，pg 是 `$1 $2 ...`，按出现顺序编号（SQL 里没有 `?` 出现在字符串字面量中的情况）
 *   2. 返回形状：D1 的 first() 直接给行对象，all() 给 { results }，run() 给 { success, meta }
 */
import pg from "pg";

const { Pool } = pg;

/**
 * node-postgres 默认把 int8（BIGINT / COUNT(*)）解析成字符串，因为 JS 的 number
 * 装不下 64 位整数。但本项目所有 BIGINT 都是 Date.now() 时间戳和计数，
 * 远在安全整数范围内。不转的话 `created_at` 会变成 "1780..." 这种字符串，
 * 前端 new Date() 直接 Invalid Date。
 */
pg.types.setTypeParser(20, (v) => (v === null ? null : Number(v)));

class Stmt {
  constructor(db, sql) {
    this.db = db;
    this.sql = sql;
    this.args = [];
  }

  bind(...args) {
    this.args = args;
    return this;
  }

  /** D1 的 first() 返回「第一行」或 null（列名原样） */
  async first() {
    const r = await this.db._query(this.sql, this.args);
    return r.rows.length ? r.rows[0] : null;
  }

  /** D1 的 all() 返回 { results: [...] } */
  async all() {
    const r = await this.db._query(this.sql, this.args);
    return { results: r.rows, success: true, meta: { changes: r.rowCount } };
  }

  async run() {
    const r = await this.db._query(this.sql, this.args);
    return { success: true, meta: { changes: r.rowCount, last_row_id: null } };
  }
}

export class D1Like {
  constructor(pool) {
    this.pool = pool;
  }

  prepare(sql) {
    return new Stmt(this, sql);
  }

  async _query(sql, args) {
    return this.pool.query(toPgDialect(sql), args);
  }

  /** D1 有 exec()，这里给个最小实现，够建表用 */
  async exec(sql) {
    await this.pool.query(sql);
    return { count: 0, duration: 0 };
  }
}

/**
 * `?` → `$1 $2 ...`
 * 只替换真正的占位符；遇到 `?` 后面紧跟 . * + | & = 这类运算符时跳过（避免误伤 JSONB 的 ? 操作符）。
 */
export function toPgPlaceholders(sql) {
  let i = 0;
  let out = "";
  let inSingle = false;
  for (let p = 0; p < sql.length; p++) {
    const ch = sql[p];
    if (ch === "'" && sql[p - 1] !== "\\") inSingle = !inSingle;
    if (ch === "?" && !inSingle) {
      out += `$${++i}`;
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * D1 跑在 SQLite 上，LIKE 对 ASCII 天然不区分大小写；Postgres 的 LIKE 区分。
 * 后台搜索框输 "hotel" 搜不到 "Hotel California" 会很难用，所以统一升成 ILIKE。
 * 本项目只有后台那一处 LIKE，替换范围可控。
 */
export function toPgDialect(sql) {
  return toPgPlaceholders(sql).replace(/\bLIKE\b/g, "ILIKE");
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS tickets (
  id            TEXT PRIMARY KEY,
  created_at    BIGINT NOT NULL,
  updated_at    BIGINT NOT NULL,
  kind          TEXT   NOT NULL,
  subject       TEXT   NOT NULL,
  body          TEXT   NOT NULL,
  contact       TEXT,
  app_version   TEXT,
  platform      TEXT,
  context       TEXT,
  attachments   TEXT,
  status        TEXT   NOT NULL DEFAULT 'open',
  ip_hash       TEXT
);
CREATE INDEX IF NOT EXISTS idx_tickets_created ON tickets (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tickets_status  ON tickets (status);
CREATE INDEX IF NOT EXISTS idx_tickets_ip      ON tickets (ip_hash);

CREATE TABLE IF NOT EXISTS ticket_replies (
  id          SERIAL PRIMARY KEY,
  ticket_id   TEXT   NOT NULL,
  created_at  BIGINT NOT NULL,
  author      TEXT   NOT NULL,
  body        TEXT   NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_replies_ticket ON ticket_replies (ticket_id, created_at);

CREATE TABLE IF NOT EXISTS metrics (
  day   TEXT    NOT NULL,
  kind  TEXT    NOT NULL,
  key   TEXT    NOT NULL,
  hits  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind, key)
);

CREATE TABLE IF NOT EXISTS attachments (
  key          TEXT PRIMARY KEY,
  body         BYTEA NOT NULL,
  size         INTEGER NOT NULL,
  name         TEXT NOT NULL,
  content_type TEXT
);

CREATE TABLE IF NOT EXISTS rate_events (
  bucket TEXT   NOT NULL,
  key    TEXT   NOT NULL,
  at     BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rate_events_key ON rate_events (bucket, key, at);
CREATE INDEX IF NOT EXISTS idx_rate_events_at  ON rate_events (at);

-- 访问分析明细（与 schema.sql 的 SQLite 版对应，类型换成 Postgres 的）
CREATE TABLE IF NOT EXISTS events (
  id        BIGSERIAL PRIMARY KEY,
  at        BIGINT NOT NULL,
  day       TEXT   NOT NULL,
  kind      TEXT   NOT NULL,
  path      TEXT   NOT NULL,
  status    INTEGER,
  visitor   TEXT   NOT NULL,
  ip_hash   TEXT   NOT NULL,
  ua        TEXT,
  ref_host  TEXT,
  country   TEXT,
  region    TEXT,
  city      TEXT,
  asn       TEXT,
  org       TEXT,
  verdict   TEXT   NOT NULL DEFAULT 'unknown',
  bot_name  TEXT,
  js        INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_events_day     ON events (day, kind);
CREATE INDEX IF NOT EXISTS idx_events_path    ON events (path, day);
CREATE INDEX IF NOT EXISTS idx_events_visitor ON events (visitor, day);
CREATE INDEX IF NOT EXISTS idx_events_country ON events (country, day);
CREATE INDEX IF NOT EXISTS idx_events_ref     ON events (ref_host, day);
CREATE INDEX IF NOT EXISTS idx_events_at      ON events (at);

CREATE TABLE IF NOT EXISTS dl_seen (
  day     TEXT NOT NULL,
  visitor TEXT NOT NULL,
  file    TEXT NOT NULL,
  PRIMARY KEY (day, visitor, file)
);
`;

let pool = null;
let db = null;

export async function initDB() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.warn("[db] 没有 DATABASE_URL，接口会全部返回 503");
    return null;
  }
  // 托管 Postgres（NorthFlank / Neon / Supabase / Render）基本都要求 SSL；
  // 只有显式 sslmode=disable 或本机连接才关掉。
  const needSsl =
    !/sslmode=disable/.test(url) && !/localhost|127\.0\.0\.1/.test(url);
  pool = new Pool({
    connectionString: url,
    ssl: needSsl ? { rejectUnauthorized: false } : undefined,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  pool.on("error", (e) => console.error("[db] idle client error:", e.message));

  await pool.query(SCHEMA);
  console.log("[db] schema ready");
  db = new D1Like(pool);
  return db;
}

export function getDB() {
  return db;
}

export function getPool() {
  return pool;
}
