// HERDR 한국어 판: 왼쪽 메뉴 스페이스 목록의 보기 순서(정렬 · 위에 고정 · 글자로 거르기)를 봅니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

const source = (await readFile(new URL("../defaults/mods/sheet-side/spaces.js", import.meta.url), "utf8"))
  .replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");
const { arrangeSpaces } = new Function("div", "svg", "v_flex", "h_flex", "localStorage", `${source}; return { arrangeSpaces };`)(
  () => ({}), () => ({}), () => ({}), () => ({}), { getItem: () => null, setItem() {} },
);

const row = (id: string, name: string, extra: Record<string, unknown> = {}, tree = false, branch?: string) =>
  ({ w: { id, name, folder: `/src/${name}`, ...extra }, tree, g: branch ? { branch } : null });
const rows = [
  row("a", "zeta", { status: "idle" }),
  row("a1", "zeta-fix", { status: "blocked" }, true, "fix-login"),
  row("b", "alpha", { status: "done" }),
  row("c", "Mid", { status: "working" }),
];
const ids = (list: { w: { id: string } }[]) => list.map(r => r.w.id);

test("manual keeps the order, and a worktree stays under its checkout", () => {
  expect(ids(arrangeSpaces(rows))).toEqual(["a", "a1", "b", "c"]);
  expect(ids(arrangeSpaces(rows, { sort: "name" }))).toEqual(["b", "c", "a", "a1"]);
});

test("recent and attention sort whole groups", () => {
  expect(ids(arrangeSpaces(rows, { sort: "recent", recent: { c: 30, b: 20, a1: 10 } }))).toEqual(["c", "b", "a", "a1"]);
  // The blocked worktree lifts its checkout's group to the top.
  expect(ids(arrangeSpaces(rows, { sort: "attention" }))).toEqual(["a", "a1", "b", "c"]);
});

test("pinned spaces come first, in the chosen order", () => {
  expect(ids(arrangeSpaces(rows, { sort: "name", pinned: ["c", "a"] }))).toEqual(["c", "a", "a1", "b"]);
});

test("the filter keeps groups whose name, folder or branch matches", () => {
  expect(ids(arrangeSpaces(rows, { filter: "LOGIN" }))).toEqual(["a", "a1"]);
  expect(ids(arrangeSpaces(rows, { filter: "alp" }))).toEqual(["b"]);
  expect(ids(arrangeSpaces(rows, { filter: "nothing" }))).toEqual([]);
});
