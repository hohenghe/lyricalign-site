-- LyricAlign 工单与统计
-- 应用方式：wrangler d1 execute lyricalign-db --remote --file=schema.sql

CREATE TABLE IF NOT EXISTS tickets (
  id          TEXT PRIMARY KEY,              -- LA-261206-K7M2
  created_at  INTEGER NOT NULL,              -- unix ms
  updated_at  INTEGER NOT NULL,
  kind        TEXT NOT NULL,                 -- bug | idea | license | other
  subject     TEXT NOT NULL,
  body        TEXT NOT NULL,
  contact     TEXT,                          -- 用户留的邮箱，可空
  app_version TEXT,
  platform    TEXT,
  context     TEXT,                          -- JSON 字符串（已脱敏）
  attachments TEXT,                          -- JSON 数组 [{name,size,key}]
  status      TEXT NOT NULL DEFAULT 'open',  -- open | replied | closed
  ip_hash     TEXT                           -- 只存 hash，不存 IP
);

CREATE INDEX IF NOT EXISTS idx_tickets_created ON tickets(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tickets_status  ON tickets(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tickets_ip      ON tickets(ip_hash, created_at DESC);

CREATE TABLE IF NOT EXISTS ticket_replies (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id  TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  author     TEXT NOT NULL,                  -- admin | user
  body       TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_replies_ticket ON ticket_replies(ticket_id, created_at);

-- 轻量统计：按天聚合，不做明细，避免表膨胀
CREATE TABLE IF NOT EXISTS metrics (
  day  TEXT NOT NULL,                        -- 2026-12-06
  kind TEXT NOT NULL,                        -- pv | dl | ticket
  key  TEXT NOT NULL,                        -- 路径 / 文件名 / '-'
  hits INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind, key)
);

-- 通用滑动窗口限流（登录失败、工单号查询枚举）。
-- 应用方式同上；没应用时限流代码会 fail-open，不影响正常功能。
CREATE TABLE IF NOT EXISTS rate_events (
  bucket TEXT    NOT NULL,                   -- login | lookup
  key    TEXT    NOT NULL,                   -- IP 的哈希
  at     INTEGER NOT NULL                    -- unix ms
);

CREATE INDEX IF NOT EXISTS idx_rate_events_key ON rate_events(bucket, key, at);
CREATE INDEX IF NOT EXISTS idx_rate_events_at  ON rate_events(at);
