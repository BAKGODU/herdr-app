// HERDR 한국어 판: Antigravity 대화가 띄운 하위 에이전트(invoke_subagent)를 보이는지 봅니다(defaults/mods/chat/antigravity.js).
// agy 는 띄우자마자 끝난 도구로 알리므로, 상태 DB(conversation_summaries.db)와 하위 대화의 기록(transcript.jsonl)으로 도는지 · 보고를 읽습니다.
import { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, setSystemTime, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const source = async (name: string) => (await readFile(new URL(`../defaults/mods/chat/${name}.js`, import.meta.url), "utf8")).replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");
const [common, antigravity] = await Promise.all(["common", "antigravity"].map(source));
const PARENT = "5dea767a-75e1-4278-937d-3b1c74632a3b", A = "f4aeb733-e023-4f52-be12-eab8c5b95d3d", B = "59cf9d2b-285d-4ea7-8a51-706a131cea41", PICTURE = "0749733a-e023-4f52-be12-eab8c5b95d3d";
// 앞부분이 같은 두 일입니다. 어느 것이 어느 대화인지는 뒷부분으로만 갈립니다.
const TASK = "당신은 그림 점검자입니다. 읽기 전용이며 다른 에이전트를 부르지 마세요.\n\n기준 문서를 먼저 읽고 아래 그림을 봅니다:\n";
const prompts = { A: `${TASK}- 1.jpg\n- 2.jpg`, B: `${TASK}- 5.jpg\n- 6.jpg` };

let dir = "", db: Database, now = 0;
const file = (id: string) => join(dir, `.gemini/antigravity-cli/brain/${id}/.system_generated/logs/transcript.jsonl`);
const write = (id: string, ...lines: any[]) => { mkdirSync(dirname(file(id)), { recursive: true }); writeFileSync(file(id), lines.map(l => `${JSON.stringify(l)}\n`).join("")); };
const task = (text: string) => ({ type: "SYSTEM_MESSAGE", content: `The following is a <SYSTEM_MESSAGE>.\n[Message] timestamp=1 sender=${PARENT} priority=HIGH content=${text}\n</SYSTEM_MESSAGE>` });
const says = (o: any) => ({ type: "PLANNER_RESPONSE", status: "DONE", ...o });
const child = (id: string, busy = 1, killed = 0, parent = PARENT) => db.run("insert or replace into conversation_summaries values (?, ?, ?, ?)", [id, parent, busy, killed]);
const status = (id: string, busy: number, killed = 0) => db.run("update conversation_summaries set not_fully_idle = ?, killed = ? where conversation_id = ?", [busy, killed, id]);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "agy-agents-"));
  mkdirSync(join(dir, ".gemini/antigravity-cli"), { recursive: true });
  db = new Database(join(dir, ".gemini/antigravity-cli/conversation_summaries.db"));
  db.run("create table conversation_summaries (conversation_id text, parent_conversation_id text, not_fully_idle numeric, killed numeric)");
  now = Date.parse("2026-12-28T14:00:00Z");
  setSystemTime(new Date(now));
});
afterEach(() => { setSystemTime(); db.close(); rmSync(dir, { recursive: true, force: true }); });

function open(reads = { sqlite: 0 }) {
  const values: Record<string, unknown> = {
    home: () => dir,
    inheritedNote: (tool: string, model: string) => `give ${tool} a model, not ${model}`,
    redirectNote: (kind: string, id: string) => (id === "gemini-4-carbon" ? `${kind} ${id}: use the next model` : null),
    readSqlite: async (path: string, sql: string, params: any[]) => { reads.sqlite++; return db.query(sql).values(...params); },
    readLines: async (path: string, o: any = {}) => {
      let lines: string[];
      try { lines = readFileSync(path, "utf8").split("\n").filter(Boolean); } catch { return null; }
      if (o.contains) lines = lines.filter(l => o.contains.some((c: string) => l.includes(c)));
      return o.from === "end" ? lines.slice(-(o.count ?? lines.length)) : lines.slice(0, o.count ?? lines.length);
    },
  };
  const names = ["startProcess", "writeProcess", "readProcess", "processErrors", "stopProcess", "knownAgents", "setShared", "shared", "launch", "connect", "end", "moving", "relayError", "helloLine", "hcGuide", "openPath", "exec", "translate"];
  const { Antigravity } = new Function("ANTIGRAVITY_MODELS", ...names, ...Object.keys(values), `${common};${antigravity}; return { Antigravity };`)("m", ...names.map(() => () => null), ...Object.values(values));
  const entries: any[] = [], tasks: any[] = [], done: any[] = [], told: string[] = [];
  const ui = {
    entries, add: (e: any) => { entries.push(e); return e; }, settle() {}, relayed() {}, notice: (text: string) => entries.push({ kind: "notice", text }), done: (s: any) => done.push(s),
    ask: (t: any) => { t.ask = {}; }, taskStarted: (t: any) => tasks.push(t), taskEnded: (id: string) => { const i = tasks.findIndex(t => t.id === id); if (i >= 0) tasks.splice(i, 1); },
  };
  const c = new Antigravity("/work", ui);
  Object.assign(c, { session: PARENT, pid: 1, turning: true, prompts: 1, model: "gemini-4-neon", models: [{ value: "gemini-4-neon", label: "Gemini Neon" }, { value: "gemini-4-carbon", label: "Gemini Carbon" }], prompt: async (p: any) => { told.push(p[0].text); } });
  const call = (id: string, name: string, rawInput: any, status = "completed", type = "tool_call") => c.update({ sessionUpdate: type, toolCallId: id, name, title: `Run ${name}`, kind: "other", status, rawInput });
  const spawn = (id: string, input: any) => { call(id, "invoke_subagent", input, "in_progress"); call(id, "invoke_subagent", input, "completed", "tool_call_update"); return c.items.get(id); };
  // main.js 의 1초 반복처럼 돌립니다.
  const pass = async (seconds: number) => { let changed = false; for (let i = 0; i < seconds; i++) { setSystemTime(new Date(now += 1000)); changed = await c.watchAgents() || changed; } return changed; };
  return { c, entries, tasks, done, told, call, spawn, pass, reads };
}
const agents = (list: any[]) => list.filter(e => e.verb === "Agent").map(e => [e.target, e.model, e.status]);

test("sub-agents stay running until agy says they are done, each with its own report", async () => {
  const a = open();
  const first = a.spawn("call_1", { Role: "Reviewer A", TypeName: "research", Model: "Gemini Carbon (High)", Prompt: prompts.A });
  const second = a.spawn("call_2", { Role: "Reviewer B", TypeName: "research", Model: "inherit", Prompt: prompts.B });
  expect(agents(a.entries)).toEqual([["Reviewer A", "Gemini Carbon (High)", "running"], ["Reviewer B", "Gemini Neon", "running"]]);
  expect([first.inherited, second.inherited]).toEqual([false, true]);
  // 대화가 DB 에 늦게 나타나도 도는 중으로 둡니다. 나타나는 순서는 띄운 순서와 다를 수 있습니다.
  expect(await a.pass(6)).toBe(false);
  child(PICTURE); write(PICTURE, task("draw a cat in the rain, wide picture, no text at all please"));
  child(B); write(B, task(prompts.B), says({ tool_calls: [{ name: "read_file", args: { Path: '"/work/5.jpg"' } }] }));
  child(A); write(A, task(prompts.A));
  expect(await a.pass(10)).toBe(false);
  expect([first.child, second.child]).toEqual([A, B]);
  expect(await a.c.subagentLog(second)).toEqual([{ kind: "tool", text: "Read /work/5.jpg" }]);
  // 작업 목록에만 있는 것은 작업 id(하위 대화의 id)로 읽고, 기록 첫 줄의 시각을 시작한 때로 적습니다.
  const listed: any = { task: B };
  write(B, { ...task(prompts.B), created_at: "2026-12-28T13:59:00Z" }, says({ tool_calls: [{ name: "read_file", args: { Path: '"/work/5.jpg"' } }] }));
  expect(await a.c.subagentLog(listed)).toEqual([{ kind: "tool", text: "Read /work/5.jpg" }]);
  expect(listed.since).toBe(Date.parse("2026-12-28T13:59:00Z"));
  write(B, task(prompts.B), says({ tool_calls: [{ name: "send_message", args: { Message: '"5번은 통과입니다.\\n6번은 막습니다."', Recipient: `"${PARENT}"` } }] }), says({ content: "보고했습니다." }));
  status(B, 0);
  expect(await a.pass(6)).toBe(true);
  expect(agents(a.entries).map(x => x[2])).toEqual(["running", "done"]);
  expect(second.output).toBe("5번은 통과입니다.\n6번은 막습니다.");
  // 남은 하나는 강제로 끝났습니다. 보고가 없으면 마지막 답을 둡니다.
  write(A, task(prompts.A), says({ content: "1번을 보는 중입니다." }));
  status(A, 0, 1);
  await a.pass(6);
  expect([first.status, first.output]).toEqual(["stopped", "1번을 보는 중입니다."]);
  // 모두 끝나면 DB 를 더 읽지 않습니다.
  const reads = a.reads.sqlite;
  await a.pass(20);
  expect(a.reads.sqlite).toBe(reads);
});

test("a short pause between steps is not the end", async () => {
  const a = open(), t = a.spawn("call_1", { Role: "Counter", Prompt: "count the files" });
  child(A, 0); write(A, task("count the files"));
  await a.pass(2);
  status(A, 1);
  await a.pass(4);
  expect(t.status).toBe("running");
  status(A, 0);
  await a.pass(2);
  status(A, 1);
  await a.pass(10);
  expect(t.status).toBe("running");
});

test("tools a sub-agent uses stay out of the chat, except when they need approval", () => {
  const a = open();
  a.spawn("call_1", { Role: "Counter", Prompt: "count the files" });
  a.call(`${A}:call_9`, "read_file", { Path: "/work/1.jpg" }, "in_progress");
  a.call(`${A}:call_9`, "read_file", { Path: "/work/1.jpg" }, "completed", "tool_call_update");
  a.call("call_2", "read_file", { Path: "/work/a.md" });
  expect(a.entries.filter(e => e.kind === "tool").map(e => e.target)).toEqual(["Counter", "Run read_file"]);
  a.c.handle({ id: 7, method: "session/request_permission", params: { toolCall: { toolCallId: `${A}:call_10`, title: "rm -r out", kind: "execute" }, options: [{ optionId: "y", kind: "allow_once" }] } });
  expect([a.entries.at(-1).target, Boolean(a.entries.at(-1).ask)]).toEqual(["rm -r out", true]);
  a.call(`${A}:call_10`, "run_command", {}, "completed", "tool_call_update");
  expect(a.entries.at(-1).status).toBe("done");
});

test("the end of the turn ends its sub-agents, and their reports still arrive", async () => {
  for (const [result, want] of [[{ stopReason: "end_turn" }, "done"], [{ stopReason: "cancelled" }, "stopped"]] as const) {
    const a = open(), t = a.spawn("call_1", { Role: "Counter", Prompt: "count the files" });
    child(A); write(A, task("count the files"), says({ content: "3 files" }));
    a.c.answered(result, null);
    expect(t.status).toBe(want);
    expect(await a.pass(3)).toBe(true);
    expect([t.status, t.output]).toEqual([want, "3 files"]);
    db.run("delete from conversation_summaries");
  }
});

test("a failed launch is an error, not a running sub-agent", async () => {
  const a = open();
  a.call("call_1", "invoke_subagent", { Role: "Counter", Prompt: "x" }, "in_progress");
  a.call("call_1", "invoke_subagent", { Role: "Counter", Prompt: "x" }, "failed", "tool_call_update");
  await a.pass(6);
  expect(agents(a.entries)).toEqual([["Counter", "Gemini Neon", "error"]]);
  expect(a.reads.sqlite).toBe(0);
});

test("without agy's database a sub-agent runs until the turn ends, and the chat stops looking", async () => {
  const a = open(), t = a.spawn("call_1", { Role: "Counter", Prompt: "count the files" });
  db.run("drop table conversation_summaries");
  await a.pass(50);
  expect([t.status, a.reads.sqlite]).toEqual(["running", 1]);
  a.c.answered({ stopReason: "end_turn" }, null);
  expect(t.status).toBe("done");
});

test("after a restart in the middle of a turn, running sub-agents are listed by name again", async () => {
  const a = open();
  a.c.missed = true;
  write(PARENT, says({ tool_calls: [{ name: "invoke_subagent", args: { Role: '"Reviewer A"', Model: '"Gemini Carbon (High)"', Prompt: JSON.stringify(prompts.A) } }, { name: "invoke_subagent", args: { Role: '"Reviewer B"', Model: '"inherit"', Prompt: JSON.stringify(prompts.B) } }] }));
  child(B); write(B, task(prompts.B));
  child(A, 0); write(A, task(prompts.A));
  child(PICTURE); write(PICTURE, task("draw a cat in the rain, wide picture, no text at all please"));
  expect(await a.pass(2)).toBe(true);
  expect(a.tasks).toEqual([{ id: B, kind: "local_agent", description: "Reviewer B", model: "Gemini Neon", background: false }]);
  expect(await a.pass(6)).toBe(false);
  status(B, 0);
  await a.pass(4);
  expect(a.tasks).toEqual([]);
});

test("sub-agents of a reopened chat are shown as finished with their reports", async () => {
  const a = open();
  a.c.call = async () => { a.call("call_1", "invoke_subagent", { Role: "Counter", Prompt: "count the files" }); return {}; };
  child(A, 0); write(A, task("count the files"), says({ content: "3 files" }));
  await a.c.loadSession(PARENT);
  a.c.turning = false;
  expect(agents(a.entries)).toEqual([["Counter", "Gemini Neon", "done"]]);
  await a.pass(3);
  expect(a.entries[0].output).toBe("3 files");
});

test("a sub-agent without a model, or on a tier whose next model is another company's, is pointed out once per turn", () => {
  const a = open(), input = { Role: "Reviewer", Prompt: "look", TypeName: "research" };
  a.spawn("call_1", { ...input, Model: "inherit" });
  a.spawn("call_2", input);
  a.spawn("call_3", { ...input, Model: "Gemini Carbon (High)" });
  a.spawn("call_4", { ...input, Model: "Gemini Carbon (Low)" });
  a.spawn("call_5", { ...input, Model: "Gemini Neon (High)" });
  expect(a.told).toEqual(["give invoke_subagent a model, not gemini-4-neon", "antigravity gemini-4-carbon: use the next model"]);
  a.c.begin();
  a.spawn("call_6", input);
  expect(a.told.length).toBe(3);
  // 지난 대화를 다시 그릴 때(도는 턴 없음)는 알리지 않습니다.
  a.c.begin();
  a.c.turning = false;
  a.spawn("call_7", input);
  expect(a.told.length).toBe(3);
});

test("drawing a picture is shown as an agent but is not a delegation", () => {
  const a = open(), t = a.spawn("call_1", { Role: "Image Generator", Prompt: "draw a cat", TypeName: "image-generator" });
  expect([t.verb, t.target, t.uncounted, a.told.length]).toEqual(["Agent", "Image Generator", true, 0]);
  expect(a.spawn("call_2", { Role: "Reviewer", Prompt: "look", TypeName: "research" }).uncounted).toBe(false);
});

test("a Herdr note sent into a turn comes back as a note, not as the user's words", async () => {
  const a = open(), says = (text: string) => a.c.update({ sessionUpdate: "user_message_chunk", content: { type: "text", text } });
  a.c.call = async () => { says("look at the pictures"); a.call("call_1", "read_file", { Path: "/work/a.md" }); says("Herdr: The sub-agent you just started has no model of its own."); return {}; };
  await a.c.loadSession(PARENT);
  expect(a.entries.map(e => e.kind)).toEqual(["user", "tool", "notice"]);
});

// agy 1.6.1 이 실제로 보내는 모양입니다. 명령은 rawInput.CommandLine 에, 무엇을 하는지는 rawInput.toolSummary 에 실려 옵니다.
test("a command is shown by its summary, with the real command inside and in the turn record", () => {
  const { c, entries } = open();
  const rawInput = { CommandLine: "python3 -I - <<'PY'\nprint(1)\nPY", WaitMsBeforeAsync: 5000, toolSummary: "그림 여백 검사" };
  const send = (type: string, more: any) => c.update({ sessionUpdate: type, toolCallId: "call_9", name: "run_command", kind: "execute", title: "python3 -I - <<'PY' print(1) PY", ...more });
  send("tool_call", { status: "in_progress", rawInput });
  expect(entries[0]).toMatchObject({ verb: "Run", target: "그림 여백 검사", command: rawInput.CommandLine, status: "running" });
  expect(entries[0].detail).toContain("print(1)");
  expect(entries[0].detail).not.toContain("toolSummary");
  // 요약 없이 온 갱신이 요약을 명령으로 되돌리지 않습니다.
  send("tool_call_update", { status: "completed" });
  expect(entries[0]).toMatchObject({ target: "그림 여백 검사", status: "done" });
  c.update({ sessionUpdate: "tool_call", toolCallId: "call_10", name: "run_command", kind: "execute", title: "ls -1", status: "completed", rawInput: { CommandLine: "ls -1" } });
  c.update({ sessionUpdate: "tool_call", toolCallId: "call_11", name: "read_file", kind: "read", title: "File docs/a.md", status: "completed", rawInput: { Path: "/work/docs/a.md" } });
  expect(entries.slice(1).map((e: any) => [e.verb, e.target])).toEqual([["Run", "ls -1"], ["Read", "docs/a.md"]]);
});
