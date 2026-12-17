// HERDR 한국어 판: 설정 > 단축키(defaults/frame/settings/pages/shortcuts.js)의 녹화 · 겹침 · 기본값 · keys.json 고쳐 쓰기를 봅니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

const source = (await readFile(new URL("../defaults/frame/settings/pages/shortcuts.js", import.meta.url), "utf8"))
  .replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");

function page(file: Record<string, Record<string, unknown>>, defaults: { section: string; keys: string; action: string }[]) {
  const disk = { text: JSON.stringify(file, null, 2) + "\n", writes: 0 };
  const listing = () => Object.entries(JSON.parse(disk.text)).flatMap(([section, keys]: [string, any]) =>
    Object.entries(keys).map(([k, a]) => ({ section, keys: k, action: typeof a === "string" ? a : JSON.stringify(a) })));
  const api = new Function("div", "v_flex", "h_flex", "InputState", "Input", "appHome", "defaultKeys", "keys", "readTextFile", "translate", "window", "writeTextFile",
    `${source}; return { shortcutsPage, strokeOf, normalStroke, formatShortcut, actionLabel };`)(
    () => ({}), () => ({}), () => ({}), { new: () => ({ on() {}, value: () => "" }) }, { new: () => ({}) }, () => "/app",
    () => defaults, listing, async () => disk.text, (s: string) => s, () => ({ platform: "macos" }),
    async (_p: string, text: string, expected?: string) => {
      if (expected !== undefined && expected !== disk.text) throw new Error("changed on disk");
      disk.text = text;
      disk.writes++;
    },
  );
  const view: any = Object.assign(Object.create(api.shortcutsPage), { handle: { focus() {} } });
  let pending = Promise.resolve();
  const cx = { notify() {}, spawn: (f: any) => { pending = f(cx); } };
  return { ...api, view, cx, disk, read: () => JSON.parse(disk.text), done: () => pending };
}

test("strokes are written as keys.json spells them and compared regardless of modifier order", () => {
  const { strokeOf, normalStroke, formatShortcut, actionLabel } = page({}, []);
  expect(strokeOf({ key: "t", modifiers: { platform: true, shift: true } }, true)).toBe("shift-cmd-t");
  expect(strokeOf({ key: "shift", modifiers: { shift: true } }, true)).toBeNull();
  expect(normalStroke("cmd-shift-t", true)).toBe(normalStroke("shift-cmd-t", true));
  expect(normalStroke("secondary-k", true)).toBe("cmd-k");
  expect(normalStroke("secondary-k", false)).toBe("ctrl-k");
  expect(formatShortcut("cmd-alt-a", true)).toBe("⌥⌘A");
  expect(actionLabel("pane.go:left")).toBe("pane go left");
});

test("recording a free key moves the binding; a taken one asks, then replaces", async () => {
  const p = page({ global: { "cmd-t": "tab.new", "cmd-k": "app.palette" } }, []);
  p.view.recording = { section: "global", keys: "cmd-t", action: "tab.new" };
  p.view.recordKey({ key: "n", modifiers: { platform: true, alt: true } }, p.cx);
  await p.done();
  expect(p.read()).toEqual({ global: { "cmd-k": "app.palette", "alt-cmd-n": "tab.new" } });

  p.view.recording = { section: "global", keys: "alt-cmd-n", action: "tab.new" };
  p.view.recordKey({ key: "k", modifiers: { platform: true } }, p.cx);
  expect(p.view.recording.other).toMatchObject({ keys: "cmd-k", action: "app.palette" });
  expect(p.disk.writes).toBe(1);
  p.view.applyRecording(p.cx);
  await p.done();
  expect(p.read()).toEqual({ global: { "cmd-k": "tab.new" } });

  p.view.recording = { section: "global", keys: "cmd-k", action: "tab.new" };
  p.view.recordKey({ key: "escape", modifiers: {} }, p.cx);
  expect(p.view.recording).toBeNull();
});

test("remove, reset to default and reset all rewrite keys.json", async () => {
  const defaults = [{ section: "global", keys: "cmd-t", action: "tab.new" }, { section: "terminal", keys: "cmd-c", action: "terminal.copy" }];
  const p = page({ global: { "alt-t": "tab.new", "cmd-q": "app.quit" } }, defaults);
  p.view.resetShortcut({ section: "global", keys: "alt-t", action: "tab.new" }, [defaults[0]], p.cx);
  await p.done();
  expect(p.read()).toEqual({ global: { "cmd-q": "app.quit", "cmd-t": "tab.new" } });
  p.view.removeShortcut({ section: "global", keys: "cmd-q", action: "app.quit" }, p.cx);
  await p.done();
  expect(p.read()).toEqual({ global: { "cmd-t": "tab.new" } });
  p.view.resetAllShortcuts(p.cx);
  await p.done();
  expect(p.read()).toEqual({ global: { "cmd-t": "tab.new" }, terminal: { "cmd-c": "terminal.copy" } });
});
