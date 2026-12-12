/* LyricAlign 后台公共层：鉴权、API、格式化、图表。无依赖。 */
(function () {
  "use strict";

  var LA = {};
  window.LA = LA;

  var DAYS_KEY = "la-admin-days";
  var saved = 0;
  try { saved = Number(localStorage.getItem(DAYS_KEY)) || 0; } catch (e) { /* 隐私模式 */ }
  LA.days = [7, 30, 90, 365].indexOf(saved) >= 0 ? saved : 30;

  /* ------------------------------ 基础 ------------------------------ */

  LA.$ = function (id) { return document.getElementById(id); };

  LA.esc = function (s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };

  LA.num = function (n) {
    return Number(n || 0).toLocaleString("zh-CN");
  };

  LA.pct = function (a, b) {
    a = Number(a || 0);
    b = Number(b || 0);
    if (!b) return "0%";
    var v = (a * 100) / b;
    return (v >= 10 ? Math.round(v) : Math.round(v * 10) / 10) + "%";
  };

  LA.fmtDay = function (day) {
    if (!day) return "—";
    return String(day).slice(5).replace("-", "/");
  };

  LA.fmtTime = function (ms) {
    if (!ms) return "—";
    var d = new Date(Number(ms));
    var p = function (n) { return String(n).padStart(2, "0"); };
    return p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  };

  LA.api = function (path, opts) {
    var noAuthRedirect = opts && opts.noAuthRedirect;
    return fetch(path, Object.assign({ credentials: "same-origin" }, opts || {}))
      .then(function (r) {
        return r.json().catch(function () {
          return { ok: false, message: "HTTP " + r.status };
        }).then(function (j) {
          if (r.status === 401 && !noAuthRedirect) {
            if (LA.showLogin) LA.showLogin();
            var e = new Error("需要登录");
            e.auth = true;
            throw e;
          }
          if (!j.ok) throw new Error(j.message || ("HTTP " + r.status));
          return j;
        });
      });
  };

  /* ------------------------------ 文案映射 ------------------------------ */

  var PATHS = {
    "/": "首页",
    "/download.html": "下载页",
    "/docs.html": "文档",
    "/changelog.html": "更新日志",
    "/feedback": "反馈",
    "/ticket": "工单查询",
    "/other": "其他",
  };

  LA.pathLabel = function (p) {
    return PATHS[p] || p || "—";
  };

  LA.pathSub = function (p) {
    if (!PATHS[p] || p === "/") return "";
    return p;
  };

  var COUNTRIES = {
    US: "美国", CN: "中国", HK: "中国香港", TW: "中国台湾", MO: "中国澳门",
    JP: "日本", KR: "韩国", SG: "新加坡", MY: "马来西亚", TH: "泰国",
    VN: "越南", ID: "印度尼西亚", PH: "菲律宾", IN: "印度", PK: "巴基斯坦",
    BD: "孟加拉国", LK: "斯里兰卡", NP: "尼泊尔", MM: "缅甸", KH: "柬埔寨",
    LA: "老挝", MN: "蒙古", KZ: "哈萨克斯坦", UZ: "乌兹别克斯坦",
    AU: "澳大利亚", NZ: "新西兰", GB: "英国", IE: "爱尔兰", DE: "德国",
    FR: "法国", NL: "荷兰", BE: "比利时", CH: "瑞士", AT: "奥地利",
    SE: "瑞典", NO: "挪威", DK: "丹麦", FI: "芬兰", IS: "冰岛",
    PL: "波兰", CZ: "捷克", SK: "斯洛伐克", HU: "匈牙利", RO: "罗马尼亚",
    BG: "保加利亚", GR: "希腊", PT: "葡萄牙", ES: "西班牙", IT: "意大利",
    MT: "马耳他", CY: "塞浦路斯", LU: "卢森堡", EE: "爱沙尼亚",
    LV: "拉脱维亚", LT: "立陶宛", SI: "斯洛文尼亚", HR: "克罗地亚",
    RS: "塞尔维亚", MD: "摩尔多瓦", UA: "乌克兰", BY: "白俄罗斯",
    RU: "俄罗斯", GE: "格鲁吉亚", AM: "亚美尼亚", AZ: "阿塞拜疆",
    TR: "土耳其", IL: "以色列", AE: "阿联酋", SA: "沙特阿拉伯",
    QA: "卡塔尔", KW: "科威特", BH: "巴林", OM: "阿曼", JO: "约旦",
    LB: "黎巴嫩", SY: "叙利亚", IQ: "伊拉克", IR: "伊朗", AF: "阿富汗",
    EG: "埃及", MA: "摩洛哥", TN: "突尼斯", DZ: "阿尔及利亚",
    NG: "尼日利亚", GH: "加纳", KE: "肯尼亚", TZ: "坦桑尼亚",
    UG: "乌干达", ET: "埃塞俄比亚", ZA: "南非", MU: "毛里求斯",
    BR: "巴西", AR: "阿根廷", CL: "智利", CO: "哥伦比亚", PE: "秘鲁",
    VE: "委内瑞拉", UY: "乌拉圭", PY: "巴拉圭", BO: "玻利维亚",
    EC: "厄瓜多尔", CR: "哥斯达黎加", PA: "巴拿马", DO: "多米尼加",
    GT: "危地马拉", CU: "古巴", PR: "波多黎各", JM: "牙买加",
    TT: "特立尼达和多巴哥", BS: "巴哈马", BB: "巴巴多斯",
    BZ: "伯利兹", SV: "萨尔瓦多", HN: "洪都拉斯", NI: "尼加拉瓜",
    FJ: "斐济", PG: "巴布亚新几内亚", GU: "关岛", BN: "文莱",
    T1: "Tor 网络", EU: "欧洲（未知国家）",
  };

  LA.country = function (cc) {
    var code = String(cc || "").toUpperCase();
    if (!code) return "未知";
    return COUNTRIES[code] || code;
  };

  var CHANNELS = {
    direct: "直接访问",
    internal: "站内跳转",
    search: "搜索引擎",
    social: "社交媒体",
    dev: "技术社区",
    other: "外部链接",
  };

  LA.channelLabel = function (k) { return CHANNELS[k] || "外部链接"; };

  LA.channelBadge = function (k) {
    k = k || "other";
    return '<span class="chbadge ' + LA.esc(k) + '">' + LA.esc(LA.channelLabel(k)) + "</span>";
  };

  LA.verdictBadge = function (v) {
    v = v || "unknown";
    var label = v === "human" ? "真人" : v === "bot" ? "机器人" : "未判定";
    return '<span class="vbadge ' + LA.esc(v) + '">' + label + "</span>";
  };

  LA.bar = function (value, max, cls) {
    var v = Number(value || 0);
    var m = Number(max || 0);
    var p = m ? Math.round((v * 100) / m) : 0;
    if (v > 0 && p < 2) p = 2;
    return '<span class="bar ' + (cls || "") + '"><i style="width:' + Math.min(100, p) + '%"></i></span>';
  };

  LA.coverageText = function (cov) {
    if (!cov) return "";
    if (!cov.eventsReady) {
      return "访问明细表还没建：先在 D1 / Postgres 执行 schema.sql，之后的新访问才会进入来源地与机器人统计。历史曲线不受影响。";
    }
    if (!cov.firstEventDay) {
      return "访问明细从本次上线后开始采集；下载曲线包含更早的按天计数（旧版按请求计数，新统计按访客去重）。";
    }
    return "访问明细自 " + cov.firstEventDay + " 起采集；下载曲线包含更早的按天计数（旧版按请求计数，新统计按访客去重）。";
  };

  /* ------------------------------ 登录与范围 ------------------------------ */

  LA.boot = function (handlers) {
    handlers = handlers || {};
    var loginBox = LA.$("loginBox");
    var app = LA.$("app");
    var ready = false;

    function showLogin() {
      if (loginBox) loginBox.hidden = false;
      if (app) app.hidden = true;
    }
    function showApp() {
      if (loginBox) loginBox.hidden = true;
      if (app) app.hidden = false;
    }
    LA.showLogin = showLogin;

    function load() {
      ready = true;
      if (handlers.ready) handlers.ready();
    }

    function onLogin() {
      var pw = LA.$("pw");
      var msg = LA.$("lmsg");
      var btn = LA.$("loginBtn");
      if (!pw || !pw.value) {
        if (msg) { msg.textContent = "请输入密码"; msg.className = "msg err"; }
        return;
      }
      if (btn) btn.disabled = true;
      LA.api("/admin/api/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: pw.value }),
        noAuthRedirect: true,
      })
        .then(function () {
          pw.value = "";
          showApp();
          load();
        })
        .catch(function (e) {
          if (msg) { msg.textContent = e.message; msg.className = "msg err"; }
        })
        .finally(function () { if (btn) btn.disabled = false; });
    }

    var loginBtn = LA.$("loginBtn");
    if (loginBtn) loginBtn.onclick = onLogin;
    var pwInput = LA.$("pw");
    if (pwInput) {
      pwInput.onkeydown = function (e) { if (e.key === "Enter") onLogin(); };
    }
    var logoutBtn = LA.$("logoutBtn");
    if (logoutBtn) {
      logoutBtn.onclick = function () {
        LA.api("/admin/api/logout", { method: "POST" }).finally(showLogin);
      };
    }

    var range = LA.$("range");
    if (range) {
      var buttons = Array.prototype.slice.call(range.querySelectorAll("button"));
      buttons.forEach(function (b) {
        b.classList.toggle("on", Number(b.dataset.days) === LA.days);
        b.onclick = function () {
          LA.days = Number(b.dataset.days) || 30;
          try { localStorage.setItem(DAYS_KEY, String(LA.days)); } catch (e) { /* 忽略 */ }
          buttons.forEach(function (x) { x.classList.toggle("on", x === b); });
          if (!ready) return;
          if (handlers.range) handlers.range(LA.days);
          else load();
        };
      });
    }

    var refresh = LA.$("refreshBtn");
    if (refresh) refresh.onclick = function () { if (ready) load(); };

    LA.api("/admin/api/me")
      .then(function () { showApp(); load(); })
      .catch(function () { showLogin(); });
  };

  /* ------------------------------ 图表 ------------------------------ */

  function axisMax(v) {
    v = Number(v || 0);
    // 太小的时候给到 4，避免右侧下载轴出现 1/1/1/0/0 这种重复刻度。
    if (v <= 4) return 4;
    var pow = Math.pow(10, Math.floor(Math.log(v) / Math.LN10));
    var n = v / pow;
    var m = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
    return m * pow;
  }
  LA.axisMax = axisMax;

  function legendHtml(series) {
    return '<div class="legend">' + series.map(function (s) {
      return '<span><i style="background:' + s.color + '"></i>' + LA.esc(s.label) + "</span>";
    }).join("") + "</div>";
  }

  function bindTip(el, rows, series, tipFn) {
    var svg = el.querySelector("svg");
    var tip = el.querySelector(".chart-tip");
    if (!svg || !tip) return;

    function show(ev, i) {
      var row = rows[i];
      if (!row) return;
      if (tipFn) {
        tip.innerHTML = tipFn(row);
      } else {
        tip.innerHTML = "<b>" + LA.esc(row.day) + "</b>" + series.map(function (s) {
          return '<span><i style="background:' + s.color + '"></i>' + LA.esc(s.label) +
            "<em>" + LA.num(row[s.key]) + "</em></span>";
        }).join("");
      }
      tip.hidden = false;
      var box = el.getBoundingClientRect();
      var left = ev.clientX - box.left + 14;
      var top = ev.clientY - box.top + 12;
      if (left + 200 > box.width) left = Math.max(4, ev.clientX - box.left - 210);
      if (top + 90 > box.height) top = Math.max(4, top - 90);
      tip.style.left = left + "px";
      tip.style.top = top + "px";
    }

    var rects = svg.querySelectorAll("rect[data-i]");
    Array.prototype.forEach.call(rects, function (rect) {
      rect.addEventListener("mousemove", function (ev) {
        show(ev, Number(rect.getAttribute("data-i")));
      });
      rect.addEventListener("mouseleave", function () { tip.hidden = true; });
    });
  }

  LA.lineChart = function (el, rows, opts) {
    if (!el) return;
    opts = opts || {};
    var series = opts.series || [];
    rows = rows || [];
    if (!rows.length) {
      el.innerHTML = '<div class="empty">' + LA.esc(opts.empty || "暂无数据") + "</div>";
      return;
    }

    var W = 960, H = 280;
    var pad = { l: 46, r: 52, t: 12, b: 28 };
    var plotW = W - pad.l - pad.r;
    var plotH = H - pad.t - pad.b;
    var n = rows.length;
    var hasRight = series.some(function (s) { return s.axis === "right"; });
    var maxL = 1, maxR = 1;

    series.forEach(function (s) {
      var m = 0;
      rows.forEach(function (r) { m = Math.max(m, Number(r[s.key] || 0)); });
      if (s.axis === "right") maxR = Math.max(maxR, m);
      else maxL = Math.max(maxL, m);
    });
    maxL = axisMax(maxL);
    maxR = axisMax(maxR);

    var x = function (i) {
      return n <= 1 ? pad.l + plotW / 2 : pad.l + (i * plotW) / (n - 1);
    };
    var y = function (v, max) {
      return pad.t + plotH * (1 - Number(v || 0) / max);
    };

    var out = legendHtml(series);
    out += '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' +
      LA.esc(opts.label || "趋势图") + '">';

    for (var g = 0; g <= 4; g++) {
      var gy = pad.t + (plotH * g) / 4;
      out += '<line x1="' + pad.l + '" y1="' + gy + '" x2="' + (W - pad.r) + '" y2="' + gy + '" class="grid"/>';
      out += '<text x="' + (pad.l - 8) + '" y="' + (gy + 3.5) + '" class="axis" text-anchor="end">' +
        LA.num(Math.round(maxL * (1 - g / 4))) + "</text>";
      if (hasRight) {
        out += '<text x="' + (W - pad.r + 8) + '" y="' + (gy + 3.5) + '" class="axis" text-anchor="start">' +
          LA.num(Math.round(maxR * (1 - g / 4))) + "</text>";
      }
    }

    var ticks = Math.min(8, n);
    for (var t = 0; t < ticks; t++) {
      var idx = ticks === 1 ? 0 : Math.round((t * (n - 1)) / (ticks - 1));
      out += '<text x="' + x(idx) + '" y="' + (H - 8) + '" class="axis" text-anchor="middle">' +
        LA.fmtDay(rows[idx].day) + "</text>";
    }

    series.forEach(function (s) {
      var max = s.axis === "right" ? maxR : maxL;
      var d = rows.map(function (r, i) {
        return (i ? "L" : "M") + x(i).toFixed(1) + " " + y(r[s.key], max).toFixed(1);
      }).join(" ");
      out += '<path d="' + d + '" fill="none" stroke="' + s.color +
        '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>';
      if (n <= 40) {
        rows.forEach(function (r, i) {
          if (Number(r[s.key] || 0) > 0) {
            out += '<circle cx="' + x(i) + '" cy="' + y(r[s.key], max) +
              '" r="2.4" fill="' + s.color + '"/>';
          }
        });
      }
    });

    var step = n <= 1 ? plotW : plotW / (n - 1);
    rows.forEach(function (r, i) {
      out += '<rect x="' + (x(i) - step / 2) + '" y="' + pad.t + '" width="' + step +
        '" height="' + plotH + '" fill="transparent" data-i="' + i + '"/>';
    });
    out += "</svg>";
    out += '<div class="chart-tip" hidden></div>';

    el.innerHTML = out;
    bindTip(el, rows, series, opts.tip);
  };

  LA.stackChart = function (el, rows, opts) {
    if (!el) return;
    opts = opts || {};
    var series = opts.series || [];
    rows = rows || [];
    if (!rows.length) {
      el.innerHTML = '<div class="empty">' + LA.esc(opts.empty || "暂无数据") + "</div>";
      return;
    }

    var W = 960, H = 250;
    var pad = { l: 44, r: 12, t: 12, b: 28 };
    var plotW = W - pad.l - pad.r;
    var plotH = H - pad.t - pad.b;
    var n = rows.length;
    var max = 1;
    rows.forEach(function (r) {
      var total = 0;
      series.forEach(function (s) { total += Number(r[s.key] || 0); });
      max = Math.max(max, total);
    });
    max = axisMax(max);

    var out = legendHtml(series);
    out += '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' +
      LA.esc(opts.label || "分布图") + '">';

    for (var g = 0; g <= 4; g++) {
      var gy = pad.t + (plotH * g) / 4;
      out += '<line x1="' + pad.l + '" y1="' + gy + '" x2="' + (W - pad.r) + '" y2="' + gy + '" class="grid"/>';
      out += '<text x="' + (pad.l - 8) + '" y="' + (gy + 3.5) + '" class="axis" text-anchor="end">' +
        LA.num(Math.round(max * (1 - g / 4))) + "</text>";
    }

    var ticks = Math.min(8, n);
    for (var t = 0; t < ticks; t++) {
      var idx = ticks === 1 ? 0 : Math.round((t * (n - 1)) / (ticks - 1));
      var cx = n <= 1 ? pad.l + plotW / 2 : pad.l + (idx * plotW) / (n - 1);
      out += '<text x="' + cx + '" y="' + (H - 8) + '" class="axis" text-anchor="middle">' +
        LA.fmtDay(rows[idx].day) + "</text>";
    }

    var step = plotW / n;
    var bw = Math.max(1, Math.min(26, step * 0.68));

    rows.forEach(function (r, i) {
      var bx = pad.l + step * i + (step - bw) / 2;
      var base = pad.t + plotH;
      series.forEach(function (s) {
        var v = Number(r[s.key] || 0);
        if (!v) return;
        var h = (plotH * v) / max;
        base -= h;
        out += '<rect x="' + bx.toFixed(1) + '" y="' + base.toFixed(1) + '" width="' + bw.toFixed(1) +
          '" height="' + h.toFixed(1) + '" fill="' + s.color + '" rx="1"/>';
      });
      out += '<rect x="' + (pad.l + step * i).toFixed(1) + '" y="' + pad.t + '" width="' + step.toFixed(1) +
        '" height="' + plotH + '" fill="transparent" data-i="' + i + '"/>';
    });

    out += "</svg>";
    out += '<div class="chart-tip" hidden></div>';

    el.innerHTML = out;
    bindTip(el, rows, series, opts.tip);
  };
})();
