// HERDR 한국어 판: 에이전트가 보낸 글(hc 의 상태 알림 · 하위 터미널의 보고 · 다른 대화의 글)이 대기열에 쌓이지 않고 하던 일에 바로 들어가는지 봅니다.
// 대화 탭(main.js)과 어댑터(claude.js · codex.js · antigravity.js)의 실제 함수를 돌립니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";
import * as notes from "../defaults/mods/chat/notes.js";

const { BLOCKED_HOLD, NOTE_HIDE, NOTE_RETRY, addNote, dueNotes, noteOf } = notes;
const read = (n: string) => readFile(new URL(`../defaults/mods/chat/${n}.js`, import.meta.url), "utf8");
const main = await read("main");
const take = (source: string, head: string) => { const at = source.indexOf(`\n  ${head} {\n`) + 1; expect(at).toBeGreaterThan(0); return source.slice(at, source.indexOf("\n  }\n", at) + 4).trim(); };

const blocked = (t: string, why = "auth") => `<hc>${t} 영상 검토 is blocked (${why}). See: hc read ${t}</hc>`;
const failed = (t: string) => `<hc>${t} 영상 검토 hit an error: Individual quota reached. Resets in 55h. See: hc read ${t}</hc>`;
const report = (t: string, text = "두 곳을 고쳤습니다") => `<hc from="${t} 영상 검토" reach="hc send ${t}">${text}</hc>`;

test("hc's own notes, reports of terminals this chat started and other chats' messages are told from what a person wrote", () => {
  const mine = (a: string) => a === "t30";
  expect(noteOf(blocked("t30"))).toEqual({ address: "t30", kind: "blocked" });
  expect(noteOf(`${failed("t30")}\n`)).toEqual({ address: "t30", kind: "status" });
  expect(noteOf('<hc>t30 검토 exited (exit 2). Last lines:\nError: it is blocked\n</hc>')).toEqual({ address: "t30", kind: "status" });
  expect(noteOf(report("t30"), mine)).toEqual({ address: "t30", kind: "report" });
  expect(noteOf(report("t102"), mine)).toEqual({ address: "t102", kind: "message" });
  // 사람이 쓴 글, 알림에 사람의 글이 붙은 것은 알림이 아닙니다.
  for (const text of ["멈춰 주세요", `${blocked("t30")}\n\n그리고 그림도 고쳐 주세요`, `앞글 ${blocked("t30")}`, `${blocked("t30")} 가운데 ${blocked("t31")}`, "<hc></hc>", "", null]) expect(noteOf(text, mine)).toBeNull();
});

test("the queue keeps the last state note per terminal and every report", () => {
  const item = (id: number, text: string) => ({ id, text, note: noteOf(text, () => true) });
  let q: any[] = [{ id: 1, text: "사람 글" }];
  for (const [id, text] of [[2, blocked("t30")], [3, report("t30")], [4, blocked("t31")], [5, failed("t30")], [6, report("t30", "또")]] as const) q = addNote(q, item(id, text));
  expect(q.map(x => x.id)).toEqual([1, 3, 4, 5, 6]);
});

test("a block that has passed is dropped, an unknown terminal is not", () => {
  const q = ["t1", "t2", "t3", "t4"].map((t, id) => ({ id, text: blocked(t), note: { address: t, kind: "blocked" } }));
  const states: any = { t1: "blocked", t2: "working", t3: "gone", t4: null };
  expect(dueNotes(q, 0, (a: string) => states[a]).due.map((x: any) => x.note.address)).toEqual(["t1", "t4"]);
  // 오류 · 끝남 · 보고는 지금 상태와 관계없이 전합니다.
  expect(dueNotes([{ note: { address: "t2", kind: "status" } }, { note: { address: "t3", kind: "report" } }], 0, (a: string) => states[a]).due.length).toBe(2);
});

// 대화 탭 하나입니다. tick 은 1초 반복에서 대기열을 보내는 부분을 그대로 돌립니다.
const from = main.indexOf("        if (this.takesNotes()) {"), loop = main.slice(from, main.indexOf("        // HERDR 한국어 판: 훅이 없는", from));
expect(from).toBeGreaterThan(0);
function chat(more: any = {}) {
  let now = 1_000_000;
  const list: any[] = [], sent: any[] = [];
  const heads = ["submit(cx, given = null, steer = false, aim = typeof given === \"string\" || given?.note || fromAgent(given?.text) ? null : \"user\")", "queuedElsewhere(text)", "launched(address)", "takesNotes()", "takeNotes()", "nextQueued()", "putBack(item, asked)", "shownQueue()", "waiting()", "lateUsers()", "watchChildren()", "stop(cx)", "halted()", "pauseAfterError()", "sendAllAsOne(cx)", "moveUp(item)", "applyRemoteOne(r, cx)", "turnParts()"];
  const names = ["terminals", "Date", "tsvTables", "panes", "mine", "short", "capture", "fromAgent", ...Object.keys(notes)];
  const methods = new Function(...names, `${main.slice(main.indexOf("function asksTurn(e)"), main.indexOf("\n}\n", main.indexOf("function asksTurn(e)")) + 3)} return { ${heads.map(h => take(main, h)).join(", ")}, tick(cx) { for (let i = 0; i < 1; i++) {\n${loop}\n} } };`)(
    () => list, { now: () => now }, (x: string) => `표:${x}`, () => [], () => null, (x: string) => x, async () => null, (x: string) => /^\s*<hc[ >]/.test(String(x ?? "")), ...Object.values(notes));
  const cx = { notify() {} };
  const c: any = { ...methods, started: true, busy: true, queue: [], queueSeq: 0, entries: [{ kind: "user", text: "처음" }], persistDraft() { c.drafts++; }, drafts: 0, images: [], files: [], title: "일", follow: false, menu: "model", revealing: { key: 1 }, recallAt: 3,
    turn: { users: [{ text: "처음" }], items: [] }, keys: 0, canRewind: () => false, retitle() {}, notice() {}, beginTurn(users: any[]) { this.haltedAt = null; this.turn = { users, items: [] }; }, launch: (_: any, f: any) => { c.last = f(cx); },
    add(e: any) { e.key = ++this.keys; this.entries.push(e); return e; },
    chat: { terminal: "t20", name: "Codex", models: [], modes: [], get midTurn() { return !c.between; }, interrupt() {}, send: async (text: string, _cx: any, _i: any, _f: any, into: boolean) => { sent.push([text, into]); return c.refuse && into ? false : undefined; } }, ...more };
  const pass = async (ms: number) => { for (let t = 0; t < ms; t += 1000) { now += 1000; c.watchChildren(); c.tick(cx); await c.last; } };
  const child = (address: string, state: string, parent = "t20") => { const at = list.findIndex(t => t.address === address); if (at >= 0) list.splice(at, 1); list.push({ address, name: "영상 검토", parent, state: "live", status: state }); };
  return { c, cx, list, sent, pass, child, pane: () => c.shownQueue().map((q: any) => q.text) };
}

test("the reported case: a helper that hits its limit reaches the working agent once, without piling up", async () => {
  const { c, sent, pass, child, pane } = chat();
  child("t30", "blocked");
  c.queuedElsewhere(blocked("t30"));
  await pass(4000);
  child("t30", "error");
  c.queuedElsewhere(failed("t30"));
  expect(pane()).toEqual([]);
  await pass(20000);
  expect([sent, c.queue]).toEqual([[[failed("t30"), true]], []]);
  // 턴은 그대로이고, 보던 자리와 메뉴도 그대로입니다.
  expect(c.turn.users.map((u: any) => u.text)).toEqual(["처음", failed("t30")]);
  expect([c.busy, c.follow, c.menu, c.revealing, c.recallAt]).toEqual([true, false, "model", { key: 1 }, 3]);
});

test("a helper that only looks blocked while it starts is never mentioned; a real block is, after a short wait", async () => {
  const { c, sent, pass, child } = chat();
  child("t30", "blocked");
  child("t31", "blocked");
  c.queuedElsewhere(blocked("t30"));
  c.queuedElsewhere(blocked("t31", "permission"));
  await pass(3000);
  child("t30", "working");
  await pass(BLOCKED_HOLD - 4000);
  expect(sent).toEqual([]);
  await pass(2000);
  expect([sent, c.queue]).toEqual([[[blocked("t31", "permission"), true]], []]);
});

test("reports of its own helpers and messages of other chats go in at once, also after the helper is gone; people wait for the turn", async () => {
  const { c, list, sent, pass, child, pane } = chat();
  child("t30", "working");
  child("t102", "working", "t9");
  await pass(1000);
  list.splice(0, 1);
  c.queuedElsewhere(report("t30"));
  c.queuedElsewhere(report("t102", "이어서 봐 주세요"));
  c.queuedElsewhere("폰에서 쓴 글");
  await pass(3000);
  // 다른 대화의 글은 보고와 잇지 않아, 보낸 쪽이 따로 보입니다.
  expect(sent).toEqual([[report("t30"), true], [report("t102", "이어서 봐 주세요"), true]]);
  expect(pane()).toEqual(["폰에서 쓴 글"]);
  c.busy = false;
  await pass(1000);
  expect(sent.at(-1)).toEqual(["표:폰에서 쓴 글", false]);
});

test("messages of other chats go in one by one in the order they came, and the view stays where it was", async () => {
  const { c, sent, pass, child } = chat();
  child("t30", "error");
  for (const [t, text] of [["t102", "하나"], ["t139", "둘"], ["t102", "셋"]]) c.queuedElsewhere(report(t, text));
  c.queuedElsewhere(failed("t30"));
  await pass(1000);
  expect(sent).toEqual([[report("t102", "하나"), true]]);
  await pass(3000);
  expect(sent.map(x => x[0])).toEqual([report("t102", "하나"), report("t139", "둘"), report("t102", "셋"), failed("t30")]);
  expect([c.queue, c.busy, c.follow, c.menu, c.revealing]).toEqual([[], true, false, "model", { key: 1 }]);
});

test("a refused message keeps later ones of the same chat behind it; other chats do not wait", async () => {
  const { c, sent, pass } = chat();
  c.refuse = true;
  c.queuedElsewhere(report("t102", "하나"));
  await pass(1000);
  c.refuse = false;
  c.queuedElsewhere(report("t102", "둘"));
  c.queuedElsewhere(report("t139", "딴 대화"));
  await pass(3000);
  expect(sent.slice(1)).toEqual([[report("t139", "딴 대화"), true]]);
  await pass(NOTE_RETRY);
  expect(sent.slice(2)).toEqual([[report("t102", "하나"), true], [report("t102", "둘"), true]]);
  expect(c.queue).toEqual([]);
});

test("a message that could not go in waits for an approval and then goes in; after the turn it opens its own turn, also when the person stopped it", async () => {
  const { c, cx, sent, pass, child, pane } = chat();
  const ask = { kind: "tool", ask: {} as any };
  c.entries.push(ask);
  c.queuedElsewhere(report("t102"));
  await pass(NOTE_HIDE + 1000);
  expect([sent, pane()]).toEqual([[], [report("t102")]]);
  ask.ask.picked = "allow";
  await pass(1000);
  expect([sent.splice(0), pane()]).toEqual([[[report("t102"), true]], []]);
  // 멈춘 턴에 남은 글입니다. 알림과 달리 새 턴을 열고, 알림은 그 턴에 들어갑니다.
  child("t30", "error");
  c.queuedElsewhere(failed("t30"));
  c.queuedElsewhere(report("t102", "하나"));
  c.queuedElsewhere(report("t102", "둘"));
  c.stop(cx);
  c.busy = false;
  await pass(4000);
  expect(sent).toEqual([[report("t102", "하나"), false], [failed("t30"), true], [report("t102", "둘"), true]]);
  expect(c.queuePaused).toBe(false);
});

test("notes wait while an approval is open, a stop is under way or a move is due, and show up in the queue if that lasts", async () => {
  const { c, cx, sent, pass, child, pane } = chat();
  const ask = { kind: "tool", ask: {} as any };
  c.entries.push(ask);
  child("t30", "error");
  c.queuedElsewhere(failed("t30"));
  await pass(5000);
  expect([sent, pane()]).toEqual([[], []]);
  await pass(NOTE_HIDE);
  expect([sent, pane()]).toEqual([[], [failed("t30")]]);
  ask.ask.picked = "allow";
  for (const [key, value] of [["switching", true], ["switchTo", {}], ["reopening", true], ["compactSince", 5], ["loginNeeded", true], ["between", true], ["entries", []], ["remote", true], ["started", false]] as const) {
    const was = c[key];
    c[key] = value;
    await pass(2000);
    expect([key, sent]).toEqual([key, []]);
    c[key] = was;
  }
  c.chat.interrupting = true;
  await pass(2000);
  c.chat.interrupting = false;
  c.stop(cx);
  await pass(NOTE_RETRY - 1000);
  expect(sent).toEqual([]);
  await pass(3000);
  expect(sent).toEqual([[failed("t30"), true]]);
});

test("a turn that does not take the note leaves no trace of it and gets it again later", async () => {
  const { c, sent, pass, child } = chat();
  child("t30", "error");
  child("t31", "error");
  c.refuse = true;
  c.queuedElsewhere(failed("t30"));
  c.queuedElsewhere(report("t31"));
  await pass(1000);
  const both = `${failed("t30")}\n\n${report("t31")}`;
  expect(sent).toEqual([[both, true]]);
  expect([c.entries.length, c.turn.users.length, c.queue.map((q: any) => q.text)]).toEqual([1, 1, [failed("t30"), report("t31")]]);
  await pass(NOTE_RETRY - 2000);
  expect(sent.length).toBe(1);
  c.refuse = false;
  await pass(3000);
  expect([sent.slice(1), c.queue, c.entries.length]).toEqual([[[both, true]], [], 2]);
});

test("notes left when the turn ends open one turn together, after what a person wrote first", async () => {
  const { c, sent, pass, child } = chat();
  for (const t of ["t30", "t31", "t32"]) child(t, "error");
  c.entries.push({ kind: "tool", ask: {} });
  c.queuedElsewhere(failed("t30"));
  c.queuedElsewhere(failed("t31"));
  c.entries.pop();
  c.busy = false;
  await pass(1000);
  expect([sent, c.queue]).toEqual([[[`${failed("t30")}\n\n${failed("t31")}`, false]], []]);
  // 아직 두는 막힘 알림이 맨 앞이어도 사람의 글을 막지 않습니다.
  c.queuedElsewhere(blocked("t32"));
  c.queue.push({ id: 90, text: "사람 글", images: [], files: [] });
  c.busy = false;
  await pass(1000);
  expect(sent.at(-1)).toEqual(["표:사람 글", false]);
  // 사람의 글이 여는 턴에 알림도 곧 들어갑니다. 먼저 온 알림들이 그 글을 한 턴씩 미루지 않습니다.
  c.queuedElsewhere(failed("t30"));
  c.queue.push({ id: 91, text: "둘째 글", images: [], files: [] });
  c.queuedElsewhere(failed("t31"));
  c.busy = false;
  await pass(2000);
  expect(sent.splice(2)).toEqual([["표:둘째 글", false], [`${failed("t30")}\n\n${failed("t31")}`, true]]);
  // 오류로 멈춘 대기열은 사람이 이어 보내기를 누를 때까지 쉬는 중에 보내지 않습니다.
  c.busy = false;
  c.queuePaused = true;
  c.queuedElsewhere(failed("t30"));
  await pass(20000);
  expect(sent.length).toBe(2);
  c.busy = true;
  await pass(1000);
  expect([sent.at(-1), c.queuePaused]).toEqual([[failed("t30"), true], false]);
});

test("an error whose text says it is blocked is still an error", () => {
  expect(noteOf("<hc>t3 검토 hit an error: This request is blocked by policy. See: hc read t3</hc>")).toEqual({ address: "t3", kind: "status" });
  expect(noteOf("<hc>t3 is blocked. See: hc read t3</hc>")).toEqual({ address: "t3", kind: "blocked" });
});

test("a chat whose send only returns at the end of the turn (Antigravity) still gets every note in that turn", async () => {
  const { c, sent, pass, child } = chat();
  child("t30", "error");
  const ends: any[] = [];
  const send = c.chat.send;
  c.chat.send = async (...a: any[]) => { await send(...a); await new Promise(r => ends.push(r)); };
  c.busy = false;
  c.submit(c.cx ?? { notify() {} }, "그림을 봐 주세요");
  await Promise.resolve();
  c.queuedElsewhere(failed("t30"));
  // pass 는 마지막 보내기를 기다리므로 여기서는 반복만 돌립니다.
  c.tick({ notify() {} });
  c.queuedElsewhere(report("t30"));
  c.family = new Set(["t30"]);
  c.queuedElsewhere(report("t30", "둘째"));
  c.tick({ notify() {} });
  await Promise.resolve();
  expect(c.sending).toBe(3);
  expect(sent).toEqual([["표:그림을 봐 주세요", false], [failed("t30"), true], [`${report("t30")}\n\n${report("t30", "둘째")}`, true]]);
  for (const end of ends) end();
  await pass(0);
});

test("a refused note gives way to the newer state of the same terminal, and a rewind drops it", async () => {
  const { c, sent, pass, child } = chat();
  child("t30", "error");
  let answer: any;
  c.chat.send = (text: string, _c: any, _i: any, _f: any, into: boolean) => { sent.push([text, into]); return new Promise(r => { answer = r; }); };
  c.queuedElsewhere(failed("t30"));
  c.tick({ notify() {} });
  const over = "<hc>t30 영상 검토 exited (exit 1). Last lines:\n끝\nRead: hc read t30</hc>";
  c.queuedElsewhere(over);
  answer(false);
  await c.last;
  expect(c.queue.map((q: any) => q.text)).toEqual([over]);
  // 보내는 사이 되감았으면 앞 대화의 알림을 되살리지 않습니다.
  c.tick({ notify() {} });
  c.queue = [];
  c.rewinds = 1;
  answer(false);
  await c.last;
  expect(c.queue).toEqual([]);
});

test("a note refused because the turn failed waits for the person instead of opening a turn", async () => {
  const { c, sent, pass, child } = chat();
  child("t30", "error");
  let answer: any;
  c.chat.send = (text: string, _c: any, _i: any, _f: any, into: boolean) => { sent.push([text, into]); return new Promise(r => { answer = r; }); };
  c.queuedElsewhere(failed("t30"));
  c.tick({ notify() {} });
  c.entries.push({ kind: "notice", tone: "error", text: "한도" });
  c.busy = false;
  answer(false);
  await c.last;
  expect([c.queuePaused, c.queue.length]).toEqual([true, 1]);
  await pass(20000);
  expect(sent.length).toBe(1);
});

test("notes left by a turn the person stopped do not start a new one; they join the next message", async () => {
  const { c, cx, sent, pass, child, pane } = chat();
  child("t30", "error");
  c.queuedElsewhere(failed("t30"));
  c.stop(cx);
  c.busy = false;
  await pass(NOTE_HIDE + 1000);
  expect([sent, c.queuePaused, pane()]).toEqual([[], true, [failed("t30")]]);
  c.submit(cx, "다시 해 주세요");
  await pass(1000);
  expect([sent, c.queue, c.queuePaused]).toEqual([[["표:다시 해 주세요", false], [failed("t30"), true]], [], false]);
  // 이어 보내기를 누르면 알림만으로도 이어 갑니다.
  c.queuedElsewhere(failed("t30"));
  c.stop(cx);
  c.busy = false;
  await pass(1000);
  c.queuePaused = false;
  await pass(1000);
  expect(sent.at(-1)).toEqual([failed("t30"), false]);
});

test("the queue card works on what it shows: joining and moving leave hidden notes alone, and an edited note is the person's", () => {
  const { c, cx, sent, child } = chat();
  child("t30", "blocked");
  const write = (id: number, text: string) => c.queue.push({ id, text, images: [], files: [] });
  write(80, "가");
  c.queuedElsewhere(blocked("t30"));
  write(81, "나");
  const texts = () => c.queue.map((q: any) => q.text);
  c.moveUp(c.queue[2]);
  expect(texts()).toEqual(["나", blocked("t30"), "가"]);
  c.moveUp(c.queue[0]);
  expect(texts()).toEqual(["나", blocked("t30"), "가"]);
  c.sendAllAsOne(cx);
  expect([sent, texts()]).toEqual([[["표:나\n\n가", false]], [blocked("t30")]]);
  c.applyRemoteOne({ queue: { action: "edit", id: c.queue[0].id, text: "t30 은 그만두고 이어 가세요" } }, cx);
  c.queuedElsewhere(failed("t30"));
  expect(texts()).toEqual(["t30 은 그만두고 이어 가세요", failed("t30")]);
});

test("a note inside a turn is not its question, so the turn keeps its files and its launches", async () => {
  const { c, pass, child } = chat();
  child("t30", "error");
  const edit = { kind: "tool", verb: "Edit", status: "done", diffs: [{ path: "a.ts", text: "+1" }] };
  c.entries.push(edit);
  c.queuedElsewhere(failed("t30"));
  await pass(1000);
  expect([c.entries.at(-1).text, c.entries.at(-1).into]).toEqual([failed("t30"), true]);
  const more = { kind: "tool", verb: "Edit", status: "done", diffs: [{ path: "b.ts", text: "+1" }] };
  c.entries.push(more);
  c.turn = null;
  expect([c.turnParts().users.length, c.turnParts().items]).toEqual([2, [edit, more]]);
  const from = main.indexOf("function asksTurn(e)"), changes = main.indexOf("function turnChanges(entries)");
  const turnChanges = new Function(`${main.slice(from, main.indexOf("\n}\n", from) + 3)}${main.slice(changes, main.indexOf("\n}\n", changes) + 3)} return turnChanges;`)();
  expect(turnChanges(c.entries)).toBe("2 files changed (+2 −0)");
});

test("a restored queue keeps notes as notes, holds a block again and leaves what a person wrote alone", () => {
  const at = main.indexOf("    const queue = Array.isArray(d.queue) ? d.queue : [];"), lines = main.slice(at, main.indexOf("    if (lost > 0)", at));
  const self: any = { queueSeq: 0 };
  new Function("d", "images", "files", "Date", "noteOf", "BLOCKED_HOLD", lines).call(self, { queue: [
    { text: blocked("t30"), note: { address: "t30", kind: "blocked" } }, { text: failed("t31"), note: null }, { text: failed("t32") }, { text: "사람 글", note: null }] },
    (x: any) => x ?? [], (x: any) => x ?? [], { now: () => 5000 }, noteOf, BLOCKED_HOLD);
  expect(self.queue.map((q: any) => [q.note?.kind, q.after])).toEqual([["blocked", 5000 + BLOCKED_HOLD], [undefined, undefined], ["status", 5000], [undefined, undefined]]);
  expect(self.queuePaused).toBe(true);
});

test("adapters put a note into the running turn only", async () => {
  const [claude, codex, antigravity] = await Promise.all(["claude", "codex", "antigravity"].map(read));
  const build = (source: string, more: any, ...heads: string[]) => Object.defineProperties(more, Object.getOwnPropertyDescriptors(
    new Function("GUIDE_URI", "hcGuide", "STOPPED", "merge", `return { ${["get midTurn()", `async send(text, cx, images = [], files = [], into = false${source === codex ? ", aim = null" : ""})`, ...heads].map(h => take(source, h)).join(", ")} };`)("", () => "", stopped, (_a: any, b: any) => b)));
  const stopped = new Error("stopped"), calls: any[] = [], notices: any[] = [];
  const x: any = build(codex, { aimGoal: async () => {}, turn: "turn-1", thread: "th", pid: 1, ready: null, rules: {}, turnChoices: () => ({}), ui: { notice: (t: string) => notices.push(t), done() {} },
    call: async (method: string) => { calls.push(method); if (method === "turn/steer" && x.closed) throw new Error("not steerable"); return { turn: { id: "turn-2" } }; } });
  const note = (a: any) => a.send("n", null, [], [], true);
  expect(await note(x)).toBeUndefined();
  x.closed = true;
  expect(await note(x)).toBe(false);
  // 준비를 기다리는 사이 턴이 끝났거나 다른 턴이 시작됐으면 넣지 않습니다.
  for (const next of [null, "turn-9"]) {
    x.turn = "turn-1";
    let ready: any;
    x.ready = new Promise(r => { ready = r; });
    const sending = note(x);
    x.turn = next;
    ready();
    expect(await sending).toBe(false);
  }
  x.turn = "turn-1";
  x.ready = Promise.reject(new Error("closed"));
  expect([await note(x), notices]).toEqual([false, []]);
  x.ready = null;
  x.turn = null;
  expect(await note(x)).toBe(false);
  expect(calls).toEqual(["turn/steer", "turn/steer"]);
  // 사람이 보낸 글은 예전처럼 새 턴을 엽니다.
  await x.send("사람");
  expect(calls.slice(2)).toEqual(["turn/start"]);

  const wrote: any[] = [], a: any = build(claude, { pid: 1, turning: false, write: (m: any) => !a.broken && wrote.push(m) > 0 });
  expect(await note(a)).toBe(false);
  a.turning = true;
  expect(await note(a)).toBeUndefined();
  a.broken = true;
  expect(await note(a)).toBe(false);
  expect(wrote.map(m => m.message.content)).toEqual(["n"]);

  // agy 는 session/prompt 의 답을 턴이 끝날 때 줍니다. 그동안에도 다음 알림을 받습니다.
  const asked: any[] = [], ended: any[] = [], shown: any[] = [];
  const g: any = build(antigravity, { pid: 1, session: "s", ready: null, turning: false, prompts: 0, caps: {}, guide: () => [], begin() { this.turning = true; }, ui: { notice: (t: string) => shown.push(t) },
    finish(_r: any, e: any) { ended.push(e?.message ?? "ok"); this.turning = false; }, call: (_m: string, p: any) => new Promise((resolve, reject) => asked.push({ text: p.prompt[0].text, resolve, reject })) }, "async prompt(prompt, into = false)", "answered(r, error)");
  expect(await note(g)).toBe(false);
  const turn = g.send("사람"), one = note((await null, g)), two = note(g);
  await null;
  expect(asked.map(p => p.text)).toEqual(["사람", "n", "n"]);
  asked[1].reject(new Error("refused"));
  expect([await one, shown, ended]).toEqual([false, [], []]);
  asked[0].resolve({});
  await turn;
  expect(ended).toEqual([]);
  asked[2].resolve({});
  expect([await two, ended, g.turning]).toEqual([undefined, ["ok"], false]);
  // 마지막 답이 오류면 턴이 오류로 끝난 것입니다(한도 등).
  const again = g.send("사람"), last = note((await null, g));
  await null;
  asked[3].resolve({});
  await again;
  asked[4].reject(new Error("quota"));
  expect([await last, ended.at(-1)]).toEqual([false, "quota"]);
});
