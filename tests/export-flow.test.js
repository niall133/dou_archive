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
    async remove(key) { delete data[key]; },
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

test("body-read timeout keeps the request abortable until the body finishes", async () => {
  const reading = deferred();
  let signal;
  const harness = contentHarness({ fetchImpl: async (_url, options) => {
    signal = options.signal;
    return { ok: true, status: 200, url: "https://movie.douban.com/mine", text() {
      reading.resolve();
      return new Promise((_, reject) => signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true }));
    } };
  } });
  const job = harness.context.createJob(exportOptions);
  const request = harness.context.fetchCollectionPage(job, "123", "collect", 0);
  const rejected = assert.rejects(request, /响应超时/);
  await reading.promise;
  [...harness.timers.values()].find(timer => timer.milliseconds === 30000).callback();
  await rejected;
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
