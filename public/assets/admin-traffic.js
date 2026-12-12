/* 流量来源：国家/城市、引荐站点、渠道、机器人明细、最近访问。 */
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };

  function emptyRow(cols, text) {
    return '<tr><td colspan="' + cols + '" class="empty">' + LA.esc(text || "暂无数据") + "</td></tr>";
  }

  function renderKpis(j) {
    var t = j.totals;
    var classified = t.human + t.bot;
    var share = classified ? LA.pct(t.bot, classified) : "—";
    $("kpis").innerHTML =
      '<div class="kpi"><div class="k">明细访问</div><div class="v">' + LA.num(t.hits) + '</div><div class="d">近 ' + j.days + " 天 · 不含旧版无明细数据</div></div>" +
      '<div class="kpi"><div class="k">独立访客</div><div class="v">' + LA.num(t.uniq) + '</div><div class="d">按 IP + UA 去重</div></div>' +
      '<div class="kpi"><div class="k">真人</div><div class="v">' + LA.num(t.human) + '</div><div class="d">浏览器导航 / 有 JS 证据</div></div>' +
      '<div class="kpi"><div class="k">机器人</div><div class="v">' + LA.num(t.bot) + '</div><div class="d">占可判定 ' + share + ' · 未判定 ' + LA.num(t.unknown) + "</div></div>";
  }

  function renderCountries(rows) {
    var max = 1;
    rows.forEach(function (r) { max = Math.max(max, r.hits); });
    var h = "<tr><th>国家 / 地区</th><th class=\"num\">访问</th><th class=\"num\">访客</th><th class=\"num\">真人</th><th class=\"num\">机器人</th><th>占比</th></tr>";
    if (!rows.length) h += emptyRow(6);
    rows.forEach(function (r) {
      h += "<tr><td>" + LA.esc(LA.country(r.cc)) +
        (r.cc ? ' <span class="path">' + LA.esc(r.cc) + "</span>" : "") +
        '</td><td class="num">' + LA.num(r.hits) +
        '</td><td class="num">' + LA.num(r.uniq) +
        '</td><td class="num">' + LA.num(r.human) +
        '</td><td class="num">' + LA.num(r.bot) +
        "</td><td>" + LA.bar(r.hits, max) + "</td></tr>";
    });
    $("tblCountry").innerHTML = h;
  }

  function renderCities(rows) {
    var h = "<tr><th>城市</th><th>国家 / 地区</th><th class=\"num\">访问</th></tr>";
    if (!rows.length) h += emptyRow(3, "还没有城市数据（Cloudflare 未提供 CF-IPCity 时只记国家）");
    rows.forEach(function (r) {
      h += "<tr><td>" + LA.esc(r.city) +
        "</td><td>" + LA.esc(LA.country(r.cc)) +
        '</td><td class="num">' + LA.num(r.hits) + "</td></tr>";
    });
    $("tblCity").innerHTML = h;
  }

  function renderRefs(rows) {
    var h = "<tr><th>来源</th><th>渠道</th><th class=\"num\">访问</th><th class=\"num\">真人</th><th class=\"num\">机器人</th></tr>";
    if (!rows.length) h += emptyRow(5);
    rows.forEach(function (r) {
      h += "<tr><td>" + (r.host ? LA.esc(r.host) : "直接访问") +
        "</td><td>" + LA.channelBadge(r.channel) +
        '</td><td class="num">' + LA.num(r.hits) +
        '</td><td class="num">' + LA.num(r.human) +
        '</td><td class="num">' + LA.num(r.bot) + "</td></tr>";
    });
    $("tblRef").innerHTML = h;
  }

  function renderChannels(rows) {
    var by = {};
    var total = 0;
    rows.forEach(function (r) {
      var k = r.channel || "other";
      by[k] = (by[k] || 0) + r.hits;
      total += r.hits;
    });
    var list = Object.keys(by).map(function (k) { return { key: k, hits: by[k] }; })
      .sort(function (a, b) { return b.hits - a.hits; });
    var h = "<tr><th>渠道</th><th class=\"num\">访问</th><th>占比</th></tr>";
    if (!list.length) h += emptyRow(3);
    list.forEach(function (r) {
      h += "<tr><td>" + LA.channelBadge(r.key) +
        '</td><td class="num">' + LA.num(r.hits) +
        "</td><td>" + LA.bar(r.hits, total) + "</td></tr>";
    });
    $("tblChannel").innerHTML = h;
  }

  function renderBots(rows) {
    var h = "<tr><th>机器人</th><th class=\"num\">访问</th><th class=\"num\">访客</th><th>最近出现</th></tr>";
    if (!rows.length) h += emptyRow(4, "没有识别到机器人");
    rows.forEach(function (r) {
      h += "<tr><td>" + LA.esc(r.name) +
        '</td><td class="num">' + LA.num(r.hits) +
        '</td><td class="num">' + LA.num(r.uniq) +
        "</td><td>" + LA.esc(r.lastDay || "—") + "</td></tr>";
    });
    $("tblBot").innerHTML = h;
  }

  function renderRecent(rows) {
    var h = "<tr><th>时间</th><th>类型</th><th>页面 / 文件</th><th>地区</th><th>判定</th><th>详情</th></tr>";
    if (!rows.length) h += emptyRow(6, "还没有访问记录");
    rows.forEach(function (r) {
      var kind = r.kind === "dl" ? "下载" : "页面";
      var what = r.kind === "dl" ? r.path : LA.pathLabel(r.path);
      var where = LA.country(r.country) + (r.city ? " · " + r.city : "");
      var detail = [];
      if (r.refHost) detail.push("来源 " + r.refHost);
      if (r.botName) detail.push(r.botName);
      if (r.js) detail.push("JS");
      if (r.ua) detail.push(r.ua);
      h += "<tr><td>" + LA.esc(LA.fmtTime(r.at)) +
        "</td><td>" + kind +
        "</td><td>" + LA.esc(what) +
        "</td><td>" + LA.esc(where) +
        "</td><td>" + LA.verdictBadge(r.verdict) +
        '</td><td class="sub"><span class="truncate" title="' + LA.esc(detail.join(" · ")) + '">' +
        LA.esc(detail.join(" · ")) + "</span></td></tr>";
    });
    $("tblRecent").innerHTML = h;
  }

  function load() {
    LA.api("/admin/api/analytics/sources?days=" + LA.days).then(function (j) {
      renderKpis(j);
      renderCountries(j.countries);
      renderCities(j.cities);
      renderRefs(j.refs);
      renderChannels(j.refs);
      renderBots(j.bots);
      renderRecent(j.recent);
      var cov = LA.coverageText(j.coverage);
      $("coverage").textContent = cov +
        " 国家/地区来自 Cloudflare 的 CF-IPCountry；没有经过 Cloudflare 的请求会显示「未知」。";
    }).catch(function (e) {
      if (e.auth) return;
      $("kpis").innerHTML = '<p class="note">加载失败：' + LA.esc(e.message) + "</p>";
    });
  }

  LA.boot({ ready: load, range: load });
})();
