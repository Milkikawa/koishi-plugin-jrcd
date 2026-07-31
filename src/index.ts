import { Context } from "koishi";
import { registerInstantCommands } from "./commands";
import { Config, validateConfig } from "./config";
import { registerRankingPlugin } from "./ranking-plugin";

export const name = "jrcd";

export { Config, validateConfig };

export function apply(ctx: Context, config: Config): void {
  validateConfig(config);
  if (!config.enableRanking) {
    registerInstantCommands(ctx, config);
    return;
  }

  ctx.inject(["database"], (childCtx) => {
    registerRankingPlugin(childCtx, config);
  });
}
