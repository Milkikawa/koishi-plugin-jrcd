import assert from "node:assert/strict";
import test from "node:test";

import {
  FORMAL_COMMAND_NAMES,
  normalizeCommandAliases,
  registerCommandAliases,
} from "../src/command-aliases";
import { Config, validateConfig } from "../src/config";

const aliasKeys = [
  "jrcdAliases",
  "bbcdAliases",
  "bayonetAliases",
  "longestAliases",
  "shortestAliases",
  "fencerAliases",
] as const;

const businessMessageKeys = [
  "longestRankingTitle",
  "shortestRankingTitle",
  "fencerRankingTitle",
  "lengthRankingEmptyMessage",
  "fencerRankingEmptyMessage",
  "lengthRankingNotParticipatedMessage",
  "fencerRankingZeroWinsMessage",
  "instantEqualMessage",
  "persistentEqualMessage",
  "bayonetLengthWinnerMessage",
  "bayonetWinnerMessage",
] as const;

const requiredSections = [
  { title: "每日结果", keys: ["seed"] },
  {
    title: "排行榜与数据保存",
    keys: ["enableRanking", "rankingDefaultLimit", "retentionDays"],
  },
  { title: "命令别名", keys: aliasKeys },
  { title: "排行榜与结果回复", keys: businessMessageKeys },
  {
    title: "比较结果回复",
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
    title: "男性每日结果",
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
    title: "女性每日结果",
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

const requiredConfigKeys = requiredSections.flatMap(({ keys }) => [...keys]);

function getSection(title: string) {
  assert.ok(Config.list);
  return Config.list.find((section) => {
    const description = section.meta.description;
    assert.ok(typeof description === "string", `${title} 分组描述必须是字符串`);
    return description.startsWith(title);
  });
}

test("Config Schema 保留正式发布分组、默认折叠和配置键归属", () => {
  assert.equal(Config.type, "intersect");
  assert.ok(Config.list);

  assert.ok(Config.list.every((section) => section.meta.collapse === true));
  for (const { title, keys } of requiredSections) {
    const section = getSection(title);
    assert.ok(section, `缺少 ${title} 分组`);
    for (const key of keys) {
      assert.ok(section.dict?.[key], `${key} 未归入 ${title} 分组`);
    }
  }

  const ranking = getSection("排行榜与数据保存");
  assert.ok(ranking);
  assert.ok(
    !ranking.meta.badges?.some((badge) => badge.text === "experimental"),
    "排行榜与数据保存分组不应显示 experimental badge"
  );
  const rankingDescription = ranking.meta.description;
  assert.equal(rankingDescription, "排行榜与数据保存");
  assert.doesNotMatch(
    rankingDescription,
    /experimental|实验性|灰测|真实 OneBot 小群试运行|启用前备份数据库/
  );
});

test("Config 默认值完整且保持扁平数据契约", () => {
  assert.ok(Config.list);
  const sectionKeys = Config.list.flatMap((section) =>
    Object.keys(section.dict ?? {})
  );
  const config = Config();

  assert.equal(config.enableRanking, false);
  assert.equal(config.rankingDefaultLimit, 10);
  assert.equal(config.retentionDays, 3);
  assert.deepEqual(
    aliasKeys.map((key) => config[key]),
    [
      ["今日长度"],
      ["比比长度"],
      ["拼刺刀"],
      ["今日长度榜"],
      ["今日杂鱼榜"],
      ["击剑王榜"],
    ]
  );
  assert.equal(config.longestRankingTitle, "本群今日最长榜");
  assert.equal(config.shortestRankingTitle, "本群今日最短榜");
  assert.equal(config.fencerRankingTitle, "本群今日击剑王榜");
  assert.equal(config.lengthRankingEmptyMessage, "本群今天还没有排行榜数据。");
  assert.equal(config.fencerRankingEmptyMessage, "本群今天还没有击剑胜者。");
  assert.equal(config.lengthRankingNotParticipatedMessage, "你今天尚未参与。");
  assert.equal(config.fencerRankingZeroWinsMessage, "你今天尚未击败其他用户。");
  assert.equal(config.instantEqualMessage, "今天平分秋色！");
  assert.equal(
    config.persistentEqualMessage,
    "等长？发送“拼刺刀”来一决雌雄吧~"
  );
  assert.equal(
    config.bayonetLengthWinnerMessage,
    "宣读🤺结果：是${winner}赢了~"
  );
  assert.equal(config.bayonetWinnerMessage, "宣读🤺结果：是${winner}赢了~");
  assert.deepEqual(
    [
      config.longerLargeGapMessage,
      config.longerMediumGapMessage,
      config.longerSmallGapMessage,
      config.shorterLargeGapMessage,
      config.shorterMediumGapMessage,
      config.shorterSmallGapMessage,
    ],
    [
      "好猛,试试强制让他受孕吧！！！(((o(*°▽°*)o)))",
      "不错的成绩,努力一下或许可以让他受孕哦..(〃w〃)",
      "还行,可以尝试一下(๑‾ ꇴ ‾๑)",
      "快逃!!!!!!!!(o(*°▽°*)o)",
      "胆大就上!胆小火速撤离!!!罒ω罒",
      "差的不多,富贵险中求一下(*°ｰ°)v?",
    ]
  );
  assert.deepEqual(
    [
      config.maleLengthVeryLarge,
      config.maleLengthLarge,
      config.maleLengthMedium,
      config.maleLengthSmall,
      config.maleLengthVerySmall,
      config.maleLengthZero,
    ],
    [
      "♂今天的牛~牛长度是${length}cm，我靠，让哥哥爽一爽吧！\n(((o(*°▽°*)o)))...",
      "♂今天的牛~牛长度是${length}cm，哦豁？听说你很勇哦？\n(✧◡✧)",
      "♂今天的牛~牛长度是${length}cm，小老弟不错啊，和哥哥一起玩会儿吗\n(〃∇〃)",
      "♂今天的牛~牛长度是${length}cm，还行，也不是不能接受\n(๑´ㅂ´๑)",
      "♂今天的牛~牛长度是${length}cm，啥啊？怎么这么小啊？\n(*°ｰ°)v",
      "♂今天的牛~牛长度是....今天你是女的啊？，算了算了\n︿(￣︶￣)︿",
    ]
  );
  assert.deepEqual(
    [
      config.femaleLengthVeryLarge,
      config.femaleLengthLarge,
      config.femaleLengthMedium,
      config.femaleLengthSmall,
      config.femaleLengthVerySmall,
      config.femaleLengthZero,
    ],
    [
      "♀今天的牛~牛长度是${length}cm，嘶哈嘶哈\n(((o(*°▽°*)o)))...",
      "♀今天的牛~牛长度是${length}cm，单是看到哥哥的长度就....\n(〃w〃)",
      "♀今天的牛~牛长度是${length}cm，也许我们今晚能做很多很多事情呢\n(〃∇〃)",
      "♀今天的牛~牛长度是${length}cm，可以让我一口吃掉吗\n罒ω罒",
      "♀今天的牛~牛长度是${length}cm，什么嘛，原来是可爱的小豆丁呀\n(*°ｰ°)v",
      "♀今天的牛~牛长度是....今天你是女孩子，小姐姐的派派可以让我摸摸吗\n(๑‾ ꇴ ‾๑)",
    ]
  );
  assert.equal(sectionKeys.length, new Set(sectionKeys).size);
  for (const key of requiredConfigKeys) {
    assert.ok(sectionKeys.includes(key), `Schema 缺少配置键 ${key}`);
    assert.ok(Object.hasOwn(config, key), `解析结果缺少配置键 ${key}`);
  }
  assert.ok(
    Object.values(config).every(
      (value) =>
        value === null ||
        typeof value !== "object" ||
        (Array.isArray(value) &&
          value.every((item) => typeof item === "string"))
    )
  );
  assert.ok(aliasKeys.every((key) => Array.isArray(config[key])));
});

test("Config 的默认别名数组不共享可变引用", () => {
  const first = Config();
  const second = Config();

  for (const key of aliasKeys) {
    assert.notStrictEqual(first[key], second[key], `${key} 共享了数组引用`);
  }
  first.jrcdAliases.push("临时别名");
  assert.deepEqual(second.jrcdAliases, ["今日长度"]);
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
    jrcdAliases: [" 看看长度 "],
    longestRankingTitle: "本群今日巨龙榜",
    longerLargeGapMessage: "custom-comparison",
    maleLengthLarge: "custom-male",
    femaleLengthZero: "custom-female",
  });

  assert.equal(config.seed, "custom-seed");
  assert.deepEqual(config.jrcdAliases, [" 看看长度 "]);
  assert.equal(config.longestRankingTitle, "本群今日巨龙榜");
  assert.equal(config.longerLargeGapMessage, "custom-comparison");
  assert.equal(config.maleLengthLarge, "custom-male");
  assert.equal(config.femaleLengthZero, "custom-female");
  assert.deepEqual(Config.simplify(config), {
    seed: "custom-seed",
    jrcdAliases: [" 看看长度 "],
    longestRankingTitle: "本群今日巨龙榜",
    longerLargeGapMessage: "custom-comparison",
    maleLengthLarge: "custom-male",
    femaleLengthZero: "custom-female",
  });
});

test("别名规范化返回副本，允许空数组且不修改配置", () => {
  const config = Config({
    ...Config(),
    jrcdAliases: ["  今日看看  ", "看看长度"],
    bbcdAliases: [],
  });
  const originalJrcdAliases = [...config.jrcdAliases];
  const normalized = normalizeCommandAliases(config);

  assert.deepEqual(normalized.jrcd, ["今日看看", "看看长度"]);
  assert.deepEqual(normalized.bbcd, []);
  assert.deepEqual(config.jrcdAliases, originalJrcdAliases);
  assert.notStrictEqual(normalized.jrcd, config.jrcdAliases);
});

test("别名校验拒绝空白、重复和正式命令冲突", () => {
  const base = Config();
  const invalidConfigs = [
    {
      config: { ...base, jrcdAliases: ["   "] },
      message: "命令别名不能为空白：jrcdAliases",
    },
    {
      config: { ...base, jrcdAliases: ["重复", " 重复 "] },
      message: "命令别名重复：重复（jrcdAliases 与 jrcdAliases）",
    },
    {
      config: { ...base, jrcdAliases: ["跨组"], bbcdAliases: [" 跨组 "] },
      message: "命令别名重复：跨组（jrcdAliases 与 bbcdAliases）",
    },
    {
      config: { ...base, jrcdAliases: ["Foo", "foo"] },
      message: "命令别名重复：foo（jrcdAliases 与 jrcdAliases）",
    },
    {
      config: { ...base, jrcdAliases: ["Foo"], bbcdAliases: [" foo "] },
      message: "命令别名重复：foo（jrcdAliases 与 bbcdAliases）",
    },
    {
      config: { ...base, fencerAliases: [FORMAL_COMMAND_NAMES.bayonet] },
      message: "命令别名与正式命令冲突：jrcd.bayonet",
    },
    {
      config: { ...base, jrcdAliases: ["Jrcd"] },
      message: "命令别名与正式命令冲突：Jrcd",
    },
    {
      config: { ...base, jrcdAliases: ["Foo_Bar"], bbcdAliases: ["foo-bar"] },
      message: "命令别名重复：foo-bar（jrcdAliases 与 bbcdAliases）",
    },
    {
      config: { ...base, jrcdAliases: ["JRCD.RANK"] },
      message: "命令别名与正式命令冲突：JRCD.RANK",
    },
  ];

  for (const { config, message } of invalidConfigs) {
    assert.throws(
      () => validateConfig(config),
      (error: unknown) =>
        error instanceof TypeError && error.message === message
    );
  }
});

test("批量注册 helper 使用规范化别名并跳过空数组", () => {
  const registered: string[][] = [];
  const config = Config({
    ...Config(),
    jrcdAliases: ["  今日看看  ", "看看长度"],
    bbcdAliases: [],
  });
  const normalized = registerCommandAliases(
    {
      jrcd: { alias: (...names) => registered.push(names) },
      bbcd: { alias: (...names) => registered.push(names) },
    },
    config
  );

  assert.deepEqual(registered, [["今日看看", "看看长度"]]);
  assert.deepEqual(normalized.jrcd, ["今日看看", "看看长度"]);
  assert.deepEqual(normalized.bbcd, []);
});
