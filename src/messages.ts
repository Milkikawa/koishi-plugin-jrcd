import { h, type Fragment } from "koishi";

/** Wrap untrusted display content as an explicit Satori text node. */
export function textFragment(content: string): Fragment {
  return [h.text(content)];
}

/** Mention the current caller, keeping all display content as explicit text. */
export function mentionTextFragment(
  callerUserId: string,
  content: string
): Fragment {
  return [h.at(callerUserId), h.text(content)];
}
