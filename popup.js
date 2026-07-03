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
  manualIdRow: document.querySelector("#manualIdRow"),
  userIdInput: document.querySelector("#userIdInput"),
  openDoubanButton: document.querySelector("#openDoubanButton"),
  startButton: document.querySelector("#startButton"),
  openLibraryButton: document.querySelector("#openLibraryButton"),
  checkButton: document.querySelector("#checkButton"),
  startButtonText: document.querySelector("#startButtonText"),
  cancelButton: document.querySelector("#cancelButton"),
  progressPanel: document.querySelector("#progressPanel"),
  progressLabel: document.querySelector("#progressLabel"),
  progressCount: document.querySelector("#progressCount"),
  progressBar: document.querySelector("#progressBar"),
  progressDetail: document.querySelector("#progressDetail"),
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

document.addEventListener("DOMContentLoaded", initialize);
document.querySelectorAll('input[name="dateMode"]').forEach(input => input.addEventListener("change", updateDateFilterVisibility));
elements.toTodayCheckbox.addEventListener("change", updateRangeEndState);
elements.openDoubanButton.addEventListener("click", () => chrome.tabs.create({ url: "https://movie.douban.com/" }));
elements.startButton.addEventListener("click", startExport);
elements.openLibraryButton.addEventListener("click", () => chrome.tabs.create({ url: chrome.runtime.getURL("library.html") }));
elements.checkButton.addEventListener("click", checkCompatibility);
elements.cancelButton.addEventListener("click", cancelExport);
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local" && changes.exportState) renderState(changes.exportState.newValue);
});

async function initialize() {
  const today = localDateString();
  elements.yearInput.value = today.slice(0, 4);
  elements.rangeStartInput.value = `${today.slice(0, 4)}-01-01`;
  elements.rangeEndInput.value = today;
  updateDateFilterVisibility();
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
    if (exportState) renderState(exportState);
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
  } else if (state.status === "complete") elements.startButtonText.textContent = "重新导出";
  else if (state.status === "empty") elements.startButtonText.textContent = "调整时间后重试";
  else elements.startButtonText.textContent = "开始导出";
}

function updateDateFilterVisibility() {
  const mode = document.querySelector('input[name="dateMode"]:checked')?.value || "all";
  elements.monthSelector.classList.toggle("hidden", mode !== "month");
  elements.rangeSelector.classList.toggle("hidden", mode !== "range");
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
  if (!running) updateRangeEndState();
}

function showError(message) {
  elements.errorMessage.textContent = message;
  elements.errorMessage.classList.remove("hidden");
}

function hideError() {
  elements.errorMessage.textContent = "";
  elements.errorMessage.classList.add("hidden");
}
