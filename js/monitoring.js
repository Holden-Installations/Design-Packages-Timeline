/*!
 * monitoring.js v1.1.0 - error monitoring for Holden monday.com custom views.
 *
 * What it reports (agreed scope), to the central Error Ingest workflow:
 *   - Crash            uncaught JavaScript errors                       (critical)
 *   - Load failure     the app could not load or draw its data          (critical)
 *   - API limit        monday rate limit / complexity budget            (critical)
 *   - API error        timeouts, server errors, permissions, network    (error)
 *   - Unhandled error  a failed background operation nobody handled     (error)
 * It does NOT report data-quality warnings, general console messages,
 * monday's own background errors, or browser-extension noise.
 *
 * How to use it - in index.html, BEFORE the app's own scripts:
 *   <script src="js/monitoring.js" data-app="Design Packages Timeline"></script>
 * Optional attributes: data-environment="test" (staging builds), data-webhook="..."
 *
 * In the app's JavaScript (see AppMonitoring below):
 *   AppMonitoring.attach(monday);                                   // once, after creating the SDK
 *   return AppMonitoring.wrapApiCall(monday.api(query, options));   // around the monday API call
 *   AppMonitoring.reportLoadFailure(err, "Couldn't load packages"); // in the load catch block
 *   AppMonitoring.reportApiFailure(err);   // alternative to wrapApiCall for apps that RETRY API calls:
 *                                          // call it once, when the retries are used up
 *
 * If this file fails to load, the app must keep working - see the safe
 * fallback line in the instructions that come with it.
 */
(function () {
  "use strict";

  var script = document.currentScript || document.querySelector("script[data-app]");
  function attr(name, fallback) {
    return (script && script.getAttribute(name)) || fallback;
  }

  var CONFIG = {
    webhookUrl: attr("data-webhook", "https://holdenworkflows.app.n8n.cloud/webhook/custom_app_error_handling"),
    secret: "custom_error_handling",
    app: attr("data-app", "Unknown app"),
    environment: attr("data-environment", "production"),
    throttleMs: 60000, // the same message is sent at most once a minute
    maxPerSession: 10, // hard cap per page load, so a loop can never flood the webhook
  };

  var context = { accountId: null, boardId: null };
  var recentlyReported = {};
  var reportsThisSession = 0;

  // Things that look like errors but say nothing about this app.
  var NOISE_PATTERNS = [
    /BigBrain/i, /track event/i, // monday's own analytics failing to phone home
    /ResizeObserver loop/i, // harmless browser notice
    /A listener indicated an asynchronous response/i, /message channel closed/i, // browser extensions
    /^Script error\.?$/i, // opaque cross-origin error with no details
  ];
  // Wording monday and the browser use when a limit has been hit.
  var LIMIT_PATTERN = /rate.?limit|too many requests|\b429\b|complexity|budget|quota|throttl|exceeded/i;

  function isNoise(text, stack, filename) {
    if (/(chrome|moz|safari-web)-extension:\/\//i.test(String(stack || "") + " " + String(filename || ""))) return true;
    var t = String(text || "");
    for (var i = 0; i < NOISE_PATTERNS.length; i++) {
      if (NOISE_PATTERNS[i].test(t)) return true;
    }
    return false;
  }

  // category: "Crash" | "Load failure" | "API limit" | "API error" | "Unhandled error"
  // severity: "critical" | "error"
  function report(category, severity, message, stack) {
    try {
      if (!CONFIG.webhookUrl) return;
      if (reportsThisSession >= CONFIG.maxPerSession) return;
      var text = "[" + category + "] " + String(message || "Unknown error");
      var key = text.slice(0, 200);
      var now = Date.now();
      if (recentlyReported[key] && now - recentlyReported[key] < CONFIG.throttleMs) return;
      recentlyReported[key] = now;
      reportsThisSession++;

      fetch(CONFIG.webhookUrl, {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json", "X-Webhook-Secret": CONFIG.secret },
        body: JSON.stringify({
          source: "app",
          severity: severity,
          environment: CONFIG.environment,
          app: CONFIG.app,
          message: text.slice(0, 500),
          stack: stack ? String(stack).slice(0, 5000) : "",
          accountId: context.accountId,
          boardId: context.boardId,
          // origin + path only: the full URL carries a monday session token
          url: window.location.origin + window.location.pathname,
          timestamp: new Date().toISOString(),
        }),
      }).catch(function () {
        /* never let error reporting itself throw or block the UI */
      });
    } catch (e) {
      /* swallow - reporting must never break the app */
    }
  }

  // monday returns API problems (rate limits, complexity budget, permissions...)
  // as a normal-looking response body, not as a rejected promise.
  function describeApiProblem(res) {
    if (!res) return "Empty response from monday API";
    if (res.error_message || res.error_code) {
      return String((res.error_code ? res.error_code + ": " : "") + (res.error_message || "")).slice(0, 400);
    }
    if (Array.isArray(res.errors) && res.errors.length) {
      return res.errors
        .map(function (e) {
          var code = e && e.extensions && e.extensions.code ? e.extensions.code + ": " : "";
          return code + ((e && e.message) || JSON.stringify(e));
        })
        .join("; ")
        .slice(0, 400);
    }
    return "Unknown API problem";
  }

  // Reports the failure where it happens (so it is caught even if a caller
  // swallows it) and flags the error so later handlers don't report it twice.
  function apiFailure(text) {
    var isLimit = LIMIT_PATTERN.test(text);
    report(isLimit ? "API limit" : "API error", isLimit ? "critical" : "error", text);
    var err = new Error("monday API " + (isLimit ? "limit" : "error") + ": " + text);
    err.reported = true;
    return err;
  }

  // Wrap the promise returned by monday.api(). Hard failures throw a clear,
  // already-reported error; partial data with harmless errors passes through
  // exactly as before.
  function wrapApiCall(promise) {
    return promise.then(
      function (res) {
        var hasErrors = res && Array.isArray(res.errors) && res.errors.length > 0;
        if (!res || res.error_code || res.error_message || (hasErrors && !res.data)) {
          throw apiFailure(describeApiProblem(res));
        }
        if (hasErrors) {
          var text = describeApiProblem(res);
          if (LIMIT_PATTERN.test(text)) report("API limit", "critical", text);
        }
        return res;
      },
      function (err) {
        if (err && err.reported) throw err;
        throw apiFailure(err && err.message ? err.message : String(err));
      }
    );
  }

  // For apps that retry API calls: report once, when the retries are used up.
  // Flags the error so the load handler does not report it a second time.
  function reportApiFailure(err) {
    if (err && err.reported) return err;
    var text = err && err.message ? err.message : String(err);
    var isLimit = LIMIT_PATTERN.test(text);
    report(isLimit ? "API limit" : "API error", isLimit ? "critical" : "error", text, err && err.stack);
    if (err && typeof err === "object") err.reported = true;
    return err;
  }

  // For the app's "could not load" catch block.
  function reportLoadFailure(err, prefix) {
    if (err && err.reported) return;
    report("Load failure", "critical", (prefix || "Couldn't load") + ": " + (err && err.message ? err.message : String(err)), err && err.stack);
    if (err && typeof err === "object") err.reported = true;
  }

  // Lets reports say which monday account and board they came from.
  function attach(monday) {
    try {
      monday.listen("context", function (res) {
        if (res && res.data) {
          context.accountId = res.data.account && res.data.account.id;
          context.boardId = res.data.boardId;
        }
      });
    } catch (e) {
      /* never break the app */
    }
  }

  // Crashes - these need no changes in the app's own code.
  window.addEventListener("error", function (e) {
    var err = e.error;
    var stackText = (err && err.stack) || "";
    if (isNoise(e.message, stackText, e.filename)) return;
    if (err && err.reported) return;
    report(
      "Crash", "critical", "Unexpected error: " + (e.message || "unknown"),
      stackText || e.message + "\n" + (e.filename || "") + ":" + (e.lineno || "") + ":" + (e.colno || "")
    );
  });
  window.addEventListener("unhandledrejection", function (e) {
    var reason = e.reason;
    var msg = reason && reason.message ? reason.message : String(reason);
    var detail = reason && reason.stack ? reason.stack : String(reason);
    if (isNoise(msg, detail, "")) return;
    if (reason && reason.reported) return;
    var isLimit = LIMIT_PATTERN.test(msg);
    report(isLimit ? "API limit" : "Unhandled error", isLimit ? "critical" : "error", msg, detail);
  });

  window.AppMonitoring = {
    version: "1.1.0",
    app: CONFIG.app,
    attach: attach,
    wrapApiCall: wrapApiCall,
    reportApiFailure: reportApiFailure,
    reportLoadFailure: reportLoadFailure,
    report: report,
    isNoise: isNoise,
  };
})();
