/*
 * Loon 3.5.0+ response script
 * Injects a small page-side observer into Google Search HTML. It only acts on
 * modal/overlay UI that promotes Chrome, leaving ordinary search results alone.
 */

(function () {
  "use strict";

  var RESPONSE_MARKER = "data-loon-google-chrome-prompt-blocker";
  var body = $response && typeof $response.body === "string" ? $response.body : "";
  var headers = ($response && $response.headers) || {};

  if (!body || !/<(?:html|head|body)\b/i.test(body) || body.indexOf(RESPONSE_MARKER) !== -1) {
    $done({});
    return;
  }

  var contentType = "";
  Object.keys(headers).some(function (key) {
    if (key.toLowerCase() === "content-type") {
      contentType = String(headers[key]);
      return true;
    }
    return false;
  });

  if (contentType && !/(?:text\/html|application\/xhtml\+xml)/i.test(contentType)) {
    $done({});
    return;
  }

  function pageBlocker() {
    "use strict";

    var WINDOW_MARKER = "__loonGoogleChromePromptBlockerV1__";
    if (window[WINDOW_MARKER]) return;
    window[WINDOW_MARKER] = true;

    var chromeDestination = /(?:apps\.apple\.com|itunes\.apple\.com)\/[^?#]*\/id535886823\b|(?:^|\.)google\.com\/chrome(?:\/|\?|#|$)|g\.co\/(?:chrome|ioschrome)\b|googlechrome/i;
    var chromePromptText = /(?:get|download|install|try|use|open|switch|continue|search|browse)[\s\S]{0,48}(?:google\s*)?chrome|(?:google\s*)?chrome[\s\S]{0,48}(?:browser|app|download|install|try|use|open|switch)|(?:下载|下載|安装|安裝|获取|獲取|试用|試用|使用|改用|切换|切換|打开|開啟|继续|繼續)[\s\S]{0,28}(?:谷歌\s*)?chrome|(?:谷歌\s*)?chrome[\s\S]{0,28}(?:浏览器|瀏覽器|应用|應用|下载|下載|安装|安裝|打开|開啟|使用)/i;
    var dismissText = /^(?:stay(?:\s+here|\s+on\s+safari)?|continue(?:\s+with|\s+in|\s+on)?\s+safari|not\s+now|no\s+thanks|dismiss|close|cancel|留在\s*safari|继续使用\s*safari|繼續使用\s*safari|暂不|暫不|不用了|不，谢谢|不，謝謝|关闭|關閉|取消)$/i;
    var scheduled = false;

    function normalizedText(node) {
      return String((node && (node.innerText || node.textContent)) || "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 1200);
    }

    function isChromeDestination(node) {
      if (!node || !node.getAttribute) return false;
      var href = node.getAttribute("href") || node.getAttribute("data-href") || "";
      return chromeDestination.test(href);
    }

    function isModalRole(node) {
      if (!node || !node.getAttribute) return false;
      var role = (node.getAttribute("role") || "").toLowerCase();
      return role === "dialog" || role === "alertdialog" || node.getAttribute("aria-modal") === "true";
    }

    function overlayScore(node) {
      if (!node || node === document.body || node === document.documentElement) return -100;

      var text = normalizedText(node);
      if (!chromePromptText.test(text)) return -100;

      var score = isModalRole(node) ? 8 : 0;
      var style;
      var rect;
      try {
        style = window.getComputedStyle(node);
        rect = node.getBoundingClientRect();
      } catch (_) {
        return score;
      }

      if (style.position === "fixed") score += 6;
      else if (style.position === "sticky") score += 3;

      var zIndex = parseInt(style.zIndex, 10);
      if (isFinite(zIndex) && zIndex >= 10) score += 2;

      if (rect.width >= window.innerWidth * 0.55) score += 1;
      if (rect.height >= 70) score += 1;
      if (rect.top <= 80 || rect.bottom >= window.innerHeight - 80) score += 1;
      if (node.querySelector("button,[role='button'],a[href]")) score += 2;
      if (/safari|not now|no thanks|暂不|暫不|取消|不用了/i.test(text)) score += 3;

      return score;
    }

    function findOverlay(start) {
      var node = start;
      var best = null;
      var bestScore = -100;

      for (var depth = 0; node && depth < 10; depth += 1, node = node.parentElement) {
        if (node === document.body || node === document.documentElement) break;
        var score = overlayScore(node);
        if (score > bestScore) {
          best = node;
          bestScore = score;
        }
      }

      return bestScore >= 7 ? best : null;
    }

    function expandToBackdrop(node) {
      var chosen = node;
      var parent = node && node.parentElement;

      for (var depth = 0; parent && depth < 3; depth += 1, parent = parent.parentElement) {
        if (parent === document.body || parent === document.documentElement) break;
        try {
          var style = window.getComputedStyle(parent);
          var rect = parent.getBoundingClientRect();
          var coversViewport = rect.width >= window.innerWidth * 0.9 && rect.height >= window.innerHeight * 0.75;
          if (style.position === "fixed" && coversViewport && chromePromptText.test(normalizedText(parent))) {
            chosen = parent;
          }
        } catch (_) {}
      }

      return chosen;
    }

    function restorePage() {
      [document.documentElement, document.body].forEach(function (node) {
        if (!node || !node.style) return;
        node.style.removeProperty("overflow");
        node.style.removeProperty("overflow-y");
      });

      document.querySelectorAll("[inert]").forEach(function (node) {
        node.removeAttribute("inert");
      });
    }

    function removeOverlay(node) {
      if (!node || !node.isConnected) return;
      var target = expandToBackdrop(node);
      target.remove();
      restorePage();
    }

    function tryDismissGracefully(overlay) {
      var controls = overlay.querySelectorAll("button,[role='button'],a");

      for (var index = 0; index < controls.length; index += 1) {
        var control = controls[index];
        var text = normalizedText(control).toLowerCase();
        if (!isChromeDestination(control) && dismissText.test(text)) {
          if (control.getAttribute("data-loon-dismissed") === "1") return true;
          control.setAttribute("data-loon-dismissed", "1");
          control.click();
          window.setTimeout(function () {
            removeOverlay(overlay);
          }, 120);
          return true;
        }
      }

      return false;
    }

    function inspect() {
      scheduled = false;
      var candidates = document.querySelectorAll("[role='dialog'],[role='alertdialog'],[aria-modal='true'],a[href],button,[role='button']");

      for (var index = 0; index < candidates.length; index += 1) {
        var candidate = candidates[index];
        var text = normalizedText(candidate);
        var strongSignal = isChromeDestination(candidate) || chromePromptText.test(text);
        if (!strongSignal) continue;

        var overlay = findOverlay(candidate);
        if (!overlay) continue;

        if (!tryDismissGracefully(overlay)) removeOverlay(overlay);
      }
    }

    function scheduleInspect() {
      if (scheduled) return;
      scheduled = true;
      window.requestAnimationFrame(inspect);
    }

    scheduleInspect();
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", scheduleInspect, { once: true });
    }

    new MutationObserver(scheduleInspect).observe(document.documentElement, {
      childList: true,
      subtree: true
    });
  }

  var nonceMatch = body.match(/<script\b[^>]*\bnonce\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
  var nonce = nonceMatch ? nonceMatch[1] || nonceMatch[2] || nonceMatch[3] || "" : "";
  var nonceAttribute = nonce ? ' nonce="' + nonce.replace(/&/g, "&amp;").replace(/"/g, "&quot;") + '"' : "";
  var injectedScript = "<script " + RESPONSE_MARKER + '=\"1\"' + nonceAttribute + ">;(\n" + pageBlocker.toString() + "\n)();<\/script>";
  var modifiedBody = body;

  if (/<head\b[^>]*>/i.test(modifiedBody)) {
    modifiedBody = modifiedBody.replace(/<head\b[^>]*>/i, function (match) {
      return match + injectedScript;
    });
  } else if (/<body\b[^>]*>/i.test(modifiedBody)) {
    modifiedBody = modifiedBody.replace(/<body\b[^>]*>/i, function (match) {
      return match + injectedScript;
    });
  } else {
    $done({});
    return;
  }

  var outputHeaders = {};
  Object.keys(headers).forEach(function (key) {
    if (key.toLowerCase() !== "content-length") outputHeaders[key] = headers[key];
  });

  $done({
    response: {
      status: $response.status,
      headers: outputHeaders,
      body: modifiedBody
    }
  });
})();

