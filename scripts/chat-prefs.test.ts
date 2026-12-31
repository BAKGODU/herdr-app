// HERDR 한국어 판: 대화 목록에서 다시 연 대화가 그 대화의 모델 · 권한 모드 · 추론 수준을 되살리는지, 되살아난 창이 첫 질문을 또 보내지 않는지 봅니다(defaults/mods/chat/relay.js).
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

const source = (await readFile(new URL("../defaults/mods/chat/relay.js", import.meta.url), "utf8"))
  .replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");

function relay(initial: Record<string, unknown> = {}) {
  const store: Record<string, unknown> = { ...initial };
  let writes = 0;
  const stub = () => { throw new Error("not in this test"); };
  const api = new Function("hc", "home", "appHome", "appExecutable", "programPath", "connectProcess", "writeProcess", "readProcess", "stopProcess", "shared", "setShared", "window",
    `${source}; return { rememberPrefs, sessionPrefs, remember, rememberClosed, takeClosed, hadChat, claimFirst, rememberRename, renameOf, openedChats };`)(
    stub, stub, stub, stub, stub, stub, stub, stub, stub, (k: string) => store[k], (k: string, v: unknown) => { writes++; store[k] = v; }, stub,
  );
  return { ...api, store, writes: () => writes };
}

test("a chat opened again from the list gets the mode it was left in", () => {
  const r = relay();
  r.rememberPrefs("claude", "s1", { model: "default", mode: "auto", effort: "xhigh" });
  expect(r.sessionPrefs("claude", "s1")).toEqual({ model: "default", mode: "auto", effort: "xhigh" });
  expect(r.sessionPrefs("codex", "s1")).toBeNull();
  expect(r.sessionPrefs("claude", null)).toBeNull();
  // 같은 값은 다시 쓰지 않습니다.
  const before = r.writes();
  r.rememberPrefs("claude", "s1", { model: "default", mode: "auto", effort: "xhigh" });
  expect(r.writes()).toBe(before);
});

test("chats saved before per-chat settings fall back to their open or closed tab", () => {
  const r = relay({
    "chat.relays": { p1: { kind: "claude", session: "open", mode: "auto", model: "default" } },
    "chat.closed": { p2: { kind: "claude", session: "shut", mode: "acceptEdits", model: "opus", effort: "high" } },
  });
  expect(r.sessionPrefs("claude", "open")).toEqual({ model: "default", mode: "auto", effort: null });
  expect(r.sessionPrefs("claude", "shut")).toEqual({ model: "opus", mode: "acceptEdits", effort: "high" });
  expect(r.sessionPrefs("claude", "never")).toBeNull();
});

test("only the most recent chats are kept", () => {
  const r = relay();
  for (let i = 0; i < 505; i++) r.rememberPrefs("claude", `s${i}`, { model: null, mode: "auto", effort: null });
  const kept = Object.keys(r.store["chat.session-prefs"] as object);
  expect(kept).toHaveLength(500);
  expect(kept[0]).toBe("claude:s5");
});

// ---- 첫 질문(props.task) ----

// 대화 탭이 열릴 때 하는 순서입니다: 이미 대화를 한 창인지 먼저 보고, 중계를 띄워 기록을 남긴 뒤, 첫 질문을 보낼지 정합니다(main.js 의 init · begin · firstTask).
const opens = (r: any, pane: string | null, tab: string | null, task: string) => {
  const had = r.hadChat(pane);
  const info = pane ? ((r.store["chat.relays"] as any)?.[pane] ?? r.takeClosed(pane)) : null;
  r.remember(pane, info ?? { kind: "claude", session: `s-${pane}` });
  return r.claimFirst(pane, tab, task, had);
};
const closes = (r: any, pane: string) => { r.rememberClosed(pane, (r.store["chat.relays"] as any)[pane]); r.remember(pane, null); };

test("the first message is sent once, even when its closed tab comes back under a new tab id", () => {
  const r = relay();
  expect(opens(r, "p1", "t1", "ㅇ")).toBe(true);
  // 앱을 다시 켜면 창 · 탭 id 가 그대로입니다.
  expect(opens(r, "p1", "t1", "ㅇ")).toBe(false);
  // 닫은 탭을 다시 열면 탭 id 만 바뀝니다. 몇 번을 되풀이해도 보내지 않습니다.
  for (const tab of ["t2", "t3", "t4"]) { closes(r, "p1"); expect(opens(r, "p1", tab, "ㅇ")).toBe(false); }
  // 같은 글로 연 다른 대화는 보냅니다.
  expect(opens(r, "p2", "t9", "ㅇ")).toBe(true);
});

test("many other chats in between do not bring an old first message back", () => {
  const r = relay();
  expect(opens(r, "p1", "t1", "hello")).toBe(true);
  closes(r, "p1");
  for (let i = 0; i < 60; i++) { expect(opens(r, `q${i}`, `u${i}`, "hi")).toBe(true); closes(r, `q${i}`); }
  // 닫은 대화의 기록(최근 20개)에서도 밀려났지만, 보낸 창은 기억합니다.
  expect(r.hadChat("p1")).toBe(false);
  expect(opens(r, "p1", "t1b", "hello")).toBe(false);
});

test("chats opened before this version do not send again after the update", () => {
  // 예전 판은 "탭 id:글" 을 적었습니다. 열린 · 닫은 대화의 기록이 있는 창은 그것 없이도 보내지 않습니다.
  const r = relay({ "chat.sent-tasks": ["t1:do it"], "chat.relays": { old: { kind: "claude", session: "s" } }, "chat.closed": { shut: { kind: "claude", session: "c" } } });
  expect(opens(r, "old", "t1", "do it")).toBe(false);
  closes(r, "old");
  expect(opens(r, "old", "t2", "do it")).toBe(false);
  expect(opens(r, "shut", "t6", "ㅇ")).toBe(false);
});

test("running the same automation again in the same tab sends its prompt again", () => {
  // 자동화는 지금 탭의 그룹에 새 대화를 엽니다. 탭과 글이 같아도 창이 달라 보냅니다(예전 판이 남긴 기록이 있어도 같음).
  const r = relay({ "chat.sent-tasks": ["t1:매일 점검"] });
  for (const pane of ["p1", "p2", "p3"]) expect(opens(r, pane, "t1", "매일 점검")).toBe(true);
  expect(opens(r, "p2", "t1", "매일 점검")).toBe(false);
});

test("a chat whose pane is unknown still sends once per tab, and none without either", () => {
  const r = relay();
  expect(r.claimFirst(null, "t1", "hi")).toBe(true);
  expect(r.claimFirst(null, "t1", "hi")).toBe(false);
  expect(r.claimFirst(null, null, "hi")).toBe(false);
});

test("the chat tab checks for an earlier chat before it starts its agent", async () => {
  const main = await readFile(new URL("../defaults/mods/chat/main.js", import.meta.url), "utf8");
  const had = main.indexOf("const had = hadChat(this.pane);");
  expect(had).toBeGreaterThan(0);
  expect(main.indexOf("this.launch(cx, cx => this.begin(cx));")).toBeGreaterThan(had);
  expect(main).toContain("this.firstTask(String(p.task), had, cx)");
});

test("renaming two chats in a row keeps both names, and a name kept by an older version still reads", () => {
  const r = relay({ "chat.renamed": { key: "antigravity:old", title: "rea", at: 5 } });
  expect(r.renameOf("antigravity", "old")).toEqual({ title: "rea", at: 5 });
  r.rememberRename("claude:a", "하나");
  r.rememberRename("claude:b", "둘");
  expect([r.renameOf("claude", "a").title, r.renameOf("claude", "b").title, r.renameOf("antigravity", "old").title]).toEqual(["하나", "둘", "rea"]);
  expect(r.renameOf("claude", "c")).toBeNull();
  expect(r.renameOf("claude", null)).toBeNull();
  // 오래된 것부터 버리고 100개만 둡니다.
  for (let i = 0; i < 100; i++) r.rememberRename(`codex:${i}`, `${i}`);
  expect(Object.keys(r.store["chat.renamed"] as object).length).toBe(100);
  expect(r.renameOf("claude", "b")).toBeNull();
  expect(r.renameOf("codex", "99").title).toBe("99");
});

test("chats opened in a Herdr tab are known by their kind and session", () => {
  const r = relay();
  r.rememberPrefs("codex", "s1", { model: null, mode: null, effort: null });
  r.remember("pane-1", { kind: "antigravity", session: "s2", name: "x" });
  r.remember("pane-2", { kind: "claude", session: null, name: "y" });
  r.rememberClosed("pane-3", { kind: "claude", session: "s3" });
  expect([...r.openedChats()].sort()).toEqual(["antigravity:s2", "claude:s3", "codex:s1"]);
});
