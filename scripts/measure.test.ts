// HERDR 한국어 판: 맡겨서 돈 일을 세션 기록에서 재는 것(defaults/mods/chat/measure.js)을 봅니다.
// 앱의 파일 기능(listDir · readLines · readTextFile · writeTextFile)은 메모리 속 파일로 바꿔 끼웁니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

const strip = (s: string) => s.replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");
const strengths = strip(await readFile(new URL("../defaults/mods/chat/strengths.js", import.meta.url), "utf8"));
const turnlog = strip(await readFile(new URL("../defaults/mods/chat/turnlog.js", import.meta.url), "utf8"));
const measure = strip(await readFile(new URL("../defaults/mods/chat/measure.js", import.meta.url), "utf8"));

const HOME = "/home/me", APP = "/home/me/.config/herdr-app";
const NOW = Date.UTC(2026, 11, 21, 3);

// 메모리 속 파일 나무입니다. listDir 는 바로 아래 항목을, readLines 는 앱의 옵션(from · count · contains · cut)을 따라 줄을 고릅니다.
function fs(files: Record<string, string>, shared: (key: string) => unknown = () => null) {
  const reads: string[] = [];
  const listDir = async (dir: string) => {
    const seen = new Map<string, any>();
    for (const [p, text] of Object.entries(files)) {
      if (!p.startsWith(`${dir}/`)) continue;
      const [name, ...rest] = p.slice(dir.length + 1).split("/");
      if (!seen.has(name)) seen.set(name, { name, dir: rest.length > 0, link: false, size: rest.length ? 0 : text.length, modified: NOW - 3600000 });
    }
    return seen.size ? [...seen.values()] : null;
  };
  const readLines = async (p: string, o: any = {}) => {
    reads.push(p);
    if (!(p in files)) return null;
    let lines = files[p].split("\n").filter(Boolean);
    const want = o.contains == null ? null : [].concat(o.contains);
    if (want) lines = lines.filter(l => want.some((w: string) => l.includes(w)));
    if (o.count != null) lines = o.from === "end" ? lines.slice(-o.count) : lines.slice(0, o.count);
    return o.cut ? lines.map(l => l.slice(0, o.cut)) : lines;
  };
  const written = new Map<string, string>();
  const api = new Function("appHome", "home", "listDir", "readLines", "readTextFile", "writeTextFile", "translate", "shared",
    `${strengths}\n${turnlog}\n${measure}; return { measureDelegations, matchLaunches, readCodexRollout, readClaudeSession, samePath, launchesIn, launchesOf, launchBook, launchRecords };`)(
    () => APP, () => HOME, listDir, readLines, async (p: string) => written.get(p) ?? null,
    // 앱처럼 기존 내용(expected)이 지금 내용과 같을 때만 씁니다(null 은 새 파일).
    async (p: string, t: string, expected?: string | null) => {
      if ((written.get(p) ?? null) !== (expected ?? null)) throw new Error("The file changed outside Herdr");
      written.set(p, t);
    }, (s: string) => s, shared);
  return { api, reads, written };
}

const j = (x: unknown) => JSON.stringify(x);
const codex = (start: string, end: string, originator: string, model: string, extra: Record<string, unknown> = {}, cwd = "/w/app") => [
  j({ timestamp: start, type: "session_meta", payload: { id: "x", timestamp: start, cwd, originator, cli_version: "0.177.4", thread_source: extra.source ?? "user", base_instructions: "긴 지시".repeat(50) } }),
  j({ timestamp: start, type: "turn_context", payload: { model, effort: "medium" } }),
  j({ timestamp: end, type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: 150000, cached_input_tokens: 110000, cache_write_input_tokens: 0, output_tokens: 1000 } } } }),
].join("\n");
const claudeLine = (ts: string, id: string, model: string, out: number, entry = "sdk-cli") =>
  j({ type: "assistant", timestamp: ts, entrypoint: entry, cwd: "/w/app", message: { id, model, usage: { input_tokens: 10, cache_read_input_tokens: 1000, cache_creation_input_tokens: 200, output_tokens: out } } });

test("Codex and Claude session files give model, time and token cost, counting each Claude message once", async () => {
  const { api } = fs({
    "/r/c.jsonl": codex("2026-12-21T00:00:00.000Z", "2026-12-21T00:00:26.000Z", "codex_exec", "gpt-6-luna"),
    "/r/s.jsonl": [
      j({ type: "user", timestamp: "2026-12-21T00:00:00.000Z", entrypoint: "cli", cwd: "/w/app", message: { content: "일" } }),
      claudeLine("2026-12-21T00:00:05.000Z", "m1", "claude-sonnet-5-5", 100),
      claudeLine("2026-12-21T00:00:05.000Z", "m1", "claude-sonnet-5-5", 100),
      claudeLine("2026-12-21T00:01:00.000Z", "m2", "claude-sonnet-5-5", 50),
    ].join("\n"),
  });
  const c = await api.readCodexRollout("/r/c.jsonl");
  expect(c).toMatchObject({ originator: "codex_exec", model: "gpt-6-luna", effort: "medium", cwd: "/w/app", tokens: { input: 150000, cacheRead: 110000, output: 1000 } });
  const s = await api.readClaudeSession("/r/s.jsonl");
  expect(s).toMatchObject({ entrypoint: "cli", model: "claude-sonnet-5-5", end: "2026-12-21T00:01:00.000Z", tokens: { uncached: 20, cacheRead: 2000, cacheWrite: 400, output: 150 } });
});

test("hc and one-shot launches in a turn record are matched to sessions that started during that turn, in the same folder", () => {
  const { api } = fs({});
  const turn = (at: string, ms: number, launches: unknown[]) => ({ v: 3, id: at, at, kind: "claude", model: "claude-opus-5-5", axis: "reason", end: "ok", ms, launches });
  const records = [
    turn("2026-12-21T00:10:00.000Z", 600000, [{ kind: "codex", via: "hc", cwd: "~/w/app", name: "rev" }, { kind: "codex", via: "exec", cwd: null }]),
  ];
  const session = (id: string, start: string, role: string, kind = "codex", cwd = `${HOME}/w/app`) => ({ id, start, role, kind, cwd });
  const got = api.matchLaunches(records, [
    session("before", "2026-12-20T23:50:00.000Z", "hc"),
    session("other-folder", "2026-12-21T00:02:00.000Z", "hc", "codex", "/elsewhere"),
    session("hc", "2026-12-21T00:03:00.000Z", "hc"),
    session("exec", "2026-12-21T00:04:00.000Z", "exec"),
    session("late-exec", "2026-12-21T00:05:00.000Z", "exec"),
    session("claude", "2026-12-21T00:03:30.000Z", "hc", "claude"),
  ]).map((s: any) => s.id);
  // 턴 전에 시작한 세션 · 다른 폴더 · 다른 회사는 잇지 않고, 띄운 수만큼만 잇습니다.
  expect(got).toEqual(["hc", "exec"]);
});

test("a launch that knows when it ran only takes a session that started soon after it, and is counted once", () => {
  const { api } = fs({});
  const at = Date.parse("2026-12-21T00:03:00.000Z");
  const session = (id: string, start: string) => ({ id, start, role: "hc", kind: "codex", cwd: "/w/app" });
  const pool = [session("typed-before", "2026-12-21T00:01:00.000Z"), session("launched", "2026-12-21T00:03:04.000Z"), session("typed-soon", "2026-12-21T00:06:00.000Z"), session("typed-later", "2026-12-21T00:40:00.000Z")];
  const launch = { kind: "codex", via: "hc", cwd: null, name: "rev", at };
  const record = { v: 3, id: "t", at: "2026-12-21T01:00:00.000Z", ms: 3600000, launches: [launch] };
  const ids = (records: unknown[], sessions = pool) => api.matchLaunches(records, sessions).map((s: any) => s.id);
  expect(ids([record])).toEqual(["launched"]);
  // 띄운 것이 세션을 남기지 못했으면, 같은 턴의 한참 뒤에 사람이 연 것을 대신 잇지 않습니다.
  expect(ids([record], [pool[3]])).toEqual([]);
  // 공유 값과 턴 기록에 같은 띄우기가 함께 있어도 하나로 셉니다.
  const named = { ...record, launches: [{ ...launch, id: "a" }] };
  expect(ids([named, { at: "2026-12-21T00:59:00.000Z", launches: named.launches }])).toEqual(["launched"]);
  // 명령이 끝난 때를 알면 그 뒤 2분까지만 봅니다. 모르면 10분을 더 봅니다.
  expect(ids([record], [pool[2]])).toEqual(["typed-soon"]);
  expect(ids([{ ...record, launches: [{ ...launch, done: at + 1000 }] }], [pool[2]])).toEqual([]);
  // 시각을 모르는 옛 기록은 턴 전체를 봅니다.
  expect(ids([{ ...record, launches: [{ ...launch, at: undefined }] }])).toEqual(["typed-before"]);
  // 띄운 명령의 시각은 그 항목이 생긴 때이고, 거부한 것은 띄우지 않은 것입니다.
  const run = (status: string, began: number) => ({ kind: "tool", verb: "Run", status, began, command: "hc run --bg --name rev codex-review x" });
  expect(api.launchesIn([run("done", at), run("denied", at + 1), run("running", at + 2), { ...run("running", at + 3), ask: { at } }]).map((l: any) => [l.name, l.at, typeof l.done])).toEqual([["rev", at, "number"], ["rev", at + 2, "undefined"]]);
  // 백그라운드로 돌린 명령은 바로 끝난 것으로 오므로 끝난 때를 믿지 않습니다.
  expect(api.launchesIn([{ ...run("done", at), input: { run_in_background: true } }])[0].done).toBeUndefined();
});

test("a launch keeps the folder it ran in, and one whose folder is unknown is not matched in the chat list", async () => {
  const at = NOW - 60000, cwd = (command: string) => api.launchesOf(command, "/w/app").map((l: any) => l.cwd);
  const shared: Record<string, unknown> = {}, { api } = fs({}, k => shared[k]);
  // 안 적었거나 $PWD · . 이면 대화의 폴더이고, 앞의 cd 를 따라갑니다. 다른 변수는 알 수 없습니다.
  expect(cwd('hc run --bg claude-review "a"; hc run --cwd "$PWD" codex "b"; hc run --cwd . codex; hc run --cwd "$(pwd)" codex')).toEqual(["/w/app", "/w/app", "/w/app", "/w/app"]);
  expect(cwd("hc run --cwd sub/x codex; hc run --cwd ../b codex; hc run --cwd ~/w codex; hc run --cwd $HOME/w codex")).toEqual(["/w/app/sub/x", "/w/b", "~/w", "~/w"]);
  expect(cwd("cd /w/b && hc run codex && cd c && codex exec q; cd $X && hc run codex; hc run --cwd /z codex")).toEqual(["/w/b", "/w/b/c", null, "/z"]);
  expect(cwd("hc run --cwd $DIR codex")).toEqual([null]);
  const typed = { id: "typed", kind: "codex", role: "hc", start: new Date(at + 2000).toISOString(), cwd: "/w/app" };
  const book = async (launch: unknown) => { shared["chat.launching"] = [{ id: "a", kind: "codex", via: "hc", at, ...launch as object }]; return [...(await api.launchBook(NOW)).match([typed, { ...typed, id: "tree", cwd: "/w/.worktrees/app-t9" }])]; };
  expect(await book({ cwd: "/w/app" })).toEqual(["typed"]);
  expect(await book({ cwd: null })).toEqual([]);
  // 새 worktree 를 만드는 템플릿은 적힌 폴더가 아니라 그 worktree 에서 돕니다.
  expect(api.launchesOf("hc run --bg --cwd /w/app codex-work-wt x")[0].tree).toBe(true);
  expect(await book({ cwd: "/w/app", tree: true })).toEqual(["tree"]);
});

test("a terminal Claude session is measured even though its first line has no time, also when an older version cached it without one", async () => {
  const path = `${HOME}/.claude/projects/-w-app/term.jsonl`;
  const text = [j({ type: "mode", mode: "default" }), j({ type: "user", timestamp: "2026-12-21T00:02:00.000Z", entrypoint: "cli", cwd: "/w/app", message: { content: "일" } }),
    claudeLine("2026-12-21T00:05:00.000Z", "m1", "claude-sonnet-5-5", 100, "cli")].join("\n");
  const { api, written, reads } = fs({ [path]: text });
  written.set(`${APP}/data/chat/measured.json`, j({ v: 1, files: { [path]: { size: text.length, head: { start: null, cwd: null, role: null }, full: null } } }));
  const records = [{ v: 3, id: "t", at: "2026-12-21T00:10:00.000Z", kind: "claude", ms: 600000, launches: [{ kind: "claude", via: "hc", cwd: null }] }];
  const got = async () => (await api.measureDelegations(records, { now: NOW, force: true })).map((m: any) => [m.via, m.model, m.at, m.ms]);
  expect(await got()).toEqual([["hc", "claude-sonnet-5-5", "2026-12-21T00:02:00.000Z", 180000]]);
  // 한 번 다시 읽은 뒤에는 저장한 값을 씁니다.
  await new Promise(r => setTimeout(r, 5));
  const before = reads.length;
  expect((await got()).length).toBe(1);
  expect(reads.length).toBe(before);
});

test("measuring reads sub-agents and matched launches only, skips chat-tab sessions after their first line, and reuses what it read", async () => {
  const sub = [
    j({ type: "user", timestamp: "2026-12-21T00:00:00.000Z", cwd: "/w/app", message: { content: "일" } }),
    claudeLine("2026-12-21T00:02:00.000Z", "a1", "claude-haiku-5-5", 300),
  ].join("\n");
  const chat = [j({ type: "user", timestamp: "2026-12-20T00:00:00.000Z", entrypoint: "sdk-cli", cwd: "/w/app", message: { content: "대화 탭" } }), claudeLine("2026-12-20T00:00:05.000Z", "c1", "claude-opus-5-5", 10)].join("\n");
  const files = {
    [`${HOME}/.claude/projects/-w-app/chat1.jsonl`]: chat,
    [`${HOME}/.claude/projects/-w-app/chat1/subagents/agent-a1.jsonl`]: sub,
    [`${HOME}/.codex/sessions/2026/12/21/rollout-exec.jsonl`]: codex("2026-12-21T00:04:00.000Z", "2026-12-21T00:04:30.000Z", "codex_exec", "gpt-6-luna"),
    [`${HOME}/.codex/sessions/2026/12/21/rollout-mine.jsonl`]: codex("2026-12-21T00:20:00.000Z", "2026-12-21T00:21:00.000Z", "codex-tui", "gpt-6.2-sol"),
    [`${HOME}/.codex/sessions/2026/12/21/rollout-sub.jsonl`]: codex("2026-12-21T00:06:00.000Z", "2026-12-21T00:07:00.000Z", "herdr", "gpt-6.1-terra", { source: "subagent" }),
    [`${HOME}/.codex/sessions/2026/12/21/rollout-tab.jsonl`]: codex("2026-12-21T00:00:00.000Z", "2026-12-21T00:30:00.000Z", "herdr", "gpt-6.2-sol"),
  };
  const { api, reads } = fs(files);
  const records = [{ v: 3, id: "t", at: "2026-12-21T00:10:00.000Z", kind: "claude", model: "claude-opus-5-5", axis: "reason", end: "ok", ms: 600000, launches: [{ kind: "codex", via: "exec", cwd: null }] }];
  const list = await api.measureDelegations(records, { now: NOW, force: true });
  expect(list.map((m: any) => [m.via, m.kind, m.model, m.ms]).sort()).toEqual([
    ["agent", "claude", "claude-haiku-5-5", 120000],
    ["agent", "codex", "gpt-6.1-terra", 60000],
    ["exec", "codex", "gpt-6-luna", 30000],
  ]);
  expect(list.every((m: any) => typeof m.cost === "number" && m.cost > 0)).toBe(true);
  // 대화 탭 기록 · 이어지지 않은 터미널 세션은 첫 줄만 읽습니다.
  expect(reads.filter(p => p.endsWith("chat1.jsonl")).length).toBe(1);
  expect(reads.filter(p => p.endsWith("rollout-mine.jsonl")).length).toBe(1);
  // 두 번째는 크기가 같은 파일을 다시 읽지 않습니다.
  const before = reads.length;
  await api.measureDelegations(records, { now: NOW, force: true });
  expect(reads.length).toBe(before);
  // 파일이 바뀌면 다시 읽고 캐시도 고쳐 써서, 그다음에는 다시 읽지 않습니다(캐시를 처음 만든 뒤에도 쓰기가 거부되지 않음).
  files[`${HOME}/.codex/sessions/2026/12/21/rollout-exec.jsonl`] += "\n" + j({ timestamp: "2026-12-21T00:04:40.000Z", type: "event_msg", payload: { type: "agent_message" } });
  await api.measureDelegations(records, { now: NOW, force: true });
  const after = reads.length;
  expect(after).toBeGreaterThan(before);
  await api.measureDelegations(records, { now: NOW, force: true });
  expect(reads.length).toBe(after);
});

test("paths are compared after expanding the home folder, and relative paths are unknown", () => {
  const { api } = fs({});
  expect(api.samePath("~/w/app/")).toBe(api.samePath(`${HOME}/w/app`));
  expect(api.samePath("C:\\Users\\me\\w")).toBe("c:/users/me/w");
  expect(api.samePath("w/app")).toBeNull();
});
