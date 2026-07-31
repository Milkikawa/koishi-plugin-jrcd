import assert from "node:assert/strict";
import test from "node:test";

import {
  createDailyResult,
  formatDailyResult,
  getRetentionCutoffDayKey,
  getShanghaiDayKey,
  javaStringHash,
  offsetShanghaiDayKey,
  randomInRange,
} from "../src/daily";

test("javaStringHash 按 Java UTF-16 语义覆盖空串、中文和 emoji", () => {
  const vectors = [
    ["", 0],
    ["a", 97],
    ["abc", 96354],
    ["hello", 99162322],
    ["Koishi", -2042028241],
    ["中文", 646394],
    ["牛~牛", 28166456],
    ["😀", 1772899],
    ["The quick brown fox jumps over the lazy dog", -609428141],
  ] as const;

  for (const [source, expected] of vectors) {
    assert.equal(javaStringHash(source), expected, source);
  }
});

test("formatDailyResult 无 config 时返回默认文案", () => {
  const male26 = formatDailyResult({
    dayKey: "2026-07-22",
    userKey: "mock:u",
    length: 26,
    style: "male",
  });
  assert.ok(male26.includes("26cm"));
  assert.ok(male26.startsWith("♂"));

  const female0 = formatDailyResult({
    dayKey: "2026-07-22",
    userKey: "mock:u",
    length: 0,
    style: "female",
  });
  assert.ok(female0.startsWith("♀"));
});

test("formatDailyResult 使用 config 时覆盖默认文案且替换 ${length}", () => {
  const config = {
    maleLengthVeryLarge: "自定义男超大：${length}cm好厉害",
    femaleLengthSmall: "自定义女小：长度${length}",
  };

  const male26 = formatDailyResult(
    { dayKey: "2026-07-22", userKey: "mock:u", length: 26, style: "male" },
    config
  );
  assert.equal(male26, "自定义男超大：26cm好厉害");

  const female8 = formatDailyResult(
    { dayKey: "2026-07-22", userKey: "mock:u", length: 8, style: "female" },
    config
  );
  assert.equal(female8, "自定义女小：长度8");
});

test("formatDailyResult 支持多个 ${length} 占位符全部替换", () => {
  const config = {
    maleLengthLarge: "长度${length}cm，重复${length}cm，再来${length}",
  };
  const result = formatDailyResult(
    { dayKey: "2026-07-22", userKey: "mock:u", length: 22, style: "male" },
    config
  );
  assert.equal(result, "长度22cm，重复22cm，再来22");
});

test("formatDailyResult 空字符串字段回退到默认文案", () => {
  const config = {
    maleLengthVeryLarge: "",
    femaleLengthZero: "",
  };

  const male26 = formatDailyResult(
    { dayKey: "2026-07-22", userKey: "mock:u", length: 26, style: "male" },
    config
  );
  assert.ok(male26.startsWith("♂"), "空字符串应回退到默认男性文案");
  assert.ok(male26.includes("26cm"));

  const female0 = formatDailyResult(
    { dayKey: "2026-07-22", userKey: "mock:u", length: 0, style: "female" },
    config
  );
  assert.ok(female0.startsWith("♀"), "空字符串应回退到默认女性文案");
});

test("formatDailyResult 覆盖全部 6 个长度档位 × male/female 的原版回退文案", () => {
  const cases = [
    {
      length: 26,
      male: "♂今天的牛~牛长度是26cm，我靠，让哥哥爽一爽吧！\n(((o(*°▽°*)o)))...",
      female: "♀今天的牛~牛长度是26cm，嘶哈嘶哈\n(((o(*°▽°*)o)))...",
    },
    {
      length: 21,
      male: "♂今天的牛~牛长度是21cm，哦豁？听说你很勇哦？\n(✧◡✧)",
      female: "♀今天的牛~牛长度是21cm，单是看到哥哥的长度就....\n(〃w〃)",
    },
    {
      length: 16,
      male: "♂今天的牛~牛长度是16cm，小老弟不错啊，和哥哥一起玩会儿吗\n(〃∇〃)",
      female: "♀今天的牛~牛长度是16cm，也许我们今晚能做很多很多事情呢\n(〃∇〃)",
    },
    {
      length: 6,
      male: "♂今天的牛~牛长度是6cm，还行，也不是不能接受\n(๑´ㅂ´๑)",
      female: "♀今天的牛~牛长度是6cm，可以让我一口吃掉吗\n罒ω罒",
    },
    {
      length: 2,
      male: "♂今天的牛~牛长度是2cm，啥啊？怎么这么小啊？\n(*°ｰ°)v",
      female: "♀今天的牛~牛长度是2cm，什么嘛，原来是可爱的小豆丁呀\n(*°ｰ°)v",
    },
    {
      length: 0,
      male: "♂今天的牛~牛长度是....今天你是女的啊？，算了算了\n︿(￣︶￣)︿",
      female:
        "♀今天的牛~牛长度是....今天你是女孩子，小姐姐的派派可以让我摸摸吗\n(๑‾ ꇴ ‾๑)",
    },
  ];

  for (const { length, male, female } of cases) {
    assert.equal(
      formatDailyResult({
        dayKey: "2026-07-22",
        userKey: "mock:u",
        length,
        style: "male",
      }),
      male
    );
    assert.equal(
      formatDailyResult({
        dayKey: "2026-07-22",
        userKey: "mock:u",
        length,
        style: "female",
      }),
      female
    );
  }
});

test("randomInRange 拒绝非法 range 并给出精确错误", () => {
  for (const range of [
    0,
    -1,
    1.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    assert.throws(
      () => randomInRange("seed", range),
      (error) =>
        error instanceof RangeError &&
        error.message === "range 必须是正安全整数"
    );
  }
});

test("上海日期在 UTC 15:59:59 与 16:00:00 之间跨日，并拒绝 Invalid Date", () => {
  assert.equal(
    getShanghaiDayKey(new Date("2026-07-22T15:59:59.000Z")),
    "2026-07-22"
  );
  assert.equal(
    getShanghaiDayKey(new Date("2026-07-22T16:00:00.000Z")),
    "2026-07-23"
  );
  assert.throws(
    () => getShanghaiDayKey(new Date(Number.NaN)),
    (error) =>
      error instanceof RangeError && error.message === "date 必须是有效日期"
  );
});

test("上海 dayKey 偏移正确跨月、闰年和年界", () => {
  assert.equal(offsetShanghaiDayKey("2026-03-01", -1), "2026-02-28");
  assert.equal(offsetShanghaiDayKey("2024-03-01", -1), "2024-02-29");
  assert.equal(offsetShanghaiDayKey("2026-01-01", -1), "2025-12-31");
  assert.equal(offsetShanghaiDayKey("2025-12-31", 1), "2026-01-01");
  assert.throws(() => offsetShanghaiDayKey("2026-02-29", 0), RangeError);
  assert.throws(() => offsetShanghaiDayKey("2026/01/01", 0), RangeError);
  assert.throws(() => offsetShanghaiDayKey("2026-01-01", 0.5), RangeError);
  assert.throws(
    () => offsetShanghaiDayKey("2026-01-01", Number.MAX_SAFE_INTEGER),
    RangeError
  );
  assert.throws(
    () => offsetShanghaiDayKey("2026-01-01", Number.MIN_SAFE_INTEGER),
    RangeError
  );
});

test("retention cutoff 默认保留今天和前两天，使用上海自然日边界", () => {
  assert.equal(
    getRetentionCutoffDayKey(new Date("2026-01-01T15:59:59Z")),
    "2025-12-30"
  );
  assert.equal(
    getRetentionCutoffDayKey(new Date("2026-01-01T16:00:00Z")),
    "2025-12-31"
  );
  assert.equal(
    getRetentionCutoffDayKey(new Date("2024-03-01T04:00:00Z"), 3),
    "2024-02-28"
  );
  assert.throws(
    () => getRetentionCutoffDayKey(new Date("2026-01-01T00:00:00Z"), 0),
    RangeError
  );
});

test("createDailyResult 对相同输入稳定", () => {
  const date = new Date("2026-07-22T08:00:00.000Z");
  const first = createDailyResult("fixed-seed", "mock:user", date);
  const second = createDailyResult("fixed-seed", "mock:user", date);

  assert.deepEqual(first, second);
});

test("createDailyResult 按 platform:userId 和上海日期隔离结果", () => {
  const date = new Date("2026-07-22T08:00:00.000Z");
  const nextDay = new Date("2026-07-23T08:00:00.000Z");
  const first = createDailyResult("fixed-seed", "mock:user", date);
  const otherIdentity = createDailyResult("fixed-seed", "other:user", date);
  const otherDay = createDailyResult("fixed-seed", "mock:user", nextDay);

  assert.equal(first.userKey, "mock:user");
  assert.equal(otherIdentity.userKey, "other:user");
  assert.equal(first.dayKey, "2026-07-22");
  assert.equal(otherDay.dayKey, "2026-07-23");
  assert.notDeepEqual(first, otherIdentity);
  assert.notDeepEqual(first, otherDay);
});

test("循环样例生成的 length 始终处于 0..30", () => {
  const date = new Date("2026-07-22T08:00:00.000Z");

  for (let index = 0; index < 1000; index++) {
    const result = createDailyResult("fixed-seed", `mock:user-${index}`, date);
    assert.ok(Number.isInteger(result.length));
    assert.ok(result.length >= 0 && result.length <= 30, String(result.length));
  }
});
