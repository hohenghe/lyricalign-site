/* LyricAlign site — 3 KB, no dependencies.
   1) 中英切换：<html data-lang> + localStorage + ?lang=
   2) 下载页：读 versions.json 渲染版本表
   3) 复制 SHA-256
*/
(function () {
  "use strict";

  var KEY = "la-lang";
  var titleEl = document.querySelector("title");
  var zhTitle = titleEl ? titleEl.textContent.trim() : "";
  var enTitle = titleEl ? (titleEl.getAttribute("data-en") || "") : "";

  function detect() {
    var q = new URLSearchParams(location.search).get("lang");
    if (q === "en" || q === "zh") return q;
    try {
      var s = localStorage.getItem(KEY);
      if (s === "en" || s === "zh") return s;
    } catch (e) {}
    var nav = (navigator.language || "zh").toLowerCase();
    return nav.indexOf("zh") === 0 ? "zh" : "en";
  }

  function apply(lang, remember) {
    var root = document.documentElement;
    root.dataset.lang = lang;
    root.lang = lang === "en" ? "en" : "zh-CN";
    if (titleEl) document.title = lang === "en" && enTitle ? enTitle : zhTitle;

    var btn = document.getElementById("langBtn");
    if (btn) {
      btn.textContent = lang === "en" ? "中文" : "EN";
      btn.setAttribute("aria-label", lang === "en" ? "切换到中文" : "Switch to English");
    }
    if (remember) {
      try { localStorage.setItem(KEY, lang); } catch (e) {}
    }
  }

  var cur = detect();
  apply(cur, false);

  document.addEventListener("click", function (ev) {
    var t = ev.target;
    if (t && t.id === "langBtn") {
      cur = cur === "zh" ? "en" : "zh";
      apply(cur, true);
    }
  });

  /* ---------- 下载页 ---------- */
  var list = document.getElementById("verList");
  var latestName = document.getElementById("dlName");
  var latestSize = document.getElementById("dlSize");
  var latestBtn = document.getElementById("dlBtn");
  var latestHash = document.getElementById("dlHash");

  function fmtSize(bytes) {
    if (!bytes) return "—";
    var mb = bytes / 1048576;
    return (mb >= 10 ? mb.toFixed(1) : mb.toFixed(2)) + " MB";
  }

  function dlUrl(base, name) {
    return String(base).replace(/\/+$/, "") + "/" + name;
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function notesHtml(notesZh, notesEn) {
    var zh = notesZh || notesEn || "";
    var en = notesEn || notesZh || "";
    return '<span class="zh block">' + esc(zh) + '</span>' +
           '<span class="en block">' + esc(en) + '</span>';
  }

  function render(v) {
    var base = v.dl_base || "dl";
    var pending = /REPLACE/i.test(base);

    if (latestName) latestName.textContent = v.file;
    ["winName", "winName2"].forEach(function (id) {
      var el = document.getElementById(id);
      if (el && v.file) el.textContent = v.file;
    });
    if (latestSize) {
      latestSize.innerHTML =
        '<span class="zh">' + fmtSize(v.size) + " · " + v.date + "</span>" +
        '<span class="en">' + fmtSize(v.size) + " · " + v.date + "</span>";
    }
    ["winSize", "winSize2"].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.textContent = fmtSize(v.size);
    });
    var latest = (v.all && v.all[0]) || v;
    var latestNotes = latest.notes_zh || latest.notes || v.notes_zh || v.notes || "";
    var latestNotesEn = latest.notes_en || latest.notes_zh || latest.notes ||
                        v.notes_en || v.notes_zh || v.notes || latestNotes;
    Array.prototype.forEach.call(document.querySelectorAll("[data-latest-notes]"), function (el) {
      el.innerHTML =
        '<span class="ver-tip-file">' + esc(v.file || "") + '</span>' +
        notesHtml(latestNotes, latestNotesEn);
    });
    if (latestBtn) {
      if (pending) {
        latestBtn.removeAttribute("href");
        latestBtn.setAttribute("aria-disabled", "true");
        latestBtn.classList.add("is-pending");
      } else {
        latestBtn.href = dlUrl(base, v.file);
        latestBtn.setAttribute("download", "");
      }
    }
    var hint = document.getElementById("dlPending");
    if (hint) hint.hidden = !pending;
    if (latestHash) latestHash.textContent = v.sha256 || "—";

    if (!list) return;
    var html = "";
    (v.all || [v]).forEach(function (it) {
      var name = it.file || ("LyricAlign-Setup-" + String(it.version).replace(/^v/, "") + ".exe");
      var nzh = it.notes_zh || it.notes || "";
      var nen = it.notes_en || it.notes_zh || it.notes || "";
      html +=
        '<tr><td><span class="ver-tip" tabindex="0"><code>' + esc(it.version) + '</code>' +
        '<span class="ver-name">' + esc(name) + '</span>' +
        '<span class="ver-tip-panel">' +
        '<span class="ver-tip-file">' + esc(name) + '</span>' +
        notesHtml(nzh, nen) + '</span></span></td>' +
        "<td>" + esc(it.date) + "</td>" +
        "<td>" + fmtSize(it.size) + "</td>" +
        '<td><a href="' + (pending ? "#" : dlUrl(base, name)) + '"' +
        (pending ? ' aria-disabled="true" class="is-pending"' : ' download') + '>' +
        '<span class="zh">' + (pending ? "暂不可下载" : "下载") + '</span>' +
        '<span class="en">' + (pending ? "Unavailable" : "Download") + '</span></a></td>' +
        "<td class=\"muted\" style=\"font-family:var(--mono);font-size:12px\">" +
        esc((it.sha256 || "").slice(0, 16)) + "…</td></tr>";
    });
    list.innerHTML = html;
  }

  fetch("versions.json", { cache: "no-store" })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (data) {
      if (!data) return;
      if (Array.isArray(data)) render({ all: data, file: data[0].file, size: data[0].size, date: data[0].date, sha256: data[0].sha256, dl_base: "" });
      else render(data);
    })
    .catch(function () { /* 静态预览时没有服务端，忽略 */ });
})();
