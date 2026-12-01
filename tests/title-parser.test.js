const assert = require("node:assert/strict");

require("../parser-utils.js");

const { splitDisplayTitle, parseBookInfo, parseMusicInfo, buildDateFilter, isDateInFilter, classifyDateFilter, extractUserIdFromDbcl2, extractUserIdFromMineUrl, toLetterboxdRecord, toLetterboxdListRecord } = globalThis.DoubanParserUtils;

const cases = [
  ["痴迷 / Obsession", "痴迷", "Obsession"],
  ["爱上平行时空的你 / Сводишь с ума", "爱上平行时空的你", "Сводишь с ума"],
  ["普通事故 / یک تصادف ساده", "普通事故", "یک تصادف ساده"],
  ["利刃出鞘3 / Wake Up Dead Man: A Knives Out Mystery‎", "利刃出鞘3", "Wake Up Dead Man: A Knives Out Mystery‎"],
  ["中文名 / Original Title / Alternate Title", "中文名", "Original Title / Alternate Title"],
  ["只有中文名", "只有中文名", ""],
  ["[可播放] 火车梦 / Train Dreams", "火车梦", "Train Dreams"]
];

for (const [input, expectedTitle, expectedOriginalTitle] of cases) {
  const actual = splitDisplayTitle(input);
  assert.equal(actual.title, expectedTitle, input);
  assert.equal(actual.originalTitle, expectedOriginalTitle, input);
}

console.log(`title parser: ${cases.length} cases passed`);

const july2025 = buildDateFilter({ year: 2025, month: 7 });
assert.deepEqual(july2025, {
  mode: "month",
  year: 2025,
  month: 7,
  start: "2025-07-01",
  endExclusive: "2025-08-01",
  key: "2025-7",
  label: "2025年7月",
  fileLabel: "2025-07"
});
assert.equal(isDateInFilter("2025-07-01", july2025), true);
assert.equal(isDateInFilter("2025-07-31", july2025), true);
assert.equal(isDateInFilter("2025-08-01", july2025), false);

const year2024 = buildDateFilter({ year: 2024, month: 0 });
assert.equal(year2024.start, "2024-01-01");
assert.equal(year2024.endExclusive, "2025-01-01");
assert.equal(isDateInFilter("2024-12-31", year2024), true);
assert.throws(() => buildDateFilter({ year: 1899, month: 1 }), /1900/);
assert.throws(() => buildDateFilter({ year: 2025, month: 13 }), /月份/);

const customRange = buildDateFilter({ mode: "range", start: "2024-10-15", end: "2025-02-03", toToday: false });
assert.equal(customRange.start, "2024-10-15");
assert.equal(customRange.endInclusive, "2025-02-03");
assert.equal(customRange.endExclusive, "2025-02-04");
assert.equal(customRange.label, "2024/10/15 至 2025/02/03");
assert.equal(isDateInFilter("2024-10-15", customRange), true);
assert.equal(isDateInFilter("2025-02-03", customRange), true);
assert.equal(isDateInFilter("2025-02-04", customRange), false);
assert.throws(() => buildDateFilter({ mode: "range", start: "2025-02-03", end: "2025-02-02" }), /起始日期/);
assert.throws(() => buildDateFilter({ mode: "range", start: "2025-02-30", end: "2025-03-01" }), /起始日期/);

const knownBounds = { oldest: "2020-03-12", newest: "2026-07-01", complete: true, empty: false };
assert.equal(classifyDateFilter(buildDateFilter({ year: 2027, month: 1 }), knownBounds), "newer");
assert.equal(classifyDateFilter(buildDateFilter({ year: 2019, month: 12 }), knownBounds), "older");
assert.equal(classifyDateFilter(buildDateFilter({ year: 2020, month: 3 }), knownBounds), "overlap");
assert.equal(classifyDateFilter(buildDateFilter({ year: 2025, month: 2 }), knownBounds), "overlap");
assert.equal(classifyDateFilter(july2025, { empty: true }), "empty");

console.log("date filter: boundary cases passed");

assert.equal(extractUserIdFromDbcl2('ll="118282:0"; dbcl2="12345678:token"; ck=abc'), "12345678");
assert.equal(extractUserIdFromDbcl2("ck=abc"), "");
assert.equal(extractUserIdFromMineUrl("https://movie.douban.com/people/example-user/collect"), "example-user");
assert.equal(extractUserIdFromMineUrl("https://movie.douban.com/people/name%20with%20spaces/collect"), "name with spaces");
assert.equal(extractUserIdFromMineUrl("https://movie.douban.com/people/bad%ZZ/collect"), "bad%ZZ");
assert.equal(extractUserIdFromMineUrl("https://accounts.douban.com/passport/login?next=/people/other/"), "");
assert.equal(extractUserIdFromMineUrl("https://example.com/people/other/"), "");
console.log("authenticated user detection: cases passed");

assert.deepEqual(toLetterboxdRecord({
  title: "花样年华",
  originalTitle: "In the Mood for Love / Fa yeung nin wah",
  info: "2000 / 中国香港 / 剧情",
  rating: 10,
  markedAt: "2025-06-12",
  tags: "王家卫,爱情",
  comment: "重看仍然喜欢"
}), {
  Title: "In the Mood for Love",
  Year: "2000",
  Rating10: 10,
  WatchedDate: "2025-06-12",
  Tags: "王家卫,爱情",
  Review: "重看仍然喜欢"
});
assert.equal(toLetterboxdRecord({ title: "无年份", rating: null }).Rating10, "");
assert.equal(toLetterboxdRecord({ title: "多标签", tags: "纪录片 西班牙" }).Tags, "纪录片,西班牙");
assert.equal(toLetterboxdRecord({ title: "混合空白", tags: "电视剧   日本\t科幻" }).Tags, "电视剧,日本,科幻");
assert.equal(toLetterboxdRecord({ title: "已有分隔符", tags: "王家卫, 爱情" }).Tags, "王家卫,爱情");
assert.equal(toLetterboxdRecord({ title: "单标签", tags: "纪录片" }).Tags, "纪录片");
assert.equal(toLetterboxdRecord({ title: "无标签" }).Tags, "");
assert.deepEqual(toLetterboxdListRecord({
  title: "花样年华",
  originalTitle: "In the Mood for Love",
  info: "2000 / 中国香港 / 剧情",
  markedAt: "2025-06-12",
  tags: "王家卫,爱情",
  comment: "正在重看"
}), {
  Title: "In the Mood for Love",
  Year: "2000",
  Review: "正在重看；标签：王家卫,爱情；豆瓣标记日期：2025-06-12"
});
console.log("Letterboxd conversion: cases passed");

assert.equal(extractUserIdFromMineUrl("https://book.douban.com/people/reader01/collect"), "reader01");
assert.equal(extractUserIdFromMineUrl("https://music.douban.com/people/listener02/wish"), "listener02");
assert.equal(extractUserIdFromMineUrl("https://www.douban.com/people/member03/"), "member03");
assert.equal(extractUserIdFromMineUrl("https://evil.example.com/people/member03/"), "");

assert.deepEqual(
  parseBookInfo("[美] 弗雷达·麦克法登 / 张丽丽 / 华龄出版社 / 2024-6 / 59.00"),
  { author: "[美] 弗雷达·麦克法登", publisher: "华龄出版社", publishDate: "2024-6" }
);
assert.deepEqual(
  parseBookInfo("马伯庸 / 湖南文艺出版社 / 2022-10 / 45.00元"),
  { author: "马伯庸", publisher: "湖南文艺出版社", publishDate: "2022-10" }
);
assert.deepEqual(
  parseMusicInfo("Lauryn Hill / 1998-08-25 / 专辑 / Audio CD / 放克/灵歌/R&B"),
  { artist: "Lauryn Hill", releaseDate: "1998-08-25", albumType: "专辑", medium: "Audio CD", genre: "放克/灵歌/R&B" }
);
assert.deepEqual(
  parseMusicInfo("吴青峰 / 2022-09-30 / 专辑 / CD / 流行"),
  { artist: "吴青峰", releaseDate: "2022-09-30", albumType: "专辑", medium: "CD", genre: "流行" }
);
console.log("book/music info & multi-subdomain parsing: cases passed");
