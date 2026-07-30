import { Context } from "koishi";
import { registerInstantCommands } from "./commands";
import { Config } from "./config";
import { registerRankingPlugin } from "./ranking-plugin";

export const name = "jrcd";

export { Config };

export function apply(ctx: Context, config: Config): void {
  if (!config.enableRanking) {
    registerInstantCommands(ctx, config);
    return;
  }

  ctx.inject(["database"], (childCtx) => {
    registerRankingPlugin(childCtx, config);
  });
}
