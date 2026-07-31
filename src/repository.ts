import type { Context } from "koishi";
import type { DailyStyle } from "./daily";
import { getRetentionCutoffDayKey } from "./daily";
import { normalizeUserPair } from "./identity";
import {
  DAILY_RESULT_TABLE,
  MATCHUP_TABLE,
  PARTICIPATION_TABLE,
  type JrcdDailyResult,
  type JrcdGroupDailyMatchup,
  type JrcdGroupDailyParticipation,
} from "./models";

export interface DailyResultKey {
  platform: string;
  dayKey: string;
  userId: string;
}

export interface DailyResultCandidate extends DailyResultKey {
  length: number;
  style: DailyStyle;
  createdAt?: Date;
}

export interface ParticipationKey {
  platform: string;
  scopeId: string;
  dayKey: string;
  userId: string;
}

export interface MatchupKey {
  platform: string;
  scopeId: string;
  dayKey: string;
  userAId: string;
  userBId: string;
}

export interface MatchupCandidate extends MatchupKey {
  userALength: number;
  userBLength: number;
  firstComparedAt?: Date;
}

type JrcdDatabase = Pick<
  Context["database"],
  "get" | "create" | "set" | "remove" | "transact"
>;

export class JrcdRepository {
  constructor(
    private readonly database: JrcdDatabase,
    private readonly transactional = false
  ) {}

  withTransaction<T>(
    callback: (repository: JrcdRepository) => Promise<T>
  ): Promise<T> {
    if (this.transactional) {
      throw new Error("nested transactions are not supported");
    }
    return this.database.transact((database) =>
      callback(new JrcdRepository(database, true))
    ) as Promise<T>;
  }

  async getOrCreateDailyResult(
    candidate: DailyResultCandidate
  ): Promise<JrcdDailyResult> {
    const key: DailyResultKey = {
      platform: candidate.platform,
      dayKey: candidate.dayKey,
      userId: candidate.userId,
    };
    const existing = await this.getOne(DAILY_RESULT_TABLE, key);
    if (existing) return existing;

    const record: JrcdDailyResult = {
      ...key,
      length: candidate.length,
      style: candidate.style,
      createdAt: candidate.createdAt ?? new Date(),
    };
    return this.createOrReadExisting(DAILY_RESULT_TABLE, record, key);
  }

  async ensureParticipation(
    key: ParticipationKey,
    firstSeenAt = new Date()
  ): Promise<JrcdGroupDailyParticipation> {
    const existing = await this.getOne(PARTICIPATION_TABLE, key);
    if (existing) return existing;

    const record: JrcdGroupDailyParticipation = { ...key, firstSeenAt };
    return this.createOrReadExisting(PARTICIPATION_TABLE, record, key);
  }

  async ensureMatchup(
    candidate: MatchupCandidate
  ): Promise<JrcdGroupDailyMatchup> {
    const key = this.normalizeMatchupKey(candidate);
    const existing = await this.getOne(MATCHUP_TABLE, key);
    if (existing) return existing;

    const now = candidate.firstComparedAt ?? new Date();
    const winnerUserId =
      candidate.userALength === candidate.userBLength
        ? null
        : candidate.userALength > candidate.userBLength
        ? candidate.userAId
        : candidate.userBId;
    const record: JrcdGroupDailyMatchup = {
      ...key,
      winnerUserId,
      resolutionType: winnerUserId ? "length" : null,
      firstComparedAt: now,
      resolvedAt: winnerUserId ? now : null,
    };
    return this.createOrReadExisting(MATCHUP_TABLE, record, key);
  }

  async getMatchup(
    key: MatchupKey
  ): Promise<JrcdGroupDailyMatchup | undefined> {
    return this.getOne(MATCHUP_TABLE, this.normalizeMatchupKey(key));
  }

  async resolveBayonetMatchup(
    key: MatchupKey,
    winnerUserId: string,
    resolvedAt = new Date()
  ): Promise<JrcdGroupDailyMatchup | undefined> {
    const normalizedKey = this.normalizeMatchupKey(key);
    if (
      winnerUserId !== normalizedKey.userLowId &&
      winnerUserId !== normalizedKey.userHighId
    ) {
      throw new RangeError("winnerUserId 必须是配对双方之一");
    }

    if (this.transactional) {
      return this.resolveBayonetInDatabase(
        this.database,
        normalizedKey,
        winnerUserId,
        resolvedAt
      );
    }
    await this.database.transact(async (database) => {
      await this.resolveBayonetInDatabase(
        database,
        normalizedKey,
        winnerUserId,
        resolvedAt
      );
    });
    return this.getOne(MATCHUP_TABLE, normalizedKey);
  }

  getDailyResults(
    platform: string,
    dayKey: string
  ): Promise<JrcdDailyResult[]> {
    return this.database.get(DAILY_RESULT_TABLE, { platform, dayKey });
  }

  async getDailyResultsByUserIds(
    platform: string,
    dayKey: string,
    userIds: string[]
  ): Promise<JrcdDailyResult[]> {
    const uniqueUserIds = [...new Set(userIds)];
    if (!uniqueUserIds.length) return [];

    const results: JrcdDailyResult[] = [];
    for (let index = 0; index < uniqueUserIds.length; index += 500) {
      const chunk = uniqueUserIds.slice(index, index + 500);
      results.push(
        ...(await this.database.get(DAILY_RESULT_TABLE, {
          platform,
          dayKey,
          userId: { $in: chunk },
        }))
      );
    }
    return results;
  }

  getGroupDailyParticipants(
    platform: string,
    scopeId: string,
    dayKey: string
  ): Promise<JrcdGroupDailyParticipation[]> {
    return this.database.get(PARTICIPATION_TABLE, {
      platform,
      scopeId,
      dayKey,
    });
  }

  getGroupDailyMatchups(
    platform: string,
    scopeId: string,
    dayKey: string
  ): Promise<JrcdGroupDailyMatchup[]> {
    return this.database.get(MATCHUP_TABLE, { platform, scopeId, dayKey });
  }

  async cleanupExpiredData(
    retentionDays = 3,
    now = new Date()
  ): Promise<string> {
    const cutoffDayKey = getRetentionCutoffDayKey(now, retentionDays);
    const expired = { dayKey: { $lt: cutoffDayKey } } as const;
    await this.database.remove(MATCHUP_TABLE, expired);
    await this.database.remove(PARTICIPATION_TABLE, expired);
    await this.database.remove(DAILY_RESULT_TABLE, expired);
    return cutoffDayKey;
  }

  private normalizeMatchupKey(key: MatchupKey) {
    if (key.userAId === key.userBId) {
      throw new RangeError("配对双方不能是同一用户");
    }

    const [userLowId, userHighId] = normalizeUserPair(key.userAId, key.userBId);
    return {
      platform: key.platform,
      scopeId: key.scopeId,
      dayKey: key.dayKey,
      userLowId,
      userHighId,
    };
  }

  private async resolveBayonetInDatabase(
    database: JrcdDatabase,
    key: ReturnType<JrcdRepository["normalizeMatchupKey"]>,
    winnerUserId: string,
    resolvedAt: Date
  ): Promise<JrcdGroupDailyMatchup | undefined> {
    await database.set(
      MATCHUP_TABLE,
      {
        ...key,
        winnerUserId: { $exists: false },
        resolutionType: { $exists: false },
      },
      { winnerUserId, resolutionType: "bayonet", resolvedAt }
    );
    return this.getOneFromDatabase(database, MATCHUP_TABLE, key);
  }

  private getOne<
    T extends
      | typeof DAILY_RESULT_TABLE
      | typeof PARTICIPATION_TABLE
      | typeof MATCHUP_TABLE
  >(table: T, query: Parameters<JrcdDatabase["get"]>[1]) {
    return this.getOneFromDatabase(this.database, table, query);
  }

  private async getOneFromDatabase<
    T extends
      | typeof DAILY_RESULT_TABLE
      | typeof PARTICIPATION_TABLE
      | typeof MATCHUP_TABLE
  >(
    database: JrcdDatabase,
    table: T,
    query: Parameters<JrcdDatabase["get"]>[1]
  ) {
    const records = await database.get(table, query as never);
    return records[0];
  }

  private async createOrReadExisting<
    T extends
      | typeof DAILY_RESULT_TABLE
      | typeof PARTICIPATION_TABLE
      | typeof MATCHUP_TABLE
  >(
    table: T,
    record: Parameters<JrcdDatabase["create"]>[1],
    key: Parameters<JrcdDatabase["get"]>[1]
  ) {
    try {
      return await this.database.create(table, record as never);
    } catch (error) {
      // 驱动可能直接抛出原始唯一键错误；仅在权威记录确实存在时将其视为竞争冲突。
      try {
        const existing = await this.getOne(table, key);
        if (existing) return existing;
      } catch {
        // 重读失败不能掩盖触发降级路径的原始 create 错误。
      }
      throw error;
    }
  }
}
