// HERDR 한국어 판: 왼쪽 메뉴 활동 탭의 안 읽음 판정과 한 줄의 오른쪽 클릭 메뉴(대화로 가기 · 읽음/안 읽음 · 지우기)를 봅니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

const strip = (text: string) => text.replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");
const activitySource = strip(await readFile(new URL("../defaults/mods/sheet-side/activity.js", import.meta.url), "utf8"));
const menuSource = strip(await readFile(new URL("../defaults/mods/sheet-side/menus.js", import.meta.url), "utf8"));
const { activityUnread } = new Function(`${activitySource}; return { activityUnread };`)();

function menu(item: string, store: Record<string, unknown>) {
  const calls: [string, unknown][] = [];
  const closed: unknown[] = [];
  const names = ["div", "svg", "h_flex", "v_flex", "ScrollHandle", "closeOverlay", "exec", "hc", "keys", "machines", "openOverlay", "panes", "props", "run", "setShared", "shared", "spaces", "window", "coreMachines", "DEFAULT_COLOR", "PALETTE", "markFill", "place", "activityUnread"];
  const SidebarMenu = new Function(...names, `${menuSource}; return SidebarMenu;`)(
    () => ({}), () => ({}), () => ({}), () => ({}), { new: () => ({}) },
    (id: unknown) => closed.push(id), async () => ({}), async () => ({}), () => [], () => [],
    () => {}, () => [], () => ({ overlay: "o1" }),
    (name: string, args: unknown) => calls.push([name, args]),
    (key: string, value: unknown) => { store[key] = value; },
    (key: string) => store[key], () => [], () => ({ platform: "macos" }),
    async () => [], "blue", [], () => "#000", () => null, activityUnread,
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
