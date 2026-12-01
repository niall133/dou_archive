(function initDouArchiveLetterboxdListBridge() {
  if (globalThis.__douArchiveListBridgeInstalled) return;
  globalThis.__douArchiveListBridgeInstalled = true;

  let pendingPayload = null;
  let pendingTimer = null;

  function clearPending() {
    pendingPayload = null;
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
  }

  window.addEventListener("message", event => {
    if (event.source !== window || !event.data || typeof event.data !== "object") return;
    if (event.data.type === "DOU_ARCHIVE_PREPARE_LIST_CSV") {
      clearPending();
      pendingPayload = {
        fileName: String(event.data.fileName || "letterboxd-list.csv"),
        content: String(event.data.content || "")
      };
      pendingTimer = setTimeout(clearPending, 8000);
      window.postMessage({ type: "DOU_ARCHIVE_LIST_CSV_READY" }, "*");
    } else if (event.data.type === "DOU_ARCHIVE_CLEAR_LIST_CSV") {
      clearPending();
    }
  });

  function buildCsvFile(payload) {
    return new File([payload.content], payload.fileName, { type: "text/csv;charset=utf-8" });
  }

  // 1. 拦截动态创建或隐藏的 <input type="file">
  function handleInterceptedFileInput(inputEl) {
    const payload = pendingPayload;
    clearPending();
    if (!payload) return;
    setTimeout(() => {
      try {
        const file = buildCsvFile(payload);
        const transfer = new DataTransfer();
        transfer.items.add(file);
        inputEl.files = transfer.files;
        inputEl.dispatchEvent(new Event("input", { bubbles: true }));
        inputEl.dispatchEvent(new Event("change", { bubbles: true }));
        window.postMessage({ type: "DOU_ARCHIVE_LIST_CSV_INJECTED", ok: true }, "*");
      } catch (error) {
        window.postMessage({ type: "DOU_ARCHIVE_LIST_CSV_INJECTED", ok: false, error: error?.message || "" }, "*");
      }
    }, 0);
  }

  const nativeHtmlClick = HTMLElement.prototype.click;
  HTMLElement.prototype.click = function interceptedHtmlClick(...args) {
    if (pendingPayload && this?.tagName === "INPUT" && this.type === "file") {
      handleInterceptedFileInput(this);
      return;
    }
    return nativeHtmlClick.apply(this, args);
  };

  if (HTMLInputElement.prototype.click !== HTMLElement.prototype.click) {
    const nativeInputClick = HTMLInputElement.prototype.click;
    HTMLInputElement.prototype.click = function interceptedInputClick(...args) {
      if (pendingPayload && this.type === "file") {
        handleInterceptedFileInput(this);
        return;
      }
      return nativeInputClick.apply(this, args);
    };
  }

  if (typeof HTMLInputElement.prototype.showPicker === "function") {
    const nativeShowPicker = HTMLInputElement.prototype.showPicker;
    HTMLInputElement.prototype.showPicker = function interceptedShowPicker(...args) {
      if (pendingPayload && this.type === "file") {
        handleInterceptedFileInput(this);
        return;
      }
      return nativeShowPicker.apply(this, args);
    };
  }

  const nativeDispatchEvent = EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent = function interceptedDispatchEvent(event) {
    if (
      pendingPayload
      && typeof HTMLInputElement !== "undefined"
      && this instanceof HTMLInputElement
      && this.type === "file"
      && event?.type === "click"
    ) {
      handleInterceptedFileInput(this);
      return true;
    }
    return nativeDispatchEvent.call(this, event);
  };

  // 2. 兼容 File System Access API (showOpenFilePicker)
  if (typeof window.showOpenFilePicker === "function") {
    const nativePicker = window.showOpenFilePicker.bind(window);
    window.showOpenFilePicker = async function interceptedPicker(...args) {
      if (pendingPayload) {
        const payload = pendingPayload;
        clearPending();
        const file = buildCsvFile(payload);
        window.postMessage({ type: "DOU_ARCHIVE_LIST_CSV_INJECTED", ok: true }, "*");
        return [{
          kind: "file",
          name: file.name,
          async getFile() { return file; }
        }];
      }
      return nativePicker(...args);
    };
  }
})();
