// HERDR 한국어 판: 대화 탭의 "끝까지 이어 하기"(Codex 목표)를 봅니다. 어댑터(codex.js)의 실제 함수와 main.js 의 실제 반복 · 함수를 돌립니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

const read = (n: string) => readFile(new URL(`../defaults/mods/chat/${n}.js`, import.meta.url), "utf8");
const [main, codex, page, phone] = [await read("main"), await read("codex"), await readFile(new URL("../src/phone/page.html", import.meta.url), "utf8"), await readFile(new URL("../src/phone.rs", import.meta.url), "utf8")];
const take = (source: string, head: string) => { const at = source.indexOf(`\n  ${head} {\n`) + 1; if (!at) throw new Error(`missing ${head}`); return source.slice(at, source.indexOf("\n  }\n", at) + 4).trim(); };
const fromAgent = new Function(`${codex.match(/^export const fromAgent = .*$/m)![0].slice(7)}; return fromAgent;`)();
const goal = codex.slice(codex.indexOf("const GOAL_TEXT"), codex.indexOf("\n", codex.indexOf("const ourGoal")));

function adapter(more: any = {}) {
  const calls: any[] = [], notices: string[] = [], ends: any[] = [];
  const heads = ["async quietGoal(thread)", "async setGoal(change, threadId = this.thread)", "setFinish(on, said = null)", "async aimGoal(aim, text, halts = this.halts)", "interrupt()", "completeTurn(turn)", "handle(m, cx)", "host(h)", "async send(text, cx, images = [], files = [], into = false, aim = null)", "get midTurn()"];
  const methods = new Function("translate", "relative", "limitResetFromText", "looksLimited", "codexLimits", "fromAgent", `${goal}; return { ${heads.map(h => take(codex, h)).join(", ")} };`)((x: string) => x, () => "", () => null, () => false, () => null, fromAgent);
  const c: any = Object.defineProperties({}, Object.getOwnPropertyDescriptors(methods));
  Object.assign(c, { finish: false, goal: null, chained: false, aimed: null, aiming: 0, halts: 0, spawned: false, thread: "th", pid: 1, turn: null, ready: null, rules: {}, turnChoices: () => ({}), saved: () => ({}), items: new Map(), agents: new Map(), waiting: new Map(), limitTurns: new Set(),
    ui: { relayed() {}, settle() {}, working() {}, notice: (t: string) => notices.push(t), done: (s: any) => ends.push(s) },
    call: async (method: string, p: any) => { calls.push([method, p]); if (c.broken && method === "thread/goal/set") throw new Error("unsupported"); return method === "turn/start" ? { turn: { id: "t1" } } : method === "thread/goal/get" ? { goal: c.kept ? { status: c.kept, objective: c.objective ?? "Finish everything the user asked for in this chat, including earlier requests that are still open and were not called off.\n\nLatest message:\n일" } : null } : { goal: { status: p.status ?? "active" } }; } }, more);
  const at = (m: string) => calls.filter(x => x[0] === m).map(x => x[1]);
  return { c, calls, notices, ends, at };
}
const flush = () => new Promise(r => setTimeout(r));

test("a goal is set only when the switch is on and a person wrote the message", async () => {
  const { c, at } = adapter();
  await c.send("셋을 만들어 주세요", null, [], [], false, "user");
  expect(at("thread/goal/set")).toEqual([]);
  c.turn = null;
  c.finish = true;
  await c.send("알림", null);
  expect(at("thread/goal/set")).toEqual([]);
  c.turn = null;
  await c.send("셋을 만들어 주세요", null, [], [{ path: "/a" }], false, "user");
  const [set] = at("thread/goal/set");
  expect([set.status, set.origin, set.threadId]).toEqual(["active", "user", "th"]);
  expect(set.objective).toContain("셋을 만들어 주세요");
  // 턴을 연 뒤에 겁니다. 먼저 걸면 Codex 가 글을 받기 전에 스스로 턴을 엽니다.
  expect(c.goal).toBe("active");
  // 일하는 중에 보탠 글도 목표가 됩니다.
  await c.send("넷째도", null, [], [], false, "user");
  expect(at("thread/goal/set")[1].objective).toContain("넷째도");
  expect(at("turn/steer").length).toBe(1);
});

test("the goal text stays within codex's limit and keeps what the message says", async () => {
  const { c, at } = adapter({ finish: true });
  await c.send("$& ".repeat(3000), null, [], [], false, "user");
  const { objective } = at("thread/goal/set")[0];
  expect(objective.length).toBeLessThan(4000);
  expect(objective).toContain("$& $& ");
});

test("after a usage limit the same goal goes on; a finished one does not come back", async () => {
  const { c, at } = adapter({ finish: true, goal: "usageLimited" });
  await c.send("이어서", null, [], [], false, "resume");
  expect(at("thread/goal/set")).toEqual([{ threadId: "th", origin: "user", status: "active" }]);
  c.turn = null;
  c.goal = "complete";
  await c.send("이어서", null, [], [], false, "resume");
  expect(at("thread/goal/set").length).toBe(1);
});

test("a goal codex refuses does not lose the message", async () => {
  const { c, at, notices, ends } = adapter({ finish: true, broken: true });
  await c.send("일", null, [], [], false, "user");
  expect(at("turn/start").length).toBe(1);
  expect(notices).toEqual(["Keep going isn't available: unsupported"]);
  expect(ends).toEqual([]);
});

test("Stop pauses the goal before it stops the turn, even between two turns", async () => {
  const { c, calls } = adapter({ finish: true, goal: "active", turn: "t1" });
  c.interrupt();
  expect(calls.map(x => [x[0], x[1].status])).toEqual([["thread/goal/set", "paused"], ["turn/interrupt", undefined]]);
  const between = adapter({ finish: true, goal: "active" });
  between.c.interrupt();
  expect(between.calls.map(x => x[0])).toEqual(["thread/goal/set"]);
});

test("opening a chat never starts work by itself", async () => {
  const a = adapter({ kept: "active", thread: null });
  await a.c.quietGoal("old");
  expect(a.at("thread/goal/set")).toEqual([{ threadId: "old", origin: "user", status: "paused" }]);
  const b = adapter({ kept: "complete" });
  await b.c.quietGoal("old");
  expect(b.at("thread/goal/set")).toEqual([]);
  // 사용자가 codex 에서 직접 건 목표(/goal)는 그대로 둡니다.
  const own = adapter({ kept: "active", objective: "내가 건 목표" });
  await own.c.quietGoal("old");
  expect(own.at("thread/goal/set")).toEqual([]);
  expect(take(codex, "async openThread(thread)")).toContain("this.quietGoal(thread).then(() => this.call(\"thread/resume\"");
});

test("a turn that will go on says so and leaves running subagents alone", () => {
  const run = (more: any, turn: any) => { const a = adapter(more), agent = { status: "running" }; a.c.agents.set("x", agent); a.c.completeTurn(turn); return [a.ends[0].more, a.c.chained, agent.status]; };
  const ok = { id: "t1", status: "completed" };
  expect(run({ finish: true, goal: "active" }, ok)).toEqual([true, true, "running"]);
  expect(run({ finish: true, goal: "complete" }, ok)).toEqual([false, false, "stopped"]);
  expect(run({ finish: false, goal: "active" }, ok)).toEqual([false, false, "stopped"]);
  expect(run({ finish: true, goal: "active" }, { ...ok, status: "interrupted" })).toEqual([false, false, "stopped"]);
});

test("turning it off clears the goal, turning it on mid-turn aims at the last message", async () => {
  const { c, at } = adapter({ turn: "t1", aimed: "일" });
  c.setFinish(true);
  await flush();
  expect(at("thread/goal/set")[0].objective).toContain("일");
  c.setFinish(false);
  await flush();
  expect([at("thread/goal/clear").length, c.goal]).toEqual([1, null]);
});

test("turning it on after the app restarted aims at the last message on screen", async () => {
  const { c, at } = adapter({ turn: "t1" });
  c.setFinish(true, "화면의 글");
  await flush();
  expect(at("thread/goal/set")[0].objective).toContain("화면의 글");
  const from = new Function("fromAgent", "setShared", "FINISH", `return { ${take(main, "setFinish(on)")} }`)(fromAgent, () => {}, "");
  const got: any[] = [];
  Object.assign(from, { save() {}, chat: { setFinish: (...a: any[]) => got.push(a) }, entries: [{ kind: "user", text: "사람 글" }, { kind: "user", text: '<hc from="t3 lead">에이전트 글</hc>' }, { kind: "text", text: "답" }] });
  from.setFinish(true);
  expect(got).toEqual([[true, "사람 글"]]);
});

test("Stop right after sending is not undone by the goal that was on its way", async () => {
  const { c, at } = adapter({ finish: true });
  const sending = c.send("일", null, [], [], false, "user");
  c.interrupt();
  await sending;
  expect(at("thread/goal/set")).toEqual([]);
  // 목표를 거는 요청이 이미 갔으면 바로 뒤에 멈춤을 보냅니다.
  const b = adapter({ finish: true, turn: "t1" });
  const aiming = b.c.aimGoal("user", "일");
  b.c.interrupt();
  await aiming;
  await flush();
  expect([b.at("thread/goal/set").map(x => x.status), b.c.goal]).toEqual([["active", "paused"], "paused"]);
  // 그때 꺼도 걸린 목표를 지웁니다.
  const d = adapter({ finish: true, turn: "t1" });
  const set = d.c.aimGoal("user", "일");
  d.c.setFinish(false);
  await set;
  await flush();
  expect([d.at("thread/goal/clear").length, d.c.goal]).toEqual([1, null]);
});

test("a message from the phone becomes the goal, one from another agent does not", async () => {
  const { c, at } = adapter({ finish: true });
  c.ui.received = () => {};
  c.host({ type: "input", text: '<hc from="t3 lead" reach="x">보고</hc>' });
  c.host({ type: "input", text: "<hc>t4 is blocked</hc>" });
  await flush();
  expect(at("thread/goal/set")).toEqual([]);
  c.host({ type: "input", text: "폰에서 보낸 일" });
  await flush();
  expect(at("thread/goal/set")[0].objective).toContain("폰에서 보낸 일");
  expect(main).toContain("given?.note || fromAgent(given?.text) ? null : \"user\"");
});

test("Stop on the phone ends the wait for the next turn here too", () => {
  const { c } = adapter({ finish: true, goal: "active", chained: true });
  const self: any = new Function(`return { ${take(main, "halted()")} }`)();
  Object.assign(self, { moreAt: 1, chainedQueue: true });
  c.ui.halted = () => self.halted();
  c.host({ type: "interrupt" });
  expect([c.chained, c.halts, self.moreAt, self.chainedQueue]).toEqual([false, 1, null, false]);
});

test("a turn with subagents that has no end of its own ends when the next one starts", () => {
  const { c, ends } = adapter({ finish: true, goal: "active", turn: "t1", spawned: true, turnStarted: Date.now() });
  c.handle({ method: "turn/started", params: { threadId: "th", turn: { id: "t2" } } });
  expect([ends.length, ends[0].more, c.turn, c.closed, c.spawned]).toEqual([1, true, "t2", "t1", false]);
});

test("a goal that waits for the person is told once", () => {
  const { c, notices } = adapter({ finish: true, goal: "active" });
  const tell = (status: string) => c.handle({ method: "thread/goal/updated", params: { threadId: "th", goal: { status } } });
  tell("blocked");
  tell("blocked");
  expect([c.goal, notices.length]).toEqual(["blocked", 1]);
});

// main.js 의 1초 반복에서 이어지는 턴에 대기열 글을 넣는 부분과 끝남을 늦게 알리는 부분입니다.
const part = (from: string, to: string) => main.slice(main.indexOf(from), main.indexOf(to, main.indexOf(from)));
const chained = part("        if (this.chainedQueue &&", "        // HERDR 한국어 판: 훅이 없는"), late = part("        if (this.moreAt &&", "        // 한도가 풀릴 시각이");
const tick = new Function("Date", `return function (cx) { for (let i = 0; i < 1; i++) {\n${chained}\n${late}\n} }`);

test("a queued message goes into the turn that went on by itself, one per turn", () => {
  const sent: any[] = [], now = { now: () => 10_000 };
  const working = new Function("Date", `return { ${take(main, "working()")} }`)(now).working;
  const self: any = { busy: false, turn: {}, queue: [{ id: 1 }, { id: 2 }], chat: { chained: true, midTurn: true }, waiting: () => false, persistDraft() {}, nextQueued() { return this.queue.shift(); }, submit: (_cx: any, item: any, steer: boolean) => sent.push([item.id, steer]) };
  const go = () => tick(now).call(self, { notify() {} });
  working.call(self);
  go();
  go();
  expect(sent).toEqual([[1, true]]);
  working.call(self);
  go();
  expect(sent).toEqual([[1, true], [2, true]]);
  // 사람이 보낸 글로 연 턴에는 넣지 않습니다(그 턴이 끝난 뒤 보냄).
  self.queue = [{ id: 3 }];
  self.chat.chained = false;
  working.call(self);
  go();
  expect(sent.length).toBe(2);
});

test("the end is announced late when no turn follows", () => {
  const told: string[] = [], clock = { at: 10_000, now() { return this.at; } };
  const self: any = { moreAt: 9_000, busy: false, attention: (x: string) => told.push(x) };
  tick(clock).call(self, null);
  expect(told).toEqual([]);
  clock.at = 15_000;
  tick(clock).call(self, null);
  tick(clock).call(self, null);
  expect(told).toEqual(["done"]);
});

test("the phone can switch it too", () => {
  expect(page).toContain('finish: live.finish ? "off" : "on"');
  expect(phone).toContain('"finish": pick("finish")');
  expect(take(main, "applyRemoteOne(r, cx)")).toContain('if (r.finish === "on" || r.finish === "off") this.setFinish(r.finish === "on");');
});
