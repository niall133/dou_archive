import {
  openLibraryDb,
  getAllItems,
  searchLocalItems,
  getItem,
  getWatchEvents,
  findItemByDoubanId,
  findItemByTmdbRef,
  upsertSyncedRecord,
  saveManualEntry,
  addWatchEvent,
  applyTmdbMatch,
  revertTmdbMatch,
  updateItemTmdbMetadata,
  getLibraryStats
} from "./library-db.js";
import {
  getTmdbToken,
  saveTmdbToken,
  testTmdbConnection,
  searchTmdb,
  getTmdbDetails,
  getPersonCredits,
  discoverByGenre,
  matchDoubanRecord,
  posterUrl
} from "./tmdb-client.js";

const STATUS_LABELS = { watched: "看过", wish: "想看", watching: "在看", none: "仅收藏" };
const state = {
  filter: "watched",
  items: [],
  remoteResults: new Map(),
  searchTimer: null,
  selectedRemote: null,
  selectedLocal: null,
  entryMode: "add",
  matchTarget: null,
  syncing: false,
  processingPayload: false
  ,page: 1
  ,pageSize: 24
  ,view: "library"
  ,pageDetails: new Map()
  ,attemptedMatches: new Set()
  ,autoMatching: false
  ,activeDetails: null
  ,relatedEntries: []
  ,relatedTitle: ""
  ,bulkMatching: false
  ,cancelBulkMatch: false
};

const elements = {
  searchInput: document.querySelector("#searchInput"),
  syncButton: document.querySelector("#syncButton"),
  settingsButton: document.querySelector("#settingsButton"),
  clearSearchButton: document.querySelector("#clearSearchButton"),
  catalogTools: document.querySelector("#catalogTools"),
  manualMatchForm: document.querySelector("#manualMatchForm"),
  manualMatchTarget: document.querySelector("#manualMatchTarget"),
  manualMatchInput: document.querySelector("#manualMatchInput"),
  manualMatchType: document.querySelector("#manualMatchType"),
  mediaTypeFilter: document.querySelector("#mediaTypeFilter"),
  yearFilter: document.querySelector("#yearFilter"),
  genreFilter: document.querySelector("#genreFilter"),
  countryFilter: document.querySelector("#countryFilter"),
  sortFilter: document.querySelector("#sortFilter"),
  pageSizeFilter: document.querySelector("#pageSizeFilter"),
  matchVisibleButton: document.querySelector("#matchVisibleButton"),
  matchAllButton: document.querySelector("#matchAllButton"),
  pendingWorkbenchButton: document.querySelector("#pendingWorkbenchButton"),
  pagination: document.querySelector("#pagination"),
  pageTitle: document.querySelector("#pageTitle"),
  pageSubtitle: document.querySelector("#pageSubtitle"),
  resultsTitle: document.querySelector("#resultsTitle"),
  resultsMeta: document.querySelector("#resultsMeta"),
  mediaGrid: document.querySelector("#mediaGrid"),
  emptyState: document.querySelector("#emptyState"),
  emptyTitle: document.querySelector("#emptyTitle"),
  emptyDescription: document.querySelector("#emptyDescription"),
  loadingState: document.querySelector("#loadingState"),
  notice: document.querySelector("#notice"),
  detailOverlay: document.querySelector("#detailOverlay"),
  detailContent: document.querySelector("#detailContent"),
  entryOverlay: document.querySelector("#entryOverlay"),
  entryForm: document.querySelector("#entryForm"),
  entryMovieTitle: document.querySelector("#entryMovieTitle"),
  entryStatus: document.querySelector("#entryStatus"),
  entryDate: document.querySelector("#entryDate"),
  entryRating: document.querySelector("#entryRating"),
  entryNote: document.querySelector("#entryNote"),
  entrySubmitButton: document.querySelector("#entrySubmitButton"),
  watchFields: document.querySelector("#watchFields"),
  settingsOverlay: document.querySelector("#settingsOverlay"),
  settingsForm: document.querySelector("#settingsForm"),
  tokenInput: document.querySelector("#tokenInput"),
  tokenStatus: document.querySelector("#tokenStatus"),
  settingsSubmitButton: document.querySelector("#settingsSubmitButton"),
  syncOverlay: document.querySelector("#syncOverlay"),
  syncDetail: document.querySelector("#syncDetail"),
  syncProgressBar: document.querySelector("#syncProgressBar"),
  syncCount: document.querySelector("#syncCount"),
  matchOverlay: document.querySelector("#matchOverlay"),
  matchDetail: document.querySelector("#matchDetail"),
  matchProgressBar: document.querySelector("#matchProgressBar"),
  matchCount: document.querySelector("#matchCount"),
  cancelMatchButton: document.querySelector("#cancelMatchButton"),
  toast: document.querySelector("#toast")
};

document.addEventListener("DOMContentLoaded", () => initialize().catch(error => {
  showNotice(`纳豆启动失败：${error.message}`, true);
  showToast("本地影视库未能完成初始化，请按提示处理后刷新页面。");
}));
elements.searchInput.addEventListener("input", handleSearchInput);
elements.searchInput.addEventListener("keydown", event => {
  if (event.key === "Escape") clearSearch();
});
elements.syncButton.addEventListener("click", startDoubanSync);
elements.settingsButton.addEventListener("click", openSettings);
elements.clearSearchButton.addEventListener("click", clearSearch);
elements.manualMatchForm.addEventListener("submit", event => {
  event.preventDefault();
  const query = elements.manualMatchInput.value.trim();
  if (query) performSearch(query, true, elements.manualMatchType.value);
});
elements.mediaTypeFilter.addEventListener("change", resetCatalogPage);
elements.yearFilter.addEventListener("change", resetCatalogPage);
elements.genreFilter.addEventListener("change", resetCatalogPage);
elements.countryFilter.addEventListener("change", resetCatalogPage);
elements.sortFilter.addEventListener("change", resetCatalogPage);
elements.pageSizeFilter.addEventListener("change", () => {
  state.pageSize = Number(elements.pageSizeFilter.value);
  state.page = 1;
  if (state.view === "related") renderRelatedPage();
  else resetCatalogPage();
});
elements.matchVisibleButton.addEventListener("click", () => enrichVisiblePage(currentPageItems(), true));
elements.matchAllButton.addEventListener("click", matchAllPendingItems);
elements.pendingWorkbenchButton.addEventListener("click", openPendingWorkbench);
elements.cancelMatchButton.addEventListener("click", () => {
  state.cancelBulkMatch = true;
  elements.cancelMatchButton.disabled = true;
  elements.cancelMatchButton.textContent = "正在停止…";
});
elements.pagination.addEventListener("click", handlePaginationClick);
elements.mediaGrid.addEventListener("click", handleCardClick);
elements.detailContent.addEventListener("click", handleDetailAction);
elements.entryStatus.addEventListener("change", updateWatchFields);
elements.entryForm.addEventListener("submit", saveEntry);
elements.settingsForm.addEventListener("submit", saveSettings);
document.querySelectorAll("[data-close]").forEach(button => button.addEventListener("click", () => closeOverlay(button.dataset.close)));
document.querySelectorAll(".overlay").forEach(overlay => overlay.addEventListener("click", event => {
  if (event.target === overlay && overlay !== elements.syncOverlay && overlay !== elements.matchOverlay) overlay.classList.add("hidden");
}));
document.querySelectorAll(".nav-item").forEach(button => button.addEventListener("click", () => selectFilter(button.dataset.filter)));
chrome.storage.onChanged.addListener(handleStorageChange);

async function initialize() {
  await openLibraryDb();
  elements.mediaTypeFilter.value = "movie";
  elements.yearFilter.value = "all";
  elements.genreFilter.value = "all";
  elements.countryFilter.value = "all";
  elements.sortFilter.value = "watched-desc";
  elements.entryDate.value = localToday();
  const token = await getTmdbToken();
  if (!token) showNotice("请先填写 TMDB Read Access Token 或 API Key。没有凭证时仍可同步个人数据，但影片资料会处于待匹配状态。", true);
  await refreshLibrary();
  const { librarySyncPayload } = await chrome.storage.local.get("librarySyncPayload");
  if (librarySyncPayload) processSyncPayload(librarySyncPayload);
}

async function refreshLibrary(options = {}) {
  const [items, stats] = await Promise.all([getAllItems(), getLibraryStats()]);
  state.items = items;
  updateStats(stats);
  populateYearFilter(items);
  populateClassificationFilters(items);
  state.view = "library";
  renderLibraryPage();
  if (!options.skipAuto) enrichVisiblePage(currentPageItems(), false);
}

function catalogItems() {
  const mediaType = elements.mediaTypeFilter.value;
  const year = elements.yearFilter.value;
  const genre = elements.genreFilter.value;
  const country = elements.countryFilter.value;
  const items = filterItems(state.items, state.filter).filter(item => {
    const mediaMatch = mediaType === "all" || item.media_type === mediaType;
    const genreMatch = genre === "all" || (item.tmdb_genres || []).includes(genre);
    const countryMatch = country === "all" || (item.tmdb_countries || []).includes(country);
    return mediaMatch && genreMatch && countryMatch && (year === "all" || String(item.release_year) === year);
  });
  return items.sort((a, b) => {
    if (elements.sortFilter.value === "watched-desc") return String(b.last_watched_at || b.source_marked_at || b.updated_at || "").localeCompare(String(a.last_watched_at || a.source_marked_at || a.updated_at || ""));
    if (elements.sortFilter.value === "title") return String(a.search_title).localeCompare(String(b.search_title), "zh-CN");
    if (elements.sortFilter.value === "year-desc") return String(b.release_year).localeCompare(String(a.release_year));
    if (elements.sortFilter.value === "year-asc") return String(a.release_year).localeCompare(String(b.release_year));
    if (elements.sortFilter.value === "rating") return (b.personal_rating ?? -1) - (a.personal_rating ?? -1);
    return String(b.updated_at || "").localeCompare(String(a.updated_at || ""));
  });
}

function currentPageItems() {
  const all = catalogItems();
  const start = (state.page - 1) * state.pageSize;
  return all.slice(start, start + state.pageSize);
}

function renderLibraryPage() {
  updateCatalogTitle();
  const all = catalogItems();
  const statusItems = filterItems(state.items, state.filter);
  const pages = Math.max(1, Math.ceil(all.length / state.pageSize));
  state.page = Math.min(state.page, pages);
  const pageItems = currentPageItems();
  renderCards(pageItems.map(local => ({ local, tmdb: state.pageDetails.get(local.id) || null })), "library", all.length);
  const pageLabel = pages > 1 ? ` · 第 ${state.page} / ${pages} 页` : "";
  const hasSecondaryFilter = [elements.mediaTypeFilter, elements.yearFilter, elements.genreFilter, elements.countryFilter].some(select => select.value !== "all");
  elements.resultsMeta.textContent = hasSecondaryFilter
    ? `${all.length} 个结果 · ${STATUS_LABELS[state.filter] || (state.filter === "pending" ? "资料待整理" : "全部")}共 ${statusItems.length} 个${pageLabel}`
    : `${statusItems.length} 个结果${pageLabel}`;
  renderPagination(pages);
}

async function enrichVisiblePage(items, manual = false) {
  if (state.autoMatching || state.view !== "library" || !(await getTmdbToken())) return;
  state.autoMatching = true;
  const pending = items.filter(item => !item.tmdb_id && !state.attemptedMatches.has(item.id));
  elements.matchVisibleButton.disabled = true;
  elements.matchVisibleButton.textContent = pending.length ? `正在匹配 0/${pending.length}` : "正在读取海报…";
  let completed = 0;
  let matchedCount = 0;
  let cursor = 0;
  const workers = Array.from({ length: Math.min(2, pending.length) }, async () => {
    while (cursor < pending.length) {
      const item = pending[cursor++];
      state.attemptedMatches.add(item.id);
      try {
        const result = await matchDoubanRecord({ title: item.search_title, originalTitle: item.original_title, info: item.release_year });
        if (result.match) {
          await applyTmdbMatch(item.id, result.match);
          matchedCount += 1;
        }
      } catch { /* 单条失败不影响本页 */ }
      completed += 1;
      elements.matchVisibleButton.textContent = `正在匹配 ${completed}/${pending.length}`;
    }
  });
  await Promise.all(workers);
  if (pending.length) {
    state.items = await getAllItems();
    renderLibraryPage();
    if (manual) showToast(`本页自动匹配完成，新增关联 ${matchedCount} 部。`);
  }
  await hydrateLocalCards(currentPageItems());
  elements.matchVisibleButton.disabled = false;
  elements.matchVisibleButton.textContent = "补全本页资料";
  state.autoMatching = false;
}

async function matchAllPendingItems() {
  if (state.bulkMatching) return;
  if (state.autoMatching) {
    showToast("本页资料仍在处理中，请稍后再启动全部匹配。");
    return;
  }
  if (!(await getTmdbToken())) {
    showToast("请先在设置中填写并验证 TMDB 凭证。");
    return;
  }
  const pending = (await getAllItems()).filter(item => !item.tmdb_id);
  if (!pending.length) {
    showToast("当前没有待匹配条目。");
    return;
  }

  state.bulkMatching = true;
  state.cancelBulkMatch = false;
  elements.matchAllButton.disabled = true;
  elements.matchOverlay.classList.remove("hidden");
  elements.cancelMatchButton.disabled = false;
  elements.cancelMatchButton.textContent = "停止匹配";
  elements.matchProgressBar.style.width = "1%";
  elements.matchCount.textContent = `0 / ${pending.length}`;
  elements.matchDetail.textContent = "使用 5 个并行任务检索 TMDB；已完成的结果会立即保存。";

  let cursor = 0;
  let completed = 0;
  let matched = 0;
  let unresolved = 0;
  let failed = 0;
  const workers = Array.from({ length: Math.min(5, pending.length) }, async () => {
    while (!state.cancelBulkMatch && cursor < pending.length) {
      const item = pending[cursor++];
      try {
        const result = await matchDoubanRecord({ title: item.search_title, originalTitle: item.original_title, info: item.release_year });
        if (result.match) {
          await applyTmdbMatch(item.id, result.match);
          state.attemptedMatches.add(item.id);
          matched += 1;
        } else {
          unresolved += 1;
        }
      } catch {
        failed += 1;
      }
      completed += 1;
      const percent = Math.max(1, Math.round((completed / pending.length) * 100));
      elements.matchProgressBar.style.width = `${percent}%`;
      elements.matchCount.textContent = `${completed} / ${pending.length}`;
      elements.matchDetail.textContent = `已匹配 ${matched} 部 · 需人工确认 ${unresolved} 部${failed ? ` · 请求失败 ${failed} 部` : ""}`;
    }
  });

  try {
    await Promise.all(workers);
    await refreshLibrary({ skipAuto: true });
    const stopped = state.cancelBulkMatch;
    elements.matchDetail.textContent = stopped
      ? `已停止：成功匹配 ${matched} 部，剩余条目可稍后继续。`
      : `匹配完成：成功 ${matched} 部，${unresolved} 部需人工搜索确认${failed ? `，${failed} 部请求失败` : ""}。`;
    elements.matchProgressBar.style.width = stopped ? `${Math.round((completed / pending.length) * 100)}%` : "100%";
    showToast(stopped ? "全部匹配已停止，进度已经保存。" : `全部匹配完成，新增 ${matched} 个关联。`);
    setTimeout(() => elements.matchOverlay.classList.add("hidden"), 1400);
  } catch (error) {
    elements.matchDetail.textContent = `任务已安全停止：${error.message}`;
    showToast("批量匹配遇到异常，已经保存的关联不会丢失。");
  } finally {
    elements.matchAllButton.disabled = false;
    state.bulkMatching = false;
    state.cancelBulkMatch = false;
  }
}

async function hydrateLocalCards(items) {
  const matched = items.filter(item => item.tmdb_id && item.media_type);
  if (!matched.length || !(await getTmdbToken())) return;
  const hydrated = new Map();
  let cursor = 0;
  const workers = Array.from({ length: Math.min(4, matched.length) }, async () => {
    while (cursor < matched.length) {
      const item = matched[cursor++];
      try {
        const details = await getTmdbDetails(item.media_type, item.tmdb_id);
        hydrated.set(item.id, details);
        state.pageDetails.set(item.id, details);
        const updated = await updateItemTmdbMetadata(item.id, details);
        if (updated) Object.assign(item, updated);
      } catch {
        hydrated.set(item.id, null);
      }
    }
  });
  await Promise.all(workers);
  if (state.view !== "library" || elements.searchInput.value.trim()) return;
  populateClassificationFilters(state.items);
  renderLibraryPage();
}

function populateYearFilter(items) {
  const selected = elements.yearFilter.value;
  const years = [...new Set(items.map(item => item.release_year).filter(Boolean))].sort((a, b) => String(b).localeCompare(String(a)));
  elements.yearFilter.innerHTML = '<option value="all">全部年份</option>' + years.map(year => `<option value="${escapeHtml(year)}">${escapeHtml(year)}</option>`).join("");
  elements.yearFilter.value = years.includes(selected) ? selected : "all";
}

function populateClassificationFilters(items) {
  populateSelect(elements.genreFilter, "全部类型", items.flatMap(item => item.tmdb_genres || []));
  populateSelect(elements.countryFilter, "全部国家与地区", items.flatMap(item => item.tmdb_countries || []));
}

function populateSelect(select, allLabel, values) {
  const selected = select.value;
  const options = [...new Set(values.filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), "zh-CN"));
  select.innerHTML = `<option value="all">${allLabel}</option>` + options.map(value => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join("");
  select.value = options.includes(selected) ? selected : "all";
}

function openPendingWorkbench() {
  state.filter = "pending";
  state.page = 1;
  elements.mediaTypeFilter.value = "all";
  elements.yearFilter.value = "all";
  elements.genreFilter.value = "all";
  elements.countryFilter.value = "all";
  document.querySelectorAll(".nav-item").forEach(button => button.classList.remove("active"));
  elements.pageTitle.textContent = "资料待整理";
  elements.resultsTitle.textContent = "待匹配条目";
  refreshLibrary();
}

function updateCatalogTitle() {
  if (state.filter === "pending") return;
  const labels = { all: "我的影视记录", watched: "看过", wish: "想看", watching: "在看" };
  const media = elements.mediaTypeFilter.value;
  if (state.filter === "watched" && media === "movie") elements.pageTitle.textContent = "看过的电影";
  else if (state.filter === "watched" && media === "tv") elements.pageTitle.textContent = "看过的剧集";
  else elements.pageTitle.textContent = labels[state.filter] || "我的影视记录";
}

function resetCatalogPage() { state.page = 1; state.view = "library"; renderLibraryPage(); enrichVisiblePage(currentPageItems(), false); }

function renderPagination(totalPages) {
  elements.pagination.classList.toggle("hidden", totalPages <= 1);
  if (totalPages <= 1) return;
  const windowStart = Math.max(1, Math.min(state.page - 2, totalPages - 4));
  const pages = Array.from({ length: Math.min(5, totalPages) }, (_, index) => windowStart + index);
  elements.pagination.innerHTML = `<button data-page="${state.page - 1}" ${state.page === 1 ? "disabled" : ""}>上一页</button>${pages.map(page => `<button data-page="${page}" class="${page === state.page ? "active" : ""}">${page}</button>`).join("")}<span>${state.page} / ${totalPages}</span><button data-page="${state.page + 1}" ${state.page === totalPages ? "disabled" : ""}>下一页</button>`;
}

function handlePaginationClick(event) {
  const button = event.target.closest("button[data-page]");
  if (!button || button.disabled) return;
  state.page = Number(button.dataset.page);
  if (state.view === "related") renderRelatedPage();
  else {
    renderLibraryPage();
    enrichVisiblePage(currentPageItems(), false);
  }
  window.scrollTo({ top: 260, behavior: "smooth" });
}

function handleSearchInput() {
  clearTimeout(state.searchTimer);
  const query = elements.searchInput.value.trim();
  state.searchTimer = setTimeout(() => query ? performSearch(query, Boolean(state.matchTarget)) : clearSearch(), 420);
}

async function performSearch(query, forceRemote = false, mediaType = "all") {
  state.view = "search";
  elements.pagination.classList.add("hidden");
  setLoading(true);
  elements.clearSearchButton.classList.remove("hidden");
  elements.pageTitle.textContent = "搜索结果";
  elements.pageSubtitle.textContent = forceRemote ? "人工检索 TMDB 候选条目。" : "同时检索本地影视库与 TMDB，结果自动去重。";
  try {
    if (!forceRemote) {
      const [localOutcome, remoteOutcome] = await Promise.allSettled([
        searchLocalItems(query),
        searchTmdb(query, mediaType)
      ]);
      const localResults = localOutcome.status === "fulfilled" ? localOutcome.value : [];
      const remoteResults = remoteOutcome.status === "fulfilled" ? remoteOutcome.value : [];
      const libraryByRef = new Map(state.items.filter(item => item.tmdb_ref).map(item => [item.tmdb_ref, item]));
      const remoteByRef = new Map(remoteResults.map(item => [`${item.media_type}:${item.id}`, item]));
      const includedLocalIds = new Set();
      const entries = localResults.map(local => {
        includedLocalIds.add(local.id);
        return { local, tmdb: local.tmdb_ref ? remoteByRef.get(local.tmdb_ref) || state.pageDetails.get(local.id) || null : null };
      });
      state.remoteResults.clear();
      for (const tmdb of remoteResults) {
        const key = `${tmdb.media_type}:${tmdb.id}`;
        const existing = libraryByRef.get(key);
        if (existing) {
          if (!includedLocalIds.has(existing.id)) {
            entries.push({ local: existing, tmdb });
            includedLocalIds.add(existing.id);
          }
        } else {
          entries.push({ local: null, tmdb });
          state.remoteResults.set(key, tmdb);
        }
      }
      elements.resultsTitle.textContent = "本地与 TMDB 联合结果";
      renderCards(entries, "combined-search");
      elements.resultsMeta.textContent = `${entries.length} 个结果 · 本地 ${includedLocalIds.size} · 在线未入库 ${state.remoteResults.size}`;
      if (remoteOutcome.status === "rejected") {
        const prefix = localResults.length ? "已显示本地结果；" : "";
        showNotice(`${prefix}TMDB 查询失败：${remoteOutcome.reason.message}`, !localResults.length);
      }
      return;
    }

    elements.resultsTitle.textContent = state.matchTarget ? `为“${state.matchTarget.search_title}”选择 TMDB 条目` : "TMDB 搜索结果";
    let results = await searchTmdb(query, mediaType);
    if (!results.length && forceRemote && state.matchTarget) {
      const simplified = simplifyManualQuery(query);
      if (simplified && simplified !== query) {
        results = await searchTmdb(simplified, mediaType);
        if (results.length) {
          elements.manualMatchInput.value = simplified;
          showToast(`未找到完整片名，已改用“${simplified}”搜索。`);
        }
      }
    }
    state.remoteResults.clear();
    for (const result of results) state.remoteResults.set(`${result.media_type}:${result.id}`, result);
    renderCards(results.map(tmdb => ({ local: null, tmdb })), "remote-search");
  } catch (error) {
    renderCards([], "search");
    showNotice(error.message, true);
  } finally {
    setLoading(false);
  }
}

async function hydrateSearchResults(localItems) {
  return Promise.all(localItems.map(async local => {
    if (!local.tmdb_id) return { local, tmdb: null };
    try {
      return { local, tmdb: await getTmdbDetails(local.media_type, local.tmdb_id) };
    } catch {
      return { local, tmdb: null };
    }
  }));
}

function renderCards(entries, source, total = entries.length) {
  elements.mediaGrid.innerHTML = entries.map(({ local, tmdb }) => mediaCardHtml(local, tmdb)).join("");
  const range = source === "library" && total > entries.length ? ` · 第 ${state.page} 页` : "";
  elements.resultsMeta.textContent = `${total} 个结果${range}${source === "remote-search" ? " · 实时来自 TMDB" : ""}`;
  elements.emptyState.classList.toggle("hidden", entries.length > 0);
  if (!entries.length && state.matchTarget) {
    elements.emptyTitle.textContent = "没有找到合适候选";
    elements.emptyDescription.textContent = "请在上方人工匹配框中更换关键词，例如只保留主标题或改用英文原名。";
  } else {
    elements.emptyTitle.textContent = "暂无影视记录";
    elements.emptyDescription.textContent = "可以从豆瓣同步，或通过上方搜索添加影片。";
  }
}

function simplifyManualQuery(query) {
  return String(query || "")
    .replace(/\s*第[一二三四五六七八九十百\d]+季.*$/u, "")
    .replace(/\s+(?:season|series|s)\s*\d+.*$/i, "")
    .trim();
}

function mediaCardHtml(local, tmdb) {
  const title = tmdb?.display_title || local?.search_title || "未命名条目";
  const original = tmdb?.original_title || local?.original_title || "";
  const year = tmdb?.year || local?.release_year || "年份未知";
  const mediaType = tmdb?.media_type || local?.media_type;
  const poster = posterUrl(tmdb?.poster_path);
  const remoteKey = tmdb ? `${tmdb.media_type}:${tmdb.id}` : "";
  return `
    <article class="media-card" ${local ? `data-local-id="${local.id}"` : `data-remote-key="${remoteKey}"`}>
      <div class="poster">
        ${poster ? `<img src="${poster}" alt="${escapeHtml(title)}海报" loading="lazy" />` : '<div class="poster-placeholder">◎</div>'}
        ${local ? `<span class="status-badge">${STATUS_LABELS[local.status] || "本地"}</span>` : '<span class="status-badge">TMDB</span><span class="match-badge remote">未入库</span>'}
        ${local && !local.tmdb_id ? '<span class="match-badge">待匹配</span>' : ""}
      </div>
      <div class="card-copy">
        <h3 title="${escapeHtml(title)}">${escapeHtml(title)}</h3>
        <p title="${escapeHtml(original)}">${escapeHtml(original || (mediaType === "tv" ? "剧集" : "电影"))}</p>
        <div class="card-meta"><span>${escapeHtml(year)}</span><span>${mediaType === "tv" ? "剧集" : "电影"}${tmdb?.vote_average ? ` · ${tmdb.vote_average.toFixed(1)}` : ""}</span></div>
        ${local ? `<button class="quick-match" data-quick-match type="button">${local.tmdb_id ? "重新匹配资料" : "搜索并手动匹配"}</button>` : ""}
      </div>
    </article>`;
}

async function handleCardClick(event) {
  const card = event.target.closest(".media-card");
  if (!card) return;
  if (event.target.closest("[data-quick-match]") && card.dataset.localId) {
    const local = await getItem(Number(card.dataset.localId));
    if (local) await startManualMatch(local);
    return;
  }
  if (card.dataset.localId) await openLocalDetail(Number(card.dataset.localId));
  else if (card.dataset.remoteKey) await openRemoteDetail(state.remoteResults.get(card.dataset.remoteKey));
}

async function openLocalDetail(id) {
  const local = await getItem(id);
  if (!local) return;
  state.selectedLocal = local;
  state.selectedRemote = null;
  showDetailLoading(local.search_title);
  let tmdb = null;
  if (local.tmdb_id) {
    try {
      tmdb = await getTmdbDetails(local.media_type, local.tmdb_id);
      const updated = await updateItemTmdbMetadata(local.id, tmdb);
      if (updated) Object.assign(local, updated);
      populateClassificationFilters(state.items);
    }
    catch (error) { showToast(error.message); }
  }
  state.activeDetails = tmdb;
  const events = await getWatchEvents(local.id);
  renderDetail(local, tmdb, events);
}

async function openRemoteDetail(item) {
  if (!item) return;
  state.selectedRemote = item;
  state.selectedLocal = null;
  showDetailLoading(item.display_title);
  let details = item;
  try { details = await getTmdbDetails(item.media_type, item.id); }
  catch (error) { showToast(error.message); }
  state.activeDetails = details;
  renderDetail(null, details, []);
}

function showDetailLoading(title) {
  elements.detailOverlay.classList.remove("hidden");
  elements.detailContent.innerHTML = `<div class="loading-state"><span></span><p>正在获取“${escapeHtml(title)}”的实时资料…</p></div>`;
}

function renderDetail(local, tmdb, events) {
  const title = tmdb?.display_title || local?.search_title || "未命名条目";
  const poster = posterUrl(tmdb?.poster_path, "w500");
  const facts = [tmdb?.year, tmdb?.media_type === "tv" ? "剧集" : "电影", tmdb?.runtime ? `${tmdb.runtime} 分钟` : "", ...(tmdb?.countries || [])].filter(Boolean);
  const primaryAction = local
    ? local.tmdb_id
      ? '<button class="primary-action" data-detail-action="watch">新增观看记录</button><button class="secondary-detail-action" data-detail-action="match">重新匹配资料</button><button class="undo-match-action" data-detail-action="undo-match">撤销匹配</button>'
      : '<button class="primary-action" data-detail-action="match">搜索并匹配 TMDB</button>'
    : state.matchTarget
      ? `<button class="primary-action" data-detail-action="link">关联到“${escapeHtml(state.matchTarget.search_title)}”</button>`
      : '<button class="primary-action" data-detail-action="add">添加到影视库</button>';
  elements.detailContent.innerHTML = `
    <div class="detail-hero">
      ${poster ? `<img class="detail-poster" src="${poster}" alt="${escapeHtml(title)}海报" />` : '<div class="detail-poster poster-placeholder">◎</div>'}
      <div class="detail-copy">
        <p class="section-kicker">${tmdb ? "LIVE FROM TMDB" : "LOCAL RECORD"}</p>
        <h2 id="detailTitle">${escapeHtml(title)}</h2>
        <p class="detail-original">${escapeHtml(tmdb?.original_title || local?.original_title || "")}</p>
        <div class="detail-facts">${facts.map(fact => `<span>${escapeHtml(fact)}</span>`).join("")}</div>
        ${tmdb?.genres?.length ? `<div class="detail-field"><strong>类型</strong><div class="facet-list">${tmdb.genres.map(genre => `<button data-facet="genre" data-id="${genre.id}">${escapeHtml(genre.name)}</button>`).join("")}</div></div>` : ""}
        ${tmdb?.directors?.length ? `<div class="detail-field"><strong>导演 / 主创</strong><div class="facet-list">${tmdb.directors.map(person => `<button data-facet="person" data-id="${person.id}">${escapeHtml(person.name)}</button>`).join("")}</div></div>` : ""}
        ${tmdb?.cast?.length ? `<div class="detail-field"><strong>主要演员</strong><div class="facet-list cast">${tmdb.cast.map(person => `<button data-facet="person" data-id="${person.id}" title="${escapeHtml(person.character)}">${escapeHtml(person.name)}</button>`).join("")}</div></div>` : ""}
        <p class="detail-overview">${escapeHtml(tmdb?.overview || "该条目尚未匹配 TMDB，当前仅显示本地个人记录。")}</p>
        <div class="detail-actions">${primaryAction}</div>
      </div>
    </div>
    ${local ? `<section class="detail-history"><h3>个人观看记录</h3>${events.length ? events.map(event => `
      <div class="event-row"><strong>${escapeHtml(event.watched_at || "日期未知")}</strong><span>${event.rating === null ? "未评分" : `${event.rating}/10`}</span><span>${escapeHtml(event.note || "")}</span></div>`).join("") : '<p class="modal-subtitle">尚无独立观看事件。</p>'}</section>` : ""}`;
}

async function handleDetailAction(event) {
  const facet = event.target.closest("[data-facet]");
  if (facet) {
    elements.detailOverlay.classList.add("hidden");
    if (facet.dataset.facet === "person") await browsePerson(Number(facet.dataset.id), facet.textContent.trim());
    if (facet.dataset.facet === "genre") await browseGenre(Number(facet.dataset.id), facet.textContent.trim());
    return;
  }
  const action = event.target.closest("[data-detail-action]")?.dataset.detailAction;
  if (!action) return;
  if (action === "add") openEntryModal("add", state.selectedRemote);
  if (action === "watch") openEntryModal("watch", state.selectedLocal);
  if (action === "match") {
    await startManualMatch(state.selectedLocal);
  }
  if (action === "undo-match") {
    try {
      const restored = await revertTmdbMatch(state.selectedLocal.id);
      state.pageDetails.delete(state.selectedLocal.id);
      elements.detailOverlay.classList.add("hidden");
      showToast(restored.tmdb_id ? "已恢复到上一次 TMDB 匹配。" : "已撤销匹配，条目恢复为待匹配状态。");
      await refreshLibrary({ skipAuto: true });
    } catch (error) { showToast(error.message); }
  }
  if (action === "link") {
    try {
      await applyTmdbMatch(state.matchTarget.id, { ...state.selectedRemote, confidence: 100 });
      showToast(state.matchTarget.tmdb_id ? "TMDB 匹配已更新，可在详情中撤销。" : "TMDB 条目已关联，可在详情中撤销。");
      state.matchTarget = null;
      elements.detailOverlay.classList.add("hidden");
      clearSearch();
    } catch (error) { showToast(error.message); }
  }
}

async function startManualMatch(local) {
  state.matchTarget = local;
  elements.detailOverlay.classList.add("hidden");
  elements.manualMatchTarget.textContent = `为“${local.search_title}”选择正确的 TMDB 条目`;
  elements.manualMatchInput.value = local.search_title;
  elements.manualMatchType.value = local.media_type || "all";
  elements.manualMatchForm.classList.remove("hidden");
  elements.catalogTools.classList.add("hidden");
  elements.searchInput.value = "";
  await performSearch(local.search_title, true, elements.manualMatchType.value);
  elements.manualMatchInput.focus();
}

async function browsePerson(personId, name) {
  beginRelatedView(`${name}的作品`, "正在整理其作品与本地收藏的交集…");
  try {
    const data = await getPersonCredits(personId);
    await renderRelatedCredits(data.credits, `${data.person.name}的作品`);
  } catch (error) { showNotice(error.message, true); setLoading(false); }
}

async function browseGenre(genreId, name) {
  beginRelatedView(`${name}作品`, "同时浏览本地收藏与 TMDB 热门条目。");
  try {
    const mediaType = state.activeDetails?.media_type || "movie";
    const credits = await discoverByGenre(mediaType, genreId);
    await renderRelatedCredits(credits, `${name}作品`);
  } catch (error) { showNotice(error.message, true); setLoading(false); }
}

function beginRelatedView(title, subtitle) {
  state.view = "related";
  elements.searchInput.value = "";
  elements.clearSearchButton.classList.remove("hidden");
  elements.pagination.classList.add("hidden");
  elements.pageTitle.textContent = title;
  elements.pageSubtitle.textContent = subtitle;
  elements.resultsTitle.textContent = "作品目录";
  setLoading(true);
}

async function renderRelatedCredits(credits, title) {
  state.remoteResults.clear();
  const entries = await Promise.all(credits.map(async tmdb => {
    state.remoteResults.set(`${tmdb.media_type}:${tmdb.id}`, tmdb);
    return { local: await findItemByTmdbRef(tmdb.media_type, tmdb.id), tmdb };
  }));
  entries.sort((a, b) => Number(Boolean(b.local)) - Number(Boolean(a.local)) || b.tmdb.popularity - a.tmdb.popularity);
  state.relatedEntries = entries;
  state.relatedTitle = title;
  state.page = 1;
  renderRelatedPage();
  setLoading(false);
}

function renderRelatedPage() {
  const total = state.relatedEntries.length;
  const pages = Math.max(1, Math.ceil(total / state.pageSize));
  state.page = Math.min(state.page, pages);
  const start = (state.page - 1) * state.pageSize;
  elements.resultsTitle.textContent = state.relatedTitle;
  renderCards(state.relatedEntries.slice(start, start + state.pageSize), "related", total);
  renderPagination(pages);
}

function openEntryModal(mode, item) {
  state.entryMode = mode;
  if (mode === "add") state.selectedRemote = item;
  else state.selectedLocal = item;
  elements.entryMovieTitle.textContent = mode === "add" ? item.display_title : item.search_title;
  elements.entryStatus.value = "watched";
  elements.entryStatus.disabled = mode === "watch";
  elements.entryDate.value = localToday();
  elements.entryRating.value = "";
  elements.entryNote.value = "";
  elements.entrySubmitButton.textContent = mode === "watch" ? "保存观看记录" : "添加到影视库";
  updateWatchFields();
  elements.entryOverlay.classList.remove("hidden");
  elements.detailOverlay.classList.add("hidden");
}

function updateWatchFields() {
  elements.watchFields.classList.toggle("hidden", elements.entryStatus.value !== "watched");
}

async function saveEntry(event) {
  event.preventDefault();
  const rating = elements.entryRating.value === "" ? null : Number(elements.entryRating.value);
  const personal = {
    status: state.entryMode === "watch" ? "watched" : elements.entryStatus.value,
    watched_at: elements.entryDate.value,
    rating,
    note: elements.entryNote.value.trim()
  };
  try {
    if (state.entryMode === "watch") await addWatchEvent(state.selectedLocal.id, personal);
    else await saveManualEntry(state.selectedRemote, personal);
    elements.entryOverlay.classList.add("hidden");
    showToast(state.entryMode === "watch" ? "观看记录已保存。" : "影片已添加到本地影视库。");
    await refreshLibrary();
  } catch (error) { showToast(error.message); }
}

async function startDoubanSync() {
  const tabs = await chrome.tabs.query({ url: "https://movie.douban.com/*" });
  const tab = tabs.find(candidate => candidate.active) || tabs[0];
  if (!tab?.id) {
    showToast("请先打开并登录豆瓣电影页面。");
    return;
  }
  state.syncing = true;
  elements.syncOverlay.classList.remove("hidden");
  elements.syncDetail.textContent = "正在读取豆瓣的看过、想看与在看记录…";
  elements.syncProgressBar.style.width = "6%";
  elements.syncCount.textContent = "0 条";
  await chrome.storage.local.remove("librarySyncPayload");
  try {
    const response = await chrome.tabs.sendMessage(tab.id, { type: "START_LIBRARY_SYNC", options: { baseDelay: 3200 } });
    if (!response?.ok) throw new Error(response?.error || "无法启动同步。");
  } catch (error) {
    state.syncing = false;
    elements.syncOverlay.classList.add("hidden");
    showToast(`${error.message} 请刷新豆瓣页面后重试。`);
  }
}

function handleStorageChange(changes, areaName) {
  if (areaName !== "local") return;
  if (state.syncing && changes.exportState?.newValue) {
    const syncState = changes.exportState.newValue;
    elements.syncDetail.textContent = syncState.detail || "正在读取豆瓣记录…";
    elements.syncCount.textContent = `${syncState.recordCount || 0} 条`;
    const percent = syncState.totalExpected ? Math.min(55, Math.round((syncState.recordCount / syncState.totalExpected) * 55)) : Math.min(50, (syncState.page || 1) * 2);
    elements.syncProgressBar.style.width = `${Math.max(6, percent)}%`;
  }
  if (changes.librarySyncPayload?.newValue) processSyncPayload(changes.librarySyncPayload.newValue);
}

async function processSyncPayload(payload) {
  if (state.processingPayload || !payload?.records) return;
  state.processingPayload = true;
  state.syncing = true;
  elements.syncOverlay.classList.remove("hidden");
  const fromExport = payload.source === "export";
  elements.syncDetail.textContent = fromExport ? "正在将刚导出的记录加入本地影视库并匹配 TMDB…" : "正在写入本地数据库并匹配 TMDB…";
  const records = payload.records;
  const hasToken = Boolean(await getTmdbToken());
  let cursor = 0;
  let processed = 0;
  let matched = 0;
  let pending = 0;

  const workers = Array.from({ length: Math.min(3, Math.max(1, records.length)) }, async () => {
    while (cursor < records.length) {
      const record = records[cursor++];
      let match = null;
      const existing = await findItemByDoubanId(record.subjectId);
      if (existing?.tmdb_id) {
        match = { id: existing.tmdb_id, media_type: existing.media_type, confidence: existing.match_confidence || 100 };
      } else if (hasToken) {
        try {
          const result = await matchDoubanRecord(record);
          match = result.match;
          if (match) {
            const duplicate = await findItemByTmdbRef(match.media_type, match.id);
            if (duplicate && duplicate.id !== existing?.id) match = null;
          }
        } catch {
          match = null;
        }
      }
      await upsertSyncedRecord(record, match);
      if (match) matched += 1;
      else pending += 1;
      processed += 1;
      elements.syncCount.textContent = `${processed} / ${records.length}`;
      elements.syncProgressBar.style.width = `${55 + Math.round((processed / records.length) * 43)}%`;
    }
  });

  try {
    await Promise.all(workers);
    const { librarySyncPayload: currentPayload } = await chrome.storage.local.get("librarySyncPayload");
    if (isSamePayload(currentPayload, payload)) await chrome.storage.local.remove("librarySyncPayload");
    elements.syncProgressBar.style.width = "100%";
    elements.syncDetail.textContent = `同步完成：${matched} 条已匹配，${pending} 条待人工确认。`;
    await refreshLibrary();
    setTimeout(() => elements.syncOverlay.classList.add("hidden"), 900);
    showToast(fromExport ? `导出记录已自动加入影视库，共处理 ${processed} 条。` : `同步完成，共处理 ${processed} 条记录。`);
  } catch (error) {
    elements.syncOverlay.classList.add("hidden");
    showToast(`同步中断：${error.message}`);
  } finally {
    state.syncing = false;
    state.processingPayload = false;
    const { librarySyncPayload: nextPayload } = await chrome.storage.local.get("librarySyncPayload");
    if (nextPayload?.records && !isSamePayload(nextPayload, payload)) queueMicrotask(() => processSyncPayload(nextPayload));
  }
}

function isSamePayload(left, right) {
  if (!left || !right) return false;
  if (left.payloadId || right.payloadId) return left.payloadId === right.payloadId;
  return left.syncedAt === right.syncedAt && left.userId === right.userId;
}

async function openSettings() {
  elements.tokenInput.value = await getTmdbToken();
  setTokenStatus("支持直接粘贴 ey…、Bearer ey… 或 32 位 v3 API Key。", "");
  elements.settingsOverlay.classList.remove("hidden");
}

async function saveSettings(event) {
  event.preventDefault();
  elements.settingsSubmitButton.disabled = true;
  elements.settingsSubmitButton.textContent = "正在验证…";
  setTokenStatus("正在连接 TMDB，请稍候。", "checking");

  try {
    await testTmdbConnection(elements.tokenInput.value);
    await saveTmdbToken(elements.tokenInput.value);
    setTokenStatus("连接成功，凭证有效。", "success");
    showNotice("TMDB 已连接。影片资料将在需要时实时获取。", false);
    showToast("TMDB 连接成功，设置已保存。");
    await refreshLibrary();
    setTimeout(() => elements.settingsOverlay.classList.add("hidden"), 450);
  } catch (error) {
    setTokenStatus(error.message, "error");
    showToast(error.message);
  } finally {
    elements.settingsSubmitButton.disabled = false;
    elements.settingsSubmitButton.textContent = "验证并保存";
  }
}

function setTokenStatus(message, state) {
  elements.tokenStatus.textContent = message;
  elements.tokenStatus.className = `token-status${state ? ` ${state}` : ""}`;
}

function selectFilter(filter) {
  state.filter = filter;
  state.matchTarget = null;
  document.querySelectorAll(".nav-item").forEach(button => button.classList.toggle("active", button.dataset.filter === filter));
  const labels = { all: "全部条目", watched: "看过", wish: "想看", watching: "在看" };
  elements.resultsTitle.textContent = labels[filter];
  elements.pageTitle.textContent = filter === "watched" && elements.mediaTypeFilter.value === "movie" ? "看过的电影" : (filter === "all" ? "我的影视记录" : labels[filter]);
  elements.searchInput.value = "";
  elements.clearSearchButton.classList.add("hidden");
  state.page = 1;
  refreshLibrary();
}

function clearSearch() {
  state.matchTarget = null;
  elements.searchInput.value = "";
  elements.clearSearchButton.classList.add("hidden");
  elements.pageTitle.textContent = "我的影视记录";
  elements.pageSubtitle.textContent = "个人数据保存在本机，影片资料按需实时获取。";
  state.view = "library";
  state.matchTarget = null;
  elements.manualMatchForm.classList.add("hidden");
  elements.catalogTools.classList.remove("hidden");
  selectFilter(state.filter);
}

function filterItems(items, filter) {
  if (filter === "all") return items;
  if (filter === "pending") return items.filter(item => !item.tmdb_id);
  return items.filter(item => item.status === filter);
}

function updateStats(stats) {
  document.querySelector("#navTotal").textContent = stats.total;
  document.querySelector("#navWatched").textContent = stats.watched;
  document.querySelector("#navWish").textContent = stats.wish;
  document.querySelector("#navWatching").textContent = stats.watching;
  document.querySelector("#statTotal").textContent = stats.total;
  document.querySelector("#statEvents").textContent = stats.events;
  document.querySelector("#statWatched").textContent = stats.watched;
  document.querySelector("#pendingToolCount").textContent = stats.pending;
}

function setLoading(loading) {
  elements.loadingState.classList.toggle("hidden", !loading);
  elements.mediaGrid.classList.toggle("hidden", loading);
  elements.emptyState.classList.add("hidden");
}

function closeOverlay(name) {
  const map = { detail: elements.detailOverlay, entry: elements.entryOverlay, settings: elements.settingsOverlay };
  map[name]?.classList.add("hidden");
}

function showNotice(message, persistent) {
  elements.notice.textContent = message;
  elements.notice.classList.remove("hidden");
  if (!persistent) setTimeout(() => elements.notice.classList.add("hidden"), 5000);
}

let toastTimer;
function showToast(message) {
  clearTimeout(toastTimer);
  elements.toast.textContent = message;
  elements.toast.classList.remove("hidden");
  toastTimer = setTimeout(() => elements.toast.classList.add("hidden"), 3800);
}

function localToday() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>'"]/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[character]);
}
