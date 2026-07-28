# @cozmello/koishi-plugin-jrcd

一个适合 QQ 群娱乐的 Koishi「今日长度」插件，可以查看自己今天的长度，也可以和群友比一比。

## 安装

在 Koishi 插件市场搜索 `jrcd` 或包名 `@cozmello/koishi-plugin-jrcd`，安装并启用即可。

## 命令

- `jrcd`：查看自己今天的长度，别名 `今日长度`
- `bbcd @用户`：和指定用户比较，别名 `比比长度`

比较仅支持同一平台的用户。

## 玩法说明

- 结果根据平台和用户 ID 生成，同一个人当天的结果不会变化。
- 每天北京时间 0 点刷新。
- 长度范围为 `0`～`30` cm。
- 修改 `seed` 会重新改变大家的结果。

## 相比原插件的改进

本项目从 `@yyyhf/koishi-plugin-jrcd@1.2.1` 重构而来，修复了以下问题：

- `bbcd` 不再用全局中间件截获消息，改用 Koishi 正式命令参数。
- 修复比较时短于对方 11 ～ 20 cm 的文案无法触发的判断错误。
- 移除了 `String.prototype.hashCode` 全局污染和调试日志输出。
- 身份键加入平台信息，避免不同平台相同 ID 结果碰撞。

完整修复清单见 CHANGELOG。

## 配置

以下配置项均可在 Koishi 控制台插件配置页面编辑，文案中 `${length}` 会被替换为实际长度。

### 种子

| 配置项 | 作用                     |
| ------ | ------------------------ |
| `seed` | 生成每日结果时使用的种子 |

### 比较文案（`bbcd` 命令追加）

| 配置项                    | 作用                              |
| ------------------------- | --------------------------------- |
| `longerLargeGapMessage`   | 自己长 `21` cm 及以上时的比较文案 |
| `longerMediumGapMessage`  | 自己长 `11`～`20` cm 时的比较文案 |
| `longerSmallGapMessage`   | 自己长 `1`～`10` cm 时的比较文案  |
| `shorterLargeGapMessage`  | 自己短 `21` cm 及以上时的比较文案 |
| `shorterMediumGapMessage` | 自己短 `11`～`20` cm 时的比较文案 |
| `shorterSmallGapMessage`  | 自己短 `1`～`10` cm 时的比较文案  |

### 男性主体文案（`jrcd` 命令）

| 配置项                | 作用                            |
| --------------------- | ------------------------------- |
| `maleLengthVeryLarge` | 男性长度 > `25` cm 时的主体文案 |
| `maleLengthLarge`     | 男性长度 > `20` cm 时的主体文案 |
| `maleLengthMedium`    | 男性长度 > `15` cm 时的主体文案 |
| `maleLengthSmall`     | 男性长度 > `5` cm 时的主体文案  |
| `maleLengthVerySmall` | 男性长度 > `1` cm 时的主体文案  |
| `maleLengthZero`      | 男性长度 ≤ `1` cm 时的主体文案  |

### 女性主体文案（`jrcd` 命令）

| 配置项                  | 作用                            |
| ----------------------- | ------------------------------- |
| `femaleLengthVeryLarge` | 女性长度 > `25` cm 时的主体文案 |
| `femaleLengthLarge`     | 女性长度 > `20` cm 时的主体文案 |
| `femaleLengthMedium`    | 女性长度 > `15` cm 时的主体文案 |
| `femaleLengthSmall`     | 女性长度 > `5` cm 时的主体文案  |
| `femaleLengthVerySmall` | 女性长度 > `1` cm 时的主体文案  |
| `femaleLengthZero`      | 女性长度 ≤ `1` cm 时的主体文案  |

## 致谢与授权

本项目由 `@yyyhf/koishi-plugin-jrcd@1.2.1` 重构而来，感谢原作者提供的灵感和代码。原插件采用 MIT 协议，本项目同样采用 [MIT 协议](./LICENSE)。

## 链接

- [GitHub 仓库](https://github.com/Milkikawa/koishi-plugin-jrcd)
- [更新日志](./CHANGELOG.md)
- [问题反馈](https://github.com/Milkikawa/koishi-plugin-jrcd/issues)
