// HERDR 한국어 판: 턴 기록 · 맡긴 결과(defaults/mods/chat/turnlog.js)의 축 나누기 · 환산 금액 · 기록 검사 · 요약과,
// 축 · 등급마다 다음 모델 고르기(rank, roster.js 의 candidatesOf · rankingText)를 봅니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

const strip = (s: string) => s.replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");
const strengths = strip(await readFile(new URL("../defaults/mods/chat/strengths.js", import.meta.url), "utf8"));
const turnlog = strip(await readFile(new URL("../defaults/mods/chat/turnlog.js", import.meta.url), "utf8"));
const roster = strip(await readFile(new URL("../defaults/mods/chat/roster.js", import.meta.url), "utf8"));

const stub = () => { throw new Error("not in this test"); };
const api = new Function("appHome", "readTextFile", "exec", "knownAgents", "machines", "shared", "setShared", "claudeAccount", "claudeFacts", "codexAccount", "home", "writeTextFile",
  `${strengths}\n${turnlog}\n${roster}; return { signalsOf, axisOf, shellKind, launchesAgent, familyOf, costOf, parseLines, parseDelegation, summarize, rank, candidatesOf, unknownModels, rankingText, displayName, lowerBound, publicScore, tierOf, cleanModel, byMerit, AXES, MIN_DELEGATIONS, EXPLORE_EVERY };`)(
  stub, stub, stub, stub, stub, () => null, stub, stub, stub, stub, stub, stub);

const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 17, 12);
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();
let seq = 0;
const turn = (model: string, axis: string, end = "ok", daysAgo = 1, kind = "claude", effort = "high") =>
  ({ v: 2, id: `t${++seq}`, at: ago(daysAgo), kind, model, effort, axis, end, ms: 30000, wait: 10000, tokens: { uncached: 1000, cacheRead: 10000, cacheWrite: 0, output: 500 } });
const del = (kind: string, model: string, axis: string, outcome: number, daysAgo = 1, effort = "high") => ({ at: ago(daysAgo), kind, model, effort, axis, outcome });
const model = (value: string, resolved: string | null = null) => ({ value, description: value, efforts: [], resolved });
const agents = [
  { kind: "claude", models: ["default", "fable", "opus", "sonnet", "haiku"].map(v => model(v)) },
  { kind: "codex", models: ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna"].map(v => model(v)) },
  { kind: "gemini", models: [] },
];

test("only successful edits count, shell commands are read or edit by what they do, and pictures count only without edits", () => {
  const run = (cmd: string, extra = {}) => ({ kind: "tool", verb: "Run", target: cmd.split("\n")[0], detail: "```bash\n" + cmd + "\n```", ...extra });
  const edit = { kind: "tool", verb: "Edit" };
  expect(api.axisOf(api.signalsOf([{ images: ["a.png"] }], [edit, run("bun test")]))).toBe("agent");
  expect(api.axisOf(api.signalsOf([{ images: ["a.png"] }], [{ kind: "tool", verb: "Read" }]))).toBe("image");
  expect(api.axisOf(api.signalsOf([], [edit]))).toBe("code");
  // 실패 · 거부한 편집은 편집이 아닙니다.
  expect(api.axisOf(api.signalsOf([], [{ ...edit, status: "error" }, { ...edit, status: "denied" }, { ...edit, status: "stopped" }]))).toBe("reason");
  // Gemini 셸 도구는 detail 이 JSON 이라 어댑터가 준 command 로 봅니다.
  expect(api.axisOf(api.signalsOf([], [edit, { kind: "tool", verb: "Run", detail: "```json\n{\"command\":\"cat a\"}\n```", command: "cat a" }]))).toBe("code");
  // 읽기만 하는 셸 명령(Codex 의 sed -n · rg)은 읽기, 파일을 바꾸는 셸 명령은 편집입니다.
  expect(api.shellKind("sed -n 1,20p a.js && rg foo | head")).toBe("read");
  expect(api.shellKind("cargo test 2>&1 | tail -5")).toBe("run");
  expect(api.shellKind("sed -i '' s/a/b/ x.js")).toBe("edit");
  expect(api.shellKind("echo hi > notes.txt")).toBe("edit");
  expect(api.shellKind("make 2>/dev/null")).toBe("run");
  expect(api.shellKind("python3 x.py", ["read", "search"])).toBe("read");
  expect(api.axisOf(api.signalsOf([], [run("sed -i '' s/a/b/ x.js"), run("bun test")]))).toBe("agent");
  expect(api.axisOf(api.signalsOf([], [run("rg foo"), run("cat a.js")]))).toBe("reason");
  expect(api.signalsOf([], [run("hc run --bg --name x codex")]).delegated).toBe(1);
});

test("model ids split into family and version, tiers follow the family, display names read well", () => {
  expect(api.familyOf("claude-opus-5-5")).toEqual({ family: "opus", version: "5.5" });
  expect(api.familyOf("gpt-6.2-sol")).toEqual({ family: "sol", version: "6.2" });
  expect(api.familyOf("opus")).toEqual({ family: "opus", version: null });
  expect(api.cleanModel("claude-opus-5-5-20261201")).toBe("claude-opus-5-5");
  expect(api.cleanModel("claude-opus-5-5[1m]")).toBe("claude-opus-5-5");
  expect(api.tierOf("codex", "gpt-6.4-sol")).toBe("medium");
  expect(api.tierOf("claude", "claude-haiku-5-5")).toBe("lightest");
  expect(api.tierOf("gemini", "gemini-3.5-flash-lite")).toBe("lightest");
  expect(api.displayName("gpt-6.1-terra")).toBe("GPT-6.1 Terra");
  expect(api.displayName("gemini-3.5-flash-lite")).toBe("Gemini 3.5 Flash Lite");
});

test("API-equivalent cost uses each model's own cache prices, and unknown tokens are unknown", () => {
  // Opus 5.5: 입력 $4, 캐시 읽기 $0.20(0.05배), 출력 $20.
  expect(api.costOf(turn("claude-opus-5-5", "agent"))).toBeCloseTo((1000 * 4 + 10000 * 0.2 + 500 * 20) / 1e6, 9);
  // 캐시 안 된 입력이 없으면 입력에서 캐시 읽기를 뺀 값입니다(Gemini · Codex 의 입력은 캐시 읽기를 포함함).
  expect(api.costOf({ model: "gemini-4-neon", tokens: { input: 11000, cacheRead: 10000, output: 500 } })).toBeCloseTo((1000 * 3 + 10000 * 0.15 + 500 * 15) / 1e6, 9);
  expect(api.costOf({ model: "gpt-6.2-sol", tokens: { input: null, output: null } })).toBeNull();
  expect(api.costOf(turn("claude-unknown-9-9", "agent"))).toBeNull();
});

test("records are checked before use: null lines, wrong shapes and future times are skipped", () => {
  const good = JSON.stringify(turn("claude-opus-5-5", "agent"));
  const future = JSON.stringify({ ...turn("claude-opus-5-5", "agent"), at: new Date(NOW + 3 * DAY).toISOString() });
  const text = ["null", "[]", "{", good, future, JSON.stringify({ event: "rewind", at: ago(1), turn: "t1" }), JSON.stringify({ event: "rewind", at: ago(1) })].join("\n");
  expect(api.parseLines(text, NOW).length).toBe(2);
});

test("delegation lines give date, model, axis and outcome only, old lines without an axis are kept without one", () => {
  const d = api.parseDelegation("2026-12-17 | codex/gpt-6.1-terra/low | 그림 이해 | 스크린샷 읽기 | 받아들임 | 맞음");
  // 날짜만 있으면 이 컴퓨터 시간대의 자정입니다.
  expect(d).toEqual({ at: new Date(2026, 11, 17).toISOString(), kind: "codex", model: "gpt-6.1-terra", effort: "low", axis: "image", outcome: 1 });
  // 맡긴 일에 | 가 들어가도 결과 칸을 찾습니다.
  expect(api.parseDelegation("2026-12-17 | codex/gpt-6-luna/low | 코드 작성 | a | b 고치기 | 버림 | 틀림")?.outcome).toBe(0);
  expect(api.parseDelegation("2026-12-17 | claude/sonnet/medium | 추론·판단 | 요약 | 고쳐 씀 | 일부")?.model).toBe("claude-sonnet-5-5");
  expect(api.parseDelegation("2026-12-17 | claude/opus/high | 검토 | 버림 | 틀림", { "claude:opus": "claude-opus-5-6" })).toMatchObject({ model: "claude-opus-5-6", axis: null, outcome: 0 });
  expect(api.parseDelegation("아무 글 | 무시")).toBeNull();
});

test("rewound turns count as failures for reliability, stopped turns are left out unless rewound, amended ends apply", () => {
  const ts = Array.from({ length: 10 }, () => turn("claude-opus-5-5", "agent"));
  const stopped = turn("claude-opus-5-5", "agent", "stopped"), rewoundStop = turn("claude-opus-5-5", "agent", "stopped");
  const records = [...ts, stopped, rewoundStop,
    { v: 2, event: "rewind", at: ago(1), turn: ts[0].id }, { v: 2, event: "rewind", at: ago(1), turn: rewoundStop.id },
    { v: 2, event: "amend", at: ago(1), turn: ts[1].id, end: "error" }];
  const s = api.summarize(records, [], NOW);
  const opus = s.axes.find((a: any) => a.id === "agent").models[0];
  expect(opus.turns).toBe(12);
  expect(opus.judged).toBe(11);
  expect(opus.relSum / opus.relN).toBeCloseTo(8 / 11, 9);
  // 걸린 시간에서 기다린 시간을 뺍니다.
  expect(opus.ms).toBe(20000);
});

test("each axis and tier explores every candidate until each has enough delegated results", () => {
  const cands = api.candidatesOf(agents, null);
  // Gemini 는 세션을 연 적이 없어(모델 목록 없음) 후보가 아니고, Claude 의 default 는 고정 모델이 아니라 뺍니다.
  expect(cands.some((c: any) => c.kind === "gemini")).toBe(false);
  expect(cands.some((c: any) => c.launch === "default")).toBe(false);
  const dels = [
    ...Array.from({ length: 5 }, () => del("claude", "claude-sonnet-5-5", "agent", 1)),
    ...Array.from({ length: 2 }, () => del("codex", "gpt-6.1-terra", "agent", 1)),
  ];
  const r = api.rank(cands, api.summarize([], dels, NOW), {}, NOW);
  const light = r.axes.find((a: any) => a.id === "agent").tiers.find((t: any) => t.id === "light");
  expect(light.state).toBe("explore");
  expect(light.order[0].launch).toBe("gpt-6.1-terra");
  expect(light.order[0].delegations).toBe(2);
});

test("after exploring, accepted results decide, every tenth goes to the runner-up, and a pin wins", () => {
  const cands = api.candidatesOf(agents, null);
  const mk = (n: number, terraOk: number) => [
    ...Array.from({ length: n }, () => del("claude", "claude-sonnet-5-5", "agent", 1)),
    ...Array.from({ length: n }, (_, i) => del("codex", "gpt-6.1-terra", "agent", i < terraOk ? 1 : 0)),
  ];
  const light = (dels: any[], manual = {}) => api.rank(cands, api.summarize([], dels, NOW), manual, NOW).axes.find((a: any) => a.id === "agent").tiers.find((t: any) => t.id === "light");
  // 등급 탐색은 모델마다 10건이라, 9건이면 아직 탐색 중입니다.
  expect(light(mk(9, 2)).state).toBe("explore");
  const a = light(mk(10, 2));
  expect(a.state).toBe("mine");
  expect(a.order[0].launch).toBe("sonnet");
  // 맡긴 결과가 모두 29건(10번째 차례)이면 2위를 확인합니다.
  const b = light([...mk(14, 2), del("codex", "gpt-6.1-terra", "agent", 0)]);
  expect(b.state).toBe("check");
  expect(b.order[0].launch).toBe("gpt-6.1-terra");
  const c = light(mk(10, 2), { agent: "codex" });
  expect(c.state).toBe("pinned");
  expect(c.order[0].launch).toBe("gpt-6.1-terra");
});

test("a shifted model keeps its count and is judged by its recent results instead of falling back", () => {
  const cands = api.candidatesOf(agents, null);
  const dels = [
    ...Array.from({ length: 6 }, () => del("codex", "gpt-6.1-terra", "agent", 1, 60)),
    ...Array.from({ length: 6 }, () => del("codex", "gpt-6.1-terra", "agent", 0, 5)),
    ...Array.from({ length: 12 }, () => del("claude", "claude-sonnet-5-5", "agent", 1, 5)),
  ];
  const light = api.rank(cands, api.summarize([], dels, NOW), {}, NOW).axes.find((a: any) => a.id === "agent").tiers.find((t: any) => t.id === "light");
  const terra = light.order.find((m: any) => m.launch === "gpt-6.1-terra");
  expect(terra.shifted).toBe(true);
  expect(terra.delegations).toBe(12);
  expect(terra.accepted).toBe(0);
  expect(light.order[0].launch).toBe("sonnet");
});

test("a new version borrows its family's tier, numbers and earlier records for its rate, but still has to be explored itself", () => {
  const cands = api.candidatesOf([{ kind: "codex", models: [model("gpt-6.4-sol")] }, { kind: "claude", models: [model("opus")] }], null);
  expect(cands[0]).toMatchObject({ id: "gpt-6.4-sol", tier: "medium", benchOther: "GPT-6.2 Sol" });
  const dels = [...Array.from({ length: 5 }, () => del("codex", "gpt-6.2-sol", "reason", 1)), ...Array.from({ length: 5 }, () => del("claude", "claude-opus-5-5", "reason", 1))];
  const medium = api.rank(cands, api.summarize([], dels, NOW), {}, NOW).axes.find((a: any) => a.id === "reason").tiers.find((t: any) => t.id === "medium");
  const sol = medium.order.find((m: any) => m.id === "gpt-6.4-sol");
  expect(sol.older).toBe(true);
  expect(sol.delN).toBe(5);
  expect(sol.delegations).toBe(0);
  expect(medium.state).toBe("explore");
  expect(medium.order[0].id).toBe("gpt-6.4-sol");
  // CLI 가 옛 판도 알려 주면(Codex 의 gpt-6-sol · gpt-6.1-sol) 가장 새 판만 후보이고, 옛 판 기록은 새 판 비율에 참고로 들어갑니다.
  const both = api.candidatesOf([{ kind: "codex", models: [model("gpt-6-sol"), model("gpt-6.4-sol"), model("gpt-6.2-sol"), model("gpt-5.6-luna"), model("gpt-6-luna")] }], null);
  expect(both.map((c: any) => c.id).sort()).toEqual(["gpt-6-luna", "gpt-6.4-sol"]);
  const tier = api.rank(both, api.summarize([], dels, NOW), {}, NOW).axes.find((a: any) => a.id === "reason").tiers.find((t: any) => t.id === "medium");
  expect(tier.order.find((m: any) => m.id === "gpt-6.4-sol").delN).toBe(5);
});

test("the order does not depend on input order when only some candidates have a cost", () => {
  const a = { id: "a", delegations: 0, judged: 0, cost: 0.1, public: 0.2 };
  const b = { id: "b", delegations: 0, judged: 0, cost: null, public: 0.9 };
  const c = { id: "c", delegations: 0, judged: 0, cost: 0.2, public: 0.5 };
  const sorted = (xs: any[]) => [...xs].sort((x, y) => api.byMerit(x, y, xs.every(z => z.cost != null))).map(x => x.id).join("");
  expect(sorted([a, b, c])).toBe(sorted([c, a, b]));
  expect(sorted([a, b, c])).toBe("bca");
});

test("the runner-up check counts results outside the window so it keeps cycling", () => {
  const cands = api.candidatesOf(agents, null);
  const old = [del("claude", "claude-sonnet-5-5", "agent", 1, 200)];
  const recent = [...Array.from({ length: 11 }, () => del("claude", "claude-sonnet-5-5", "agent", 1)), ...Array.from({ length: 18 }, () => del("codex", "gpt-6.1-terra", "agent", 0))];
  const light = api.rank(cands, api.summarize([], [...old, ...recent], NOW), {}, NOW).axes.find((a: any) => a.id === "agent").tiers.find((t: any) => t.id === "light");
  // 창 안은 29건(2위 확인 차례)이지만 누적 30건이라 2위 확인 차례가 아닙니다.
  expect(light.state).toBe("mine");
});

test("image scores combine the image benchmarks so models without MMMU-Pro still get one", () => {
  const image = api.AXES.find((a: any) => a.id === "image");
  expect(api.publicScore(image, { mmmu: null, vials: 60, mka: 52 })).not.toBeNull();
  expect(api.publicScore(image, { mmmu: null, vials: null, mka: null })).toBeNull();
});

test("the ranking file names the next model for each axis and tier with its reason", () => {
  const cands = api.candidatesOf(agents, [{ value: "gemini-4-neon" }]);
  const text = api.rankingText(api.rank(cands, api.summarize([], [], NOW), {}, NOW));
  expect(text).toContain("## 에이전트 코딩(내 턴의 0%)");
  expect(text).toMatch(/- 경량: 다음 (Claude sonnet|Codex gpt-6\.1-terra) \[탐색 중 0\/10\]/);
  expect(text).toContain("Gemini gemini-4-neon");
  expect(text).toContain("맡긴 결과 없음");
});

test("exploration counts per tier across axes, then each axis cell judges by its own records once it has enough, else by the tier's", () => {
  const cands = api.candidatesOf(agents, null);
  const dels = [
    ...Array.from({ length: 6 }, () => del("claude", "claude-sonnet-5-5", "agent", 1)),
    ...Array.from({ length: 4 }, () => del("claude", "claude-sonnet-5-5", "code", 1)),
    ...Array.from({ length: 10 }, () => del("codex", "gpt-6.1-terra", "image", 1)),
  ];
  const r = api.rank(cands, api.summarize([], dels, NOW), {}, NOW);
  const light = (axis: string) => r.axes.find((a: any) => a.id === axis).tiers.find((t: any) => t.id === "light");
  // 경량 등급은 두 모델 모두 등급 전체 10건이라 탐색이 끝났고, 어느 축도 두 모델이 그 축 5건씩은 아니라 등급 기록으로 고릅니다.
  expect(light("agent")).toMatchObject({ state: "mine", basis: "tier" });
  expect(light("reason").order[0].delegations).toBe(10);
  expect(light("agent").order.find((m: any) => m.launch === "sonnet").axisDelegations).toBe(6);
  // 전체 진행은 4등급 × 2후보 × 10건 = 80건 가운데 20건, 탐색을 마친 등급 1/4 입니다.
  expect(r.explore).toEqual({ need: 80, got: 20, settled: 1, total: 4, per: 10 });
});

test("an axis whose company is pinned is left out of exploration, and a tier left with only pinned cells drops out of the total", () => {
  const cands = api.candidatesOf(agents, null);
  const all = { agent: "codex", code: "codex", image: "codex", reason: "codex" };
  expect(api.rank(cands, api.summarize([], [], NOW), all, NOW).explore).toEqual({ need: 0, got: 0, settled: 0, total: 0, per: 10 });
  const some = api.rank(cands, api.summarize([], [], NOW), { agent: "codex" }, NOW);
  expect(some.explore.need).toBe(80);
  expect(some.axes.find((a: any) => a.id === "agent").tiers[0].state).toBe("pinned");
});

test("delegations seen in turns but never logged are counted, and each tier shows its candidates with the next one when it is clear", () => {
  const cands = api.candidatesOf(agents, null);
  const withHc = { ...turn("claude-opus-5-5", "agent"), v: 3, signals: { delegated: 3 } };
  // v3 전 기록(글에 hc run 이 든 명령까지 셈)은 결과가 빠진 맡김 수에 넣지 않습니다.
  const older = { ...turn("claude-opus-5-5", "agent"), signals: { delegated: 9 } };
  const dels = [del("codex", "gpt-6.1-terra", "agent", 1), del("codex", "gpt-6.2-sol", "reason", 1)];
  const r = api.rank(cands, api.summarize([withHc, older, turn("claude-opus-5-5", "reason")], dels, NOW), {}, NOW);
  // 턴 기록의 맡김 3번 가운데 결과가 적힌 것은 2건이라 1건이 빠졌습니다.
  expect(r.delegatedTurns).toBe(3);
  expect(r.unlogged).toBe(1);
  expect(r.delegations).toBe(2);
  const light = r.tiers.find((t: any) => t.id === "light");
  expect(light.exploring).toBe(true);
  // 경량은 Terra 1건 · Sonnet 0건이라 다음은 Sonnet, 최상위는 둘 다 0건이라 축마다 갈려 표시하지 않습니다.
  expect(light.next).toBe("claude-sonnet-5-5");
  expect(r.tiers.find((t: any) => t.id === "heavy").next).toBeNull();
});

test("a model the CLI lists from a family the strengths table doesn't know is left out of the ranking and reported", () => {
  const listed = [{ kind: "codex", models: [model("gpt-6.2-sol"), model("gpt-7-nova"), model("gpt-6.9-nova")] }];
  expect(api.candidatesOf(listed, null).map((c: any) => c.id)).toEqual(["gpt-6.2-sol"]);
  // 같은 계열은 가장 새 판만 알립니다.
  expect(api.unknownModels(listed, null)).toEqual([{ kind: "codex", launch: "gpt-7-nova", id: "gpt-7-nova", name: "GPT-7 Nova" }]);
  const auto = { ...api.rank(api.candidatesOf(listed, null), api.summarize([], [], NOW), {}, NOW), unknown: api.unknownModels(listed, null) };
  expect(api.rankingText(auto)).toContain("등급을 몰라 순위에서 빠진 모델: Codex gpt-7-nova");
});

test("without a shell (Windows) turn records and delegation results go through the app's file functions", async () => {
  const files = new Map<string, string>();
  const calls: string[] = [];
  const io = new Function("appHome", "readTextFile", "writeTextFile", "exec", "home", `${strengths}\n${turnlog}; return { appendRecord, readRecords, readDelegations };`)(
    () => "C:/Users/me/AppData/herdr-app",
    async (p: string) => files.get(p) ?? null,
    async (p: string, text: string, expected: string | null) => {
      await Promise.resolve();
      if ((files.get(p) ?? null) !== expected) throw new Error("The file changed outside Herdr");
      files.set(p, text);
    },
    async (cmd: string, args: string[]) => {
      calls.push(`${cmd} ${args[0] ?? ""}`);
      if (cmd === "sh") throw new Error("cannot start sh: program not found");
      return { code: 0, stdout: "", stderr: "" };
    },
    () => "C:/Users/me",
  );
  // 두 탭이 동시에 써도 두 줄 모두 남습니다(앱의 파일 쓰기가 그사이 바뀐 것을 막으면 다시 읽고 덧붙임).
  await Promise.all([io.appendRecord(turn("claude-opus-5-5", "agent")), io.appendRecord(turn("gpt-6.2-sol", "reason", "ok", 1, "codex"))]);
  const day = new Date(NOW - DAY).toISOString().slice(0, 10);
  expect(files.get(`C:/Users/me/AppData/herdr-app/data/chat/turns/${day}.jsonl`)?.trim().split("\n").length).toBe(2);
  // 셸이 없다는 것을 안 뒤에는 sh 를 다시 부르지 않습니다(동시에 부른 두 번까지만).
  const shells = calls.filter(c => c.startsWith("sh")).length;
  expect((await io.readRecords(NOW)).length).toBe(2);
  expect(calls.filter(c => c.startsWith("sh")).length).toBe(shells);
  // 보관 기한을 넘긴 파일은 cmd 의 del 로 지웁니다.
  expect(calls.some(c => c === "cmd /c")).toBe(true);
  files.set("C:/Users/me/.config/herdr-core/delegations.log", "2026-12-17 | codex/gpt-6.1-terra/low | 그림 이해 | 스크린샷 | 받아들임 | 맞음\n");
  expect((await io.readDelegations()).map((d: any) => d.model)).toEqual(["gpt-6.1-terra"]);
});

test("with Git's sh but no rm or cat on PATH (Windows) old records are removed and big days are read inside sh", async () => {
  const root = "C:/Users/me/AppData/herdr-app/data/chat/turns";
  const at = (days: number) => `${root}/${new Date(NOW - days * DAY).toISOString().slice(0, 10)}.jsonl`;
  const line = (days: number) => JSON.stringify(turn("claude-opus-5-5", "agent", "ok", days));
  const files = new Map<string, string>([
    [at(200), `${line(200)}\n`],
    [at(2), `${line(2)}\n${"x".repeat(1024 * 1024)}\n`],
    [at(1), `${line(1)}\n`],
  ]);
  // sh 만 있고(Git 의 sh), 셸 밖의 rm · cat 은 PATH 에 없습니다. 앱의 파일 읽기는 1 MiB 까지입니다.
  const io = new Function("appHome", "readTextFile", "writeTextFile", "exec", "home", `${strengths}\n${turnlog}; return { readRecords };`)(
    () => "C:/Users/me/AppData/herdr-app",
    async (p: string) => {
      const text = files.get(p);
      if (text !== undefined && text.length > 1024 * 1024) throw new Error("Text file exceeds 1 MiB");
      return text ?? null;
    },
    async () => {},
    async (cmd: string, args: string[]) => {
      if (cmd !== "sh") throw new Error(`cannot start ${cmd}: program not found`);
      const [script, params] = [args[1], args.slice(3)];
      if (script.startsWith("ls ")) return { code: 0, stdout: [...files.keys()].filter(p => p.startsWith(`${params[0]}/`)).map(p => p.slice(params[0].length + 1)).join("\n"), stderr: "" };
      if (script.startsWith("rm ")) { for (const p of params) files.delete(p); return { code: 0, stdout: "", stderr: "" }; }
      if (script.startsWith("cat ")) return files.has(params[0]) ? { code: 0, stdout: files.get(params[0]), stderr: "" } : { code: 1, stdout: "", stderr: "" };
      return { code: 0, stdout: "", stderr: "" };
    },
    () => "C:/Users/me",
  );
  const records = await io.readRecords(NOW);
  // 보관 기한(180일)이 지난 파일은 지워지고, 1 MiB 를 넘는 날도 sh 의 cat 으로 읽습니다.
  expect(files.has(at(200))).toBe(false);
  expect(records.map((r: any) => r.at).sort()).toEqual([ago(2), ago(1)]);
});

test("only a command that really launches an agent with hc run counts as a delegation", () => {
  expect(api.launchesAgent("hc run --bg --name r1 --cwd /w codex --no-daemon -m gpt-6.1-terra -s read-only -a never \"검토\"")).toBe(true);
  expect(api.launchesAgent("cd /w && hc run --bg --name r2 codex-review \"a; b\"")).toBe(true);
  expect(api.launchesAgent("C:\\x\\hc.exe run --bg --name r3 -- claude -p hi")).toBe(true);
  expect(api.launchesAgent("hc run --bg --name w reviewer \"검토\"")).toBe(true);
  // 도움말 · 에이전트가 아닌 프로그램 · 글 안에 hc run 이 든 명령은 맡김이 아닙니다.
  expect(api.launchesAgent("hc run --help 2>&1 | head -40")).toBe(false);
  expect(api.launchesAgent("hc run --bg --name srv -- npm start")).toBe(false);
  expect(api.launchesAgent("cat > t.ps1 <<'EOF'\n& $hc run --bg --name x -- codex\nhc run --bg codex\nEOF\necho ok")).toBe(false);
  expect(api.launchesAgent("python3 -I - <<'EOF'\ns = \"`hc run --bg` 로 띄웁니다\"\nEOF")).toBe(false);
  expect(api.launchesAgent("git commit -m \"hc run 으로 codex 띄우기 설명\"")).toBe(false);
  // 파일 내용 뒤에 이어지는 진짜 명령은 셉니다.
  expect(api.launchesAgent("cat > a <<'EOF'\nx\nEOF\nhc run --bg --name r4 gemini -p hi")).toBe(true);
});
