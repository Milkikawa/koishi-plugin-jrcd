import assert from "node:assert/strict";
import test from "node:test";

import {
  RANKING_CLEANUP_INTERVAL,
  scheduleRankingCleanup,
} from "../src/ranking-plugin";

async function flushPromises(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
}

test("排行榜清理启动时异步执行并由 ctx.setInterval 每 6 小时调度", async () => {
  const calls: number[] = [];
  let scheduled: (() => void) | undefined;
  let interval: number | undefined;
  const ctx = {
    logger: () => ({ warn: () => undefined }),
    setInterval: (callback: () => void, delay: number) => {
      scheduled = callback;
      interval = delay;
    },
  };
  const repository = {
    cleanupExpiredData: async (retentionDays: number) => {
      calls.push(retentionDays);
      return "2026-07-27";
    },
  };

  scheduleRankingCleanup(ctx as never, { retentionDays: 3 }, repository as never);

  assert.equal(interval, RANKING_CLEANUP_INTERVAL);
  assert.equal(interval, 6 * 60 * 60 * 1000);
  assert.ok(scheduled);
  await flushPromises();
  assert.deepEqual(calls, [3]);

  scheduled();
  await flushPromises();
  assert.deepEqual(calls, [3, 3]);
});

test("排行榜清理失败记录 warn 且 promise rejection 已处理", async () => {
  const warnings: unknown[][] = [];
  const ctx = {
    logger: (name: string) => {
      assert.equal(name, "jrcd");
      return { warn: (...args: unknown[]) => warnings.push(args) };
    },
    setInterval: () => undefined,
  };
  const repository = {
    cleanupExpiredData: async () => {
      throw new Error("database unavailable");
    },
  };

  scheduleRankingCleanup(ctx as never, { retentionDays: 3 }, repository as never);
  await flushPromises();

  assert.equal(warnings.length, 1);
  assert.match(String(warnings[0]?.[0]), /清理过期排行榜数据失败/);
  assert.equal(warnings[0]?.[1], "database unavailable");
});
