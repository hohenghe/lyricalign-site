(function () {
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function fmtTime(ms) {
    var d = new Date(ms), p = function (n) { return String(n).padStart(2, "0"); };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }
  var KIND = { bug: "问题反馈", idea: "功能建议", license: "授权 / 购买", other: "其他" };
  var STATUS = { open: "处理中", replied: "已回复", closed: "已关闭" };

  function setLang(l) {
    document.documentElement.dataset.lang = l;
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
    h += '<span class="badge-s ' + esc(t.status) + '">' + esc(STATUS[t.status] || t.status) + "</span></div>";
    h += '<p style="color:var(--dim2);font-size:13px;margin:8px 0 18px">' +
      esc(KIND[t.kind] || t.kind) + " · " + fmtTime(t.created_at) +
      (t.platform ? " · " + esc(t.platform) : "") + "</p>";
    h += '<h2 style="font-size:18px;margin:0 0 12px">' + esc(t.subject) + "</h2>";
    h += '<div style="white-space:pre-wrap;line-height:1.75;font-size:14px">' + esc(t.body) + "</div>";
    if (t.attachments && t.attachments.length) {
      h += '<div style="margin-top:16px"><div style="font-size:12px;color:var(--dim2);margin-bottom:6px">附件</div>';
      t.attachments.forEach(function (a, i) {
        h += '<a class="btn" style="margin:0 8px 8px 0;padding:6px 12px;font-size:13px" href="/api/ticket/' +
          encodeURIComponent(t.id) + "/att/" + i + '">' + esc(a.name) + "</a>";
      });
      h += "</div>";
    }
    h += "</div>";

    h += '<h3 style="font-size:16px;margin:26px 0 10px">回复</h3>';
    if (!t.replies || !t.replies.length) {
      h += '<p style="color:var(--dim2);font-size:14px">还没有回复，请稍后再来看。</p>';
    } else {
      t.replies.forEach(function (r) {
        h += '<div class="reply ' + (r.author === "admin" ? "admin" : "") + '">';
        h += '<div class="who">' + (r.author === "admin" ? "LyricAlign" : "你") + " · " + fmtTime(r.created_at) + "</div>";
        h += '<div class="txt">' + esc(r.body) + "</div></div>";
      });
    }
    document.getElementById("out").innerHTML = h;
  }

  document.addEventListener("DOMContentLoaded", function () {
    setLang((navigator.language || "zh").toLowerCase().indexOf("zh") === 0 ? "zh" : "en");
    var id = (new URLSearchParams(location.search).get("id") || "").trim().toUpperCase();
    if (!/^LA-\d{6}-[A-Z0-9]{4,8}$/.test(id)) { msg("工单号格式不对"); return; }
    fetch("/api/ticket/" + encodeURIComponent(id))
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j.ok) throw new Error(j.message || "查不到这个工单");
        render(j.ticket);
      })
      .catch(function (e) { msg(e.message); });
  });
})();
