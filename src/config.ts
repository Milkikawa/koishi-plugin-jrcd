import { Schema } from "koishi";
import {
  normalizeCommandAliases,
  type CommandAliasConfig,
} from "./command-aliases";

export interface Config extends CommandAliasConfig {
  seed: string;
  enableRanking: boolean;
  rankingDefaultLimit: number;
  retentionDays: number;
  longestRankingTitle: string;
  shortestRankingTitle: string;
  fencerRankingTitle: string;
  lengthRankingEmptyMessage: string;
  fencerRankingEmptyMessage: string;
  lengthRankingNotParticipatedMessage: string;
  fencerRankingZeroWinsMessage: string;
  instantEqualMessage: string;
  persistentEqualMessage: string;
  bayonetLengthWinnerMessage: string;
  bayonetWinnerMessage: string;
  longerLargeGapMessage: string;
  longerMediumGapMessage: string;
  longerSmallGapMessage: string;
  shorterLargeGapMessage: string;
  shorterMediumGapMessage: string;
  shorterSmallGapMessage: string;
  // 男性主体文案
  maleLengthVeryLarge: string;
  maleLengthLarge: string;
  maleLengthMedium: string;
  maleLengthSmall: string;
  maleLengthVerySmall: string;
  maleLengthZero: string;
  // 女性主体文案
  femaleLengthVeryLarge: string;
  femaleLengthLarge: string;
  femaleLengthMedium: string;
  femaleLengthSmall: string;
  femaleLengthVerySmall: string;
  femaleLengthZero: string;
}

export function validateConfig(config: Config): void {
  if (
    !Number.isInteger(config.rankingDefaultLimit) ||
    config.rankingDefaultLimit < 1 ||
    config.rankingDefaultLimit > 30
  ) {
    throw new RangeError("rankingDefaultLimit 必须是 1 到 30 之间的整数");
  }
  if (!Number.isInteger(config.retentionDays) || config.retentionDays < 2) {
    throw new RangeError("retentionDays 必须是至少为 2 的整数");
  }
  normalizeCommandAliases(config);
}

export const Config: Schema<Config> = Schema.intersect([
  Schema.object({
    seed: Schema.string()
      .default("SA9873ZASD87")
      .description(
        "每日结果随机种子。即时模式修改后会立即改变当天结果；排行榜模式已保存结果不变，但当天尚未保存的用户会使用新种子，请勿在当天修改。"
      ),
  })
    .description("每日结果")
    .collapse(),
  Schema.object({
    enableRanking: Schema.boolean()
      .default(false)
      .description("启用排行榜和数据保存功能；需要 Koishi database 服务。"),
    rankingDefaultLimit: Schema.number()
      .min(1)
      .max(30)
      .step(1)
      .default(10)
      .description("排行榜未指定数量时的默认条目数；命令最多显示 30 条。"),
    retentionDays: Schema.number()
      .min(2)
      .step(1)
      .default(3)
      .description(
        "排行榜数据保留的上海自然日数量（包含当天），默认 3、最少 2；启动及每 6 小时清理。"
      ),
  })
    .description("排行榜与数据保存")
    .collapse(),
  Schema.object({
    jrcdAliases: Schema.array(String)
      .default(["今日长度"])
      .description("jrcd 的别名；空数组表示不注册额外别名。"),
    bbcdAliases: Schema.array(String)
      .default(["比比长度"])
      .description("bbcd 的别名；空数组表示不注册额外别名。"),
    bayonetAliases: Schema.array(String)
      .default(["拼刺刀"])
      .description("jrcd.bayonet 的别名；空数组表示不注册额外别名。"),
    longestAliases: Schema.array(String)
      .default(["今日长度榜"])
      .description("jrcd.rank.longest 的别名；空数组表示不注册额外别名。"),
    shortestAliases: Schema.array(String)
      .default(["今日杂鱼榜"])
      .description("jrcd.rank.shortest 的别名；空数组表示不注册额外别名。"),
    fencerAliases: Schema.array(String)
      .default(["击剑王榜"])
      .description("jrcd.rank.fencer 的别名；空数组表示不注册额外别名。"),
  })
    .description("命令别名")
    .collapse(),
  Schema.object({
    longestRankingTitle: Schema.string()
      .default("本群今日最长榜")
      .description("最长榜标题。"),
    shortestRankingTitle: Schema.string()
      .default("本群今日最短榜")
      .description("最短榜标题。"),
    fencerRankingTitle: Schema.string()
      .default("本群今日击剑王榜")
      .description("击剑王榜标题。"),
    lengthRankingEmptyMessage: Schema.string()
      .role("textarea")
      .default("本群今天还没有排行榜数据。")
      .description("最长榜和最短榜为空时的提示。"),
    fencerRankingEmptyMessage: Schema.string()
      .role("textarea")
      .default("本群今天还没有击剑胜者。")
      .description("击剑王榜为空时的提示。"),
    lengthRankingNotParticipatedMessage: Schema.string()
      .role("textarea")
      .default("你今天尚未参与。")
      .description("查看最长榜或最短榜，但你今天还没有参与时显示的提示。"),
    fencerRankingZeroWinsMessage: Schema.string()
      .role("textarea")
      .default("你今天尚未击败其他用户。")
      .description("查看击剑王榜，但你今天还没有胜场时显示的提示。"),
    instantEqualMessage: Schema.string()
      .role("textarea")
      .default("今天平分秋色！")
      .description("未开启排行榜时，双方长度相同后追加的提示。"),
    persistentEqualMessage: Schema.string()
      .role("textarea")
      .default("等长？发送“拼刺刀”来一决雌雄吧~")
      .description("开启排行榜时，双方长度相同后追加的拼刺刀提示。"),
    bayonetLengthWinnerMessage: Schema.string()
      .role("textarea")
      .default("宣读🤺结果：是${winner}赢了~")
      .description(
        "双方长度不同时，若仍对这场比较使用“拼刺刀”命令，则显示这条回复。${winner} 会替换为“你”或“对方”。"
      ),
    bayonetWinnerMessage: Schema.string()
      .role("textarea")
      .default("宣读🤺结果：是${winner}赢了~")
      .description(
        "双方长度相同并通过“拼刺刀”分出胜负时显示的回复。${winner} 会替换为“你”或“对方”。"
      ),
  })
    .description("排行榜与结果回复")
    .collapse(),
  Schema.object({
    longerLargeGapMessage: Schema.string()
      .role("textarea")
      .default("好猛,试试强制让他受孕吧！！！(((o(*°▽°*)o)))")
      .description("比对方长 21cm 及以上时追加的文案。"),
    longerMediumGapMessage: Schema.string()
      .role("textarea")
      .default("不错的成绩,努力一下或许可以让他受孕哦..(〃w〃)")
      .description("比对方长 11～20cm 时追加的文案。"),
    longerSmallGapMessage: Schema.string()
      .role("textarea")
      .default("还行,可以尝试一下(๑‾ ꇴ ‾๑)")
      .description("比对方长 1～10cm 时追加的文案。"),
    shorterLargeGapMessage: Schema.string()
      .role("textarea")
      .default("快逃!!!!!!!!(o(*°▽°*)o)")
      .description("比对方短 21cm 及以上时追加的文案。"),
    shorterMediumGapMessage: Schema.string()
      .role("textarea")
      .default("胆大就上!胆小火速撤离!!!罒ω罒")
      .description("比对方短 11～20cm 时追加的文案。"),
    shorterSmallGapMessage: Schema.string()
      .role("textarea")
      .default("差的不多,富贵险中求一下(*°ｰ°)v?")
      .description("比对方短 1～10cm 时追加的文案。"),
  })
    .description("比较结果回复")
    .collapse(),
  Schema.object({
    maleLengthVeryLarge: Schema.string()
      .role("textarea")
      .default(
        "♂今天的牛~牛长度是${length}cm，我靠，让哥哥爽一爽吧！\n(((o(*°▽°*)o)))..."
      )
      .description(
        "男性结果大于 25cm 时显示的回复。${length} 会替换为实际长度。"
      ),
    maleLengthLarge: Schema.string()
      .role("textarea")
      .default("♂今天的牛~牛长度是${length}cm，哦豁？听说你很勇哦？\n(✧◡✧)")
      .description("男性结果大于 20cm 时显示的回复。"),
    maleLengthMedium: Schema.string()
      .role("textarea")
      .default(
        "♂今天的牛~牛长度是${length}cm，小老弟不错啊，和哥哥一起玩会儿吗\n(〃∇〃)"
      )
      .description("男性结果大于 15cm 时显示的回复。"),
    maleLengthSmall: Schema.string()
      .role("textarea")
      .default("♂今天的牛~牛长度是${length}cm，还行，也不是不能接受\n(๑´ㅂ´๑)")
      .description("男性结果大于 5cm 时显示的回复。"),
    maleLengthVerySmall: Schema.string()
      .role("textarea")
      .default("♂今天的牛~牛长度是${length}cm，啥啊？怎么这么小啊？\n(*°ｰ°)v")
      .description("男性结果大于 1cm 时显示的回复。"),
    maleLengthZero: Schema.string()
      .role("textarea")
      .default("♂今天的牛~牛长度是....今天你是女的啊？，算了算了\n︿(￣︶￣)︿")
      .description("男性结果不超过 1cm 时显示的回复。"),
  })
    .description("男性每日结果")
    .collapse(),
  Schema.object({
    femaleLengthVeryLarge: Schema.string()
      .role("textarea")
      .default("♀今天的牛~牛长度是${length}cm，嘶哈嘶哈\n(((o(*°▽°*)o)))...")
      .description(
        "女性结果大于 25cm 时显示的回复。${length} 会替换为实际长度。"
      ),
    femaleLengthLarge: Schema.string()
      .role("textarea")
      .default(
        "♀今天的牛~牛长度是${length}cm，单是看到哥哥的长度就....\n(〃w〃)"
      )
      .description("女性结果大于 20cm 时显示的回复。"),
    femaleLengthMedium: Schema.string()
      .role("textarea")
      .default(
        "♀今天的牛~牛长度是${length}cm，也许我们今晚能做很多很多事情呢\n(〃∇〃)"
      )
      .description("女性结果大于 15cm 时显示的回复。"),
    femaleLengthSmall: Schema.string()
      .role("textarea")
      .default("♀今天的牛~牛长度是${length}cm，可以让我一口吃掉吗\n罒ω罒")
      .description("女性结果大于 5cm 时显示的回复。"),
    femaleLengthVerySmall: Schema.string()
      .role("textarea")
      .default(
        "♀今天的牛~牛长度是${length}cm，什么嘛，原来是可爱的小豆丁呀\n(*°ｰ°)v"
      )
      .description("女性结果大于 1cm 时显示的回复。"),
    femaleLengthZero: Schema.string()
      .role("textarea")
      .default(
        "♀今天的牛~牛长度是....今天你是女孩子，小姐姐的派派可以让我摸摸吗\n(๑‾ ꇴ ‾๑)"
      )
      .description("女性结果不超过 1cm 时显示的回复。"),
  })
    .description("女性每日结果")
    .collapse(),
]);
