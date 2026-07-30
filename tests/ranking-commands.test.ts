import assert from "node:assert/strict";
import test from "node:test";

import type { Config } from "../src/config";
import type { JrcdGroupDailyMatchup } from "../src/models";
import {
  registerPersistentCommands,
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

  async getDailyResults(): Promise<any[]> {
    return this.results;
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

function setup(repository = new FakeRepository()) {
  const context = new FakeContext();
  registerPersistentCommands(context as never, config, repository);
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
});

test("jrcd 使用持久化权威结果，群聊参与而私聊只保存", async () => {
  const group = setup();
  group.repository.persisted.set("a", { length: 29, style: "male" });
  const reply = (await group.jrcd({ session: groupSession })) as any[];
  assert.equal(reply[1], "male-29");
  assert.equal(group.repository.dailyCalls.length, 1);
  assert.equal(group.repository.participationCalls.length, 1);

  const direct = setup();
  await direct.jrcd({ session: directSession });
  assert.equal(direct.repository.dailyCalls.length, 1);
  assert.equal(direct.repository.participationCalls.length, 0);
});

test("bbcd 群聊持久化双方参与并把等长/不等长权威长度传给 matchup", async () => {
  for (const [aLength, bLength] of [
    [12, 12],
    [20, 8],
  ]) {
    const current = setup();
    current.repository.persisted.set("a", { length: aLength, style: "male" });
    current.repository.persisted.set("b", { length: bLength, style: "female" });
    await current.bbcd({ session: groupSession }, "mock:b");
    assert.equal(current.repository.participationCalls.length, 2);
    assert.equal(current.repository.matchupCalls.length, 1);
    assert.equal(current.repository.matchupCalls[0].userALength, aLength);
    assert.equal(current.repository.matchupCalls[0].userBLength, bLength);
  }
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

test("拼刺刀待决时只 resolve 一次并返回 repository 权威胜者", async () => {
  const current = setup();
  current.repository.matchup = pendingMatchup();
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
