// HERDR 한국어 판: 사용량 한도를 묻는 간격(defaults/mods/chat/limits.js)을 봅니다.
// 평소 간격 · 오를 때 간격 · Claude 는 자주 묻지 않음 · 실패하면 늘어남 · 대화가 알려 준 값 겹치기 · 계정을 바꾼 때입니다.
// CLI 에 묻는 글(defaults/mods/chat/sessions.js)과, 대화의 한도 알림(claude.js · codex.js)이 넘기는 값도 봅니다.
import { afterEach, expect, setSystemTime, test } from "bun:test";
import { readFile } from "node:fs/promises";

const source = async (name: string) => (await readFile(new URL(`../defaults/mods/chat/${name}.js`, import.meta.url), "utf8")).replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");
const [limits, sessions, claude, codex] = await Promise.all(["limits", "sessions", "claude", "codex"].map(source));
const START = Date.parse("2026-12-28T09:00:00Z");
const SEC = 1000, MIN = 60 * SEC;
afterEach(() => { setSystemTime(); });

type Limit = { label: string; percent: number; resets: number | null };
const at = (label: string, percent: number, resets: number | null = START + 300 * MIN): Limit => ({ label, percent, resets });

// 세 회사에 묻는 함수를 흉내 냅니다. asked 는 물은 순서이고, now 는 회사마다 지금 답할 값(던질 오류)입니다.
function app() {
  const store = new Map<string, any>();
  const asked: string[] = [];
  const now: Record<string, Limit[] | Error> = { claude: [at("Weekly", 40)], codex: [at("5-hour", 10)], antigravity: [at("Weekly", 5)] };
  const active: Record<string, string | null> = {};
  // Antigravity 를 물은 계정입니다(null 은 기본 계정).
  const ids: unknown[] = [];
  const account: Record<string, any> = { claude: { email: "c" }, codex: { email: "x" }, antigravity: { email: "g" } };
  const ask = (kind: string) => async () => { asked.push(kind); const v = now[kind]; if (v instanceof Error) throw v; return v; };
  // 계정 자리에 오류를 두면 확인하지 못한 것입니다(인터넷 끊김 · 시간 초과).
  const who = (kind: string) => { if (account[kind] instanceof Error) throw account[kind]; return account[kind]; };
  const values: Record<string, unknown> = {
    shared: (k: string) => store.get(k) ?? null,
    setShared: (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); },
    activeAccount: (kind: string) => active[kind] ?? null,
    checkTargets: async () => {}, installed: () => true,
    claudeAccount: async () => who("claude"), claudeUsage: ask("claude"),
    codexAccount: async (_id: unknown, o: { limits: boolean }) => {
      who("codex");
      if (!o.limits) return { ...account.codex, usage: [] };
      return ask("codex")().then(usage => ({ ...account.codex, usage }), () => ({ ...account.codex, usage: [], limitsFailed: true }));
    },
    codexUsage: ask("codex"),
    antigravityAccount: async (id: unknown) => { ids.push(id); return who("antigravity"); }, antigravityUsage: (id: unknown) => { ids.push(id); return ask("antigravity")(); },
  };
  const names = Object.keys(values);
  const api = new Function(...names, `${limits}; return { readLimits, pushLimits, movedAccount, mergeLimits, waitMs, state };`)(...names.map(n => values[n]));
  // 화면처럼 5초마다 부르며 seconds 만큼 흐르게 하고, 그동안 물은 수를 회사마다 돌려줍니다.
  let clock = START;
  setSystemTime(new Date(clock));
  const pass = async (seconds: number, each: (s: number) => void = () => {}) => {
    asked.length = 0;
    for (let s = 5; s <= seconds; s += 5) {
      clock += 5 * SEC;
      setSystemTime(new Date(clock));
      each(s);
      await api.readLimits();
    }
    return Object.fromEntries(["claude", "codex", "antigravity"].map(k => [k, asked.filter(a => a === k).length]));
  };
  const usage = (kind: string) => store.get("chat.accounts").usage[kind].map((u: Limit) => u.percent);
  return { api, store, asked, ids, now, active, account, pass, usage };
}

test("asks all three once at first, then every minute, and Claude every five minutes", async () => {
  const a = app();
  await a.api.readLimits();
  expect(a.asked.sort()).toEqual(["antigravity", "claude", "codex"]);
  expect([a.usage("claude"), a.usage("codex"), a.usage("antigravity")]).toEqual([[40], [10], [5]]);
  expect(a.store.get("chat.accounts").accounts.claude).toEqual({ email: "c" });
  expect(await a.pass(600)).toEqual({ claude: 2, codex: 10, antigravity: 10 });
});

test("asks every 15 seconds while a value rises, and goes back a minute after the last rise", async () => {
  const a = app();
  await a.api.readLimits();
  let percent = 10;
  // 10초마다 1% 씩 오르는 5분입니다. Claude 는 오르는 중에도 자주 묻지 않습니다.
  const rising = await a.pass(300, s => { if (s % 10 === 0) { percent++; a.now.codex = [at("5-hour", percent)]; a.now.claude = [at("Weekly", percent)]; } });
  expect(rising.codex).toBeGreaterThanOrEqual(16);
  expect(rising.codex).toBeLessThanOrEqual(20);
  expect(rising.claude).toBe(1);
  expect(rising.antigravity).toBe(5);
  expect(a.usage("codex")[0]).toBeGreaterThanOrEqual(percent - 2);
  await a.pass(90);
  expect((await a.pass(300)).codex).toBe(5);
});

test("a limit that slowly refills is not a rising one: the questions stay a minute apart", async () => {
  const a = app();
  a.now.antigravity = [at("5-hour Gemini", 5.14)];
  await a.api.readLimits();
  let percent = 5.14;
  const refilling = await a.pass(300, () => { percent -= 0.02; a.now.antigravity = [at("5-hour Gemini", percent)]; });
  expect(refilling.antigravity).toBe(5);
  expect(a.usage("antigravity")[0]).toBeLessThan(4.3);
});

test("a failed question keeps the last value and waits twice as long each time, up to 30 minutes", async () => {
  const a = app();
  await a.api.readLimits();
  a.now.codex = new Error("429");
  a.now.claude = new Error("429");
  // 1분 뒤 첫 실패 → 2분 → 4분 → 8분 → 16분. Claude 는 5분 뒤 → 10분 → 20분입니다.
  const hour = await a.pass(3600);
  expect(hour.codex).toBeLessThanOrEqual(6);
  expect(hour.claude).toBeLessThanOrEqual(4);
  expect([a.usage("codex"), a.usage("claude")]).toEqual([[10], [40]]);
  expect(a.api.waitMs("codex", { fails: 20, rose: 0, pushed: 0 }, START)).toBe(30 * MIN);
  a.now.codex = [at("5-hour", 12)];
  await a.pass(1800);
  expect(a.usage("codex")).toEqual([12]);
  expect(a.api.state.codex.fails).toBe(0);
});

test("the refresh button asks right away, but not again within 10 seconds", async () => {
  const a = app();
  await a.api.readLimits();
  await a.pass(15);
  a.now.claude = [at("Weekly", 44)];
  await a.api.readLimits({ force: true });
  expect(a.asked.sort()).toEqual(["antigravity", "claude", "codex"]);
  expect(a.usage("claude")).toEqual([44]);
  expect(a.api.readLimits({ force: true })).toBeNull();
});

test("a switched account is read even while another question is running, and the old account's answer is dropped", async () => {
  const a = app();
  await a.api.readLimits();
  await a.pass(300);
  setSystemTime(new Date(START + 700 * SEC));
  const old = a.api.readLimits({ force: true });
  await Promise.resolve();
  a.active.claude = "second";
  a.account.claude = { email: "second" };
  a.now.claude = [at("Weekly", 3)];
  a.store.set("chat.accounts-changed", START + 700 * SEC);
  await Promise.all([old, a.api.readLimits()]);
  expect(a.usage("claude")).toEqual([3]);
  expect(a.store.get("chat.accounts").accounts.claude).toEqual({ email: "second" });
});

test("Antigravity is asked about the account chats use, and the old account's answer is dropped", async () => {
  const a = app();
  await a.api.readLimits();
  expect(a.ids).toEqual([null, null]);
  await a.pass(300);
  a.ids.length = 0;
  setSystemTime(new Date(START + 700 * SEC));
  const old = a.api.readLimits({ force: true });
  await Promise.resolve();
  a.active.antigravity = "a1";
  a.account.antigravity = { email: "second" };
  a.now.antigravity = [at("Weekly", 3)];
  a.store.set("chat.accounts-changed", START + 700 * SEC);
  await Promise.all([old, a.api.readLimits()]);
  expect(a.ids.slice(-2)).toEqual(["a1", "a1"]);
  expect([a.usage("antigravity"), a.store.get("chat.accounts").accounts.antigravity]).toEqual([[3], { email: "second" }]);
});

test("an agent that is not logged in is only checked for a login", async () => {
  const a = app();
  a.account.antigravity = { none: true };
  a.account.codex = { none: true };
  await a.api.readLimits();
  expect(await a.pass(290)).toEqual({ claude: 0, codex: 0, antigravity: 0 });
  expect(a.usage("codex")).toEqual([]);
  a.account.antigravity = { email: "g" };
  expect((await a.pass(60)).antigravity).toBeGreaterThanOrEqual(1);
});

// 2026-12-29: 인터넷이 9분쯤 끊긴 동안 Antigravity 가 "로그인 안 됨" 으로 바뀌고 사용량이 비었습니다.
test("an account that cannot be checked while offline keeps the known login and usage", async () => {
  const a = app();
  await a.api.readLimits();
  const known = structuredClone(a.store.get("chat.accounts"));
  for (const k of ["claude", "codex", "antigravity"]) { a.account[k] = new Error("offline"); a.now[k] = new Error("offline"); }
  await a.pass(600);
  expect(a.store.get("chat.accounts").accounts).toEqual(known.accounts);
  expect(a.store.get("chat.accounts").usage).toEqual(known.usage);
  // 끊긴 동안 로그아웃했으면, 답을 받은 때 로그인 안 됨으로 바뀝니다.
  a.account.antigravity = { none: true };
  await a.pass(300);
  expect(a.store.get("chat.accounts").accounts.antigravity).toEqual({ none: true });
  expect(a.usage("antigravity")).toEqual([]);
});

test("right after switching accounts, a failed check does not show the previous account", async () => {
  const a = app();
  await a.api.readLimits();
  await a.pass(15);
  a.active.claude = "second";
  a.account.claude = new Error("offline");
  a.now.claude = new Error("offline");
  a.api.movedAccount("claude");
  await a.api.readLimits();
  expect(a.store.get("chat.accounts").accounts.claude).toEqual({ failed: true });
  expect(a.usage("claude")).toEqual([]);
  a.account.claude = { email: "second" };
  await a.pass(300);
  expect(a.store.get("chat.accounts").accounts.claude).toEqual({ email: "second" });
});

test("a limit that comes with a chat's reply shows at once and slows the questions down", async () => {
  const a = app();
  a.now.claude = [at("Weekly", 40), at("Weekly Fable", 7)];
  await a.api.readLimits();
  a.api.pushLimits("claude", null, [at("Weekly", 41)]);
  expect(a.usage("claude")).toEqual([41, 7]);
  // 다른 계정의 대화가 알려 준 값은 쓰지 않습니다.
  a.api.pushLimits("claude", "other", [at("Weekly", 90)]);
  expect(a.usage("claude")).toEqual([41, 7]);
  // 대화가 계속 알려 주는 동안 Codex 에는 평소 간격으로만 묻습니다.
  let percent = 10;
  const chatting = await a.pass(300, s => { if (s % 10 === 0) { percent++; a.now.codex = [at("5-hour", percent)]; a.api.pushLimits("codex", null, a.now.codex); } });
  expect(chatting.codex).toBe(5);
  expect(a.usage("codex")).toEqual([percent]);
});

test("a late notice with a lower value or from a past window is ignored, and a new window replaces the old", () => {
  const { mergeLimits } = app().api;
  const before = [at("5-hour", 50), at("Weekly", 20)];
  expect(mergeLimits(before, [at("5-hour", 49)])).toBeNull();
  expect(mergeLimits(before, [at("5-hour", 99, START)])).toBeNull();
  expect(mergeLimits(before, [at("5-hour", 2, START + 600 * MIN)])).toEqual([at("5-hour", 2, START + 600 * MIN), at("Weekly", 20)]);
  expect(mergeLimits([at("Weekly", 20)], [at("5-hour", 1)])).toEqual([at("5-hour", 1), at("Weekly", 20)]);
});

// CLI 한 번을 흉내 냅니다. answer 는 받은 줄(JSON)마다 돌려줄 답들입니다.
function cli(answer: (m: any) => unknown[]) {
  const sent: any[] = [], replies: string[] = [];
  const values: Record<string, unknown> = {
    home: () => "/home/me", splitEnv: (argv: string[]) => ({ command: argv[0], args: argv.slice(1), env: {} }), withAccount: (_k: string, argv: string[]) => argv,
    startProcess: () => 1, stopProcess: () => null, readProcess: async () => replies.shift() ?? null,
    writeProcess: (_p: number, line: string) => { const m = JSON.parse(line); sent.push(m); replies.push(...answer(m).map(r => JSON.stringify(r))); return true; },
  };
  const names = Object.keys(values);
  const api = new Function(...names, `${sessions}; return { claudeFacts, claudeUsage, codexUsage, codexAccount };`)(...names.map(n => values[n]));
  return { api, sent };
}
const reply = (m: any, response: unknown) => ({ type: "control_response", response: { request_id: m.request_id, subtype: "success", response } });
const weekly = { rate_limits_available: true, rate_limits: { limits: [{ kind: "weekly_all", percent: 43, resets_at: "2027-01-01T06:00:00Z" }] } };

test("Claude is asked without the usage analysis, and again with it when the CLI refuses that", async () => {
  const init = (m: any) => reply(m, { models: [{ value: "opus" }] });
  const plain = cli(m => [m.request.subtype === "initialize" ? init(m) : reply(m, weekly)]);
  expect(await plain.api.claudeUsage()).toEqual([{ label: "Weekly", percent: 43, resets: Date.parse("2027-01-01T06:00:00Z") }]);
  expect(plain.sent.map(m => m.request)).toEqual([{ subtype: "initialize" }, { subtype: "get_usage", skip_behaviors: true }]);
  const old = cli(m => [m.request.subtype === "initialize" ? init(m) : m.request.skip_behaviors ? { type: "control_response", response: { request_id: m.request_id, subtype: "error", error: "unknown" } } : reply(m, weekly)]);
  expect((await old.api.claudeUsage())[0].percent).toBe(43);
  // 서버가 한도를 안 준 것(429)은 실패이고, 모델 목록은 남습니다.
  const busy = cli(m => [m.request.subtype === "initialize" ? init(m) : reply(m, { rate_limits_available: true, rate_limits: null })]);
  await expect(busy.api.claudeUsage()).rejects.toThrow("claude get_usage: no answer");
  const facts = await cli(m => [m.request.subtype === "initialize" ? init(m) : reply(m, { rate_limits_available: true, rate_limits: null })]).api.claudeFacts();
  expect([facts.usage, facts.models.length]).toEqual([null, 1]);
  // Team 계정의 5시간 한도(session)는 대화가 알려 주는 5-hour 와 같은 이름이라야 한 줄로 겹칩니다.
  const team = cli(m => [m.request.subtype === "initialize" ? init(m) : reply(m, { rate_limits_available: true, rate_limits: { limits: [{ kind: "session", percent: 16, resets_at: null }, { kind: "weekly_all", percent: 3, resets_at: null }] } })]);
  expect((await team.api.claudeUsage()).map((u: Limit) => [u.label, u.percent])).toEqual([["5-hour", 16], ["Weekly", 3]]);
  // 모델만 물으면 사용량 주소를 부르지 않습니다. 한도가 없는 계정(API 키)은 빈 목록입니다.
  const models = cli(m => [init(m)]);
  expect((await models.api.claudeFacts(undefined, { limits: false })).models.length).toBe(1);
  expect(models.sent.length).toBe(1);
  expect(await cli(m => [m.request.subtype === "initialize" ? init(m) : reply(m, { rate_limits_available: false })]).api.claudeUsage()).toEqual([]);
});

test("Codex limits alone, and a refused limit question is not an empty limit", async () => {
  const rateLimits = { primary: { usedPercent: 84, windowDurationMins: 300, resetsAt: 1798435000 }, secondary: { usedPercent: 13, windowDurationMins: 10080, resetsAt: null } };
  const good = cli(m => (m.id === 3 ? [{ id: 3, result: { rateLimits } }] : []));
  expect(await good.api.codexUsage()).toEqual([{ label: "5-hour", percent: 84, resets: 1798435000000 }, { label: "Weekly", percent: 13, resets: null }]);
  const bad = (m: any) => (m.id === 2 ? [{ id: 2, result: { account: { type: "chatgpt", email: "x", planType: "team" } } }] : m.id === 3 ? [{ id: 3, error: { message: "429" } }] : m.id === 4 ? [{ id: 4, result: { data: [] } }] : []);
  await expect(cli(bad).api.codexUsage()).rejects.toThrow("429");
  expect((await cli(bad).api.codexAccount()).limitsFailed).toBe(true);
  const who = cli(bad);
  expect((await who.api.codexAccount(undefined, { limits: false })).limitsFailed).toBeUndefined();
  expect(who.sent.some(m => m.id === 3)).toBe(false);
});

// 어댑터의 줄 처리에서 한도 알림 부분만 떼어 돌립니다.
const branch = (text: string, name: string) => {
  const from = text.indexOf(`case "${name}": {`);
  return text.slice(text.indexOf("{", from) + 1, text.indexOf("\n        return;", from));
};
test("both chat adapters hand over the limits that came with a reply", () => {
  let got: unknown = null;
  const self = () => ({ ui: { accountLimits: (list: unknown) => { got = list; } } });
  new Function("m", branch(claude, "rate_limit_event")).call(self(), { rate_limit_info: { status: "allowed", unifiedWindows: { seven_day: { utilization: 0.43, resetsAt: 1798783200, status: "allowed" } } } });
  expect(got).toEqual([{ label: "Weekly", percent: 43, resets: 1798783200000 }]);
  const codexLimits = new Function(`${sessions.slice(sessions.indexOf("function codexLimits(rl)"), sessions.indexOf("\n}\n", sessions.indexOf("function codexLimits(rl)")) + 2)}; return codexLimits;`)();
  const run = (rateLimits: unknown) => { got = null; new Function("p", "codexLimits", branch(codex, "account/rateLimits/updated")).call(self(), { rateLimits }, codexLimits); return got; };
  expect(run({ limitId: "codex", primary: { usedPercent: 85, windowDurationMins: 300, resetsAt: 1798435000 }, secondary: null })).toEqual([{ label: "5-hour", percent: 85, resets: 1798435000000 }]);
  expect(run({ limitId: "codex_other", primary: { usedPercent: 85, windowDurationMins: 300, resetsAt: 1 } })).toBeNull();
});

test("moving to another account at a limit drops the old account's usage and reads the new one", async () => {
  const a = app();
  a.now.claude = [at("5-hour", 100), at("Weekly", 14)];
  await a.api.readLimits();
  a.active.claude = "a1";
  a.api.movedAccount("claude");
  expect([a.usage("claude"), a.usage("codex")]).toEqual([[], [10]]);
  // 대화 목록이 닫혀 있어도 새 계정의 대화가 알려 준 낮은 값이 들어갑니다.
  a.api.pushLimits("claude", "a1", [at("5-hour", 15, START + 200 * MIN)]);
  expect(a.usage("claude")).toEqual([15]);
  a.now.claude = [at("5-hour", 16, START + 200 * MIN), at("Weekly", 3)];
  a.asked.length = 0;
  await a.api.readLimits();
  expect(a.asked).toContain("claude");
  expect(a.usage("claude")).toEqual([16, 3]);
});
