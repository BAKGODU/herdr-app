// HERDR 한국어 판: 대화 탭이 Claude 기록을 sh 없이 앱의 파일 기능(listDir · readLines · appendTextFile)으로만 읽고 쓰는지 봅니다.
// 대상은 defaults/mods/chat/sessions.js 의 대화 목록(claudeSessions) · 이름 바꾸기(renameClaude) · 기록 파일 찾기(historyFile)입니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

const strip = (s: string) => s.replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");
const common = strip(await readFile(new URL("../defaults/mods/chat/common.js", import.meta.url), "utf8"));
const sessions = strip(await readFile(new URL("../defaults/mods/chat/sessions.js", import.meta.url), "utf8"));
// 맡긴 일을 띄우기 기록과 잇는 부분(launchBook)은 measure.js 를 그대로 씁니다. 이름이 겹치지 않게 따로 만들어 넘깁니다.
const book = (await Promise.all(["strengths", "turnlog", "measure"].map(n => readFile(new URL(`../defaults/mods/chat/${n}.js`, import.meta.url), "utf8")))).map(strip).join("\n");
// 이어 하기 글은 영어 원문이고 사전(defaults/i18n/ko.json)으로 한국어가 됩니다.
const ko = JSON.parse(await readFile(new URL("../defaults/i18n/ko.json", import.meta.url), "utf8")).exact as Record<string, string>;
const translate = (s: string) => ko[s] ?? s;

type File = { text: string; modified: number };
type Lines = { from?: string; count?: number; bytes?: number; at?: number; prefix?: string; contains?: string[]; without?: string[]; maxLine?: number; cut?: number };

// 앱의 파일 기능을 흉내 낸 기계입니다. 프로그램은 pwd 만 있고, 나머지(sh 등)는 없는 것으로 답합니다.
function machine(files: Map<string, File>, extra: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const herdr: Record<string, unknown> = {
    exec: async (cmd: string, _args: string[], o: { cwd?: string } = {}) => {
      calls.push(cmd);
      if (cmd === "pwd") return { code: 0, stdout: `${o.cwd}\n`, stderr: "" };
      throw new Error(`cannot start ${cmd}: program not found`);
    },
    home: () => "C:/Users/me",
    appHome: () => "C:/Users/me/.config/herdr-app",
    openedChats: () => new Set(),
    listDir: async (dir: string) => {
      const kids = new Map<string, { name: string; dir: boolean; size: number; modified: number }>();
      for (const [path, f] of files) {
        if (!path.startsWith(`${dir}/`)) continue;
        const [name, ...rest] = path.slice(dir.length + 1).split("/");
        kids.set(name, { name, dir: rest.length > 0, size: Buffer.byteLength(f.text), modified: f.modified });
      }
      return kids.size ? [...kids.values()] : null;
    },
    readLines: async (path: string, o: Lines = {}) => {
      const f = files.get(path);
      if (!f) return null;
      let lines = f.text.replace(/\n$/, "").split("\n");
      // at 구간에서 시작하는 줄만 고릅니다(앱의 src/mod_files.rs 와 같음). 읽은 구간을 남겨 한꺼번에 읽지 않는지 봅니다.
      if (o.at !== undefined) {
        calls.push(`readLines ${o.at}+${o.bytes}`);
        let next = 0;
        lines = lines.filter(l => { const at = next; next += Buffer.byteLength(l) + 1; return at >= o.at! && at < o.at! + o.bytes!; });
      }
      if (o.without) lines = lines.filter(l => !o.without!.some(c => l.includes(c)));
      if (o.maxLine) lines = lines.filter(l => Buffer.byteLength(l) <= o.maxLine!);
      if (o.prefix) lines = lines.filter(l => l.startsWith(o.prefix!));
      if (o.contains) lines = lines.filter(l => o.contains!.some(c => l.includes(c)));
      if (o.cut) lines = lines.map(l => [...l].slice(0, o.cut).join(""));
      if (o.count) lines = o.from === "end" ? lines.slice(-o.count) : lines.slice(0, o.count);
      return lines;
    },
    readTextFile: async (path: string) => files.get(path)?.text ?? null,
    writeTextFile: async (path: string, text: string, expected: string | null) => {
      if ((files.get(path)?.text ?? null) !== expected) throw new Error("The file changed outside Herdr");
      files.set(path, { text, modified: 9000 });
      return null;
    },
    appendTextFile: async (path: string, text: string) => {
      files.set(path, { text: (files.get(path)?.text ?? "") + text, modified: 9000 });
      return null;
    },
    removeFile: async (path: string, o: { folder?: boolean } = {}) => {
      calls.push(`removeFile ${path}${o.folder ? " (folder)" : ""}`);
      const gone = [...files.keys()].filter(k => k === path || (o.folder && k.startsWith(`${path}/`)));
      if (!gone.length) throw new Error(`no such file: ${path}`);
      for (const k of gone) files.delete(k);
      return null;
    },
  };
  Object.assign(herdr, { translate }, extra);
  const parts = ["appHome", "home", "listDir", "readLines", "readTextFile", "shared", "writeTextFile"];
  Object.assign(herdr, new Function(...parts, `${book}; return { claudeHead, claudeRole, launchBook };`)(...parts.map(n => herdr[n] ?? (() => null))));
  const names = ["claudeHead", "claudeRole", "launchBook", "exec", "hc", "home", "appHome", "coreConfigDir", "run", "window", "knownAgents", "shared", "setShared", "panes", "startProcess", "writeProcess", "readProcess", "stopProcess", "processErrors", "appendTextFile", "listDir", "readLines", "readTextFile", "readSqlite", "writeTextFile", "removeFile", "aliveProcesses", "openOverlay", "openedChats", "remember", "withAccount", "splitEnv", "activeAccount", "agyFacts", "setAgyFacts", "ready", "translate"];
  const values = names.map(n => herdr[n] ?? (() => { throw new Error(`${n} is not in this test`); }));
  const api = new Function(...names, `${common}\n${sessions}; return { claudeSessions, antigravitySessions, renameClaude, historyFile, codexSessions, claudeElsewhere, deleteChat, archiveCodex, vscodeClaude, talkText, entriesTalk, handoffParts, handoffTask, writeHandoff, recentTalk, terminalArgv, claudeAccount, codexAccount, antigravityAccount, antigravityLogin, deliver, handOff, openChats, closedChats };`)(...values);
  return { api, calls };
}

const DIR = "C:/Users/me/.claude/projects/C--work-app";
const user = (text: string) => JSON.stringify({ parentUuid: null, type: "user", message: { role: "user", content: text } });
const sessionFiles = () => new Map<string, File>([
  [`${DIR}/aaaaaaaa-1111.jsonl`, { text: `${user("첫 질문 a")}\n${JSON.stringify({ type: "ai-title", aiTitle: "AI 제목 a" })}\n`, modified: 3000 }],
  [`${DIR}/bbbbbbbb-2222.jsonl`, { text: `${user("첫 질문 b")}\n${JSON.stringify({ type: "last-prompt", lastPrompt: "마지막 질문 b" })}\n`, modified: 2000 }],
  [`${DIR}/bbbbbbbb-2222/custom-title.json`, { text: JSON.stringify({ customTitle: "정한 이름 b" }), modified: 2000 }],
  [`${DIR}/cccccccc-3333.jsonl`, { text: `${user("첫 질문 c")}\n`, modified: 1000 }],
]);

test("the Claude session list reads titles with the app's file functions, without sh", async () => {
  const { api, calls } = machine(sessionFiles());
  // 최근 2개와, 묶음에 든 id 하나를 읽습니다. 정한 이름 > AI 제목 > 마지막 질문 > 첫 질문 순입니다.
  const list = await api.claudeSessions("C:/work/app", ["cccccccc-3333", "not-an-id!"], 2);
  expect(list).toEqual([
    { kind: "claude", id: "aaaaaaaa-1111", at: 3, named: true, title: "AI 제목 a", delegated: false },
    { kind: "claude", id: "bbbbbbbb-2222", at: 2, named: true, title: "정한 이름 b", delegated: false },
    { kind: "claude", id: "cccccccc-3333", at: 1, named: false, title: "첫 질문 c", delegated: false },
  ]);
  expect(calls).toEqual(["pwd"]);
});

test("work handed off with claude -p is marked and doesn't push the user's own chats off the list", async () => {
  const files = sessionFiles();
  const user = (text: string, entrypoint: string) => `${JSON.stringify({ type: "user", message: { role: "user", content: text }, entrypoint })}\n`;
  for (let i = 0; i < 4; i++) files.set(`${DIR}/dddddddd-${i}.jsonl`, { text: user(`읽기 전용 검토 ${i}`, "sdk-cli"), modified: 9000 + i });
  // 제목이 붙은 것과 터미널에서 연 것은 보통 대화입니다. 글 안에 같은 글자가 있어도 속지 않습니다.
  files.set(`${DIR}/eeeeeeee-1.jsonl`, { text: `${user("이어 하기", "sdk-cli")}${JSON.stringify({ type: "ai-title", aiTitle: "제목 있음" })}\n`, modified: 8001 });
  files.set(`${DIR}/eeeeeeee-2.jsonl`, { text: user('이 줄 봐 줘 {"entrypoint":"sdk-cli"}', "cli"), modified: 8000 });
  const { api } = machine(files);
  const list = async (n: number) => (await api.claudeSessions("C:/work/app", [], n)).map((x: any) => [x.id, x.delegated]);
  expect(await list(3)).toEqual([...[3, 2, 1, 0].map(i => [`dddddddd-${i}`, true]), ["eeeeeeee-1", false], ["eeeeeeee-2", false], ["aaaaaaaa-1111", false]]);
  // 맡긴 일만 아주 많으면 limit 의 세 배에서 멈춥니다.
  expect(await list(1)).toEqual([3, 2, 1].map(i => [`dddddddd-${i}`, true]));
  // Herdr 로 연 대화는 제목이 없어도 보통 대화로 셉니다.
  const herdr = machine(files, { openedChats: () => new Set(["claude:dddddddd-2"]) }).api;
  expect((await herdr.claudeSessions("C:/work/app", [], 1)).map((x: any) => [x.id, x.delegated])).toEqual([["dddddddd-3", true], ["dddddddd-2", false]]);
});

// 턴 기록(<앱 폴더>/data/chat/turns) 한 줄입니다. at 은 턴이 끝난 때, launches 의 at 은 띄운 때입니다.
const TURNS = "C:/Users/me/.config/herdr-app/data/chat/turns";
const now = Date.now(), iso = (minutes: number) => new Date(now + minutes * 60000).toISOString();
const turnFile = (records: { at: string; ms: number; launches: any[] }[]) => [`${TURNS}/${iso(0).slice(0, 10)}.jsonl`,
  { text: records.map(r => JSON.stringify({ v: 3, id: r.at, kind: "codex", model: "gpt-6.2-sol", end: "ok", axis: "reason", ...r })).join("\n") + "\n", modified: 1 }] as [string, File];

test("Claude chats another chat started with hc run are marked by its launch record, even with a title", async () => {
  // 터미널에서 연 세션입니다: 첫 줄은 권한 모드 줄이라 시각이 없고, 긴 첫 질문 뒤에야 시각 · 폴더 · entrypoint 가 나옵니다.
  const terminal = (minutes: number, text: string) => `${JSON.stringify({ type: "mode", mode: "default" })}\n${JSON.stringify({ type: "user", message: { role: "user", content: text + "가".repeat(5000) }, timestamp: iso(minutes), entrypoint: "cli", cwd: "C:/work/app" })}\n${JSON.stringify({ type: "ai-title", aiTitle: text })}\n`;
  const files = new Map<string, File>([
    [`${DIR}/aaaaaaaa-1.jsonl`, { text: terminal(-50, "맡긴 검토"), modified: 5000 }],
    // 같은 턴 동안 사람이 직접 연 터미널입니다. 띄운 시각과 멀어 잇지 않습니다.
    [`${DIR}/aaaaaaaa-2.jsonl`, { text: terminal(-20, "직접 연 터미널"), modified: 6000 }],
    [`${DIR}/aaaaaaaa-3.jsonl`, { text: terminal(-2, "도는 턴이 띄운 것"), modified: 7000 }],
    // 맡긴 것 바로 뒤에 사람이 연 터미널입니다. 띄우기 하나는 세션 하나와만 잇습니다.
    [`${DIR}/aaaaaaaa-4.jsonl`, { text: terminal(-49.5, "곧이어 연 것"), modified: 4000 }],
    turnFile([{ at: iso(-10), ms: 60 * 60000, launches: [{ id: "a", kind: "claude", via: "hc", cwd: "C:/work/app", name: "rev", at: now - 51 * 60000, done: now - 50.9 * 60000 }] }]),
  ]);
  const values: Record<string, any> = { "chat.launching": [{ id: "b", kind: "claude", via: "hc", cwd: "C:/work/app", name: "x", at: now - 3 * 60000 }] };
  const list = async (extra: any = {}) => Object.fromEntries((await machine(files, { shared: (k: string) => values[k] ?? null, ...extra }).api.claudeSessions("C:/work/app", [], 5)).map((x: any) => [x.title.slice(0, 9), x.delegated]));
  expect(await list()).toEqual({ "도는 턴이 띄운 ": true, "직접 연 터미널": false, "맡긴 검토": true, "곧이어 연 것": false });
  // Herdr 탭으로 연 적이 있으면 보통 대화입니다. 그 띄우기가 곧이어 사람이 연 것과 이어지지 않습니다.
  expect(await list({ openedChats: () => new Set(["claude:aaaaaaaa-1"]) })).toEqual({ "도는 턴이 띄운 ": true, "직접 연 터미널": false, "맡긴 검토": false, "곧이어 연 것": false });
  // 도는 턴의 값이 없어지면(기록도 없으면) 잇지 않습니다.
  delete values["chat.launching"];
  expect(await list()).toEqual({ "도는 턴이 띄운 ": false, "직접 연 터미널": false, "맡긴 검토": true, "곧이어 연 것": false });
});

test("a session that only ran a local command (/mcp) is titled by the command, not its caveat text", async () => {
  // Claude Code 는 /mcp 같은 명령을 돌리면 안내 글(<local-command-caveat>) · 명령 이름 · 결과를 user 줄로 남깁니다.
  const caveat = "<local-command-caveat>Caveat: The messages below were generated by the user while running local commands. DO NOT respond to these messages.</local-command-caveat>";
  const files = new Map<string, File>([
    [`${DIR}/dddddddd-4444.jsonl`, { text: [user(caveat), user("<command-name>/mcp</command-name>\n<command-message>mcp</command-message>\n<command-args></command-args>"), user("<local-command-stdout>Authentication successful.</local-command-stdout>")].join("\n") + "\n", modified: 4000 }],
    [`${DIR}/eeeeeeee-5555.jsonl`, { text: `${user("<command-name>/rename</command-name>\n<command-args>herdr</command-args>")}\n`, modified: 3000 }],
    [`${DIR}/ffffffff-6666.jsonl`, { text: [user(caveat), user("<local-command-stdout>done</local-command-stdout>"), user("진짜 첫 질문")].join("\n") + "\n", modified: 2000 }],
  ]);
  const { api } = machine(files);
  expect((await api.claudeSessions("C:/work/app", [], 5)).map((s: { title: string }) => s.title)).toEqual(["/mcp", "/rename herdr", "진짜 첫 질문"]);
});

test("renaming a Claude session appends a title line and writes custom-title.json, without sh", async () => {
  const files = sessionFiles();
  const { api, calls } = machine(files);
  await api.renameClaude("C:/work/app", "aaaaaaaa-1111", "새 이름");
  expect(files.get(`${DIR}/aaaaaaaa-1111.jsonl`)!.text.trim().split("\n").at(-1)).toBe(JSON.stringify({ type: "custom-title", customTitle: "새 이름", sessionId: "aaaaaaaa-1111" }));
  expect(files.get(`${DIR}/aaaaaaaa-1111/custom-title.json`)!.text).toBe(JSON.stringify({ customTitle: "새 이름" }));
  expect((await api.claudeSessions("C:/work/app", [], 1))[0].title).toBe("새 이름");
  // 이미 있는 custom-title.json 도 바꿉니다. 없는 세션은 거절합니다.
  await api.renameClaude("C:/work/app", "bbbbbbbb-2222", "바꾼 이름");
  expect(files.get(`${DIR}/bbbbbbbb-2222/custom-title.json`)!.text).toBe(JSON.stringify({ customTitle: "바꾼 이름" }));
  await expect(api.renameClaude("C:/work/app", "dddddddd-4444", "없음")).rejects.toThrow("no session");
  expect(calls.every(c => c === "pwd")).toBe(true);
});

test("history files of Claude sessions are found with the app's file functions, without sh", async () => {
  const files = sessionFiles();
  const { api, calls } = machine(files);
  expect(await api.historyFile("claude", "C:/work/app", "bbbbbbbb-2222")).toBe(`${DIR}/bbbbbbbb-2222.jsonl`);
  expect(await api.historyFile("claude", "C:/work/app", "dddddddd-4444")).toBe(null);
  // Antigravity 는 기록 파일을 읽지 않고 대화 탭의 항목을 넘깁니다(handOff 의 entries).
  expect(await api.historyFile("antigravity", "C:/work/app", "abcd1234-5678-9abc")).toBe(null);
  expect(calls.every(c => c === "pwd")).toBe(true);
});

// 계정 기능(defaults/mods/chat/accounts.js)을 실제 파일 시스템 위에서 돌립니다. 앱의 파일 기능을 node 의 fs 로 흉내 냅니다.
for (const noFileLinks of [false, true]) test(`accounts are made, switched and removed with the app's file functions, without sh${noFileLinks ? " (files copied where they cannot be linked)" : ""}`, async () => {
  const { mkdtemp, mkdir, writeFile, readFile: read, copyFile, symlink, rm, readdir, stat, lstat } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join, dirname } = await import("node:path");
  const root = await mkdtemp(join(tmpdir(), "herdr-accounts-"));
  const home = join(root, "home"), app = join(root, "app");
  await mkdir(join(home, ".claude/projects"), { recursive: true });
  await writeFile(join(home, ".claude/settings.json"), "{}");
  await writeFile(join(home, ".claude.json"), "{\"claude\":1}");
  await mkdir(join(home, ".codex"), { recursive: true });
  await writeFile(join(home, ".codex/auth.json"), "회사");
  const store = new Map<string, unknown>();
  const text = (p: string) => read(p, "utf8").catch(() => null);
  const herdr: Record<string, unknown> = {
    appHome: () => app,
    home: () => home,
    shared: (k: string) => store.get(k),
    setShared: (k: string, v: unknown) => store.set(k, v),
    listDir: async (dir: string) => {
      const names = await readdir(dir).catch(() => null);
      if (!names) return null;
      return Promise.all(names.map(async name => ({ name, dir: (await stat(join(dir, name))).isDirectory(), link: (await lstat(join(dir, name))).isSymbolicLink() })));
    },
    readLines: async (path: string) => ((await stat(path).catch(() => null))?.isFile() ? [] : null),
    readTextFile: text,
    writeTextFile: async (path: string, value: string, expected: string | null) => {
      if ((await text(path)) !== expected) throw new Error("The file changed outside Herdr");
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, value);
      return null;
    },
    copyFile: async (from: string, to: string) => { await mkdir(dirname(to), { recursive: true }); await copyFile(from, to); return null; },
    linkPath: async (target: string, link: string) => {
      // 윈도우에서 개발자 모드가 아닐 때처럼, noFileLinks 면 파일 링크를 거절합니다.
      if (noFileLinks && (await stat(target)).isFile()) throw new Error("Linking a file needs Developer Mode on Windows");
      await mkdir(dirname(link), { recursive: true });
      await symlink(target, link);
      return null;
    },
    removeFile: async (path: string, o: { folder?: boolean } = {}) => { await rm(path, { recursive: Boolean(o.folder) }); return true; },
  };
  const source = strip(await readFile(new URL("../defaults/mods/chat/accounts.js", import.meta.url), "utf8"));
  const names = Object.keys(herdr);
  const api = new Function(...names, `${source}; return { splitEnv, createAccount, rememberAccount, activate, activeAccount, removeAccount, withAccount };`)(...names.map(n => herdr[n]));
  try {
    // 계정 앞머리를 env 옵션으로 바꿉니다.
    expect(api.splitEnv(["env", "CODEX_HOME=/a b", "codex", "app-server"])).toEqual({ command: "codex", args: ["app-server"], env: { CODEX_HOME: "/a b" } });
    expect(api.splitEnv(["claude", "-p"])).toEqual({ command: "claude", args: ["-p"], env: {} });
    // Claude 계정 폴더는 기록 · 설정을 링크하고 .claude.json 은 복사합니다.
    const claude = await api.createAccount("claude");
    const dir = join(app, "accounts/claude", claude);
    expect((await lstat(join(dir, "projects"))).isSymbolicLink()).toBe(true);
    expect((await lstat(join(dir, "settings.json"))).isSymbolicLink()).toBe(!noFileLinks);
    expect(await text(join(dir, "settings.json"))).toBe("{}");
    expect(await text(join(dir, ".claude.json"))).toBe("{\"claude\":1}");
    expect(api.splitEnv(api.withAccount("claude", ["claude"], claude)).env).toEqual({ CLAUDE_CONFIG_DIR: dir });
    // Codex 는 로그인 파일을 바꿔 끼웁니다. 로그인이 없는 계정으로는 바꾸지 않습니다.
    const codex = await api.createAccount("codex");
    api.rememberAccount("codex", codex);
    await expect(api.activate("codex", codex)).rejects.toThrow("no login");
    await writeFile(join(app, "accounts/codex", codex, "auth.json"), "개인");
    await api.activate("codex", codex);
    expect(await text(join(home, ".codex/auth.json"))).toBe("개인");
    expect(await text(join(app, "accounts/codex/default/auth.json"))).toBe("회사");
    await api.activate("codex", null);
    expect(await text(join(home, ".codex/auth.json"))).toBe("회사");
    expect(await text(join(app, "accounts/codex", codex, "auth.json"))).toBe("개인");
    // 계정을 지우면 그 폴더만 지워지고, 링크가 가리키던 기본 폴더는 남습니다.
    await api.removeAccount("claude", claude);
    expect(await stat(dir).catch(() => null)).toBe(null);
    expect((await stat(join(home, ".claude/projects"))).isDirectory()).toBe(true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Codex threads come from codex app-server and live Claude sessions from process ids, without sh or sqlite3", async () => {
  const files = new Map<string, File>([
    ["C:/Users/me/.claude/sessions/111.json", { text: JSON.stringify({ pid: 111, sessionId: "s-term", entrypoint: "cli", status: "busy" }), modified: 1 }],
    ["C:/Users/me/.claude/sessions/222.json", { text: JSON.stringify({ pid: 222, sessionId: "s-dead", entrypoint: "cli" }), modified: 1 }],
    ["C:/Users/me/.claude/sessions/333.json", { text: JSON.stringify({ pid: 333, sessionId: "s-herdr", entrypoint: "sdk-cli" }), modified: 1 }],
  ]);
  const sent: any[] = [];
  let replies: string[] = [];
  const thread = (id: string, updatedAt: number, o: Record<string, unknown> = {}) => ({ id, updatedAt, name: null, preview: `질문 ${id}`, section: null, ...o });
  const { api, calls } = machine(files, {
    // p1 은 열려 있는 대화 창, p2 는 닫힌 창의 낡은 항목입니다(그 세션은 다른 곳에서 열린 것으로 봄).
    shared: (k: string) => (k === "chat.relays" ? { p1: { kind: "claude", session: "s-herdr" }, p2: { kind: "claude", session: "s-term" } } : undefined),
    panes: () => [{ mod: "chat", pane: "p1" }],
    aliveProcesses: (pids: number[]) => pids.filter(p => p !== 222),
    withAccount: (_kind: string, argv: string[]) => argv,
    splitEnv: (argv: string[]) => ({ command: argv[0], args: argv.slice(1), env: {} }),
    startProcess: (cmd: string, args: string[]) => { calls.push(`${cmd} ${args.join(" ")}`); return 1; },
    writeProcess: (_pid: number, line: string) => {
      const m = JSON.parse(line);
      sent.push(m);
      const once = m.params?.sourceKinds?.join() === "exec";
      if (m.method === "thread/list" && once) replies.push(JSON.stringify({ id: m.id, result: { data: [thread("t5", 400, { source: "exec" })] } }));
      else if (m.method === "thread/list" && m.params.archived === false) replies.push(JSON.stringify({ id: m.id, result: { data: [thread("t1", 100, { name: "이름 1", section: { id: "sec", name: "묶음" } }), thread("t2", 300), thread("t3", 200, { preview: "" })] } }));
      if (m.method === "thread/list" && m.params.archived === true) replies.push(JSON.stringify({ id: m.id, result: { data: [thread("t4", 250)] } }));
      if (m.method === "threadSection/list") replies.push(JSON.stringify({ id: m.id, result: { data: [{ id: "sec", name: "묶음", appearance: null }] } }));
      return true;
    },
    readProcess: async () => replies.shift() ?? null,
    stopProcess: () => null,
  });
  const codex = await api.codexSessions("C:/work/app");
  // 고친 시각 순, 첫 질문이 없는 스레드는 빼고, 보관 · 묶음 · 이름을 그대로 옮깁니다. codex exec 로 돌린 것은 뒤에 따로 표시해 둡니다.
  expect(codex.threads.map((t: any) => [t.id, t.at, t.archived, t.section, t.title, t.delegated])).toEqual([
    ["t2", 300, false, "", "질문 t2", false], ["t4", 250, true, "", "질문 t4", false], ["t1", 100, false, "sec", "이름 1", false], ["t5", 400, false, "", "질문 t5", true],
  ]);
  expect(sent.find(m => m.method === "thread/list").params.sourceKinds).not.toContain("exec");
  expect(codex.sections).toEqual([{ id: "sec", name: "묶음" }]);
  expect(sent.find(m => m.method === "thread/list").params).toMatchObject({ cwd: ["C:/work/app"], sortKey: "updated_at", useStateDbOnly: true });
  // 살아 있는 프로세스의 세션만, Herdr 중계가 띄운 세션은 빼고 봅니다.
  const live = await api.claudeElsewhere();
  expect([...live.entries()]).toEqual([["s-term", { where: "Terminal", status: "working", pid: 111, cwd: undefined }]]);
  expect(calls.filter(c => c !== "pwd")).toEqual(["codex app-server"]);
});

test("Codex threads another chat started with hc run are marked, and many of them don't push the user's own off the list", async () => {
  const replies: string[] = [], sent: any[] = [];
  const cli = (id: string, minutes: number, more: any = {}) => ({ id, preview: `질문 ${id}`, name: null, updatedAt: Math.floor(now / 1000) + minutes * 60, createdAt: Math.floor(now / 1000) + minutes * 60, cwd: "C:/work/app", source: "cli", section: null, ...more });
  // 맡긴 것 넷(-60 ~ -57분)과, 곧이어 터미널에서 직접 연 것 · 그 전에 VS Code 에서 연 것입니다.
  const data = [cli("h1", -57), cli("h2", -58), cli("h3", -59), cli("h4", -60), cli("mine", -56.5), cli("app", -91, { source: "vscode" })];
  const { api } = machine(new Map([turnFile([{ at: iso(-50), ms: 20 * 60000, launches: [60, 59, 58, 57].map(m => ({ kind: "codex", via: "hc", cwd: "C:/work/app", name: `n${m}`, at: now - m * 60000 - 2000 })) }])]), {
    startProcess: () => 1, stopProcess: () => null, shared: () => null,
    withAccount: (_kind: string, argv: string[]) => argv, splitEnv: (argv: string[]) => ({ command: argv[0], args: argv.slice(1), env: {} }), ready: async () => null,
    openedChats: () => new Set(["codex:h4"]),
    writeProcess: (_pid: number, line: string) => {
      const m = JSON.parse(line);
      sent.push(m);
      const open = m.method === "thread/list" && m.params.archived === false && m.params.sourceKinds.length > 1;
      if (m.id !== undefined) replies.push(JSON.stringify({ id: m.id, result: { data: open ? data.slice(0, m.params.limit) : [] } }));
      return true;
    },
    readProcess: async () => replies.shift() ?? null,
  });
  // 탭으로 연 적이 있는 h4 는 보통 대화입니다. 최근 2개만 보여도 직접 연 것이 남습니다.
  expect((await api.codexSessions("C:/work/app", [], 2)).threads.map((t: any) => [t.id, t.delegated])).toEqual([["mine", false], ["h4", false], ["h1", true], ["h2", true]]);
  expect(sent.find(m => m.method === "thread/list").params.limit).toBe(6);
});

test("Antigravity chats run from a terminal are marked, and the list reads only a few chat files", async () => {
  // 최근 순으로 u0 · u1 … 이고, 열에 하나만 Herdr 로 열어 표시(acp_system_prompt)가 남은 대화입니다.
  const all = Array.from({ length: 400 }, (_, i) => `u${i}`), replies: string[] = [], read: string[] = [];
  // agy 화면에 친 글의 기록입니다. 사람이 친 u4 는 보통 대화이고, 다른 에이전트가 hc send 로 친 u5 는 맡긴 일입니다. id 없는 줄은 건너뜁니다.
  const typed = [{ display: "/config" }, { display: "이거 봐 줘", conversationId: "u4" }, { display: '/plan <hc from="t1 codex-a">다시 봐 줘', conversationId: "u5" }];
  const { api } = machine(new Map([["C:/Users/me/.gemini/antigravity-cli/history.jsonl", { text: typed.map(x => JSON.stringify(x)).join("\n"), modified: 1 }]]), {
    withAccount: (_kind: string, argv: string[]) => argv,
    splitEnv: (argv: string[]) => ({ command: argv[0], args: argv.slice(1), env: {} }),
    ready: async () => null,
    startProcess: () => 1,
    stopProcess: () => null,
    openedChats: () => new Set(["antigravity:u1"]),
    writeProcess: (_pid: number, line: string) => {
      const m = JSON.parse(line);
      const sessions = all.map((sessionId, i) => ({ sessionId, title: sessionId, updatedAt: new Date(1e12 - i * 1000).toISOString() }));
      replies.push(JSON.stringify({ id: m.id, result: m.method === "session/list" ? { sessions } : {} }));
      return true;
    },
    readProcess: async () => replies.shift() ?? null,
    readSqlite: async (path: string) => {
      const id = /conversations\/(.+)\.db$/.exec(path)![1];
      read.push(id);
      // 못 읽은 것은 보통 대화로 둡니다.
      if (id === "u3") throw new Error("locked");
      return [[Number(id.slice(1)) % 10 ? 0 : 42]];
    },
  });
  const list = await api.antigravitySessions("C:/work/app", ["u395"], 5);
  // 직접 연 대화와 맡긴 일을 따로 5개까지 세고, 묶음에 든 u395 는 늘 넣습니다. 한 번에 20개씩만 보고, Herdr 로 연 u1 과 직접 친 u4 는 파일을 읽지 않습니다.
  expect(list.map((x: any) => [x.id, x.delegated])).toEqual([["u0", false], ["u1", false], ["u2", true], ["u3", false], ["u4", false], ["u5", true], ["u6", true], ["u7", true], ["u8", true], ["u10", false], ["u395", true]]);
  expect(read.length).toBe(19);
});

test("deleting a Claude chat removes its record file and folder with the app's file functions", async () => {
  const files = sessionFiles();
  const { api, calls } = machine(files);
  // 폴더(정한 이름 · 하위 에이전트 기록)가 있으면 같이 지우고, 없으면 기록 파일만 지웁니다.
  await api.deleteChat("claude", "C:/work/app", "bbbbbbbb-2222");
  await api.deleteChat("claude", "C:/work/app", "cccccccc-3333");
  expect([...files.keys()]).toEqual([`${DIR}/aaaaaaaa-1111.jsonl`]);
  expect(calls.filter(c => c !== "pwd")).toEqual([
    `removeFile ${DIR}/bbbbbbbb-2222.jsonl`, `removeFile ${DIR}/bbbbbbbb-2222 (folder)`, `removeFile ${DIR}/cccccccc-3333.jsonl`,
  ]);
  // 세션 id 모양이 아니면 경로를 만들지 않습니다.
  await expect(api.deleteChat("claude", "C:/work/app", "../x")).rejects.toThrow("not a session id");
});

test("deleting and archiving a Codex chat go through codex app-server, and a refusal is an error", async () => {
  const sent: any[] = [];
  let replies: string[] = [];
  let refuse = false;
  const { api } = machine(new Map(), {
    withAccount: (_kind: string, argv: string[]) => argv,
    splitEnv: (argv: string[]) => ({ command: argv[0], args: argv.slice(1), env: {} }),
    startProcess: () => 1,
    writeProcess: (_pid: number, line: string) => {
      const m = JSON.parse(line);
      if (!m.method?.startsWith("thread/")) return true;
      sent.push([m.method, m.params]);
      replies.push(JSON.stringify(refuse ? { id: m.id, error: { message: "no thread" } } : { id: m.id, result: {} }));
      return true;
    },
    readProcess: async () => replies.shift() ?? null,
    stopProcess: () => null,
  });
  await api.deleteChat("codex", "C:/work/app", "t1");
  await api.archiveCodex("t2", true);
  await api.archiveCodex("t3", false);
  expect(sent).toEqual([["thread/delete", { threadId: "t1" }], ["thread/archive", { threadId: "t2" }], ["thread/unarchive", { threadId: "t3" }]]);
  refuse = true;
  await expect(api.deleteChat("codex", "C:/work/app", "t4")).rejects.toThrow("Codex did not delete it");
  await expect(api.archiveCodex("t5", true)).rejects.toThrow("Codex did not archive it");
});

// HERDR 한국어 판: Codex 계정 조회(codexAccount)가 오류 응답을 받거나 응답 없이 끝나면 로그아웃으로 보지 않고 실패로 던집니다.
// 던지면 roster.js 가 직전 에이전트 목록을 두고 1분 뒤 다시 물어, Codex 가 모델 순위에서 빠지지 않습니다.
test("a Codex account lookup that errors or gets no answer is a failure, not a logout", async () => {
  const lookup = (answers: Record<number, unknown>) => {
    const replies: string[] = [];
    const { api } = machine(new Map(), {
      withAccount: (_kind: string, argv: string[]) => argv,
      splitEnv: (argv: string[]) => ({ command: argv[0], args: argv.slice(1), env: {} }),
      startProcess: () => 1,
      writeProcess: (_pid: number, line: string) => {
        const m = JSON.parse(line);
        if (m.id in answers) replies.push(JSON.stringify({ id: m.id, ...(answers[m.id] as object) }));
        return true;
      },
      readProcess: async () => replies.shift() ?? null,
      stopProcess: () => null,
    });
    return api.codexAccount();
  };
  await expect(lookup({ 2: { error: { code: -32603, message: "busy" } } })).rejects.toThrow("codex account/read: busy");
  await expect(lookup({})).rejects.toThrow("codex account/read: no response");
  // 계정이 없다고 답한 것만 로그아웃입니다.
  expect((await lookup({ 2: { result: { account: null } } })).none).toBe(true);
  const ok = await lookup({
    2: { result: { account: { type: "chatgpt", email: "me@example.com", planType: "team" } } },
    3: { result: { rateLimits: {} } },
    4: { result: { data: [{ model: "gpt-x", displayName: "GPT X" }] } },
  });
  expect([ok.email, ok.models.map((m: { value: string }) => m.value)]).toEqual(["me@example.com", ["gpt-x"]]);
});

// 글은 agy 1.6.1 · claude 2.1.354 에 실제로 물어 받은 것입니다. agy 는 로그인 안 됨과 확인 실패가 모두 1 로 끝납니다.
test("only a CLI that says it is not signed in counts as logged out", async () => {
  const answer = (r: { code: number | null; stdout?: string; stderr?: string }) => machine(new Map(), {
    exec: async () => ({ stdout: "", stderr: "", ...r }), shared: () => null,
    withAccount: (_kind: string, argv: string[]) => argv, ready: async () => {}, agyFacts: () => null,
    splitEnv: (argv: string[]) => ({ command: argv[0], args: argv.slice(1), env: {} }),
  }).api;
  const agy = (r: Parameters<typeof answer>[0]) => answer(r).antigravityAccount();
  expect((await agy({ code: 0, stdout: "Signed in as me@example.com (Google OAuth)." })).email).toBe("me@example.com");
  expect(await agy({ code: 1, stderr: "Error: not signed in; run 'antigravity login' to sign in" })).toEqual({ none: true });
  expect(await agy({ code: 1, stderr: 'Error: could not verify saved credentials: oauth2: "invalid_grant" "Token has been expired or revoked."' })).toEqual({ none: true });
  await expect(agy({ code: 1, stderr: 'Error: could not verify saved credentials: Post "https://oauth2.googleapis.com/token": dial tcp: lookup oauth2.googleapis.com: i/o timeout' })).rejects.toThrow("could not verify");
  await expect(agy({ code: null })).rejects.toThrow("no answer");
  const claude = (r: Parameters<typeof answer>[0]) => answer(r).claudeAccount();
  expect(await claude({ code: 1, stdout: '{ "loggedIn": false, "authMethod": "none" }' })).toEqual({ none: true });
  expect((await claude({ code: 0, stdout: '{ "loggedIn": true, "authMethod": "claude.ai", "email": "me@example.com", "subscriptionType": "max" }' })).plan).toBe("Max");
  await expect(claude({ code: null })).rejects.toThrow("no answer");
});

test("handing off writes the talk in 40000-character parts, newest first, without Python", async () => {
  const claude = [
    { type: "user", message: { role: "user", content: "첫 질문<system-reminder>안내</system-reminder>" } },
    { type: "assistant", message: { role: "assistant", content: [{ type: "thinking", thinking: "" }, { type: "thinking", thinking: "먼저 보겠습니다" }, { type: "text", text: "첫 답" }, { type: "tool_use", name: "Bash", input: { command: "ls   -la\n/tmp" } }] } },
    { type: "user", message: { role: "user", content: [{ type: "tool_result", content: "도구 출력" }] } },
    { type: "assistant", isSidechain: true, message: { role: "assistant", content: [{ type: "text", text: "하위 에이전트" }] } },
  ];
  const codex = [
    { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "# AGENTS.md instructions for /x" }] } },
    { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "코덱스 질문" }] } },
    { type: "response_item", payload: { type: "function_call", name: "shell", arguments: "{\"cmd\":\"pwd\"}" } },
    { type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "코덱스 답" }] } },
  ];
  // 대화 탭의 항목입니다(Antigravity). 생각 · 알림은 빼고 질문 · 답 · 도구 한 줄만 넘깁니다.
  const entries = [{ kind: "user", text: "구글 질문" }, { kind: "thinking", text: "생각" }, { kind: "tool", verb: "Read", target: "a.txt" }, { kind: "assistant", text: "구글 답" }, { kind: "notice", text: "멈춤" }];
  const { api } = machine(new Map());
  expect(api.talkText(claude)).toBe("### 사용자\n첫 질문\n\n### Claude\n먼저 보겠습니다\n\n### Claude\n첫 답\n\n### 도구\nBash {\"command\":\"ls -la\\n/tmp\"}");
  expect(api.talkText(codex)).toBe("### 사용자\n코덱스 질문\n\n### 도구\nshell {\"cmd\":\"pwd\"}\n\n### Codex\n코덱스 답");
  expect(api.entriesTalk(entries, "Antigravity")).toBe("### 사용자\n구글 질문\n\n### 도구\nRead a.txt\n\n### Antigravity\n구글 답");
  // 끝에서부터 나눠 1 이 가장 최근, 마지막이 가장 앞입니다.
  const parts = api.handoffParts("가".repeat(90000));
  expect(parts.length).toBe(3);
  expect(parts[0]).toStartWith("(이전 대화의 질문 · 답 전체 90000자 중 50000~90000자. 더 앞은 2.md 입니다.)");
  expect(parts[2]).toStartWith("(이전 대화의 질문 · 답 전체 90000자 중 0~10000자. 가장 앞부분입니다.)");

  // 기록 파일을 읽어 앱 폴더 아래에 쓰고, 7일 지난 넘기기 폴더는 지웁니다.
  const now = Date.UTC(2026, 11, 18, 9, 30, 0);
  const file = "C:/Users/me/.claude/projects/C--work-app/aaaaaaaa-1111.jsonl";
  const root = "C:/Users/me/.config/herdr-app/data/chat/handoff";
  const files = new Map<string, File>([
    [file, { text: claude.map(m => JSON.stringify(m)).join("\n") + "\n깨진 줄\n", modified: 1 }],
    [`${root}/old-claude-x/1.md`, { text: "옛것", modified: now - 8 * 86400000 }],
    [`${root}/new-claude-y/1.md`, { text: "새것", modified: now - 86400000 }],
  ]);
  const removed: string[] = [];
  const m = machine(files, {
    appHome: () => "C:/Users/me/.config/herdr-app",
    window: () => ({ platform: "macos" }),
    removeFile: async (path: string) => { removed.push(path); for (const k of [...files.keys()]) if (k.startsWith(`${path}/`)) files.delete(k); return true; },
  });
  const { dir, count } = await m.api.writeHandoff("claude", "aaaaaaaa-1111", file, now);
  expect(dir).toBe(`${root}/20261218-093000-claude-aaaaaaaa`);
  expect(count).toBe(1);
  expect(files.get(`${dir}/1.md`)?.text).toContain("### Claude\n첫 답");
  expect(removed).toEqual([`${root}/old-claude-x`]);
  // 받는 에이전트의 첫 질문에는 폴더 · 파일 수 · 원래 기록 파일이 들고, Python 명령은 없습니다.
  const task = m.api.handoffTask("claude", file, dir, count);
  // 경로는 코드로 감싸, 화면의 마크다운이 윈도우 경로의 역슬래시를 지우지 않습니다.
  expect(task).toContain("폴더: `" + dir + "`");
  expect(task).toContain("모두 1개");
  expect(task).not.toContain("python");
});

// HERDR 한국어 판: 이미 열린 대화 탭으로 전달하면, 새 탭을 열지 않고 그 창의 입력 칸에 넣을 글을 공유 값에 둔 뒤 그 창으로 옮깁니다.
test("passing a chat on leaves a draft for the open tab instead of opening a new one", async () => {
  const file = `${DIR}/aaaaaaaa-1111.jsonl`;
  const files = new Map<string, File>([[file, { text: JSON.stringify({ parentUuid: null, type: "user", message: { role: "user", content: "첫 질문" } }) + "\n", modified: 1 }]]);
  const store: Record<string, any> = { "chat.deliveries": { p7: { text: "남의 것", at: Date.now() }, p8: { text: "아무도 받지 않은 것", at: 1 } }, "chat.relays": { p1: { kind: "claude", title: "Claude: 보내는 대화" }, p2: { kind: "codex", title: "Codex: 받는 대화" }, p3: { kind: "gemini", title: "옛 것" } } };
  const ran: any[] = [];
  const m = machine(files, {
    appHome: () => "/app", window: () => ({ platform: "macos" }), shared: (k: string) => store[k], setShared: (k: string, v: any) => { store[k] = v; },
    run: (name: string, args: any) => { ran.push([name, args]); }, panes: () => [{ pane: "p1", mod: "chat" }, { pane: "p2", mod: "chat" }, { pane: "p3", mod: "chat" }, { pane: "p4", mod: null }],
  });
  expect(m.api.openChats("p1")).toEqual([{ pane: "p2", kind: "codex", title: "받는 대화" }]);
  await m.api.deliver("claude", "C:/work/app", "aaaaaaaa-1111", "보내는 대화", "p2");
  expect(ran).toEqual([["pane.focus", { pane: "p2" }]]);
  expect(Object.keys(store["chat.deliveries"])).toEqual(["p7", "p2"]);
  const { text } = store["chat.deliveries"].p2;
  expect(text).toStartWith("다른 Claude 대화의 내용을 전달합니다: 보내는 대화\n");
  expect(text).toContain("폴더: `/app/data/chat/handoff/");
  expect(text).toContain(`원래 기록 파일: \`${file}\``);
  expect(text).toEndWith("\n\n");
  expect([...files.keys()].some(k => k.startsWith("/app/data/chat/handoff/") && k.endsWith("/1.md"))).toBe(true);
});

// HERDR 한국어 판: 탭이 닫힌 대화를 고르면 그 대화를 새 탭으로 열고, 글은 그 탭만 아는 이름(props.delivery)으로 건넵니다.
test("passing a chat on to a closed chat opens it with the draft", async () => {
  const file = `${DIR}/aaaaaaaa-1111.jsonl`;
  const files = new Map<string, File>([[file, { text: JSON.stringify({ parentUuid: null, type: "user", message: { role: "user", content: "첫 질문" } }) + "\n", modified: 1 }]]);
  const item = (id: string, title: string, at: number) => ({ id, title, at, unread: false });
  const index = { folder: "C:/work/app", sections: [
    { kind: "claude", groups: [{ name: "업무", archived: false, items: [item("aaaaaaaa-1111", "보내는 대화", 9000), item("bbbbbbbb-2222", "REA", 2000)] }, { name: null, archived: true, items: [item("dddddddd-4444", "보관한 대화", 8000)] }] },
    { kind: "codex", groups: [{ name: null, archived: false, items: [item("cccccccc-3333", "열린 대화", 7000), item("eeeeeeee-5555", "코덱스", 5000)] }] },
  ] };
  const setup = (relays: any = {}, sessions: [string, File][] = [], terminals: string[] = []) => {
    const store: Record<string, any> = { "chat.index": index, "chat.relays": { p2: { kind: "codex", session: "cccccccc-3333", name: "codex-1", title: "Codex: 열린 대화" }, ...relays } };
    const ran: any[] = [], asked: any[] = [], forgot: string[] = [];
    const m = machine(new Map([...files, ...sessions]), {
      appHome: () => "/app", window: () => ({ platform: "macos" }), shared: (k: string) => store[k], setShared: (k: string, v: any) => { store[k] = v; },
      run: (name: string, args: any) => { ran.push([name, args]); }, panes: () => [{ pane: "p2", mod: "chat" }, ...(relays.p5 ? [{ pane: "p5", mod: "chat" }] : [])],
      aliveProcesses: (pids: number[]) => pids, hc: async () => ({ stdout: JSON.stringify({ terminals: terminals.map(name => ({ name, status: "working" })) }) }),
      openOverlay: (spec: any) => { asked.push(spec); }, remember: (pane: string) => { forgot.push(pane); },
    });
    return { api: m.api, store, ran, asked, forgot };
  };
  const pass = async (m: ReturnType<typeof setup>) => m.api.deliver("claude", "C:/work/app", "aaaaaaaa-1111", "보내는 대화", rea);
  const first = setup();
  // 보내는 대화 · 열린 대화 · 보관한 대화는 빼고 최근 것부터입니다.
  const list = first.api.closedChats("claude:aaaaaaaa-1111");
  expect(list.map((c: any) => [c.kind, c.title, c.at])).toEqual([["codex", "코덱스", 5], ["claude", "REA", 2]]);
  const rea = list[1];
  await pass(first);
  const [[slot, got]] = Object.entries<any>(first.store["chat.deliveries"]);
  const props = { agent: "claude", folder: "C:/work/app", resume: "bbbbbbbb-2222", title: "REA", delivery: slot };
  expect(first.ran).toEqual([["tab.new", { mod: "chat", name: "REA", props }]]);
  expect(got.text).toStartWith("다른 Claude 대화의 내용을 전달합니다: 보내는 대화\n");
  // 탭만 닫히고 중계가 살아 있으면 그 중계에 다시 붙습니다.
  const relay = { kind: "claude", session: "bbbbbbbb-2222", name: "claude-9", title: "Claude: REA" };
  const orphan = setup({ p4: relay }, [], ["claude-9"]);
  await pass(orphan);
  expect(orphan.ran[0][1].props).toEqual({ ...props, delivery: Object.keys(orphan.store["chat.deliveries"])[0], attach: relay });
  expect(orphan.forgot).toEqual(["p4"]);
  // 터미널에서 열려 있으면 먼저 묻고, 열기로 하면 같은 글을 받습니다.
  const elsewhere = setup({}, [["C:/Users/me/.claude/sessions/7.json", { text: JSON.stringify({ sessionId: "bbbbbbbb-2222", entrypoint: "cli", pid: 7 }), modified: 1 }]]);
  await pass(elsewhere);
  expect(elsewhere.ran).toEqual([]);
  expect(elsewhere.asked[0].props.command).toEqual({ name: "tab.new", args: { mod: "chat", name: "REA", props: { ...props, delivery: Object.keys(elsewhere.store["chat.deliveries"])[0] } } });
  // 고르는 사이에 탭이 열렸으면 그 탭에 전달합니다.
  const opened = setup({ p5: relay });
  await pass(opened);
  expect(opened.ran).toEqual([["pane.focus", { pane: "p5" }]]);
  expect(Object.keys(opened.store["chat.deliveries"])).toEqual(["p5"]);
});

// 기록이 몇 GB 인 대화도 넘길 수 있어야 합니다. 한꺼번에 읽으면 스크립트 메모리를 넘고(12-28), 앞에서부터 읽으면 가장 오래된 글이 넘어갑니다.
test("a huge history is read back from its end in parts, and only the latest talk is handed off", async () => {
  const say = (who: string, text: string) => JSON.stringify({ parentUuid: null, type: who, message: { role: who, content: [{ type: "text", text }] } });
  const output = JSON.stringify({ parentUuid: null, type: "user", message: { role: "user", content: [{ type: "tool_result", content: "가".repeat(100000) }] } });
  const lines: string[] = [];
  // 질문 · 답 3만 자마다 300KB 도구 출력이 끼어, 전체 100쌍이 38MB 입니다.
  for (let i = 0; i < 100; i++) lines.push(say("user", `질문 ${i} ${"나".repeat(15000)}`), output, say("assistant", `답 ${i} ${"다".repeat(15000)}`));
  const file = `${DIR}/99999999-huge.jsonl`;
  const files = new Map<string, File>([[file, { text: lines.join("\n") + "\n", modified: 1 }]]);
  const { api, calls } = machine(files);
  const { talk, all } = await api.recentTalk(file);
  const reads = calls.filter(c => c.startsWith("readLines"));
  expect(reads.every(c => Number(c.split("+")[1]) <= 8 << 20)).toBe(true);
  expect(all).toBe(false);
  expect(talk.length).toBeGreaterThan(2000000);
  expect(talk.length).toBeLessThan(2900000);
  // 가장 최근 글로 끝나고, 순서가 맞고, 빠지거나 겹친 글이 없습니다.
  const seen = [...talk.matchAll(/^(질문|답) (\d+) /gm)].map(m => Number(m[2]) * 2 + (m[1] === "답" ? 1 : 0));
  expect(seen.at(-1)).toBe(199);
  expect(seen).toEqual(seen.map((_, i) => seen[0] + i));
  expect(seen[0]).toBeGreaterThan(10);
  const parts = api.handoffParts(talk, all);
  expect(parts.length).toBe(50);
  expect(parts[0]).toStartWith(`(이전 대화의 최근 질문 · 답 ${talk.length}자 중 `);
  expect(parts[49]).toContain("더 앞은 원래 기록 파일에 있습니다.");
  // 짧은 기록은 처음까지 다 읽습니다.
  files.set(file, { text: `${say("user", "하나")}\n${say("assistant", "둘")}\n`, modified: 1 });
  expect(await api.recentTalk(file)).toEqual({ talk: "### 사용자\n하나\n\n### Claude\n둘", all: true });
  await expect(api.recentTalk(`${DIR}/none.jsonl`)).rejects.toThrow("Could not find the history file");
});

test("a terminal copy of a chat is named so the list doesn't show two chats with one name", () => {
  const { api } = machine(new Map());
  expect(api.terminalArgv("claude", "abc", "herdr")).toEqual(["claude", "--resume", "abc", "--fork-session", "--name", "herdr (터미널)"]);
  // 이름이 질문 글이면 명령 줄에서 뜻이 있는 글자를 뺍니다(윈도우의 claude.cmd).
  expect(api.terminalArgv("claude", "abc", "-- a & b\n\"%PATH%\" | c")).toEqual(["claude", "--resume", "abc", "--fork-session", "--name", "a b PATH c (터미널)"]);
  expect(api.terminalArgv("claude", "abc", " & ")).toEqual(["claude", "--resume", "abc", "--fork-session"]);
  expect(api.terminalArgv("claude", "abc")).toEqual(["claude", "--resume", "abc", "--fork-session"]);
  expect(api.terminalArgv("codex", "abc", "herdr")).toEqual(["codex", "fork", "abc"]);
  expect(api.terminalArgv("antigravity", "abc", "herdr")).toBe(null);
});

test("VS Code's Claude groups are read with readSqlite from the state DB of each OS", async () => {
  const asked: [string, string, unknown[]][] = [];
  const state = JSON.stringify({ "sessionGroups:C:/work/app": [{ id: "g", name: "묶음", sessionIds: ["s1"] }], hiddenSessionIds: ["s2"] });
  const readSqlite = async (path: string, sql: string, params: unknown[] = []) => { asked.push([path, sql, params]); return [[state]]; };
  const win = machine(new Map(), { readSqlite, window: () => ({ platform: "windows" }), coreConfigDir: () => "C:\\Users\\me\\AppData\\Roaming\\herdr-core" });
  expect(await win.api.vscodeClaude("C:/work/app")).toEqual({ groups: [{ id: "g", name: "묶음", sessionIds: ["s1"] }], hidden: ["s2"], unread: [] });
  const mac = machine(new Map(), { readSqlite, window: () => ({ platform: "macos" }) });
  await mac.api.vscodeClaude("/work/app");
  expect(asked.map(a => a[0])).toEqual([
    "C:\\Users\\me\\AppData\\Roaming\\Code\\User\\globalStorage\\state.vscdb",
    "C:/Users/me/Library/Application Support/Code/User/globalStorage/state.vscdb",
  ]);
  expect(asked[0].slice(1)).toEqual(["select value from ItemTable where key = ?", ["Anthropic.claude-code"]]);
  // DB 를 못 읽으면(파일 없음 · WSL) 빈 값입니다.
  const none = machine(new Map(), { readSqlite: async () => null, window: () => ({ platform: "linux" }), coreConfigDir: () => null });
  expect(await none.api.vscodeClaude("/w")).toEqual({ groups: [], hidden: [], unread: [] });
});
