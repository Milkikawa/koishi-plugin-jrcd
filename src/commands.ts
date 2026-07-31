import { Context, type Fragment } from "koishi";
import { registerCommandAliases } from "./command-aliases";
import type { Config } from "./config";
import {
  compareDailyResults,
  selectComparisonMessage,
  type ComparisonResult,
} from "./comparison";
import { createDailyResult, formatDailyResult } from "./daily";
import { createUserIdentity, parseUserArgument } from "./identity";
import { mentionTextFragment } from "./messages";

export { parseUserArgument } from "./identity";
export type { UserIdentity } from "./identity";

export function formatComparisonReply(
  comparison: ComparisonResult,
  config: Config,
  callerUserId: string,
  options: { canUseBayonet?: boolean } = {}
): Fragment {
  const message = selectComparisonMessage(comparison, config, options);

  if (comparison.relation === "equal") {
    return mentionTextFragment(callerUserId, `你和对方一样长。${message}`);
  }

  const relationText = comparison.relation === "longer" ? "长" : "短";
  return mentionTextFragment(
    callerUserId,
    `你的牛~牛长度比对方${relationText}${comparison.difference}cm。${message}`
  );
}

export function registerInstantCommands(ctx: Context, config: Config): void {
  const jrcdCommand = ctx
    .command("jrcd", "查看今天的牛牛长度")
    .action(({ session }) => {
      if (!session) return "无法获取当前会话信息。";
      if (!session.platform) return "无法获取当前平台信息。";
      if (!session.userId) return "无法获取你的用户信息。";

      const current = createUserIdentity(session.platform, session.userId);
      const result = createDailyResult(config.seed, current.userKey);
      return mentionTextFragment(
        session.userId,
        formatDailyResult(result, config)
      );
    });

  const bbcdCommand = ctx
    .command("bbcd <target:user>", "比较今天的牛牛长度")
    .action(({ session }, target) => {
      if (!session) return "无法获取当前会话信息。";
      if (!session.platform) return "无法获取当前平台信息。";
      if (!session.userId) return "无法获取你的用户信息。";
      if (!target) return "请指定要比较的用户。";

      const parsedTarget = parseUserArgument(target);
      if (!parsedTarget) return "无法识别目标用户。";
      if (parsedTarget.platform !== session.platform) {
        return "暂不支持跨平台比较。";
      }
      if (parsedTarget.userId === session.userId) return "不能和自己比较。";

      const current = createUserIdentity(session.platform, session.userId);
      const now = new Date();
      const currentResult = createDailyResult(
        config.seed,
        current.userKey,
        now
      );
      const targetResult = createDailyResult(
        config.seed,
        parsedTarget.userKey,
        now
      );
      const comparison = compareDailyResults(currentResult, targetResult);
      return formatComparisonReply(comparison, config, session.userId);
    });

  registerCommandAliases({ jrcd: jrcdCommand, bbcd: bbcdCommand }, config);
}

export const registerCommands = registerInstantCommands;
