// HERDR 한국어 판: 대화 탭이 hc 로 맡긴 일(하위 터미널)의 상태 변화를 알림 줄로 남기는지 봅니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../defaults/mods/chat/main.js", import.meta.url), "utf8");
const start = source.indexOf("  watchChildren() {");
const end = source.indexOf("\n  }\n", start) + 4;
const method = source.slice(start, end).trim().replace(/^watchChildren\(\) \{/, "function () {");

function chat(list: () => any[]) {
  const added: any[] = [];
  const watch = new Function("terminals", `return ${method};`)(list);
  const self = { chat: { terminal: "t20" }, children: undefined, add: (e: any) => added.push(e) };
  return { run: () => watch.call(self), added };
}

test("children that block, finish or end leave a notice; the first look stays quiet", () => {
  let list: any[] = [
    { address: "t30", name: "worker", parent: "t20", state: "live", status: { state: "working" } },
    { address: "t31", name: "reviewer", parent: "t20", state: "live", status: { state: "working" } },
    { address: "t32", name: "other", parent: "t9", state: "live", status: { state: "working" } },
  ];
  const c = chat(() => list);
  expect(c.run()).toBe(false);
  expect(c.added).toEqual([]);
  list = [
    { ...list[0], status: { state: "blocked" } },
    { ...list[1], status: { state: "idle" } },
    { ...list[2], status: { state: "blocked" } },
    { address: "t33", name: "late", parent: "t20", state: "live", status: { state: "working" } },
  ];
  expect(c.run()).toBe(true);
  expect(c.added.map(e => e.text)).toEqual(["worker is waiting for approval or input", "reviewer finished its work"]);
  expect(c.added[0].child).toEqual({ address: "t30", name: "worker" });
  list = [list[1], list[2]];
  c.run();
  expect(c.added.map(e => e.text).slice(2)).toEqual(["worker has ended", "late has ended"]);
  expect(c.run()).toBe(false);
});
