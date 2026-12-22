// HERDR 한국어 판: 계정에 묶인 생각을 쓰는 Claude 모델을 가립니다(defaults/mods/chat/preserved.js).
import { expect, test } from "bun:test";
import { accountBound } from "../defaults/mods/chat/preserved.js";

test("account-bound thinking follows the preserved-thinking list", () => {
  for (const id of ["claude-opus-5-6", "claude-opus-5-6[1m]", "claude-sonnet-5-6", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"]) expect(accountBound(id)).toBe(true);
  for (const id of ["claude-opus-5-5", "claude-opus-5", "claude-fable-5-1", "claude-opus-5-60", "gpt-6.2-sol", null, undefined, ""]) expect(accountBound(id)).toBe(false);
});
