import { getTmdbCache, normalizeSearchText, setTmdbCache } from "./library-db.js";
import { getTmdbCredentialType, normalizeTmdbCredential } from "./tmdb-auth.mjs";

const API_BASE = "https://api.themoviedb.org/3";

export async function getTmdbToken() {
  const { tmdbToken = "" } = await chrome.storage.local.get("tmdbToken");
  return normalizeTmdbCredential(tmdbToken);
}

export async function saveTmdbToken(token) {
  await chrome.storage.local.set({ tmdbToken: normalizeTmdbCredential(token) });
}

export async function testTmdbConnection(credential) {
  await tmdbRequest("/configuration", {}, credential);
  return true;
}

export async function searchTmdb(query, mediaType = "all") {
  const type = mediaType === "movie" || mediaType === "tv" ? mediaType : "multi";
  const cacheKey = `search:${type}:${normalizeSearchText(query)}`;
  const cached = await getTmdbCache(cacheKey, 7 * 24 * 60 * 60 * 1000);
  if (cached) return cached;
  const data = await tmdbRequest(`/search/${type}`, {
    query,
    language: "zh-CN",
    include_adult: "false"
  });
  const results = (data.results || [])
    .map(item => type === "multi" ? item : { ...item, media_type: type })
    .filter(item => item.media_type === "movie" || item.media_type === "tv")
    .map(toSearchItem);
  await setTmdbCache(cacheKey, results);
  return results;
}

export async function getTmdbDetails(mediaType, id) {
  if (!['movie', 'tv'].includes(mediaType)) throw new Error("TMDB 媒体类型无效。");
  const cacheKey = `details:${mediaType}:${id}`;
  const cached = await getTmdbCache(cacheKey);
  if (cached) return cached;
  const data = await tmdbRequest(`/${mediaType}/${id}`, {
    language: "zh-CN",
    append_to_response: "credits,external_ids"
  });
  const details = {
    ...toSearchItem({ ...data, media_type: mediaType }),
    overview: data.overview || "",
    genres: (data.genres || []).map(genre => ({ id: genre.id, name: genre.name })),
    runtime: mediaType === "movie" ? data.runtime : (data.episode_run_time || [])[0],
    countries: (data.production_countries || data.origin_country || []).map(country => country.name || country),
    directors: mediaType === "movie"
      ? (data.credits?.crew || []).filter(person => person.job === "Director").slice(0, 4).map(person => ({ id: person.id, name: person.name }))
      : (data.created_by || []).map(person => ({ id: person.id, name: person.name })),
    cast: (data.credits?.cast || []).slice(0, 10).map(person => ({ id: person.id, name: person.name, character: person.character || "" })),
    imdb_id: data.external_ids?.imdb_id || data.imdb_id || "",
    homepage: data.homepage || ""
  };
  await setTmdbCache(cacheKey, details);
  return details;
}

export async function getPersonCredits(personId) {
  const cacheKey = `person:${personId}:credits`;
  const cached = await getTmdbCache(cacheKey);
  if (cached) return cached;
  const [person, credits] = await Promise.all([
    tmdbRequest(`/person/${personId}`, { language: "zh-CN" }),
    tmdbRequest(`/person/${personId}/combined_credits`, { language: "zh-CN" })
  ]);
  const seen = new Set();
  const result = {
    person: { id: person.id, name: person.name, biography: person.biography || "", profile_path: person.profile_path || "" },
    credits: (credits.cast || []).concat(credits.crew || [])
      .filter(item => item.media_type === "movie" || item.media_type === "tv")
      .filter(item => {
        const key = `${item.media_type}:${item.id}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((a, b) => (b.popularity || 0) - (a.popularity || 0))
      .map(toSearchItem)
  };
  await setTmdbCache(cacheKey, result);
  return result;
}

export async function discoverByGenre(mediaType, genreId, page = 1) {
  const type = mediaType === "tv" ? "tv" : "movie";
  const data = await tmdbRequest(`/discover/${type}`, {
    language: "zh-CN", with_genres: genreId, sort_by: "popularity.desc", page
  });
  return (data.results || []).map(item => toSearchItem({ ...item, media_type: type }));
}

export async function matchDoubanRecord(record) {
  const queries = [record.title, record.originalTitle].filter(Boolean);
  const collected = new Map();
  for (const query of queries) {
    const results = await searchTmdb(query);
    for (const result of results.slice(0, 12)) collected.set(`${result.media_type}:${result.id}`, result);
    if (collected.size >= 8) break;
  }

  const ranked = [...collected.values()]
    .map(candidate => ({ ...candidate, confidence: scoreCandidate(record, candidate) }))
    .sort((a, b) => b.confidence - a.confidence || b.popularity - a.popularity);
  const first = ranked[0];
  const second = ranked[1];
  const auto = first && first.confidence >= 72 && (!second || first.confidence - second.confidence >= 10);
  return { match: auto ? first : null, candidates: ranked.slice(0, 6) };
}

export function posterUrl(path, size = "w342") {
  return path ? `https://image.tmdb.org/t/p/${size}${path}` : "";
}

function toSearchItem(item) {
  const isMovie = item.media_type === "movie";
  const date = isMovie ? item.release_date : item.first_air_date;
  return {
    id: item.id,
    media_type: item.media_type,
    display_title: (isMovie ? item.title : item.name) || item.original_title || item.original_name || "未命名条目",
    original_title: (isMovie ? item.original_title : item.original_name) || "",
    year: String(date || "").slice(0, 4),
    release_date: date || "",
    poster_path: item.poster_path || "",
    backdrop_path: item.backdrop_path || "",
    vote_average: item.vote_average || 0,
    vote_count: item.vote_count || 0,
    popularity: item.popularity || 0,
    overview: item.overview || ""
  };
}

function scoreCandidate(record, candidate) {
  const localTitle = normalizeSearchText(record.title);
  const localOriginal = normalizeSearchText(record.originalTitle);
  const candidateTitle = normalizeSearchText(candidate.display_title);
  const candidateOriginal = normalizeSearchText(candidate.original_title);
  const localNames = [localTitle, localOriginal].filter(Boolean);
  const candidateNames = [candidateTitle, candidateOriginal].filter(Boolean);
  let score = 0;

  if (localNames.some(name => candidateNames.includes(name))) score += 62;
  else if (localNames.some(local => candidateNames.some(remote => local.includes(remote) || remote.includes(local)))) score += 34;

  const recordYear = String(record.info || "").match(/(?:19|20)\d{2}/)?.[0];
  if (recordYear && candidate.year) {
    const difference = Math.abs(Number(recordYear) - Number(candidate.year));
    if (difference === 0) score += 28;
    else if (difference === 1) score += 16;
  }
  if (candidate.vote_count > 50) score += 4;
  return Math.min(100, score);
}

async function tmdbRequest(path, params = {}, credentialOverride) {
  const credential = credentialOverride === undefined
    ? await getTmdbToken()
    : normalizeTmdbCredential(credentialOverride);
  const credentialType = getTmdbCredentialType(credential);
  if (credentialType === "empty") throw new Error("请先填写 TMDB Read Access Token 或 API Key。");
  const url = new URL(`${API_BASE}${path}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, value);
  }
  if (credentialType === "api-key") url.searchParams.set("api_key", credential);

  const headers = { Accept: "application/json" };
  if (credentialType === "read-token") headers.Authorization = `Bearer ${credential}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  let response;
  try {
    response = await fetch(url, { headers, signal: controller.signal });
  } catch (error) {
    if (error.name === "AbortError") throw new Error("TMDB 请求超时，请检查网络后重试。");
    throw new Error("无法连接 TMDB，请检查网络或浏览器扩展权限。");
  } finally {
    clearTimeout(timeout);
  }
  if (response.status === 401) {
    throw new Error("TMDB 凭证验证失败。请确认凭证有效，且来自当前 TMDB 账户的 API 设置页面。");
  }
  if (response.status === 403) throw new Error("TMDB 拒绝了此凭证，请检查其权限或账户状态。");
  if (response.status === 429) throw new Error("TMDB 请求过于频繁，请稍后重试。");
  if (!response.ok) throw new Error(`TMDB 请求失败（${response.status}）。`);
  return response.json();
}
