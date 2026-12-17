// HERDR 한국어 판: 대화 사용량 통계(defaults/mods/chat/stats.js)가 끝난 턴을 날짜 · 모델별로 더하고 90일까지 두는지 봅니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

const source = (await readFile(new URL("../defaults/mods/chat/stats.js", import.meta.url), "utf8"))
  .replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");

function stats() {
  const store: Record<string, unknown> = {};
  const api = new Function("div", "v_flex", "h_flex", "shared", "setShared", "raw",
    `${source}; return { recordTurn, lastDays, sum, byModel, dayKey };`)(
    () => ({}), () => ({}), () => ({}), (k: string) => store[k], (k: string, v: unknown) => { store[k] = v; }, (s: string) => s,
  );
  return { ...api, store };
}

test("turns add up per day and model, and old days drop off", () => {
  const s = stats();
  const day = Date.UTC(2026, 11, 17, 3);
  s.recordTurn("claude", "opus-5-5", { input: 1000, output: 200, cost: 0.5 }, day);
  s.recordTurn("claude", "opus-5-5", { input: 500, output: 100 }, day);
  s.recordTurn("codex", null, { input: 50, output: 5 }, day - 86400000);
  const week = s.lastDays(7, day);
  expect(week).toHaveLength(7);
  expect(s.sum(week)).toEqual({ turns: 3, input: 1550, output: 305, cost: 0.5 });
  expect(s.sum(s.lastDays(1, day))).toEqual({ turns: 2, input: 1500, output: 300, cost: 0.5 });
  expect(s.byModel(week).map(([k]: [string]) => k)).toEqual(["claude:opus-5-5", "codex:default"]);
  s.recordTurn("claude", "opus-5-5", { input: 1 }, day + 91 * 86400000);
  expect(Object.keys(s.store["chat.usage-days"] as object)).toEqual([s.dayKey(day + 91 * 86400000)]);
});
