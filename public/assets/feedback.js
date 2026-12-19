/* 反馈页：提交 + 凭工单号查询。无依赖。 */
(function () {
  var LANG_KEY = "la-lang";
  var ALLOW_EXT = [".log", ".txt", ".json", ".jsonl", ".csv", ".tsv", ".yaml", ".yml", ".ini", ".cfg", ".conf", ".md"];
  var MAX_FILES = 3, MAX_EACH = 2 * 1024 * 1024;

  /* ---- 语言 ---- */
  function isEn() { return document.documentElement.dataset.lang === "en"; }
  function L(zh, en) { return isEn() ? en : zh; }
  function setLang(l) {
    document.documentElement.dataset.lang = l;
    document.documentElement.lang = l === "en" ? "en" : "zh";
    var b = document.getElementById("langBtn");
    if (b) b.textContent = l === "en" ? "中文" : "EN";
    try { localStorage.setItem(LANG_KEY, l); } catch (e) {}
  }
  function initLang() {
    var q = new URLSearchParams(location.search).get("lang");
    var l = q || (function () { try { return localStorage.getItem(LANG_KEY); } catch (e) { return null; } })()
      || ((navigator.language || "zh").toLowerCase().indexOf("zh") === 0 ? "zh" : "en");
    setLang(l);
    var b = document.getElementById("langBtn");
    if (b) b.onclick = function () {
      setLang(document.documentElement.dataset.lang === "en" ? "zh" : "en");
    };
  }

  /* ---- tab ---- */
  function initTabs() {
    var btns = document.querySelectorAll(".tabs button");
    btns.forEach(function (b) {
      b.onclick = function () {
        btns.forEach(function (x) { x.classList.toggle("on", x === b); });
        var t = b.dataset.tab;
        document.getElementById("pane-new").style.display = t === "new" ? "" : "none";
        document.getElementById("pane-lookup").style.display = t === "lookup" ? "" : "none";
        if (t === "lookup") document.getElementById("qid").focus();
      };
    });
  }

  /* ---- 附件 ---- */
  var picked = [];
  function fmtSize(n) {
    return n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KB" : (n / 1048576).toFixed(1) + " MB";
  }
  function extOf(name) {
    var i = name.lastIndexOf(".");
    return i >= 0 ? name.slice(i).toLowerCase() : "";
  }
  function renderFiles() {
    var ul = document.getElementById("files");
    ul.innerHTML = "";
    picked.forEach(function (f, i) {
      var li = document.createElement("li");
      var n = document.createElement("span"); n.className = "n"; n.textContent = f.name;
      var s = document.createElement("span"); s.className = "s"; s.textContent = fmtSize(f.size);
      var x = document.createElement("button"); x.type = "button"; x.textContent = "×";
      x.title = L("移除附件", "Remove attachment");
      x.setAttribute("aria-label", x.title);
      x.onclick = function () { picked.splice(i, 1); renderFiles(); };
      li.appendChild(n); li.appendChild(s); li.appendChild(x);
      ul.appendChild(li);
    });
  }
  function addFiles(list) {
    var errs = [];
    for (var i = 0; i < list.length; i++) {
      var f = list[i];
      if (picked.length >= MAX_FILES) { errs.push(L("最多 " + MAX_FILES + " 个附件", "At most " + MAX_FILES + " attachments")); break; }
      if (ALLOW_EXT.indexOf(extOf(f.name)) < 0) { errs.push(f.name + L("：只接受文本日志", ": text logs only")); continue; }
      if (f.size > MAX_EACH) { errs.push(f.name + L("：超过 2 MB", ": over 2 MB")); continue; }
      if (picked.some(function (p) { return p.name === f.name && p.size === f.size; })) continue;
      picked.push(f);
    }
    renderFiles();
    if (errs.length) showMsg("msg", errs.join(L("；", "; ")), "err");
    else hideMsg("msg");
  }
  function initDrop() {
    var drop = document.getElementById("drop"), input = document.getElementById("file");
    drop.onclick = function () { input.click(); };
    drop.onkeydown = function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input.click(); } };
    input.onchange = function () { addFiles(input.files); input.value = ""; };
    ["dragenter", "dragover"].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add("over"); });
    });
    ["dragleave", "drop"].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove("over"); });
    });
    drop.addEventListener("drop", function (e) {
      if (e.dataTransfer && e.dataTransfer.files) addFiles(e.dataTransfer.files);
    });
    // 整页拖入不让浏览器跳走
    ["dragover", "drop"].forEach(function (ev) {
      window.addEventListener(ev, function (e) { e.preventDefault(); });
    });
  }

  /* ---- 提示 ---- */
  function showMsg(id, text, kind) {
    var el = document.getElementById(id);
    el.textContent = text;
    el.className = "msg show " + (kind || "ok");
  }
  function hideMsg(id) {
    var el = document.getElementById(id);
    el.className = "msg";
  }

  /* ---- 提交 ---- */
  var SERVER_EN = {
    rate_limited: "Too many submissions — try again later",
    subject_short: "Subject needs at least 3 characters",
    body_short: "Details need at least 10 characters",
    bad_contact: "Invalid email address",
    too_many_files: "At most 3 attachments",
    too_large: "Attachments exceed 5 MB in total",
    bad_form: "Could not read the form — try again",
    bad_content_type: "Form submission required",
    not_found: "No ticket with that number — check the ID",
    bad_id: "Invalid ticket number",
  };
  function serverMsg(j, fallback) {
    if (isEn() && j && j.code && SERVER_EN[j.code]) return SERVER_EN[j.code];
    return (j && j.message) || L("请求失败", fallback || "Request failed");
  }

  function initForm() {
    var form = document.getElementById("f");
    form.onsubmit = function (e) {
      e.preventDefault();
      hideMsg("msg");
      var subject = document.getElementById("subject").value.trim();
      var body = document.getElementById("body").value.trim();
      var contact = document.getElementById("contact").value.trim();
      if (subject.length < 3) return showMsg("msg", L("标题至少 3 个字", "Subject needs at least 3 characters"), "err");
      if (body.length < 10) return showMsg("msg", L("内容至少 10 个字", "Details need at least 10 characters"), "err");
      if (contact && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(contact)) return showMsg("msg", L("邮箱格式不对", "Invalid email address"), "err");

      var fd = new FormData();
      fd.append("kind", form.querySelector('input[name="kind"]:checked').value);
      fd.append("subject", subject);
      fd.append("body", body);
      if (contact) fd.append("contact", contact);
      fd.append("website", form.querySelector('input[name="website"]').value);
      fd.append("platform", "web");
      picked.forEach(function (f) { fd.append("files", f, f.name); });

      var btn = document.getElementById("submitBtn");
      btn.disabled = true;

      fetch("/api/tickets", { method: "POST", body: fd })
        .then(function (r) { return r.json().then(function (j) { return { s: r.status, j: j }; }); })
        .then(function (res) {
          if (!res.j.ok) throw new Error(serverMsg(res.j, "Submission failed"));
          document.getElementById("tid").textContent = res.j.id;
          document.getElementById("viewBtn").href = "ticket.html?id=" + encodeURIComponent(res.j.id);
          form.style.display = "none";
          document.getElementById("done").style.display = "";
        })
        .catch(function (err) {
          showMsg("msg", err.message || L("网络出错，稍后再试", "Network error — try again later"), "err");
          btn.disabled = false;
        });
    };

    document.getElementById("copyBtn").onclick = function () {
      var id = document.getElementById("tid").textContent;
      navigator.clipboard && navigator.clipboard.writeText(id);
      var b = this, old = b.innerHTML;
      b.textContent = L("已复制", "Copied");
      setTimeout(function () { b.innerHTML = old; }, 1500);
    };
  }

  /* ---- 查询 ---- */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function fmtTime(ms) {
    var d = new Date(ms);
    var p = function (n) { return String(n).padStart(2, "0"); };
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
  function pick(map, key) {
    var v = map[key];
    return v ? L(v[0], v[1]) : (key || "");
  }

  function renderTicket(t) {
    var html = "";
    html += '<div class="glass" style="padding:22px;margin-top:18px">';
    html += '<div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:baseline">';
    html += '<div class="ticket-id">' + esc(t.id) + "</div>";
    html += '<span class="badge-s ' + esc(t.status) + '">' + esc(pick(STATUS, t.status)) + "</span></div>";
    html += '<p style="color:var(--dim2);font-size:13px;margin:8px 0 16px">' + esc(pick(KIND, t.kind)) + " · " + fmtTime(t.created_at) + "</p>";
    html += '<h3 style="font-size:17px;margin:0 0 10px">' + esc(t.subject) + "</h3>";
    html += '<div style="white-space:pre-wrap;line-height:1.75;font-size:14px">' + esc(t.body) + "</div>";
    if (t.attachments && t.attachments.length) {
      html += '<div style="margin-top:14px"><div style="font-size:12px;color:var(--dim2);margin-bottom:6px">' + L("附件", "Attachments") + "</div>";
      t.attachments.forEach(function (a, i) {
        html += '<a class="btn" style="margin:0 8px 8px 0;padding:6px 12px;font-size:13px" href="/api/ticket/' +
          encodeURIComponent(t.id) + "/att/" + i + '">' + esc(a.name) + "</a>";
      });
      html += "</div>";
    }
    html += "</div>";

    html += '<h3 style="font-size:16px;margin:24px 0 6px">' + L("回复", "Replies") + "</h3>";
    if (!t.replies || !t.replies.length) {
      html += '<p style="color:var(--dim2);font-size:14px">' + L("还没有回复。", "No replies yet.") + "</p>";
    } else {
      t.replies.forEach(function (r) {
        html += '<div class="reply ' + (r.author === "admin" ? "admin" : "") + '">';
        html += '<div class="who">' + (r.author === "admin" ? "LyricAlign" : L("你", "You")) + " · " + fmtTime(r.created_at) + "</div>";
        html += '<div class="txt">' + esc(r.body) + "</div></div>";
      });
    }
    return html;
  }

  function initLookup() {
    var btn = document.getElementById("lookBtn");
    var input = document.getElementById("qid");
    function go() {
      var id = input.value.trim().toUpperCase();
      hideMsg("qmsg");
      document.getElementById("qresult").innerHTML = "";
      if (!/^LA-\d{6}-[A-Z0-9]{4,8}$/.test(id)) {
        return showMsg("qmsg", L("工单号格式像 LA-261212-ABCD2345", "Ticket IDs look like LA-261212-ABCD2345"), "err");
      }
      btn.disabled = true;
      fetch("/api/ticket/" + encodeURIComponent(id))
        .then(function (r) { return r.json().then(function (j) { return { s: r.status, j: j }; }); })
        .then(function (res) {
          if (!res.j.ok) throw new Error(serverMsg(res.j, "Not found"));
          document.getElementById("qresult").innerHTML = renderTicket(res.j.ticket);
        })
        .catch(function (e) { showMsg("qmsg", e.message, "err"); })
        .finally(function () { btn.disabled = false; });
    }
    btn.onclick = go;
    input.onkeydown = function (e) { if (e.key === "Enter") go(); };
  }

  document.addEventListener("DOMContentLoaded", function () {
    initLang(); initTabs(); initDrop(); initForm(); initLookup();
  });
})();
