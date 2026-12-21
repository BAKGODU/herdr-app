// HERDR 한국어 판: 브라우저로 보기의 대화 목록 요청을 고르는 규칙(defaults/mods/chat/phonelist.js)을 봅니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

const src = (await readFile(new URL("../defaults/mods/chat/phonelist.js", import.meta.url), "utf8")).replace(/^export /gm, "");
const { phoneListPlan } = new Function(`${src}; return { phoneListPlan };`)();
const NOW = 1_000_000;
const req = (seq: number, action: string, ago = 1000) => ({ seq, at: NOW - ago, list: { action, kind: "codex", id: "t" } });

test("a refresh from the phone, or any request before the list was ever read, reads the list first", () => {
  // 목록을 읽은 적이 없으면, 지우기 요청 전에 먼저 읽습니다(예전에는 그대로 버려짐).
  expect(phoneListPlan([req(5, "delete")], 0, false, NOW).refresh).toBe(true);
  // 읽은 뒤에는 지우기만으로 다시 읽지 않고, 폰이 목록을 볼 때 보낸 refresh 면 다시 읽습니다.
  expect(phoneListPlan([req(5, "delete")], 0, true, NOW).refresh).toBe(false);
  expect(phoneListPlan([req(6, "refresh")], 0, true, NOW).refresh).toBe(true);
});

test("only requests within 60 seconds and after the last handled seq count, in seq order", () => {
  const plan = phoneListPlan([req(9, "delete"), req(3, "refresh"), req(7, "archive", 61000), req(8, "rename")], 3, true, NOW);
  expect(plan.fresh.map((r: any) => r.seq)).toEqual([3, 8, 9]);
  expect(plan.pending.map((r: any) => r.seq)).toEqual([8, 9]);
  // 이미 처리한 refresh(seq 3)는 다시 읽게 하지 않습니다.
  expect(plan.refresh).toBe(false);
  expect(phoneListPlan(null, 0, false, NOW)).toEqual({ fresh: [], pending: [], refresh: false });
});
