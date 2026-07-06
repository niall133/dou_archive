const STATUS_NAMES = {
  collect: "看过",
  wish: "想看",
  do: "在看"
};

const PAGE_SIZE = 15;
const MAX_PAGES_PER_STATUS = 5000;
const DRAFT_VERSION = 2;
const FETCH_TIMEOUT_MS = 30000;
const { cleanText, splitDisplayTitle, buildDateFilter, isDateInFilter, classifyDateFilter, toLetterboxdRecord, toLetterboxdListRecord } = globalThis.DoubanParserUtils;
let currentJob = null;

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === "PING") {
    detectUserId()
      .then(userId => sendResponse({ ready: true, userId, running: Boolean(currentJob?.running) }))
      .catch(() => sendResponse({ ready: true, userId: "__mine__", running: Boolean(currentJob?.running) }));
    return true;
  }

  if (message.type === "START_EXPORT") {
    if (currentJob?.running) {
      sendResponse({ ok: false, error: "已有导出任务正在进行。" });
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
    runExport(job).catch(error => finishWithError(job, error));
    return false;
  }

  if (message.type === "CHECK_STRUCTURE") {
    if (currentJob?.running) {
      sendResponse({ ok: false, error: "请先暂停正在进行的导出。" });
      return false;
    }
    checkStructure(message.options)
      .then(results => sendResponse({ ok: true, results }))
      .catch(error => sendResponse({ ok: false, error: error?.message || "当前页面结构无法识别。" }));
    return true;
  }

  if (message.type === "CANCEL_EXPORT") {
    if (currentJob?.running) {
      currentJob.cancelRequested = true;
      currentJob.abortController?.abort();
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === "RESET_EXPORT_DATA") {
    if (currentJob) {
      currentJob.discardOnFinish = true;
      currentJob.cancelRequested = true;
      currentJob.abortController?.abort();
    }
    chrome.storage.local.clear()
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  return false;
});

function createJob(options) {
  const statuses = [...new Set(Array.isArray(options?.statuses)
    ? options.statuses.filter(status => STATUS_NAMES[status])
    : [])];
  const userId = String(options?.userId || "").trim();
  if (!statuses.length || !userId) throw new Error("请选择至少一种记录，并确认豆瓣账号已经连接。");

  return {
    running: true,
    cancelRequested: false,
    abortController: null,
    pageCache: new Map(),
    options: {
      statuses,
      format: ["json", "letterboxd"].includes(options?.format) ? options.format : "csv",
      userId,
      baseDelay: Math.min(15000, Math.max(1800, Number(options?.baseDelay) || 3200)),
      dateFilter: buildDateFilter(options?.dateFilter),
      resume: Boolean(options?.resume)
    }
  };
}

async function runExport(job) {
  const { options } = job;
  if (!options.userId || !options.statuses.length) throw new Error("导出设置不完整。");

  let draft = options.resume ? await loadCompatibleDraft(options) : null;
  if (!draft) {
    draft = {
      version: DRAFT_VERSION,
      userId: options.userId,
      statuses: options.statuses,
      format: options.format,
      dateFilter: options.dateFilter,
      records: [],
      completedStatuses: [],
      nextStarts: {},
      totals: {},
      availableRanges: {},
      createdAt: new Date().toISOString()
    };
    await saveDraft(draft);
  }

  draft.availableRanges ||= {};
  draft.dateFilter = options.dateFilter;

  await updateState({
    status: "running",
    userId: options.userId,
    dateFilterKey: options.dateFilter?.key || "all",
    recordCount: draft.records.length,
    totalExpected: options.dateFilter ? null : sumTotals(draft.totals),
    detail: draft.records.length
      ? `从已保存的 ${draft.records.length} 条记录继续`
      : options.dateFilter ? `正在确认${options.dateFilter.label}与现有记录的时间边界…` : "正在确认列表…"
  });

  const existingRecordKeys = new Set(
    draft.records.map(record => `${record.status}:${record.subjectId || record.url}`)
  );

  for (const status of options.statuses) {
    if (draft.completedStatuses.includes(status)) continue;
    let start = Number(draft.nextStarts[status] || 0);
    let page = Math.floor(start / PAGE_SIZE) + 1;

    if (options.dateFilter && start === 0 && !draft.availableRanges[status]) {
      await updateState({
        status: "running",
        currentStatus: status,
        recordCount: draft.records.length,
        totalExpected: null,
        detail: `${STATUS_NAMES[status]} · 正在快速确认最早和最新标记日期`
      });

      const bounds = await inspectDateBounds(job, options.userId, status, options.dateFilter, options.baseDelay);
      draft.availableRanges[status] = bounds;
      if (bounds.total !== null) draft.totals[status] = bounds.total;

      if (bounds.empty || bounds.outside) {
        draft.completedStatuses.push(status);
        delete draft.nextStarts[status];
        await saveDraft(draft);
        await updateState({
          status: "running",
          currentStatus: status,
          recordCount: draft.records.length,
          totalExpected: null,
          detail: describeSkippedStatus(status, options.dateFilter, bounds)
        });
        continue;
      }
    }

    while (page <= MAX_PAGES_PER_STATUS) {
      ensureNotCancelled(job);
      const result = await fetchCollectionPage(job, options.userId, status, start);
      if (result.total !== null) draft.totals[status] = result.total;

      const matchingRecords = options.dateFilter
        ? result.records.filter(record => isDateInFilter(record.markedAt, options.dateFilter))
        : result.records;
      for (const record of matchingRecords) {
        const key = `${record.status}:${record.subjectId || record.url}`;
        if (!existingRecordKeys.has(key)) {
          existingRecordKeys.add(key);
          draft.records.push(record);
        }
      }

      const totalExpected = options.dateFilter ? null : sumTotals(draft.totals);
      const crossedLowerBoundary = options.dateFilter && result.records.some(record => record.markedAt && record.markedAt < options.dateFilter.start);
      const hasNext = result.nextStart !== null && result.records.length > 0 && !crossedLowerBoundary;
      if (hasNext) draft.nextStarts[status] = result.nextStart;
      else {
        draft.completedStatuses.push(status);
        delete draft.nextStarts[status];
      }

      await saveDraft(draft);
      await updateState({
        status: "running",
        userId: options.userId,
        currentStatus: status,
        recordCount: draft.records.length,
        totalExpected,
        page,
        detail: hasNext
          ? `${STATUS_NAMES[status]} · 已检查第 ${page} 页，命中 ${draft.records.filter(record => record.status === status).length} 条`
          : `${STATUS_NAMES[status]} · ${options.dateFilter?.label || "全部时间"}共命中 ${draft.records.filter(record => record.status === status).length} 条`
      });

      if (!hasNext) break;
      start = result.nextStart;
      page += 1;
      await cancellableDelay(job, jitter(options.baseDelay));
    }

    if (page > MAX_PAGES_PER_STATUS) throw new Error(`${STATUS_NAMES[status]}记录页数异常，已为安全起见停止。`);
  }

  ensureNotCancelled(job);
  if (draft.records.length === 0) {
    job.running = false;
    await updateState({
      status: "empty",
      userId: options.userId,
      dateFilterKey: options.dateFilter?.key || "all",
      recordCount: 0,
      totalExpected: 0,
      detail: options.dateFilter
        ? describeEmptyResult(options.dateFilter, draft.availableRanges)
        : "所选列表没有可导出的记录，因此没有生成空文件。"
    });
    await chrome.storage.local.remove("exportDraft");
    return;
  }

  const downloadResult = downloadRecords(draft.records, options.format, options.userId, options.dateFilter);
  job.running = false;
  await updateState({
    status: "complete",
    userId: options.userId,
    dateFilterKey: options.dateFilter?.key || "all",
    recordCount: draft.records.length,
    totalExpected: options.dateFilter ? draft.records.length : (sumTotals(draft.totals) || draft.records.length),
    letterboxdTargets: options.format === "letterboxd" ? downloadResult.targets : [],
    detail: options.format === "letterboxd"
      ? `Letterboxd 文件已按账户、Watchlist 和列表目标分类生成；共 ${downloadResult.exportedCount} 条记录、${downloadResult.fileCount} 个文件`
      : `文件已生成；${options.dateFilter?.label || "全部时间"}共 ${draft.records.length} 条记录`
  });
  await chrome.storage.local.remove("exportDraft");
}

async function inspectDateBounds(job, userId, status, dateFilter, baseDelay) {
  const firstPage = await fetchCollectionPage(job, userId, status, 0);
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
    const lastPage = await fetchCollectionPage(job, userId, status, lastStart);
    const lastDates = lastPage.records.map(record => record.markedAt).filter(Boolean).sort();
    if (lastDates.length) bounds.oldest = lastDates[0];
    bounds.complete = true;
  }

  const completeClassification = classifyDateFilter(dateFilter, bounds);
  if (completeClassification === "older") bounds.outside = completeClassification;
  return bounds;
}

function describeSkippedStatus(status, dateFilter, bounds) {
  const name = STATUS_NAMES[status];
  if (bounds.empty) return `${name} · 当前列表没有任何记录`;
  if (bounds.outside === "newer") return `${name} · ${dateFilter.label}晚于最新记录 ${displayDate(bounds.newest)}`;
  if (bounds.outside === "older") return `${name} · ${dateFilter.label}早于最早记录 ${displayDate(bounds.oldest)}`;
  return `${name} · ${dateFilter.label}没有记录`;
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

async function fetchCollectionPage(job, userId, status, start) {
  const cacheKey = `${status}:${start}`;
  if (job.pageCache?.has(cacheKey)) return job.pageCache.get(cacheKey);

  const url = userId === "__mine__"
    ? new URL("https://movie.douban.com/mine")
    : new URL(`https://movie.douban.com/people/${encodeURIComponent(userId)}/${status}`);
  if (userId === "__mine__") url.searchParams.set("status", status);
  url.searchParams.set("start", String(start));
  url.searchParams.set("sort", "time");
  url.searchParams.set("rating", "all");
  url.searchParams.set("filter", "all");
  url.searchParams.set("mode", "list");

  job.abortController = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    job.abortController?.abort();
  }, FETCH_TIMEOUT_MS);
  let response;
  try {
    response = await fetch(url, {
      credentials: "include",
      cache: "no-store",
      signal: job.abortController.signal,
      headers: { Accept: "text/html,application/xhtml+xml" }
    });
  } catch (error) {
    if (timedOut) throw new Error("豆瓣页面响应超时，当前进度已保存，请稍后重试并继续。");
    throw error;
  } finally {
    clearTimeout(timeoutId);
    job.abortController = null;
  }

  if ([403, 418, 429].includes(response.status)) {
    throw new Error("豆瓣暂时限制了访问。请暂停一会儿，再选择“重试并继续”。");
  }
  if (!response.ok) throw new Error(`豆瓣页面返回了 ${response.status}，请稍后重试。`);
  if (/accounts\.douban\.com\/passport\/login/.test(response.url)) throw new Error("登录状态已失效，请重新登录豆瓣后继续。");

  const html = await response.text();
  if (/captcha|异常请求|检测到有异常请求|sec\.douban/i.test(html)) {
    throw new Error("豆瓣要求进行安全验证。请在页面中完成验证，再回来继续导出。");
  }

  const documentNode = new DOMParser().parseFromString(html, "text/html");
  const records = parseCollectionRecords(documentNode, status);
  const total = parseTotal(documentNode);
  const nextStart = parseNextStart(documentNode, start);

  if (start === 0 && records.length === 0 && !isClearlyEmpty(documentNode)) {
    const title = documentNode.title || "";
    if (/登录/.test(title)) throw new Error("请先登录豆瓣账号，再重新导出。");
    throw new Error(`${STATUS_NAMES[status]}页面结构暂时无法识别，请把当前页面保留并反馈给开发者。`);
  }

  const result = { records, total, nextStart };
  job.pageCache?.set(cacheKey, result);
  return result;
}

function parseCollectionRecords(documentNode, status) {
  const candidates = [...documentNode.querySelectorAll(".list-view .item, #content .item")];
  const records = [];

  for (const item of candidates) {
    const subjectLink = item.querySelector('.info .title a[href*="/subject/"], .title a[href*="/subject/"], a[href*="movie.douban.com/subject/"]');
    if (!subjectLink) continue;

    const url = normalizeSubjectUrl(subjectLink.href);
    const subjectId = url.match(/\/subject\/(\d+)/)?.[1] || "";
    const fullTitle = cleanText(subjectLink.textContent).replace(/^\[.*?\]\s*/, "");
    const { title, originalTitle } = splitDisplayTitle(fullTitle);
    const ratingElement = [...item.querySelectorAll('[class*="rating"]')].find(element => /rating[1-5]-t/.test(element.className));
    const ratingMatch = ratingElement?.className.match(/rating([1-5])-t/);
    const stars = ratingMatch ? Number(ratingMatch[1]) : null;
    const dateText = cleanText(item.querySelector(".date")?.textContent);
    const tagsText = cleanText(item.querySelector(".tags")?.textContent).replace(/^标签[:：]\s*/, "");
    const coverNode = item.querySelector(".pic img, img");

    records.push({
      status,
      statusName: STATUS_NAMES[status],
      subjectId,
      title,
      originalTitle,
      url,
      cover: coverNode?.getAttribute("data-origin") || coverNode?.src || "",
      info: cleanText(item.querySelector(".intro")?.textContent),
      stars,
      rating: stars ? stars * 2 : null,
      markedAt: dateText.match(/\d{4}-\d{2}-\d{2}/)?.[0] || "",
      tags: tagsText,
      comment: cleanText(item.querySelector(".comment")?.textContent),
      exportedAt: new Date().toISOString()
    });
  }

  return records;
}

function parseTotal(documentNode) {
  const subjectNum = cleanText(documentNode.querySelector(".subject-num")?.textContent);
  const subjectMatch = subjectNum.match(/\/\s*([\d,]+)\s*\)?$/);
  if (subjectMatch) return Number(subjectMatch[1].replace(/,/g, ""));

  const currentPage = documentNode.querySelector(".paginator .thispage[data-total-page]");
  const totalPages = Number(currentPage?.getAttribute("data-total-page"));
  return Number.isFinite(totalPages) && totalPages > 0 ? totalPages * PAGE_SIZE : null;
}

function parseNextStart(documentNode, currentStart) {
  const nextLink = documentNode.querySelector('.paginator .next a[href], .next a[href], a[rel="next"]');
  const links = nextLink ? [nextLink] : [...documentNode.querySelectorAll('.paginator a[href*="start="]')];
  const starts = [];
  for (const link of links) {
    try {
      const candidate = Number(new URL(link.href, location.origin).searchParams.get("start"));
      if (Number.isFinite(candidate) && candidate > currentStart) starts.push(candidate);
    } catch {
      // 忽略无法解析的分页链接，继续检查其他候选。
    }
  }
  return starts.length ? Math.min(...starts) : null;
}

function isClearlyEmpty(documentNode) {
  const content = cleanText(documentNode.querySelector("#content")?.textContent);
  return /还没有|暂无|0\s*部|没有任何/.test(content);
}

async function detectUserId() {
  const currentMatch = location.pathname.match(/^\/people\/([^/]+)/);
  if (currentMatch) return decodeURIComponent(currentMatch[1]);

  const cookieMatch = document.cookie.match(/(?:^|;\s*)dbcl2=["']?(\d+):/);
  if (cookieMatch) return cookieMatch[1];

  try {
    const response = await fetch("https://movie.douban.com/mine?status=collect", { credentials: "include", cache: "no-store" });
    const redirectMatch = response.url.match(/\/people\/([^/]+)/);
    if (redirectMatch) return decodeURIComponent(redirectMatch[1]);
  } catch {
    // 失败时继续使用豆瓣为当前登录账号提供的 mine 入口。
  }

  // “mine” 是豆瓣为当前登录账号提供的稳定入口，不需要暴露 Cookie 或账号 ID。
  return "__mine__";
}

async function checkStructure(options) {
  const statuses = Array.isArray(options?.statuses) ? options.statuses.filter(status => STATUS_NAMES[status]) : [];
  const userId = String(options?.userId || "").trim();
  if (!statuses.length || !userId) throw new Error("页面检查设置不完整。");

  const diagnosticJob = { abortController: null, cancelRequested: false, pageCache: new Map() };
  const results = [];
  for (const status of statuses) {
    const page = await fetchCollectionPage(diagnosticJob, userId, status, 0);
    const sample = page.records.slice(0, 5);
    results.push({
      status,
      records: page.records.length,
      total: page.total,
      hasNext: page.nextStart !== null,
      fields: {
        title: sample.filter(record => record.title).length,
        link: sample.filter(record => record.url).length,
        date: sample.filter(record => record.markedAt).length,
        rating: sample.filter(record => record.rating !== null).length,
        tags: sample.filter(record => record.tags).length,
        comment: sample.filter(record => record.comment).length
      }
    });
    if (statuses.length > 1 && status !== statuses[statuses.length - 1]) await new Promise(resolve => setTimeout(resolve, 900));
  }
  return results;
}

async function loadCompatibleDraft(options) {
  const { exportDraft } = await chrome.storage.local.get("exportDraft");
  if (!exportDraft || exportDraft.version !== DRAFT_VERSION) return null;
  const sameStatuses = JSON.stringify(exportDraft.statuses) === JSON.stringify(options.statuses);
  const sameDateFilter = (exportDraft.dateFilter?.key || "all") === (options.dateFilter?.key || "all");
  return exportDraft.userId === options.userId && exportDraft.format === options.format && sameStatuses && sameDateFilter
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
  job.running = false;
  if (job.discardOnFinish) {
    await chrome.storage.local.clear();
    return;
  }
  const isPaused = job.cancelRequested || error?.name === "AbortError";
  const { exportDraft } = await chrome.storage.local.get("exportDraft");
  await updateState({
    status: isPaused ? "paused" : "error",
    userId: job.options.userId,
    recordCount: exportDraft?.records?.length || 0,
    totalExpected: job.options.dateFilter ? null : sumTotals(exportDraft?.totals),
    detail: isPaused ? "当前进度已保存，下次可以继续" : "进度已经保存，可稍后重试",
    error: isPaused ? "" : (error?.message || "导出过程中发生未知错误。")
  });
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

function normalizeSubjectUrl(url) {
  const match = String(url || "").match(/https?:\/\/movie\.douban\.com\/subject\/\d+\/?/);
  return match ? match[0].replace(/\/$/, "") : String(url || "");
}

function downloadRecords(records, format, userId, dateFilter) {
  const date = new Date().toISOString().slice(0, 10);
  const filterPart = dateFilter ? `-${dateFilter.fileLabel}` : "";
  const baseName = `纳豆-dou_archive-${safeFilePart(userId)}${filterPart}-${date}`;
  if (format === "letterboxd") {
    const groups = [
      { status: "collect", target: "account", label: "watched" },
      { status: "wish", target: "watchlist", label: "watchlist" },
      { status: "do", target: "list", label: "list" }
    ];
    let downloadIndex = 0;
    let fileCount = 0;
    const targets = [];
    for (const group of groups) {
      const matchingRecords = records.filter(record => record.status === group.status);
      if (!matchingRecords.length) continue;
      targets.push(group.target);
      const parts = splitLetterboxdCsv(matchingRecords, group.target);
      fileCount += parts.length;
      parts.forEach((content, index) => {
        const suffix = parts.length > 1 ? `-part-${index + 1}` : "";
        const fileName = `letterboxd-${group.label}-${safeFilePart(userId)}${filterPart}-${date}${suffix}.csv`;
        setTimeout(() => downloadBlob(fileName, `\uFEFF${content}`, "text/csv;charset=utf-8"), downloadIndex++ * 180);
      });
    }
    return { exportedCount: records.length, fileCount, targets };
  }
  const isJson = format === "json";
  const content = isJson
    ? JSON.stringify({
        exportedAt: new Date().toISOString(),
        userId,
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
      }, null, 2)
    : toCsv(records);
  downloadBlob(`${baseName}.${format}`, isJson ? content : `\uFEFF${content}`, isJson ? "application/json;charset=utf-8" : "text/csv;charset=utf-8");
  return { exportedCount: records.length, fileCount: 1 };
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

function splitLetterboxdCsv(records, target = "account", maxBytes = 950000) {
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

  for (const source of records) {
    const record = target === "list" ? toLetterboxdListRecord(source) : toLetterboxdRecord(source);
    const line = columns.map(key => csvCell(record[key])).join(",");
    const lineBytes = encoder.encode(`${line}\r\n`).length;
    if (lines.length > 1 && bytes + lineBytes > maxBytes) {
      parts.push(lines.join("\r\n"));
      lines = [header];
      bytes = encoder.encode(`\uFEFF${header}\r\n`).length;
    }
    lines.push(line);
    bytes += lineBytes;
  }
  parts.push(lines.join("\r\n"));
  return parts;
}

function toCsv(records) {
  const columns = [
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
  ];
  const lines = [columns.map(([label]) => csvCell(label)).join(",")];
  for (const record of records) {
    lines.push(columns.map(([, key]) => csvCell(record[key])).join(","));
  }
  return lines.join("\r\n");
}

function csvCell(value) {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function safeFilePart(value) {
  const filePart = value === "__mine__" ? "当前账号" : String(value || "user");
  return filePart.replace(/[\\/:*?"<>|]/g, "-").slice(0, 60);
}
