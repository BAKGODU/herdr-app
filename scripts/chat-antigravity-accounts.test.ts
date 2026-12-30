// HERDR 한국어 판: Antigravity 계정 여러 개입니다(defaults/mods/chat/accounts.js · antigravity.js · sessions.js).
// 계정 폴더 만들기 · 전용 키체인 · 원래 홈 폴더로 되돌리기는 실제 셸로 돌리고, 키체인 명령(security)만 가짜로 바꿉니다.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const source = async (name: string) => (await readFile(new URL(`../defaults/mods/chat/${name}.js`, import.meta.url), "utf8")).replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");
const [accounts, common, sessions, antigravity] = await Promise.all(["accounts", "common", "sessions", "antigravity"].map(source));
const mac = process.platform !== "win32" && existsSync("/bin/zsh") ? test : test.skip;

let root = "", real = "";
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "agy-accounts-")));
  real = join(root, "it's home");
  mkdirSync(join(real, ".gemini/antigravity-cli/conversations"), { recursive: true });
  mkdirSync(join(real, ".gemini/config/skills"), { recursive: true });
  writeFileSync(join(real, ".gemini/antigravity-cli/settings.json"), "{}");
  writeFileSync(join(real, ".zshenv"), "export FROM_ZSHENV=yes\n");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

// 앱의 프로그램 띄우기를 흉내 냅니다. 띄운 명령 줄은 runs 에 남깁니다.
// security 는 받은 명령을 HOME 폴더의 security.log 에 적고, find 는 적어 둔 암호를 돌려줍니다. unlock 은 broken 파일이 있으면 실패합니다.
function app(platform = "macos", wait = "sleep 60; kill") {
  const store = new Map<string, any>(), runs: string[] = [];
  const fake = join(root, "security");
  writeFileSync(fake, `#!/bin/sh
case "$1" in
  -i) while IFS= read -r line; do
        printf '%s\\n' "$line" >> "$HOME/security.log"
        case "$line" in
          add-generic-password*) printf '%s' "$line" | sed 's/.*-w "\\([^"]*\\)".*/\\1/' > "${root}/secret" ;;
          unlock-keychain*) [ ! -f "${root}/stuck" ] || exec sleep 20
            [ ! -f "${root}/broken" ] || echo "security: SecKeychainUnlock: The user name or passphrase you entered is not correct." >&2 ;;
        esac
      done ;;
  find-generic-password) [ -f "${root}/secret" ] && cat "${root}/secret" && echo ;;
  delete-generic-password) rm -f "${root}/secret" ;;
esac
`, { mode: 0o755 });
  const procs = new Map<number, any>();
  const env = (more: Record<string, string> = {}) => ({ PATH: "/usr/bin:/bin", HOME: real, ...more });
  const values: Record<string, unknown> = {
    appHome: () => join(root, "app"), home: () => real, window: () => ({ platform }), translate: (s: string) => s,
    shared: (k: string) => store.get(k) ?? null,
    setShared: (k: string, v: unknown) => { store.set(k, v == null ? null : JSON.parse(JSON.stringify(v))); },
    writeTextFile: async (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); },
    removeFile: async (path: string) => rmSync(path, { recursive: true }),
    exec: async (cmd: string, args: string[], o: any = {}) => {
      runs.push([cmd, ...args].join(" "));
      const p = Bun.spawnSync([cmd, ...args], { env: env(o.env), cwd: o.cwd });
      return { code: p.exitCode, stdout: p.stdout.toString(), stderr: p.stderr.toString() };
    },
    startProcess: (cmd: string, args: string[], o: any = {}) => {
      runs.push([cmd, ...args].join(" "));
      const p = Bun.spawn([cmd, ...args], { env: env(o.env), cwd: o.cwd, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
      procs.set(p.pid, { p });
      return p.pid;
    },
    writeProcess: (pid: number, line: string) => { const { p } = procs.get(pid); p.stdin.write(`${line}\n`); p.stdin.flush(); },
    readProcess: async (pid: number) => { const x = procs.get(pid); x.out ??= (await new Response(x.p.stdout).text()).split("\n").filter(Boolean); return x.out.shift() ?? null; },
    stopProcess: (pid: number) => procs.get(pid).p.kill(),
  };
  const names = Object.keys(values);
  const load = () => new Function(...names, `${accounts.replaceAll("/usr/bin/security", fake).replace("sleep 60; kill", wait)}; return { createAccount, removeAccount, rememberAccount, activate, activeAccount, ready, withAccount, splitEnv, agyFacts, setAgyFacts, manyAccounts };`)(...names.map(n => values[n]));
  return { api: load(), load, store, runs, secret: () => readFileSync(join(root, "secret"), "utf8").trim() };
}

mac("an added Antigravity account gets its own folder and keychain, and shares the chats", async () => {
  const { api, runs, secret, store } = app();
  const id = await api.createAccount("antigravity");
  const dir = join(root, "app/accounts/antigravity", id);
  // 로그인이 들어갈 폴더라 다른 사용자는 못 봅니다.
  expect(statSync(join(dir, ".gemini")).mode & 0o777).toBe(0o700);
  for (const name of [".gemini/antigravity-cli/conversations", ".gemini/antigravity-cli/brain", ".gemini/antigravity-cli/conversation_summaries.db", ".gemini/antigravity-cli/settings.json", ".gemini/config"]) {
    expect(readlinkSync(join(dir, name))).toBe(join(real, name));
  }
  // 원래 폴더에 없는 설정은 링크하지 않습니다.
  expect([existsSync(join(dir, ".npmrc")), existsSync(join(dir, ".gemini/GEMINI.md"))]).toEqual([false, false]);
  // 암호는 명령 줄에 나오지 않고, 키체인 설정은 그 폴더 안에서만 바꿉니다.
  expect(secret()).toMatch(/^[0-9a-f]{48}$/);
  expect(runs.join("\n")).not.toContain(secret());
  const chain = `"${dir}/Library/Keychains/agy.keychain-db"`;
  expect(readFileSync(join(dir, "security.log"), "utf8").trim().split("\n")).toEqual([`create-keychain -p "${secret()}" ${chain}`, `list-keychains -d user -s ${chain}`, `default-keychain -d user -s ${chain}`, `set-keychain-settings ${chain}`]);
  expect(readFileSync(join(real, "security.log"), "utf8").trim()).toBe(`add-generic-password -U -s "Herdr Antigravity account" -a "${id}" -w "${secret()}"`);
  // 지우면 폴더 · 암호 · 모델 목록이 없어지고, 링크한 원본은 남습니다.
  api.rememberAccount("antigravity", id);
  await api.activate("antigravity", id);
  api.setAgyFacts(id, { plan: "Free", models: [] });
  await api.removeAccount("antigravity", id);
  expect([existsSync(dir), existsSync(join(root, "secret")), api.activeAccount("antigravity"), store.get("chat.antigravity-models").accounts]).toEqual([false, false, null, {}]);
  expect(existsSync(join(real, ".gemini/config/skills"))).toBe(true);
});

mac("commands agy runs get the user's own home folder back, but agy itself keeps the account's", async () => {
  const { api } = app();
  const id = await api.createAccount("antigravity");
  const { env } = api.splitEnv(api.withAccount("antigravity", ["agy", "acp"], id));
  const run = (...cmd: string[]) => Bun.spawnSync(cmd, { env: { PATH: "/usr/bin:/bin", ...env } }).stdout.toString().trim();
  const dir = join(root, "app/accounts/antigravity", id);
  expect(run("/bin/zsh", "-c", 'echo "$HOME|$FROM_ZSHENV|$BASH_ENV"')).toBe(`${real}|yes|`);
  expect(run("/bin/bash", "-c", 'echo "$HOME|$BASH_ENV"')).toBe(`${real}|`);
  // zsh 설정 폴더(ZDOTDIR)를 따로 정해 둔 사용자도 같고, 명령은 그 폴더를 다시 봅니다.
  writeFileSync(join(real, ".zshenv"), `export ZDOTDIR="${real}/zsh"\n`);
  expect(run("/usr/bin/env", `ZDOTDIR=${env.ZDOTDIR}`, "/bin/zsh", "-c", 'echo "$HOME|$ZDOTDIR"')).toBe(`${real}|${real}/zsh`);
  expect(run("/bin/bash", "-c", 'echo "$HOME|$ZDOTDIR"')).toBe(`${real}|`);
  // Homebrew 의 agy 는 bash 스크립트입니다. 스크립트로 도는 bash 는 계정 폴더를 그대로 봅니다.
  writeFileSync(join(root, "agy"), '#!/bin/bash\necho "$HOME"\n', { mode: 0o755 });
  expect(run(join(root, "agy"))).toBe(dir);
});

mac("the keychain is unlocked once per app start, and tried again after a failure", async () => {
  const a = app();
  const id = await a.api.createAccount("antigravity");
  const log = join(root, "app/accounts/antigravity", id, "security.log");
  const unlocks = () => readFileSync(log, "utf8").split("\n").filter(l => l.startsWith("unlock-keychain")).length;
  // 앱을 다시 켠 것처럼 새로 부릅니다.
  const again = a.load();
  rmSync(join(root, "app/accounts/antigravity", id, ".gemini/config"));
  await Promise.all([again.ready("antigravity", id), again.ready("antigravity", id)]);
  await again.ready("antigravity", id);
  expect(unlocks()).toBe(1);
  // 빠진 링크는 그때 채웁니다.
  expect(lstatSync(join(root, "app/accounts/antigravity", id, ".gemini/config")).isSymbolicLink()).toBe(true);
  const third = a.load();
  writeFileSync(join(root, "broken"), "");
  await expect(third.ready("antigravity", id)).rejects.toThrow("not correct");
  rmSync(join(root, "broken"));
  await third.ready("antigravity", id);
  expect(unlocks()).toBe(3);
  rmSync(join(root, "secret"));
  await expect(a.load().ready("antigravity", id)).rejects.toThrow("The keychain entry for this account is missing");
  // 기본 계정 · 다른 에이전트는 할 일이 없습니다.
  const before = a.runs.length;
  await a.api.ready("antigravity", null);
  await a.api.ready("claude", "x");
  expect(a.runs.length).toBe(before);
});

mac("several windows can open the same account at once", async () => {
  const a = app();
  const id = await a.api.createAccount("antigravity"), dir = join(root, "app/accounts/antigravity", id);
  const fill = accounts.slice(accounts.indexOf("const AGY_FOLDER = `") + 20, accounts.indexOf("`;", accounts.indexOf("const AGY_FOLDER = `")));
  const script = new Function(`return \`${fill}\``)();
  for (let i = 0; i < 5; i++) {
    for (const n of ["brain", "conversations", "conversation_summaries.db"]) rmSync(join(dir, ".gemini/antigravity-cli", n), { force: true });
    const all = Array.from({ length: 8 }, () => Bun.spawn(["/bin/sh", "-c", script, "sh", real, dir, "zsh", "bash"], { stdout: "ignore", stderr: "ignore" }));
    expect(await Promise.all(all.map(p => p.exited))).toEqual(all.map(() => 0));
  }
  // 링크 안에 또 링크를 만들지 않고, 쓰다 만 파일도 남기지 않습니다.
  expect(readdirSync(join(real, ".gemini/antigravity-cli/brain"))).toEqual([]);
  expect(readdirSync(dir).filter(n => /env\./.test(n))).toEqual([]);
  expect(readFileSync(join(dir, ".zshenv"), "utf8")).toBe("zsh");
});

mac("a keychain command that never answers ends with an error", async () => {
  const a = app("macos", "sleep 1; kill");
  const id = await a.api.createAccount("antigravity");
  writeFileSync(join(root, "stuck"), "");
  await expect(a.load().ready("antigravity", id)).rejects.toThrow("no answer");
});

mac("removing an account while it is being opened leaves no folder", async () => {
  const a = app();
  const id = await a.api.createAccount("antigravity"), again = a.load();
  const opening = again.ready("antigravity", id).catch(() => {});
  await again.removeAccount("antigravity", id);
  await opening;
  expect(existsSync(join(root, "app/accounts/antigravity", id))).toBe(false);
});

mac("an account that can't be made leaves nothing behind", async () => {
  const a = app();
  rmSync(join(real, ".gemini"), { recursive: true });
  writeFileSync(join(real, ".gemini"), "not a folder");
  await expect(a.api.createAccount("antigravity")).rejects.toThrow();
  expect(existsSync(join(root, "app/accounts/antigravity")) ? [...new Bun.Glob("*/.herdr-account").scanSync({ cwd: join(root, "app/accounts/antigravity"), dot: true })] : []).toEqual([]);
});

test("only macOS keeps several Antigravity accounts, and the default one starts agy as before", () => {
  const { api } = app("windows");
  expect([api.manyAccounts("antigravity"), api.manyAccounts("claude"), app().api.manyAccounts("antigravity")]).toEqual([false, true, true]);
  expect(api.withAccount("antigravity", ["agy", "acp"], null)).toEqual(["agy", "acp"]);
});

test("each account keeps its own plan and models, and the default one's stay where the model list reads them", () => {
  const { api, store } = app();
  api.setAgyFacts(null, { at: 1, models: ["neon"], plan: "Pro" });
  api.setAgyFacts("a1", { at: 2, models: ["helium"], plan: "Free" });
  api.setAgyFacts("a1", { plan: null });
  api.setAgyFacts(null, { at: 3, models: ["neon", "carbon"], plan: "Pro" });
  expect(store.get("chat.antigravity-models")).toEqual({ at: 3, models: ["neon", "carbon"], plan: "Pro", accounts: { a1: { at: 2, models: ["helium"], plan: null } } });
  expect([api.agyFacts(null).plan, api.agyFacts("a1").models, api.agyFacts("a2")]).toEqual(["Pro", ["helium"], null]);
});

// sessions.js 가 agy 를 부르는 명령을 봅니다.
test("account, usage and login questions go to the account they are about", async () => {
  const calls: string[] = [], facts: any[] = [];
  let email = "old@example.com";
  const values: Record<string, unknown> = {
    home: () => "/home/me", activeAccount: () => "a1", ready: async (_kind: string, id: unknown) => { calls.push(`ready ${id}`); },
    withAccount: (_kind: string, argv: string[], id: unknown = "a1") => (id ? ["env", `HOME=/acct/${id}`, ...argv] : argv),
    splitEnv: (argv: string[]) => (argv[0] === "env" ? { command: argv[2], args: argv.slice(3), env: { HOME: argv[1].slice(5) } } : { command: argv[0], args: argv.slice(1), env: {} }),
    agyFacts: (id: unknown) => ({ plan: id === undefined ? "Active" : id === null ? "Default" : `Plan ${id}` }), setAgyFacts: (...a: any[]) => facts.push(a),
    exec: async (cmd: string, args: string[], o: any) => {
      calls.push(`${o.env.HOME ?? "-"} ${cmd} ${args.join(" ")}`);
      return args[0] === "usage" ? { code: 0, stdout: JSON.stringify({ command: { data: { groups: [{ name: "Gemini Models", buckets: [{ window: "weekly", remaining_fraction: 0.5 }] }] } } }) } : { code: 0, stdout: `Signed in as ${email} (Google OAuth).` };
    },
    startProcess: (cmd: string, args: string[], o: any) => { calls.push(`${o.env.HOME ?? "-"} ${cmd} ${args.join(" ")}`); email = "new@example.com"; return 7; },
    readProcess: async () => null, processErrors: () => "", stopProcess: () => {},
  };
  const names = Object.keys(values);
  const api = new Function(...names, `${common}\n${sessions}; return { antigravityAccount, antigravityUsage, antigravityLogin };`)(...names.map(n => values[n]));
  expect((await api.antigravityAccount()).plan).toBe("Active");
  expect((await api.antigravityAccount(null)).plan).toBe("Default");
  expect((await api.antigravityUsage("a2"))[0].percent).toBe(50);
  expect(calls.filter(c => !c.startsWith("ready"))).toEqual(["/acct/a1 agy login --status", "- agy login --status", "/acct/a2 agy usage --json"]);
  calls.length = 0;
  expect(await api.antigravityLogin("a2").done).toEqual({ ok: true, error: null });
  // 전용 키체인을 먼저 열고 부릅니다.
  expect(calls).toEqual(["ready a2", "/acct/a2 agy login --status", "ready a2", "/acct/a2 agy login", "ready a2", "/acct/a2 agy login --status"]);
  expect(facts).toEqual([["a2", { plan: null }]]);
});

// 대화 탭의 어댑터입니다. usage 는 `agy usage` 가 돌려줄 한도입니다.
function chat({ account = "a1" as string | null, usage = [] as any[], opens = true } = {}) {
  const log: any[] = [], facts: any[] = [];
  const values: Record<string, unknown> = {
    knownAgents: async () => [{ key: "antigravity", installed: true }], activeAccount: () => account, limitOf: () => undefined,
    ready: async () => { if (!opens) throw new Error("locked"); },
    withAccount: (_kind: string, argv: string[], id: unknown) => (id ? ["env", `HOME=/acct/${id}`, ...argv] : argv), splitEnv: () => ({}),
    launch: async (_kind: string, argv: string[]) => { log.push(["launch", ...argv]); return { name: "antigravity-1", kind: "antigravity" }; },
    connect: async () => 1, end() {}, stopProcess() {}, helloLine: async () => null, relayError: (m: string) => new Error(m), hcGuide: () => "", moving: () => false,
    agyFacts: () => ({ plan: "Kept" }), setAgyFacts: (...a: any[]) => facts.push(a), antigravityUsage: async (id: unknown) => { log.push(["usage", id]); return usage; }, translate: (s: string) => s,
  };
  const names = Object.keys(values);
  const { Antigravity } = new Function(...names, `${common};${antigravity}; return { Antigravity };`)(...names.map(n => values[n]));
  const ui = { entries: [], relayed: (x: any) => log.push(["relayed", x?.account ?? null]), notice: (text: string, tone: string) => log.push(["notice", text, tone]), exited: () => log.push(["exited"]), settle() {}, limited: (at: number | null) => log.push(["limited", at]), done: (s: any) => log.push(["done", s.end]) };
  const c = new Antigravity("/work", ui);
  Object.assign(c, { pump: async () => {}, hello: async () => ({}), host() {}, prepare: async () => {} });
  return { c, log, facts };
}
const cx = { spawn: (f: any) => f({}) };

test("a chat starts agy with the active account, remembers it, and says so when the account can't be opened", async () => {
  const a = chat();
  await a.c.start(cx);
  expect(a.log).toEqual([["launch", "env", "HOME=/acct/a1", "agy", "acp"], ["relayed", "a1"]]);
  expect(a.c.saved()).toMatchObject({ account: "a1", away: null });
  // 앱을 다시 켜고 붙으면, 그사이 지금 계정이 바뀌었어도 띄울 때의 계정으로 압니다.
  const b = chat({ account: null });
  await b.c.attach(cx, { name: "antigravity-1", account: "a1", away: { id: null, until: 5, model: "gemini-4-neon", effort: "xhigh" } });
  expect(b.c.saved()).toMatchObject({ account: "a1", away: { id: null, until: 5 } });
  // 한도 때문에 떠났던 계정으로 돌아오면(앱을 다시 켜는 사이에 바꿨어도) 그때의 모델로 엽니다. 다른 계정이면 돌아갈 곳을 둡니다.
  for (const [account, model] of [[null, "gemini-4-neon"], ["a1", "gemini-helium"]] as const) {
    const e = chat({ account });
    Object.assign(e.c, { model: "gemini-helium", effortLevel: "high", away: { id: null, until: 5, model: "gemini-4-neon", effort: "xhigh" } });
    await e.c.start(cx);
    expect([e.c.model, Boolean(e.c.away)]).toEqual([model, account !== null]);
  }
  // 떠났던 계정의 한도가 아직 안 풀렸으면 지금 모델을 두고, 풀린 뒤에 되돌립니다.
  const f = chat({ account: null });
  Object.assign(f.c, { model: "gemini-helium", effortLevel: "high", away: { id: null, until: Date.now() + 60000, pool: "other", model: "claude-opus-5-5", effort: null } });
  await f.c.start(cx);
  expect([f.c.model, Boolean(f.c.away)]).toEqual(["gemini-helium", true]);
  // 못 여는 계정 대신 다른 계정으로 띄우지 않습니다.
  const d = chat({ opens: false });
  await d.c.start(cx);
  expect(d.log).toEqual([["notice", "Couldn't open this Antigravity account: locked", "error"], ["exited"]]);
});

test("a chat whose model the account doesn't have goes on with the one agy picked, and says so", async () => {
  const a = chat(), set: string[] = [];
  Object.assign(a.c, { account: "a1", model: "gemini-4-neon", models: [{ value: "gemini-4-neon", label: "Gemini Neon" }], setModel: async (m: string) => { set.push(m); a.c.model = m; } });
  const opened = (list: string[]) => ({ models: { availableModels: list.map(modelId => ({ modelId, name: `N ${modelId}` })), currentModelId: "gemini-helium" }, _meta: { antigravity: { tier: { id: "free-tier", name: "Antigravity Starter Quota" } } } });
  await a.c.adopt(opened(["gemini-helium"]));
  expect(a.log).toEqual([["notice", "This account doesn't have Gemini Neon, so this chat continues with N gemini-helium.", "dim"]]);
  expect(a.facts.map(([id, f]) => [id, f.plan, f.models.map((m: any) => m.value)])).toEqual([["a1", "Free", ["gemini-helium"]]]);
  // 있으면 고른 모델로 되돌리고 알리지 않습니다.
  a.log.length = 0;
  a.c.model = "gemini-4-neon";
  await a.c.adopt(opened(["gemini-helium", "gemini-4-neon"]));
  expect([set, a.log]).toEqual([["gemini-4-neon"], []]);
});

test("a turn that hits a limit tells when it resets before it ends", async () => {
  const a = chat(), before = Date.now();
  Object.assign(a.c, { account: "a1", model: "gemini-4-neon", pid: 1 });
  const out = (text: string) => { a.log.length = 0; return a.c.finish(null, new Error(text)); };
  await out("You have exhausted your capacity on this model. Your quota will reset after 4h37m1s.");
  expect(a.log.map(x => x[0])).toEqual(["limited", "notice", "done"]);
  const wait = a.log[0][1] - before;
  expect(wait >= 16621000 && wait < 16631000).toBe(true);
  expect(a.log[2]).toEqual(["done", "limit"]);
  // 글에 시각이 없으면 지금 모델이 쓰는 한도 가운데 다 쓴 것의 시각을 씁니다. 주간 · 5시간을 둘 다 다 썼으면 늦은 쪽입니다.
  const usage = [{ label: "Weekly Gemini", percent: 100, resets: 900 }, { label: "5-hour Gemini", percent: 100, resets: 500 }, { label: "Weekly Claude", percent: 100, resets: 9000, extra: true }];
  const b = chat({ usage });
  Object.assign(b.c, { account: "a1", model: "gemini-4-neon", pid: 1 });
  b.c.redraw = () => b.log.push(["redraw"]);
  const first = b.c.finish(null, new Error("Individual quota reached"));
  // 묻는 사이 모델을 바꿔도 걸린 턴의 모델로 봅니다. 시각을 받으면 화면을 다시 그립니다.
  b.c.model = "claude-opus-5-5";
  await first;
  expect(b.log.slice(0, 2)).toEqual([["usage", "a1"], ["limited", 900]]);
  expect(b.log.at(-1)).toEqual(["redraw"]);
  b.log.length = 0;
  b.c.model = "claude-opus-5-5";
  await b.c.finish(null, new Error("Individual quota reached"));
  expect(b.log[1]).toEqual(["limited", 9000]);
  // 한도의 시각을 묻는 사이 보탠 글이 있으면, 그 글의 답이 올 때까지 턴을 끝내지 않습니다.
  b.log.length = 0;
  const asked = b.c.finish(null, new Error("Individual quota reached"));
  b.c.prompts = 1;
  await asked;
  expect(b.log.map(x => x[0])).toEqual(["usage"]);
  // 다른 오류는 한도가 아닙니다.
  await out("Internal error");
  expect(a.log.map(x => x[0])).toEqual(["notice", "done"]);
});
