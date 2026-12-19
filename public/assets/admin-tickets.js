/* 工单：列表、详情、回复、状态。 */
(function () {
  "use strict";

  var STATUS = { open: "处理中", replied: "已回复", closed: "已关闭" };
  var KIND = { bug: "问题反馈", idea: "功能建议", license: "授权 / 购买", other: "其他" };
  var state = { page: 1, status: "all", q: "", total: 0, cur: null };

  function $(id) { return document.getElementById(id); }

  function fmt(ms) {
    var d = new Date(Number(ms));
    var p = function (n) { return String(n).padStart(2, "0"); };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) +
      " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }

  function msg(id, text, kind) {
    var el = $(id);
    if (!el) return;
    el.textContent = text;
    el.className = "msg " + (kind === "ok" ? "ok" : "err");
  }

  /* ------------------------------ 列表 ------------------------------ */

  function loadTickets() {
    var q = "/admin/api/tickets?status=" + encodeURIComponent(state.status) +
      "&q=" + encodeURIComponent(state.q) + "&page=" + state.page;
    LA.api(q).then(function (j) {
      state.total = j.total;
      var pages = Math.max(1, Math.ceil(j.total / j.size));
      $("listMeta").textContent = "共 " + j.total + " 条 · 第 " + j.page + "/" + pages + " 页";
      var box = $("list");
      if (!j.items.length) {
        box.innerHTML = '<p class="muted" style="font-size:14px">没有工单</p>';
        return;
      }
      box.innerHTML = j.items.map(function (t) {
        return '<div class="list-item' + (state.cur === t.id ? " on" : "") + '" data-id="' + LA.esc(t.id) + '">' +
          '<div class="li-top"><span class="li-sub">' + LA.esc(t.subject) + "</span>" +
          '<span class="badge-s ' + LA.esc(t.status) + '">' + LA.esc(STATUS[t.status] || t.status) + "</span></div>" +
          '<div class="li-meta"><span class="li-id">' + LA.esc(t.id) + "</span><span>" + fmt(t.created_at) + "</span>" +
          "<span>" + LA.esc(t.kindZh || t.kind) + "</span>" +
          (t.attachments && t.attachments.length ? "<span>附件 " + t.attachments.length + "</span>" : "") +
          "</div></div>";
      }).join("");
      Array.prototype.forEach.call(box.querySelectorAll(".list-item"), function (el) {
        el.onclick = function () { openTicket(el.getAttribute("data-id")); };
      });
    }).catch(function (e) {
      if (e.auth) return;
      $("listMeta").textContent = e.message;
    });
  }

  /* ------------------------------ 详情 ------------------------------ */

  function openTicket(id) {
    state.cur = id;
    Array.prototype.forEach.call(document.querySelectorAll(".list-item"), function (el) {
      el.classList.toggle("on", el.getAttribute("data-id") === id);
    });

    LA.api("/admin/api/ticket/" + encodeURIComponent(id)).then(function (j) {
      var t = j.ticket;
      var h = '<div class="card">';
      h += '<div style="display:flex;justify-content:space-between;gap:10px;align-items:baseline">';
      h += '<span class="li-id" style="font-size:13px">' + LA.esc(t.id) + "</span>";
      h += '<span class="badge-s ' + LA.esc(t.status) + '">' + LA.esc(STATUS[t.status] || t.status) + "</span></div>";
      h += '<h2 style="font-size:17px;margin:10px 0 6px">' + LA.esc(t.subject) + "</h2>";
      h += '<p style="font-size:12px;color:var(--ink-subtle);margin:0 0 14px">' +
        fmt(t.created_at) + " · " + LA.esc(KIND[t.kind] || t.kindZh || t.kind) + (t.platform ? " · " + LA.esc(t.platform) : "") +
        (t.app_version ? " · v" + LA.esc(t.app_version) : "") +
        (t.contact ? " · " + LA.esc(t.contact) : "") + "</p>";
      h += '<div class="dlg-body">' + LA.esc(t.body) + "</div>";

      if (t.context) {
        h += '<details style="margin-top:12px"><summary style="cursor:pointer;font-size:12px;color:var(--ink-subtle)">环境信息</summary>' +
          '<pre style="white-space:pre-wrap;font-size:12px;color:var(--ink-subtle);margin:8px 0 0">' + LA.esc(t.context) + "</pre></details>";
      }
      if (t.attachments && t.attachments.length) {
        h += '<div style="margin-top:14px"><div style="font-size:12px;color:var(--ink-subtle);margin-bottom:6px">附件</div>';
        t.attachments.forEach(function (a, i) {
          h += '<a class="btn" style="margin:0 8px 8px 0;padding:6px 10px;font-size:12px" href="/api/ticket/' +
            encodeURIComponent(t.id) + "/att/" + i + '">' + LA.esc(a.name) + " · " +
            Math.round(a.size / 1024) + " KB</a>";
        });
        h += "</div>";
      }

      h += '<div style="margin-top:18px;border-top:1px solid var(--hairline-soft);padding-top:14px">';
      if (t.replies && t.replies.length) {
        t.replies.forEach(function (r) {
          h += '<div class="reply" style="margin-bottom:12px">' +
            '<div class="who" style="font-size:12px;color:var(--ink-subtle);margin-bottom:4px">' +
            LA.esc(r.author) + " · " + fmt(r.created_at) + "</div>" +
            '<div style="white-space:pre-wrap;font-size:14px;line-height:1.65">' + LA.esc(r.body) + "</div></div>";
        });
      } else {
        h += '<p class="muted" style="font-size:13px">还没回复</p>';
      }
      h += "</div>";

      h += '<div style="margin-top:14px"><textarea class="textarea" id="replyBox" style="min-height:100px" placeholder="写回复…"></textarea></div>';
      h += '<div class="row-actions">';
      h += '<button class="btn btn-primary" id="replyBtn" type="button">发送回复</button>';
      h += '<button class="btn" data-set="open" type="button">改为处理中</button>';
      h += '<button class="btn" data-set="closed" type="button">关闭工单</button>';
      h += "</div>";
      h += '<div class="msg" id="dmsg"></div>';
      h += "</div>";
      $("detail").innerHTML = h;

      $("replyBtn").onclick = function () {
        var body = $("replyBox").value.trim();
        if (!body) return msg("dmsg", "回复不能为空");
        var btn = this;
        btn.disabled = true;
        LA.api("/admin/api/ticket/" + encodeURIComponent(t.id) + "/reply", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ body: body }),
        }).then(function () {
          msg("dmsg", "已发送", "ok");
          openTicket(t.id);
          loadTickets();
        }).catch(function (e) {
          msg("dmsg", e.message);
          btn.disabled = false;
        });
      };

      Array.prototype.forEach.call($("detail").querySelectorAll("[data-set]"), function (b) {
        b.onclick = function () {
          LA.api("/admin/api/ticket/" + encodeURIComponent(t.id) + "/status", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ status: b.getAttribute("data-set") }),
          }).then(function () { openTicket(t.id); loadTickets(); })
            .catch(function (e) { msg("dmsg", e.message); });
        };
      });
    }).catch(function (e) {
      if (e.auth) return;
      alert(e.message);
    });
  }

  /* ------------------------------ 筛选 ------------------------------ */

  $("searchBtn").onclick = function () {
    state.q = $("fq").value.trim();
    state.page = 1;
    loadTickets();
  };
  $("fq").onkeydown = function (e) {
    if (e.key === "Enter") $("searchBtn").click();
  };
  $("fStatus").onchange = function () {
    state.status = this.value;
    state.page = 1;
    loadTickets();
  };
  $("prevBtn").onclick = function () {
    if (state.page > 1) { state.page--; loadTickets(); }
  };
  $("nextBtn").onclick = function () {
    if (state.page * 20 < state.total) { state.page++; loadTickets(); }
  };

  LA.boot({ ready: loadTickets });
})();
