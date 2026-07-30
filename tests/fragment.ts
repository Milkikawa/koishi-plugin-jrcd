import assert from "node:assert/strict";
import { h, type Element, type Fragment } from "koishi";

export function normalizeReply(reply: Fragment): Element[] {
  return h.normalize(reply);
}

export function getReplyText(reply: Fragment): string {
  return normalizeReply(reply)
    .map((element) => {
      assert.equal(element.type, "text");
      return String(element.attrs.content ?? "");
    })
    .join("");
}

export function assertTextOnly(reply: Fragment, expectedText?: string): void {
  const elements = normalizeReply(reply);
  assert.ok(elements.length > 0, "回复应至少包含一个文本节点");
  assert.ok(
    elements.every((element) => element.type === "text"),
    `回复包含非文本元素：${elements.map((element) => element.type).join(", ")}`
  );
  if (expectedText !== undefined) {
    assert.equal(
      elements.map((element) => String(element.attrs.content ?? "")).join(""),
      expectedText
    );
  }
}
