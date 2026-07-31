import assert from "node:assert/strict";
import test from "node:test";
import { Context, type Fragment } from "koishi";
import SQLite from "@koishijs/plugin-database-sqlite";

import { Config } from "../src/config";
import { createDailyResult, getShanghaiDayKey } from "../src/daily";
import * as jrcdPlugin from "../src/index";
import {
  DAILY_RESULT_TABLE,
  MATCHUP_TABLE,
  PARTICIPATION_TABLE,
  registerRankingModels,
} from "../src/models";
import { RANKING_CLEANUP_INTERVAL } from "../src/ranking-plugin";
import { buildFencerRanking, buildLengthRanking } from "../src/ranking";
import { JrcdRepository } from "../src/repository";
import { assertTextOnly, normalizeReply } from "./fragment";

const platform = "sqlite-integration";
const scopeId = "group-1";
const dayKey = "2026-07-29";

async function withSqliteModels(
  run: (ctx: Context, repository: JrcdRepository) => Promise<void>
): Promise<void> {
  const ctx = new Context();
  ctx.plugin<SQLite.Config>(SQLite, { path: ":memory:" });
  registerRankingModels(ctx);

  try {
    await ctx.start();
    await run(ctx, new JrcdRepository(ctx.database));
  } finally {
    await ctx.stop();
  }
}

function getSqliteDriver(ctx: Context): {
  _all(sql: string, params?: unknown[]): Array<Record<string, unknown>>;
} {
  const driver = (ctx.database as any).drivers?.[0];
  assert.ok(driver, "SQLite driver 未注册");
  return driver;
}

async function seedCleanupDay(
  repository: JrcdRepository,
  cleanupDayKey: string
): Promise<void> {
  const suffix = cleanupDayKey.replaceAll("-", "");
  await repository.getOrCreateDailyResult({
    platform,
    dayKey: cleanupDayKey,
    userId: `daily-${suffix}`,
    length: 10,
    style: "male",
    createdAt: new Date(`${cleanupDayKey}T00:00:00Z`),
  });
  await repository.ensureParticipation(
    {
      platform,
      scopeId: "cleanup-group",
      dayKey: cleanupDayKey,
      userId: `participant-${suffix}`,
    },
    new Date(`${cleanupDayKey}T01:00:00Z`)
  );
  await repository.ensureMatchup({
    platform,
    scopeId: "cleanup-group",
    dayKey: cleanupDayKey,
    userAId: `a-${suffix}`,
    userBId: `b-${suffix}`,
    userALength: 20,
    userBLength: 10,
    firstComparedAt: new Date(`${cleanupDayKey}T02:00:00Z`),
  });
}

test("真实 Context + SQLite :memory: 创建三表，字段可实际读写", async () => {
  await withSqliteModels(async (ctx) => {
    const driver = getSqliteDriver(ctx);
    const tableNames = driver
      ._all(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'jrcd_%' ORDER BY name"
      )
      .map((row) => row.name);
    assert.deepEqual(tableNames, [
      DAILY_RESULT_TABLE,
      MATCHUP_TABLE,
      PARTICIPATION_TABLE,
    ]);

    const expectedColumns = {
      [DAILY_RESULT_TABLE]: [
        "platform",
        "dayKey",
        "userId",
        "length",
        "style",
        "createdAt",
      ],
      [PARTICIPATION_TABLE]: [
        "platform",
        "scopeId",
        "dayKey",
        "userId",
        "firstSeenAt",
      ],
      [MATCHUP_TABLE]: [
        "platform",
        "scopeId",
        "dayKey",
        "userLowId",
        "userHighId",
        "winnerUserId",
        "resolutionType",
        "firstComparedAt",
        "resolvedAt",
      ],
    };
    const nullableColumns = new Set([
      `${MATCHUP_TABLE}.winnerUserId`,
      `${MATCHUP_TABLE}.resolutionType`,
      `${MATCHUP_TABLE}.resolvedAt`,
    ]);
    for (const [table, columns] of Object.entries(expectedColumns)) {
      const actual = driver._all(`PRAGMA table_info(\`${table}\`)`);
      assert.deepEqual(
        actual.map((column) => column.name),
        columns
      );
      for (const column of actual) {
        const nullable = nullableColumns.has(`${table}.${String(column.name)}`);
        assert.equal(column.notnull, nullable ? 0 : 1);
      }
    }

    const createdAt = new Date("2026-07-29T01:02:03.000Z");
    const firstSeenAt = new Date("2026-07-29T01:03:00.000Z");
    const firstComparedAt = new Date("2026-07-29T01:04:00.000Z");
    await ctx.database.create(DAILY_RESULT_TABLE, {
      platform,
      dayKey,
      userId: "schema-user",
      length: 17,
      style: "female",
      createdAt,
    });
    await ctx.database.create(PARTICIPATION_TABLE, {
      platform,
      scopeId,
      dayKey,
      userId: "schema-user",
      firstSeenAt,
    });
    await ctx.database.create(MATCHUP_TABLE, {
      platform,
      scopeId,
      dayKey,
      userLowId: "schema-a",
      userHighId: "schema-b",
      winnerUserId: null,
      resolutionType: null,
      firstComparedAt,
      resolvedAt: null,
    });

    const [daily] = await ctx.database.get(DAILY_RESULT_TABLE, {
      platform,
      dayKey,
      userId: "schema-user",
    });
    const [participation] = await ctx.database.get(PARTICIPATION_TABLE, {
      platform,
      scopeId,
      dayKey,
      userId: "schema-user",
    });
    const [matchup] = await ctx.database.get(MATCHUP_TABLE, {
      platform,
      scopeId,
      dayKey,
      userLowId: "schema-a",
      userHighId: "schema-b",
    });
    assert.deepEqual(daily, {
      platform,
      dayKey,
      userId: "schema-user",
      length: 17,
      style: "female",
      createdAt,
    });
    assert.deepEqual(participation, {
      platform,
      scopeId,
      dayKey,
      userId: "schema-user",
      firstSeenAt,
    });
    assert.deepEqual(matchup, {
      platform,
      scopeId,
      dayKey,
      userLowId: "schema-a",
      userHighId: "schema-b",
      winnerUserId: null,
      resolutionType: null,
      firstComparedAt,
      resolvedAt: null,
    });
  });
});

test("真实 JrcdRepository 覆盖权威值、去重、配对、查询与过期清理", async () => {
  await withSqliteModels(async (_ctx, repository) => {
    const dailyCreatedAt = new Date("2026-07-29T01:00:00.000Z");
    const daily = await repository.getOrCreateDailyResult({
      platform,
      dayKey,
      userId: "daily-user",
      length: 8,
      style: "female",
      createdAt: dailyCreatedAt,
    });
    const repeatedDaily = await repository.getOrCreateDailyResult({
      platform,
      dayKey,
      userId: "daily-user",
      length: 30,
      style: "male",
      createdAt: new Date("2026-07-29T02:00:00.000Z"),
    });
    assert.deepEqual(repeatedDaily, daily);
    assert.equal(repeatedDaily.length, 8);
    assert.equal(repeatedDaily.style, "female");
    assert.equal(repeatedDaily.createdAt.getTime(), dailyCreatedAt.getTime());

    const participationKey = {
      platform,
      scopeId,
      dayKey,
      userId: "daily-user",
    };
    const firstSeenAt = new Date("2026-07-29T03:00:00.000Z");
    const participation = await repository.ensureParticipation(
      participationKey,
      firstSeenAt
    );
    const repeatedParticipation = await repository.ensureParticipation(
      participationKey,
      new Date("2026-07-29T04:00:00.000Z")
    );
    assert.deepEqual(repeatedParticipation, participation);
    assert.equal(
      repeatedParticipation.firstSeenAt.getTime(),
      firstSeenAt.getTime()
    );

    const lengthComparedAt = new Date("2026-07-29T05:00:00.000Z");
    const lengthMatchup = await repository.ensureMatchup({
      platform,
      scopeId,
      dayKey,
      userAId: "b",
      userBId: "a",
      userALength: 20,
      userBLength: 10,
      firstComparedAt: lengthComparedAt,
    });
    assert.equal(lengthMatchup.userLowId, "a");
    assert.equal(lengthMatchup.userHighId, "b");
    assert.equal(lengthMatchup.winnerUserId, "b");
    assert.equal(lengthMatchup.resolutionType, "length");
    assert.equal(
      lengthMatchup.resolvedAt?.getTime(),
      lengthComparedAt.getTime()
    );

    const repeatedLengthMatchup = await repository.ensureMatchup({
      platform,
      scopeId,
      dayKey,
      userAId: "a",
      userBId: "b",
      userALength: 99,
      userBLength: 1,
      firstComparedAt: new Date("2026-07-29T06:00:00.000Z"),
    });
    assert.deepEqual(repeatedLengthMatchup, lengthMatchup);
    assert.deepEqual(
      await repository.getMatchup({
        platform,
        scopeId,
        dayKey,
        userAId: "a",
        userBId: "b",
      }),
      lengthMatchup
    );

    const pendingKey = {
      platform,
      scopeId,
      dayKey,
      userAId: "d",
      userBId: "c",
    };
    const pending = await repository.ensureMatchup({
      ...pendingKey,
      userALength: 12,
      userBLength: 12,
      firstComparedAt: new Date("2026-07-29T07:00:00.000Z"),
    });
    assert.equal(pending.userLowId, "c");
    assert.equal(pending.userHighId, "d");
    assert.equal(pending.winnerUserId, null);
    assert.equal(pending.resolutionType, null);
    assert.equal(pending.resolvedAt, null);

    const resolvedAt = new Date("2026-07-29T08:00:00.000Z");
    const resolved = await repository.resolveBayonetMatchup(
      pendingKey,
      "c",
      resolvedAt
    );
    const repeatedResolved = await repository.resolveBayonetMatchup(
      pendingKey,
      "d",
      new Date("2026-07-29T09:00:00.000Z")
    );
    assert.ok(resolved);
    assert.deepEqual(repeatedResolved, resolved);
    assert.equal(resolved.winnerUserId, "c");
    assert.equal(resolved.resolutionType, "bayonet");
    assert.equal(resolved.resolvedAt?.getTime(), resolvedAt.getTime());

    assert.equal(
      (await repository.getDailyResults(platform, dayKey)).length,
      1
    );
    assert.equal(
      (await repository.getGroupDailyParticipants(platform, scopeId, dayKey))
        .length,
      1
    );
    assert.equal(
      (await repository.getGroupDailyMatchups(platform, scopeId, dayKey))
        .length,
      2
    );

    await seedCleanupDay(repository, "2026-01-29");
    await seedCleanupDay(repository, "2026-01-30");
    await seedCleanupDay(repository, "2026-02-01");
    const cutoff = await repository.cleanupExpiredData(
      3,
      new Date("2026-02-01T04:00:00.000Z")
    );
    assert.equal(cutoff, "2026-01-30");
    for (const query of [
      () => repository.getDailyResults(platform, "2026-01-29"),
      () =>
        repository.getGroupDailyParticipants(
          platform,
          "cleanup-group",
          "2026-01-29"
        ),
      () =>
        repository.getGroupDailyMatchups(
          platform,
          "cleanup-group",
          "2026-01-29"
        ),
    ]) {
      assert.equal((await query()).length, 0);
    }
    for (const retainedDayKey of ["2026-01-30", "2026-02-01"]) {
      assert.equal(
        (await repository.getDailyResults(platform, retainedDayKey)).length,
        1
      );
      assert.equal(
        (
          await repository.getGroupDailyParticipants(
            platform,
            "cleanup-group",
            retainedDayKey
          )
        ).length,
        1
      );
      assert.equal(
        (
          await repository.getGroupDailyMatchups(
            platform,
            "cleanup-group",
            retainedDayKey
          )
        ).length,
        1
      );
    }
  });
});

test("真实 SQLite 下同一 Context 两个 repository 并发创建与拼刺刀保持唯一权威结果", async () => {
  await withSqliteModels(async (ctx, repository) => {
    const secondRepository = new JrcdRepository(ctx.database);
    const concurrentKey = {
      platform,
      dayKey,
      userId: "concurrent-user",
    };
    const candidates = [
      {
        ...concurrentKey,
        length: 8,
        style: "female" as const,
        createdAt: new Date("2026-07-29T01:00:00.000Z"),
      },
      {
        ...concurrentKey,
        length: 30,
        style: "male" as const,
        createdAt: new Date("2026-07-29T02:00:00.000Z"),
      },
    ];
    const dailyResults = await Promise.all(
      candidates.map((candidate) =>
        repository.getOrCreateDailyResult(candidate)
      )
    );
    const storedDailyResults = await repository.getDailyResults(
      platform,
      dayKey
    );
    assert.equal(storedDailyResults.length, 1);
    assert.deepEqual(dailyResults[0], dailyResults[1]);
    assert.deepEqual(dailyResults[0], storedDailyResults[0]);
    assert.ok(
      candidates.some(
        (candidate) =>
          candidate.length === storedDailyResults[0].length &&
          candidate.style === storedDailyResults[0].style &&
          candidate.createdAt.getTime() ===
            storedDailyResults[0].createdAt.getTime()
      )
    );

    const concurrentMatchupKey = {
      platform,
      scopeId,
      dayKey,
      userAId: "concurrent-a",
      userBId: "concurrent-b",
    };
    await repository.ensureMatchup({
      ...concurrentMatchupKey,
      userALength: 15,
      userBLength: 15,
    });
    const firstResolvedAt = new Date("2026-07-29T03:00:00.000Z");
    const secondResolvedAt = new Date("2026-07-29T04:00:00.000Z");
    const firstResolution = repository.resolveBayonetMatchup(
      concurrentMatchupKey,
      "concurrent-a",
      firstResolvedAt
    );
    const secondResolution = secondRepository.resolveBayonetMatchup(
      concurrentMatchupKey,
      "concurrent-b",
      secondResolvedAt
    );
    const [resolvedFirst, resolvedSecond] = await Promise.all([
      firstResolution,
      secondResolution,
    ]);
    const storedMatchup = await repository.getMatchup(concurrentMatchupKey);
    assert.ok(resolvedFirst);
    assert.deepEqual(resolvedSecond, resolvedFirst);
    assert.deepEqual(storedMatchup, resolvedFirst);
    assert.equal(resolvedFirst.winnerUserId, "concurrent-a");
    assert.equal(resolvedFirst.resolutionType, "bayonet");
    assert.equal(
      resolvedFirst.resolvedAt?.getTime(),
      firstResolvedAt.getTime()
    );
    assert.equal(
      (
        await repository.getGroupDailyMatchups(platform, scopeId, dayKey)
      ).filter(
        (matchup) =>
          matchup.userLowId === "concurrent-a" &&
          matchup.userHighId === "concurrent-b"
      ).length,
      1
    );
  });
});

test("真实 SQLite 事务回调失败时回滚多表写入", async () => {
  await withSqliteModels(async (_ctx, repository) => {
    const rollbackMatchupKey = {
      platform,
      scopeId,
      dayKey,
      userAId: "rollback-user",
      userBId: "rollback-peer",
    };
    await assert.rejects(
      repository.withTransaction(async (transaction) => {
        await transaction.getOrCreateDailyResult({
          platform,
          dayKey,
          userId: "rollback-user",
          length: 9,
          style: "male",
        });
        await transaction.ensureParticipation({
          platform,
          scopeId,
          dayKey,
          userId: "rollback-user",
        });
        await transaction.ensureMatchup({
          ...rollbackMatchupKey,
          userALength: 9,
          userBLength: 7,
        });
        throw new Error("force rollback");
      }),
      /force rollback/
    );
    assert.equal(
      (
        await repository.getDailyResultsByUserIds(platform, dayKey, [
          "rollback-user",
        ])
      ).length,
      0
    );
    assert.equal(
      (
        await repository.getGroupDailyParticipants(platform, scopeId, dayKey)
      ).filter((entry) => entry.userId === "rollback-user").length,
      0
    );
    assert.equal(await repository.getMatchup(rollbackMatchupKey), undefined);
  });
});

test("真实 Koishi 插件生命周期注册并执行六命令，挂载真实清理", async () => {
  const ctx = new Context();
  const scheduledIntervals: Array<{ callback: () => void; delay: number }> = [];
  ctx.setInterval = ((callback: () => void, delay: number) => {
    scheduledIntervals.push({ callback, delay });
    return () => undefined;
  }) as typeof ctx.setInterval;
  ctx.plugin<SQLite.Config>(SQLite, { path: ":memory:" });
  const config = Config({
    ...Config(),
    enableRanking: true,
    seed: "sqlite-lifecycle-seed",
  });
  ctx.plugin(jrcdPlugin, config);

  try {
    await ctx.start();
    await new Promise<void>((resolve) => setImmediate(resolve));

    const expectedCommands = [
      "jrcd",
      "bbcd",
      "jrcd.bayonet",
      "jrcd.rank.longest",
      "jrcd.rank.shortest",
      "jrcd.rank.fencer",
    ];
    const commands = (ctx as any).$commander._commandList as Array<{
      name: string;
      _actions: Array<
        (argv: { session: any }, argument?: unknown) => Promise<unknown>
      >;
    }>;
    const commandNames = commands.map((command) => command.name);
    for (const command of expectedCommands) {
      assert.ok(commandNames.includes(command), `未注册命令 ${command}`);
    }
    assert.equal(
      commandNames.filter((command) => expectedCommands.includes(command))
        .length,
      6
    );
    const cleanupInterval = scheduledIntervals.find(
      ({ delay }) => delay === RANKING_CLEANUP_INTERVAL
    );
    assert.ok(cleanupInterval);

    const tableNames = getSqliteDriver(ctx)
      ._all(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'jrcd_%' ORDER BY name"
      )
      .map((row) => row.name);
    assert.deepEqual(tableNames, [
      DAILY_RESULT_TABLE,
      MATCHUP_TABLE,
      PARTICIPATION_TABLE,
    ]);

    const action = (name: string) => {
      const command = commands.find((candidate) => candidate.name === name);
      assert.ok(command, `未找到命令 ${name}`);
      assert.equal(command._actions.length, 1);
      return command._actions[0];
    };
    const session = (userId: string) => ({
      platform,
      userId,
      isDirect: false,
      guildId: scopeId,
    });
    const today = getShanghaiDayKey(new Date());
    const aliceExpected = createDailyResult(
      config.seed,
      `${platform}:alice`
    ).length;
    const bobExpected = createDailyResult(
      config.seed,
      `${platform}:bob`
    ).length;
    assert.notEqual(
      aliceExpected,
      bobExpected,
      "测试种子必须生成不同长度以区分榜单方向"
    );

    const successfulBusinessReplies: unknown[] = [];
    const mentionFreeReplies: unknown[] = [];
    const assertCallerMention = (
      reply: unknown,
      callerUserId: string,
      forbiddenUserIds: string[] = []
    ): string => {
      successfulBusinessReplies.push(reply);
      const elements = normalizeReply(reply as Fragment);
      const mentions = elements.filter((element) => element.type === "at");
      assert.equal(mentions.length, 1, "调用人应恰好被 mention 一次");
      assert.equal(mentions[0]?.attrs.id, callerUserId);
      for (const forbiddenUserId of forbiddenUserIds) {
        assert.equal(
          mentions.some((element) => element.attrs.id === forbiddenUserId),
          false,
          `不应 mention 目标用户 ${forbiddenUserId}`
        );
      }
      assert.ok(
        elements.every(
          (element) => element.type === "at" || element.type === "text"
        ),
        "成功业务回复只能包含 mention 和 text 节点"
      );
      const text = elements
        .filter((element) => element.type === "text")
        .map((element) => String(element.attrs.content ?? ""))
        .join("");
      assert.ok(text, "成功业务回复应包含正文 text");
      return text;
    };
    const assertMentionFree = (reply: unknown, expectedText?: string) => {
      mentionFreeReplies.push(reply);
      assertTextOnly(reply as Fragment, expectedText);
    };

    const aliceReply = await action("jrcd")({ session: session("alice") });
    assertCallerMention(aliceReply, "alice");
    const comparisonReply = await action("bbcd")(
      { session: session("alice") },
      `${platform}:bob`
    );
    const comparisonText = assertCallerMention(comparisonReply, "alice", [
      "bob",
    ]);
    assert.match(comparisonText, /你/);
    assert.match(comparisonText, /对方/);

    const repository = new JrcdRepository(ctx.database);
    const [
      dailyBeforeBayonet,
      participantsBeforeBayonet,
      matchupsBeforeBayonet,
    ] = await Promise.all([
      repository.getDailyResults(platform, today),
      repository.getGroupDailyParticipants(platform, scopeId, today),
      repository.getGroupDailyMatchups(platform, scopeId, today),
    ]);
    assert.equal(dailyBeforeBayonet.length, 2);
    assert.equal(participantsBeforeBayonet.length, 2);
    assert.equal(matchupsBeforeBayonet.length, 1);

    let matchup = matchupsBeforeBayonet[0];
    assert.ok(matchup.winnerUserId);
    await ctx.database.set(
      MATCHUP_TABLE,
      {
        platform,
        scopeId,
        dayKey: today,
        userLowId: matchup.userLowId,
        userHighId: matchup.userHighId,
      },
      { winnerUserId: null, resolutionType: null, resolvedAt: null }
    );
    const invalidBayonetReply = await action("jrcd.bayonet")(
      { session: session("alice") },
      `${platform}:bob`
    );
    assertMentionFree(
      invalidBayonetReply,
      "这场比较不是有效的等长待决记录，不能拼刺刀。"
    );

    await ctx.database.set(
      DAILY_RESULT_TABLE,
      { platform, dayKey: today, userId: "bob" },
      { length: aliceExpected }
    );
    const bayonetReply = await action("jrcd.bayonet")(
      { session: session("alice") },
      `${platform}:bob`
    );
    matchup = (
      await repository.getGroupDailyMatchups(platform, scopeId, today)
    )[0];
    assert.ok(matchup.winnerUserId);
    assert.equal(matchup.resolutionType, "bayonet");
    const bayonetText = assertCallerMention(bayonetReply, "alice", ["bob"]);
    assert.equal(
      bayonetText,
      `宣读🤺结果：是${matchup.winnerUserId === "alice" ? "你" : "对方"}赢了~`
    );

    const longestReply = await action("jrcd.rank.longest")(
      { session: session("alice") },
      10
    );
    const shortestReply = await action("jrcd.rank.shortest")(
      { session: session("alice") },
      10
    );
    const fencerReply = await action("jrcd.rank.fencer")(
      { session: session(matchup.winnerUserId!) },
      10
    );
    const longestText = normalizeReply(longestReply as Fragment)
      .map((element) => String(element.attrs.content ?? ""))
      .join("");
    const shortestText = normalizeReply(shortestReply as Fragment)
      .map((element) => String(element.attrs.content ?? ""))
      .join("");
    const fencerText = normalizeReply(fencerReply as Fragment)
      .map((element) => String(element.attrs.content ?? ""))
      .join("");
    assert.match(longestText, /本群今日最长榜/);
    assert.match(shortestText, /本群今日最短榜/);
    assert.match(fencerText, /本群今日击剑王榜/);
    assertMentionFree(longestReply);
    assertMentionFree(shortestReply);
    assertMentionFree(fencerReply);
    assert.equal(successfulBusinessReplies.length, 3);
    assert.equal(mentionFreeReplies.length, 4);

    const [participants, results, matchups] = await Promise.all([
      repository.getGroupDailyParticipants(platform, scopeId, today),
      repository.getDailyResults(platform, today),
      repository.getGroupDailyMatchups(platform, scopeId, today),
    ]);
    const longest = buildLengthRanking(participants, results, "longest");
    const shortest = buildLengthRanking(participants, results, "shortest");
    const fencers = buildFencerRanking(participants, matchups);
    assert.equal(longest[0].length, aliceExpected);
    assert.equal(shortest[0].length, aliceExpected);
    assert.equal(fencers[0].userId, matchup.winnerUserId);
    assert.equal(fencers[0].wins, 1);

    await seedCleanupDay(repository, "2020-01-01");
    cleanupInterval.callback();
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(
      (await repository.getDailyResults(platform, "2020-01-01")).length,
      0
    );
    assert.equal(
      (
        await repository.getGroupDailyParticipants(
          platform,
          "cleanup-group",
          "2020-01-01"
        )
      ).length,
      0
    );
    assert.equal(
      (
        await repository.getGroupDailyMatchups(
          platform,
          "cleanup-group",
          "2020-01-01"
        )
      ).length,
      0
    );
    assert.equal((await repository.getDailyResults(platform, today)).length, 2);
  } finally {
    await ctx.stop();
  }
});
