const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

const readSource = name => fs.readFileSync(path.join(__dirname, "..", name), "utf8");
const clone = value => value === undefined ? undefined : structuredClone(value);

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function storage(initial = {}, onSet = async () => {}) {
  let data = clone(initial);
  return {
    get data() { return clone(data); },
    async get(keys) {
      const names = Array.isArray(keys) ? keys : [keys];
      return Object.fromEntries(names.map(key => [key, clone(data[key])]));
    },
    async set(value) {
      await onSet(clone(value));
      Object.assign(data, clone(value));
    },
    async remove(keys) { for (const key of [keys].flat()) delete data[key]; },
    async clear() { data = {}; }
  };
}

function collectionPage({ count = 0, total = null, next = null, text = "", title = "豆瓣电影", firstId = 1, dates = [] } = {}) {
  const items = Array.from({ length: count }, (_, index) => ({
    querySelector(selector) {
      if (selector.includes("/subject/")) return {
        href: `https://movie.douban.com/subject/${firstId + index}/`, textContent: `片名 ${firstId + index} / Film ${firstId + index}`
      };
      if (selector === ".date") return { textContent: dates[index] ?? "2025-07-01" };
      if (selector === ".intro") return { textContent: "2000 / 剧情" };
      if (selector === ".tags") return { textContent: "标签：剧情 经典" };
      return null;
    },
    querySelectorAll() { return []; }
  }));
  return {
    title,
    body: { textContent: text },
    querySelector(selector) {
      if (selector === ".subject-num") return total === null ? null : { textContent: `(${total})` };
      if (selector === "#content") return { textContent: text };
      if (selector.includes(".next") && next !== null) return { href: `https://movie.douban.com/mine?start=${next}` };
      return null;
    },
    querySelectorAll(selector) { return selector.includes(".item") ? items : []; }
  };
}

function contentHarness({ pages = {}, initial = {}, onSet, fetchImpl, cookie = 'dbcl2="123:token"' } = {}) {
  const local = storage(initial, onSet);
  const downloads = [];
  const timers = new Map();
  let messageListener;
  let timerId = 0;
  class TestURL extends URL {
    static createObjectURL() { return "blob:fixture"; }
    static revokeObjectURL() {}
  }
  const context = vm.createContext({
    console, URL: TestURL, AbortController, DOMException, Blob, TextEncoder,
    setTimeout(callback, milliseconds) {
      const id = ++timerId;
      timers.set(id, { callback, milliseconds });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    setInterval, clearInterval,
    location: { origin: "https://movie.douban.com", pathname: "/people/someone-else/collect" },
    document: {
      cookie,
      documentElement: { appendChild() {} },
      createElement() { return { style: {}, click() { downloads.push(this.download); }, remove() {} }; }
    },
    DOMParser: class {
      parseFromString(key) {
        assert.ok(pages[key], `Unknown page fixture: ${key}`);
        return pages[key];
      }
    },
    chrome: { runtime: { onMessage: { addListener(callback) { messageListener = callback; } } }, storage: { local } },
    fetch: fetchImpl || (async value => {
      const url = new URL(value);
      const status = url.searchParams.get("status") || url.pathname.split("/").filter(Boolean).at(-1);
      return { ok: true, status: 200, url: url.href, async text() { return `${status}:${url.searchParams.get("start") || 0}`; } };
    })
  });
  vm.runInContext(readSource("parser-utils.js"), context);
  vm.runInContext(readSource("content.js"), context);
  context.cancellableDelay = async job => context.ensureNotCancelled(job);
  return {
    context, local, downloads, timers,
    send(message) { return new Promise(resolve => messageListener(message, {}, resolve)); },
    waitJob() { return vm.runInContext("currentJob.task", context); }
  };
}

const exportOptions = { userId: "123", tabId: 10, statuses: ["collect"], format: "letterboxd" };

test("account detection ignores the viewed profile and uses the authenticated cookie", async () => {
  const harness = contentHarness({ fetchImpl: () => { throw new Error("Unnecessary request"); } });
  assert.equal(await harness.context.detectUserId(), "123");
});

test("account detection uses /mine or its own-account fallback, never the viewed profile", async () => {
  const mine = contentHarness({ cookie: "", fetchImpl: async () => ({ ok: true, url: "https://movie.douban.com/people/my-account/collect" }) });
  assert.equal(await mine.context.detectUserId(), "my-account");
  const offline = contentHarness({ cookie: "", fetchImpl: async () => { throw new Error("offline"); } });
  assert.equal(await offline.context.detectUserId(), "__mine__");
});

test("empty lists are recognized, but a count of 10 and unrelated missing text are not empty", async () => {
  const harness = contentHarness({ pages: { "collect:0": collectionPage({ total: 0 }) } });
  const page = await harness.context.fetchCollectionPage(harness.context.createJob(exportOptions), "123", "collect", 0);
  assert.equal(page.empty, true);
  assert.equal(harness.context.isClearlyEmpty(collectionPage({ text: "共 10 条记录" })), false);
  assert.equal(harness.context.isClearlyEmpty(collectionPage({ text: "还没有评分信息" })), false);
});

test("an unrecognized later page cannot silently terminate an export", async () => {
  for (const page of [collectionPage(), collectionPage({ total: 20, text: "暂无记录" })]) {
    const harness = contentHarness({ pages: { "collect:15": page } });
    await assert.rejects(harness.context.fetchCollectionPage(harness.context.createJob(exportOptions), "123", "collect", 15), /第 2 页暂时无法识别/);
  }
});

test("body-read timeout keeps the request abortable until the body finishes, and is retried automatically", async () => {
  let reading = deferred();
  let signal;
  let attempts = 0;
  const harness = contentHarness({ fetchImpl: async (_url, options) => {
    signal = options.signal;
    attempts += 1;
    return { ok: true, status: 200, url: "https://movie.douban.com/mine", text() {
      reading.resolve();
      return new Promise((_, reject) => signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true }));
    } };
  } });
  const job = harness.context.createJob(exportOptions);
  const request = harness.context.fetchCollectionPage(job, "123", "collect", 0);
  const rejected = assert.rejects(request, /响应超时/);
  const maxAttempts = vm.runInContext("FETCH_RETRY_DELAYS_MS.length", harness.context) + 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    await reading.promise;
    reading = deferred();
    const timeout = [...harness.timers.entries()].reverse().find(([, timer]) => timer.milliseconds === 30000);
    harness.timers.delete(timeout[0]);
    timeout[1].callback();
  }
  await rejected;
  assert.equal(attempts, maxAttempts);
  assert.equal(signal.aborted, true);
  assert.equal(job.abortController, null);
});

test("login expiry is reported on a later page and a review mentioning captcha remains valid", async () => {
  const login = contentHarness({ pages: { "collect:15": collectionPage({ title: "登录豆瓣" }) } });
  await assert.rejects(login.context.fetchCollectionPage(login.context.createJob(exportOptions), "123", "collect", 15), /登录状态已失效/);
  const review = contentHarness({ pages: { captcha: collectionPage({ count: 1, total: 1 }) }, fetchImpl: async () => ({
    ok: true, status: 200, url: "https://movie.douban.com/mine", text: async () => "captcha"
  }) });
  const page = await review.context.fetchCollectionPage(review.context.createJob(exportOptions), "123", "collect", 0);
  assert.equal(page.records.length, 1);
});

test("an empty viewing list is skipped while watched and watchlist files are generated", async () => {
  const harness = contentHarness({ pages: {
    "collect:0": collectionPage({ count: 2, total: 2 }),
    "wish:0": collectionPage({ count: 1, total: 1 }),
    "do:0": collectionPage({ total: 0 })
  } });
  assert.equal((await harness.send({ type: "START_EXPORT", options: { ...exportOptions, statuses: ["collect", "wish", "do"] } })).ok, true);
  await harness.waitJob();
  assert.equal(harness.local.data.exportState.status, "complete");
  assert.equal(harness.local.data.exportState.recordCount, 3);
  assert.equal(harness.downloads.length, 2);
  assert.deepEqual(harness.local.data.exportState.letterboxdTargets, ["account", "watchlist"]);
  assert.equal(harness.local.data.exportDraft, undefined);
});

test("an error retains pagination progress and retry resumes without duplicate rows", async () => {
  const pages = { "collect:0": collectionPage({ count: 15, total: 16, next: 15 }), "collect:15": collectionPage() };
  const harness = contentHarness({ pages });
  await harness.send({ type: "START_EXPORT", options: exportOptions });
  await harness.waitJob();
  assert.equal(harness.local.data.exportState.status, "error");
  assert.equal(harness.local.data.exportDraft.records.length, 15);
  assert.equal(harness.local.data.exportDraft.nextStarts.collect, 15);
  pages["collect:15"] = collectionPage({ count: 1, total: 16, firstId: 16 });
  await harness.send({ type: "START_EXPORT", options: { ...exportOptions, resume: true } });
  await harness.waitJob();
  assert.equal(harness.local.data.exportState.status, "complete");
  assert.equal(harness.local.data.exportState.recordCount, 16);
  assert.equal(harness.downloads.length, 1);
});

test("reset waits for an in-flight storage write and leaves no state or future downloads", async () => {
  const writing = deferred();
  const allowWrite = deferred();
  const harness = contentHarness({ pages: { "collect:0": collectionPage({ count: 1, total: 1 }) }, onSet: async value => {
    if (value.exportDraft?.records.length === 1) { writing.resolve(); await allowWrite.promise; }
  } });
  await harness.send({ type: "START_EXPORT", options: exportOptions });
  await writing.promise;
  let resetFinished = false;
  const reset = harness.send({ type: "RESET_EXPORT_DATA" }).then(response => { resetFinished = true; return response; });
  await Promise.resolve();
  assert.equal(resetFinished, false);
  assert.equal((await harness.send({ type: "START_EXPORT", options: exportOptions })).ok, false);
  allowWrite.resolve();
  assert.equal((await reset).ok, true);
  assert.deepEqual(harness.local.data, {});
  assert.equal(harness.downloads.length, 0);
  assert.equal((await harness.send({ type: "PING" })).running, false);
});

test("a new task cannot start until the previous error state is saved", async () => {
  const savingError = deferred();
  const allowSave = deferred();
  const harness = contentHarness({ pages: { "collect:0": collectionPage() }, onSet: async value => {
    if (value.exportState?.status === "error") { savingError.resolve(); await allowSave.promise; }
  } });
  await harness.send({ type: "START_EXPORT", options: exportOptions });
  await savingError.promise;
  assert.equal((await harness.send({ type: "START_EXPORT", options: exportOptions })).ok, false);
  allowSave.resolve();
  await harness.waitJob();
  assert.equal((await harness.send({ type: "PING" })).running, false);
});

test("reset cancels a compatibility request and blocks an overlapping export", async () => {
  const requested = deferred();
  const harness = contentHarness({ fetchImpl: async (_url, options) => {
    requested.resolve();
    return new Promise((_, reject) => options.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true }));
  } });
  const checking = harness.send({ type: "CHECK_STRUCTURE", options: exportOptions });
  await requested.promise;
  assert.equal((await harness.send({ type: "START_EXPORT", options: exportOptions })).ok, false);
  const reset = harness.send({ type: "RESET_EXPORT_DATA" });
  assert.equal((await checking).ok, false);
  assert.equal((await reset).ok, true);
  assert.deepEqual(harness.local.data, {});
});

test("reset between split downloads stops the remaining files", async () => {
  const records = Array.from({ length: 1501 }, (_, index) => ({ status: "collect", title: `Film ${index}`, subjectId: String(index) }));
  const harness = contentHarness({ initial: { exportDraft: {
    version: 2, userId: "123", statuses: ["collect"], format: "letterboxd", dateFilter: null,
    records, completedStatuses: ["collect"], nextStarts: {}, totals: { collect: records.length }
  } } });
  let reset;
  const createAnchor = harness.context.document.createElement;
  harness.context.document.createElement = () => {
    const anchor = createAnchor();
    const click = anchor.click;
    anchor.click = function clickAndReset() {
      click.call(this);
      reset = harness.send({ type: "RESET_EXPORT_DATA" });
    };
    return anchor;
  };
  await harness.send({ type: "START_EXPORT", options: { ...exportOptions, resume: true } });
  await harness.waitJob();
  assert.equal((await reset).ok, true);
  assert.equal(harness.downloads.length, 1);
  assert.deepEqual(harness.local.data, {});
});

test("missing dates on the last page cannot falsely prove the whole date range is outside", async () => {
  const harness = contentHarness({ pages: {
    "collect:0": collectionPage({ count: 15, total: 30, next: 15, dates: Array(15).fill("2026-01-01") }),
    "collect:15": collectionPage({ count: 15, total: 30, dates: Array(15).fill("") })
  } });
  const job = harness.context.createJob({ ...exportOptions, dateFilter: { year: 2024, month: 0 } });
  const bounds = await harness.context.inspectDateBounds(job, "123", "collect", job.options.dateFilter, 3200);
  assert.equal(bounds.complete, false);
  assert.equal(bounds.outside, "");
});

test("Letterboxd parts retain headers, every row, and accurate UTF-8 byte counts", () => {
  const harness = contentHarness();
  const records = Array.from({ length: 2001 }, (_, index) => ({ title: `电影 ${index}`, comment: "带引号的短评：\"喜欢\"", tags: "剧情 经典" }));
  const parts = harness.context.splitLetterboxdCsv(records);
  assert.deepEqual(Array.from(parts, part => part.recordCount), [1500, 501]);
  for (const part of parts) {
    assert.equal(part.bytes, new TextEncoder().encode(`\uFEFF${part.content}`).length);
    assert.ok(part.bytes <= 800000);
    assert.ok(part.content.startsWith("Title,Year,Rating10,WatchedDate,Tags,Review\r\n"));
  }
  const smallParts = harness.context.splitLetterboxdCsv(records.slice(0, 20), "account", 220, 1500);
  assert.equal(smallParts.reduce((sum, part) => sum + part.recordCount, 0), 20);
  assert.ok(smallParts.every(part => part.bytes <= 220));
  assert.equal(records[0].tags, "剧情 经典");
});

function popupHarness({ initial = {}, active = 10, tabs = [{ id: 10, url: "https://movie.douban.com/", title: "豆瓣" }], sendMessage } = {}) {
  const local = storage(initial);
  const nodes = new Map();
  const controls = [];
  const listeners = {};
  function node(id) {
    if (!nodes.has(id)) {
      const classes = new Set();
      nodes.set(id, {
        value: "", checked: id === "toTodayCheckbox", disabled: false, textContent: "", style: {}, children: [],
        classList: { add: value => classes.add(value), remove: value => classes.delete(value), toggle(value, force) {
          if (force) classes.add(value); else classes.delete(value);
        }, contains: value => classes.has(value) },
        addEventListener() {}, scrollIntoView() {}, replaceChildren() { this.children = []; }, append(...items) { this.children.push(...items); }
      });
    }
    return nodes.get(id);
  }
  for (const [name, values, checked] of [
    ["status", ["collect", "wish", "do"], "all"],
    ["format", ["csv", "json", "letterboxd"], "csv"],
    ["dateMode", ["all", "month", "range"], "all"]
  ]) {
    for (const value of values) controls.push({ ...node(`${name}:${value}`), name, value, checked: name === "status" || value === checked });
  }
  const document = {
    addEventListener(name, callback) { listeners[name] = callback; },
    querySelector(selector) {
      if (selector.startsWith("#")) return node(selector.slice(1));
      return this.querySelectorAll(selector)[0] || null;
    },
    querySelectorAll(selector) {
      if (selector === "input, select") return [...controls, node("rangeEndInput"), node("yearInput"), node("speedSelect")];
      const name = selector.match(/name="(.*?)"/)?.[1];
      return controls.filter(input => input.name === name && (!selector.includes(":checked") || input.checked));
    },
    createElement() { return node(`created:${nodes.size}`); }
  };
  const context = vm.createContext({
    console, document, URL, window: { confirm: () => true, location: { reload() {} } },
    chrome: {
      storage: { local, onChanged: { addListener() {} } },
      tabs: { async query(query) { return query.active ? tabs.filter(tab => tab.id === active) : tabs; },
        sendMessage: sendMessage || (async () => ({ ready: true, userId: "123", running: false })), async create() {} }
    }
  });
  vm.runInContext(readSource("popup.js"), context);
  return { context, local, node, controls };
}

test("reopening a paused task restores its exact export settings", async () => {
  const options = { ...exportOptions, statuses: ["wish"], baseDelay: 4500, dateFilter: { mode: "range", start: "2024-01-01", endInclusive: "2024-06-30", toToday: false } };
  const harness = popupHarness({ initial: { exportState: { status: "paused", userId: "123", options } } });
  await harness.context.initialize();
  assert.equal(harness.controls.find(input => input.name === "format" && input.checked).value, "letterboxd");
  assert.deepEqual(harness.controls.filter(input => input.name === "status" && input.checked).map(input => input.value), ["wish"]);
  assert.equal(harness.node("rangeStartInput").value, "2024-01-01");
  assert.equal(harness.node("rangeEndInput").value, "2024-06-30");
  assert.equal(harness.node("speedSelect").value, "4500");
  assert.equal(harness.node("toTodayCheckbox").checked, false);
  assert.equal(harness.node("startButtonText").textContent, "继续导出");
});

test("opening the popup on another tab finds the running owner without marking it paused", async () => {
  const harness = popupHarness({ active: 11, tabs: [
    { id: 11, url: "https://letterboxd.com/import/" }, { id: 10, url: "https://movie.douban.com/" }
  ], initial: { exportState: { status: "running", userId: "123", tabId: 10, options: exportOptions } },
  sendMessage: async id => ({ ready: true, userId: "123", running: id === 10 }) });
  await harness.context.initialize();
  assert.equal(harness.local.data.exportState.status, "running");
  assert.equal(harness.node("startButton").disabled, true);
  assert.equal(harness.node("exportPanel").classList.contains("hidden"), false);
});

test("completed file routes remain available after reopening and changing future export format", async () => {
  const harness = popupHarness({ initial: { onboardingCompletedAt: "2025-01-01", exportState: {
    status: "complete", userId: "123", options: exportOptions, recordCount: 1, files: [], letterboxdTargets: ["account"]
  } } });
  await harness.context.initialize();
  assert.equal(harness.node("successMoment").classList.contains("hidden"), false);
  assert.equal(harness.node("letterboxdImportActions").classList.contains("hidden"), false);
  harness.controls.forEach(input => { if (input.name === "format") input.checked = input.value === "csv"; });
  harness.context.updateFormatMode();
  assert.equal(harness.node("letterboxdImportActions").classList.contains("hidden"), false);
});

test("a completed export shows 100 percent even if the page total was estimated", () => {
  const harness = popupHarness();
  harness.context.renderState({ status: "complete", recordCount: 16, totalExpected: 30, files: [] });
  assert.equal(harness.node("progressBar").style.width, "100%");
});

test("compatibility checking prevents overlapping exports and restores controls afterward", async () => {
  const checked = deferred();
  const harness = popupHarness({ sendMessage: async (_id, message) => message.type === "PING"
    ? { ready: true, userId: "123", running: false } : checked.promise });
  await harness.context.initialize();
  const checking = harness.context.checkCompatibility();
  assert.equal(harness.node("startButton").disabled, true);
  checked.resolve({ ok: true, results: [{ status: "collect", records: 0, empty: true }] });
  await checking;
  assert.equal(harness.node("startButton").disabled, false);
  assert.equal(harness.node("progressLabel").textContent, "所选列表为空（已识别）");
});

function bookGridPage({ count = 1, total = count, firstId = 100 } = {}) {
  const items = Array.from({ length: count }, (_, index) => ({
    querySelector(selector) {
      if (selector === '.info h2 a[href*="/subject/"]') return {
        href: `https://book.douban.com/subject/${firstId + index}/`,
        textContent: `三体 ${firstId + index}`,
        getAttribute() { return `三体 ${firstId + index}`; }
      };
      if (selector.includes(".pub")) return { textContent: "刘慈欣 / 重庆出版社 / 2008-1 / 23.00元" };
      if (selector === ".date") return { textContent: "2025-08-01 读过" };
      if (selector === ".tags") return { textContent: "标签: 科幻 小说" };
      if (selector === ".comment") return { textContent: "精彩" };
      return null;
    },
    querySelectorAll(selector) {
      if (selector.includes("rating")) return [{ className: "rating5-t" }];
      if (selector.includes("/subject/")) {
        return [
          { href: `https://book.douban.com/subject/${firstId + index}/`, textContent: "", getAttribute() { return ""; } },
          { href: `https://book.douban.com/subject/${firstId + index}/`, textContent: `三体 ${firstId + index}`, getAttribute() { return `三体 ${firstId + index}`; } }
        ];
      }
      return [];
    }
  }));
  return {
    title: "豆瓣读书",
    body: { textContent: "" },
    querySelector(selector) {
      if (selector === ".subject-num") return { textContent: `(${total})` };
      if (selector === "#content") return { textContent: "" };
      return null;
    },
    querySelectorAll(selector) { return selector.includes(".subject-item") ? items : []; }
  };
}

function musicGridPage({ count = 1, total = count, firstId = 200 } = {}) {
  const items = Array.from({ length: count }, (_, index) => ({
    querySelector(selector) {
      if (selector === '.info .title a[href*="/subject/"]') return {
        href: `https://music.douban.com/subject/${firstId + index}/`,
        textContent: `马拉美的星期二 / Album ${firstId + index}`,
        getAttribute() { return ""; }
      };
      if (selector.includes(".intro")) return { textContent: "吴青峰 / 2022-09-30 / 专辑 / CD / 流行" };
      if (selector === ".date") return { textContent: "2024-07-27" };
      if (selector === ".tags") return { textContent: "标签: 流行 华语" };
      return null;
    },
    querySelectorAll(selector) {
      if (selector.includes("rating")) return [{ className: "rating4-t" }];
      if (selector.includes(".info ul li")) {
        return [
          { className: "title", textContent: `马拉美的星期二 / Album ${firstId + index}`, querySelector() { return {}; } },
          { className: "intro", textContent: "吴青峰 / 2022-09-30 / 专辑 / CD / 流行", querySelector() { return null; } },
          { className: "", textContent: "2024-07-27", querySelector() { return {}; } },
          { className: "", textContent: "编曲很有层次感", querySelector() { return null; } }
        ];
      }
      return [];
    }
  }));
  return {
    title: "豆瓣音乐",
    body: { textContent: "" },
    querySelector(selector) {
      if (selector === ".subject-num") return { textContent: `(${total})` };
      if (selector === "#content") return { textContent: "" };
      return null;
    },
    querySelectorAll(selector) { return selector.includes(".grid-view .item") ? items : []; }
  };
}

test("multi-category export parses book/music titles, structured metadata and comments into separate CSV files", async () => {
  const pages = {
    "movie:collect:0": collectionPage({ count: 1, total: 1, firstId: 1 }),
    "book:collect:0": bookGridPage({ count: 2, total: 2, firstId: 100 }),
    "music:collect:0": musicGridPage({ count: 1, total: 1, firstId: 200 })
  };
  const proxyUrls = [];
  const harness = contentHarness({
    pages,
    fetchImpl: async value => {
      const url = new URL(value);
      return { ok: true, status: 200, url: url.href, async text() { return "movie:collect:0"; } };
    }
  });
  harness.context.chrome.runtime.sendMessage = async message => {
    if (message.type === "PROXY_FETCH") {
      proxyUrls.push(message.url);
      const url = new URL(message.url);
      if (url.origin === "https://book.douban.com") return { ok: true, status: 200, url: url.href, html: "book:collect:0" };
      if (url.origin === "https://music.douban.com") return { ok: true, status: 200, url: url.href, html: "music:collect:0" };
    }
    return { ok: true };
  };

  const started = await harness.send({
    type: "START_EXPORT",
    options: {
      userId: "123",
      tabId: 10,
      categories: ["movie", "book", "music"],
      statuses: ["collect"],
      format: "csv"
    }
  });
  assert.equal(started.ok, true);
  await harness.waitJob();
  assert.equal(harness.local.data.exportState.status, "complete");
  assert.equal(harness.local.data.exportState.recordCount, 4);
  assert.equal(harness.downloads.length, 3);
  assert.ok(harness.downloads.some(name => name.includes("纳豆-电影-")));
  assert.ok(harness.downloads.some(name => name.includes("纳豆-读书-")));
  assert.ok(harness.downloads.some(name => name.includes("纳豆-音乐-")));
  assert.equal(proxyUrls.length, 2);

  const parsedMusic = harness.context.parseCollectionRecords(pages["music:collect:0"], "collect", "music");
  assert.equal(parsedMusic[0].title, "马拉美的星期二");
  assert.equal(parsedMusic[0].artist, "吴青峰");
  assert.equal(parsedMusic[0].albumType, "专辑");
  assert.equal(parsedMusic[0].genre, "流行");
  assert.equal(parsedMusic[0].comment, "编曲很有层次感");

  const parsedBook = harness.context.parseCollectionRecords(pages["book:collect:0"], "collect", "book");
  assert.equal(parsedBook[0].title, "三体 100");
  assert.equal(parsedBook[0].author, "刘慈欣");
  assert.equal(parsedBook[0].publisher, "重庆出版社");
  assert.equal(parsedBook[0].publishDate, "2008-1");
});

test("letterboxd format rejects exports when non-movie categories are selected", async () => {
  const harness = contentHarness();
  const bookOnly = await harness.send({
    type: "START_EXPORT",
    options: { userId: "123", tabId: 10, categories: ["book"], statuses: ["collect"], format: "letterboxd" }
  });
  assert.equal(bookOnly.ok, false);
  assert.match(bookOnly.error, /Letterboxd 格式仅支持导出电影记录/);

  const mixed = await harness.send({
    type: "START_EXPORT",
    options: { userId: "123", tabId: 10, categories: ["movie", "music"], statuses: ["collect"], format: "letterboxd" }
  });
  assert.equal(mixed.ok, false);
  assert.match(mixed.error, /Letterboxd 格式仅支持导出电影记录/);
});

test("background proxy only allows official douban origins", async () => {
  let listener;
  const fetched = [];
  const context = vm.createContext({
    console, URL, AbortController, setTimeout, clearTimeout,
    chrome: { runtime: { onMessage: { addListener(cb) { listener = cb; } } } },
    fetch: async url => {
      fetched.push(url);
      return { ok: true, status: 200, url, async text() { return "<html/>"; } };
    }
  });
  vm.runInContext(readSource("background.js"), context);
  const send = msg => new Promise(resolve => listener(msg, {}, resolve));
  const blocked = await send({ type: "PROXY_FETCH", url: "https://example.com/people/123" });
  assert.equal(blocked.ok, false);
  assert.equal(fetched.length, 0);
  const allowed = await send({ type: "PROXY_FETCH", url: "https://book.douban.com/people/123/collect" });
  assert.equal(allowed.ok, true);
  assert.equal(fetched.length, 1);
});

test("popup connects on book.douban.com, updates status labels and disables letterboxd when non-movie is checked", async () => {
  const harness = popupHarness({
    tabs: [{ id: 10, url: "https://book.douban.com/people/123/collect", title: "豆瓣读书" }]
  });
  harness.controls.push(
    { ...harness.node("category:movie"), name: "category", value: "movie", checked: false },
    { ...harness.node("category:book"), name: "category", value: "book", checked: true },
    { ...harness.node("category:music"), name: "category", value: "music", checked: false }
  );
  const letterboxdInput = harness.controls.find(input => input.name === "format" && input.value === "letterboxd");
  const csvInput = harness.controls.find(input => input.name === "format" && input.value === "csv");
  letterboxdInput.checked = true;
  csvInput.checked = false;

  await harness.context.initialize();
  assert.equal(harness.node("exportPanel").classList.contains("hidden"), false);
  assert.equal(harness.node("statusCollectTitle").textContent, "读过");
  assert.equal(harness.node("statusWishTitle").textContent, "想读");
  assert.equal(harness.node("statusDoTitle").textContent, "在读");
  assert.equal(letterboxdInput.disabled, true);
  assert.equal(letterboxdInput.checked, false);
  assert.equal(csvInput.checked, true);
  assert.equal(harness.node("formatConstraintHint").classList.contains("hidden"), false);
});

test("letterboxd auto_import delivery queues batches without triggering local CSV downloads", async () => {
  const harness = contentHarness({ pages: {
    "collect:0": collectionPage({ count: 2, total: 2 }),
    "wish:0": collectionPage({ count: 1, total: 1 }),
    "do:0": collectionPage({ total: 0 })
  } });
  const started = await harness.send({
    type: "START_EXPORT",
    options: { ...exportOptions, statuses: ["collect", "wish", "do"], delivery: "auto_import" }
  });
  assert.equal(started.ok, true);
  await harness.waitJob();
  assert.equal(harness.local.data.exportState.status, "complete");
  assert.equal(harness.local.data.exportState.letterboxdQueued, true);
  assert.equal(harness.downloads.length, 0);
  const queue = harness.local.data.letterboxdQueue;
  assert.equal(queue.active, false);
  assert.equal(queue.batches.length, 2);
  assert.equal(queue.batches[0].url, "https://letterboxd.com/import/");
  assert.equal(queue.batches[1].url, "https://letterboxd.com/watchlist/");
});

test("letterboxd importer matches redirected watchlist paths and attaches CSV via DataTransfer", () => {
  const dispatched = [];
  class FakeFile {
    constructor(parts, name, opts) { this.parts = parts; this.name = name; this.type = opts?.type; }
  }
  class FakeDataTransfer {
    constructor() { this.files = []; this.items = { add: file => this.files.push(file) }; }
  }
  class FakeEvent {
    constructor(type, opts) { this.type = type; this.bubbles = Boolean(opts?.bubbles); }
  }
  const context = vm.createContext({
    console, URL, File: FakeFile, DataTransfer: FakeDataTransfer, Event: FakeEvent,
    location: { pathname: "/myuser/watchlist/" },
    document: { title: "Watchlist", querySelector() { return null; }, querySelectorAll() { return []; } }
  });
  vm.runInContext(readSource("letterboxd-import.js"), context);
  const helper = context.DoubanLetterboxdImporter;
  assert.equal(helper.isTargetPathMatch("account", "/import/"), true);
  assert.equal(helper.isTargetPathMatch("watchlist", "/myuser/watchlist/"), true);
  assert.equal(helper.isTargetPathMatch("list", "/list/new/"), true);
  assert.equal(helper.isTargetPathMatch("account", "/"), false);
  assert.equal(helper.isCloudflareChallenge({ title: "Just a moment...", querySelector() { return null; } }), true);

  const fakeInput = { files: null, dispatchEvent(event) { dispatched.push(event.type); } };
  helper.attachCsvToInput(fakeInput, { content: "Title,Year\r\nFilm,2020", fileName: "watched.csv" });
  assert.equal(fakeInput.files.length, 1);
  assert.equal(fakeInput.files[0].name, "watched.csv");
  assert.deepEqual(dispatched, ["input", "change"]);
});

test("popup startLetterboxdAutoImport activates queue and opens the first batch URL", async () => {
  const opened = [];
  const harness = popupHarness({
    initial: {
      letterboxdQueue: {
        active: false,
        currentIndex: 0,
        batches: [{ id: "batch-0", url: "https://letterboxd.com/import/", status: "pending", fileName: "a.csv", content: "Title" }]
      }
    }
  });
  harness.context.chrome.tabs.create = async opts => { opened.push(opts.url); };
  await harness.context.startLetterboxdAutoImport();
  assert.equal(harness.local.data.letterboxdQueue.active, true);
  assert.deepEqual(opened, ["https://letterboxd.com/import/"]);
});

test("categoryStatuses allows independent per-category statuses (e.g. movie collect + music wish)", async () => {
  const pages = {
    "movie:collect:0": collectionPage({ count: 1, total: 1, firstId: 1 }),
    "music:wish:0": musicGridPage({ count: 2, total: 2, firstId: 300 })
  };
  const requested = [];
  const harness = contentHarness({
    pages,
    fetchImpl: async value => {
      const url = new URL(value);
      requested.push(url.href);
      return { ok: true, status: 200, url: url.href, async text() { return "movie:collect:0"; } };
    }
  });
  harness.context.chrome.runtime.sendMessage = async message => {
    if (message.type === "PROXY_FETCH") {
      requested.push(message.url);
      return { ok: true, status: 200, url: message.url, html: "music:wish:0" };
    }
    return { ok: true };
  };

  const started = await harness.send({
    type: "START_EXPORT",
    options: {
      userId: "123",
      tabId: 10,
      categoryStatuses: { movie: ["collect"], music: ["wish"] },
      format: "csv"
    }
  });
  assert.equal(started.ok, true);
  await harness.waitJob();
  assert.equal(harness.local.data.exportState.status, "complete");
  assert.equal(harness.local.data.exportState.recordCount, 3);
  assert.equal(requested.length, 2);
  assert.ok(requested.some(u => u.includes("movie.douban.com/people/123/collect")));
  assert.ok(requested.some(u => u.includes("music.douban.com/people/123/wish")));
  assert.equal(harness.downloads.length, 2);
});

test("mixed rules export supports independent per-rule date filters (e.g. 2024 book wish + 2025 movie collect)", async () => {
  const book2024And2025 = {
    title: "豆瓣读书",
    body: { textContent: "" },
    querySelector(selector) {
      if (selector === ".subject-num") return { textContent: "(2)" };
      if (selector === "#content") return { textContent: "" };
      return null;
    },
    querySelectorAll(selector) {
      if (!selector.includes(".subject-item")) return [];
      return [
        {
          querySelector(sel) {
            if (sel === '.info h2 a[href*="/subject/"]') return { href: "https://book.douban.com/subject/501/", textContent: "书2025", getAttribute() { return "书2025"; } };
            if (sel === ".date") return { textContent: "2025-03-10 想读" };
            return null;
          },
          querySelectorAll() { return []; }
        },
        {
          querySelector(sel) {
            if (sel === '.info h2 a[href*="/subject/"]') return { href: "https://book.douban.com/subject/502/", textContent: "书2024", getAttribute() { return "书2024"; } };
            if (sel === ".date") return { textContent: "2024-06-15 想读" };
            return null;
          },
          querySelectorAll() { return []; }
        }
      ];
    }
  };
  const pages = {
    "movie:collect:0": collectionPage({ count: 2, total: 2, firstId: 10, dates: ["2025-05-01", "2024-02-01"] }),
    "book:wish:0": book2024And2025
  };
  const harness = contentHarness({
    pages,
    fetchImpl: async value => ({ ok: true, status: 200, url: value, async text() { return "movie:collect:0"; } })
  });
  harness.context.chrome.runtime.sendMessage = async message => ({
    ok: true, status: 200, url: message.url, html: "book:wish:0"
  });

  const started = await harness.send({
    type: "START_EXPORT",
    options: {
      userId: "123",
      tabId: 10,
      format: "csv",
      rules: [
        { category: "book", status: "wish", dateFilter: { mode: "month", year: 2024, month: 0 } },
        { category: "movie", status: "collect", dateFilter: { mode: "month", year: 2025, month: 0 } }
      ]
    }
  });
  assert.equal(started.ok, true);
  await harness.waitJob();
  assert.equal(harness.local.data.exportState.status, "complete");
  assert.equal(harness.local.data.exportState.recordCount, 2);
  assert.equal(harness.downloads.length, 2);
});

test("rate limits and server errors are retried automatically before the export stops", async () => {
  let calls = 0;
  const page = collectionPage({ count: 1, total: 1 });
  const harness = contentHarness({
    pages: { "collect:0": page },
    fetchImpl: async value => {
      calls += 1;
      if (calls === 1) return { ok: false, status: 429, url: String(value), async text() { return ""; } };
      if (calls === 2) return { ok: false, status: 503, url: String(value), async text() { return ""; } };
      if (calls === 3) throw new TypeError("Failed to fetch");
      return { ok: true, status: 200, url: String(value), async text() { return "collect:0"; } };
    }
  });
  const result = await harness.context.fetchCollectionPage(harness.context.createJob(exportOptions), "123", "collect", 0);
  assert.equal(calls, 4);
  assert.equal(result.records.length, 1);
});

test("client errors such as 404 are not retried", async () => {
  let calls = 0;
  const harness = contentHarness({ fetchImpl: async value => {
    calls += 1;
    return { ok: false, status: 404, url: String(value), async text() { return ""; } };
  } });
  await assert.rejects(
    harness.context.fetchCollectionPage(harness.context.createJob(exportOptions), "123", "collect", 0),
    /返回了 404/
  );
  assert.equal(calls, 1);
});

test("reset clears export data but keeps unrelated settings such as onboarding", async () => {
  const harness = contentHarness({ initial: {
    onboardingCompletedAt: "2026-12-01T00:00:00.000Z",
    exportState: { status: "complete" },
    exportDraft: { version: 3, records: [] },
    letterboxdQueue: { batches: [] }
  } });
  assert.equal((await harness.send({ type: "RESET_EXPORT_DATA" })).ok, true);
  assert.deepEqual(harness.local.data, { onboardingCompletedAt: "2026-12-01T00:00:00.000Z" });
});

test("CSV cells neutralize spreadsheet formulas, including tab and carriage-return prefixes", () => {
  const harness = contentHarness();
  for (const value of ["=1+1", "+1", "-1", "@SUM(A1)", "\t=1", "\r=1"]) {
    assert.equal(harness.context.csvCell(value), `"'${value}"`);
  }
  assert.equal(harness.context.csvCell('片名 "引号"'), '"片名 ""引号"""');
});

test("proxy request ids differ between pages so one tab cannot cancel another tab's request", () => {
  const first = contentHarness();
  const second = contentHarness();
  const prefix = harness => vm.runInContext("PROXY_ID_PREFIX", harness.context);
  assert.ok(prefix(first));
  assert.notEqual(prefix(first), prefix(second));
});

test("the Letterboxd list bridge only runs on new-list and list-edit pages", () => {
  const manifest = JSON.parse(readSource("manifest.json"));
  const bridge = manifest.content_scripts.find(script => script.js.includes("letterboxd-list-bridge.js"));
  assert.deepEqual(bridge.matches, [
    "https://letterboxd.com/list/new*",
    "https://letterboxd.com/*/list/*/edit*"
  ]);
});
