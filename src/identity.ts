import { Universal, type Session } from "koishi";

export interface UserIdentity {
  platform: string;
  userId: string;
  userKey: string;
}

export function createUserIdentity(
  platform: string,
  userId: string
): UserIdentity {
  return {
    platform,
    userId,
    userKey: `${platform}:${userId}`,
  };
}

export function parseUserArgument(target: unknown): UserIdentity | undefined {
  if (typeof target !== "string") return;

  const separatorIndex = target.indexOf(":");
  if (separatorIndex <= 0 || separatorIndex === target.length - 1) return;

  const platform = target.slice(0, separatorIndex);
  const userId = target.slice(separatorIndex + 1);
  return createUserIdentity(platform, userId);
}

export function getGroupScopeId(session: Session): string | undefined {
  const channelType = session.event?.channel?.type;
  if (
    session.isDirect === true ||
    channelType === Universal.Channel.Type.DIRECT
  ) {
    return;
  }

  const isGroup = Boolean(session.guildId) || channelType !== undefined;
  if (!isGroup) return;
  return session.guildId ?? session.channelId;
}

export function normalizeUserPair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}
