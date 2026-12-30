// HERDR 한국어 판: 한도에 걸린 대화가 어느 계정으로 이어 가는지 봅니다(defaults/mods/chat/accounts.js · main.js).
// 막힌 계정은 건너뛰고, 모두 막혔으면 가장 먼저 풀리는 계정을 기다립니다. 자동 전환을 껐을 때 · 계정이 하나일 때 · 모델마다 다른 한도도 봅니다.
import { afterEach, expect, setSystemTime, test } from "bun:test";
import { readFile } from "node:fs/promises";

const source = async (name: string) => (await readFile(new URL(`../defaults/mods/chat/${name}.js`, import.meta.url), "utf8")).replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");
const [accounts, main, panel, antigravity] = await Promise.all(["accounts", "main", "panel", "antigravity"].map(source));
const cut = (text: string, from: string) => { const at = text.indexOf(from); if (at < 0) throw new Error(`missing ${from}`); return text.slice(at, text.indexOf("\n  }\n", at) + 4); };
const method = (name: string) => cut(main, `\n  ${name} {`);
// 1초 반복에서 계정을 옮기는 부분(moves)과 이어 할 시각을 보는 부분(loop)입니다(main.js).
const moves = main.slice(main.indexOf("if (this.comesBack())"), main.indexOf("continue;", main.indexOf("if (this.switchTo && !this.busy")) + 9) + "}";
const loop = main.slice(main.indexOf("if (this.continueAt && Date.now()"), main.indexOf("\n        }\n", main.indexOf("if (this.continueAt && Date.now()")) + 10);

// 턴이 끝났을 때 한도 기록을 지우는 부분입니다(main.js 의 done).
const answered = main.slice(main.indexOf('if (ran && stats.end === "ok"'), main.indexOf("\n    }\n", main.indexOf('if (ran && stats.end === "ok"')) + 6);

// 떠났던 계정으로 돌아왔을 때 그때의 모델로 되돌리는 부분입니다(antigravity.js 의 start).
const restores = antigravity.slice(antigravity.indexOf("const away = this.away;"), antigravity.indexOf("\n", antigravity.indexOf("if (away && away.id === this.account")));

const START = Date.parse("2026-12-28T09:00:00Z"), MIN = 60000, HOUR = 60 * MIN;
afterEach(() => { setSystemTime(); });

function app(saved = ["a1", "a2"]) {
  const store = new Map<string, any>([["chat.accounts.saved", { claude: saved.map(id => ({ id })) }]]);
  const api = new Function("shared", "setShared", "appHome", "removeFile", `${accounts};
    const translate = x => x, CONTINUE_TEXT = "continue";
    const movedAccount = () => {}, accountBound = () => false;
    class Chat { ${["limited(resetsAt)", "picked()", "comesBack()", "continueHere()", "leaving()", "modelId()"].map(method).join("\n")} tick(cx) { ${loop} } move(cx) { do { ${moves} } while (false); } answered(ran, stats) { ${answered} } }
    function restore() { ${restores} }
    return { Chat, restore, markLimited, clearLimited, availableAccount, removeAccount, setAutoSwitch, autoSwitch, activate, activeAccount };`)(
    (k: string) => store.get(k) ?? null, (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); }, () => "/app", async () => {});
  // 계정마다 풀리는 시각입니다. 그 시각 전에 보내면 거절됩니다.
  const until: Record<string, number> = {};
  let clock = START;
  setSystemTime(new Date(clock));
  const open = (account: string | null, model = "default") => {
    const c = Object.assign(new api.Chat(), { chat: { kind: "claude", account, model, activeModel: "claude-opus-5-6" }, busy: false, started: true, turn: null as any, continueAt: null, switchTo: null, notes: [] as string[], sent: [] as string[], ok: 0 });
    c.notice = (text: string) => c.notes.push(text);
    c.submit = () => {
      const id = c.chat.account ?? "default";
      c.sent.push(id);
      c.turn = { picked: c.picked(), start: Date.now() };
      if ((until[id] ?? 0) > Date.now()) c.limited(until[id]);
      else { c.ok++; c.answered(true, { end: "ok", output: 5 }); }
    };
    return c;
  };
  // 앱의 1초 반복처럼 돌립니다. 옮길 계정이 정해졌으면 그 계정으로 이어 보냅니다.
  const pass = (ms: number, ...chats: any[]) => {
    for (const end = clock + ms; clock < end;) {
      clock += Math.min(10000, end - clock);
      setSystemTime(new Date(clock));
      for (const c of chats) {
        if (c.switchTo) { c.chat.account = c.switchTo.id; c.switchTo = null; c.submit(); } else c.tick(null);
      }
    }
  };
  return { api, store, until, open, pass };
}

test("a chat moves to the next account that is not limited", () => {
  const a = app(), c = a.open("a2");
  Object.assign(a.until, { a2: START + 2 * HOUR });
  c.submit();
  a.pass(MIN, c);
  expect([c.sent, c.ok, c.chat.account, c.continueAt]).toEqual([["a2", "default"], 1, null, null]);
  // 다른 대화가 이미 막힌 것을 안 계정은 물어보지 않고 건너뜁니다.
  const other = a.open("a1");
  Object.assign(a.until, { a1: START + HOUR, default: START + HOUR });
  c.submit();
  a.pass(MIN, c);
  expect(c.sent.slice(2)).toEqual(["default", "a1"]);
  a.until.default = 0;
  a.api.clearLimited("claude", null);
  other.submit();
  a.pass(MIN, other);
  expect(other.sent).toEqual(["a1", "default"]);
});

test("when every account is limited it tries each once, waits, and continues on the first to reset", () => {
  const a = app(), c = a.open("a2");
  Object.assign(a.until, { a2: START + 4 * HOUR, default: START + 3 * HOUR, a1: START + 2 * HOUR });
  c.submit();
  a.pass(HOUR, c);
  expect(c.sent).toEqual(["a2", "default", "a1"]);
  expect(c.continueAt).toBe(START + 2 * HOUR + MIN);
  expect(c.notes).toEqual(["Every account has reached its usage limit. This chat continues with the account that resets first."]);
  a.pass(2 * HOUR, c);
  expect([c.sent, c.ok, c.chat.account, c.continueAt]).toEqual([["a2", "default", "a1", "a1"], 1, "a1", null]);
});

test("a waiting chat moves to another account when that one resets first", () => {
  const a = app(), c = a.open("a1");
  Object.assign(a.until, { a1: START + 5 * HOUR, a2: START + 6 * HOUR, default: START + HOUR });
  c.submit();
  a.pass(2 * HOUR, c);
  expect([c.sent, c.ok, c.chat.account]).toEqual([["a1", "a2", "default", "default"], 1, null]);
  // 기다리는 사이 그 계정이 다시 막히면 다음으로 풀리는 계정을 기다립니다.
  const d = a.open("a1");
  a.until.default = START + 3 * HOUR;
  d.submit();
  a.pass(MIN, d);
  expect(d.continueAt).toBe(START + 3 * HOUR + MIN);
  a.until.default = START + 9 * HOUR;
  a.api.markLimited("claude", null, "default", a.until.default);
  a.pass(90 * MIN, d);
  expect([d.sent.length, d.continueAt]).toEqual([2, START + 5 * HOUR + MIN]);
});

test("with switching off, or one account, a chat waits for its own reset", () => {
  const a = app(), c = a.open("a2");
  a.api.setAutoSwitch("claude", false);
  Object.assign(a.until, { a2: START + 2 * HOUR });
  c.submit();
  expect([c.switchTo, c.continueAt, c.notes]).toEqual([null, START + 2 * HOUR + MIN, []]);
  a.pass(3 * HOUR, c);
  expect([c.sent, c.ok]).toEqual([["a2", "a2"], 1]);
  const b = app([]), one = b.open(null);
  b.until.default = START + HOUR;
  one.submit();
  b.pass(2 * HOUR, one);
  expect([one.sent, one.ok, one.notes]).toEqual([["default", "default"], 1, []]);
});

test("each agent has its own switch, starting from the one they used to share", () => {
  const all = (a: any) => ["claude", "codex", "antigravity"].map(kind => a.api.autoSwitch(kind));
  const a = app();
  a.store.set("chat.accounts.auto-kinds", ["claude", "codex", "antigravity"]);
  expect(all(a)).toEqual([true, true, true]);
  a.api.setAutoSwitch("antigravity", false);
  expect(all(a)).toEqual([true, true, false]);
  a.api.setAutoSwitch("claude", false);
  a.api.setAutoSwitch("antigravity", true);
  expect(all(a)).toEqual([false, true, true]);
  // 예전 판에서 꺼 두었으면 모두 꺼진 채로 시작하고, 켠 것만 켜집니다.
  a.store.set("chat.accounts.auto", false);
  expect(all(a)).toEqual([false, false, false]);
  a.api.setAutoSwitch("codex", true);
  expect(all(a)).toEqual([false, true, false]);
});

test("an unknown reset time holds the account for a while, and stops only when no time is known", () => {
  const a = app(), c = a.open("a2");
  a.until.a1 = START + 2 * HOUR;
  a.api.markLimited("claude", null, "default", null);
  c.limited(null);
  a.pass(MIN, c);
  expect([c.sent, c.continueAt]).toEqual([["a1"], START + 2 * HOUR + MIN]);
  const b = app(["a1"]), d = b.open("a1");
  b.api.markLimited("claude", null, "default", null);
  d.limited(null);
  expect([d.switchTo, d.continueAt, d.notes]).toEqual([null, null, ["Usage limit reached. The reset time is unknown, so it won't continue by itself."]]);
  setSystemTime(new Date(START + 16 * MIN));
  expect(b.api.availableAccount("claude", "a1", "default")).toEqual({ id: "a1" });
});

test("accounts whose default models differ don't send a chat back and forth", () => {
  const a = app(["a1"]), c = a.open(null), send = c.submit;
  Object.assign(a.until, { default: START + 3 * HOUR, a1: START + 4 * HOUR });
  // 계정을 옮기면 실제 모델이 그 계정의 기본 모델로 바뀝니다.
  c.submit = () => { c.chat.activeModel = c.chat.account ? "claude-sonnet-5-6" : "claude-opus-5-6"; send(); };
  c.submit();
  a.pass(2 * HOUR, c);
  expect([c.sent, c.continueAt]).toEqual([["default", "a1"], START + 3 * HOUR + MIN]);
});

test("an answer ends the wait and forgets the limit", () => {
  const a = app([]), c = a.open(null);
  a.until.default = START + 5 * HOUR;
  c.submit();
  expect(c.continueAt).toBe(START + 5 * HOUR + MIN);
  // 크레딧을 추가해 먼저 풀린 뒤 직접 보냈습니다. 기다리던 시각에 이어 하라는 글을 또 보내지 않습니다.
  a.until.default = 0;
  a.pass(MIN, c);
  c.submit();
  a.pass(6 * HOUR, c);
  expect([c.sent.length, c.ok, c.continueAt, a.store.get("chat.accounts.limited")]).toEqual([2, 1, null, { claude: {} }]);
});

test("switching the model during a turn marks the model that hit the limit, and goes on with the new one", () => {
  const a = app(), c = a.open("a1");
  c.turn = { picked: "default", start: START };
  c.chat.model = "sonnet";
  c.limited(START + HOUR);
  expect(Object.keys(a.store.get("chat.accounts.limited").claude.a1)).toEqual(["default"]);
  a.pass(MIN, c);
  expect([c.sent, c.ok, c.chat.account]).toEqual([["a1"], 1, "a1"]);
});

test("a turn that began before the limit, or a limit without a time, doesn't undo what is known", () => {
  const a = app();
  a.api.markLimited("claude", "a1", "default", START + HOUR, START + MIN);
  a.api.clearLimited("claude", "a1", "default", START);
  a.api.markLimited("claude", "a1", "default", null, START + 2 * MIN);
  expect(a.store.get("chat.accounts.limited").claude.a1.default).toEqual({ until: START + HOUR, known: true, at: START + 2 * MIN });
  a.api.clearLimited("claude", "a1", "default", START + 3 * MIN);
  expect(a.store.get("chat.accounts.limited")).toEqual({ claude: {} });
});

test("a waiting chat keeps its time when the app restarts, and starts nothing before it is ready", () => {
  const a = app([]), c = a.open(null);
  a.until.default = START + HOUR;
  c.submit();
  // 되살리는 자리입니다(main.js 의 begin). 저장하는 쪽(save)은 맨 아래 시험이 봅니다.
  expect(main).toContain("this.continueAt = mine?.continueAt ?? null;");
  const again = a.open(null);
  Object.assign(again, { continueAt: c.continueAt, started: false });
  a.pass(2 * HOUR, again);
  expect([again.sent, again.continueAt]).toEqual([[], START + HOUR + MIN]);
  again.started = true;
  a.pass(MIN, again);
  expect([again.sent, again.ok]).toEqual([["default"], 1]);
});

// 앱을 켤 때 뒤 탭에서 뜬 기다리는 대화가 보고 있는 창의 키보드를 가져가지 않는지 봅니다(main.js 의 init).
test("a waiting chat that starts in a hidden tab leaves the keyboard alone", () => {
  const from = main.indexOf("const waiting = Boolean(saved(this.pane)?.continueAt);"), init = main.slice(from, main.indexOf("cx.timer.after(400, focus);", from) + 27);
  const taken = (relay: unknown, tab: string, pane = {}) => {
    let count = 0, later = () => {};
    const Chat = new Function("saved", "spaces", "panes", `return class { ${method("onScreen()")} init(cx) { ${init} } }`)(
      () => relay, () => [{ active: true, tabs: [{ id: "t1", active: true }, { id: "t2" }] }], () => [{ pane: "p", tab, ...pane }]);
    Object.assign(new Chat(), { pane: "p", tab, input: { focus: () => count++ } }).init({ timer: { after: (_ms: number, f: () => void) => { later = f; } } });
    later();
    return count;
  };
  expect(taken({ continueAt: START }, "t2")).toBe(0);
  expect(taken({ continueAt: START }, "t1", { shown: false })).toBe(0);
  expect(taken({ continueAt: START }, "t1")).toBe(2);
  // 기다리지 않는 대화는 지금처럼 뜨면서 키보드를 받습니다(새로 연 탭은 탭 정보가 늦게 들어옴).
  expect(taken(null, "t2")).toBe(2);
});

test("limits count per picked model, and logging in again or removing the account forgets them", async () => {
  const a = app();
  a.api.markLimited("claude", "a1", "default", START + HOUR);
  expect(a.api.availableAccount("claude", "a1", "default")).toEqual({ id: "a2" });
  expect(a.api.availableAccount("claude", "a1", "sonnet")).toEqual({ id: "a1" });
  a.api.markLimited("claude", "a1", "sonnet", START + HOUR);
  a.api.clearLimited("claude", "a1", "default");
  expect(Object.keys(a.store.get("chat.accounts.limited").claude.a1)).toEqual(["sonnet"]);
  a.api.clearLimited("claude", "a1");
  expect(a.store.get("chat.accounts.limited")).toEqual({ claude: {} });
  a.api.markLimited("claude", "a2", "default", START + HOUR);
  await a.api.removeAccount("claude", "a2");
  expect(a.store.get("chat.accounts.limited")).toEqual({ claude: {} });
});

test("a chat reattached after a restart forgets the time once it has continued", () => {
  // 다시 붙은 대화의 saved() 는 앞서 저장한 값(chat.relays)을 통째로 펼쳐 돌려줍니다(claude.js · codex.js · antigravity.js).
  const store: any[] = [];
  const Chat = new Function("remember", "rememberPrefs", `return class { ${method("save()")} };`)((_: string, info: any) => store.push(info), () => {});
  const relay = { name: "claude-1", session: "s1", continueAt: START, forked: { title: "x" }, remoteSeq: 3 };
  const c = Object.assign(new Chat(), { pane: "p1", title: "t", busy: false, continueAt: START as number | null, forked: null, remoteSeq: 4, chat: { kind: "claude", saved: () => ({ ...relay }) as any } });
  c.save();
  c.continueAt = null;
  c.save();
  c.chat.saved = () => null;
  c.save();
  const base = { name: "claude-1", session: "s1", title: "t", busy: false, remoteSeq: 4 };
  expect(store).toEqual([{ ...base, continueAt: START }, base, null]);
});

test("an account line starts with the plan, so a narrow panel cuts the address and not the plan", async () => {
  const panel = await source("panel");
  const at = panel.indexOf("function whoText(account) {");
  const whoText = new Function("raw", `${panel.slice(at, panel.indexOf("\n}\n", at) + 3)}; return whoText;`)((x: string) => x);
  expect(whoText({ email: "me@example.com", plan: "Max" })).toBe("Max · me@example.com");
  expect(whoText({ email: "me@example.com", plan: null })).toBe("me@example.com");
  expect(whoText({ email: null, plan: "API key" })).toBe("API key");
  expect(whoText({ none: true })).toBe("Not logged in");
  expect(whoText({ failed: true })).toBeNull();
  expect(whoText(null)).toBeNull();
});

// Antigravity 대화를 앱의 1초 반복 그대로 돌립니다. 기본 계정에는 Neon 이 있고, 추가한 계정(free)에는 Helium 만 있습니다.
function google(kinds: string[] | null = ["claude", "codex", "antigravity"]) {
  const a = app([]);
  a.store.set("chat.accounts.saved", { antigravity: [{ id: "free" }] });
  if (kinds) a.store.set("chat.accounts.auto-kinds", kinds);
  const models: Record<string, string[]> = { default: ["gemini-4-neon", "gemini-helium", "claude-opus-5-5"], free: ["gemini-helium"] };
  const c = Object.assign(new a.api.Chat(), { busy: false, started: true, switching: false, turn: null as any, continueAt: null, switchTo: null, entries: [], notes: [] as string[], sent: [] as string[], opened: [] as string[], lost: false, waiting: () => false, save() {}, notice: (text: string) => { c.notes.push(text); } });
  // antigravity.js 의 start 처럼 엽니다. lost 면 agy 가 그 대화를 열지 못해 새 대화를 엽니다.
  const start = async () => {
    c.chat.account = a.api.activeAccount("antigravity");
    a.api.restore.call(c.chat);
    if (c.lost) c.chat.session = "new";
    const have = models[c.chat.account ?? "default"];
    if (!have.includes(c.chat.model)) Object.assign(c.chat, { model: have[0], effortLevel: "high" });
    c.opened.push(`${c.chat.account ?? "default"} ${c.chat.model} ${c.chat.effortLevel}`);
  };
  c.chat = { kind: "antigravity", account: null, away: null, model: "gemini-4-neon", effortLevel: "xhigh", session: "s1", end() {}, start, resume: start, get pool() { return /^gemini/.test(this.model) ? "gemini" : "other"; } };
  c.launch = (cx: any, work: (cx: any) => Promise<void>) => { c.running = work(cx); };
  // 한도마다 풀리는 시각을 따로 둘 때는 "계정:한도" 로 적습니다.
  const now = () => a.until[`${c.chat.account ?? "default"}:${c.chat.pool}`] ?? a.until[c.chat.account ?? "default"] ?? 0;
  c.submit = () => {
    c.sent.push(c.chat.account ?? "default");
    c.turn = { picked: c.picked(), start: Date.now() };
    if (now() > Date.now()) c.limited(now());
    else c.answered(true, { end: "ok", output: 5 });
  };
  let clock = START;
  const pass = async (ms: number) => {
    for (const end = clock + ms; clock < end;) {
      setSystemTime(new Date(clock += MIN));
      c.move(null);
      await c.running;
      if (!c.switchTo) c.tick(null);
    }
  };
  return { ...a, c, pass };
}

test("an Antigravity chat waits for its own reset unless that agent is set to switch by itself", async () => {
  const a = google(null);
  expect([a.api.autoSwitch("claude"), a.api.autoSwitch("codex"), a.api.autoSwitch("antigravity")]).toEqual([true, true, false]);
  a.until.default = START + 2 * HOUR;
  a.c.submit();
  await a.pass(3 * HOUR);
  expect([a.c.sent, a.c.opened, a.api.activeAccount("antigravity")]).toEqual([["default", "default"], [], null]);
});

test("a moved Antigravity chat goes back to its account and model after the reset", async () => {
  const a = google(), { c } = a;
  a.until.default = START + 2 * HOUR;
  c.submit();
  await a.pass(5 * MIN);
  expect([c.sent, c.opened, a.api.activeAccount("antigravity")]).toEqual([["default", "free"], ["free gemini-helium high"], "free"]);
  expect(c.chat.away).toEqual({ id: null, until: START + 2 * HOUR, pool: "gemini", model: "gemini-4-neon", effort: "xhigh" });
  // 일하는 중 · 물어보는 중에는 옮기지 않습니다.
  c.busy = true;
  await a.pass(2 * HOUR);
  expect(c.opened.length).toBe(1);
  c.busy = false;
  await a.pass(5 * MIN);
  expect([c.opened.at(-1), c.chat.away, a.api.activeAccount("antigravity"), c.sent.length]).toEqual(["default gemini-4-neon xhigh", null, null, 2]);
  expect(c.notes.at(-1)).toBe("The usage limit of the earlier account has reset, so this chat moved back to it.");
});

test("with both Antigravity accounts limited, the chat continues on the first to reset, with that account's model", async () => {
  const a = google(), { c } = a;
  Object.assign(a.until, { default: START + 3 * HOUR, free: START + 5 * HOUR });
  c.submit();
  await a.pass(4 * HOUR);
  expect([c.sent, c.opened]).toEqual([["default", "free", "default"], ["free gemini-helium high", "default gemini-4-neon xhigh"]]);
  expect([c.chat.away, c.continueAt]).toEqual([null, null]);
});

test("a chat back from a limited account keeps the other model until its own limit resets", async () => {
  const a = google(), { c } = a;
  // 기본 계정은 Claude 한도에, 추가한 계정은 Gemini 한도에 걸렸습니다. 추가한 계정에는 Claude 가 없습니다.
  c.chat.model = "claude-opus-5-5";
  Object.assign(a.until, { "default:other": START + 3 * HOUR, "free:gemini": START + 5 * HOUR });
  c.submit();
  await a.pass(2 * HOUR);
  expect([c.sent, c.opened]).toEqual([["default", "free", "default"], ["free gemini-helium high", "default gemini-helium high"]]);
  await a.pass(2 * HOUR);
  expect([c.sent.length, c.opened.length, c.opened.at(-1), c.chat.away]).toEqual([3, 3, "default claude-opus-5-5 xhigh", null]);
});

test("a move that couldn't start agy doesn't say it moved or send anything", async () => {
  const a = google(), { c } = a;
  const { resume } = c.chat;
  c.chat.resume = async () => { await resume(); c.chat.pid = null; };
  a.until.default = START + HOUR;
  c.submit();
  await a.pass(5 * MIN);
  expect([c.sent, c.opened.length, c.notes]).toEqual([["default"], 1, []]);
});

test("a message sent while the chat is moving waits in the queue", () => {
  const submit = new Function("tsvTables", `return class { ${method("submit(cx, given = null, steer = false)")} }`)((x: string) => x).prototype.submit;
  const c = { started: true, switching: true, busy: false, queue: [] as any[], queueSeq: 0, images: [], files: [], tables: new Map(), composed: () => "hello", input: { set_value() {} } };
  submit.call(c, { notify() {} });
  expect(c.queue.map(x => x.text)).toEqual(["hello"]);
  // 그 글은 다 옮긴 뒤에 보냅니다.
  for (const what of ["this.queue.length", "this.unloggedText"]) expect(main).toMatch(new RegExp(`if \\(${what.replace(".", "\\.")} && !this\\.busy && !this\\.switching`));
});

test("a moved Antigravity chat waits longer when another chat hits the earlier account's limit again", async () => {
  const a = google(), { c } = a;
  a.until.default = START + HOUR;
  c.submit();
  await a.pass(5 * MIN);
  a.api.markLimited("antigravity", null, "gemini", START + 5 * HOUR);
  await a.pass(2 * HOUR);
  expect(c.opened.length).toBe(1);
  await a.pass(3 * HOUR);
  expect(c.opened.at(-1)).toBe("default gemini-4-neon xhigh");
});

test("nothing is sent into a new chat when agy could not reopen the one that moved", async () => {
  const a = google(), { c } = a;
  c.lost = true;
  a.until.default = START + HOUR;
  c.submit();
  await a.pass(5 * MIN);
  expect([c.sent, c.opened.length]).toEqual([["default"], 1]);
});

test("a moved Antigravity chat stays where it is once the user picks an account or turns switching off", async () => {
  for (const choose of [(a: any) => { a.store.set("chat.accounts.saved", { antigravity: [{ id: "free" }, { id: "other" }] }); return a.api.activate("antigravity", "other"); }, (a: any) => a.api.setAutoSwitch("antigravity", false)]) {
    const a = google(), { c } = a;
    a.until.default = START + HOUR;
    c.submit();
    await a.pass(5 * MIN);
    await choose(a);
    await a.pass(2 * HOUR);
    expect([c.opened.length, c.chat.away]).toEqual([1, null]);
  }
});

test("Antigravity limits count per shared quota, not per model", async () => {
  const a = google(), { c } = a;
  c.chat.model = "claude-opus-5-5";
  a.until.default = START + HOUR;
  c.submit();
  expect(Object.keys(a.store.get("chat.accounts.limited").antigravity.default)).toEqual(["other"]);
  // 같은 계정의 Gemini 한도는 남아 있어, Gemini 로 이어 가는 대화는 그 계정을 씁니다.
  expect(a.api.availableAccount("antigravity", null, "gemini")).toEqual({ id: null });
});

test("adding an account that is called off or fails removes its folder, and a finished one becomes the active account", async () => {
  const run = async (end: (p: any, finish: (r: any) => void) => void) => {
    const log: string[] = [];
    let finish = (_: any) => {};
    const flow = () => ({ done: new Promise(resolve => { finish = resolve; }), cancel: () => finish({ ok: false, error: null }) });
    const Panel = new Function("antigravityLogin", "claudeLogin", "codexLogin", "activeAccount", "rememberAccount", "activate", "removeAccount", "clearLimited",
      `return class { ${cut(panel, "\n  switchAccount(kind, cx, fresh = null) {")} ${cut(panel, "\n  cancelLogin(kind, cx) {")} };`)(
      (id: string) => { log.push(`login ${id}`); return flow(); }, flow, flow, () => null, (_: string, id: string) => log.push(`remember ${id}`), async (_: string, id: string) => { log.push(`activate ${id}`); }, async (_: string, id: string) => { log.push(`remove ${id}`); }, () => {});
    const p = Object.assign(new Panel(), { login: {}, accountsTick() {} });
    let running: Promise<void> = Promise.resolve();
    const cx = { spawn: (f: any) => { running = f(cx); }, notify() {} };
    p.switchAccount("antigravity", cx, "new1");
    end(p, r => finish(r));
    await running;
    return [log, p.login.antigravity?.error ?? null];
  };
  expect(await run(p => p.cancelLogin("antigravity", { notify() {} }))).toEqual([["login new1", "remove new1"], null]);
  expect(await run((_p, finish) => finish({ ok: false, error: "refused" }))).toEqual([["login new1", "remove new1"], "refused"]);
  expect(await run((_p, finish) => finish({ ok: true, error: null }))).toEqual([["login new1", "remember new1", "activate new1"], null]);
});

test("clicking Add account twice makes one folder, and canceling while it is made removes it", async () => {
  const log: string[] = [];
  let made = (_: any) => {}, broken = (_: any) => {};
  const Panel = new Function("createAccount", "removeAccount", `return class { ${cut(panel, "\n  addAccount(kind, cx) {")} ${cut(panel, "\n  cancelLogin(kind, cx) {")} };`)(
    () => { log.push("make"); return new Promise((resolve, reject) => { made = resolve; broken = reject; }); }, async (_: string, id: string) => { log.push(`remove ${id}`); });
  const p = Object.assign(new Panel(), { login: {} as any, switchAccount: (_kind: string, _cx: any, id: string) => log.push(`login ${id}`) });
  let running: Promise<void> = Promise.resolve();
  const cx = { spawn: (f: any) => { running = f(cx); }, notify() {} };
  p.addAccount("antigravity", cx);
  p.addAccount("antigravity", cx);
  made("n1");
  await running;
  expect(log.splice(0)).toEqual(["make", "login n1"]);
  p.addAccount("antigravity", cx);
  p.cancelLogin("antigravity", cx);
  made("n2");
  await running;
  expect([log.splice(0), p.login.antigravity]).toEqual([["make", "remove n2"], null]);
  p.addAccount("antigravity", cx);
  broken(new Error("disk full"));
  await running;
  expect([log, p.login.antigravity]).toEqual([["make"], { error: "disk full" }]);
});
