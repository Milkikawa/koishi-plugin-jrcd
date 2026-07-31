export const FORMAL_COMMAND_NAMES = {
  jrcd: "jrcd",
  bbcd: "bbcd",
  bayonet: "jrcd.bayonet",
  longest: "jrcd.rank.longest",
  shortest: "jrcd.rank.shortest",
  fencer: "jrcd.rank.fencer",
} as const;

export type CommandAliasGroup = keyof typeof FORMAL_COMMAND_NAMES;
export type CommandAliasConfigKey = `${CommandAliasGroup}Aliases`;

export interface CommandAliasConfig {
  jrcdAliases: string[];
  bbcdAliases: string[];
  bayonetAliases: string[];
  longestAliases: string[];
  shortestAliases: string[];
  fencerAliases: string[];
}

export type NormalizedCommandAliases = Record<CommandAliasGroup, string[]>;

export interface AliasableCommand {
  alias(...names: string[]): unknown;
}

const COMMAND_ALIAS_GROUPS = Object.keys(
  FORMAL_COMMAND_NAMES
) as CommandAliasGroup[];
const RESERVED_COMMAND_NAMES = [
  ...Object.values(FORMAL_COMMAND_NAMES),
  "jrcd.rank",
];

// Koishi 4.18 Command.normalize(): lowercase and replace underscores with hyphens.
function getCommandKey(name: string): string {
  return name.trim().toLowerCase().replaceAll("_", "-");
}

const RESERVED_COMMAND_NAME_SET = new Set(
  RESERVED_COMMAND_NAMES.map(getCommandKey)
);

function getAliasConfigKey(group: CommandAliasGroup): CommandAliasConfigKey {
  return `${group}Aliases`;
}

export function normalizeCommandAliases(
  config: CommandAliasConfig
): NormalizedCommandAliases {
  const normalized = {} as NormalizedCommandAliases;
  const owners = new Map<string, CommandAliasConfigKey>();

  for (const group of COMMAND_ALIAS_GROUPS) {
    const configKey = getAliasConfigKey(group);
    const aliases = config[configKey];
    normalized[group] = aliases.map((rawAlias) => {
      const alias = rawAlias.trim();
      if (!alias) {
        throw new TypeError(`命令别名不能为空白：${configKey}`);
      }
      const commandKey = getCommandKey(alias);
      if (RESERVED_COMMAND_NAME_SET.has(commandKey)) {
        throw new TypeError(`命令别名与正式命令冲突：${alias}`);
      }

      const owner = owners.get(commandKey);
      if (owner) {
        throw new TypeError(
          `命令别名重复：${alias}（${owner} 与 ${configKey}）`
        );
      }
      owners.set(commandKey, configKey);
      return alias;
    });
  }

  return normalized;
}

export function registerCommandAliases(
  commands: Partial<Record<CommandAliasGroup, AliasableCommand>>,
  config: CommandAliasConfig
): NormalizedCommandAliases {
  const normalized = normalizeCommandAliases(config);

  for (const group of COMMAND_ALIAS_GROUPS) {
    const command = commands[group];
    const aliases = normalized[group];
    if (command && aliases.length) command.alias(...aliases);
  }

  return normalized;
}
