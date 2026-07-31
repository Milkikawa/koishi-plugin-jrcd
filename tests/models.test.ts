import assert from "node:assert/strict";
import test from "node:test";
import { Context } from "koishi";

import {
  DAILY_RESULT_TABLE,
  MATCHUP_TABLE,
  PARTICIPATION_TABLE,
  registerRankingModels,
} from "../src/models";

function fieldMetadata(model: any, field: string) {
  return model.tables[field.split(".")[0]]?.fields[field.split(".")[1]];
}

test("registerRankingModels 声明三表组合主键和群日查询索引", () => {
  const ctx = new Context();
  registerRankingModels(ctx);

  const daily = ctx.model.tables[DAILY_RESULT_TABLE];
  const participation = ctx.model.tables[PARTICIPATION_TABLE];
  const matchup = ctx.model.tables[MATCHUP_TABLE];

  assert.deepEqual(daily.primary, ["platform", "dayKey", "userId"]);
  assert.deepEqual(participation.primary, [
    "platform",
    "scopeId",
    "dayKey",
    "userId",
  ]);
  assert.deepEqual(matchup.primary, [
    "platform",
    "scopeId",
    "dayKey",
    "userLowId",
    "userHighId",
  ]);
  assert.deepEqual(Object.keys(daily.indexes[0].keys), ["platform", "dayKey"]);
  assert.deepEqual(Object.keys(participation.indexes[0].keys), [
    "platform",
    "scopeId",
    "dayKey",
  ]);
  assert.deepEqual(Object.keys(matchup.indexes[0].keys), [
    "platform",
    "scopeId",
    "dayKey",
  ]);
});

test("模型保存完整每日结果并准确声明待决 nullable 字段", () => {
  const ctx = new Context();
  registerRankingModels(ctx);

  assert.ok(fieldMetadata(ctx.model, `${DAILY_RESULT_TABLE}.length`));
  assert.ok(fieldMetadata(ctx.model, `${DAILY_RESULT_TABLE}.style`));
  assert.equal(
    fieldMetadata(ctx.model, `${MATCHUP_TABLE}.winnerUserId`).nullable,
    true
  );
  assert.equal(
    fieldMetadata(ctx.model, `${MATCHUP_TABLE}.resolutionType`).nullable,
    true
  );
  assert.equal(
    fieldMetadata(ctx.model, `${MATCHUP_TABLE}.resolvedAt`).nullable,
    true
  );
  const nonNullableFields = {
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
      "firstComparedAt",
    ],
  };
  for (const [table, fields] of Object.entries(nonNullableFields)) {
    for (const field of fields) {
      assert.equal(
        fieldMetadata(ctx.model, `${table}.${field}`).nullable,
        false
      );
    }
  }
  assert.equal(
    fieldMetadata(ctx.model, `${DAILY_RESULT_TABLE}.platform`).length,
    64
  );
  assert.equal(
    fieldMetadata(ctx.model, `${DAILY_RESULT_TABLE}.userId`).length,
    191
  );
  assert.equal(
    fieldMetadata(ctx.model, `${PARTICIPATION_TABLE}.scopeId`).length,
    191
  );
  assert.equal(
    fieldMetadata(ctx.model, `${MATCHUP_TABLE}.userLowId`).length,
    191
  );
  assert.equal(
    fieldMetadata(ctx.model, `${MATCHUP_TABLE}.winnerUserId`).length,
    191
  );
});
