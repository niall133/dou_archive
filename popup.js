const STATUS_NAMES = {
  collect: "看过",
  wish: "想看",
  do: "在看"
};

const CATEGORY_META = {
  movie: { name: "电影", statusNames: { collect: "看过", wish: "想看", do: "在看" } },
  book: { name: "读书", statusNames: { collect: "读过", wish: "想读", do: "在读" } },
  music: { name: "音乐", statusNames: { collect: "听过", wish: "想听", do: "在听" } }
};

const DOUBAN_TAB_PATTERNS = [
  "https://movie.douban.com/*",
  "https://book.douban.com/*",
  "https://music.douban.com/*",
  "https://www.douban.com/*"
];

const DOUBAN_ORIGINS = [
  "https://movie.douban.com/",
  "https://book.douban.com/",
  "https://music.douban.com/",
  "https://www.douban.com/"
];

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
  startLetterboxdAutoImportButton: document.querySelector("#startLetterboxdAutoImportButton"),
  downloadLetterboxdBackupButton: document.querySelector("#downloadLetterboxdBackupButton"),
  openLetterboxdAccountButton: document.querySelector("#openLetterboxdAccountButton"),
  openLetterboxdWatchlistButton: document.querySelector("#openLetterboxdWatchlistButton"),
  openLetterboxdListButton: document.querySelector("#openLetterboxdListButton"),
  formatConstraintHint: document.querySelector("#formatConstraintHint"),
  letterboxdHelp: document.querySelector("#letterboxdHelp"),
  localFormatSection: document.querySelector("#localFormatSection"),
  autoOpenLetterboxdCheckbox: document.querySelector("#autoOpenLetterboxdCheckbox"),
  errorMessage: document.querySelector("#errorMessage"),
  speedSelect: document.querySelector("#speedSelect"),
  monthSelector: document.querySelector("#monthSelector"),
  rangeSelector: document.querySelector("#rangeSelector"),
  yearInput: document.querySelector("#yearInput"),
  monthSelect: document.querySelector("#monthSelect"),
  rangeStartInput: document.querySelector("#rangeStartInput"),
  rangeEndInput: document.querySelector("#rangeEndInput"),
  toTodayCheckbox: document.querySelector("#toTodayCheckbox"),
  statusCollectTitle: document.querySelector("#statusCollectTitle"),
  statusWishTitle: document.querySelector("#statusWishTitle"),
  statusDoTitle: document.querySelector("#statusDoTitle"),
  interludeStage: document.querySelector("#interludeStage"),
  interludeText: document.querySelector("#interludeText"),
  stepDots: document.querySelector("#stepDots"),
  completedLanding: document.querySelector("#completedLanding"),
  completedLandingMeta: document.querySelector("#completedLandingMeta"),
  viewLastExportBtn: document.querySelector("#viewLastExportBtn"),
  exportAgainBtn: document.querySelector("#exportAgainBtn"),
  setupSubPrompt: document.querySelector("#setupSubPrompt"),
  step2Kicker: document.querySelector("#step2Kicker"),
  sameTimeMeta: document.querySelector("#sameTimeMeta"),
  separateTimeMeta: document.querySelector("#separateTimeMeta"),
  sameTimeRangeBtn: document.querySelector("#sameTimeRangeBtn"),
  separateTimeRangeBtn: document.querySelector("#separateTimeRangeBtn"),
  timeStrategyBackBtn: document.querySelector("#timeStrategyBackBtn"),
  timeStepKicker: document.querySelector("#timeStepKicker"),
  timeStepChips: document.querySelector("#timeStepChips"),
  step2BackBtn: document.querySelector("#step2BackBtn"),
  step2NextBtn: document.querySelector("#step2NextBtn"),
  step3BackBtn: document.querySelector("#step3BackBtn"),
  step3NextBtn: document.querySelector("#step3NextBtn"),
  step3NextText: document.querySelector("#step3NextText"),
  step4ConfigArea: document.querySelector("#step4ConfigArea"),
  step4Kicker: document.querySelector("#step4Kicker"),
  confirmSummaryList: document.querySelector("#confirmSummaryList"),
  step4BackBtn: document.querySelector("#step4BackBtn"),
  toggleToolsBtn: document.querySelector("#toggleToolsBtn"),
  letterboxdDoTip: document.querySelector("#letterboxdDoTip"),
  letterboxdDoTipText: document.querySelector("#letterboxdDoTipText"),
  letterboxdRecommendBtn: document.querySelector("#letterboxdRecommendBtn"),
  confirmLetterboxdDoNote: document.querySelector("#confirmLetterboxdDoNote"),
  openGuideBtn: document.querySelector("#openGuideBtn"),
  openLetterboxdSignInBtn: document.querySelector("#openLetterboxdSignInBtn")
};

let activeTabId = null;
let detectedUserId = "";
let latestState = null;
let pageJobRunning = false;
let returningUser = false;
let compatibilityRunning = false;
let resettingData = false;
let autoOpenedForTimestamp = "";

let currentStep = "1";
let currentIntent = "local";
let timeStrategy = "same"; // "same" | "separate"
let timeItemQueue = [];
let timeItemIndex = 0;
let perItemDateFilters = {};
let sharedDateFilter = null;
let editingSingleItemKey = "";

let interludeTimers = [];
let skipInterludeHandler = null;

document.addEventListener("DOMContentLoaded", () => {
  initialize().catch(error => {
    console.error("dou_archive: 弹窗初始化失败", error);
    showDisconnected("初始化失败");
  });
});

document.querySelectorAll('input[name="dateMode"]').forEach(input => input.addEventListener("change", updateDateFilterVisibility));
document.querySelectorAll('input[name="format"]').forEach(input => input.addEventListener("change", updateFormatMode));
document.querySelectorAll('input[name="matrix"]').forEach(input => input.addEventListener("change", syncFromMatrix));
document.querySelectorAll('[data-intent-card]').forEach(card => {
  card.addEventListener("click", () => {
    const intent = card.getAttribute("data-intent-card");
    if (intent) chooseIntentAndAdvance(intent);
  });
});

elements.interludeStage?.addEventListener("click", () => {
  if (typeof skipInterludeHandler === "function") skipInterludeHandler();
});

elements.openGuideBtn?.addEventListener("click", () => {
  const guideUrl = typeof chrome !== "undefined" && chrome?.runtime?.getURL
    ? chrome.runtime.getURL("guide.html")
    : "guide.html";
  if (typeof chrome !== "undefined" && chrome?.tabs?.create) {
    chrome.tabs.create({ url: guideUrl });
  } else if (typeof window !== "undefined" && window.open) {
    window.open(guideUrl, "_blank", "noopener");
  }
});

elements.openLetterboxdSignInBtn?.addEventListener("click", () => {
  const signInUrl = "https://letterboxd.com/sign-in/";
  if (typeof chrome !== "undefined" && chrome?.tabs?.create) {
    chrome.tabs.create({ url: signInUrl });
  } else if (typeof window !== "undefined" && window.open) {
    window.open(signInUrl, "_blank", "noopener");
  }
});

elements.letterboxdRecommendBtn?.addEventListener("click", () => {
  const movieInputs = getMatrixInputs().filter(input => input.getAttribute("data-cat") === "movie");
  const doInput = movieInputs.find(input => input.getAttribute("data-status") === "do");
  const collectInput = movieInputs.find(input => input.getAttribute("data-status") === "collect");
  const wishInput = movieInputs.find(input => input.getAttribute("data-status") === "wish");
  if (doInput) doInput.checked = false;
  if (!collectInput?.checked && !wishInput?.checked) {
    if (collectInput) collectInput.checked = true;
    if (wishInput) wishInput.checked = true;
  }
  syncFromMatrix();
});

elements.step2BackBtn?.addEventListener("click", () => {
  hideError();
  goToStep("1");
});

function buildSelectedItems() {
  const map = readCategoryStatuses();
  const items = [];
  for (const [category, statuses] of Object.entries(map)) {
    const meta = CATEGORY_META[category];
    if (!meta) continue;
    for (const status of statuses) {
      items.push({
        key: `${category}:${status}`,
        category,
        status,
        categoryName: meta.name,
        statusName: meta.statusNames[status] || status,
        label: `${meta.name} · ${meta.statusNames[status] || status}`
      });
    }
  }
  return items;
}

elements.step2NextBtn?.addEventListener("click", () => {
  hideError();
  const items = buildSelectedItems();
  if (!items.length) {
    showError("请至少选择一项内容和状态");
    return;
  }
  timeItemQueue = items;
  editingSingleItemKey = "";
  if (items.length > 1) {
    if (elements.sameTimeMeta) elements.sameTimeMeta.textContent = `共 ${items.length} 项统一按一个时间筛选，确认页可单改`;
    if (elements.separateTimeMeta) elements.separateTimeMeta.textContent = `依次为 ${items.length} 项分别设定标记时间`;
    goToStep("time-strategy");
  } else {
    timeStrategy = "same";
    timeItemIndex = 0;
    applyDateFilterToInputs(perItemDateFilters[items[0].key] ?? sharedDateFilter);
    goToStep("3");
  }
});

elements.timeStrategyBackBtn?.addEventListener("click", () => {
  hideError();
  goToStep("2", { animate: false });
});

elements.sameTimeRangeBtn?.addEventListener("click", () => {
  hideError();
  timeStrategy = "same";
  timeItemIndex = 0;
  editingSingleItemKey = "";
  applyDateFilterToInputs(sharedDateFilter);
  goToStep("3");
});

elements.separateTimeRangeBtn?.addEventListener("click", () => {
  hideError();
  if (!timeItemQueue.length) timeItemQueue = buildSelectedItems();
  const firstItem = timeItemQueue[0];
  if (!firstItem) {
    goToStep("2", { animate: false });
    return;
  }
  timeStrategy = "separate";
  timeItemIndex = 0;
  editingSingleItemKey = "";
  applyDateFilterToInputs(perItemDateFilters[firstItem.key] ?? null);
  goToStep("3");
});

elements.step3BackBtn?.addEventListener("click", () => {
  hideError();
  if (editingSingleItemKey) {
    editingSingleItemKey = "";
    goToStep("4", { animate: false });
    return;
  }
  if (timeStrategy === "separate" && timeItemIndex > 0) {
    timeItemIndex -= 1;
    const prevItem = timeItemQueue[timeItemIndex];
    applyDateFilterToInputs(perItemDateFilters[prevItem.key] ?? null);
    goToStep("3", { animate: false });
  } else if (timeItemQueue.length > 1) {
    goToStep("time-strategy", { animate: false });
  } else {
    goToStep("2", { animate: false });
  }
});

elements.step3NextBtn?.addEventListener("click", () => {
  hideError();
  let filter;
  try {
    filter = readDateFilter();
  } catch (error) {
    showError(error.message);
    return;
  }

  if (editingSingleItemKey) {
    perItemDateFilters[editingSingleItemKey] = filter;
    editingSingleItemKey = "";
    goToStep("4", { animate: false });
    return;
  }

  if (timeStrategy === "separate") {
    const currentItem = timeItemQueue[timeItemIndex];
    if (!currentItem) {
      goToStep("4", { animate: false });
      return;
    }
    perItemDateFilters[currentItem.key] = filter;
    if (timeItemIndex + 1 < timeItemQueue.length) {
      timeItemIndex += 1;
      const nextItem = timeItemQueue[timeItemIndex];
      applyDateFilterToInputs(perItemDateFilters[nextItem.key] ?? null);
      goToStep("3");
      return;
    }
  } else {
    sharedDateFilter = filter;
    for (const item of timeItemQueue) {
      perItemDateFilters[item.key] = filter;
    }
  }

  goToStep("4");
});

elements.step4BackBtn?.addEventListener("click", () => {
  hideError();
  if (latestState?.status === "complete") {
    showCompletedLanding({ animate: false });
    return;
  }
  editingSingleItemKey = "";
  if (timeStrategy === "separate" && timeItemQueue.length) {
    timeItemIndex = timeItemQueue.length - 1;
    const lastItem = timeItemQueue[timeItemIndex];
    applyDateFilterToInputs(perItemDateFilters[lastItem.key] ?? null);
  } else {
    applyDateFilterToInputs(sharedDateFilter);
  }
  goToStep("3", { animate: false });
});

elements.viewLastExportBtn?.addEventListener("click", () => {
  hideError();
  goToStep("4", { animate: false, viewingResult: true });
});

elements.exportAgainBtn?.addEventListener("click", () => {
  hideError();
  elements.progressPanel?.classList.add("hidden");
  elements.successMoment?.classList.add("hidden");
  elements.step4ConfigArea?.classList.remove("hidden");
  latestState = null;
  sharedDateFilter = null;
  perItemDateFilters = {};
  timeItemQueue = [];
  timeItemIndex = 0;
  editingSingleItemKey = "";
  timeStrategy = "same";
  goToStep("1", { animate: true });
});

elements.toggleToolsBtn?.addEventListener("click", () => {
  elements.advancedExportSettings?.classList.toggle("hidden");
});

elements.toTodayCheckbox.addEventListener("change", updateRangeEndState);
elements.openDoubanButton.addEventListener("click", () => chrome.tabs.create({ url: "https://movie.douban.com/" }));
elements.startButton.addEventListener("click", startExport);
elements.checkButton.addEventListener("click", checkCompatibility);
elements.cancelButton.addEventListener("click", cancelExport);
elements.resetDataButton.addEventListener("click", resetExtensionData);
elements.startLetterboxdAutoImportButton?.addEventListener("click", startLetterboxdAutoImport);
elements.downloadLetterboxdBackupButton?.addEventListener("click", downloadLetterboxdBackup);
elements.openLetterboxdAccountButton.addEventListener("click", () => chrome.tabs.create({ url: "https://letterboxd.com/import/" }));
elements.openLetterboxdWatchlistButton.addEventListener("click", () => chrome.tabs.create({ url: "https://letterboxd.com/watchlist/" }));
elements.openLetterboxdListButton.addEventListener("click", () => chrome.tabs.create({ url: "https://letterboxd.com/list/new/" }));

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local" || resettingData || !changes.exportState) return;
  const state = changes.exportState.newValue;
  if (state && (!detectedUserId || state.userId === detectedUserId || state.tabId === activeTabId)) renderState(state);
});

function isSupportedDoubanUrl(url) {
  return typeof url === "string" && DOUBAN_ORIGINS.some(prefix => url.startsWith(prefix));
}

function getMatrixInputs() {
  return [...document.querySelectorAll('input[name="matrix"]')];
}

function readCategoryStatuses() {
  const matrixInputs = getMatrixInputs();
  if (matrixInputs.length) {
    const map = {};
    for (const input of matrixInputs) {
      if (!input.checked) continue;
      const cat = input.getAttribute("data-cat");
      const status = input.getAttribute("data-status");
      if (!cat || !status) continue;
      if (currentIntent === "letterboxd" && cat !== "movie") continue;
      map[cat] ||= [];
      if (!map[cat].includes(status)) map[cat].push(status);
    }
    return map;
  }

  const categories = readSelectedCategories();
  const statuses = [...document.querySelectorAll('input[name="status"]:checked')].map(input => input.value);
  const map = {};
  for (const cat of categories) {
    if (statuses.length) map[cat] = [...statuses];
  }
  return map;
}

function readSelectedCategories() {
  const matrixInputs = getMatrixInputs();
  if (matrixInputs.length) {
    return Object.keys(readCategoryStatuses());
  }
  const categoryInputs = [...document.querySelectorAll('input[name="category"]')];
  if (!categoryInputs.length) return ["movie"];
  return categoryInputs.filter(input => input.checked).map(input => input.value);
}

function isLetterboxdAllowed(categories = readSelectedCategories()) {
  return categories.length === 1 && categories[0] === "movie";
}

function updateLetterboxdDoTip(map = readCategoryStatuses()) {
  if (elements.step2Kicker) {
    elements.step2Kicker.textContent = currentIntent === "letterboxd"
      ? "选择观影状态（推荐看过、想看）"
      : "选择内容与状态（可自由混选）";
  }
  if (!elements.letterboxdDoTip) return;
  const showTip = currentIntent === "letterboxd" && Boolean(map.movie?.includes("do"));
  elements.letterboxdDoTip.classList.toggle("hidden", !showTip);
}

function syncFromMatrix() {
  const map = readCategoryStatuses();
  const categories = Object.keys(map);
  const statuses = [...new Set(Object.values(map).flat())];
  document.querySelectorAll('input[name="category"]').forEach(input => {
    input.checked = categories.includes(input.value);
  });
  document.querySelectorAll('input[name="status"]').forEach(input => {
    input.checked = statuses.includes(input.value);
  });
  updateLetterboxdDoTip(map);
  updateCategoryUi();
}

function chooseIntentAndAdvance(intent) {
  hideError();
  currentIntent = intent === "letterboxd" ? "letterboxd" : "local";
  document.querySelectorAll('input[name="intent"]').forEach(input => {
    input.checked = input.value === currentIntent;
  });

  document.querySelectorAll("[data-matrix-category]").forEach(row => {
    const cat = row.getAttribute("data-matrix-category");
    row.classList.toggle("hidden", currentIntent === "letterboxd" && cat !== "movie");
  });

  if (currentIntent === "letterboxd") {
    getMatrixInputs().forEach(input => {
      if (input.getAttribute("data-cat") !== "movie") input.checked = false;
    });
    const movieInputs = getMatrixInputs().filter(input => input.getAttribute("data-cat") === "movie");
    if (movieInputs.length && !movieInputs.some(input => input.checked)) {
      movieInputs[0].checked = true;
    }
    document.querySelectorAll('input[name="format"]').forEach(input => {
      input.checked = input.value === "letterboxd";
    });
  } else {
    const currentFormat = document.querySelector('input[name="format"]:checked')?.value;
    if (currentFormat === "letterboxd") {
      document.querySelectorAll('input[name="format"]').forEach(input => {
        input.checked = input.value === "csv";
      });
    }
  }

  syncFromMatrix();
  updateFormatMode();
  goToStep("2");
}

function applyDateFilterToInputs(filter) {
  const today = localDateString();
  const mode = filter?.mode === "range" ? "range" : filter ? "month" : "all";
  document.querySelectorAll('input[name="dateMode"]').forEach(input => {
    input.checked = input.value === mode;
  });
  if (mode === "month") {
    elements.yearInput.value = filter.year || today.slice(0, 4);
    elements.monthSelect.value = String(filter.month || 0);
  } else if (mode === "range") {
    elements.rangeStartInput.value = filter.start || `${today.slice(0, 4)}-01-01`;
    elements.rangeEndInput.value = filter.endInclusive || filter.end || today;
    elements.toTodayCheckbox.checked = Boolean(filter.toToday);
  } else {
    elements.yearInput.value = today.slice(0, 4);
    elements.monthSelect.value = "0";
    elements.rangeStartInput.value = `${today.slice(0, 4)}-01-01`;
    elements.rangeEndInput.value = today;
    elements.toTodayCheckbox.checked = true;
  }
  updateDateFilterVisibility();
  updateRangeEndState();
}

function formatDateFilterText(filter) {
  if (!filter) return "全部时间";
  if (filter.mode === "month") {
    return filter.month ? `${filter.year} 年 ${filter.month} 月` : `${filter.year} 年全年`;
  }
  return filter.toToday ? `${filter.start} 至今` : `${filter.start} 至 ${filter.end || filter.endInclusive}`;
}

function clearInterlude() {
  interludeTimers.forEach(id => clearTimeout(id));
  interludeTimers = [];
  skipInterludeHandler = null;
  elements.interludeStage?.classList.add("hidden");
  elements.interludeText?.classList.remove("entering", "exiting");
}

function animateStageContent(container) {
  const content = container?.querySelector?.(".stage-content");
  if (!content?.classList) return;
  content.classList.remove("entering");
  if (typeof content.offsetWidth === "number") void content.offsetWidth;
  content.classList.add("entering");
}

function playInterlude(message, targetContainer, onBeforeShow, skipAnimation = false) {
  clearInterlude();

  const revealNow = () => {
    clearInterlude();
    onBeforeShow();
    animateStageContent(targetContainer);
  };

  const canAnimate = !skipAnimation
    && typeof setTimeout === "function"
    && typeof window?.matchMedia === "function"
    && !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    && elements.interludeStage
    && elements.interludeText;

  if (!canAnimate) {
    revealNow();
    return;
  }

  elements.setupPanel.classList.add("hidden");
  elements.exportPanel.classList.add("hidden");
  elements.interludeStage.classList.remove("hidden");
  elements.interludeText.textContent = message;
  elements.interludeText.classList.remove("entering", "exiting");
  if (typeof elements.interludeText.offsetWidth === "number") void elements.interludeText.offsetWidth;
  elements.interludeText.classList.add("entering");

  skipInterludeHandler = revealNow;

  interludeTimers.push(setTimeout(() => {
    elements.interludeText.classList.remove("entering");
    elements.interludeText.classList.add("exiting");
  }, 1050));

  interludeTimers.push(setTimeout(() => {
    revealNow();
  }, 1450));
}

function getStepInterludeMessage(step) {
  if (step === "1") return "想存到本地，还是迁移到 Letterboxd？";
  if (step === "2") {
    return currentIntent === "letterboxd"
      ? "选一下想迁移的观影状态"
      : "选一下想导出的内容和状态";
  }
  if (step === "time-strategy") return "它们用同一个时间段，还是逐项分别设定？";
  if (step === "3") {
    if (editingSingleItemKey) {
      const target = timeItemQueue.find(item => item.key === editingSingleItemKey);
      return `修改「${target?.label || ""}」的时间范围`;
    }
    if (timeStrategy === "separate" && timeItemQueue.length) {
      const item = timeItemQueue[timeItemIndex];
      if (timeItemIndex === 0) return `先选一下「${item.label}」的时间吧`;
      if (timeItemIndex === timeItemQueue.length - 1) return `最后选一下「${item.label}」的时间吧`;
      return `再选一下「${item.label}」的时间吧`;
    }
    return "来选一下标记时间吧";
  }
  return "都选好了，确认一下就可以开始了";
}

function renderTimeStepUi() {
  if (elements.timeStepChips) elements.timeStepChips.replaceChildren();
  const items = timeItemQueue.length ? timeItemQueue : buildSelectedItems();

  if (editingSingleItemKey) {
    const item = items.find(entry => entry.key === editingSingleItemKey);
    if (elements.timeStepKicker) {
      elements.timeStepKicker.textContent = `单独调整「${item?.label || ""}」的时间`;
    }
    if (elements.timeStepChips && item) {
      const chip = document.createElement("span");
      chip.className = "chip";
      chip.textContent = item.label;
      elements.timeStepChips.append(chip);
    }
    if (elements.step3NextText) elements.step3NextText.textContent = "保存并返回确认";
    return;
  }

  if (timeStrategy === "separate" && items.length) {
    const item = items[timeItemIndex];
    if (elements.timeStepKicker) {
      elements.timeStepKicker.textContent = `设定「${item.label}」的时间（${timeItemIndex + 1} / ${items.length}）`;
    }
    if (elements.timeStepChips) {
      const chip = document.createElement("span");
      chip.className = "chip";
      chip.textContent = item.label;
      elements.timeStepChips.append(chip);
    }
    if (elements.step3NextText) {
      const nextItem = items[timeItemIndex + 1];
      elements.step3NextText.textContent = nextItem
        ? `下一项：${nextItem.label}`
        : "下一步：核对清单";
    }
  } else {
    if (elements.timeStepKicker) elements.timeStepKicker.textContent = "选择标记时间";
    if (elements.timeStepChips) {
      for (const item of items) {
        const chip = document.createElement("span");
        chip.className = "chip";
        chip.textContent = item.label;
        elements.timeStepChips.append(chip);
      }
    }
    if (elements.step3NextText) elements.step3NextText.textContent = "下一步：核对清单";
  }
}

function renderConfirmSummary() {
  if (!elements.confirmSummaryList) return;
  elements.confirmSummaryList.replaceChildren();
  const items = buildSelectedItems();
  timeItemQueue = items;
  if (elements.step4Kicker) {
    elements.step4Kicker.textContent = items.length > 1
      ? "确认导出设置（点时间可单独修改）"
      : "确认本次导出设置";
  }

  for (const item of items) {
    const row = document.createElement("li");
    row.className = "confirm-summary-item";

    const left = document.createElement("div");
    left.className = "confirm-summary-left";
    const nameEl = document.createElement("strong");
    nameEl.textContent = item.categoryName;
    const statusEl = document.createElement("span");
    statusEl.textContent = item.statusName;
    left.append(nameEl, statusEl);
    if (currentIntent === "letterboxd" && item.category === "movie" && item.status === "do") {
      const tagEl = document.createElement("em");
      tagEl.className = "confirm-mini-tag";
      tagEl.textContent = "剧集适配较差";
      left.append(tagEl);
    }

    const timeBtn = document.createElement("button");
    timeBtn.type = "button";
    timeBtn.className = "confirm-summary-time";
    timeBtn.title = "点击单独修改这一项的时间";
    const filter = item.key in perItemDateFilters ? perItemDateFilters[item.key] : sharedDateFilter;
    timeBtn.textContent = formatDateFilterText(filter);
    timeBtn.addEventListener("click", () => {
      hideError();
      editingSingleItemKey = item.key;
      applyDateFilterToInputs(filter);
      goToStep("3", { animate: false });
    });

    row.append(left, timeBtn);
    elements.confirmSummaryList.append(row);
  }
}

function showCompletedLanding({ animate = true } = {}) {
  const count = latestState?.recordCount || 0;
  const fileCount = Array.isArray(latestState?.files) ? latestState.files.length : 0;
  if (elements.completedLandingMeta) {
    elements.completedLandingMeta.textContent = latestState?.letterboxdQueued
      ? `共 ${count} 条电影 · ${fileCount || 1} 批待导入 Letterboxd`
      : `共 ${count} 条记录${fileCount ? ` · ${fileCount} 个文件` : ""}`;
  }

  const showLandingNow = () => {
    elements.setupPanel.classList.add("hidden");
    elements.exportPanel.classList.remove("hidden");
    elements.stepDots?.classList.add("hidden");
    document.querySelectorAll(".wizard-step").forEach(section => {
      section.classList.toggle("hidden", section.getAttribute("data-step") !== "done");
    });
  };

  if (!animate) {
    clearInterlude();
    showLandingNow();
    animateStageContent(elements.completedLanding);
    return;
  }

  playInterlude("上次的记录已经为你整理好了", elements.completedLanding, showLandingNow, false);
}

function goToStep(step, { animate = true, viewingResult = false } = {}) {
  currentStep = String(step || "1");
  const dotStep = currentStep === "time-strategy" ? 3 : Math.min(4, Math.max(1, Number(currentStep) || 1));

  const showStepNow = () => {
    elements.setupPanel.classList.add("hidden");
    elements.exportPanel.classList.remove("hidden");
    elements.stepDots?.classList.toggle("hidden", Boolean(viewingResult));

    let activeSection = null;
    document.querySelectorAll(".wizard-step").forEach(section => {
      const isCurrent = section.getAttribute("data-step") === currentStep;
      section.classList.toggle("hidden", !isCurrent);
      if (isCurrent) activeSection = section;
    });

    document.querySelectorAll(".step-dot").forEach(dot => {
      const num = Number(dot.getAttribute("data-dot"));
      dot.classList.toggle("active", num === dotStep);
      dot.classList.toggle("done", num < dotStep);
    });

    updateLetterboxdDoTip();

    if (currentStep === "3") {
      renderTimeStepUi();
    }

    if (currentStep === "4") {
      renderConfirmSummary();
      updateFormatMode();
      const hideConfig = viewingResult || ["running", "complete"].includes(latestState?.status);
      elements.step4ConfigArea?.classList.toggle("hidden", hideConfig);
      if (viewingResult) {
        elements.progressPanel?.classList.add("hidden");
      }
    }

    return activeSection;
  };

  if (!animate) {
    clearInterlude();
    const section = showStepNow();
    animateStageContent(section);
    return;
  }

  const targetSection = [...document.querySelectorAll(".wizard-step")]
    .find(section => section.getAttribute("data-step") === currentStep);
  playInterlude(getStepInterludeMessage(currentStep), targetSection, showStepNow, false);
}

async function initialize() {
  const { onboardingCompletedAt, exportState, exportDraft } = await chrome.storage.local.get([
    "onboardingCompletedAt", "exportState", "exportDraft"
  ]);
  returningUser = Boolean(onboardingCompletedAt);
  const today = localDateString();
  elements.yearInput.value = today.slice(0, 4);
  elements.rangeStartInput.value = `${today.slice(0, 4)}-01-01`;
  elements.rangeEndInput.value = today;
  updateDateFilterVisibility();
  updateCategoryUi();
  updateFormatMode();
  updateRangeEndState();

  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  let tab = tabs[0];
  let response = null;
  let runningTabFound = false;
  if (exportState?.status === "running") {
    const doubanTabs = await chrome.tabs.query({ url: DOUBAN_TAB_PATTERNS });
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
        // 忽略尚未加载扩展的页面。
      }
    }
    if (!runningTabFound) {
      exportState.status = "paused";
      exportState.detail = "已暂停，可继续";
      await chrome.storage.local.set({ exportState });
    }
  }
  activeTabId = tab?.id ?? null;

  if (!tab || !isSupportedDoubanUrl(tab.url)) {
    showDisconnected();
    return;
  }

  try {
    response ||= await chrome.tabs.sendMessage(tab.id, { type: "PING" });
    if (!response?.ready) throw new Error("连接失败");
    detectedUserId = response.userId || "";
    pageJobRunning = Boolean(response.running);
    showConnected(tab, detectedUserId);
    if (exportState?.userId === detectedUserId) {
      const options = exportState.options || (exportDraft?.userId === detectedUserId ? exportDraft : null);
      if (options) restoreExportOptions(options);
      renderState(exportState);
      if (exportState.status === "complete") {
        showCompletedLanding({ animate: true });
      } else if (["running", "paused", "error", "empty"].includes(exportState.status)) {
        goToStep("4", { animate: false });
      } else {
        goToStep("1", { animate: true });
      }
    } else if (pageJobRunning) {
      goToStep("4", { animate: false });
      setRunningUi(true);
    } else {
      goToStep("1", { animate: true });
    }
  } catch (error) {
    showDisconnected("请刷新豆瓣页面");
  }
}

function restoreExportOptions(options) {
  currentIntent = options.format === "letterboxd" ? "letterboxd" : "local";
  document.querySelectorAll('input[name="intent"]').forEach(input => {
    input.checked = input.value === currentIntent;
  });
  document.querySelectorAll("[data-matrix-category]").forEach(row => {
    const cat = row.getAttribute("data-matrix-category");
    row.classList.toggle("hidden", currentIntent === "letterboxd" && cat !== "movie");
  });

  const matrixInputs = getMatrixInputs();
  if (matrixInputs.length) {
    const restoredMap = options.categoryStatuses && typeof options.categoryStatuses === "object"
      ? options.categoryStatuses
      : Object.fromEntries((Array.isArray(options.categories) && options.categories.length ? options.categories : ["movie"])
          .map(cat => [cat, Array.isArray(options.statuses) ? options.statuses : []]));
    matrixInputs.forEach(input => {
      const cat = input.getAttribute("data-cat");
      const status = input.getAttribute("data-status");
      input.checked = Array.isArray(restoredMap[cat]) && restoredMap[cat].includes(status);
    });
  } else {
    const categoryInputs = [...document.querySelectorAll('input[name="category"]')];
    if (categoryInputs.length && Array.isArray(options.categories) && options.categories.length) {
      categoryInputs.forEach(input => { input.checked = options.categories.includes(input.value); });
    }
    if (Array.isArray(options.statuses) && options.statuses.some(status => STATUS_NAMES[status])) {
      document.querySelectorAll('input[name="status"]').forEach(input => {
        input.checked = options.statuses.includes(input.value);
      });
    }
  }

  document.querySelectorAll('input[name="format"]').forEach(input => {
    input.checked = input.value === (options.format || "csv");
  });

  if (options.hasExplicitRules && Array.isArray(options.rules) && options.rules.length) {
    timeStrategy = "separate";
    perItemDateFilters = {};
    for (const rule of options.rules) {
      if (rule.category && rule.status) {
        perItemDateFilters[`${rule.category}:${rule.status}`] = rule.dateFilter || null;
      }
    }
  } else {
    timeStrategy = "same";
    sharedDateFilter = options.dateFilter || null;
    perItemDateFilters = {};
    applyDateFilterToInputs(sharedDateFilter);
  }

  if ([2200, 3200, 4500].includes(options.baseDelay)) elements.speedSelect.value = String(options.baseDelay);
  timeItemQueue = buildSelectedItems();
  updateLetterboxdDoTip();
  updateCategoryUi();
  updateFormatMode();
  renderConfirmSummary();
}

function showDisconnected(hint = "未连接") {
  elements.connectionCard.classList.add("problem");
  elements.connectionCard.classList.remove("connected");
  elements.connectionTitle.textContent = hint;
  elements.connectionHint.textContent = hint;
  const interludeMsg = hint === "请刷新豆瓣页面"
    ? "豆瓣页面还没准备好，刷新一下试试"
    : "你似乎还没有连接豆瓣";
  if (elements.setupSubPrompt) {
    elements.setupSubPrompt.textContent = hint === "请刷新豆瓣页面"
      ? "刷新当前豆瓣页面后重新打开"
      : "打开任意豆瓣页面并登录后刷新";
  }
  playInterlude(interludeMsg, elements.setupPanel, () => {
    elements.setupPanel.classList.remove("hidden");
    elements.exportPanel.classList.add("hidden");
  });
}

function showConnected(tab, userId) {
  elements.connectionCard.classList.add("connected");
  elements.connectionCard.classList.remove("problem");
  elements.connectionTitle.textContent = userId === "__mine__"
    ? "已连接"
    : userId ? userId : "已连接";
  elements.connectionHint.textContent = tab.title || "";
  elements.setupPanel.classList.add("hidden");
  elements.exportPanel.classList.remove("hidden");
  elements.manualIdRow.classList.toggle("hidden", Boolean(userId));
  if (userId && userId !== "__mine__") elements.userIdInput.value = userId;
}

async function startExport() {
  hideError();
  const categoryStatuses = readCategoryStatuses();
  const categories = Object.keys(categoryStatuses);
  const statuses = [...new Set(Object.values(categoryStatuses).flat())];
  const format = document.querySelector('input[name="format"]:checked')?.value || "csv";
  const userId = normalizeUserId(detectedUserId || elements.userIdInput.value);

  if (!categories.length || !statuses.length) {
    showError("请至少选择一项内容和状态");
    return;
  }
  if (format === "letterboxd" && !isLetterboxdAllowed(categories)) {
    showError("Letterboxd 仅支持电影");
    return;
  }
  if (!userId) {
    elements.manualIdRow.classList.remove("hidden");
    showError("请填写豆瓣账号 ID");
    return;
  }
  if (!activeTabId) {
    showError("请刷新豆瓣页面");
    return;
  }

  const items = buildSelectedItems();
  const itemFilters = items.map(item => ({
    item,
    filter: item.key in perItemDateFilters ? perItemDateFilters[item.key] : sharedDateFilter
  }));
  const uniqueFilterKeys = new Set(itemFilters.map(entry => JSON.stringify(entry.filter || null)));

  let dateFilter = sharedDateFilter;
  let rules = null;
  if (uniqueFilterKeys.size > 1) {
    rules = itemFilters.map(entry => ({
      category: entry.item.category,
      status: entry.item.status,
      dateFilter: entry.filter
    }));
    dateFilter = null;
  } else {
    dateFilter = itemFilters[0]?.filter ?? sharedDateFilter;
  }

  const resume = ["paused", "error"].includes(latestState?.status) && latestState?.userId === userId;
  setRunningUi(true);

  try {
    const response = await chrome.tabs.sendMessage(activeTabId, {
      type: "START_EXPORT",
      options: {
        categories,
        statuses,
        categoryStatuses,
        ...(rules ? { rules } : {}),
        format,
        delivery: format === "letterboxd" ? "auto_import" : "download",
        userId,
        tabId: activeTabId,
        baseDelay: Number(elements.speedSelect.value),
        dateFilter,
        resume
      }
    });
    if (!response?.ok) throw new Error(response?.error || "无法启动");
  } catch (error) {
    setRunningUi(false);
    showError(error.message || "请刷新豆瓣页面后重试");
  }
}

async function cancelExport() {
  if (!activeTabId) return;
  elements.cancelButton.disabled = true;
  elements.cancelButton.textContent = "暂停中…";
  try {
    await chrome.tabs.sendMessage(activeTabId, { type: "CANCEL_EXPORT" });
  } catch (error) {
    showError(error?.message || "暂停失败");
  } finally {
    elements.cancelButton.disabled = false;
    elements.cancelButton.textContent = "暂停";
  }
}

async function resetExtensionData() {
  const confirmed = window.confirm("清除本地进度与缓存？已下载的文件不会被删除。");
  if (!confirmed) return;

  elements.resetDataButton.disabled = true;
  elements.resetDataButton.textContent = "清除中…";
  resettingData = true;
  setRunningUi(latestState?.status === "running");
  try {
    const tabs = await chrome.tabs.query({ url: DOUBAN_TAB_PATTERNS });
    const responses = await Promise.all(tabs.map(tab => chrome.tabs.sendMessage(tab.id, {
      type: "RESET_EXPORT_DATA"
    }).catch(() => null)));
    if (responses.some(response => response?.ok === false)) throw new Error("任务未清除");
    // 只清除导出进度、状态与 Letterboxd 导入队列，保留“已完成引导”等设置。
    await chrome.storage.local.remove(["exportDraft", "exportState", "letterboxdQueue"]);
    window.location.reload();
  } catch (error) {
    resettingData = false;
    setRunningUi(latestState?.status === "running");
    elements.resetDataButton.disabled = false;
    elements.resetDataButton.textContent = "重置";
    showError("清除失败，请关闭豆瓣页面后重试");
  }
}

async function checkCompatibility() {
  hideError();
  const categoryStatuses = readCategoryStatuses();
  const categories = Object.keys(categoryStatuses);
  const statuses = [...new Set(Object.values(categoryStatuses).flat())];
  const userId = normalizeUserId(detectedUserId || elements.userIdInput.value);
  if (!categories.length || !statuses.length || !userId || !activeTabId) {
    showError("请先连接并选择内容");
    return;
  }

  compatibilityRunning = true;
  setRunningUi(false);
  elements.checkButton.textContent = "检查中…";
  elements.progressPanel.classList.remove("hidden");
  elements.progressLabel.textContent = "兼容性检查";
  elements.progressCount.textContent = "只读";
  elements.progressBar.style.width = "18%";
  elements.progressDetail.textContent = "";

  try {
    const response = await chrome.tabs.sendMessage(activeTabId, {
      type: "CHECK_STRUCTURE",
      options: { categories, statuses, categoryStatuses, userId }
    });
    if (!response?.ok || !Array.isArray(response.results)) throw new Error(response?.error || "检查失败");
    const totalFound = response.results.reduce((sum, result) => sum + result.records, 0);
    const emptyCount = response.results.filter(result => result.empty).length;
    const summary = response.results.map(result => {
      const statusName = result.statusName || STATUS_NAMES[result.status] || result.status;
      const prefix = result.categoryName ? `${result.categoryName}·` : "";
      return `${prefix}${statusName} ${result.records}`;
    }).join(" / ");
    elements.progressLabel.textContent = emptyCount === response.results.length
      ? "所选列表为空（已识别）"
      : "结构正常";
    elements.progressCount.textContent = `${totalFound} 条样本`;
    elements.progressBar.style.width = "100%";
    elements.progressDetail.textContent = summary;
  } catch (error) {
    elements.progressLabel.textContent = "检查失败";
    elements.progressCount.textContent = "";
    elements.progressBar.style.width = "0%";
    elements.progressDetail.textContent = error.message || "无法识别页面结构";
  } finally {
    compatibilityRunning = false;
    setRunningUi(latestState?.status === "running");
    elements.checkButton.textContent = "兼容性检查";
  }
}

function describeRunningLabel(state) {
  const categoryMeta = CATEGORY_META[state.currentCategory];
  if (categoryMeta && state.currentStatus) {
    const statusLabel = categoryMeta.statusNames[state.currentStatus] || STATUS_NAMES[state.currentStatus] || "";
    return `${categoryMeta.name} · ${statusLabel}`;
  }
  return STATUS_NAMES[state.currentStatus] || "读取中";
}

function renderState(state) {
  if (!state || typeof state !== "object") return;
  const previousStatus = latestState?.status;
  latestState = state;
  if (state.status !== "error") hideError();
  elements.successMoment.classList.toggle("hidden", state.status !== "complete");
  renderDownloadSummary(state.status === "complete" ? state.files : []);
  const isRunning = state.status === "running";
  setRunningUi(isRunning);

  elements.step4ConfigArea?.classList.toggle("hidden", ["running", "complete"].includes(state.status));

  if (["running", "paused", "error", "complete", "empty"].includes(state.status)) {
    elements.progressPanel.classList.toggle("hidden", state.status === "complete");
    const progressLabel = state.status === "complete"
      ? "完成"
      : state.status === "empty"
        ? "无匹配记录"
        : state.status === "paused"
          ? "已暂停"
          : state.status === "error"
            ? "中断"
            : describeRunningLabel(state);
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
    elements.startButtonText.textContent = "重试";
    showError(state.error || "导出中断");
  } else if (state.status === "complete") {
    elements.startButtonText.textContent = "重新导出";
    const targets = Array.isArray(state.letterboxdTargets) ? state.letterboxdTargets : [];
    const isQueued = Boolean(state.letterboxdQueued);
    const fileCount = Array.isArray(state.files) ? state.files.length : 0;
    elements.letterboxdImportActions.classList.toggle("hidden", targets.length === 0);
    elements.startLetterboxdAutoImportButton?.classList.toggle("hidden", !isQueued || targets.length === 0);
    elements.downloadLetterboxdBackupButton?.classList.toggle("hidden", !isQueued || targets.length === 0);
    if (elements.startLetterboxdAutoImportButton && isQueued) {
      elements.startLetterboxdAutoImportButton.textContent = `导入 Letterboxd（${fileCount || targets.length} 批）↗`;
    }
    elements.openLetterboxdAccountButton.classList.toggle("hidden", isQueued || !targets.includes("account"));
    elements.openLetterboxdWatchlistButton.classList.toggle("hidden", isQueued || !targets.includes("watchlist"));
    elements.openLetterboxdListButton.classList.toggle("hidden", isQueued || !targets.includes("list"));
    elements.successMomentTitle.textContent = `都为你整理好了 · ${state.recordCount || 0} 条`;
    elements.successMomentDetail.textContent = targets.length
      ? (isQueued ? "已就绪，点击导入或下载备份" : "已生成 Letterboxd 文件")
      : "已保存至下载目录";
    if (!resettingData && !returningUser) {
      returningUser = true;
      chrome.storage.local.set({ onboardingCompletedAt: new Date().toISOString() }).catch(() => {});
    }
    if (
      isQueued
      && previousStatus === "running"
      && elements.autoOpenLetterboxdCheckbox?.checked
      && state.updatedAt
      && autoOpenedForTimestamp !== state.updatedAt
    ) {
      autoOpenedForTimestamp = state.updatedAt;
      startLetterboxdAutoImport().catch(() => {});
    }
  } else if (state.status === "empty") {
    elements.startButtonText.textContent = "重试";
  } else {
    updateIdleStartButtonText();
  }
}

function updateCategoryUi() {
  const categories = readSelectedCategories();
  if (elements.statusCollectTitle && elements.statusWishTitle && elements.statusDoTitle) {
    if (categories.length === 1 && CATEGORY_META[categories[0]]) {
      const names = CATEGORY_META[categories[0]].statusNames;
      elements.statusCollectTitle.textContent = names.collect;
      elements.statusWishTitle.textContent = names.wish;
      elements.statusDoTitle.textContent = names.do;
    }
  }
  updateFormatMode();
}

function updateIdleStartButtonText() {
  const format = document.querySelector('input[name="format"]:checked')?.value || "csv";
  const categories = readSelectedCategories();
  if (format === "letterboxd" && isLetterboxdAllowed(categories)) {
    elements.startButtonText.textContent = "确认并导入 Letterboxd";
    return;
  }
  elements.startButtonText.textContent = "确认并开始导出";
}

function updateDateFilterVisibility() {
  const mode = document.querySelector('input[name="dateMode"]:checked')?.value || "all";
  elements.monthSelector.classList.toggle("hidden", mode !== "month");
  elements.rangeSelector.classList.toggle("hidden", mode !== "range");
}

function updateFormatMode() {
  const categories = readSelectedCategories();
  const allowed = isLetterboxdAllowed(categories);
  const formatInputs = [...document.querySelectorAll('input[name="format"]')];
  const letterboxdInput = formatInputs.find(input => input.value === "letterboxd");
  const csvInput = formatInputs.find(input => input.value === "csv");
  const busy = latestState?.status === "running" || compatibilityRunning || resettingData;

  if (letterboxdInput) {
    letterboxdInput.disabled = busy || !allowed;
    if (!allowed && letterboxdInput.checked && csvInput) {
      letterboxdInput.checked = false;
      csvInput.checked = true;
    }
  }

  const hasNonMovie = categories.some(category => category !== "movie");
  if (elements.formatConstraintHint) {
    elements.formatConstraintHint.classList.toggle("hidden", !hasNonMovie);
  }

  const isLetterboxd = document.querySelector('input[name="format"]:checked')?.value === "letterboxd";
  elements.localFormatSection?.classList.toggle("hidden", isLetterboxd && allowed);
  elements.letterboxdHelp.classList.toggle("hidden", !isLetterboxd || !allowed);

  if (!latestState || !["running", "paused", "error", "complete", "empty"].includes(latestState.status)) {
    updateIdleStartButtonText();
  }
}

function readDateFilter() {
  const mode = document.querySelector('input[name="dateMode"]:checked')?.value || "all";
  if (mode === "all") return null;

  if (mode === "range") {
    const start = elements.rangeStartInput.value;
    const toToday = elements.toTodayCheckbox.checked;
    const end = toToday ? localDateString() : elements.rangeEndInput.value;
    if (!start) throw new Error("请选择起始日期");
    if (!end) throw new Error("请选择结束日期");
    if (start > end) throw new Error("起始日期不能晚于结束日期");
    return { mode: "range", start, end, toToday };
  }

  const year = Number(elements.yearInput.value);
  const month = Number(elements.monthSelect.value);
  if (!Number.isInteger(year) || year < 1900 || year > 2100) {
    throw new Error("请输入有效年份");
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

  const profileMatch = raw.match(/^(?:https?:\/\/)?(?:www\.|movie\.|book\.|music\.)?douban\.com\/people\/([^/?#]+)/i)
    || raw.match(/^\/?people\/([^/?#]+)/i);
  if (profileMatch) {
    try {
      return decodeURIComponent(profileMatch[1]);
    } catch {
      return profileMatch[1];
    }
  }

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
  if (elements.step4BackBtn) elements.step4BackBtn.disabled = busy;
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
    const records = Number.isFinite(file.records) ? `${file.records} 条` : "";
    const size = formatBytes(file.bytes);
    meta.textContent = [records, size].filter(Boolean).join(" · ");
    item.append(name, meta);
    elements.downloadSummary.append(item);
  }
  elements.downloadSummary.classList.remove("hidden");
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function startLetterboxdAutoImport() {
  hideError();
  try {
    const { letterboxdQueue } = await chrome.storage.local.get("letterboxdQueue");
    if (!letterboxdQueue || !Array.isArray(letterboxdQueue.batches) || !letterboxdQueue.batches.length) {
      showError("无待导入队列");
      return;
    }
    let nextIndex = letterboxdQueue.batches.findIndex(batch => batch.status !== "done");
    if (nextIndex < 0) {
      nextIndex = 0;
      letterboxdQueue.batches.forEach(batch => { batch.status = "pending"; });
    } else {
      letterboxdQueue.batches[nextIndex].status = "pending";
    }
    letterboxdQueue.active = true;
    letterboxdQueue.currentIndex = nextIndex;
    await chrome.storage.local.set({ letterboxdQueue });
    await chrome.tabs.create({ url: letterboxdQueue.batches[nextIndex].url });
  } catch (error) {
    showError(error?.message || "打开 Letterboxd 失败，请重试");
  }
}

async function downloadLetterboxdBackup() {
  hideError();
  try {
    const { letterboxdQueue } = await chrome.storage.local.get("letterboxdQueue");
    if (!letterboxdQueue || !Array.isArray(letterboxdQueue.batches) || !letterboxdQueue.batches.length) {
      showError("无可备份数据");
      return;
    }
    for (let index = 0; index < letterboxdQueue.batches.length; index += 1) {
      const batch = letterboxdQueue.batches[index];
      const blob = new Blob([batch.content], { type: "text/csv;charset=utf-8" });
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = batch.fileName;
      anchor.style.display = "none";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
      if (index < letterboxdQueue.batches.length - 1) {
        await new Promise(resolve => setTimeout(resolve, 180));
      }
    }
  } catch (error) {
    showError(error?.message || "下载 CSV 备份失败，请重试");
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
