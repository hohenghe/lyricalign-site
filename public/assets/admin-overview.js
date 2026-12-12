/* 后台概览：曲线、总量、热门页面 / 来源 / 下载。 */
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };

  function kpiCard(label, value, sub) {
    return '<div class="kpi"><div class="k">' + LA.esc(label) + '</div>' +
      '<div class="v">' + value + '</div><div class="d">' + sub + "</div></div>";
  }

  function renderKpis(j) {
    var today = j.series[j.series.length - 1] || {};
    var classified = j.totals.human + j.totals.bot;
    var botShare = classified ? LA.pct(j.totals.bot, classified) : "—";
    var botSub = classified
      ? "真人 " + LA.num(j.totals.human) + " · 未判定 " + LA.num(j.totals.unknown)
      : "还没有可判定的访问";

    $("kpis").innerHTML =
      kpiCard("总访问", LA.num(j.totals.pv), "今日 " + LA.num(today.pv) + " · 近 " + j.days + " 天") +
      kpiCard("独立访客", LA.num(j.totals.uniq), "按 IP + UA 去重") +
      kpiCard("总下载", LA.num(j.totals.dl), "今日 " + LA.num(today.dl) + " · 旧数据按请求计数") +
      kpiCard("机器人占比", botShare, botSub);
  }

  function renderTopPages(rows) {
    var h = "<tr><th>页面</th><th class=\"num\">访问</th><th class=\"num\">真人</th><th class=\"num\">机器人</th></tr>";
    if (!rows.length) {
      h += '<tr><td colspan="4" class="empty">暂无页面数据</td></tr>';
    } else {
      rows.forEach(function (r) {
        h += "<tr><td>" + LA.esc(LA.pathLabel(r.path)) +
          (LA.pathSub(r.path) ? ' <span class="path">' + LA.esc(LA.pathSub(r.path)) + "</span>" : "") +
          '</td><td class="num">' + LA.num(r.pv) +
          '</td><td class="num">' + LA.num(r.human) +
          '</td><td class="num">' + LA.num(r.bot) + "</td></tr>";
      });
    }
    $("topPages").innerHTML = h;
  }

  function renderTopRefs(rows) {
    var h = "<tr><th>来源</th><th>渠道</th><th class=\"num\">访问</th></tr>";
    if (!rows.length) {
      h += '<tr><td colspan="3" class="empty">暂无来源数据</td></tr>';
    } else {
      rows.forEach(function (r) {
        h += "<tr><td>" + (r.host ? LA.esc(r.host) : "直接访问") +
          "</td><td>" + LA.channelBadge(r.channel) +
          '</td><td class="num">' + LA.num(r.hits) + "</td></tr>";
      });
    }
    $("topRefs").innerHTML = h;
  }

  function renderTopDl(rows) {
    var h = "<tr><th>文件</th><th class=\"num\">下载</th><th class=\"num\">访客</th></tr>";
    if (!rows.length) {
      h += '<tr><td colspan="3" class="empty">暂无下载数据</td></tr>';
    } else {
      rows.forEach(function (r) {
        h += '<tr><td class="file">' + LA.esc(r.file) +
          '</td><td class="num">' + LA.num(r.hits) +
          '</td><td class="num">' + (r.uniq ? LA.num(r.uniq) : "—") + "</td></tr>";
      });
    }
    $("topDl").innerHTML = h;
  }

  function load() {
    LA.api("/admin/api/analytics/overview?days=" + LA.days).then(function (j) {
      renderKpis(j);

      LA.lineChart($("trendChart"), j.series, {
        label: "访问量与下载量",
        series: [
          { key: "pv", label: "访问量", color: "#0066cc", axis: "left" },
          { key: "dl", label: "下载量", color: "#1a7f37", axis: "right" },
        ],
        tip: function (r) {
          return "<b>" + LA.esc(r.day) + "</b>" +
            '<span><i style="background:#0066cc"></i>访问量<em>' + LA.num(r.pv) + "</em></span>" +
            '<span><i style="background:#1a7f37"></i>下载量<em>' + LA.num(r.dl) + "</em></span>" +
            '<span><i style="background:#d2d2d7"></i>独立访客<em>' + LA.num(r.uniq) + "</em></span>";
        },
      });

      LA.stackChart($("botChart"), j.series, {
        label: "真人 / 机器人",
        series: [
          { key: "human", label: "真人", color: "#0066cc" },
          { key: "bot", label: "机器人", color: "#c02b2b" },
          { key: "unknown", label: "未判定", color: "#d2d2d7" },
        ],
        tip: function (r) {
          return "<b>" + LA.esc(r.day) + "</b>" +
            '<span><i style="background:#0066cc"></i>真人<em>' + LA.num(r.human) + "</em></span>" +
            '<span><i style="background:#c02b2b"></i>机器人<em>' + LA.num(r.bot) + "</em></span>" +
            '<span><i style="background:#d2d2d7"></i>未判定<em>' + LA.num(r.unknown) + "</em></span>";
        },
      });

      renderTopPages(j.topPages);
      renderTopRefs(j.topRefs);
      renderTopDl(j.topDl);
      $("coverage").textContent = LA.coverageText(j.coverage);
    }).catch(function (e) {
      if (e.auth) return;
      $("kpis").innerHTML = '<p class="note">加载失败：' + LA.esc(e.message) + "</p>";
    });
  }

  /* ------------------------------ 邮件诊断 ------------------------------ */

  function mailDiag(send) {
    var out = $("mailOut");
    var hint = $("mailHint");
    out.style.display = "block";
    out.textContent = send ? "正在发测试邮件…" : "正在检查…";
    hint.textContent = "";
    LA.api("/admin/api/mail/diag" + (send ? "?send=1" : "")).then(function (j) {
      var lines = [];
      lines.push("TICKET_EMAIL : " + (j.ticket_email || "（未设置）"));
      lines.push("Resend Key   : " + (j.resend_key || "（未设置）"));
      lines.push("MAIL_FROM    : " + j.mail_from);
      lines.push("send_email   : " + (j.binding ? "已绑定" : "未绑定"));
      if (j.result) {
        lines.push("");
        lines.push("测试结果: " + (j.result.ok ? "成功" : "失败 · " + j.result.reason));
        if (j.result.detail) lines.push("详情: " + j.result.detail);
        if (j.result.hint) lines.push("提示: " + j.result.hint);
      }
      out.textContent = lines.join("\n");
      if (j.result && j.result.ok) hint.textContent = "已发出，去邮箱看看（含垃圾箱）";
      else if (j.result) hint.textContent = "没发出去，看下面的原因";
    }).catch(function (e) {
      out.textContent = "请求失败：" + e.message;
    });
  }

  var mailCheck = $("mailCheck");
  var mailSend = $("mailSend");
  if (mailCheck) mailCheck.onclick = function () { mailDiag(false); };
  if (mailSend) mailSend.onclick = function () { mailDiag(true); };

  LA.boot({ ready: load, range: load });
})();
