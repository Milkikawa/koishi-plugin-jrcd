import { h, type Fragment } from "koishi";

/** Wrap untrusted display content as an explicit Satori text node. */
export function textFragment(content: string): Fragment {
  return [h.text(content)];
}
