import assert from "node:assert/strict";
import test from "node:test";

import {
  buildFencerRanking,
  buildLengthRanking,
  selectRankingEntries,
} from "../src/ranking";

const dayKey = "2026-07-29";
const platform = "mock";
const scopeId = "group";
const at = (hour: number) => new Date(`2026-07-29T0${hour}:00:00Z`);
const participant = (userId: string, hour: number) => ({
  platform,
  scopeId,
  dayKey,
  userId,
  firstSeenAt: at(hour),
});
const result = (userId: string, length: number) => ({
  platform,
  dayKey,
  userId,
  length,
  style: "male" as const,
  createdAt: at(0),
});

const participants = [
  participant("d", 4),
  participant("b", 2),
  participant("a", 1),
  participant("c", 3),
];
const results = [result("a", 20), result("b", 15), result("c", 15), result("d", 5)];

test("长度榜排序、稳定同分与竞赛排名", () => {
  assert.deepEqual(
    buildLengthRanking(participants, results, "longest").map(({ userId, rank }) => [userId, rank]),
    [["a", 1], ["b", 2], ["c", 2], ["d", 4]]
  );
  assert.deepEqual(
    buildLengthRanking(participants, results, "shortest").map(({ userId, rank }) => [userId, rank]),
    [["d", 1], ["b", 2], ["c", 2], ["a", 4]]
  );
});

test("长度榜只纳入参与表用户，TopN 保留榜外调用者真实排名", () => {
  const ranked = buildLengthRanking(participants.slice(0, 3), [...results, result("outsider", 30)], "longest");
  const selected = selectRankingEntries(ranked, 1, "d");
  assert.deepEqual(selected.top.map((entry) => entry.userId), ["a"]);
  assert.equal(selected.caller?.userId, "d");
  assert.equal(selected.caller?.rank, 3);
});

test("击剑榜聚合已决 matchup，忽略 null 与零胜用户", () => {
  const matchup = (low: string, high: string, winnerUserId: string | null) => ({
    platform,
    scopeId,
    dayKey,
    userLowId: low,
    userHighId: high,
    winnerUserId,
    resolutionType: winnerUserId ? "length" as const : null,
    firstComparedAt: at(1),
    resolvedAt: winnerUserId ? at(1) : null,
  });
  const ranked = buildFencerRanking(participants, [
    matchup("a", "b", "a"),
    matchup("a", "c", "a"),
    matchup("b", "c", "b"),
    matchup("c", "d", null),
  ]);
  assert.deepEqual(ranked.map(({ userId, wins, rank }) => [userId, wins, rank]), [
    ["a", 2, 1],
    ["b", 1, 2],
  ]);
});
