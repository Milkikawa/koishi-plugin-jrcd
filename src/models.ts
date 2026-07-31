import type { Context } from "koishi";
import type { DailyStyle } from "./daily";

export const DAILY_RESULT_TABLE = "jrcd_daily_result" as const;
export const PARTICIPATION_TABLE = "jrcd_group_daily_participation" as const;
export const MATCHUP_TABLE = "jrcd_group_daily_matchup" as const;

export type MatchupResolutionType = "length" | "bayonet";

export interface JrcdDailyResult {
  platform: string;
  dayKey: string;
  userId: string;
  length: number;
  style: DailyStyle;
  createdAt: Date;
}

export interface JrcdGroupDailyParticipation {
  platform: string;
  scopeId: string;
  dayKey: string;
  userId: string;
  firstSeenAt: Date;
}

export interface JrcdGroupDailyMatchup {
  platform: string;
  scopeId: string;
  dayKey: string;
  userLowId: string;
  userHighId: string;
  winnerUserId: string | null;
  resolutionType: MatchupResolutionType | null;
  firstComparedAt: Date;
  resolvedAt: Date | null;
}

declare module "koishi" {
  interface Tables {
    jrcd_daily_result: JrcdDailyResult;
    jrcd_group_daily_participation: JrcdGroupDailyParticipation;
    jrcd_group_daily_matchup: JrcdGroupDailyMatchup;
  }
}

export function registerRankingModels(ctx: Context): void {
  ctx.model.extend(
    DAILY_RESULT_TABLE,
    {
      platform: { type: "string", length: 64, nullable: false },
      dayKey: { type: "string", length: 10, nullable: false },
      userId: { type: "string", length: 191, nullable: false },
      length: { type: "unsigned", length: 2, nullable: false },
      style: { type: "string", length: 6, nullable: false },
      createdAt: { type: "timestamp", nullable: false },
    },
    {
      primary: ["platform", "dayKey", "userId"],
      indexes: [["platform", "dayKey"]],
    }
  );

  ctx.model.extend(
    PARTICIPATION_TABLE,
    {
      platform: { type: "string", length: 64, nullable: false },
      scopeId: { type: "string", length: 191, nullable: false },
      dayKey: { type: "string", length: 10, nullable: false },
      userId: { type: "string", length: 191, nullable: false },
      firstSeenAt: { type: "timestamp", nullable: false },
    },
    {
      primary: ["platform", "scopeId", "dayKey", "userId"],
      indexes: [["platform", "scopeId", "dayKey"]],
    }
  );

  ctx.model.extend(
    MATCHUP_TABLE,
    {
      platform: { type: "string", length: 64, nullable: false },
      scopeId: { type: "string", length: 191, nullable: false },
      dayKey: { type: "string", length: 10, nullable: false },
      userLowId: { type: "string", length: 191, nullable: false },
      userHighId: { type: "string", length: 191, nullable: false },
      winnerUserId: { type: "string", length: 191, nullable: true },
      resolutionType: { type: "string", length: 7, nullable: true },
      firstComparedAt: { type: "timestamp", nullable: false },
      resolvedAt: { type: "timestamp", nullable: true },
    },
    {
      primary: ["platform", "scopeId", "dayKey", "userLowId", "userHighId"],
      indexes: [["platform", "scopeId", "dayKey"]],
    }
  );
}
