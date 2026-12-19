(function () {
  function isEn() { return document.documentElement.dataset.lang === "en"; }
  function L(zh, en) { return isEn() ? en : zh; }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function fmtTime(ms) {
    var d = new Date(ms), p = function (n) { return String(n).padStart(2, "0"); };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }
  var KIND = {
    bug: ["问题反馈", "Bug"],
    idea: ["功能建议", "Idea"],
    license: ["授权 / 购买", "License"],
    other: ["其他", "Other"],
  };
  var STATUS = {
    open: ["处理中", "Open"],
    replied: ["已回复", "Replied"],
    closed: ["已关闭", "Closed"],
  };
  var SERVER_EN = {
    not_found: "No ticket with that number — check the ID",
    bad_id: "Invalid ticket number",
    rate_limited: "Too many lookups — try again in 10 minutes",
  };
  function pick(map, key) {
    var v = map[key];
    return v ? L(v[0], v[1]) : (key || "");
  }
  function platformLabel(p) {
    if (!p) return "";
    if (String(p).toLowerCase() === "web") return L("网页", "Web");
    return String(p);
  }

  function setLang(l) {
    document.documentElement.dataset.lang = l;
    document.documentElement.lang = l === "en" ? "en" : "zh-CN";
    var b = document.getElementById("langBtn");
    if (b) { b.textContent = l === "en" ? "中文" : "EN"; b.onclick = function () { setLang(l === "en" ? "zh" : "en"); }; }
  }

  function msg(t, kind) {
    var el = document.getElementById("msg");
    el.textContent = t;
    el.className = "msg show " + (kind || "err");
  }

  function render(t) {
    var h = "";
    h += '<div class="glass" style="padding:24px">';
    h += '<div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:baseline">';
    h += '<div class="ticket-id">' + esc(t.id) + "</div>";
    h += '<span class="badge-s ' + esc(t.status) + '">' + esc(pick(STATUS, t.status)) + "</span></div>";
    h += '<p style="color:var(--dim2);font-size:13px;margin:8px 0 18px">' +
      esc(pick(KIND, t.kind)) + " · " + fmtTime(t.created_at) +
      (t.platform ? " · " + esc(platformLabel(t.platform)) : "") + "</p>";
    h += '<h2 style="font-size:18px;margin:0 0 12px">' + esc(t.subject) + "</h2>";
    h += '<div style="white-space:pre-wrap;line-height:1.75;font-size:14px">' + esc(t.body) + "</div>";
    if (t.attachments && t.attachments.length) {
      h += '<div style="margin-top:16px"><div style="font-size:12px;color:var(--dim2);margin-bottom:6px">' + L("附件", "Attachments") + "</div>";
      t.attachments.forEach(function (a, i) {
        h += '<a class="btn" style="margin:0 8px 8px 0;padding:6px 12px;font-size:13px" href="/api/ticket/' +
          encodeURIComponent(t.id) + "/att/" + i + '">' + esc(a.name) + "</a>";
      });
      h += "</div>";
    }
    h += "</div>";

    h += '<h3 style="font-size:16px;margin:26px 0 10px">' + L("回复", "Replies") + "</h3>";
    if (!t.replies || !t.replies.length) {
      h += '<p style="color:var(--dim2);font-size:14px">' + L("还没有回复。", "No replies yet.") + "</p>";
    } else {
      t.replies.forEach(function (r) {
        h += '<div class="reply ' + (r.author === "admin" ? "admin" : "") + '">';
        h += '<div class="who">' + (r.author === "admin" ? "LyricAlign" : L("你", "You")) + " · " + fmtTime(r.created_at) + "</div>";
        h += '<div class="txt">' + esc(r.body) + "</div></div>";
      });
    }
    document.getElementById("out").innerHTML = h;
  }

  document.addEventListener("DOMContentLoaded", function () {
    var saved = null;
    try { saved = localStorage.getItem("la-lang"); } catch (e) {}
    setLang(saved === "en" || saved === "zh" ? saved
      : ((navigator.language || "zh").toLowerCase().indexOf("zh") === 0 ? "zh" : "en"));
    var id = (new URLSearchParams(location.search).get("id") || "").trim().toUpperCase();
    if (!/^LA-\d{6}-[A-Z0-9]{4,8}$/.test(id)) { msg(L("工单号格式不对", "Invalid ticket number")); return; }
    fetch("/api/ticket/" + encodeURIComponent(id))
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j.ok) {
          var t = isEn() && j.code && SERVER_EN[j.code] ? SERVER_EN[j.code]
            : (j.message || L("查不到这个工单", "Ticket not found"));
          throw new Error(t);
        }
        render(j.ticket);
      })
      .catch(function (e) { msg(e.message); });
  });
})();
