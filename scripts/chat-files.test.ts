// HERDR 한국어 판: 대화 탭이 Claude · Gemini 기록을 sh 없이 앱의 파일 기능(listDir · readLines · appendTextFile)으로만 읽고 쓰는지 봅니다.
// 대상은 defaults/mods/chat/sessions.js 의 대화 목록(claudeSessions) · 이름 바꾸기(renameClaude) · 기록 파일 찾기(historyFile)입니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

const strip = (s: string) => s.replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");
const common = strip(await readFile(new URL("../defaults/mods/chat/common.js", import.meta.url), "utf8"));
const sessions = strip(await readFile(new URL("../defaults/mods/chat/sessions.js", import.meta.url), "utf8"));

type File = { text: string; modified: number };
type Lines = { from?: string; count?: number; prefix?: string; contains?: string[]; cut?: number };

// 앱의 파일 기능을 흉내 낸 기계입니다. 프로그램은 pwd 만 있고, 나머지(sh 등)는 없는 것으로 답합니다.
function machine(files: Map<string, File>) {
  const calls: string[] = [];
  const herdr: Record<string, unknown> = {
    exec: async (cmd: string, _args: string[], o: { cwd?: string } = {}) => {
      calls.push(cmd);
      if (cmd === "pwd") return { code: 0, stdout: `${o.cwd}\n`, stderr: "" };
      throw new Error(`cannot start ${cmd}: program not found`);
    },
    home: () => "C:/Users/me",
    listDir: async (dir: string) => {
      const kids = new Map<string, { name: string; dir: boolean; size: number; modified: number }>();
      for (const [path, f] of files) {
        if (!path.startsWith(`${dir}/`)) continue;
        const [name, ...rest] = path.slice(dir.length + 1).split("/");
        kids.set(name, { name, dir: rest.length > 0, size: f.text.length, modified: f.modified });
      }
      return kids.size ? [...kids.values()] : null;
    },
    readLines: async (path: string, o: Lines = {}) => {
      const f = files.get(path);
      if (!f) return null;
      let lines = f.text.replace(/\n$/, "").split("\n");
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
  };
  const names = ["exec", "hc", "home", "appHome", "run", "window", "knownAgents", "shared", "setShared", "panes", "startProcess", "writeProcess", "readProcess", "stopProcess", "processErrors", "appendTextFile", "listDir", "readLines", "readTextFile", "writeTextFile", "withAccount"];
  const values = names.map(n => herdr[n] ?? (() => { throw new Error(`${n} is not in this test`); }));
  const api = new Function(...names, `${common}\n${sessions}; return { claudeSessions, renameClaude, historyFile };`)(...values);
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
    { kind: "claude", id: "aaaaaaaa-1111", at: 3, title: "AI 제목 a" },
    { kind: "claude", id: "bbbbbbbb-2222", at: 2, title: "정한 이름 b" },
    { kind: "claude", id: "cccccccc-3333", at: 1, title: "첫 질문 c" },
  ]);
  expect(calls).toEqual(["pwd"]);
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

test("history files of Claude and Gemini sessions are found with the app's file functions, without sh", async () => {
  const files = sessionFiles();
  const gemini = "C:/Users/me/.gemini/tmp";
  files.set(`${gemini}/p1/chats/session-2026-12-18-zzzz9999.json`, { text: '{"sessionId":"zzzz9999-0000"}\n', modified: 1 });
  files.set(`${gemini}/p2/chats/session-2026-12-18-other.json`, { text: '{"sessionId":"abcd1234-5678-9abc"}\n', modified: 1 });
  files.set(`${gemini}/p2/chats/session-2026-12-18-abcd1234.json`, { text: '{"sessionId":"abcd1234-5678-9abc","messages":[]}\n', modified: 1 });
  const { api, calls } = machine(files);
  expect(await api.historyFile("claude", "C:/work/app", "bbbbbbbb-2222")).toBe(`${DIR}/bbbbbbbb-2222.jsonl`);
  expect(await api.historyFile("claude", "C:/work/app", "dddddddd-4444")).toBe(null);
  // 파일 이름에 짧은 id 가 든 것을 먼저 봅니다.
  expect(await api.historyFile("gemini", "C:/work/app", "abcd1234-5678-9abc")).toBe(`${gemini}/p2/chats/session-2026-12-18-abcd1234.json`);
  expect(await api.historyFile("gemini", "C:/work/app", "eeee5555-0000")).toBe(null);
  expect(calls.every(c => c === "pwd")).toBe(true);
});
