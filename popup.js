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
  firstRunTitle: document.querySelector("#firstRunTitle"),
  firstRunDescription: document.querySelector("#firstRunDescription"),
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
  letterboxdImportActions: document.querySelector("#letterboxdImportActions"),
  openLetterboxdAccountButton: document.querySelector("#openLetterboxdAccountButton"),
  openLetterboxdWatchlistButton: document.querySelector("#openLetterboxdWatchlistButton"),
  openLetterboxdListButton: document.querySelector("#openLetterboxdListButton"),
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

document.addEventListener("DOMContentLoaded", initialize);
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
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local" && changes.exportState) renderState(changes.exportState.newValue);
});

async function initialize() {
  const { onboardingCompletedAt } = await chrome.storage.local.get("onboardingCompletedAt");
  returningUser = Boolean(onboardingCompletedAt);
  if (returningUser) {
    elements.firstRunTitle.textContent = "再次导出豆瓣记录";
    elements.firstRunDescription.textContent = `上次导出：${new Date(onboardingCompletedAt).toLocaleString("zh-CN")}。可以重新导出全部记录，或在导出设置中选择时间范围。`;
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
  const tab = tabs[0];
  activeTabId = tab?.id ?? null;

  if (!tab || !tab.url?.startsWith("https://movie.douban.com/")) {
    showDisconnected();
    return;
  }

  try {
    const response = await chrome.tabs.sendMessage(tab.id, { type: "PING" });
    if (!response?.ready) throw new Error("页面连接失败");
    detectedUserId = response.userId || "";
    pageJobRunning = Boolean(response.running);
    showConnected(tab, detectedUserId);
    const { exportState } = await chrome.storage.local.get("exportState");
    if (exportState?.status === "running" && !pageJobRunning) {
      exportState.status = "paused";
      exportState.detail = "上次任务已停止，已保存的数据可以继续";
      await chrome.storage.local.set({ exportState });
    }
    if (exportState && !(returningUser && exportState.status === "complete")) renderState(exportState);
  } catch (error) {
    showDisconnected("豆瓣页面尚未准备好，请刷新页面后再试。");
  }
}

function showDisconnected(hint = "请在豆瓣电影页面打开本扩展") {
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
  const userId = (detectedUserId || elements.userIdInput.value).trim();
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
  setRunningUi(true);

  try {
    const response = await chrome.tabs.sendMessage(activeTabId, {
      type: "START_EXPORT",
      options: {
        statuses,
        format,
        userId,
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
  try {
    if (activeTabId) {
      await chrome.tabs.sendMessage(activeTabId, { type: "RESET_EXPORT_DATA" }).catch(() => null);
    }
    await chrome.storage.local.clear();
    window.location.reload();
  } catch (error) {
    elements.resetDataButton.disabled = false;
    elements.resetDataButton.textContent = "恢复初始状态";
    showError("清除失败，请关闭正在运行的豆瓣页面后重试。");
  }
}

async function checkCompatibility() {
  hideError();
  const statuses = [...document.querySelectorAll('input[name="status"]:checked')].map(input => input.value);
  const userId = (detectedUserId || elements.userIdInput.value).trim();
  if (!statuses.length || !userId || !activeTabId) {
    showError("请先连接豆瓣电影页面并选择至少一种记录。");
    return;
  }

  elements.checkButton.disabled = true;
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
    if (!response?.ok) throw new Error(response?.error || "检查失败");
    const totalFound = response.results.reduce((sum, result) => sum + result.records, 0);
    const summary = response.results.map(result => `${STATUS_NAMES[result.status]} ${result.records} 条`).join(" · ");
    elements.progressLabel.textContent = "当前网页结构可识别";
    elements.progressCount.textContent = `${totalFound} 条样本`;
    elements.progressBar.style.width = "100%";
    elements.progressDetail.textContent = `${summary}；字段检查已通过`;
  } catch (error) {
    elements.progressBar.style.width = "0%";
    elements.progressDetail.textContent = "没有改动或下载任何数据";
    showError(error.message || "当前豆瓣页面结构无法识别。");
  } finally {
    elements.checkButton.disabled = false;
    elements.checkButton.textContent = "再次检查页面兼容性";
  }
}

function renderState(state) {
  if (!state) return;
  latestState = state;
  elements.successMoment.classList.toggle("hidden", state.status !== "complete");
  const isRunning = state.status === "running";
  setRunningUi(isRunning);

  if (["running", "paused", "error", "complete", "empty"].includes(state.status)) {
    elements.progressPanel.classList.remove("hidden");
    elements.progressLabel.textContent = state.status === "complete"
      ? "导出完成"
      : state.status === "empty"
        ? "所选时间没有记录"
      : state.status === "paused"
        ? "已暂停，可继续"
        : state.status === "error"
          ? "遇到问题"
          : `正在读取${STATUS_NAMES[state.currentStatus] || "记录"}`;
    elements.progressCount.textContent = `${state.recordCount || 0} 条`;
    elements.progressDetail.textContent = state.detail || "";
    const percent = state.totalExpected
      ? Math.min(100, Math.round((state.recordCount / state.totalExpected) * 100))
      : ["complete", "empty"].includes(state.status) ? 100 : Math.min(92, (state.page || 0) * 4);
    elements.progressBar.style.width = `${percent}%`;
  }

  if (state.status === "paused") elements.startButtonText.textContent = "继续导出";
  else if (state.status === "error") {
    elements.startButtonText.textContent = "重试并继续";
    showError(state.error || "导出中断，可以稍后继续。");
  } else if (state.status === "complete") {
    elements.startButtonText.textContent = "重新导出";
    elements.successMomentTitle.textContent = `已导出 ${state.recordCount || 0} 条记录`;
    elements.successMomentDetail.textContent = "文件已经保存到浏览器的下载目录，请妥善保管。";
    const targets = Array.isArray(state.letterboxdTargets) ? state.letterboxdTargets : [];
    elements.letterboxdImportActions.classList.toggle("hidden", targets.length === 0);
    elements.openLetterboxdAccountButton.classList.toggle("hidden", !targets.includes("account"));
    elements.openLetterboxdWatchlistButton.classList.toggle("hidden", !targets.includes("watchlist"));
    elements.openLetterboxdListButton.classList.toggle("hidden", !targets.includes("list"));
    if (targets.length) elements.successMomentDetail.textContent = "Letterboxd 文件已按目标分别保存，请用对应入口逐个导入并检查片名匹配。";
    chrome.storage.local.set({ onboardingCompletedAt: new Date().toISOString() });
    elements.onboardingSteps.classList.remove("hidden");
    elements.onboardingSteps.innerHTML = '<span class="done">1 已连接</span><span class="done">2 已整理</span><span class="done">3 已下载</span>';
  }
  else if (state.status === "empty") elements.startButtonText.textContent = "调整时间后重试";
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
  elements.letterboxdImportActions.classList.add("hidden");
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

function localDateString() {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

function setRunningUi(running) {
  elements.startButton.disabled = running;
  elements.cancelButton.classList.toggle("hidden", !running);
  elements.checkButton.disabled = running;
  document.querySelectorAll("input, select").forEach(control => {
    control.disabled = running;
  });
  if (!running) {
    updateRangeEndState();
    updateFormatMode();
  }
}

function showError(message) {
  elements.errorMessage.textContent = message;
  elements.errorMessage.classList.remove("hidden");
}

function hideError() {
  elements.errorMessage.textContent = "";
  elements.errorMessage.classList.add("hidden");
}
