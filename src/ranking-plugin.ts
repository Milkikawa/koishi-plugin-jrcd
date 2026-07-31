import type { Context } from "koishi";
import type { Config } from "./config";
import { registerRankingModels } from "./models";
import {
  registerPersistentCommands,
  type PersistentCommandDependencies,
} from "./ranking-commands";
import { JrcdRepository } from "./repository";

export const RANKING_CLEANUP_INTERVAL = 6 * 60 * 60 * 1000;

type CleanupRepository = Pick<JrcdRepository, "cleanupExpiredData">;

export function scheduleRankingCleanup(
  ctx: Context,
  config: Pick<Config, "retentionDays">,
  repository: CleanupRepository
): void {
  const logger = ctx.logger("jrcd");
  const cleanup = (): void => {
    void repository
      .cleanupExpiredData(config.retentionDays)
      .catch((error: unknown) => {
        logger.warn(
          "清理过期排行榜数据失败：%s",
          error instanceof Error ? error.message : String(error)
        );
      });
  };

  cleanup();
  ctx.setInterval(cleanup, RANKING_CLEANUP_INTERVAL);
}

export function registerRankingPlugin(
  ctx: Context,
  config: Config,
  dependencies: PersistentCommandDependencies = {}
): void {
  registerRankingModels(ctx);
  const repository = new JrcdRepository(ctx.database);
  registerPersistentCommands(ctx, config, repository, dependencies);
  scheduleRankingCleanup(ctx, config, repository);
}
