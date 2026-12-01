const ALLOWED_DOUBAN_ORIGINS = new Set([
  "https://movie.douban.com",
  "https://book.douban.com",
  "https://music.douban.com",
  "https://www.douban.com"
]);

const activeRequests = new Map();

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return false;

  if (message.type === "PROXY_ABORT") {
    const requestId = String(message.requestId || "");
    const entry = activeRequests.get(requestId);
    if (entry) {
      entry.aborted = true;
      entry.controller.abort();
      activeRequests.delete(requestId);
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === "PROXY_FETCH") {
    handleProxyFetch(message)
      .then(sendResponse)
      .catch(error => sendResponse({
        ok: false,
        error: error?.message || "跨子站请求失败。"
      }));
    return true;
  }

  return false;
});

function isAllowedDoubanUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ""));
    return parsed.protocol === "https:" && ALLOWED_DOUBAN_ORIGINS.has(parsed.origin);
  } catch {
    return false;
  }
}

async function handleProxyFetch(message) {
  const url = String(message.url || "");
  if (!isAllowedDoubanUrl(url)) {
    return { ok: false, error: "仅允许访问豆瓣官方页面。" };
  }

  const requestId = String(message.requestId || `req-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const timeoutMs = Math.min(60000, Math.max(3000, Number(message.timeoutMs) || 30000));
  const controller = new AbortController();
  const entry = { controller, aborted: false, timedOut: false };
  activeRequests.set(requestId, entry);

  const timeoutId = setTimeout(() => {
    entry.timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetch(url, {
      credentials: "include",
      cache: "no-store",
      signal: controller.signal,
      headers: { Accept: "text/html,application/xhtml+xml" }
    });
    const html = await response.text();
    if (entry.timedOut) {
      return { ok: false, timedOut: true, error: "豆瓣页面响应超时。" };
    }
    if (entry.aborted) {
      return { ok: false, aborted: true, error: "请求已取消。" };
    }
    return {
      ok: response.ok,
      status: response.status,
      url: response.url || url,
      html
    };
  } catch (error) {
    if (entry.timedOut) {
      return { ok: false, timedOut: true, error: "豆瓣页面响应超时。" };
    }
    if (entry.aborted || error?.name === "AbortError") {
      return { ok: false, aborted: true, error: "请求已取消。" };
    }
    return { ok: false, error: error?.message || "网络请求失败。" };
  } finally {
    clearTimeout(timeoutId);
    activeRequests.delete(requestId);
  }
}
