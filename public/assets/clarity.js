/* Microsoft Clarity — project zs112wpybt.
 * 只在生产域名加载；localhost / 预览域名不跟踪。
 * CSP 在 public/_headers 里放行 https://*.clarity.ms 与 https://c.bing.com。
 */
(function () {
  "use strict";
  var host = String(location.hostname || "").toLowerCase();
  if (host !== "lyricsstudio.live" && host !== "www.lyricsstudio.live") return;

  (function (c, l, a, r, i, t, y) {
    c[a] = c[a] || function () { (c[a].q = c[a].q || []).push(arguments); };
    t = l.createElement(r);
    t.async = 1;
    t.src = "https://www.clarity.ms/tag/" + i;
    y = l.getElementsByTagName(r)[0];
    y.parentNode.insertBefore(t, y);
  })(window, document, "clarity", "script", "zs112wpybt");
})();
