const STATUS_NAMES = {
  collect: "看过",
  wish: "想看",
  do: "在看"
};

const VALID_STATUSES = ["collect", "wish", "do"];
const VALID_CATEGORIES = ["movie", "book", "music"];
const PAGE_SIZE = 15;
const MAX_PAGES_PER_STATUS = 5000;
const DRAFT_VERSION = 3;
const FETCH_TIMEOUT_MS = 30000;
const LETTERBOXD_SAFE_MAX_BYTES = 800000;
const LETTERBOXD_SAFE_MAX_RECORDS = 1500;
const FETCH_RETRY_DELAYS_MS = [5000, 15000, 45000];
const RATE_LIMIT_STATUSES = [403, 418, 429];
const EXPORT_STORAGE_KEYS = ["exportDraft", "exportState", "letterboxdQueue"];
const {
  CATEGORY_CONFIGS,
  cleanText,
  splitDisplayTitle,
  parseBookInfo,
  parseMusicInfo,
  buildDateFilter,
  isDateInFilter,
  classifyDateFilter,
  extractUserIdFromDbcl2,
  extractUserIdFromMineUrl,
  toLetterboxdRecord,
  toLetterboxdListRecord
} = globalThis.DoubanParserUtils;

let currentJob = null;
let diagnosticJob = null;
let resetPromise = null;
let proxyRequestCounter = 0;
// 每个页面独立的随机前缀，避免多个豆瓣标签页同时导出时请求编号相互冲突。
const PROXY_ID_PREFIX = typeof globalThis.crypto?.randomUUID === "function"
  ? globalThis.crypto.randomUUID()
  : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return false;
  if (message?.type === "PING") {
    detectUserId()
      .then(userId => sendResponse({
        ready: true,
        userId,
        running: Boolean(currentJob?.running),
        origin: location.origin
      }))
      .catch(() => sendResponse({
        ready: true,
        userId: "__mine__",
        running: Boolean(currentJob?.running),
        origin: location.origin
      }));
    return true;
  }

  if (message.type === "START_EXPORT") {
    if (currentJob?.running || diagnosticJob || resetPromise) {
      sendResponse({ ok: false, error: "当前任务尚未结束，请稍后重试。" });
      return false;
    }
    let job;
    try {
      job = createJob(message.options);
      currentJob = job;
    } catch (error) {
      sendResponse({ ok: false, error: error?.message || "导出设置不完整。" });
      return false;
    }
    sendResponse({ ok: true });
    job.task = runExport(job)
      .catch(error => finishWithError(job, error))
      .finally(() => {
        job.running = false;
        job.pageCache.clear();
      });
    return false;
  }

  if (message.type === "CHECK_STRUCTURE") {
    if (currentJob?.running || diagnosticJob || resetPromise) {
      sendResponse({ ok: false, error: "请等待当前检查结束，或先暂停正在进行的导出。" });
      return false;
    }
    const job = { abortController: null, activeProxyRequestId: null, cancelRequested: false, pageCache: new Map() };
    diagnosticJob = job;
    job.task = checkStructure(message.options, job)
      .then(results => sendResponse({ ok: true, results }))
      .catch(error => sendResponse({ ok: false, error: error?.message || "当前页面结构无法识别。" }))
      .finally(() => {
        diagnosticJob = null;
        job.pageCache.clear();
      });
    return true;
  }

  if (message.type === "CANCEL_EXPORT") {
    if (currentJob?.running) {
      abortJobRequests(currentJob);
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === "RESET_EXPORT_DATA") {
    resetPromise ||= resetExportData().finally(() => { resetPromise = null; });
    resetPromise
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false, error: "无法清除本地数据，请稍后重试。" }));
    return true;
  }

  return false;
});

function abortJobRequests(job) {
  if (!job) return;
  job.cancelRequested = true;
  job.abortController?.abort();
  if (job.activeProxyRequestId && typeof chrome?.runtime?.sendMessage === "function") {
    const requestId = job.activeProxyRequestId;
    job.activeProxyRequestId = null;
    try {
      const maybePromise = chrome.runtime.sendMessage({ type: "PROXY_ABORT", requestId });
      if (maybePromise && typeof maybePromise.catch === "function") maybePromise.catch(() => {});
    } catch {
      // 忽略后台服务已休眠时的中止异常。
    }
  }
}

async function resetExportData() {
  const jobs = [currentJob, diagnosticJob].filter(Boolean);
  for (const job of jobs) {
    job.discardOnFinish = true;
    abortJobRequests(job);
  }
  await Promise.allSettled(jobs.map(job => job.task));
  await chrome.storage.local.remove(EXPORT_STORAGE_KEYS);
}

function getCategoryConfig(category = "movie") {
  return CATEGORY_CONFIGS[category] || CATEGORY_CONFIGS.movie;
}

function getStatusLabel(status, category = "movie") {
  const config = getCategoryConfig(category);
  return config.statusNames[status] || STATUS_NAMES[status] || status;
}

function getTaskDisplayName(category, status, showCategory = false) {
  const statusLabel = getStatusLabel(status, category);
  if (!showCategory && category === "movie") return statusLabel;
  return `${getCategoryConfig(category).name} · ${statusLabel}`;
}

function makeTaskKey(category, status) {
  return category === "movie" ? status : `${category}:${status}`;
}

function normalizeCategoryStatuses(options) {
  const map = {};
  if (options?.categoryStatuses && typeof options.categoryStatuses === "object" && !Array.isArray(options.categoryStatuses)) {
    for (const category of VALID_CATEGORIES) {
      const list = Array.isArray(options.categoryStatuses[category])
        ? [...new Set(options.categoryStatuses[category].filter(status => VALID_STATUSES.includes(status)))]
        : [];
      if (list.length) map[category] = list;
    }
    return map;
  }

  const hasExplicitCategories = Array.isArray(options?.categories);
  const categories = hasExplicitCategories
    ? [...new Set(options.categories.filter(category => VALID_CATEGORIES.includes(category)))]
    : ["movie"];
  const statuses = [...new Set(Array.isArray(options?.statuses)
    ? options.statuses.filter(status => VALID_STATUSES.includes(status))
    : [])];
  for (const category of categories) {
    if (statuses.length) map[category] = [...statuses];
  }
  return map;
}

function normalizeRules(options) {
  if (Array.isArray(options?.rules) && options.rules.length) {
    const seen = new Set();
    const normalized = [];
    for (const raw of options.rules) {
      const category = VALID_CATEGORIES.includes(raw?.category) ? raw.category : "";
      const status = VALID_STATUSES.includes(raw?.status) ? raw.status : "";
      if (!category || !status) continue;
      const dateFilter = buildDateFilter(raw?.dateFilter);
      const dedupeKey = `${category}:${status}:${dateFilter?.key || "all"}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const baseTaskKey = makeTaskKey(category, status);
      const taskKey = dateFilter ? `${baseTaskKey}@${dateFilter.key}` : baseTaskKey;
      normalized.push({ category, status, dateFilter, taskKey });
    }
    return normalized;
  }

  const categoryStatuses = normalizeCategoryStatuses(options);
  const globalDateFilter = buildDateFilter(options?.dateFilter);
  const rules = [];
  for (const category of VALID_CATEGORIES) {
    const list = categoryStatuses[category] || [];
    for (const status of list) {
      rules.push({
        category,
        status,
        dateFilter: globalDateFilter,
        taskKey: makeTaskKey(category, status)
      });
    }
  }
  return rules;
}

function createJob(options) {
  const rules = normalizeRules(options);
  const categories = VALID_CATEGORIES.filter(category => rules.some(rule => rule.category === category));
  const statuses = [...new Set(rules.map(rule => rule.status))];
  const categoryStatuses = {};
  for (const rule of rules) {
    categoryStatuses[rule.category] ||= [];
    if (!categoryStatuses[rule.category].includes(rule.status)) {
      categoryStatuses[rule.category].push(rule.status);
    }
  }
  const hasExplicitRules = Array.isArray(options?.rules) && options.rules.length > 0;
  const format = ["json", "letterboxd"].includes(options?.format) ? options.format : "csv";
  const userId = String(options?.userId || "").trim();

  if (!userId) throw new Error("请确认豆瓣账号已经连接。");
  if (!rules.length) throw new Error("请至少选择一项内容和状态。");
  if (format === "letterboxd" && (categories.length !== 1 || categories[0] !== "movie")) {
    throw new Error("Letterboxd 格式仅支持导出电影记录，请仅勾选“电影”或改选 CSV / JSON 格式。");
  }

  return {
    running: true,
    cancelRequested: false,
    abortController: null,
    activeProxyRequestId: null,
    pageCache: new Map(),
    options: {
      categories,
      statuses,
      categoryStatuses,
      rules,
      hasExplicitRules,
      format,
      delivery: options?.delivery === "auto_import" ? "auto_import" : "download",
      userId,
      tabId: Number.isInteger(options?.tabId) ? options.tabId : null,
      baseDelay: Math.min(15000, Math.max(1800, Number(options?.baseDelay) || 3200)),
      dateFilter: hasExplicitRules ? null : buildDateFilter(options?.dateFilter),
      resume: Boolean(options?.resume)
    }
  };
}

async function runExport(job) {
  const { options } = job;
  const rules = Array.isArray(options.rules) && options.rules.length ? options.rules : normalizeRules(options);
  if (!options.userId || !rules.length) {
    throw new Error("导出设置不完整。");
  }

  const anyDateFilter = rules.some(rule => Boolean(rule.dateFilter));

  let draft = options.resume ? await loadCompatibleDraft(options) : null;
  if (!draft) {
    draft = {
      version: DRAFT_VERSION,
      userId: options.userId,
      categories: options.categories,
      statuses: options.statuses,
      categoryStatuses: options.categoryStatuses,
      rules: options.hasExplicitRules ? rules : null,
      format: options.format,
      dateFilter: options.dateFilter,
      records: [],
      completedStatuses: [],
      emptyStatuses: [],
      nextStarts: {},
      totals: {},
      availableRanges: {},
      createdAt: new Date().toISOString()
    };
    await saveDraft(draft);
  }

  draft.availableRanges ||= {};
  draft.emptyStatuses ||= [];
  draft.dateFilter = options.dateFilter;

  const showCategory = options.categories.length > 1 || options.categories.some(category => category !== "movie");

  await updateState({
    status: "running",
    userId: options.userId,
    tabId: options.tabId,
    options: { ...options, resume: false },
    currentCategory: "",
    currentStatus: "",
    page: 0,
    error: "",
    files: [],
    letterboxdTargets: [],
    dateFilterKey: options.dateFilter?.key || (anyDateFilter ? "mixed" : "all"),
    recordCount: draft.records.length,
    totalExpected: anyDateFilter ? null : sumTotals(draft.totals),
    detail: draft.records.length
      ? `从已保存的 ${draft.records.length} 条记录继续`
      : anyDateFilter ? "正在确认所选时间边界…" : "正在确认列表…"
  });

  const existingRecordKeys = new Set(
    draft.records.map(record => `${record.category || "movie"}:${record.status}:${record.subjectId || record.url}`)
  );

  for (const rule of rules) {
    const { category, status, dateFilter, taskKey } = rule;
    const baseLabel = getTaskDisplayName(category, status, showCategory);
    const taskLabel = options.hasExplicitRules && dateFilter ? `${baseLabel}（${dateFilter.label}）` : baseLabel;
    if (draft.completedStatuses.includes(taskKey)) continue;
    let start = Number(draft.nextStarts[taskKey] || 0);
    let page = Math.floor(start / PAGE_SIZE) + 1;

    if (dateFilter && start === 0 && !draft.availableRanges[taskKey]) {
      await updateState({
        status: "running",
        currentCategory: category,
        currentStatus: status,
        recordCount: draft.records.length,
        totalExpected: null,
        detail: `${taskLabel} · 正在快速确认最早和最新标记日期`
      });

      const bounds = await inspectDateBounds(job, options.userId, status, dateFilter, options.baseDelay, category);
      draft.availableRanges[taskKey] = bounds;
      if (bounds.total !== null) draft.totals[taskKey] = bounds.total;

      if (bounds.empty || bounds.outside) {
        markStatusComplete(draft, taskKey);
        if (bounds.empty && !draft.emptyStatuses.includes(taskKey)) draft.emptyStatuses.push(taskKey);
        delete draft.nextStarts[taskKey];
        await saveDraft(draft);
        await updateState({
          status: "running",
          currentCategory: category,
          currentStatus: status,
          recordCount: draft.records.length,
          totalExpected: null,
          detail: describeSkippedStatus(status, dateFilter, bounds, category, showCategory)
        });
        continue;
      }
    }

    while (page <= MAX_PAGES_PER_STATUS) {
      ensureNotCancelled(job);
      const result = await fetchCollectionPage(job, options.userId, status, start, category);
      if (result.total !== null) draft.totals[taskKey] = result.total;

      if (result.empty && start === 0) {
        markStatusComplete(draft, taskKey);
        if (!draft.emptyStatuses.includes(taskKey)) draft.emptyStatuses.push(taskKey);
        delete draft.nextStarts[taskKey];
        await saveDraft(draft);
        await updateState({
          status: "running",
          userId: options.userId,
          currentCategory: category,
          currentStatus: status,
          recordCount: draft.records.length,
          totalExpected: anyDateFilter ? null : sumTotals(draft.totals),
          page,
          detail: `${taskLabel} · 当前列表没有任何记录，已跳过`
        });
        break;
      }

      const matchingRecords = dateFilter
        ? result.records.filter(record => isDateInFilter(record.markedAt, dateFilter))
        : result.records;
      for (const record of matchingRecords) {
        const key = `${record.category || "movie"}:${record.status}:${record.subjectId || record.url}`;
        if (!existingRecordKeys.has(key)) {
          existingRecordKeys.add(key);
          draft.records.push(record);
        }
      }

      const totalExpected = anyDateFilter ? null : sumTotals(draft.totals);
      const crossedLowerBoundary = dateFilter && result.records.some(record => record.markedAt && record.markedAt < dateFilter.start);
      const hasNext = result.nextStart !== null && result.records.length > 0 && !crossedLowerBoundary;
      if (hasNext) draft.nextStarts[taskKey] = result.nextStart;
      else {
        markStatusComplete(draft, taskKey);
        delete draft.nextStarts[taskKey];
      }

      await saveDraft(draft);
      const matchedCount = draft.records.filter(record => (record.category || "movie") === category && record.status === status).length;
      await updateState({
        status: "running",
        userId: options.userId,
        currentCategory: category,
        currentStatus: status,
        recordCount: draft.records.length,
        totalExpected,
        page,
        detail: hasNext
          ? `${taskLabel} · 已检查第 ${page} 页，命中 ${matchedCount} 条`
          : `${taskLabel} · ${dateFilter?.label || "全部时间"}共命中 ${matchedCount} 条`
      });

      if (!hasNext) break;
      start = result.nextStart;
      page += 1;
      await cancellableDelay(job, jitter(options.baseDelay));
    }

    if (page > MAX_PAGES_PER_STATUS) throw new Error(`${taskLabel}记录页数异常，已为安全起见停止。`);
  }

  ensureNotCancelled(job);
  if (draft.records.length === 0) {
    await updateState({
      status: "empty",
      userId: options.userId,
      dateFilterKey: options.dateFilter?.key || "all",
      recordCount: 0,
      totalExpected: 0,
      detail: options.dateFilter
        ? describeEmptyResult(options.dateFilter, draft.availableRanges)
        : describeEmptyStatuses(options.categories, options.statuses, draft.emptyStatuses)
    });
    ensureNotCancelled(job);
    await chrome.storage.local.remove("exportDraft");
    return;
  }

  await updateState({
    status: "running",
    detail: options.format === "letterboxd" && options.delivery === "auto_import"
      ? "正在准备 Letterboxd 自动导入队列…"
      : "正在生成下载文件…"
  });
  ensureNotCancelled(job);
  const downloadResult = await downloadRecords(
    draft.records,
    options.format,
    options.userId,
    options.dateFilter,
    job,
    { categories: options.categories, delivery: options.delivery }
  );
  ensureNotCancelled(job);
  await updateState({
    status: "complete",
    userId: options.userId,
    dateFilterKey: options.dateFilter?.key || "all",
    recordCount: draft.records.length,
    totalExpected: options.dateFilter ? draft.records.length : (sumTotals(draft.totals) || draft.records.length),
    letterboxdTargets: options.format === "letterboxd" ? downloadResult.targets : [],
    letterboxdQueued: Boolean(downloadResult.queued),
    files: downloadResult.files || [],
    detail: options.format === "letterboxd"
      ? (downloadResult.queued
          ? `已整理 ${downloadResult.exportedCount} 条电影记录（共 ${downloadResult.fileCount} 批），点击下方按钮即可自动打开 Letterboxd 并上传到确认页。`
          : `Letterboxd 文件已按账户、Watchlist 和列表目标分类生成；共 ${downloadResult.exportedCount} 条记录、${downloadResult.fileCount} 个文件。`)
      : `文件已生成；${options.dateFilter?.label || "全部时间"}共 ${draft.records.length} 条记录、${downloadResult.fileCount} 个文件`
  });
  ensureNotCancelled(job);
  await chrome.storage.local.remove("exportDraft");
}

async function inspectDateBounds(job, userId, status, dateFilter, baseDelay, category = "movie") {
  const firstPage = await fetchCollectionPage(job, userId, status, 0, category);
  const firstDates = firstPage.records.map(record => record.markedAt).filter(Boolean).sort();
  const bounds = {
    empty: firstPage.records.length === 0,
    outside: "",
    oldest: firstDates[0] || "",
    newest: firstDates[firstDates.length - 1] || "",
    complete: firstPage.nextStart === null,
    total: firstPage.total
  };

  if (bounds.empty) return bounds;
  const firstPageClassification = classifyDateFilter(dateFilter, bounds);
  if (["newer", "older"].includes(firstPageClassification)) {
    bounds.outside = firstPageClassification;
    return bounds;
  }

  const firstPageHasMatch = firstDates.some(date => isDateInFilter(date, dateFilter));
  const firstPageCrossedLowerBoundary = firstDates.some(date => date < dateFilter.start);
  if (firstPageHasMatch || firstPageCrossedLowerBoundary || firstPage.nextStart === null) return bounds;

  const lastStart = Number.isFinite(firstPage.total) && firstPage.total > 0
    ? Math.floor((firstPage.total - 1) / PAGE_SIZE) * PAGE_SIZE
    : 0;

  if (lastStart > 0) {
    await cancellableDelay(job, jitter(baseDelay));
    const lastPage = await fetchCollectionPage(job, userId, status, lastStart, category);
    const lastDates = lastPage.records.map(record => record.markedAt).filter(Boolean).sort();
    if (lastDates.length) bounds.oldest = lastDates[0];
    bounds.complete = lastDates.length > 0 && lastPage.nextStart === null;
  }

  const completeClassification = classifyDateFilter(dateFilter, bounds);
  if (completeClassification === "older") bounds.outside = completeClassification;
  return bounds;
}

function describeSkippedStatus(status, dateFilter, bounds, category = "movie", showCategory = false) {
  const name = getTaskDisplayName(category, status, showCategory);
  if (bounds.empty) return `${name} · 当前列表没有任何记录`;
  if (bounds.outside === "newer") return `${name} · ${dateFilter.label}晚于最新记录 ${displayDate(bounds.newest)}`;
  if (bounds.outside === "older") return `${name} · ${dateFilter.label}早于最早记录 ${displayDate(bounds.oldest)}`;
  return `${name} · ${dateFilter.label}没有记录`;
}

function markStatusComplete(draft, taskKey) {
  if (!draft.completedStatuses.includes(taskKey)) draft.completedStatuses.push(taskKey);
}

function describeEmptyStatuses(categories, statuses, emptyTaskKeys = []) {
  const pairs = emptyTaskKeys.length
    ? emptyTaskKeys.map(key => {
        if (key.includes(":")) {
          const [category, status] = key.split(":");
          return { category, status };
        }
        return { category: "movie", status: key };
      })
    : categories.flatMap(category => statuses.map(status => ({ category, status })));
  const showCategory = categories.length > 1 || categories.some(category => category !== "movie");
  const names = pairs
    .filter(pair => VALID_STATUSES.includes(pair.status))
    .map(pair => getTaskDisplayName(pair.category, pair.status, showCategory));
  const scope = names.length === 1 ? `${names[0]}列表` : `所选的${names.join("、")}列表`;
  return `${scope}没有任何记录，因此没有生成空文件。`;
}

function describeEmptyResult(dateFilter, availableRanges) {
  const ranges = Object.values(availableRanges || {}).filter(range => !range.empty);
  const newestDates = ranges.map(range => range.newest).filter(Boolean).sort();
  const oldestDates = ranges.filter(range => range.complete).map(range => range.oldest).filter(Boolean).sort();
  let boundaryHint = "";

  if (newestDates.length && oldestDates.length === ranges.length) {
    boundaryHint = ` 所选列表的标记范围约为 ${displayDate(oldestDates[0])} 至 ${displayDate(newestDates[newestDates.length - 1])}。`;
  } else if (newestDates.length) {
    boundaryHint = ` 所选列表的最新标记日期为 ${displayDate(newestDates[newestDates.length - 1])}。`;
  }

  return `${dateFilter.label}没有符合条件的记录，因此没有生成空文件。${boundaryHint}`.trim();
}

function displayDate(value) {
  return String(value || "").replace(/-/g, "/");
}

async function fetchDoubanHtml(job, url) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fetchDoubanHtmlOnce(job, url);
    } catch (error) {
      if (!error?.retryable || attempt >= FETCH_RETRY_DELAYS_MS.length || job.cancelRequested) throw error;
      const delay = FETCH_RETRY_DELAYS_MS[attempt];
      try {
        await updateState({
          detail: `${error.message.replace(/[。.]?$/, "")}，${Math.round(delay / 1000)} 秒后自动重试（第 ${attempt + 1}/${FETCH_RETRY_DELAYS_MS.length} 次）…`
        });
      } catch {
        // 状态提示失败不影响重试本身。
      }
      await cancellableDelay(job, delay);
    }
  }
}

function retryableError(message) {
  const error = new Error(message);
  error.retryable = true;
  return error;
}

function isRetryableStatus(status) {
  return RATE_LIMIT_STATUSES.includes(status) || (status >= 500 && status <= 599);
}

async function fetchDoubanHtmlOnce(job, url) {
  ensureNotCancelled(job);
  const sameOrigin = typeof location?.origin === "string" && url.origin === location.origin;

  if (!sameOrigin && typeof chrome?.runtime?.sendMessage === "function") {
    const requestId = `proxy-${PROXY_ID_PREFIX}-${++proxyRequestCounter}`;
    job.activeProxyRequestId = requestId;
    try {
      let response;
      try {
        response = await chrome.runtime.sendMessage({
          type: "PROXY_FETCH",
          url: url.href,
          requestId,
          timeoutMs: FETCH_TIMEOUT_MS
        });
      } catch (runtimeError) {
        if (/context invalidated|receiving end does not exist/i.test(runtimeError?.message || "")) {
          throw new Error("扩展刚刚重新加载，请刷新当前豆瓣页面后再继续。");
        }
        throw runtimeError;
      }
      if (!response) throw new Error("无法连接到扩展后台服务，请重新加载扩展后重试。");
      if (response.aborted || job.cancelRequested) throw new DOMException("已暂停", "AbortError");
      if (response.timedOut) throw retryableError("豆瓣页面响应超时，当前进度已保存，请稍后重试并继续。");
      if (RATE_LIMIT_STATUSES.includes(response.status)) {
        throw retryableError("豆瓣暂时限制了访问。请暂停一会儿，再选择“重试并继续”。");
      }
      if (!response.ok) {
        if (response.status) {
          const message = `豆瓣页面返回了 ${response.status}，请稍后重试。`;
          throw isRetryableStatus(response.status) ? retryableError(message) : new Error(message);
        }
        throw retryableError(response.error || "跨子站读取豆瓣页面失败，请稍后重试。");
      }
      if (/accounts\.douban\.com\/passport\/login/.test(response.url || "")) {
        throw new Error("登录状态已失效，请重新登录豆瓣后继续。");
      }
      return { html: String(response.html || ""), url: response.url || url.href };
    } finally {
      if (job.activeProxyRequestId === requestId) job.activeProxyRequestId = null;
    }
  }

  job.abortController = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    job.abortController?.abort();
  }, FETCH_TIMEOUT_MS);
  let response;
  let html;
  try {
    response = await fetch(url, {
      credentials: "include",
      cache: "no-store",
      signal: job.abortController.signal,
      headers: { Accept: "text/html,application/xhtml+xml" }
    });
    if (RATE_LIMIT_STATUSES.includes(response.status)) {
      throw retryableError("豆瓣暂时限制了访问。请暂停一会儿，再选择“重试并继续”。");
    }
    if (!response.ok) {
      const message = `豆瓣页面返回了 ${response.status}，请稍后重试。`;
      throw isRetryableStatus(response.status) ? retryableError(message) : new Error(message);
    }
    if (/accounts\.douban\.com\/passport\/login/.test(response.url)) {
      throw new Error("登录状态已失效，请重新登录豆瓣后继续。");
    }
    html = await response.text();
    if (timedOut) throw new Error("豆瓣页面响应超时。");
    return { html, url: response.url || url.href };
  } catch (error) {
    if (timedOut) throw retryableError("豆瓣页面响应超时，当前进度已保存，请稍后重试并继续。");
    // fetch 本身抛出的 TypeError 代表网络中断等临时故障，可以自动重试。
    if (error?.name === "TypeError" && !job.cancelRequested) {
      throw retryableError("网络连接中断，当前进度已保存，请稍后重试并继续。");
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
    job.abortController = null;
  }
}

async function fetchCollectionPage(job, userId, status, start, category = "movie") {
  ensureNotCancelled(job);
  const config = getCategoryConfig(category);
  const cacheKey = `${category}:${status}:${start}`;
  if (job.pageCache?.has(cacheKey)) return job.pageCache.get(cacheKey);

  const url = userId === "__mine__"
    ? new URL(`${config.origin}/mine`)
    : new URL(`${config.origin}/people/${encodeURIComponent(userId)}/${status}`);
  if (userId === "__mine__") url.searchParams.set("status", status);
  url.searchParams.set("start", String(start));
  url.searchParams.set("sort", "time");
  url.searchParams.set("rating", "all");
  url.searchParams.set("filter", "all");
  url.searchParams.set("mode", config.mode);

  const { html, url: finalUrl } = await fetchDoubanHtml(job, url);

  const documentNode = new DOMParser().parseFromString(html, "text/html");
  if (isLoginPage(documentNode, finalUrl)) {
    throw new Error("登录状态已失效，请重新登录豆瓣后继续。");
  }
  const records = parseCollectionRecords(documentNode, status, category);
  if (records.length === 0 && /captcha|异常请求|检测到有异常请求|sec\.douban/i.test(html)) {
    throw new Error("豆瓣要求进行安全验证。请在页面中完成验证，再回来继续导出。");
  }
  const total = parseTotal(documentNode);
  const nextStart = parseNextStart(documentNode, start, config.origin);
  const empty = records.length === 0 && (total === 0 || (total === null && isClearlyEmpty(documentNode)));

  if (records.length === 0 && !empty) {
    const pageHint = start > 0 ? `第 ${Math.floor(start / PAGE_SIZE) + 1} 页` : "列表";
    const label = category === "movie" ? getStatusLabel(status, category) : `${config.name} · ${getStatusLabel(status, category)}`;
    throw new Error(`${label}${pageHint}暂时无法识别。请确认已登录豆瓣，刷新当前豆瓣页面后重试；若仍失败，请保留页面并反馈。`);
  }

  const result = { records, total, nextStart, empty };
  job.pageCache?.set(cacheKey, result);
  return result;
}

function isLoginPage(documentNode, responseUrl = "") {
  const title = cleanText(documentNode?.title || documentNode?.querySelector?.("title")?.textContent);
  const url = String(responseUrl || "");
  return /accounts\.douban\.com\/passport\/login|\/login(?:[/?#]|$)/i.test(url)
    || /登录豆瓣|豆瓣登录|log\s*in/i.test(title);
}

function findSubjectTitleLink(item) {
  const prioritySelectors = [
    '.info h2 a[href*="/subject/"]',
    '.info .title a[href*="/subject/"]',
    '.title a[href*="/subject/"]'
  ];
  for (const selector of prioritySelectors) {
    const link = item.querySelector(selector);
    if (link) return link;
  }
  const links = [...item.querySelectorAll('a[href*="/subject/"]')];
  return links.find(link => cleanText(link.textContent))
    || links.find(link => cleanText(link.getAttribute?.("title")))
    || links[0]
    || item.querySelector('a[href*=".douban.com/subject/"]');
}

function extractItemComment(item, category) {
  const directComment = cleanText(item.querySelector(".comment")?.textContent);
  if (directComment) return directComment;

  // 豆瓣音乐 grid 视图中的短评有时位于无 .comment 类名的独立 li 节点中。
  if (category === "music") {
    const listItems = [...item.querySelectorAll(".info ul li, .info li")];
    for (const li of listItems) {
      const className = String(li.className || "");
      if (/\b(?:title|intro|pub|opt-r|opt-l)\b/.test(className)) continue;
      if (li.querySelector?.('.date, .tags, .opt-r, [class*="rating"], a[href*="/subject/"], a.j')) continue;
      const text = cleanText(li.textContent);
      if (text && !/^(?:修改|删除|有用|标签[:：])/.test(text)) {
        return text;
      }
    }
  }
  return "";
}

function parseCollectionRecords(documentNode, status, category = "movie") {
  const config = getCategoryConfig(category);
  const candidates = [...documentNode.querySelectorAll(".list-view .item, .grid-view .item, .interest-list .subject-item, #content .subject-item, #content .item")];
  const records = [];

  for (const item of candidates) {
    try {
      const subjectLink = findSubjectTitleLink(item);
      if (!subjectLink) continue;

      const url = normalizeSubjectUrl(subjectLink.href, category);
      const subjectId = url.match(/\/subject\/(\d+)/)?.[1] || "";
      const coverNode = item.querySelector(".pic img, img");
      const rawTitle = cleanText(subjectLink.textContent)
        || cleanText(subjectLink.getAttribute?.("title"))
        || cleanText(coverNode?.getAttribute?.("alt") || coverNode?.alt);
      const fullTitle = rawTitle.replace(/^\[.*?\]\s*/, "");
      const { title, originalTitle } = splitDisplayTitle(fullTitle);
      const ratingElement = [...item.querySelectorAll('[class*="rating"]')].find(element => /rating[1-5]-t/.test(element.className));
      const ratingMatch = ratingElement?.className.match(/rating([1-5])-t/);
      const stars = ratingMatch ? Number(ratingMatch[1]) : null;
      const dateText = cleanText(item.querySelector(".date")?.textContent);
      const tagsText = cleanText(item.querySelector(".tags")?.textContent).replace(/^标签[:：]\s*/, "");
      const infoText = cleanText(item.querySelector(".intro, .pub")?.textContent);
      const extraFields = config.id === "book"
        ? parseBookInfo(infoText)
        : config.id === "music"
          ? parseMusicInfo(infoText)
          : {};

      records.push({
        category: config.id,
        categoryName: config.name,
        status,
        statusName: getStatusLabel(status, category),
        subjectId,
        title,
        originalTitle,
        url,
        cover: coverNode?.getAttribute?.("data-origin") || coverNode?.src || "",
        info: infoText,
        ...extraFields,
        stars,
        rating: stars ? stars * 2 : null,
        markedAt: dateText.match(/\d{4}-\d{2}-\d{2}/)?.[0] || "",
        tags: tagsText,
        comment: extractItemComment(item, config.id),
        exportedAt: new Date().toISOString()
      });
    } catch (itemError) {
      // 单条条目结构异常时跳过该条目，避免拖垮整页导出。
      console.warn("dou_archive: 跳过异常条目", itemError);
    }
  }

  return records;
}

function parseTotal(documentNode) {
  const subjectNum = cleanText(documentNode.querySelector(".subject-num")?.textContent);
  const subjectMatch = subjectNum.match(/(?:\/|\()\s*([\d,]+)\s*\)?$/);
  if (subjectMatch) return Number(subjectMatch[1].replace(/,/g, ""));
  if (/^0\s*(?:部|本|张|首|条|个|项|条目|记录)?$/.test(subjectNum)) return 0;

  const currentPage = documentNode.querySelector(".paginator .thispage[data-total-page]");
  const totalPages = Number(currentPage?.getAttribute("data-total-page"));
  return Number.isFinite(totalPages) && totalPages > 0 ? totalPages * PAGE_SIZE : null;
}

function parseNextStart(documentNode, currentStart, baseOrigin = location.origin) {
  const nextLink = documentNode.querySelector('.paginator .next a[href], .next a[href], a[rel="next"]');
  const links = nextLink ? [nextLink] : [...documentNode.querySelectorAll('.paginator a[href*="start="]')];
  const starts = [];
  for (const link of links) {
    try {
      const candidate = Number(new URL(link.href, baseOrigin).searchParams.get("start"));
      if (Number.isFinite(candidate) && candidate > currentStart) starts.push(candidate);
    } catch {
      // 忽略无法解析的分页链接，继续检查其他候选。
    }
  }
  return starts.length ? Math.min(...starts) : null;
}

function isClearlyEmpty(documentNode) {
  const content = cleanText(documentNode.querySelector("#content")?.textContent || documentNode.body?.textContent);
  const subjectNum = cleanText(documentNode.querySelector(".subject-num")?.textContent);
  if (subjectNum && /(?:^|[^\d])0\s*(?:部|本|张|首|条|个|项|条目|记录)?\s*[)）]?$/.test(subjectNum)) return true;
  if (!content) return false;

  return /还没有(?:任何)?(?:记录|条目|电影|影片|书籍|图书|书|音乐|唱片|专辑)|暂无(?:任何)?(?:记录|条目|电影|影片|书籍|图书|书|音乐|唱片|专辑|内容)|没有(?:任何)?(?:记录|条目|电影|影片|书籍|图书|书|音乐|唱片|专辑)|(?:列表|页面)[^。\n]{0,12}(?:为空|没有记录)|(?:^|[^\d])(?:0|零)\s*(?:部|本|张|首|条|个|项|条目|记录)/.test(content);
}

async function detectUserId() {
  // 浏览其他人的主页不会改变当前登录账号。
  const cookieUserId = extractUserIdFromDbcl2(document.cookie);
  if (cookieUserId) return cookieUserId;

  const currentOrigin = typeof location?.origin === "string" && location.origin.endsWith(".douban.com")
    ? location.origin
    : "https://movie.douban.com";
  const mineUrl = currentOrigin === "https://www.douban.com"
    ? "https://www.douban.com/mine/"
    : `${currentOrigin}/mine?status=collect`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(mineUrl, {
      credentials: "include", cache: "no-store", signal: controller.signal
    });
    const mineUserId = response.ok ? extractUserIdFromMineUrl(response.url) : "";
    if (mineUserId) return mineUserId;
  } catch {
    // 失败时继续使用豆瓣为当前登录账号提供的 mine 入口。
  } finally {
    clearTimeout(timeoutId);
  }

  // “mine” 是豆瓣为当前登录账号提供的稳定入口，不需要暴露 Cookie 或账号 ID。
  return "__mine__";
}

async function checkStructure(options, job = { abortController: null, activeProxyRequestId: null, cancelRequested: false, pageCache: new Map() }) {
  const categoryStatuses = normalizeCategoryStatuses(options);
  const categories = VALID_CATEGORIES.filter(category => categoryStatuses[category]?.length);
  const userId = String(options?.userId || "").trim();
  if (!userId || !categories.length) {
    throw new Error("页面检查设置不完整。");
  }

  const results = [];
  const pairs = categories.flatMap(category => categoryStatuses[category].map(status => ({ category, status })));
  for (let index = 0; index < pairs.length; index += 1) {
    const { category, status } = pairs[index];
    const config = getCategoryConfig(category);
    const page = await fetchCollectionPage(job, userId, status, 0, category);
    const sample = page.records.slice(0, 5);
    results.push({
      category,
      categoryName: config.name,
      status,
      statusName: getStatusLabel(status, category),
      records: page.records.length,
      total: page.total,
      hasNext: page.nextStart !== null,
      empty: Boolean(page.empty),
      fields: {
        title: sample.filter(record => record.title).length,
        link: sample.filter(record => record.url).length,
        date: sample.filter(record => record.markedAt).length,
        rating: sample.filter(record => record.rating !== null).length,
        tags: sample.filter(record => record.tags).length,
        comment: sample.filter(record => record.comment).length
      }
    });
    if (index < pairs.length - 1) await cancellableDelay(job, 900);
  }
  return results;
}

async function loadCompatibleDraft(options) {
  const { exportDraft } = await chrome.storage.local.get("exportDraft");
  if (!exportDraft || ![2, DRAFT_VERSION].includes(exportDraft.version)) return null;
  const draftRuleKeys = normalizeRules(exportDraft).map(rule => `${rule.category}:${rule.status}:${rule.dateFilter?.key || "all"}`);
  const optionRuleKeys = (options.rules || normalizeRules(options)).map(rule => `${rule.category}:${rule.status}:${rule.dateFilter?.key || "all"}`);
  const sameRules = JSON.stringify(draftRuleKeys) === JSON.stringify(optionRuleKeys);
  return exportDraft.userId === options.userId
    && exportDraft.format === options.format
    && sameRules
    ? exportDraft
    : null;
}

async function saveDraft(draft) {
  try {
    await chrome.storage.local.set({ exportDraft: draft });
  } catch (error) {
    if (/quota|QUOTA_BYTES/i.test(error?.message || "")) {
      throw new Error("本地缓存空间不足，当前任务无法继续。请恢复初始状态后缩小导出范围重试。");
    }
    throw new Error("无法保存导出进度，请检查浏览器存储设置后重试。");
  }
}

async function updateState(partial) {
  const { exportState } = await chrome.storage.local.get("exportState");
  await chrome.storage.local.set({
    exportState: {
      ...(exportState || {}),
      ...partial,
      updatedAt: new Date().toISOString()
    }
  });
}

async function finishWithError(job, error) {
  if (!job) return;
  try {
    if (job.discardOnFinish) return;
    const isPaused = job.cancelRequested || error?.name === "AbortError";
    const { exportDraft } = await chrome.storage.local.get("exportDraft");
    if (job.discardOnFinish) return;
    await updateState({
      status: isPaused ? "paused" : "error",
      userId: job.options.userId,
      tabId: job.options.tabId,
      options: { ...job.options, resume: false },
      recordCount: exportDraft?.records?.length || 0,
      totalExpected: job.options.dateFilter ? null : sumTotals(exportDraft?.totals),
      detail: isPaused ? "当前进度已保存，下次可以继续" : "进度已经保存，可稍后重试",
      error: isPaused ? "" : (error?.message || "导出过程中发生未知错误。")
    });
  } catch (stateError) {
    // 存储本身异常时不要再抛出未处理的 Promise 错误，避免页面脚本失去响应。
    console.error("dou_archive: 无法保存任务状态", stateError);
  }
}

function ensureNotCancelled(job) {
  if (job.cancelRequested) throw new DOMException("已暂停", "AbortError");
}

function cancellableDelay(job, milliseconds) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (job.cancelRequested) {
        clearInterval(timer);
        reject(new DOMException("已暂停", "AbortError"));
      } else if (Date.now() - started >= milliseconds) {
        clearInterval(timer);
        resolve();
      }
    }, 120);
  });
}

function jitter(baseDelay) {
  return Math.round(baseDelay * (0.78 + Math.random() * 0.44));
}

function sumTotals(totals = {}) {
  const values = Object.values(totals).filter(value => Number.isFinite(value));
  return values.length ? values.reduce((sum, value) => sum + value, 0) : null;
}

function normalizeSubjectUrl(url, category = "movie") {
  const match = String(url || "").match(/https?:\/\/(?:movie|book|music)\.douban\.com\/subject\/\d+\/?/);
  if (match) return match[0].replace(/\/$/, "");
  const idMatch = String(url || "").match(/\/subject\/(\d+)/);
  if (idMatch) return `${getCategoryConfig(category).origin}/subject/${idMatch[1]}`;
  return String(url || "");
}

async function downloadRecords(records, format, userId, dateFilter, job, extra = {}) {
  const date = new Date().toISOString().slice(0, 10);
  const filterPart = dateFilter ? `-${dateFilter.fileLabel}` : "";
  const categories = Array.isArray(extra.categories) && extra.categories.length ? extra.categories : ["movie"];
  const baseName = `纳豆-dou_archive-${safeFilePart(userId)}${filterPart}-${date}`;

  if (format === "letterboxd") {
    const movieRecords = records.filter(record => !record.category || record.category === "movie");
    const groups = [
      { status: "collect", target: "account", label: "watched", targetLabel: "看过（账户）", url: "https://letterboxd.com/import/" },
      { status: "wish", target: "watchlist", label: "watchlist", targetLabel: "想看（Watchlist）", url: "https://letterboxd.com/watchlist/" },
      { status: "do", target: "list", label: "list", targetLabel: "在看（普通列表）", url: "https://letterboxd.com/list/new/" }
    ];
    const targets = [];
    const files = [];
    const downloads = [];
    const batches = [];
    for (const group of groups) {
      const matchingRecords = movieRecords.filter(record => record.status === group.status);
      if (!matchingRecords.length) continue;
      targets.push(group.target);
      const parts = splitLetterboxdCsv(matchingRecords, group.target);
      parts.forEach((part, index) => {
        const suffix = parts.length > 1 ? `-part-${index + 1}` : "";
        const fileName = `letterboxd-${group.label}-${safeFilePart(userId)}${filterPart}-${date}${suffix}.csv`;
        files.push({
          name: fileName,
          targetLabel: group.target === "account" ? "账户" : group.target === "watchlist" ? "Watchlist" : "普通列表",
          records: part.recordCount,
          bytes: part.bytes,
          oversize: part.bytes > LETTERBOXD_SAFE_MAX_BYTES
        });
        downloads.push({ name: fileName, content: part.content });
        batches.push({
          id: `batch-${batches.length}`,
          target: group.target,
          targetLabel: group.targetLabel,
          url: group.url,
          listTitle: group.target === "list" ? `豆瓣在看 (${date})` : "",
          fileName,
          recordCount: part.recordCount,
          bytes: part.bytes,
          oversize: part.bytes > LETTERBOXD_SAFE_MAX_BYTES,
          content: `\uFEFF${part.content}`,
          status: "pending"
        });
      });
    }
    if (extra.delivery === "auto_import") {
      ensureNotCancelled(job);
      await chrome.storage.local.set({
        letterboxdQueue: {
          createdAt: new Date().toISOString(),
          userId,
          active: false,
          currentIndex: 0,
          batches
        }
      });
      return { exportedCount: movieRecords.length, fileCount: files.length, targets, files, queued: true };
    }
    for (let index = 0; index < downloads.length; index += 1) {
      ensureNotCancelled(job);
      const file = downloads[index];
      downloadBlob(file.name, `\uFEFF${file.content}`, "text/csv;charset=utf-8");
      if (index < downloads.length - 1) await cancellableDelay(job, 180);
    }
    return { exportedCount: movieRecords.length, fileCount: files.length, targets, files, queued: false };
  }

  const encoder = new TextEncoder();
  if (format === "json") {
    const content = JSON.stringify({
      exportedAt: new Date().toISOString(),
      userId,
      categories,
      dateFilter: dateFilter ? {
        mode: dateFilter.mode,
        year: dateFilter.year || null,
        month: dateFilter.month || null,
        start: dateFilter.start,
        end: dateFilter.endInclusive || null,
        toToday: dateFilter.toToday || false,
        label: dateFilter.label
      } : null,
      count: records.length,
      records
    }, null, 2);
    const fileName = `${baseName}.json`;
    ensureNotCancelled(job);
    downloadBlob(fileName, content, "application/json;charset=utf-8");
    return {
      exportedCount: records.length,
      fileCount: 1,
      files: [{
        name: fileName,
        targetLabel: "JSON",
        records: records.length,
        bytes: encoder.encode(content).length
      }]
    };
  }

  // CSV 模式：按品类分别生成带有专属表头的文件，避免电影/读书/音乐字段混杂。
  const presentCategories = VALID_CATEGORIES.filter(category =>
    records.some(record => (record.category || "movie") === category)
  );
  const downloads = [];
  const files = [];

  for (const category of presentCategories) {
    const groupRecords = records.filter(record => (record.category || "movie") === category);
    const config = getCategoryConfig(category);
    const csvContent = `\uFEFF${toCsv(groupRecords, category)}`;
    const fileName = presentCategories.length === 1 && category === "movie"
      ? `${baseName}.csv`
      : `纳豆-${config.name}-${safeFilePart(userId)}${filterPart}-${date}.csv`;
    downloads.push({ name: fileName, content: csvContent });
    files.push({
      name: fileName,
      targetLabel: `${config.name} CSV`,
      records: groupRecords.length,
      bytes: encoder.encode(csvContent).length
    });
  }

  for (let index = 0; index < downloads.length; index += 1) {
    ensureNotCancelled(job);
    const file = downloads[index];
    downloadBlob(file.name, file.content, "text/csv;charset=utf-8");
    if (index < downloads.length - 1) await cancellableDelay(job, 180);
  }

  return {
    exportedCount: records.length,
    fileCount: files.length,
    files
  };
}

function downloadBlob(fileName, content, type) {
  const blob = new Blob([content], { type });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.style.display = "none";
  document.documentElement.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
}

function splitLetterboxdCsv(records, target = "account", maxBytes = LETTERBOXD_SAFE_MAX_BYTES, maxRecords = LETTERBOXD_SAFE_MAX_RECORDS) {
  const columns = target === "account"
    ? ["Title", "Year", "Rating10", "WatchedDate", "Tags", "Review"]
    : target === "list"
      ? ["Title", "Year", "Review"]
      : ["Title", "Year"];
  const header = columns.join(",");
  const encoder = new TextEncoder();
  const parts = [];
  let lines = [header];
  let bytes = encoder.encode(`\uFEFF${header}\r\n`).length;

  const pushPart = () => {
    parts.push({
      content: lines.join("\r\n"),
      recordCount: lines.length - 1,
      bytes: bytes - 2
    });
  };

  for (const source of records) {
    const record = target === "list" ? toLetterboxdListRecord(source) : toLetterboxdRecord(source);
    const line = columns.map(key => csvCell(record[key])).join(",");
    const lineBytes = encoder.encode(`${line}\r\n`).length;
    if (lines.length > 1 && (bytes + lineBytes > maxBytes || lines.length - 1 >= maxRecords)) {
      pushPart();
      lines = [header];
      bytes = encoder.encode(`\uFEFF${header}\r\n`).length;
    }
    lines.push(line);
    bytes += lineBytes;
  }
  pushPart();
  return parts;
}

function toCsv(records, category = "movie") {
  const columnsByCategory = {
    movie: [
      ["状态", "statusName"],
      ["豆瓣条目ID", "subjectId"],
      ["片名", "title"],
      ["原名/别名", "originalTitle"],
      ["豆瓣链接", "url"],
      ["封面链接", "cover"],
      ["影片信息", "info"],
      ["我的评分(10分)", "rating"],
      ["星级", "stars"],
      ["标记日期", "markedAt"],
      ["标签", "tags"],
      ["短评", "comment"]
    ],
    book: [
      ["状态", "statusName"],
      ["豆瓣条目ID", "subjectId"],
      ["书名", "title"],
      ["原名/别名", "originalTitle"],
      ["作者", "author"],
      ["出版社", "publisher"],
      ["出版时间", "publishDate"],
      ["出版信息", "info"],
      ["豆瓣链接", "url"],
      ["封面链接", "cover"],
      ["我的评分(10分)", "rating"],
      ["星级", "stars"],
      ["标记日期", "markedAt"],
      ["标签", "tags"],
      ["短评", "comment"]
    ],
    music: [
      ["状态", "statusName"],
      ["豆瓣条目ID", "subjectId"],
      ["专辑/单曲名", "title"],
      ["原名/别名", "originalTitle"],
      ["歌手/表演者", "artist"],
      ["发行时间", "releaseDate"],
      ["类型", "albumType"],
      ["介质", "medium"],
      ["流派", "genre"],
      ["专辑信息", "info"],
      ["豆瓣链接", "url"],
      ["封面链接", "cover"],
      ["我的评分(10分)", "rating"],
      ["星级", "stars"],
      ["标记日期", "markedAt"],
      ["标签", "tags"],
      ["短评", "comment"]
    ]
  };
  const columns = columnsByCategory[category] || columnsByCategory.movie;
  const lines = [columns.map(([label]) => csvCell(label)).join(",")];
  for (const record of records) {
    lines.push(columns.map(([, key]) => csvCell(record[key])).join(","));
  }
  return lines.join("\r\n");
}

function csvCell(value) {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function safeFilePart(value) {
  const filePart = value === "__mine__" ? "当前账号" : String(value || "user");
  return filePart.replace(/[\\/:*?"<>|]/g, "-").slice(0, 60);
}
