// HERDR 한국어 판: 새 Claude 버전으로 넘어갈 때 모델 · 추론 수준을 이어 가는 규칙을 봅니다(defaults/mods/chat/carry.js).
import { expect, test } from "bun:test";
import { olderVersion, savedEffort, carriedEffort } from "../defaults/mods/chat/carry.js";

const saved = { "claude-opus-5-5": { effortLevel: "xhigh" }, "claude-fable-5-2": { effortLevel: "xhigh" }, "claude-sonnet-5-5": { effortLevel: "medium" } };
const levels = ["low", "medium", "high", "xhigh", "max"];

test("only an older version of the same family moves up", () => {
  expect(olderVersion("claude-opus-5-5", "claude-opus-5-6")).toBe(true);
  expect(olderVersion("claude-opus-5-5[1m]", "claude-opus-5-6")).toBe(true);
  expect(olderVersion("claude-opus-4-20250514", "claude-opus-4-8")).toBe(true);
  expect(olderVersion("claude-opus-5-6", "claude-opus-5-6")).toBe(false);
  expect(olderVersion("claude-opus-5-6", "claude-opus-5-5")).toBe(false);
  expect(olderVersion("claude-sonnet-5-5", "claude-opus-5-6")).toBe(false);
  expect(olderVersion(null, "claude-opus-5-6")).toBe(false);
  expect(olderVersion("claude-opus-5-5", undefined)).toBe(false);
});

test("a new version takes the level of the version before it", () => {
  expect(carriedEffort(saved, "claude-opus-5-6", levels)).toBe("xhigh");
  expect(carriedEffort(saved, "claude-sonnet-5-6", levels)).toBe("medium");
  expect(carriedEffort({ ...saved, "claude-opus-5": { effortLevel: "low" } }, "claude-opus-5-6[1m]", levels)).toBe("xhigh");
});

test("nothing is carried over a saved level, from another family, or to a model without that level", () => {
  expect(carriedEffort(saved, "claude-opus-5-5", levels)).toBe(null);
  expect(carriedEffort({ ...saved, "claude-opus-5-6": { effortLevel: "high" } }, "claude-opus-5-6", levels)).toBe(null);
  expect(carriedEffort(saved, "claude-haiku-5-5", levels)).toBe(null);
  expect(carriedEffort(saved, "claude-opus-5-6", ["low", "medium", "high"])).toBe(null);
  expect(carriedEffort(undefined, "claude-opus-5-6", levels)).toBe(null);
});

test("the saved level is read by the exact version", () => {
  expect(savedEffort(saved, "claude-fable-5-2[1m]")).toBe("xhigh");
  expect(savedEffort(saved, "claude-opus-5-6")).toBe(null);
  expect(savedEffort(null, "claude-opus-5-6")).toBe(null);
});
