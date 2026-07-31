import assert from "node:assert/strict";
import test from "node:test";
import type { Fragment } from "koishi";
import { Config as ConfigSchema, type Config } from "../src/config";

import type { JrcdGroupDailyMatchup } from "../src/models";
import {
  registerPersistentCommands,
  type PersistentCommandDependencies,
  type PersistentCommandRepository,
} from "../src/ranking-commands";
import { normalizeReply, assertTextOnly } from "./fragment";

const config = {
  ...ConfigSchema(),
  seed: "ranking-seed",

  enableRanking: true,
  rankingDefaultLimit: 10,
  retentionDays: 3,
  longerLargeGapMessage: "longer-large",
  longerMediumGapMessage: "longer-medium",
  longerSmallGapMessage: "longer-small",
  shorterLargeGapMessage: "shorter-large",
  shorterMediumGapMessage: "shorter-medium",
  shorterSmallGapMessage: "shorter-small",
  maleLengthVeryLarge: "male-${length}",
  maleLengthLarge: "male-${length}",
  maleLengthMedium: "male-${length}",
  maleLengthSmall: "male-${length}",
  maleLengthVerySmall: "male-${length}",
  maleLengthZero: "male-${length}",
  femaleLengthVeryLarge: "female-${length}",
  femaleLengthLarge: "female-${length}",
  femaleLengthMedium: "female-${length}",
  femaleLengthSmall: "female-${length}",
  femaleLengthVerySmall: "female-${length}",
  femaleLengthZero: "female-${length}",
} as Config;

type Action = (argv: { session?: any }, target?: unknown) => Promise<unknown>;

class FakeContext {
  commands: Array<{
    declaration: string;
    aliases: string[];
    action?: Action;
  }> = [];

  command(declaration: string): any {
    const captured: (typeof this.commands)[number] = {
      declaration,
      aliases: [],
    };
    this.commands.push(captured);
    return {
      alias: (...aliases: string[]) => {
        captured.aliases.push(...aliases);
        return this.commandBuilder(captured);
      },
      action: (action: Action) => {
        captured.action = action;
        return this.commandBuilder(captured);
      },
    };
  }

  private commandBuilder(captured: (typeof this.commands)[number]): any {
    return {
      alias: (...aliases: string[]) => {
        captured.aliases.push(...aliases);
        return this.commandBuilder(captured);
      },
      action: (action: Action) => {
        captured.action = action;
        return this.commandBuilder(captured);
      },
    };
  }
}

class FakeRepository implements PersistentCommandRepository {
  transactionCalls = 0;
  dailyCalls: any[] = [];
  participationCalls: any[] = [];
  matchupCalls: any[] = [];
  getMatchupCalls: any[] = [];
  resolveCalls: any[] = [];
  persisted = new Map<string, { length: number; style: "male" | "female" }>();
  matchup?: JrcdGroupDailyMatchup;
  resolved?: JrcdGroupDailyMatchup;
  participants: any[] = [];
  results: any[] = [];
  matchups: any[] = [];
  failParticipationUserId?: string;

  async withTransaction<T>(
    callback: (repository: PersistentCommandRepository) => Promise<T>
  ): Promise<T> {
    this.transactionCalls++;
    return callback(this);
  }

  async getDailyResults(): Promise<any[]> {
    return this.results;
  }

  async getDailyResultsByUserIds(
    _platform: string,
    _dayKey: string,
    userIds: string[]
  ): Promise<any[]> {
    const selected = new Set(userIds);
    return this.results.filter((result) => selected.has(result.userId));
  }

  async getGroupDailyParticipants(): Promise<any[]> {
    return this.participants;
  }

  async getGroupDailyMatchups(): Promise<any[]> {
    return this.matchups;
  }

  async getOrCreateDailyResult(candidate: any): Promise<any> {
    this.dailyCalls.push(candidate);
    return { ...candidate, ...(this.persisted.get(candidate.userId) ?? {}) };
  }

  async ensureParticipation(key: any, firstSeenAt?: Date): Promise<any> {
    this.participationCalls.push({ key, firstSeenAt });
    if (key.userId === this.failParticipationUserId) {
      throw new Error("participation failure");
    }
    return { ...key, firstSeenAt };
  }

  async ensureMatchup(candidate: any): Promise<any> {
    this.matchupCalls.push(candidate);
    return (
      this.matchup ?? {
        ...candidate,
        userLowId: candidate.userAId,
        userHighId: candidate.userBId,
        winnerUserId: null,
        resolutionType: null,
        resolvedAt: null,
      }
    );
  }

  async getMatchup(key: any): Promise<any> {
    this.getMatchupCalls.push(key);
    return this.matchup;
  }

  async resolveBayonetMatchup(
    key: any,
    winnerUserId: string,
    resolvedAt?: Date
  ): Promise<any> {
    this.resolveCalls.push({ key, winnerUserId, resolvedAt });
    return (
      this.resolved ?? {
        platform: key.platform,
        scopeId: key.scopeId,
        dayKey: key.dayKey,
        userLowId: "a",
        userHighId: "b",
        winnerUserId,
        resolutionType: "bayonet",
        firstComparedAt: resolvedAt,
        resolvedAt,
      }
    );
  }
}

class TransactionalFake implements PersistentCommandRepository {
  dailyRecords: any[] = [];
  participationRecords: any[] = [];
  matchupRecords: any[] = [];
  failParticipation = false;
  failMatchup = false;

  async withTransaction<T>(
    callback: (repository: PersistentCommandRepository) => Promise<T>
  ): Promise<T> {
    const snapshot = structuredClone({
      dailyRecords: this.dailyRecords,
      participationRecords: this.participationRecords,
      matchupRecords: this.matchupRecords,
    });
    try {
      return await callback(this);
    } catch (error) {
      this.dailyRecords = snapshot.dailyRecords;
      this.participationRecords = snapshot.participationRecords;
      this.matchupRecords = snapshot.matchupRecords;
      throw error;
    }
  }

  async getOrCreateDailyResult(candidate: any): Promise<any> {
    const existing = this.dailyRecords.find(
      (record) =>
        record.platform === candidate.platform &&
        record.dayKey === candidate.dayKey &&
        record.userId === candidate.userId
    );
    if (existing) return existing;
    const record = structuredClone(candidate);
    this.dailyRecords.push(record);
    return record;
  }

  async ensureParticipation(key: any, firstSeenAt?: Date): Promise<any> {
    const existing = this.participationRecords.find(
      (record) =>
        record.platform === key.platform &&
        record.scopeId === key.scopeId &&
        record.dayKey === key.dayKey &&
        record.userId === key.userId
    );
    if (existing) return existing;
    const record = { ...structuredClone(key), firstSeenAt };
    this.participationRecords.push(record);
    if (this.failParticipation) throw new Error("participation failure");
    return record;
  }

  async ensureMatchup(candidate: any): Promise<any> {
    const [userLowId, userHighId] = [
      candidate.userAId,
      candidate.userBId,
    ].sort();
    const record = {
      platform: candidate.platform,
      scopeId: candidate.scopeId,
      dayKey: candidate.dayKey,
      userLowId,
      userHighId,
      winnerUserId: null,
      resolutionType: null,
      firstComparedAt: candidate.firstComparedAt,
      resolvedAt: null,
    };
    this.matchupRecords.push(record);
    if (this.failMatchup) throw new Error("matchup failure");
    return record;
  }

  async getMatchup(): Promise<any> {
    return this.matchupRecords[0];
  }

  async resolveBayonetMatchup(): Promise<any> {
    return undefined;
  }

  async getDailyResults(platform: string, dayKey: string): Promise<any[]> {
    return this.dailyRecords.filter(
      (record) => record.platform === platform && record.dayKey === dayKey
    );
  }

  async getDailyResultsByUserIds(
    platform: string,
    dayKey: string,
    userIds: string[]
  ): Promise<any[]> {
    const selected = new Set(userIds);
    return this.dailyRecords.filter(
      (record) =>
        record.platform === platform &&
        record.dayKey === dayKey &&
        selected.has(record.userId)
    );
  }

  async getGroupDailyParticipants(
    platform: string,
    scopeId: string,
    dayKey: string
  ): Promise<any[]> {
    return this.participationRecords.filter(
      (record) =>
        record.platform === platform &&
        record.scopeId === scopeId &&
        record.dayKey === dayKey
    );
  }

  async getGroupDailyMatchups(
    platform: string,
    scopeId: string,
    dayKey: string
  ): Promise<any[]> {
    return this.matchupRecords.filter(
      (record) =>
        record.platform === platform &&
        record.scopeId === scopeId &&
        record.dayKey === dayKey
    );
  }
}

type SetupResult<T extends PersistentCommandRepository> = {
  context: FakeContext;
  repository: T;
  jrcd: Action;
  bbcd: Action;
  bayonet: Action;
  longest: Action;
  shortest: Action;
  fencer: Action;
};

function setup(): SetupResult<FakeRepository>;
function setup<T extends PersistentCommandRepository>(
  repository: T,
  currentConfig?: Config,
  dependencies?: PersistentCommandDependencies
): SetupResult<T>;
function setup(
  repository: PersistentCommandRepository = new FakeRepository(),
  currentConfig: Config = config,
  dependencies: PersistentCommandDependencies = {}
): SetupResult<PersistentCommandRepository> {
  const context = new FakeContext();
  registerPersistentCommands(
    context as never,
    currentConfig,
    repository,
    dependencies
  );
  const actions = context.commands.map((command) => command.action!);
  return {
    context,
    repository,
    jrcd: actions[0],
    bbcd: actions[1],
    bayonet: actions[2],
    longest: actions[3],
    shortest: actions[4],
    fencer: actions[5],
  };
}

const groupSession = {
  platform: "mock",
  userId: "a",
  isDirect: false,
  guildId: "group",
};

function createCountingBot(
  response:
    | unknown
    | ((guildId: string, callCount: number) => unknown | Promise<unknown>)
) {
  const calls: string[] = [];
  return {
    calls,
    async getGuildMemberList(guildId: string) {
      calls.push(guildId);
      return typeof response === "function"
        ? response(guildId, calls.length)
        : response;
    },
  };
}

function participant(userId: string) {
  return {
    platform: "mock",
    scopeId: "group",
    dayKey: "today",
    userId,
    firstSeenAt: new Date(),
  };
}

const directSession = { platform: "mock", userId: "a", isDirect: true };
const directSessionWithoutIsDirect = {
  platform: "mock",
  userId: "a",
  channelId: "private-channel",
};

function dailyResult(userId: string, length: number) {
  return {
    platform: "mock",
    dayKey: "2026-07-29",
    userId,
    length,
    style: "male" as const,
    createdAt: new Date(),
  };
}

function pendingMatchup(): JrcdGroupDailyMatchup {
  return {
    platform: "mock",
    scopeId: "group",
    dayKey: "2026-07-29",
    userLowId: "a",
    userHighId: "b",
    winnerUserId: null,
    resolutionType: null,
    firstComparedAt: new Date(),
    resolvedAt: null,
  };
}

function assertMentionFree(reply: unknown): void {
  assertTextOnly(reply as Fragment);
}

function getBodyText(reply: unknown): string {
  return normalizeReply(reply as Fragment)
    .filter((element) => element.type === "text")
    .map((element) => String(element.attrs.content ?? ""))
    .join("");
}

function assertCallerMention(
  reply: unknown,
  callerUserId: string,
  forbiddenUserIds: string[] = []
): void {
  const elements = normalizeReply(reply as Fragment);
  const mentions = elements.filter((element) => element.type === "at");
  assert.equal(mentions.length, 1, "调用人应恰好被 mention 一次");
  assert.equal(mentions[0]?.attrs.id, callerUserId);
  for (const forbiddenUserId of forbiddenUserIds) {
    assert.equal(
      mentions.some((element) => element.attrs.id === forbiddenUserId),
      false
    );
  }
  assert.ok(elements.some((element) => element.type === "text"));
  assert.ok(
    elements.every(
      (element) => element.type === "at" || element.type === "text"
    )
  );
}

test("now 注入跨上海午夜生成不同 dayKey，且已保存 length/style 不随 seed 改变", async () => {
  const repository = new TransactionalFake();
  const beforeMidnight = new Date("2026-07-29T15:59:59.999Z");
  const afterMidnight = new Date("2026-07-29T16:00:00.000Z");
  const seedAConfig = { ...config, seed: "seed-A" };
  const seedBConfig = { ...config, seed: "seed-B" };

  const before = setup(repository, seedAConfig, { now: () => beforeMidnight });
  await before.jrcd({ session: directSession });
  assert.equal(repository.dailyRecords[0].dayKey, "2026-07-29");
  const authoritative = {
    length: repository.dailyRecords[0].length,
    style: repository.dailyRecords[0].style,
  };

  const reread = setup(repository, seedBConfig, { now: () => beforeMidnight });
  await reread.jrcd({ session: directSession });
  assert.equal(repository.dailyRecords.length, 1);
  assert.deepEqual(
    {
      length: repository.dailyRecords[0].length,
      style: repository.dailyRecords[0].style,
    },
    authoritative
  );

  const nextDay = setup(repository, seedBConfig, { now: () => afterMidnight });
  await nextDay.jrcd({ session: directSession });
  assert.equal(repository.dailyRecords.length, 2);
  assert.deepEqual(
    repository.dailyRecords.map(({ dayKey }) => dayKey),
    ["2026-07-29", "2026-07-30"]
  );
});

test("持久化模式六命令接入自定义多别名和空数组", () => {
  const { context } = setup(new FakeRepository(), {
    ...config,
    jrcdAliases: ["每日正文", " 今日一测 "],
    bbcdAliases: [],
    bayonetAliases: ["决一胜负", "再拼一次"],
    longestAliases: ["长榜一", "长榜二"],
    shortestAliases: [],
    fencerAliases: ["剑王榜"],
  });
  assert.deepEqual(
    context.commands.map(({ declaration, aliases }) => ({
      declaration,
      aliases,
    })),
    [
      { declaration: "jrcd", aliases: ["每日正文", "今日一测"] },
      { declaration: "bbcd <target:user>", aliases: [] },
      {
        declaration: "jrcd.bayonet <target:user>",
        aliases: ["决一胜负", "再拼一次"],
      },
      {
        declaration: "jrcd.rank.longest [count:number]",
        aliases: ["长榜一", "长榜二"],
      },
      { declaration: "jrcd.rank.shortest [count:number]", aliases: [] },
      { declaration: "jrcd.rank.fencer [count:number]", aliases: ["剑王榜"] },
    ]
  );
});

test("排行榜提前返回与空榜不调用成员 API，并使用配置空榜文案", async () => {
  const current = setup(new FakeRepository(), {
    ...config,
    lengthRankingEmptyMessage: "长度空榜",
    fencerRankingEmptyMessage: "击剑空榜",
  });
  const bot = createCountingBot({ data: [] });
  const session = { ...groupSession, bot };

  assert.match(
    String(await current.longest({ session: directSession })),
    /群聊/
  );
  assert.match(String(await current.longest({ session }, 0)), /1 到 30/);
  assert.match(String(await current.longest({ session }, 1.5)), /整数/);
  assertTextOnly((await current.longest({ session })) as Fragment, "长度空榜");
  assertTextOnly((await current.shortest({ session })) as Fragment, "长度空榜");
  assertTextOnly((await current.fencer({ session })) as Fragment, "击剑空榜");
  assert.equal(bot.calls.length, 0);
});

test("三榜非空每次只查一次、无缓存并以 nick/name/id 三级降级", async () => {
  const current = setup(new FakeRepository(), {
    ...config,
    longestRankingTitle: "最长标题",
    shortestRankingTitle: "最短标题",
    fencerRankingTitle: "击剑标题",
  });
  current.repository.participants = [
    participant("nick-user"),
    participant("name-user"),
    participant("id-user"),
  ];
  current.repository.results = [
    { platform: "mock", dayKey: "today", userId: "nick-user", length: 30 },
    { platform: "mock", dayKey: "today", userId: "name-user", length: 20 },
    { platform: "mock", dayKey: "today", userId: "id-user", length: 10 },
  ];
  current.repository.matchups = [
    {
      platform: "mock",
      scopeId: "group",
      dayKey: "today",
      userLowId: "name-user",
      userHighId: "nick-user",
      winnerUserId: "nick-user",
      resolutionType: "length",
      firstComparedAt: new Date(),
      resolvedAt: new Date(),
    },
  ];
  const bot = createCountingBot({
    data: [
      { nick: "  群名片  ", user: { id: "nick-user", name: "被遮盖名称" } },
      { nick: "   ", user: { id: "name-user", name: "  用户名称  " } },
      { nick: "", user: { id: "id-user", name: "   " } },
      { nick: "错误键", user: { name: "没有 id" } },
    ],
    next: "不得消费的分页游标",
  });
  const session = { ...groupSession, userId: "nick-user", bot };

  const longest = await current.longest({ session }, 3);
  assert.equal(bot.calls.length, 1);
  const shortest = await current.shortest({ session }, 3);
  assert.equal(bot.calls.length, 2);
  const fencer = await current.fencer({ session }, 3);
  assert.equal(bot.calls.length, 3);
  assert.deepEqual(bot.calls, ["group", "group", "group"]);

  const lengthText = JSON.stringify([longest, shortest]);
  assert.match(lengthText, /最长标题/);
  assert.match(lengthText, /最短标题/);
  assert.match(lengthText, /群名片/);
  assert.match(lengthText, /用户名称/);
  assert.match(lengthText, /id-user/);
  assert.doesNotMatch(lengthText, /被遮盖名称/);
  assert.match(JSON.stringify(fencer), /击剑标题/);
  for (const reply of [longest, shortest, fencer]) assertMentionFree(reply);

  const repeatedBot = createCountingBot({ data: [] });
  const repeatedSession = {
    ...groupSession,
    userId: "nick-user",
    bot: repeatedBot,
  };
  await current.longest({ session: repeatedSession }, 3);
  await current.longest({ session: repeatedSession }, 3);
  assert.equal(
    repeatedBot.calls.length,
    2,
    "连续两次执行必须累计查询两次，不能缓存"
  );
});

test("成员查询 reject、异常数据、缺 guildId/API 均回退纯文本 ID", async () => {
  const current = setup();
  current.repository.participants = [participant("a"), participant("b")];
  current.repository.results = [
    { platform: "mock", dayKey: "today", userId: "a", length: 20 },
    { platform: "mock", dayKey: "today", userId: "b", length: 10 },
  ];

  const rejectingBot = createCountingBot(() =>
    Promise.reject(new Error("失败"))
  );
  const rejected = await current.longest({
    session: { ...groupSession, bot: rejectingBot },
  });
  assert.equal(rejectingBot.calls.length, 1);
  assert.match(JSON.stringify(rejected), /a/);
  assert.match(JSON.stringify(rejected), /b/);

  const malformedBot = createCountingBot({ data: { not: "an array" } });
  const malformed = await current.longest({
    session: { ...groupSession, bot: malformedBot },
  });
  assert.equal(malformedBot.calls.length, 1);
  assert.match(JSON.stringify(malformed), /a/);

  const missingGuildBot = createCountingBot({ data: [] });
  const missingGuild = await current.longest({
    session: {
      ...groupSession,
      guildId: undefined,
      channelId: "scope-only",
      event: { channel: { type: 0 } },
      bot: missingGuildBot,
    },
  });
  assert.equal(missingGuildBot.calls.length, 0);
  assert.match(JSON.stringify(missingGuild), /a/);

  const missingApi = await current.longest({
    session: { ...groupSession, bot: {} },
  });
  assert.match(JSON.stringify(missingApi), /a/);
  for (const reply of [rejected, malformed, missingGuild, missingApi]) {
    assertMentionFree(reply);
  }
});

test("榜外调用者行复用同一成员 Map，footer 空字符串不追加", async () => {
  const current = setup(new FakeRepository(), {
    ...config,
    lengthRankingNotParticipatedMessage: "",
    fencerRankingZeroWinsMessage: "",
  });
  current.repository.participants = [
    participant("top"),
    participant("middle"),
    participant("caller"),
  ];
  current.repository.results = [
    { platform: "mock", dayKey: "today", userId: "top", length: 30 },
    { platform: "mock", dayKey: "today", userId: "middle", length: 20 },
    { platform: "mock", dayKey: "today", userId: "caller", length: 10 },
  ];
  current.repository.matchups = [
    {
      platform: "mock",
      scopeId: "group",
      dayKey: "today",
      userLowId: "middle",
      userHighId: "top",
      winnerUserId: "top",
      resolutionType: "length",
      firstComparedAt: new Date(),
      resolvedAt: new Date(),
    },
  ];
  const bot = createCountingBot({
    data: [
      { nick: "榜首", user: { id: "top", name: "top name" } },
      { nick: "调用者", user: { id: "caller", name: "caller name" } },
    ],
  });
  const session = { ...groupSession, userId: "caller", bot };

  const lengthReply = await current.longest({ session }, 1);
  assert.equal(bot.calls.length, 1);
  const lengthText = JSON.stringify(lengthReply);
  assert.match(lengthText, /1\. 榜首 30cm/);
  assert.match(lengthText, /3\. 调用者 10cm ⭐/);
  assert.doesNotMatch(lengthText, /尚未参与/);

  const fencerReply = await current.fencer({ session }, 1);
  assert.equal(bot.calls.length, 2);
  assert.doesNotMatch(JSON.stringify(fencerReply), /尚未击败/);
  assertMentionFree(lengthReply);
  assertMentionFree(fencerReply);
});

test("jrcd 使用持久化权威结果，群聊参与而私聊只保存", async () => {
  const group = setup();
  group.repository.persisted.set("a", { length: 29, style: "male" });
  const reply = await group.jrcd({ session: groupSession });
  assert.equal(
    normalizeReply(reply as Fragment)
      .filter((element) => element.type === "text")
      .map((element) => String(element.attrs.content ?? ""))
      .join(""),
    "male-29"
  );
  assertCallerMention(reply, "a");
  assert.equal(group.repository.dailyCalls.length, 1);
  assert.equal(group.repository.participationCalls.length, 1);
  assert.equal(group.repository.transactionCalls, 1);

  const direct = setup();
  await direct.jrcd({ session: directSession });
  assert.equal(direct.repository.dailyCalls.length, 1);
  assert.equal(direct.repository.participationCalls.length, 0);

  const undefinedDirect = setup();
  await undefinedDirect.jrcd({ session: directSessionWithoutIsDirect });
  assert.equal(undefinedDirect.repository.dailyCalls.length, 1);
  assert.equal(undefinedDirect.repository.participationCalls.length, 0);
  assert.equal(undefinedDirect.repository.transactionCalls, 0);
});

test("bbcd 群聊持久化双方参与并把等长/不等长权威长度传给 matchup", async () => {
  for (const [aLength, bLength] of [
    [12, 12],
    [20, 8],
  ]) {
    const current = setup();
    current.repository.persisted.set("a", { length: aLength, style: "male" });
    current.repository.persisted.set("b", { length: bLength, style: "female" });
    const reply = await current.bbcd({ session: groupSession }, "mock:b");
    const text = getBodyText(reply);
    assert.match(text, /你/);
    assert.match(text, /对方/);
    assertCallerMention(reply, "a", ["b"]);
    assert.equal(current.repository.participationCalls.length, 2);
    assert.equal(current.repository.matchupCalls.length, 1);
    assert.equal(current.repository.matchupCalls[0].userALength, aLength);
    assert.equal(current.repository.matchupCalls[0].userBLength, bLength);
    assert.equal(current.repository.transactionCalls, 1);
    if (aLength === bLength) {
      assert.match(JSON.stringify(reply), /拼刺刀/);
    }
  }
});

test("配置文案与外部显示名中的消息标记始终归一化为纯文本", async () => {
  const malicious =
    '恶意<at id="victim"/><img src="x"/><execute>boom</execute>';
  const maliciousConfig = {
    ...config,
    maleLengthVeryLarge: malicious,
    maleLengthLarge: malicious,
    maleLengthMedium: malicious,
    maleLengthSmall: malicious,
    maleLengthVerySmall: malicious,
    maleLengthZero: malicious,
    femaleLengthVeryLarge: malicious,
    femaleLengthLarge: malicious,
    femaleLengthMedium: malicious,
    femaleLengthSmall: malicious,
    femaleLengthVerySmall: malicious,
    femaleLengthZero: malicious,
    instantEqualMessage: malicious,
    persistentEqualMessage: malicious,
    longerLargeGapMessage: malicious,
    longerMediumGapMessage: malicious,
    longerSmallGapMessage: malicious,
    shorterLargeGapMessage: malicious,
    shorterMediumGapMessage: malicious,
    shorterSmallGapMessage: malicious,
    bayonetWinnerMessage: `胜者=\${winner};${malicious}`,
    bayonetLengthWinnerMessage: `胜者=\${winner};${malicious}`,
    longestRankingTitle: malicious,
    shortestRankingTitle: malicious,
    fencerRankingTitle: malicious,
    lengthRankingEmptyMessage: malicious,
    fencerRankingEmptyMessage: malicious,
    lengthRankingNotParticipatedMessage: malicious,
    fencerRankingZeroWinsMessage: malicious,
  };
  const current = setup(new FakeRepository(), maliciousConfig);

  current.repository.persisted.set("a", { length: 12, style: "male" });
  current.repository.persisted.set("b", { length: 12, style: "female" });
  const jrcdReply = await current.jrcd({ session: groupSession });
  const equalReply = await current.bbcd({ session: groupSession }, "mock:b");

  current.repository.persisted.set("b", { length: 3, style: "female" });
  const normalReply = await current.bbcd({ session: groupSession }, "mock:b");

  current.repository.matchup = {
    ...pendingMatchup(),
    winnerUserId: "a",
    resolutionType: "bayonet",
    resolvedAt: new Date(),
  };
  const bayonetReply = await current.bayonet(
    { session: groupSession },
    "mock:b"
  );

  const emptyLengthReply = await current.longest({ session: groupSession });
  const emptyShortestReply = await current.shortest({ session: groupSession });
  const emptyFencerReply = await current.fencer({ session: groupSession });

  current.repository.participants = [participant("malicious-user")];
  current.repository.results = [
    { platform: "mock", dayKey: "today", userId: "malicious-user", length: 30 },
  ];
  current.repository.matchups = [
    {
      platform: "mock",
      scopeId: "group",
      dayKey: "today",
      userLowId: "malicious-user",
      userHighId: "other",
      winnerUserId: "malicious-user",
      resolutionType: "length",
      firstComparedAt: new Date(),
      resolvedAt: new Date(),
    },
  ];
  const bot = createCountingBot({
    data: [
      { nick: malicious, user: { id: "malicious-user", name: "fallback" } },
    ],
  });
  const rankingSession = { ...groupSession, userId: "caller", bot };
  const nonEmptyLengthReply = await current.longest({
    session: rankingSession,
  });
  const nonEmptyShortestReply = await current.shortest({
    session: rankingSession,
  });
  const nonEmptyFencerReply = await current.fencer({ session: rankingSession });

  for (const reply of [jrcdReply, equalReply, normalReply, bayonetReply]) {
    assertCallerMention(reply, "a", ["b", "victim"]);
  }
  for (const reply of [
    emptyLengthReply,
    emptyShortestReply,
    emptyFencerReply,
    nonEmptyLengthReply,
    nonEmptyShortestReply,
    nonEmptyFencerReply,
  ]) {
    assertMentionFree(reply);
  }
  for (const reply of [
    jrcdReply,
    equalReply,
    normalReply,
    bayonetReply,
    emptyLengthReply,
    emptyShortestReply,
    emptyFencerReply,
    nonEmptyLengthReply,
    nonEmptyShortestReply,
    nonEmptyFencerReply,
  ]) {
    const text = getBodyText(reply);
    assert.match(text, /<at id="victim"\/>/);
    assert.match(text, /<img src="x"\/>/);
    assert.match(text, /<execute>boom<\/execute>/);
  }
});

test("jrcd participation 失败时深度事务快照回滚全部数组状态", async () => {
  const repository = new TransactionalFake();
  repository.failParticipation = true;
  const current = setup(repository);
  await assert.rejects(
    current.jrcd({ session: groupSession }),
    /participation failure/
  );
  assert.deepEqual(repository.dailyRecords, []);
  assert.deepEqual(repository.participationRecords, []);
  assert.deepEqual(repository.matchupRecords, []);
});

test("bbcd matchup 失败时深度事务快照回滚日结果、参与和 matchup", async () => {
  const repository = new TransactionalFake();
  repository.failMatchup = true;
  const current = setup(repository);
  await assert.rejects(
    current.bbcd({ session: groupSession }, "mock:b"),
    /matchup failure/
  );
  assert.deepEqual(repository.dailyRecords, []);
  assert.deepEqual(repository.participationRecords, []);
  assert.deepEqual(repository.matchupRecords, []);
});

test("bbcd 私聊仍按持久化结果回复但不写 participation/matchup，并拒绝自比较", async () => {
  const current = setup();
  current.repository.persisted.set("a", { length: 3, style: "male" });
  current.repository.persisted.set("b", { length: 22, style: "female" });
  const reply = await current.bbcd({ session: directSession }, "mock:b");
  const text = getBodyText(reply);
  assert.match(text, /你/);
  assert.match(text, /对方/);
  assertCallerMention(reply, "a", ["b"]);
  assert.equal(current.repository.dailyCalls.length, 2);
  assert.equal(current.repository.participationCalls.length, 0);
  assert.equal(current.repository.matchupCalls.length, 0);
  assert.equal(
    await current.bbcd({ session: directSession }, "mock:a"),
    "不能和自己比较。"
  );

  const undefinedDirect = setup();
  const undefinedReply = await undefinedDirect.bbcd(
    { session: directSessionWithoutIsDirect },
    "mock:b"
  );
  assertCallerMention(undefinedReply, "a", ["b"]);

  assert.equal(undefinedDirect.repository.participationCalls.length, 0);
  assert.equal(undefinedDirect.repository.matchupCalls.length, 0);
  assert.equal(undefinedDirect.repository.transactionCalls, 0);
  assert.doesNotMatch(JSON.stringify(undefinedReply), /拼刺刀/);
});

test("拼刺刀处理无记录、跨平台与自配对", async () => {
  const current = setup();
  assert.match(
    String(await current.bayonet({ session: groupSession }, "mock:b")),
    /先使用 bbcd/
  );
  assert.equal(
    await current.bayonet({ session: groupSession }, "other:b"),
    "暂不支持跨平台拼刺刀。"
  );
  assert.equal(
    await current.bayonet({ session: groupSession }, "mock:a"),
    "不能和自己拼刺刀。"
  );
  assert.equal(
    await current.bayonet({ session: directSessionWithoutIsDirect }, "mock:b"),
    "拼刺刀只能在群聊中使用。"
  );
  assert.equal(current.repository.resolveCalls.length, 0);
});

test("拼刺刀已有长度胜者按配置渲染你/对方且不重抽", async () => {
  for (const [winnerUserId, winner] of [
    ["a", "你"],
    ["b", "对方"],
  ] as const) {
    const current = setup(new FakeRepository(), {
      ...config,
      bayonetLengthWinnerMessage: "长度赢家=${winner};${winner}",
    });
    current.repository.matchup = {
      ...pendingMatchup(),
      winnerUserId,
      resolutionType: "length",
      resolvedAt: new Date(),
    };
    const reply = await current.bayonet({ session: groupSession }, "mock:b");
    assertCallerMention(reply, "a", ["b"]);
    assert.equal(current.repository.resolveCalls.length, 0);
  }
});

test("拼刺刀拒绝缺失、不等长或残留已决元数据的异常待决记录", async () => {
  const cases = [
    {
      matchup: pendingMatchup(),
      results: [dailyResult("a", 12)],
    },
    {
      matchup: pendingMatchup(),
      results: [dailyResult("a", 20), dailyResult("b", 8)],
    },
    {
      matchup: {
        ...pendingMatchup(),
        resolutionType: "length" as const,
        resolvedAt: new Date(),
      },
      results: [dailyResult("a", 12), dailyResult("b", 12)],
    },
  ];
  for (const { matchup, results } of cases) {
    const current = setup();
    current.repository.matchup = matchup;
    current.repository.results = results;
    const reply = await current.bayonet({ session: groupSession }, "mock:b");
    assert.match(String(reply), /不是有效的等长待决记录/);
    assert.equal(current.repository.resolveCalls.length, 0);
  }
});

test("新拼刺刀决胜按权威赢家和配置渲染你/对方", async () => {
  for (const [winnerUserId, winner] of [
    ["a", "你"],
    ["b", "对方"],
  ] as const) {
    const current = setup(new FakeRepository(), {
      ...config,
      bayonetWinnerMessage: "刺刀赢家=${winner}",
    });
    current.repository.matchup = pendingMatchup();
    current.repository.results = [dailyResult("a", 12), dailyResult("b", 12)];
    current.repository.resolved = {
      ...pendingMatchup(),
      winnerUserId,
      resolutionType: "bayonet",
      resolvedAt: new Date(),
    };
    const reply = await current.bayonet({ session: groupSession }, "mock:b");
    assert.equal(current.repository.resolveCalls.length, 1);
    assert.ok(
      ["a", "b"].includes(current.repository.resolveCalls[0].winnerUserId)
    );
    assertCallerMention(reply, "a", ["b"]);
  }
});
