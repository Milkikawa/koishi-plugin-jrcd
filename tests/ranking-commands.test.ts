import assert from "node:assert/strict";
import test from "node:test";

import type { Config } from "../src/config";
import type { JrcdGroupDailyMatchup } from "../src/models";
import {
  registerPersistentCommands,
  type PersistentCommandDependencies,
  type PersistentCommandRepository,
} from "../src/ranking-commands";

const config = {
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
    const captured = { declaration, aliases: [] as string[] };
    this.commands.push(captured);
    return {
      alias: (alias: string) => {
        captured.aliases.push(alias);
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
      alias: (alias: string) => {
        captured.aliases.push(alias);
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

function setup<T extends PersistentCommandRepository = FakeRepository>(
  repository: T = new FakeRepository() as T,
  currentConfig = config,
  dependencies: PersistentCommandDependencies = {}
) {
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

test("持久化模式注册 jrcd、bbcd 与独立拼刺刀命令", () => {
  const { context } = setup();
  assert.deepEqual(
    context.commands.map(({ declaration, aliases }) => ({
      declaration,
      aliases,
    })),
    [
      { declaration: "jrcd", aliases: ["今日长度"] },
      { declaration: "bbcd <target:user>", aliases: ["比比长度"] },
      { declaration: "jrcd.bayonet <target:user>", aliases: ["拼刺刀"] },
      { declaration: "jrcd.rank.longest [count:number]", aliases: ["最长榜"] },
      { declaration: "jrcd.rank.shortest [count:number]", aliases: ["最短榜"] },
      { declaration: "jrcd.rank.fencer [count:number]", aliases: ["击剑王榜"] },
    ]
  );
});

test("排行榜处理私聊、无效 count、空榜与核心输出", async () => {
  const current = setup();
  assert.match(
    String(await current.longest({ session: directSession })),
    /群聊/
  );
  assert.match(
    String(await current.longest({ session: groupSession }, 0)),
    /1 到 30/
  );
  assert.match(
    String(await current.longest({ session: groupSession }, 1.5)),
    /整数/
  );
  assert.match(
    String(await current.longest({ session: groupSession })),
    /没有排行榜数据/
  );

  const now = new Date();
  current.repository.participants = [
    {
      platform: "mock",
      scopeId: "group",
      dayKey: "today",
      userId: "a",
      firstSeenAt: now,
    },
    {
      platform: "mock",
      scopeId: "group",
      dayKey: "today",
      userId: "b",
      firstSeenAt: now,
    },
  ];
  current.repository.results = [
    { platform: "mock", dayKey: "today", userId: "a", length: 20 },
    { platform: "mock", dayKey: "today", userId: "b", length: 10 },
  ];
  const reply = JSON.stringify(
    await current.longest({ session: groupSession }, 1)
  );
  assert.match(reply, /本群今日最长榜/);
  assert.match(reply, /20cm/);
  assert.match(reply, /⭐/);

  const outsiderSession = { ...groupSession, userId: "outsider" };
  const outsiderLengthReply = JSON.stringify(
    await current.longest({ session: outsiderSession }, 1)
  );
  assert.match(outsiderLengthReply, /本群今日最长榜/);
  assert.match(outsiderLengthReply, /你今天尚未参与/);
  current.repository.matchups = [
    {
      platform: "mock",
      scopeId: "group",
      dayKey: "today",
      userLowId: "a",
      userHighId: "b",
      winnerUserId: "b",
      resolutionType: "length",
      firstComparedAt: now,
      resolvedAt: now,
    },
  ];
  const zeroWinFencerReply = JSON.stringify(
    await current.fencer({ session: groupSession }, 1)
  );
  assert.match(zeroWinFencerReply, /本群今日击剑王榜/);
  assert.match(zeroWinFencerReply, /你今天尚未击败其他用户/);
});

test("jrcd 使用持久化权威结果，群聊参与而私聊只保存", async () => {
  const group = setup();
  group.repository.persisted.set("a", { length: 29, style: "male" });
  const reply = (await group.jrcd({ session: groupSession })) as any[];
  assert.equal(reply[1], "male-29");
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
  assert.ok(Array.isArray(reply));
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
  assert.ok(Array.isArray(undefinedReply));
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

test("拼刺刀已有胜者直接展示权威结果，长度胜者不冒充重抽", async () => {
  const current = setup();
  current.repository.matchup = {
    ...pendingMatchup(),
    winnerUserId: "b",
    resolutionType: "length",
    resolvedAt: new Date(),
  };
  const reply = await current.bayonet({ session: groupSession }, "mock:b");
  assert.match(JSON.stringify(reply), /今日比较胜者/);
  assert.doesNotMatch(JSON.stringify(reply), /拼刺刀胜者/);
  assert.equal(current.repository.resolveCalls.length, 0);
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

test("拼刺刀仅在权威日结果等长时 resolve 一次并返回权威胜者", async () => {
  const current = setup();
  current.repository.matchup = pendingMatchup();
  current.repository.results = [dailyResult("a", 12), dailyResult("b", 12)];
  current.repository.resolved = {
    ...pendingMatchup(),
    winnerUserId: "b",
    resolutionType: "bayonet",
    resolvedAt: new Date(),
  };
  const reply = await current.bayonet({ session: groupSession }, "mock:b");
  assert.equal(current.repository.resolveCalls.length, 1);
  assert.ok(
    ["a", "b"].includes(current.repository.resolveCalls[0].winnerUserId)
  );
  assert.match(JSON.stringify(reply), /拼刺刀胜者/);
  assert.match(JSON.stringify(reply), /b/);
});
