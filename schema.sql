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

-- ---------------------------------------------------------------------------
-- 访问分析明细（2026-12-12 新增）
--
-- metrics 继续做按天聚合，负责「历史曲线」；events 只负责最近 400 天的
-- 来源地 / 来源页 / UA / 真人机器人初判。代码会把两者合并，旧数据不用迁移。
-- 应用方式：wrangler d1 execute lyricalign-db --remote --file=schema.sql
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS events (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  at        INTEGER NOT NULL,                  -- unix ms
  day       TEXT    NOT NULL,                  -- UTC 日，2026-12-12
  kind      TEXT    NOT NULL,                  -- page | dl
  path      TEXT    NOT NULL,                  -- 规范页面路径 / 安装包文件名
  status    INTEGER,                           -- 200 / 206 / 304
  visitor   TEXT    NOT NULL,                  -- 加盐 SHA-256，不含明文 IP
  ip_hash   TEXT    NOT NULL,
  ua        TEXT,
  ref_host  TEXT,                              -- referrer 主机名，空 = 直接访问
  country   TEXT,                              -- ISO 两位；空 = 未知
  region    TEXT,
  city      TEXT,
  asn       TEXT,
  org       TEXT,
  verdict   TEXT    NOT NULL DEFAULT 'unknown',-- human | bot | unknown
  bot_name  TEXT,                              -- Google 爬虫 / curl / ...
  js        INTEGER NOT NULL DEFAULT 0         -- beacon 到达后置 1
);

CREATE INDEX IF NOT EXISTS idx_events_day     ON events(day, kind);
CREATE INDEX IF NOT EXISTS idx_events_path    ON events(path, day);
CREATE INDEX IF NOT EXISTS idx_events_visitor ON events(visitor, day);
CREATE INDEX IF NOT EXISTS idx_events_country ON events(country, day);
CREATE INDEX IF NOT EXISTS idx_events_ref     ON events(ref_host, day);
CREATE INDEX IF NOT EXISTS idx_events_at      ON events(at);

-- 下载去重：同一访客 / 同一天 / 同一个文件只记一次。
-- 下载器的 Range 请求会打出多个 206，没有这张表就会把下载量放大。
CREATE TABLE IF NOT EXISTS dl_seen (
  day     TEXT NOT NULL,
  visitor TEXT NOT NULL,
  file    TEXT NOT NULL,
  PRIMARY KEY (day, visitor, file)
);
