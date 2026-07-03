const DB_NAME = "douban-local-library";
const DB_VERSION = 2;

let databasePromise;

export function openLibraryDb() {
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onerror = () => reject(request.error);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("items")) {
        const items = db.createObjectStore("items", { keyPath: "id", autoIncrement: true });
        items.createIndex("douban_id", "douban_id", { unique: true });
        items.createIndex("tmdb_ref", "tmdb_ref", { unique: true });
        items.createIndex("status", "status", { unique: false });
      }
      if (!db.objectStoreNames.contains("watch_events")) {
        const events = db.createObjectStore("watch_events", { keyPath: "id", autoIncrement: true });
        events.createIndex("media_id", "media_id", { unique: false });
        events.createIndex("source_key", "source_key", { unique: true });
      }
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "key" });
      if (!db.objectStoreNames.contains("tmdb_cache")) db.createObjectStore("tmdb_cache", { keyPath: "key" });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onblocked = () => reject(new Error("本地数据库正在被旧页面占用，请关闭其他纳豆影视库页面后重试。"));
  });
  return databasePromise;
}

export async function getAllItems() {
  const db = await openLibraryDb();
  return requestResult(db.transaction("items").objectStore("items").getAll());
}

export async function getTmdbCache(key, maxAge = 30 * 24 * 60 * 60 * 1000) {
  const db = await openLibraryDb();
  const cached = await requestResult(db.transaction("tmdb_cache").objectStore("tmdb_cache").get(String(key)));
  if (!cached || Date.now() - cached.saved_at > maxAge) return null;
  return cached.value;
}

export async function setTmdbCache(key, value) {
  const db = await openLibraryDb();
  const transaction = db.transaction("tmdb_cache", "readwrite");
  await requestResult(transaction.objectStore("tmdb_cache").put({ key: String(key), value, saved_at: Date.now() }));
  await transactionDone(transaction);
}

export async function searchLocalItems(query) {
  const normalized = normalizeSearchText(query);
  if (!normalized) return [];
  const items = await getAllItems();
  return items
    .filter(item => item.search_text?.includes(normalized))
    .sort((a, b) => {
      const aStarts = a.search_text.startsWith(normalized) ? 1 : 0;
      const bStarts = b.search_text.startsWith(normalized) ? 1 : 0;
      return bStarts - aStarts || String(b.updated_at).localeCompare(String(a.updated_at));
    });
}

export async function getItem(id) {
  const db = await openLibraryDb();
  return requestResult(db.transaction("items").objectStore("items").get(Number(id)));
}

export async function getWatchEvents(mediaId) {
  const db = await openLibraryDb();
  const events = await requestResult(db.transaction("watch_events").objectStore("watch_events").index("media_id").getAll(Number(mediaId)));
  return events.sort((a, b) => String(b.watched_at).localeCompare(String(a.watched_at)));
}

export async function findItemByDoubanId(doubanId) {
  if (!doubanId) return null;
  const db = await openLibraryDb();
  return requestResult(db.transaction("items").objectStore("items").index("douban_id").get(String(doubanId)));
}

export async function findItemByTmdbRef(mediaType, tmdbId) {
  if (!mediaType || !tmdbId) return null;
  const db = await openLibraryDb();
  return requestResult(db.transaction("items").objectStore("items").index("tmdb_ref").get(`${mediaType}:${tmdbId}`));
}

export async function upsertSyncedRecord(record, match = null) {
  const db = await openLibraryDb();
  const transaction = db.transaction(["items", "watch_events"], "readwrite");
  const itemStore = transaction.objectStore("items");
  const eventStore = transaction.objectStore("watch_events");
  const doubanId = String(record.subjectId || "");
  const tmdbRef = match ? `${match.media_type}:${match.id}` : undefined;

  let existing = doubanId ? await requestResult(itemStore.index("douban_id").get(doubanId)) : null;
  if (!existing && tmdbRef) existing = await requestResult(itemStore.index("tmdb_ref").get(tmdbRef));

  const now = new Date().toISOString();
  const item = {
    ...(existing || {}),
    douban_id: doubanId || existing?.douban_id,
    douban_url: record.url || existing?.douban_url || "",
    tmdb_id: match?.id || existing?.tmdb_id,
    media_type: match?.media_type || existing?.media_type,
    tmdb_ref: tmdbRef || existing?.tmdb_ref,
    search_title: record.title || existing?.search_title || match?.display_title || "",
    original_title: record.originalTitle || existing?.original_title || match?.original_title || "",
    release_year: extractYear(record.info) || existing?.release_year || match?.year || "",
    search_text: buildSearchText(record.title, record.originalTitle, existing?.search_title, existing?.original_title, match?.display_title, match?.original_title),
    status: mapDoubanStatus(record.status),
    personal_rating: record.rating ?? existing?.personal_rating ?? null,
    tags: record.tags || existing?.tags || "",
    comment: record.comment || existing?.comment || "",
    source_marked_at: record.markedAt || existing?.source_marked_at || "",
    last_watched_at: record.status === "collect" ? (record.markedAt || existing?.last_watched_at || "") : (existing?.last_watched_at || ""),
    match_status: match ? "matched" : existing?.tmdb_id ? "matched" : "pending",
    match_confidence: match?.confidence ?? existing?.match_confidence ?? null,
    source: "douban",
    created_at: existing?.created_at || now,
    updated_at: now,
    last_synced_at: now
  };

  const mediaId = existing
    ? (await requestResult(itemStore.put({ ...item, id: existing.id })), existing.id)
    : await requestResult(itemStore.add(item));

  if (record.status === "collect") {
    const sourceKey = `douban:${doubanId || mediaId}:collect:${record.markedAt || "unknown"}`;
    const existingEvent = await requestResult(eventStore.index("source_key").get(sourceKey));
    if (!existingEvent) {
      await requestResult(eventStore.add({
        media_id: mediaId,
        watched_at: record.markedAt || "",
        rating: record.rating ?? null,
        note: record.comment || "",
        source: "douban",
        source_key: sourceKey,
        created_at: now
      }));
    }
  }

  await transactionDone(transaction);
  return { item: { ...item, id: mediaId }, created: !existing };
}

export async function saveManualEntry(tmdbItem, personal) {
  const db = await openLibraryDb();
  const transaction = db.transaction(["items", "watch_events"], "readwrite");
  const itemStore = transaction.objectStore("items");
  const eventStore = transaction.objectStore("watch_events");
  const tmdbRef = `${tmdbItem.media_type}:${tmdbItem.id}`;
  const existing = await requestResult(itemStore.index("tmdb_ref").get(tmdbRef));
  const now = new Date().toISOString();
  const item = {
    ...(existing || {}),
    tmdb_id: tmdbItem.id,
    media_type: tmdbItem.media_type,
    tmdb_ref: tmdbRef,
    search_title: tmdbItem.display_title,
    original_title: tmdbItem.original_title || "",
    release_year: tmdbItem.year || "",
    search_text: buildSearchText(tmdbItem.display_title, tmdbItem.original_title),
    status: personal.status,
    personal_rating: personal.rating ?? existing?.personal_rating ?? null,
    comment: personal.note || existing?.comment || "",
    last_watched_at: personal.status === "watched" ? (personal.watched_at || existing?.last_watched_at || localToday()) : (existing?.last_watched_at || ""),
    match_status: "matched",
    match_confidence: 100,
    source: existing?.source || "manual",
    created_at: existing?.created_at || now,
    updated_at: now
  };
  const mediaId = existing
    ? (await requestResult(itemStore.put({ ...item, id: existing.id })), existing.id)
    : await requestResult(itemStore.add(item));

  if (personal.status === "watched") {
    await requestResult(eventStore.add({
      media_id: mediaId,
      watched_at: personal.watched_at || localToday(),
      rating: personal.rating ?? null,
      note: personal.note || "",
      source: "manual",
      source_key: `manual:${crypto.randomUUID()}`,
      created_at: now
    }));
  }
  await transactionDone(transaction);
  return { ...item, id: mediaId };
}

export async function addWatchEvent(mediaId, event) {
  const db = await openLibraryDb();
  const transaction = db.transaction(["items", "watch_events"], "readwrite");
  const itemStore = transaction.objectStore("items");
  const eventStore = transaction.objectStore("watch_events");
  const item = await requestResult(itemStore.get(Number(mediaId)));
  if (!item) throw new Error("本地影视条目不存在。");
  const now = new Date().toISOString();
  await requestResult(eventStore.add({
    media_id: item.id,
    watched_at: event.watched_at || localToday(),
    rating: event.rating ?? null,
    note: event.note || "",
    source: "manual",
    source_key: `manual:${crypto.randomUUID()}`,
    created_at: now
  }));
  await requestResult(itemStore.put({
    ...item,
    status: "watched",
    personal_rating: event.rating ?? item.personal_rating ?? null,
    last_watched_at: event.watched_at || localToday(),
    updated_at: now
  }));
  await transactionDone(transaction);
}

export async function applyTmdbMatch(mediaId, match) {
  const db = await openLibraryDb();
  const transaction = db.transaction("items", "readwrite");
  const store = transaction.objectStore("items");
  const item = await requestResult(store.get(Number(mediaId)));
  if (!item) throw new Error("待匹配条目不存在。");
  const tmdbRef = `${match.media_type}:${match.id}`;
  const duplicate = await requestResult(store.index("tmdb_ref").get(tmdbRef));
  if (duplicate && duplicate.id !== item.id) throw new Error("该 TMDB 条目已经存在于本地影视库中。");
  const history = Array.isArray(item.tmdb_match_history) ? [...item.tmdb_match_history] : [];
  if (item.tmdb_ref && item.tmdb_ref !== tmdbRef) {
    history.push({
      tmdb_id: item.tmdb_id,
      media_type: item.media_type,
      tmdb_ref: item.tmdb_ref,
      match_status: item.match_status,
      match_confidence: item.match_confidence,
      search_text: item.search_text,
      replaced_at: new Date().toISOString()
    });
  }
  const updated = {
    ...item,
    tmdb_id: match.id,
    media_type: match.media_type,
    tmdb_ref: tmdbRef,
    match_status: "matched",
    match_confidence: match.confidence ?? 100,
    tmdb_match_history: history.slice(-10),
    search_text: buildSearchText(item.search_title, item.original_title, match.display_title, match.original_title),
    updated_at: new Date().toISOString()
  };
  await requestResult(store.put(updated));
  await transactionDone(transaction);
  return updated;
}

export async function updateItemTmdbMetadata(mediaId, details) {
  const db = await openLibraryDb();
  const transaction = db.transaction("items", "readwrite");
  const store = transaction.objectStore("items");
  const item = await requestResult(store.get(Number(mediaId)));
  if (!item) return null;
  const updated = {
    ...item,
    tmdb_genres: (details.genres || []).map(genre => genre.name || genre).filter(Boolean),
    tmdb_countries: (details.countries || []).map(country => country.name || country).filter(Boolean),
    tmdb_metadata_at: new Date().toISOString()
  };
  await requestResult(store.put(updated));
  await transactionDone(transaction);
  return updated;
}

export async function revertTmdbMatch(mediaId) {
  const db = await openLibraryDb();
  const transaction = db.transaction("items", "readwrite");
  const store = transaction.objectStore("items");
  const item = await requestResult(store.get(Number(mediaId)));
  if (!item) throw new Error("本地影视条目不存在。");
  if (!item.tmdb_id) throw new Error("该条目当前没有可撤销的 TMDB 匹配。");

  const history = Array.isArray(item.tmdb_match_history) ? [...item.tmdb_match_history] : [];
  const previous = history.pop();
  if (previous?.tmdb_ref) {
    const duplicate = await requestResult(store.index("tmdb_ref").get(previous.tmdb_ref));
    if (duplicate && duplicate.id !== item.id) throw new Error("上一次匹配的 TMDB 条目目前已被其他本地影片占用，无法恢复。");
  }
  const updated = previous ? {
    ...item,
    tmdb_id: previous.tmdb_id,
    media_type: previous.media_type,
    tmdb_ref: previous.tmdb_ref,
    match_status: previous.match_status || "matched",
    match_confidence: previous.match_confidence ?? null,
    search_text: previous.search_text || buildSearchText(item.search_title, item.original_title),
    tmdb_match_history: history,
    updated_at: new Date().toISOString()
  } : {
    ...item,
    tmdb_id: undefined,
    media_type: undefined,
    tmdb_ref: undefined,
    match_status: "pending",
    match_confidence: null,
    search_text: buildSearchText(item.search_title, item.original_title),
    tmdb_match_history: [],
    updated_at: new Date().toISOString()
  };
  await requestResult(store.put(updated));
  await transactionDone(transaction);
  return updated;
}

export async function getLibraryStats() {
  const [items, db] = await Promise.all([getAllItems(), openLibraryDb()]);
  const events = await requestResult(db.transaction("watch_events").objectStore("watch_events").getAll());
  return {
    total: items.length,
    watched: items.filter(item => item.status === "watched").length,
    wish: items.filter(item => item.status === "wish").length,
    watching: items.filter(item => item.status === "watching").length,
    pending: items.filter(item => !item.tmdb_id).length,
    events: events.length
  };
}

export function normalizeSearchText(value) {
  return String(value || "").toLocaleLowerCase().normalize("NFKC").replace(/[\s\p{P}\p{S}]+/gu, "");
}

function buildSearchText(...values) {
  return values.filter(Boolean).map(normalizeSearchText).filter(Boolean).join("|");
}

function mapDoubanStatus(status) {
  return { collect: "watched", wish: "wish", do: "watching" }[status] || "none";
}

function extractYear(info) {
  return String(info || "").match(/(?:19|20)\d{2}/)?.[0] || "";
}

function localToday() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error || new Error("数据库事务已取消。"));
  });
}
