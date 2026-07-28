import assert from "node:assert/strict";
import test from "node:test";

import { Config } from "../src/config";

const expectedSections = [
  { title: "每日结果", keys: ["seed"] },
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

test("Config Schema 按预期分为四个默认折叠组", () => {
  assert.equal(Config.type, "intersect");
  assert.ok(Config.list);
  assert.deepEqual(
    Config.list.map((section) => ({
      title: section.meta.description,
      collapse: section.meta.collapse,
      keys: Object.keys(section.dict ?? {}),
    })),
    expectedSections.map((section) => ({ ...section, collapse: true }))
  );
});

test("Config 解析结果保持 19 个互不重复的扁平配置键", () => {
  assert.ok(Config.list);
  const sectionKeys = Config.list.flatMap((section) =>
    Object.keys(section.dict ?? {})
  );
  const config = Config({});

  assert.equal(sectionKeys.length, 19);
  assert.equal(new Set(sectionKeys).size, 19);
  assert.deepEqual(Object.keys(config), sectionKeys);
  assert.equal(
    Object.values(config).some(
      (value) => value !== null && typeof value === "object"
    ),
    false
  );
});

test("Config 自定义值解析和精简后仍保持扁平结构", () => {
  const config = Config({
    ...Config({}),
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
