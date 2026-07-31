import assert from "node:assert/strict";
import test from "node:test";
import { Argv, Context, Universal } from "koishi";
import SQLite from "@koishijs/plugin-database-sqlite";

import { Config } from "../src/config";
import { createDailyResult, getShanghaiDayKey } from "../src/daily";
import {
  MATCHUP_TABLE,
  PARTICIPATION_TABLE,
  registerRankingModels,
} from "../src/models";
import { registerPersistentCommands } from "../src/ranking-commands";
import { JrcdRepository } from "../src/repository";
import { normalizeReply } from "./fragment";

const fixedNow = new Date("2026-07-29T08:00:00.000Z");
const dayKey = getShanghaiDayKey(fixedNow);

type SessionLike = {
  platform: string;
  userId: string;
  isDirect: boolean;
  guildId?: string;
  bot?: {
    getGuildMemberList(guildId: string): Promise<unknown>;
  };
  event: { channel: { type: Universal.Channel.Type } };
};

function groupSession(
  userId: string,
  guildId: string,
  platform = "test",
  bot?: SessionLike["bot"]
): SessionLike {
  return {
    platform,
    userId,
    isDirect: false,
    guildId,
    bot,
    event: { channel: { type: Universal.Channel.Type.TEXT } },
  };
}

function directSession(userId: string, platform = "test"): SessionLike {
  return {
    platform,
    userId,
    isDirect: true,
    event: { channel: { type: Universal.Channel.Type.DIRECT } },
  };
}

function findEqualSeed(): string {
  for (let index = 0; index < 10_000; index++) {
    const seed = `command-e2e-${index}`;
    const a = createDailyResult(seed, "test:a", fixedNow);
    const b = createDailyResult(seed, "test:b", fixedNow);
    if (a.length === b.length) return seed;
  }
  throw new Error("未能为 test:a/test:b 找到确定性的等长 seed");
}

async function executeText(
  ctx: Context,
  session: SessionLike,
  text: string
): Promise<{ argv: Argv; reply: unknown }> {
  const argv = Argv.parse(text);
  // Commander 解析阶段只需要这两个 Session API；业务 action 仍收到原始普通对象。
  argv.session = {
    ...session,
    stripped: { appel: true },
    resolve: () => true,
  } as never;
  try {
    const command = ctx.$commander.resolveCommand(argv);
    assert.ok(command, `命令无法解析：${text}`);
    assert.equal(argv.command, command);
    const reply = await argv.command.execute({ ...argv, session } as never);
    return { argv, reply };
  } catch (error) {
    console.error("executeText failed", { text, argv });
    throw error;
  }
}

async function countRows(
  ctx: Context,
  table: typeof PARTICIPATION_TABLE | typeof MATCHUP_TABLE
) {
  return (await ctx.database.get(table, {})).length;
}

function assertCallerMention(
  reply: unknown,
  callerUserId: string,
  targetUserId?: string
): void {
  const elements = normalizeReply(reply as never);
  const mentions = elements.filter((element) => element.type === "at");
  assert.equal(mentions.length, 1);
  assert.equal(mentions[0]?.attrs.id, callerUserId);
  if (targetUserId) {
    assert.equal(
      mentions.some((element) => element.attrs.id === targetUserId),
      false
    );
  }
  assert.ok(elements.some((element) => element.type === "text"));
}

test("真实 Commander 文本解析、别名、参数与 SQLite 持久化业务链", async () => {
  const ctx = new Context();
  ctx.plugin<SQLite.Config>(SQLite, { path: ":memory:" });
  registerRankingModels(ctx);

  const config = Config({
    ...Config(),
    enableRanking: true,
    seed: findEqualSeed(),
    jrcdAliases: ["今日正文"],
    bbcdAliases: ["今日比较"],
    bayonetAliases: ["今日决胜"],
    longestAliases: ["今日长榜"],
    shortestAliases: ["今日短榜"],
    fencerAliases: ["今日剑榜"],
    fencerRankingTitle: "自定义击剑标题",
  });
  const memberListCalls: string[] = [];
  const bot = {
    async getGuildMemberList(guildId: string) {
      memberListCalls.push(guildId);
      return {
        data: [
          { nick: "甲群名片", user: { id: "a", name: "甲名称" } },
          { nick: "", user: { id: "b", name: "乙名称" } },
        ],
      };
    },
  };

  try {
    await ctx.start();
    const repository = new JrcdRepository(ctx.database);
    registerPersistentCommands(ctx, config, repository, {
      now: () => fixedNow,
    });

    const guildOne = groupSession("a", "guild-1", "test", bot);
    const compared = await executeText(ctx, guildOne, "今日比较 @test:b");
    assert.equal(compared.argv.command?.name, "bbcd");
    assert.deepEqual(compared.argv.args, ["test:b"]);
    assert.match(JSON.stringify(compared.reply), /拼刺刀/);
    assertCallerMention(compared.reply, "a", "b");

    const pending = await repository.getMatchup({
      platform: "test",
      scopeId: "guild-1",
      dayKey,
      userAId: "a",
      userBId: "b",
    });
    assert.ok(pending);
    assert.equal(pending.winnerUserId, null);
    assert.equal(pending.resolutionType, null);
    assert.equal(pending.resolvedAt, null);

    assert.equal(memberListCalls.length, 0, "bbcd 不得调用成员 API");

    const firstBayonet = await executeText(ctx, guildOne, "今日决胜 @test:b");
    assert.equal(firstBayonet.argv.command?.name, "jrcd.bayonet");
    assert.deepEqual(firstBayonet.argv.args, ["test:b"]);
    const authoritative = await repository.getMatchup({
      platform: "test",
      scopeId: "guild-1",
      dayKey,
      userAId: "a",
      userBId: "b",
    });
    assert.ok(authoritative?.winnerUserId);

    const secondBayonet = await executeText(ctx, guildOne, "今日决胜 @test:b");
    assert.equal(secondBayonet.argv.command?.name, "jrcd.bayonet");
    assert.deepEqual(secondBayonet.argv.args, ["test:b"]);
    assert.deepEqual(secondBayonet.reply, firstBayonet.reply);
    assertCallerMention(firstBayonet.reply, "a", "b");
    assertCallerMention(secondBayonet.reply, "a", "b");
    const bayonetText = normalizeReply(secondBayonet.reply as never)
      .filter((element) => element.type === "text")
      .map((element) => String(element.attrs.content ?? ""))
      .join("");
    assert.equal(
      bayonetText,
      `宣读🤺结果：是${authoritative.winnerUserId === "a" ? "你" : "对方"}赢了~`
    );
    assert.doesNotMatch(bayonetText, /\n/);

    assert.equal(memberListCalls.length, 0, "拼刺刀不得调用成员 API");

    const ranking = await executeText(ctx, guildOne, "今日剑榜 10");
    assert.equal(ranking.argv.command?.name, "jrcd.rank.fencer");
    assert.deepEqual(ranking.argv.args, [10]);
    assert.match(JSON.stringify(ranking.reply), /自定义击剑标题/);
    assert.match(JSON.stringify(ranking.reply), /1 胜/);
    assert.match(JSON.stringify(ranking.reply), /甲群名片|乙名称/);
    assert.doesNotMatch(JSON.stringify(ranking.reply), /<at/i);
    assert.deepEqual(memberListCalls, ["guild-1"]);

    const guildTwoJrcd = await executeText(
      ctx,
      groupSession("guild-two-user", "guild-2"),
      "今日正文"
    );
    assertCallerMention(guildTwoJrcd.reply, "guild-two-user");
    assert.deepEqual(memberListCalls, ["guild-1"], "jrcd 不得调用成员 API");
    const guildOneParticipants = await repository.getGroupDailyParticipants(
      "test",
      "guild-1",
      dayKey
    );
    const guildTwoParticipants = await repository.getGroupDailyParticipants(
      "test",
      "guild-2",
      dayKey
    );
    assert.deepEqual(guildOneParticipants.map(({ userId }) => userId).sort(), [
      "a",
      "b",
    ]);
    assert.deepEqual(
      guildTwoParticipants.map(({ userId }) => userId),
      ["guild-two-user"]
    );
    assert.equal(
      (await repository.getGroupDailyMatchups("test", "guild-2", dayKey))
        .length,
      0
    );

    const otherPlatformJrcd = await executeText(
      ctx,
      directSession("platform-user", "other"),
      "jrcd"
    );
    assertCallerMention(otherPlatformJrcd.reply, "platform-user");
    const testPlatformResults = await repository.getDailyResults(
      "test",
      dayKey
    );
    const otherPlatformResults = await repository.getDailyResults(
      "other",
      dayKey
    );
    assert.ok(testPlatformResults.length > 0);
    assert.deepEqual(
      otherPlatformResults.map(({ userId }) => userId),
      ["platform-user"]
    );
    assert.equal(
      testPlatformResults.some(({ userId }) => userId === "platform-user"),
      false
    );

    const participationBefore = await countRows(ctx, PARTICIPATION_TABLE);
    const matchupBefore = await countRows(ctx, MATCHUP_TABLE);
    const dailyBefore = (await repository.getDailyResults("test", dayKey))
      .length;
    const directJrcd = await executeText(
      ctx,
      directSession("direct-a"),
      "jrcd"
    );
    assertCallerMention(directJrcd.reply, "direct-a");
    const directCompared = await executeText(
      ctx,
      directSession("direct-a"),
      "bbcd @test:direct-b"
    );
    assert.equal(directCompared.argv.command?.name, "bbcd");
    assert.deepEqual(directCompared.argv.args, ["test:direct-b"]);
    assertCallerMention(directCompared.reply, "direct-a", "direct-b");
    assert.equal(
      (await repository.getDailyResults("test", dayKey)).length,
      dailyBefore + 2
    );
    assert.equal(
      await countRows(ctx, PARTICIPATION_TABLE),
      participationBefore
    );
    assert.equal(await countRows(ctx, MATCHUP_TABLE), matchupBefore);
  } finally {
    await ctx.stop();
  }
});
