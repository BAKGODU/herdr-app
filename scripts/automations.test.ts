// HERDR 한국어 판: 예약 자동화의 일정 계산(defaults/mods/sheet-side/automations.js)과 편집 창의 검사(defaults/mods/automations/main.js)를 봅니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

const strip = (text: string) => text.replace(/^import [\s\S]*?;\n/gm, "").replace(/^export default class/m, "class").replace(/^export /gm, "");
const schedulerSource = strip(await readFile(new URL("../defaults/mods/sheet-side/automations.js", import.meta.url), "utf8"));
const editorSource = strip(await readFile(new URL("../defaults/mods/automations/main.js", import.meta.url), "utf8"));

function scheduler() {
  const store: Record<string, any> = {};
  const runs: any[] = [];
  const api = new Function("run", "shared", "setShared", `${schedulerSource}; return { lastSlot, nextSlot, decide, tick, CATCH_UP_MS };`)(
    (name: string, args: any) => runs.push([name, args]), (k: string) => store[k], (k: string, v: any) => { store[k] = v; },
  );
  return { ...api, store, runs };
}

// 2026-12-16(수) 기준, 이 컴퓨터의 시간대로 셉니다.
const local = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();

test("slots for every day, weekdays, a weekday and every N hours", () => {
  const { lastSlot, nextSlot } = scheduler();
  const daily = { kind: "daily", time: "09:00" };
  expect(lastSlot(daily, local(16, 10))).toBe(local(16, 9));
  expect(lastSlot(daily, local(16, 8))).toBe(local(15, 9));
  expect(nextSlot(daily, local(16, 10))).toBe(local(17, 9));
  // 12-19 · 12-20 은 토 · 일입니다.
  const weekdays = { kind: "weekdays", time: "09:00" };
  expect(lastSlot(weekdays, local(21, 8))).toBe(local(18, 9));
  expect(nextSlot(weekdays, local(18, 10))).toBe(local(21, 9));
  const monday = { kind: "weekly", day: 1, time: "07:30" };
  expect(lastSlot(monday, local(16, 10))).toBe(local(14, 7, 30));
  expect(nextSlot(monday, local(16, 10))).toBe(local(21, 7, 30));
  const hours = { kind: "hours", every: 3 };
  const created = local(16, 1);
  expect(lastSlot(hours, local(16, 3), created)).toBeNull();
  expect(lastSlot(hours, local(16, 8), created)).toBe(local(16, 7));
  expect(nextSlot(hours, local(16, 8), created)).toBe(local(16, 10));
});

test("on time it runs, missed within 12 hours it catches up once, older it skips", () => {
  const { decide } = scheduler();
  const a = { id: "a", enabled: true, created: local(1, 0), schedule: { kind: "daily", time: "09:00" } };
  expect(decide(a, local(16, 9, 1), local(15, 9))).toEqual({ action: "run", slot: local(16, 9) });
  expect(decide(a, local(16, 9, 1), local(16, 9))).toBeNull();
  expect(decide(a, local(16, 15), local(15, 9))).toEqual({ action: "catch-up", slot: local(16, 9) });
  expect(decide(a, local(16, 23), local(15, 9))).toEqual({ action: "skip", slot: local(16, 9) });
  expect(decide({ ...a, enabled: false }, local(16, 9, 1), 0)).toBeNull();
  // 만들기 전의 때는 돌리지 않습니다.
  expect(decide({ ...a, created: local(16, 12) }, local(16, 13), undefined)).toBeNull();
});

test("tick opens the chat, records the run and the next time, once per slot", () => {
  const s = scheduler();
  s.store["automations"] = [{ id: "a", name: "Daily summary", prompt: "Summarize", folder: "/work", agent: "codex", enabled: true, created: local(1, 0), schedule: { kind: "daily", time: "09:00" } }];
  s.tick(local(16, 9, 2));
  expect(s.runs).toEqual([["tab.new", { mod: "chat", name: "Daily summary", folder: "/work", props: { agent: "codex", folder: "/work", task: "Summarize" } }]]);
  expect(s.store["automations.state"]).toEqual({ a: { last: local(16, 9), next: local(17, 9) } });
  expect(s.store["automations.runs"][0]).toMatchObject({ id: "a", how: "run", slot: local(16, 9) });
  s.tick(local(16, 9, 3));
  expect(s.runs).toHaveLength(1);
  s.store["automations"] = [];
  s.tick(local(16, 10));
  expect(s.store["automations.state"]).toEqual({});
});

test("the editor checks the prompt, the time and the hours", () => {
  const { buildAutomation, scheduleLabel } = new Function("View", "div", "v_flex", "h_flex", "InputState", "Input", "closeOverlay", "home", "props", "run", "setShared", "shared", "theme",
    `${editorSource}; return { buildAutomation, scheduleLabel };`)(class {}, () => ({}), () => ({}), () => ({}), {}, {}, () => {}, () => "/home/me", () => ({}), () => {}, () => {}, () => undefined, () => ({}));
  const form = { prompt: "  Check the build  ", name: "", folder: "", time: "9:05", every: "3", agent: "claude", kind: "weekly", day: 2 };
  const built = buildAutomation(form, undefined, 1000);
  expect(built).toMatchObject({ name: "Check the build", prompt: "Check the build", folder: "/home/me", agent: "claude", enabled: true, created: 1000, schedule: { kind: "weekly", time: "09:05", day: 2 } });
  expect(buildAutomation({ ...form, prompt: " " }).error).toBe("Write the prompt to send.");
  expect(buildAutomation({ ...form, time: "25:00" }).error).toBe("Write the time as HH:MM, e.g. 09:30.");
  expect(buildAutomation({ ...form, kind: "hours", every: "0" }).error).toBe("Hours must be between 1 and 168.");
  expect(buildAutomation({ ...form, kind: "hours", every: "6" }, { id: "x", created: 5, enabled: false })).toMatchObject({ id: "x", created: 5, enabled: false, schedule: { kind: "hours", every: 6 } });
  expect(scheduleLabel({ kind: "weekly", day: 1, time: "07:30" })).toBe("Every Mon at 07:30");
  expect(scheduleLabel({ kind: "hours", every: 2 })).toBe("Every 2 hours");
});
