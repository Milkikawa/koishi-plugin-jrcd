import assert from "node:assert/strict";
import test from "node:test";

import { Config, validateConfig } from "../src/config";

const requiredSections = [
  { title: "每日结果", keys: ["seed"] },
  {
    title: "排行榜与持久化",
    keys: ["enableRanking", "rankingDefaultLimit", "retentionDays"],
  },
  {
    title: "比较文案",
    keys: [
      "longerLargeGapMessage",
      "longerMediumGapMessage",
      "longerSmallGapMessage",
      "shorterLargeGapMessage",
      "shorterMediumGapMessage",
      "shorterSmallGapMessage",
    ],
  },
  {
    title: "男性主体文案",
    keys: [
      "maleLengthVeryLarge",
      "maleLengthLarge",
      "maleLengthMedium",
      "maleLengthSmall",
      "maleLengthVerySmall",
      "maleLengthZero",
    ],
  },
  {
    title: "女性主体文案",
    keys: [
      "femaleLengthVeryLarge",
      "femaleLengthLarge",
      "femaleLengthMedium",
      "femaleLengthSmall",
      "femaleLengthVerySmall",
      "femaleLengthZero",
    ],
  },
];

const requiredConfigKeys = requiredSections.flatMap(({ keys }) => keys);

test("Config Schema 保留基础分组并默认折叠所有分组", () => {
  assert.equal(Config.type, "intersect");
  assert.ok(Config.list);

  const sections = new Map(
    Config.list.map((section) => [section.meta.description, section])
  );

  assert.ok(Config.list.every((section) => section.meta.collapse === true));
  for (const { title, keys } of requiredSections) {
    const section = sections.get(title);
    assert.ok(section, `缺少 ${title} 分组`);
    for (const key of keys) {
      assert.ok(section.dict?.[key], `${key} 未归入 ${title} 分组`);
    }
  }
});

test("Config 解析结果保留现有键且维持扁平数据契约", () => {
  assert.ok(Config.list);
  const sectionKeys = Config.list.flatMap((section) =>
    Object.keys(section.dict ?? {})
  );
  const config = Config();

  assert.equal(config.enableRanking, false);
  assert.equal(config.rankingDefaultLimit, 10);
  assert.equal(config.retentionDays, 3);
  assert.equal(sectionKeys.length, new Set(sectionKeys).size);
  for (const key of requiredConfigKeys) {
    assert.ok(sectionKeys.includes(key), `Schema 缺少现有配置键 ${key}`);
    assert.ok(Object.hasOwn(config, key), `解析结果缺少现有配置键 ${key}`);
  }
  assert.equal(
    Object.values(config).some(
      (value) => value !== null && typeof value === "object"
    ),
    false
  );
});
test("排行榜数值配置拒绝越界与小数", () => {
  const base = Config();
  for (const rankingDefaultLimit of [0, 31, 1.5]) {
    assert.throws(() => validateConfig({ ...base, rankingDefaultLimit }));
  }
  for (const retentionDays of [1, 2.5]) {
    assert.throws(() => validateConfig({ ...base, retentionDays }));
  }
  assert.doesNotThrow(() => validateConfig(base));
});

test("Config 自定义值解析和精简后仍保持扁平结构", () => {
  const config = Config({
    ...Config(),
    seed: "custom-seed",
    longerLargeGapMessage: "custom-comparison",
    maleLengthLarge: "custom-male",
    femaleLengthZero: "custom-female",
  });

  assert.equal(config.seed, "custom-seed");
  assert.equal(config.longerLargeGapMessage, "custom-comparison");
  assert.equal(config.maleLengthLarge, "custom-male");
  assert.equal(config.femaleLengthZero, "custom-female");
  assert.deepEqual(Config.simplify(config), {
    seed: "custom-seed",
    longerLargeGapMessage: "custom-comparison",
    maleLengthLarge: "custom-male",
    femaleLengthZero: "custom-female",
  });
});
