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
const loop = main.slice(main.indexOf("if (this.cutLater && "), main.indexOf("\n        }\n", main.indexOf("if (this.continueAt && Date.now()")) + 10);

// 턴이 끝났을 때 한도 기록을 지우는 부분입니다(main.js 의 done).
const answered = main.slice(main.indexOf("const turnCut = this.turnCut;"), main.indexOf("\n    }\n", main.indexOf('if (ran && stats.end === "ok"')) + 6);

// 떠났던 계정으로 돌아왔을 때 그때의 모델로 되돌리는 부분입니다(antigravity.js 의 start).
const restores = antigravity.slice(antigravity.indexOf("const away = this.away;"), antigravity.indexOf("\n", antigravity.indexOf("if (away && away.id === this.account")));

const START = Date.parse("2026-12-28T09:00:00Z"), MIN = 60000, HOUR = 60 * MIN;
afterEach(() => { setSystemTime(); });

function app(saved = ["a1", "a2"]) {
  const store = new Map<string, any>([["chat.accounts.saved", { claude: saved.map(id => ({ id })) }]]);
  // 끝나기를 기다린 중계, 로그인이 풀린 계정, 코어 터미널 목록입니다(계정을 고르는 시험이 씀).
  // asking 은 고른 계정의 로그인을 확인하는 사이에 생기는 일입니다.
  const ended: string[] = [], loggedOut = new Set<string | null>(), running: any[] = [], hooks = { asking: null as null | ((id: string | null) => any) };
  const api = new Function("shared", "setShared", "appHome", "removeFile", "ended", "loggedOut", "running", "hooks", `${accounts};
    const translate = x => x, CONTINUE_TEXT = "continue", MOVED_TEXT = "moved", BOUND_NOTE = "bound";
    const movedAccount = () => {}, accountBound = () => false, gone = async name => { if (name) ended.push(name); };
    const claudeAccount = async id => (await hooks.asking?.(id), loggedOut.has(id) ? { none: true } : { email: (id ?? "me") + "@x", plan: "Max" }), whoText = a => a && a.plan + " · " + a.email;
    const terminals = () => running;
    let pickedMoveAt = 0;
    class Chat { ${["limited(resetsAt)", "picked()", "comesBack()", "continueHere()", "leaving()", "modelId()", "leavesAccount()", "keepAccount()", "taskStarted(task)", "taskLimited(id)", "taskEnded(id)", "backgroundTasks(list)", "workCut({ id, name, agent = true, reopened = false })", "takeCut(relay)", "cutText()", "sendCut(cx)", "continueText()", "lateUsers()", "watchChildren()"].map(method).join("\n")} tick(cx) { ${loop} } move(cx) { do { ${moves} } while (false); } answered(ran, stats) { ${answered} } }
    function restore() { ${restores} }
    return { Chat, restore, markLimited, clearLimited, availableAccount, removeAccount, setAutoSwitch, autoSwitch, activate, activeAccount, pickAccount, shouldMove };`)(
    (k: string) => store.get(k) ?? null, (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); }, () => "/app", async () => {}, ended, loggedOut, running, hooks);
  // 계정마다 풀리는 시각입니다. 그 시각 전에 보내면 거절됩니다.
  const until: Record<string, number> = {};
  let clock = START;
  setSystemTime(new Date(clock));
  const open = (account: string | null, model = "default") => {
    const c = Object.assign(new api.Chat(), { chat: { kind: "claude", account, model, activeModel: "claude-opus-5-6" }, busy: false, started: true, turn: null as any, continueAt: null, switchTo: null, entries: [] as any[], tasks: [] as any[], notes: [] as string[], sent: [] as string[], ok: 0 });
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
  return { api, store, until, open, pass, ended, loggedOut, running, hooks };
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
  const from = main.indexOf("const kept = saved(this.pane);"), init = main.slice(from, main.indexOf("cx.timer.after(400, focus);", from) + 27);
  const taken = (relay: unknown, tab: string, pane = {}) => {
    let count = 0, later = () => {};
    const Chat = new Function("saved", "spaces", "panes", "shouldMove", `return class { ${method("onScreen()")} init(cx) { ${init} } }`)(
      () => relay, () => [{ active: true, tabs: [{ id: "t1", active: true }, { id: "t2" }] }], () => [{ pane: "p", tab, ...pane }], (_kind: string, account: string | null) => account === "old");
    Object.assign(new Chat(), { pane: "p", tab, input: { focus: () => count++ } }).init({ timer: { after: (_ms: number, f: () => void) => { later = f; } } });
    later();
    return count;
  };
  expect(taken({ continueAt: START }, "t2")).toBe(0);
  expect(taken({ continueAt: START }, "t1", { shown: false })).toBe(0);
  expect(taken({ continueAt: START }, "t1")).toBe(2);
  // 기다리지 않는 대화는 지금처럼 뜨면서 키보드를 받습니다(새로 연 탭은 탭 정보가 늦게 들어옴).
  expect(taken(null, "t2")).toBe(2);
  // 고른 계정으로 옮기려고 뒤 탭에서 뜬 대화도 가져가지 않습니다. 옮길 것이 없는 대화는 그대로입니다.
  expect(taken({ kind: "claude", account: "old" }, "t2")).toBe(0);
  expect(taken({ kind: "claude", account: "old" }, "t1")).toBe(2);
  expect(taken({ kind: "claude", account: "now" }, "t2")).toBe(2);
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

test("a chat started without the relay is still remembered as opened in Herdr", () => {
  const kept: any[] = [];
  const Chat = new Function("remember", "rememberPrefs", `return class { ${method("save()")} };`)(() => {}, (...a: any[]) => kept.push(a));
  const c = Object.assign(new Chat(), { pane: "p1", title: "t", busy: false, chat: { kind: "claude", session: null as string | null, model: "opus", mode: "plan", effortLevel: "high", saved: () => null } });
  c.save();
  expect(kept).toEqual([]);
  c.chat.session = "s1";
  c.save();
  expect(kept).toEqual([["claude", "s1", { model: "opus", mode: "plan", effort: "high" }]]);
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
  const c = Object.assign(new a.api.Chat(), { busy: false, started: true, switching: false, turn: null as any, continueAt: null, switchTo: null, tasks: [], entries: [], notes: [] as string[], sent: [] as string[], opened: [] as string[], lost: false, waiting: () => false, save() {}, notice: (text: string) => { c.notes.push(text); } });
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
  const submit = new Function("tsvTables", "fromAgent", `return class { ${method("submit(cx, given = null, steer = false, aim = typeof given === \"string\" || given?.note || fromAgent(given?.text) ? null : \"user\")")} }`)((x: string) => x, () => false).prototype.submit;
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

// 계정 메뉴에서 계정을 고른 뒤의 Claude 대화를 앱의 1초 반복 그대로 돌립니다. claude.js 의 start 처럼 뜰 때 계정과 시각을 적습니다.
function picking(...accounts: (string | null)[]) {
  const a = app();
  let clock = START;
  const chats = accounts.map((account, i) => {
    const c = Object.assign(new a.api.Chat(), {
      pane: `p${i}`, busy: false, started: true, switching: false, turn: null as any, continueAt: null as number | null, switchTo: null, entries: [] as any[], tasks: [] as any[],
      notes: [] as string[], sent: [] as string[], opened: [] as string[], saves: 0, checked: 0, loginNeeded: false,
    });
    const start = async (id: string) => {
      Object.assign(c.chat, { account: a.api.activeAccount("claude"), accountAt: Date.now(), relay: { name: `r${i}-${c.opened.length + 1}` }, terminal: `t${i}-${c.opened.length + 1}`, session: id ?? null });
      c.opened.push(c.chat.account ?? "default");
    };
    c.chat = { kind: "claude", account, accountAt: START - HOUR, model: "default", activeModel: "claude-opus-5-6", session: `s${i}` as string | null, pid: 1 as number | null, relay: { name: `r${i}-0` }, terminal: `t${i}-0`, end() {}, start: () => start(null as any), resume: start };
    c.launch = (_cx: any, work: (cx: any) => Promise<void>) => { c.running = work(null); };
    c.notice = (text: string) => c.notes.push(text);
    c.save = () => c.saves++;
    c.waiting = () => false;
    c.checkLogin = async () => { c.checked++; };
    c.submit = (_cx: any, text: string) => {
      const id = c.chat.account ?? "default";
      c.sent.push(`${id}: ${text}`);
      c.turn = { picked: c.picked(), start: Date.now() };
      if ((a.until[id] ?? 0) > Date.now()) c.limited(a.until[id]);
      else c.answered(true, { end: "ok", output: 5 });
    };
    return c;
  });
  const pass = async (seconds: number) => {
    for (let i = 0; i < seconds; i++) {
      setSystemTime(new Date(clock += 1000));
      for (const c of chats) {
        c.move(null);
        await c.running;
        if (!c.switchTo && !c.busy) c.tick(null);
      }
    }
  };
  const pick = async (id: string | null) => { await a.api.activate("claude", id); a.api.pickAccount("claude"); };
  return { ...a, chats, c: chats[0], pass, pick };
}

test("picking an account moves an open chat without sending anything", async () => {
  const a = picking(null), { c } = a;
  await a.pass(5);
  expect(c.opened).toEqual([]);
  await a.pick("a1");
  await a.pass(5);
  expect([c.opened, c.sent, c.notes, a.ended]).toEqual([["a1"], [], ["This chat moved to Max · a1@x."], ["r0-0"]]);
  // 고른 계정에 이미 있는 대화는 다시 골라도 그대로입니다.
  await a.pick("a1");
  await a.pass(5);
  expect(c.opened.length).toBe(1);
});

test("a chat that is answering moves after the reply, and can stay instead", async () => {
  const a = picking(null, null), [c, stays] = a.chats;
  for (const x of a.chats) x.busy = true;
  await a.pick("a1");
  await a.pass(5);
  expect([c.opened, c.leavesAccount()]).toEqual([[], true]);
  stays.keepAccount();
  expect([stays.leavesAccount(), stays.saves]).toEqual([false, 1]);
  for (const x of a.chats) x.busy = false;
  await a.pass(5);
  expect([c.opened, stays.opened]).toEqual([["a1"], []]);
  // 남기로 한 대화도 계정을 다시 고르면 옮깁니다.
  await a.pick("a1");
  await a.pass(5);
  expect(stays.opened).toEqual(["a1"]);
});

test("a chat that asks a question, hasn't started, or runs nothing stays put", async () => {
  const a = picking(null, null, null, null), [asks, starting, dead, copy] = a.chats;
  asks.waiting = () => true;
  starting.started = false;
  dead.chat.pid = null;
  // 복제하고 아직 묻지 않은 대화입니다(세션 id 없이 지난 글만 있음).
  copy.chat.session = null;
  copy.entries = [{ kind: "user", text: "earlier" }];
  await a.pick("a1");
  await a.pass(5);
  expect(a.chats.map(c => c.opened)).toEqual([[], [], [], []]);
  copy.chat.session = "s9";
  await a.pass(2);
  expect(copy.opened).toEqual(["a1"]);
});

test("chats opened after the pick, and picks made by a usage limit, move nothing", async () => {
  const a = picking("a1", null), [moved, late] = a.chats;
  await a.pick("a1");
  late.chat.accountAt = Date.now() + 1;
  // 다른 대화가 한도에 걸려 지금 계정을 바꿨습니다.
  setSystemTime(new Date(Date.now() + 5000));
  await a.api.activate("claude", "a2");
  moved.chat.accountAt = Date.now();
  await a.pass(5);
  expect([moved.opened, late.opened]).toEqual([[], []]);
});

// 새 중계(caps 에 swap)로 뜬 대화처럼 만듭니다. answers 는 swap 이 차례로 돌려줄 값이고, 다 쓰면 바뀐 것으로 봅니다.
function swaps(a: any, c: any, ...answers: any[]) {
  const calls = { swap: 0, rejoin: 0, end: 0 };
  Object.assign(c.chat, {
    end() { calls.end++; },
    swap: async () => {
      calls.swap++;
      const answer = answers.length ? answers.shift() : true;
      if (answer === true) Object.assign(c.chat, { account: a.api.activeAccount("claude"), accountAt: Date.now() });
      return answer;
    },
    rejoin: async () => { calls.rejoin++; },
  });
  return calls;
}

test("a new relay swaps only its agent, so terminals started with hc keep running and go unmentioned", async () => {
  const a = picking(null), { c } = a, calls = swaps(a, c);
  a.running.push({ address: "t5", name: "painter", parent: "t0-0", state: "live", status: "working" });
  c.watchChildren();
  await a.pick("a1");
  await a.pass(3);
  expect([calls, c.opened, a.ended, c.chat.terminal, c.sent, c.notes, c.cut]).toEqual([{ swap: 1, rejoin: 1, end: 0 }, [], [], "t0-0", [], ["This chat moved to Max · a1@x."], null]);
  // 하위 에이전트가 돌리던 명령은 그 하위 에이전트가 다시 하므로 따로 적지 않습니다.
  c.tasks = [{ id: "a77", kind: "local_agent", description: "Draw" }, { id: "b1", kind: "local_bash", description: "sleep 8", owned: true }];
  await a.pick("a2");
  await a.pass(3);
  expect(c.sent).toEqual(["a2: moved\n\nContinue these subagents from where they stopped with SendMessage instead of starting new ones. Skip any you already continued.\n- Draw (a77)"]);
});

test("a limit also swaps only the agent", async () => {
  const a = picking(null), { c } = a, calls = swaps(a, c);
  // 앱을 다시 켜서 돌던 일을 모르는 대화입니다. 이어 연 claude 가 알린 것으로 압니다.
  const { rejoin } = c.chat;
  c.chat.rejoin = async () => { await rejoin(); c.workCut({ id: "a77", name: "Draw", reopened: true }); c.workCut({ id: "b1", agent: false, reopened: true }); };
  // 옮기기 전에 다시 열기만 했을 때 알린 일은 적지 않습니다.
  c.workCut({ id: "old", name: "Old work", reopened: true });
  a.until.default = START + HOUR;
  c.submit(null, "hi");
  await a.pass(3);
  expect([calls, c.sent.slice(1)]).toEqual([{ swap: 1, rejoin: 1, end: 0 }, ["a1: continue\n\nContinue these subagents from where they stopped with SendMessage instead of starting new ones. Skip any you already continued.\n- Draw (a77)\n\nThese background tasks stopped too. Run again only the ones you still need.\n- b1"]]);
});

test("a swap waits while a message from elsewhere is being answered, and starts over when the relay can't", async () => {
  const a = picking(null, null, null), [busy, stuck, broken] = a.chats;
  const calls = [swaps(a, busy, "busy", "busy"), swaps(a, stuck, ...Array(99).fill("busy")), swaps(a, broken, false)];
  await a.pick("a1");
  await a.pass(20);
  expect(calls).toEqual([{ swap: 3, rejoin: 1, end: 0 }, { swap: 11, rejoin: 0, end: 1 }, { swap: 1, rejoin: 0, end: 1 }]);
  // 한도에 걸린 적이 없으므로 이어 하라는 글을 보내지 않습니다.
  expect(a.chats.map(c => [c.opened, c.sent])).toEqual([[[], []], [["a1"], []], [["a1"], []]]);
  // 바꾸는 사이 다른 대화를 열었으면(null) 그대로 둡니다.
  const b = picking(null), other = swaps(b, b.c, null);
  await b.pick("a1");
  await b.pass(1);
  expect([other, b.c.opened, b.c.notes, b.c.switching]).toEqual([{ swap: 1, rejoin: 0, end: 0 }, [], [], false]);
});

test("the work an old relay takes down with it is handed over by name", async () => {
  const a = picking(null), { c } = a;
  a.running.push({ address: "t5", name: "painter", parent: "t0-0", state: "live", status: "working" }, { address: "t6", name: "over", parent: "t0-0", state: "live", status: "idle" }, { address: "t7", name: "server", parent: "t0-0", state: "live", die_with_parent: false });
  c.watchChildren();
  c.tasks = [{ id: "a77", kind: "local_agent", description: "Draw the boss" }, { id: "b1", kind: "local_bash", description: "npm run dev\nsecond line" }];
  await a.pick("a2");
  await a.pass(3);
  expect(c.sent).toEqual([`a2: ${[
    "moved",
    "Continue these subagents from where they stopped with SendMessage instead of starting new ones. Skip any you already continued.\n- Draw the boss (a77)",
    "These background tasks stopped too. Run again only the ones you still need.\n- npm run dev",
    "These terminals you started with hc stopped too. Start again only the ones you still need.\n- painter",
  ].join("\n\n")}`]);
  expect([c.tasks, c.cut]).toEqual([[], null]);
});

test("a chat stopped by a limit goes to the picked account, not the next one, and continues", async () => {
  const a = picking(null), { c } = a;
  a.until.default = START + HOUR;
  c.busy = true;
  await a.pick("a2");
  await a.pass(2);
  // 답하던 중에 한도에 걸렸습니다. 순서대로면 a1 차례입니다.
  c.busy = false;
  c.workCut({ id: "a9", name: "Check maps" });
  c.limited(START + HOUR);
  expect(c.switchTo.id).toBe("a1");
  await a.pass(3);
  expect([c.opened, a.api.activeAccount("claude")]).toEqual([["a2"], "a2"]);
  expect(c.sent).toEqual(["a2: continue\n\nContinue these subagents from where they stopped with SendMessage instead of starting new ones. Skip any you already continued.\n- Check maps (a9)"]);
});

test("a chat waiting for a reset continues at once on the picked account", async () => {
  const a = picking(null), { c } = a;
  a.api.setAutoSwitch("claude", false);
  a.until.default = START + 5 * HOUR;
  c.submit(null, "hi");
  await a.pass(3);
  expect(c.continueAt).toBe(START + 5 * HOUR + MIN);
  await a.pick("a1");
  await a.pass(3);
  expect([c.sent.slice(1), c.continueAt]).toEqual([["a1: continue"], null]);
});

test("picking an account that is limited too waits for it without losing the cut work", async () => {
  const a = picking(null), { c } = a;
  a.api.setAutoSwitch("claude", false);
  Object.assign(a.until, { default: START + 5 * HOUR, a1: START + 60000 });
  a.api.markLimited("claude", "a1", "default", a.until.a1);
  c.submit(null, "hi");
  c.tasks = [{ id: "a77", kind: "local_agent", description: "Draw" }];
  await a.pick("a1");
  await a.pass(3);
  expect([c.opened, c.sent.length, c.continueAt]).toEqual([["a1"], 1, START + 2 * MIN]);
  await a.pass(130);
  expect(c.sent[1]).toContain("- Draw (a77)");
});

test("an account that isn't logged in keeps the chat where it is, and says so once", async () => {
  const a = picking(null, null), [c, waits] = a.chats;
  a.loggedOut.add("a1");
  a.api.setAutoSwitch("claude", false);
  a.until.default = START + HOUR;
  waits.submit(null, "hi");
  await a.pick("a1");
  await a.pass(10);
  expect([c.opened, c.notes, c.sent]).toEqual([[], ["The account you picked isn't logged in, so this chat stays on its own account."], []]);
  // 풀리기를 기다리던 대화는 계속 기다립니다.
  expect([waits.opened, waits.continueAt]).toEqual([[], START + HOUR + MIN]);
});

test("several chats move one per second, and a new empty chat moves quietly", async () => {
  const a = picking(null, null, null);
  a.chats[2].chat.session = null;
  await a.pick("a1");
  await a.pass(1);
  expect(a.chats.map(c => c.opened.length)).toEqual([1, 0, 0]);
  await a.pass(1);
  expect(a.chats.map(c => c.opened.length)).toEqual([1, 1, 0]);
  await a.pass(1);
  expect(a.chats.map(c => c.notes.length)).toEqual([1, 1, 0]);
  expect(a.chats[2].opened).toEqual(["a1"]);
});

test("a tab closed while its chat moves starts nothing", async () => {
  const a = picking(null), { c } = a;
  await a.pick("a1");
  const { end } = c.chat;
  c.chat.end = () => { end(); c.closed = true; };
  await a.pass(3);
  expect(c.opened).toEqual([]);
  // 새 계정으로 다시 여는 사이에 닫아도, 이어 하라는 글을 보내 닫힌 탭의 claude 를 되살리지 않습니다.
  for (const owed of [false, true]) {
    const b = picking(null), { rejoin } = (swaps(b, b.c), b.c.chat);
    if (owed) b.c.continueAt = START + HOUR;
    b.c.tasks = [{ id: "a77", kind: "local_agent", description: "Draw" }];
    b.c.chat.rejoin = async () => { await rejoin(); b.c.closed = true; };
    await b.pick("a1");
    await b.pass(3);
    expect([b.c.sent, b.c.notes]).toEqual([[], []]);
  }
});

test("a reset that comes while the chat is moving doesn't send twice", async () => {
  const a = picking(null), { c } = a;
  swaps(a, c);
  c.continueAt = START + 2000;
  a.hooks.asking = () => { setSystemTime(new Date(START + 5000)); c.tick(null); };
  await a.pick("a1");
  await a.pass(4);
  expect(c.sent).toEqual(["a1: continue"]);
});

test("a turn that starts while the account is being checked is not cut off", async () => {
  // 옛 중계라 swap 이 없는 대화입니다.
  const a = picking(null), { c } = a;
  a.hooks.asking = () => { a.hooks.asking = null; c.busy = true; };
  await a.pick("a1");
  await a.pass(3);
  expect([c.opened, a.ended]).toEqual([[], []]);
  c.busy = false;
  await a.pass(2);
  expect(c.opened).toEqual(["a1"]);
  // 중계만 일하는 중이라고 알려 끝내 새로 띄운 대화는, 끊긴 턴의 일하는 중 표시를 남기지 않습니다.
  const b = picking(null), stuck = b.c;
  swaps(b, stuck, ...Array(99).fill("busy"));
  const { end } = stuck.chat;
  stuck.chat.end = () => { end(); stuck.busy = true; stuck.turn = {}; };
  await b.pick("a1");
  await b.pass(20);
  expect([stuck.opened, stuck.busy, stuck.turn]).toEqual([["a1"], false, null]);
});

test("picking another account while one is being checked goes to the last pick", async () => {
  const a = picking(null), { c } = a;
  const calls = swaps(a, c);
  a.hooks.asking = async () => { a.hooks.asking = null; await a.pick("a2"); };
  await a.pick("a1");
  await a.pass(4);
  expect([calls.swap, c.chat.account, c.notes]).toEqual([1, "a2", ["This chat moved to Max · a2@x."]]);
  // 원래 계정으로 되돌리면 다시 띄우지 않습니다. 한도로 멈춘 대화는 원래대로 기다립니다.
  const b = picking(null, null), [idle, waits] = b.chats, swapped = b.chats.map(x => swaps(b, x));
  b.api.setAutoSwitch("claude", false);
  b.until.default = START + HOUR;
  waits.submit(null, "hi");
  b.hooks.asking = async id => { if (id === "a1") await b.pick(null); };
  await b.pick("a1");
  await b.pass(6);
  expect([swapped.map(x => x.swap), idle.notes, waits.continueAt]).toEqual([[0, 0], [], START + HOUR + MIN]);
});

test("picking again while the chat reopens sends the cut work once, on the account it ends up with", async () => {
  const cutText = "moved\n\nContinue these subagents from where they stopped with SendMessage instead of starting new ones. Skip any you already continued.\n- Draw (a77)";
  const open = (limited = false) => {
    const a = picking(null), { c } = a;
    swaps(a, c);
    if (limited) {
      a.api.setAutoSwitch("claude", false);
      a.until.default = START + HOUR;
      c.submit(null, "hi");
      c.sent.length = 0;
    }
    c.tasks = [{ id: "a77", kind: "local_agent", description: "Draw" }];
    // 다시 여는 사이에 계정을 또 고릅니다.
    const during = (...ids: string[]) => { c.chat.rejoin = async () => { const id = ids.shift(); setSystemTime(new Date(Date.now() + 5)); if (id) await a.pick(id); }; };
    return { a, c, during };
  };
  const x = open();
  x.during("a2");
  await x.a.pick("a1");
  await x.a.pass(4);
  expect([x.c.chat.account, x.c.sent]).toEqual(["a2", [`a2: ${cutText}`]]);
  // 한도로 멈춘 대화면 이어 하라는 글도 마지막 계정에 한 번만 갑니다.
  const y = open(true);
  y.during("a2");
  await y.a.pick("a1");
  await y.a.pass(4);
  expect([y.c.chat.account, y.c.sent]).toEqual(["a2", [`a2: ${cutText.replace("moved", "continue")}`]]);
  // 또 골랐다가 바로 되돌리면 그 계정에 남아 이어 갑니다.
  const z = open();
  z.during("a2");
  await z.a.pick("a1");
  await z.a.pass(1);
  expect(z.c.sent).toEqual([]);
  await z.a.pick("a1");
  await z.a.pass(3);
  expect([z.c.chat.account, z.c.sent]).toEqual(["a1", [`a1: ${cutText}`]]);
});

test("the cut work waits until the user logs in to an account picked while the chat reopened", async () => {
  const a = picking(null), { c } = a;
  swaps(a, c);
  c.tasks = [{ id: "a77", kind: "local_agent", description: "Draw" }];
  a.loggedOut.add("a2");
  c.checkLogin = async () => { c.loginNeeded = a.loggedOut.has(c.chat.account); };
  // 고른 뒤 바꾸기 직전에 계정이 또 바뀌면, 확인하지 않은 계정으로 옮겨집니다.
  const { swap } = c.chat;
  c.chat.swap = async () => { await a.api.activate("claude", "a2"); return swap(); };
  await a.pick("a1");
  await a.pass(4);
  expect([c.chat.account, c.sent]).toEqual(["a2", []]);
  c.loginNeeded = false;
  await a.pass(2);
  expect(c.sent.length).toBe(1);
});

test("a chat stays busy while the message it is sending is still on its way", async () => {
  const Chat = new Function(`return class { ${method("idle()")} }`)();
  const c = Object.assign(new Chat(), { busy: true, turn: { users: [] }, deferredUsers: [], sending: 1 });
  c.idle();
  expect(c.busy).toBe(true);
  c.sending = 0;
  c.idle();
  expect(c.busy).toBe(false);
  // 보내다 실패해도 셈이 남지 않습니다.
  expect(main).toContain("} finally {\n        this.sending--;\n      }");
});

test("a message passed on to the next turn is answered before the chat moves", async () => {
  // 답이 끝날 무렵 보탠 글은 claude 가 바로 다음 턴으로 엽니다. 그 사이에 바꾸면 그 글의 답이 사라집니다.
  for (const limited of [false, true]) {
    const a = picking(null), { c } = a, calls = swaps(a, c);
    if (limited) c.switchTo = { id: "a1" };
    else await a.pick("a1");
    Object.assign(c, { deferredUsers: ["late"], deferredAt: START });
    await a.pass(3);
    expect(calls.swap).toBe(0);
    c.deferredUsers = [];
    await a.pass(2);
    expect(calls.swap).toBe(1);
  }
  // 5초 안에 새 턴이 열리지 않으면 그 글은 앞 턴이 처리한 것이라 옮깁니다.
  const b = picking(null), calls = swaps(b, b.c);
  Object.assign(b.c, { deferredUsers: ["late"], deferredAt: START });
  await b.pick("a1");
  await b.pass(7);
  expect(calls.swap).toBe(1);
});

test("the cut work survives a restart while the chat waits for a reset", () => {
  const code = new Function("remember", "rememberPrefs", "translate", `return class { ${["save()", "workCut({ id, name, agent = true, reopened = false })", "cutText()"].map(method).join("\n")} }`);
  let kept: any = null;
  const Chat = code((_: string, info: any) => { kept = info && JSON.parse(JSON.stringify(info)); }, () => {}, (x: string) => x);
  const make = () => Object.assign(new Chat(), { pane: "p", busy: false, cut: null, chat: { kind: "claude", saved: () => ({ ...kept, name: "r" }) } });
  const c = make();
  c.workCut({ id: "a77", name: "Draw" });
  c.workCut({ id: "b1", name: "sleep 9", agent: false });
  c.save();
  const again = make();
  new Function("mine", main.match(/this\.cut = mine\?\.cut[^\n]*/)![0]).call(again, kept);
  expect(again.cutText()).toBe(c.cutText());
  expect(again.cut).toBeNull();
  // 보낸 뒤에는 저장한 것도 지웁니다.
  again.save();
  expect(kept.cut).toBeUndefined();
});

test("a list a move couldn't send yet goes out after another message is answered, or after a restart", async () => {
  // 고른 계정이 로그인되지 않아 목록 보내기를 미룬 사이, 대기열이나 사용자의 글이 먼저 답을 받았습니다. 한도로 멈춘 대화면 이어 할 시각만 있습니다.
  for (const waits of ["cutLater", "continueAt"]) {
    const a = picking(null), { c } = a, listed = "Continue these subagents from where they stopped with SendMessage instead of starting new ones. Skip any you already continued.\n- Draw (a77)";
    c.tasks = [{ id: "a77", kind: "local_agent", description: "Draw" }];
    c.takeCut(false);
    c.tasks = [];
    c[waits] = waits === "cutLater" ? true : Date.now() + HOUR;
    c.submit(null, "from the queue");
    const before = c.sent.length;
    await a.pass(3);
    expect([c.sent.slice(before), c.cut, c.continueAt ?? null]).toEqual([[`default: moved\n\n${listed}`], null, null]);
    await a.pass(3);
    expect(c.sent.length).toBe(before + 1);
  }
  const line = [...main.matchAll(/this\.cut = mine\?\.cut[^\n]*|this\.cutLater = Boolean\([^\n]*/g)].map(x => x[0]).join("\n");
  const back = (mine: object, continueAt: number | null = null) => { const c: any = { continueAt }; new Function("mine", line).call(c, mine); return c.cutLater; };
  const cut = { agents: [["a77", "Draw"]], work: [], hc: [] };
  expect([back({ cut: { ...cut, moved: true } }), back({ cut: { ...cut, moved: true } }, 5), back({ cut }), back({})]).toEqual([true, false, false, false]);
});

test("choosing to stay also cancels a move that is waiting for the relay", async () => {
  for (const owed of [false, true]) {
    const a = picking(null), { c } = a;
    const calls = swaps(a, c, "busy");
    if (owed) c.continueAt = START + HOUR;
    await a.pick("a1");
    await a.pass(1);
    c.busy = true;
    c.keepAccount();
    c.busy = false;
    await a.pass(5);
    // 풀리기를 기다리던 대화는 지금 계정에서 그 시각까지 계속 기다립니다.
    expect([calls.swap, c.chat.account, c.sent, c.continueAt]).toEqual([1, null, [], owed ? START + HOUR : null]);
  }
});

test("a chat that attaches in the middle of an empty turn goes idle with it", async () => {
  const claude = await source("claude");
  const Agent = new Function("looksLimited", "limitResetFromText", `return class { ${["host(h)", "placed(tag)", "finish(m)"].map(n => cut(claude, `\n  ${n} {`)).join("\n")} }`)(() => false, () => null);
  const at = (hello: object) => {
    const seen: string[] = [], c = Object.assign(new Agent(), { tools: new Map(), ui: { attached: (busy: boolean) => seen.push(`attached ${busy}`), idle: () => seen.push("idle") } });
    c.host({ type: "hello", state: "working", ...hello });
    c.finish({ type: "result", num_turns: 0, is_error: false, origin: { kind: "task-notification" } });
    return seen;
  };
  expect(at({ owed: false })).toEqual(["attached true", "idle"]);
  expect(at({ owed: true })).toEqual(["attached true"]);
  expect(at({})).toEqual(["attached true"]);
});

// claude(2.1.352 · 2.1.354)가 작업을 알리며 보낸 줄입니다. 가짜 API 서버로 한도 오류를 돌려주고 받아 적은 것에서 시각 · 사용량 칸만 뺐습니다.
// 하위 에이전트가 한도로 멈췄을 때의 summary 에는 이름이 없습니다. 기록 파일의 알림(Agent "이름" failed: …)과 모양이 다릅니다.
const LIMITED = "Agent terminated early due to an API error: You've hit your 5-hour limit · resets 9:01am (Asia/Seoul) (error type rate_limit, HTTP 429, model sent to the API: claude-haiku-5-5)";
const claudeTasks = (await source("claude")).match(/if \(m\.subtype === "task_started"\) \{[\s\S]*?\n        \}\n(?=        return;)/)![0];
const system = new Function("looksLimited", "m", claudeTasks), looksLimited = new Function(`${(await source("common")).match(/function looksLimited[\s\S]*?\n}/)![0]}; return looksLimited;`)();
function claudeSays(c: any) {
  const live = new Map<string, any>();
  const say = (subtype: string, m: object) => system.call({ ui: c, tools: new Map([["use1", { target: "my own sleep" }]]) }, looksLimited, { type: "system", subtype, ...m });
  const list = () => say("background_tasks_changed", { tasks: [...live.values()] });
  return {
    say,
    // 뒤에서 도는 작업은 전체 목록이 시작 알림보다 먼저 옵니다. 목록에는 owned_by_subagent 가 없습니다.
    start(task_id: string, description: string, { type = "local_agent", parent = null as string | null, background = true } = {}) {
      const theirs = parent ? { parent_task_id: parent } : {};
      if (background) { live.set(task_id, { task_id, task_type: type, description, ...theirs }); list(); }
      say("task_started", { task_id, description, is_backgrounded: background, task_type: type, ...theirs, ...(parent && type === "local_bash" ? { owned_by_subagent: true } : {}) });
    },
    fail(task_id: string, error = LIMITED) { this.end(task_id, "failed", error, { error }); },
    end(task_id: string, status: string, summary: string, patch = {}) {
      say("task_updated", { task_id, patch: { status, end_time: 1798668081280, ...patch } });
      say("task_notification", { task_id, status, summary });
      if (live.delete(task_id)) list();
    },
  };
}

test("a subagent stopped by a limit is handed over by its real name, whenever it stops", () => {
  // 턴 중에(뒤에서 돌던 것 · 앞에서 기다리던 것), 턴이 끝난 뒤에, 이어 돌린 뒤에 멈춘 경우입니다.
  const a = picking(null), { c } = a, claude = claudeSays(c);
  c.busy = true;
  claude.start("a1", "Draw the boss");
  claude.start("a2", "Check maps", { background: false });
  claude.fail("a1");
  claude.fail("a2");
  c.busy = false;
  claude.start("a3", "Write the plan");
  claude.fail("a3");
  expect([...c.cut.agents]).toEqual([["a1", "Draw the boss"], ["a2", "Check maps"], ["a3", "Write the plan"]]);
  expect(c.tasks).toEqual([]);
  // SendMessage 로 이어 돌리면 같은 id 로 다시 시작합니다.
  claude.start("a1", "Draw the boss");
  expect([...c.cut.agents.keys()]).toEqual(["a2", "a3"]);
  claude.fail("a1");
  // 이어 연 claude 가 다른 이름으로 다시 알려도 처음 적은 이름을 씁니다.
  c.switching = true;
  claude.say("task_notification", { task_id: "a1", status: "stopped", reason: "unfinished_at_resume", task_type: "local_agent", summary: `Background agent "Resuming agent a1" didn't finish before the previous session ended` });
  expect(c.cutText()).toBe("Continue these subagents from where they stopped with SendMessage instead of starting new ones. Skip any you already continued.\n- Check maps (a2)\n- Write the plan (a3)\n- Draw the boss (a1)");
  // 앱을 다시 켜서 이름을 모르는 하위 에이전트도 빠뜨리지 않습니다.
  claude.fail("a9");
  expect([...c.cut.agents]).toEqual([["a9", "Agent"]]);
});

test("only a limit counts: other failures, stops and commands aren't handed over", () => {
  const a = picking(null), { c } = a, claude = claudeSays(c);
  for (const id of ["a1", "a2"]) claude.start(id, "Check the usage limit");
  claude.start("b1", 'echo "usage limit reached"', { type: "local_bash" });
  claude.fail("a1", "Agent stalled: no progress for 600s (stream watchdog did not recover)");
  claude.end("a2", "completed", "The usage limit reached is 5 hours");
  claude.fail("b1", 'Background command "echo usage limit reached" failed with exit code 1');
  expect([c.cut ?? null, c.tasks]).toEqual([null, []]);
});

test("a subagent cut during a turn that still ends well is kept until the agent has seen the notice", () => {
  const a = picking(null), { c } = a, claude = claudeSays(c), ok = { end: "ok", output: 5 };
  // 앱을 다시 켜서 답하던 중에 붙은 대화는 턴 기록(turn) 없이 일하는 중(busy)이기만 합니다.
  c.busy = true;
  claude.start("a1", "Draw the boss");
  claude.fail("a1");
  // 마지막 답을 받던 턴이라 잘 끝났습니다. 알림은 다음 턴에 들어가고, 그 턴이 한도에 걸립니다.
  c.answered(true, ok);
  c.answered(true, { end: "limit", output: 0 });
  expect(c.continueText()).toContain("- Draw the boss (a1)");
  // 다음 턴도 잘 끝났으면 알림을 받은 것이라 지웁니다. 턴이 끝난 뒤에 멈춘 것은 그다음 턴이 알림을 받습니다.
  for (const during of [true, false]) {
    c.busy = during;
    claude.start("a2", "Check maps");
    claude.fail("a2");
    if (during) c.answered(true, ok);
    expect([...c.cut.agents.keys()]).toEqual(["a2"]);
    c.busy = true;
    c.answered(true, ok);
    expect([c.cut, c.continueText()]).toEqual([null, "continue"]);
  }
});

test("a long name never pushes out the id", () => {
  const a = picking(null), { c } = a, claude = claudeSays(c);
  claude.start("a1", `Draw\n${"the boss ".repeat(40)}`);
  claude.start("a2", "map ".repeat(80));
  claude.start("b1", `sleep 9\nsecond line`, { type: "local_bash" });
  c.takeCut(false);
  const lines = c.cutText().split("\n").filter((l: string) => l.startsWith("- "));
  expect(lines).toEqual(["- Draw (a1)", `- ${"map ".repeat(50)} (a2)`, "- sleep 9"]);
});

test("commands a subagent runs are left to that subagent, unless it isn't being continued", () => {
  const a = picking(null), { c } = a, claude = claudeSays(c);
  claude.start("a1", "Draw the boss");
  claude.start("a2", "Check maps");
  claude.start("b0", "my server", { type: "local_bash" });
  claude.start("b1", "render the boss", { type: "local_bash", parent: "a1" });
  claude.start("b2", "scan maps", { type: "local_bash", parent: "a2" });
  claude.start("b3", "leftover", { type: "local_bash", parent: "gone" });
  claude.start("a3", "A helper of a1", { parent: "a1" });
  // 한도로 먼저 멈춘 하위 에이전트의 명령이 아직 도는 경우입니다.
  claude.fail("a2");
  // 목록에는 없고 시작 알림에만 주인이 있는 명령입니다.
  claude.say("background_tasks_changed", { tasks: ["a1", "b0", "b1", "b2", "b3", "a3", "b4"].map(id => ({ task_id: id, task_type: id[0] === "a" ? "local_agent" : "local_bash", description: id })) });
  claude.say("task_started", { task_id: "b4", description: "b4", is_backgrounded: true, task_type: "local_bash", owned_by_subagent: true });
  c.takeCut(false);
  expect([[...c.cut.agents.keys()].sort(), [...c.cut.work.values()]]).toEqual([["a1", "a2", "a3"], ["my server", "leftover"]]);
});

// claude.js 의 swap 이 중계와 주고받는 것을 봅니다.
test("swapping keeps the relay, saves the account the relay reports, and gives up on old relays", async () => {
  const claude = await source("claude");
  const wrote: any[] = [], kept: any[] = [], stopped: string[] = [];
  let away = false;
  const make = () => {
    const Agent = new Function("activeAccount", "withAccount", "writeProcess", "readProcess", "stopProcess", "launchEnd", "moving", `const end = launchEnd;
      return class { ${["async swap(cx)", "placed(tag)", "replaced(tag)", "host(h)", "saved()", "detach()", "end()", "async pump(pid, cx)"].map(n => cut(claude, `\n  ${n} {`)).join("\n")} }`)(
      () => "a1", (_k: string, argv: string[], id: string) => ["env", `ACCOUNT=${id}`, ...argv], (_pid: number, line: string) => wrote.push(JSON.parse(line)), async () => null, () => {}, (name: string) => stopped.push(name), () => away);
    return Object.assign(new Agent(), { pid: 7, relay: { name: "r", caps: ["allow", "swap"] }, account: null, accountAt: 1, session: "s1", costTotal: 3, turning: false, waiting: new Map(), args: (id: string, relayed: boolean) => ["-p", relayed, "--resume", id], began: 0, initialize() { this.began++; }, ui: { relayed: (x: any) => kept.push(x?.account ?? "default"), attached() {} } });
  };
  const cx = { sleep: () => new Promise(() => {}) };
  const c = make(), left: string[] = [];
  c.waiting.set("herdr-1", { reject: (e: Error) => left.push(e.message) });
  setSystemTime(new Date(START));
  const moved = c.swap(cx), tag = { account: "a1", accountAt: START };
  // 바뀌었다는 답이 오기 전에는 앞 계정으로 둡니다. 그사이 앱을 끄거나 바꾸지 못해도 실제 계정과 어긋나지 않습니다.
  expect([wrote, kept, c.account]).toEqual([[{ herdr: "swap", argv: ["env", "ACCOUNT=a1", "claude", "-p", true, "--resume", "s1"], tag }], [], null]);
  c.host({ type: "swapped", tag });
  expect([await moved, left, c.costTotal, c.relay.name, c.pid, c.account, c.accountAt, kept, c.began]).toEqual([true, ["stopped"], 0, "r", 7, "a1", START, ["a1"], 0]);
  // 중계 쪽에서 턴이 시작됐으면 앞 계정 그대로입니다.
  const busy = make(), waits = busy.swap(cx);
  busy.host({ type: "swap_failed", busy: true });
  expect([await waits, busy.account, busy.accountAt, kept.length]).toEqual(["busy", null, 1, 1]);
  // 바꾸는 사이 앱을 껐다 켠 대화는 중계의 인사에서 지금 계정을 압니다. 그 뒤에 고른 "지금 계정에 남기" 의 시각은 지키고, 바꾼 적이 없는 중계면 그대로 둡니다.
  const back = make();
  back.host({ type: "hello", state: "idle", tag });
  expect([back.account, back.accountAt]).toEqual(["a1", START]);
  back.accountAt = START + MIN;
  back.host({ type: "hello", state: "idle", tag });
  back.host({ type: "hello", state: "idle", tag: null });
  back.host({ type: "hello", state: "idle" });
  expect([back.account, back.accountAt]).toEqual(["a1", START + MIN]);
  // 창을 옮긴 뒤에 바뀌었다는 답을 받은 새 창은, 기다리는 쪽이 없으므로 여기서 계정을 적고 새 claude 와 맞춥니다.
  const taken = make();
  taken.host({ type: "swapped", tag });
  expect([taken.account, taken.began]).toEqual(["a1", 1]);
  // 바꾸는 사이 연결이 끊기면 중계부터 다시 띄우고(false), 다른 창이 중계를 넘겨받아 끊긴 것이면 중계를 끝내지 않습니다(null).
  for (const [moves, answer, relay] of [[false, false, "r"], [true, null, undefined]] as const) {
    const x = make(), done = x.swap(cx);
    away = moves;
    await x.pump(7, null);
    expect([await done, x.relay?.name, stopped]).toEqual([answer, relay, []]);
  }
  away = false;
  // 바꾸는 사이 탭을 닫거나 다른 대화를 열면 null 입니다.
  const closed = make(), gone = closed.swap(cx);
  closed.end();
  expect(await gone).toBe(null);
  // 답이 없으면 포기하고, 옛 중계에는 보내지 않습니다.
  expect(await make().swap({ sleep: async () => {} })).toBe(false);
  const old = make();
  old.relay.caps = ["allow", "answer", "lang"];
  const before = wrote.length;
  expect([await old.swap(cx), wrote.length]).toEqual([false, before]);
});

// 이어 연 claude 가 끊긴 일마다 내는 빈 턴(모델을 부르지 않음)과, 앞 프로세스부터 세는 누계 금액입니다. 실제로 받은 줄의 모양입니다(2.1.354).
test("empty turns after a resume are not counted, and the first cost doesn't include what was spent before", async () => {
  const claude = await source("claude");
  const Agent = new Function("looksLimited", "limitResetFromText", `return class { ${cut(claude, "\n  finish(m) {")} }`)(() => false, () => null);
  const blank = { type: "result", subtype: "success", num_turns: 0, duration_ms: 14, is_error: false, total_cost_usd: 5, origin: { kind: "task-notification" }, usage: { input_tokens: 0, output_tokens: 0 }, model_usage_since_last_result: {} };
  const real = { type: "result", subtype: "success", num_turns: 1, duration_ms: 1500, is_error: false, total_cost_usd: 5.25, usage: { input_tokens: 2, output_tokens: 7 }, model_usage_since_last_result: { a: { costUSD: 0.125 }, b: { costUSD: 0.125 } } };
  const seen: any[] = [];
  const make = (more: object) => Object.assign(new Agent(), { tools: new Map(), turning: true, interrupting: false, costTotal: 0, saved: () => null, contextLater() {}, ui: { settle() {}, notice() {}, relayed() {}, idle: () => seen.push("idle"), done: (s: any) => seen.push([s.end, s.cost]) } }, more);
  // 보낸 글이 있으면 그 답까지 일하는 중으로 두고, 없으면 조용히 쉽니다.
  const asked = make({ owed: true });
  asked.finish(blank);
  asked.finish(blank);
  expect([seen.splice(0), asked.turning]).toEqual([[], true]);
  asked.finish(real);
  expect([seen.splice(0), asked.turning, asked.owed]).toEqual([[["ok", 0.25]], false, false]);
  const alone = make({});
  alone.finish(blank);
  expect([seen.splice(0), alone.turning]).toEqual([["idle"], false]);
  // 알림을 받고 진짜로 답한 턴은 셉니다. 턴별 금액이 없는 옛 claude 는 누계의 차이를 씁니다.
  alone.finish({ ...real, origin: blank.origin });
  const { model_usage_since_last_result: _, ...old } = real;
  make({ costTotal: 5 }).finish(old);
  expect(seen.splice(0)).toEqual([["ok", 0.25], ["ok", 0.25]]);
  const idle = new Function(`return class { ${method("idle()")} }`)().prototype.idle, chat: any = { busy: true, turn: { users: ["later"] }, deferredUsers: ["last"] };
  idle.call(chat);
  expect(chat).toEqual({ busy: false, turn: null, deferredUsers: ["later", "last"] });
});

test("what Herdr sends to continue a chat doesn't become its title", async () => {
  const [common, sessions] = await Promise.all(["common", "sessions"].map(source));
  const title = new Function("translate", `${common.slice(common.indexOf("const CONTINUE_TEXT"), common.indexOf("const TITLE_LINES"))}
    ${common.match(/function firstLine[\s\S]*?\n}/)![0]} ${["sessionTitle", "promptTitle", "firstPrompt"].map(n => sessions.match(new RegExp(`function ${n}\\([\\s\\S]*?\\n}`))![0]).join("\n")} return lines => sessionTitle("id", 0, lines, "").title;`)((x: string) => `번역 ${x}`);
  const last = (text: string) => JSON.stringify({ type: "last-prompt", lastPrompt: text });
  expect(title([last("Fix the login"), last("번역 This chat moved to another account, so its background work stopped.\n\nContinue"), last("The usage limit has reset. Continue from where you stopped.")])).toBe("Fix the login");
  expect(title([last("The usage limit has reset. Continue from where you stopped.")])).toBe("id");
});

test("work a reopened claude couldn't finish keeps its name, and the time of the account survives a restart", async () => {
  const claude = await source("claude"), seen: any[] = [];
  const { say } = claudeSays({ taskEnded() {}, workCut: (x: any) => seen.push(x) });
  // 이어 연 claude 가 끝나지 못했다고 알린 일입니다(2.1.354 가 보낸 모양). 사람이 멈춘 것은 세지 않습니다.
  const stopped = (summary: string, more = {}) => say("task_notification", { task_id: "a5", status: "stopped", summary, ...more });
  stopped('Agent "Draw" was stopped');
  stopped(`Background agent "One "sleep"" didn't finish before the previous session ended`, { reason: "unfinished_at_resume", task_type: "local_agent" });
  stopped("Background shell command didn't finish before the previous session ended", { reason: "unfinished_at_resume", tool_use_id: "use1" });
  expect(seen).toEqual([{ id: "a5", reopened: true, agent: true, name: 'One "sleep"' }, { id: "a5", reopened: true, agent: false, name: "my own sleep" }]);
  const saved = new Function(`return class { ${cut(claude, "\n  saved() {")} }`)().prototype.saved;
  expect(saved.call({ relay: { name: "r", accountAt: 5 }, account: null, accountAt: 9 })).toMatchObject({ name: "r", account: null, accountAt: 9 });
  expect(claude).toContain("if (again) this.accountAt = relay?.accountAt ?? null;");
});

// 이름 바꾸기에 claude 가 내는 줄은 실제로 받은 것의 모양입니다(2.1.354). 예전에는 init 만 보고 일하는 중으로 남아, 다음 글이 대기열에 쌓였습니다.
test("renaming a chat doesn't leave it working, and a turn that starts meanwhile still counts", async () => {
  const claude = await source("claude");
  const Agent = new Function(`${claude.match(/function renameReply[\s\S]*?\n}/)![0]} return class { ${["handle(m)", "woke()", "renameLive(name)"].map(n => cut(claude, `\n  ${n} {`)).join("")} }`)();
  const seen: string[] = [], wrote: any[] = [];
  const c = Object.assign(new Agent(), { pid: 1, turning: false, write: (v: any) => wrote.push(v), assistant: () => seen.push("answer"), finish(this: any) { this.turning = false; seen.push("done"); }, stream() {}, ui: { working: () => seen.push("working"), relayed() {} } });
  const init = { type: "system", subtype: "init", session_id: "s" };
  const say = (model: string, text: string) => ({ type: "assistant", message: { model, content: [{ type: "text", text }] } });
  const renamed = [init, say("<synthetic>", "Session renamed to: 새 이름"), { type: "result", subtype: "success", num_turns: 0, result: "Session renamed to: 새 이름" }];
  c.renameLive("새 이름");
  expect(wrote).toEqual([{ type: "user", message: { role: "user", content: "/rename 새 이름" } }]);
  for (const m of renamed) c.handle(m);
  expect([seen, c.turning, c.silentRename]).toEqual([[], false, false]);
  // 이름 바꾸기의 답을 기다리는 사이 다른 턴(하위 에이전트의 끝남 알림 등)이 먼저 시작돼도 일하는 중이 됩니다.
  c.renameLive("또 다른 이름");
  for (const m of [init, say("claude-opus-5-6", "봤습니다"), { type: "result", subtype: "success", num_turns: 1, result: "봤습니다" }, ...renamed]) c.handle(m);
  expect([seen, c.turning]).toEqual([["working", "answer", "done"], false]);
  // 앞의 이름 바꾸기가 끝나기 전에 또 바꾸면, 그 결과가 온 뒤에 마지막 이름만 보냅니다. 그사이 보낸 글의 턴은 끝나지 않습니다.
  seen.length = wrote.length = 0;
  for (const name of ["하나", "둘", "셋"]) c.renameLive(name);
  for (const m of [...renamed, ...renamed]) c.handle(m);
  expect([wrote.map(x => x.message.content), seen, c.turning, c.silentRename]).toEqual([["/rename 하나", "/rename 셋"], [], false, false]);
});

test("a new name from the list reaches a tab that isn't shown, once, and survives a restart", () => {
  const renames: any = {}, calls: string[] = [];
  const Tab = new Function("renameOf", "short", `return class { ${method("followRename()")} }`)((kind: string, id: string) => renames[`${kind}:${id}`] ?? null, (x: string) => x);
  const tab = (more: object) => Object.assign(new Tab(), { started: true, renamedAt: 10, bornAt: 0, title: "Claude: 옛 이름", chat: { kind: "claude", name: "Claude", session: "s", renameLive: (x: string) => calls.push(x) }, save() { calls.push("save"); }, retitle() { calls.push("retitle"); }, ...more });
  const t = tab({});
  t.followRename();
  renames["claude:s"] = { title: "새 이름", at: 20 };
  // 에이전트에 다 붙기 전에는 기다립니다.
  t.started = false;
  t.followRename();
  expect(calls).toEqual([]);
  t.started = true;
  t.followRename();
  t.followRename();
  expect([t.title, t.renamedAt, calls.splice(0)]).toEqual(["Claude: 새 이름", 20, ["새 이름", "save", "retitle"]]);
  // 바꾼 뒤에 연 탭은 그대로 두고, 예전 버전이 저장한 탭은 제목이 이미 같으면 claude 에 다시 알리지 않습니다.
  tab({ renamedAt: 30 }).followRename();
  expect(calls).toEqual([]);
  tab({ renamedAt: 0, title: "Claude: 새 이름" }).followRename();
  expect(calls.splice(0)).toEqual(["save", "retitle"]);
  tab({ renamedAt: 0 }).followRename();
  expect(calls.splice(0)).toContain("새 이름");
  // 이름을 바꾼 뒤에 띄운 claude 는 기록에서 읽으므로, 터미널에서 또 바꾼 이름을 덮지 않게 알리지 않습니다.
  tab({ bornAt: 30 }).followRename();
  expect(calls.splice(0)).toEqual(["save", "retitle"]);
});
