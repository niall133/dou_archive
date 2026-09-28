const STATUS_NAMES = {
  collect: "看过",
  wish: "想看",
  do: "在看"
};

const elements = {
  connectionCard: document.querySelector("#connectionCard"),
  connectionTitle: document.querySelector("#connectionTitle"),
  connectionHint: document.querySelector("#connectionHint"),
  setupPanel: document.querySelector("#setupPanel"),
  exportPanel: document.querySelector("#exportPanel"),
  advancedExportSettings: document.querySelector("#advancedExportSettings"),
  onboardingSteps: document.querySelector("#onboardingSteps"),
  manualIdRow: document.querySelector("#manualIdRow"),
  userIdInput: document.querySelector("#userIdInput"),
  openDoubanButton: document.querySelector("#openDoubanButton"),
  startButton: document.querySelector("#startButton"),
  checkButton: document.querySelector("#checkButton"),
  startButtonText: document.querySelector("#startButtonText"),
  cancelButton: document.querySelector("#cancelButton"),
  resetDataButton: document.querySelector("#resetDataButton"),
  progressPanel: document.querySelector("#progressPanel"),
  progressLabel: document.querySelector("#progressLabel"),
  progressCount: document.querySelector("#progressCount"),
  progressBar: document.querySelector("#progressBar"),
  progressDetail: document.querySelector("#progressDetail"),
  successMoment: document.querySelector("#successMoment"),
  successMomentTitle: document.querySelector("#successMomentTitle"),
  successMomentDetail: document.querySelector("#successMomentDetail"),
  downloadSummary: document.querySelector("#downloadSummary"),
  letterboxdImportActions: document.querySelector("#letterboxdImportActions"),
  openLetterboxdAccountButton: document.querySelector("#openLetterboxdAccountButton"),
  openLetterboxdWatchlistButton: document.querySelector("#openLetterboxdWatchlistButton"),
  openLetterboxdListButton: document.querySelector("#openLetterboxdListButton"),
  usageGuide: document.querySelector("#usageGuide"),
  openUsageGuideButton: document.querySelector("#openUsageGuideButton"),
  letterboxdHelp: document.querySelector("#letterboxdHelp"),
  errorMessage: document.querySelector("#errorMessage"),
  speedSelect: document.querySelector("#speedSelect"),
  monthSelector: document.querySelector("#monthSelector"),
  rangeSelector: document.querySelector("#rangeSelector"),
  yearInput: document.querySelector("#yearInput"),
  monthSelect: document.querySelector("#monthSelect"),
  rangeStartInput: document.querySelector("#rangeStartInput"),
  rangeEndInput: document.querySelector("#rangeEndInput"),
  toTodayCheckbox: document.querySelector("#toTodayCheckbox")
};

let activeTabId = null;
let detectedUserId = "";
let latestState = null;
let pageJobRunning = false;
let returningUser = false;
let compatibilityRunning = false;
let resettingData = false;

document.addEventListener("DOMContentLoaded", () => {
  initialize().catch(error => {
    console.error("dou_archive: 弹窗初始化失败", error);
    showDisconnected("扩展初始化失败，请在扩展管理页重新加载后重试。");
  });
});
document.querySelectorAll('input[name="dateMode"]').forEach(input => input.addEventListener("change", updateDateFilterVisibility));
document.querySelectorAll('input[name="format"]').forEach(input => input.addEventListener("change", updateFormatMode));
elements.toTodayCheckbox.addEventListener("change", updateRangeEndState);
elements.openDoubanButton.addEventListener("click", () => chrome.tabs.create({ url: "https://movie.douban.com/" }));
elements.startButton.addEventListener("click", startExport);
elements.checkButton.addEventListener("click", checkCompatibility);
elements.cancelButton.addEventListener("click", cancelExport);
elements.resetDataButton.addEventListener("click", resetExtensionData);
elements.openLetterboxdAccountButton.addEventListener("click", () => chrome.tabs.create({ url: "https://letterboxd.com/import/" }));
elements.openLetterboxdWatchlistButton.addEventListener("click", () => chrome.tabs.create({ url: "https://letterboxd.com/watchlist/" }));
elements.openLetterboxdListButton.addEventListener("click", () => chrome.tabs.create({ url: "https://letterboxd.com/list/new/" }));
elements.openUsageGuideButton.addEventListener("click", () => {
  elements.usageGuide.open = true;
  elements.usageGuide.scrollIntoView({ behavior: "smooth", block: "nearest" });
});
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local" || resettingData || !changes.exportState) return;
  const state = changes.exportState.newValue;
  if (state && (!detectedUserId || state.userId === detectedUserId || state.tabId === activeTabId)) renderState(state);
});

async function initialize() {
  const { onboardingCompletedAt, exportState, exportDraft } = await chrome.storage.local.get([
    "onboardingCompletedAt", "exportState", "exportDraft"
  ]);
  returningUser = Boolean(onboardingCompletedAt);
  if (returningUser) {
    elements.onboardingSteps.classList.add("hidden");
    elements.startButtonText.textContent = "再次导出记录";
  }
  const today = localDateString();
  elements.yearInput.value = today.slice(0, 4);
  elements.rangeStartInput.value = `${today.slice(0, 4)}-01-01`;
  elements.rangeEndInput.value = today;
  updateDateFilterVisibility();
  updateFormatMode();
  updateRangeEndState();
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  let tab = tabs[0];
  let response = null;
  let runningTabFound = false;
  if (exportState?.status === "running") {
    const doubanTabs = await chrome.tabs.query({ url: "https://movie.douban.com/*" });
    doubanTabs.sort((left, right) => Number(right.id === exportState.tabId) - Number(left.id === exportState.tabId));
    for (const candidate of doubanTabs) {
      try {
        const ping = await chrome.tabs.sendMessage(candidate.id, { type: "PING" });
        if (ping?.ready && ping.running) {
          tab = candidate;
          response = ping;
          runningTabFound = true;
          break;
        }
      } catch {
        // 页面可能已关闭或尚未加载扩展，继续寻找承载任务的标签页。
      }
    }
    if (!runningTabFound) {
      exportState.status = "paused";
      exportState.detail = "上次任务已停止，已保存的数据可以继续";
      await chrome.storage.local.set({ exportState });
    }
  }
  activeTabId = tab?.id ?? null;

  if (!tab || !tab.url?.startsWith("https://movie.douban.com/")) {
    showDisconnected();
    return;
  }

  try {
    response ||= await chrome.tabs.sendMessage(tab.id, { type: "PING" });
    if (!response?.ready) throw new Error("页面连接失败");
    detectedUserId = response.userId || "";
    pageJobRunning = Boolean(response.running);
    showConnected(tab, detectedUserId);
    if (exportState?.userId === detectedUserId) {
      const options = exportState.options || (exportDraft?.userId === detectedUserId ? exportDraft : null);
      if (options) restoreExportOptions(options);
      renderState(exportState);
    } else if (pageJobRunning) {
      setRunningUi(true);
    }
  } catch (error) {
    showDisconnected("豆瓣页面尚未准备好，请刷新页面后再试。");
  }
}

function restoreExportOptions(options) {
  if (Array.isArray(options.statuses) && options.statuses.some(status => STATUS_NAMES[status])) {
    document.querySelectorAll('input[name="status"]').forEach(input => {
      input.checked = options.statuses.includes(input.value);
    });
  }
  document.querySelectorAll('input[name="format"]').forEach(input => {
    input.checked = input.value === (options.format || "csv");
  });
  const filter = options.dateFilter;
  const mode = filter?.mode === "range" ? "range" : filter ? "month" : "all";
  document.querySelectorAll('input[name="dateMode"]').forEach(input => { input.checked = input.value === mode; });
  if (mode === "month") {
    elements.yearInput.value = filter.year;
    elements.monthSelect.value = String(filter.month || 0);
  } else if (mode === "range") {
    elements.rangeStartInput.value = filter.start;
    elements.rangeEndInput.value = filter.endInclusive || filter.end;
    elements.toTodayCheckbox.checked = Boolean(filter.toToday);
  }
  if ([2200, 3200, 4500].includes(options.baseDelay)) elements.speedSelect.value = String(options.baseDelay);
  updateDateFilterVisibility();
  updateFormatMode();
  updateRangeEndState();
}

function showDisconnected(hint = "请使用桌面版 Chrome / Edge，在豆瓣电影页面登录后刷新再打开本扩展") {
  elements.connectionCard.classList.add("problem");
  elements.connectionCard.classList.remove("connected");
  elements.connectionTitle.textContent = "未连接豆瓣电影";
  elements.connectionHint.textContent = hint;
  elements.setupPanel.classList.remove("hidden");
  elements.exportPanel.classList.add("hidden");
}

function showConnected(tab, userId) {
  elements.connectionCard.classList.add("connected");
  elements.connectionCard.classList.remove("problem");
  elements.connectionTitle.textContent = userId === "__mine__"
    ? "已连接当前登录账号"
    : userId ? `已连接 · 账号 ${userId}` : "已连接到豆瓣电影";
  elements.connectionHint.textContent = tab.title || "登录状态将由豆瓣页面确认";
  elements.setupPanel.classList.add("hidden");
  elements.exportPanel.classList.remove("hidden");
  elements.manualIdRow.classList.toggle("hidden", Boolean(userId));
  if (userId && userId !== "__mine__") elements.userIdInput.value = userId;
}

async function startExport() {
  hideError();
  const statuses = [...document.querySelectorAll('input[name="status"]:checked')].map(input => input.value);
  const format = document.querySelector('input[name="format"]:checked')?.value || "csv";
  const userId = normalizeUserId(detectedUserId || elements.userIdInput.value);
  let dateFilter;

  try {
    dateFilter = readDateFilter();
  } catch (error) {
    showError(error.message);
    return;
  }

  if (!statuses.length) {
    showError("至少选择一种观影状态。");
    return;
  }
  if (!userId) {
    elements.manualIdRow.classList.remove("hidden");
    showError("没有自动找到账号 ID，请填写个人主页网址中 /people/ 后面的那一段。");
    return;
  }
  if (!activeTabId) {
    showError("找不到当前豆瓣页面，请刷新后重试。");
    return;
  }

  const resume = ["paused", "error"].includes(latestState?.status) && latestState?.userId === userId;
  elements.advancedExportSettings.open = true;
  setRunningUi(true);

  try {
    const response = await chrome.tabs.sendMessage(activeTabId, {
      type: "START_EXPORT",
      options: {
        statuses,
        format,
        userId,
        tabId: activeTabId,
        baseDelay: Number(elements.speedSelect.value),
        dateFilter,
        resume
      }
    });
    if (!response?.ok) throw new Error(response?.error || "无法启动导出");
  } catch (error) {
    setRunningUi(false);
    showError(error.message || "无法启动导出，请刷新豆瓣页面后重试。");
  }
}

async function cancelExport() {
  if (!activeTabId) return;
  elements.cancelButton.disabled = true;
  elements.cancelButton.textContent = "正在暂停…";
  try {
    await chrome.tabs.sendMessage(activeTabId, { type: "CANCEL_EXPORT" });
  } catch (error) {
    showError(error?.message || "暂停失败，请刷新豆瓣页面后重试。");
  } finally {
    elements.cancelButton.disabled = false;
    elements.cancelButton.textContent = "暂停";
  }
}

async function resetExtensionData() {
  const confirmed = window.confirm("恢复初始状态？\n\n这会停止当前任务，并清除导出进度、缓存和使用记录。已经下载的文件不会被删除。");
  if (!confirmed) return;

  elements.resetDataButton.disabled = true;
  elements.resetDataButton.textContent = "正在清除…";
  resettingData = true;
  setRunningUi(latestState?.status === "running");
  try {
    const tabs = await chrome.tabs.query({ url: "https://movie.douban.com/*" });
    const responses = await Promise.all(tabs.map(tab => chrome.tabs.sendMessage(tab.id, {
      type: "RESET_EXPORT_DATA"
    }).catch(() => null)));
    if (responses.some(response => response?.ok === false)) throw new Error("页面任务尚未清除");
    await chrome.storage.local.clear();
    window.location.reload();
  } catch (error) {
    resettingData = false;
    setRunningUi(latestState?.status === "running");
    elements.resetDataButton.disabled = false;
    elements.resetDataButton.textContent = "恢复初始状态";
    showError("清除失败，请关闭正在运行的豆瓣页面后重试。");
  }
}

async function checkCompatibility() {
  hideError();
  const statuses = [...document.querySelectorAll('input[name="status"]:checked')].map(input => input.value);
  const userId = normalizeUserId(detectedUserId || elements.userIdInput.value);
  if (!statuses.length || !userId || !activeTabId) {
    showError("请先连接豆瓣电影页面并选择至少一种记录。");
    return;
  }

  compatibilityRunning = true;
  setRunningUi(false);
  elements.checkButton.textContent = "正在读取真实列表页…";
  elements.progressPanel.classList.remove("hidden");
  elements.progressLabel.textContent = "页面兼容性检查";
  elements.progressCount.textContent = "只读";
  elements.progressBar.style.width = "18%";
  elements.progressDetail.textContent = "每种状态只检查第一页，不会修改任何记录";

  try {
    const response = await chrome.tabs.sendMessage(activeTabId, {
      type: "CHECK_STRUCTURE",
      options: { statuses, userId }
    });
    if (!response?.ok || !Array.isArray(response.results)) throw new Error(response?.error || "检查失败");
    const totalFound = response.results.reduce((sum, result) => sum + result.records, 0);
    const emptyCount = response.results.filter(result => result.empty).length;
    const summary = response.results.map(result => {
      const name = result.statusName || STATUS_NAMES[result.status] || result.status;
      return `${name} ${result.records} 条${result.empty ? "（空列表，已识别）" : ""}`;
    }).join(" · ");
    elements.progressLabel.textContent = emptyCount === response.results.length
      ? "所选列表为空（已识别）"
      : emptyCount ? "网页结构可识别（部分列表为空）" : "当前网页结构可识别";
    elements.progressCount.textContent = `${totalFound} 条样本`;
    elements.progressBar.style.width = "100%";
    elements.progressDetail.textContent = summary;
  } catch (error) {
    elements.progressLabel.textContent = "检查失败";
    elements.progressCount.textContent = "未完成";
    elements.progressBar.style.width = "0%";
    elements.progressDetail.textContent = error.message || "当前豆瓣页面结构无法识别。";
  } finally {
    compatibilityRunning = false;
    setRunningUi(latestState?.status === "running");
    elements.checkButton.textContent = "再次检查页面兼容性";
  }
}

function renderState(state) {
  if (!state || typeof state !== "object") return;
  latestState = state;
  if (state.status !== "error") hideError();
  elements.successMoment.classList.toggle("hidden", state.status !== "complete");
  renderDownloadSummary(state.status === "complete" ? state.files : []);
  const isRunning = state.status === "running";
  setRunningUi(isRunning);

  if (["running", "paused", "error", "complete", "empty"].includes(state.status)) {
    elements.progressPanel.classList.remove("hidden");
    const progressLabel = state.status === "complete"
      ? "导出完成"
      : state.status === "empty"
        ? (state.dateFilterKey && state.dateFilterKey !== "all" ? "所选时间没有记录" : "所选列表为空")
        : state.status === "paused"
          ? "已暂停，可继续"
          : state.status === "error"
            ? "遇到问题"
            : `正在读取${STATUS_NAMES[state.currentStatus] || "记录"}`;
    elements.progressLabel.textContent = progressLabel;
    elements.progressCount.textContent = `${state.recordCount || 0} 条`;
    elements.progressDetail.textContent = state.detail || "";
    const percent = ["complete", "empty"].includes(state.status)
      ? 100
      : state.totalExpected
        ? Math.min(99, Math.round((state.recordCount / state.totalExpected) * 100))
        : Math.min(92, (state.page || 0) * 4);
    elements.progressBar.style.width = `${percent}%`;
  }

  if (state.status === "paused") elements.startButtonText.textContent = "继续导出";
  else if (state.status === "error") {
    elements.startButtonText.textContent = "重试并继续";
    showError(state.error || "导出中断，可以稍后继续。");
  } else if (state.status === "complete") {
    elements.startButtonText.textContent = "重新导出";
    elements.successMomentTitle.textContent = `已导出 ${state.recordCount || 0} 条记录`;
    elements.successMomentDetail.textContent = "已发起下载，请在浏览器下载列表中确认文件。";
    const targets = Array.isArray(state.letterboxdTargets) ? state.letterboxdTargets : [];
    elements.letterboxdImportActions.classList.toggle("hidden", targets.length === 0);
    elements.openLetterboxdAccountButton.classList.toggle("hidden", !targets.includes("account"));
    elements.openLetterboxdWatchlistButton.classList.toggle("hidden", !targets.includes("watchlist"));
    elements.openLetterboxdListButton.classList.toggle("hidden", !targets.includes("list"));
    if (targets.length) {
      const fileCount = Array.isArray(state.files) ? state.files.length : 0;
      elements.successMomentDetail.textContent = `已生成 ${fileCount || "对应"} 个 Letterboxd 文件，请用对应入口逐个上传并检查片名匹配。`;
    }
    if (!resettingData && !returningUser) {
      returningUser = true;
      chrome.storage.local.set({ onboardingCompletedAt: new Date().toISOString() }).catch(() => {});
    }
    elements.onboardingSteps.classList.remove("hidden");
    elements.onboardingSteps.innerHTML = '<span class="done">1 已连接</span><span class="done">2 已整理</span><span class="done">3 已下载</span>';
  }
  else if (state.status === "empty") elements.startButtonText.textContent = "调整范围后重试";
  else elements.startButtonText.textContent = returningUser ? "再次导出记录" : "导出全部观影记录";
}

function updateDateFilterVisibility() {
  const mode = document.querySelector('input[name="dateMode"]:checked')?.value || "all";
  elements.monthSelector.classList.toggle("hidden", mode !== "month");
  elements.rangeSelector.classList.toggle("hidden", mode !== "range");
}

function updateFormatMode() {
  const isLetterboxd = document.querySelector('input[name="format"]:checked')?.value === "letterboxd";
  elements.letterboxdHelp.classList.toggle("hidden", !isLetterboxd);
}

function readDateFilter() {
  const mode = document.querySelector('input[name="dateMode"]:checked')?.value || "all";
  if (mode === "all") return null;

  if (mode === "range") {
    const start = elements.rangeStartInput.value;
    const toToday = elements.toTodayCheckbox.checked;
    const end = toToday ? localDateString() : elements.rangeEndInput.value;
    if (!start) throw new Error("请选择起始日期。");
    if (!end) throw new Error("请选择结束日期，或启用“结束日期设为今天”。");
    if (start > end) throw new Error("起始日期不能晚于结束日期。");
    return { mode: "range", start, end, toToday };
  }

  const year = Number(elements.yearInput.value);
  const month = Number(elements.monthSelect.value);
  if (!Number.isInteger(year) || year < 1900 || year > 2100) {
    throw new Error("请输入 1900 到 2100 之间的年份。");
  }
  return { mode: "month", year, month };
}

function updateRangeEndState() {
  if (elements.toTodayCheckbox.checked) elements.rangeEndInput.value = localDateString();
  elements.rangeEndInput.disabled = elements.toTodayCheckbox.checked;
}

function normalizeUserId(value) {
  const raw = String(value || "").trim();
  if (!raw || raw === "__mine__") return raw;

  const profileMatch = raw.match(/^(?:https?:\/\/)?(?:www\.)?(?:movie\.)?douban\.com\/people\/([^/?#]+)/i)
    || raw.match(/^\/?people\/([^/?#]+)/i);
  if (profileMatch) {
    try {
      return decodeURIComponent(profileMatch[1]);
    } catch {
      return profileMatch[1];
    }
  }

  // 不把其他网站的完整 URL 当作账号 ID 发送到豆瓣路径中。
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(raw)) return "";
  return raw.replace(/[/?#].*$/, "").trim();
}

function localDateString() {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

function setRunningUi(running) {
  const busy = running || compatibilityRunning || resettingData;
  elements.startButton.disabled = busy;
  elements.cancelButton.classList.toggle("hidden", !running);
  elements.checkButton.disabled = busy;
  document.querySelectorAll("input, select").forEach(control => {
    control.disabled = busy;
  });
  if (!busy) {
    updateRangeEndState();
    updateFormatMode();
  }
}

function renderDownloadSummary(files) {
  elements.downloadSummary.replaceChildren();
  if (!Array.isArray(files) || !files.length) {
    elements.downloadSummary.classList.add("hidden");
    return;
  }

  for (const file of files) {
    const item = document.createElement("li");
    const name = document.createElement("span");
    const meta = document.createElement("small");
    name.textContent = file.name || "未命名文件";
    const target = file.targetLabel ? `${file.targetLabel} · ` : "";
    const records = Number.isFinite(file.records) ? `${file.records} 条` : "条数未知";
    const size = formatBytes(file.bytes);
    meta.textContent = `${target}${records} · ${size}${file.oversize ? " · 超出建议大小" : ""}`;
    item.append(name, meta);
    elements.downloadSummary.append(item);
  }
  elements.downloadSummary.classList.remove("hidden");
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "大小未知";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function showError(message) {
  elements.errorMessage.textContent = message;
  elements.errorMessage.classList.remove("hidden");
}

function hideError() {
  elements.errorMessage.textContent = "";
  elements.errorMessage.classList.add("hidden");
}
