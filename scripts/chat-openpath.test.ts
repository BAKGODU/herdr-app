// HERDR 한국어 판: 대화 탭 답의 파일 링크가 이 탭 옆의 편집기(file-editor)에서 열리는지 봅니다.
// 대상은 defaults/mods/chat/main.js 의 openLink · openPath 입니다. 편집기 모드가 없을 때만 시스템 기본 앱으로 엽니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../defaults/mods/chat/main.js", import.meta.url), "utf8");
const method = (name: string) => source.match(new RegExp(`^  (?:async )?${name}\\([^\\n]*\\{\\n[\\s\\S]*?^  \\}$`, "m"))![0];

async function click(url: string, o: { editor?: boolean; panes?: any[]; platform?: string; folder?: string } = {}) {
  const calls: any[] = [], reads: string[] = [], shared: any = {};
  const Chat = new Function("home", "window", "panes", "run", "setShared", "exec", "readTextFile", "appHome",
    `return class { ${["absPath", "openLink", "revealPath", "openPath"].map(method).join("\n")} };`)(
    () => "/Users/me", () => ({ platform: o.platform ?? "macos" }), () => o.panes ?? [{ tab: "t1", pane: "p1", mod: "chat" }],
    (...a: any[]) => { calls.push(a); }, (k: string, v: any) => { shared[k] = v; },
    async (...a: any[]) => { calls.push(["exec", ...a]); return { code: 0 }; },
    async (path: string) => { reads.push(path); return o.editor === false ? null : "{}"; }, () => "/app",
  );
  const chat = new Chat();
  Object.assign(chat, { tab: "t1", pane: "p1", folder: o.folder ?? "/w" });
  chat.openLink(url, { open_url: (u: string) => calls.push(["url", u]) });
  await new Promise(r => setTimeout(r));
  return { calls, reads, asked: shared["file-editor.open"] };
}

test("a file link opens in an editor tab of the chat's pane, without splitting", async () => {
  const { calls, reads, asked } = await click("/w/회의 자료/표.xlsx");
  expect(reads).toEqual(["/app/mods/file-editor/mod.json"]);
  expect(calls).toEqual([["tab.new", { pane: "p1", mod: "file-editor", props: { tab: "t1" } }]]);
  expect(asked).toMatchObject({ tab: "t1", path: "/w/회의 자료/표.xlsx", on: null });
});

test("an editor already open in the tab is reused", async () => {
  const { calls, asked } = await click("docs/a.md#L3", { panes: [{ tab: "t2", pane: "p8", mod: "file-editor" }, { tab: "t1", pane: "p1", mod: "chat" }, { tab: "t1", pane: "p2", mod: "file-editor" }] });
  expect(calls).toEqual([["pane.focus", { pane: "p2" }]]);
  expect(asked.path).toBe("/w/docs/a.md");
});

test("Windows paths reach the editor with forward slashes", async () => {
  const { asked } = await click("C:\\work\\a.md", { platform: "windows", folder: "C:\\work" });
  expect(asked.path).toBe("C:/work/a.md");
});

test("without the editor mod the file opens in the default app", async () => {
  const { calls, asked } = await click("/w/a.xlsx", { editor: false });
  expect(calls).toEqual([["exec", "open", ["/w/a.xlsx"]]]);
  expect(asked).toBeUndefined();
});

test("web links and archives don't go to the editor", async () => {
  expect((await click("https://example.com/a.md")).calls).toEqual([["url", "https://example.com/a.md"]]);
  expect((await click("/w/a.zip")).calls).toEqual([["exec", "open", ["-R", "/w/a.zip"]]]);
});
