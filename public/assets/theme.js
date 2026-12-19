/* LyricAlign — 亮色 / 暗色主题切换。
   在 <head> 里同步加载：先写 html[data-theme]，再让样式首屏生效，避免闪一下。
   首次访问跟随系统 prefers-color-scheme；手动切换后记在 localStorage（la-theme）。 */
(function () {
  "use strict";

  var KEY = "la-theme";
  var root = document.documentElement;
  var media = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  var reduce = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  var animTimer = 0;

  function stored() {
    try {
      var v = localStorage.getItem(KEY);
      return v === "dark" || v === "light" ? v : "";
    } catch (e) { return ""; }
  }
  function preferred() {
    return stored() || (media && media.matches ? "dark" : "light");
  }
  function current() {
    return root.dataset.theme === "dark" ? "dark" : "light";
  }
  function label(theme) {
    var en = root.dataset.lang === "en";
    if (en) return theme === "dark" ? "Switch to light mode" : "Switch to dark mode";
    return theme === "dark" ? "切换到亮色模式" : "切换到暗色模式";
  }
  function sync() {
    var t = current();
    var btns = document.querySelectorAll(".theme-toggle");
    for (var i = 0; i < btns.length; i++) {
      btns[i].title = label(t);
      btns[i].setAttribute("aria-label", label(t));
    }
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", t === "dark" ? "#0f1115" : "#ffffff");
  }
  /* 临时开启颜色过渡：只在真正切换主题时调用，首屏加载不加类。 */
  function animate() {
    if ((reduce && reduce.matches) || !root.classList) return;
    root.classList.add("theme-anim");
    clearTimeout(animTimer);
    animTimer = setTimeout(function () { root.classList.remove("theme-anim"); }, 420);
  }
  function apply(theme, animateChange) {
    if (animateChange && theme !== current()) animate();
    root.dataset.theme = theme;
    sync();
  }
  function toggle() {
    var next = current() === "dark" ? "light" : "dark";
    try { localStorage.setItem(KEY, next); } catch (e) {}
    apply(next, true);
  }

  apply(preferred());

  document.addEventListener("click", function (ev) {
    var t = ev.target;
    var btn = t && t.closest ? t.closest(".theme-toggle") : null;
    if (btn) toggle();
  });
  document.addEventListener("DOMContentLoaded", sync);

  if (window.MutationObserver) {
    new MutationObserver(sync).observe(root, {
      attributes: true,
      attributeFilter: ["data-lang", "data-theme"],
    });
  }
  if (media) {
    var onScheme = function () { if (!stored()) apply(preferred(), true); };
    if (media.addEventListener) media.addEventListener("change", onScheme);
    else if (media.addListener) media.addListener(onScheme);
  }
  window.addEventListener("storage", function (ev) {
    if (ev.key === KEY && (ev.newValue === "dark" || ev.newValue === "light")) {
      apply(ev.newValue, true);
    }
  });
})();
