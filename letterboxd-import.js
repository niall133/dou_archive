(function initDouArchiveLetterboxdImporter() {
  const QUEUE_KEY = "letterboxdQueue";
  const HOST_ID = "dou-archive-letterboxd-helper";
  let uiRefs = null;
  let uploading = false;

  if (typeof chrome !== "undefined" && chrome?.storage?.local && !globalThis.__douArchiveLetterboxdLoaded) {
    globalThis.__douArchiveLetterboxdLoaded = true;
    bootstrap().catch(error => {
      console.error("dou_archive: Letterboxd 导入助手初始化失败", error);
    });
    chrome.storage.onChanged?.addListener((changes, areaName) => {
      if (areaName === "local" && changes[QUEUE_KEY]) {
        bootstrap().catch(() => {});
      }
    });
  }

  function isTargetPathMatch(target, pathname = location.pathname) {
    const path = String(pathname || "");
    if (target === "account") return /^\/import(?:\/|$)/i.test(path);
    if (target === "watchlist") return /\/watchlist(?:\/|$)/i.test(path);
    if (target === "list") return /\/list\/(?:new|[^/]+\/edit)(?:\/|$)/i.test(path) || /^\/list\//i.test(path);
    return false;
  }

  function isCloudflareChallenge(doc = document) {
    const title = String(doc?.title || "");
    return /just a moment|attention required|verify you are human/i.test(title)
      || Boolean(doc?.querySelector?.("#challenge-running, .cf-turnstile, iframe[src*='challenges.cloudflare.com']"));
  }

  function isSignInRequired(doc = document, pathname = location.pathname) {
    if (/^\/sign-in(?:\/|$)/i.test(String(pathname || ""))) return true;
    const hasLoginForm = Boolean(doc?.querySelector?.('form[action*="/user/login"], #signin-form, input[name="password"]'));
    const hasSignedInBody = Boolean(doc?.body?.classList?.contains?.("logged-in"))
      || Boolean(doc?.querySelector?.(".nav-account, .main-nav .navitem.nav-account"));
    return hasLoginForm && !hasSignedInBody;
  }

  function findCsvFileInput(doc = document) {
    const selectors = [
      '#cboxLoadedContent input[type="file"]',
      '.modal input[type="file"]',
      'input[type="file"][accept*="csv"]',
      'input[type="file"][name*="file"]',
      'input[type="file"]'
    ];
    for (const selector of selectors) {
      const found = doc?.querySelector?.(selector);
      if (found) return found;
    }
    return null;
  }

  function findImportTriggerButton(target, doc = document) {
    if (target === "list") {
      const byExactClass = doc?.querySelector?.("button.js-import-trigger, .js-import-trigger");
      if (byExactClass) return byExactClass;
      const byTooltip = doc?.querySelector?.('[aria-label*="Import titles using our CSV"], [data-original-title*="Import titles using our CSV"], [title*="Import titles using our CSV"], [data-title*="Import titles using our CSV"]');
      if (byTooltip) return byTooltip;
    }

    const selector = target === "list"
      ? 'a, button, label, span, div, [role="button"], input[type="button"], input[type="submit"]'
      : 'a, button, label, [role="button"], input[type="button"], input[type="submit"]';
    const candidates = [...(doc?.querySelectorAll?.(selector) || [])];
    const readLabel = node => String(node?.textContent || node?.value || node?.getAttribute?.("aria-label") || "").trim();
    const matcher = target === "watchlist"
      ? /import films to watchlist|import.*watchlist/i
      : target === "list"
        ? /^(?:import|import films|import list|import a file)$/i
        : /select a file/i;

    const exact = candidates.find(node => matcher.test(readLabel(node)) && (!node.children || node.children.length <= 2));
    if (exact) return exact;

    if (target === "list") {
      return candidates.find(node => {
        const attr = `${node?.id || ""} ${node?.className || ""} ${node?.getAttribute?.("data-action") || ""}`;
        return /import/i.test(attr) && readLabel(node).length <= 24;
      }) || null;
    }
    return null;
  }

  function fillListTitleIfNeeded(batch, doc = document) {
    if (batch?.target !== "list" || !batch.listTitle) return;
    const titleInput = doc?.querySelector?.('input[name="name"], #frm-list-name, input[id*="list-name"]');
    if (titleInput && !String(titleInput.value || "").trim()) {
      titleInput.value = batch.listTitle;
      titleInput.dispatchEvent(new Event("input", { bubbles: true }));
      titleInput.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }

  function attachCsvToInput(fileInput, batch) {
    const file = new File([batch.content], batch.fileName, { type: "text/csv;charset=utf-8" });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    fileInput.files = transfer.files;
    fileInput.dispatchEvent(new Event("input", { bubbles: true }));
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    return file;
  }

  async function waitForFileInput(target, doc = document, timeoutMs = 6000) {
    if (target === "list" || target === "watchlist") {
      await new Promise(resolve => setTimeout(resolve, 500));
    }

    let input = findCsvFileInput(doc);
    if (input) return input;

    const trigger = findImportTriggerButton(target, doc);
    if (trigger && typeof trigger.click === "function") {
      trigger.click();
    }

    return new Promise(resolve => {
      let settled = false;
      let observer = null;
      let pollId = null;
      let timeoutId = null;
      let retriedTrigger = false;

      const finish = found => {
        if (settled) return;
        settled = true;
        observer?.disconnect();
        if (pollId) clearInterval(pollId);
        if (timeoutId) clearTimeout(timeoutId);
        resolve(found);
      };

      const check = () => {
        const candidate = findCsvFileInput(doc);
        if (candidate) {
          finish(candidate);
          return;
        }
        if (!retriedTrigger && target === "list") {
          const modalTrigger = findImportTriggerButton("account", doc);
          if (modalTrigger && typeof modalTrigger.click === "function") {
            retriedTrigger = true;
            modalTrigger.click();
          }
        }
      };

      if (typeof MutationObserver === "function" && doc?.documentElement) {
        observer = new MutationObserver(check);
        observer.observe(doc.documentElement, { childList: true, subtree: true });
      }
      pollId = setInterval(check, 220);
      timeoutId = setTimeout(() => finish(findCsvFileInput(doc)), timeoutMs);
      check();
    });
  }

  async function loadQueue() {
    try {
      const stored = await chrome.storage.local.get(QUEUE_KEY);
      return stored?.[QUEUE_KEY] || null;
    } catch {
      return null;
    }
  }

  async function saveQueue(queue) {
    try {
      await chrome.storage.local.set({ [QUEUE_KEY]: queue });
    } catch {
      // 忽略扩展上下文重载时的存储写入异常。
    }
  }

  async function bootstrap() {
    const queue = await loadQueue();
    if (!queue || !queue.active || !Array.isArray(queue.batches) || !queue.batches.length) {
      removeHelperBar();
      return;
    }

    const index = Math.min(Math.max(0, Number(queue.currentIndex) || 0), queue.batches.length - 1);
    const batch = queue.batches[index];
    ensureHelperBar();
    renderHelper(queue, index);

    if (isCloudflareChallenge()) {
      setHelperStatus("请先完成页面安全验证，完成后点击「重试上传」。", "warn");
      return;
    }
    if (isSignInRequired()) {
      setHelperStatus("请先登录 Letterboxd 账号，登录后点击「前往导入页」或刷新页面。", "warn");
      return;
    }
    if (!isTargetPathMatch(batch.target)) {
      setHelperStatus(`当前页面不是「${batch.targetLabel}」导入页，点击下方按钮即可跳转。`, "info");
      return;
    }
    if (batch.status === "uploaded") {
      setHelperStatus(`已自动填充「${batch.fileName}」（${batch.recordCount} 条）。`, "ok");
      return;
    }

    await runAutoUpload(queue, index);
  }

  async function triggerMainWorldListImport(batch, doc = document, timeoutMs = 3500) {
    if (batch?.target !== "list" || typeof window?.postMessage !== "function") return { ok: false, reason: "unsupported" };
    await new Promise(resolve => setTimeout(resolve, 450));
    const trigger = findImportTriggerButton("list", doc);
    if (!trigger) return { ok: false, reason: "no_button" };

    return new Promise(resolve => {
      let settled = false;
      let bridgeReady = false;
      const finish = result => {
        if (settled) return;
        settled = true;
        window.removeEventListener("message", onMessage);
        clearTimeout(readyTimer);
        clearTimeout(timer);
        if (!result.ok) window.postMessage({ type: "DOU_ARCHIVE_CLEAR_LIST_CSV" }, "*");
        resolve(result);
      };
      const clickTrigger = () => {
        if (typeof trigger.click === "function") trigger.click();
        else trigger.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      };
      const onMessage = event => {
        if (event.source !== window || !event.data || typeof event.data !== "object") return;
        if (event.data.type === "DOU_ARCHIVE_LIST_CSV_READY" && !bridgeReady) {
          bridgeReady = true;
          clearTimeout(readyTimer);
          clickTrigger();
          return;
        }
        if (event.data.type === "DOU_ARCHIVE_LIST_CSV_INJECTED") {
          finish({ ok: Boolean(event.data.ok), reason: event.data.ok ? "ok" : (event.data.error || "bridge_error") });
        }
      };
      const readyTimer = setTimeout(() => {
        if (!bridgeReady) finish({ ok: false, reason: "bridge_not_ready" });
      }, 800);
      const timer = setTimeout(() => finish({ ok: false, reason: `clicked_${trigger.tagName}_no_file_hook` }), timeoutMs);
      window.addEventListener("message", onMessage);
      window.postMessage({
        type: "DOU_ARCHIVE_PREPARE_LIST_CSV",
        fileName: batch.fileName,
        content: batch.content
      }, "*");
    });
  }

  async function runAutoUpload(queue, index) {
    if (uploading) return;
    uploading = true;
    const batch = queue.batches[index];
    setHelperStatus(`正在自动填充「${batch.fileName}」（${batch.recordCount} 条）…`, "info");

    try {
      fillListTitleIfNeeded(batch);
      let injected = false;
      let listDiag = "";
      if (batch.target === "list") {
        const res = await triggerMainWorldListImport(batch);
        injected = res.ok;
        listDiag = res.reason || "";
      }
      if (!injected) {
        if (listDiag === "bridge_not_ready") {
          setHelperStatus("扩展刚更新，请先按 F5 刷新当前 Letterboxd 页面即可自动上传。", "warn");
          return;
        }
        const fileInput = await waitForFileInput(batch.target);
        if (!fileInput) {
          const hint = listDiag ? `（诊断：${listDiag}）` : "";
          setHelperStatus(`未自动找到上传控件${hint}。可点「下载本批 CSV」后手动点击页面 Import 选择。`, "warn");
          return;
        }
        attachCsvToInput(fileInput, batch);
      }

      batch.status = "uploaded";
      queue.currentIndex = index;
      await saveQueue(queue);
      renderHelper(queue, index);
      setHelperStatus(`已自动填充「${batch.fileName}」（${batch.recordCount} 条）！`, "ok");
    } catch (error) {
      setHelperStatus(`自动填充失败：${error?.message || "页面暂不可用"}。可点击「重试上传」或「下载本批 CSV」。`, "warn");
    } finally {
      uploading = false;
    }
  }

  function downloadBatchCsv(batch) {
    const blob = new Blob([batch.content], { type: "text/csv;charset=utf-8" });
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = batch.fileName;
    anchor.style.display = "none";
    document.documentElement.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
  }

  function ensureHelperBar() {
    if (uiRefs && document.getElementById(HOST_ID)) return uiRefs;
    const host = document.createElement("div");
    host.id = HOST_ID;
    host.style.cssText = "position:fixed;top:14px;right:14px;z-index:2147483647;max-width:390px;width:calc(100vw - 28px);";
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        .card {
          font-family: -apple-system, BlinkMacSystemFont, "Microsoft YaHei", sans-serif;
          background: #f8f5ec;
          color: #1f2e28;
          border: 1px solid rgba(8, 123, 80, 0.35);
          border-radius: 14px;
          box-shadow: 0 12px 32px rgba(20, 36, 28, 0.22);
          padding: 12px 14px;
          font-size: 12px;
          line-height: 1.5;
        }
        .head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; }
        .brand { display: flex; align-items: center; gap: 6px; font-weight: 700; color: #087b50; font-size: 13px; }
        .badge { background: #dbeadf; color: #065a3a; padding: 2px 7px; border-radius: 999px; font-size: 11px; font-weight: 700; }
        .close { border: 0; background: transparent; color: #5b6d65; cursor: pointer; font-size: 16px; line-height: 1; padding: 2px 5px; border-radius: 6px; }
        .close:hover { background: rgba(31, 46, 40, 0.08); }
        .meta { color: #51645c; font-size: 11px; margin-bottom: 6px; }
        .status { padding: 8px 10px; border-radius: 9px; margin-bottom: 8px; font-size: 11px; }
        .status.info { background: #eef4f1; color: #243b32; }
        .status.ok { background: #dff2e7; color: #065a3a; }
        .status.warn { background: #fdf0db; color: #7c4d08; }
        .save-callout {
          background: #fff3d6;
          border: 1.5px solid #d98a16;
          border-left: 4px solid #d98a16;
          border-radius: 9px;
          padding: 9px 10px;
          margin-bottom: 10px;
          color: #6b3d00;
          font-size: 11.5px;
          line-height: 1.5;
        }
        .save-callout-title {
          display: block;
          font-size: 12px;
          font-weight: 700;
          color: #5c3200;
          margin-bottom: 3px;
        }
        .save-callout-sub {
          display: block;
          margin-top: 3px;
          font-size: 10.5px;
          color: #8a560f;
        }
        .actions { display: flex; flex-wrap: wrap; gap: 6px; }
        button.btn {
          border: 1px solid rgba(31, 46, 40, 0.16);
          border-radius: 8px;
          background: #ffffff;
          color: #1f2e28;
          padding: 6px 10px;
          font-size: 11px;
          font-weight: 600;
          cursor: pointer;
        }
        button.btn:hover { border-color: #087b50; color: #087b50; }
        button.btn.accent-outline {
          border-color: #d98a16;
          background: #fffaf0;
          color: #7c4600;
        }
        button.btn.accent-outline:hover { background: #ffefc7; border-color: #b86f09; color: #5c3200; }
        button.btn.primary { background: #087b50; border-color: #087b50; color: #ffffff; }
        button.btn.primary:hover { background: #066340; color: #ffffff; }
        .hidden { display: none !important; }
      </style>
      <div class="card" role="region" aria-label="纳豆 Letterboxd 自动导入助手">
        <div class="head">
          <div class="brand"><span>纳豆导入助手</span><span class="badge" id="stepBadge"></span></div>
          <button class="close" id="closeBtn" type="button" title="退出助手">×</button>
        </div>
        <div class="meta" id="batchMeta"></div>
        <div class="status info" id="statusBox"></div>
        <div class="save-callout hidden" id="saveCallout" role="alert">
          <strong class="save-callout-title">⚠ 别忘了最后一步：请手动点击页面确认保存！</strong>
          <span id="saveCalloutText"></span>
          <span class="save-callout-sub">助手不会代替你提交最终导入，请确认页面已保存后再点下方按钮。</span>
        </div>
        <div class="actions">
          <button class="btn accent-outline hidden" id="scrollBottomBtn" type="button">滑到页面底部去保存 ↓</button>
          <button class="btn" id="retryBtn" type="button">重试上传</button>
          <button class="btn hidden" id="goTargetBtn" type="button">前往导入页</button>
          <button class="btn primary" id="nextBtn" type="button">继续下一批 →</button>
          <button class="btn" id="downloadBtn" type="button">下载本批 CSV</button>
        </div>
      </div>
    `;
    document.documentElement.appendChild(host);
    uiRefs = {
      host,
      stepBadge: shadow.querySelector("#stepBadge"),
      batchMeta: shadow.querySelector("#batchMeta"),
      statusBox: shadow.querySelector("#statusBox"),
      saveCallout: shadow.querySelector("#saveCallout"),
      saveCalloutText: shadow.querySelector("#saveCalloutText"),
      scrollBottomBtn: shadow.querySelector("#scrollBottomBtn"),
      retryBtn: shadow.querySelector("#retryBtn"),
      goTargetBtn: shadow.querySelector("#goTargetBtn"),
      nextBtn: shadow.querySelector("#nextBtn"),
      downloadBtn: shadow.querySelector("#downloadBtn"),
      closeBtn: shadow.querySelector("#closeBtn")
    };

    uiRefs.scrollBottomBtn.addEventListener("click", async () => {
      try {
        const queue = await loadQueue();
        const idx = Math.min(Math.max(0, Number(queue?.currentIndex) || 0), Math.max(0, (queue?.batches?.length || 1) - 1));
        const target = queue?.batches?.[idx]?.target;
        const saveBtn = target === "list"
          ? document.querySelector('button.js-save-list, .list-actions button[type="submit"], button.button-action, input[type="submit"][value*="Save"]')
          : document.querySelector('input[type="submit"].button-action, button[type="submit"].button-action, .import-submit, #import-form input[type="submit"], #import-form button[type="submit"]');
        if (saveBtn && typeof saveBtn.scrollIntoView === "function") {
          saveBtn.scrollIntoView({ behavior: "smooth", block: "center" });
        } else {
          window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" });
        }
      } catch {
        window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" });
      }
    });

    uiRefs.retryBtn.addEventListener("click", async () => {
      if (uploading) return;
      const queue = await loadQueue();
      if (!queue?.batches?.length) return;
      const idx = Math.min(Math.max(0, Number(queue.currentIndex) || 0), queue.batches.length - 1);
      if (!isTargetPathMatch(queue.batches[idx].target)) {
        location.href = queue.batches[idx].url;
        return;
      }
      queue.batches[idx].status = "pending";
      await saveQueue(queue);
      await runAutoUpload(queue, idx);
    });

    uiRefs.goTargetBtn.addEventListener("click", async () => {
      const queue = await loadQueue();
      if (!queue?.batches?.length) return;
      const idx = Math.min(Math.max(0, Number(queue.currentIndex) || 0), queue.batches.length - 1);
      location.href = queue.batches[idx].url;
    });

    uiRefs.nextBtn.addEventListener("click", async () => {
      if (uploading) return;
      const queue = await loadQueue();
      if (!queue?.batches?.length) return;
      const idx = Math.min(Math.max(0, Number(queue.currentIndex) || 0), queue.batches.length - 1);
      queue.batches[idx].status = "done";
      if (idx + 1 < queue.batches.length) {
        queue.currentIndex = idx + 1;
        await saveQueue(queue);
        location.href = queue.batches[idx + 1].url;
      } else {
        queue.active = false;
        await saveQueue(queue);
        removeHelperBar();
      }
    });

    uiRefs.downloadBtn.addEventListener("click", async () => {
      const queue = await loadQueue();
      if (!queue?.batches?.length) return;
      const idx = Math.min(Math.max(0, Number(queue.currentIndex) || 0), queue.batches.length - 1);
      downloadBatchCsv(queue.batches[idx]);
    });

    uiRefs.closeBtn.addEventListener("click", async () => {
      const queue = await loadQueue();
      if (queue) {
        queue.active = false;
        await saveQueue(queue);
      }
      removeHelperBar();
    });

    return uiRefs;
  }

  function renderHelper(queue, index) {
    if (!uiRefs) return;
    const batch = queue.batches[index];
    const total = queue.batches.length;
    const onTargetPage = isTargetPathMatch(batch.target);
    const showSaveCallout = onTargetPage && batch.status === "uploaded";
    uiRefs.stepBadge.textContent = `第 ${index + 1} / ${total} 批`;
    uiRefs.batchMeta.textContent = `${batch.targetLabel} · ${batch.recordCount} 条记录`;
    uiRefs.goTargetBtn.classList.toggle("hidden", onTargetPage);
    uiRefs.retryBtn.classList.toggle("hidden", !onTargetPage);
    uiRefs.saveCallout.classList.toggle("hidden", !showSaveCallout);
    uiRefs.scrollBottomBtn.classList.toggle("hidden", !showSaveCallout);
    if (showSaveCallout) {
      if (batch.target === "list") {
        uiRefs.saveCalloutText.textContent = "核对片单无误后，请手动点击页面上的绿色 Save 按钮保存列表。";
        uiRefs.scrollBottomBtn.textContent = "定位到 Save 按钮 ↓";
      } else if (batch.target === "watchlist") {
        uiRefs.saveCalloutText.textContent = "核对匹配结果后，请向下滑到底部，手动点击底部的 Import / 确认按钮完成保存。";
        uiRefs.scrollBottomBtn.textContent = "滑到底部去保存 ↓";
      } else {
        uiRefs.saveCalloutText.textContent = "核对匹配结果后，请向下滑到底部，手动点击底部的绿色 Import 按钮完成保存。";
        uiRefs.scrollBottomBtn.textContent = "滑到底部去保存 ↓";
      }
      uiRefs.nextBtn.textContent = index + 1 < total
        ? `我已保存，继续下一批 (${index + 2}/${total}) →`
        : "我已保存，关闭助手";
    } else {
      uiRefs.nextBtn.textContent = index + 1 < total ? `继续下一批 (${index + 2}/${total}) →` : "全部完成并关闭";
    }
  }

  function setHelperStatus(text, tone = "info") {
    if (!uiRefs) return;
    uiRefs.statusBox.textContent = text;
    uiRefs.statusBox.className = `status ${tone}`;
  }

  function removeHelperBar() {
    const existing = document.getElementById(HOST_ID);
    if (existing) existing.remove();
    uiRefs = null;
  }

  globalThis.DoubanLetterboxdImporter = {
    isTargetPathMatch,
    isCloudflareChallenge,
    isSignInRequired,
    findCsvFileInput,
    findImportTriggerButton,
    fillListTitleIfNeeded,
    attachCsvToInput
  };
})();
