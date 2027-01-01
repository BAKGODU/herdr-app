// HERDR 한국어 판: 대화 탭이 hc 로 맡긴 일(하위 터미널)의 상태 변화를 알림 줄로 남기는지 봅니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../defaults/mods/chat/main.js", import.meta.url), "utf8");
const start = source.indexOf("  watchChildren() {");
const end = source.indexOf("\n  }\n", start) + 4;
const method = source.slice(start, end).trim().replace(/^watchChildren\(\) \{/, "function () {");

function chat(list: () => any[]) {
  const added: any[] = [];
  const clock = { now: 1_000_000 };
  const watch = new Function("terminals", "BLOCKED_HOLD", "Date", `return ${method};`)(list, 8000, { now: () => clock.now });
  const self = { chat: { terminal: "t20" }, children: undefined, add: (e: any) => added.push(e) };
  return { run: (ms = 1000) => { clock.now += ms; return watch.call(self); }, added, texts: () => added.splice(0).map(e => e.text), self };
}

// terminals() 의 status 는 낱말입니다. 앱이 hc 의 { state } 를 낱말로 바꿔 줍니다(src/window.rs 의 terminals_listed).
test("children that block, finish or end leave a notice; the first look stays quiet", () => {
  let list: any[] = [
    { address: "t30", name: "worker", parent: "t20", state: "live", status: "working" },
    { address: "t31", name: "reviewer", parent: "t20", state: "live", status: "working" },
    { address: "t32", name: "other", parent: "t9", state: "live", status: "working" },
  ];
  const c = chat(() => list);
  expect(c.run()).toBe(false);
  expect(c.added).toEqual([]);
  list = [
    { ...list[0], status: "blocked" },
    { ...list[1], status: "idle" },
    { ...list[2], status: "blocked" },
    { address: "t33", name: "late", parent: "t20", state: "live", status: "working" },
  ];
  expect(c.run()).toBe(true);
  expect(c.texts()).toEqual(["reviewer finished its work"]);
  // 막힘은 8초 이어질 때 한 번만 알립니다.
  expect(c.run(7000)).toBe(false);
  expect(c.run()).toBe(true);
  expect(c.added[0].child).toEqual({ address: "t30", name: "worker" });
  expect(c.texts()).toEqual(["worker is waiting for approval or input"]);
  expect(c.run(60_000)).toBe(false);
  list = [list[1], list[2]];
  c.run();
  expect(c.texts()).toEqual(["worker has ended", "late has ended"]);
  expect(c.run()).toBe(false);
});

test("a child that only started, or was blocked for a moment, leaves no notice; each finished piece of work leaves one", () => {
  const child: any = { address: "t40", name: "flash", parent: "t20", state: "live", status: null };
  let list: any[] = [];
  const c = chat(() => list);
  c.run();
  list = [child];
  for (const status of [null, "blocked", "blocked", "idle", "working", "blocked", "working"]) { child.status = status; c.run(); }
  expect(c.texts()).toEqual([]);
  for (const status of ["idle", "done", "idle", "working", "done"]) { child.status = status; c.run(); }
  expect(c.texts()).toEqual(["flash finished its work", "flash finished its work"]);
  // 마친 뒤 끝나면 다시 알리지 않습니다.
  Object.assign(child, { state: "exited", status: null, exit_code: 0 });
  c.run();
  expect(c.texts()).toEqual([]);
});

test("a program that is no agent finishes when it exits, and one already blocked at the first look stays quiet", () => {
  const list: any[] = [
    { address: "t50", name: "build", parent: "t20", state: "live", status: null },
    { address: "t51", name: "asks", parent: "t20", state: "live", status: "blocked" },
  ];
  const c = chat(() => list);
  c.run();
  c.run(60_000);
  expect(c.texts()).toEqual([]);
  Object.assign(list[0], { state: "exited", exit_code: 0 });
  c.run();
  expect(c.texts()).toEqual(["build finished its work"]);
});

// 폰은 컴퓨터가 잠겼거나 다른 탭을 보는 동안에도 봅니다. 대화 탭을 그리지 않아도 1초 반복(publishLive)이 목록을 내보내야 합니다.
test("running subagents reach the phone without the chat tab being drawn", () => {
  const take = (name: string) => { const at = source.indexOf(`  ${name}() {`); return source.slice(at, source.indexOf("\n  }\n", at) + 4).trim(); };
  const store = new Map<string, any>([["chat.subagents", { t9: [{ key: "e1", name: "다른 대화", model: null }] }]]);
  const methods = new Function("shared", "setShared", "SUBAGENTS", "shownModel", "menuModels", "translate", `return { ${take("publishLive")}, ${take("publishSubagents")}, ${take("shownQueue")}, tellLaunches() {} };`)(
    (k: string) => store.get(k) ?? null, (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); }, "chat.subagents", (x: unknown) => x, () => [], (x: unknown) => x);
  const self = { ...methods, pane: "p1", started: true, title: "app", busy: true, tasks: [], queue: [],
    chat: { kind: "antigravity", terminal: "t8k", model: "neon", models: [], modes: [], saved: () => ({ name: "antigravity-1" }) },
    entries: [{ kind: "tool", verb: "Agent", key: 4, target: "그림 점검", model: "Gemini Neon", status: "running" }] };
  self.publishLive();
  expect(store.get("chat.subagents")).toEqual({ t9: [{ key: "e1", name: "다른 대화", model: null }], t8k: [{ key: "e4", name: "그림 점검", model: "Gemini Neon", since: expect.any(Number) }] });
  expect(store.get("chat.live").p1.busy).toBe(true);
  self.entries[0].status = "done";
  self.publishLive();
  expect(Object.keys(store.get("chat.subagents"))).toEqual(["t9"]);
});

// 턴 기록은 턴이 끝나야 남습니다. 도는 동안과, 턴 기록이 남지 않는 때에도 대화 목록이 맡긴 일을 알아보도록 띄운 것을 공유 값에 둡니다.
// 대화 탭(main.js)의 실제 함수와 턴 기록(turnlog.js)을 함께 돌려 봅니다.
const strip = (s: string) => s.replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");
const [strengths, turnlog] = await Promise.all(["strengths", "turnlog"].map(async n => strip(await readFile(new URL(`../defaults/mods/chat/${n}.js`, import.meta.url), "utf8"))));
function launcher(store: Map<string, any>, log: string[], unreadable: (items: any[], model: string | null, told: Set<string>) => Promise<string | null> = async () => null) {
  const take = (head: string) => { const at = source.indexOf(`\n  ${head} {`) + 1; expect(at).toBeGreaterThan(0); return source.slice(at, source.indexOf("\n  }\n", at) + 4).trim(); };
  const wrote: string[] = [];
  const names = ["shared", "setShared", "appendTextFile", "appHome", "home", "checking", "TURNLOG_OFF", "TURNLOG_ERROR", "unloggedNote", "unreadableNote", "refreshRanking"];
  const methods = new Function(...names, `${strengths}\n${turnlog}\nconst asksTurn = e => e.kind === "user" && !e.into;\nreturn { ${["add(entry)", "turnParts()", "tellLaunches()", "logTurn(stats)", "answeredElsewhere(tool, allow)"].map(take).join(", ")} };`)(
    (k: string) => store.get(k) ?? null, (k: string, v: unknown) => { wrote.push(k); store.set(k, JSON.parse(JSON.stringify(v))); },
    async (_p: string, text: string) => { log.push(text); }, () => "/app", () => "/home/me", () => false, "off", "error", (received: number, logged: number) => `${received}건 중 ${logged}줄`, unreadable, async () => {});
  const chat = (more: any = {}) => ({ ...methods, folder: "/w/app", keys: 0, entries: [], busy: true, started: true, startedAt: 0, turn: null, chat: { kind: "claude" }, modelId: () => "claude-opus-5-6", turnWait: () => 0, waited() {}, retitle() {}, ...more });
  return { chat, wrote, names: () => (store.get("chat.launching") ?? []).map((l: any) => l.name).sort() };
}
const hcRun = (name: string, status = "running", more: any = {}) => ({ kind: "tool", verb: "Run", status, command: `hc run --bg --name ${name} claude-review "검토"`, ...more });
const opened = () => ({ id: "t", users: [{ kind: "user" }], items: [] as any[] });

test("what a turn launched is shared while it runs, follows approvals and failures, and leaves once the turn record has it", async () => {
  const store = new Map<string, any>([["chat.launching", [{ id: "old", name: "아주 옛것", via: "hc", at: Date.now() - 100 * 86400000 }, { id: "other", name: "다른 창", via: "hc", at: Date.now() - 86400000 }]]]), log: string[] = [];
  const { chat, wrote, names } = launcher(store, log), c: any = chat({ turn: opened() });
  c.tellLaunches();
  expect(wrote.length).toBe(0);
  const rev = c.add(hcRun("rev")), bad = c.add(hcRun("bad")), wait = c.add(hcRun("wait", "running", { ask: { at: 1 } }));
  c.tellLaunches();
  c.tellLaunches();
  // 허용을 기다리는 것은 아직 띄운 것이 아닙니다. 판정에 쓰는 동안(30일)이 지난 것은 버리고, 바뀌지 않으면 다시 쓰지 않습니다.
  expect([names(), wrote.length]).toEqual([["bad", "rev", "다른 창"], 1]);
  expect(store.get("chat.launching").find((l: any) => l.name === "rev")).toMatchObject({ kind: "claude", via: "hc", cwd: "/w/app", at: rev.began });
  // 폰에서 늦게 허용하면 그때 띄운 것입니다.
  wait.began -= 20 * 60000;
  c.answeredElsewhere(wait, true);
  expect(Date.now() - wait.began).toBeLessThan(1000);
  Object.assign(bad, { status: "error" });
  Object.assign(rev, { status: "done" });
  c.tellLaunches();
  expect(names()).toEqual(["rev", "wait", "다른 창"]);
  expect(store.get("chat.launching").find((l: any) => l.name === "rev").done).toBeGreaterThan(0);
  // 턴 기록에 저장한 뒤에만 뺍니다.
  c.logTurn({ end: "ok" });
  expect(names().length).toBe(3);
  await new Promise(r => setTimeout(r, 1));
  expect(names()).toEqual(["다른 창"]);
  expect(JSON.parse(log[0]).launches.map((l: any) => [l.name, typeof l.id])).toEqual([["rev", "string"], ["wait", "string"]]);
});

test("launches of a turn that leaves no record stay shared, and a turn that ends after a restart keeps their exact time", async () => {
  const store = new Map<string, any>(), log: string[] = [];
  const { chat, names } = launcher(store, log), first: any = chat({ turn: opened() });
  first.add(hcRun("rev", "done"));
  first.tellLaunches();
  const kept = store.get("chat.launching")[0];
  // 앱을 다시 켜거나 탭을 옮기면 그 턴을 모릅니다. 되살린 지난 항목에는 시각이 없고, 그 뒤에 띄운 것에만 있습니다.
  const again: any = chat({ entries: [{ kind: "user" }], startedAt: Date.now() });
  expect(again.add(hcRun("rev", "done")).began).toBeUndefined();
  again.startedAt -= 10000;
  again.add(hcRun("later", "done"));
  again.tellLaunches();
  expect(names()).toEqual(["later", "rev"]);
  again.logTurn({ end: "ok" });
  await new Promise(r => setTimeout(r, 1));
  expect(JSON.parse(log[0]).launches[0]).toEqual(kept);
  expect(JSON.parse(log[0]).launches[1]).toMatchObject({ name: "later", at: expect.any(Number) });
  expect(names()).toEqual([]);
  // 턴 기록을 껐으면 공유 값에 남고, 다음 턴이 시작돼도 지우지 않습니다.
  store.set("off", true);
  const quiet: any = chat({ turn: opened() });
  quiet.add(hcRun("quiet", "done"));
  quiet.logTurn({ end: "ok" });
  quiet.turn = opened();
  quiet.add(hcRun("next"));
  quiet.tellLaunches();
  await new Promise(r => setTimeout(r, 1));
  expect([log.length, names()]).toEqual([1, ["next", "quiet"]]);
});

// 못 읽는 결과 줄은 세 회사 모두 같은 길로 알립니다. 적지 않은 결과를 알리는 글이 있으면 한 번에 보냅니다.
test("a turn that wrote unreadable result lines queues one note, together with the reminder about unlogged results", async () => {
  const asked: any[] = [], { chat } = launcher(new Map(), [], async (items, model, told) => { asked.push([items.length, model, told]); return "못 읽는 줄 1개"; });
  const settle = () => new Promise(r => setTimeout(r, 1));
  const claude: any = chat({ turn: opened() });
  claude.add(hcRun("rev", "done"));
  claude.logTurn({ end: "ok" });
  await settle();
  expect(claude.unloggedText).toBe("못 읽는 줄 1개");
  const codex: any = chat({ chat: { kind: "codex" }, turn: opened() });
  codex.add({ kind: "tool", verb: "Agent", status: "done" });
  codex.logTurn({ end: "ok" });
  await settle();
  expect(codex.unloggedText).toBe("1건 중 0줄\n\n못 읽는 줄 1개");
  // 알린 줄은 대화마다 기억하고, 사용자가 멈춘 턴에는 알리지 않습니다.
  codex.turn = opened();
  codex.logTurn({ end: "ok" });
  expect([asked.length, asked[1][2] === asked[2][2], asked[0][2] === asked[1][2]]).toEqual([3, true, false]);
  codex.turn = opened();
  codex.logTurn({ end: "stopped" });
  expect(asked.length).toBe(3);
});

// 폰이 하위 에이전트를 여는 동안에만 한 일을 파일로 내보내고, 그만 보면 지웁니다. 끝나 목록에서 빠진 것도 마지막 상태까지 내보냅니다.
test("a subagent opened on the phone is written out while it is watched, and cleaned up after", async () => {
  const take = (name: string) => { const at = source.indexOf(`  ${name} {`); expect(at).toBeGreaterThan(0); return source.slice(at, source.indexOf("\n  }\n", at) + 4).trim(); };
  const files = new Map<string, any>(), store = { t7: [{ key: "e4", name: "그림 점검", model: "Gemini Neon", since: 5 }, { key: "kab12", name: "문서 검토", model: "haiku", since: null }] };
  const methods = new Function("shared", "SUBAGENTS", "appHome", "writeTextFile", "removeFile", `return { ${take("async writeSubLogs()")}, ${take("async subLog(key, want)")} };`)(
    () => store, "chat.subagents", () => "/app", async (p: string, text: string) => { files.set(p, JSON.parse(text)); }, async (p: string) => { files.delete(p); });
  const long = "가".repeat(5000);
  const entry: any = { kind: "tool", verb: "Agent", key: 4, target: "그림 점검", status: "running", output: "" };
  const self = { ...methods, pane: "p1", entries: [entry], tasks: [{ id: "ab12", kind: "local_agent" }] as any[],
    chat: { terminal: "t7", subagentLog: async (e: any) => { if (e.task) e.since = 7; return [{ kind: "tool", text: `Read ${e.task ?? e.target}` }, { kind: "text", text: long }]; } } };
  const file = "/app/data/phone/sub-p1.json";
  await self.writeSubLogs();
  expect(files.size).toBe(0);
  const watch = (...keys: string[]) => { self.subAt = 0; self.subWanted = new Map(keys.map(k => [k, { ...self.subWanted?.get(k), until: Date.now() + 45000 }])); };
  watch("e4", "kab12", "e99");
  await self.writeSubLogs();
  const out = files.get(file);
  expect(out.e4).toMatchObject({ name: "그림 점검", model: "Gemini Neon", status: "working", since: 5, report: null, steps: [{ kind: "tool", text: "Read 그림 점검" }, { kind: "text" }] });
  expect(out.e4.steps[1].text.length).toBe(2001);
  // 작업 목록에만 있는 것은 작업 id 로 기록을 찾고, 기록에서 읽은 시작 시각을 목록에도 남깁니다.
  expect(out.kab12).toMatchObject({ name: "문서 검토", status: "working", since: 7, steps: [{ text: "Read ab12" }, {}] });
  expect(self.tasks[0].since).toBe(7);
  // 이 대화에 없는 것은 빈 값입니다.
  expect(out.e99).toBeNull();
  // 3초가 지나기 전에는 다시 쓰지 않습니다.
  files.clear();
  await self.writeSubLogs();
  expect(files.size).toBe(0);
  // 끝난 것은 공유 목록에서 빠져도 이름을 지키고, 보고를 같이 보냅니다.
  Object.assign(entry, { status: "done", output: "모두 통과했습니다." });
  self.tasks.length = 0;
  store.t7 = [];
  watch("e4", "kab12");
  await self.writeSubLogs();
  expect(files.get(file).e4).toMatchObject({ name: "그림 점검", status: "done", report: "모두 통과했습니다." });
  expect(files.get(file).kab12).toMatchObject({ name: "문서 검토", status: "done", since: 7 });
  // 45초 동안 다시 부탁하지 않으면 지웁니다.
  self.subAt = 0;
  for (const w of self.subWanted.values()) w.until = 0;
  await self.writeSubLogs();
  expect([files.size, self.subWanted.size]).toEqual([0, 0]);
});

test("Claude's record of a background subagent is found by its task id, with the time it began", async () => {
  const claude = await readFile(new URL("../defaults/mods/chat/claude.js", import.meta.url), "utf8");
  const at = claude.indexOf("  async subagentLog(t) {"), body = claude.slice(at, claude.indexOf("\n  }\n", at) + 4).trim();
  const dir = "/home/.claude/projects/-w/s1/subagents", line = (text: string, timestamp: string) => JSON.stringify({ type: "assistant", timestamp, message: { content: [{ type: "text", text }] } });
  const files = new Map([[`${dir}/agent-ab12.jsonl`, [line("시작", "2026-12-29T01:00:00Z"), line("끝", "2026-12-29T01:05:00Z")]], [`${dir}/agent-cd34.jsonl`, [line("다른 일", "2026-12-29T02:00:00Z")]]]);
  const listed: string[] = [];
  const names = [...new Set([...body.matchAll(/\b(exec|home|listDir|readTextFile|readLines|describe|firstLine|toolLine|short|summary)\(/g)].map(m => m[1]))];
  const values: Record<string, unknown> = {
    exec: async () => ({ stdout: "/w\n" }), home: () => "/home", listDir: async (d: string) => { listed.push(d); return [{ name: "agent-cd34.meta.json" }]; },
    readTextFile: async () => `{"toolUseId":"toolu_1"}`, readLines: async (f: string, o: any) => { const l = files.get(f); if (!l) throw new Error("no file"); return o.from === "end" ? l.slice(-o.count) : l.slice(0, o.count); },
  };
  const self = { ...new Function(...names, `return { ${body} };`)(...names.map(n => values[n])), session: "s1", folder: "/w" };
  const task: any = { task: "ab12" }, tool: any = { useId: "toolu_1" };
  expect((await self.subagentLog(task)).map((x: any) => x.text)).toEqual(["시작", "끝"]);
  expect([task.since, listed.length]).toEqual([Date.parse("2026-12-29T01:00:00Z"), 0]);
  expect((await self.subagentLog(tool)).map((x: any) => x.text)).toEqual(["다른 일"]);
  await self.subagentLog(tool);
  // 한 번 찾은 기록은 다시 찾지 않습니다(폰이 보는 동안 3초마다 읽음).
  expect([tool.since, listed.length]).toEqual([Date.parse("2026-12-29T02:00:00Z"), 1]);
  expect(await self.subagentLog({})).toBeNull();
});

// Codex · Antigravity 는 오래 도는 명령을 따로 알리지 않습니다. 3초 넘게 도는 것을 작업 줄에 두고, 끝나면 뺍니다.
test("a command that keeps running gets a task line in Codex and Antigravity chats", () => {
  const take = (name: string) => { const at = source.indexOf(`  ${name} {`); expect(at).toBeGreaterThan(0); return source.slice(at, source.indexOf("\n  }\n", at) + 4).trim(); };
  const methods = new Function(`return { ${take("taskStarted(task)")}, ${take("taskEnded(id)")}, ${take("watchCommands()")} };`)();
  const began = Date.now() - 5000;
  const long: any = { kind: "tool", verb: "Run", key: 1, target: "그림 여백 검사", status: "running", since: began };
  const self = { ...methods, busy: true, chat: { kind: "antigravity" }, tasks: [{ id: "b1", kind: "local_agent", background: true }] as any[], entries: [long,
    { kind: "tool", verb: "Run", key: 2, target: "방금 시작", status: "running" },
    { kind: "tool", verb: "Run", key: 3, target: "허용을 기다림", status: "running", since: began, ask: { picked: null } },
    { kind: "tool", verb: "Read", key: 4, target: "a.md", status: "running", since: began }] };
  expect(self.watchCommands()).toBe(true);
  expect(self.tasks.slice(1)).toEqual([{ id: "run-1", kind: "local_bash", description: "그림 여백 검사", started: began }]);
  expect(self.watchCommands()).toBe(false);
  long.status = "done";
  expect(self.watchCommands()).toBe(true);
  expect(self.tasks.map(x => x.id)).toEqual(["b1"]);
  // Claude 는 스스로 알리므로 두 번 넣지 않습니다.
  Object.assign(long, { status: "running" });
  self.chat.kind = "claude";
  expect(self.watchCommands()).toBe(false);
});

test("Codex commands that only read or search are named by what they read; anything else stays the command", async () => {
  const codex = await readFile(new URL("../defaults/mods/chat/codex.js", import.meta.url), "utf8");
  const at = codex.indexOf("export function commandLabel(item) {"), body = codex.slice(at, codex.indexOf("\n}\n", at) + 3).replace("export ", "");
  const label = new Function("firstLine", "unwrap", `${body}; return commandLabel;`)((x: string) => x.split("\n")[0], (x: string) => x);
  const read = (name: string) => ({ type: "read", command: "cat x", name, path: `src/${name}` });
  expect(label({ command: "nl main.js", commandActions: [read("main.js"), read("codex.js"), read("main.js")] })).toEqual(["Read", "main.js, codex.js"]);
  expect(label({ command: "rg x", commandActions: [{ type: "search", query: "limited|reset", path: "chat" }] })).toEqual(["Search", '"limited|reset" chat']);
  expect(label({ command: "rg x", commandActions: [{ type: "search", query: "a", path: null }, read("b.rs")] })).toEqual(["Read", 'b.rs · "a"']);
  expect(label({ command: "rg --files docs", commandActions: [{ type: "listFiles", path: "docs" }] })).toEqual(["Find files", "docs"]);
  for (const commandActions of [[read("a.md"), { type: "unknown" }], [{ type: "listFiles", path: null }], [], undefined]) expect(label({ command: "cat a.md && rm a.md", commandActions })).toEqual(["Run", "cat a.md && rm a.md"]);
});

// 닫힌 터미널에 남은 하위 에이전트 기록 때문에 일하는 것이 없어도 맥이 잠들지 않았습니다(12-29).
test("only subagents of a terminal that is still open keep the computer awake", async () => {
  const main = await readFile(new URL("../defaults/mods/sheet-side/main.js", import.meta.url), "utf8");
  const at = main.indexOf("  keepAwake(cx) {"), body = main.slice(at, main.indexOf("\n  }\n", at) + 4).trim();
  const awake = (list: any[], subagents: any) => {
    const methods = new Function("shared", "agents", "window", "startProcess", "stopProcess", "KEEP_AWAKE", "keepAwake", `return { ${body} };`)(
      (k: string) => (k === "chat.subagents" ? subagents : null), () => list, () => ({ platform: "macos" }), () => 7, () => {}, "keep", () => true);
    const self = { ...methods, caffeine: null };
    self.keepAwake({ notify: () => {} });
    return self.caffeine != null;
  };
  const sub = [{ key: "e1", name: "점검" }];
  expect(awake([{ address: "t8", status: "idle" }], { t6: sub })).toBe(false);
  expect(awake([{ address: "t8", status: "idle" }], { t6: sub, t8: sub })).toBe(true);
  expect(awake([{ address: "t8", status: "idle" }], { t8: [] })).toBe(false);
  expect(awake([{ address: "t8", status: "working" }], null)).toBe(true);
});
