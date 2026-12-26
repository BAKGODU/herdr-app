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

// 접힌 사이드바(rail): 접으면 에이전트 칸을 숨기고 스페이스 목록이 이어 그립니다. 펼치면 그 레이아웃에서 숨긴 것만 되돌립니다.
async function rail(tree: Record<string, unknown>, name = "main", kept: Record<string, unknown> = {}) {
  const main = (await readFile(new URL("../defaults/mods/sheet-side/main.js", import.meta.url), "utf8"))
    .replace(/^import [\s\S]*?;\n/gm, "").replace(/^export default /gm, "");
  const store = new Map<string, unknown>(Object.entries({ layout: name, ...kept }));
  const calls: unknown[][] = [];
  const find = (n: any, id: string): any => n?.id === id ? n : (n?.children ?? []).map((c: any) => find(c, id)).find(Boolean) ?? null;
  const SheetSide = new Function("View", "shared", "setShared", "run", "findNode", `${main}\nreturn SheetSide;`)(
    class {}, (key: string) => store.get(key), (key: string, value: unknown) => store.set(key, value),
    (command: string, args: { id: string }) => { calls.push([command, args]); find(tree, args.id).hidden = command === "layout.hide"; }, find,
  );
  return { side: new SheetSide(), calls, store };
}
const part = (id: string, extra = {}) => ({ id, type: "block", content: { mod: "sheet-side", props: { part: id } }, ...extra });
const sidebar = (active = "spaces", agents = {}) => ({ id: "root", type: "row", children: [{ id: "sidebar", type: "column", children: [
  { id: "body", type: "stack", active, children: [part("spaces"), { id: "files", type: "block", content: { mod: "files" } }] }, part("agents", agents),
] }] });

test("folding hides the agents block once and unfolding shows it again", async () => {
  const tree = sidebar(), { side, calls } = await rail(tree);
  side.railAgents(tree, true);
  side.railAgents(tree, true);
  expect(calls).toEqual([["layout.hide", { id: "agents" }]]);
  side.railAgents(tree, false);
  side.railAgents(tree, false);
  expect(calls.slice(1)).toEqual([["layout.show", { id: "agents" }]]);
});

test("unfolding leaves an agents block the person hid, and another layout's, as they are", async () => {
  const mine = sidebar("spaces", { hidden: true }), a = await rail(mine);
  a.side.railAgents(mine, true);
  a.side.railAgents(mine, false);
  expect(a.calls).toEqual([]);
  const other = sidebar(), b = await rail(other, "ide", { "sheet-side.rail-agents": { main: true } });
  b.side.railAgents(other, true);
  b.side.railAgents(other, false);
  expect(b.store.get("sheet-side.rail-agents")).toEqual({ main: true });
});

test("the agents block stays when the space list isn't on screen to draw it", async () => {
  const tree = sidebar("files"), { side, calls } = await rail(tree);
  side.railAgents(tree, true);
  expect(calls).toEqual([]);
});
