// HERDR 한국어 판: 대화 중계 띄우기 · 붙기(defaults/mods/chat/relay.js)를 봅니다.
// 소켓 경로는 UTF-8 바이트로 재서 길면 짧은 곳으로 옮기고, 붙을 때는 확인 값을 첫 줄로 보내며, 중계가 먼저 끝나면 기다리지 않고 relayError 를 냅니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

const source = (await readFile(new URL("../defaults/mods/chat/relay.js", import.meta.url), "utf8"))
  .replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");

const NAMES = ["hc", "home", "appHome", "appExecutable", "programPath", "connectProcess", "writeProcess", "readProcess", "stopProcess", "shared", "setShared", "window", "settings"];

function relay(given: Record<string, unknown>) {
  const stub = (name: string) => () => { throw new Error(`${name} is not in this test`); };
  const values = NAMES.map(n => given[n] ?? stub(n));
  return new Function(...NAMES, `${source}; return { socketPath, utf8Bytes, connect, launch, helloLine, chatHooks };`)(...values);
}

const cx = { sleep: async () => {} };

test("the socket path is measured in UTF-8 bytes and moves somewhere shorter when too long", () => {
  const r = relay({});
  expect(r.utf8Bytes("abc")).toBe(3);
  expect(r.utf8Bytes("가나")).toBe(6);
  expect(r.utf8Bytes("😀")).toBe(4);
  expect(r.socketPath("claude-abcdef", false, "/Users/me/.config/herdr-app", "/Users/me")).toBe("/Users/me/.config/herdr-app/data/chat/claude-abcdef.sock");
  // JS 글자 수로는 100 이 안 돼도 한글 사용자 이름은 바이트로 넘습니다.
  const korean = `C:\\Users\\${"가".repeat(20)}\\.config\\herdr-app`;
  expect(`${korean}/data/chat/claude-abcdef.sock`.length).toBeLessThan(100);
  expect(r.socketPath("claude-abcdef", false, `/Users/${"가".repeat(20)}/.config/herdr-app`, "/x")).toBe("/tmp/herdr-chat-claude-abcdef.sock");
  expect(r.socketPath("claude-abcdef", true, korean, `C:\\Users\\${"가".repeat(10)}`)).toBe(`C:\\Users\\${"가".repeat(10)}/.herdr-chat/claude-abcdef.sock`);
  // 짧은 곳도 길면 중계를 쓰지 않습니다(부르는 쪽이 바로 띄움).
  let error: any = null;
  try { r.socketPath("claude-abcdef", true, korean, `C:\\Users\\${"가".repeat(25)}`); } catch (e) { error = e; }
  expect(error?.relay).toBe(true);
  expect(String(error?.message)).toContain("too long");
});

test("connecting sends the token first, and a relay that already ended is not waited on", async () => {
  const written: [number, string][] = [];
  let tries = 0;
  const r = relay({
    connectProcess: () => { if (++tries < 3) throw new Error("no socket yet"); return 7; },
    writeProcess: (pid: number, line: string) => { written.push([pid, line]); return true; },
  });
  expect(await r.connect({ sock: "/s", name: "claude-1", token: "abc" }, cx)).toBe(7);
  expect(written).toEqual([[7, JSON.stringify({ herdr: "auth", token: "abc" })]]);
  // 확인 값이 없으면(옛 중계) 아무것도 보내지 않습니다.
  tries = 5;
  expect(await r.connect({ sock: "/s", name: "claude-1" }, cx)).toBe(7);
  expect(written.length).toBe(1);

  const gets: string[] = [];
  const dead = relay({
    connectProcess: () => { throw new Error("no socket"); },
    hc: async (args: string[]) => { gets.push(args.join(" ")); return { code: 1, stdout: "", stderr: "no terminal" }; },
  });
  let error: any = null;
  try { await dead.connect({ sock: "/s", name: "claude-2", token: "x" }, cx); } catch (e) { error = e; }
  expect(error?.relay).toBe(true);
  expect(String(error?.message)).toContain("ended before it opened its socket");
  // 1초쯤(열 번째 시도)에 한 번 보고 멈춥니다. 5초를 다 기다리지 않습니다.
  expect(gets).toEqual(["get claude-2 --json"]);
});

test("launching passes a token to the relay and returns it with the socket", async () => {
  let argv: string[] = [];
  const r = relay({
    window: () => ({ platform: "macos" }),
    home: () => "/Users/me",
    appHome: () => "/Users/me/.config/herdr-app",
    appExecutable: () => "/Applications/Herdr.app/Contents/MacOS/herdr-app",
    programPath: () => "/usr/bin:/bin",
    hc: async (args: string[]) => { argv = args; return { code: 0, stdout: "{}", stderr: "" }; },
    settings: () => ({ language: "ko" }),
  });
  const got = await r.launch("claude", ["claude", "-p"], "/work");
  // HERDR 한국어 판: 화면 언어를 중계에 넘깁니다(중계 · 훅의 글을 그 언어로 씀).
  expect(argv.slice(argv.indexOf("--lang"), argv.indexOf("--lang") + 2)).toEqual(["--lang", "ko"]);
  expect(got.sock).toBe(`/Users/me/.config/herdr-app/data/chat/${got.name}.sock`);
  expect(got.token).toMatch(/^[0-9a-f]{32}$/);
  const at = argv.indexOf("--token");
  expect(argv[at + 1]).toBe(got.token);
  expect(argv.slice(argv.indexOf("--sock"), argv.indexOf("--sock") + 2)).toEqual(["--sock", got.sock]);
  expect(argv.slice(-3)).toEqual(["--", "claude", "-p"]);
  // 앱의 PATH 는 sh 로 묻지 않고 programPath 로 받아 넘깁니다.
  expect(argv.slice(argv.indexOf("--") + 1, argv.indexOf("--") + 3)).toEqual(["/usr/bin/env", "PATH=/usr/bin:/bin"]);
});

test("a relay that connects but never says hello is closed after the wait", async () => {
  let release: (v: string | null) => void = () => {};
  const stopped: number[] = [];
  const r = relay({
    readProcess: () => new Promise<string | null>(resolve => { release = resolve; }),
    stopProcess: (pid: number) => { stopped.push(pid); release(null); return null; },
  });
  // 기다리는 시간이 지나면 연결을 닫아 null 이 됩니다(부르는 쪽이 relayError 로 바로 띄우기로 넘어감).
  expect(await r.helloLine(9, { sleep: async () => {} }, 10)).toBe(null);
  expect(stopped).toEqual([9]);
  // 제때 온 첫 줄은 그대로 넘기고 연결을 닫지 않습니다.
  const quick = relay({ readProcess: async () => "{\"herdr_host\":{\"type\":\"hello\"}}", stopProcess: () => { throw new Error("should not stop"); } });
  let wake: () => void = () => {};
  const later = { sleep: () => new Promise<void>(resolve => { wake = resolve; }) };
  expect(await quick.helloLine(3, later, 10)).toContain("hello");
  wake();
});

test("claude gets the Agent and Stop hooks, run by the relay program, the Stop one counting only from this launch", () => {
  const mac = relay({ appExecutable: () => "/Applications/Herdr.app/Contents/MacOS/Herdr", window: () => ({ platform: "macos" }) });
  const hooks = JSON.parse(mac.chatHooks("2026-12-18T10:00:00.000Z")).hooks;
  expect(hooks.PreToolUse).toEqual([{ matcher: "Agent|Task", hooks: [{ type: "command", command: '"/Applications/Herdr.app/Contents/MacOS/Herdr" chat-host hook agent-model' }] }]);
  expect(hooks.Stop).toEqual([{ hooks: [{ type: "command", command: '"/Applications/Herdr.app/Contents/MacOS/Herdr" chat-host hook delegations 2026-12-18T10:00:00.000Z' }] }]);
  // 윈도우는 앱 옆의 herdr-chat-host.exe 가 훅을 맡습니다(경로에 빈칸이 있어도 되게 따옴표).
  const win = relay({ appExecutable: () => "C:\\Users\\한 웅\\AppData\\Local\\Programs\\herdr-app\\herdr-app.exe", window: () => ({ platform: "windows" }) });
  expect(JSON.parse(win.chatHooks("t")).hooks.PreToolUse[0].hooks[0].command).toBe('"C:\\Users\\한 웅\\AppData\\Local\\Programs\\herdr-app\\herdr-chat-host.exe" hook agent-model');
});
