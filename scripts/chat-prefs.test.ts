// HERDR 한국어 판: 대화 목록에서 다시 연 대화가 그 대화의 모델 · 권한 모드 · 추론 수준을 되살리는지 봅니다(defaults/mods/chat/relay.js).
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

const source = (await readFile(new URL("../defaults/mods/chat/relay.js", import.meta.url), "utf8"))
  .replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");

function relay(initial: Record<string, unknown> = {}) {
  const store: Record<string, unknown> = { ...initial };
  let writes = 0;
  const stub = () => { throw new Error("not in this test"); };
  const api = new Function("hc", "home", "appHome", "appExecutable", "programPath", "connectProcess", "writeProcess", "readProcess", "stopProcess", "shared", "setShared", "window",
    `${source}; return { rememberPrefs, sessionPrefs };`)(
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
  for (let i = 0; i < 205; i++) r.rememberPrefs("claude", `s${i}`, { model: null, mode: "auto", effort: null });
  const kept = Object.keys(r.store["chat.session-prefs"] as object);
  expect(kept).toHaveLength(200);
  expect(kept[0]).toBe("claude:s5");
});
