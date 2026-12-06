(function () {
  var STATUS = { open: "处理中", replied: "已回复", closed: "已关闭" };
  var state = { page: 1, status: "all", q: "", total: 0, cur: null };

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function fmt(ms) {
    var d = new Date(ms), p = function (n) { return String(n).padStart(2, "0"); };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }
  function api(path, opts) {
    return fetch(path, Object.assign({ credentials: "same-origin" }, opts || {}))
      .then(function (r) {
        return r.json().then(function (j) {
          if (r.status === 401) { showLogin(); throw new Error("需要登录"); }
          if (!j.ok) throw new Error(j.message || ("HTTP " + r.status));
          return j;
        });
      });
  }
  function msg(el, t, kind) {
    var e = document.getElementById(el);
    e.textContent = t;
    e.className = "msg show " + (kind || "err");
  }
  function clearMsg(el) { document.getElementById(el).className = "msg"; }

  function showLogin() {
    document.getElementById("loginBox").style.display = "";
    document.getElementById("app").style.display = "none";
    document.getElementById("logoutBtn").style.display = "none";
    document.getElementById("who").textContent = "";
  }
  function showApp() {
    document.getElementById("loginBox").style.display = "none";
    document.getElementById("app").style.display = "block";
    document.getElementById("logoutBtn").style.display = "";
    document.getElementById("who").textContent = "已登录 · 会话 8 小时";
  }

  /* ---------- 登录 ---------- */
  function initLogin() {
    var btn = document.getElementById("loginBtn");
    var pw = document.getElementById("pw");
    function go() {
      clearMsg("lmsg");
      if (!pw.value) return msg("lmsg", "请输入密码");
      btn.disabled = true;
      api("/admin/api/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: pw.value }),
      })
        .then(function () { pw.value = ""; showApp(); loadTickets(); })
        .catch(function (e) { msg("lmsg", e.message); })
        .finally(function () { btn.disabled = false; });
    }
    btn.onclick = go;
    pw.onkeydown = function (e) { if (e.key === "Enter") go(); };
    document.getElementById("logoutBtn").onclick = function () {
      api("/admin/api/logout", { method: "POST" }).finally(showLogin);
    };
  }

  /* ---------- 视图切换 ---------- */
  function initViews() {
    document.querySelectorAll(".seg button").forEach(function (b) {
      b.onclick = function () {
        document.querySelectorAll(".seg button").forEach(function (x) { x.classList.toggle("on", x === b); });
        var v = b.dataset.view;
        document.getElementById("view-tickets").style.display = v === "tickets" ? "" : "none";
        document.getElementById("view-stats").style.display = v === "stats" ? "" : "none";
        if (v === "stats") loadStats();
      };
    });
  }

  /* ---------- 工单列表 ---------- */
  function loadTickets() {
    var q = "/admin/api/tickets?status=" + encodeURIComponent(state.status) +
      "&q=" + encodeURIComponent(state.q) + "&page=" + state.page;
    api(q).then(function (j) {
      state.total = j.total;
      var pages = Math.max(1, Math.ceil(j.total / j.size));
      document.getElementById("listMeta").textContent =
        "共 " + j.total + " 条 · 第 " + j.page + "/" + pages + " 页";
      var box = document.getElementById("list");
      if (!j.items.length) { box.innerHTML = '<p style="color:var(--dim2);font-size:14px">没有工单</p>'; return; }
      box.innerHTML = j.items.map(function (t) {
        return '<div class="list-item' + (state.cur === t.id ? " on" : "") + '" data-id="' + esc(t.id) + '">' +
          '<div class="li-top"><span class="li-sub">' + esc(t.subject) + "</span>" +
          '<span class="badge-s ' + esc(t.status) + '">' + esc(STATUS[t.status] || t.status) + "</span></div>" +
          '<div class="li-meta"><span class="li-id">' + esc(t.id) + "</span><span>" + fmt(t.created_at) + "</span>" +
          "<span>" + esc(t.kindZh || t.kind) + "</span>" +
          (t.attachments && t.attachments.length ? "<span>📎 " + t.attachments.length + "</span>" : "") +
          "</div></div>";
      }).join("");
      box.querySelectorAll(".list-item").forEach(function (el) {
        el.onclick = function () { openTicket(el.dataset.id); };
      });
    }).catch(function (e) { if (e.message !== "需要登录") msg("listMeta", e.message); });
  }

  /* ---------- 工单详情 ---------- */
  function openTicket(id) {
    state.cur = id;
    document.querySelectorAll(".list-item").forEach(function (el) {
      el.classList.toggle("on", el.dataset.id === id);
    });
    api("/admin/api/ticket/" + encodeURIComponent(id)).then(function (j) {
      var t = j.ticket;
      var h = '<div class="glass" style="padding:22px">';
      h += '<div style="display:flex;justify-content:space-between;gap:10px;align-items:baseline">';
      h += '<span class="li-id" style="font-size:13px">' + esc(t.id) + "</span>";
      h += '<span class="badge-s ' + esc(t.status) + '">' + esc(STATUS[t.status] || t.status) + "</span></div>";
      h += '<h2 style="font-size:17px;margin:10px 0 6px">' + esc(t.subject) + "</h2>";
      h += '<p style="font-size:12px;color:var(--dim2);margin:0 0 14px">' +
        fmt(t.created_at) + " · " + esc(t.kind) + (t.platform ? " · " + esc(t.platform) : "") +
        (t.app_version ? " · v" + esc(t.app_version) : "") +
        (t.contact ? " · " + esc(t.contact) : "") + "</p>";
      h += '<div class="dlg-body">' + esc(t.body) + "</div>";

      if (t.context) {
        h += '<details style="margin-top:12px"><summary style="cursor:pointer;font-size:12px;color:var(--dim2)">环境信息</summary>' +
          '<pre style="white-space:pre-wrap;font-size:12px;color:var(--dim2);margin:8px 0 0">' + esc(t.context) + "</pre></details>";
      }
      if (t.attachments && t.attachments.length) {
        h += '<div style="margin-top:14px"><div style="font-size:12px;color:var(--dim2);margin-bottom:6px">附件</div>';
        t.attachments.forEach(function (a, i) {
          h += '<a class="btn" style="margin:0 8px 8px 0;padding:6px 10px;font-size:12px" href="/api/ticket/' +
            encodeURIComponent(t.id) + "/att/" + i + '">' + esc(a.name) + " · " + Math.round(a.size / 1024) + " KB</a>";
        });
        h += "</div>";
      }

      h += '<div style="margin-top:18px;border-top:1px solid var(--border);padding-top:14px">';
      if (t.replies && t.replies.length) {
        t.replies.forEach(function (r) {
          h += '<div class="reply ' + (r.author === "admin" ? "admin" : "") + '">' +
            '<div class="who">' + esc(r.author) + " · " + fmt(r.created_at) + "</div>" +
            '<div class="txt">' + esc(r.body) + "</div></div>";
        });
      } else {
        h += '<p style="color:var(--dim2);font-size:13px">还没回复</p>';
      }
      h += "</div>";

      h += '<div class="field" style="margin-top:14px"><textarea class="textarea" id="replyBox" style="min-height:100px" placeholder="写回复…"></textarea></div>';
      h += '<div class="row-actions">';
      h += '<button class="btn btn-primary" id="replyBtn" type="button">发送回复</button>';
      h += '<button class="btn" data-set="open" type="button">标为处理中</button>';
      h += '<button class="btn" data-set="closed" type="button">关闭</button>';
      h += "</div>";
      h += '<div class="msg" id="dmsg"></div>';
      h += "</div>";
      document.getElementById("detail").innerHTML = h;

      document.getElementById("replyBtn").onclick = function () {
        var body = document.getElementById("replyBox").value.trim();
        if (!body) return msg("dmsg", "回复不能为空");
        this.disabled = true;
        api("/admin/api/ticket/" + encodeURIComponent(t.id) + "/reply", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ body: body }),
        }).then(function () {
          msg("dmsg", "已发送", "ok");
          openTicket(t.id); loadTickets();
        }).catch(function (e) { msg("dmsg", e.message); });
      };
      document.getElementById("detail").querySelectorAll("[data-set]").forEach(function (b) {
        b.onclick = function () {
          api("/admin/api/ticket/" + encodeURIComponent(t.id) + "/status", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ status: b.dataset.set }),
          }).then(function () { openTicket(t.id); loadTickets(); })
            .catch(function (e) { msg("dmsg", e.message); });
        };
      });
    }).catch(function (e) { if (e.message !== "需要登录") alert(e.message); });
  }

  /* ---------- 邮件诊断 ---------- */
  function mailDiag(send) {
    var out = document.getElementById("mailOut");
    var hint = document.getElementById("mailHint");
    out.style.display = "block";
    out.textContent = send ? "正在发测试邮件…" : "正在检查…";
    hint.textContent = "";
    api("/admin/api/mail/diag" + (send ? "?send=1" : "")).then(function (j) {
      var lines = [];
      lines.push("TICKET_EMAIL : " + (j.ticket_email || "（未设置）"));
      lines.push("RESEND_API_KEY: " + (j.resend_key || "（未设置）"));
      lines.push("MAIL_FROM    : " + j.mail_from);
      lines.push("send_email   : " + (j.binding ? "已绑定" : "未绑定"));
      if (j.result) {
        lines.push("");
        lines.push("测试结果: " + (j.result.ok ? "成功" : "失败 · " + j.result.reason));
        if (j.result.detail) lines.push("详情: " + j.result.detail);
        if (j.result.hint) lines.push("提示: " + j.result.hint);
      }
      out.textContent = lines.join("\n");
      if (j.result && j.result.ok) hint.textContent = "✅ 已发出，去邮箱看看（含垃圾箱）";
      else if (j.result) hint.textContent = "❌ 没发出去，看下面的原因";
    }).catch(function (e) { out.textContent = "请求失败：" + e.message; });
  }
  var bCheck = document.getElementById("mailCheck");
  var bSend = document.getElementById("mailSend");
  if (bCheck) bCheck.onclick = function () { mailDiag(false); };
  if (bSend) bSend.onclick = function () { mailDiag(true); };

  /* ---------- 统计 ---------- */
  function loadStats() {
    api("/admin/api/stats?days=14").then(function (j) {
      var c = document.getElementById("statsCards");
      c.innerHTML = [
        ["今日访问", j.totals.pv], ["今日下载", j.totals.dl], ["工单总数", j.totals.ticket], ["天数", j.days.length]
      ].map(function (x) {
        return '<div class="stat"><div class="k">' + esc(x[0]) + '</div><div class="v">' + esc(x[1]) + "</div></div>";
      }).join("");

      var max = 1;
      j.days.forEach(function (d) { max = Math.max(max, d.pv || 0); });
      document.getElementById("chart").innerHTML = j.days.map(function (d) {
        var hgt = Math.round(((d.pv || 0) / max) * 100);
        return '<div class="col" style="height:' + Math.max(2, hgt) + '%" title="' + d.day + " · PV " + (d.pv || 0) +
          " · 下载 " + (d.dl || 0) + " · 工单 " + (d.ticket || 0) + '"><span>' + d.day.slice(5) + "</span></div>";
      }).join("");

      function table(el, rows, head) {
        var h = "<tr><th>" + head[0] + "</th><th>" + head[1] + "</th></tr>";
        if (!rows.length) h += '<tr><td colspan="2" style="color:var(--dim2)">暂无数据</td></tr>';
        rows.forEach(function (r) {
          h += "<tr><td>" + esc(r[0]) + "</td><td>" + esc(r[1]) + "</td></tr>";
        });
        document.getElementById(el).innerHTML = h;
      }
      table("tblDl", j.topDl, ["文件", "次数"]);
      table("tblPv", j.topPath, ["页面", "访问"]);
    }).catch(function (e) { if (e.message !== "需要登录") console.error(e); });
  }

  /* ---------- 启动 ---------- */
  function initFilters() {
    document.getElementById("searchBtn").onclick = function () {
      state.q = document.getElementById("fq").value.trim();
      state.page = 1;
      loadTickets();
    };
    document.getElementById("fq").onkeydown = function (e) {
      if (e.key === "Enter") document.getElementById("searchBtn").click();
    };
    document.getElementById("fStatus").onchange = function () {
      state.status = this.value;
      state.page = 1;
      loadTickets();
    };
    document.getElementById("prevBtn").onclick = function () {
      if (state.page > 1) { state.page--; loadTickets(); }
    };
    document.getElementById("nextBtn").onclick = function () {
      state.page++; loadTickets();
    };
  }

  document.addEventListener("DOMContentLoaded", function () {
    initLogin(); initViews(); initFilters();
    api("/admin/api/me").then(function () { showApp(); loadTickets(); }).catch(function () { showLogin(); });
  });
})();
