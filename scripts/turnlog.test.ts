// HERDR 한국어 판: 턴 기록 · 맡긴 결과(defaults/mods/chat/turnlog.js)의 축 나누기 · 환산 금액 · 기록 검사 · 요약과,
// 축 · 등급마다 다음 모델 고르기(rank, roster.js 의 candidatesOf · rankingText)를 봅니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

const strip = (s: string) => s.replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");
const strengths = strip(await readFile(new URL("../defaults/mods/chat/strengths.js", import.meta.url), "utf8"));
const turnlog = strip(await readFile(new URL("../defaults/mods/chat/turnlog.js", import.meta.url), "utf8"));
const roster = strip(await readFile(new URL("../defaults/mods/chat/roster.js", import.meta.url), "utf8"));
const ko = JSON.parse(await readFile(new URL("../defaults/i18n/ko.json", import.meta.url), "utf8")).exact as Record<string, string>;
const translate = (s: string) => ko[s] ?? s;

const stub = () => { throw new Error("not in this test"); };
const api = new Function("appHome", "readTextFile", "exec", "knownAgents", "machines", "shared", "setShared", "claudeAccount", "claudeFacts", "codexAccount", "home", "writeTextFile", "translate",
  `${strengths}\n${turnlog}\n${roster}; return { menuModels, launchesOf, launchesIn, delegationTally, loggedText, wroteLine, pairsOf, pairEdge, duel, PAIR_WEIGHT, PAIR_HALF, PAIR_DAYS, PAIR_EVERY, signalsOf, axisOf, shellKind, launchesAgent, agentLaunches, familyOf, costOf, parseLines, parseDelegation, summarize, rank, candidatesOf, unknownModels, rankingText, nextModels, displayName, lowerBound, publicEdge, publicValues, companyEdge, announcedIn, ANNOUNCED, tierOf, cleanModel, byMerit, AXES, TIERS, MIN_DELEGATIONS, EXPLORE_EVERY, overrideTables, rebuildTiers, versionChanges, recentChanges, PRICES, STRENGTHS, BENCH };`)(
  stub, stub, stub, stub, stub, () => null, stub, stub, stub, stub, stub, stub, translate);

const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 17, 12);
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();
let seq = 0;
const turn = (model: string, axis: string, end = "ok", daysAgo = 1, kind = "claude", effort = "high") =>
  ({ v: 2, id: `t${++seq}`, at: ago(daysAgo), kind, model, effort, axis, end, ms: 30000, wait: 10000, tokens: { uncached: 1000, cacheRead: 10000, cacheWrite: 0, output: 500 } });
const del = (kind: string, model: string, axis: string, outcome: number, daysAgo = 1, effort = "high") => ({ at: ago(daysAgo), kind, model, effort, axis, outcome });
const model = (value: string, resolved: string | null = null) => ({ value, description: value, efforts: [], resolved });
const agents = [
  // 시험은 5.5 판 기록으로 짜여 있어, CLI 가 알리는 실제 id 를 5.5 로 고정합니다(표의 opus · sonnet 앞 줄은 5.6).
  { kind: "claude", models: ["default", "fable", "opus", "sonnet", "haiku"].map(v => model(v, ({ fable: "claude-fable-5-2", opus: "claude-opus-5-5", sonnet: "claude-sonnet-5-5", haiku: "claude-haiku-5-5" } as Record<string, string>)[v] ?? null)) },
  { kind: "codex", models: ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna"].map(v => model(v)) },
  { kind: "antigravity", models: [] },
];

test("only successful edits count, shell commands are read or edit by what they do, and pictures count only without edits", () => {
  const run = (cmd: string, extra = {}) => ({ kind: "tool", verb: "Run", target: cmd.split("\n")[0], detail: "```bash\n" + cmd + "\n```", ...extra });
  const edit = { kind: "tool", verb: "Edit" };
  expect(api.axisOf(api.signalsOf([{ images: ["a.png"] }], [edit, run("bun test")]))).toBe("agent");
  expect(api.axisOf(api.signalsOf([{ images: ["a.png"] }], [{ kind: "tool", verb: "Read" }]))).toBe("image");
  // 고치기만 한 턴도 고치고 실행한 턴과 같은 코딩입니다.
  expect(api.axisOf(api.signalsOf([], [edit]))).toBe("agent");
  // 실패 · 거부한 편집은 편집이 아닙니다.
  expect(api.axisOf(api.signalsOf([], [{ ...edit, status: "error" }, { ...edit, status: "denied" }, { ...edit, status: "stopped" }]))).toBe("reason");
  // Antigravity 셸 도구는 detail 이 JSON 이라 어댑터가 준 command 로 봅니다.
  expect(api.axisOf(api.signalsOf([], [edit, { kind: "tool", verb: "Run", detail: "```json\n{\"command\":\"cat a\"}\n```", command: "cat a" }]))).toBe("agent");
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
  // 판 번호 없이 나온 Gemini 는 판 0 이라 후보로 세고, 번호가 붙은 같은 계열이 더 새 판입니다.
  expect(api.familyOf("gemini-helium")).toEqual({ family: "helium", version: "0" });
  expect(api.familyOf("gemini-5-helium")).toEqual({ family: "helium", version: "5" });
  expect(api.tierOf("antigravity", "gemini-helium")).toBe("light");
  expect(api.displayName("gemini-helium")).toBe("Gemini Helium");
  expect(api.cleanModel("claude-opus-5-5-20261201")).toBe("claude-opus-5-5");
  expect(api.cleanModel("claude-opus-5-5[1m]")).toBe("claude-opus-5-5");
  expect(api.tierOf("codex", "gpt-6.4-sol")).toBe("medium");
  expect(api.tierOf("claude", "claude-haiku-5-5")).toBe("lightest");
  expect(api.tierOf("antigravity", "gemini-3.5-flash-lite")).toBe("lightest");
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
  expect(d).toEqual({ at: new Date(2026, 11, 17).toISOString(), kind: "codex", model: "gpt-6.1-terra", effort: "low", axis: "image", outcome: 1, score: 1 });
  // 맡긴 일에 | 가 들어가도 결과 칸을 찾습니다.
  expect(api.parseDelegation("2026-12-17 | codex/gpt-6-luna/low | 코드 작성 | a | b 고치기 | 버림 | 틀림")?.outcome).toBe(0);
  // 별칭은 판이 적힌 표(strengths.js 의 BENCH)에서 앞 줄, 곧 새 판으로 풉니다.
  expect(api.parseDelegation("2026-12-17 | claude/sonnet/medium | 추론·판단 | 요약 | 고쳐 씀 | 일부")?.model).toBe("claude-sonnet-5-6");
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
  // Antigravity 는 세션을 연 적이 없어(모델 목록 없음) 후보가 아니고, Claude 의 default 는 고정 모델이 아니라 뺍니다.
  expect(cands.some((c: any) => c.kind === "antigravity")).toBe(false);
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

// HERDR 한국어 판: 아껴 쓰기를 켠 회사의 모델은 기록만 붙어 따로 나오고, 다음 모델 · 탐색 진행은 그 모델이 없을 때와 같습니다.
test("models of a company being saved keep their records without joining the ranking", () => {
  const all = api.candidatesOf([...agents, { kind: "antigravity", models: [] }], [{ value: "gemini-helium" }]);
  const helium = all.filter((c: any) => c.kind === "antigravity"), rest = all.filter((c: any) => c.kind !== "antigravity");
  const s = api.summarize([], [...Array.from({ length: 6 }, () => del("antigravity", "gemini-helium", "agent", 1)), ...Array.from({ length: 2 }, () => del("antigravity", "gemini-helium", "agent", 0))], NOW);
  const r = api.rank(rest, s, {}, NOW, {}, helium), plain = api.rank(rest, s, {}, NOW);
  const light = r.tiers.find((t: any) => t.id === "light");
  // 채운 건수(explored)는 종류마다 5건까지만 셉니다.
  expect(light.saved.map((m: any) => [m.id, m.kinds.agent, m.explored, m.accepted])).toEqual([["gemini-helium", 8, 5, 0.75]]);
  expect(light.order.some((m: any) => m.kind === "antigravity")).toBe(false);
  expect([r.explore, r.axes, light.next]).toEqual([plain.explore, plain.axes, plain.tiers.find((t: any) => t.id === "light").next]);
});

test("after exploring, accepted results decide, every tenth goes to the runner-up, and a pin wins", () => {
  const cands = api.candidatesOf(agents, null);
  const mk = (n: number, terraOk: number) => [
    ...Array.from({ length: n }, () => del("claude", "claude-sonnet-5-5", "agent", 1)),
    ...Array.from({ length: n }, (_, i) => del("codex", "gpt-6.1-terra", "agent", i < terraOk ? 1 : 0)),
  ];
  const light = (dels: any[], manual = {}) => api.rank(cands, api.summarize([], dels, NOW), manual, NOW).axes.find((a: any) => a.id === "agent").tiers.find((t: any) => t.id === "light");
  // 탐색은 종류마다 모델별 5건이라, 4건이면 아직 탐색 중입니다.
  expect(light(mk(4, 2)).state).toBe("explore");
  const a = light(mk(5, 2));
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

test("a runner-up check keeps the ranks apart from whose turn it is", () => {
  const cands = api.candidatesOf(agents, null);
  // 확인 차례는 축마다 그 축의 누적 건수로 셉니다. 네 축 모두 29건이라 모두 10번째 차례입니다.
  const dels = api.AXES.flatMap((axis: any) => [
    ...Array.from({ length: 14 }, () => del("claude", "claude-sonnet-5-5", axis.id, 1)),
    ...Array.from({ length: 15 }, (_, i) => del("codex", "gpt-6.1-terra", axis.id, i < 2 ? 1 : 0)),
  ]);
  const r = api.rank(cands, api.summarize([], dels, NOW), {}, NOW);
  const cell = r.axes.find((a: any) => a.id === "reason").tiers.find((t: any) => t.id === "light");
  // 다음은 terra 지만 순위는 2위이고, 1위는 sonnet 입니다.
  expect(cell.state).toBe("check");
  expect(cell.order.map((m: any) => [m.launch, m.rank])).toEqual([["gpt-6.1-terra", 2], ["sonnet", 1]]);
  const tier = r.tiers.find((t: any) => t.id === "light");
  expect(tier).toMatchObject({ state: "check", next: "gpt-6.1-terra" });
  expect(tier.order.map((m: any) => [m.launch, m.rank])).toEqual([["sonnet", 1], ["gpt-6.1-terra", 2]]);
  expect(api.rankingText(r)).toContain("다음 Codex gpt-6.1-terra [아래 순위 확인 차례, 1위는 Claude sonnet]");
  // 기록이 없는 등급도 지금까지의 순위를 매깁니다(공개 수치로 봄).
  expect(r.tiers.find((t: any) => t.id === "heavy").state).toBe("explore");
  const heavy = r.axes.map((a: any) => a.tiers.find((t: any) => t.id === "heavy"));
  expect(heavy.map((c: any) => [c.state, c.basis, c.order.map((m: any) => m.rank).sort()])).toEqual(Array(3).fill(["explore", "mixed", [1, 2]]));
});

test("Gemini Helium takes Hydrogen's place when both are listed, and an unknown Gemini without a version number is reported", () => {
  const ids = (models: string[]) => api.candidatesOf([{ kind: "antigravity", models: [] }], models.map(value => ({ value }))).map((c: any) => c.id);
  expect(ids(["gemini-helium", "gemini-4-hydrogen"])).toEqual(["gemini-helium"]);
  // Helium 이 목록에 없는 옛 agy 에서는 Hydrogen 이 그대로 후보입니다.
  expect(ids(["gemini-4-hydrogen"])).toEqual(["gemini-4-hydrogen"]);
  expect(api.unknownModels([{ kind: "antigravity", models: [] }], [{ value: "gemini-xenon" }]).map((m: any) => m.name)).toEqual(["Gemini Xenon"]);
  // 일부러 순위에 넣지 않는 모델(함께 파는 Claude, Orchestrator)은 등급 모름으로 알리지 않고, 후보로도 두지 않습니다.
  const sold = ["claude-opus-5-5", "claude-sonnet-5-5", "gemini-pro-orchestrator-neon", "gemini-pro-orchestrator", "gemini-xenon"].map(value => ({ value }));
  expect(api.unknownModels([{ kind: "antigravity", models: [] }], sold).map((m: any) => m.id)).toEqual(["gemini-xenon"]);
  expect(api.candidatesOf([{ kind: "antigravity", models: [] }], sold)).toEqual([]);
});

test("the model menu leaves out Hydrogen when Helium is listed, unless the chat is on it", () => {
  const shown = (values: string[], current: string, kind = "antigravity") => api.menuModels(kind, values.map(value => ({ value, label: value })), current).map((m: any) => m.value);
  expect(shown(["gemini-4-neon", "gemini-helium", "gemini-4-hydrogen", "claude-opus-5-5"], "gemini-4-neon")).toEqual(["gemini-4-neon", "gemini-helium", "claude-opus-5-5"]);
  // 이미 Hydrogen 으로 열린 대화는 고른 모델이 메뉴에서 사라지지 않습니다.
  expect(shown(["gemini-helium", "gemini-4-hydrogen"], "gemini-4-hydrogen")).toEqual(["gemini-helium", "gemini-4-hydrogen"]);
  expect(shown(["gemini-4-neon", "gemini-4-hydrogen"], "gemini-4-neon")).toEqual(["gemini-4-neon", "gemini-4-hydrogen"]);
  expect(shown(["", "opus", "sonnet"], "", "claude")).toEqual(["", "opus", "sonnet"]);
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
  const cands = api.candidatesOf([{ kind: "codex", models: [model("gpt-6.4-sol")] }, { kind: "claude", models: [model("opus", "claude-opus-5-5")] }], null);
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

// HERDR 한국어 판: 공개 수치는 둘이 같이 잰 시험만 견주고 기관마다 한 표입니다(한쪽에만 있는 시험 · 시험을 많이 낸 기관이 순위를 정하지 않게).
test("public figures compare only tests both models took, one vote per organisation", () => {
  const axis = { id: "x", metrics: ["tb", "vtb", "mmmu", "vials"] };
  const c = (id: string, bench: any) => ({ kind: "claude", id, bench });
  // MMMU-Pro 는 한쪽에만 있어 보지 않고, 같이 잰 VIALS 로만 견줍니다.
  const [a, b] = api.publicEdge(axis, [c("a", { mmmu: 89, vials: 51 }), c("b", { vials: 71 })]);
  expect(a).toBeLessThan(0);
  expect(b).toBeCloseTo(-a);
  // 같은 크기로 엇갈린 두 기관은 서로 지웁니다. Artificial Analysis 가 시험을 하나 더 내도 표는 하나입니다.
  const all = (m: string) => api.BENCH.map((x: any) => x[m]).filter((x: any) => typeof x === "number");
  const lo = (m: string) => Math.min(...all(m)), hi = (m: string) => Math.max(...all(m));
  const split = api.publicEdge(axis, [c("a", { tb: hi("tb"), vials: hi("vials"), vtb: lo("vtb") }), c("b", { tb: lo("tb"), vials: lo("vials"), vtb: hi("vtb") })]);
  expect(split[0]).toBeCloseTo(0);
  // 같이 잰 시험이 없으면 모릅니다.
  expect(api.publicEdge(axis, [c("a", { tb: 60 }), c("b", { vtb: 60 }), c("d", null)])).toEqual([null, null, null]);
  // 화면 · 순위 파일에는 잰 기관을 같이 냅니다.
  expect(api.publicValues(api.AXES[0], { tb: 61.6, vtb: 47, ab: null })).toEqual([["Terminal-Bench 4.1", 61.6, "Artificial Analysis"], ["Terminal-Bench 4.1", 47, "Vals AI"]]);
});

// HERDR 한국어 판: 회사 발표는 독립 기관이 재지 않은 시험만, 자기 모델이 이기면 절반, 한 회사만 냈으면 다시 절반입니다.
test("company comparison tables count less when the company's own model wins or nobody else confirms them", () => {
  const axis = { id: "agent" }, kept = [...api.ANNOUNCED];
  const pool = [{ kind: "claude", id: "a" }, { kind: "codex", id: "b" }];
  const edge = (...rows: any[]) => { api.ANNOUNCED.splice(0, api.ANNOUNCED.length, ...rows.map(([by, x, y]) => ({ by, at: "", url: "", test: "T", axes: ["agent"], scores: { a: x, b: y } }))); return api.companyEdge(axis, pool)[0]; };
  try {
    // 셋째 회사가 낸 비교 하나: 0.5(차이) × 0.5(한 회사만)
    expect(edge(["antigravity", 100, 50])).toBeCloseTo(0.25);
    // 자기 모델이 이긴 비교: 다시 절반. 진 비교는 그대로입니다.
    expect(edge(["claude", 100, 50])).toBeCloseTo(0.125);
    expect(edge(["claude", 50, 100])).toBeCloseTo(-0.25);
    // 두 회사가 같은 말을 하면 한 회사 몫의 깎기가 없고, 엇갈리면 서로 지웁니다.
    expect(edge(["claude", 100, 50], ["antigravity", 100, 50])).toBeCloseTo(0.375);
    expect(edge(["claude", 100, 50], ["codex", 50, 100])).toBeCloseTo(0);
    // 한 회사가 여러 줄을 내도 한 표입니다.
    expect(edge(["antigravity", 100, 50], ["antigravity", 100, 50])).toBeCloseTo(0.25);
    expect(edge()).toBe(0);
  } finally {
    api.ANNOUNCED.splice(0, api.ANNOUNCED.length, ...kept);
  }
  // 독립 기관이 잰 시험은 회사 표에서 가져오지 않고, 견주는 모델은 모두 수치 표에 있습니다.
  const measured = /^(Terminal-Bench|AutomationBench|FrontierCode|MMMU-Pro|VIALS|MKA|Vals |SWE-bench Multimodal|Code Migration|Vibe Code)/;
  expect(api.ANNOUNCED.filter((r: any) => measured.test(r.test))).toEqual([]);
  const known = new Set(api.BENCH.map((b: any) => b.id));
  expect(api.ANNOUNCED.flatMap((r: any) => Object.keys(r.scores)).filter((id: string) => !known.has(id))).toEqual([]);
  // 한 줄에 칸의 모델이 둘 이상 있어야 보입니다.
  const cell = api.announcedIn(api.AXES[0], [{ kind: "claude", id: "claude-haiku-5-5" }, { kind: "codex", id: "gpt-6-luna" }]);
  expect(cell.map((r: any) => [r.by, r.test, r.scores])).toEqual([["claude", "OSWorld 2.1", { "claude-haiku-5-5": 72.4, "gpt-6-luna": 48.9 }]]);
});

// HERDR 한국어 판: 그림 만들기 · 영상 · 소리는 모든 회사가 할 수 있는 일이 아니라, 적은 줄로만 세고 순위에는 넣지 않습니다.
test("jobs only some companies can do are logged but not ranked", () => {
  for (const axis of ["그림 만들기", "영상 · 소리", "Image making", "Video · audio"]) {
    const d = api.parseDelegation(`2026-12-17 | codex/gpt-6.1-terra/x | ${axis} | 그림 | 받아들임 | 맞음`);
    expect([d.unused, d.media, Boolean(d.axisBad)]).toEqual([true, true, false]);
  }
  const s = api.summarize([], [api.parseDelegation("2026-12-17 | codex/gpt-6.1-terra/x | 그림 만들기 | 그림 | 버림 | 틀림")], NOW);
  expect([s.delegations, s.axisBad]).toEqual([0, []]);
});

test("the ranking file names the next model for each axis and tier with its reason", () => {
  const cands = api.candidatesOf(agents, [{ value: "gemini-4-neon" }]);
  const text = api.rankingText(api.rank(cands, api.summarize([], [], NOW), {}, NOW));
  expect(text).toContain("## 코딩(내 턴의 0%)");
  expect(text).toMatch(/- 경량: 다음 (Claude sonnet|Codex gpt-6\.1-terra) \[탐색 중 0\/5, 지금 1위는 Claude sonnet\]/);
  expect(text).toContain("Antigravity gemini-4-neon");
  expect(text).toContain("맡긴 결과 없음");
  // 공개 수치는 잰 기관을 밝혀 적습니다.
  expect(text).toContain("Artificial Analysis: Terminal-Bench 4.1 65.2");
});

test("each kind of work fills its own cell, and missing results are filled in from public figures", () => {
  const cands = api.candidatesOf(agents, null);
  const dels = [
    ...Array.from({ length: 6 }, () => del("claude", "claude-sonnet-5-5", "agent", 1)),
    ...Array.from({ length: 4 }, () => del("claude", "claude-sonnet-5-5", "reason", 1)),
    ...Array.from({ length: 5 }, () => del("claude", "claude-sonnet-5-5", "image", 1)),
    ...Array.from({ length: 10 }, () => del("codex", "gpt-6.1-terra", "image", 1)),
  ];
  const r = api.rank(cands, api.summarize([], dels, NOW), {}, NOW);
  const light = (axis: string) => r.axes.find((a: any) => a.id === axis).tiers.find((t: any) => t.id === "light");
  // 코딩은 Terra 가 0건이라 다음은 Terra 이고, 순위는 공개 수치로 채워 지금까지의 1위(Sonnet)를 보입니다.
  const agent = light("agent");
  expect([agent.state, agent.basis]).toEqual(["explore", "mixed"]);
  expect(agent.order.map((m: any) => [m.launch, m.rank, m.delegations, m.left, m.short])).toEqual([["gpt-6.1-terra", 2, 0, 5, 20], ["sonnet", 1, 6, 0, 14]]);
  // 그림은 둘 다 5건을 채워 탐색을 마쳤고, 20건이 될 때까지는 공개 수치를 함께 봅니다.
  expect([light("image").state, light("image").basis]).toEqual(["mine", "mixed"]);
  const text = api.rankingText(r);
  expect(text).toContain("- 경량: 다음 Codex gpt-6.1-terra [탐색 중 0/5, 지금 1위는 Claude sonnet] (이 축의 맡긴 결과 없음, 공개 수치를 20/20건만큼 함께 봄");
  expect(text).toContain("  - 그다음 Claude sonnet (맡긴 결과 6건 · 받아들임 100%");
  // 전체 진행은 3종류 × 4등급 × 2후보 × 5건 = 120건 가운데 5 + 4 + 5 + 5 = 19건, 다 채운 칸은 그림 · 경량 하나입니다.
  expect(r.explore).toEqual({ need: 120, got: 19, settled: 1, total: 12, per: 5 });
  // 등급별 표에는 모델마다 종류별 건수를 냅니다.
  const row = r.tiers.find((t: any) => t.id === "light").order.find((m: any) => m.launch === "sonnet");
  expect([row.kinds, row.explored, row.need]).toEqual([{ agent: 6, image: 5, reason: 4 }, 14, 15]);
});

// HERDR 한국어 판: 5건이면 한 건이 20%p 라, 몇 건의 우연이 공개 수치를 뒤집지 않게 기록이 쌓이는 만큼 넘깁니다.
test("a few lucky results do not outrank better public figures, but a lasting difference does", () => {
  const cands = api.candidatesOf(agents, null);
  const rows = (n: number, bad: number) => [
    ...Array.from({ length: n }, () => del("codex", "gpt-6.1-terra", "reason", 1)),
    ...Array.from({ length: n }, (_, i) => del("claude", "claude-sonnet-5-5", "reason", i < bad ? 0 : 1)),
  ];
  const light = (n: number, bad: number) => api.rank(cands, api.summarize([], rows(n, bad), NOW), {}, NOW).axes.find((a: any) => a.id === "reason").tiers.find((t: any) => t.id === "light");
  const first = (n: number, bad: number) => light(n, bad).order.find((m: any) => m.rank === 1).launch;
  // 5건 가운데 하나를 버렸어도 공개 수치가 높은 Sonnet 이 앞서고, 같은 비율이 이어지면 Terra 가 앞섭니다.
  expect(first(5, 1)).toBe("sonnet");
  expect(first(15, 3)).toBe("gpt-6.1-terra");
  // 20건을 채우면 그 종류의 기록만으로 고릅니다.
  expect([light(19, 1).basis, light(20, 1).basis]).toEqual(["mixed", "axis"]);
  expect(light(20, 1).order.map((m: any) => m.short)).toEqual([undefined, undefined]);
});

test("cost decides only between models with close public figures", () => {
  const m = (id: string, pub: number, cost: number) => ({ id, delegations: 0, judged: 0, public: pub, cost });
  const first = (...xs: any[]) => [...xs].sort((x, y) => api.byMerit(x, y, { cost: true }))[0].id;
  expect(first(m("cheap", 0, 0.1), m("good", 0.15, 1))).toBe("good");
  expect(first(m("cheap", 0.1, 0.1), m("good", 0.11, 1))).toBe("cheap");
});

// HERDR 한국어 판: 받아들임 비율은 맡긴 일의 종류에 따라 달라, 다른 축의 기록으로 앞서지 않습니다.
test("a model that only did easy work of another kind does not lead an axis it has no records on", () => {
  const cands = api.candidatesOf(agents, null);
  // Terra 는 그림 점검만 12건 모두 받아들였고, Sonnet 은 코딩 6건 중 하나, 추론 4건 중 둘을 고쳐 썼습니다(등급 전체로는 Terra 가 앞섬).
  const dels = [
    ...Array.from({ length: 12 }, () => del("codex", "gpt-6.1-terra", "image", 1)),
    ...[1, 1, 1, 1, 1, 0.5].map(x => del("claude", "claude-sonnet-5-5", "agent", x)),
    ...[1, 1, 0.5, 0.5].map(x => del("claude", "claude-sonnet-5-5", "reason", x)),
  ];
  const r = api.rank(cands, api.summarize([], dels, NOW), {}, NOW);
  const cell = (id: string) => r.axes.find((a: any) => a.id === id).tiers.find((t: any) => t.id === "light").order;
  const first = Object.fromEntries(r.axes.map((a: any) => [a.id, cell(a.id).find((m: any) => m.rank === 1).launch]));
  expect(first).toMatchObject({ agent: "sonnet", reason: "sonnet", image: "gpt-6.1-terra" });
  // 다음은 종류마다 그 종류의 기록이 적은 쪽이라, 갈린 등급은 다음 모델 하나를 내지 않습니다.
  expect(["agent", "image"].map(id => cell(id)[0].launch)).toEqual(["gpt-6.1-terra", "sonnet"]);
  expect(r.tiers.find((t: any) => t.id === "light").next).toBeNull();
});

test("an axis whose company is pinned is left out of exploration, and a tier left with only pinned cells drops out of the total", () => {
  const cands = api.candidatesOf(agents, null);
  const all = { agent: "codex", image: "codex", reason: "codex" };
  expect(api.rank(cands, api.summarize([], [], NOW), all, NOW).explore).toEqual({ need: 0, got: 0, settled: 0, total: 0, per: 5 });
  const some = api.rank(cands, api.summarize([], [], NOW), { agent: "codex" }, NOW);
  // 4등급 × 2후보 × 남은 2종류 × 5건입니다.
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
  // 경량은 코딩만 Terra 가 1건 앞서 Sonnet 이 다음이고, 나머지는 등급 전체가 적은 Sonnet 입니다. 세 종류가 같아 등급의 다음도 Sonnet 입니다.
  expect(light.next).toBe("claude-sonnet-5-5");
  // 최상위는 모두 0건이라 종류마다 공개 수치가 높은 쪽부터 맡깁니다. 순위도 같은 수치로 매기므로 다음이 곧 1위입니다.
  const heavy = r.axes.map((a: any) => a.tiers.find((t: any) => t.id === "heavy").order);
  expect(heavy.every((o: any) => o[0].rank === 1 && o[0].public + o[0].edge >= o[1].public + o[1].edge)).toBe(true);
});

test("a model the CLI lists from a family the strengths table doesn't know is left out of the ranking and reported", () => {
  const listed = [{ kind: "codex", models: [model("gpt-6.2-sol"), model("gpt-7-nova"), model("gpt-6.9-nova")] }];
  expect(api.candidatesOf(listed, null).map((c: any) => c.id)).toEqual(["gpt-6.2-sol"]);
  // 같은 계열은 가장 새 판만 알립니다.
  expect(api.unknownModels(listed, null)).toEqual([{ kind: "codex", launch: "gpt-7-nova", id: "gpt-7-nova", name: "GPT-7 Nova" }]);
  const auto = { ...api.rank(api.candidatesOf(listed, null), api.summarize([], [], NOW), {}, NOW), unknown: api.unknownModels(listed, null) };
  expect(api.rankingText(auto)).toContain("등급을 몰라 순위에서 빠진 모델: Codex gpt-7-nova");
  // HERDR 한국어 판: 앱 밖 파일(~/.config/herdr-core/strengths.json)에 적으라고, 그 모델로 만든 예시와 함께 알립니다.
  expect(api.rankingText(auto)).toContain("`~/.config/herdr-core/strengths.json` 에 계열과 등급을 적으면(예: `{\"strengths\":[{\"kind\":\"codex\",\"model\":\"gpt-7-nova\",\"tier\":\"Top tier | Standard tier | Light tier | Mini tier\"}]}`) 후보가 됩니다.");
});

test("turn records and delegation results use only the app's file functions, the same on macOS and Windows without sh", async () => {
  const root = "C:/Users/me/AppData/herdr-app/data/chat/turns";
  const at = (days: number) => `${root}/${new Date(NOW - days * DAY).toISOString().slice(0, 10)}.jsonl`;
  const line = (days: number) => JSON.stringify(turn("claude-opus-5-5", "agent", "ok", days));
  // 보관 기한(180일)이 지난 날과, 1 MiB 를 넘는 날이 있습니다.
  const files = new Map<string, string>([[at(200), `${line(200)}\n`], [at(2), `${line(2)}\n${"x".repeat(2 * 1024 * 1024)}\n`]]);
  const calls: string[] = [];
  const io = new Function("appHome", "home", "listDir", "readLines", "appendTextFile", "removeFile", "exec", `${strengths}\n${turnlog}; return { appendRecord, readRecords, readDelegations };`)(
    () => "C:/Users/me/AppData/herdr-app",
    () => "C:/Users/me",
    async (dir: string) => {
      const kids = [...files.keys()].filter(f => f.startsWith(`${dir}/`));
      return kids.length ? kids.map(f => ({ name: f.slice(dir.length + 1), dir: false, size: files.get(f)!.length, modified: 0 })) : null;
    },
    async (path: string, o: { from?: string; count?: number } = {}) => {
      if (!files.has(path)) return null;
      const lines = files.get(path)!.replace(/\n$/, "").split("\n");
      return o.from === "end" && o.count ? lines.slice(-o.count) : lines;
    },
    async (path: string, text: string) => {
      await Promise.resolve();
      files.set(path, (files.get(path) ?? "") + text);
    },
    async (path: string) => files.delete(path),
    async (cmd: string) => {
      calls.push(cmd);
      throw new Error(`cannot start ${cmd}: program not found`);
    },
  );
  // 두 탭이 동시에 써도 두 줄 모두 남습니다(앱의 appendTextFile 이 한 번에 덧붙임).
  await Promise.all([io.appendRecord(turn("claude-opus-5-5", "agent")), io.appendRecord(turn("gpt-6.2-sol", "reason", "ok", 1, "codex"))]);
  expect(files.get(at(1))?.trim().split("\n").length).toBe(2);
  // 지난 파일은 지우고, 1 MiB 를 넘는 날도 읽습니다.
  const records = await io.readRecords(NOW);
  expect(files.has(at(200))).toBe(false);
  expect(records.map((r: any) => r.at).sort()).toEqual([ago(2), ago(1), ago(1)]);
  files.set("C:/Users/me/.config/herdr-core/delegations.log", "2026-12-17 | codex/gpt-6.1-terra/low | 그림 이해 | 스크린샷 | 받아들임 | 맞음\n");
  expect((await io.readDelegations()).map((d: any) => d.model)).toEqual(["gpt-6.1-terra"]);
  // 못 읽은 줄은 세고, 그 줄도 돌려줍니다(판정 창 안의 것만).
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const bad = `${day(Date.now() - DAY)} | codex/inherited/default | 코딩 | 창 고치기 | 받아들임 | 맞음`;
  files.set("C:/Users/me/.config/herdr-core/delegations.log", `${bad}\n${day(Date.now() - 200 * DAY)} | codex/inherited/x | 코딩 | 옛일 | 버림 | b\n`);
  const read = await io.readDelegations();
  expect([read.length, read.bad, read.badLines]).toEqual([0, 1, [bad]]);
  // sh 같은 다른 프로그램은 부르지 않습니다.
  expect(calls).toEqual([]);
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
  expect(api.launchesAgent("cat > a <<'EOF'\nx\nEOF\nhc run --bg --name r4 agy --mode plan -p hi")).toBe(true);
  // 예전에 띄우던 gemini 도 기록에서는 그대로 셉니다.
  expect(api.launchesAgent("hc run --bg --name r5 gemini -p hi")).toBe(true);
});

// HERDR 한국어 판: 12-18 모델 고르기 검토에서 나온 경우들입니다.
test("delegation lines are read leniently in the result column only, and lines in the wrong shape are counted", () => {
  const p = (l: string) => api.parseDelegation(l);
  expect(p("2026-12-17 | Codex/gpt-6.2-sol/medium | 추론 | 검토 | 고쳐씀 | 버림 대신 고쳐 씀")).toMatchObject({ kind: "codex", model: "gpt-6.2-sol", axis: "reason", outcome: 0.5 });
  expect(p("2026-12-17 | OpenAI/gpt-6.2-sol | Reasoning | a | b | 받아들임 | 이유")).toMatchObject({ kind: "codex", axis: "reason", outcome: 1 });
  // 회사 칸에 gemini · agy · google 로 적은 줄은 모두 Antigravity 입니다.
  for (const company of ["gemini", "agy", "Google", "antigravity"]) {
    expect(p(`2026-12-17 | ${company}/gemini-4-neon | 추론 | a | 받아들임 | 이유`)).toMatchObject({ kind: "antigravity", model: "gemini-4-neon" });
  }
  // 맡긴 일 · 이유에 결과 낱말이 들어 있어도 결과 칸만 봅니다.
  expect(p("2026-12-17 | claude/opus | 버림 처리 고치기 | 받아들임 | 맞음")).toMatchObject({ axis: null, outcome: 1 });
  expect(p("2026-12-17 | foo/bar | 추론 | x | 받아들임 | y")).toMatchObject({ bad: true });
  expect(p("# 메모")).toBe(null);
});

test("records before a model's reset are left out, and the reset model explores again from zero", () => {
  const cands = api.candidatesOf(agents, null);
  const dels = Array.from({ length: 10 }, (_, i) => ({ ...del("claude", "claude-opus-5-5", "reason", 1, 3), line: i }))
    .concat(Array.from({ length: 10 }, (_, i) => ({ ...del("codex", "gpt-6.2-sol", "reason", 1, 3), line: 10 + i })));
  const cellOf = (r: any) => r.axes.find((a: any) => a.id === "reason").tiers.find((t: any) => t.id === "medium");
  expect(cellOf(api.rank(cands, api.summarize([], dels, NOW), {}, NOW)).state).not.toBe("explore");
  // 다시 쌓기를 누른 뒤 덧붙은 결과(줄 20부터)만 셉니다. 누르기 전 턴도 뺍니다.
  const resets = { "claude:claude-opus-5-5": { at: NOW - DAY, line: 20 } };
  const after = api.rank(cands, api.summarize([turn("claude-opus-5-5", "reason", "ok", 2)], [...dels, { ...del("claude", "claude-opus-5-5", "reason", 1, 0), line: 20 }], NOW, resets), {}, NOW, resets);
  const medium = after.tiers.find((t: any) => t.id === "medium");
  expect(medium.exploring).toBe(true);
  expect([cellOf(after).state, cellOf(after).order[0].id, cellOf(after).order[0].left]).toEqual(["explore", "claude-opus-5-5", 4]);
  expect(medium.order.find((m: any) => m.id === "claude-opus-5-5")).toMatchObject({ explored: 1, turns: 0, reset: NOW - DAY });
});

test("exploration ends by cumulative results, not by the 90-day window, and never while every axis is chosen by the user", () => {
  const cands = api.candidatesOf(agents, null);
  const old = [...Array.from({ length: 10 }, () => del("claude", "claude-opus-5-5", "reason", 1, 120)), ...Array.from({ length: 10 }, () => del("codex", "gpt-6.2-sol", "reason", 1, 120))];
  // 창(90일) 밖의 기록으로 다 채운 칸은 탐색으로 되돌아가지 않고, 창 안의 기록만 다시 채웁니다.
  expect(api.rank(cands, api.summarize([], old, NOW), {}, NOW).axes.find((a: any) => a.id === "reason").tiers.find((t: any) => t.id === "medium").state).toBe("refill");
  const all = { agent: "codex", image: "codex", reason: "codex" };
  const pinned = api.rank(cands, api.summarize([], [], NOW), all, NOW);
  expect(pinned.tiers.every((t: any) => !t.exploring)).toBe(true);
  expect(pinned.explore).toMatchObject({ need: 0, total: 0 });
});

test("the model with the fewest results of that kind goes next, whatever it did in other kinds", () => {
  const cands = api.candidatesOf(agents, null);
  // 경량: Sonnet 은 코딩 3건, Terra 는 코딩 1건 + 추론 7건입니다. 등급 전체는 Terra 가 많아도 코딩은 Terra 가 다음입니다.
  const dels = [...Array.from({ length: 3 }, () => del("claude", "claude-sonnet-5-5", "agent", 1)), del("codex", "gpt-6.1-terra", "agent", 1), ...Array.from({ length: 7 }, () => del("codex", "gpt-6.1-terra", "reason", 1))];
  const r = api.rank(cands, api.summarize([], dels, NOW), {}, NOW);
  const next = Object.fromEntries(r.axes.map((a: any) => [a.id, a.tiers.find((t: any) => t.id === "light").order[0].launch]));
  // 그 종류의 건수가 같으면(그림 0건) 등급 전체가 적은 쪽입니다.
  expect(next).toEqual({ agent: "gpt-6.1-terra", image: "sonnet", reason: "sonnet" });
  expect(r.tiers.find((t: any) => t.id === "light").next).toBeNull();
});

test("turn reliability only orders a cell when every candidate has enough turns", () => {
  const cands = api.candidatesOf(agents, null);
  const dels = [...Array.from({ length: 10 }, () => del("claude", "claude-opus-5-5", "reason", 1)), ...Array.from({ length: 10 }, () => del("codex", "gpt-6.2-sol", "reason", 1))];
  // Opus 는 턴 20건 중 8건 실패, Sol 은 턴 기록이 없습니다. 받아들임이 같으면 정상 비율이 아니라 공개 수치로 가릅니다.
  const turns = [...Array.from({ length: 12 }, () => turn("claude-opus-5-5", "reason")), ...Array.from({ length: 8 }, () => turn("claude-opus-5-5", "reason", "error"))];
  const cell = api.rank(cands, api.summarize(turns, dels, NOW), {}, NOW).axes.find((a: any) => a.id === "reason").tiers.find((t: any) => t.id === "medium");
  const byPublic = [...cell.order].sort((a: any, b: any) => (b.public ?? -1) - (a.public ?? -1))[0].id;
  expect(cell.order[0].id).toBe(byPublic);
});

test("the since date is this computer's local date, recent delegations are not counted as missing yet, and failed launches are not delegations", () => {
  const first = { ...turn("claude-opus-5-5", "agent"), at: new Date(2026, 11, 17, 0, 30).toISOString() };
  const s = api.summarize([first], [], new Date(2026, 11, 18, 12).getTime());
  expect(s.since).toBe("2026-12-17");
  const recent = { ...turn("claude-opus-5-5", "agent", "ok", 0), at: new Date(NOW - 10 * 60000).toISOString(), v: 3, signals: { delegated: 2 } };
  expect(api.summarize([recent], [], NOW)).toMatchObject({ delegatedTurns: 2, unlogged: 0 });
  const run = (cmd: string, status = "done") => ({ kind: "tool", verb: "Run", command: cmd, status });
  expect(api.signalsOf([], [run("hc run --bg codex-review x", "error"), { kind: "tool", verb: "Agent", status: "stopped" }]).delegated).toBe(0);
  // 맡기기 · 결과 적기만 한 턴은 코딩이 아닙니다.
  const book = api.signalsOf([], [run("hc run --bg codex-review x"), run("hc wait --children all"), run("hc kill r1"), run("printf '%s\\n' 'x' >> ~/.config/herdr-core/delegations.log")]);
  expect([book.delegated, book.shell, book.edits, api.axisOf(book)]).toEqual([1, 0, 0, "reason"]);
});

// HERDR 한국어 판: 쓰지 않은 맡김(안 씀)과 넘기기입니다.
test("an unused delegation line counts as logged for missing results but not as a result for ranking", () => {
  const u = api.parseDelegation("2026-12-18 | claude/opus/default | 추론 · 판단 | 검토(멈추고 다시 띄움) | 안 씀 | 다시 띄운 쪽을 씀");
  expect(u).toMatchObject({ unused: true, model: "claude-opus-5-6", axis: null });
  expect(u.outcome).toBeUndefined();
  // 모델을 못 읽어도 날짜와 안 씀이면 읽습니다(못 읽은 줄로 세지 않음).
  expect(api.parseDelegation("2026-12-18 | 모름/아무개 | 찾기 | 안 씀 | 사용자가 멈춤")).toMatchObject({ unused: true, kind: null });
  // 이유 칸에만 안 씀이 있으면 결과로 보지 않습니다.
  expect(api.parseDelegation("2026-12-18 | claude/opus/default | 추론 · 판단 | 검토 | 받아들임 | 안 씀이라 적을 뻔함")?.outcome).toBe(1);
  const turns = [{ ...turn("claude-opus-5-5", "reason", "ok", 1), v: 3, signals: { delegated: 2 } }];
  const dels = [{ ...del("codex", "gpt-6.2-sol", "reason", 1, 0), line: 0 }, { ...u, line: 1 }];
  const s = api.summarize(turns, dels, NOW);
  expect([s.unlogged, s.delegations]).toEqual([0, 1]);
  expect(s.overall.find((m: any) => m.model === "claude-opus-5-5")?.delegations.length ?? 0).toBe(0);
});

test("skipping missing results counts again only the turns and result lines after it", () => {
  const old = { ...turn("claude-opus-5-5", "reason", "ok", 1), v: 3, signals: { delegated: 5, inherited: 2 } };
  const fresh = { ...turn("claude-opus-5-5", "reason", "ok", 0), at: new Date(NOW - 2 * 3600000).toISOString(), v: 3, signals: { delegated: 2 } };
  const dels = [{ ...del("codex", "gpt-6.2-sol", "reason", 1, 1), line: 0 }, { ...del("codex", "gpt-6.2-sol", "reason", 1, 0), line: 1 }];
  // 모델 없이 띄운 하위 에이전트 2번은 맡김으로 세지 않습니다: 모델을 정한 맡김 3 + 2 = 5번에 결과 2줄이라 3건입니다.
  expect(api.summarize([old, fresh], dels, NOW).unlogged).toBe(3);
  const ack = { at: NOW - 3 * 3600000, line: 1 };
  const s = api.summarize([old, fresh], dels, NOW, {}, ack);
  // 넘긴 뒤 맡김 2번 가운데 1줄이 적혔습니다. 물려받은 수 · 맡긴 결과 수는 넘기기와 상관없습니다.
  expect([s.delegatedTurns, s.unlogged, s.inherited, s.delegations]).toEqual([2, 1, 2, 2]);
  // 기록이 기준 줄 수보다 줄었으면(손으로 지움) 날짜로 봅니다.
  const shrunk = Object.assign([{ ...del("codex", "gpt-6.2-sol", "reason", 1, 0), line: 0 }], { total: 1 });
  expect(api.summarize([old, fresh], shrunk, NOW, {}, { at: NOW - 3 * 3600000, line: 9 }).unlogged).toBe(1);
});

test("a GPT id's whole tail is its family, so a new variant is reported instead of joining an existing family", () => {
  expect(api.familyOf("gpt-6.2-sol-mini")).toEqual({ family: "sol-mini", version: "6.2" });
  expect(api.tierOf("codex", "gpt-6.2-sol-mini")).toBe(null);
});


// HERDR 한국어 판: 모델 고르기 수정 재검토에서 나온 경우들입니다.
test("after exploring, a candidate with too few recent results is refilled first, so a failing leader does not stay on top", () => {
  const cands = api.candidatesOf(agents, null);
  // Opus 는 최근 5건을 모두 버렸고, Sol 은 120일 전 10건을 모두 받아들였습니다(창 안 0건).
  const dels = [...Array.from({ length: 5 }, () => del("claude", "claude-opus-5-5", "reason", 0)), ...Array.from({ length: 5 }, () => del("claude", "claude-opus-5-5", "reason", 0, 120)),
    ...Array.from({ length: 10 }, () => del("codex", "gpt-6.2-sol", "reason", 1, 120))];
  const r = api.rank(cands, api.summarize([], dels, NOW), {}, NOW);
  const cell = r.axes.find((a: any) => a.id === "reason").tiers.find((t: any) => t.id === "medium");
  expect([cell.state, cell.order[0].id]).toEqual(["refill", "gpt-6.2-sol"]);
  expect(r.tiers.find((t: any) => t.id === "medium").next).toBe("gpt-6.2-sol");
});

test("a reset only changes that model's judgment, not the record totals, axis shares, since date or missing results", () => {
  const turns = [{ ...turn("claude-opus-5-5", "agent", "ok", 5), v: 3, signals: { delegated: 1 } }, turn("claude-opus-5-5", "reason", "ok", 3), turn("gpt-6.2-sol", "reason", "ok", 1, "codex")];
  const dels = [{ ...del("codex", "gpt-6.2-sol", "reason", 1, 4), line: 0 }];
  const plain = api.summarize(turns, dels, NOW);
  const resets = { "claude:claude-opus-5-5": { at: NOW - DAY, line: 5 }, "codex:gpt-6.2-sol": { at: NOW - DAY, line: 1 } };
  const reset = api.summarize(turns, dels, NOW, resets);
  for (const k of ["turns", "delegations", "since", "delegatedTurns", "unlogged"]) expect(reset[k]).toEqual(plain[k]);
  expect(reset.axes.map((a: any) => a.share)).toEqual(plain.axes.map((a: any) => a.share));
  expect(reset.overall.find((m: any) => m.model === "claude-opus-5-5")?.turns ?? 0).toBe(0);
  // 기록이 기준 줄 수보다 줄었으면(손으로 지움) 날짜로 봅니다.
  const shrunk: any = [{ ...del("codex", "gpt-6.2-sol", "reason", 1, 0), line: 0 }];
  shrunk.total = 1;
  expect(api.summarize([], shrunk, NOW, { "codex:gpt-6.2-sol": { at: NOW - DAY, line: 5 } }).overall[0].delegations).toBe(1);
});

test("bookkeeping is only hc commands that handle delegated agents and writes to the results log; real work through hc still counts", () => {
  const run = (cmd: string) => ({ kind: "tool", verb: "Run", command: cmd, status: "done" });
  const edit = (target = "src/a.rs") => ({ kind: "tool", verb: "Edit", target, status: "done" });
  expect(api.axisOf(api.signalsOf([], [edit(), run("hc exec --on win cargo test")]))).toBe("agent");
  const heredoc = "cat >> ~/.config/herdr-core/delegations.log <<'EOF'\n2026-12-18 | codex/gpt-6.2-sol | 추론 | 검토 | 받아들임 | 맞음\nEOF";
  expect(api.axisOf(api.signalsOf([], [run("hc run --bg codex-review x"), run(heredoc)]))).toBe("reason");
  expect(api.signalsOf([], [edit("/Users/me/.config/herdr-core/delegations.log")]).edits).toBe(0);
});

test("hc run inside quoted text, a here-string or a help request is not a delegation", () => {
  expect(api.agentLaunches("echo \"done; hc run claude-review x\"")).toBe(0);
  expect(api.agentLaunches("git commit -m \"a | hc run codex x\"")).toBe(0);
  expect(api.agentLaunches("git commit -m \"제목\n\nhc run claude-review 로 검토합니다\"")).toBe(0);
  expect(api.agentLaunches("hc run codex --help")).toBe(0);
  expect(api.agentLaunches("cat <<< \"x\"\nhc run --bg codex")).toBe(1);
});

test("result and axis cells are read with trailing notes, table or list shapes and more spellings", () => {
  const p = (l: string) => api.parseDelegation(l);
  expect(p("2026-12-17 | claude/opus | 추론/판단 | 검토 | 받아들임(확인함) | 맞음")).toMatchObject({ axis: "reason", outcome: 1 });
  expect(p("| 2026-12-17 | codex/gpt-6.2-sol | 이미지 | 그림 | 일부 고쳐 씀. | 일부 |")).toMatchObject({ axis: "image", outcome: 0.5 });
  expect(p("- 2026-12-17 | codex/gpt-6.2-sol | 코딩 | 수정 | discard | 틀림")).toMatchObject({ axis: "agent", outcome: 0 });
  expect(p("2026-12-17 | codex/gpt-6.2-sol | 추론 | 받아들임")).toMatchObject({ axis: "reason", outcome: 1 });
});

test("subagents started without a model are counted as running on the chat's own model, and the ranking file says so", () => {
  const agent = (o: Record<string, unknown> = {}) => ({ kind: "tool", verb: "Agent", status: "done", ...o });
  // model 없이 띄운 것만 셉니다. 실패 · 되돌아온 호출(훅이 막음)은 맡김으로도 물려받음으로도 세지 않습니다.
  const s = api.signalsOf([], [agent({ inherited: true }), agent({ inherited: false, model: "Sonnet" }), agent({ inherited: true, status: "error" }), agent({ inherited: true, status: "denied" })]);
  expect(s.delegated).toBe(2);
  expect(s.inherited).toBe(1);
  const t1 = { ...turn("claude-opus-5-5", "reason"), v: 3, signals: { delegated: 6, inherited: 6 } };
  const t2 = { ...turn("claude-opus-5-5", "reason"), v: 3, signals: { delegated: 1 } };
  const r = api.rank(api.candidatesOf(agents, null), api.summarize([t1, t2], [], NOW), {}, NOW);
  expect(r.inherited).toBe(6);
  expect(api.rankingText(r)).toContain("하위 에이전트를 model 없이 띄워 대화의 모델을 그대로 물려받은 것이 6번 있습니다");
  // 없으면 그 줄을 쓰지 않습니다.
  expect(api.rankingText(api.rank(api.candidatesOf(agents, null), api.summarize([t2], [], NOW), {}, NOW))).not.toContain("물려받은");
});

test("the next-model file names each tier's next model with the hc commands to launch it, and the companies at their limit", () => {
  const auto = { tiers: [
    { id: "light", exploring: true, next: "gpt-6.1-terra", order: [{ kind: "codex", launch: "gpt-6.1-terra", id: "gpt-6.1-terra", name: "GPT-6.1 Terra" }, { kind: "claude", launch: "sonnet", id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" }] },
    { id: "medium", exploring: false, next: null, order: [{ kind: "claude", launch: "opus", id: "claude-opus-5-5", name: "Claude Opus 5.5" }] },
  ] };
  const agents = [{ kind: "claude", usage: [{ label: "Weekly", percent: 100 }] }, { kind: "codex", usage: [{ label: "Weekly", percent: 63 }] }];
  const n = api.nextModels(auto, agents, { agent: "claude", image: null }, 5);
  expect(n.at).toBe(5);
  expect(n.limited).toEqual(["claude"]);
  expect(n.pinned).toEqual(["claude"]);
  expect(n.tiers.light).toEqual({ ko: "경량", exploring: true, pair: false, next: { kind: "codex", launch: "gpt-6.1-terra", name: "GPT-6.1 Terra",
    review: "codex --no-daemon -m gpt-6.1-terra -s read-only -a never", work: "codex --no-daemon -m gpt-6.1-terra -s workspace-write -a never",
    exec: "codex exec -c approval_policy=never -s read-only -o <answer file> -m gpt-6.1-terra" }, axes: {} });
  expect(n.tiers.medium).toEqual({ ko: "표준", exploring: false, pair: false, next: null, axes: {} });
  // agy 는 뒤에 붙는 할 일을 -i 로만 받습니다.
  const neon = { tiers: [{ id: "medium", next: "gemini-4-neon", order: [{ kind: "antigravity", launch: "gemini-4-neon", id: "gemini-4-neon", name: "Gemini 4 Neon" }] }] };
  expect(api.nextModels(neon, [], {}, 5).tiers.medium.next).toMatchObject({ review: "agy --model gemini-4-neon --mode plan -i", work: "agy --model gemini-4-neon --mode accept-edits -i" });
  // 종류마다 다음 모델과 기록을 채우는 중인지를 같이 씁니다(훅이 description 의 [종류] 로 찾음).
  const cell = (state: string, order: any[]) => ({ id: "light", state, order });
  const axes = [{ id: "agent", tiers: [cell("explore", auto.tiers[0].order)] }, { id: "reason", tiers: [cell("mine", [...auto.tiers[0].order].reverse())] }, { id: "image", tiers: [cell("refill", auto.tiers[0].order)] }];
  const light = api.nextModels({ ...auto, axes }, agents, {}, 5).tiers.light.axes;
  expect(Object.entries(light).map(([id, x]: any) => [id, x.name, x.filling, x.next.launch])).toEqual([["agent", "Coding", true, "gpt-6.1-terra"], ["reason", "Reasoning", false, "sonnet"], ["image", "Image understanding", true, "gpt-6.1-terra"]]);
});

// HERDR 한국어 판: 앱 밖 파일(~/.config/herdr-core/strengths.json)로 강점 · 공개 수치 · 단가 표를 덮는 것(strengths.js 의 overrideTables)과
// 같은 계열의 새 판을 알리는 것(roster.js 의 versionChanges · recentChanges)입니다.
test("the strengths file adds a new family as a candidate, changes only the fields it gives, and skips entries in the wrong shape", () => {
  const listed = [
    { kind: "codex", models: [model("gpt-6.2-sol"), model("gpt-7-nova")] },
    { kind: "claude", models: [model("mythos", "claude-mythos-5-2")] },
  ];
  expect(api.candidatesOf(listed, null).map((c: any) => c.id)).toEqual(["gpt-6.2-sol"]);
  try {
    const taken = api.overrideTables({
      strengths: [
        { kind: "codex", model: "gpt-7-nova", tier: "Top tier", good: "New family" },
        // Claude 는 정확한 id 로도 적습니다.
        { kind: "claude", model: "claude-mythos-5-2", tier: "Top tier" },
        { kind: "codex", model: "gpt-6.2-sol", tier: "Light tier" },
        // 등급 이름 · 회사가 틀렸거나 꼴이 아닌 항목은 건너뜁니다.
        { kind: "codex", model: "gpt-7-x", tier: "Huge tier" }, { kind: "openai", model: "gpt-7-y", tier: "Top tier" }, "bad",
      ],
      bench: [{ kind: "codex", id: "gpt-7-nova", iq: [70, 60], tb: 70, fc: "high" }, { kind: "codex", id: "gpt-6.2-sol", speed: 99 }],
      prices: { "gpt-7-nova": { in: 5, out: 25 }, "gpt-6.2-sol": { in: 3 }, "half-price": { in: 1 } },
    });
    api.rebuildTiers();
    expect(taken).toBe(7);
    const cands = api.candidatesOf(listed, null);
    expect(cands.map((c: any) => c.id).sort()).toEqual(["claude-mythos-5-2", "gpt-6.2-sol", "gpt-7-nova"]);
    expect(api.unknownModels(listed, null)).toEqual([]);
    const nova = cands.find((c: any) => c.id === "gpt-7-nova");
    expect(nova).toMatchObject({ tier: "heavy", benchOther: null, bench: { model: "gpt-7-nova", iq: [70, 60], tb: 70, fc: null } });
    expect(api.tierOf("claude", "claude-mythos-5-2")).toBe("heavy");
    // 이미 있는 행은 적은 칸만 바뀝니다(Sol 의 등급 · 속도 · 입력 단가).
    expect(api.tierOf("codex", "gpt-6.2-sol")).toBe("light");
    expect(cands.find((c: any) => c.id === "gpt-6.2-sol").bench).toMatchObject({ speed: 99, iq: [54, 48], task: 1.14 });
    expect(api.STRENGTHS.find((x: any) => x.model === "gpt-6.2-sol").good).toBe("Writing and testing code, document drafts, multi-step work");
    expect(api.PRICES["gpt-6.2-sol"]).toEqual({ in: 3, out: 10, read: 0.1, write: 2 });
    expect(api.costOf({ model: "gpt-7-nova", tokens: { uncached: 1e6, output: 1e6 } })).toBeCloseTo(30, 9);
    // 입력 · 출력 단가가 다 없는 새 단가는 넣지 않습니다.
    expect(api.PRICES["half-price"]).toBeUndefined();
  } finally {
    api.overrideTables(null);
    api.rebuildTiers();
  }
  // 파일이 없거나 깨졌으면(객체가 아님) 내장 표로 돌아갑니다.
  for (const broken of [null, "not json", [1, 2], { strengths: "x", bench: 3, prices: [] }]) {
    expect(api.overrideTables(broken)).toBe(0);
    api.rebuildTiers();
    expect(api.candidatesOf(listed, null).map((c: any) => c.id)).toEqual(["gpt-6.2-sol"]);
    expect(api.tierOf("codex", "gpt-6.2-sol")).toBe("medium");
    expect(api.PRICES["gpt-7-nova"]).toBeUndefined();
    expect(api.PRICES["gpt-6.2-sol"].in).toBe(2);
    expect(api.BENCH.find((b: any) => b.id === "gpt-6.2-sol").speed).toBe(66);
  }
  // 파일이 받는 등급 이름은 turnlog.js 의 등급 이름과 같습니다.
  expect([...new Set(api.STRENGTHS.map((x: any) => x.tier))].sort()).toEqual(api.TIERS.map((t: any) => t.name).sort());
});

test("a newer version in a family is recorded, but not on the first run, for a family seen for the first time or for going back to an older version", () => {
  const codex = (ids: string[]) => api.candidatesOf([{ kind: "codex", models: ids.map(v => model(v)) }], null);
  // 처음 켤 때(지난 값 없음)는 적어만 둡니다.
  const first = api.versionChanges(codex(["gpt-6.2-sol", "gpt-6.3-astra"]), null, null, NOW);
  expect(first).toEqual({ versions: { "codex:sol": "gpt-6.2-sol", "codex:astra": "gpt-6.3-astra" }, changes: [] });
  // Sol 이 새 판이 되고 Luna 계열이 처음 보이면, Sol 만 남깁니다.
  const next = api.versionChanges(codex(["gpt-6.4-sol", "gpt-6.3-astra", "gpt-6-luna"]), first.versions, first.changes, NOW + 1000);
  expect(next.changes).toEqual([{ kind: "codex", from: "gpt-6.2-sol", to: "gpt-6.4-sol", at: NOW + 1000 }]);
  expect(next.versions).toEqual({ "codex:sol": "gpt-6.4-sol", "codex:astra": "gpt-6.3-astra", "codex:luna": "gpt-6-luna" });
  // 같은 목록이면 추가하지 않습니다.
  expect(api.versionChanges(codex(["gpt-6.4-sol"]), next.versions, next.changes, NOW + 2000).changes).toEqual(next.changes);
  // 옛 판으로 돌아가면(계정을 바꿔 옛 판만 보임) 알리지 않고, 빠진 계열(Astra)도 지난 값을 둡니다.
  const back = api.versionChanges(codex(["gpt-6.2-sol"]), next.versions, next.changes, NOW + 3000);
  expect(back.changes).toEqual(next.changes);
  expect(back.versions).toEqual(next.versions);
  // 다시 새 판이 보여도 이미 본 판이라 또 알리지 않습니다.
  expect(api.versionChanges(codex(["gpt-6.4-sol"]), back.versions, back.changes, NOW + 4000).changes).toEqual(next.changes);
  // 14일이 지난 기록은 빠지고, 최근 10개만 남습니다.
  const old = { kind: "codex", from: "gpt-6-terra", to: "gpt-6.1-terra", at: NOW - 15 * DAY };
  const many = Array.from({ length: 12 }, (_, i) => ({ kind: "codex", from: `gpt-6.${i}-sol`, to: `gpt-6.${i + 1}-sol`, at: NOW - (12 - i) * 1000 }));
  const kept = api.versionChanges([], next.versions, [old, ...many], NOW).changes;
  expect(kept.length).toBe(10);
  expect(kept[0].to).toBe("gpt-6.3-sol");
  expect(kept).not.toContainEqual(old);
});

test("recent new versions say where the public numbers come from, and the ranking file lists them", () => {
  // 표에 수치가 없는 새 판의 예로 가상의 Opus 5.7 을 씁니다.
  const cands = api.candidatesOf([{ kind: "claude", models: [model("opus", "claude-opus-5-7")] }, { kind: "codex", models: [model("gpt-6.3-astra")] }], null);
  const changes = [
    { kind: "claude", from: "claude-opus-5-6", to: "claude-opus-5-7", at: NOW - DAY },
    { kind: "codex", from: "gpt-6.2-astra", to: "gpt-6.3-astra", at: NOW - 2 * DAY },
    { kind: "codex", from: "gpt-6-luna", to: "gpt-6.1-luna", at: NOW - 20 * DAY },
  ];
  const shown = api.recentChanges(changes, cands, NOW);
  // Opus 5.7 은 표에 수치가 없어 Opus 5.6 수치를 쓰고, Astra 6.3 은 자기 수치가 있습니다.
  expect(shown).toEqual([
    { ...changes[0], fromName: "Opus 5.6", toName: "Opus 5.7", numbersFrom: "Opus 5.6" },
    { ...changes[1], fromName: "GPT-6.2 Astra", toName: "GPT-6.3 Astra", numbersFrom: null },
  ]);
  const ranked = api.rank(cands, api.summarize([], [], NOW), {}, NOW);
  expect(api.rankingText({ ...ranked, changes: shown })).toContain("최근 14일 안에 새 판으로 바뀐 모델: Opus 5.6 → Opus 5.7(공개 수치는 Opus 5.6 기준), GPT-6.2 Astra → GPT-6.3 Astra. 새 판은 그 계열의 등급을 그대로 쓰고 기록은 새로 쌓습니다.");
  expect(api.rankingText({ ...ranked, changes: [] })).not.toContain("새 판으로 바뀐");
});

// HERDR 한국어 판: 맡김 띄우기(hc run · codex exec · claude -p)를 모델 · 폴더 · 이름까지 읽고, --version 같은 띄우기 확인은 맡김이 아닙니다.
test("launches read hc run, codex exec and claude -p with their folder, name, model and effort, but not version or help checks", () => {
  expect(api.launchesOf('hc run --bg --name rev --cwd ~/w codex --no-daemon -m gpt-6.2-sol -c model_reasoning_effort=high -s read-only "검토"'))
    .toEqual([{ kind: "codex", via: "hc", cwd: "~/w", name: "rev", model: "gpt-6.2-sol", effort: "high" }]);
  expect(api.launchesOf('cd ~/w && codex exec -C /w -m gpt-6-luna -c approval_policy=never -s read-only -o /tmp/a.md "찾기" > /tmp/e.jsonl'))
    .toEqual([{ kind: "codex", via: "exec", cwd: "/w", model: "gpt-6-luna", effort: null }]);
  expect(api.launchesOf('claude -p --permission-mode plan --model haiku "요약"')).toEqual([{ kind: "claude", via: "exec", cwd: null, model: "haiku", effort: null }]);
  expect(api.launchesOf("hc run --bg --name v codex --version")).toEqual([]);
  expect(api.launchesOf("codex exec --help && claude --version")).toEqual([]);
  expect(api.launchesOf('echo "codex exec 는 글 안의 낱말" && git commit -m "hc run codex"')).toEqual([]);
  expect(api.agentLaunches('codex exec -m gpt-6-luna "a"; hc run --name x claude-review "b"')).toBe(2);
  // 턴의 항목에서는 실패 · 거부된 실행을 뺍니다.
  const run = (command: string, status = "done") => ({ kind: "tool", verb: "Run", command, status });
  expect(api.launchesIn([run('codex exec -m gpt-6-luna "a"'), run('codex exec -m gpt-6-luna "b"', "error"), run('codex exec "c"', "denied")]).length).toBe(1);
});

// HERDR 한국어 판: 결과 칸 뒤의 지적 · 짝 칸을 읽고, 지적은 버림이 아니면 점수가 됩니다. 네 축이 아닌 축은 알립니다.
test("findings and pair cells after the result are read, findings become the score unless rejected, and a wrong axis is flagged", () => {
  const d = api.parseDelegation("2026-12-21 | codex/gpt-6.2-sol/medium | 추론 · 판단 | diff 검토 | 받아들임 | 맞음 | 지적 16/19 | 짝 r1");
  expect(d).toMatchObject({ outcome: 1, findings: [16, 19], pair: "r1" });
  expect(d.score).toBeCloseTo(16 / 19);
  expect(api.parseDelegation("2026-12-21 | claude/opus/default | 추론 · 판단 | 검토 | 버림 | 틀림 | findings 3/4")).toMatchObject({ outcome: 0, score: 0 });
  expect(api.parseDelegation("2026-12-21 | claude/opus/default | 추론 · 판단 | 검토 | 고쳐 씀 | 일부 | 지적 9/0").findings).toBeUndefined();
  expect(api.parseDelegation("2026-12-20 | codex/gpt-6.2-sol/default | 번역 | 화면 글 번역 | 받아들임 | 맞음")).toMatchObject({ axis: null, axisBad: true });
  const s = api.summarize([], [{ ...api.parseDelegation("2026-12-17 | codex/gpt-6.2-sol/x | 번역 | a | 받아들임 | b"), line: 4 }], NOW);
  expect(s.axisBad).toEqual([5]);
  expect(api.rankingText({ ...api.rank(api.candidatesOf(agents, null), s, {}, NOW), axisBad: [5] })).toContain("5");
});

// HERDR 한국어 판: 같은 짝 이름의 두 줄을 견줘 이긴 수를 세고, 칸의 후보가 모두 짝 비교를 3번 넘게 하면 등급 전체의 승률을 받아들임 다음으로 봅니다.
test("pair comparisons count wins per model and order the cell right after the accepted rate", () => {
  const line = (model: string, kind: string, pair: string, out: string, findings = "") =>
    api.parseDelegation(`2026-12-17 | ${kind}/${model}/x | 추론 · 판단 | 검토 | ${out} | 이유${findings ? ` | 지적 ${findings}` : ""} | 짝 ${pair}`);
  const dels = [];
  for (let i = 0; i < 10; i++) dels.push(api.parseDelegation(`2026-12-17 | claude/claude-sonnet-5-5/x | 추론 · 판단 | 일 | 받아들임 | 맞음`), api.parseDelegation(`2026-12-17 | codex/gpt-6.1-terra/x | 추론 · 판단 | 일 | 받아들임 | 맞음`));
  for (const p of ["a", "b", "c"]) dels.push(line("claude-sonnet-5-5", "claude", p, "받아들임", "5/10"), line("gpt-6.1-terra", "codex", p, "받아들임", "9/10"));
  expect(api.pairsOf(dels).length).toBe(3);
  const r = api.rank(api.candidatesOf(agents, null), api.summarize([], dels, NOW), {}, NOW);
  const light = r.axes.find((a: any) => a.id === "reason").tiers.find((t: any) => t.id === "light");
  expect(light.use.pair).toBe(true);
  expect(light.order[0]).toMatchObject({ launch: "gpt-6.1-terra", pairN: 3, pairWins: 3 });
  // 짝 비교 차례: 등급 결과 PAIR_EVERY 건마다 한 번입니다(26건에 3번이라 아직 아님, 결과가 늘면 차례).
  expect(r.tiers.find((t: any) => t.id === "light").pair).toBe(false);
  const more = [...dels, ...Array.from({ length: 14 }, () => api.parseDelegation("2026-12-17 | codex/gpt-6.1-terra/x | 추론 · 판단 | 일 | 받아들임 | 맞음"))];
  const r2 = api.rank(api.candidatesOf(agents, null), api.summarize([], more, NOW), {}, NOW);
  expect(r2.tiers.find((t: any) => t.id === "light").pair).toBe(true);
  expect(api.rankingText(r2)).toContain("경량 등급은 짝 비교 차례입니다");
  expect(api.nextModels(r2, [], {}, NOW).tiers.light.pair).toBe(true);
});

// HERDR 한국어 판: 앞의 | 를 빠뜨려 이유 칸 끝에 붙은 지적 · 짝도 읽고, 짚은 것이 없으면(0/0) 결과 값을 점수로 씁니다.
test("findings and a pair name stuck to the end of the reason are read, a lone pair word there is not, and 0/0 keeps the result as the score", () => {
  const p = (tail: string) => api.parseDelegation(`2026-12-31 | codex/gpt-6.1-terra/medium | 그림 이해 | 점검 | 받아들임 | ${tail}`);
  expect(p("타격점이 약한 것을 정확히 짚음 지적 3/4 짝 pal-look")).toMatchObject({ findings: [3, 4], pair: "pal-look", score: 0.75 });
  expect(p("흠을 고침, 지적 6/7")).toMatchObject({ findings: [6, 7] });
  expect(p("중계 · 짝 맺기").pair).toBeUndefined();
  expect(p("지적 3/4 가운데 하나만 씀").findings).toBeUndefined();
  expect(p("통과 | 지적 0/0 | 짝 v2")).toMatchObject({ findings: [0, 0], pair: "v2", score: 1 });
  // 사이에 가운뎃점 · 쉼표가 있거나, 짝이 앞에 오거나, 괄호 · 마침표 · 건으로 끝나도 읽습니다.
  for (const tail of ["맞음 · 지적 3/4 · 짝 r1", "맞음, 지적 3/4건, 짝 r1.", "맞음 (지적 3/4 짝: r1)", "맞음 짝 r1 지적 3/4", "맞음 | 지적 3/4, 짝 r1"])
    expect(p(tail)).toMatchObject({ findings: [3, 4], pair: "r1" });
  expect(p("맞음 | 지적 3/4 | 짝 제목·맡긴일-diff").pair).toBe("제목·맡긴일-diff");
  // 짝으로 시작하는 다른 낱말은 짝 이름이 아닙니다.
  expect(p("맞음 | 짝짓기").pair).toBeUndefined();
  expect(p("맞음 | paired").pair).toBeUndefined();
});

// HERDR 한국어 판: 짝 비교는 맞게 짚은 수와 틀린 수를 같이 봅니다.
test("a pair is won by finding more real problems with fewer wrong ones, then by the result", () => {
  const d = (outcome: number, findings?: number[]) => ({ outcome, findings });
  // 하나 짚어 하나 맞은 쪽이 여섯 짚어 다섯 맞은 쪽을 이기지 않습니다.
  expect(api.duel(d(1, [5, 6]), d(1, [1, 1]))).toBe(1);
  expect(api.duel(d(1, [1, 1]), d(1, [5, 6]))).toBe(0);
  // 맞은 수가 같으면 틀린 것이 적은 쪽입니다.
  expect(api.duel(d(1, [5, 5]), d(1, [5, 9]))).toBe(1);
  // 지적이 같으면 결과로, 그것도 같으면 반씩입니다.
  expect(api.duel(d(1, [4, 4]), d(0.5, [4, 4]))).toBe(1);
  expect(api.duel(d(1, [4, 4]), d(1, [4, 4]))).toBe(0.5);
  expect(api.duel(d(1, [0, 0]), d(1, [0, 0]))).toBe(0.5);
  expect(api.duel(d(1, [0, 0]), d(1, [1, 1]))).toBe(0);
  // 둘 다 맞은 것이 없으면 틀린 것이 적은 쪽입니다.
  expect(api.duel(d(1, [0, 1]), d(1, [0, 5]))).toBe(1);
  expect(api.duel(d(1, [0, 5]), d(1, [0, 0]))).toBe(0);
  // 한쪽만 지적을 적었으면 결과로 견주고, 버림은 지적이 많아도 집니다.
  expect(api.duel(d(0.5), d(1, [1, 5]))).toBe(0);
  expect(api.duel(d(0, [9, 9]), d(0.5, [1, 5]))).toBe(0);
});

// HERDR 한국어 판: 셋에 같이 맡긴 짝은 둘씩 견주되, 짝 비교 차례를 셀 때는 한 번입니다. 같은 모델이 두 번 나온 이름은 견주지 않습니다.
test("a job given to three models is compared two by two and counts once, and a label with the same model twice is skipped", () => {
  const line = (who: string, label: string, findings: string, axis = "추론 · 판단") => api.parseDelegation(`2026-12-17 | ${who}/x | ${axis} | 검토 | 받아들임 | 이유 | 지적 ${findings} | 짝 ${label}`);
  const three = [line("claude/claude-sonnet-5-5", "t", "9/9"), line("codex/gpt-6.1-terra", "t", "5/9"), line("codex/gpt-6-luna", "t", "1/9")];
  const pairs = api.pairsOf(three);
  expect(pairs.map((x: any) => [x.a.model, x.b.model, x.won, x.axis])).toEqual([["claude-sonnet-5-5", "gpt-6.1-terra", 1, "reason"], ["claude-sonnet-5-5", "gpt-6-luna", 1, "reason"], ["gpt-6.1-terra", "gpt-6-luna", 1, "reason"]]);
  expect(api.pairsOf([line("codex/gpt-6.1-terra", "s", "1/1"), line("codex/gpt-6.1-terra", "s", "2/2"), line("claude/claude-sonnet-5-5", "s", "1/1")])).toEqual([]);
  // 두 줄의 축이 다르면 어느 축에도 넣지 않습니다.
  expect(api.pairsOf([line("codex/gpt-6.1-terra", "m", "1/1"), line("claude/claude-sonnet-5-5", "m", "1/1", "그림 이해")])[0].axis).toBe(null);
  const google = [...agents.slice(0, 2), { kind: "antigravity", models: [] }];
  const r = api.rank(api.candidatesOf(google, [{ value: "gemini-helium" }]), api.summarize([], [line("claude/claude-sonnet-5-5", "h", "3/3"), line("codex/gpt-6.1-terra", "h", "3/3"), line("antigravity/gemini-helium", "h", "3/3")], NOW), {}, NOW);
  expect(r.tiers.find((t: any) => t.id === "light").pairsDone).toBe(1);
});

// HERDR 한국어 판: 그 축의 짝 비교에서 앞선 만큼을 받아들임 비율에 더합니다. 몇 번 안 되면 적게, 다른 축의 짝은 더하지 않습니다.
test("leading pair comparisons on an axis outweigh a somewhat higher accepted rate there, a single win does not, and other axes are untouched", () => {
  const plain = (who: string, axis: string, out: string, n: number) => Array.from({ length: n }, () => api.parseDelegation(`2026-12-17 | ${who}/x | ${axis} | 일 | ${out} | 이유`));
  const S = "claude/claude-sonnet-5-5", T = "codex/gpt-6.1-terra";
  // 두 축 모두 Terra 가 받아들임 비율에서 앞섭니다. 짝 비교를 받아들임 비율이 같을 때만 보면 순서가 바뀌지 않는 차이입니다.
  const base = ["추론 · 판단", "그림 이해"].flatMap(axis => [...plain(T, axis, "받아들임", 28), ...plain(T, axis, "고쳐 씀", 2), ...plain(S, axis, "받아들임", 20), ...plain(S, axis, "고쳐 씀", 10)]);
  const pairs = (n: number) => Array.from({ length: n }, (_, i) => [[S, "9/9"], [T, "6/9"]].map(([who, f]) => api.parseDelegation(`2026-12-17 | ${who}/x | 추론 · 판단 | 검토 | 받아들임 | 이유 | 지적 ${f} | 짝 p${i}`))).flat();
  const first = (n: number, axis: string) => {
    const r = api.rank(api.candidatesOf(agents, null), api.summarize([], [...base, ...pairs(n)], NOW), {}, NOW);
    return [...r.axes.find((a: any) => a.id === axis).tiers.find((t: any) => t.id === "light").order].sort((a: any, b: any) => a.rank - b.rank)[0];
  };
  expect(first(0, "reason").launch).toBe("gpt-6.1-terra");
  expect(first(1, "reason")).toMatchObject({ launch: "gpt-6.1-terra", duelN: 1, duelWins: 0 });
  expect(first(6, "reason")).toMatchObject({ launch: "sonnet", duelN: 6, duelWins: 6 });
  expect(first(2, "image")).toMatchObject({ launch: "gpt-6.1-terra", duelN: 0, duel: 0 });
  // 1번 이긴 것은 6번 이긴 것보다 훨씬 적게 칩니다.
  const pool = [{ kind: "claude", id: "claude-sonnet-5-5" }, { kind: "codex", id: "gpt-6.1-terra" }];
  const edge = (n: number) => api.pairEdge(pool, api.pairsOf(pairs(n))).map((x: any) => x.edge);
  expect(edge(0)).toEqual([0, 0]);
  expect(edge(1)[0]).toBeCloseTo(0.5 / (1 + api.PAIR_HALF));
  expect(edge(6)[0]).toBeCloseTo(3 / (6 + api.PAIR_HALF));
  expect(edge(6)[1]).toBeCloseTo(-edge(6)[0]);
  // 한 번의 짝 비교로는 두 모델의 차이가 순위 단위(5%p)보다 크게 움직이지 않습니다.
  expect(api.PAIR_WEIGHT * (edge(1)[0] - edge(1)[1])).toBeLessThanOrEqual(0.05 + 1e-9);
  // 순위 파일에 이 축의 짝 비교 승패를 적습니다.
  const r = api.rank(api.candidatesOf(agents, null), api.summarize([], [...base, ...pairs(6)], NOW), {}, NOW);
  expect(api.rankingText(r)).toContain("이 축 짝 비교 6번 · 6번 이김");
  expect(api.rankingText(r)).toContain("등급 전체 짝 비교 6번 · 0번 이김");
});

// HERDR 한국어 판: 후보가 셋인 칸에서 견준 적 없는 상대는 0 으로 보고, 더 이겨서 앞선 만큼이 줄지 않습니다. 칸 밖의 모델과 견준 것은 세지 않습니다.
test("with three candidates an extra win never lowers the lead, and models outside the cell are not counted", () => {
  const pool = [["claude", "claude-sonnet-5-5"], ["codex", "gpt-6.1-terra"], ["antigravity", "gemini-helium"]].map(([kind, id]) => ({ kind, id }));
  const [S, T, H] = pool.map(c => ({ kind: c.kind, model: c.id })), old = { kind: "claude", model: "claude-sonnet-5" };
  const won = (a: any, b: any, n: number) => Array.from({ length: n }, () => ({ a, b, won: 1 }));
  const edges = (pairs: any[]) => api.pairEdge(pool, pairs).map((x: any) => x.edge);
  const four = edges(won(S, T, 4)), five = edges([...won(S, T, 4), ...won(S, H, 1)]);
  expect(four[0]).toBeCloseTo(4 / (4 + api.PAIR_HALF) / 3);
  expect(four[2]).toBe(0);
  expect(five[0]).toBeGreaterThan(four[0]);
  expect(five[2]).toBeLessThan(0);
  expect(api.pairEdge(pool, [...won(S, T, 1), ...won(old, S, 5)])[0]).toMatchObject({ n: 1, wins: 1 });
});

// HERDR 한국어 판: 다른 대화가 몇 주 뒤에 같은 짝 이름을 또 쓰면 다른 일로 봅니다. 순위에는 최근 90일의 것만, 짝 비교 차례에는 누적으로 셉니다.
test("a pair name reused weeks later is another job, and only pairs inside the window move the order while the turn counts all of them", () => {
  const line = (day: string, who: string, label: string, out = "받아들임") => api.parseDelegation(`${day} | ${who}/x | 추론 · 판단 | 검토 | ${out} | 이유 | 짝 ${label}`);
  const S = "claude/claude-sonnet-5-5", T = "codex/gpt-6.1-terra";
  const reused = [line("2026-11-20", S, "r1"), line("2026-11-21", T, "r1", "고쳐 씀"), line("2026-12-16", S, "r1", "고쳐 씀"), line("2026-12-17", T, "r1")];
  expect(api.pairsOf(reused).map((x: any) => x.won)).toEqual([1, 0]);
  const light = (dels: any[]) => { const r = api.rank(api.candidatesOf(agents, null), api.summarize([], dels, NOW), {}, NOW); return { cell: r.axes.find((a: any) => a.id === "reason").tiers.find((t: any) => t.id === "light"), tier: r.tiers.find((t: any) => t.id === "light") }; };
  expect(light(reused).tier.pairsDone).toBe(2);
  const old = light([line("2026-08-01", S, "old"), line("2026-08-01", T, "old", "고쳐 씀")]);
  expect(old.tier.pairsDone).toBe(1);
  expect(old.cell.order.map((x: any) => [x.duelN, x.pairN])).toEqual([[0, 0], [0, 0]]);
});

// HERDR 한국어 판: 다른 축에서 견준 짝은 그 축의 받아들임 비율까지 비슷할 때만, 등급 전체의 승률로 봅니다.
test("pairs on other axes decide only when the accepted rates of the axis are alike", () => {
  const S = "claude/claude-sonnet-5-5", T = "codex/gpt-6.1-terra";
  const plain = (who: string, n: number, out = "받아들임") => Array.from({ length: n }, () => api.parseDelegation(`2026-12-17 | ${who}/x | 그림 이해 | 일 | ${out} | 이유`));
  const pairs = (win: string, lose: string) => Array.from({ length: 4 }, (_, i) => [[win, "9/9"], [lose, "6/9"]].map(([who, f]) => api.parseDelegation(`2026-12-17 | ${who}/x | 추론 · 판단 | 검토 | 받아들임 | 이유 | 지적 ${f} | 짝 p${i}`))).flat();
  const first = (dels: any[]) => [...api.rank(api.candidatesOf(agents, null), api.summarize([], dels, NOW), {}, NOW).axes.find((a: any) => a.id === "image").tiers.find((t: any) => t.id === "light").order].sort((a: any, b: any) => a.rank - b.rank)[0].launch;
  const even = [...plain(S, 25), ...plain(T, 25)];
  expect(first([...even, ...pairs(S, T)])).toBe("sonnet");
  expect(first([...even, ...pairs(T, S)])).toBe("gpt-6.1-terra");
  const apart = [...plain(S, 25), ...plain(T, 15), ...plain(T, 10, "버림")];
  expect(first([...apart, ...pairs(T, S)])).toBe("sonnet");
});

// HERDR 한국어 판: 짝 비교 차례에는 서로 견준 수가 가장 적은 두 모델을 적습니다.
test("the pair comparison line names the two models compared with each other least often", () => {
  const google = [...agents.slice(0, 2), { kind: "antigravity", models: [] }];
  const line = (who: string, label: string) => api.parseDelegation(`2026-12-17 | ${who}/x | 추론 · 판단 | 검토 | 받아들임 | 이유 | 지적 1/1${label ? ` | 짝 ${label}` : ""}`);
  const S = "claude/claude-sonnet-5-5", T = "codex/gpt-6.1-terra", H = "antigravity/gemini-helium";
  const dels = [...[S, T].flatMap(w => [line(w, "a")]), ...[S, H].flatMap(w => [line(w, "b")]), ...[[S, 4], [T, 14], [H, 14]].flatMap(([w, n]: any) => Array.from({ length: n }, () => line(w, "")))];
  const r = api.rank(api.candidatesOf(google, [{ value: "gemini-helium" }]), api.summarize([], dels, NOW), {}, NOW);
  const light = r.tiers.find((t: any) => t.id === "light");
  expect(light.pair).toBe(true);
  // 맡긴 건수는 Sonnet 이 가장 적지만, 서로 견준 적이 없는 것은 Terra 와 Helium 입니다.
  expect(light.pairWith.map((x: any) => x.id).sort()).toEqual(["gemini-helium", "gpt-6.1-terra"]);
  const said = api.rankingText(r).split("\n").find((l: string) => l.includes("경량 등급은 짝 비교 차례입니다"));
  expect(said).toContain("gemini-helium");
  expect(said).toContain("gpt-6.1-terra");
  expect(said).not.toContain("sonnet");
});

// HERDR 한국어 판: 받아들임이 같으면 맡긴 일을 재어 둔 금액이 싼 쪽이 먼저이고, 25% 안의 차이는 같게 봅니다.
test("measured delegation cost breaks a tie in the accepted rate, and small differences count as equal", () => {
  const dels = [];
  for (let i = 0; i < 10; i++) dels.push(del("claude", "claude-opus-5-5", "reason", 1), del("codex", "gpt-6.2-sol", "reason", 1));
  const m = (kind: string, model: string, cost: number, ms = 60000) => ({ at: ago(1), kind, model, ms, cost });
  const cheap = [...Array.from({ length: 3 }, () => m("claude", "claude-opus-5-5", 0.5)), ...Array.from({ length: 3 }, () => m("codex", "gpt-6.2-sol", 0.05))];
  const medium = (measured: any[]) => api.rank(api.candidatesOf(agents, null), api.summarize([], dels, NOW, {}, null, measured), {}, NOW)
    .axes.find((a: any) => a.id === "reason").tiers.find((t: any) => t.id === "medium");
  const a = medium(cheap);
  expect(a.use.del).toBe(true);
  expect(a.order[0].launch).toBe("gpt-6.2-sol");
  expect(a.order[0].dcost).toBeCloseTo(0.05);
  // 재어 둔 값이 3건이 안 되는 후보가 있으면 금액을 보지 않고 공개 수치(Opus 59 > Sol 57)로 갑니다.
  const b = medium(cheap.slice(0, 4));
  expect(b.use.del).toBe(false);
  expect(b.order[0].launch).toBe("opus");
  // 금액이 10% 차이면 같게 보고 공개 수치로 가릅니다.
  const near = [...Array.from({ length: 3 }, () => m("claude", "claude-opus-5-5", 0.5)), ...Array.from({ length: 3 }, () => m("codex", "gpt-6.2-sol", 0.46))];
  expect(medium(near).order[0].launch).toBe("opus");
  expect(api.rankingText(api.rank(api.candidatesOf(agents, null), api.summarize([], dels, NOW, {}, null, cheap), {}, NOW))).toContain("$0.050");
});

// HERDR 한국어 판: 고치기만 한 일과 고치고 실행까지 한 일을 나누던 때의 기록 · 글자도 코딩으로 읽습니다.
test("records and log lines from when coding was two kinds are read as one kind", () => {
  const { at, ...rest } = turn("claude-opus-5-5", "code");
  expect(api.parseLines([JSON.stringify({ at, ...rest }), JSON.stringify(turn("claude-opus-5-5", "agent")), JSON.stringify(turn("claude-opus-5-5", "cooking")), "null"].join("\n"), NOW).map((r: any) => r.axis)).toEqual(["agent", "agent"]);
  for (const axis of ["에이전트 코딩", "코드 작성", "코딩", "Agent coding", "Code writing", "Coding", "code"]) {
    expect(api.parseDelegation(`2026-12-17 | codex/gpt-6.2-sol/low | ${axis} | a | 받아들임 | b`)).toMatchObject({ axis: "agent", outcome: 1 });
  }
  expect(api.AXES.map((a: any) => a.id)).toEqual(["agent", "image", "reason"]);
  // 표를 덮는 파일이 예전 축 이름으로 적혀 있어도 그대로 읽습니다.
  const test = "Herdr test", row = { by: "claude", test, url: "u", axes: ["agent", "code"], scores: { a: 1, b: 2 } };
  api.overrideTables({ announced: [row, { ...row, test: `${test} 2`, axes: ["code"] }] });
  expect(api.ANNOUNCED.filter((x: any) => x.test.startsWith(test)).map((x: any) => x.axes)).toEqual([["agent"], ["agent"]]);
  api.overrideTables(null);
});

// HERDR 한국어 판: 못 읽는 줄을 어느 대화가 적었는지는 그 턴의 명령 · 파일 변경에 그 줄이 들어 있는지로 가립니다.
test("an unreadable log line is traced to the command or edit that wrote it", () => {
  const line = "2027-01-01 | codex/inherited/default | 영상 · 소리 | 데드아이 60 새 v5 실제 영상 독립 검토 | 받아들임 | 맞음 | 지적 1/1";
  const run = (command: string, status = "done") => ({ kind: "tool", verb: "Run", command, status });
  const wrote = (...entries: any[]) => api.wroteLine(api.loggedText(entries), line);
  const body = line.slice(13);
  expect(wrote(run(`echo "${line}" >> ~/.config/herdr-core/delegations.log`))).toBe(true);
  expect(wrote(run(`echo "$(date +%F) | ${body}" >> ~/.config/herdr-core/delegations.log`))).toBe(true);
  // 스크립트 안의 글자에는 줄바꿈 표시가 붙습니다.
  expect(wrote(run(`python3 - <<'PY'\np=Path.home()/'.config/herdr-core/delegations.log'\np.open('a').write('${line}\\n')\nPY`))).toBe(true);
  expect(wrote({ kind: "tool", verb: "Edit", target: "delegations.log", status: "done", diffs: [{ path: "delegations.log", text: `+${line}` }] })).toBe(true);
  // 다른 줄을 적었거나, 거부됐거나, 그 기록이 아닌 파일이거나, 읽기만 했으면 아닙니다.
  expect(wrote(run('echo "2027-01-01 | codex/inherited/default | 코딩 | 다른 일 | 받아들임 | b" >> ~/.config/herdr-core/delegations.log'))).toBe(false);
  expect(wrote(run(`echo "${line}" >> ~/.config/herdr-core/delegations.log`, "denied"))).toBe(false);
  expect(wrote(run(`echo "${line}" >> notes.md`))).toBe(false);
  expect(wrote(run("tail -3 ~/.config/herdr-core/delegations.log"))).toBe(false);
  expect(api.loggedText([])).toBe("");
});

// HERDR 한국어 판: 훅이 없는 대화 탭이 결과를 받은 맡김과 적은 줄을 셉니다(hc run 은 hc read 로 읽은 것만).
test("the tally counts finished sub-agents, one-shot runs and hc agents that were read, against lines written to the delegation log", () => {
  const run = (command: string, status = "done") => ({ kind: "tool", verb: "Run", command, status });
  const entries = [
    { kind: "tool", verb: "Agent", status: "done" },
    { kind: "tool", verb: "Agent", status: "stopped" },
    run('codex exec -m gpt-6-luna "찾기"'),
    run('hc run --bg --name rev codex-review "검토"'),
    run("hc run --bg --name other codex-review \"검토\""),
    run("hc wait --children all"),
    run("hc read --lines 200 rev"),
    run('echo "2026-12-21 | codex/gpt-6-luna/medium | 추론 · 판단 | 찾기 | 받아들임 | 맞음" >> ~/.config/herdr-core/delegations.log'),
    { kind: "tool", verb: "Edit", target: "delegations.log", status: "done", diffs: [{ path: "delegations.log", text: "+2026-12-21 | claude/claude-sonnet-5-5/x | 코드 작성 | a | 받아들임 | b\n+++ b/x" }] },
  ];
  expect(api.delegationTally(entries)).toEqual({ received: 3, logged: 2 });
  // 그림 만들기(Antigravity 의 image-generator)는 에이전트 줄로 보이지만 맡김이 아닙니다.
  const picture = { kind: "tool", verb: "Agent", status: "done", inherited: true, uncounted: true };
  expect(api.delegationTally([...entries, picture])).toEqual({ received: 3, logged: 2 });
  expect(api.signalsOf([], [picture, { kind: "tool", verb: "Agent", status: "done", inherited: true }])).toMatchObject({ delegated: 1, inherited: 1 });
});
