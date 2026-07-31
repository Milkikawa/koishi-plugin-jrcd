import type {
  JrcdDailyResult,
  JrcdGroupDailyMatchup,
  JrcdGroupDailyParticipation,
} from "./models";

export interface RankedEntry {
  userId: string;
  firstSeenAt: Date;
  rank: number;
}

export interface LengthRankingEntry extends RankedEntry {
  length: number;
}

export interface FencerRankingEntry extends RankedEntry {
  wins: number;
}

export interface RankingSelection<T extends RankedEntry> {
  top: T[];
  caller?: T;
}

type LengthOrder = "longest" | "shortest";

function compareTieBreakers(
  a: Pick<RankedEntry, "userId" | "firstSeenAt">,
  b: Pick<RankedEntry, "userId" | "firstSeenAt">
): number {
  return (
    a.firstSeenAt.getTime() - b.firstSeenAt.getTime() ||
    (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0)
  );
}

function assignCompetitionRanks<T extends Omit<RankedEntry, "rank">>(
  entries: T[],
  scoreOf: (entry: T) => number
): Array<T & { rank: number }> {
  let previousScore: number | undefined;
  let currentRank = 0;
  return entries.map((entry, index) => {
    const score = scoreOf(entry);
    if (index === 0 || score !== previousScore) currentRank = index + 1;
    previousScore = score;
    return { ...entry, rank: currentRank };
  });
}

export function buildLengthRanking(
  participants: JrcdGroupDailyParticipation[],
  results: JrcdDailyResult[],
  order: LengthOrder
): LengthRankingEntry[] {
  const resultByUserId = new Map(
    results.map((result) => [result.userId, result])
  );
  const entries = participants.flatMap((participant) => {
    const result = resultByUserId.get(participant.userId);
    return result
      ? [
          {
            userId: participant.userId,
            firstSeenAt: participant.firstSeenAt,
            length: result.length,
          },
        ]
      : [];
  });

  entries.sort((a, b) => {
    const scoreOrder =
      order === "longest" ? b.length - a.length : a.length - b.length;
    return scoreOrder || compareTieBreakers(a, b);
  });
  return assignCompetitionRanks(entries, (entry) => entry.length);
}

export function buildFencerRanking(
  participants: JrcdGroupDailyParticipation[],
  matchups: JrcdGroupDailyMatchup[]
): FencerRankingEntry[] {
  const wins = new Map<string, number>();
  for (const matchup of matchups) {
    if (!matchup.winnerUserId) continue;
    wins.set(matchup.winnerUserId, (wins.get(matchup.winnerUserId) ?? 0) + 1);
  }

  const entries = participants.flatMap((participant) => {
    const count = wins.get(participant.userId) ?? 0;
    return count > 0
      ? [
          {
            userId: participant.userId,
            firstSeenAt: participant.firstSeenAt,
            wins: count,
          },
        ]
      : [];
  });
  entries.sort((a, b) => b.wins - a.wins || compareTieBreakers(a, b));
  return assignCompetitionRanks(entries, (entry) => entry.wins);
}

export function selectRankingEntries<T extends RankedEntry>(
  entries: T[],
  limit: number,
  callerUserId: string
): RankingSelection<T> {
  const top = entries.slice(0, limit);
  const caller = entries.find((entry) => entry.userId === callerUserId);
  return {
    top,
    caller: caller && !top.includes(caller) ? caller : undefined,
  };
}
