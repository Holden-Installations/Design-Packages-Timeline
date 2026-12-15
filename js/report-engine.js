
      // ============================================================
      // 01. RUNTIME CONFIGURATION & APPLICATION STATE
      // ============================================================
      var TODAY = new Date();
      TODAY.setHours(0, 0, 0, 0);

      var HOLIDAY_KEYS = new Set();

      var FIRST_ISSUE_REVISION = 0;

      window.__breakdownFieldState = window.__breakdownFieldState || {};

      window.__breakdownFieldData = window.__breakdownFieldData || {};

      window.__breakdownFieldHeights = window.__breakdownFieldHeights || {};

      var CLI_PORTRAIT_PAGE_WIDTH = 794;
      var CLI_PORTRAIT_PAGE_HEIGHT = 1122;

      var CLI_LANDSCAPE_PAGE_WIDTH = 1122;
      var CLI_LANDSCAPE_PAGE_HEIGHT = 794;

      var CLI_PAGE_PADDING = 30;

      var CLI_PORTRAIT_PAGE_CONTENT_HEIGHT =
        CLI_PORTRAIT_PAGE_HEIGHT - CLI_PAGE_PADDING * 2;

      var CLI_LANDSCAPE_PAGE_CONTENT_HEIGHT =
        CLI_LANDSCAPE_PAGE_HEIGHT - CLI_PAGE_PADDING * 2;

      var CLI_PAGE_WIDTH = CLI_PORTRAIT_PAGE_WIDTH;
      var CLI_PAGE_HEIGHT = CLI_PORTRAIT_PAGE_HEIGHT;
      var CLI_PAGE_CONTENT_HEIGHT = CLI_PORTRAIT_PAGE_CONTENT_HEIGHT;
      var CLI_GANTT_HEADER_HEIGHT = 26;
      var CLI_GANTT_ROW_HEIGHT = 26;

      var CLI_FIRST_PAGE_MAX_ROWS = 30;
      var CLI_CONTINUATION_PAGE_MAX_ROWS = 32;
      var CLI_RUNNING_HEADER_HEIGHT = 42;

      var breakdownTextareaResizeObserver = null;

      var breakdownResizeRenderTimer = null;

      var DROPDOWN_GLIDE_MS = 320;
      var activeDropdownScrollToken = 0;

      var hoverTipEl = null,
        hoverTipSrc = null;

      var timelineHoverEl = null;

      var lastSpacedTimelineRow = null;

      // ============================================================
      // 02. DATE / WORKING-DAY & GENERIC UTILITIES
      // ============================================================
      function dateKey(d) {
        if (!d) return "";

        var date = new Date(d);
        date.setHours(0, 0, 0, 0);

        return (
          date.getFullYear() +
          "-" +
          String(date.getMonth() + 1).padStart(2, "0") +
          "-" +
          String(date.getDate()).padStart(2, "0")
        );
      }

      function isWorkingDay(d) {
        if (!d) return false;

        var day = d.getDay();

        return day !== 0 && day !== 6 && !HOLIDAY_KEYS.has(dateKey(d));
      }

      function toDate(v) {
        if (!v) return null;
        if (v instanceof Date) {
          var d = new Date(v);
          d.setHours(0, 0, 0, 0);
          return d;
        }
        return null;
      }
      // PERF: toLocaleDateString(locale, options) builds a new Intl formatter on
      // every call, which made fmt() the single most expensive function in the
      // report. A reused Intl.DateTimeFormat gives identical text.
      var FMT_SHORT = new Intl.DateTimeFormat("en-GB", {
        day: "2-digit",
        month: "short",
      });
      var FMT_FULL = new Intl.DateTimeFormat("en-GB", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      });
      function fmt(d) {
        return d ? FMT_SHORT.format(d) : null;
      }
      function fmtFull(d) {
        return d ? FMT_FULL.format(d) : "—";
      }

      // PERF: working-day maths without walking the calendar one day at a time.
      // Results are identical to the original loops (kept below as
      // wdaysSlow / addWdaysSlow and used for any unusual input).
      var DAY_MS = 86400000;
      var holidayIndexCache = { version: -1, days: [] };
      var holidayVersion = 0;
      (function () {
        var add = HOLIDAY_KEYS.add.bind(HOLIDAY_KEYS);
        var clear = HOLIDAY_KEYS.clear.bind(HOLIDAY_KEYS);
        var del = HOLIDAY_KEYS.delete.bind(HOLIDAY_KEYS);
        HOLIDAY_KEYS.add = function (v) { holidayVersion++; return add(v); };
        HOLIDAY_KEYS.clear = function () { holidayVersion++; return clear(); };
        HOLIDAY_KEYS.delete = function (v) { holidayVersion++; return del(v); };
      })();

      // Local calendar date -> whole-day number (timezone/DST independent).
      function dayNumber(d) {
        return Math.round(
          Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS,
        );
      }
      function dateFromDayNumber(n) {
        var u = new Date(n * DAY_MS);
        return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate());
      }
      function isWeekdayNumber(n) {
        var dow = (((n + 4) % 7) + 7) % 7; // day 0 (1 Jan 1970) was a Thursday
        return dow !== 0 && dow !== 6;
      }
      // Weekdays in day numbers (from, to], from <= to.
      function weekdaysBetween(from, to) {
        var span = to - from;
        var count = Math.floor(span / 7) * 5;
        for (var n = from + Math.floor(span / 7) * 7 + 1; n <= to; n++) {
          if (isWeekdayNumber(n)) count++;
        }
        return count;
      }
      // Sorted day numbers of holidays that fall on weekdays.
      function weekdayHolidays() {
        if (holidayIndexCache.version !== holidayVersion) {
          var list = [];
          HOLIDAY_KEYS.forEach(function (key) {
            var p = String(key).split("-");
            if (p.length !== 3) return;
            var n = Math.round(Date.UTC(+p[0], +p[1] - 1, +p[2]) / DAY_MS);
            if (isFinite(n) && isWeekdayNumber(n)) list.push(n);
          });
          list.sort(function (x, y) { return x - y; });
          holidayIndexCache = { version: holidayVersion, days: list };
        }
        return holidayIndexCache.days;
      }
      function holidaysBetween(from, to) {
        var list = weekdayHolidays();
        var c = 0;
        for (var i = 0; i < list.length; i++) {
          if (list[i] > from && list[i] <= to) c++;
        }
        return c;
      }

      function wdays(a, b) {
        if (!a || !b) return null;
        var s = new Date(a);
        var e = new Date(b);
        if (!isFinite(s.getTime()) || !isFinite(e.getTime())) {
          return wdaysSlow(a, b);
        }
        var sn = dayNumber(s);
        var en = dayNumber(e);
        if (sn === en) return 0;
        if (sn < en) {
          return weekdaysBetween(sn, en) - holidaysBetween(sn, en);
        }
        // Counting backwards covers [e, s): same as (e - 1, s - 1].
        return -(
          weekdaysBetween(en - 1, sn - 1) - holidaysBetween(en - 1, sn - 1)
        );
      }

      function addWdays(d, n) {
        if (!d || n === null || n === undefined) return null;
        var start = new Date(d);
        var target = Math.abs(n);
        if (!isFinite(start.getTime()) || !isFinite(target) || target > 1e6) {
          return addWdaysSlow(d, n);
        }
        start.setHours(0, 0, 0, 0);
        var k = Math.ceil(target); // the original loop stops at the first count >= n
        if (k <= 0) return start;
        var dir = n >= 0 ? 1 : -1;
        var sn = dayNumber(start);
        // Jump whole weeks (5 weekdays each), leaving 1-5 weekdays to step.
        var weeks = Math.floor((k - 1) / 5);
        var cur = sn + dir * weeks * 7;
        var left = k - weeks * 5;
        while (left > 0) {
          cur += dir;
          if (isWeekdayNumber(cur)) left--;
        }
        // Each holiday passed on a weekday needs one more working day.
        var extra =
          dir > 0 ? holidaysBetween(sn, cur) : holidaysBetween(cur - 1, sn - 1);
        if (extra > 0) {
          var hol = weekdayHolidays();
          while (extra > 0) {
            cur += dir;
            if (isWeekdayNumber(cur) && hol.indexOf(cur) < 0) extra--;
          }
        }
        return dateFromDayNumber(cur);
      }

      function wdaysSlow(a, b) {
        if (!a || !b) return null;

        var s = new Date(a);
        var e = new Date(b);

        s.setHours(0, 0, 0, 0);
        e.setHours(0, 0, 0, 0);

        if (s.getTime() === e.getTime()) return 0;

        var n = 0;
        var dir = s < e ? 1 : -1;
        var cur = new Date(s);

        while (true) {
          cur.setDate(cur.getDate() + dir);

          if (isWorkingDay(cur)) {
            n += dir;
          }

          if (cur.getTime() === e.getTime()) break;
          if (dir === 1 && cur > e) break;
          if (dir === -1 && cur < e) break;
        }

        return n;
      }

      function addWdaysSlow(d, n) {
        if (!d || n === null || n === undefined) return null;

        var cur = new Date(d);
        cur.setHours(0, 0, 0, 0);

        var added = 0;
        var dir = n >= 0 ? 1 : -1;
        var target = Math.abs(n);

        while (added < target) {
          cur.setDate(cur.getDate() + dir);

          if (isWorkingDay(cur)) {
            added++;
          }
        }

        return cur;
      }
      function earliestDate(dates) {
        var valid = dates.filter(function (d) {
          return d;
        });
        return valid.length
          ? valid.reduce(function (earliest, d) {
              return d < earliest ? d : earliest;
            }, valid[0])
          : null;
      }
      function itemPlannedDates(items) {
        return items
          .map(function (it) {
            return it.planned;
          })
          .filter(function (d) {
            return d;
          });
      }
      function ownItems(items) {
        return (items || []).filter(function (it) {
          return !it.sharedFromPackage;
        });
      }

      function packagePlannedStart(p) {
        // In monday mode preserve the explicit programme package date.
        if (Object.prototype.hasOwnProperty.call(p, "programmePlannedStart")) {
          return p.programmePlannedStart;
        }
        var hasTs = !!(p.tsItems || []).length;
        var hasDw = !!(p.dwItems || []).length;

        var tsDwStart;
        if (hasTs && !hasDw) {
          tsDwStart = p.tsPlanned;
        } else if (hasDw && !hasTs) {
          tsDwStart = p.dwPlanned;
        } else {
          tsDwStart = earliestDate([p.dwPlanned, p.tsPlanned]);
        }

        return (
          tsDwStart ||
          earliestDate(itemPlannedDates(p.smpItems || [])) ||
          p.supplierDecision ||
          p.critIssue
        );
      }
      function packageEnteredCalloffDate(p) {
        var earliest = null;

        (p.coItems || []).forEach(function (it) {
          if (it.planned && (!earliest || it.planned < earliest)) {
            earliest = it.planned;
          }
        });

        return p.coPlanned || earliest || null;
      }

      function packagePlannedFinish(p, planStart) {
        var enteredCalloffDate = packageEnteredCalloffDate(p);

        if (enteredCalloffDate) return enteredCalloffDate;

        return planStart && p.chain ? addWdays(planStart, p.chain) : planStart;
      }

      function packagePlannedCalloff(p) {
        return packagePlannedFinish(p, packagePlannedStart(p));
      }
      function worstFloat(values) {
        var valid = values.filter(function (v) {
          return v !== null && v !== undefined;
        });

        if (!valid.length) {
          return null;
        }

        return valid.reduce(function (min, v) {
          return v < min ? v : min;
        }, valid[0]);
      }
      function laterOf(a, b) {
        if (!a) return b;
        if (!b) return a;
        return a >= b ? a : b;
      }
      function clamp(v, lo, hi) {
        return Math.max(lo, Math.min(hi, v));
      }
      function esc(s) {
        return String(s)
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;");
      }

      function attr(s) {
        return esc(s).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
      }

      // ============================================================
      // 03. PARSING & SHARED-DESIGN UTILITIES
      // ============================================================
      function findHdr(rows, re) {
        for (var i = 0; i < rows.length; i++) {
          var row = rows[i] || [];

          for (var c = 0; c < row.length; c++) {
            if (row[c] && re.test(String(row[c]).trim())) return i;
          }

          var rowText = row
            .map(function (v) {
              return String(v || "")
                .trim()
                .toLowerCase();
            })
            .join("|");

          if (
            rowText.indexOf("rev no.") >= 0 &&
            rowText.indexOf("package") >= 0 &&
            rowText.indexOf("planned issue date") >= 0 &&
            rowText.indexOf("date issued") >= 0
          ) {
            return i;
          }
        }

        return -1;
      }

      function findColByHeader(headerRow, headerRe, fallback) {
        if (headerRow) {
          for (var ci = 0; ci < headerRow.length; ci++) {
            if (headerRe.test(String(headerRow[ci] || "").trim())) return ci;
          }
        }
        return fallback;
      }

      function normaliseDesignToken(token) {
        var value = String(token || "")
          .toLowerCase()
          .replace(/[^a-z0-9]/g, "");

        if (value.length > 4 && /ies$/.test(value)) {
          value = value.slice(0, -3) + "y";
        } else if (
          value.length > 4 &&
          /s$/.test(value) &&
          !/(?:ss|us)$/.test(value)
        ) {
          value = value.slice(0, -1);
        }

        return value;
      }

      function tokeniseDesignText(text) {
        var ignored = {
          package: true,
          work: true,
          install: true,
          installation: true,
          installed: true,
          supply: true,
          supplied: true,
          system: true,
          scope: true,
          subcontract: true,
          subcontractor: true,
          procurement: true,
          calloff: true,
          call: true,
          off: true,
          data: true,
          hall: true,
          dh: true,
          zone: true,
          area: true,
          level: true,
          floor: true,
          phase: true,
          block: true,
          sector: true,
          room: true,
          north: true,
          south: true,
          east: true,
          west: true,
          upper: true,
          lower: true,
          ground: true,
          mezzanine: true,
          drawing: true,
          document: true,
          technical: true,
          tech: true,
          submission: true,
          calculation: true,
          sample: true,
          initial: true,
          issue: true,
          revision: true,
          rev: true,
        };

        var seen = {};

        String(text || "")
          .replace(/([a-z])([0-9])/gi, "$1 $2")
          .replace(/([0-9])([a-z])/gi, "$1 $2")
          .split(/[^a-z0-9]+/i)
          .forEach(function (raw) {
            var token = normaliseDesignToken(raw);

            if (
              !token ||
              token.length < 2 ||
              /^\d+$/.test(token) ||
              ignored[token]
            ) {
              return;
            }

            seen[token] = true;
          });

        return Object.keys(seen).sort();
      }

      function packageNameDesignTokens(p) {
        return tokeniseDesignText(p.name || "");
      }

      function extractPackageLevel(name) {
        var match = String(name || "").match(
          /\bL(?:evel\s*)?(\d+(?:\.\d+)?)\b/i,
        );

        return match ? "L" + match[1] : null;
      }

      function streamSignature(items) {
        return (items || [])
          .map(function (it) {
            return String(it.ref || it.title || "")
              .trim()
              .toLowerCase();
          })
          .filter(Boolean)
          .sort()
          .join("|");
      }

      // ============================================================
      // 04. SHARED DESIGN RESOLUTION
      // ============================================================
      function resolveSharedDesignLinks(data) {
        var packages = Object.values(data.pkgs || {});
        var streams = ["tsItems", "dwItems", "calcItems", "smpItems"];
        var plannedFields = {
          tsItems: "tsPlanned",
          dwItems: "dwPlanned",
        };
        var families = {};

        packages.forEach(function (p) {
          var key = packageNameDesignTokens(p).join("|");
          if (!key) return;

          var level = extractPackageLevel(p.name);

          if (level) {
            key += "|level:" + level;
          }

          if (!families[key]) families[key] = [];
          families[key].push(p);
        });

        Object.values(families).forEach(function (family) {
          if (family.length < 2) return;

          streams.forEach(function (stream) {
            var sources = family.filter(function (p) {
              return (p[stream] || []).length > 0;
            });

            if (!sources.length) return;

            var signatures = Array.from(
              new Set(
                sources.map(function (p) {
                  return streamSignature(p[stream]);
                }),
              ),
            );

            // Multiple genuinely different sources = ambiguous, do not share.
            if (sources.length > 1 && signatures.length !== 1) return;

            var source = sources[0];

            family.forEach(function (target) {
              // Never overwrite an existing stream.
              if ((target[stream] || []).length) return;

              target[stream] = source[stream].map(function (item) {
                return Object.assign({}, item, {
                  sharedFromPackage: source.name,
                });
              });

              // Inherited Tech Sub / Drawing also inherits its planned date.
              var plannedField = plannedFields[stream];
              if (plannedField && source[plannedField]) {
                target[plannedField] = source[plannedField];
              }
            });
          });
        });
      }

      var PACKAGE_EXACT_ALIASES = [
        {
          source: "PH4-FOH-L0-Stud Walls",
          target: "FOH Fitout Stud Walls Ground Floor",
        },
        {
          source: "PH4-FOH-L0-Glazing",
          target: "FOH Fitout Glazing Ground Floor",
        },
        {
          source: "PH4-FOH-L0-Doors",
          target: "FOH Fitout Doors Ground Floor",
        },
        {
          source: "PH4-FOH-L0-Roller Shutter Door",
          target: "FOH Fitout Roller Shutter Door Ground Floor",
        },
        {
          source: "PH4-FOH-L0-Flooring",
          target: "FOH Fitout Flooring Ground Floor",
        },
      ];

      // ============================================================
      // 05. WORKBOOK PARSING / NORMALISATION
      // ============================================================
      function parseSheetRows(wb, sheetName) {
        var ws = wb.Sheets[sheetName];

        return ws
          ? XLSX.utils.sheet_to_json(ws, {
              header: 1,
              defval: null,
              cellDates: true,
            })
          : [];
      }

      function parseFindCell(rows, re) {
        for (var r = 0; r < rows.length; r++) {
          var row = rows[r] || [];

          for (var c = 0; c < row.length; c++) {
            if (re.test(String(row[c] || "").trim())) {
              return { row: r, col: c };
            }
          }
        }

        return null;
      }

      function parsePackageKey(v) {
        return String(v || "")
          .trim()
          .toLowerCase();
      }

      function parseAliasKey(v) {
        return String(v || "")
          .trim()
          .toLowerCase()
          .replace(/[\u2010-\u2015\u2212]/g, "-")
          .replace(/\s*-\s*/g, "-")
          .replace(/\s+/g, " ");
      }

      function parseRefKey(v) {
        return String(v == null ? "" : v)
          .trim()
          .toLowerCase();
      }

      function parseAddUnique(values, value) {
        if (values.indexOf(value) < 0) {
          values.push(value);
        }
      }

      function parsePackageCandidates(pkgLookup, value) {
        return (pkgLookup[parsePackageKey(value)] || []).slice();
      }

      function parseResolvePackage(pkgLookup, sourcePackage, details) {
        var exact = parsePackageCandidates(pkgLookup, sourcePackage);

        if (exact.length === 1) return exact[0];
        if (exact.length > 1) return null;

        var siblings = details.siblingCandidates || [];

        if (siblings.length === 1) return siblings[0];
        if (siblings.length > 1) return null;

        if (details.allowAlias) {
          var sourceKey = parseAliasKey(sourcePackage);

          for (var i = 0; i < PACKAGE_EXACT_ALIASES.length; i++) {
            if (parseAliasKey(PACKAGE_EXACT_ALIASES[i].source) !== sourceKey) {
              continue;
            }

            var alias = parsePackageCandidates(
              pkgLookup,
              PACKAGE_EXACT_ALIASES[i].target,
            );

            return alias.length === 1 ? alias[0] : null;
          }
        }

        if (details.allowAdjacent && !parsePackageKey(sourcePackage)) {
          var adjacent = parsePackageCandidates(
            pkgLookup,
            details.adjacentPackage,
          );

          if (adjacent.length === 1) return adjacent[0];
          if (adjacent.length > 1) return null;
        }

        return null;
      }

      function parseDropDowns(rows, data) {
        var rfiResponseDays = 5;

        var rfiSetting = parseFindCell(rows, /^rfi response time:?$/i);

        if (rfiSetting) {
          var configuredDays = rows[rfiSetting.row + 1]
            ? rows[rfiSetting.row + 1][rfiSetting.col]
            : null;

          if (
            typeof configuredDays === "number" &&
            Number.isFinite(configuredDays) &&
            configuredDays >= 0
          ) {
            rfiResponseDays = Math.round(configuredDays);
          }
        }

        var holiday = parseFindCell(rows, /^holidays?$/i);

        if (holiday) {
          for (var i = holiday.row + 1; i < rows.length; i++) {
            var holidayDate = toDate(rows[i] ? rows[i][holiday.col] : null);

            if (holidayDate) {
              HOLIDAY_KEYS.add(dateKey(holidayDate));
            }
          }
        }

        function valueBesideLabel(re) {
          for (var r = 0; r < rows.length; r++) {
            var row = rows[r];

            if (!row) continue;

            for (var c = 0; c < row.length - 1; c++) {
              if (row[c] && re.test(String(row[c]).trim())) {
                return row[c + 1];
              }
            }
          }

          return null;
        }

        var projectName = valueBesideLabel(/^project:\s*$/i);
        var projectNumber = valueBesideLabel(/^project no:\s*$/i);
        var clientName = valueBesideLabel(/^client:\s*$/i);

        if (projectName) {
          data.projName = String(projectName);
        }

        if (projectNumber) {
          data.projNum = String(projectNumber);
        }

        if (clientName) {
          data.client = String(clientName);
        }

        return rfiResponseDays;
      }

      function parsePackages(rows, data, pkgLookup) {
        var packageCell = parseFindCell(rows, /^Package$/);

        var packageHdr = packageCell ? packageCell.row : -1;

        var header = packageHdr >= 0 ? rows[packageHdr] : null;

        var packageNameCol = findColByHeader(header, /^package$/i, 14);

        var siteCol = findColByHeader(header, /^onsite date$/i, 15);

        var leadOrderCol = findColByHeader(
          header,
          /^lead time from order$/i,
          16,
        );

        var leadDrawingCol = findColByHeader(
          header,
          /^lead time from drawing$/i,
          17,
        );

        var designDurationCol = findColByHeader(
          header,
          /^approx design period$/i,
          18,
        );

        var approvalCol = findColByHeader(header, /^approval period$/i, 19);

        var firstRevCol = findColByHeader(header, /^first rev period$/i, 20);

        var secondRevCol = findColByHeader(header, /^second rev period$/i, 21);

        var supplierDecisionCol = findColByHeader(
          header,
          /^supplier\/subcontractor decision$/i,
          22,
        );

        var techPlannedCol = findColByHeader(
          header,
          /^initial issue date tech calcs?\. and subs?\.?$/i,
          23,
        );

        var drawingPlannedCol = findColByHeader(
          header,
          /^initial issue date drawings$/i,
          24,
        );

        var calloffPlannedCol = findColByHeader(
          header,
          /^initial issue date for call off'?s$/i,
          -1,
        );

        var startRow = packageHdr >= 0 ? packageHdr + 1 : 2;
        var commercialOnly = false;

        for (var i = startRow; i < rows.length; i++) {
          var r = rows[i];

          if (!r || !r[packageNameCol]) continue;

          var pname = String(r[packageNameCol]).trim();

          if (pname.toLowerCase() === "commercial only packages") {
            commercialOnly = true;
            continue;
          }

          if (commercialOnly) {
            continue;
          }

          if (!pname || pname === "Package") {
            continue;
          }

          var site = toDate(r[siteCol]);

          var leadFromOrder = Number(r[leadOrderCol] || 0);

          var leadFromDrawing = Number(r[leadDrawingCol] || 0);

          var designDuration = Number(r[designDurationCol] || 0);

          var ap = Number(r[approvalCol] || 10);
          var fr = Number(r[firstRevCol] || 5);
          var sr = Number(r[secondRevCol] || 5);

          var supplierDecision = toDate(r[supplierDecisionCol]);

          var tsp = toDate(r[techPlannedCol]);
          var dwp = toDate(r[drawingPlannedCol]);

          var critCO = site
            ? addWdays(site, -Math.max(leadFromOrder, leadFromDrawing))
            : null;

          var chain = sr + ap + fr + ap;

          var critIssue = critCO ? addWdays(critCO, -chain) : null;

          data.pkgs[pname] = {
            name: pname,
            site: site,
            critCO: critCO,
            critIssue: critIssue,

            supplierDecision: supplierDecision,

            designStart: earliestDate([tsp, dwp]) || supplierDecision,

            designDuration: designDuration,

            leadFromOrder: leadFromOrder,
            leadFromDrawing: leadFromDrawing,

            tsPlanned: tsp,
            dwPlanned: dwp,

            coPlanned:
              calloffPlannedCol >= 0
                ? toDate(r[calloffPlannedCol]) || null
                : null,

            criticalDates: {
              techSub: critIssue,
              drawings: critIssue,
              calculations: critIssue,
              samples: critIssue,
              calloff: critCO,
            },

            approvalPeriod: ap,
            firstRevPeriod: fr,
            secondRevPeriod: sr,
            chain: chain,

            tsItems: [],
            dwItems: [],
            calcItems: [],
            smpItems: [],
            coItems: [],
            rfiItems: [],
          };

          var key = parsePackageKey(pname);

          if (!pkgLookup[key]) {
            pkgLookup[key] = [];
          }

          parseAddUnique(pkgLookup[key], pname);
        }
      }

      function parseDeliverableSheet(wb, data, pkgLookup, config) {
        var rows = parseSheetRows(wb, config.sheet);

        if (!rows.length) return;

        var hdr = findHdr(rows, config.header);

        if (hdr < 0) return;

        var header = rows[hdr];

        var flagCol = findColByHeader(header, /construction issue or not/i, 13);

        var titleCol = findColByHeader(
          header,
          /^(?:title|description|document title|document description|drawing title|calculation title|sample title)$/i,
          -1,
        );

        var siblingPackagesByRef = {};

        for (var i = hdr + 1; i < rows.length; i++) {
          var siblingRow = rows[i];

          if (!siblingRow || !siblingRow[0]) {
            continue;
          }

          if (String(siblingRow[3] || "").toLowerCase() === "deleted") {
            continue;
          }

          if (String(siblingRow[11] || "").toLowerCase() === "deleted") {
            continue;
          }

          var ref = parseRefKey(siblingRow[0]);

          var exact = parsePackageCandidates(
            pkgLookup,
            siblingRow[config.pkgCol],
          );

          if (!ref || exact.length !== 1) {
            continue;
          }

          if (!siblingPackagesByRef[ref]) {
            siblingPackagesByRef[ref] = [];
          }

          parseAddUnique(siblingPackagesByRef[ref], exact[0]);
        }

        for (var i = hdr + 1; i < rows.length; i++) {
          var r = rows[i];

          if (!r || !r[0]) continue;

          var pkg = parseResolvePackage(pkgLookup, r[config.pkgCol], {
            siblingCandidates: siblingPackagesByRef[parseRefKey(r[0])] || [],
          });

          if (!pkg || !data.pkgs[pkg]) {
            continue;
          }

          if (String(r[3] || "").toLowerCase() === "deleted") {
            continue;
          }

          if (String(r[11] || "").toLowerCase() === "deleted") {
            continue;
          }

          data.pkgs[pkg][config.store].push({
            ref: String(r[0]),

            title: titleCol >= 0 ? String(r[titleCol] || "") : "",

            rev: Number(r[1] || 0),

            rc: String(r[2] || ""),

            planned:
              toDate(r[7]) ||
              (config.plannedField
                ? data.pkgs[pkg][config.plannedField] || null
                : null),

            issued: toDate(r[8]),
            cmtsBy: toDate(r[9]),
            cmtsRec: toDate(r[10]),

            statusRec: String(r[11] || ""),

            constructionIssued: toDate(r[12]),

            constructionFlag: r[flagCol],

            itemType: String(r[14] || ""),

            nextRevPlanned: toDate(r[19]),
          });
        }

        var historyByRef = {};

        Object.values(data.pkgs).forEach(function (pkg) {
          (pkg[config.store] || []).forEach(function (item) {
            var key = parseRefKey(item.ref);

            if (!key) return;

            if (!historyByRef[key]) {
              historyByRef[key] = [];
            }

            historyByRef[key].push(item);
          });
        });

        Object.keys(historyByRef).forEach(function (key) {
          var items = historyByRef[key].slice().sort(function (a, b) {
            return Number(a.rev || 0) - Number(b.rev || 0);
          });

          var history = items.map(function (item) {
            return {
              rev: item.rev,
              rc: item.rc,
              planned: item.planned,
              statusRec: item.statusRec,
              issued: item.issued,
              cmtsRec: item.cmtsRec,
              constructionIssued: item.constructionIssued,
            };
          });

          items.forEach(function (item) {
            item.revisionHistory = history;
          });
        });
      }

      function parseDeliverables(wb, data, pkgLookup) {
        [
          ["Tech Subs", /document no/i, "tsItems", "tsPlanned"],
          ["Drawings", /drawing no/i, "dwItems", "dwPlanned"],
          ["Calculations", /calculation no/i, "calcItems", "tsPlanned"],
          ["Samples", /sample no/i, "smpItems", null],
        ].forEach(function (config) {
          parseDeliverableSheet(wb, data, pkgLookup, {
            sheet: config[0],
            header: config[1],
            pkgCol: 4,
            store: config[2],
            plannedField: config[3],
          });
        });
      }

      function parseCallOffs(wb, data, pkgLookup) {
        var sheetName =
          wb.SheetNames.find(function (n) {
            return /call off/i.test(n);
          }) || "Call Off's";

        var rows = parseSheetRows(wb, sheetName);

        var hdr = findHdr(rows, /call off no/i);

        if (hdr < 0) return;

        for (var i = hdr + 1; i < rows.length; i++) {
          var r = rows[i];

          if (!r || !r[0]) continue;

          var pkg = parseResolvePackage(pkgLookup, r[3], {});

          if (!pkg || !data.pkgs[pkg]) {
            continue;
          }

          data.pkgs[pkg].coItems.push({
            ref: String(r[0]),
            title: String(r[4] || ""),
            planned: toDate(r[5]),
            issued: toDate(r[6]),
          });
        }
      }

      function parseRFIs(wb, data, pkgLookup, rfiResponseDays) {
        var sheetName = wb.SheetNames.find(function (n) {
          return /^rfi'?s?$/i.test(n.trim());
        });

        if (!sheetName) return;

        var rows = parseSheetRows(wb, sheetName);

        var headerCell = parseFindCell(rows, /^rfi\s*no\.?$/i);

        if (!headerCell) return;

        var hdr = headerCell.row;

        var header = rows[hdr];

        var noCol = findColByHeader(header, /^rfi\s*no\.?$/i, 0);

        var statusCol = findColByHeader(header, /^status$/i, 1);

        var pkgCol = findColByHeader(header, /^package$/i, 2);

        var transmittalCol = findColByHeader(header, /^transmittal no\.?$/i, 3);

        var titleCol = findColByHeader(header, /^title$/i, 4);

        var issuedCol = findColByHeader(header, /^date issued$/i, 5);

        var requiredCol = findColByHeader(
          header,
          /^date response required$/i,
          6,
        );

        var receivedCol = findColByHeader(
          header,
          /^date response received$/i,
          7,
        );

        var typeCol = findColByHeader(header, /^type$/i, 9);

        for (var i = hdr + 1; i < rows.length; i++) {
          var r = rows[i];

          if (!r) continue;

          var rfiNo = r[noCol];

          var pkgValue = r[pkgCol];

          if (rfiNo === null && pkgValue === null) {
            continue;
          }

          var pkg = parseResolvePackage(pkgLookup, pkgValue, {
            allowAlias: true,
            allowAdjacent: true,
            adjacentPackage: r[transmittalCol],
          });

          if (!pkg || !data.pkgs[pkg]) {
            continue;
          }

          var issued = toDate(r[issuedCol]);

          var storedRequired = toDate(r[requiredCol]);

          data.pkgs[pkg].rfiItems.push({
            ref: String(rfiNo != null ? rfiNo : ""),

            status: String(r[statusCol] || "").trim(),

            title: String(r[titleCol] || ""),

            issued: issued,

            required:
              storedRequired ||
              (issued ? addWdays(issued, rfiResponseDays) : null),

            received: toDate(r[receivedCol]),

            type: String(r[typeCol] || ""),
          });
        }
      }

      function parseWB(wb) {
        var data = {
          projName: "",
          projNum: "",
          client: "",
          pkgs: {},
        };

        var pkgLookup = {};

        HOLIDAY_KEYS.clear();

        var dropDownRows = parseSheetRows(wb, "Drop Downs");

        var rfiResponseDays = parseDropDowns(dropDownRows, data);

        parsePackages(dropDownRows, data, pkgLookup);

        parseDeliverables(wb, data, pkgLookup);

        parseCallOffs(wb, data, pkgLookup);

        parseRFIs(wb, data, pkgLookup, rfiResponseDays);

        resolveSharedDesignLinks(data);

        return data;
      }

      // ============================================================
      // 06. REVISION & BUSINESS-RULE UTILITIES
      // ============================================================
      function byRefSorted(items) {
        var m = {};

        items.forEach(function (it) {
          if (!m[it.ref]) m[it.ref] = [];
          m[it.ref].push(it);
        });

        Object.keys(m).forEach(function (ref) {
          m[ref].sort(function (a, b) {
            return a.rev - b.rev;
          });
        });

        return m;
      }

      function getRevisionDisplayState(revs, live) {
        var history =
          live &&
          Array.isArray(live.revisionHistory) &&
          live.revisionHistory.length
            ? live.revisionHistory
            : revs;

        var liveRevision = Number((live && live.rev) || 0);
        var liveRevisionCode = String((live && live.rc) || "")
          .trim()
          .toUpperCase();

        var liveIndex = -1;

        for (
          var historyIndex = history.length - 1;
          historyIndex >= 0;
          historyIndex--
        ) {
          var historyRevision = Number(history[historyIndex].rev || 0);
          var historyRevisionCode = String(history[historyIndex].rc || "")
            .trim()
            .toUpperCase();

          if (
            historyRevision === liveRevision &&
            historyRevisionCode === liveRevisionCode
          ) {
            liveIndex = historyIndex;
            break;
          }
        }

        if (liveIndex < 0) {
          liveIndex = history.length;
        }

        var previousStatusItem = null;

        for (var i = liveIndex - 1; i >= 0; i--) {
          var status = String(history[i].statusRec || "")
            .trim()
            .toUpperCase();

          if (status === "A" || status === "B" || status === "C") {
            previousStatusItem = history[i];
            break;
          }
        }

        var previousStatus = previousStatusItem
          ? String(previousStatusItem.statusRec || "")
              .trim()
              .toUpperCase()
          : "";

        var previousRevision = previousStatusItem
          ? String(previousStatusItem.rc || "").trim()
          : "";

        var issuedDate = effectiveIssuedDate(live);
        var currentStatus = "";
        var liveStatus = String(live.statusRec || "")
          .trim()
          .toUpperCase();

        if (liveStatus === "A" || liveStatus === "B" || liveStatus === "C") {
          currentStatus = liveStatus;
        } else if (!issuedDate) {
          currentStatus = "Not issued";
        } else if (
          live.cmtsBy &&
          !live.cmtsRec &&
          wdays(TODAY, live.cmtsBy) < 0
        ) {
          currentStatus = "Comments overdue";
        } else if (live.cmtsBy && !live.cmtsRec) {
          currentStatus = "Awaiting comments";
        } else {
          currentStatus = "Issued";
        }

        return {
          currentStatus: currentStatus,
          previousStatus: previousStatus,
          previousRevision: previousRevision,
        };
      }

      function constructionFlagOn(v) {
        if (v === 1 || v === true) return true;
        var s = String(v || "")
          .trim()
          .toLowerCase();
        return s === "1" || s === "yes" || s === "true" || s === "y";
      }

      function effectiveIssuedDate(it) {
        if (!it) return null;
        return it.issued || it.constructionIssued || null;
      }

      function isCloseOutRevision(it) {
        return /^C\d+$/i.test(String((it && it.rc) || "").trim());
      }

      function revisionNumber(it) {
        var n = Number((it && it.rev) || 0);
        return Number.isFinite(n) ? n : FIRST_ISSUE_REVISION;
      }

      function isFirstIssue(it) {
        return revisionNumber(it) === FIRST_ISSUE_REVISION;
      }

      function isReissue(it) {
        return revisionNumber(it) > FIRST_ISSUE_REVISION;
      }

      function itemCompletionDate(it) {
        if (!it) return null;

        if (it.constructionIssued) return it.constructionIssued;

        var status = String(it.statusRec || "")
          .trim()
          .toUpperCase();

        if (status === "A") {
          return it.cmtsRec || effectiveIssuedDate(it) || null;
        }

        if (isCloseOutRevision(it)) {
          return effectiveIssuedDate(it);
        }

        return null;
      }

      function isCompleteItem(it) {
        return !!itemCompletionDate(it);
      }
      function itemStartDate(it) {
        return effectiveIssuedDate(it);
      }

      function resolveEffectiveLiveItem(revs) {
        if (!revs || !revs.length) return null;

        var live = revs[revs.length - 1];

        if (isCompleteItem(live)) {
          return live;
        }

        if (effectiveIssuedDate(live)) {
          return live;
        }

        for (var i = revs.length - 2; i >= 0; i--) {
          var prev = revs[i];

          if (isCompleteItem(prev)) {
            return prev;
          }

          if (
            String(prev.statusRec || "")
              .trim()
              .toUpperCase() === "C"
          ) {
            break;
          }
        }

        return live;
      }

      function getEffectiveLiveItems(items) {
        var byRef = byRefSorted(items);
        return Object.values(byRef)
          .map(function (revs) {
            return resolveEffectiveLiveItem(revs);
          })
          .filter(function (it) {
            return it;
          });
      }

      function designStreamsClosed(p, asOfDate) {
        var tsAsOf = deliverableItemsAsOf(p.tsItems, asOfDate);
        var dwAsOf = deliverableItemsAsOf(p.dwItems, asOfDate);
        var calcAsOf = deliverableItemsAsOf(p.calcItems, asOfDate);
        var smpAsOf = deliverableItemsAsOf(p.smpItems, asOfDate);

        function allRefsClosed(items) {
          var byRef = byRefSorted(items);
          return Object.keys(byRef).every(function (ref) {
            var revs = byRef[ref];
            var latest = revs[revs.length - 1];
            return isCompleteItem(latest);
          });
        }

        return (
          (tsAsOf.length === 0 || allRefsClosed(tsAsOf)) &&
          (dwAsOf.length === 0 || allRefsClosed(dwAsOf)) &&
          (calcAsOf.length === 0 || allRefsClosed(calcAsOf)) &&
          (smpAsOf.length === 0 || allRefsClosed(smpAsOf))
        );
      }

      function calloffPlacementState(p, asOfDate) {
        var items = (p.coItems || []).map(function (it) {
          var snapshot = Object.assign({}, it);

          if (snapshot.issued && snapshot.issued > asOfDate) {
            snapshot.issued = null;
          }

          return snapshot;
        });

        var issuedItems = items.filter(function (it) {
          return it.issued && it.issued <= asOfDate;
        });

        var required = items.length > 0;
        var anyPlaced = issuedItems.length > 0;
        var allPlaced = required && issuedItems.length === items.length;

        var latestIssued = null;

        issuedItems.forEach(function (it) {
          if (!latestIssued || it.issued > latestIssued) {
            latestIssued = it.issued;
          }
        });

        return {
          items: items,
          required: required,
          anyPlaced: anyPlaced,
          allPlaced: allPlaced,
          latestIssued: latestIssued,
          outstandingCount: required ? items.length - issuedItems.length : 0,
        };
      }

      function orderedAtRiskState(p, asOfDate) {
        var calloffState = calloffPlacementState(p, asOfDate);

        var atRiskCalloffs = calloffState.items.filter(function (it) {
          return (
            it.issued &&
            it.issued <= asOfDate &&
            !designStreamsClosed(p, it.issued)
          );
        });

        var firstAtRiskDate = null;

        atRiskCalloffs.forEach(function (it) {
          if (!firstAtRiskDate || it.issued < firstAtRiskDate) {
            firstAtRiskDate = it.issued;
          }
        });

        return {
          orderedAtRisk: atRiskCalloffs.length > 0,
          atRiskCalloffs: atRiskCalloffs,
          firstAtRiskDate: firstAtRiskDate,
        };
      }

      function isClosedPackage(p, asOfDate) {
        var hasAnyRecords =
          ownItems(p.tsItems).length > 0 ||
          ownItems(p.dwItems).length > 0 ||
          ownItems(p.calcItems).length > 0 ||
          ownItems(p.smpItems).length > 0 ||
          (p.coItems || []).length > 0;

        if (!hasAnyRecords) return false;

        var calloffState = calloffPlacementState(p, asOfDate);

        var calloffComplete = !calloffState.required || calloffState.allPlaced;

        return designStreamsClosed(p, asOfDate) && calloffComplete;
      }

      function remainingApprovalForItem(it, p, asOfDate) {
        if (!it) return 0;
        if (isCompleteItem(it)) return 0;

        var ap = p.approvalPeriod || 0;
        var fr = p.firstRevPeriod || 0;

        var full = p.chain || 0;
        var issuedDate = effectiveIssuedDate(it);

        if (!issuedDate) {
          if (isReissue(it)) {
            return fr + ap;
          }

          return full;
        }

        if (issuedDate && it.cmtsBy && !it.cmtsRec) {
          var commentDays = wdays(asOfDate, it.cmtsBy);
          commentDays = commentDays !== null ? Math.max(0, commentDays) : ap;

          if (isFirstIssue(it)) {
            return commentDays + fr + ap;
          }

          return commentDays;
        }

        if (it.statusRec === "C" && it.cmtsRec) {
          return fr + ap;
        }

        if (it.statusRec === "B") return fr;

        if (it.statusRec === "A" && constructionFlagOn(it.constructionFlag)) {
          return 2;
        }

        return full;
      }

      function remainingApprovalForItems(items, p, asOfDate) {
        var liveItems = getEffectiveLiveItems(
          deliverableItemsAsOf(items, asOfDate),
        );

        if (!liveItems.length) {
          return 0;
        }

        return liveItems.reduce(function (max, it) {
          return Math.max(max, remainingApprovalForItem(it, p, asOfDate));
        }, 0);
      }

      function remainingApprovalForPackage(p, asOfDate) {
        var tsRemaining = remainingApprovalForItems(p.tsItems, p, asOfDate);
        var dwRemaining = remainingApprovalForItems(p.dwItems, p, asOfDate);
        var calcRemaining = remainingApprovalForItems(p.calcItems, p, asOfDate);
        var smpRemaining = remainingApprovalForItems(p.smpItems, p, asOfDate);

        var designRemaining = Math.max(
          tsRemaining,
          dwRemaining,
          calcRemaining,
          smpRemaining,
        );

        var calloffState = calloffPlacementState(p, asOfDate);

        var coOutstanding = calloffState.required && !calloffState.allPlaced;

        var calloffRemaining = coOutstanding ? 1 : 0;

        return Math.max(designRemaining, calloffRemaining);
      }

      function deliverableIsClosed(items, asOfDate) {
        var liveItems = getEffectiveLiveItems(
          deliverableItemsAsOf(items, asOfDate),
        );

        return (
          liveItems.length > 0 &&
          liveItems.every(function (it) {
            return isCompleteItem(it);
          })
        );
      }

      function designFloatForItems(items, p, asOfDate, baseCalloffFloat) {
        if (
          !items.length ||
          baseCalloffFloat === null ||
          baseCalloffFloat === undefined
        ) {
          return null;
        }

        if (deliverableIsClosed(items, asOfDate)) {
          return null;
        }

        var remaining = remainingApprovalForItems(items, p, asOfDate);

        return baseCalloffFloat - remaining;
      }
      function sectionFromFloatAndIssue(f, hasIssue, currentWindowReached) {
        if (!currentWindowReached && !hasIssue) {
          return "OK";
        }

        if (f !== null && f !== undefined && f < 0) return "MIT";
        if (f !== null && f !== undefined && f >= 0 && f <= 5) return "CRIT";

        return "OK";
      }

      function sectionFromProjectedFinish(
        projectedFinish,
        plannedFinish,
        critCO,
        planStart,
        asOfDate,
      ) {
        var plannedStartReached = planStart ? asOfDate >= planStart : true;

        if (planStart && critCO && planStart > critCO) {
          return "MIT";
        }

        if (!plannedStartReached) {
          return "OK";
        }

        if (projectedFinish && critCO && projectedFinish > critCO) {
          return "MIT";
        }

        var floatToCritical =
          projectedFinish && critCO ? wdays(projectedFinish, critCO) : null;

        if (floatToCritical !== null && floatToCritical <= 5) {
          return "CRIT";
        }

        if (
          projectedFinish &&
          plannedFinish &&
          projectedFinish > plannedFinish
        ) {
          return "PAST";
        }

        return "OK";
      }

      function worstSectionName(sections) {
        if (sections.indexOf("MIT") >= 0) return "MIT";
        if (sections.indexOf("CRIT") >= 0) return "CRIT";
        if (sections.indexOf("PAST") >= 0) return "PAST";
        return "OK";
      }

      function applyFloatClass(cell, section) {
        if (!cell || !cell.hasItems) return cell;

        if (
          cell.status === "Closed" ||
          cell.float === null ||
          cell.float === undefined
        ) {
          cell.fCls = "fn";
          return cell;
        }

        if (section === "MIT") {
          cell.fCls = "fr";
        } else if (section === "CRIT") {
          cell.fCls = "fo";
        } else if (section === "PAST") {
          cell.fCls = "fy";
        } else {
          cell.fCls = "fg";
        }

        return cell;
      }

      function dueCountdown(dueDate) {
        if (!dueDate) {
          return { text: "No date", cls: "due-neutral" };
        }

        var d = wdays(TODAY, dueDate);

        if (d < 0) {
          return { text: Math.abs(d) + "d overdue", cls: "due-red" };
        }
        if (d === 0) {
          return { text: "Due today", cls: "due-red" };
        }
        if (d <= 5) {
          return { text: "Due in " + d + "d", cls: "due-orange" };
        }

        return { text: "Due in " + d + "d", cls: "due-green" };
      }

      function itemDueInfo(it, colPlanned) {
        if (isCompleteItem(it)) {
          return {
            text: "—",
            cls: "due-neutral",
            kind: "complete",
            date: null,
            dateLabel: null,
          };
        }

        var issuedDate = effectiveIssuedDate(it);
        var dueDate = null;
        var kind = "none";
        var dateLabel = null;

        if (!issuedDate) {
          dueDate = it.planned || null; // own Planned Issue Date only
          kind = "not-issued";
          dateLabel = "Planned";
        } else if (it.statusRec === "C" && it.cmtsRec) {
          dueDate = it.nextRevPlanned || null;
          kind = "next-revision";
          dateLabel = "Next revision due";
        } else if (it.cmtsBy && !it.cmtsRec) {
          dueDate = it.cmtsBy;
          kind = "comments-due";
          dateLabel = "Comments due";
        }

        var info = dueCountdown(dueDate);
        info.kind = kind;
        info.date = dueDate;
        info.dateLabel = dateLabel;
        return info;
      }

      function mkNote(scenario, dLP, fI, count, type) {
        var c =
          count && count > 1
            ? count + " " + (type || "item") + "s"
            : type || "Item";
        if (scenario === "holden_overdue")
          return c + " not issued — " + dLP + "d past planned date";
        if (scenario === "holden_overdue_C")
          return (
            c +
            " not issued (awaiting reissue after Status C) — " +
            dLP +
            "d past planned date"
          );
        if (scenario === "cmts_overdue")
          return "Comments " + dLP + "d past due date";
        if (scenario === "cmts_due_soon") return "Comments due in " + dLP + "d";
        if (scenario === "closed")
          return "Approved — issue for construction required";
        if (scenario === "closed_B_reissue")
          return (
            "Status B received — P" +
            dLP +
            " reissue planned but not programme-critical"
          );
        if (scenario === "co_overdue")
          return "Not placed — " + dLP + "d past planned date";
        if (scenario === "placed") return "Placed — no further action required";
        return "";
      }

      // PERF: the same deliverable list is snapshotted dozens of times per
      // package with the same date. Snapshots are read-only, so the result is
      // cached per (list, date). A list that changes length is recomputed.
      var deliverableAsOfCache = new WeakMap();

      function deliverableItemsAsOf(items, asOfDate) {
        if (!items || typeof items !== "object") {
          return deliverableItemsAsOfUncached(items, asOfDate);
        }
        var time = asOfDate instanceof Date ? asOfDate.getTime() : String(asOfDate);
        var byDate = deliverableAsOfCache.get(items);
        if (!byDate) {
          byDate = new Map();
          deliverableAsOfCache.set(items, byDate);
        }
        var hit = byDate.get(time);
        if (hit && hit.len === items.length) return hit.result;
        var result = deliverableItemsAsOfUncached(items, asOfDate);
        byDate.set(time, { len: items.length, result: result });
        return result;
      }

      function deliverableItemsAsOfUncached(items, asOfDate) {
        return items.map(function (it) {
          var snapshot = Object.assign({}, it);

          if (snapshot.issued && snapshot.issued > asOfDate) {
            snapshot.issued = null;
          }

          if (
            snapshot.constructionIssued &&
            snapshot.constructionIssued > asOfDate
          ) {
            snapshot.constructionIssued = null;
          }

          if (!effectiveIssuedDate(snapshot)) {
            snapshot.cmtsRec = null;
            snapshot.statusRec = "";
          } else if (snapshot.cmtsRec && snapshot.cmtsRec > asOfDate) {
            snapshot.cmtsRec = null;
            snapshot.statusRec = "";
          }

          if (Array.isArray(snapshot.revisionHistory)) {
            snapshot.revisionHistory = snapshot.revisionHistory.map(
              function (historyItem) {
                var historySnapshot = Object.assign({}, historyItem);

                if (
                  historySnapshot.issued &&
                  historySnapshot.issued > asOfDate
                ) {
                  historySnapshot.issued = null;
                }

                if (
                  historySnapshot.constructionIssued &&
                  historySnapshot.constructionIssued > asOfDate
                ) {
                  historySnapshot.constructionIssued = null;
                }

                if (
                  !historySnapshot.issued &&
                  !historySnapshot.constructionIssued
                ) {
                  historySnapshot.cmtsRec = null;
                  historySnapshot.statusRec = "";
                } else if (
                  historySnapshot.cmtsRec &&
                  historySnapshot.cmtsRec > asOfDate
                ) {
                  historySnapshot.cmtsRec = null;
                  historySnapshot.statusRec = "";
                }

                return historySnapshot;
              },
            );
          }

          return snapshot;
        });
      }

      // ============================================================
      // 07. ASSESSMENT ENGINE
      // ============================================================
      function assessDel(items, colPlanned, fI, asOfDate) {
        asOfDate = asOfDate || TODAY;
        items = deliverableItemsAsOf(items, asOfDate);
        if (!items.length) return { hasItems: false };
        var byRef = byRefSorted(items);
        var refs = Object.keys(byRef);

        var cellState = {
          hasItems: true,
          hasIssue: false,
          programmeIssue: false,
          status: "",
          sCls: "",
          planned: null,
          pCls: "",
          float: null,

          fCls: "fn",
          dot: "",
          note: "",
          nCls: "n",
          colPlanned: colPlanned,
          liveItems: [],
        };

        var worstPriority = 99;
        var allEffClosed = true;
        var earliestPlanned = null;
        refs.forEach(function (ref) {
          var revs = byRef[ref];
          var live = revs[revs.length - 1];
          var prev = revs.length > 1 ? revs[revs.length - 2] : null;
          var issuedDate = effectiveIssuedDate(live);
          var initialPlanned = live.planned || null;
          var revisionDisplayState = getRevisionDisplayState(revs, live);
          var prevStatus = revisionDisplayState.previousStatus || "";

          cellState.liveItems.push(
            Object.assign({}, live, {
              currentStatus: revisionDisplayState.currentStatus,
              previousStatus: revisionDisplayState.previousStatus,
              previousRevision: revisionDisplayState.previousRevision,
            }),
          );

          var effClosed = false;
          var effStatus = "";

          function realStatusLetter(item) {
            var s = String((item && item.statusRec) || "")
              .trim()
              .toUpperCase();
            return s === "A" || s === "B" ? s : "";
          }

          if (isCompleteItem(live)) {
            effClosed = true;
            effStatus = realStatusLetter(live);
          } else if (!issuedDate && prev && isCompleteItem(prev)) {
            effClosed = true;
            effStatus = realStatusLetter(prev);
          }

          if (effClosed) {
            if (!cellState.hasIssue && !cellState.dot) {
              cellState.dot = effStatus;
            }
            return;
          }

          allEffClosed = false;

          var liveDueDate = itemDueInfo(live, colPlanned).date;
          if (
            liveDueDate &&
            (!earliestPlanned || liveDueDate < earliestPlanned)
          ) {
            earliestPlanned = liveDueDate;
          }

          if (issuedDate) {
            if (live.statusRec === "C" && live.cmtsRec) {
              if (5 < worstPriority) {
                worstPriority = 5;
                cellState.hasIssue = true;
                cellState.programmeIssue = true;
                cellState.dot = "C";
                cellState.status = "Reissue required";
                cellState.sCls = "sr";
                var reissueDue = live.nextRevPlanned || null;
                cellState.planned = initialPlanned;
                cellState.pCls =
                  reissueDue && reissueDue < asOfDate ? "sr" : "";
                cellState.float = fI;
                cellState.fCls =
                  fI !== null && fI <= 0
                    ? "fr"
                    : fI !== null && fI <= 5
                      ? "fr"
                      : "fa";
                cellState.note =
                  "Status C received " +
                  fmt(live.cmtsRec) +
                  " — address comments and reissue";
                cellState.nCls = fI !== null && fI < 0 ? "r" : "a";
              }
            } else if (live.cmtsBy && !live.cmtsRec) {
              var d = wdays(asOfDate, live.cmtsBy);
              if (d !== null && d < 0) {
                if (2 < worstPriority) {
                  worstPriority = 2;
                  cellState.hasIssue = true;
                  cellState.programmeIssue = false;
                  cellState.dot = "";
                  cellState.status = "Cmts overdue";
                  cellState.sCls = "sr";
                  cellState.planned = initialPlanned;
                  cellState.pCls = "sr";
                  cellState.float = fI;
                  cellState.fCls =
                    fI !== null && fI <= 0
                      ? "fr"
                      : fI !== null && fI <= 5
                        ? "fr"
                        : "fa";
                  cellState.note = mkNote(
                    "cmts_overdue",
                    Math.abs(d),
                    fI,
                    1,
                    "",
                  );
                  cellState.nCls = fI !== null && fI < 0 ? "r" : "a";
                }
              } else if (d !== null && d <= 2) {
                if (3 < worstPriority) {
                  worstPriority = 3;
                  cellState.hasIssue = false;
                  cellState.dot = "";
                  cellState.status = "Cmts due " + d + "d";
                  cellState.sCls = "sa";
                  cellState.planned = initialPlanned;
                  cellState.pCls = "sa";
                  cellState.float = fI;
                  cellState.fCls = fI !== null && fI <= 5 ? "fr" : "fa";
                  cellState.note = mkNote("cmts_due_soon", d, fI, 1, "");
                  cellState.nCls = "a";
                }
              } else {
                if (worstPriority === 99) {
                  cellState.dot = "";
                  cellState.status = "Issued";
                  cellState.sCls = "";
                  cellState.planned = initialPlanned;
                  cellState.pCls = d !== null && d <= 2 ? "sa" : "";
                  cellState.float = fI;
                  cellState.fCls =
                    fI !== null && fI > 10
                      ? "fg"
                      : fI !== null && fI > 5
                        ? "fa"
                        : "fr";
                }
              }
            } else if (
              (live.statusRec === "A" || live.statusRec === "B") &&
              constructionFlagOn(live.constructionFlag) &&
              !live.constructionIssued
            ) {
              if (4 < worstPriority) {
                worstPriority = 4;
                cellState.hasIssue = true;
                cellState.programmeIssue = true;
                cellState.dot = live.statusRec;
                cellState.status = "Issue for construction";
                cellState.sCls = "sa";
                cellState.float = fI;
                cellState.fCls =
                  fI !== null && fI <= 0
                    ? "fr"
                    : fI !== null && fI <= 5
                      ? "fr"
                      : "fa";
                cellState.note =
                  "Status " +
                  live.statusRec +
                  " received — construction issue required";
                cellState.nCls = fI !== null && fI < 0 ? "r" : "a";
              }
            } else if (live.statusRec === "A") {
              if (worstPriority === 99) {
                cellState.dot = live.statusRec;
                cellState.status = "Closed";
                cellState.sCls = "sg";
                cellState.note = mkNote("closed", 0, null, 1, "");
                cellState.nCls = "g";
              }
            } else {
              if (worstPriority === 99) {
                cellState.status = "Issued";
                cellState.sCls = "";
                cellState.planned = initialPlanned;
                cellState.pCls = "";
                cellState.float = fI;
                cellState.fCls =
                  fI !== null && fI > 10
                    ? "fg"
                    : fI !== null && fI > 5
                      ? "fa"
                      : "fr";
                cellState.note =
                  "Issued " +
                  fmt(issuedDate) +
                  " — awaiting comments/status update";
                cellState.nCls = "n";
              }
            }
          } else {
            var planDate = live.planned || null;
            if (planDate && planDate < asOfDate) {
              var dLate = wdays(planDate, asOfDate);
              var scenario =
                prevStatus === "C" ? "holden_overdue_C" : "holden_overdue";
              if (1 < worstPriority) {
                worstPriority = 1;
                cellState.hasIssue = true;
                cellState.programmeIssue = true;
                cellState.status = "Overdue";
                cellState.sCls = "sr";
                cellState.dot = prevStatus || "";
                cellState.planned = planDate;
                cellState.pCls = "sr";
                cellState.float = fI;
                cellState.fCls =
                  fI !== null && fI <= 0
                    ? "fr"
                    : fI !== null && fI <= 5
                      ? "fr"
                      : "fa";
                cellState.note = mkNote(scenario, dLate, fI, 1, "");
                cellState.nCls = fI !== null && fI < 0 ? "r" : "a";
              }
            } else {
              if (worstPriority === 99) {
                cellState.dot = prevStatus || "";
                cellState.status = "Not issued";
                cellState.sCls = "";
                cellState.planned = planDate;
                cellState.pCls = "";
                cellState.float = fI;
                cellState.fCls =
                  fI !== null && fI > 10
                    ? "fg"
                    : fI !== null && fI > 5
                      ? "fa"
                      : "fr";
              }
            }
          }
        });

        if (allEffClosed && worstPriority === 99) {
          cellState.status = "Closed";
          cellState.sCls = "sg";
          cellState.note = mkNote("closed", 0, null, 1, "");
          cellState.nCls = "g";
          cellState.float = null;
          cellState.fCls = "fn";
          cellState.dueInfo = { text: "Closed", cls: "due-green" };
        } else {
          cellState.dueInfo = dueCountdown(earliestPlanned);
        }

        return cellState;
      }

      function getWorkStart(p, asOfDate) {
        var ws = null;

        [p.tsItems, p.dwItems, p.calcItems, p.smpItems].forEach(
          function (rawItems) {
            var items = deliverableItemsAsOf(rawItems, asOfDate);

            items.forEach(function (it) {
              var s = itemStartDate(it);

              if (s && (!ws || s < ws)) {
                ws = s;
              }
            });
          },
        );

        return ws;
      }

      function packageActualFinishDate(p, asOfDate) {
        var coItemsAsOf = p.coItems.map(function (it) {
          var snapshot = Object.assign({}, it);
          if (snapshot.issued && snapshot.issued > asOfDate) {
            snapshot.issued = null;
          }
          return snapshot;
        });

        var latestCOIssued = null;
        coItemsAsOf.forEach(function (it) {
          if (it.issued && (!latestCOIssued || it.issued > latestCOIssued)) {
            latestCOIssued = it.issued;
          }
        });

        var liveDesignItems = getEffectiveLiveItems(
          deliverableItemsAsOf(p.tsItems, asOfDate),
        ).concat(
          getEffectiveLiveItems(deliverableItemsAsOf(p.dwItems, asOfDate)),
          getEffectiveLiveItems(deliverableItemsAsOf(p.calcItems, asOfDate)),
          getEffectiveLiveItems(deliverableItemsAsOf(p.smpItems, asOfDate)),
        );

        var workEnd = null;
        liveDesignItems.forEach(function (it) {
          var c = itemCompletionDate(it);
          if (c && (!workEnd || c > workEnd)) {
            workEnd = c;
          }
        });

        return laterOf(latestCOIssued, workEnd) || null;
      }

      function rfiIsAnswered(it) {
        return !!(it && it.received);
      }

      function rfiIsManuallyClosed(it) {
        return !!(it && /^closed$/i.test(String(it.status || "").trim()));
      }

      function rfiNeedsAction(it, isPkgClosed) {
        if (!it) return false;
        if (isPkgClosed) return false;
        return !rfiIsAnswered(it) && !rfiIsManuallyClosed(it);
      }

      function rfiIsOverdue(it, asOfDate, isPkgClosed) {
        if (!rfiNeedsAction(it, isPkgClosed) || !it.required) return false;
        return it.required < asOfDate;
      }

      function rfiItemsAsOf(items, asOfDate) {
        return (items || [])
          .map(function (it) {
            if (!it.issued || it.issued > asOfDate) return null;
            var snapshot = Object.assign({}, it);
            if (snapshot.received && snapshot.received > asOfDate) {
              snapshot.received = null;
            }
            return snapshot;
          })
          .filter(function (it) {
            return it;
          });
      }

      function assessRfi(items, asOfDate, isPkgClosed) {
        asOfDate = asOfDate || TODAY;
        var snapshot = rfiItemsAsOf(items, asOfDate);
        if (!snapshot.length) return { hasItems: false };

        var cellState = {
          hasItems: true,
          hasIssue: false,
          status: "",
          sCls: "",
          planned: null,
          pCls: "",
          float: null,
          fCls: "fn",
          note: "",
          nCls: "n",
          liveItems: snapshot,
        };

        var worstPriority = 99;

        snapshot.forEach(function (it) {
          var answered = rfiIsAnswered(it);
          var manuallyClosed = rfiIsManuallyClosed(it);
          var daysToRequired = it.required
            ? wdays(asOfDate, it.required)
            : null;
          var priority, apply;

          if (answered) {
            priority = 6;
            apply = function () {
              cellState.status = "Answered";
              cellState.sCls = "sg";
              cellState.note = "Answered " + fmt(it.received);
              cellState.nCls = "g";
            };
          } else if (manuallyClosed) {
            priority = 5;
            apply = function () {
              cellState.status = "Closed";
              cellState.sCls = "sg";
              cellState.note = "Marked closed";
              cellState.nCls = "g";
            };
          } else if (isPkgClosed) {
            priority = 4;
            apply = function () {
              cellState.status = "Closed — unanswered";
              cellState.sCls = "sa";
              cellState.planned = it.required;
              cellState.float = daysToRequired;
              cellState.fCls = "fy";
              cellState.note = "Package closed before a response was received";
              cellState.nCls = "a";
            };
          } else if (daysToRequired !== null && daysToRequired < 0) {
            priority = 1;
            apply = function () {
              cellState.hasIssue = true;
              cellState.status = "Overdue";
              cellState.sCls = "sr";
              cellState.planned = it.required;
              cellState.pCls = "sr";
              cellState.float = daysToRequired;
              cellState.fCls = "fr";
              cellState.note =
                Math.abs(daysToRequired) + "d overdue for response";
              cellState.nCls = "r";
            };
          } else if (daysToRequired !== null && daysToRequired <= 2) {
            priority = 2;
            apply = function () {
              cellState.status = "Due " + daysToRequired + "d";
              cellState.sCls = "sa";
              cellState.planned = it.required;
              cellState.pCls = "sa";
              cellState.float = daysToRequired;
              cellState.fCls = "fo";
              cellState.note = "Response due in " + daysToRequired + "d";
              cellState.nCls = "a";
            };
          } else {
            priority = 3;
            apply = function () {
              cellState.status = "Awaiting response";
              cellState.sCls = "";
              cellState.planned = it.required;
              cellState.float = daysToRequired;
              cellState.fCls =
                daysToRequired !== null && daysToRequired > 10 ? "fg" : "fa";
            };
          }

          if (priority < worstPriority) {
            worstPriority = priority;
            apply();
          }
        });

        return cellState;
      }

      function summariseRfis(p, asOfDate, isPkgClosed) {
        var items = rfiItemsAsOf(p.rfiItems, asOfDate);
        var open = 0;
        var overdue = 0;
        items.forEach(function (it) {
          if (rfiNeedsAction(it, isPkgClosed)) open++;
          if (rfiIsOverdue(it, asOfDate, isPkgClosed)) overdue++;
        });
        return { total: items.length, open: open, overdue: overdue };
      }
      function assessDesignStream(
        items,
        plannedDate,
        pkg,
        asOfDate,
        availableToCalloff,
        plannedStartReached,
      ) {
        var float = designFloatForItems(
          ownItems(items),
          pkg,
          asOfDate,
          availableToCalloff,
        );

        var assessment = assessDel(items, plannedDate, float, asOfDate);

        var section = sectionFromFloatAndIssue(
          float,
          assessment.programmeIssue,
          plannedStartReached,
        );

        applyFloatClass(assessment, section);

        return {
          float: float,
          assessment: assessment,
          section: section,
        };
      }

      function assessCalloff(
        pkg,
        calloffState,
        plannedFinish,
        planStart,
        asOfDate,
      ) {
        var coNI = calloffState.items.filter(function (it) {
          return !it.issued;
        });

        var coAnyPlaced = calloffState.anyPlaced;
        var coPlaced = calloffState.required && calloffState.allPlaced;

        var calloffFloat = pkg.critCO ? wdays(asOfDate, pkg.critCO) : null;

        var plannedStartReached = planStart ? asOfDate >= planStart : true;

        var coC = {
          hasItems: true,
          hasIssue: false,
          status: "—",
          sCls: "",
          float: null,
          fCls: "fn",
          note: "",
          nCls: "n",
        };

        if (coPlaced) {
          coC.status = "Placed";
          coC.sCls = "sg";
          coC.note = mkNote("placed", 0, null, 1, "");
          coC.nCls = "g";
          coC.float = null;
        } else {
          coC.float = calloffFloat;

          if (
            plannedFinish &&
            plannedFinish < asOfDate &&
            plannedStartReached &&
            coNI.length
          ) {
            coC.hasIssue = true;

            var d = wdays(plannedFinish, asOfDate);

            if (coAnyPlaced) {
              coC.status =
                calloffFloat !== null && calloffFloat < 0
                  ? "Partially placed - overdue & critical"
                  : "Partially placed - overdue";
            } else {
              coC.status =
                calloffFloat !== null && calloffFloat < 0
                  ? "Overdue & critical"
                  : "Overdue";
            }

            coC.sCls = calloffFloat !== null && calloffFloat < 0 ? "sr" : "sa";

            coC.note = coAnyPlaced
              ? "Partially placed - " +
                coNI.length +
                " call-off" +
                (coNI.length === 1 ? "" : "s") +
                " outstanding"
              : mkNote("co_overdue", d, calloffFloat, 1, "");

            coC.nCls = calloffFloat !== null && calloffFloat < 0 ? "r" : "a";
          } else if (coNI.length) {
            coC.status = coAnyPlaced ? "Partially placed" : "Not issued";

            if (coAnyPlaced) {
              coC.note =
                coNI.length +
                " call-off" +
                (coNI.length === 1 ? "" : "s") +
                " still outstanding";
            }
          }
        }

        return coC;
      }

      function assess(pkg, asOfDate) {
        asOfDate = asOfDate || TODAY;

        var planStart = packagePlannedStart(pkg);

        var remainingApprovalDays = remainingApprovalForPackage(pkg, asOfDate);
        var plannedFinish = packagePlannedFinish(pkg, planStart);

        var workStart = getWorkStart(pkg, asOfDate);
        var notStarted = !workStart;

        var greyStartDate = notStarted
          ? laterOf(planStart, asOfDate)
          : asOfDate;

        var designComplete = designStreamsClosed(pkg, asOfDate);

        var projectedFinish = notStarted
          ? planStart && asOfDate < planStart
            ? addWdays(greyStartDate, wdays(planStart, plannedFinish))
            : addWdays(greyStartDate, remainingApprovalDays)
          : designComplete && remainingApprovalDays <= 0
            ? packageActualFinishDate(pkg, asOfDate) || greyStartDate
            : addWdays(greyStartDate, remainingApprovalDays);

        var availableToCalloff =
          pkg.critCO && greyStartDate ? wdays(greyStartDate, pkg.critCO) : null;

        var plannedNegFloat =
          projectedFinish && pkg.critCO && projectedFinish > pkg.critCO;

        var plannedStartReached = planStart ? asOfDate >= planStart : true;

        var ts = assessDesignStream(
          pkg.tsItems,
          pkg.tsPlanned,
          pkg,
          asOfDate,
          availableToCalloff,
          plannedStartReached,
        );

        var dw = assessDesignStream(
          pkg.dwItems,
          pkg.dwPlanned,
          pkg,
          asOfDate,
          availableToCalloff,
          plannedStartReached,
        );

        var calc = assessDesignStream(
          pkg.calcItems,
          pkg.tsPlanned,
          pkg,
          asOfDate,
          availableToCalloff,
          plannedStartReached,
        );

        var smp = assessDesignStream(
          pkg.smpItems,
          planStart,
          pkg,
          asOfDate,
          availableToCalloff,
          plannedStartReached,
        );

        var fTS = ts.float;
        var fDW = dw.float;
        var fCAL = calc.float;
        var fSMP = smp.float;

        var tsC = ts.assessment;
        var dwC = dw.assessment;
        var calcC = calc.assessment;
        var smpC = smp.assessment;

        var isPkgClosed = isClosedPackage(pkg, asOfDate);

        var rfiC = assessRfi(pkg.rfiItems, asOfDate, isPkgClosed);

        var calloffState = calloffPlacementState(pkg, asOfDate);

        var orderedRisk = orderedAtRiskState(pkg, asOfDate);

        var coC = assessCalloff(
          pkg,
          calloffState,
          plannedFinish,
          planStart,
          asOfDate,
        );

        var coEarliest = plannedFinish;

        var tsSection = ts.section;
        var dwSection = dw.section;
        var calcSection = calc.section;
        var smpSection = smp.section;

        var coSection =
          coC.status === "Placed" ||
          coC.float === null ||
          coC.float === undefined
            ? "OK"
            : coC.float < 0
              ? "MIT"
              : coC.float <= 5
                ? "CRIT"
                : "OK";

        applyFloatClass(coC, coSection);

        var minFloat = worstFloat([fTS, fDW, fCAL, fSMP, coC.float]);

        var projectionSection = sectionFromProjectedFinish(
          projectedFinish,
          plannedFinish,
          pkg.critCO,
          planStart,
          asOfDate,
        );

        var procurementComplete =
          calloffState.required && calloffState.allPlaced;

        var section;

        if (procurementComplete) {
          section = worstSectionName([
            tsC.hasIssue ? (plannedNegFloat ? "MIT" : "PAST") : "OK",

            dwC.hasIssue ? (plannedNegFloat ? "MIT" : "PAST") : "OK",

            calcC.hasIssue ? (plannedNegFloat ? "MIT" : "PAST") : "OK",

            smpC.hasIssue ? (plannedNegFloat ? "MIT" : "PAST") : "OK",
          ]);
        } else {
          section = worstSectionName([
            projectionSection,
            tsSection,
            dwSection,
            calcSection,
            smpSection,
            coSection,
          ]);
        }

        return {
          section: section,
          minFloat: minFloat,
          fI: minFloat,
          fCO: coC.float,
          plannedNegFloat: plannedNegFloat,
          remainingApprovalDays: remainingApprovalDays,
          plannedFinish: plannedFinish,
          projectedFinish: projectedFinish,

          tsC: tsC,
          dwC: dwC,
          calcC: calcC,
          smpC: smpC,
          coC: coC,

          calloffState: calloffState,
          orderedAtRiskState: orderedRisk,
          rfiC: rfiC,

          coEarliest: coEarliest,

          deliverableFloats: {
            techSub: fTS,
            drawings: fDW,
            calculations: fCAL,
            samples: fSMP,
          },

          deliverableSections: {
            techSub: tsSection,
            drawings: dwSection,
            calculations: calcSection,
            samples: smpSection,
            calloff: coSection,
          },
        };
      }
      function packageHasAnyTrackedItems(p) {
        return (
          p.tsItems.length > 0 ||
          p.dwItems.length > 0 ||
          p.calcItems.length > 0 ||
          p.smpItems.length > 0 ||
          p.coItems.length > 0 ||
          p.rfiItems.length > 0
        );
      }

      function computeAssessedList(data, asOfDate) {
        var pkgList = Object.values(data.pkgs).filter(
          packageHasAnyTrackedItems,
        );
        return pkgList.map(function (p) {
          var a = assess(p, asOfDate);
          a.pkg = p;
          a.isClosed = isClosedPackage(p, asOfDate);
          return a;
        });
      }

      function getSummaryCounts(data, asOfDate, filterFn) {
        var packages = Object.values(data.pkgs).filter(function (p) {
          return (
            packageHasAnyTrackedItems(p) &&
            !isClosedPackage(p, asOfDate) &&
            (!filterFn || filterFn(p))
          );
        });
        var counts = { mitigation: 0, critical: 0, past: 0, onTrack: 0 };
        packages.forEach(function (p) {
          var section = assess(p, asOfDate).section;
          if (section === "MIT") counts.mitigation++;
          else if (section === "CRIT") counts.critical++;
          else if (section === "PAST") counts.past++;
          else if (section === "OK") counts.onTrack++;
        });
        return counts;
      }

      function updateSummaryComparison(current, previous) {
        [
          { id: "sT1", key: "mitigation", increaseGood: false },
          { id: "sT2", key: "critical", increaseGood: false },
          { id: "sT3", key: "past", increaseGood: false },
          { id: "sT4", key: "onTrack", increaseGood: true },
        ].forEach(function (metric) {
          var el = document.getElementById(metric.id);
          el.className = "sum-trend neutral";
          var difference = current[metric.key] - previous[metric.key];
          if (difference === 0) {
            el.textContent = "→ no change";
            return;
          }
          var movementGood = metric.increaseGood
            ? difference > 0
            : difference < 0;
          el.className = "sum-trend " + (movementGood ? "good" : "bad");
          el.textContent =
            (difference > 0 ? "↑ +" : "↓ ") + difference + " vs last week";
        });
      }

      // ============================================================
      // 08. TIMELINE MODEL & GANTT UTILITIES
      // ============================================================
      function latestDate(dates) {
        var valid = dates.filter(function (d) {
          return d;
        });
        return valid.length
          ? valid.reduce(function (latest, d) {
              return d > latest ? d : latest;
            }, valid[0])
          : null;
      }

      function markerClass(pct) {
        if (pct <= 3) return " start";
        if (pct >= 97) return " end";
        return "";
      }

      function spaceTimelineMarkers(markers) {
        var sorted = markers.slice().sort(function (a, b) {
          return a.pct - b.pct;
        });

        var byDate = {};

        sorted.forEach(function (m) {
          if (!m.date) return;
          var key = dateKey(m.date);
          (byDate[key] = byDate[key] || []).push(m);
        });

        Object.keys(byDate).forEach(function (key) {
          var group = byDate[key];
          if (group.length !== 2) return;

          group[0].calloffPair = true;
          group[1].calloffPair = true;

          var leftMarker = group[0].pct <= group[1].pct ? group[0] : group[1];
          var rightMarker = leftMarker === group[0] ? group[1] : group[0];

          leftMarker.calloffPairSide = "left";
          rightMarker.calloffPairSide = "right";
        });

        sorted.forEach(function (m) {
          m.yShift = 0;
          m.xShift = 0;
        });

        return markers;
      }

      function renderTimelineMarker(m) {
        var xShift = m.xShift || 0;
        var yShift = m.yShift || 0;

        var dateHtml = m.date
          ? '<span class="tl-mark-date">' + fmt(m.date) + "</span>"
          : "";

        var alignClass = m.calloffPairSide
          ? m.calloffPairSide === "left"
            ? " end"
            : " start"
          : markerClass(m.pct);

        var pairKeyAttr = m.calloffPair
          ? ' data-tl-pair-key="' + dateKey(m.date) + '"'
          : "";

        return (
          '<svg class="tl-mark-tail" xmlns="http://www.w3.org/2000/svg"></svg>' +
          '<span class="tl-mark ' +
          m.cls +
          alignClass +
          '" data-tl-pct="' +
          m.pct +
          '"' +
          pairKeyAttr +
          ' style="left:' +
          m.pct +
          "%;--xshift:" +
          xShift +
          "px;--yshift:" +
          yShift +
          'px">' +
          '<span class="tl-mark-label">' +
          m.label +
          "</span>" +
          dateHtml +
          "</span>"
        );
      }

      function buildTimelineModel(cfg) {
        var sameDayComplete =
          cfg.progressEndClass === "finish" &&
          cfg.progressStart &&
          cfg.progressEndDate &&
          cfg.progressStart.getTime() === cfg.progressEndDate.getTime();

        var progressRenderEndDate = sameDayComplete
          ? addWdays(cfg.progressStart, 1)
          : cfg.progressEndDate;

        var timelineStart =
          earliestDate([
            cfg.workStart,
            cfg.progressStart,
            cfg.planStart,
            cfg.critCO,
            cfg.debugExtra || null, // DEBUG: board finish bar
          ]) || TODAY;

        var timelineEnd =
          latestDate([
            cfg.site,
            cfg.plannedFinish,
            cfg.projectedFinish,
            cfg.progressEndDate,
            progressRenderEndDate,
            cfg.critCO ? addWdays(cfg.critCO, 5) : null,
            cfg.showToday ? TODAY : null,
            cfg.debugExtra || null, // DEBUG: board finish bar
          ]) || addWdays(timelineStart, 1);

        var totalSpan = wdays(timelineStart, timelineEnd);
        if (!totalSpan || totalSpan <= 0) {
          timelineEnd = addWdays(timelineStart, 1);
          totalSpan = 1;
        }

        function datePct(d) {
          return d
            ? clamp((wdays(timelineStart, d) / totalSpan) * 100, 0, 100)
            : 0;
        }

        var greenLeftPct = datePct(cfg.planStart || timelineStart);
        var greenRightPct = datePct(
          cfg.plannedFinish || cfg.planStart || timelineStart,
        );
        var greenPct = Math.max(0, greenRightPct - greenLeftPct);

        var orangeLeftDate = cfg.plannedFinish;
        var orangeLeftPct = datePct(orangeLeftDate);
        var orangeRightPct = datePct(cfg.critCO);
        var orangeDays =
          orangeLeftDate && cfg.critCO ? wdays(orangeLeftDate, cfg.critCO) : 0;
        var orangePct =
          orangeDays > 0 ? Math.max(0, orangeRightPct - orangeLeftPct) : 0;

        var redLeftPct = datePct(cfg.critCO);
        var redPct = cfg.critCO ? Math.max(0, 100 - redLeftPct) : 0;

        var doneLeftPct = datePct(cfg.progressStart);
        var doneRightPct =
          cfg.progressStart && progressRenderEndDate
            ? datePct(progressRenderEndDate)
            : doneLeftPct;

        var donePct = Math.max(0, doneRightPct - doneLeftPct);

        if (sameDayComplete) {
          donePct = Math.max(donePct, 2);
        }

        var greyLeftPct =
          cfg.remainingApprovalDays > 0 ? datePct(cfg.greyStartDate) : 0;
        var greyRightPct =
          cfg.remainingApprovalDays > 0 ? datePct(cfg.projectedFinish) : 0;
        var greyWidthPct =
          cfg.remainingApprovalDays > 0
            ? Math.max(0, greyRightPct - greyLeftPct)
            : 0;

        var programmeMarkers = [];

        if (cfg.planStart) {
          programmeMarkers.push({
            cls: "planned",
            pct: datePct(cfg.planStart),
            label: "Plan start",
            date: cfg.planStart,
          });
        }

        if (cfg.plannedFinish) {
          programmeMarkers.push({
            cls: "planfinish",
            pct: datePct(cfg.plannedFinish),
            label: "Planned CO",
            date: cfg.plannedFinish,
          });
        }

        if (cfg.critCO) {
          programmeMarkers.push({
            cls: "calloff",
            pct: datePct(cfg.critCO),
            label: "Critical CO",
            date: cfg.critCO,
          });
        }

        if (cfg.site) {
          programmeMarkers.push({
            cls: "finish",
            pct: datePct(cfg.site),
            label: "Site",
            date: cfg.site,
          });
        }

        var progressMarkers = [];

        if (cfg.progressStart) {
          progressMarkers.push({
            cls: "done",
            pct: datePct(cfg.progressStart),
            label: "Started",
            date: cfg.progressStart,
          });
        }

        if (cfg.showToday && cfg.workStart) {
          var todayPct = datePct(TODAY);
          var startPct = datePct(cfg.progressStart);
          var finishPct = datePct(cfg.projectedFinish);

          if (
            Math.abs(todayPct - startPct) > 8 &&
            Math.abs(todayPct - finishPct) > 8
          ) {
            progressMarkers.push({
              cls: "today",
              pct: todayPct,
              label: "Today",
              date: TODAY,
            });
          }
        }

        if (cfg.projectedFinish) {
          progressMarkers.push({
            cls: cfg.progressEndClass || "finish",
            pct: datePct(cfg.projectedFinish),
            label: cfg.progressEndLabel,
            date: cfg.progressEndDisplayDate,
          });
        }

        return {
          greenLeftPct: greenLeftPct,
          greenPct: greenPct,
          orangeLeftPct: orangeLeftPct,
          orangePct: orangePct,
          redLeftPct: redLeftPct,
          redPct: redPct,
          doneLeftPct: doneLeftPct,
          donePct: donePct,
          greyLeftPct: greyLeftPct,
          greyWidthPct: greyWidthPct,
          programmeMarkers: spaceTimelineMarkers(programmeMarkers),
          progressMarkers: spaceTimelineMarkers(progressMarkers),
          floatLabel: cfg.floatLabel,
          floatColor: cfg.floatColor,
          startLabel: fmt(timelineStart),
          endLabel: fmt(timelineEnd),
          timelineStart: timelineStart,
          totalSpan: totalSpan,
        };
      }

      function floatPillClass(tl) {
        if (tl.floatColor === "var(--red)") return "red";
        if (tl.floatColor === "var(--orange)") return "orange";
        if (tl.floatColor === "var(--yellow-ink)") return "yellow";
        if (tl.floatColor === "var(--green)") return "green";
        return "neutral";
      }

      function floatPillMarkup(tl) {
        return (
          '<span class="tl-float-pill ' +
          floatPillClass(tl) +
          '">' +
          esc(tl.floatLabel) +
          "</span>"
        );
      }

      function renderTimeline(tl, hideFloatPill) {
        var h = '<div class="tl-wrap">';

        h += '<div class="tl-axis programme">';
        tl.programmeMarkers.forEach(function (m) {
          h += renderTimelineMarker(m);
        });
        h += "</div>";

        h +=
          '<div class="tl-bar-pair" data-tl-start="' +
          dateKey(tl.timelineStart) +
          '" data-tl-span="' +
          tl.totalSpan +
          '">';

        h +=
          '<div class="tl-zones scaled tl-reveal" style="clip-path:inset(0 100% 0 0 round 7px)">';
        if (tl.greenPct > 0)
          h +=
            '<div class="tl-z-green" style="left:' +
            tl.greenLeftPct +
            "%;width:" +
            tl.greenPct +
            '%"></div>';
        if (tl.orangePct > 0)
          h +=
            '<div class="tl-z-orange" style="left:' +
            tl.orangeLeftPct +
            "%;width:" +
            tl.orangePct +
            '%"></div>';
        if (tl.redPct > 0)
          h +=
            '<div class="tl-z-red" style="left:' +
            tl.redLeftPct +
            "%;width:" +
            tl.redPct +
            '%"></div>';
        h += "</div>";

        h +=
          '<div class="tl-prog tl-reveal" style="clip-path:inset(0 100% 0 0 round 7px)">';
        if (tl.donePct > 0)
          h +=
            '<div class="tl-done" style="left:' +
            tl.doneLeftPct +
            "%;width:" +
            tl.donePct +
            '%"></div>';
        if (tl.greyWidthPct > 0)
          h +=
            '<div class="tl-remain" style="left:' +
            tl.greyLeftPct +
            "%;width:" +
            tl.greyWidthPct +
            '%"></div>';
        h += "</div>";

        h += "</div>";

        h += '<div class="tl-axis progress">';
        tl.progressMarkers.forEach(function (m) {
          h += renderTimelineMarker(m);
        });
        h += "</div>";

        if (!hideFloatPill) {
          h +=
            '<div class="tl-labels"><span></span>' +
            floatPillMarkup(tl) +
            "</div>";
        }
        h += "</div>";

        return h;
      }

      function computePackageTimeline(a) {
        var p = a.pkg;

        var planStart = packagePlannedStart(p);

        var workEnd = null;

        var tsAsOf = deliverableItemsAsOf(p.tsItems, TODAY);
        var dwAsOf = deliverableItemsAsOf(p.dwItems, TODAY);
        var calcAsOf = deliverableItemsAsOf(p.calcItems, TODAY);
        var smpAsOf = deliverableItemsAsOf(p.smpItems, TODAY);
        var liveDesignItems = getEffectiveLiveItems(tsAsOf).concat(
          getEffectiveLiveItems(dwAsOf),
          getEffectiveLiveItems(calcAsOf),
          getEffectiveLiveItems(smpAsOf),
        );

        var workStart = getWorkStart(p, TODAY);

        liveDesignItems.forEach(function (it) {
          var c = itemCompletionDate(it);

          if (c && (!workEnd || c > workEnd)) {
            workEnd = c;
          }
        });

        var allDesignComplete =
          liveDesignItems.length === 0 ||
          liveDesignItems.every(function (it) {
            return isCompleteItem(it);
          });

        var calloffState = calloffPlacementState(p, TODAY);

        var coPlaced = !calloffState.required || calloffState.allPlaced;

        var actualFinish = packageActualFinishDate(p, TODAY);

        var allPackageComplete = allDesignComplete && coPlaced && !!actualFinish;

        var remainingApprovalDays = remainingApprovalForPackage(p, TODAY);
        var plannedFinish = packagePlannedFinish(p, planStart);

        var notStarted = !workStart;

        var greyStartDate = notStarted ? laterOf(planStart, TODAY) : TODAY;

        var projectedFinish = notStarted
          ? planStart && TODAY < planStart
            ? addWdays(greyStartDate, wdays(planStart, plannedFinish))
            : addWdays(greyStartDate, remainingApprovalDays)
          : allDesignComplete && remainingApprovalDays <= 0
            ? actualFinish || greyStartDate
            : addWdays(greyStartDate, remainingApprovalDays);

        // CHANGE 4: the board is the source of the projected finish. The app's own
        // calculation above is only a fallback when the board's Projected Finish
        // Summary is blank, or once the whole package is complete.
        var boardProjected = a.boardMeta && a.boardMeta.boardProjected;
        if (boardProjected && !allPackageComplete) {
          projectedFinish = boardProjected;
          remainingApprovalDays =
            boardProjected > greyStartDate ? wdays(greyStartDate, boardProjected) : 0;
        }

        // CHANGE 7: no design deliverables and no board Projected Finish. The only
        // thing left is placing the call-off, so the grey bar runs to the call-off's
        // planned date (latest unplaced call-off, else Planned Finish) - the same
        // date the board's Float is measured from for these packages.
        var coDueDate = null;
        var noDesignPackage =
          !boardProjected &&
          (p.tsItems || []).length + (p.dwItems || []).length +
            (p.calcItems || []).length + (p.smpItems || []).length === 0;
        // CHANGE 7 reverted (Change 10): Float for no-design packages now counts from
        // today, so the grey bar stays at today ("Call-off outstanding"), as in the tool.
        if (false && noDesignPackage && !coPlaced) {
          (p.coItems || []).forEach(function (it) {
            if (!it.issued && it.planned && (!coDueDate || it.planned > coDueDate)) {
              coDueDate = it.planned;
            }
          });
          coDueDate = coDueDate || plannedFinish;
          if (coDueDate && coDueDate > greyStartDate) {
            projectedFinish = coDueDate;
            remainingApprovalDays = wdays(greyStartDate, coDueDate);
          }
        }

        // Never fabricate a forecast or completion date for missing package data.
        if (a.dataIncomplete) {
          projectedFinish = null;
          remainingApprovalDays = 0;
        }

        var progressStart = workStart;
        var progressEndDate = allPackageComplete
          ? actualFinish
          : workStart
            ? TODAY
            : null;

        var finishLabel;
        var finishDisplayDate = null;

        if (a.dataIncomplete) {
          finishLabel = "Data incomplete";
        } else if (allPackageComplete) {
          finishLabel = "Complete";
          finishDisplayDate = projectedFinish;
        } else if (allDesignComplete && !coPlaced) {
          finishLabel = "Call-off outstanding";
          // CHANGE 7: show the call-off's planned date at the end of the grey bar.
          if (coDueDate && coDueDate > greyStartDate) {
            finishLabel = "Call-off due";
            finishDisplayDate = coDueDate;
          }
        } else if (remainingApprovalDays > 0) {
          finishLabel = "Finish";
          finishDisplayDate = projectedFinish;
        } else {
          finishLabel = "Today";
          finishDisplayDate = TODAY;
        }

        var programmeOverrunDays =
          a.plannedNegFloat && p.critCO && projectedFinish
            ? Math.abs(wdays(p.critCO, projectedFinish))
            : null;

        var floatLabel = a.plannedNegFloat
          ? "⚠ Programme Risk" +
            (programmeOverrunDays !== null
              ? " - " +
                programmeOverrunDays +
                " day" +
                (programmeOverrunDays === 1 ? "" : "s") +
                " over"
              : " as entered")
          : a.minFloat !== null
            ? a.minFloat < 0
              ? Math.abs(a.minFloat) + "d past critical"
              : a.minFloat + "d float remaining"
            : "On track";

        var floatColor = a.plannedNegFloat
          ? "var(--red)"
          : a.minFloat !== null && a.minFloat < 0
            ? "var(--red)"
            : a.minFloat !== null && a.minFloat <= 5
              ? "var(--orange)"
              : a.section === "PAST"
                ? "var(--yellow-ink)"
                : a.section === "OK"
                  ? "var(--green)"
                  : "var(--orange)";

        var tl = buildTimelineModel({
          planStart: planStart,
          plannedFinish: plannedFinish,
          critIssue: p.critIssue,
          critCO: p.critCO,
          site: p.site,
          workStart: workStart,
          progressStart: progressStart,
          progressEndDate: progressEndDate,
          greyStartDate: greyStartDate,
          projectedFinish: projectedFinish,
          remainingApprovalDays: remainingApprovalDays,
          progressEndLabel: finishLabel,
          progressEndDisplayDate: finishDisplayDate,
          progressEndClass: allPackageComplete ? "finish" : "today",
          showToday: true,
          floatLabel: floatLabel,
          floatColor: floatColor,
        });

        return {
          tl: tl,
          planStart: planStart,
          plannedFinish: plannedFinish,
          projectedFinish: projectedFinish,
          actualStart: progressStart,
          actualEnd: progressEndDate,
        };
      }

      function calDays(a, b) {
        return Math.round((b.getTime() - a.getTime()) / 86400000);
      }

      function computeClientGanttScale(openAssessed) {
        var starts = [TODAY];
        var ends = [];

        openAssessed.forEach(function (a) {
          var timelineData = computePackageTimeline(a);

          if (timelineData.planStart) {
            starts.push(timelineData.planStart);
          }

          if (timelineData.actualStart) {
            starts.push(timelineData.actualStart);
          }

          if (a.pkg.critCO) {
            ends.push(a.pkg.critCO);
          }

          if (timelineData.projectedFinish) {
            ends.push(timelineData.projectedFinish);
          }

          if (timelineData.plannedFinish) {
            ends.push(timelineData.plannedFinish);
          }

          if (timelineData.actualEnd) {
            ends.push(timelineData.actualEnd);
          }
        });

        var rawStart = earliestDate(starts) || TODAY;
        var rawEnd = latestDate(ends) || addWdays(rawStart, 30);

        if (rawEnd.getTime() <= rawStart.getTime()) {
          rawEnd = addWdays(rawStart, 1);
        }

        var start = new Date(rawStart.getFullYear(), rawStart.getMonth(), 1);
        var end = new Date(rawEnd.getFullYear(), rawEnd.getMonth() + 1, 0);

        var totalDays = Math.max(1, calDays(start, end));

        return {
          start: start,
          end: end,
          totalDays: totalDays,
          datePct: function (d) {
            return d ? clamp((calDays(start, d) / totalDays) * 100, 0, 100) : 0;
          },
        };
      }

      function buildGanttMonthBands(scale) {
        var bands = [];
        var cursor = new Date(
          scale.start.getFullYear(),
          scale.start.getMonth(),
          1,
        );

        while (cursor.getTime() <= scale.end.getTime()) {
          var nextMonth = new Date(
            cursor.getFullYear(),
            cursor.getMonth() + 1,
            1,
          );
          var bandStart = cursor > scale.start ? cursor : scale.start;
          var bandEnd = nextMonth < scale.end ? nextMonth : scale.end;
          var leftPct = scale.datePct(bandStart);
          var widthPct = Math.max(0, scale.datePct(bandEnd) - leftPct);

          bands.push({
            label: cursor.toLocaleDateString("en-GB", {
              month: "short",
              year:
                cursor.getFullYear() !== scale.start.getFullYear()
                  ? "2-digit"
                  : undefined,
            }),
            leftPct: leftPct,
            widthPct: widthPct,
          });

          cursor = nextMonth;
        }

        return bands;
      }

      function ganttDividersHtml(bands) {
        return bands
          .map(function (band) {
            return band.leftPct > 0.3
              ? '<div class="cli-gantt-divider" style="left:' +
                  band.leftPct +
                  '%"></div>'
              : "";
          })
          .join("");
      }

      function ganttHorizontalLinesHtml(rowCount, headerHeightPx, rowHeightPx) {
        var h = "";

        for (var i = 0; i <= rowCount; i++) {
          var topPx = headerHeightPx + i * rowHeightPx;
          h +=
            '<div class="cli-gantt-hline" style="top:' + topPx + 'px"></div>';
        }

        return h;
      }

      function renderClientGanttScaleHtml(bands) {
        var h = '<div class="cli-gantt-scale-row">';
        h += '<div class="cli-gantt-scale-label">Package</div>';
        h += '<div class="cli-gantt-scale-track">';

        bands.forEach(function (band) {
          h +=
            '<div class="cli-gantt-scale-band" style="left:' +
            band.leftPct +
            "%;width:" +
            band.widthPct +
            '%">' +
            esc(band.label) +
            "</div>";
        });

        h += "</div></div>";
        return h;
      }

      function clientGanttLegendHtml() {
        return (
          '<div class="cli-gantt-legend">' +
          '<div class="cli-gantt-status-legend">' +
          '<span class="cli-gantt-status-item">' +
          '<span class="cli-gantt-status-swatch green"></span>' +
          "On track" +
          "</span>" +
          '<span class="cli-gantt-status-item">' +
          '<span class="cli-gantt-status-swatch yellow"></span>' +
          "Off plan" +
          "</span>" +
          '<span class="cli-gantt-status-item">' +
          '<span class="cli-gantt-status-swatch orange"></span>' +
          "Approaching critical" +
          "</span>" +
          '<span class="cli-gantt-status-item">' +
          '<span class="cli-gantt-status-swatch red"></span>' +
          "Critical" +
          "</span>" +
          "</div>" +
          '<div class="cli-gantt-timeline-legend">' +
          '<span class="cli-gantt-legend-item">' +
          '<span class="cli-gantt-legend-bar baseline"></span>' +
          "Baseline programme" +
          "</span>" +
          '<span class="cli-gantt-legend-item">' +
          '<span class="cli-gantt-legend-bar actual"></span>' +
          "Work completed" +
          "</span>" +
          '<span class="cli-gantt-legend-item">' +
          '<span class="cli-gantt-legend-bar remaining"></span>' +
          "Remaining work" +
          "</span>" +
          '<span class="cli-gantt-legend-item">' +
          '<span class="cli-gantt-legend-diamond critical-order"></span>' +
          "Critical order date" +
          "</span>" +
          '<span class="cli-gantt-legend-item">' +
          '<span class="cli-gantt-legend-diamond"></span>' +
          "Baseline site installation date" +
          "</span>" +
          "</div>" +
          "</div>"
        );
      }

      function clientPackageSeverityValue(a) {
        if (a.section === "MIT") {
          if (a.plannedNegFloat && a.pkg.critCO && a.projectedFinish) {
            return Math.abs(wdays(a.pkg.critCO, a.projectedFinish));
          }

          return a.minFloat !== null && a.minFloat !== undefined
            ? Math.abs(a.minFloat)
            : 0;
        }

        if (a.section === "CRIT") {
          return a.minFloat !== null && a.minFloat !== undefined
            ? a.minFloat
            : Infinity;
        }

        if (a.section === "PAST") {
          return clientBreakdownPastPlannedDays(a) || 0;
        }

        return 0;
      }

      function compareClientPackageCriticality(a, b) {
        var criticalityOrder = {
          MIT: 0,
          CRIT: 1,
          PAST: 2,
          OK: 3,
        };

        var aRank =
          criticalityOrder[a.section] !== undefined
            ? criticalityOrder[a.section]
            : 3;

        var bRank =
          criticalityOrder[b.section] !== undefined
            ? criticalityOrder[b.section]
            : 3;

        if (aRank !== bRank) {
          return aRank - bRank;
        }

        if (a.section === "OK") {
          var aPlannedStart = packagePlannedStart(a.pkg);

          var bPlannedStart = packagePlannedStart(b.pkg);

          if (aPlannedStart && bPlannedStart) {
            var dateDifference =
              aPlannedStart.getTime() - bPlannedStart.getTime();

            if (dateDifference !== 0) {
              return dateDifference;
            }
          } else if (aPlannedStart) {
            return -1;
          } else if (bPlannedStart) {
            return 1;
          }

          return String(a.pkg.name).localeCompare(String(b.pkg.name));
        }

        var aSeverity = clientPackageSeverityValue(a);
        var bSeverity = clientPackageSeverityValue(b);

        if (a.section === "CRIT") {
          return aSeverity - bSeverity;
        }

        return bSeverity - aSeverity;
      }

      function buildClientGanttBlocks(assessed) {
        var nextMonthIndex = TODAY.getMonth() + 1;
        var lastDayOfTargetMonth = new Date(
          TODAY.getFullYear(),
          nextMonthIndex + 1,
          0,
        ).getDate();

        var oneMonthFromToday = new Date(
          TODAY.getFullYear(),
          nextMonthIndex,
          Math.min(TODAY.getDate(), lastDayOfTargetMonth),
        );

        var openAssessed = (assessed || [])
          .filter(function (a) {
            if (a.isClosed) return false;

            var plannedStart = packagePlannedStart(a.pkg);
            var workStart = getWorkStart(a.pkg, TODAY);

            var isActive = Boolean(workStart);
            var shouldBeActive = plannedStart && plannedStart <= TODAY;
            var startingWithinOneMonth =
              plannedStart &&
              plannedStart > TODAY &&
              plannedStart <= oneMonthFromToday;

            return isActive || shouldBeActive || startingWithinOneMonth;
          })
          .slice()
          .sort(compareClientPackageCriticality);

        if (!openAssessed.length) {
          return [
            {
              type: "title",
              html:
                '<div class="cli-section-title">Active Package Program</div>' +
                '<div class="cli-empty">No active packages to display.</div>',
            },
          ];
        }

        var scale = computeClientGanttScale(openAssessed);
        var bands = buildGanttMonthBands(scale);

        var todayPct = scale.datePct(TODAY);

        var todayLineHtml =
          '<div class="cli-gantt-today-line" style="left:' +
          todayPct +
          '%" title="Current date: ' +
          fmt(TODAY) +
          '"></div>';

        var dividersHtml = ganttDividersHtml(bands) + todayLineHtml;

        var axisHtml = renderClientGanttScaleHtml(bands);

        var blocks = [
          {
            type: "title",
            html:
              '<div class="cli-section-title">Active Package Program</div>' +
              clientGanttLegendHtml(),
            axisHtml: axisHtml,
            dividersHtml: dividersHtml,
          },
          {
            type: "axis",
            html: axisHtml,
            axisHtml: axisHtml,
            dividersHtml: dividersHtml,
          },
        ];

        openAssessed.forEach(function (a) {
          var p = a.pkg;

          var packageStatusClass = ganttSectionBarClass(a.section);

          var rowHtml = '<div class="cli-gantt-row">';
          rowHtml +=
            '<div class="cli-gantt-name status-' +
            packageStatusClass +
            '">' +
            esc(p.name) +
            "</div>";
          rowHtml +=
            '<div class="cli-gantt-chart">' +
            renderClientGanttRow(a, scale) +
            "</div>";
          rowHtml += "</div>";

          blocks.push({
            type: "row",
            html: rowHtml,
            axisHtml: axisHtml,
            dividersHtml: dividersHtml,
          });
        });

        return blocks;
      }

      function ganttSectionBarClass(section) {
        if (section === "MIT") return "red";
        if (section === "CRIT") return "orange";
        if (section === "PAST") return "yellow";
        return "green";
      }

      function renderClientGanttRow(a, scale) {
        var p = a.pkg;
        var timelineData = computePackageTimeline(a);

        var baselineStart = timelineData.planStart;
        var baselineEnd = timelineData.plannedFinish;

        var actualStart = timelineData.actualStart;
        var actualEnd = timelineData.actualEnd;

        var remainingStart = laterOf(
          actualEnd || timelineData.planStart,
          TODAY,
        );

        var remainingEnd =
          timelineData.projectedFinish || timelineData.plannedFinish;

        var todayPct = scale.datePct(TODAY);

        function renderBar(type, startDate, endDate, label) {
          if (!startDate || !endDate) return "";
          if (endDate.getTime() < startDate.getTime()) return "";

          var leftPct = scale.datePct(startDate);
          var widthPct = Math.max(0.6, scale.datePct(endDate) - leftPct);

          if (type === "actual" && leftPct + widthPct > todayPct) {
            leftPct = Math.max(0, todayPct - widthPct);
            widthPct = todayPct - leftPct;
          }

          return (
            '<div class="cli-gantt-bar ' +
            type +
            '" style="left:' +
            leftPct +
            "%;width:" +
            widthPct +
            '%" title="' +
            esc(label) +
            ": " +
            fmt(startDate) +
            " to " +
            fmt(endDate) +
            '"></div>'
          );
        }

        var h = '<div class="cli-gantt-track">';

        h += renderBar(
          "baseline",
          baselineStart,
          baselineEnd,
          "Baseline programme",
        );

        h += renderBar("actual", actualStart, actualEnd, "Work completed");

        if (
          remainingStart &&
          remainingEnd &&
          remainingEnd.getTime() > remainingStart.getTime()
        ) {
          h += renderBar(
            "remaining",
            remainingStart,
            remainingEnd,
            "Remaining work",
          );
        }

        if (p.critCO) {
          h +=
            '<div class="cli-gantt-diamond crit-calloff" style="left:' +
            scale.datePct(p.critCO) +
            '%" title="Critical call-off date: ' +
            fmt(p.critCO) +
            '"></div>';
        }

        if (p.site) {
          h +=
            '<div class="cli-gantt-diamond" style="left:' +
            scale.datePct(p.site) +
            '%" title="Site date: ' +
            fmt(p.site) +
            '"></div>';
        }

        h += "</div>";
        return h;
      }

      // ============================================================
      // 09. SHARED DISPLAY / ANIMATION HELPERS
      // ============================================================
      function packageDisplaySectionRank(section) {
        return (
          {
            MIT: 4,
            CRIT: 3,
            PAST: 2,
            OK: 1,
          }[section] || 0
        );
      }

      function compareDisplayAssessments(a, b) {
        var rankDifference =
          packageDisplaySectionRank(b.section) -
          packageDisplaySectionRank(a.section);

        if (rankDifference !== 0) return rankDifference;

        if (!!a.plannedNegFloat !== !!b.plannedNegFloat) {
          return a.plannedNegFloat ? -1 : 1;
        }

        var aFloat =
          a.minFloat === null || a.minFloat === undefined ? 9999 : a.minFloat;

        var bFloat =
          b.minFloat === null || b.minFloat === undefined ? 9999 : b.minFloat;

        return aFloat - bFloat;
      }

      function animateMetricCount(el, target) {
        if (!el) return;

        target = Math.round(Number(target)) || 0;

        window.clearInterval(el._metricAnimTimer);

        el.textContent = "0";

        if (target <= 0) return;

        var totalDuration = 900;
        var stepMs = Math.max(8, totalDuration / target);
        var current = 0;

        el._metricAnimTimer = window.setInterval(function () {
          current++;
          el.textContent = String(current);

          if (current >= target) {
            window.clearInterval(el._metricAnimTimer);
          }
        }, stepMs);
      }

      function animateReportEntry() {
        var container = document.getElementById("mainBody");
        if (!container) return;

        Array.prototype.forEach.call(container.children, function (el, i) {
          el.animate(
            [
              { opacity: 0, transform: "translateY(24px)" },
              { opacity: 1, transform: "translateY(0)" },
            ],
            {
              duration: 700,
              delay: Math.min(i, 10) * 60,
              easing: "cubic-bezier(0.16, 1, 0.3, 1)",
              fill: "both",
            },
          );
        });
      }

      function animateReportTimelineBars(scopeEl) {
        var container = scopeEl || document.getElementById("mainBody");
        if (!container) return;

        var bars = container.querySelectorAll(".tl-reveal");
        if (!bars.length) return;

        bars.forEach(function (bar) {
          bar.style.transition = "none";
          bar.style.clipPath = "inset(0 100% 0 0 round 7px)";
        });

        bars[0].getBoundingClientRect();

        requestAnimationFrame(function () {
          bars.forEach(function (bar) {
            bar.style.transition = "";
          });

          window.setTimeout(function () {
            bars.forEach(function (bar) {
              bar.style.clipPath = "inset(0 0% 0 0 round 7px)";
            });
          }, 200);
        });
      }

      // ============================================================
      // 10. PROJECT REPORT
      // ============================================================
      function projectTimelineLegendHtml() {
        var h = "";

        h +=
          '<span class="li"><span class="ld" style="background:#81C784"></span>Planned duration</span>';
        h +=
          '<span class="li"><span class="ld" style="background:#FFB74D"></span>Float buffer</span>';
        h +=
          '<span class="li"><span class="ld" style="background:#C62828"></span>Critical</span>';
        h +=
          '<span class="li"><span class="ld round" style="background:#1565C0"></span>Work completed</span>';
        h +=
          '<span class="li"><span class="ld round" style="background:#9CA3AF"></span>Remaining approval chain</span>';

        return h;
      }

      function projectReportBodyHtml(
        mit,
        crit,
        past,
        ok,
        closedAssessed,
        assessed,
      ) {
        var h = '<div class="area-label package-search-open-label">Open Packages</div>';
        h += renderSection(
          "Level 3 Mitigation Required - Project Leads, Project Senior Management, Projects Director",
          "red",
          mit,
          "MIT",
        );
        h += renderSection(
          "Level 2 Approaching Critical - Project Leads, Project Senior Management",
          "orange",
          crit,
          "CRIT",
        );
        h += renderSection(
          "Level 1 Past Planned - Project Leads",
          "yellow",
          past,
          "PAST",
        );
        h += renderSection("On Track", "green", ok, "OK");
        h += renderClosedSection(closedAssessed);
        h += renderActions(assessed);
        return h;
      }

      // Package search: presentation only; never filter the assessment data.
      function packageSearchText(pkg) {
        var fields = [pkg.name];
        ["tsItems", "dwItems", "calcItems", "smpItems", "coItems", "rfiItems"]
          .forEach(function (key) {
            (pkg[key] || []).forEach(function (item) {
              fields.push(item.ref, item.title);
            });
          });
        return fields.filter(Boolean).join(" ").toLowerCase();
      }

      function setSearchSectionOpen(body, open) {
        // Cancel any running section animation before setting its final state.
        body._glideToken = (body._glideToken || 0) + 1;
        ["display", "height", "opacity", "overflow", "transition", "transform", "transform-origin"]
          .forEach(function (key) { body.style.removeProperty(key); });
        body.classList.toggle("open", open);
        var chevron = document.getElementById(body.id.replace(/^sb_/, "chv_"));
        if (chevron) chevron.classList.toggle("open", open);
      }

      function applyPackageSearch() {
        var input = document.getElementById("packageSearch");
        var main = document.getElementById("mainBody");
        var status = document.getElementById("packageSearchStatus");
        if (!input || !main || !status) return;

        var query = input.value.trim().toLowerCase();
        var terms = query ? query.split(/\s+/) : [];
        var matched = 0, total = 0, openMatches = 0, closedMatches = 0;
        main.querySelectorAll(":scope > .section").forEach(function (section) {
          var header = section.querySelector(":scope > .sec-hdr");
          var body = section.querySelector(":scope > .sec-body");
          if (!header || !body || !/^(S_|CS_)/.test(header.dataset.id || "")) return;
          var rows = body.querySelectorAll(":scope > .pkg-row[data-package-search]");
          var count = 0;
          rows.forEach(function (row) {
            var matches = terms.every(function (term) {
              return row.dataset.packageSearch.indexOf(term) !== -1;
            });
            row.classList.toggle("package-search-hidden", !matches);
            var detail = row.nextElementSibling;
            if (detail && detail.classList.contains("pkg-expand")) {
              detail.classList.toggle("package-search-hidden", !matches);
            }
            if (matches) count++;
          });
          total += rows.length;
          matched += count;
          if (header.dataset.id.indexOf("CS_") === 0) closedMatches += count;
          else openMatches += count;
          section.classList.toggle("package-search-hidden", !!query && count === 0);
          var badge = header.querySelector(".sec-badge");
          if (badge) {
            if (query && badge.dataset.searchOriginal == null) {
              badge.dataset.searchOriginal = badge.textContent;
            }
            if (query) badge.textContent = count + " of " + rows.length + " packages";
            else if (badge.dataset.searchOriginal != null) {
              badge.textContent = badge.dataset.searchOriginal;
              delete badge.dataset.searchOriginal;
            }
          }
          if (query) {
            if (body.dataset.searchWasOpen == null) {
              body.dataset.searchWasOpen = String(body.classList.contains("open"));
            }
            if (count && !body.classList.contains("open")) setSearchSectionOpen(body, true);
          } else if (body.dataset.searchWasOpen != null) {
            setSearchSectionOpen(body, body.dataset.searchWasOpen === "true");
            delete body.dataset.searchWasOpen;
          }
        });

        [[".package-search-open-label", openMatches], [".package-search-closed-label", closedMatches]]
          .forEach(function (entry) {
            var label = main.querySelector(entry[0]);
            if (label) label.classList.toggle("package-search-hidden", !!query && !entry[1]);
          });
        status.hidden = !query;
        status.textContent = query
          ? (matched ? "Showing " + matched + " of " + total + " packages" : "No matching packages")
            + ". Summary totals and action lists are unchanged."
          : "";
      }

      document.getElementById("packageSearch").addEventListener("input", applyPackageSearch);

      function renderReport(data, title) {
        document.getElementById("upSec").style.display = "none";
        document.getElementById("rep").style.display = "block";
        document.querySelector(".hdr").classList.add("report-loaded");
        switchReportTab("project", true);
        var projInfo = document.getElementById("projInfo");
        projInfo.classList.remove("hdr-uploadhide");
        document
          .querySelector(".hdr-actions")
          .classList.remove("hdr-uploadhide");
        document
          .querySelector(".report-tabs")
          .classList.remove("hdr-uploadhide");
        switchReportTab("project", true);
        projInfo.innerHTML = "";
        var projTitle = document.createElement("div");
        projTitle.className = "proj-title";
        projTitle.textContent = data.projName || title;
        projInfo.appendChild(projTitle);
        var projDetails = document.createElement("div");
        projDetails.className = "proj-details";
        var reportDate = document.createElement("span");
        reportDate.className = "report-date-only";
        reportDate.textContent = TODAY.toLocaleDateString("en-GB", {
          day: "2-digit",
          month: "short",
          year: "numeric",
        });
        projDetails.appendChild(reportDate);
        projInfo.appendChild(projDetails);

        var assessed = computeAssessedList(data, TODAY);

        // PERF: the Comments tab is built (and paginated) when first opened;
        // only its badge count is needed now.
        var overdueComments = computeOverdueCommentsList(assessed);
        lazyTabState.commentsArgs = { data: data, assessed: assessed, title: title };
        lazyTabState.commentsDirty = true;
        updateOverdueCommentsBadge(overdueComments.length);
        resetLazyPackageDetails();

        var openAssessed = assessed.filter(function (a) {
          return !a.isClosed;
        });

        var closedAssessed = assessed.filter(function (a) {
          return a.isClosed;
        });

        function sortAssessments(items) {
          return items.sort(compareDisplayAssessments);
        }

        var mit = sortAssessments(
          openAssessed.filter(function (a) {
            return a.section === "MIT";
          }),
        );

        var crit = sortAssessments(
          openAssessed.filter(function (a) {
            return a.section === "CRIT";
          }),
        );

        var past = sortAssessments(
          openAssessed.filter(function (a) {
            return a.section === "PAST";
          }),
        );

        var ok = sortAssessments(
          openAssessed.filter(function (a) {
            return a.section === "OK";
          }),
        );

        var summaryCounts = {
          mitigation: mit.length,
          critical: crit.length,
          past: past.length,
          onTrack: ok.length,
        };

        animateMetricCount(
          document.getElementById("sN1"),
          summaryCounts.mitigation,
        );
        animateMetricCount(
          document.getElementById("sN2"),
          summaryCounts.critical,
        );
        animateMetricCount(document.getElementById("sN3"), summaryCounts.past);
        animateMetricCount(
          document.getElementById("sN4"),
          summaryCounts.onTrack,
        );
        var previousWeekDate = new Date(TODAY);
        previousWeekDate.setDate(previousWeekDate.getDate() - 7);
        var previousSummaryCounts = getSummaryCounts(data, previousWeekDate);

        document.getElementById("timelineLegend").innerHTML =
          projectTimelineLegendHtml();

        document.getElementById("mainBody").innerHTML = projectReportBodyHtml(
          mit,
          crit,
          past,
          ok,
          closedAssessed,
          assessed,
        );
        applyPackageSearch();
        animateReportEntry();
        updateSummaryComparison(summaryCounts, previousSummaryCounts);

        window.__lastReportData = data;
        window.__lastReportTitle = title;
        window.__lastAssessed = assessed;
        // PERF: the Client Report is built (and measured) when its tab opens.
        lazyTabState.clientDirty = true;
        ensureLazyTabRendered(activeReportTabName());
      }

      // ---- Lazy tabs ------------------------------------------------------
      var lazyTabState = {
        clientDirty: false,
        commentsDirty: false,
        commentsArgs: null,
      };

      function activeReportTabName() {
        var names = Object.keys(REPORT_TABS);
        for (var i = 0; i < names.length; i++) {
          var tabEl = document.getElementById(REPORT_TABS[names[i]].tab);
          if (tabEl && tabEl.classList.contains("active")) return names[i];
        }
        return "project";
      }

      function ensureClientReportRendered() {
        if (!lazyTabState.clientDirty) return;
        lazyTabState.clientDirty = false;
        renderClientReportPreview();
      }

      function ensureCommentsReportRendered() {
        if (!lazyTabState.commentsDirty || !lazyTabState.commentsArgs) return;
        lazyTabState.commentsDirty = false;
        var c = lazyTabState.commentsArgs;
        document.getElementById("overdueCommentsBody").innerHTML =
          renderOverdueCommentsReport(c.data, c.assessed, c.title);
      }

      function ensureLazyTabRendered(tabName) {
        if (tabName === "client") ensureClientReportRendered();
        if (tabName === "overdue") ensureCommentsReportRendered();
      }

      // ---- Lazy package detail cards -------------------------------------
      // PERF: each package's expanded card (deliverables, revisions, RFIs,
      // call-offs) is built the first time it is opened instead of up front.
      var lazyPackageDetails = {};

      function resetLazyPackageDetails() {
        lazyPackageDetails = {};
      }

      function lazyPackageExpandHtml(id, build) {
        lazyPackageDetails[id] = build;
        return '<div class="pkg-expand" id="exp-' + id + '"></div>';
      }

      function ensurePackageDetailRendered(id) {
        var build = lazyPackageDetails[id];
        if (!build) return;
        delete lazyPackageDetails[id];
        var panel = document.getElementById("exp-" + id);
        if (panel) panel.innerHTML = build();
      }

      function renderAllPackageDetails() {
        Object.keys(lazyPackageDetails).forEach(ensurePackageDetailRendered);
      }
      window.__renderAllPackageDetails = renderAllPackageDetails;
      // Printing shows every card, so build any that were never opened.
      window.addEventListener("beforeprint", renderAllPackageDetails);

      function renderSection(title, cls, assessments, secId) {
        var id = "S_" + secId;
        var open = false;
        var packageInstanceCount = assessments.length;
        var titleParts = title.split(" - ");
        title = esc(titleParts.shift());
        if (titleParts.length) {
          title +=
            '<span class="sec-responsibility"> - ' +
            esc(titleParts.join(" - ")) +
            "</span>";
        }

        var h =
          '<div class="section"><div class="sec-hdr ' +
          cls +
          '" data-tog="sec" data-id="' +
          id +
          '">';

        h +=
          '<div class="sec-dot ' +
          cls +
          '"></div><div class="sec-title ' +
          cls +
          '">' +
          title +
          "</div>";

        h +=
          '<span class="sec-badge ' +
          cls +
          '">' +
          packageInstanceCount +
          " package" +
          (packageInstanceCount !== 1 ? "s" : "") +
          "</span>";

        h +=
          '<span class="sec-chev' +
          (open ? " open" : "") +
          '" id="chv_' +
          id +
          '">&#9660;</span></div>';

        h +=
          '<div class="sec-body' +
          (open ? " open" : "") +
          '" id="sb_' +
          id +
          '">';

        if (!assessments.length) {
          h +=
            '<div style="padding:12px 14px;font-size:11px;color:var(--text3)">No packages currently in this category.</div>';
        } else {
          assessments.forEach(function (assessment, i) {
            h += renderPkg(assessment, id + "_" + i);
          });
        }

        h += "</div></div>";
        return h;
      }

      function renderPkg(a, id) {
        var p = a.pkg;
        var tl = computePackageTimeline(a).tl;
        var h = '<div class="pkg-row" data-tog="pkg" data-id="' + id +
          '" data-package-search="' + attr(packageSearchText(p)) + '">';
        h += "<div>";
        h += '<div class="pkg-name">' + esc(p.name) + "</div>";
        h += '<div style="margin-top:4px">' + floatPillMarkup(tl) + "</div>";

        if (a.orderedAtRiskState && a.orderedAtRiskState.orderedAtRisk) {
          h += '<div class="ordered-risk-badge">Ordered at risk</div>';
        }

        // CHANGE 6: flag packages the board has no Projected Finish for, so the
        // team can check whether deliverables should be linked.
        if (!a.isClosed && a.boardMeta && !a.boardMeta.boardProjected) {
          var hasDesign =
            (p.tsItems || []).length + (p.dwItems || []).length +
            (p.calcItems || []).length + (p.smpItems || []).length > 0;
          var npText = hasDesign ? "No projected finish" : "No design deliverables linked";
          var npTip = (hasDesign
            ? "Deliverables are linked, but none has a Projected Finish Date on the board. Check their current revisions."
            : "No design deliverables are linked to this package.") +
            " Float is measured from Planned Finish. Once a deliverable with a revision is linked, the package follows the normal Projected Finish logic from the next morning.";
          h += '<div class="no-projection-note" title="' + attr(npTip) + '">' + npText + "</div>";
        }

        var rfiSummary = summariseRfis(p, TODAY, a.isClosed);
        if (rfiSummary.overdue > 0) {
          h +=
            '<div class="pkg-warn">⚠ ' +
            rfiSummary.overdue +
            " RFI" +
            (rfiSummary.overdue !== 1 ? "s" : "") +
            " overdue — response required</div>";
        } else if (rfiSummary.open > 0) {
          h +=
            '<div class="rfi-badge">' +
            rfiSummary.open +
            " open RFI" +
            (rfiSummary.open !== 1 ? "s" : "") +
            "</div>";
        }
        h += "</div>";
        h += renderTimeline(tl, true);
        h += '<div class="pkg-chev" id="pc-' + id + '">&#9660;</div></div>';

        h += lazyPackageExpandHtml(id, function () {
          return renderPackageDetailGrid(a);
        });
        return h;
      }

      function renderPackageDetailGrid(a) {
        var p = a.pkg;
        var h = '<div class="del-grid">';
        h += renderDelCol("Tech Sub", a.tsC);
        h += renderDelCol("Drawings", a.dwC);
        h += p.calcItems.length
          ? renderDelCol("Calculations", a.calcC)
          : '<div><div class="del-hdr">Calculations</div><div class="dc na"><span class="na-txt">Not applicable</span></div></div>';
        h += p.smpItems.length
          ? renderDelCol("Samples", a.smpC)
          : '<div><div class="del-hdr">Samples</div><div class="dc na"><span class="na-txt">Not applicable</span></div></div>';
        h += renderRfiCol(a.rfiC);
        h += renderCOCol(p, a);
        h += "</div>";
        return h;
      }

      function subItemStatusInfo(it) {
        if (isCompleteItem(it)) {
          return { cls: "green", label: "Closed" };
        }

        var issuedDate = effectiveIssuedDate(it);

        if (!issuedDate) {
          var planDate = it.planned;

          if (planDate) {
            var notIssuedDays = wdays(TODAY, planDate);

            if (notIssuedDays < 0) {
              return { cls: "red", label: "Overdue — not issued" };
            }
            if (notIssuedDays <= 5) {
              return { cls: "orange", label: "Not yet issued" };
            }
            return { cls: "green", label: "Not yet issued" };
          }

          return { cls: "orange", label: "Not yet issued" };
        }

        if (it.statusRec === "C" && it.cmtsRec) {
          return { cls: "red", label: "Reissue required" };
        }

        if (it.cmtsBy && !it.cmtsRec) {
          var d = wdays(TODAY, it.cmtsBy);
          if (d !== null && d < 0) {
            return { cls: "red", label: "Comments overdue" };
          }
          if (d !== null && d <= 5) {
            return { cls: "orange", label: "Comments due soon" };
          }
          return { cls: "green", label: "Awaiting comments" };
        }

        if (
          (it.statusRec === "A" || it.statusRec === "B") &&
          constructionFlagOn(it.constructionFlag) &&
          !it.constructionIssued
        ) {
          return { cls: "orange", label: "Issue for construction" };
        }

        return { cls: "neutral", label: it.currentStatus || "Issued" };
      }

      function calloffItemStatusInfo(it, plannedDate) {
        if (it.issued) {
          return { cls: "green", label: "Placed" };
        }
        if (!plannedDate) {
          return { cls: "neutral", label: "Not placed" };
        }

        var d = wdays(TODAY, plannedDate);

        if (d <= 0) {
          return { cls: "red", label: "Overdue — not placed" };
        }
        if (d <= 5) {
          return { cls: "orange", label: "Not yet placed" };
        }
        return { cls: "green", label: "Not yet placed" };
      }

      function rfiItemStatusInfo(it) {
        if (rfiIsAnswered(it)) {
          return { cls: "green", label: "Answered" };
        }
        if (rfiIsManuallyClosed(it)) {
          return { cls: "neutral", label: "Closed" };
        }
        if (it.required && it.required < TODAY) {
          return { cls: "red", label: "Overdue" };
        }
        if (it.required) {
          return { cls: "orange", label: "Awaiting response" };
        }
        return { cls: "neutral", label: "Awaiting response" };
      }

      function revisionRowHtml(label, valueHtml) {
        return (
          '<div class="revision-row"><span class="revision-label">' +
          label +
          "</span>" +
          valueHtml +
          "</div>"
        );
      }

      function revisionHistoryHtml(it) {
        var history = Array.isArray(it.revisionHistory)
          ? it.revisionHistory
          : [];
        if (!history.length) return "";

        var liveRev = Number(it.rev || 0);
        var liveRc = String(it.rc || "")
          .trim()
          .toUpperCase();

        var priorRevisions = history
          .filter(function (rev) {
            var revNum = Number(rev.rev || 0);
            var revCode = String(rev.rc || "")
              .trim()
              .toUpperCase();
            return !(revNum === liveRev && revCode === liveRc);
          })
          .slice()
          .reverse();

        if (!priorRevisions.length) return "";

        var h = '<details class="revision-history">';
        h += '<summary class="revision-history-hdr">Revision history</summary>';
        h += '<div class="revision-history-list">';

        priorRevisions.forEach(function (rev) {
          var label = rev.rc
            ? esc(String(rev.rc))
            : "Rev " + esc(String(rev.rev != null ? rev.rev : "—"));
          var actualIssued = rev.issued || rev.constructionIssued || null;
          var statusCode = String(rev.statusRec || "")
            .trim()
            .toUpperCase();
          var statusClass =
            statusCode === "A" || statusCode === "B" || statusCode === "C"
              ? " status-" + statusCode
              : " status-none";

          h += '<details class="revision-history-item">';
          h += '<summary class="revision-history-summary">';
          h += '<span class="revision-history-label">' + label + "</span>";
          h +=
            '<span class="status-code' +
            statusClass +
            '">' +
            (statusCode ? esc(statusCode) : "—") +
            "</span>";
          h += "</summary>";
          h += '<div class="revision-history-details">';
          h += revisionRowHtml(
            "Planned issue",
            '<span class="revision-value">' +
              (rev.planned ? fmt(rev.planned) : "—") +
              "</span>",
          );
          h += revisionRowHtml(
            "Actual issue",
            '<span class="revision-value">' +
              (actualIssued ? fmt(actualIssued) : "—") +
              "</span>",
          );
          h += revisionRowHtml(
            "Comments received",
            '<span class="revision-value">' +
              (rev.cmtsRec ? fmt(rev.cmtsRec) : "—") +
              "</span>",
          );
          h += "</div></details>";
        });

        h += "</div></details>";
        return h;
      }

      function notApplicableHtml(label) {
        return (
          '<div><div class="del-hdr">' +
          label +
          '</div><div class="dc na"><span class="na-txt">Not applicable</span></div></div>'
        );
      }

      function openCardHtml(label, dcCls) {
        return (
          '<div><div class="del-hdr">' +
          label +
          '</div><div class="' +
          dcCls +
          '">'
        );
      }

      function dRow(label, valueHtml) {
        return (
          '<div class="dr"><span class="dl">' +
          label +
          "</span>" +
          valueHtml +
          "</div>"
        );
      }

      function noteHtml(c) {
        return "";
      }

      function floatPillHtml(c) {
        return c.float !== null
          ? '<span class="dv ' + c.fCls + '">' + c.float + "d</span>"
          : '<span class="dv fn">—</span>';
      }

      function dueInfoBadgeHtml(dueInfo) {
        return (
          '<span class="due-pill ' +
          dueInfo.cls +
          '">' +
          esc(dueInfo.text) +
          "</span>"
        );
      }

      function severityDcClass(status, terminalStatuses, fCls) {
        var dcCls = "dc";

        if (terminalStatuses.indexOf(status) === -1) {
          if (fCls === "fr") dcCls += " rc";
          else if (fCls === "fo") dcCls += " oc";
          else if (fCls === "fy") dcCls += " yc";
          else if (fCls === "fa") dcCls += " ac";
        }

        return dcCls;
      }

      function renderDeliverableRevisionDropdown(it, colPlanned) {
        var shortRef = String(it.ref || "Unnamed item");
        var issuedDate = effectiveIssuedDate(it);
        var itemStatusInfo = subItemStatusInfo(it);

        var h = '<details class="revision-dropdown">';

        h +=
          '<summary class="revision-summary status-' +
          itemStatusInfo.cls +
          '">' +
          esc(shortRef) +
          "</summary>";

        h += '<div class="revision-details">';

        if (it.title) {
          h +=
            '<div class="revision-deliverable-title">' +
            esc(it.title) +
            "</div>";
        }

        var itemDue = itemDueInfo(it, colPlanned);

        var displayedStatus =
          it.currentStatus ||
          (it.statusRec
            ? String(it.statusRec)
            : issuedDate
              ? "Awaiting comments"
              : "Not issued");

        var normalisedStatus = String(displayedStatus).trim().toUpperCase();

        var statusTextClass = "";

        if (
          normalisedStatus === "ISSUED" ||
          normalisedStatus === "A" ||
          normalisedStatus === "B"
        ) {
          statusTextClass = " status-pill-green";
        } else if (
          normalisedStatus === "C" ||
          normalisedStatus === "COMMENTS OVERDUE"
        ) {
          statusTextClass = " status-pill-red";
        }

        var identityHtml = '<div class="revision-identity">';

        identityHtml += '<div class="revision-identity-current">';
        identityHtml +=
          '<span class="revision-badge">' +
          (it.rc ? esc(String(it.rc)) : "—") +
          "</span>";
        identityHtml +=
          '<span class="due-pill ' +
          itemDue.cls +
          '">' +
          esc(itemDue.text) +
          "</span>";
        identityHtml += "</div>";

        identityHtml += "</div>";

        var timelineHtml = "";

        if (issuedDate) {
          timelineHtml +=
            '<div class="revision-row">' +
            '<span class="revision-label">Issue date</span>' +
            '<span class="revision-value">' +
            fmt(issuedDate) +
            "</span>" +
            "</div>";
        }

        var plannedDisplayDate =
          it.planned || (itemDue.kind === "not-issued" ? itemDue.date : null);

        var dueRowHtml = plannedDisplayDate
          ? '<div class="revision-timeline"><div class="revision-row">' +
            '<span class="revision-label">Due</span>' +
            '<span class="revision-value">' +
            fmt(plannedDisplayDate) +
            "</span></div></div>"
          : "";

        if (it.cmtsRec) {
          timelineHtml +=
            '<div class="revision-row">' +
            '<span class="revision-label">Comments received</span>' +
            '<span class="revision-value">' +
            fmt(it.cmtsRec) +
            "</span>" +
            "</div>";
        } else if (it.cmtsBy) {
          timelineHtml +=
            '<div class="revision-row">' +
            '<span class="revision-label">Comments due</span>' +
            '<span class="revision-value">' +
            fmt(it.cmtsBy) +
            "</span>" +
            "</div>";
        }

        if (itemDue.kind === "next-revision") {
          timelineHtml +=
            '<div class="revision-row">' +
            '<span class="revision-label">Next revision due</span>' +
            '<span class="revision-value">' +
            (itemDue.date ? fmt(itemDue.date) : "—") +
            "</span>" +
            "</div>";
        }

        h += identityHtml;

        h += dueRowHtml;

        h +=
          '<div class="revision-timeline"><div class="revision-row">' +
          '<span class="revision-label">Status</span>' +
          '<span class="revision-value' +
          statusTextClass +
          '">' +
          esc(displayedStatus) +
          "</span></div></div>";

        if (timelineHtml) {
          h += '<div class="revision-timeline">' + timelineHtml + "</div>";
        }

        h += revisionHistoryHtml(it);

        h += "</div></details>";
        return h;
      }

      function renderDelCol(label, c) {
        if (!c.hasItems) {
          return notApplicableHtml(label);
        }
        var planStr = c.planned ? fmt(c.planned) : "Not set";
        var dueHtml = dueInfoBadgeHtml(
          c.dueInfo || { text: "—", cls: "due-neutral" },
        );
        var dotHtml = c.dot
          ? ' <span class="status-code status-' +
            c.dot +
            '">Status ' +
            c.dot +
            "</span>"
          : "";
        var dueRagCls = (c.dueInfo && c.dueInfo.cls) || "due-neutral";
        var dcCls =
          dueRagCls === "due-red"
            ? "dc rc"
            : dueRagCls === "due-orange"
              ? "dc oc"
              : dueRagCls === "due-green"
                ? "dc gc"
                : "dc";

        var h = openCardHtml(label, dcCls);
        h +=
          '<div class="due-pill-footer due-pill-footer--top">' +
          dueHtml +
          "</div>";
        h += dRow(
          "Planned",
          '<span class="dv ' + (c.pCls || "") + '">' + planStr + "</span>",
        );
        h += dRow(
          "Status",
          '<span class="dv ' + c.sCls + '">' + c.status + dotHtml + "</span>",
        );
        h += noteHtml(c);
        if (c.liveItems && c.liveItems.length) {
          h += '<div class="subitems-list">';

          c.liveItems.forEach(function (it) {
            h += renderDeliverableRevisionDropdown(it, c.colPlanned);
          });

          h += "</div>";
        }
        h += "</div>";
        return h + "</div>";
      }
      function renderRfiCol(c) {
        if (!c.hasItems) {
          return notApplicableHtml("RFIs");
        }
        var planStr = c.planned ? fmt(c.planned) : "Not set";
        var fHtml = floatPillHtml(c);
        var dcCls = severityDcClass(c.status, ["Closed", "Answered"], c.fCls);

        var h = openCardHtml("RFIs", dcCls);
        h += dRow(
          "Due",
          '<span class="dv ' + (c.pCls || "") + '">' + planStr + "</span>",
        );
        h += dRow(
          "Status",
          '<span class="dv ' + c.sCls + '">' + c.status + "</span>",
        );
        h += dRow("Days", fHtml);
        h += noteHtml(c);

        if (c.liveItems && c.liveItems.length) {
          h += '<div class="subitems-list">';

          c.liveItems.forEach(function (it) {
            var statusInfo = rfiItemStatusInfo(it);
            var label =
              "RFI " +
              esc(it.ref || "") +
              (it.title ? " — " + esc(it.title) : "");
            var closed = rfiIsAnswered(it) || rfiIsManuallyClosed(it);
            var dueInfo = closed
              ? { text: "—", cls: "due-neutral" }
              : dueCountdown(it.required);

            h += '<details class="revision-dropdown">';
            h +=
              '<summary class="revision-summary status-' +
              statusInfo.cls +
              '">' +
              label +
              "</summary>";
            h += '<div class="revision-details">';

            if (it.title) {
              h +=
                '<div class="revision-deliverable-title">' +
                esc(it.title) +
                "</div>";
            }

            h += revisionRowHtml(
              "Status",
              '<span class="revision-value">' +
                esc(statusInfo.label) +
                "</span>",
            );
            h += revisionRowHtml(
              "Due",
              '<span class="due-pill ' +
                dueInfo.cls +
                '">' +
                esc(dueInfo.text) +
                "</span>",
            );
            if (it.issued) {
              h += revisionRowHtml(
                "Issued",
                '<span class="revision-value">' + fmt(it.issued) + "</span>",
              );
            }
            if (it.received) {
              h += revisionRowHtml(
                "Received",
                '<span class="revision-value">' + fmt(it.received) + "</span>",
              );
            }
            h += "</div></details>";
          });

          h += "</div>";
        }
        h += "</div>";
        return h + "</div>";
      }

      function renderCOCol(p, a) {
        var c = a.coC;

        var dcCls = severityDcClass(c.status, ["Placed"], c.fCls);

        var coPlannedDate = packagePlannedCalloff(p);

        var h = openCardHtml("Call-off", dcCls);

        var coDueInfo =
          c.status === "Placed"
            ? { text: "Closed", cls: "due-green" }
            : dueCountdown(coPlannedDate);

        h +=
          '<div class="due-pill-footer due-pill-footer--top"><span class="due-pill ' +
          coDueInfo.cls +
          '">' +
          esc(coDueInfo.text) +
          "</span></div>";

        h += dRow(
          "Planned",
          '<span class="dv">' +
            (coPlannedDate ? fmt(coPlannedDate) : "—") +
            "</span>",
        );

        h += dRow(
          "Status",
          '<span class="dv ' + (c.sCls || "") + '">' + c.status + "</span>",
        );

        h += noteHtml(c);

        if (p.coItems && p.coItems.length) {
          h += '<div class="subitems-list">';

          p.coItems.forEach(function (it) {
            var statusInfo = calloffItemStatusInfo(it, coPlannedDate);
            var dueInfo = it.issued
              ? { text: "—", cls: "due-neutral" }
              : dueCountdown(coPlannedDate);

            h += '<details class="revision-dropdown">';
            h +=
              '<summary class="revision-summary status-' +
              statusInfo.cls +
              '">' +
              '<span class="revision-summary-ref">' +
              esc(String(it.ref || "Call-off item")) +
              "</span>" +
              (it.title
                ? '<span class="revision-summary-title">' +
                  esc(it.title) +
                  "</span>"
                : "") +
              "</summary>";
            h += '<div class="revision-details">';
            h += revisionRowHtml(
              "Status",
              '<span class="revision-value">' +
                esc(statusInfo.label) +
                "</span>",
            );
            h += revisionRowHtml(
              "Due",
              '<span class="due-pill ' +
                dueInfo.cls +
                '">' +
                esc(dueInfo.text) +
                "</span>",
            );
            if (it.issued) {
              h += revisionRowHtml(
                "Placed date",
                '<span class="revision-value">' + fmt(it.issued) + "</span>",
              );
            } else if (coPlannedDate) {
              h += revisionRowHtml(
                "Planned",
                '<span class="revision-value">' +
                  fmt(coPlannedDate) +
                  "</span>",
              );
            }
            h += "</div></details>";
          });

          h += "</div>";
        }

        h += "</div>";
        return h + "</div>";
      }

      // ============================================================
      // 11. CLOSED PACKAGES & ACTION DATA
      // ============================================================
      function renderClosedPackageGroup(title, cls, items, secId, hideDot) {
        var id = "CS_" + secId;
        var h2 =
          '<div class="section"><div class="sec-hdr ' +
          cls +
          '" data-tog="sec" data-id="' +
          id +
          '">';
        h2 +=
          (hideDot ? "" : '<div class="sec-dot ' + cls + '"></div>') +
          '<div class="sec-title ' +
          cls +
          '">' +
          title +
          "</div>";
        h2 +=
          '<span class="sec-badge ' +
          cls +
          '">' +
          items.length +
          " package" +
          (items.length !== 1 ? "s" : "") +
          "</span>";
        h2 += '<span class="sec-chev" id="chv_' + id + '">&#9660;</span></div>';
        h2 += '<div class="sec-body" id="sb_' + id + '">';
        if (!items.length) {
          h2 +=
            '<div style="padding:12px 14px;font-size:11px;color:var(--text3)">No packages in this category.</div>';
        } else {
          items.forEach(function (o, i) {
            var pid = id + "_" + i;
            h2 += '<div class="pkg-row" data-tog="pkg" data-id="' + pid +
              '" data-package-search="' + attr(packageSearchText(o.pkg)) + '">';
            h2 += '<div><div class="pkg-name">' + esc(o.pkg.name) + "</div>";

            if (
              o.assessment &&
              o.assessment.orderedAtRiskState &&
              o.assessment.orderedAtRiskState.orderedAtRisk
            ) {
              h2 += '<div class="ordered-risk-badge">Ordered at risk</div>';
            }

            var rfiSummaryClosed = summariseRfis(o.pkg, TODAY, true);
            if (rfiSummaryClosed.total > 0) {
              var unansweredCount = rfiItemsAsOf(o.pkg.rfiItems, TODAY).filter(
                function (it) {
                  return !rfiIsAnswered(it) && !rfiIsManuallyClosed(it);
                },
              ).length;
              if (unansweredCount > 0) {
                h2 +=
                  '<div class="rfi-badge">' +
                  unansweredCount +
                  " RFI" +
                  (unansweredCount !== 1 ? "s" : "") +
                  " closed unanswered</div>";
              }
            }
            h2 += "</div>";
            var planStart = packagePlannedStart(o.pkg);
            var closedPlannedFinish = packagePlannedCalloff(o.pkg);

            var outcomeLabel =
              o.daysLateCO !== null && o.daysLateCO > 0
                ? o.daysLateCO + "d late delivery"
                : o.daysLateIssue !== null && o.daysLateIssue > 0
                  ? o.daysLateIssue + "d late, no site impact"
                  : "Completed on plan";

            var outcomeColor =
              cls === "red"
                ? "var(--red)"
                : cls === "orange"
                  ? "var(--orange)"
                  : cls === "yellow"
                    ? "var(--yellow-text)"
                    : cls === "amber"
                      ? "var(--amber)"
                      : "var(--green)";

            var closedStart = o.earliestIssue || planStart;
            var closedFinish = o.effectiveFinish || o.latestCO || closedStart;

            var closedTimeline = buildTimelineModel({
              planStart: planStart,
              plannedFinish: closedPlannedFinish,
              critIssue: o.pkg.critIssue,
              critCO: o.pkg.critCO,
              site: o.pkg.site,
              workStart: closedStart,
              progressStart: closedStart,
              progressEndDate: closedFinish,
              greyStartDate: null,
              projectedFinish: closedFinish,
              remainingApprovalDays: 0,
              progressEndLabel: "Complete",
              progressEndDisplayDate: closedFinish,
              progressEndClass: "finish",
              showToday: false,
              floatLabel: outcomeLabel,
              floatColor: outcomeColor,
            });

            h2 += renderTimeline(closedTimeline);
            h2 +=
              '<div class="pkg-chev" id="pc-' + pid + '">&#9660;</div></div>';
            // PERF: outcome text + detail grid are built when the card opens.
            var h2BeforeExpand = h2;
            h2 = "";

            h2 +=
              '<div style="padding:10px 14px;font-size:11px;color:var(--text2);line-height:1.9">';
            if (o.daysLateCO !== null && o.daysLateCO > 0) {
              h2 +=
                "<strong>Outcome:</strong> Approval chain completed " +
                o.daysLateCO +
                " working days past critical call-off date.<br>";
              h2 += o.latestCO
                ? "<strong>Call-off placed:</strong> " +
                  fmt(o.latestCO) +
                  "<br>"
                : "<strong>Completed:</strong> " +
                  (o.effectiveFinish ? fmt(o.effectiveFinish) : "—") +
                  "<br>";
              h2 +=
                "<strong>Critical date was:</strong> " +
                fmt(o.pkg.critCO) +
                "<br>";
              h2 +=
                "<strong>Site impact:</strong> Delivery delayed " +
                o.daysLateCO +
                " working days";
            } else if (o.daysLateIssue !== null && o.daysLateIssue > 0) {
              h2 +=
                "<strong>Outcome:</strong> Issue was " +
                o.daysLateIssue +
                " working days late against planned date but completed within float.<br>";
              h2 +=
                "<strong>Site impact:</strong> None — float absorbed the delay.";
            } else {
              h2 +=
                "<strong>Outcome:</strong> Completed on or before planned date.<br><strong>Site impact:</strong> None.";
            }
            h2 += "</div>";

            var outcomeHtml = h2;
            var closedAssessment = o.assessment;
            h2 =
              h2BeforeExpand +
              lazyPackageExpandHtml(pid, function () {
                return outcomeHtml + renderPackageDetailGrid(closedAssessment);
              });
          });
        }
        h2 += "</div></div>";
        return h2;
      }

      function renderClosedSection(assessed) {
        var failed = [],
          pastPlan = [],
          asPlanned = [];

        assessed.forEach(function (a) {
          var p = a.pkg;

          if (!a.isClosed) return;

          var tsLive = getEffectiveLiveItems(
            deliverableItemsAsOf(p.tsItems, TODAY),
          );
          var dwLive = getEffectiveLiveItems(
            deliverableItemsAsOf(p.dwItems, TODAY),
          );
          var calcLive = getEffectiveLiveItems(
            deliverableItemsAsOf(p.calcItems, TODAY),
          );
          var smpLive = getEffectiveLiveItems(
            deliverableItemsAsOf(p.smpItems, TODAY),
          );

          var coIssued = p.coItems.length
            ? p.coItems
                .filter(function (it) {
                  return it.issued && it.issued <= TODAY;
                })
                .map(function (it) {
                  return it.issued;
                })
            : [];
          var latestCO = coIssued.length
            ? coIssued.reduce(function (m, d) {
                return d > m ? d : m;
              }, coIssued[0])
            : null;

          var allCompDates = []
            .concat(tsLive, dwLive, calcLive, smpLive)
            .map(function (it) {
              return itemCompletionDate(it);
            })
            .filter(function (d) {
              return d;
            });

          var latestDesignCompletion = allCompDates.length
            ? allCompDates.reduce(function (m, d) {
                return d > m ? d : m;
              }, allCompDates[0])
            : null;

          var completionDates = [latestCO, latestDesignCompletion].filter(
            function (d) {
              return d;
            },
          );

          var effectiveFinish = completionDates.length
            ? completionDates.reduce(function (m, d) {
                return d > m ? d : m;
              }, completionDates[0])
            : null;

          var daysLateCO =
            latestCO && p.critCO ? wdays(p.critCO, latestCO) : null;

          var allIssued = []
            .concat(tsLive, dwLive, calcLive, smpLive)
            .map(function (it) {
              return itemStartDate(it);
            })
            .filter(function (d) {
              return d;
            });
          var earliestIssue = allIssued.length
            ? allIssued.reduce(function (m, d) {
                return d < m ? d : m;
              }, allIssued[0])
            : null;
          var planStart = packagePlannedStart(p);
          var plannedFinish = packagePlannedFinish(p, planStart);
          var daysLateIssue =
            effectiveFinish && plannedFinish
              ? wdays(plannedFinish, effectiveFinish)
              : null;

          var outcome = {
            pkg: p,
            fI: a.fI,
            fCO: a.fCO,
            daysLateCO: daysLateCO,
            daysLateIssue: daysLateIssue,
            latestCO: latestCO,
            effectiveFinish: effectiveFinish,
            earliestIssue: earliestIssue,
            assessment: a,
          };
          if (daysLateCO !== null && daysLateCO > 0) failed.push(outcome);
          else if (daysLateIssue !== null && daysLateIssue > 0)
            pastPlan.push(outcome);
          else asPlanned.push(outcome);
        });

        var h = '<div class="area-label package-search-closed-label">Closed Packages</div>';

        h += renderClosedPackageGroup(
          "Failed Mitigation",
          "red",
          failed,
          "FAILED",
          true,
        );
        h += renderClosedPackageGroup(
          "Past Planned",
          "yellow",
          pastPlan,
          "PAST_CLOSED",
        );
        h += renderClosedPackageGroup(
          "Completed As Per Plan",
          "green",
          asPlanned,
          "AS_PLANNED",
        );
        return h;
      }

      // PERF: the action list was built four times per render (actions,
      // overdue comments x2, upcoming comments). Cache it per assessed list.
      var actionTasksCache = new WeakMap();

      function collectActionTasks(assessed) {
        var key = TODAY.getTime();
        var hit = assessed && actionTasksCache.get(assessed);
        if (hit && hit.today === key && hit.len === assessed.length) {
          return hit.tasks;
        }
        var tasks = collectActionTasksUncached(assessed);
        if (assessed) {
          actionTasksCache.set(assessed, {
            today: key,
            len: assessed.length,
            tasks: tasks,
          });
        }
        return tasks;
      }

      function collectActionTasksUncached(assessed) {
        var toIssue = [],
          toAddress = [],
          toChase = [];

        function shortRef(ref) {
          return String(ref || "");
        }

        function cleanActionItem(value, pkgName) {
          var s = String(value || "").trim();
          var p = String(pkgName || "").trim();

          if (p) {
            var escaped = p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            s = s.replace(new RegExp(escaped, "gi"), "");
          }

          return (
            s
              .replace(/\s+[-–—|/]\s+/g, " — ")
              .replace(/^(?:\s*[-–—|/]\s*)+|(?:\s*[-–—|/]\s*)+$/g, "")
              .replace(/\s{2,}/g, " ")
              .trim() || String(value || "").trim()
          );
        }

        function dueText(prefix, d) {
          if (!d) return prefix + ": —";
          var delta = wdays(TODAY, d);
          if (delta === 0) return prefix + ": " + fmt(d) + " · due today";
          if (delta < 0)
            return (
              prefix + ": " + fmt(d) + " · " + Math.abs(delta) + "d overdue"
            );
          return prefix + ": " + fmt(d) + " · due in " + delta + "d";
        }

        function prevStatus(revs, live) {
          var idx = revs.indexOf(live);
          return idx > 0 ? revs[idx - 1].statusRec || "" : "";
        }

        function collectIssueTasks(items, typeLabel, fI, colPlanned, pkgName) {
          var byRef = byRefSorted(deliverableItemsAsOf(items, TODAY));

          Object.values(byRef).forEach(function (revs) {
            var live = resolveEffectiveLiveItem(revs);
            if (!live || isCompleteItem(live) || effectiveIssuedDate(live))
              return;

            var ps = prevStatus(revs, live);
            var planDate = live.planned || null;
            var item = cleanActionItem(shortRef(live.ref), pkgName);
            var revision = live.rc ? live.rc : "—";

            var isStatusCReissue = ps === "C";

            toIssue.push({
              pkg: pkgName,
              type: typeLabel,
              item: item,
              revision: revision,
              status: isStatusCReissue ? "C" : "Not issued",
              action: isStatusCReissue
                ? "Address comments + resubmit"
                : "Initial issue",
              actionCat: isStatusCReissue
                ? "STATUS_C_REISSUE"
                : "INITIAL_ISSUE",
              when: dueText("Planned", planDate),
              float: fI,
              planDate: planDate,
            });
          });
        }
        function collectAddressTasks(items, typeLabel, fI, pkgName) {
          var byRef = byRefSorted(deliverableItemsAsOf(items, TODAY));
          Object.values(byRef).forEach(function (revs) {
            var live = resolveEffectiveLiveItem(revs);
            if (!live || isCompleteItem(live)) return;
            if (
              !(
                effectiveIssuedDate(live) &&
                live.statusRec === "C" &&
                live.cmtsRec
              )
            )
              return;
            var planDate = live.nextRevPlanned || TODAY;
            toAddress.push({
              pkg: pkgName,
              type: typeLabel,
              item: cleanActionItem(shortRef(live.ref), pkgName),
              revision: live.rc ? live.rc : "—",
              status: "C",
              action: "Address comments + resubmit",
              actionCat: "STATUS_C_REISSUE",
              when: dueText("Resubmit planned", planDate),
              float: fI,
              planDate: planDate,
            });
          });
        }

        function collectChaseTasks(items, typeLabel, fI, pkgName) {
          var byRef = byRefSorted(deliverableItemsAsOf(items, TODAY));
          Object.values(byRef).forEach(function (revs) {
            var live = resolveEffectiveLiveItem(revs);
            if (!live || isCompleteItem(live)) return;
            var issuedDate = effectiveIssuedDate(live);
            if (!issuedDate || !live.cmtsBy || live.cmtsRec) return;
            if (live.statusRec === "A" || live.statusRec === "B") return;
            var d = wdays(TODAY, live.cmtsBy);
            var overdue = d !== null && d < 0;
            toChase.push({
              pkg: pkgName,
              type: typeLabel,
              item: cleanActionItem(shortRef(live.ref), pkgName),
              revision: live.rc ? live.rc : "—",
              status: overdue ? "Comments overdue" : "Awaiting comments",
              action: "Chase client comments — issued " + fmt(issuedDate),
              actionCat: "CHASING",
              when: dueText("Comments due", live.cmtsBy),
              float: fI,
              planDate: live.cmtsBy,
              overdue: overdue,
              issued: issuedDate,
            });
          });
        }

        function collectRfiTasks(items, pkgName, isPkgClosed) {
          rfiItemsAsOf(items, TODAY).forEach(function (it) {
            if (!rfiNeedsAction(it, isPkgClosed)) return;
            var overdue = rfiIsOverdue(it, TODAY, isPkgClosed);
            toChase.push({
              pkg: pkgName,
              type: "RFI",
              item: cleanActionItem(
                "RFI " + it.ref + (it.title ? " — " + it.title : ""),
                pkgName,
              ),
              revision: "—",
              status: overdue ? "Response overdue" : "Awaiting response",
              action:
                "Chase client RFI response" +
                (it.issued ? " — issued " + fmt(it.issued) : ""),
              actionCat: "CHASING",
              when: dueText("Response due", it.required),
              float: null,
              planDate: it.required,
              overdue: overdue,
            });
          });
        }

        function collectConstructionIssueTasks(items, typeLabel, fI, pkgName) {
          var byRef = byRefSorted(deliverableItemsAsOf(items, TODAY));
          Object.values(byRef).forEach(function (revs) {
            var live = resolveEffectiveLiveItem(revs);
            if (!live) return;
            if (
              !(
                (live.statusRec === "A" || live.statusRec === "B") &&
                constructionFlagOn(live.constructionFlag) &&
                !live.constructionIssued
              )
            )
              return;
            toIssue.push({
              pkg: pkgName,
              type: typeLabel,
              item: cleanActionItem(shortRef(live.ref), pkgName),
              revision: live.rc ? live.rc : "—",
              status:
                live.statusRec === "B"
                  ? "Status B — address comments + issue for construction"
                  : "Status A — issue for construction",
              action:
                live.statusRec === "B"
                  ? "Address comments + issue for construction"
                  : "Issue for construction",
              actionCat:
                live.statusRec === "B"
                  ? "STATUS_B_CONSTRUCTION"
                  : "STATUS_A_CONSTRUCTION",
              when:
                "Status " + live.statusRec + " received " + fmt(live.cmtsRec),
              float: fI,
              planDate: TODAY,
            });
          });
        }

        assessed.forEach(function (a) {
          collectRfiTasks(a.pkg.rfiItems, a.pkg.name, a.isClosed);
        });

        assessed.forEach(function (a) {
          if (a.isClosed) return;
          var p = a.pkg;
          var planStart = packagePlannedStart(p);
          var streams = [
            {
              items: p.tsItems,
              label: "Tech Sub",
              planned: p.tsPlanned,
              float: a.deliverableFloats.techSub,
            },
            {
              items: p.dwItems,
              label: "Drawings",
              planned: p.dwPlanned,
              float: a.deliverableFloats.drawings,
            },
            {
              items: p.calcItems,
              label: "Calculations",
              planned: p.tsPlanned,
              float: a.deliverableFloats.calculations,
            },
            {
              items: p.smpItems,
              label: "Samples",
              planned: planStart,
              float: a.deliverableFloats.samples,
            },
          ];

          var designFloatsAct = streams
            .map(function (stream) {
              return stream.float;
            })
            .filter(function (value) {
              return value !== null && value !== undefined;
            });

          var coFloat = designFloatsAct.length
            ? worstFloat(designFloatsAct)
            : a.fCO;

          streams.forEach(function (stream) {
            var inherited = stream.items.some(function (item) {
              return !!item.sharedFromPackage;
            });

            if (inherited) return;

            collectIssueTasks(
              stream.items,
              stream.label,
              stream.float,
              stream.planned,
              p.name,
            );
            collectAddressTasks(
              stream.items,
              stream.label,
              stream.float,
              p.name,
            );
            collectChaseTasks(stream.items, stream.label, stream.float, p.name);
            collectConstructionIssueTasks(
              stream.items,
              stream.label,
              stream.float,
              p.name,
            );
          });

          var plannedCalloff = packagePlannedCalloff(p);

          p.coItems.forEach(function (it) {
            var snap = Object.assign({}, it);
            if (snap.issued && snap.issued > TODAY) snap.issued = null;
            if (snap.issued) return;
            toIssue.push({
              pkg: p.name,
              type: "Call-off",
              item: cleanActionItem(shortRef(snap.ref), p.name),
              revision: "—",
              status: "Call-off not placed",
              action: "Place call-off",
              actionCat: "CALL_OFF",
              when: dueText("Planned", plannedCalloff),
              float: coFloat,
              planDate: plannedCalloff,
            });
          });
        });

        var pkgSectionByName = {};

        assessed.forEach(function (a) {
          pkgSectionByName[a.pkg.name] = a.section;
        });

        [toIssue, toAddress, toChase].forEach(function (list) {
          list.forEach(function (it) {
            it.pkgSection = pkgSectionByName[it.pkg] || "OK";
          });
        });

        return { toIssue: toIssue, toAddress: toAddress, toChase: toChase };
      }

      var WHEN_LABEL_PREFIXES_TO_STRIP = ["Planned: ", "Comments due: "];

      function baseWhenLabel(it) {
        var label = String(it.when || "—")
          .split("·")[0]
          .trim();

        for (var i = 0; i < WHEN_LABEL_PREFIXES_TO_STRIP.length; i++) {
          var prefix = WHEN_LABEL_PREFIXES_TO_STRIP[i];
          if (label.indexOf(prefix) === 0) {
            label = label.slice(prefix.length);
            break;
          }
        }

        return label;
      }

      function dueBadgeHtml(it) {
        if (!it.planDate) {
          return '<span class="due-pill due-neutral">No date</span>';
        }

        var d = wdays(TODAY, it.planDate);

        if (d < 0) {
          return (
            '<span class="due-pill due-red">Overdue by ' +
            Math.abs(d) +
            "d</span>"
          );
        }

        if (d === 0) {
          return '<span class="due-pill due-orange">Due today</span>';
        }

        if (d <= 5) {
          return '<span class="due-pill due-orange">Due in ' + d + "d</span>";
        }

        return '<span class="due-pill due-green">Due in ' + d + "d</span>";
      }

      function renderFlatTaskRow(it) {
        return (
          '<div class="ai items">' +
          '<div class="aip">' +
          esc(it.pkg || "—") +
          "</div>" +
          '<div class="aii">' +
          esc(it.item || "—") +
          "</div>" +
          '<div class="ait">' +
          esc(it.type || "—") +
          "</div>" +
          '<div class="air">' +
          esc(it.revision || "—") +
          "</div>" +
          '<div class="ais">' +
          (it.status === "Comments overdue" || it.status === "C"
            ? '<span class="comments-overdue-text">' +
              esc(it.status) +
              "</span>"
            : esc(it.status || "—")) +
          "</div>" +
          '<div class="aia">' +
          esc(it.action) +
          "</div>" +
          '<div class="aiw">' +
          esc(baseWhenLabel(it)) +
          "</div>" +
          '<div class="aitime">' +
          dueBadgeHtml(it) +
          "</div>" +
          "</div>"
        );
      }

      function sortByTimeLeft(arr) {
        return arr.slice().sort(function (a, b) {
          var da = a.planDate ? a.planDate.getTime() : Infinity;
          var db = b.planDate ? b.planDate.getTime() : Infinity;
          return da - db;
        });
      }

      // ============================================================
      // 12. ACTIONS REPORT RENDERING
      // ============================================================
      function actionTaskSection(it) {
        var s = it.pkgSection || "OK";
        return s === "OK" ? "PLANNED" : s;
      }

      function actionSafeIdPart(s) {
        return String(s || "")
          .replace(/[^a-z0-9]+/gi, "_")
          .replace(/^_+|_+$/g, "")
          .toUpperCase();
      }

      function renderActionGroup(label, cls, items, uid) {
        if (!items.length) return "";

        var sortedItems = sortByTimeLeft(items);

        var sectionId = "ACRIT_" + actionSafeIdPart(uid);

        var h = '<div class="ua-section action-criticality">';
        h +=
          '<div class="ua-hdr ' +
          cls +
          '" data-tog="ua" data-id="' +
          sectionId +
          '">';
        h += '<div class="ua-title">' + esc(label) + "</div>";
        h +=
          '<span class="ua-badge">' +
          items.length +
          " item" +
          (items.length !== 1 ? "s" : "") +
          "</span>";
        h +=
          '<span class="sec-chev" id="uachv-' + sectionId + '">&#9660;</span>';
        h += "</div>";

        h += '<div class="ua-body" id="uab-' + sectionId + '">';
        h +=
          '<div class="ach items"><span>Package</span><span>Item</span><span>Type</span><span>Revision</span><span>Status</span><span>Action</span><span>Due Date</span><span>Time Left / Overdue</span></div>';

        sortedItems.forEach(function (it) {
          h += renderFlatTaskRow(it);
        });

        h += "</div></div>";

        return h;
      }

      function renderActionCriticalityGroups(items, uid) {
        var critical = items.filter(function (it) {
          return actionTaskSection(it) === "MIT";
        });

        var approaching = items.filter(function (it) {
          return actionTaskSection(it) === "CRIT";
        });

        var pastPlanned = items.filter(function (it) {
          return actionTaskSection(it) === "PAST";
        });

        var onTrack = items.filter(function (it) {
          return actionTaskSection(it) === "PLANNED";
        });

        var h = "";

        h += renderActionGroup(
          "Level 3 Mitigation Required - Project Leads, Project Senior Management, Projects Director",
          "red",
          critical,
          uid + "_CRITICAL",
        );

        h += renderActionGroup(
          "Level 2 Approaching Critical - Project Leads, Project Senior Management",
          "orange",
          approaching,
          uid + "_APPROACHING",
        );

        h += renderActionGroup(
          "Level 1 Past Planned - Project Leads",
          "yellow",
          pastPlanned,
          uid + "_PAST_PLANNED",
        );

        h += renderActionGroup("On Track", "green", onTrack, uid + "_ON_TRACK");

        return h;
      }

      function renderActionProcessDeliverables(issueItems, addressItems, uid) {
        return renderActionCriticalityGroups(
          issueItems.concat(addressItems),
          uid + "_DELIVERABLES",
        );
      }

      function renderActionChasingGroups(chaseItems, uid) {
        var overdue = chaseItems.filter(function (it) {
          return actionTaskSection(it) === "MIT";
        });

        var approaching = chaseItems.filter(function (it) {
          return actionTaskSection(it) === "CRIT";
        });

        var pastPlanned = chaseItems.filter(function (it) {
          return actionTaskSection(it) === "PAST";
        });

        var onTrack = chaseItems.filter(function (it) {
          return actionTaskSection(it) === "PLANNED";
        });

        var h = "";

        h += renderActionGroup(
          "Level 3 Mitigation Required - Project Leads, Project Senior Management, Projects Director",
          "red",
          overdue,
          uid + "_CHASE_OVERDUE",
        );

        h += renderActionGroup(
          "Level 2 Approaching Critical - Project Leads, Project Senior Management",
          "orange",
          approaching,
          uid + "_CHASE_APPROACHING",
        );

        h += renderActionGroup(
          "Level 1 Past Planned - Project Leads",
          "yellow",
          pastPlanned,
          uid + "_CHASE_PAST_PLANNED",
        );

        h += renderActionGroup(
          "On Track",
          "green",
          onTrack,
          uid + "_CHASE_ONTRACK",
        );

        return h;
      }

      function actionItemsOfType(items, typeLabel) {
        return items.filter(function (it) {
          return it.type === typeLabel;
        });
      }

      function countActionTypeTasks(issueItems, addressItems, chaseItems) {
        return issueItems.length + addressItems.length + chaseItems.length;
      }

      function renderActionTaskTypeDropdown(
        title,
        issueItems,
        addressItems,
        chaseItems,
        uid,
        openByDefault,
        isChasing,
      ) {
        var total = countActionTypeTasks(issueItems, addressItems, chaseItems);

        if (total === 0) {
          return "";
        }

        var open = openByDefault || false;

        var h = '<div class="ua-section" style="margin:6px 10px">';
        h += '<div class="ua-hdr" data-tog="ua" data-id="' + uid + '">';
        h += '<div class="ua-title">' + title + "</div>";
        h +=
          '<span class="ua-badge">' +
          total +
          " task" +
          (total !== 1 ? "s" : "") +
          "</span>";
        h +=
          '<span class="sec-chev' +
          (open ? " open" : "") +
          '" id="uachv-' +
          uid +
          '">&#9660;</span>';
        h += "</div>";

        h +=
          '<div class="ua-body' +
          (open ? " open" : "") +
          '" id="uab-' +
          uid +
          '">';

        if (isChasing) {
          h += renderActionChasingGroups(chaseItems, uid);
        } else {
          h += renderActionProcessDeliverables(issueItems, addressItems, uid);
        }

        h += "</div></div>";

        return h;
      }

      function renderActionWindow(
        title,
        issueItems,
        addressItems,
        chaseItems,
        uid,
        openByDefault,
      ) {
        var id = "UA_" + uid;
        var total = issueItems.length + addressItems.length + chaseItems.length;
        var open = openByDefault || false;

        var h =
          '<div class="ua-section"><div class="ua-hdr" data-tog="ua" data-id="' +
          id +
          '">';
        h += '<div class="ua-title">' + title + "</div>";
        h +=
          '<span class="ua-badge">' +
          total +
          " task" +
          (total !== 1 ? "s" : "") +
          "</span>";
        h +=
          '<span class="sec-chev' +
          (open ? " open" : "") +
          '\" id="uachv-' +
          id +
          '">&#9660;</span></div>';

        h +=
          '<div class="ua-body' +
          (open ? " open" : "") +
          '\" id="uab-' +
          id +
          '">';

        if (!total) {
          h +=
            '<div style="padding:12px 14px;font-size:11px;color:var(--text3)">No tasks in this window.</div>';
        } else {
          function sectionRank(s) {
            return s === "MIT"
              ? 0
              : s === "CRIT"
                ? 1
                : s === "PAST"
                  ? 2
                  : s === "PLANNED"
                    ? 3
                    : 4;
          }

          function scoreGroup(items) {
            var worstRank = 4;
            var worstDate = Infinity;
            var worstCount = 0;
            items.forEach(function (it) {
              var r = sectionRank(actionTaskSection(it));
              var d = it.planDate ? it.planDate.getTime() : Infinity;
              if (r < worstRank) {
                worstRank = r;
                worstDate = d;
                worstCount = 1;
              } else if (r === worstRank) {
                worstCount++;
                if (d < worstDate) worstDate = d;
              }
            });
            return {
              rank: worstRank,
              worstDate: worstDate,
              worstCount: worstCount,
            };
          }

          function compareGroups(a, b) {
            if (a.score.rank !== b.score.rank)
              return a.score.rank - b.score.rank;
            if (a.score.worstDate !== b.score.worstDate)
              return a.score.worstDate - b.score.worstDate;
            return b.score.worstCount - a.score.worstCount;
          }

          var typeGroups = [
            {
              label: "Tech Sub ",
              items: actionItemsOfType(issueItems, "Tech Sub").concat(
                actionItemsOfType(addressItems, "Tech Sub"),
              ),
              issueItems: actionItemsOfType(issueItems, "Tech Sub"),
              addressItems: actionItemsOfType(addressItems, "Tech Sub"),
              chaseItems: [],
              uid: id + "_TECH_SUB",
              isChase: false,
            },
            {
              label: "Drawing ",
              items: actionItemsOfType(issueItems, "Drawings").concat(
                actionItemsOfType(addressItems, "Drawings"),
              ),
              issueItems: actionItemsOfType(issueItems, "Drawings"),
              addressItems: actionItemsOfType(addressItems, "Drawings"),
              chaseItems: [],
              uid: id + "_DRAWINGS",
              isChase: false,
            },
            {
              label: "Calculation ",
              items: actionItemsOfType(issueItems, "Calculations").concat(
                actionItemsOfType(addressItems, "Calculations"),
              ),
              issueItems: actionItemsOfType(issueItems, "Calculations"),
              addressItems: actionItemsOfType(addressItems, "Calculations"),
              chaseItems: [],
              uid: id + "_CALCULATIONS",
              isChase: false,
            },
            {
              label: "Sample ",
              items: actionItemsOfType(issueItems, "Samples").concat(
                actionItemsOfType(addressItems, "Samples"),
              ),
              issueItems: actionItemsOfType(issueItems, "Samples"),
              addressItems: actionItemsOfType(addressItems, "Samples"),
              chaseItems: [],
              uid: id + "_SAMPLES",
              isChase: false,
            },
            {
              label: "Call-off ",
              items: actionItemsOfType(issueItems, "Call-off"),
              issueItems: actionItemsOfType(issueItems, "Call-off"),
              addressItems: [],
              chaseItems: [],
              uid: id + "_CALL_OFF",
              isChase: false,
            },
            {
              label: "Client Chasing",
              items: chaseItems,
              issueItems: [],
              addressItems: [],
              chaseItems: chaseItems,
              uid: id + "_CHASING",
              isChase: true,
            },
          ];

          typeGroups.forEach(function (g) {
            g.score = scoreGroup(g.items);
          });

          typeGroups.sort(function (a, b) {
            if (a.isChase && !b.isChase) return 1;
            if (!a.isChase && b.isChase) return -1;
            return compareGroups(a, b);
          });

          typeGroups.forEach(function (g) {
            h += renderActionTaskTypeDropdown(
              g.label,
              g.issueItems,
              g.addressItems,
              g.chaseItems,
              g.uid,
              false,
              g.isChase,
            );
          });
        }

        h += "</div></div>";

        return h;
      }

      function renderActions(assessed) {
        var tasks = collectActionTasks(assessed);
        var toIssue = tasks.toIssue,
          toAddress = tasks.toAddress,
          toChase = tasks.toChase;

        var dayOfWeek = TODAY.getDay();
        var mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;

        var thisWeekStart = new Date(TODAY);
        thisWeekStart.setDate(thisWeekStart.getDate() + mondayOffset);
        thisWeekStart.setHours(0, 0, 0, 0);

        var thisWeekEnd = new Date(thisWeekStart);
        thisWeekEnd.setDate(thisWeekEnd.getDate() + 4);

        var nextWeekStart = new Date(thisWeekStart);
        nextWeekStart.setDate(nextWeekStart.getDate() + 7);

        var nextWeekEnd = new Date(thisWeekEnd);
        nextWeekEnd.setDate(nextWeekEnd.getDate() + 7);

        function bucketForTask(it) {
          if (!it.planDate) return "other";
          if (it.planDate <= thisWeekEnd) return "thisWeek";
          if (it.planDate <= nextWeekEnd) return "nextWeek";
          return "other";
        }

        function splitByTime(items) {
          var tw = [],
            nw = [],
            ot = [];
          items.forEach(function (it) {
            var b = bucketForTask(it);
            if (b === "thisWeek") tw.push(it);
            else if (b === "nextWeek") nw.push(it);
            else ot.push(it);
          });
          return { thisWeek: tw, nextWeek: nw, other: ot };
        }

        var issueW = splitByTime(toIssue);
        var addressW = splitByTime(toAddress);
        var chaseW = splitByTime(toChase);

        var h = '<div class="area-label">Upcoming Actions</div>';
        h += renderActionWindow(
          "Tasks This Week - " + fmt(thisWeekStart) + " to " + fmt(thisWeekEnd),
          issueW.thisWeek,
          addressW.thisWeek,
          chaseW.thisWeek,
          "THIS_WEEK",
          false,
        );
        h += renderActionWindow(
          "Tasks Next Week - " + fmt(nextWeekStart) + " to " + fmt(nextWeekEnd),
          issueW.nextWeek,
          addressW.nextWeek,
          chaseW.nextWeek,
          "NEXT_WEEK",
          false,
        );
        h += renderActionWindow(
          "All Other Outstanding Tasks",
          issueW.other,
          addressW.other,
          chaseW.other,
          "OTHER",
          false,
        );
        return h;
      }

      // ============================================================
      // 13. COMMENTS REPORT
      // ============================================================
      function computeOverdueCommentsList(assessed) {
        var tasks = collectActionTasks(assessed);
        return sortByTimeLeft(
          tasks.toChase.filter(function (it) {
            return it.status === "Comments overdue";
          }),
        );
      }

      function computeUpcomingCommentsList(assessed) {
        var tasks = collectActionTasks(assessed);
        return sortByTimeLeft(
          tasks.toChase.filter(function (it) {
            return it.status === "Awaiting comments";
          }),
        );
      }

      function commentCriticalKey(it) {
        return [
          String(it.pkg || ""),
          String(it.type || ""),
          String(it.item || ""),
          String(it.revision || ""),
          it.planDate instanceof Date ? it.planDate.getTime() : "",
          it.issued instanceof Date ? it.issued.getTime() : "",
        ].join("||");
      }

      function renderOverdueCommentRow(it) {
        var overdueDays = it.planDate ? wdays(TODAY, it.planDate) : null;
        var overdueLabel =
          overdueDays !== null
            ? "Overdue by " + Math.abs(overdueDays) + "d"
            : "—";

        var commentKey = commentCriticalKey(it);
        var criticalState =
          window.__criticalCommentState || (window.__criticalCommentState = {});

        var critical = criticalState[commentKey] === true;

        return (
          '<div class="cli-breakdown-table-row' +
          (critical ? " comment-critical" : "") +
          '">' +
          '<div class="cli-breakdown-table-cell">' +
          esc(it.pkg || "—") +
          "</div>" +
          '<div class="cli-breakdown-table-cell cli-breakdown-deliverable-cell">' +
          esc(it.item || "—") +
          "</div>" +
          '<div class="cli-breakdown-table-cell cli-breakdown-type-cell">' +
          esc(it.type || "—") +
          "</div>" +
          '<div class="cli-breakdown-table-cell cli-breakdown-revision-cell">' +
          esc(it.revision || "—") +
          "</div>" +
          '<div class="cli-breakdown-table-cell cli-breakdown-due-cell">' +
          (it.issued ? fmt(it.issued) : "—") +
          "</div>" +
          '<div class="cli-breakdown-table-cell cli-breakdown-due-cell">' +
          (it.planDate ? fmtFull(it.planDate) : "No date") +
          "</div>" +
          '<div class="cli-breakdown-table-cell cli-breakdown-status-cell cli-overdue-cell">' +
          esc(overdueLabel) +
          "</div>" +
          '<div class="cli-breakdown-table-cell cli-comment-critical-cell">' +
          '<label class="cli-comment-critical-toggle">' +
          '<input type="checkbox" data-comment-critical="' +
          attr(commentKey) +
          '"' +
          (critical ? " checked" : "") +
          ">" +
          "<span>Critical</span>" +
          "</label>" +
          "</div>" +
          "</div>"
        );
      }

      function renderUpcomingCommentRow(it) {
        var daysLeft = it.planDate ? wdays(TODAY, it.planDate) : null;
        var dueLabel =
          daysLeft !== null
            ? daysLeft <= 0
              ? "Due today"
              : "Due in " + daysLeft + "d"
            : "—";

        var soon = daysLeft !== null && daysLeft <= 5;
        var commentKey = commentCriticalKey(it);
        var criticalState =
          window.__criticalCommentState || (window.__criticalCommentState = {});

        var critical = criticalState[commentKey] === true;

        return (
          '<div class="cli-breakdown-table-row' +
          (critical ? " comment-critical" : "") +
          '">' +
          '<div class="cli-breakdown-table-cell">' +
          esc(it.pkg || "—") +
          "</div>" +
          '<div class="cli-breakdown-table-cell cli-breakdown-deliverable-cell">' +
          esc(it.item || "—") +
          "</div>" +
          '<div class="cli-breakdown-table-cell cli-breakdown-type-cell">' +
          esc(it.type || "—") +
          "</div>" +
          '<div class="cli-breakdown-table-cell cli-breakdown-revision-cell">' +
          esc(it.revision || "—") +
          "</div>" +
          '<div class="cli-breakdown-table-cell cli-breakdown-due-cell">' +
          (it.issued ? fmt(it.issued) : "—") +
          "</div>" +
          '<div class="cli-breakdown-table-cell cli-breakdown-due-cell">' +
          (it.planDate ? fmtFull(it.planDate) : "No date") +
          "</div>" +
          '<div class="cli-breakdown-table-cell cli-breakdown-status-cell ' +
          (soon ? "cli-upcoming-cell--soon" : "cli-upcoming-cell--ok") +
          '">' +
          esc(dueLabel) +
          "</div>" +
          '<div class="cli-breakdown-table-cell cli-comment-critical-cell">' +
          '<label class="cli-comment-critical-toggle">' +
          '<input type="checkbox" data-comment-critical="' +
          attr(commentKey) +
          '"' +
          (critical ? " checked" : "") +
          ">" +
          "<span>Critical</span>" +
          "</label>" +
          "</div>" +
          "</div>"
        );
      }

      function commentsTableHeaderHtml(statusHeading) {
        return (
          '<div class="cli-breakdown-table-head">' +
          "<div>Package</div>" +
          "<div>Item</div>" +
          "<div>Type</div>" +
          "<div>Revision</div>" +
          "<div>Issued</div>" +
          "<div>Due</div>" +
          "<div>" +
          esc(statusHeading) +
          "</div>" +
          "<div>Critical</div>" +
          "</div>"
        );
      }

      function renderCommentsReportPart(part) {
        var sectionTitle = part.title + (part.continued ? " — Continued" : "");

        var html =
          '<div class="cli-section-title">' + esc(sectionTitle) + "</div>";

        if (part.emptyMessage) {
          html +=
            '<div class="cli-breakdown-no-problems">' +
            esc(part.emptyMessage) +
            "</div>";

          return html;
        }

        html += '<div class="cli-breakdown-table cli-overdue-table">';
        html += commentsTableHeaderHtml(part.statusHeading);
        html += part.rows.join("");
        html += "</div>";

        return html;
      }

      function renderOverdueCommentsReport(data, assessed, title) {
        var overdue = computeOverdueCommentsList(assessed);
        var upcoming = computeUpcomingCommentsList(assessed);

        var pageLimit = CLI_PORTRAIT_PAGE_CONTENT_HEIGHT - 8;

        function commentsPageContent(parts) {
          var html = clientReportHeaderHtml(data, title, "Comments");

          parts.forEach(function (part) {
            html += renderCommentsReportPart(part);
          });

          return html;
        }

        function commentsPageFits(parts) {
          return measureClientHtml(commentsPageContent(parts)) <= pageLimit;
        }

        var pages = [[]];

        function addSection(
          sectionTitle,
          statusHeading,
          items,
          rowRenderer,
          emptyMessage,
        ) {
          var currentPage = pages[pages.length - 1];

          var part = {
            title: sectionTitle,
            statusHeading: statusHeading,
            rows: [],
            continued: false,
            emptyMessage: "",
          };

          if (!items.length) {
            part.emptyMessage = emptyMessage;
            currentPage.push(part);

            if (!commentsPageFits(currentPage) && currentPage.length > 1) {
              currentPage.pop();

              currentPage = [];
              pages.push(currentPage);
              currentPage.push(part);
            }

            return;
          }

          currentPage.push(part);

          items.forEach(function (item) {
            var rowHtml = rowRenderer(item);

            part.rows.push(rowHtml);

            if (commentsPageFits(currentPage)) {
              return;
            }

            part.rows.pop();

            if (!part.rows.length) {
              currentPage.pop();

              currentPage = [];
              pages.push(currentPage);

              part = {
                title: sectionTitle,
                statusHeading: statusHeading,
                rows: [rowHtml],
                continued: false,
                emptyMessage: "",
              };

              currentPage.push(part);
              return;
            }

            currentPage = [];
            pages.push(currentPage);

            part = {
              title: sectionTitle,
              statusHeading: statusHeading,
              rows: [rowHtml],
              continued: true,
              emptyMessage: "",
            };

            currentPage.push(part);
          });
        }

        addSection(
          "Overdue Comments",
          "Overdue",
          overdue,
          renderOverdueCommentRow,
          "No overdue comments.",
        );

        addSection(
          "Upcoming Comments",
          "Time left",
          upcoming,
          renderUpcomingCommentRow,
          "No comments currently awaited.",
        );

        return pages
          .map(function (parts) {
            return (
              '<div class="cli-export-root cli-preview-page cli-overdue-page cli-page-portrait">' +
              commentsPageContent(parts) +
              "</div>"
            );
          })
          .join("");
      }

      // ============================================================
      // 14. CLIENT REPORT
      // ============================================================
      function clientReportLogoSvg() {
        return (
          '<div class="cli-cover-logo"><svg aria-label="Holden logo" xmlns="http://www.w3.org/2000/svg" width="48" height="56" viewBox="0 0 361 419" fill="none">' +
          '<g stroke="#00B7FF" stroke-width="7" stroke-linecap="square" stroke-linejoin="miter">' +
          '<line x1="80" y1="24" x2="31" y2="72" /><line x1="80" y1="24" x2="129" y2="72" /><line x1="31" y1="72" x2="31" y2="360" /><line x1="129" y1="72" x2="129" y2="168" /><line x1="129" y1="264" x2="129" y2="360" /><line x1="31" y1="360" x2="80" y2="408" /><line x1="129" y1="360" x2="80" y2="408" /><line x1="31" y1="72" x2="129" y2="168" /><line x1="129" y1="72" x2="31" y2="168" /><line x1="31" y1="168" x2="129" y2="264" /><line x1="129" y1="168" x2="31" y2="264" /><line x1="31" y1="264" x2="129" y2="360" /><line x1="129" y1="264" x2="31" y2="360" />' +
          '<line x1="278" y1="24" x2="229" y2="72" /><line x1="278" y1="24" x2="327" y2="72" /><line x1="327" y1="72" x2="327" y2="360" /><line x1="229" y1="72" x2="229" y2="168" /><line x1="229" y1="264" x2="229" y2="360" /><line x1="229" y1="360" x2="278" y2="408" /><line x1="327" y1="360" x2="278" y2="408" /><line x1="229" y1="72" x2="327" y2="168" /><line x1="327" y1="72" x2="229" y2="168" /><line x1="229" y1="168" x2="327" y2="264" /><line x1="327" y1="168" x2="229" y2="264" /><line x1="229" y1="264" x2="327" y2="360" /><line x1="327" y1="264" x2="229" y2="360" />' +
          '<line x1="129" y1="168" x2="229" y2="168" /><line x1="129" y1="264" x2="229" y2="264" /><line x1="129" y1="168" x2="229" y2="264" /><line x1="229" y1="168" x2="129" y2="264" />' +
          "</g></svg></div>"
        );
      }

      function clientReportHeadingText(data, title, headingSuffix) {
        var projectCodeSource = String(
          (data && data.projName) || title || "",
        ).trim();
        var projectCodeMatch = projectCodeSource.match(/\b[A-Z]{2,}\d+\b/i);
        var clientProjectCode = projectCodeMatch
          ? projectCodeMatch[0].toUpperCase()
          : projectCodeSource;
        return (
          (clientProjectCode ? clientProjectCode + " " : "") +
          (headingSuffix || "Client Design Summary")
        );
      }

      function clientOutstandingProblemKey(
        packageName,
        typeLabel,
        reference,
        actionType,
      ) {
        return [
          packageName || "",
          typeLabel || "",
          reference || "",
          actionType || "",
        ]
          .map(function (value) {
            return String(value).trim().toLowerCase();
          })
          .join("|");
      }

      function collectClientOutstandingProblems(assessed, asOfDate) {
        asOfDate = asOfDate || TODAY;

        var problemsByKey = {};
        var processedDesignOwners = {};

        function addProblem(problem) {
          if (!problem || !problem.key) return;

          var existing = problemsByKey[problem.key];

          if (!existing) {
            problemsByKey[problem.key] = problem;
            return;
          }

          var existingDue = existing.due || new Date(9999, 0, 1);
          var candidateDue = problem.due || new Date(9999, 0, 1);

          if (candidateDue < existingDue) {
            problemsByKey[problem.key] = problem;
          }
        }

        function scanDeliverables(
          packageName,
          typeLabel,
          items,
          fallbackPlanned,
        ) {
          var groupedItems = byRefSorted(
            deliverableItemsAsOf(items || [], asOfDate),
          );

          Object.keys(groupedItems).forEach(function (reference) {
            var revisions = groupedItems[reference];
            var live = resolveEffectiveLiveItem(revisions);

            if (!live || isCompleteItem(live)) return;

            var issuedDate = effectiveIssuedDate(live);
            var displayState = getRevisionDisplayState(revisions, live);

            var previousStatus = displayState.previousStatus || "";

            var plannedDate =
              live.nextRevPlanned || live.planned || fallbackPlanned || null;

            var owner = "";
            var actionType = "";
            var requiredAction = "";
            var dueDate = plannedDate;

            if (!issuedDate) {
              var isStatusCReissue = previousStatus === "C";

              if (
                !isStatusCReissue &&
                (!plannedDate || plannedDate >= asOfDate)
              ) {
                return;
              }

              owner = "Holden";
              actionType = isStatusCReissue ? "reissue" : "issue";

              requiredAction = isStatusCReissue
                ? "Address Status C comments and reissue"
                : "Issue deliverable";
            } else if (live.statusRec === "C" && live.cmtsRec) {
              owner = "Holden";
              actionType = "reissue";
              requiredAction = "Address Status C comments and reissue";

              dueDate = live.nextRevPlanned || plannedDate;
            } else if (
              (live.statusRec === "A" || live.statusRec === "B") &&
              constructionFlagOn(live.constructionFlag) &&
              !live.constructionIssued
            ) {
              owner = "Holden";
              actionType = "construction-issue";
              requiredAction = "Issue approved deliverable for construction";
            } else if (live.cmtsBy && !live.cmtsRec) {
              owner = "Client";
              actionType = "comments";
              requiredAction = "Review and return comments";

              dueDate = live.cmtsBy || plannedDate;
            } else if (
              !live.cmtsRec &&
              !/^[ABC]$/i.test(String(live.statusRec || "").trim())
            ) {
              owner = "Holden";
              actionType = "confirm-status";
              requiredAction = "Confirm comments due date and current status";
            } else {
              return;
            }

            addProblem({
              key: clientOutstandingProblemKey(
                packageName,
                typeLabel,
                live.ref || reference,
                actionType,
              ),
              pkg: packageName,
              type: typeLabel,
              ref: live.ref || reference || "",
              title: live.title || "",
              revision: String(live.rc || "").trim() || "N/A",
              approvalStatus: /^[ABC]$/i.test(
                String(live.statusRec || "").trim(),
              )
                ? String(live.statusRec).trim().toUpperCase()
                : /^[ABC]$/i.test(previousStatus)
                  ? previousStatus.toUpperCase()
                  : "N/A",
              owner: owner,
              action: requiredAction,
              due: dueDate || null,
            });
          });
        }

        (assessed || []).forEach(function (a) {
          if (!a || a.isClosed) return;

          var p = a.pkg;

          [
            {
              key: "tsItems",
              label: "Tech Sub",
              planned: p.tsPlanned,
            },
            {
              key: "dwItems",
              label: "Drawings",
              planned: p.dwPlanned,
            },
            {
              key: "calcItems",
              label: "Calculations",
              planned: null,
            },
            {
              key: "smpItems",
              label: "Samples",
              planned: null,
            },
          ].forEach(function (stream) {
            var items = p[stream.key] || [];
            if (!items.length) return;

            var designOwner = items[0].sharedFromPackage || p.name;

            var processKey = designOwner + "|" + stream.key;

            if (processedDesignOwners[processKey]) return;
            processedDesignOwners[processKey] = true;

            scanDeliverables(designOwner, stream.label, items, stream.planned);
          });

          rfiItemsAsOf(p.rfiItems || [], asOfDate).forEach(function (it) {
            if (!rfiNeedsAction(it, a.isClosed)) return;

            addProblem({
              key: clientOutstandingProblemKey(
                p.name,
                "RFI",
                it.ref,
                "response",
              ),
              pkg: p.name,
              type: "RFI",
              ref: it.ref || "",
              title: it.title || "",
              owner: "Client",
              action: "Respond to RFI",
              due: it.required || null,
            });
          });

          (p.coItems || []).forEach(function (it) {
            if (it.issued && it.issued <= asOfDate) {
              return;
            }

            var plannedDate = packagePlannedCalloff(p) || p.critCO || null;

            if (!plannedDate) {
              return;
            }

            var packageAtProcurementRisk =
              a.section === "CRIT" || a.section === "MIT";

            if (plannedDate >= asOfDate && !packageAtProcurementRisk) {
              return;
            }

            addProblem({
              key: clientOutstandingProblemKey(
                p.name,
                "Call-Off",
                it.ref,
                "place-calloff",
              ),
              pkg: p.name,
              type: "Call-Off",
              ref: it.ref || "",
              title: it.title || "",
              owner: "Holden",
              action: "Place call-off / order",
              due: plannedDate,
            });
          });
        });

        return Object.values(problemsByKey).sort(function (a, b) {
          var aDue = a.due ? a.due.getTime() : Infinity;

          var bDue = b.due ? b.due.getTime() : Infinity;

          if (aDue !== bDue) {
            return aDue - bDue;
          }

          var typeDifference = String(a.type || "").localeCompare(
            String(b.type || ""),
          );

          if (typeDifference !== 0) {
            return typeDifference;
          }

          return String(a.ref || "").localeCompare(String(b.ref || ""));
        });
      }

      function clientProblemStatus(problem) {
        if (!problem.due) {
          return {
            cls: "red",
            text: "Date required",
          };
        }

        var days = wdays(TODAY, problem.due);

        if (days < 0) {
          return {
            cls: "red",
            text: Math.abs(days) + "d overdue",
          };
        }

        if (days === 0) {
          return {
            cls: "orange",
            text: "Due today",
          };
        }

        if (days <= 5) {
          return {
            cls: "orange",
            text: "Due in " + days + "d",
          };
        }

        return {
          cls: "neutral",
          text: "Due in " + days + "d",
        };
      }

      function renderClientOutstandingProblems(problems) {
        if (!problems.length) {
          return (
            '<div class="cli-breakdown-no-problems">' +
            "No specific outstanding tracker problems recorded." +
            "</div>"
          );
        }

        var html =
          '<div class="cli-breakdown-table">' +
          '<div class="cli-breakdown-table-head">' +
          "<div>Deliverable</div>" +
          "<div>Type</div>" +
          "<div>Revision</div>" +
          "<div>Status</div>" +
          "<div>Outstanding action</div>" +
          "<div>Owner</div>" +
          "<div>Due</div>" +
          "<div>Due status</div>" +
          "</div>";

        problems.forEach(function (problem) {
          var status = clientProblemStatus(problem);

          var referenceText = problem.ref || "Reference not recorded";

          html += '<div class="cli-breakdown-table-row">';

          html +=
            '<div class="cli-breakdown-table-cell">' +
            '<div class="cli-breakdown-deliverable-cell">' +
            esc(referenceText) +
            "</div>" +
            "</div>";

          html +=
            '<div class="cli-breakdown-table-cell cli-breakdown-type-cell">' +
            esc(problem.type || "N/A") +
            "</div>";

          html +=
            '<div class="cli-breakdown-table-cell cli-breakdown-revision-cell">' +
            esc(problem.revision || "N/A") +
            "</div>";

          html +=
            '<div class="cli-breakdown-table-cell cli-breakdown-approval-status-cell">' +
            esc(problem.approvalStatus || "N/A") +
            "</div>";

          html +=
            '<div class="cli-breakdown-table-cell">' +
            esc(problem.action || "—") +
            "</div>";

          html +=
            '<div class="cli-breakdown-table-cell cli-breakdown-owner-cell">' +
            esc(problem.owner || "—") +
            "</div>";

          html +=
            '<div class="cli-breakdown-table-cell cli-breakdown-due-cell">' +
            (problem.due ? fmtFull(problem.due) : "No date") +
            "</div>";

          html +=
            '<div class="cli-breakdown-table-cell cli-breakdown-status-cell">' +
            '<span class="cli-breakdown-problem-status ' +
            status.cls +
            '">' +
            esc(status.text) +
            "</span>" +
            "</div>";

          html += "</div>";
        });

        html += "</div>";

        return html;
      }

      function clientBreakdownPastPlannedDays(a) {
        var assessmentCells = [a.tsC, a.dwC, a.calcC, a.smpC, a.coC, a.rfiC];

        var overdueDays = assessmentCells
          .filter(function (cell) {
            return (
              cell &&
              cell.planned &&
              (cell.hasIssue || cell.programmeIssue) &&
              cell.planned < TODAY
            );
          })
          .map(function (cell) {
            return wdays(cell.planned, TODAY);
          })
          .filter(function (days) {
            return days > 0;
          });

        if (overdueDays.length) {
          return Math.max.apply(null, overdueDays);
        }

        var planStart = packagePlannedStart(a.pkg);

        if (planStart && planStart < TODAY) {
          return Math.max(0, wdays(planStart, TODAY));
        }

        return null;
      }

      function clientBreakdownStatusLabel(a) {
        var p = a.pkg;

        var forecastFloat =
          p.critCO && a.projectedFinish
            ? wdays(a.projectedFinish, p.critCO)
            : null;

        if (a.section === "MIT") {
          var daysOver =
            forecastFloat !== null && forecastFloat < 0
              ? Math.abs(forecastFloat)
              : a.minFloat !== null &&
                  a.minFloat !== undefined &&
                  a.minFloat < 0
                ? Math.abs(a.minFloat)
                : null;

          return daysOver !== null
            ? "Critical - " + daysOver + "d negative float"
            : "Critical";
        }

        if (a.section === "CRIT") {
          var daysRemaining =
            forecastFloat !== null
              ? Math.max(0, forecastFloat)
              : a.minFloat !== null && a.minFloat !== undefined
                ? Math.max(0, a.minFloat)
                : null;

          return daysRemaining !== null
            ? "Approaching critical - " + daysRemaining + "d float remaining"
            : "Approaching critical";
        }

        if (a.section === "PAST") {
          var daysPast = clientBreakdownPastPlannedDays(a);

          return daysPast !== null
            ? "Off plan - " + daysPast + "d past planned"
            : "Off plan";
        }

        return "";
      }

      function getClientBreakdownFieldValue(pkgName, field) {
        var packageData = window.__breakdownFieldData[pkgName] || {};

        return packageData[field] || "";
      }

      function saveClientBreakdownFieldValue(pkgName, field, value) {
        if (!window.__breakdownFieldData[pkgName]) {
          window.__breakdownFieldData[pkgName] = {};
        }

        window.__breakdownFieldData[pkgName][field] = value || "";
      }

      function clientBreakdownFieldEnabled(pkgName, field) {
        var packageState = window.__breakdownFieldState[pkgName] || {};

        return packageState[field] === true;
      }

      function getClientBreakdownFieldHeight(pkgName, field) {
        var packageHeights = window.__breakdownFieldHeights[pkgName] || {};

        var height = Number(packageHeights[field]);

        return Number.isFinite(height) && height >= 30
          ? Math.round(height)
          : null;
      }

      function saveClientBreakdownFieldHeight(pkgName, field, height) {
        if (!window.__breakdownFieldHeights[pkgName]) {
          window.__breakdownFieldHeights[pkgName] = {};
        }

        window.__breakdownFieldHeights[pkgName][field] = Math.max(
          30,
          Math.round(height),
        );
      }

      function clientBreakdownTextareaRows(value) {
        var text = String(value || "");

        if (!text) return 1;

        var rows = text.split("\n").reduce(function (total, line) {
          return total + Math.max(1, Math.ceil(line.length / 42));
        }, 0);

        return Math.max(1, Math.min(12, rows));
      }

      function renderClientBreakdownOption(pkgName, field, label, enabled) {
        return (
          '<label class="cli-breakdown-package-option">' +
          '<input type="checkbox" data-breakdown-option="' +
          field +
          '" data-pkg="' +
          attr(pkgName) +
          '"' +
          (enabled ? " checked" : "") +
          ">" +
          "<span>" +
          label +
          "</span>" +
          "</label>"
        );
      }

      function renderClientBreakdownField(
        pkgName,
        field,
        className,
        label,
        placeholder,
        value,
        enabled,
        height,
      ) {
        return (
          '<label class="cli-breakdown-field ' +
          className +
          '" style="display:' +
          (enabled ? "block" : "none") +
          '">' +
          "<span>" +
          label +
          "</span>" +
          '<textarea rows="' +
          clientBreakdownTextareaRows(value) +
          '"' +
          (height ? ' style="height:' + height + 'px"' : "") +
          ' data-breakdown-field="' +
          field +
          '" data-pkg="' +
          attr(pkgName) +
          '" placeholder="' +
          placeholder +
          '">' +
          esc(value) +
          "</textarea>" +
          '<div class="cli-breakdown-field-pdf-value" data-breakdown-field="' +
          field +
          '" style="min-height:' +
          (height || 34) +
          'px">' +
          esc(value) +
          "</div>" +
          "</label>"
        );
      }

      function renderClientPackageBreakdownBlock(a, problems) {
        var statusClass = ganttSectionBarClass(a.section);

        var pkgName = a.pkg.name;

        var calloffState =
          a.calloffState || calloffPlacementState(a.pkg, TODAY);

        var orderPlaced = calloffState.required && calloffState.allPlaced;

        var orderDate = orderPlaced
          ? calloffState.latestIssued
          : a.projectedFinish;

        var orderLabel = orderPlaced ? "Order placed:" : "Projected order:";

        var criticalOrderLabel = orderPlaced
          ? "Critical order (baseline):"
          : "⚠ Critical order:";

        var clientRequestValue = getClientBreakdownFieldValue(
          pkgName,
          "clientRequest",
        );

        var clientInformationValue = getClientBreakdownFieldValue(
          pkgName,
          "clientInformation",
        );

        var clientRequestEnabled = clientBreakdownFieldEnabled(
          pkgName,
          "clientRequest",
        );

        var clientInformationEnabled = clientBreakdownFieldEnabled(
          pkgName,
          "clientInformation",
        );

        var clientRequestHeight = getClientBreakdownFieldHeight(
          pkgName,
          "clientRequest",
        );

        var clientInformationHeight = getClientBreakdownFieldHeight(
          pkgName,
          "clientInformation",
        );

        return (
          '<div class="cli-breakdown-package status-' +
          statusClass +
          '">' +
          '<div class="cli-breakdown-package-head">' +
          '<div class="cli-breakdown-package-name-wrap">' +
          '<div class="cli-breakdown-package-name">' +
          esc(pkgName) +
          "</div>" +
          '<div class="cli-breakdown-package-dates">' +
          "<span><strong>" +
          orderLabel +
          "</strong> " +
          (orderDate ? fmtFull(orderDate) : "No date") +
          "</span>" +
          '<span class="cli-breakdown-critical-order">' +
          "<strong>" +
          criticalOrderLabel +
          "</strong> " +
          (a.pkg.critCO ? fmtFull(a.pkg.critCO) : "No date") +
          (orderPlaced ? "" : "<strong> ⚠</strong>") +
          "</span>" +
          "</div>" +
          "</div>" +
          '<div class="cli-breakdown-package-head-right">' +
          (a.orderedAtRiskState && a.orderedAtRiskState.orderedAtRisk
            ? '<span class="ordered-risk-badge">Ordered at risk</span>'
            : "") +
          '<div class="cli-breakdown-package-status">' +
          esc(clientBreakdownStatusLabel(a)) +
          "</div>" +
          "</div>" +
          "</div>" +
          '<div class="cli-breakdown-package-body">' +
          '<div class="cli-breakdown-package-content">' +
          renderClientOutstandingProblems(problems || []) +
          '<div class="cli-breakdown-package-side">' +
          '<div class="cli-breakdown-package-controls no-pdf">' +
          '<div class="cli-breakdown-package-options">' +
          renderClientBreakdownOption(
            pkgName,
            "clientInformation",
            "Add client information",
            clientInformationEnabled,
          ) +
          renderClientBreakdownOption(
            pkgName,
            "clientRequest",
            "Add client request",
            clientRequestEnabled,
          ) +
          "</div>" +
          "</div>" +
          '<div class="cli-breakdown-fields">' +
          renderClientBreakdownField(
            pkgName,
            "clientInformation",
            "cli-breakdown-client-information",
            "Client information",
            "Add relevant information for the client.",
            clientInformationValue,
            clientInformationEnabled,
            clientInformationHeight,
          ) +
          renderClientBreakdownField(
            pkgName,
            "clientRequest",
            "cli-breakdown-client-request",
            "Client request",
            "State clearly what is required from the client.",
            clientRequestValue,
            clientRequestEnabled,
            clientRequestHeight,
          ) +
          "</div>" +
          "</div>" +
          "</div>" +
          "</div>" +
          "</div>"
        );
      }

      function buildClientPackageBreakdownBlocks(assessed) {
        var criticalityOrder = {
          MIT: 0,
          CRIT: 1,
          PAST: 2,
        };

        var breakdownPackages = (assessed || [])
          .filter(function (a) {
            return (
              !a.isClosed &&
              a.section !== "OK" &&
              criticalityOrder[a.section] !== undefined
            );
          })
          .slice()
          .sort(compareClientPackageCriticality);

        if (!breakdownPackages.length) {
          return [];
        }

        var allProblems = collectClientOutstandingProblems(
          assessed || [],
          TODAY,
        );

        var blocks = [
          {
            type: "breakdown-title",
            html: "",
          },
        ];

        breakdownPackages.forEach(function (a) {
          var packageProblems = allProblems.filter(function (problem) {
            return problem.pkg === a.pkg.name;
          });

          blocks.push({
            type: "breakdown-package",
            html: renderClientPackageBreakdownBlock(a, packageProblems),
          });
        });

        return blocks;
      }

      function clientReportHeaderHtml(data, title, headingSuffix) {
        var h = "";
        h += '<div class="cli-cover-head">';
        h += '<div class="cli-cover-copy">';
        h +=
          '<div class="cli-cover-title">' +
          esc(clientReportHeadingText(data, title, headingSuffix)) +
          "</div>";
        h +=
          '<div class="cli-cover-sub" style="margin-top:4px"><svg viewBox="0 0 137 28" xmlns="http://www.w3.org/2000/svg" style="height:20px;width:auto;display:block"><path d="m40.5 26.72 0.7019-0.2226 0.2981-0.1084 1-0.3199 1-0.2392 1-0.665 1-0.5591 0.122-0.1084 0.878-0.5838 1.416-1.416 0.5838-0.7534 0.2226-0.2466 0.4449-1 0.3325-0.4441 0.3841-0.5559 0.2318-1 0.3841-0.8368 0.1084-0.1632 0.2241-1 0.1675-1v-1-1-1l-0.1159-1-0.2757-1-0.1084-0.287-0.2319-0.713-0.3107-1-0.4574-0.7363-0.2319-0.2637-0.4356-1-0.9163-1-1.416-1.416-0.7534-0.5838-0.2466-0.2226-1-0.5455-0.2637-0.2319-0.7363-0.4574-1-0.2101-0.8038-0.3325-0.1962-0.1084-1-0.2241-1-0.1675h-1-1l-1 0.0426-1 0.1249-1 0.3286-0.0063 0.0039-0.9937 0.3841-1 0.2834-1 0.665-1 0.5591-0.1084 0.1084-0.8916 0.6159-0.4162 0.3841-0.9163 1-0.6675 0.9961-0.0039 0.0039-0.5678 1-0.4283 0.7235-0.2226 0.2765-0.3109 1-0.2346 1-0.2319 0.5133-0.2226 0.4867-0.1099 1v1 1 1l0.2241 1 0.1084 0.287 0.2319 0.713 0.2346 1 0.3109 1 0.2226 0.2765 0.4704 0.7235 0.5296 0.874 0.1084 0.126 0.669 1 1.223 1.223 1 0.669 0.126 0.1084 0.874 0.5296 0.7235 0.4704 0.2765 0.2226 1 0.3109 1 0.2346 0.5133 0.2319 0.4867 0.2226 1 0.1099h1 1 1l1-0.1099zm94-1.218 0.0039-0.0045v-1-1-1-1-1-1-1-1-1-1-1-1-1-1-1-1l-0.0039-0.0128-0.2319-0.9872-0.1964-1-0.1876-1-0.3841-0.6737-0.2319-0.3263-0.5455-1-0.2226-0.2466-0.7534-0.7534-0.2466-0.2226-1-0.669-0.126-0.1084-0.874-0.4574-1-0.3107-0.713-0.2319-0.287-0.1084-1-0.2241h-1-1l-1 0.1099-0.7019 0.2226-0.2981 0.1084-1 0.3199-1 0.2392-0.3994 0.3325-0.6006 0.4704-0.5749 0.5296-1 1-0.4251 0.5-0.3841 0.5-0.384 1-0.2319 0.5133-0.2226 0.4867-0.1615 1-0.1159 1v1 1 1 1 1 1 1 1 1 1 1 1 1 1l0.1159 1 0.3841 0.5 0.4251 0.5 0.5749 0.4909 1 0.1766h1l1-0.2681 0.3325-0.3994v-1-1-1-1-1-1-1-1-1-1-1-1-1-1-1-1l0.1249-1 0.4342-1 1.108-1.108 1-0.4342 1-0.2348 1-0.1142 1 0.2241 1 0.2392 0.6006 0.4283 0.3994 0.3629 0.5091 0.6371 0.4909 0.7363 0.2319 0.2637 0.1006 1v1 1 1 1 1 1 1 1 1 1 1 1 1 1l0.134 1 0.5335 0.7681 0.2319 0.2319 0.7681 0.5717 1 0.0958h1l1-0.663zm-114 0.9994 0.0128-0.0039 0.9872-0.3775 0.3325-0.6225v-1-1-1-1-1-1-1-1-1-1-1-1-1-1-1-1-1-1-1-1-1l-0.1099-1-0.2226-0.3147-0.4251-0.6853-0.5749-0.4909-1-0.1766h-1l-1 0.2234-0.3325 0.4441v1 1 1 1 1 1 1 1l-0.2234 1-0.4441 0.3325h-1-1-1-1-1-1-1-1l-0.4441-0.3325-0.2234-1v-1-1-1-1-1-1l-0.2241-1-0.1084-0.122-0.5838-0.878-0.4162-0.4162-1-0.2513h-1-1l-0.5 0.6675v1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1l0.0426 1 0.4574 0.7363 0.2319 0.2637 0.7681 0.5717 1 0.3199 0.9688 0.1084 0.0312 0.0039 0.0128-0.0039 0.9872-0.3775 0.3325-0.6225v-1-1-1-1-1-1-1-1-1l0.6675-0.6675h1 1 1 1 1 1 1 1l0.6675 0.6675v1 1 1 1 1 1 1l0.1099 1 0.2226 0.3147 0.4251 0.6853 0.5749 0.5296 1 0.362 0.9688 0.1084 0.0312 0.0039zm60 0 0.0312-0.0039 0.9688-0.1084 1-0.2241 1-0.0958 1-0.1876 0.8368-0.3841 0.1632-0.1084 1-0.4007 0.7363-0.4909 0.2637-0.2319 1.768-1.768 0.2319-0.2637 0.4909-0.7363 0.5091-0.7534 0.2226-0.2466 0.2683-1 0.2772-1 0.2319-0.713 0.1084-0.287 0.2241-1 0.1249-1 0.0426-1v-1l-0.0426-1-0.1249-1-0.2241-1-0.1084-0.287-0.2319-0.713-0.2772-1-0.2683-1-0.2226-0.2466-0.5091-0.7534-0.4909-0.7363-0.2319-0.2637-1-1-0.7681-0.6675-0.3713-0.3325-0.6287-0.4574-1-0.3107-0.3775-0.2319-0.6225-0.3325-2-0.335h-1-1-1-1-1-1-1-1-1-1l-1 0.2681-0.3325 0.3994v1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1l0.3286 1 0.0039 0.0039 1 0.3286h1 1 1l0.3325-0.3325 0.1675-1v-1-1-1-1-1-1-1-1-1-1-1-1l0.5-0.6675h1 1 1 1l1 0.1249 1 0.1143 1 0.3199 0.126 0.1084 0.874 0.4909 0.5838 0.5091 0.4162 0.4162 0.5091 0.5838 0.487 1 0.0039 0.0052 0.4283 0.9948 0.1143 1 0.1249 1v1 1l-0.0516 1-0.1159 1-0.2681 1-0.2319 0.5133-0.2226 0.4867-0.4449 1-0.3325 0.3713-0.6287 0.6287-0.3713 0.3325-1 0.4449-0.4867 0.2226-0.5133 0.2319-1 0.2346-1 0.0335h-1-1-1-1-1-1-1-1-1-1-1-1-1-1-1-1-1-1l-1-0.0335-1-0.3581-0.1084-0.1084-0.8877-1-0.0039-0.0078-0.3325-0.9922-0.0958-1-0.0717-1v-1-1-1-1-1-1-1-1-1-1-1-1-1l-0.0426-1-0.4574-0.7363-0.2319-0.2637-0.7681-0.5717-1-0.0958h-1l-1 0.6623-0.0039 0.0052v1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1l0.0039 0.0128 0.2319 0.9872 0.1522 1 0.2834 1 0.665 1 0.6675 0.7681 0.2319 0.2319 0.7681 0.6159 0.6853 0.3841 0.3147 0.2226 1 0.3109 1 0.134 1 0.2241 0.9688 0.1084 0.0312 0.0039h1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1zm29 0 0.0062-0.0039 0.9938-0.3841 0.7681-0.6159 0.2319-0.2637 0.4574-0.7363 0.0426-1v-1l-0.5-0.5h-1-1-1-1-1-1-1-1l-1-0.0335-1-0.2346-0.2637-0.2319-0.7363-0.7363-0.2319-0.2637-0.2346-1-0.0335-1v-1l0.1675-1 0.3325-0.3325h1 1 1 1 1 1 1 1l1-0.6636 0.0039-0.0039v-1-1l-0.0039-0.0312-0.1084-0.9688-0.8916-0.5h-1-1-1-1-1-1-1-1l-0.5-0.5v-1-1l0.0335-1 0.3581-1 0.1084-0.126 1-0.8701 0.0062-0.0039 0.9938-0.3841 1-0.1159h1 1 1 1 1 1 1 1l0.5-0.5v-1l-0.0426-1-0.4574-0.7363-0.2319-0.2637-0.7681-0.5717-1-0.0958h-1-1-1-1-1-1-1l-1 0.0516-1 0.1585-1 0.2348-0.2765 0.2226-0.7235 0.4704-0.7363 0.5296-0.2637 0.2319-0.6159 0.7681-0.3841 0.5559-0.3325 0.4441-0.2834 1-0.2757 1-0.1084 0.9688-0.0039 0.0312v1 1 1 1 1 1 1 1 1 1 1 1l0.0039 0.0063 0.3841 0.9937 0.1585 1 0.4574 0.6287 0.3325 0.3713 0.6675 0.7681 0.2319 0.2319 0.7681 0.6159 0.6853 0.3841 0.3147 0.2226 1 0.3109 1 0.134 1 0.2241 0.9688 0.1084 0.0312 0.0039h1 1 1 1 1 1zm-68.49-5.004-0.5133 0.2319-1 0.2681-1 0.0426h-1l-1-0.0761-1-0.2346-0.3775-0.2319-0.6225-0.3325-1-0.4356-0.2637-0.2319-0.7363-0.5749-0.4251-0.4251-0.5749-0.7363-0.2319-0.2637-0.4356-1-0.3325-0.6225-0.2319-0.3775-0.2346-1-0.0335-1v-1l0.0335-1 0.2346-1 0.2319-0.3775 0.3325-0.6225 0.335-1 0.3325-0.3713 0.5749-0.6287 0.4251-0.4251 0.6287-0.5749 0.3713-0.3325 1-0.4449 0.3147-0.2226 0.6853-0.3841 1-0.1585 1-0.1249h1l1 0.1249 1 0.1143 0.9948 0.4283 0.0052 0.0039 1 0.5257 0.5457 0.4704 0.4543 0.4162 0.5838 0.5838 0.4162 0.4543 0.4704 0.5457 0.5257 1 0.0039 0.0052 0.4283 0.9948 0.1143 1 0.1249 1v1l-0.1249 1-0.1143 1-0.4283 0.7235-0.2226 0.2765-0.3933 1-0.3841 0.4251-0.4909 0.5749-0.5091 0.5091-0.6287 0.4909-0.3713 0.3325-1 0.4449-0.4867 0.2226z" fill="#44C8E8" fill-rule="evenodd"/></svg></div>';
        h +=
          '<div class="cli-cover-sub cli-report-date">Report date: ' +
          fmtFull(TODAY) +
          "</div>";
        h += "</div>";
        h += clientReportLogoSvg();
        h += "</div>";
        return h;
      }

      // ============================================================
      // 15. CLIENT MEASUREMENT & PAGINATION
      // ============================================================
      function measureClientBlocks(blocks) {
        var measurer = document.getElementById("cliPageMeasurer");

        if (!measurer) {
          measurer = document.createElement("div");
          measurer.id = "cliPageMeasurer";
          measurer.className = "cli-export-root";
          measurer.style.position = "absolute";
          measurer.style.visibility = "hidden";
          measurer.style.pointerEvents = "none";
          measurer.style.top = "-10000px";
          measurer.style.left = "-10000px";
          measurer.style.width = CLI_PAGE_WIDTH + "px";
          measurer.style.minHeight = "0";
          measurer.style.height = "auto";
          document.body.appendChild(measurer);
        }

        return blocks.map(function (block) {
          var isLandscapeBlock =
            block.type === "breakdown-title" ||
            block.type === "breakdown-package" ||
            block.type === "breakdown-measured-html";

          measurer.style.width =
            (isLandscapeBlock
              ? CLI_LANDSCAPE_PAGE_WIDTH
              : CLI_PORTRAIT_PAGE_WIDTH) + "px";

          var blockHeight = 0;

          if (block.type === "row") {
            blockHeight = CLI_GANTT_ROW_HEIGHT;
          } else if (block.type === "axis") {
            blockHeight = CLI_GANTT_HEADER_HEIGHT;
          } else {
            measurer.innerHTML =
              '<div style="display:flow-root">' + block.html + "</div>";

            var measuredWrapper = measurer.firstElementChild;

            blockHeight = measuredWrapper
              ? Math.ceil(measuredWrapper.getBoundingClientRect().height)
              : 0;
          }

          return Object.assign({}, block, {
            height: Math.max(0, blockHeight),
          });
        });
      }

      function measureClientHtml(html) {
        var measured = measureClientBlocks([
          {
            type: "measured-html",
            html: html || "",
          },
        ]);

        return measured.length ? measured[0].height : 0;
      }

      function paginateClientBlocks(blocks) {
        var pages = [];
        var breakdownPageLimit =
          CLI_LANDSCAPE_PAGE_CONTENT_HEIGHT - CLI_RUNNING_HEADER_HEIGHT - 6;

        var breakdownBlocks = blocks.filter(function (block) {
          return (
            block.type === "breakdown-title" ||
            block.type === "breakdown-package"
          );
        });

        var programmeBlocks = blocks.filter(function (block) {
          return (
            block.type !== "breakdown-title" &&
            block.type !== "breakdown-package"
          );
        });

        var leadingBlocks = programmeBlocks.filter(function (block) {
          return block.type !== "row";
        });

        var rowBlocks = programmeBlocks.filter(function (block) {
          return block.type === "row";
        });

        if (rowBlocks.length) {
          var firstPageRows = rowBlocks.slice(0, CLI_FIRST_PAGE_MAX_ROWS);

          pages.push(leadingBlocks.concat(firstPageRows));

          var rowIndex = CLI_FIRST_PAGE_MAX_ROWS;

          while (rowIndex < rowBlocks.length) {
            pages.push(
              rowBlocks.slice(
                rowIndex,
                rowIndex + CLI_CONTINUATION_PAGE_MAX_ROWS,
              ),
            );

            rowIndex += CLI_CONTINUATION_PAGE_MAX_ROWS;
          }
        } else {
          pages.push(leadingBlocks);
        }

        if (!breakdownBlocks.length) {
          return pages;
        }

        var breakdownTitle = breakdownBlocks[0];

        var packageBlocks = breakdownBlocks.filter(function (block) {
          return block.type === "breakdown-package";
        });

        if (!packageBlocks.length) {
          return pages;
        }

        var currentBreakdownPage = [breakdownTitle];

        var usedHeight =
          breakdownTitle.height ||
          measureClientLandscapeHtml(breakdownTitle.html);

        packageBlocks.forEach(function (block) {
          var blockHeight =
            block.height || measureClientLandscapeHtml(block.html);

          var pageAlreadyHasPackage = currentBreakdownPage.some(
            function (pageBlock) {
              return pageBlock.type === "breakdown-package";
            },
          );

          if (
            pageAlreadyHasPackage &&
            usedHeight + blockHeight > breakdownPageLimit
          ) {
            pages.push(currentBreakdownPage);

            currentBreakdownPage = [block];

            usedHeight = blockHeight;
          } else {
            currentBreakdownPage.push(block);

            usedHeight += blockHeight;
          }
        });

        if (currentBreakdownPage.length) {
          pages.push(currentBreakdownPage);
        }

        return pages;
      }

      function clientReportRunningHeaderHtml(sectionName) {
        return (
          '<div class="cli-running-header">' +
          '<span class="cli-running-header-wordmark"></span>' +
          '<span class="cli-running-header-section">' +
          esc(sectionName) +
          "</span>" +
          '<span class="cli-running-header-date">Report date: ' +
          fmtFull(TODAY) +
          "</span>" +
          "</div>"
        );
      }

      function hydrateClientRunningHeaderWordmarks() {
        var sourceSvg = document.querySelector(
          "#clientReportPreview .cli-cover-copy > .cli-cover-sub:not(.cli-report-date) svg",
        );

        if (!sourceSvg) return;

        document
          .querySelectorAll("#clientReportPreview .cli-running-header-wordmark")
          .forEach(function (wordmark) {
            wordmark.innerHTML = "";
            wordmark.appendChild(sourceSvg.cloneNode(true));
          });
      }

      function renderClientPagesHtml(pages) {
        return pages
          .map(function (pageBlocks, pageIndex) {
            var titleHtml = "";
            var axisHtml = "";
            var dividersHtml = "";
            var rowsHtml = "";
            var afterChartHtml = "";
            var rowCount = 0;
            var i = 0;

            var continuesRows =
              pageIndex > 0 &&
              pageBlocks.length &&
              pageBlocks[0].type === "row";

            if (continuesRows) {
              titleHtml =
                '<div class="cli-section-title">Active Package Program(continued)</div>' +
                clientGanttLegendHtml();
              axisHtml = pageBlocks[0].axisHtml || "";
              dividersHtml = pageBlocks[0].dividersHtml || "";
            }

            while (i < pageBlocks.length) {
              var block = pageBlocks[i];

              if (block.type === "axis") {
                axisHtml = block.html;
                dividersHtml = block.dividersHtml || dividersHtml;
                i++;
              } else if (block.type === "row") {
                while (i < pageBlocks.length && pageBlocks[i].type === "row") {
                  rowsHtml += pageBlocks[i].html;
                  rowCount++;
                  i++;
                }
              } else if (
                block.type === "breakdown-title" ||
                block.type === "breakdown-package"
              ) {
                afterChartHtml += block.html;
                i++;
              } else {
                titleHtml += block.html;
                i++;
              }
            }

            var chartHtml = "";

            if (axisHtml || rowsHtml) {
              var hLinesHtml = ganttHorizontalLinesHtml(
                rowCount,
                CLI_GANTT_HEADER_HEIGHT,
                CLI_GANTT_ROW_HEIGHT,
              );

              chartHtml =
                '<div class="cli-gantt-wrap">' +
                '<div class="cli-gantt-scale">' +
                axisHtml +
                "</div>" +
                '<div class="cli-gantt">' +
                rowsHtml +
                "</div>" +
                '<div class="cli-gantt-grid-overlay">' +
                dividersHtml +
                hLinesHtml +
                "</div>" +
                "</div>";
            }

            var containsProgramme = Boolean(axisHtml || rowsHtml);

            var orientationClass = containsProgramme
              ? "cli-page-portrait"
              : "cli-page-landscape";

            var runningHeaderHtml = "";

            if (pageIndex > 0) {
              runningHeaderHtml = clientReportRunningHeaderHtml(
                containsProgramme
                  ? "Active Package Program"
                  : "Package Breakdown",
              );
            }

            return (
              '<div class="cli-export-root cli-preview-page ' +
              orientationClass +
              '">' +
              runningHeaderHtml +
              titleHtml +
              chartHtml +
              afterChartHtml +
              "</div>"
            );
          })
          .join("");
      }

      function buildClientReportBlocks(data, assessed, title) {
        var blocks = [
          { type: "header", html: clientReportHeaderHtml(data, title) },
        ];

        blocks = blocks.concat(buildClientGanttBlocks(assessed || []));

        blocks = blocks.concat(
          buildClientPackageBreakdownBlocks(assessed || []),
        );

        return blocks;
      }
      // ============================================================
      // 16. CLIENT PREVIEW & EDITING STATE
      // ============================================================
      function renderClientReportPreview() {
        var container = document.getElementById("clientReportPreview");
        var downloadButton = document.getElementById("downloadClientPdfBtn");

        if (!container) return;

        if (!window.__lastReportData) {
          container.innerHTML =
            '<div class="cli-export-root cli-preview-page"><div class="cli-empty" style="padding:40px;text-align:center">Upload a tracker to see the client report preview.</div></div>';

          if (downloadButton) {
            downloadButton.disabled = true;
          }

          return;
        }

        var blocks = buildClientReportBlocks(
          window.__lastReportData,
          window.__lastAssessed,
          window.__lastReportTitle,
        );

        var measuredBlocks = measureClientBlocks(blocks);
        var pages = paginateClientBlocks(measuredBlocks);

        container.innerHTML = renderClientPagesHtml(pages);

        hydrateClientRunningHeaderWordmarks();
        observeClientBreakdownTextareaSizes();

        if (downloadButton) {
          downloadButton.disabled = false;
        }
      }

      function observeClientBreakdownTextareaSizes() {
        if (breakdownTextareaResizeObserver) {
          breakdownTextareaResizeObserver.disconnect();

          breakdownTextareaResizeObserver = null;
        }

        if (typeof ResizeObserver !== "function") {
          return;
        }

        breakdownTextareaResizeObserver = new ResizeObserver(function (
          entries,
        ) {
          var heightChanged = false;

          entries.forEach(function (entry) {
            var textarea = entry.target;

            if (!textarea || !textarea.isConnected) {
              return;
            }

            var currentHeight = Math.round(
              textarea.getBoundingClientRect().height,
            );

            var previousHeight = Number(
              textarea.getAttribute("data-observed-height"),
            );

            if (!previousHeight) {
              textarea.setAttribute(
                "data-observed-height",
                String(currentHeight),
              );

              return;
            }

            if (Math.abs(currentHeight - previousHeight) < 2) {
              return;
            }

            textarea.setAttribute(
              "data-observed-height",
              String(currentHeight),
            );

            saveClientBreakdownFieldHeight(
              textarea.getAttribute("data-pkg"),
              textarea.getAttribute("data-breakdown-field"),
              currentHeight,
            );

            heightChanged = true;
          });

          if (!heightChanged) {
            return;
          }

          clearTimeout(breakdownResizeRenderTimer);

          breakdownResizeRenderTimer = setTimeout(function () {
            var previousScrollY = window.scrollY;

            renderClientReportPreview();

            requestAnimationFrame(function () {
              window.scrollTo(0, previousScrollY);
            });
          }, 80);
        });

        document
          .querySelectorAll("#clientReportPreview [data-breakdown-field]")
          .forEach(function (textarea) {
            textarea.setAttribute(
              "data-observed-height",
              String(Math.round(textarea.getBoundingClientRect().height)),
            );

            breakdownTextareaResizeObserver.observe(textarea);
          });
      }
      function measureClientLandscapeHtml(html) {
        var measured = measureClientBlocks([
          {
            type: "breakdown-measured-html",
            html: html || "",
          },
        ]);

        return measured.length ? measured[0].height : 0;
      }

      function autofitClientBreakdownFieldsForPdf() {
        document
          .querySelectorAll("#clientReportPreview [data-breakdown-field]")
          .forEach(function (textarea) {
            var field = textarea.closest(".cli-breakdown-field");

            if (!field || window.getComputedStyle(field).display === "none") {
              return;
            }

            textarea.style.height = "auto";

            var fittedHeight = Math.max(
              30,
              Math.ceil(textarea.scrollHeight + 2),
            );

            saveClientBreakdownFieldHeight(
              textarea.getAttribute("data-pkg"),
              textarea.getAttribute("data-breakdown-field"),
              fittedHeight,
            );
          });
      }

      // ============================================================
      // 17. PDF EXPORT
      // ============================================================
      // PERF: html2canvas + jsPDF are only needed for PDF export, so they are
      // fetched on the first Download PDF click instead of at startup.
      var PDF_LIBS = [
        {
          src: "https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js",
          ready: function () {
            return typeof window.html2canvas === "function";
          },
        },
        {
          src: "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js",
          ready: function () {
            return !!(window.jspdf && typeof window.jspdf.jsPDF === "function");
          },
        },
      ];
      var pdfLibsPromise = null;

      function loadScriptOnce(src) {
        return new Promise(function (resolve) {
          var existing = document.querySelector('script[src="' + src + '"]');
          if (existing && existing.getAttribute("data-loaded") === "1") {
            return resolve();
          }
          var s = existing || document.createElement("script");
          s.addEventListener("load", function () {
            s.setAttribute("data-loaded", "1");
            resolve();
          });
          // On failure resolve anyway: the checks below show the same
          // "did not load" message as before.
          s.addEventListener("error", function () {
            resolve();
          });
          if (!existing) {
            s.src = src;
            s.async = true;
            document.head.appendChild(s);
          }
        });
      }

      function ensurePdfLibs() {
        if (
          PDF_LIBS.every(function (lib) {
            return lib.ready();
          })
        ) {
          return Promise.resolve();
        }
        if (!pdfLibsPromise) {
          pdfLibsPromise = Promise.all(
            PDF_LIBS.map(function (lib) {
              return lib.ready() ? null : loadScriptOnce(lib.src);
            }),
          ).then(function () {
            // Allow a retry on the next click if a library failed to load.
            if (
              !PDF_LIBS.every(function (lib) {
                return lib.ready();
              })
            ) {
              pdfLibsPromise = null;
            }
          });
        }
        return pdfLibsPromise;
      }

      async function exportRenderedReportPdf(config) {
        var button = config.button;
        var pages = config.pages;

        if (!pages.length) {
          alert(config.noPagesMessage);
          return;
        }

        var labelBeforeLoad = button ? button.textContent : "";
        if (button) {
          button.disabled = true;
          button.textContent = "Preparing PDF...";
        }
        try {
          await ensurePdfLibs();
        } finally {
          if (button) {
            button.disabled = false;
            button.textContent = labelBeforeLoad;
          }
        }

        if (typeof window.html2canvas !== "function") {
          alert(
            "html2canvas did not load. Check your internet connection and refresh the page.",
          );
          return;
        }

        if (!window.jspdf || typeof window.jspdf.jsPDF !== "function") {
          alert(
            "jsPDF did not load. Check your internet connection and refresh the page.",
          );
          return;
        }

        var originalButtonText = button ? button.textContent : "Download PDF";

        if (button) {
          button.disabled = true;
          button.textContent = "Preparing PDF...";
        }

        try {
          if (document.fonts && document.fonts.ready) {
            await document.fonts.ready;
          }

          var jsPDF = window.jspdf.jsPDF;

          var firstPageIsLandscape =
            pages[0].classList.contains("cli-page-landscape");

          var pdf = new jsPDF({
            orientation: firstPageIsLandscape ? "landscape" : "portrait",
            unit: "mm",
            format: "a4",
            compress: true,
          });

          for (var pageIndex = 0; pageIndex < pages.length; pageIndex++) {
            var page = pages[pageIndex];

            var isLandscape = page.classList.contains("cli-page-landscape");
            var orientation = isLandscape ? "landscape" : "portrait";

            var canvasWidth = isLandscape
              ? CLI_LANDSCAPE_PAGE_WIDTH
              : CLI_PORTRAIT_PAGE_WIDTH;

            var canvasHeight = isLandscape
              ? CLI_LANDSCAPE_PAGE_HEIGHT
              : CLI_PORTRAIT_PAGE_HEIGHT;

            var pdfWidth = isLandscape ? 297 : 210;
            var pdfHeight = isLandscape ? 210 : 297;

            page.classList.add("pdf-capture");

            try {
              var canvas = await window.html2canvas(page, {
                scale: 2,
                useCORS: true,
                backgroundColor: "#ffffff",
                logging: false,
                width: canvasWidth,
                height: canvasHeight,
                windowWidth: canvasWidth,
                windowHeight: canvasHeight,
              });

              if (pageIndex > 0) {
                pdf.addPage("a4", orientation);
              }

              var pageImage = canvas.toDataURL("image/jpeg", 0.96);

              pdf.addImage(
                pageImage,
                "JPEG",
                0,
                0,
                pdfWidth,
                pdfHeight,
                undefined,
                "FAST",
              );
            } finally {
              page.classList.remove("pdf-capture");
            }
          }

          var reportTitle = String(
            window.__lastReportTitle || config.defaultTitle,
          )
            .trim()
            .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
            .replace(/\s+/g, " ");

          pdf.save(reportTitle + config.filenameSuffix);
        } catch (error) {
          console.error(config.consoleErrorPrefix, error);
          alert(config.errorMessage);
        } finally {
          if (button) {
            button.disabled = false;
            button.textContent = originalButtonText;
          }
        }
      }

      async function downloadClientReportPdf() {
        var button = document.getElementById("downloadClientPdfBtn");

        if (!window.__lastReportData) {
          alert("Upload a tracker before downloading the client report.");
          return;
        }

        autofitClientBreakdownFieldsForPdf();
        renderClientReportPreview();

        await new Promise(function (resolve) {
          requestAnimationFrame(function () {
            requestAnimationFrame(resolve);
          });
        });

        var pages = Array.from(
          document.querySelectorAll("#clientReportPreview .cli-preview-page"),
        );

        return exportRenderedReportPdf({
          button: button,
          pages: pages,
          noPagesMessage: "No client report pages were found.",
          defaultTitle: "Client Report",
          filenameSuffix: " - Client Report.pdf",
          consoleErrorPrefix: "Client report PDF export failed:",
          errorMessage:
            "The PDF could not be generated. Check the browser console for details.",
        });
      }

      async function downloadCommentsPdf() {
        var button = document.getElementById("downloadCommentsPdfBtn");

        if (!window.__lastReportData) {
          alert("Upload a tracker before downloading the comments report.");
          return;
        }

        ensureCommentsReportRendered();

        var pages = Array.from(
          document.querySelectorAll("#overdueCommentsBody .cli-preview-page"),
        );

        return exportRenderedReportPdf({
          button: button,
          pages: pages,
          noPagesMessage: "No comments report pages were found.",
          defaultTitle: "Comments",
          filenameSuffix: " - Comments.pdf",
          consoleErrorPrefix: "Comments PDF export failed:",
          errorMessage:
            "The Comments PDF could not be generated. Check the browser console for details.",
        });
      }

      // ============================================================
      // 18. REPORT TABS / UI & ANIMATION BEHAVIOUR
      // ============================================================
      function positionReportTabIndicator(skipTransition) {
        var container = document.querySelector(".report-tabs");
        var indicator = document.getElementById("reportTabIndicator");
        var activeTab = container
          ? container.querySelector(".report-tab.active")
          : null;

        if (!container || !indicator || !activeTab) return;

        var containerRect = container.getBoundingClientRect();
        var tabRect = activeTab.getBoundingClientRect();

        if (skipTransition) {
          indicator.style.transition = "none";
        }

        indicator.style.width = tabRect.width + "px";
        indicator.style.transform =
          "translateX(" + (tabRect.left - containerRect.left) + "px)";

        if (skipTransition) {
          indicator.offsetHeight;
          indicator.style.transition = "";
        }
      }

      var REPORT_TABS = {
        project: { tab: "projectReportTab", panel: "projectReportPanel" },
        client: { tab: "clientReportTab", panel: "clientReportPanel" },
        overdue: {
          tab: "overdueCommentsTab",
          panel: "overdueCommentsPanel",
        },
      };

      function switchReportTab(tabName, skipIndicatorTransition) {
        var packageSearch = document.getElementById("packageSearch");
        if (packageSearch) packageSearch.hidden = tabName !== "project";
        Object.keys(REPORT_TABS).forEach(function (name) {
          var cfg = REPORT_TABS[name];
          var tabEl = document.getElementById(cfg.tab);
          var panelEl = document.getElementById(cfg.panel);

          if (!tabEl || !panelEl) return;

          var active = name === tabName;
          tabEl.classList.toggle("active", active);
          tabEl.setAttribute("aria-selected", String(active));
          panelEl.classList.toggle("active", active);
        });

        ensureLazyTabRendered(tabName);
        positionReportTabIndicator(skipIndicatorTransition);
      }

      function updateOverdueCommentsBadge(count) {
        var badge = document.getElementById("overdueCommentsBadge");
        if (!badge) return;

        badge.textContent = String(count);
        badge.classList.toggle("report-tab-badge--zero", count === 0);
      }

      function dropdownGlideEase(t) {
        return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      }

      function ensureDropdownCentreSpace() {
        var spacer = document.getElementById("dropdown-centre-spacer");

        if (!spacer) {
          spacer = document.createElement("div");
          spacer.id = "dropdown-centre-spacer";
          spacer.setAttribute("aria-hidden", "true");
          spacer.style.width = "100%";
          spacer.style.pointerEvents = "none";
          document.body.appendChild(spacer);
        }

        if (document.getElementById("upSec").style.display !== "none") {
          spacer.style.height = "0px";
          return;
        }

        spacer.style.height = Math.round(window.innerHeight / 2) + "px";
      }

      function centreTriggerDuringGlide(trigger, duration) {
        if (!trigger) return;

        var token = ++activeDropdownScrollToken;
        var startScrollY = window.scrollY;
        var startTime = performance.now();

        function animateScroll(currentTime) {
          if (
            token !== activeDropdownScrollToken ||
            !document.body.contains(trigger)
          ) {
            return;
          }

          var progress = Math.min((currentTime - startTime) / duration, 1);

          var easedProgress = dropdownGlideEase(progress);
          var triggerRect = trigger.getBoundingClientRect();

          var triggerDocumentCentre =
            window.scrollY + triggerRect.top + triggerRect.height / 2;

          var targetScrollY = triggerDocumentCentre - window.innerHeight / 2;

          var maximumScrollY = Math.max(
            0,
            document.documentElement.scrollHeight - window.innerHeight,
          );

          targetScrollY = Math.max(0, Math.min(targetScrollY, maximumScrollY));

          window.scrollTo(
            0,
            startScrollY + (targetScrollY - startScrollY) * easedProgress,
          );

          if (progress < 1) {
            requestAnimationFrame(animateScroll);
          }
        }

        requestAnimationFrame(animateScroll);
      }

      function glidePanel(panel, shouldOpen, trigger) {
        if (!panel) return;

        var duration = DROPDOWN_GLIDE_MS;
        var isPkgCard = panel.classList.contains("pkg-expand");
        var easing = "cubic-bezier(0.16, 1, 0.3, 1)";

        panel._glideToken = (panel._glideToken || 0) + 1;
        var token = panel._glideToken;
        var currentHeight = panel.getBoundingClientRect().height;

        panel.style.transition = "none";
        panel.style.display = "block";
        panel.style.overflow = "hidden";
        panel.style.height = currentHeight + "px";
        panel.style.opacity = currentHeight > 0 ? "1" : "0";

        var pkgItems = isPkgCard
          ? panel.querySelectorAll(".del-grid > div")
          : null;

        if (isPkgCard) {
          panel.style.transformOrigin = "top center";
          panel.style.transform =
            currentHeight > 0
              ? "translateY(0) scale(1)"
              : "translateY(-6px) scale(0.985)";

          pkgItems.forEach(function (el) {
            el.getAnimations().forEach(function (anim) {
              anim.cancel();
            });
          });

          if (shouldOpen) {
            pkgItems.forEach(function (el) {
              el.style.opacity = "0";
              el.style.transform = "translateY(6px)";
            });
          } else {
            pkgItems.forEach(function (el) {
              el.style.removeProperty("opacity");
              el.style.removeProperty("transform");
            });
          }
        }

        if (shouldOpen) {
          panel.classList.add("open");
        } else {
          panel.classList.remove("open");
        }

        var targetHeight = shouldOpen ? panel.scrollHeight : 0;

        void panel.offsetHeight;

        panel.style.transition =
          "height " +
          duration +
          "ms " +
          easing +
          ", opacity " +
          duration +
          "ms " +
          easing +
          (isPkgCard ? ", transform " + duration + "ms " + easing : "");

        if (shouldOpen && trigger) {
          centreTriggerDuringGlide(trigger, duration);
        }

        requestAnimationFrame(function () {
          if (panel._glideToken !== token) return;

          panel.style.height = targetHeight + "px";
          panel.style.opacity = shouldOpen ? "1" : "0";

          if (isPkgCard) {
            panel.style.transform = shouldOpen
              ? "translateY(0) scale(1)"
              : "translateY(-6px) scale(0.985)";
          }

          if (isPkgCard && shouldOpen) {
            requestAnimationFrame(function () {
              if (panel._glideToken !== token) return;
              animatePkgCardEntry(pkgItems);
            });
          }
        });

        window.setTimeout(function () {
          if (panel._glideToken !== token) return;

          panel.style.removeProperty("display");
          panel.style.removeProperty("height");
          panel.style.removeProperty("opacity");
          panel.style.removeProperty("overflow");
          panel.style.removeProperty("transition");
          panel.style.removeProperty("transform");
          panel.style.removeProperty("transform-origin");
        }, duration + 30);
      }

      function animatePkgCardEntry(items) {
        if (!items || !items.length) return;

        items.forEach(function (item, i) {
          item.getAnimations().forEach(function (anim) {
            anim.cancel();
          });
          item.style.removeProperty("opacity");
          item.style.removeProperty("transform");

          var anim = item.animate(
            [
              { opacity: 0, transform: "translateY(6px)" },
              { opacity: 1, transform: "translateY(0)" },
            ],
            {
              duration: 380,
              delay: Math.min(i, 6) * 45,
              easing: "cubic-bezier(0.16, 1, 0.3, 1)",
              fill: "both",
            },
          );

          anim.onfinish = function () {
            item.style.removeProperty("opacity");
            item.style.removeProperty("transform");
          };
        });
      }

      function getHoverTip() {
        if (!hoverTipEl) {
          hoverTipEl = document.createElement("div");
          hoverTipEl.className = "hover-tip";
          document.body.appendChild(hoverTipEl);
        }
        return hoverTipEl;
      }
      function moveHoverTip(e) {
        if (!hoverTipEl) return;
        var x = e.clientX + 14,
          y = e.clientY + 14;
        hoverTipEl.style.left = x + "px";
        hoverTipEl.style.top = y + "px";
        var r = hoverTipEl.getBoundingClientRect();
        if (r.right > window.innerWidth - 10)
          hoverTipEl.style.left = e.clientX - r.width - 14 + "px";
        if (r.bottom > window.innerHeight - 10)
          hoverTipEl.style.top = e.clientY - r.height - 14 + "px";
      }

      function getTimelineHoverIndicator() {
        if (!timelineHoverEl) {
          timelineHoverEl = document.createElement("div");
          timelineHoverEl.className = "tl-hover-indicator";
          timelineHoverEl.innerHTML =
            '<div class="tl-hover-line"></div>' +
            '<div class="tl-hover-label"></div>';
        }
        return timelineHoverEl;
      }

      function parseDateKey(key) {
        if (!key) return null;
        var parts = key.split("-");
        if (parts.length !== 3) return null;
        var y = Number(parts[0]),
          m = Number(parts[1]),
          d = Number(parts[2]);
        if (!y || !m || !d) return null;
        return new Date(y, m - 1, d);
      }

      function updateTimelineHover(bar, e) {
        var start = parseDateKey(bar.getAttribute("data-tl-start"));
        var span = Number(bar.getAttribute("data-tl-span") || 0);
        if (!start || !span) return;

        var rect = bar.getBoundingClientRect();
        if (!rect.width) return;

        var pct = clamp(((e.clientX - rect.left) / rect.width) * 100, 0, 100);
        var offset = Math.round((pct / 100) * span);
        var hoveredDate = addWdays(start, offset);
        if (!hoveredDate) return;

        var indicator = getTimelineHoverIndicator();
        if (indicator.parentElement !== bar) bar.appendChild(indicator);

        indicator.style.left = pct + "%";

        var label = indicator.querySelector(".tl-hover-label");
        label.textContent = fmt(hoveredDate);
        label.classList.toggle("tl-hover-label--start", pct < 6);
        label.classList.toggle("tl-hover-label--end", pct > 94);

        indicator.classList.add("show");
      }

      function hideTimelineHover() {
        if (timelineHoverEl) timelineHoverEl.classList.remove("show");
      }

      function spaceOutTimelineMarkers(pkgRow) {
        var axes = pkgRow.querySelectorAll(".tl-axis");

        Array.prototype.forEach.call(axes, function (axis) {
          var marks = axis.querySelectorAll(".tl-mark");
          if (!marks.length) return;

          Array.prototype.forEach.call(marks, function (mark) {
            mark.style.setProperty("--xshift", "0px");
          });

          var axisRect = axis.getBoundingClientRect();
          if (!axisRect.width) return;

          var gap = 4;
          var tailHeight = 5;
          var tailBaseHalfWidth = 4;
          var tailOverlap = 1;
          var isProgramme = axis.classList.contains("programme");

          var items = Array.prototype.map.call(marks, function (mark) {
            var rect = mark.getBoundingClientRect();
            return {
              mark: mark,
              pct: Number(mark.getAttribute("data-tl-pct")) || 0,
              left: rect.left - axisRect.left,
              width: rect.width,
              pairKey: mark.getAttribute("data-tl-pair-key"),
            };
          });

          items.sort(function (a, b) {
            return a.left - b.left;
          });

          var prevRight = null;
          var prevPairKey = null;

          items.forEach(function (item) {
            var shift = 0;

            var requiredGap =
              item.pairKey && item.pairKey === prevPairKey ? 0 : gap;

            if (prevRight !== null && item.left < prevRight + requiredGap) {
              shift = prevRight + requiredGap - item.left;
              item.mark.style.setProperty("--xshift", shift + "px");
            }

            prevRight = item.left + shift + item.width;
            prevPairKey = item.pairKey;

            var tail = item.mark.previousElementSibling;
            if (!tail || !tail.classList.contains("tl-mark-tail")) return;

            var tipX = (item.pct / 100) * axisRect.width;

            var align = item.mark.classList.contains("start")
              ? "start"
              : item.mark.classList.contains("end")
                ? "end"
                : "center";

            var baseX =
              align === "start"
                ? item.left + shift
                : align === "end"
                  ? item.left + shift + item.width
                  : item.left + shift + item.width / 2;

            var tailWidth = tailBaseHalfWidth * 2;

            var baseLeftXAbs, baseRightXAbs;

            if (align === "start") {
              baseLeftXAbs = baseX;
              baseRightXAbs = baseX + tailWidth;
            } else if (align === "end") {
              baseLeftXAbs = baseX - tailWidth;
              baseRightXAbs = baseX;
            } else {
              baseLeftXAbs = baseX - tailBaseHalfWidth;
              baseRightXAbs = baseX + tailBaseHalfWidth;
            }

            var minX = Math.min(tipX, baseLeftXAbs);
            var maxX = Math.max(tipX, baseRightXAbs);
            var w = Math.max(1, maxX - minX);

            var localTipX = tipX - minX;
            var baseLeftX = baseLeftXAbs - minX;
            var baseRightX = baseRightXAbs - minX;

            var totalHeight = tailHeight + tailOverlap;

            var baseY = isProgramme ? 0 : totalHeight;
            var tipY = isProgramme ? totalHeight : 0;
            var midY = totalHeight * 0.5;

            var dBody;

            if (align === "start") {
              dBody =
                "M" +
                baseLeftX +
                " " +
                baseY +
                " L" +
                baseLeftX +
                " " +
                tipY +
                " L" +
                localTipX +
                " " +
                tipY +
                " Q" +
                (baseRightX + (localTipX - baseRightX) * 0.4) +
                " " +
                midY +
                " " +
                baseRightX +
                " " +
                baseY;
            } else if (align === "end") {
              dBody =
                "M" +
                baseRightX +
                " " +
                baseY +
                " L" +
                baseRightX +
                " " +
                tipY +
                " L" +
                localTipX +
                " " +
                tipY +
                " Q" +
                (baseLeftX + (localTipX - baseLeftX) * 0.4) +
                " " +
                midY +
                " " +
                baseLeftX +
                " " +
                baseY;
            } else {
              dBody =
                "M" +
                baseLeftX +
                " " +
                baseY +
                " Q" +
                (baseLeftX + (localTipX - baseLeftX) * 0.4) +
                " " +
                midY +
                " " +
                localTipX +
                " " +
                tipY +
                " Q" +
                (baseRightX + (localTipX - baseRightX) * 0.4) +
                " " +
                midY +
                " " +
                baseRightX +
                " " +
                baseY;
            }

            tail.setAttribute("width", w);
            tail.setAttribute("height", totalHeight);
            tail.setAttribute("viewBox", "0 0 " + w + " " + totalHeight);
            tail.style.left = minX + "px";
            tail.innerHTML =
              '<path class="tl-mark-tail-fill" d="' +
              dBody +
              ' Z"></path>' +
              '<path class="tl-mark-tail-stroke" d="' +
              dBody +
              '"></path>';
          });
        });
      }

      function getDetailsContent(details) {
        var children = details.children;

        for (var i = 0; i < children.length; i++) {
          if (
            children[i].classList.contains("subitems-list") ||
            children[i].classList.contains("revision-details") ||
            children[i].classList.contains("revision-history-list") ||
            children[i].classList.contains("revision-history-details")
          ) {
            return children[i];
          }
        }

        return null;
      }

      function glideDetails(details, shouldOpen, trigger) {
        if (!details) return;

        var content = getDetailsContent(details);

        if (!content) {
          details.open = shouldOpen;
          return;
        }

        var duration = DROPDOWN_GLIDE_MS;

        if (details._glideTimer) {
          clearTimeout(details._glideTimer);
        }

        if (shouldOpen) {
          details.open = true;

          content.style.transition = "none";
          content.style.height = "0px";
          content.style.opacity = "0";
          content.style.overflow = "hidden";

          void content.offsetHeight;

          var targetHeight = content.scrollHeight;

          content.style.transition =
            "height " +
            duration +
            "ms cubic-bezier(0.4, 0, 0.2, 1), " +
            "opacity " +
            duration +
            "ms cubic-bezier(0.4, 0, 0.2, 1)";

          if (trigger) {
            centreTriggerDuringGlide(trigger, duration);
          }

          requestAnimationFrame(function () {
            content.style.height = targetHeight + "px";
            content.style.opacity = "1";
          });

          details._glideTimer = setTimeout(function () {
            content.style.removeProperty("height");
            content.style.removeProperty("opacity");
            content.style.removeProperty("overflow");
            content.style.removeProperty("transition");
          }, duration + 30);

          return;
        }

        if (!details.open) return;

        content.style.transition = "none";
        content.style.height = content.scrollHeight + "px";
        content.style.opacity = "1";
        content.style.overflow = "hidden";

        void content.offsetHeight;

        content.style.transition =
          "height " +
          duration +
          "ms cubic-bezier(0.4, 0, 0.2, 1), " +
          "opacity " +
          duration +
          "ms cubic-bezier(0.4, 0, 0.2, 1)";

        requestAnimationFrame(function () {
          content.style.height = "0px";
          content.style.opacity = "0";
        });

        details._glideTimer = setTimeout(function () {
          details.open = false;

          content.style.removeProperty("height");
          content.style.removeProperty("opacity");
          content.style.removeProperty("overflow");
          content.style.removeProperty("transition");
        }, duration + 30);
      }

      // ============================================================
      // 19. FILE IMPORT / BOOTSTRAP
      // ============================================================
      function handleFile(e) {
        var f = e.target.files[0];
        if (f) processFile(f);
        e.target.value = "";
      }

      function processFile(f) {
        var r = new FileReader();
        r.onload = function (e) {
          try {
            var wb = XLSX.read(e.target.result, {
              type: "array",
              cellDates: true,
            });
            var data = parseWB(wb);
            renderReport(data, f.name.replace(/\.[^.]+$/, ""));
          } catch (err) {
            alert("Error: " + err.message);
          }
        };
        r.readAsArrayBuffer(f);
      }

      // ============================================================
      // 20. EVENT REGISTRATION
      // ============================================================
      positionReportTabIndicator(true);

      window.addEventListener("resize", function () {
        positionReportTabIndicator(true);
      });

      var dz = document.getElementById("dz");

      dz.animate(
        [
          { opacity: 0, transform: "translateY(32px)" },
          { opacity: 1, transform: "translateY(0)" },
        ],
        {
          duration: 900,
          easing: "cubic-bezier(0.16, 1, 0.3, 1)",
          fill: "both",
        },
      );

      dz.addEventListener("dragover", function (e) {
        e.preventDefault();
        dz.classList.add("drag");
      });
      dz.addEventListener("dragleave", function () {
        dz.classList.remove("drag");
      });
      dz.addEventListener("drop", function (e) {
        e.preventDefault();
        dz.classList.remove("drag");
        var f = e.dataTransfer.files[0];
        if (f) processFile(f);
      });

      document.addEventListener("change", function (event) {
        var element = event.target;

        if (!element || !element.matches) return;

        if (element.matches("[data-comment-critical]")) {
          var commentKey = element.getAttribute("data-comment-critical");

          window.__criticalCommentState = window.__criticalCommentState || {};

          window.__criticalCommentState[commentKey] = element.checked;

          var commentRow = element.closest(".cli-breakdown-table-row");

          if (commentRow) {
            commentRow.classList.toggle("comment-critical", element.checked);
          }

          return;
        }

        if (element.matches("[data-breakdown-option]")) {
          var pkgName = element.getAttribute("data-pkg");

          var option = element.getAttribute("data-breakdown-option");

          if (!window.__breakdownFieldState[pkgName]) {
            window.__breakdownFieldState[pkgName] = {};
          }

          window.__breakdownFieldState[pkgName][option] = element.checked;

          renderClientReportPreview();
          return;
        }

        if (element.matches("[data-breakdown-field]")) {
          saveClientBreakdownFieldValue(
            element.getAttribute("data-pkg"),
            element.getAttribute("data-breakdown-field"),
            element.value,
          );

          renderClientReportPreview();
        }
      });

      document.addEventListener("input", function (event) {
        var element = event.target;

        if (
          !element ||
          !element.matches ||
          !element.matches("[data-breakdown-field]")
        ) {
          return;
        }

        saveClientBreakdownFieldValue(
          element.getAttribute("data-pkg"),
          element.getAttribute("data-breakdown-field"),
          element.value,
        );

        element.style.height = "auto";

        var fittedHeight = Math.max(30, Math.ceil(element.scrollHeight + 2));

        element.style.height = fittedHeight + "px";

        saveClientBreakdownFieldHeight(
          element.getAttribute("data-pkg"),
          element.getAttribute("data-breakdown-field"),
          fittedHeight,
        );
      });

      ensureDropdownCentreSpace();

      window.addEventListener("resize", ensureDropdownCentreSpace);

      document.addEventListener("click", function (e) {
        var el = e.target;

        function closeById(bodyPrefix, chevPrefix, id) {
          var b = document.getElementById(bodyPrefix + id);
          var c = document.getElementById(chevPrefix + id);

          if (b) glidePanel(b, false);
          if (c) c.classList.remove("open");
        }

        function closeSiblingSections(activeEl, activeId) {
          var wrapper = activeEl.parentElement;
          var levelParent = wrapper ? wrapper.parentElement : null;
          if (!levelParent) return;

          Array.prototype.slice
            .call(levelParent.children)
            .forEach(function (child) {
              if (!child.classList || !child.classList.contains("section"))
                return;

              var hdr = child.firstElementChild;
              if (!hdr || !hdr.getAttribute) return;

              var sid = hdr.getAttribute("data-id");
              if (sid && sid !== activeId) {
                closeById("sb_", "chv_", sid);
              }
            });
        }

        function closeSiblingPackages(activeEl, activeId) {
          var levelParent = activeEl.parentElement;
          if (!levelParent) return;

          Array.prototype.slice
            .call(levelParent.children)
            .forEach(function (child) {
              if (!child.classList || !child.classList.contains("pkg-row"))
                return;

              var sid = child.getAttribute("data-id");
              if (sid && sid !== activeId) {
                closeById("exp-", "pc-", sid);
              }
            });
        }

        while (el && el !== document.body) {
          var tog = el.getAttribute("data-tog");
          var id = el.getAttribute("data-id");

          if (tog && id) {
            if (tog === "sec") {
              var b = document.getElementById("sb_" + id);
              var c = document.getElementById("chv_" + id);

              if (b) {
                var o = b.classList.contains("open");

                if (!o) {
                  closeSiblingSections(el, id);
                }

                glidePanel(b, !o, el);
                if (c) c.classList.toggle("open", !o);

                if (!o) {
                  animateReportTimelineBars(b);
                }
              }
            } else if (tog === "pkg") {
              var b = document.getElementById("exp-" + id);
              var c = document.getElementById("pc-" + id);

              if (b) {
                var o = b.classList.contains("open");

                if (!o) {
                  ensurePackageDetailRendered(id);
                  closeSiblingPackages(el, id);
                }

                glidePanel(b, !o, el);
                if (c) c.classList.toggle("open", !o);
              }
            } else if (tog === "ua") {
              var b = document.getElementById("uab-" + id);
              var c = document.getElementById("uachv-" + id);

              if (b) {
                var o = b.classList.contains("open");

                glidePanel(b, !o, el);
                if (c) c.classList.toggle("open", !o);
              }
            }

            return;
          }

          el = el.parentElement;
        }
      });

      document.addEventListener("mouseover", function (e) {
        var el = e.target.closest ? e.target.closest("[data-tip]") : null;
        if (!el) return;
        hoverTipSrc = el;
        var tip = getHoverTip();
        tip.innerHTML = el.getAttribute("data-tip");
        tip.classList.add("show");
        moveHoverTip(e);
      });
      document.addEventListener("mousemove", function (e) {
        if (hoverTipSrc) moveHoverTip(e);
      });
      document.addEventListener("mouseout", function (e) {
        if (!hoverTipSrc) return;
        if (!hoverTipSrc.contains(e.relatedTarget)) {
          getHoverTip().classList.remove("show");
          hoverTipSrc = null;
        }
      });

      document.addEventListener("mousemove", function (e) {
        var bar = e.target.closest ? e.target.closest(".tl-bar-pair") : null;
        if (bar) {
          updateTimelineHover(bar, e);
        } else {
          hideTimelineHover();
        }
      });
      document.addEventListener("mouseleave", function () {
        hideTimelineHover();
      });

      document.addEventListener("mouseover", function (e) {
        var row = e.target.closest ? e.target.closest(".pkg-row") : null;
        if (!row || row === lastSpacedTimelineRow) return;
        lastSpacedTimelineRow = row;
        spaceOutTimelineMarkers(row);
      });
      document.addEventListener("mouseout", function (e) {
        if (!lastSpacedTimelineRow) return;
        if (!lastSpacedTimelineRow.contains(e.relatedTarget)) {
          lastSpacedTimelineRow = null;
        }
      });

      document.addEventListener("click", function (event) {
        var summary = event.target.closest
          ? event.target.closest("summary")
          : null;

        if (!summary) return;

        var dropdown = summary.parentElement;

        if (
          !dropdown ||
          !dropdown.matches(
            "details.revision-dropdown, details.revision-history, details.revision-history-item",
          )
        ) {
          return;
        }

        event.preventDefault();

        var shouldOpen = !dropdown.open;

        glideDetails(dropdown, shouldOpen, summary);
      });
    
