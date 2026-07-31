import assert from "node:assert/strict";
import test from "node:test";
import { RuntimeError } from "koishi";

import {
  DAILY_RESULT_TABLE,
  MATCHUP_TABLE,
  PARTICIPATION_TABLE,
} from "../src/models";
import { JrcdRepository } from "../src/repository";

const primaryKeys = {
  [DAILY_RESULT_TABLE]: ["platform", "dayKey", "userId"],
  [PARTICIPATION_TABLE]: ["platform", "scopeId", "dayKey", "userId"],
  [MATCHUP_TABLE]: ["platform", "scopeId", "dayKey", "userLowId", "userHighId"],
} as const;

function matches(record: any, query: any): boolean {
  return Object.entries(query).every(([field, expected]) => {
    if (expected && typeof expected === "object" && "$lt" in expected) {
      const actual = record[field];
      const upperBound = expected.$lt;
      if (typeof actual === "string" && typeof upperBound === "string") {
        return actual < upperBound;
      }
      if (typeof actual === "number" && typeof upperBound === "number") {
        return actual < upperBound;
      }
      if (typeof actual === "bigint" && typeof upperBound === "bigint") {
        return actual < upperBound;
      }
      return false;
    }
    if (expected && typeof expected === "object" && "$in" in expected) {
      const candidates = expected.$in;
      return Array.isArray(candidates) && candidates.includes(record[field]);
    }
    if (expected && typeof expected === "object" && "$exists" in expected) {
      return expected.$exists !== (record[field] == null);
    }
    return record[field] === expected;
  });
}

class FakeDatabase {
  rows = new Map<string, any[]>();
  calls: Array<{ action: string; table: string; query?: any }> = [];
  private transactionQueue = Promise.resolve();
  beforeCreate?: (table: string, record: any) => void | Promise<void>;
  beforeGet?: (table: string, query: any) => void | Promise<void>;
  beforeSet?: (table: string, query: any) => void | Promise<void>;

  async get(table: string, query: any) {
    this.calls.push({ action: "get", table, query });
    await this.beforeGet?.(table, query);
    return (this.rows.get(table) ?? []).filter((record) =>
      matches(record, query)
    );
  }

  async create(table: string, record: any) {
    await this.beforeCreate?.(table, record);
    const rows = this.rows.get(table) ?? [];
    const keys = primaryKeys[table as keyof typeof primaryKeys];
    if (rows.some((row) => keys.every((key) => row[key] === record[key]))) {
      throw new RuntimeError("duplicate-entry");
    }
    const saved = { ...record };
    rows.push(saved);
    this.rows.set(table, rows);
    this.calls.push({ action: "create", table });
    return saved;
  }

  async set(table: string, query: any, update: any) {
    this.calls.push({ action: "set", table, query });
    await this.beforeSet?.(table, query);
    let matched = 0;
    for (const record of this.rows.get(table) ?? []) {
      if (!matches(record, query)) continue;
      Object.assign(record, update);
      matched++;
    }
    return { matched, modified: matched };
  }

  async remove(table: string, query: any) {
    this.calls.push({ action: "remove", table, query });
    const rows = this.rows.get(table) ?? [];
    const kept = rows.filter((record) => !matches(record, query));
    this.rows.set(table, kept);
    return { removed: rows.length - kept.length };
  }

  async transact<T>(callback: (database: this) => Promise<T>): Promise<T> {
    const previous = this.transactionQueue;
    let release!: () => void;
    this.transactionQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    const snapshot = new Map(
      [...this.rows].map(([table, rows]) => [
        table,
        rows.map((record) => ({ ...record })),
      ])
    );
    try {
      return await callback(this);
    } catch (error) {
      this.rows = snapshot;
      throw error;
    } finally {
      release();
    }
  }

  seed(table: string, ...records: any[]) {
    this.rows.set(
      table,
      records.map((record) => ({ ...record }))
    );
  }
}

function createBarrier(parties: number): () => Promise<void> {
  let arrived = 0;
  let release!: () => void;
  const open = new Promise<void>((resolve) => {
    release = resolve;
  });

  return async () => {
    arrived++;
    if (arrived === parties) release();
    await open;
  };
}

const dailyKey = { platform: "mock", dayKey: "2026-07-29", userId: "u1" };
const matchupKey = {
  platform: "mock",
  scopeId: "group",
  dayKey: "2026-07-29",
  userAId: "b",
  userBId: "a",
};

test("getOrCreateDailyResult 保存 length+style，重复调用不覆盖首次值", async () => {
  const database = new FakeDatabase();
  const repository = new JrcdRepository(database as any);
  const createdAt = new Date("2026-07-29T01:00:00Z");

  const first = await repository.getOrCreateDailyResult({
    ...dailyKey,
    length: 8,
    style: "female",
    createdAt,
  });
  const repeated = await repository.getOrCreateDailyResult({
    ...dailyKey,
    length: 30,
    style: "male",
    createdAt: new Date("2026-07-29T02:00:00Z"),
  });

  assert.deepEqual(first, repeated);
  assert.equal(repeated.length, 8);
  assert.equal(repeated.style, "female");
  assert.equal(repeated.createdAt, createdAt);
  assert.equal(
    database.calls.filter((call) => call.action === "create").length,
    1
  );
});

test("create 抛非 RuntimeError 时若竞争记录已存在则重读权威结果", async () => {
  const database = new FakeDatabase();
  const repository = new JrcdRepository(database as any);
  const authoritative = {
    ...dailyKey,
    length: 11,
    style: "male",
    createdAt: new Date("2026-07-29T00:00:00Z"),
  };
  database.beforeCreate = (table) => {
    database.beforeCreate = undefined;
    database.seed(table, authoritative);
    throw new Error("SQLITE_CONSTRAINT_UNIQUE");
  };

  const result = await repository.getOrCreateDailyResult({
    ...dailyKey,
    length: 1,
    style: "female",
  });

  assert.deepEqual(result, authoritative);
  assert.equal(
    database.calls.filter((call) => call.action === "get").length,
    2
  );
});

test("并发 getOrCreateDailyResult 仅首个创建成功且冲突调用重读首值", async () => {
  const database = new FakeDatabase();
  const repository = new JrcdRepository(database as any);
  database.beforeCreate = createBarrier(2);

  const [first, second] = await Promise.all([
    repository.getOrCreateDailyResult({
      ...dailyKey,
      length: 8,
      style: "female",
      createdAt: new Date("2026-07-29T01:00:00Z"),
    }),
    repository.getOrCreateDailyResult({
      ...dailyKey,
      length: 30,
      style: "male",
      createdAt: new Date("2026-07-29T02:00:00Z"),
    }),
  ]);

  assert.deepEqual(second, first);
  assert.equal(first.length, 8);
  assert.equal(first.style, "female");
  assert.equal(database.rows.get(DAILY_RESULT_TABLE)?.length, 1);
  assert.equal(
    database.calls.filter((call) => call.action === "create").length,
    1
  );
});

test("非 duplicate-entry 错误原样传播且权威重读失败不掩盖 create 错误", async () => {
  const database = new FakeDatabase();
  const repository = new JrcdRepository(database as any);
  const failure = new Error("driver unavailable");
  database.beforeCreate = () => {
    throw failure;
  };

  await assert.rejects(
    repository.ensureParticipation(
      { ...dailyKey, scopeId: "group" },
      new Date("2026-07-29T01:00:00Z")
    ),
    (error) => error === failure
  );

  let getCalls = 0;
  database.beforeGet = () => {
    getCalls++;
    if (getCalls === 2) throw new Error("read unavailable");
  };
  await assert.rejects(
    repository.ensureParticipation(
      { ...dailyKey, scopeId: "another-group" },
      new Date("2026-07-29T02:00:00Z")
    ),
    (error) => error === failure
  );
});

test("ensureParticipation 不覆盖首次 firstSeenAt 且冲突后重读", async () => {
  const database = new FakeDatabase();
  const repository = new JrcdRepository(database as any);
  const key = { ...dailyKey, scopeId: "group" };
  const firstSeenAt = new Date("2026-07-29T01:00:00Z");
  const first = await repository.ensureParticipation(key, firstSeenAt);
  const repeated = await repository.ensureParticipation(
    key,
    new Date("2026-07-29T02:00:00Z")
  );

  assert.deepEqual(first, repeated);
  assert.equal(repeated.firstSeenAt, firstSeenAt);

  const racingDatabase = new FakeDatabase();
  const racingRepository = new JrcdRepository(racingDatabase as any);
  const authoritative = {
    ...key,
    firstSeenAt: new Date("2026-07-29T00:30:00Z"),
  };
  racingDatabase.beforeCreate = (table) => {
    racingDatabase.beforeCreate = undefined;
    racingDatabase.seed(table, authoritative);
  };
  const raced = await racingRepository.ensureParticipation(
    key,
    new Date("2026-07-29T03:00:00Z")
  );
  assert.deepEqual(raced, authoritative);
  assert.equal(
    racingDatabase.calls.filter((call) => call.action === "get").length,
    2
  );
});

test("ensureMatchup 规范化 A-B/B-A，长度不同立即决胜且重复不覆盖", async () => {
  const database = new FakeDatabase();
  const repository = new JrcdRepository(database as any);
  const comparedAt = new Date("2026-07-29T03:00:00Z");
  const first = await repository.ensureMatchup({
    ...matchupKey,
    userALength: 20,
    userBLength: 10,
    firstComparedAt: comparedAt,
  });
  const repeated = await repository.ensureMatchup({
    ...matchupKey,
    userAId: "a",
    userBId: "b",
    userALength: 30,
    userBLength: 1,
    firstComparedAt: new Date("2026-07-29T04:00:00Z"),
  });

  assert.equal(first.userLowId, "a");
  assert.equal(first.userHighId, "b");
  assert.equal(first.winnerUserId, "b");
  assert.equal(first.resolutionType, "length");
  assert.equal(first.resolvedAt, comparedAt);
  assert.deepEqual(repeated, first);
});

test("ensureMatchup 等长保持 null，duplicate-entry 返回已有已决记录", async () => {
  const database = new FakeDatabase();
  const repository = new JrcdRepository(database as any);
  const pending = await repository.ensureMatchup({
    ...matchupKey,
    userALength: 12,
    userBLength: 12,
  });
  assert.equal(pending.winnerUserId, null);
  assert.equal(pending.resolutionType, null);
  assert.equal(pending.resolvedAt, null);

  const database2 = new FakeDatabase();
  const repository2 = new JrcdRepository(database2 as any);
  const authoritative = {
    platform: "mock",
    scopeId: "group",
    dayKey: "2026-07-29",
    userLowId: "a",
    userHighId: "b",
    winnerUserId: "a",
    resolutionType: "bayonet",
    firstComparedAt: new Date("2026-07-29T01:00:00Z"),
    resolvedAt: new Date("2026-07-29T02:00:00Z"),
  };
  database2.beforeCreate = (table) => {
    database2.beforeCreate = undefined;
    database2.seed(table, authoritative);
  };
  const result = await repository2.ensureMatchup({
    ...matchupKey,
    userALength: 12,
    userBLength: 12,
  });
  assert.deepEqual(result, authoritative);
});

test("getMatchup 对 A-B/B-A 使用同一规范化查询，repository 边界拒绝自配对", async () => {
  const database = new FakeDatabase();
  const repository = new JrcdRepository(database as any);
  const created = await repository.ensureMatchup({
    ...matchupKey,
    userALength: 2,
    userBLength: 1,
  });
  const reversed = await repository.getMatchup({
    ...matchupKey,
    userAId: "a",
    userBId: "b",
  });
  assert.deepEqual(reversed, created);

  await assert.rejects(
    repository.ensureMatchup({
      ...matchupKey,
      userAId: "a",
      userBId: "a",
      userALength: 2,
      userBLength: 2,
    }),
    RangeError
  );
});

test("resolveBayonetMatchup 跨 repository 并发决胜仅首次候选生效", async () => {
  const database = new FakeDatabase();
  const repository = new JrcdRepository(database as any);
  const secondRepository = new JrcdRepository(database as any);
  await repository.ensureMatchup({
    ...matchupKey,
    userALength: 10,
    userBLength: 10,
  });

  const resolvedAtA = new Date("2026-07-29T05:00:00Z");
  const resolvedAtB = new Date("2026-07-29T06:00:00Z");
  const [resolvedA, resolvedB] = await Promise.all([
    repository.resolveBayonetMatchup(matchupKey, "a", resolvedAtA),
    secondRepository.resolveBayonetMatchup(matchupKey, "b", resolvedAtB),
  ]);

  assert.deepEqual(resolvedB, resolvedA);
  assert.ok(resolvedA);
  assert.equal(resolvedA.winnerUserId, "a");
  assert.equal(resolvedA.resolutionType, "bayonet");
  assert.equal(resolvedA.resolvedAt, resolvedAtA);
  const sets = database.calls.filter((call) => call.action === "set");
  assert.equal(sets.length, 2);
  assert.deepEqual(sets[0].query.winnerUserId, { $exists: false });
  assert.deepEqual(sets[0].query.resolutionType, { $exists: false });
  assert.deepEqual(sets[1].query.winnerUserId, { $exists: false });
  assert.deepEqual(sets[1].query.resolutionType, { $exists: false });
  assert.equal(database.rows.get(MATCHUP_TABLE)?.length, 1);
  assert.equal(database.calls.at(-1)?.action, "get");

  await assert.rejects(
    repository.resolveBayonetMatchup(matchupKey, "outsider"),
    RangeError
  );
});

test("getDailyResultsByUserIds 去重、空数组并按 500 分批查询", async () => {
  const database = new FakeDatabase();
  const repository = new JrcdRepository(database as any);
  database.seed(
    DAILY_RESULT_TABLE,
    ...Array.from({ length: 501 }, (_, index) => ({
      platform: "mock",
      dayKey: "2026-07-29",
      userId: `u${index}`,
      length: index,
      style: "male",
    }))
  );

  assert.deepEqual(
    await repository.getDailyResultsByUserIds("mock", "2026-07-29", []),
    []
  );
  const results = await repository.getDailyResultsByUserIds(
    "mock",
    "2026-07-29",
    [...Array.from({ length: 501 }, (_, index) => `u${index}`), "u0"]
  );
  assert.equal(results.length, 501);
  const inQueries = database.calls.filter(
    (call) => call.action === "get" && call.query?.userId?.$in
  );
  assert.equal(inQueries.length, 2);
  assert.equal(inQueries[0].query.userId.$in.length, 500);
  assert.equal(inQueries[1].query.userId.$in.length, 1);
});

test("原始群日查询接口按作用域返回 participants/results/matchups", async () => {
  const database = new FakeDatabase();
  const repository = new JrcdRepository(database as any);
  database.seed(DAILY_RESULT_TABLE, { ...dailyKey, length: 3, style: "male" });
  database.seed(PARTICIPATION_TABLE, { ...dailyKey, scopeId: "group" });
  database.seed(MATCHUP_TABLE, {
    platform: "mock",
    scopeId: "group",
    dayKey: "2026-07-29",
    userLowId: "a",
    userHighId: "b",
  });

  assert.equal(
    (await repository.getDailyResults("mock", "2026-07-29")).length,
    1
  );
  assert.equal(
    (await repository.getGroupDailyParticipants("mock", "group", "2026-07-29"))
      .length,
    1
  );
  assert.equal(
    (await repository.getGroupDailyMatchups("mock", "group", "2026-07-29"))
      .length,
    1
  );
});

test("withTransaction 回调失败时回滚且事务 repository 禁止嵌套事务", async () => {
  const database = new FakeDatabase();
  const repository = new JrcdRepository(database as any);
  await assert.rejects(
    repository.withTransaction(async (transaction) => {
      await transaction.getOrCreateDailyResult({
        ...dailyKey,
        length: 10,
        style: "male",
      });
      assert.throws(() => transaction.withTransaction(async () => undefined));
      throw new Error("rollback");
    }),
    /rollback/
  );
  assert.equal(database.rows.get(DAILY_RESULT_TABLE)?.length ?? 0, 0);
});

test("cleanupExpiredData 保留 cutoff 边界并按 matchup→participation→daily 删除", async () => {
  const database = new FakeDatabase();
  const repository = new JrcdRepository(database as any);
  for (const table of [
    MATCHUP_TABLE,
    PARTICIPATION_TABLE,
    DAILY_RESULT_TABLE,
  ]) {
    database.seed(
      table,
      { dayKey: "2026-01-29", marker: "expired" },
      { dayKey: "2026-01-30", marker: "cutoff" },
      { dayKey: "2026-02-01", marker: "today" }
    );
  }

  const cutoff = await repository.cleanupExpiredData(
    3,
    new Date("2026-02-01T04:00:00Z")
  );
  assert.equal(cutoff, "2026-01-30");
  const removes = database.calls.filter((call) => call.action === "remove");
  assert.deepEqual(
    removes.map((call) => call.table),
    [MATCHUP_TABLE, PARTICIPATION_TABLE, DAILY_RESULT_TABLE]
  );
  for (const table of [
    MATCHUP_TABLE,
    PARTICIPATION_TABLE,
    DAILY_RESULT_TABLE,
  ]) {
    assert.deepEqual(
      database.rows.get(table)?.map((row) => row.marker),
      ["cutoff", "today"]
    );
  }
});
