/**
 * 访问分析。
 *
 * 设计取舍：
 *   1. 曲线继续读 metrics（按天聚合、历史数据本来就在里面），明细写 events。
 *      这样新代码上线前后能拼成一条连续曲线，不用猜旧数据。
 *   2. 页面浏览由服务端在返回 HTML 时记录，不依赖 JS beacon。
 *      爬虫不执行 JS，也能被看见——这正是「真人还是机器人」要统计的对象。
 *   3. 只记已知页面（canonicalPage 白名单），避免匿名请求用随机路径把表撑爆。
 *   4. 不存明文 IP：visitor / ip_hash 都是加盐 SHA-256 截断。
 *   5. events 只保留 400 天；metrics 是永久按天计数，不受影响。
 */
import { dayKey, sha256Hex, clientIp } from "./util.js";
import { bump } from "./metrics.js";

/* ------------------------------ 页面白名单 ------------------------------ */

// 旧 beacon 记的是 /index.html、/feedback.html 这种原始路径，新记录统一成
// 无扩展名的规范路径。查询时两边都过一遍这里，历史和新数据才能合并。
const PAGE_CANON = new Map([
  ["/", "/"],
  ["/index.html", "/"],
  ["/download.html", "/download.html"],
  ["/docs.html", "/docs.html"],
  ["/changelog.html", "/changelog.html"],
  ["/feedback", "/feedback"],
  ["/feedback.html", "/feedback"],
  ["/ticket", "/ticket"],
  ["/ticket.html", "/ticket"],
  ["/other", "/other"],
]);

/** 公开页面 → 规范路径；后台、404、静态资源返回 null，不计数。 */
export function canonicalPage(path) {
  return PAGE_CANON.get(String(path || "")) || null;
}

/* ------------------------------ 机器人判断 ------------------------------ */

// 顺序有意义：先具体爬虫，再通用；Googlebot 不能被后面的 /bot/ 抢先。
const BOT_UA = [
  [/Googlebot|Google-InspectionTool|Google-Read-Aloud|FeedFetcher-Google|Mediapartners-Google|AdsBot-Google|APIs-Google|Storebot-Google/i, "Google 爬虫"],
  [/Bingbot|BingPreview|bingpreview|msnbot/i, "Bing 爬虫"],
  [/Baiduspider/i, "百度爬虫"],
  [/YandexBot|YandexImages|YandexMetrika/i, "Yandex 爬虫"],
  [/DuckDuckBot/i, "DuckDuckGo 爬虫"],
  [/Applebot/i, "Apple 爬虫"],
  [/AhrefsBot/i, "AhrefsBot"],
  [/SemrushBot/i, "SemrushBot"],
  [/MJ12bot/i, "MJ12bot"],
  [/DotBot/i, "DotBot"],
  [/PetalBot/i, "PetalBot"],
  [/Bytespider/i, "Bytespider"],
  [/Amazonbot/i, "Amazonbot"],
  [/GPTBot|ChatGPT-User|OAI-SearchBot/i, "OpenAI 爬虫"],
  [/ClaudeBot|Claude-Web|anthropic-ai/i, "Anthropic 爬虫"],
  [/CCBot/i, "Common Crawl"],
  [/PerplexityBot/i, "PerplexityBot"],
  [/meta-externalagent|facebookexternalhit|facebookcatalog/i, "Meta 爬虫"],
  [/Twitterbot/i, "Twitterbot"],
  [/LinkedInBot/i, "LinkedInBot"],
  [/Pinterestbot/i, "Pinterestbot"],
  [/redditbot/i, "RedditBot"],
  [/TelegramBot/i, "TelegramBot"],
  [/Discordbot/i, "Discordbot"],
  [/Slackbot|Slack-ImgProxy/i, "Slackbot"],
  [/WhatsApp/i, "WhatsApp 预览"],
  [/Sogou web spider|Sogou inst spider/i, "搜狗爬虫"],
  [/360Spider/i, "360 爬虫"],
  [/YisouSpider/i, "神马爬虫"],
  [/Yeti/i, "Naver 爬虫"],
  [/SeznamBot/i, "SeznamBot"],
  [/Qwantify/i, "Qwantify"],
  [/BLEXBot|MegaIndex|SerpstatBot|DataForSeoBot|SiteAuditBot|Screaming Frog/i, "SEO 爬虫"],
  [/UptimeRobot|Pingdom|StatusCake|Better Uptime|BetterStack|Site24x7|Datadog\/Synthetics|NewRelicPinger|Zabbix|Monitis|Freshping|Uptime-Kuma/i, "可用性监控"],
  [/Nmap|Nikto|sqlmap|masscan|zgrab|Censys|Shodan|Acunetix|Nuclei|WPScan|DirBuster|Gobuster|ffuf/i, "安全扫描器"],
  [/HeadlessChrome|PhantomJS|Selenium|Puppeteer|Playwright/i, "无头浏览器"],
  [/curl\//i, "curl"],
  [/Wget\//i, "wget"],
  [/python-requests|python-urllib|aiohttp|httpx\//i, "Python 脚本"],
  [/Go-http-client/i, "Go 客户端"],
  [/Java\/|okhttp|Apache-HttpClient/i, "Java 客户端"],
  [/axios\/|node-fetch|undici|got \(|superagent/i, "Node 脚本"],
  [/libwww-perl|LWP::Simple|Faraday|RestClient/i, "脚本客户端"],
  [/PostmanRuntime|Insomnia/i, "API 工具"],
  [/PowerShell|WinHttp|Microsoft BITS|Microsoft-CryptoAPI/i, "Windows 脚本"],
  [/ELB-HealthChecker|kube-probe|GoogleHC|Amazon-Route53-Health-Check/i, "健康检查"],
  [/(bot|crawler|spider|scraper|fetcher)\b/i, "其他爬虫"],
];

/**
 * 初判：known bot UA → bot；带 Sec-Fetch 导航头的浏览器 → human；
 * 看着像浏览器但证据不足 → unknown（宁可标未判定，也不把真人误杀）。
 */
export function classifyClient(request, ua) {
  const h = request.headers;
  if (!String(ua || "").trim()) return { verdict: "bot", botName: "空 UA" };

  for (const [re, label] of BOT_UA) {
    if (re.test(ua)) return { verdict: "bot", botName: label };
  }

  const browserish =
    /Mozilla\/5\.0/i.test(ua) &&
    /(Chrome|CriOS|Firefox|FxiOS|Safari|Edg|OPR|SamsungBrowser)\//i.test(ua);
  if (!browserish) return { verdict: "bot", botName: "无法识别的客户端" };

  const sec = (h.get("sec-fetch-mode") || "").toLowerCase();
  const dest = (h.get("sec-fetch-dest") || "").toLowerCase();
  const accept = (h.get("accept") || "").toLowerCase();
  const lang = h.get("accept-language") || "";

  if (sec === "navigate" || dest === "document") return { verdict: "human", botName: "" };
  // 老浏览器不发 Sec-Fetch，但通常会带 Accept-Language；两个一起要求，
  // 免得 curl -A "Mozilla/5.0 ... Chrome" 就被当成真人。
  if (accept.includes("text/html") && lang) return { verdict: "human", botName: "" };
  return { verdict: "unknown", botName: "" };
}

/* ------------------------------ 请求元信息 ------------------------------ */

function clean(v, max) {
  return String(v || "")
    .replace(/[\u0000-\u001f]/g, " ")
    .trim()
    .slice(0, max);
}

function normCountry(v) {
  const s = String(v || "").trim().toUpperCase();
  if (!s || s === "XX") return "";
  return s.slice(0, 8);
}

/**
 * Cloudflare Worker 用 request.cf（国家/城市/ASN 全）；
 * NorthFlank 的 Node 入口没有 cf 对象，只能读 Cloudflare 透传的
 * CF-IPCountry / CF-IPCity / CF-IPRegion 头。两者都没有就留空，
 * 前端显示「未知」，不猜。
 */
function geoOf(request) {
  const cf = request.cf;
  if (cf && typeof cf === "object") {
    return {
      country: normCountry(cf.country),
      region: clean(cf.region, 80),
      city: clean(cf.city, 80),
      asn: clean(cf.asn, 20),
      org: clean(cf.asOrganization, 120),
    };
  }
  const h = request.headers;
  return {
    country: normCountry(h.get("cf-ipcountry")),
    region: clean(h.get("cf-ipregion"), 80),
    city: clean(h.get("cf-ipcity"), 80),
    asn: clean(h.get("cf-asn"), 20),
    org: clean(h.get("cf-asorganization"), 120),
  };
}

function refHostOf(request) {
  const raw = request.headers.get("referer") || "";
  if (!raw) return "";
  try {
    return new URL(raw).hostname.toLowerCase().replace(/^www\./, "").slice(0, 120);
  } catch {
    return "";
  }
}

function saltOf(env) {
  return env.ANALYTICS_SALT || env.ADMIN_SESSION_SECRET || env.ADMIN_PASSWORD || "lyricalign-analytics-v1";
}

function uaOf(request) {
  return clean(request.headers.get("user-agent"), 300);
}

/**
 * 统计专用 IP。
 *
 * 限流仍用 clientIp()（Node 上只信最后一个 XFF，防伪造）；但 Cloudflare
 * 代理过来的请求会同时带 CF-Connecting-IP 和 CF-IPCountry，这两个头由边缘
 * 覆盖，拿它做访客去重和来源地才不会被 NorthFlank 的 ingress 地址合并成一个人。
 * 直连请求没有 CF-IPCountry，就退回 clientIp()。
 */
function analyticsIp(request, env) {
  const cfIp = (request.headers.get("cf-connecting-ip") || "").trim();
  if (cfIp && request.headers.get("cf-ipcountry")) return cfIp;
  return clientIp(request, env);
}

/** 稳定的访客假名：换 UA 或换 IP 就是另一个人；不含明文。 */
async function visitorOf(env, request) {
  const ip = analyticsIp(request, env);
  const ua = uaOf(request);
  const full = await sha256Hex(`la:analytics:${saltOf(env)}:${ip}:${ua}`);
  return full.slice(0, 24);
}

async function ipHashOf(env, request) {
  const full = await sha256Hex(`la:ip:${saltOf(env)}:${analyticsIp(request, env)}`);
  return full.slice(0, 16);
}

/* ------------------------------ 写入 ------------------------------ */

let lastCleanup = 0;

/** 1% 概率、且至少隔 6 小时，清一次 400 天前的明细；失败不影响主流程。 */
function maybeCleanup(env) {
  const now = Date.now();
  if (now - lastCleanup < 6 * 60 * 60 * 1000) return;
  const dice = crypto.getRandomValues(new Uint8Array(1))[0];
  if (dice > 2) return;
  lastCleanup = now;
  const cutoff = now - 400 * 86400000;
  (async () => {
    try {
      await env.DB.prepare("DELETE FROM events WHERE at < ?").bind(cutoff).run();
      await env.DB.prepare("DELETE FROM dl_seen WHERE day < ?").bind(dayKey(cutoff)).run();
    } catch (e) {
      console.error("analytics cleanup failed:", e && e.message);
    }
  })();
}

/** 记一次页面浏览：明细 + 旧仪表盘用的按天 pv。 */
export async function recordPageView(env, request, page, status) {
  if (!env.DB) return;
  try {
    const day = dayKey();
    const ua = uaOf(request);
    const visitor = await visitorOf(env, request);
    const ipHash = await ipHashOf(env, request);
    const { verdict, botName } = classifyClient(request, ua);
    const geo = geoOf(request);

    await Promise.all([
      env.DB.prepare(
        `INSERT INTO events
           (at, day, kind, path, status, visitor, ip_hash, ua, ref_host, country, region, city, asn, org, verdict, bot_name, js)
         VALUES (?, ?, 'page', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
      )
        .bind(
          Date.now(), day, page, status, visitor, ipHash, ua, refHostOf(request),
          geo.country, geo.region, geo.city, geo.asn, geo.org, verdict, botName
        )
        .run(),
      bump(env, "pv", page),
    ]);
    maybeCleanup(env);
  } catch (e) {
    console.error("analytics page failed:", e && e.message);
  }
}

/**
 * 记一次下载。同一个访客、同一天、同一个文件只算一次，
 * 否则下载器分段请求（206）会把下载量放大好几倍。
 *
 * dl_seen 插入失败（比如迁移还没跑）时仍然继续记 metrics.dl，
 * 不能因为明细表缺了就退化成「下载完全不计数」。
 */
export async function recordDownload(env, request, file, status) {
  if (!env.DB) return;
  const day = dayKey();
  const ua = uaOf(request);
  const visitor = await visitorOf(env, request);

  let changed = true;
  try {
    const ins = await env.DB.prepare(
      `INSERT INTO dl_seen (day, visitor, file) VALUES (?, ?, ?)
       ON CONFLICT(day, visitor, file) DO NOTHING`
    )
      .bind(day, visitor, file)
      .run();
    changed = Number(ins?.meta?.changes ?? ins?.changes ?? 0) > 0;
  } catch (e) {
    console.error("analytics dl_seen failed:", e && e.message);
  }
  if (!changed) return;

  try {
    const ipHash = await ipHashOf(env, request);
    const { verdict, botName } = classifyClient(request, ua);
    const geo = geoOf(request);
    await env.DB.prepare(
      `INSERT INTO events
         (at, day, kind, path, status, visitor, ip_hash, ua, ref_host, country, region, city, asn, org, verdict, bot_name, js)
       VALUES (?, ?, 'dl', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
    )
      .bind(
        Date.now(), day, file, status, visitor, ipHash, ua, refHostOf(request),
        geo.country, geo.region, geo.city, geo.asn, geo.org, verdict, botName
      )
      .run();
  } catch (e) {
    console.error("analytics download event failed:", e && e.message);
  }

  await bump(env, "dl", file);
  maybeCleanup(env);
}

/**
 * JS beacon 到达：只把最近一次同访客同页面的记录升级为真人，不再加 pv。
 * 页面浏览由服务端记，beacon 只是「这个客户端确实执行了 JS」的证据。
 */
export async function recordBeacon(env, request, page) {
  if (!env.DB) return;
  try {
    const day = dayKey();
    const visitor = await visitorOf(env, request);
    await env.DB.prepare(
      `UPDATE events SET js = 1, verdict = 'human'
       WHERE id = (
         SELECT id FROM events
          WHERE day = ? AND visitor = ? AND path = ? AND kind = 'page'
            AND verdict <> 'bot'
          ORDER BY at DESC LIMIT 1
       )`
    )
      .bind(day, visitor, page)
      .run();
  } catch (e) {
    console.error("analytics beacon failed:", e && e.message);
  }
}

/* ------------------------------ 查询 ------------------------------ */

function num(v) {
  return Number(v || 0);
}

function dayList(days) {
  const out = [];
  const now = Date.now();
  for (let i = days - 1; i >= 0; i--) out.push(dayKey(now - i * 86400000));
  return out;
}

async function all(env, sql, args = [], state) {
  try {
    const { results } = await env.DB.prepare(sql).bind(...args).all();
    return results || [];
  } catch (e) {
    console.error("analytics query failed:", e && e.message);
    if (state) state.eventsReady = false;
    return [];
  }
}

async function first(env, sql, args = [], state) {
  try {
    return await env.DB.prepare(sql).bind(...args).first();
  } catch (e) {
    console.error("analytics query failed:", e && e.message);
    if (state) state.eventsReady = false;
    return null;
  }
}

const SUM_HUMAN = "SUM(CASE WHEN verdict = 'human' THEN 1 ELSE 0 END) AS human";
const SUM_BOT = "SUM(CASE WHEN verdict = 'bot' THEN 1 ELSE 0 END) AS bot";

/** 合并旧 metrics 的 pv 与 events 的真人/机器人明细。 */
function mergePageRows(metricRows, eventRows) {
  const pv = new Map();
  for (const r of metricRows) {
    const p = canonicalPage(r.key);
    if (!p) continue;
    pv.set(p, (pv.get(p) || 0) + num(r.pv));
  }
  const ev = new Map();
  for (const r of eventRows) {
    const p = canonicalPage(r.path) || r.path;
    ev.set(p, r);
  }
  const keys = new Set([...pv.keys(), ...ev.keys()]);
  return [...keys].map((p) => {
    const e = ev.get(p);
    const total = num(pv.get(p) ?? e?.hits);
    const human = num(e?.human);
    const bot = num(e?.bot);
    return {
      path: p,
      pv: total,
      uniq: num(e?.uniq),
      human,
      bot,
      unknown: Math.max(0, total - human - bot),
      lastDay: e?.last_day || null,
    };
  }).sort((a, b) => b.pv - a.pv);
}

/** 概览：日曲线 + 总量 + 热门页面/来源/下载。 */
export async function overview(env, days) {
  const list = dayList(days);
  const since = list[0];
  const state = { eventsReady: true };

  const [metricRows, eventDays, eventTotals, eventPages, metricPages, refRows, dlMetric, dlEvent, firstEvent, firstMetric] =
    await Promise.all([
      all(env, `SELECT day, kind, SUM(hits) AS n FROM metrics
                 WHERE day >= ? AND kind IN ('pv', 'dl', 'ticket')
                 GROUP BY day, kind`, [since]),
      all(env, `SELECT day, COUNT(*) AS hits, COUNT(DISTINCT visitor) AS uniq, ${SUM_HUMAN}, ${SUM_BOT}
                 FROM events WHERE kind = 'page' AND day >= ? GROUP BY day`, [since], state),
      first(env, `SELECT COUNT(*) AS hits, COUNT(DISTINCT visitor) AS uniq, ${SUM_HUMAN}, ${SUM_BOT}
                  FROM events WHERE kind = 'page' AND day >= ?`, [since], state),
      all(env, `SELECT path, COUNT(*) AS hits, COUNT(DISTINCT visitor) AS uniq, ${SUM_HUMAN}, ${SUM_BOT},
                       MAX(day) AS last_day
                 FROM events WHERE kind = 'page' AND day >= ? GROUP BY path`, [since], state),
      all(env, `SELECT key, SUM(hits) AS pv FROM metrics
                 WHERE kind = 'pv' AND day >= ? GROUP BY key`, [since]),
      all(env, `SELECT ref_host, COUNT(*) AS hits, ${SUM_HUMAN}, ${SUM_BOT}
                 FROM events WHERE kind = 'page' AND day >= ?
                 GROUP BY ref_host ORDER BY hits DESC LIMIT 12`, [since], state),
      all(env, `SELECT key, SUM(hits) AS hits FROM metrics
                 WHERE kind = 'dl' AND day >= ?
                 GROUP BY key ORDER BY hits DESC LIMIT 12`, [since]),
      all(env, `SELECT path AS file, COUNT(DISTINCT visitor) AS uniq
                 FROM events WHERE kind = 'dl' AND day >= ? GROUP BY path`, [since], state),
      first(env, `SELECT MIN(day) AS d FROM events WHERE kind = 'page'`, [], state),
      first(env, `SELECT MIN(day) AS d FROM metrics`, []),
    ]);

  const byDay = new Map(list.map((d) => [d, { day: d, pv: 0, dl: 0, ticket: 0, human: 0, bot: 0, uniq: 0, unknown: 0 }]));
  for (const r of metricRows) {
    const row = byDay.get(r.day);
    if (row) row[r.kind] = num(r.n);
  }
  for (const r of eventDays) {
    const row = byDay.get(r.day);
    if (!row) continue;
    row.human = num(r.human);
    row.bot = num(r.bot);
    row.uniq = num(r.uniq);
  }
  for (const row of byDay.values()) row.unknown = Math.max(0, row.pv - row.human - row.bot);
  const series = [...byDay.values()];

  const totals = series.reduce(
    (a, r) => {
      a.pv += r.pv; a.dl += r.dl; a.ticket += r.ticket;
      a.human += r.human; a.bot += r.bot; a.unknown += r.unknown;
      return a;
    },
    { pv: 0, dl: 0, ticket: 0, human: 0, bot: 0, unknown: 0 }
  );
  totals.uniq = num(eventTotals?.uniq);

  const dlMap = new Map();
  for (const r of dlMetric) dlMap.set(r.key, { file: r.key, hits: num(r.hits), uniq: 0 });
  for (const r of dlEvent) {
    const row = dlMap.get(r.file);
    if (row) row.uniq = num(r.uniq);
    else dlMap.set(r.file, { file: r.file, hits: 0, uniq: num(r.uniq) });
  }

  return {
    series,
    totals,
    topPages: mergePageRows(metricPages, eventPages).slice(0, 12),
    topRefs: refRows.map((r) => ({
      host: r.ref_host || "",
      hits: num(r.hits),
      human: num(r.human),
      bot: num(r.bot),
      channel: channelOf(r.ref_host),
    })),
    topDl: [...dlMap.values()].sort((a, b) => b.hits - a.hits).slice(0, 12),
    coverage: {
      firstEventDay: firstEvent?.d || null,
      firstMetricDay: firstMetric?.d || null,
      eventsReady: state.eventsReady,
    },
  };
}

/** 页面点击：每个页面的总访问、独立访客、真人/机器人拆分。 */
export async function pagesReport(env, days) {
  const since = dayList(days)[0];
  const state = { eventsReady: true };

  const [metricPv, eventPages, metricDl, eventDl, eventTotal] = await Promise.all([
    all(env, `SELECT key, SUM(hits) AS pv FROM metrics
               WHERE kind = 'pv' AND day >= ? GROUP BY key`, [since]),
    all(env, `SELECT path, COUNT(*) AS hits, COUNT(DISTINCT visitor) AS uniq, ${SUM_HUMAN}, ${SUM_BOT},
                     MAX(day) AS last_day
               FROM events WHERE kind = 'page' AND day >= ? GROUP BY path`, [since], state),
    all(env, `SELECT key, SUM(hits) AS hits FROM metrics
               WHERE kind = 'dl' AND day >= ? GROUP BY key ORDER BY hits DESC LIMIT 100`, [since]),
    all(env, `SELECT path AS file, COUNT(DISTINCT visitor) AS uniq
               FROM events WHERE kind = 'dl' AND day >= ? GROUP BY path`, [since], state),
    first(env, `SELECT COUNT(DISTINCT visitor) AS uniq FROM events
                 WHERE kind = 'page' AND day >= ?`, [since], state),
  ]);

  const pages = mergePageRows(metricPv, eventPages);
  // 与表格保持一致：只算 canonicalPage 认得的公开页面，不把旧版可能记过的
  // /admin、/404.html 之类的键算进「页面访问」。
  const totalPv = pages.reduce((s, r) => s + r.pv, 0);

  const dlMap = new Map();
  for (const r of metricDl) dlMap.set(r.key, { file: r.key, hits: num(r.hits), uniq: 0 });
  for (const r of eventDl) {
    const row = dlMap.get(r.file);
    if (row) row.uniq = num(r.uniq);
    else dlMap.set(r.file, { file: r.file, hits: 0, uniq: num(r.uniq) });
  }
  const downloads = [...dlMap.values()].sort((a, b) => b.hits - a.hits);

  const totalHuman = eventPages.reduce((s, r) => s + num(r.human), 0);
  const totalBot = eventPages.reduce((s, r) => s + num(r.bot), 0);

  return {
    totals: {
      pv: totalPv,
      uniq: num(eventTotal?.uniq),
      human: totalHuman,
      bot: totalBot,
      unknown: Math.max(0, totalPv - totalHuman - totalBot),
    },
    pages,
    downloads,
    coverage: { eventsReady: state.eventsReady },
  };
}

/** 来源：国家/城市、referrer 渠道、机器人明细、最近访问。 */
export async function sourcesReport(env, days) {
  const since = dayList(days)[0];
  const state = { eventsReady: true };

  const [totals, countries, cities, refs, bots, recent] = await Promise.all([
    first(env, `SELECT COUNT(*) AS hits, COUNT(DISTINCT visitor) AS uniq, ${SUM_HUMAN}, ${SUM_BOT}
                FROM events WHERE kind = 'page' AND day >= ?`, [since], state),
    all(env, `SELECT country, COUNT(*) AS hits, COUNT(DISTINCT visitor) AS uniq, ${SUM_HUMAN}, ${SUM_BOT}
               FROM events WHERE kind = 'page' AND day >= ?
               GROUP BY country ORDER BY hits DESC LIMIT 60`, [since], state),
    all(env, `SELECT country, city, COUNT(*) AS hits
               FROM events WHERE kind = 'page' AND day >= ? AND city <> ''
               GROUP BY country, city ORDER BY hits DESC LIMIT 40`, [since], state),
    all(env, `SELECT ref_host, COUNT(*) AS hits, ${SUM_HUMAN}, ${SUM_BOT}
               FROM events WHERE kind = 'page' AND day >= ?
               GROUP BY ref_host ORDER BY hits DESC LIMIT 60`, [since], state),
    all(env, `SELECT bot_name AS name, COUNT(*) AS hits, COUNT(DISTINCT visitor) AS uniq, MAX(day) AS last_day
               FROM events WHERE kind = 'page' AND verdict = 'bot' AND day >= ?
               GROUP BY bot_name ORDER BY hits DESC LIMIT 30`, [since], state),
    all(env, `SELECT at, kind, path, country, city, verdict, bot_name, ua, ref_host, js
               FROM events ORDER BY at DESC LIMIT ?`, [80], state),
  ]);

  const hits = num(totals?.hits);
  const human = num(totals?.human);
  const bot = num(totals?.bot);

  return {
    totals: {
      hits,
      uniq: num(totals?.uniq),
      human,
      bot,
      unknown: Math.max(0, hits - human - bot),
    },
    countries: countries.map((r) => ({
      cc: r.country || "",
      hits: num(r.hits),
      uniq: num(r.uniq),
      human: num(r.human),
      bot: num(r.bot),
      unknown: Math.max(0, num(r.hits) - num(r.human) - num(r.bot)),
    })),
    cities: cities.map((r) => ({ cc: r.country || "", city: r.city || "", hits: num(r.hits) })),
    refs: refs.map((r) => ({
      host: r.ref_host || "",
      hits: num(r.hits),
      human: num(r.human),
      bot: num(r.bot),
      channel: channelOf(r.ref_host),
    })),
    bots: bots.map((r) => ({
      name: r.name || "其他",
      hits: num(r.hits),
      uniq: num(r.uniq),
      lastDay: r.last_day || null,
    })),
    recent: recent.map((r) => ({
      at: num(r.at),
      kind: r.kind,
      path: r.path,
      country: r.country || "",
      city: r.city || "",
      verdict: r.verdict || "unknown",
      botName: r.bot_name || "",
      ua: r.ua || "",
      refHost: r.ref_host || "",
      js: num(r.js),
    })),
    coverage: { eventsReady: state.eventsReady },
  };
}

/* ------------------------------ 来源分类 ------------------------------ */

const SEARCH_HOSTS = [
  "google.com", "google.com.hk", "google.co.jp", "google.co.uk", "bing.com", "baidu.com",
  "yandex.ru", "yandex.com", "duckduckgo.com", "sogou.com", "so.com", "ecosia.org",
  "search.brave.com", "naver.com", "yahoo.com", "startpage.com",
];

const SOCIAL_HOSTS = [
  "weibo.com", "zhihu.com", "douyin.com", "tiktok.com", "x.com", "twitter.com",
  "facebook.com", "instagram.com", "reddit.com", "youtube.com", "bilibili.com",
  "t.me", "telegram.org", "discord.com", "discord.gg", "linkedin.com",
  "pinterest.com", "tumblr.com", "vk.com", "wechat.com",
];

const DEV_HOSTS = [
  "github.com", "gitlab.com", "stackoverflow.com", "v2ex.com", "juejin.cn",
  "csdn.net", "segmentfault.com", "npmjs.com", "pypi.org", "huggingface.co",
  "news.ycombinator.com",
];

function hostMatch(host, list) {
  return list.some((d) => host === d || host.endsWith("." + d));
}

/** direct | internal | search | social | dev | other */
export function channelOf(host) {
  const h = String(host || "").toLowerCase().replace(/^www\./, "");
  if (!h) return "direct";
  if (
    h === "lyricsstudio.live" ||
    h.endsWith(".lyricsstudio.live") ||
    h === "lyrics.cc.cd" ||
    h.endsWith(".lyricalign.com") ||
    h === "lyricalign.com" ||
    h.endsWith(".workers.dev") ||
    h === "localhost" ||
    h.startsWith("127.")
  ) return "internal";
  if (hostMatch(h, SEARCH_HOSTS)) return "search";
  if (hostMatch(h, SOCIAL_HOSTS)) return "social";
  if (hostMatch(h, DEV_HOSTS)) return "dev";
  return "other";
}
