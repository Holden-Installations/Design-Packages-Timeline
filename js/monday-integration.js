// withoutScrollHelper: the SDK's scroll helper injects a full-screen
// body::before layer at max z-index. The report already uses body::before
// for its background, so the helper turned that background into an opaque
// sheet over the whole page (blank screen).
var monday = window.mondaySdk({ withoutScrollHelper: true });

// Error monitoring lives in js/monitoring.js (loaded first in index.html).
// If that file ever fails to load, these do-nothing stand-ins keep the report working.
var AM = window.AppMonitoring || {
  attach: function () {},
  reportApiFailure: function (e) {
    return e;
  },
  reportLoadFailure: function () {},
  report: function () {},
};
AM.attach(monday);

// =====================================================================
// monday.com ADAPTER
// Everything above this script is the original Project Reporting Tool,
// unchanged apart from the upload screen. Instead of parsing the .xlsm
// tracker, this script reads the monday boards, builds the same `data`
// object the tracker parser produced, and hands it to renderReport().
//
// Board-driven values that replace the tracker's own calculations:
//   - Package State  → report section (Mitigation / Approaching / Past / On track)
//   - Package State "Complete" → Closed packages
//   - Float(Days)    → float pill and sort order
//   - Critical Call-Off Date (only once Supplier Lead Time is set)
// =====================================================================
var API_VERSION = "2026-07";

// Request counter for the [Load timing] console summary.
var mApiStats = { calls: 0 };

function mondayApi(query, variables) {
  mApiStats.calls++;
  return monday
    .api(query, { apiVersion: API_VERSION, variables: variables })
    .then(function (res) {
      if (res && (res.error_code || res.error_message)) {
        throw new Error(
          (res.error_code ? res.error_code + ": " : "") +
            (res.error_message || ""),
        );
      }
      if (res && res.errors && res.errors.length) {
        throw new Error(
          res.errors
            .map(function (e) {
              return e.message;
            })
            .join("; "),
        );
      }
      return res;
    });
}

var M_PKG_COLS = {
  plannedStart: { re: /^planned start$/i },
  plannedTsStart: { re: /^planned start t\.s\.?$/i },
  plannedDrawingStart: { re: /^planned (?:start|strat) drawings?$/i },
  plannedFinish: { re: /^planned finish$/i },
  siteInstall: { re: /^site install/i },
  state: { re: /^package state$/i, type: "status" },
  floatDays: { re: /^float\s*\(?\s*days?\s*\)?$/i },
  leadTime: { re: /supplier lead time/i },
  criticalCalloff: { re: /^critical call-?off date$/i },
  boardActualFinish: { re: /^actual finish$/i }, // DEBUG: board's finish rollup (Date Comments Required)
  projectedFinishSummary: { re: /^projected finish summary$/i }, // CHANGE 4: board's projected finish (latest across deliverables)
  rfis: { re: /^rfis?$/i, type: "board_relation" },
  procurement: { re: /^procurement$/i, type: "board_relation" },
  callOffs: { re: /call-?offs?$/i, type: "board_relation" },
  project: { re: /^project$/i, type: "board_relation" },
};
var M_SUB_COLS = {
  category: { re: /^category$/i },
  title: { re: /^title$/i },
  currentRevision: { re: /^current revision$/i, type: "board_relation" },
  revisionHistory: {
    re: /^link to subitems of design \| revisions$/i,
    type: "board_relation",
  },
  callOffs: { re: /^call.?offs?$/i, type: "board_relation" },
  revisionCode: { re: /^revision code$/i },
  plannedIssue: { re: /^planned issue date$/i },
  actualIssue: { re: /^actual issue date$/i },
  commentsReqd: { re: /^date comments req/i },
  calloffPlanned: { re: /^planned issue$/i },
};

// Approval chain defaults — same defaults the tracker used when its
// Drop Downs sheet left them blank (approval 10, 1st rev 5, 2nd rev 5).
var M_APPROVAL = 10,
  M_FIRST_REV = 5,
  M_SECOND_REV = 5;
// Fallbacks when a deliverable has no review times on the board.
var M_DEF_H = 5,
  M_DEF_HREV = 5,
  M_DEF_C = 10;

var mState = {
  boardName: "",
  pkgCol: {},
  subCol: {},
  raw: null,
  projectFilter: "",
  meta: {}, // package name → { section, closed, float, leadKnown, stateLabel }
};

// ---- small helpers ---------------------------------------------------
var M_MONTHS = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};
function mParseOne(token) {
  if (!token) return null;
  var t = String(token).trim();
  if (!t) return null;
  var iso = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  var dm = t.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\.?\s*(\d{4})?$/);
  var md = t.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:\s*,?\s*(\d{4}))?$/);
  var day, mon, year;
  if (dm) {
    day = +dm[1];
    mon = dm[2];
    year = dm[3];
  } else if (md) {
    day = +md[2];
    mon = md[1];
    year = md[3];
  }
  if (mon) {
    var m = M_MONTHS[mon.slice(0, 3).toLowerCase()];
    if (m !== undefined) {
      if (year) return new Date(+year, m, day);
      var c = [-1, 0, 1].map(function (o) {
        return new Date(TODAY.getFullYear() + o, m, day);
      });
      c.sort(function (a, b) {
        return Math.abs(a - TODAY) - Math.abs(b - TODAY);
      });
      return c[0];
    }
  }
  var f = new Date(t);
  if (isNaN(f)) return null;
  f.setHours(0, 0, 0, 0);
  return f;
}
function mDates(text) {
  if (!text) return [];
  return String(text)
    .split(/;|,\s*(?=\d{4}-|\d{1,2}\s+[A-Za-z]|[A-Za-z]{3,9}\.?\s+\d)/)
    .map(mParseOne)
    .filter(Boolean);
}
function mDate(text) {
  var l = mDates(text);
  return l.length ? l[0] : null;
}
function mNorm(t) {
  return String(t || "")
    .toLowerCase()
    .replace(/[^\w()&|\-\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
function mFind(columns, spec) {
  var c = columns.find(function (col) {
    return (
      spec.re.test(String(col.title).trim()) &&
      (!spec.type || col.type === spec.type)
    );
  });
  return c ? c.id : null;
}
function mVal(cv) {
  return String(cv.label || cv.text || cv.display_value || "").trim();
}
function mNum(text) {
  var n = String(text || "").match(/-?\d+(\.\d+)?/g);
  return n ? Math.max.apply(null, n.map(Number)) : null;
}
function mLetter(text) {
  var t = String(text || "").trim();
  if (/^void$/i.test(t)) return "VOID";
  var m = t.match(/^([ABC])$/i);
  return m ? m[1].toUpperCase() : "";
}
function mPick(rec, titles) {
  if (!rec) return "";
  for (var i = 0; i < titles.length; i++) {
    var v = rec.f[titles[i]];
    if (v) return v;
  }
  return "";
}
function mSection(label) {
  var s = String(label || "");
  if (/mitigation/i.test(s)) return "MIT";
  if (/approaching/i.test(s)) return "CRIT";
  if (/past planned/i.test(s)) return "PAST";
  if (/on track/i.test(s)) return "OK";
  if (/draft/i.test(s)) return "DRAFT";
  if (/complete|closed/i.test(s)) return "CLOSED";
  return null;
}
function mStore(cat) {
  var c = String(cat || "").toLowerCase();
  if (/tech ?sub/.test(c)) return "tsItems";
  if (/drawing/.test(c)) return "dwItems";
  if (/calc/.test(c)) return "calcItems";
  if (/sketch|sample/.test(c)) return "smpItems";
  if (/call.?off/.test(c)) return "coItems";
  return "dwItems";
}

// ---- loading bar / error card ----------------------------------------
var mProgressValue = 0;
var mBackgroundLoad = false; // true while refreshing behind a visible report
function mProgress(fraction) {
  if (mBackgroundLoad) return;
  var v = Math.max(mProgressValue, Math.min(1, fraction));
  mProgressValue = v;
  var bar = document.getElementById("mLoad");
  var fill = document.getElementById("mLoadFill");
  if (!bar || !fill) return;
  document.getElementById("upSec").style.display = "";
  document.getElementById("rep").style.display = "none";
  document.getElementById("dz").style.display = "none";
  bar.style.display = "";
  fill.style.width = (v * 100).toFixed(1) + "%";
  bar.setAttribute("aria-valuenow", Math.round(v * 100));
}
function mResetProgress() {
  mProgressValue = 0;
  var fill = document.getElementById("mLoadFill");
  if (fill) fill.style.width = "0";
}
function mShowError(msg, detail) {
  document.getElementById("upSec").style.display = "";
  document.getElementById("rep").style.display = "none";
  document.getElementById("mLoad").style.display = "none";
  var card = document.getElementById("dz");
  card.style.display = "";
  card.innerHTML =
    '<div class="up-title">Couldn’t load the report</div>' +
    '<div class="up-sub">' +
    esc(msg) +
    "</div>" +
    (detail
      ? '<textarea readonly style="width:100%;height:120px;margin-top:12px;font:11px monospace;padding:8px;border:1px solid var(--border);border-radius:6px;">' +
        esc(detail) +
        "</textarea>"
      : "") +
    '<button class="btn btnp" type="button" style="margin-top:10px" onclick="loadFromMonday()">Try again</button>';
}
// Kept for compatibility with older calls.
function mStatus(msg, isError, detail) {
  if (isError) mShowError(msg, detail);
}

// Retries when monday's complexity/rate budget is momentarily exhausted.
async function mApiRetry(query, variables) {
  for (var attempt = 0; ; attempt++) {
    try {
      return await mondayApi(query, variables);
    } catch (e) {
      var msg = String((e && e.message) || e);
      var wait = (msg.match(/(\d+)\s*seconds?/i) || [])[1];
      if (attempt < 3 && /complexity|budget|rate limit|too many/i.test(msg)) {
        await new Promise(function (r) {
          setTimeout(r, (Number(wait) || 2) * 1000);
        });
        continue;
      }
      AM.reportApiFailure(e); // report once, after any retries are used up
      throw e;
    }
  }
}

// Runs async jobs with a fixed number in flight at once.
async function mPool(jobs, limit) {
  var results = new Array(jobs.length),
    next = 0;
  async function worker() {
    while (next < jobs.length) {
      var i = next++;
      results[i] = await jobs[i]();
    }
  }
  var workers = [];
  for (var w = 0; w < Math.min(limit, jobs.length); w++) workers.push(worker());
  await Promise.all(workers);
  return results;
}

function mBoardIdsFrom(columns, colId) {
  var c = columns.find(function (x) {
    return x.id === colId;
  });
  try {
    return (JSON.parse((c && c.settings_str) || "{}").boardIds || []).map(
      String,
    );
  } catch (e) {
    return [];
  }
}

// Column titles the report reads from the linked boards (revisions,
// call-offs, RFIs, material orders). Only these are requested.
var M_LINKED_TITLES = [
  "title",
  "revision code",
  "planned issue date",
  "actual issue date",
  "date comments required",
  "date comments received",
  "status received",
  "current status",
  "construction issue date",
  "chain position",
  "version",
  "co id",
  "planned issue",
  "actual issue",
  "date issued",
  "date raised",
  "response required",
  "date response required",
  "response received",
  "date response received",
  "response status",
  "status",
  "rfi title",
  "holden review time",
  "holden review time(revision)",
  "client review time",
];

// =====================================================================
// FETCH
// =====================================================================
var M_META_Q =
  "query ($ids: [ID!]) { boards(ids: $ids) { id name columns { id title type settings_str } } }";

async function mFetch(boardId) {
  mProgress(0.03);
  // PERF: the package id list doesn't depend on the column lookups below,
  // so it loads at the same time.
  var idsPromise =
    M_FETCH_MODE === "parallel" || M_FETCH_MODE === "flat"
      ? mFetchItemIds(boardId).then(
          function (ids) {
            return { ids: ids };
          },
          function (e) {
            return { error: e };
          },
        )
      : null;
  var meta = await mApiRetry(M_META_Q, { ids: [boardId] });
  var board = meta.data.boards[0];
  mState.boardName = board.name;
  var titleEl = document.querySelector("#projInfo .proj-title");
  if (titleEl && !titleEl.textContent) titleEl.textContent = board.name;
  var columns = board.columns;
  Object.keys(M_PKG_COLS).forEach(function (k) {
    mState.pkgCol[k] = mFind(columns, M_PKG_COLS[k]);
  });

  var subBoardId = null;
  var subtasks = columns.find(function (c) {
    return c.type === "subtasks";
  });
  if (subtasks) {
    try {
      subBoardId =
        (JSON.parse(subtasks.settings_str || "{}").boardIds || [])[0] || null;
    } catch (e) {
      /* ignore */
    }
  }

  // Subitems board + boards linked from the package, in one call.
  var linkedBoards = {};
  ["rfis", "procurement", "callOffs"].forEach(function (k) {
    if (mState.pkgCol[k])
      mBoardIdsFrom(columns, mState.pkgCol[k]).forEach(function (id) {
        linkedBoards[id] = true;
      });
  });
  var metaIds = Object.keys(linkedBoards);
  if (subBoardId) metaIds.unshift(String(subBoardId));
  var boardsMeta = metaIds.length
    ? (await mApiRetry(M_META_Q, { ids: metaIds })).data.boards
    : [];
  mProgress(0.08);

  var subColumns = [];
  var subBoard = boardsMeta.find(function (b) {
    return String(b.id) === String(subBoardId);
  });
  if (subBoard) {
    subColumns = subBoard.columns;
    Object.keys(M_SUB_COLS).forEach(function (k) {
      mState.subCol[k] = mFind(subColumns, M_SUB_COLS[k]);
    });
    ["currentRevision", "revisionHistory", "callOffs"].forEach(function (k) {
      if (mState.subCol[k])
        mBoardIdsFrom(subColumns, mState.subCol[k]).forEach(function (id) {
          linkedBoards[id] = true;
        });
    });
  }
  var missing = Object.keys(linkedBoards).filter(function (id) {
    return !boardsMeta.some(function (b) {
      return String(b.id) === id;
    });
  });
  if (missing.length)
    boardsMeta = boardsMeta.concat(
      (await mApiRetry(M_META_Q, { ids: missing })).data.boards,
    );

  // Column ids to request on linked items.
  var linkedColIds = {};
  boardsMeta.forEach(function (b) {
    if (String(b.id) === String(subBoardId)) return;
    b.columns.forEach(function (c) {
      var t = mNorm(c.title);
      if (M_LINKED_TITLES.indexOf(t) >= 0 || /^lead time/.test(t))
        linkedColIds[c.id] = true;
    });
  });
  mState.linkedColIds = Object.keys(linkedColIds);
  mProgress(0.1);

  // PERF: "Actual Finish" is only shown by the debug line, so skip it otherwise.
  var colIds = Object.keys(mState.pkgCol)
    .filter(function (k) {
      return DEBUG_LINES || k !== "boardActualFinish";
    })
    .map(function (k) {
      return mState.pkgCol[k];
    })
    .filter(Boolean);
  var subColIds = Object.values(mState.subCol).filter(Boolean);
  var q = mItemsQueryParts(colIds, subColIds);

  if (idsPromise) {
    try {
      var idResult = await idsPromise;
      if (idResult.error) throw idResult.error;
      var fast =
        M_FETCH_MODE === "flat"
          ? await mFetchFlat(idResult.ids, q)
          : await mFetchItemsAndLinkedParallel(idResult.ids, q);
      mProgress(1);
      return fast;
    } catch (e) {
      // Any problem with the faster path: fall back to the original one.
      console.warn(
        "Parallel fetch failed, using the original sequential fetch:",
        e,
      );
    }
  }

  // Original method: pages of packages, then linked items.
  var items = await mFetchItemsSequential(boardId, q);
  mProgress(0.35);

  var ids = {};
  items.forEach(function (it) {
    var found = [];
    mLinkedIdsOf(it, found);
    found.forEach(function (id) {
      ids[id] = true;
    });
  });
  var linked = await mFetchLinked(Object.keys(ids));
  mProgress(1);
  return { items: items, linked: linked };
}

// ---- Package items ---------------------------------------------------
// PERF: the board's packages used to come in pages of 100 (with all
// subitems), one page after another; the first page alone took ~8s.
// "parallel" mode lists the package ids (cheap), then fetches the packages
// in batches of 25, several at once, and puts them back in board order.
// "sequential" is the original method and is used automatically if the
// parallel path fails. Switch here to go back to the original.
var M_FETCH_MODE = "parallel";
var M_ITEM_BATCH = 25;
var M_ITEM_PARALLEL = 4;

function mItemsQueryParts(colIds, subColIds) {
  var fragPkg =
    "id type text ... on MirrorValue { display_value } ... on FormulaValue { display_value } " +
    "... on StatusValue { label } ... on BoardRelationValue { linked_item_ids display_value }";
  var fragSub =
    "id type text ... on MirrorValue { display_value } ... on StatusValue { label } " +
    "... on BoardRelationValue { linked_item_ids display_value }";
  var pkgOnly = " id name column_values(ids: $colIds) { " + fragPkg + " }";
  var subOnly = " id name column_values(ids: $subColIds) { " + fragSub + " }";
  return {
    colIds: colIds,
    subColIds: subColIds,
    itemFields: pkgOnly + " subitems {" + subOnly + " }",
    pkgFieldsFlat: pkgOnly + " subitems { id }",
    subFields: subOnly,
  };
}

// Original method: pages of 100, one after another.
async function mFetchItemsSequential(boardId, q) {
  var items = [],
    cursor = null,
    page = 0,
    limit = 100;
  do {
    var query =
      "query ($boardId: ID!, $colIds: [String!], $subColIds: [String!]" +
      (cursor ? ", $cursor: String!" : "") +
      ") {" +
      " boards(ids: [$boardId]) { items_page(limit: " +
      limit +
      (cursor ? ", cursor: $cursor" : "") +
      ") { cursor items {" +
      q.itemFields +
      " } } } }";
    var vars = { boardId: boardId, colIds: q.colIds, subColIds: q.subColIds };
    if (cursor) vars.cursor = cursor;
    var res;
    try {
      res = await mApiRetry(query, vars);
    } catch (e) {
      // Very large pages can exceed the per-query complexity limit.
      if (limit > 25 && /complexity/i.test(String(e && e.message))) {
        limit = Math.floor(limit / 2);
        continue;
      }
      throw e;
    }
    page++;
    var ip = res.data.boards[0].items_page;
    items = items.concat(ip.items);
    cursor = ip.cursor;
    mProgress(0.1 + Math.min(0.25, page * 0.08));
  } while (cursor && page < 60);
  return items;
}

// Faster method, step 1: every package id on the board, in board order.
async function mFetchItemIds(boardId) {
  var ids = [],
    cursor = null,
    page = 0;
  do {
    var res = cursor
      ? await mApiRetry(
          "query ($cursor: String!) { next_items_page(limit: 500, cursor: $cursor) { cursor items { id } } }",
          { cursor: cursor },
        )
      : await mApiRetry(
          "query ($boardId: ID!) { boards(ids: [$boardId]) { items_page(limit: 500) { cursor items { id } } } }",
          { boardId: boardId },
        );
    var ip = cursor ? res.data.next_items_page : res.data.boards[0].items_page;
    ip.items.forEach(function (it) {
      ids.push(String(it.id));
    });
    cursor = ip.cursor;
    page++;
  } while (cursor && page < 200);
  return ids;
}

// Faster method, step 2: full package data in batches, several at once,
// returned in board order. onBatch(items) is called as each batch arrives.
async function mFetchItemsByIds(ids, q, onBatch) {
  if (!ids.length) return [];
  var query =
    "query ($ids: [ID!], $colIds: [String!], $subColIds: [String!]) { items(ids: $ids, limit: " +
    M_ITEM_BATCH +
    ") {" +
    q.itemFields +
    " } }";
  var batches = [];
  for (var i = 0; i < ids.length; i += M_ITEM_BATCH)
    batches.push(ids.slice(i, i + M_ITEM_BATCH));
  var byId = {},
    done = 0;
  async function fetchBatch(batch) {
    try {
      var r = await mApiRetry(query, {
        ids: batch,
        colIds: q.colIds,
        subColIds: q.subColIds,
      });
      var got = r.data.items || [];
      got.forEach(function (it) {
        byId[String(it.id)] = it;
      });
      if (onBatch) onBatch(got);
    } catch (e) {
      // Too complex for one request: split the batch in two.
      if (batch.length > 1 && /complexity/i.test(String(e && e.message))) {
        var half = Math.ceil(batch.length / 2);
        await fetchBatch(batch.slice(0, half));
        await fetchBatch(batch.slice(half));
        return;
      }
      throw e;
    }
  }
  await mPool(
    batches.map(function (batch) {
      return async function () {
        await fetchBatch(batch);
        done++;
        mProgress(0.13 + 0.37 * (done / batches.length));
      };
    }),
    M_ITEM_PARALLEL,
  );
  // Back in board order (items deleted mid-load are skipped).
  return ids
    .map(function (id) {
      return byId[id];
    })
    .filter(Boolean);
}

// Kept for reference/testing: ids, then batches (linked items fetched after).
async function mFetchItemsParallel(boardId, q) {
  return mFetchItemsByIds(await mFetchItemIds(boardId), q);
}

// Fetches one chunk (up to 25) of linked items into `out`.
function mLinkedChunkFetcher(out) {
  var CHUNK = 25;
  var useIds = mState.linkedColIds && mState.linkedColIds.length;
  var colArg = useIds ? "(ids: $cols)" : "";
  var cvFrag =
    "id type text column { title } ... on MirrorValue { display_value } ... on StatusValue { label } " +
    "... on BoardRelationValue { display_value }";
  var q =
    "query ($ids: [ID!]" +
    (useIds ? ", $cols: [String!]" : "") +
    ") { items(ids: $ids, limit: " +
    CHUNK +
    ") {" +
    " id name board { id } column_values" +
    colArg +
    " { " +
    cvFrag +
    " }" +
    " parent_item { id subitems { id name column_values" +
    colArg +
    " { " +
    cvFrag +
    " } } } } }";
  function toRec(it) {
    var f = {};
    (it.column_values || []).forEach(function (cv) {
      var key = mNorm(cv.column && cv.column.title);
      if (key && f[key] === undefined) f[key] = mVal(cv);
    });
    return { id: it.id, name: it.name, f: f };
  }
  // TEST OPTION (M_LINKED_DEDUPE): ask for each linked item's parent id only,
  // then fetch each parent's revision list ONCE, however many linked
  // revisions share it. Gives the same records as the nested query above.
  var dedupe = M_LINKED_DEDUPE;
  var qLight =
    "query ($ids: [ID!]" +
    (useIds ? ", $cols: [String!]" : "") +
    ") { items(ids: $ids, limit: " +
    CHUNK +
    ") {" +
    " id name board { id } column_values" +
    colArg +
    " { " +
    cvFrag +
    " } parent_item { id } } }";
  var qParents =
    "query ($ids: [ID!]" +
    (useIds ? ", $cols: [String!]" : "") +
    ") { items(ids: $ids, limit: " +
    CHUNK +
    ") {" +
    " id subitems { id name column_values" +
    colArg +
    " { " +
    cvFrag +
    " } } } }";
  var parentSubs = {}; // parent id -> promise of its subitems (undefined if not returned)
  function requestParents(pids) {
    for (var i = 0; i < pids.length; i += CHUNK) {
      (function (batch) {
        var vars = { ids: batch };
        if (useIds) vars.cols = mState.linkedColIds;
        var all = mApiRetry(qParents, vars).then(function (res) {
          var byId = {};
          (res.data.items || []).forEach(function (p) {
            byId[String(p.id)] = p.subitems;
          });
          return byId;
        });
        batch.forEach(function (pid) {
          parentSubs[pid] = all.then(function (byId) {
            return byId[pid];
          });
          parentSubs[pid].catch(function () {});
        });
      })(pids.slice(i, i + CHUNK));
    }
  }

  return async function (chunk) {
    var vars = { ids: chunk };
    if (useIds) vars.cols = mState.linkedColIds;
    if (!dedupe) {
      var res = await mApiRetry(q, vars);
      (res.data.items || []).forEach(function (it) {
        var rec = toRec(it);
        rec.boardId = it.board && it.board.id;
        rec.history =
          it.parent_item && it.parent_item.subitems
            ? it.parent_item.subitems.map(toRec)
            : null;
        out[it.id] = rec;
      });
      return;
    }
    var light = await mApiRetry(qLight, vars);
    var its = light.data.items || [];
    var need = [];
    its.forEach(function (it) {
      var pid =
        it.parent_item && it.parent_item.id != null
          ? String(it.parent_item.id)
          : null;
      if (pid && !parentSubs[pid] && need.indexOf(pid) < 0) need.push(pid);
    });
    if (need.length) requestParents(need);
    for (var k = 0; k < its.length; k++) {
      var it = its[k];
      var rec = toRec(it);
      rec.boardId = it.board && it.board.id;
      var pid =
        it.parent_item && it.parent_item.id != null
          ? String(it.parent_item.id)
          : null;
      var subs = pid ? await parentSubs[pid] : null;
      rec.history = subs ? subs.map(toRec) : null;
      out[it.id] = rec;
    }
  };
}
var M_LINKED_DEDUPE = false;

// Ids of the linked items a package needs (RFIs, procurement, call-offs,
// and its subitems' current revisions / call-offs).
function mLinkedIdsOf(it, into) {
  it.column_values.forEach(function (cv) {
    if (
      cv.linked_item_ids &&
      [
        mState.pkgCol.rfis,
        mState.pkgCol.procurement,
        mState.pkgCol.callOffs,
      ].indexOf(cv.id) >= 0
    ) {
      cv.linked_item_ids.forEach(function (id) {
        into.push(String(id));
      });
    }
  });
  (it.subitems || []).forEach(function (s) {
    s.column_values.forEach(function (cv) {
      if (
        cv.linked_item_ids &&
        (cv.id === mState.subCol.currentRevision ||
          cv.id === mState.subCol.callOffs ||
          (cv.id === mState.subCol.revisionHistory &&
            !s.column_values.some(function (c) {
              return (
                c.id === mState.subCol.currentRevision &&
                c.linked_item_ids &&
                c.linked_item_ids.length
              );
            })))
      ) {
        cv.linked_item_ids.forEach(function (id) {
          into.push(String(id));
        });
      }
    });
  });
}

// Runs async jobs, at most `limit` at a time, as they are added.
function mLimiter(limit) {
  var active = 0,
    queue = [];
  function next() {
    if (active >= limit || !queue.length) return;
    active++;
    var job = queue.shift();
    Promise.resolve()
      .then(job.fn)
      .then(job.resolve, job.reject)
      .then(function () {
        active--;
        next();
      });
  }
  return function (fn) {
    return new Promise(function (resolve, reject) {
      queue.push({ fn: fn, resolve: resolve, reject: reject });
      next();
    });
  };
}

// PERF: packages and their linked items, overlapped. As each batch of
// packages arrives, its linked items start loading straight away instead of
// waiting for every package. Returns the same { items, linked } as before.
async function mFetchItemsAndLinkedParallel(ids, q) {
  var LINK_CHUNK = 25;
  var linked = {};
  var fetchChunk = mLinkedChunkFetcher(linked);
  var runLinked = mLimiter(4);
  var seen = {},
    pending = [],
    linkedJobs = [],
    linkedDone = 0;

  function queueChunk(chunk) {
    var job = runLinked(function () {
      return fetchChunk(chunk).then(function () {
        linkedDone++;
        mProgress(0.5 + 0.48 * (linkedDone / Math.max(linkedJobs.length, 1)));
      });
    });
    job.catch(function () {}); // reported via Promise.all below
    linkedJobs.push(job);
  }
  function addLinked(list, flush) {
    list.forEach(function (id) {
      if (!seen[id]) {
        seen[id] = true;
        pending.push(id);
      }
    });
    while (pending.length >= LINK_CHUNK || (flush && pending.length)) {
      queueChunk(pending.splice(0, LINK_CHUNK));
    }
  }

  var items = await mFetchItemsByIds(ids, q, function (batchItems) {
    var found = [];
    batchItems.forEach(function (it) {
      mLinkedIdsOf(it, found);
    });
    addLinked(found, false);
  });
  addLinked([], true);
  await Promise.all(linkedJobs);
  return { items: items, linked: linked };
}

// ---- TEST MODE "flat" -------------------------------------------------
// Packages are fetched WITHOUT their subitems' column values (only the
// subitem ids). Subitems are then fetched as their own light requests and
// put back under their package in the original order. Linked items start
// as soon as the ids they need are known. One shared limit of
// M_FLAT_PARALLEL requests at a time across everything.
// Data-loss guards: every package and every subitem must come back (missing
// ones are retried once); otherwise the whole load falls back to the
// original method.
var M_FLAT_PARALLEL = 4;
var M_FLAT_SUB_BATCH = 50;

async function mFetchFlat(ids, q) {
  var run = mLimiter(M_FLAT_PARALLEL);
  var LINK_CHUNK = 25;
  var linked = {};
  var fetchLinkedChunk = mLinkedChunkFetcher(linked);
  var jobs = [];
  function track(p) {
    p.catch(function () {});
    jobs.push(p);
    return p;
  }

  // Linked items: queued in chunks of 25 as their ids appear.
  var seenLinked = {},
    pendingLinked = [];
  function addLinked(list, flush) {
    list.forEach(function (id) {
      if (!seenLinked[id]) {
        seenLinked[id] = true;
        pendingLinked.push(id);
      }
    });
    while (
      pendingLinked.length >= LINK_CHUNK ||
      (flush && pendingLinked.length)
    ) {
      queueLinked(pendingLinked.splice(0, LINK_CHUNK));
    }
  }
  function queueLinked(chunk) {
    // Own function so each queued job keeps its own chunk.
    track(
      run(function () {
        return fetchLinkedChunk(chunk);
      }),
    );
  }

  var pkgQuery =
    "query ($ids: [ID!], $colIds: [String!]) { items(ids: $ids, limit: " +
    M_ITEM_BATCH +
    ") {" +
    q.pkgFieldsFlat +
    " } }";
  var subQuery =
    "query ($ids: [ID!], $subColIds: [String!]) { items(ids: $ids, limit: " +
    M_FLAT_SUB_BATCH +
    ") {" +
    q.subFields +
    " } }";

  var pkgById = {},
    subById = {};
  var pendingSubs = [];

  function linkedFromPackage(it) {
    var found = [];
    it.column_values.forEach(function (cv) {
      if (
        cv.linked_item_ids &&
        [
          mState.pkgCol.rfis,
          mState.pkgCol.procurement,
          mState.pkgCol.callOffs,
        ].indexOf(cv.id) >= 0
      ) {
        cv.linked_item_ids.forEach(function (id) {
          found.push(String(id));
        });
      }
    });
    return found;
  }
  function linkedFromSubitem(s) {
    var found = [];
    s.column_values.forEach(function (cv) {
      if (
        cv.linked_item_ids &&
        (cv.id === mState.subCol.currentRevision ||
          cv.id === mState.subCol.callOffs)
      ) {
        cv.linked_item_ids.forEach(function (id) {
          found.push(String(id));
        });
      }
    });
    return found;
  }

  function fetchSubs(chunk) {
    return run(async function () {
      var r = await mApiRetry(subQuery, { ids: chunk, subColIds: q.subColIds });
      var found = [];
      (r.data.items || []).forEach(function (s) {
        subById[String(s.id)] = s;
        found = found.concat(linkedFromSubitem(s));
      });
      addLinked(found, false);
    });
  }
  function addSubs(list, flush) {
    pendingSubs = pendingSubs.concat(list);
    while (
      pendingSubs.length >= M_FLAT_SUB_BATCH ||
      (flush && pendingSubs.length)
    ) {
      track(fetchSubs(pendingSubs.splice(0, M_FLAT_SUB_BATCH)));
    }
  }

  function fetchPackages(chunk) {
    return run(async function () {
      var r = await mApiRetry(pkgQuery, { ids: chunk, colIds: q.colIds });
      var subs = [],
        found = [];
      (r.data.items || []).forEach(function (it) {
        pkgById[String(it.id)] = it;
        (it.subitems || []).forEach(function (s) {
          subs.push(String(s.id));
        });
        found = found.concat(linkedFromPackage(it));
      });
      addSubs(subs, false);
      addLinked(found, false);
      mProgress(0.13 + 0.37 * (Object.keys(pkgById).length / ids.length));
    });
  }

  async function settle() {
    // Keep waiting until no new work was queued while we waited.
    while (true) {
      var n = jobs.length;
      await Promise.all(jobs);
      if (jobs.length === n) return;
    }
  }

  // 1. Packages (and, as they arrive, their subitems and linked items).
  for (var i = 0; i < ids.length; i += M_ITEM_BATCH)
    track(fetchPackages(ids.slice(i, i + M_ITEM_BATCH)));
  await settle();

  // Guard: any package missing? Retry once.
  var missingPkgs = ids.filter(function (id) {
    return !pkgById[id];
  });
  for (var m = 0; m < missingPkgs.length; m += M_ITEM_BATCH)
    track(fetchPackages(missingPkgs.slice(m, m + M_ITEM_BATCH)));
  addSubs([], true);
  await settle();

  // Guard: any subitem missing? Retry once, then refuse to continue.
  var allSubIds = [];
  ids.forEach(function (id) {
    var it = pkgById[id];
    if (it)
      (it.subitems || []).forEach(function (s) {
        allSubIds.push(String(s.id));
      });
  });
  var missingSubs = allSubIds.filter(function (id) {
    return !subById[id];
  });
  if (missingSubs.length) {
    addSubs(missingSubs, true);
    await settle();
    missingSubs = allSubIds.filter(function (id) {
      return !subById[id];
    });
    if (missingSubs.length) {
      throw new Error(
        "Flat fetch: " +
          missingSubs.length +
          " subitem(s) not returned (e.g. " +
          missingSubs.slice(0, 3).join(", ") +
          ")",
      );
    }
  }
  addLinked([], true);
  await settle();
  mProgress(0.98);

  // 2. Rebuild packages exactly as the nested query returns them.
  var items = ids
    .map(function (id) {
      return pkgById[id];
    })
    .filter(Boolean)
    .map(function (it) {
      var out = {};
      Object.keys(it).forEach(function (k) {
        out[k] = it[k];
      });
      out.subitems = (it.subitems || []).map(function (s) {
        return subById[String(s.id)];
      });
      return out;
    });
  return { items: items, linked: linked };
}

async function mFetchLinked(ids) {
  var out = {};
  var CHUNK = 25,
    PARALLEL = 4;
  var useIds = mState.linkedColIds && mState.linkedColIds.length;
  var colArg = useIds ? "(ids: $cols)" : "";
  var cvFrag =
    "id type text column { title } ... on MirrorValue { display_value } ... on StatusValue { label } " +
    "... on BoardRelationValue { display_value }";
  var q =
    "query ($ids: [ID!]" +
    (useIds ? ", $cols: [String!]" : "") +
    ") { items(ids: $ids, limit: " +
    CHUNK +
    ") {" +
    " id name board { id } column_values" +
    colArg +
    " { " +
    cvFrag +
    " }" +
    " parent_item { id subitems { id name column_values" +
    colArg +
    " { " +
    cvFrag +
    " } } } } }";
  function toRec(it) {
    var f = {};
    (it.column_values || []).forEach(function (cv) {
      var key = mNorm(cv.column && cv.column.title);
      if (key && f[key] === undefined) f[key] = mVal(cv);
    });
    return { id: it.id, name: it.name, f: f };
  }
  var chunks = [];
  for (var i = 0; i < ids.length; i += CHUNK)
    chunks.push(ids.slice(i, i + CHUNK));
  var done = 0;
  await mPool(
    chunks.map(function (chunk) {
      return async function () {
        var vars = { ids: chunk };
        if (useIds) vars.cols = mState.linkedColIds;
        var res = await mApiRetry(q, vars);
        (res.data.items || []).forEach(function (it) {
          var rec = toRec(it);
          rec.boardId = it.board && it.board.id;
          rec.history =
            it.parent_item && it.parent_item.subitems
              ? it.parent_item.subitems.map(toRec)
              : null;
          out[it.id] = rec;
        });
        done++;
        mProgress(0.35 + 0.63 * (done / chunks.length));
      };
    }),
    PARALLEL,
  );
  return out;
}

// =====================================================================
// BUILD `data` IN THE TRACKER'S SHAPE
// =====================================================================
function mRevisionItem(rec, ref, title, idx) {
  return {
    ref: ref,
    title: title || mPick(rec, ["title"]),
    rev: idx,
    rc: mPick(rec, ["revision code"]),
    planned: mDate(mPick(rec, ["planned issue date"])),
    issued: mDate(mPick(rec, ["actual issue date"])),
    cmtsBy: mDate(mPick(rec, ["date comments required"])),
    cmtsRec: mDate(mPick(rec, ["date comments received"])),
    statusRec:
      mLetter(mPick(rec, ["status received"])) ||
      mLetter(mPick(rec, ["current status"])),
    constructionIssued: mDate(mPick(rec, ["construction issue date"])),
    constructionFlag: /issue for construction/i.test(
      mPick(rec, ["chain position"]),
    )
      ? 1
      : 0,
    itemType: "",
    nextRevPlanned: null,
    _void:
      /void/i.test(mPick(rec, ["version"])) ||
      mLetter(mPick(rec, ["status received"])) === "VOID",
    _H: mNum(mPick(rec, ["holden review time"])),
    _Hrev: mNum(
      mPick(rec, [
        "holden review time(revision)",
        "holden review time (revision)",
      ]),
    ),
    _C: mNum(mPick(rec, ["client review time"])),
  };
}

// API responses do not guarantee revision subitem order. Sort the
// recognized revision series and use issue/planned dates to distinguish
// repeated revision codes. Do not invent order for unknown code schemes.
function mSortRevisionHistory(revs) {
  function key(r) {
    var match = String(r.rc || "").trim().toUpperCase().match(/^(P|C|AB)(\d+)$/);
    if (!match) return null;
    return [({ P: 0, C: 1, AB: 2 })[match[1]], Number(match[2])];
  }
  if (revs.some(function (r) { return !key(r); })) return revs;
  return revs.slice().sort(function (a, b) {
    var ak = key(a), bk = key(b);
    var phase = ak[0] - bk[0] || ak[1] - bk[1];
    if (phase) return phase;
    var ad = a.issued || a.constructionIssued || a.planned;
    var bd = b.issued || b.constructionIssued || b.planned;
    if (ad && bd && +ad !== +bd) return +ad - +bd;
    if (ad && !bd) return -1;
    if (!ad && bd) return 1;
    return a.rev - b.rev;
  });
}

// Verified EEMS03 common technical submittals from the legacy report.
// The references remain owned by their original package; reports inherit
// their full revision chain, not duplicate documents or revision records.
// Explicit project/scope/reference matching avoids cross-project inference.
// Add future shared associations via a persistent relationship, not guesses.
function mApplyEems03SharedTechnicalSubmittals(data) {
  var specs = [
    { scope: "Security Mesh", refs: [
      "EEM1-DC03-HOL-ZZZ-ZZ-TS-A-08-20",
      "EEM1-DC03-HOL-ZZZ-ZZ-TS-A-08-40"
    ] },
    { scope: "Ceilings", refs: [
      "EEM1-DC03-HOL-ZZZ-ZZ-TS-A-08-10",
      "EEM1-DC03-HOL-ZZZ-ZZ-TS-A-08-11"
    ] }
  ];
  var pkgs = Object.values(data.pkgs || {}).filter(function (p) {
    return p.projectId === "3293336835";
  });
  specs.forEach(function (spec) {
    var family = pkgs.filter(function (p) {
      return new RegExp("^2026-001 \\| EEMS03 - DH\\d{4}-" + spec.scope + "$", "i").test(p.name);
    });
    spec.refs.forEach(function (ref) {
      var sources = family.filter(function (p) {
        return ownItems(p.tsItems).some(function (it) { return it.ref === ref; });
      });
      if (sources.length !== 1) return;
      var source = sources[0];
      var history = ownItems(source.tsItems).filter(function (it) { return it.ref === ref; });
      family.forEach(function (target) {
        if (target === source || target.tsItems.some(function (it) { return it.ref === ref; })) return;
        target.tsItems = target.tsItems.concat(history.map(function (it) {
          return Object.assign({}, it, { sharedFromPackage: source.name });
        }));
      });
    });
  });
}

// Report-only effective technical submission dates for verified shared references.
function mApplyEems03ReportPlannedStarts(data) {
  var pkgs = Object.values(data.pkgs || {}).filter(function (p) {
    return String(p.projectId) === "3293336835";
  });
  var byName = new Map(pkgs.map(function (p) { return [p.name, p]; }));
  pkgs.forEach(function (p) {
    if (!Object.prototype.hasOwnProperty.call(p, "programmeTsPlanned")) {
      p.programmeTsPlanned = p.tsPlanned;
    }
  });
  pkgs.forEach(function (p) {
    var items = p.tsItems || [];
    var shared = items.filter(function (it) { return it.sharedFromPackage; });
    if (!shared.length) return;
    var dates = [];
    if (ownItems(items).length) dates.push(p.programmeTsPlanned);
    shared.forEach(function (it) {
      var owner = byName.get(it.sharedFromPackage);
      if (owner && ownItems(owner.tsItems).some(function (r) { return r.ref === it.ref; })) {
        dates.push(owner.programmeTsPlanned);
      }
    });
    p.tsPlanned = earliestDate(dates);
  });
}

// Restore the legacy family-based sharing, but isolate projects and levels.
// We never replace an existing stream, use inherited copies as source records,
// share call-offs/RFIs, or infer a location-specific drawing as a common one.
function mApplyProjectSharedDesignLinks(data) {
  var families = new Map();
  var streams = ["tsItems", "dwItems", "calcItems", "smpItems"];
  var plannedFields = { tsItems: "tsPlanned", dwItems: "dwPlanned" };

  Object.values(data.pkgs || {}).forEach(function (p) {
    var projectId = String(p.projectId || "").trim();
    if (!projectId) return;
    // The adapter adds "project name - " to each package name.
    var scope = String(p.name || "").replace(/^.*?\s+-\s+/, "");
    var tokens = packageNameDesignTokens({name: scope});
    var level = extractPackageLevel(scope);
    if (!tokens.length) return;
    // Keep location class distinct: the legacy tokenizer drops "DH",
    // which must not make DH and FOH packages equivalent.
    var area = /\bFOH\b/i.test(scope) ? "foh" :
      /\bDH(?:\d+)?\b/i.test(scope) ? "dh" : "";
    var key = JSON.stringify([projectId, tokens.join("|"), level || "", area]);
    if (!families.has(key)) families.set(key, []);
    families.get(key).push(p);
    if (!Object.prototype.hasOwnProperty.call(p, "programmeTsPlanned")) {
      p.programmeTsPlanned = p.tsPlanned;
    }
    if (!Object.prototype.hasOwnProperty.call(p, "programmeDwPlanned")) {
      p.programmeDwPlanned = p.dwPlanned;
    }
  });

  families.forEach(function (family) {
    if (family.length < 2) return;
    streams.forEach(function (stream) {
      // Only a unique owning package can be the source. Ambiguous source
      // documents require explicit data relationships, not an arbitrary choice.
      var sources = family.filter(function (p) {
        return ownItems(p[stream]).length > 0;
      });
      if (sources.length !== 1) return;
      var source = sources[0];
      var sourceItems = ownItems(source[stream]);
      if (!sourceItems.length || !sourceItems.every(function (it) {
        return String(it.ref || "").trim();
      })) return;

      // Drawings specific to a hall or floor do not become shared just
      // because the target does not have drawings. Only generic zone refs
      // are eligible for automatic drawing inheritance.
      if (stream === "dwItems" && !sourceItems.every(function (it) {
        return /(?:^|-)(?:ZZ|XX)(?=-)/i.test(String(it.ref || ""));
      })) return;

      family.forEach(function (target) {
        if (target === source || (target[stream] || []).length) return;
        target[stream] = sourceItems.map(function (it) {
          return Object.assign({}, it, {
            sharedFromPackage: source.name,
            sharedFromProject: String(source.projectId),
            sharedInferred: true
          });
        });
        var field = plannedFields[stream];
        if (field) {
          // A blank source date stays blank. Never borrow the recipient's
          // planned date for a submission owned by another package.
          var rawField = stream === "tsItems" ? "programmeTsPlanned" : "programmeDwPlanned";
          target[field] = source[rawField] || null;
          target.reportSharedDesign = true;
        }
      });
    });
  });
}

function mBuildData() {
  var raw = mState.raw;
  var linked = raw.linked;
  var data = { projName: "", projNum: "", client: "", pkgs: {} };
  mState.meta = {};
  mState.missingReview = [];
  var projects = {};

  raw.items.forEach(function (item) {
    var val = {},
      links = {};
    item.column_values.forEach(function (cv) {
      val[cv.id] = mVal(cv);
      if (cv.linked_item_ids) links[cv.id] = cv.linked_item_ids;
    });
    var g = function (k) {
      return mState.pkgCol[k] ? val[mState.pkgCol[k]] || "" : "";
    };
    var L = function (k) {
      return mState.pkgCol[k] ? links[mState.pkgCol[k]] || [] : [];
    };

    var project = g("project");
    if (project) projects[project] = true;
    if (mState.projectFilter && project !== mState.projectFilter) return;

    // Lead time: Supplier Lead Time mirror, else Material Order "Lead Time (days)".
    var lead = mNum(g("leadTime"));
    var dbgLeadBoard = lead; // DEBUG: lead time as the board column shows it
    var dbgLeadProc = null; // DEBUG: largest lead time found on linked Procurement items
    L("procurement").forEach(function (id) {
      var rec = linked[id];
      if (!rec) return;
      var key = Object.keys(rec.f).find(function (t) {
        return /^lead time/.test(t);
      });
      var n = key ? mNum(rec.f[key]) : null;
      if (n && (!dbgLeadProc || n > dbgLeadProc)) dbgLeadProc = n;
      if (n && (!lead || n > lead)) lead = n;
    });
    var leadKnown = !!(lead && lead > 0);

    var site = mDate(g("siteInstall"));
    var plannedStart = mDate(g("plannedStart"));
    // A blank stream date stays blank. Fall back only if the column is absent.
    var plannedTsStart = mState.pkgCol.plannedTsStart
      ? mDate(g("plannedTsStart"))
      : plannedStart;
    var plannedDrawingStart = mState.pkgCol.plannedDrawingStart
      ? mDate(g("plannedDrawingStart"))
      : plannedStart;
    var plannedFinish = mDate(g("plannedFinish"));
    // With a lead time, Critical Call-Off = Site Install − lead time.
    // Without one, the board's formula falls back to Site Install itself, so
    // the timeline still shows the buffer up to site install and the
    // critical zone after it. The float pill flags that lead time is missing.
    var critCO = mDate(g("criticalCalloff"));
    var dbgCritBoard = critCO; // DEBUG: critical call-off as read from the board
    if (leadKnown) {
      if ((!critCO || (site && +critCO === +site)) && site)
        critCO = addWdays(site, -lead);
    } else {
      critCO = critCO || site;
    }
    var chain = (M_DEF_H + M_DEF_C) * 2;
    var critIssue = critCO ? addWdays(critCO, -chain) : null;

    var name = item.name;
    if (data.pkgs[name]) name = name + " (" + item.id + ")";

    var pkg = {
      name: name,
      mondayId: item.id,
      projectId: String(L("project")[0] || ""),
      site: site,
      critCO: critCO,
      critIssue: critIssue,
      supplierDecision: null,
      designStart: plannedStart,
      designDuration: 0,
      leadFromOrder: lead || 0,
      leadFromDrawing: 0,
      programmePlannedStart: plannedStart,
      tsPlanned: plannedTsStart,
      dwPlanned: plannedDrawingStart,
      coPlanned: plannedFinish,
      criticalDates: {
        techSub: critIssue,
        drawings: critIssue,
        calculations: critIssue,
        samples: critIssue,
        calloff: critCO,
      },
      approvalPeriod: M_APPROVAL,
      firstRevPeriod: M_FIRST_REV,
      secondRevPeriod: M_SECOND_REV,
      chain: chain,
      tsItems: [],
      dwItems: [],
      calcItems: [],
      smpItems: [],
      coItems: [],
      rfiItems: [],
    };

    var seenCO = {};
    function addCalloff(id) {
      if (seenCO[id]) return;
      seenCO[id] = true;
      var rec = linked[id];
      pkg.coItems.push({
        ref: rec ? rec.name : "Call-off " + id,
        title: mPick(rec, ["co id"]),
        planned: mDate(mPick(rec, ["planned issue"])) || plannedFinish,
        issued:
          mDate(mPick(rec, ["actual issue"])) ||
          mDate(mPick(rec, ["date issued"])),
      });
    }

    (item.subitems || []).forEach(function (sub) {
      var sv = {},
        sl = {};
      sub.column_values.forEach(function (cv) {
        sv[cv.id] = mVal(cv);
        if (cv.linked_item_ids) sl[cv.id] = cv.linked_item_ids;
      });
      var s = function (k) {
        return mState.subCol[k] ? sv[mState.subCol[k]] || "" : "";
      };
      var sL = function (k) {
        return mState.subCol[k] ? sl[mState.subCol[k]] || [] : [];
      };
      var store = mStore(s("category"));

      if (store === "coItems") {
        var coIds = sL("callOffs");
        if (coIds.length) coIds.forEach(addCalloff);
        else
          pkg.coItems.push({
            ref: sub.name,
            title: s("title"),
            planned: mDate(s("calloffPlanned")) || plannedFinish,
            issued: null,
          });
        return;
      }

      var current = linked[sL("currentRevision")[0]];

      var historical = sL("revisionHistory")
        .map(function (id) {
          return linked[id];
        })
        .filter(Boolean);

      var recs = current
        ? current.history || [current]
        : historical.length
          ? historical[0].history || historical
          : [];
      var revs = recs
        .map(function (r, idx) {
          return mRevisionItem(r, sub.name, s("title"), idx);
        })
        .filter(function (r) {
          return !r._void;
        });

      if (!revs.length) {
        // No linked revision yet — use the subitem's own mirrors.
        revs = [
          {
            ref: sub.name,
            title: s("title"),
            rev: 0,
            rc: s("revisionCode"),
            planned: mDate(s("plannedIssue")), // no fallback: blank stays blank (shown as "Not set")
            issued: mDate(s("actualIssue")),
            cmtsBy: mDate(s("commentsReqd")),
            cmtsRec: null,
            statusRec: "",
            constructionIssued: null,
            constructionFlag: 0,
            itemType: "",
            nextRevPlanned: null,
          },
        ];
      }
      revs = mSortRevisionHistory(revs);
      revs.forEach(function (r, idx) {
        r.rev = idx;
        // No fallback to the package Planned Start: a revision without its own
        // Planned Issue Date is shown as "Not set" rather than a borrowed date.
        var next = revs[idx + 1];
        r.nextRevPlanned = next ? next.planned : null;
        delete r._void;
      });
      var history = revs.map(function (r) {
        return {
          rev: r.rev,
          rc: r.rc,
          planned: r.planned,
          statusRec: r.statusRec,
          issued: r.issued,
          cmtsRec: r.cmtsRec,
          constructionIssued: r.constructionIssued,
        };
      });
      mResolveReviewTimes(revs, name, sub.name);
      revs.forEach(function (r) {
        r.revisionHistory = history;
        pkg[store].push(r);
      });
    });
    L("callOffs").forEach(addCalloff);

    L("rfis").forEach(function (id) {
      var rec = linked[id];
      if (!rec) return;
      var raised = mDate(mPick(rec, ["date raised"]));
      var required = mDate(
        mPick(rec, ["response required", "date response required"]),
      );
      pkg.rfiItems.push({
        ref: rec.name,
        status:
          /closed/i.test(mPick(rec, ["status"])) ||
          /closed/i.test(mPick(rec, ["response status"]))
            ? "Closed"
            : mPick(rec, ["status"]),
        title: mPick(rec, ["rfi title"]),
        issued: raised || TODAY,
        required: required || (raised ? addWdays(raised, 5) : null),
        received: mDate(
          mPick(rec, ["response received", "date response received"]),
        ),
        type: "",
      });
    });

    mApplyPackageChain(pkg);
    data.pkgs[name] = pkg;
    var floatRaw = g("floatDays");
    mState.meta[name] = {
      stateLabel: g("state"),
      section: mSection(g("state")),
      float:
        floatRaw !== "" && !isNaN(Number(floatRaw)) ? Number(floatRaw) : null,
      leadKnown: leadKnown,
      // CHANGE 4: the board's Projected Finish Summary (latest date in the mirror), or null.
      boardProjected: (function () {
        var l = mDates(g("projectedFinishSummary"));
        return l.length
          ? new Date(
              Math.max.apply(
                null,
                l.map(function (x) {
                  return +x;
                }),
              ),
            )
          : null;
      })(),
      // DEBUG: raw board values, used only by the debug line under each bar
      dbg: {
        raw: {
          state: g("state"),
          float: floatRaw,
          plannedStart: g("plannedStart"),
          plannedFinish: g("plannedFinish"),
          critCO: g("criticalCalloff"),
          site: g("siteInstall"),
          lead: g("leadTime"),
          actualFinish: g("boardActualFinish"),
          projectedSummary: g("projectedFinishSummary"),
        },
        plannedStart: plannedStart,
        plannedFinish: plannedFinish,
        critCO: dbgCritBoard,
        site: site,
        leadBoard: dbgLeadBoard,
        leadProc: dbgLeadProc,
        leadUsed: lead,
      },
    };
  });

  // Apply known common references after all packages have been read.
  // Use the owning package's planned issue date for inherited submissions.
  mApplyEems03SharedTechnicalSubmittals(data);
  mApplyEems03ReportPlannedStarts(data);
  mApplyProjectSharedDesignLinks(data);
  Object.values(data.pkgs).forEach(mApplyPackageChain);

  mState.projects = Object.keys(projects).sort();
  // Project name: the selected project, or the only project on the board,
  // else the board name.
  data.projName =
    mState.projectFilter ||
    (mState.projects.length === 1 ? mState.projects[0] : mState.boardName);
  return data;
}

// =====================================================================
// OVERRIDES OF THE ORIGINAL ENGINE
// Item-level detail (deliverable cards, due pills, actions, comments)
// still comes from the original rules; the package-level verdict comes
// from the board.
// =====================================================================
var _origComputePackageTimeline = computePackageTimeline;

packageHasAnyTrackedItems = function () {
  return true;
};

// CHANGE 8: same completion test the timeline uses for its "Complete" label.
// Design counts as finished when every deliverable's effective live revision is
// complete - an unissued As-Built (e.g. AB01) after an approved revision does not
// keep it open. Plus every call-off placed.
function appPackageComplete(p, asOfDate) {
  var hasAnyRecords =
    ownItems(p.tsItems).length > 0 ||
    ownItems(p.dwItems).length > 0 ||
    ownItems(p.calcItems).length > 0 ||
    ownItems(p.smpItems).length > 0 ||
    (p.coItems || []).length > 0;
  if (!hasAnyRecords) return false;
  var live = getEffectiveLiveItems(
    deliverableItemsAsOf(p.tsItems, asOfDate),
  ).concat(
    getEffectiveLiveItems(deliverableItemsAsOf(p.dwItems, asOfDate)),
    getEffectiveLiveItems(deliverableItemsAsOf(p.calcItems, asOfDate)),
    getEffectiveLiveItems(deliverableItemsAsOf(p.smpItems, asOfDate)),
  );
  var designDone = live.every(function (it) {
    return isCompleteItem(it);
  });
  var co = calloffPlacementState(p, asOfDate);
  var coDone = !co.required || co.allPlaced;
  return designDone && coDone && !!packageActualFinishDate(p, asOfDate);
}

computeAssessedList = function (data, asOfDate) {
  return Object.values(data.pkgs).map(function (p) {
    var a = assess(p, asOfDate);
    a.pkg = p;
    var m = mState.meta[p.name] || {};
    // A board status alone is not evidence that the required work is complete.
    var complete = appPackageComplete(p, asOfDate);
    var tracked = [
      p.tsItems,
      p.dwItems,
      p.calcItems,
      p.smpItems,
      p.coItems,
    ].some(function (items) {
      return (items || []).length > 0;
    });
    a.dataIncomplete = !tracked || (m.section === "CLOSED" && !complete);
    a.closedByApp = m.section !== "CLOSED" && complete;
    a.isClosed = complete;
    if (m.section && m.section !== "CLOSED") a.section = m.section;
    if (m.float !== null && m.float !== undefined) a.minFloat = m.float;
    a.plannedNegFloat = m.leadKnown && m.float !== null && m.float < 0;
    a.boardMeta = m;
    return a;
  });
};

computePackageTimeline = function (a) {
  var res = _origComputePackageTimeline(a);
  var m = a.boardMeta || {};
  var tl = res.tl;
  if (a.isClosed) return res;
  if (!m.leadKnown) mNoLeadZones(a, res);
  if (a.dataIncomplete) {
    tl.floatLabel = "Data incomplete - verify package records";
    tl.floatColor = "neutral";
  } else if (m.float === null || m.float === undefined) {
    tl.floatLabel = "Float not available";
    tl.floatColor = "neutral";
  } else if (!m.leadKnown) {
    tl.floatLabel = m.float + "d to site install, lead time not set";
    tl.floatColor = "neutral";
  } else {
    tl.floatLabel =
      m.float < 0
        ? Math.abs(m.float) + "d past critical"
        : m.float + "d float remaining";
    tl.floatColor =
      a.section === "MIT"
        ? "var(--red)"
        : a.section === "CRIT"
          ? "var(--orange)"
          : a.section === "PAST"
            ? "var(--yellow-ink)"
            : a.section === "OK"
              ? "var(--green)"
              : "neutral";
  }
  return res;
};

// ---- Review times (Holden / Client) ---------------------------------
// Each revision carries its own Holden Review Time, Holden Review Time
// (Revision) and Client Review Time. A blank value falls back to the
// nearest earlier revision of the same deliverable, then any revision,
// then the defaults above (and the deliverable is listed in a note).
function mResolveReviewTimes(revs, pkgName, ref) {
  var missing = false;
  ["_H", "_Hrev", "_C"].forEach(function (k) {
    var anyVal = null;
    revs.forEach(function (r) {
      if (r[k] > 0 && anyVal === null) anyVal = r[k];
    });
    var last = null;
    revs.forEach(function (r) {
      if (r[k] > 0) last = r[k];
      else r[k] = last !== null ? last : anyVal;
    });
  });
  revs.forEach(function (r) {
    if (!(r._H > 0)) {
      r._H = M_DEF_H;
      missing = true;
    }
    if (!(r._Hrev > 0)) {
      r._Hrev = M_DEF_HREV;
      missing = true;
    }
    if (!(r._C > 0)) {
      r._C = M_DEF_C;
      missing = true;
    }
    r.revH = r._H;
    r.revHrev = r._Hrev;
    r.revC = r._C;
    delete r._H;
    delete r._Hrev;
    delete r._C;
  });
  if (missing) mState.missingReview.push({ pkg: pkgName, ref: ref });
}

// Full chain for a first issue = (Holden + Client) × 2, taken from each
// deliverable's current revision. The package uses its longest chain so
// the critical issue date is never optimistic.
function mApplyPackageChain(pkg) {
  var maxChain = 0,
    maxH = 0,
    maxHrev = 0,
    maxC = 0;
  ["tsItems", "dwItems", "calcItems", "smpItems"].forEach(function (store) {
    var byRef = {};
    pkg[store].forEach(function (it) {
      if (!byRef[it.ref] || it.rev > byRef[it.ref].rev) byRef[it.ref] = it;
    });
    Object.keys(byRef).forEach(function (ref) {
      var it = byRef[ref];
      maxChain = Math.max(maxChain, (it.revH + it.revC) * 2);
      maxH = Math.max(maxH, it.revH);
      maxHrev = Math.max(maxHrev, it.revHrev);
      maxC = Math.max(maxC, it.revC);
    });
  });
  if (!maxChain) {
    maxChain = (M_DEF_H + M_DEF_C) * 2;
    maxH = M_DEF_H;
    maxHrev = M_DEF_HREV;
    maxC = M_DEF_C;
  }
  pkg.chain = maxChain;
  pkg.approvalPeriod = maxC;
  pkg.firstRevPeriod = maxHrev;
  pkg.secondRevPeriod = maxH;
  pkg.critIssue = pkg.critCO ? addWdays(pkg.critCO, -maxChain) : null;
  ["techSub", "drawings", "calculations", "samples"].forEach(function (k) {
    pkg.criticalDates[k] = pkg.critIssue;
  });
}

// Working days of approval left on one deliverable, using its own
// review times (same structure as the original rules).
remainingApprovalForItem = function (it, p, asOfDate) {
  if (!it) return 0;
  if (isCompleteItem(it)) return 0;

  var H = it.revH || p.secondRevPeriod || M_DEF_H;
  var Hrev = it.revHrev || p.firstRevPeriod || M_DEF_HREV;
  var C = it.revC || p.approvalPeriod || M_DEF_C;
  var full = (H + C) * 2;
  var issuedDate = effectiveIssuedDate(it);

  if (!issuedDate) {
    return isReissue(it) ? Hrev + C : full;
  }
  if (it.cmtsBy && !it.cmtsRec) {
    var commentDays = wdays(asOfDate, it.cmtsBy);
    commentDays = commentDays !== null ? Math.max(0, commentDays) : C;
    return isFirstIssue(it) ? commentDays + Hrev + C : commentDays;
  }
  if (it.statusRec === "C" && it.cmtsRec) return Hrev + C;
  if (it.statusRec === "B") return Hrev;
  if (it.statusRec === "A" && constructionFlagOn(it.constructionFlag)) return 2;
  return full;
};

// Without a lead time the critical call-off is just the site install date,
// so a separate "critical" zone would be misleading. The span from planned
// call-off to site install is drawn as ONE colour — amber while the
// projection lands before site install, red once it doesn't — labelled
// "Lead time not available". The Critical CO marker is dropped.
function mNoLeadZones(a, res) {
  var tl = res.tl,
    p = a.pkg;
  if (!p.site) return;
  var pct = function (d) {
    return d
      ? clamp((wdays(tl.timelineStart, d) / tl.totalSpan) * 100, 0, 100)
      : 0;
  };
  var from = res.plannedFinish || res.planStart || tl.timelineStart;
  var fromPct = pct(from);
  var sitePct = pct(p.site);
  var late =
    (res.projectedFinish && res.projectedFinish > p.site) ||
    (!a.isClosed && TODAY > p.site);

  if (late) {
    tl.orangePct = 0;
    tl.redLeftPct = fromPct;
    tl.redPct = Math.max(0, 100 - fromPct);
  } else {
    tl.orangeLeftPct = fromPct;
    tl.orangePct = Math.max(0, sitePct - fromPct);
    tl.redPct = 0;
  }
  var left = late ? tl.redLeftPct : tl.orangeLeftPct;
  var width = late ? tl.redPct : tl.orangePct;
  tl.noLeadNote = width > 0 ? { left: left, width: width, late: late } : null;
  tl.programmeMarkers = tl.programmeMarkers.filter(function (mk) {
    return mk.cls !== "calloff";
  });
}

var _origRenderTimeline = renderTimeline;
renderTimeline = function (tl, hideFloatPill) {
  var html = _origRenderTimeline(tl, hideFloatPill);
  if (!tl.noLeadNote) return html;
  var n = tl.noLeadNote;
  var note =
    '<div class="tl-zone-note' +
    (n.late ? " late" : "") +
    '" style="left:' +
    n.left +
    "%;width:" +
    n.width +
    '%">Lead time not available</div>';
  var marker = 'class="tl-zones scaled tl-reveal">';
  var i = html.indexOf(marker);
  return i < 0
    ? html
    : html.slice(0, i + marker.length) + note + html.slice(i + marker.length);
};

// Drafting Plan packages get their own section after On Track.
var _origProjectReportBodyHtml = projectReportBodyHtml;
projectReportBodyHtml = function (
  mit,
  crit,
  past,
  ok,
  closedAssessed,
  assessed,
) {
  var draft = assessed
    .filter(function (a) {
      return !a.isClosed && a.section === "DRAFT";
    })
    .sort(compareDisplayAssessments);
  var h = '<div class="area-label">Open Packages</div>';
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
  if (draft.length) h += renderSection("Drafting Plan", "grey", draft, "DRAFT");
  h += renderClosedSection(closedAssessed);
  h += renderActions(assessed);
  return h;
};

// Week-on-week trend: the board has no history, so the view keeps its own
// daily snapshot of the four counts in monday storage.
var mHistory = {};
getSummaryCounts = function (data, asOfDate) {
  var key = null;
  Object.keys(mHistory).forEach(function (k) {
    if (new Date(k) <= asOfDate && (!key || k > key)) key = k;
  });
  return key ? mHistory[key] : null;
};
var _origUpdateSummaryComparison = updateSummaryComparison;
var mShowingCached = false; // report currently drawn from the saved copy
var mLastCounts = null;
updateSummaryComparison = function (current, previous) {
  mLastCounts = current;
  if (!previous) {
    ["sT1", "sT2", "sT3", "sT4"].forEach(function (id) {
      var el = document.getElementById(id);
      el.className = "sum-trend neutral";
      el.textContent = "";
    });
    mSaveSnapshot(current);
    return;
  }
  _origUpdateSummaryComparison(current, previous);
  mSaveSnapshot(current);
};
function mStorageKey() {
  return "summaryHistory:" + (mState.projectFilter || "all");
}
async function mLoadHistory() {
  mHistory = {};
  try {
    var r = await monday.storage.instance.getItem(mStorageKey());
    var v = r && r.data && r.data.value;
    if (v) mHistory = JSON.parse(v) || {};
  } catch (e) {
    /* storage unavailable — trend stays hidden */
  }
}
function mSaveSnapshot(counts) {
  if (mShowingCached) return; // trend history is only ever saved from fresh data
  try {
    var key =
      TODAY.getFullYear() +
      "-" +
      String(TODAY.getMonth() + 1).padStart(2, "0") +
      "-" +
      String(TODAY.getDate()).padStart(2, "0");
    mHistory[key] = counts;
    var keys = Object.keys(mHistory).sort();
    while (keys.length > 60) delete mHistory[keys.shift()];
    monday.storage.instance.setItem(mStorageKey(), JSON.stringify(mHistory));
  } catch (e) {
    /* ignore */
  }
}

function mRenderReviewTimeNote() {
  var old = document.getElementById("mReviewNote");
  if (old) old.remove();
  var list = mState.missingReview || [];
  if (!list.length) return;
  var legend = document.getElementById("timelineLegend");
  if (!legend) return;
  var pkgs = {};
  list.forEach(function (m) {
    pkgs[m.pkg] = true;
  });
  var el = document.createElement("details");
  el.id = "mReviewNote";
  el.className = "m-review-note";
  el.innerHTML =
    "<summary>" +
    list.length +
    " deliverable" +
    (list.length === 1 ? "" : "s") +
    " in " +
    Object.keys(pkgs).length +
    " package" +
    (Object.keys(pkgs).length === 1 ? "" : "s") +
    " have no review times on the board. Default times are used (Holden " +
    M_DEF_H +
    ", Holden revision " +
    M_DEF_HREV +
    ", Client " +
    M_DEF_C +
    " working days).</summary>" +
    "<ul>" +
    list
      .map(function (m) {
        return "<li>" + esc(m.pkg) + ": " + esc(m.ref) + "</li>";
      })
      .join("") +
    "</ul>";
  legend.parentNode.insertBefore(el, legend.nextSibling);
}

// The upload flow is not used inside monday.
processFile = function () {};

// =====================================================================
// BOOTSTRAP
// =====================================================================
function mRenderProjectOptions() {
  var sel = document.getElementById("projectFilter");
  if (!sel) return;
  var list = mState.projects || [];
  sel.innerHTML =
    '<option value="">All projects</option>' +
    list
      .map(function (n) {
        return '<option value="' + attr(n) + '">' + esc(n) + "</option>";
      })
      .join("");
  sel.value = mState.projectFilter;
  // CHANGE 12: always show the project filter ("All projects" + each project),
  // even when the board currently has a single project.
  sel.style.display = list.length >= 1 ? "" : "none";
}

async function mRender() {
  await mLoadHistory();
  var data = mBuildData();
  mRenderProjectOptions();
  renderReport(data, data.projName);
  mRenderReviewTimeNote();
  var titleEl = document.querySelector("#projInfo .proj-title");
  if (titleEl) titleEl.textContent = data.projName + " - Design Report";
  document.title = data.projName + " - Design Report";
  var details = document.querySelector("#projInfo .proj-details");
  if (details) {
    var dateText = TODAY.toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
    var showAll = !mState.projectFilter && (mState.projects || []).length > 1;
    details.innerHTML =
      "<span>Project report | " +
      esc(dateText) +
      (showAll ? " | All projects" : "") +
      "</span>";
  }
}

// =====================================================================
// SAVED COPY (instant display)
// The last successful load is kept in this browser (IndexedDB). On opening,
// the report is drawn from it straight away with an "Updating…" note, while
// fresh data loads from monday. The final view always comes from monday:
//  - fresh data identical  -> note disappears
//  - fresh data different  -> report redraws (or, if the user is already
//                             working in it, a button offers the update)
//  - fresh load fails      -> red note says the data is from the saved copy
// Set M_USE_SAVED_COPY = false to switch this off.
// =====================================================================
var M_USE_SAVED_COPY = true;
var M_CACHE_VERSION = 2; // invalidate copies without the stream date mappings
var M_CACHE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
var M_CACHE_DB = "holden-design-packages-report";

function mIdbOpen() {
  return new Promise(function (resolve, reject) {
    if (!window.indexedDB) return reject(new Error("IndexedDB unavailable"));
    var req = indexedDB.open(M_CACHE_DB, 1);
    req.onupgradeneeded = function () {
      req.result.createObjectStore("boards");
    };
    req.onsuccess = function () {
      resolve(req.result);
    };
    req.onerror = function () {
      reject(req.error);
    };
    req.onblocked = function () {
      reject(new Error("IndexedDB blocked"));
    };
  });
}
function mWithTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise(function (r) {
      setTimeout(function () {
        r(null);
      }, ms);
    }),
  ]);
}
async function mCacheRead(boardId) {
  try {
    var rec = await mWithTimeout(
      (async function () {
        var db = await mIdbOpen();
        try {
          return await new Promise(function (resolve, reject) {
            var r = db
              .transaction("boards", "readonly")
              .objectStore("boards")
              .get(String(boardId));
            r.onsuccess = function () {
              resolve(r.result || null);
            };
            r.onerror = function () {
              reject(r.error);
            };
          });
        } finally {
          db.close();
        }
      })(),
      1500,
    );
    if (!rec || rec.v !== M_CACHE_VERSION || !rec.raw || !rec.raw.items)
      return null;
    if (!(Date.now() - rec.savedAt < M_CACHE_MAX_AGE_MS)) return null;
    return rec;
  } catch (e) {
    return null; // no saved copy: normal load
  }
}
async function mCacheWrite(boardId, raw) {
  try {
    var db = await mIdbOpen();
    try {
      await new Promise(function (resolve, reject) {
        var tx = db.transaction("boards", "readwrite");
        tx.objectStore("boards").put(
          {
            v: M_CACHE_VERSION,
            savedAt: Date.now(),
            raw: raw,
            pkgCol: mState.pkgCol,
            subCol: mState.subCol,
            linkedColIds: mState.linkedColIds,
            boardName: mState.boardName,
          },
          String(boardId),
        );
        tx.oncomplete = resolve;
        tx.onerror = function () {
          reject(tx.error);
        };
        tx.onabort = function () {
          reject(tx.error);
        };
      });
    } finally {
      db.close();
    }
  } catch (e) {
    console.warn(
      "Couldn't save the report copy in this browser (instant display skipped next time):",
      e,
    );
  }
}
function mStableJson(o) {
  return JSON.stringify(o, function (k, v) {
    return v && typeof v === "object" && !Array.isArray(v)
      ? Object.keys(v)
          .sort()
          .reduce(function (a, k2) {
            a[k2] = v[k2];
            return a;
          }, {})
      : v;
  });
}

// Small note under the header.
var mFmtSaved = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
function mBanner(kind, savedAt, onClick) {
  var el = document.getElementById("mUpdateBanner");
  if (!kind) {
    if (el) el.remove();
    return;
  }
  if (!el) {
    el = document.createElement("div");
    el.id = "mUpdateBanner";
    el.setAttribute("role", "status");
    el.className = "m-update-banner no-pdf";
    document.body.appendChild(el);
  }
  var when = savedAt ? mFmtSaved.format(new Date(savedAt)) : "";
  el.setAttribute("data-kind", kind);
  if (kind === "updating") {
    el.innerHTML =
      '<span class="m-update-spin"></span>Updating from monday… showing data from ' +
      esc(when);
  } else if (kind === "ready") {
    el.innerHTML =
      'Newer data has loaded. <button type="button">Update view</button>';
  } else if (kind === "failed") {
    el.innerHTML =
      "Couldn’t load the latest data from monday. You are looking at saved data from " +
      esc(when) +
      '. <button type="button">Try again</button>';
  }
  var btn = el.querySelector("button");
  if (btn && onClick) btn.addEventListener("click", onClick);
}

// Has the user started working in the report since it was drawn?
var mUserBusy = false;
function mWatchUserActivity() {
  mUserBusy = false;
  ["pointerdown", "keydown", "wheel", "touchstart"].forEach(function (ev) {
    document.addEventListener(
      ev,
      function (e) {
        if (e.target && e.target.closest && e.target.closest("#mUpdateBanner"))
          return;
        mUserBusy = true;
      },
      { capture: true, once: true },
    );
  });
}

var mPendingRaw = null;
var mLastFreshAt = null; // when the visible data last came fresh from monday
async function mApplyFresh(raw) {
  mLastFreshAt = Date.now();
  mState.raw = raw;
  mPendingRaw = null;
  mShowingCached = false;
  await mRender();
  mBanner(null);
}

var mLoading = false;
// opts.refresh: the Refresh button (keep the current view, then always update it).
async function loadFromMonday(opts) {
  if (mLoading) return;
  mLoading = true;
  var refresh = !!(opts && opts.refresh && mState.raw);
  var cached = null;
  var tStart = performance.now(),
    callsBefore = mApiStats.calls,
    shownMs = null;
  try {
    TODAY = new Date();
    TODAY.setHours(0, 0, 0, 0);
    var ctx = await monday.get("context");
    var boardId =
      ctx && ctx.data && (ctx.data.boardId || (ctx.data.boardIds || [])[0]);
    if (!boardId) {
      var setupErr = new Error(
        "This view needs to be added to a board (no board id in context).",
      );
      setupErr.reported = true; // a setup message for whoever adds the view, not an app fault: don't alert
      throw setupErr;
    }
    boardId = String(boardId);

    if (!refresh && M_USE_SAVED_COPY) cached = await mCacheRead(boardId);
    if (cached) {
      // 1. Draw the saved copy straight away.
      mState.raw = cached.raw;
      mState.pkgCol = cached.pkgCol || {};
      mState.subCol = cached.subCol || {};
      mState.linkedColIds = cached.linkedColIds || [];
      mState.boardName = cached.boardName || "";
      mShowingCached = true;
      await mRender();
      shownMs = Math.round(performance.now() - tStart);
      mBanner("updating", cached.savedAt);
      mWatchUserActivity();
    } else if (refresh) {
      mBanner("updating", mLastFreshAt);
      mUserBusy = true; // they asked for it: update when ready
    } else {
      mResetProgress();
      mProgress(0.01);
    }

    // 2. Fresh data from monday.
    mBackgroundLoad = !!(cached || refresh);
    var raw = await mFetch(boardId);
    mBackgroundLoad = false;
    var tFetched = performance.now();
    mCacheWrite(boardId, raw); // no need to wait

    // 3. Show it.
    var outcome;
    if (cached && mStableJson(raw) === mStableJson(cached.raw)) {
      mState.raw = raw;
      mShowingCached = false;
      mLastFreshAt = Date.now();
      mBanner(null);
      if (mLastCounts) mSaveSnapshot(mLastCounts); // trend from confirmed-fresh data
      outcome = "saved copy was up to date";
    } else if (cached && mUserBusy) {
      mPendingRaw = raw;
      mShowingCached = true;
      mBanner("ready", null, function () {
        mApplyFresh(mPendingRaw);
      });
      outcome = "newer data ready (user was busy, offered button)";
    } else {
      await mApplyFresh(raw);
      outcome = cached ? "redrawn with newer data" : "fresh load";
    }

    try {
      console.info("[Load timing]", {
        mode: M_FETCH_MODE,
        shownFromSavedCopyMs: shownMs,
        fetchMs: Math.round(tFetched - tStart),
        totalMs: Math.round(performance.now() - tStart),
        requests: mApiStats.calls - callsBefore,
        packages: raw.items.length,
        linkedItems: Object.keys(raw.linked).length,
        outcome: outcome,
      });
    } catch (e) {
      /* diagnostics only */
    }
  } catch (err) {
    mBackgroundLoad = false;
    console.error(err);
    AM.reportLoadFailure(err, "Couldn't load report");
    if (cached || refresh) {
      // Keep the visible report, but say plainly it isn't the latest.
      mShowingCached = true;
      mBanner("failed", cached ? cached.savedAt : mLastFreshAt, function () {
        mBanner(null);
        loadFromMonday();
      });
    } else {
      mShowError(
        err && err.message ? err.message : String(err),
        (err && err.stack) || String(err),
      );
    }
  } finally {
    mLoading = false;
  }
}

document.getElementById("refreshBtn").addEventListener("click", function () {
  loadFromMonday({ refresh: true });
});
document
  .getElementById("projectFilter")
  .addEventListener("change", function (e) {
    mState.projectFilter = e.target.value;
    if (mState.raw) mRender();
  });

var mLoadedOnce = false;
monday.listen("context", function () {
  if (mLoadedOnce) return;
  mLoadedOnce = true;
  loadFromMonday();
});

// =====================================================================
// DEBUG LINE (draft only)
// Shows, under each package bar, the raw board values next to what the
// app actually drew, and flags every place where the two differ.
// Set DEBUG_LINES = false (or delete this block) before going live.
// =====================================================================
var DEBUG_LINES = false;

(function () {
  if (!DEBUG_LINES) return;

  var css =
    ".dbg{margin-top:6px;padding:6px 8px;border:1px dashed #94a3b8;border-radius:6px;background:#f8fafc;font-size:11px;line-height:1.45;color:#334155;cursor:auto;font-variant-numeric:tabular-nums}" +
    ".dbg-row{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline}" +
    ".dbg-row+.dbg-row{margin-top:3px}" +
    ".dbg-h{font-weight:700;min-width:52px;color:#0f172a}" +
    ".dbg-k{color:#64748b}" +
    ".dbg-v{font-weight:600;color:#0f172a}" +
    ".dbg-raw{color:#94a3b8;font-weight:400}" +
    ".dbg-flag{padding:1px 6px;border-radius:4px;background:#fee2e2;color:#991b1b;font-weight:600}" +
    ".dbg-ok{padding:1px 6px;border-radius:4px;background:#dcfce7;color:#166534;font-weight:600}" +
    ".dbg-bars{position:relative;margin-top:6px}" +
    ".dbg-bar{position:relative;height:10px;border-radius:5px;background:#e8edf2;margin-top:16px}" +
    ".dbg-bar-fill{position:absolute;top:0;height:100%;border-radius:5px}" +
    ".dbg-bar-fill.app{background:#9ca3af}" +
    ".dbg-bar-fill.board{background:#7c3aed}" +
    ".dbg-bar-lbl{position:absolute;bottom:12px;font-size:10px;font-weight:600;white-space:nowrap;color:#334155}" +
    ".dbg-crit{position:absolute;top:-3px;bottom:-3px;width:2px;background:#c62828}" +
    ".dbg-info{padding:1px 6px;border-radius:4px;background:#e0f2fe;color:#075985;font-weight:600}";
  var st = document.createElement("style");
  st.textContent = css;
  document.head.appendChild(st);

  function d(x) {
    return x ? fmt(x) + " " + x.getFullYear() : "blank";
  }
  function same(a, b) {
    return (!a && !b) || (a && b && +a === +b);
  }
  function num(x) {
    return x === null || x === undefined ? "blank" : String(x);
  }
  function cell(k, v, raw) {
    var r =
      raw !== undefined && raw !== null && String(raw) !== String(v)
        ? ' <span class="dbg-raw">(board text: "' + esc(raw || "") + '")</span>'
        : "";
    return (
      '<span><span class="dbg-k">' +
      k +
      ':</span> <span class="dbg-v">' +
      esc(v) +
      "</span>" +
      r +
      "</span>"
    );
  }
  function stateName(sec) {
    return (
      {
        MIT: "Mitigation",
        CRIT: "Approaching",
        PAST: "Past Planned",
        OK: "On Track",
        DRAFT: "Draft",
        CLOSED: "Closed",
      }[sec] || "unknown"
    );
  }

  // Lets the debug bar widen the timeline so the board finish is never clipped.
  var _prevBuild = buildTimelineModel;
  buildTimelineModel = function (cfg) {
    if (window.__dbgExtraDate)
      cfg = Object.assign({}, cfg, { debugExtra: window.__dbgExtraDate });
    return _prevBuild(cfg);
  };

  // Board finish, exactly as the board / n8n work it out:
  // latest date in the "Actual Finish" mirror, else Planned Finish.
  function boardFinishOf(b) {
    // Matches the board's Effective Finish Date since Change 2.
    var list = mDates(b.raw.projectedSummary);
    if (list.length) {
      return {
        date: new Date(
          Math.max.apply(
            null,
            list.map(function (x) {
              return +x;
            }),
          ),
        ),
        src: "Projected Finish Summary",
      };
    }
    return {
      date: b.plannedFinish,
      src: "Planned Finish (Projected Finish Summary blank)",
    };
  }

  var _prevCompute = computePackageTimeline;
  computePackageTimeline = function (a) {
    var m0 = a.boardMeta || {};
    var bf = m0.dbg && !a.isClosed ? boardFinishOf(m0.dbg) : null;
    window.__dbgExtraDate = bf ? bf.date : null;
    var res;
    try {
      res = _prevCompute(a);
    } finally {
      window.__dbgExtraDate = null;
    }
    var m = m0;
    var b = m.dbg;
    if (!b || a.isClosed) return res;
    var p = a.pkg;

    var proj = res.projectedFinish;
    var crit = p.critCO;
    var gapWd = proj && crit ? wdays(proj, crit) : null;
    var gapCal = proj && crit ? calDays(proj, crit) : null;
    var critTodayWd = crit ? wdays(TODAY, crit) : null;
    var critTodayCal = crit ? calDays(TODAY, crit) : null;

    // What the bars on screen imply, using the same thresholds as the sections.
    var barSec = null;
    if (proj && crit && proj > crit) barSec = "MIT";
    else if (gapWd !== null && gapWd <= 5) barSec = "CRIT";
    else if (proj && res.plannedFinish && proj > res.plannedFinish)
      barSec = "PAST";
    else if (proj) barSec = "OK";

    var flags = [];
    var notes = [];

    var missingCols = Object.keys(M_PKG_COLS).filter(function (k) {
      return !mState.pkgCol[k];
    });
    if (missingCols.length)
      flags.push("Board column not found: " + missingCols.join(", "));

    if (!same(b.critCO, crit)) {
      flags.push(
        "Critical CO: board " +
          d(b.critCO) +
          ", bar uses " +
          d(crit) +
          " (app recalculated as Site − lead time)",
      );
    }
    if (b.leadProc && b.leadProc !== b.leadBoard) {
      flags.push(
        "Lead time: board " +
          num(b.leadBoard) +
          ", Procurement " +
          b.leadProc +
          ", app used " +
          num(b.leadUsed),
      );
    }
    if (!m.leadKnown)
      notes.push("No lead time, so zones are drawn to Site Install");
    if (!same(b.plannedStart, res.planStart)) {
      flags.push(
        "Plan start: board " +
          d(b.plannedStart) +
          ", bar uses " +
          d(res.planStart),
      );
    }
    if (!same(b.plannedFinish, res.plannedFinish)) {
      flags.push(
        "Planned finish: board " +
          d(b.plannedFinish) +
          ", bar uses " +
          d(res.plannedFinish),
      );
    }
    if (m.float === null || m.float === undefined) {
      flags.push(
        'Float not a number on the board ("' + (b.raw.float || "") + '")',
      );
    } else if (gapWd !== null && m.float !== gapWd) {
      flags.push(
        "Float: board " +
          m.float +
          "d, bar gap " +
          gapWd +
          " wd (difference " +
          (m.float - gapWd) +
          ")",
      );
    }
    if (m.section && barSec && m.section !== barSec && m.section !== "DRAFT") {
      flags.push(
        "State: board " +
          stateName(m.section) +
          ", bars look like " +
          stateName(barSec),
      );
    }
    if (!m.section)
      flags.push(
        'Package State not recognised ("' + (b.raw.state || "") + '")',
      );

    // ---- Two comparison bars, on the same scale as the timeline above ----
    var tl = res.tl;
    var pct = function (x) {
      return x
        ? clamp((wdays(tl.timelineStart, x) / tl.totalSpan) * 100, 0, 100)
        : 0;
    };
    function bar(cls, from, to, label) {
      var l = pct(from),
        r = pct(to),
        w = Math.max(r - l, 0.6);
      var lblPos = r > 75 ? "right:" + (100 - r) + "%" : "left:" + l + "%";
      return (
        '<div class="dbg-bar">' +
        '<div class="dbg-bar-fill ' +
        cls +
        '" style="left:' +
        l +
        "%;width:" +
        w +
        '%"></div>' +
        (crit
          ? '<div class="dbg-crit" style="left:' +
            pct(crit) +
            '%" title="Critical CO"></div>'
          : "") +
        '<div class="dbg-bar-lbl" style="' +
        lblPos +
        '">' +
        esc(label) +
        "</div></div>"
      );
    }
    var appFrom =
      res.projectedFinish && res.planStart && res.planStart < TODAY
        ? TODAY
        : res.planStart;
    var bars =
      '<div class="dbg-bars" onclick="event.stopPropagation()">' +
      bar(
        "app",
        appFrom,
        proj,
        "App projected finish (from today): " +
          d(proj) +
          (gapWd !== null ? "  |  float " + gapWd + " wd" : ""),
      ) +
      bar(
        "board",
        b.plannedStart || res.planStart,
        bf.date,
        "Board finish: " +
          d(bf.date) +
          "  |  board float " +
          num(m.float) +
          "  |  from " +
          bf.src,
      ) +
      "</div>";

    var h = bars + '<div class="dbg" onclick="event.stopPropagation()">';

    h +=
      '<div class="dbg-row"><span class="dbg-h">Board</span>' +
      cell("State", b.raw.state || "blank") +
      cell("Float", num(m.float), b.raw.float) +
      cell("Planned start", d(b.plannedStart), b.raw.plannedStart) +
      cell("Planned finish", d(b.plannedFinish), b.raw.plannedFinish) +
      cell("Critical CO", d(b.critCO), b.raw.critCO) +
      cell("Site", d(b.site), b.raw.site) +
      cell("Lead", num(b.leadBoard)) +
      cell("Actual Finish (mirror)", b.raw.actualFinish || "blank") +
      cell("Projected Finish Summary", b.raw.projectedSummary || "blank") +
      cell("Board finish used", d(bf.date)) +
      "</div>";

    h +=
      '<div class="dbg-row"><span class="dbg-h">Bar</span>' +
      cell("Plan start", d(res.planStart)) +
      cell("Planned finish", d(res.plannedFinish)) +
      cell("Critical CO", d(crit)) +
      cell("Projected finish (grey)", d(proj)) +
      cell("Approval days left", num(a.remainingApprovalDays)) +
      cell(
        "Grey end → Critical CO",
        gapWd === null ? "n/a" : gapWd + " wd / " + gapCal + " cal",
      ) +
      cell(
        "Today → Critical CO",
        critTodayWd === null
          ? "n/a"
          : critTodayWd + " wd / " + critTodayCal + " cal",
      ) +
      "</div>";

    h += '<div class="dbg-row"><span class="dbg-h">Checks</span>';
    if (!flags.length) h += '<span class="dbg-ok">Board and bar agree</span>';
    flags.forEach(function (f) {
      h += '<span class="dbg-flag">' + esc(f) + "</span>";
    });
    notes.forEach(function (n) {
      h += '<span class="dbg-info">' + esc(n) + "</span>";
    });
    h += "</div></div>";

    res.tl.debugHtml = h;
    return res;
  };

  var _prevRender = renderTimeline;
  renderTimeline = function (tl, hideFloatPill) {
    var html = _prevRender(tl, hideFloatPill);
    if (!tl.debugHtml) return html;
    var i = html.lastIndexOf("</div>");
    return i < 0
      ? html + tl.debugHtml
      : html.slice(0, i) + tl.debugHtml + html.slice(i);
  };
})();

// =====================================================================
// PERF: each package's timeline was computed three times per render
// (project row, client Gantt scale, client Gantt row). Cache it per
// assessment for the current day. Defined last so it wraps every override
// above, including the debug one.
// =====================================================================
(function () {
  var uncached = computePackageTimeline;
  var cache = new WeakMap();
  computePackageTimeline = function (a) {
    if (!a || typeof a !== "object") return uncached(a);
    var key = TODAY.getTime();
    var hit = cache.get(a);
    if (hit && hit.today === key) return hit.res;
    var res = uncached(a);
    cache.set(a, { today: key, res: res });
    return res;
  };
})();

// =====================================================================
// DIAGNOSTICS: compare fetch methods on the live board (read-only).
// In DevTools, pick the app frame and run:  mCompareFetchModes()
// It loads the board with each method, checks every method returns exactly
// the same data as the original, prints the times, then redraws the report.
// To try a method for the rest of the session:  M_FETCH_MODE = "flat"; loadFromMonday()
// =====================================================================
window.mCompareFetchModes = async function (modes) {
  modes = modes || ["sequential", "parallel", "parallel+dedupe"];
  var keepDedupe = M_LINKED_DEDUPE,
    keepSaved = M_USE_SAVED_COPY;
  var ctx = await monday.get("context");
  var boardId = String(ctx.data.boardId || (ctx.data.boardIds || [])[0]);
  var keep = M_FETCH_MODE;
  function stable(o) {
    return JSON.stringify(o, function (k, v) {
      return v && typeof v === "object" && !Array.isArray(v)
        ? Object.keys(v)
            .sort()
            .reduce(function (a, k2) {
              a[k2] = v[k2];
              return a;
            }, {})
        : v;
    });
  }
  var rows = [],
    reference = null,
    lastRaw = null;
  var warn = console.warn,
    warnings = [];
  console.warn = function () {
    warnings.push([].slice.call(arguments).join(" "));
    warn.apply(console, arguments);
  };
  try {
    for (var i = 0; i < modes.length; i++) {
      M_FETCH_MODE = modes[i].split("+")[0];
      M_LINKED_DEDUPE = /\+dedupe/.test(modes[i]);
      warnings = [];
      mResetProgress();
      var c0 = mApiStats.calls,
        t0 = performance.now();
      var raw = await mFetch(boardId);
      var ms = Math.round(performance.now() - t0);
      var text = stable(raw);
      if (modes[i] === "sequential" || reference === null) reference = text;
      rows.push({
        method: modes[i],
        fetchMs: ms,
        requests: mApiStats.calls - c0,
        packages: raw.items.length,
        subitems: raw.items.reduce(function (n, it) {
          return n + (it.subitems || []).length;
        }, 0),
        linkedItems: Object.keys(raw.linked).length,
        revisionsWithHistory: Object.keys(raw.linked).filter(function (k) {
          return raw.linked[k].history;
        }).length,
        distinctDeliverables: Object.keys(
          Object.keys(raw.linked).reduce(function (a, k) {
            var h = raw.linked[k].history;
            if (h)
              a[
                h
                  .map(function (x) {
                    return x.id;
                  })
                  .join(",")
              ] = 1;
            return a;
          }, {}),
        ).length,
        sameDataAsOriginal: text === reference ? "YES" : "NO - DIFFERENT",
        fellBackToOriginal: warnings.some(function (w) {
          return /fetch failed/i.test(w);
        })
          ? "yes"
          : "no",
      });
      lastRaw = raw;
    }
  } finally {
    console.warn = warn;
    M_FETCH_MODE = keep;
    M_LINKED_DEDUPE = keepDedupe;
    M_USE_SAVED_COPY = keepSaved;
  }
  console.table(rows);
  mState.raw = lastRaw;
  await mRender();
  return rows;
};
