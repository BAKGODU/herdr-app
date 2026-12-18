// HERDR 한국어 판: 왼쪽 메뉴 활동 탭의 안 읽음 판정과 한 줄의 오른쪽 클릭 메뉴(대화로 가기 · 읽음/안 읽음 · 지우기)를 봅니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

const strip = (text: string) => text.replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");
const activitySource = strip(await readFile(new URL("../defaults/mods/sheet-side/activity.js", import.meta.url), "utf8"));
const menuSource = strip(await readFile(new URL("../defaults/mods/sheet-side/menus.js", import.meta.url), "utf8"));
const { activityUnread, openActivity } = new Function(`${activitySource}; return { activityUnread, openActivity };`)();

function menu(item: string, store: Record<string, unknown>) {
  const calls: [string, unknown][] = [];
  const closed: unknown[] = [];
  const names = ["div", "svg", "h_flex", "v_flex", "ScrollHandle", "closeOverlay", "exec", "hc", "keys", "machines", "openOverlay", "panes", "props", "run", "setShared", "shared", "spaces", "window", "coreMachines", "DEFAULT_COLOR", "PALETTE", "markFill", "place", "activityUnread", "openActivity"];
  const SidebarMenu = new Function(...names, `${menuSource}; return SidebarMenu;`)(
    () => ({}), () => ({}), () => ({}), () => ({}), { new: () => ({}) },
    (id: unknown) => closed.push(id), async () => ({}), async () => ({}), () => [], () => [],
    () => {}, () => [{ pane: "p1", mod: "chat" }], () => ({ overlay: "o1" }),
    (name: string, args: unknown) => calls.push([name, args]),
    (key: string, value: unknown) => { store[key] = value; },
    (key: string) => store[key], () => [], () => ({ platform: "macos" }),
    async () => [], "blue", [], () => "#000", () => null, activityUnread, openActivity,
  );
  const view = new SidebarMenu({ menu: "activity", item }, { focus_handle: () => ({ focus() {} }) });
  return { items: view.activityItems(), calls, closed };
}

test("unread: marked unread, or not read and newer than the last look", () => {
  expect(activityUnread({ at: 5, read: false }, 3)).toBe(true);
  expect(activityUnread({ at: 2, read: false }, 3)).toBe(false);
  expect(activityUnread({ at: 5, read: true }, 3)).toBe(false);
  expect(activityUnread({ at: 1, read: true, unread: true }, 3)).toBe(true);
});

test("the row menu goes to the chat, flips read, and removes one row", () => {
  const store: Record<string, unknown> = {
    "chat.activity": [
      { id: "a", at: 10, kind: "ask", pane: "p1", read: false },
      { id: "b", at: 1, kind: "done", read: true },
    ],
    "chat.activity-seen": 5,
  };
  const a = menu("a", store);
  expect(a.items.map((x: { label: string }) => x.label)).toEqual(["Go to chat", "Mark as read", "Remove"]);
  a.items[0].action();
  expect(a.calls).toEqual([["pane.focus", { pane: "p1" }]]);
  expect((store["chat.activity"] as any[])[0]).toMatchObject({ read: true, unread: false });

  const b = menu("b", store);
  expect(b.items.map((x: { label: string }) => x.label)).toEqual(["Mark as unread", "Remove"]);
  b.items[0].action();
  expect((store["chat.activity"] as any[])[1]).toMatchObject({ read: false, unread: true });
  expect(activityUnread((store["chat.activity"] as any[])[1], 5)).toBe(true);

  menu("b", store).items.at(-1).action();
  expect((store["chat.activity"] as any[]).map(x => x.id)).toEqual(["a"]);
  expect(menu("gone", store).items).toEqual([]);
});

// openActivity 를 가짜 panes · shared · run 으로 돌립니다.
function open(x: Record<string, unknown>, live: string[], relays: Record<string, unknown> = {}) {
  const calls: [string, unknown][] = [];
  const store: Record<string, unknown> = { "chat.relays": relays };
  const done = openActivity(x, {
    panes: () => live.map(pane => ({ pane, mod: "chat" })),
    shared: (k: string) => store[k],
    setShared: (k: string, v: unknown) => { store[k] = v; },
    run: (name: string, args: unknown) => calls.push([name, args]),
  });
  return { done, calls, reveal: store["chat.reveal"] as any };
}

test("an open chat is focused and asked to show that answer", () => {
  const r = open({ pane: "p1", agent: "claude", session: "s1", entry: 7, check: "두 가지를 확인했습니다." }, ["p1"]);
  expect(r.done).toBe(true);
  expect(r.calls).toEqual([["pane.focus", { pane: "p1" }]]);
  expect(r.reveal).toMatchObject({ pane: "p1", entry: 7, check: "두 가지를 확인했습니다." });
});

test("a chat whose pane changed is found by its session, and only the first line is used to find the answer", () => {
  const r = open({ pane: "old", agent: "codex", session: "s2", entry: 3, check: "끝났습니다." }, ["p9"], { p9: { kind: "codex", session: "s2" } });
  expect(r.calls).toEqual([["pane.focus", { pane: "p9" }]]);
  expect(r.reveal).toMatchObject({ pane: "p9", entry: null, check: "끝났습니다." });
});

test("a closed chat opens in a new tab like the chat list, showing that answer once loaded", () => {
  const r = open({ pane: "gone", agent: "claude", session: "s3", folder: "/w", title: "Claude: herdr", entry: 4, stable: "msg_1", check: "답 첫 줄", nth: 2 }, []);
  expect(r.calls).toEqual([["tab.new", { mod: "chat", name: "Claude: herdr", props: { agent: "claude", folder: "/w", resume: "s3", title: "Claude: herdr",
    reveal: { entry: null, stable: "msg_1", check: "답 첫 줄", nth: 2, at: expect.any(Number) } } }]]);
});

// HERDR 한국어 판: 빨리 두 번 눌러도 같은 세션을 탭 둘로 열지 않고, 세션이 바뀐 칸(되감기로 갈라짐)은 건너뜁니다.
test("a closed chat clicked twice opens once, and a pane whose session changed is skipped", () => {
  const calls: [string, unknown][] = [];
  const store: Record<string, unknown> = {};
  const deps = { panes: () => [], shared: (k: string) => store[k], setShared: (k: string, v: unknown) => { store[k] = v; }, run: (n: string, a: unknown) => calls.push([n, a]) };
  const row = { pane: "gone", agent: "claude", session: "s4", check: "x" };
  openActivity(row, deps);
  openActivity(row, deps);
  expect(calls.filter(([n]) => n === "tab.new").length).toBe(1);
  const r = open({ pane: "p1", agent: "claude", session: "old", check: "x" }, ["p1", "p2"], { p1: { kind: "claude", session: "forked" }, p2: { kind: "claude", session: "old" } });
  expect(r.calls).toEqual([["pane.focus", { pane: "p2" }]]);
});

test("an older row without a session only goes to a pane that is still open", () => {
  expect(open({ pane: "gone" }, []).done).toBe(false);
  expect(open({ pane: "p1" }, ["p1"]).calls).toEqual([["pane.focus", { pane: "p1" }]]);
});
