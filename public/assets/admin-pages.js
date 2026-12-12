/* 页面点击：公开页面访问量与下载明细。 */
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };

  function renderKpis(j) {
    var t = j.totals;
    $("kpis").innerHTML =
      '<div class="kpi"><div class="k">页面访问</div><div class="v">' + LA.num(t.pv) + '</div><div class="d">近 ' + j.days + " 天</div></div>" +
      '<div class="kpi"><div class="k">独立访客</div><div class="v">' + LA.num(t.uniq) + '</div><div class="d">按 IP + UA 去重</div></div>' +
      '<div class="kpi"><div class="k">真人</div><div class="v">' + LA.num(t.human) + '</div><div class="d">浏览器导航 / 有 JS 证据</div></div>' +
      '<div class="kpi"><div class="k">机器人</div><div class="v">' + LA.num(t.bot) + '</div><div class="d">未判定 ' + LA.num(t.unknown) + "</div></div>";
  }

  function renderPages(rows) {
    var max = 1;
    rows.forEach(function (r) { max = Math.max(max, r.pv); });
    var h = "<tr><th>页面</th><th class=\"num\">访问</th><th class=\"num\">访客</th><th class=\"num\">真人</th>" +
      "<th class=\"num\">机器人</th><th class=\"num\">未判定</th><th>占比</th><th>最近</th></tr>";
    if (!rows.length) h += '<tr><td colspan="8" class="empty">暂无页面数据</td></tr>';
    rows.forEach(function (r) {
      h += "<tr><td>" + LA.esc(LA.pathLabel(r.path)) +
        (LA.pathSub(r.path) ? ' <span class="path">' + LA.esc(LA.pathSub(r.path)) + "</span>" : "") +
        '</td><td class="num">' + LA.num(r.pv) +
        '</td><td class="num">' + LA.num(r.uniq) +
        '</td><td class="num">' + LA.num(r.human) +
        '</td><td class="num">' + LA.num(r.bot) +
        '</td><td class="num">' + LA.num(r.unknown) +
        "</td><td>" + LA.bar(r.pv, max) +
        "</td><td>" + LA.esc(r.lastDay || "—") + "</td></tr>";
    });
    $("tblPages").innerHTML = h;
  }

  function renderDl(rows) {
    var h = "<tr><th>文件</th><th class=\"num\">下载</th><th class=\"num\">访客</th></tr>";
    if (!rows.length) h += '<tr><td colspan="3" class="empty">暂无下载数据</td></tr>';
    rows.forEach(function (r) {
      h += '<tr><td class="file">' + LA.esc(r.file) +
        '</td><td class="num">' + LA.num(r.hits) +
        '</td><td class="num">' + (r.uniq ? LA.num(r.uniq) : "—") + "</td></tr>";
    });
    $("tblDl").innerHTML = h;
  }

  function load() {
    LA.api("/admin/api/analytics/pages?days=" + LA.days).then(function (j) {
      renderKpis(j);
      renderPages(j.pages);
      renderDl(j.downloads);
      $("coverage").textContent = LA.coverageText(j.coverage) +
        " 旧版只按天存了页面计数，没有访客与机器人拆分，所以历史日期的「真人 / 机器人」会显示为未判定。";
    }).catch(function (e) {
      if (e.auth) return;
      $("kpis").innerHTML = '<p class="note">加载失败：' + LA.esc(e.message) + "</p>";
    });
  }

  LA.boot({ ready: load, range: load });
})();
