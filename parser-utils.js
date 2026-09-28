(function exposeDoubanParserUtils(globalScope) {
  function cleanText(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function splitDisplayTitle(value) {
    const displayTitle = cleanText(value).replace(/^\[.*?\]\s*/, "");
    const parts = displayTitle
      .split(/\s+\/\s+/)
      .map(cleanText)
      .filter(Boolean);

    if (parts.length < 2) {
      return { title: displayTitle, originalTitle: "" };
    }

    return {
      title: parts[0],
      originalTitle: parts.slice(1).join(" / ")
    };
  }

  function buildDateFilter(value) {
    if (!value) return null;

    if (value.mode === "range") {
      const start = String(value.start || "");
      const endInclusive = String(value.end || localToday());
      if (!isValidIsoDate(start)) throw new Error("请选择有效的起始日期。");
      if (!isValidIsoDate(endInclusive)) throw new Error("请选择有效的结束日期。");
      if (start > endInclusive) throw new Error("起始日期不能晚于结束日期。");

      const toToday = Boolean(value.toToday);
      return {
        mode: "range",
        start,
        endInclusive,
        endExclusive: addDays(endInclusive, 1),
        toToday,
        key: `range:${start}:${endInclusive}`,
        label: toToday ? `${displayIsoDate(start)} 至今` : `${displayIsoDate(start)} 至 ${displayIsoDate(endInclusive)}`,
        fileLabel: `${start}_至_${toToday ? "今" : endInclusive}`
      };
    }

    const year = Number(value.year);
    const month = value.month === null || value.month === undefined || value.month === ""
      ? 0
      : Number(value.month);

    if (!Number.isInteger(year) || year < 1900 || year > 2100) {
      throw new Error("年份需要在 1900 到 2100 之间。");
    }
    if (!Number.isInteger(month) || month < 0 || month > 12) {
      throw new Error("月份无效。");
    }

    const pad = number => String(number).padStart(2, "0");
    const start = month ? `${year}-${pad(month)}-01` : `${year}-01-01`;
    const endExclusive = month === 12
      ? `${year + 1}-01-01`
      : month > 0
        ? `${year}-${pad(month + 1)}-01`
        : `${year + 1}-01-01`;

    return {
      mode: "month",
      year,
      month,
      start,
      endExclusive,
      key: `${year}-${month || "all"}`,
      label: month ? `${year}年${month}月` : `${year}年全年`,
      fileLabel: month ? `${year}-${pad(month)}` : `${year}-全年`
    };
  }

  function isValidIsoDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }

  function addDays(value, days) {
    const date = new Date(`${value}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  }

  function localToday() {
    const now = new Date();
    const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  }

  function displayIsoDate(value) {
    return String(value || "").replace(/-/g, "/");
  }

  function isDateInFilter(date, filter) {
    return !filter || (date >= filter.start && date < filter.endExclusive);
  }

  function classifyDateFilter(filter, bounds) {
    if (bounds?.empty) return "empty";
    if (bounds?.newest && filter.start > bounds.newest) return "newer";
    if (bounds?.complete && bounds?.oldest && filter.endExclusive <= bounds.oldest) return "older";
    return "overlap";
  }

  function extractReleaseYear(value) {
    return String(value || "").match(/(?:18|19|20|21)\d{2}/)?.[0] || "";
  }

  function extractUserIdFromDbcl2(cookieHeader) {
    return String(cookieHeader || "").match(/(?:^|;\s*)dbcl2=["']?(\d+):/)?.[1] || "";
  }

  function extractUserIdFromMineUrl(value) {
    try {
      const url = new URL(String(value || ""));
      if (url.origin !== "https://movie.douban.com") return "";
      const match = url.pathname.match(/^\/people\/([^/]+)/);
      if (!match) return "";
      try {
        return decodeURIComponent(match[1]);
      } catch {
        return match[1];
      }
    } catch {
      return "";
    }
  }

  function toLetterboxdTags(value) {
    return cleanText(value).split(/[\s,]+/).filter(Boolean).join(",");
  }

  function toLetterboxdRecord(record) {
    const originalTitle = cleanText(record?.originalTitle).split(/\s+\/\s+/)[0];
    return {
      Title: originalTitle || cleanText(record?.title),
      Year: extractReleaseYear(record?.info),
      Rating10: Number.isInteger(record?.rating) && record.rating >= 1 && record.rating <= 10 ? record.rating : "",
      WatchedDate: /^\d{4}-\d{2}-\d{2}$/.test(record?.markedAt || "") ? record.markedAt : "",
      Tags: toLetterboxdTags(record?.tags),
      Review: cleanText(record?.comment)
    };
  }

  function toLetterboxdListRecord(record) {
    const base = toLetterboxdRecord(record);
    return {
      Title: base.Title,
      Year: base.Year,
      Review: [
        cleanText(record?.comment),
        record?.tags ? `标签：${cleanText(record.tags)}` : "",
        record?.markedAt ? `豆瓣标记日期：${record.markedAt}` : ""
      ].filter(Boolean).join("；")
    };
  }

  globalScope.DoubanParserUtils = {
    cleanText,
    splitDisplayTitle,
    buildDateFilter,
    isDateInFilter,
    classifyDateFilter,
    extractReleaseYear,
    extractUserIdFromDbcl2,
    extractUserIdFromMineUrl,
    toLetterboxdRecord,
    toLetterboxdListRecord
  };
})(globalThis);
