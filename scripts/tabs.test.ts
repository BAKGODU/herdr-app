import { afterAll, beforeEach, expect, setSystemTime, test } from "bun:test";
import { readFile } from "node:fs/promises";

// Exercise the shipped tab bars without a window or a core.
type Handler = (event: unknown) => void;
class Element {
  nodes: Element[] = [];
  calls: Record<string, unknown[]> = {};
  findById(id: string): Element | undefined {
    if (this.calls.id?.[0] === id) return this;
    for (const child of this.nodes) {
      const found = child?.findById?.(id);
      if (found) return found;
    }
  }
  constructor() {
    const proxy: Element = new Proxy(this, {
      get: (target, key: string) => key in target ? Reflect.get(target, key) : (...args: unknown[]) => {
        if (key === "child") target.nodes.push(args[0] as Element);
        else if (key === "children") target.nodes.push(...(args[0] as Element[]));
        else if (key === "when") { if (args[0]) (args[1] as (el: Element) => void)(proxy); }
        else target.calls[key] = args;
        return proxy;
      },
    });
    return proxy;
  }
}
const source = await readFile(new URL("../defaults/mods/tabs/main.js", import.meta.url), "utf8");
const element = () => new Element();
const commands: string[] = [];
const store: Record<string, string> = {};
const values: Record<string, unknown> = {
  View: class {}, div: element, svg: element, image: element, h_flex: element,
  ScrollHandle: { new: () => ({ scroll_to_item() {} }) },
  spaces: () => [{ id: "s1", active: true, tabs: [{ id: "t1", name: "a" }, { id: "t2", name: "b", active: true }, { id: "t3", name: "c" }] }],
  panes: () => [], run(command: string) { commands.push(command); }, openOverlay() {}, theme: () => ({}),
  window: () => null, shared: () => null, layout: () => null, settings: () => ({ zoom: 1 }),
  localStorage: { getItem: (key: string) => store[key] ?? null, setItem(key: string, value: string) { store[key] = value; } },
};
const Tabs = new Function(...Object.keys(values), source.replace(/^import .*;\n/gm, "").replace("export default class Tabs", "return class Tabs"))(...Object.values(values));

let now = 1_000_000;
function wheel() {
  const view = new Tabs();
  view.init();
  // The mod is plain JS: its handler's shape is the documented ScrollWheelEvent listener.
  const handler = (view.render() as Element).calls.on_scroll_wheel[0] as Handler;
  return (y: number, touch_phase = "moved", lines?: number, ms = 8) => {
    now += ms;
    setSystemTime(new Date(now));
    handler({ delta: { x: 0, y }, delta_lines: lines === undefined ? undefined : { x: 0, y: lines }, touch_phase });
  };
}
beforeEach(() => { commands.length = 0; });
// Bun runs every test file in one process: give the later ones the real clock.
afterAll(() => setSystemTime());

test("a short touchpad swipe switches one tab", () => {
  const send = wheel();
  for (let i = 0; i < 12; i++) send(-6);
  expect(commands).toEqual(["tab.next"]);
});

test("a nudge below the threshold switches nothing", () => {
  const send = wheel();
  for (let i = 0; i < 3; i++) send(-5);
  expect(commands).toEqual([]);
});

test("each notch of a smooth-scrolling mouse switches one tab", () => {
  const send = wheel();
  // macOS smooths one notch into about 28 events of 1 px.
  for (let i = 0; i < 28; i++) send(-1, "moved", undefined, 10);
  send(-1, "moved", undefined, 700);
  for (let i = 0; i < 27; i++) send(-1, "moved", undefined, 10);
  expect(commands).toEqual(["tab.next", "tab.next"]);
});

test("a long swipe keeps switching, a tab per 60 px", () => {
  const send = wheel();
  // 20 px for the first tab, then 60 px each: 400 px is seven tabs.
  for (let i = 0; i < 40; i++) send(10, "moved", undefined, 40);
  expect(commands).toEqual(Array(7).fill("tab.prev"));
});

test("a fast flick shows each tab it passes for at least 100 ms", () => {
  const send = wheel();
  // 1200 px within 240 ms: enough for twenty tabs, time for three.
  for (let i = 0; i < 30; i++) send(-40);
  expect(commands).toEqual(["tab.next", "tab.next", "tab.next"]);
});

test("a pause or a turn starts a new gesture", () => {
  const send = wheel();
  for (let i = 0; i < 12; i++) send(-6);
  send(-30, "moved", undefined, 400);
  for (let i = 0; i < 4; i++) send(-5);
  for (let i = 0; i < 12; i++) send(6, "moved", undefined, 20);
  expect(commands).toEqual(["tab.next", "tab.next", "tab.prev"]);
});

test("each wheel notch switches one tab", () => {
  const send = wheel();
  send(-20, "moved", -1);
  send(-20, "moved", -1);
  send(2, "moved", 0.1);
  expect(commands).toEqual(["tab.next", "tab.next", "tab.prev"]);
});

const label = new Function("View", `${source.replace(/^import .*;\n/gm, "").replace("export default class Tabs", "class Tabs")}; return label;`)(class {});

const claude = { program: { name: "Claude Code", key: "claude", agent: true }, title: "my-task" };

test("opening an agent from the + menu leaves the tab label free to follow the shell and the next agent", async () => {
  const menuSource = await readFile(new URL("../defaults/mods/new-menu/main.js", import.meta.url), "utf8");
  const launches: { name?: string; space: string; argv: string[] }[] = [];
  const globals = {
    ...values, v_flex: element, keys: () => [], props: () => ({}), closeOverlay() {},
    run(command: string, args: typeof launches[number]) {
      expect(command).toBe("tab.new");
      launches.push(args);
    },
  };
  const Menu = new Function(...Object.keys(globals), menuSource.replace(/^import .*;\n/gm, "").replace("export default class NewMenu", "return class NewMenu"))(...Object.values(globals));
  const menu = new Menu();
  menu.agents = [{ ...claude.program, run: ["claude"], installed: true }];
  const root: Element = menu.render();
  (root.findById("claude")!.calls.on_click[0] as () => void)();
  (root.calls.on_key_down[0] as Handler)({ key: "1", modifiers: {} });

  expect(launches).toHaveLength(2);
  for (const launch of launches) {
    expect(launch.space).toBe("s1");
    expect(launch.argv).toEqual(["claude"]);
    const tab = { name: launch.name || "2", named: Boolean(launch.name) };
    expect(label(tab, { program: claude.program })).toBe("Claude Code");
    expect(label(tab, { program: { name: "bash" } })).toBe("bash");
    expect(label(tab, { program: { key: "codex", name: "Codex", agent: true } })).toBe("Codex");
  }
});

test("the + menu of a detached window opens tabs in that window", async () => {
  const menuSource = await readFile(new URL("../defaults/mods/new-menu/main.js", import.meta.url), "utf8");
  const launches: Record<string, unknown>[] = [];
  const open = (props: Record<string, unknown>) => {
    const globals = {
      ...values, v_flex: element, keys: () => [], props: () => props, closeOverlay() {}, KNOWN: "known",
      spaces: () => [{ id: "s1", active: true, folder: "/one", tabs: [{ id: "t1" }] }, { id: "s2", folder: "/two", tabs: [{ id: "w0" }] }],
      panes: () => [{ pane: "p1", tab: "t1", focused: true, cwd: "/one/a" }, { pane: "q1", tab: "w0", cwd: "/two/b" }],
      run: (_command: string, args: Record<string, unknown>) => { launches.push(args); },
    };
    const Menu = new Function(...Object.keys(globals), menuSource.replace(/^import .*;\n/gm, "").replace(/^const KNOWN .*;\n/m, "").replace("export default class NewMenu", "return class NewMenu"))(...Object.values(globals));
    const menu = new Menu();
    menu.agents = [{ ...claude.program, run: ["claude"], installed: true }];
    const root: Element = menu.render();
    for (const id of ["terminal", "chat-claude", "review"]) (root.findById(id)!.calls.on_click[0] as () => void)();
  };
  open({ pane: "q1" });
  expect(launches).toMatchObject([{ space: "s2", pane: "q1", group: true }, { space: "s2", pane: "q1", mod: "chat", props: { folder: "/two/b" } }, { space: "s2", pane: "q1", mod: "changes", props: { folder: "/two/b" } }]);
  // 창을 받지 않았거나 그사이 닫힌 창이면 보이는 탭의 초점 그룹입니다.
  for (const props of [{}, { pane: "gone" }]) {
    launches.length = 0;
    open(props);
    expect(launches.map(l => [l.space, l.pane, l.group])).toEqual(Array(3).fill(["s1", undefined, true]));
  }
});

test("a tab Herdr named after its agent follows the agent's session title", () => {
  expect(label({ name: "Claude Code", named: true }, claude)).toBe("my-task");
  expect(label({ name: "", named: false }, claude)).toBe("my-task");
  expect(label({ name: "", named: false }, { ...claude, title: "✦ [web] login" })).toBe("[web] login");
  expect(label({ name: "Claude Code", named: true }, { ...claude, title: "renamed-task" })).toBe("renamed-task");
});

test("an empty OSC title published as the terminal address keeps the program label", () => {
  for (const terminal of ["t2", "remote/t2"]) {
    const lead = { ...claude, terminal, title: terminal };
    expect(label({ name: "2", named: false }, lead)).toBe("Claude Code");
    expect(label({ name: "Claude Code", named: true }, lead)).toBe("Claude Code");
    expect(label({ name: "fix login", named: true }, lead)).toBe("fix login");
    expect(label({ name: "2", named: false }, { ...lead, title: "renamed-task" })).toBe("renamed-task");
  }
});

test("a name the person gave stays", () => {
  expect(label({ name: "fix login", named: true }, claude)).toBe("fix login");
});

test("a title that says nothing new keeps the tab's own name", () => {
  expect(label({ name: "Claude Code", named: true }, { ...claude, title: "Claude Code" })).toBe("Claude Code");
  expect(label({ name: "Claude Code", named: true }, { ...claude, title: "me@build-box" })).toBe("Claude Code");
  expect(label({ name: "", named: false }, { ...claude, title: "" })).toBe("Claude Code");
  expect(label({ name: "", named: false }, { ...claude, title: "~/src/api" })).toBe("Claude Code");
  expect(label({ name: "", named: false }, { ...claude, title: "✦ /tmp" })).toBe("Claude Code");
});

test("a shell's title never replaces its tab's name", () => {
  const shell = { program: { name: "zsh", key: "zsh" }, title: "vim notes.md" };
  expect(label({ name: "", named: false }, shell)).toBe("zsh");
  expect(label({ name: "notes", named: true }, shell)).toBe("notes");
  expect(label({ name: "", named: false }, undefined)).toBe("Terminal");
});

const sheetSource = await readFile(new URL("../defaults/mods/sheet-tabs/main.js", import.meta.url), "utf8");

function sheetTabs(tabIds: string[], hidden?: string[], more: Record<string, unknown> = {}) {
  let ids = tabIds;
  const viewport = { width: 0, x: 0 };
  const scrolledTo: number[] = [];
  const picked: string[] = [];
  const overlays: string[][] = [];
  const scroll = {
    scroll_to_item: (index: number) => scrolledTo.push(index),
    offset: () => ({ x: viewport.x }),
    viewport_size: () => ({ width: viewport.width }),
  };
  const path = { move_to: () => path, line_to: () => path, close: () => path, build() {} };
  const globals = {
    ...values, v_flex: element,
    spaces: () => ids.length ? [{ active: true, tabs: ids.map(id => ({ id, named: true, name: id })) }] : [],
    props: () => ({ hidden }), closeOverlay() {},
    run: (_command: string, { id }: { id: string }) => picked.push(id),
    openOverlay: ({ props }: { props: { hidden: string[] } }) => overlays.push(props.hidden),
    ScrollHandle: { new: () => scroll },
    PathBuilder: { fill: () => path }, Background: { linear_gradient() {} },
    globalThis: { window: { paint_path: element } },
    SIDEBAR: { id: "sidebar" }, findNode: () => null, rememberWidth() {}, sidebarMode: () => "rail",
    ...more,
  };
  const SheetTabs = new Function(...Object.keys(globals), sheetSource.replace(/^import .*;\n/gm, "").replace("export default class Tabs", "return class Tabs"))(...Object.values(globals));
  const view = new SheetTabs();
  const pending = new Set<() => void>();
  const cx = {
    focus_handle: () => ({ focus() {} }),
    notify() {}, stop_propagation() {},
    timer: { after(_ms: number, callback: (context: unknown) => void) {
      const fire = () => { pending.delete(fire); callback(cx); };
      pending.add(fire);
      return { cancel: () => pending.delete(fire) };
    } },
  };
  view.init(undefined, cx);
  return {
    render: (tabs = ids): Element => { ids = tabs; return view.render(cx); },
    measureOnce: () => { for (const fire of [...pending]) fire(); },
    pending, cx, viewport, scroll, scrolledTo, picked, overlays,
  };
}

test("closing and moving tabs keeps overflow counts and popup targets tied to each tab", () => {
  const sheet = sheetTabs(["a", "b", "c", "d"]);
  const size = (root: Element, id: string, width: number) => {
    const handler = root.findById(id)!.calls.on_size_change[0] as (size: { width: number }, cx: unknown) => void;
    handler({ width }, sheet.cx);
  };
  const clickMore = (root: Element, side: string, count: number) => {
    const button = root.findById(`more-${side}`)!;
    expect(button.calls.accessibility_label).toEqual([`${count} more tabs`]);
    (button.calls.on_click[0] as () => void)();
  };
  const root = sheet.render();
  for (const [id, width] of [["a", 90], ["b", 70], ["c", 25], ["d", 35]] as const) size(root, `tab-slot-${id}`, width);
  Object.assign(sheet.viewport, { x: 120, width: 100 });
  sheet.measureOnce();
  clickMore(sheet.render(), "left", 2);
  expect(sheet.overlays.at(-1)).toEqual(["b", "a"]);

  sheet.render(["b", "c", "d"]);
  sheet.viewport.x = 30;
  sheet.measureOnce();
  const closed = sheet.render();
  expect(closed.findById("more-right")).toBeUndefined();
  clickMore(closed, "left", 1);
  expect(sheet.overlays.at(-1)).toEqual(["b"]);

  sheet.render(["b", "d", "c"]);
  sheet.viewport.x = 0;
  sheet.measureOnce();
  const moved = sheet.render();
  expect(moved.findById("more-left")).toBeUndefined();
  clickMore(moved, "right", 2);
  expect(sheet.overlays.at(-1)).toEqual(["d", "c"]);
});

test("an empty or collapsed strip leaves no retry timer and measures again when laid out", () => {
  const sheet = sheetTabs([]);
  const resize = (root: Element, width: number) => {
    const handler = root.findById("tab-scroll")!.calls.on_size_change[0] as (size: { width: number }, cx: unknown) => void;
    handler({ width }, sheet.cx);
  };
  resize(sheet.render(), 0);
  expect(sheet.pending.size).toBe(0);

  // HERDR 한국어 판: 탭이 하나뿐이면 탭 줄에 그리지 않으므로 탭 둘로 잽니다.
  const collapsed = sheet.render(["a", "b"]);
  expect(sheet.pending.size).toBe(1);
  sheet.measureOnce();
  expect(sheet.pending.size).toBe(0);

  for (const [id, width] of [["a", 100], ["b", 30]] as const) {
    const tabResized = collapsed.findById(`tab-slot-${id}`)!.calls.on_size_change[0] as (size: { width: number }, cx: unknown) => void;
    tabResized({ width }, sheet.cx);
  }
  sheet.viewport.width = 50;
  resize(collapsed, 50);
  sheet.measureOnce();
  expect(sheet.render().findById("more-right")).toBeDefined();

  resize(sheet.render(), 30);
  expect(sheet.pending.size).toBe(1);
  sheet.render([]);
  expect(sheet.pending.size).toBe(0);
});

test("a long overflow menu scrolls to the keyboard selection in both directions", () => {
  const ids = Array.from({ length: 12 }, (_, i) => `tab-${i}`);
  const sheet = sheetTabs(ids, ids);
  const root = sheet.render();
  expect(root.calls.track_scroll).toEqual([sheet.scroll]);
  const press = root.calls.on_key_down[0] as (event: { key: string }, cx: unknown) => void;
  for (const key of ["up", "down", "down", "up", "up", "enter"]) press({ key }, sheet.cx);
  expect(sheet.scrolledTo).toEqual([11, 0, 1, 0, 11]);
  expect(sheet.picked).toEqual(["tab-11"]);
});

// HERDR 한국어 판: 나눈 탭에서 그룹 탭을 다른 탭 위로 끌면, 그 탭의 앞 · 뒤가 놓을 자리입니다.
// 움직임은 안쪽 탭 → 바깥 구간 순서로 오므로, 구간이 "마지막 탭 뒤" 로 덮어쓰면 순서를 바꿀 수 없습니다.
test("dragging a grouped tab over another tab in a split keeps that tab's drop place", () => {
  const drops: unknown[] = [];
  const pane = (id: string, order: number, extra = {}) => ({ pane: id, tab: "a", group: "g1", order, focused: false, program: null, title: id, name: id, ...extra });
  const sheet = sheetTabs(["a"], undefined, {
    spaces: () => [{ active: true, tabs: [{ id: "a", name: "a", active: true }] }],
    panes: () => [pane("p1", 0), pane("p2", 1, { shown: true, focused: true, dragging: true, lift: { x: 0, w: 600 } }),
      { ...pane("p3", 0, { shown: true, lift: { x: 600, w: 600 } }), group: "g2" }],
    run: (command: string, args: unknown) => { if (command === "pane.drop_at") drops.push(args); },
  });
  sheet.render();
  const root = sheet.render();
  // 안쪽부터 차례로 부르고, stop_propagation 을 부르면 바깥은 부르지 않습니다.
  const move = (x: number, ...path: Element[]) => {
    let stopped = false;
    for (const el of path) {
      if (stopped) break;
      (el.calls.on_mouse_move[0] as (e: unknown, cx: unknown) => void)({ local_position: { x }, bounds: { width: 100 } }, { ...sheet.cx, stop_propagation() { stopped = true; } });
    }
  };
  const segment = root.findById("seg-g1")!;
  move(20, segment.findById("gtab-slot-p1")!, segment);
  expect(drops).toEqual([{ pane: "p1", after: false }]);
  // 탭이 없는 빈자리는 그 칸의 마지막 탭 뒤입니다.
  move(400, segment);
  expect(drops.at(-1)).toEqual({ pane: "p2", after: true });
});

// HERDR 한국어 판: 나누지 않은 탭의 그룹 탭 줄입니다. away 는 다른 창으로 떼어 낸 탭의 이름들입니다(id 는 w0 부터).
function groupStrip(names: string[], away: string[], more: Record<string, unknown> = {}, hidden?: string[]) {
  const ran: unknown[] = [], opened: { width: number; height: number; props: { hidden: string[]; panes?: boolean } }[] = [];
  const panes = names.map((name, i) => ({ pane: `p${i}`, tab: "a", group: "g1", order: i, alone: true, shown: i === 0, focused: i === 0, program: null, title: name, name }));
  const sheet = sheetTabs(["a"], hidden, {
    spaces: () => [{ id: "s", active: true, tabs: [{ id: "a", name: "a", named: true, active: true },
      ...away.map((name, i) => ({ id: `w${i}`, name, named: true, detached: true }))] }],
    panes: () => panes, home: () => "/home/me",
    run: (command: string, args: unknown) => ran.push([command, args]),
    openOverlay: (spec: (typeof opened)[number]) => opened.push(spec),
    ...more,
  });
  const at = (width: number) => {
    (sheet.render().calls.on_size_change[0] as (size: { width: number }, cx: unknown) => void)({ width }, sheet.cx);
    return sheet.render();
  };
  const click = (el: Element) => (el.calls.on_click[0] as (e: unknown, cx: unknown) => void)({}, sheet.cx);
  return { sheet, at, click, ran, opened };
}

test("grouped tabs shrink to a floor before the row scrolls", () => {
  const { at } = groupStrip(["Codex", "Claude 검토", "Antigravity"], ["01-DATA-(번역)ssd-spec"]);
  // 자리가 넉넉하면 최소 폭 없이 이름 폭 그대로입니다. 떼어 낸 탭은 메인 창 탭 줄에 없습니다.
  const wide = at(560);
  expect(wide.findById("gtab-slot-p1")!.calls.min_w).toEqual([0]);
  expect(wide.findById("tab-w0")).toBeUndefined();
  // 탭이 다 안 들어가면 최소 폭까지 줄고, 안 보이는 닫기 단추는 자리를 차지하지 않습니다.
  const tight = at(400);
  expect(tight.findById("gtab-slot-p1")!.calls.min_w).toEqual([106]);
  expect(tight.findById("gclose-p0")).toBeDefined();
  expect(tight.findById("gclose-p1")).toBeUndefined();
});

test("a detached window's row draws its own tabs and works on its own window", () => {
  const pane = (id: string, tab: string, order: number) => ({ pane: id, tab, group: `g-${tab}`, order, alone: true, shown: order === 0, focused: false, program: null, title: id, name: id });
  const opened: { mod: string; props?: unknown }[] = [];
  const { sheet, click, ran } = groupStrip([], ["Away"], {
    props: () => ({ detached: "w0" }), window: () => ({ platform: "windows", buttons: true }),
    panes: () => [pane("p0", "a", 0), pane("q0", "w0", 0), pane("q1", "w0", 1)],
    openOverlay: (spec: (typeof opened)[number]) => opened.push(spec),
  });
  const root = sheet.render();
  expect(root.findById("gtab-p0")).toBeUndefined();
  for (const id of ["gtab-q0", "gtab-q1"]) expect(root.findById(id)).toBeDefined();
  // 새 메뉴는 이 창의 그룹에 넣고, 창 단추는 메인 창이 아니라 이 탭의 창에 씁니다.
  click(root.findById("tab-new")!);
  expect(opened.at(-1)).toMatchObject({ mod: "new-menu", props: { pane: "q0" } });
  for (const id of ["minimize", "maximize", "close-window"]) click(root.findById(id)!);
  expect(ran).toEqual(["window.minimize", "window.maximize", "window.close"].map(command => [command, { tab: "w0" }]));
  // 휠로 스페이스의 탭을 넘기는 것은 메인 창의 일입니다.
  (root.calls.on_scroll_wheel[0] as (e: unknown, cx: unknown) => void)({ delta: { x: 0, y: -200 }, delta_lines: { x: 0, y: -3 }, touch_phase: "moved" }, sheet.cx);
  expect(ran).toHaveLength(3);
});

test("grouped tabs scrolled out of view are counted and listed", () => {
  const { sheet, at, click, opened } = groupStrip(["one", "two", "three", "four"], []);
  const root = at(330);
  for (const id of ["p0", "p1", "p2", "p3"]) {
    (root.findById(`gtab-slot-${id}`)!.calls.on_size_change[0] as (size: { width: number }, cx: unknown) => void)({ width: 100 }, sheet.cx);
  }
  // 셋째 탭이 3px 만 잘리면(반올림 차이) 보이는 것으로 셉니다.
  Object.assign(sheet.viewport, { x: 0, width: 297 });
  sheet.measureOnce();
  click(sheet.render().findById("more-right")!);
  expect(opened.at(-1)!.props.hidden).toEqual(["p3"]);
  (root.findById("gtab-slot-p0")!.calls.on_size_change[0] as (size: { width: number }, cx: unknown) => void)({ width: 100 }, sheet.cx);
  Object.assign(sheet.viewport, { x: 0, width: 250 });
  sheet.measureOnce();
  click(sheet.render().findById("more-right")!);
  expect(opened.at(-1)!.props).toEqual({ hidden: ["p2", "p3"], panes: true });
});

test("the list of tabs picks grouped tabs", () => {
  const list = groupStrip(["one", "two"], [], { props: () => ({ hidden: ["p1"], panes: true, overlay: "o" }) }, ["p1"]);
  list.click(list.sheet.render().findById("hidden-tab-p1")!);
  expect(list.ran).toEqual([["pane.focus", { pane: "p1" }]]);
});
