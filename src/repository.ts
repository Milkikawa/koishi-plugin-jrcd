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
  "get" | "create" | "set" | "remove"
>;

export class JrcdRepository {
  private readonly matchupQueues = new Map<string, Promise<void>>();

  constructor(private readonly database: JrcdDatabase) {}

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

    return this.withMatchupLock(normalizedKey, async () => {
      const existing = await this.getOne(MATCHUP_TABLE, normalizedKey);
      if (
        !existing ||
        existing.winnerUserId !== null ||
        existing.resolutionType !== null
      ) {
        return existing;
      }

      await this.database.set(
        MATCHUP_TABLE,
        {
          ...normalizedKey,
          winnerUserId: null,
          resolutionType: null,
        },
        {
          winnerUserId,
          resolutionType: "bayonet",
          resolvedAt,
        }
      );
      return this.getOne(MATCHUP_TABLE, normalizedKey);
    });
  }

  getDailyResults(
    platform: string,
    dayKey: string
  ): Promise<JrcdDailyResult[]> {
    return this.database.get(DAILY_RESULT_TABLE, { platform, dayKey });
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

  private async withMatchupLock<T>(
    key: ReturnType<JrcdRepository["normalizeMatchupKey"]>,
    action: () => Promise<T>
  ): Promise<T> {
    const lockKey = JSON.stringify([
      key.platform,
      key.scopeId,
      key.dayKey,
      key.userLowId,
      key.userHighId,
    ]);
    const previous = this.matchupQueues.get(lockKey) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => current);
    this.matchupQueues.set(lockKey, tail);

    await previous;
    try {
      // Minato SQLite 的 set 不是原子 CAS；此锁只保证当前单进程、同一 repository
      // 实例内的读改写串行化。多进程/多实例协调留待后续基础设施处理。
      return await action();
    } finally {
      release();
      if (this.matchupQueues.get(lockKey) === tail) {
        this.matchupQueues.delete(lockKey);
      }
    }
  }

  private async getOne<
    T extends
      | typeof DAILY_RESULT_TABLE
      | typeof PARTICIPATION_TABLE
      | typeof MATCHUP_TABLE
  >(table: T, query: Parameters<JrcdDatabase["get"]>[1]) {
    const records = await this.database.get(table, query as never);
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
      // SQLite 驱动可能直接抛出原始 UNIQUE 错误；以权威重读区分竞争冲突和真实失败。
      const existing = await this.getOne(table, key);
      if (existing) return existing;
      throw error;
    }
  }
}
