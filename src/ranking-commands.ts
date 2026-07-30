import { Context, Fragment, h } from "koishi";
import { compareDailyResults } from "./comparison";
import { formatComparisonReply } from "./commands";
import type { Config } from "./config";
import {
  createDailyResult,
  formatDailyResult,
  getShanghaiDayKey,
  randomInRange,
  type DailyResult,
} from "./daily";
import {
  createUserIdentity,
  getGroupScopeId,
  normalizeUserPair,
  parseUserArgument,
  type UserIdentity,
} from "./identity";
import type {
  JrcdDailyResult,
  JrcdGroupDailyMatchup,
  JrcdGroupDailyParticipation,
} from "./models";
import type {
  DailyResultCandidate,
  MatchupCandidate,
  MatchupKey,
  ParticipationKey,
} from "./repository";
import {
  buildFencerRanking,
  buildLengthRanking,
  selectRankingEntries,
  type FencerRankingEntry,
  type LengthRankingEntry,
  type RankedEntry,
} from "./ranking";

export interface PersistentCommandRepository {
  withTransaction<T>(
    callback: (repository: PersistentCommandRepository) => Promise<T>
  ): Promise<T>;
  getOrCreateDailyResult(
    candidate: DailyResultCandidate
  ): Promise<JrcdDailyResult>;
  ensureParticipation(
    key: ParticipationKey,
    firstSeenAt?: Date
  ): Promise<JrcdGroupDailyParticipation>;
  ensureMatchup(candidate: MatchupCandidate): Promise<JrcdGroupDailyMatchup>;
  getMatchup(key: MatchupKey): Promise<JrcdGroupDailyMatchup | undefined>;
  resolveBayonetMatchup(
    key: MatchupKey,
    winnerUserId: string,
    resolvedAt?: Date
  ): Promise<JrcdGroupDailyMatchup | undefined>;
  getDailyResults(platform: string, dayKey: string): Promise<JrcdDailyResult[]>;
  getDailyResultsByUserIds(
    platform: string,
    dayKey: string,
    userIds: string[]
  ): Promise<JrcdDailyResult[]>;
  getGroupDailyParticipants(
    platform: string,
    scopeId: string,
    dayKey: string
  ): Promise<JrcdGroupDailyParticipation[]>;
  getGroupDailyMatchups(
    platform: string,
    scopeId: string,
    dayKey: string
  ): Promise<JrcdGroupDailyMatchup[]>;
}

function toDailyResult(record: JrcdDailyResult): DailyResult {
  return {
    dayKey: record.dayKey,
    userKey: `${record.platform}:${record.userId}`,
    length: record.length,
    style: record.style,
  };
}

function createCandidate(
  config: Config,
  identity: UserIdentity,
  now: Date
): DailyResultCandidate {
  const result = createDailyResult(config.seed, identity.userKey, now);
  return {
    platform: identity.platform,
    dayKey: result.dayKey,
    userId: identity.userId,
    length: result.length,
    style: result.style,
    createdAt: now,
  };
}

function formatWinnerReply(
  winnerUserId: string,
  resolutionType: string | null
): Fragment {
  const reason = resolutionType === "bayonet" ? "拼刺刀胜者" : "今日比较胜者";
  return [reason, "是", h.at(winnerUserId), "。"];
}

function parseRankingLimit(
  count: unknown,
  fallback: number
): number | undefined {
  const value = count === undefined ? fallback : count;
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 30
    ? value
    : undefined;
}

function formatRanking<T extends RankedEntry>(
  title: string,
  entries: T[],
  limit: number,
  callerUserId: string,
  valueOf: (entry: T) => string,
  footer?: string
): Fragment {
  const { top, caller } = selectRankingEntries(entries, limit, callerUserId);
  const lines: Fragment[] = [[title]];
  for (const entry of top) {
    lines.push([
      `${entry.rank}. `,
      h.at(entry.userId),
      ` ${valueOf(entry)}${entry.userId === callerUserId ? " ⭐" : ""}`,
    ]);
  }
  if (caller) {
    lines.push([
      `${caller.rank}. `,
      h.at(caller.userId),
      ` ${valueOf(caller)} ⭐`,
    ]);
  }
  if (footer) lines.push([footer]);
  return lines.flatMap((line, index) => {
    const parts = line as unknown as unknown[];
    return index === lines.length - 1 ? parts : [...parts, "\n"];
  }) as Fragment;
}

export interface PersistentCommandDependencies {
  now?: () => Date;
}

export function registerPersistentCommands(
  ctx: Context,
  config: Config,
  repository: PersistentCommandRepository,
  dependencies: PersistentCommandDependencies = {}
): void {
  const now = dependencies.now ?? (() => new Date());

  ctx
    .command("jrcd", "查看今天的牛牛长度")
    .alias("今日长度")
    .action(async ({ session }) => {
      if (!session) return "无法获取当前会话信息。";
      if (!session.platform) return "无法获取当前平台信息。";
      if (!session.userId) return "无法获取你的用户信息。";

      const currentTime = now();
      const current = createUserIdentity(session.platform, session.userId);
      const scopeId = getGroupScopeId(session);
      const saved = scopeId
        ? await repository.withTransaction(async (transaction) => {
            const result = await transaction.getOrCreateDailyResult(
              createCandidate(config, current, currentTime)
            );
            await transaction.ensureParticipation(
              {
                platform: current.platform,
                scopeId,
                dayKey: result.dayKey,
                userId: current.userId,
              },
              currentTime
            );
            return result;
          })
        : await repository.getOrCreateDailyResult(
            createCandidate(config, current, currentTime)
          );
      return [
        h.at(current.userId),
        formatDailyResult(toDailyResult(saved), config),
      ];
    });

  ctx
    .command("bbcd <target:user>", "比较今天的牛牛长度")
    .alias("比比长度")
    .action(async ({ session }, target) => {
      if (!session) return "无法获取当前会话信息。";
      if (!session.platform) return "无法获取当前平台信息。";
      if (!session.userId) return "无法获取你的用户信息。";
      if (!target) return "请指定要比较的用户。";

      const parsedTarget = parseUserArgument(target);
      if (!parsedTarget) return "无法识别目标用户。";
      if (parsedTarget.platform !== session.platform) {
        return "暂不支持跨平台比较。";
      }
      if (parsedTarget.userId === session.userId) return "不能和自己比较。";

      const currentTime = now();
      const current = createUserIdentity(session.platform, session.userId);
      const scopeId = getGroupScopeId(session);
      const operation = async (transaction: PersistentCommandRepository) => {
        const [currentSaved, targetSaved] = await Promise.all([
          transaction.getOrCreateDailyResult(
            createCandidate(config, current, currentTime)
          ),
          transaction.getOrCreateDailyResult(
            createCandidate(config, parsedTarget, currentTime)
          ),
        ]);
        if (scopeId) {
          await Promise.all([
            transaction.ensureParticipation(
              {
                platform: current.platform,
                scopeId,
                dayKey: currentSaved.dayKey,
                userId: current.userId,
              },
              currentTime
            ),
            transaction.ensureParticipation(
              {
                platform: parsedTarget.platform,
                scopeId,
                dayKey: targetSaved.dayKey,
                userId: parsedTarget.userId,
              },
              currentTime
            ),
          ]);
          await transaction.ensureMatchup({
            platform: current.platform,
            scopeId,
            dayKey: currentSaved.dayKey,
            userAId: current.userId,
            userBId: parsedTarget.userId,
            userALength: currentSaved.length,
            userBLength: targetSaved.length,
            firstComparedAt: currentTime,
          });
        }
        return [currentSaved, targetSaved] as const;
      };
      const [currentSaved, targetSaved] = scopeId
        ? await repository.withTransaction(operation)
        : await operation(repository);

      const comparison = compareDailyResults(
        toDailyResult(currentSaved),
        toDailyResult(targetSaved)
      );
      return formatComparisonReply(current, parsedTarget, comparison, config, {
        canUseBayonet: Boolean(scopeId),
      });
    });

  ctx
    .command("jrcd.bayonet <target:user>", "为等长比较进行拼刺刀决胜")
    .alias("拼刺刀")
    .action(async ({ session }, target) => {
      if (!session) return "无法获取当前会话信息。";
      if (!session.platform) return "无法获取当前平台信息。";
      if (!session.userId) return "无法获取你的用户信息。";
      if (!target) return "请指定要拼刺刀的用户。";

      const parsedTarget = parseUserArgument(target);
      if (!parsedTarget) return "无法识别目标用户。";
      if (parsedTarget.platform !== session.platform) {
        return "暂不支持跨平台拼刺刀。";
      }
      if (parsedTarget.userId === session.userId) return "不能和自己拼刺刀。";

      const scopeId = getGroupScopeId(session);
      if (!scopeId) return "拼刺刀只能在群聊中使用。";

      const currentTime = now();
      const key: MatchupKey = {
        platform: session.platform,
        scopeId,
        dayKey: getShanghaiDayKey(currentTime),
        userAId: session.userId,
        userBId: parsedTarget.userId,
      };
      const existing = await repository.getMatchup(key);
      if (!existing) return "本群今日还没有这场比较记录，请先使用 bbcd 比较。";
      if (existing.winnerUserId) {
        return formatWinnerReply(
          existing.winnerUserId,
          existing.resolutionType
        );
      }
      if (existing.resolutionType !== null || existing.resolvedAt !== null) {
        return "这场比较不是有效的等长待决记录，不能拼刺刀。";
      }

      const dailyResults = await repository.getDailyResultsByUserIds(
        session.platform,
        key.dayKey,
        [session.userId, parsedTarget.userId]
      );
      const lengths = new Map(
        dailyResults.map((result) => [result.userId, result.length])
      );
      const currentLength = lengths.get(session.userId);
      const targetLength = lengths.get(parsedTarget.userId);
      if (
        currentLength === undefined ||
        targetLength === undefined ||
        currentLength !== targetLength
      ) {
        return "这场比较不是有效的等长待决记录，不能拼刺刀。";
      }

      const [userLowId, userHighId] = normalizeUserPair(
        session.userId,
        parsedTarget.userId
      );
      const material = JSON.stringify({
        version: 1,
        purpose: "bayonet",
        seed: config.seed,
        time: currentTime.toISOString(),
        platform: session.platform,
        userLowId,
        userHighId,
      });
      const candidateWinner =
        randomInRange(material, 2) === 0 ? userLowId : userHighId;
      const authoritative = await repository.resolveBayonetMatchup(
        key,
        candidateWinner,
        currentTime
      );
      if (!authoritative?.winnerUserId) {
        return "拼刺刀决胜失败，请稍后重试。";
      }
      return formatWinnerReply(
        authoritative.winnerUserId,
        authoritative.resolutionType
      );
    });

  const registerLengthRanking = (
    declaration: string,
    alias: string,
    title: string,
    order: "longest" | "shortest"
  ) => {
    ctx
      .command(declaration, title)
      .alias(alias)
      .action(async ({ session }, count) => {
        if (!session) return "无法获取当前会话信息。";
        if (!session.platform || !session.userId) return "无法获取用户信息。";
        const scopeId = getGroupScopeId(session);
        if (!scopeId) return "排行榜只能在群聊中使用。";
        const limit = parseRankingLimit(count, config.rankingDefaultLimit);
        if (!limit) return "排行榜数量必须是 1 到 30 之间的整数。";
        const dayKey = getShanghaiDayKey(now());
        const participants = await repository.getGroupDailyParticipants(
          session.platform,
          scopeId,
          dayKey
        );
        const results = await repository.getDailyResultsByUserIds(
          session.platform,
          dayKey,
          participants.map((participant) => participant.userId)
        );
        const entries = buildLengthRanking(participants, results, order);
        if (!entries.length) return "本群今天还没有排行榜数据。";
        const hasCaller = entries.some(
          (entry) => entry.userId === session.userId
        );
        return formatRanking<LengthRankingEntry>(
          title,
          entries,
          limit,
          session.userId,
          (entry) => `${entry.length}cm`,
          hasCaller ? undefined : "你今天尚未参与。"
        );
      });
  };

  registerLengthRanking(
    "jrcd.rank.longest [count:number]",
    "最长榜",
    "本群今日最长榜",
    "longest"
  );
  registerLengthRanking(
    "jrcd.rank.shortest [count:number]",
    "最短榜",
    "本群今日最短榜",
    "shortest"
  );

  ctx
    .command("jrcd.rank.fencer [count:number]", "本群今日击剑王榜")
    .alias("击剑王榜")
    .action(async ({ session }, count) => {
      if (!session) return "无法获取当前会话信息。";
      if (!session.platform || !session.userId) return "无法获取用户信息。";
      const scopeId = getGroupScopeId(session);
      if (!scopeId) return "排行榜只能在群聊中使用。";
      const limit = parseRankingLimit(count, config.rankingDefaultLimit);
      if (!limit) return "排行榜数量必须是 1 到 30 之间的整数。";
      const dayKey = getShanghaiDayKey(now());
      const [participants, matchups] = await Promise.all([
        repository.getGroupDailyParticipants(session.platform, scopeId, dayKey),
        repository.getGroupDailyMatchups(session.platform, scopeId, dayKey),
      ]);
      const entries = buildFencerRanking(participants, matchups);
      if (!entries.length) return "本群今天还没有击剑胜者。";
      const hasCaller = entries.some(
        (entry) => entry.userId === session.userId
      );
      return formatRanking<FencerRankingEntry>(
        "本群今日击剑王榜",
        entries,
        limit,
        session.userId,
        (entry) => `${entry.wins} 胜`,
        hasCaller ? undefined : "你今天尚未击败其他用户。"
      );
    });
}
