// HERDR 한국어 판: 대화 탭 에이전트 안내(defaults/mods/chat/roster.js 의 hcGuide)가 근거 있는 강점(strengths.js)을
// 이 컴퓨터의 모델 목록에 있는 모델만 골라 넣고, 맡긴 결과 기록의 글은 넣지 않고 순위 파일을 가리키는지 봅니다.
// 에이전트 목록을 모을 때(refreshRoster) 새 판을 남기는 것과 앱 밖 표 파일(~/.config/herdr-core/strengths.json)을 읽는 것도 봅니다.
import { test, expect, setSystemTime } from "bun:test";
import { readFile } from "node:fs/promises";

const strip = (s: string) => s.replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");
const strengths = strip(await readFile(new URL("../defaults/mods/chat/strengths.js", import.meta.url), "utf8"));
const turnlog = strip(await readFile(new URL("../defaults/mods/chat/turnlog.js", import.meta.url), "utf8"));
const roster = strip(await readFile(new URL("../defaults/mods/chat/roster.js", import.meta.url), "utf8"));
// HERDR 한국어 판: roster.js 가 부르는 재기(measure.js)도 같이 묶습니다.
const measure = strip(await readFile(new URL("../defaults/mods/chat/measure.js", import.meta.url), "utf8"));
// 안내의 글은 영어 원문이고 사전(defaults/i18n/ko.json)으로 한국어가 됩니다. lang 이 en 이면 원문 그대로입니다.
const ko = JSON.parse(await readFile(new URL("../defaults/i18n/ko.json", import.meta.url), "utf8")).exact as Record<string, string>;
const tr = (lang: string) => (s: string) => (lang === "ko" ? ko[s] ?? s : s);

// measured 는 이 컴퓨터의 실측 기록(~/.config/herdr-core/measured.json)을 refreshRoster 가 읽어 둔 목록입니다.
function guide(value: unknown, measured: unknown[] = [], lang = "ko") {
  const stub = () => { throw new Error("not in this test"); };
  return new Function("appHome", "readTextFile", "exec", "knownAgents", "machines", "shared", "setShared", "claudeAccount", "claudeFacts", "codexAccount", "home", "writeTextFile", "measured", "translate", "activeAccount",
    `${strengths}\n${turnlog}\n${measure}\n${roster}; localMeasured = measured; return hcGuide;`)(stub, stub, stub, stub, stub, () => value, stub, stub, stub, stub, stub, stub, measured, tr(lang), () => null);
}

const model = (value: string) => ({ value, description: value, efforts: [] });

test("evidence covers the models this computer lists, and the delegation log's text stays out", () => {
  const text = guide({
    at: Date.now(),
    agents: [
      // sonnet 은 CLI 가 5.5 를 가리킨다고 알리고(resolved), opus 는 알리지 않아 표의 앞 줄(새 판)을 씁니다.
      { kind: "claude", plan: "Max", usage: [], models: ["default", "opus", "fable", "sonnet", "haiku"].map(v => (v === "sonnet" ? { ...model(v), resolved: "claude-sonnet-5-5" } : model(v))) },
      { kind: "codex", plan: "Team", usage: [], models: ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna"].map(model) },
    ],
    log: ["2026-12-17 | codex/gpt-6-luna/low | 목록 뽑기 | 받아들임 | 빠르고 맞음"],
  }, [{ kind: "codex", model: "gpt-6.1-terra", text: "번역 시험: 줄마다 2~3초" }, { kind: "codex", model: "gpt-9", text: "목록에 없는 모델" }])("claude");
  expect(text).toContain("## 근거 있는 강점");
  expect(text).toContain("Codex gpt-6.1-terra · 경량 · 차트 · 스크린샷 같은 그림 해석");
  expect(text).toContain("Claude fable · 최상위");
  // 실측은 레포에 없고, 이 컴퓨터의 기록 가운데 목록에 있는 모델 것만 붙습니다.
  expect(text).toContain("우리가 같은 일을 시켜 본 실측입니다.\n- Codex gpt-6.1-terra: 번역 시험: 줄마다 2~3초");
  expect(text).not.toContain("gpt-9");
  expect(text).toContain("- Claude sonnet: 지능 52(가장 높은 설정) · 28(medium), 과제당 $12.25, 초당 146토큰, 코딩 Terminal-Bench 4.1 65.2% · FrontierCode 41.9%, 그림 MMMU-Pro 없음 · VIALS 62% · MKA 52%");
  expect(text).not.toContain("- Claude sonnet: 지능 59(가장 높은 설정)");
  expect(text).toContain("- Claude opus: 지능 65(가장 높은 설정) · 59(medium), 과제당 $11.56, 초당 128토큰, 코딩 Terminal-Bench 4.1 73.2% · FrontierCode 50.9%, 그림 MMMU-Pro 없음 · VIALS 68% · MKA 57%");
  expect(text).not.toContain("- Claude opus: 지능 55(가장 높은 설정)");
  expect(text).toContain("터미널 에이전트 코딩(Terminal-Bench 4.1)은 Opus 5.6(73.2%)이 가장 높고");
  // Antigravity 를 깔지 않은 컴퓨터에는 구글 모델 줄이 없습니다.
  expect(text).not.toContain("Antigravity gemini-4-neon");
  expect(text).toContain("모델 고르는 순서: 사용자가 정한 모델 > 순위 파일(`~/.config/herdr-core/model-ranking.md`)에서 그 축 · 등급의 \"다음\" 모델 > 할 일이 근거 있는 강점과 맞는 모델");
  expect(text).not.toContain("빠르고 맞음");
  expect(text).toContain("`날짜 | 회사/모델/수준 | 축 | 맡긴 일 | 받아들임 · 고쳐 씀 · 버림 · 안 씀 | 한 줄 이유`");
  expect(text).toContain("~/.config/herdr-core/delegations.log");
  // 받아들임 · 고쳐 씀 · 버림의 기준을 적습니다.
  expect(text).toContain("받아들임은 확인하고 그대로 쓴 것, 고쳐 씀은 일부를 고치거나 보태서 쓴 것, 버림은 틀렸거나 못 써서 내가 다시 한 것입니다.");
});

test("models this computer doesn't list are left out", () => {
  const text = guide({ at: Date.now(), agents: [{ kind: "claude", plan: null, usage: [], models: ["opus"].map(model) }], log: [] })("claude");
  expect(text).toContain("Claude opus · 표준");
  expect(text).not.toContain("gpt-6.1-terra");
  expect(text).not.toContain("최근 맡긴 결과");
  expect(text).not.toContain("Codex gpt-6-luna: 지능");
});

test("Antigravity, whose model list hasn't been read yet, gets every Google model in the table once installed", () => {
  const text = guide({
    at: Date.now(),
    agents: [
      { kind: "claude", plan: null, usage: [], models: ["opus"].map(model) },
      { kind: "antigravity", plan: null, usage: [], models: [] },
    ],
    log: [],
  })("claude");
  expect(text).toContain("Antigravity 는 모델 목록 · 사용량을 읽지 못해, 아래 표의 모델 이름으로 띄웁니다(-m <모델>).");
  expect(text).toContain("Antigravity gemini-4-neon · 표준 · 복잡한 코딩");
  expect(text).toContain("Antigravity gemini-3.5-flash-lite · 초경량");
  expect(text).toContain("- Antigravity gemini-4-carbon: 지능 55(가장 높은 설정) · 53(medium)");
  // Helium 이 대신한 Hydrogen 은 강점 · 수치 줄에 넣지 않습니다.
  expect(text).toContain("- Antigravity gemini-helium · 경량");
  expect(text).toContain("- Antigravity gemini-helium: 지능 55(가장 높은 설정) · 40(medium)");
  expect(text).not.toContain("Antigravity gemini-4-hydrogen");
  expect(text).not.toContain("gpt-6.1-terra");
  // 한 번 실행은 -p 바로 뒤가 할 일입니다.
  expect(text).toContain("`agy --mode plan --model <모델> -p \"<할 일>\"`");
  expect(text).toContain("`antigravity-review`(읽기 전용) · `antigravity-work`(작업)");
  // 직접 띄울 때는 -i 뒤가 할 일입니다.
  expect(text).toContain("작업 `agy --model <모델> --effort <수준> --mode accept-edits -i`");
});

// HERDR 한국어 판: refreshRoster 를 앱 기능 흉내로 돌립니다. 공유 값은 앱처럼 JSON 으로 복사해 두고, 파일은 files(읽기) · written(쓴 것)에 둡니다.
// codexModels 는 부를 때마다 Codex CLI 가 알려 줄 모델 목록입니다.
const RANKING = "/home/me/.config/herdr-core/model-ranking.md";
const NEXT = "/home/me/.config/herdr-core/model-next.json";
const STRENGTHS_JSON = "/home/me/.config/herdr-core/strengths.json";
// base 는 Codex CLI 의 기본 모델입니다.
function app(files: Record<string, string>, codexModels: () => string[], google = false, base = "") {
  const store = new Map<string, unknown>();
  const written = new Map<string, string>();
  // off 면 인터넷이 끊겨 Antigravity 를 확인하지 못합니다.
  const net = { off: false };
  // Antigravity 를 물은 계정입니다(null 은 기본 계정).
  const asked: unknown[] = [];
  const values: Record<string, unknown> = {
    appHome: () => "/home/me/.config/herdr-app", home: () => "/home/me", coreConfigDir: () => "/home/me/.config/herdr-core", window: () => ({ platform: "macos" }),
    readTextFile: async (p: string) => written.get(p) ?? files[p] ?? null,
    writeTextFile: async (p: string, text: string) => { written.set(p, text); },
    listDir: async () => [], readLines: async (p: string) => { if (files[p] == null) throw new Error("no file"); return files[p].trimEnd().split("\n"); }, removeFile: async () => true, appendTextFile: async () => {},
    knownAgents: async () => [{ key: "codex", installed: true }, { key: "antigravity", installed: google }], machines: () => [],
    shared: (k: string) => (store.has(k) ? store.get(k) : null),
    setShared: (k: string, v: unknown) => { store.set(k, v == null ? null : JSON.parse(JSON.stringify(v))); },
    activeAccount: (kind: string) => (store.get("chat.accounts.active") as any)?.[kind] ?? null,
    claudeAccount: async () => null, claudeFacts: async () => null,
    codexAccount: async () => ({ plan: "Team", usage: [], models: codexModels().map(v => ({ ...model(v), ...(v === base ? { isDefault: true } : {}) })) }),
    antigravityAccount: async (id: unknown) => { asked.push(id); if (net.off) throw new Error("offline"); return { email: "me@example.com", plan: "Free" }; },
    antigravityUsage: async (id: unknown) => { asked.push(id); if (net.off) throw new Error("offline"); return [{ label: "Weekly", percent: 18, resets: null }]; },
    translate: tr("ko"),
  };
  const names = Object.keys(values);
  const api = new Function(...names, `${strengths}\n${turnlog}\n${measure}\n${roster}; return { refreshRoster, refreshRanking, rankingStale, choicesChanged, hcGuide, nextModels, redirectNote, inheritedNote, unreadableNote, freshModel };`)(...names.map(n => values[n]));
  return { api, store, written, files, net, asked };
}

test("refreshRoster records a family's new version against the last one it saw, but not on the first run", async () => {
  let list = ["gpt-6.2-sol", "gpt-6.3-astra"];
  const { api, store, written } = app({}, () => list);
  await api.refreshRoster(true);
  expect(store.get("chat.model-versions")).toEqual({ "codex:sol": "gpt-6.2-sol", "codex:astra": "gpt-6.3-astra" });
  expect(store.get("chat.model-changes")).toBeNull();
  expect((store.get("chat.model-priority-auto") as any).changes).toEqual([]);
  expect(written.get(RANKING)).not.toContain("새 판으로 바뀐");
  // 다음에 모을 때 Sol 이 새 판이면 { kind, from, to, at } 을 남기고, 순위 값 · 순위 파일에 보입니다(공개 수치는 이전 판 것).
  list = ["gpt-6.4-sol", "gpt-6.3-astra"];
  await api.refreshRoster(true);
  const changes = store.get("chat.model-changes") as any[];
  expect(changes).toEqual([{ kind: "codex", from: "gpt-6.2-sol", to: "gpt-6.4-sol", at: expect.any(Number) }]);
  expect((store.get("chat.model-priority-auto") as any).changes).toEqual([{ ...changes[0], fromName: "GPT-6.2 Sol", toName: "GPT-6.4 Sol", numbersFrom: "GPT-6.2 Sol" }]);
  expect(written.get(RANKING)).toContain("최근 14일 안에 새 판으로 바뀐 모델: GPT-6.2 Sol → GPT-6.4 Sol(공개 수치는 GPT-6.2 Sol 기준).");
  // 같은 목록으로 다시 모아도 추가하지 않습니다.
  await api.refreshRoster(true);
  expect(store.get("chat.model-changes")).toEqual(changes);
});

test("an installed Antigravity carries its plan and weekly usage into the guide", async () => {
  const { api, store } = app({}, () => ["gpt-6.2-sol"], true);
  await api.refreshRoster(true);
  expect((store.get("chat.roster") as any).agents.find((a: any) => a.kind === "antigravity")).toEqual({ kind: "antigravity", plan: "Free", usage: [{ label: "Weekly", percent: 18, resets: null }], models: [] });
  expect(api.hcGuide("codex")).toContain("- Antigravity · Free · 주간 18% 사용");
});

test("while chats use an added Antigravity account, work handed to agy is still judged by the default one", async () => {
  const { api, store, asked } = app({}, () => ["gpt-6.2-sol"], true);
  store.set("chat.accounts.active", { antigravity: "a1" });
  // 목록을 모은 때보다 새 값이어야 쓰므로(withLiveUsage), 모으는 동안 시각이 넘어가도 새 값이 되게 앞선 시각을 넣습니다.
  store.set("chat.accounts", { at: Date.now() + 60000, accounts: {}, usage: { antigravity: [{ label: "Weekly", percent: 99, resets: null }] } });
  await api.refreshRoster(true);
  expect(asked).toEqual([null, null]);
  expect(api.hcGuide("codex")).toContain("- Antigravity · Free · 주간 18% 사용");
  // 기본 계정을 쓰면 대화 목록이 읽어 둔 값을 그대로 씁니다.
  store.set("chat.accounts.active", { antigravity: null });
  expect(api.hcGuide("codex")).toContain("- Antigravity · Free · 주간 99% 사용");
});

test("Antigravity keeps its plan and usage while it cannot be checked, and is asked again a minute later", async () => {
  const { api, store, net } = app({}, () => ["gpt-6.2-sol"], true);
  await api.refreshRoster(true);
  const before = store.get("chat.roster") as any;
  net.off = true;
  await api.refreshRoster(true);
  const after = store.get("chat.roster") as any;
  expect(after.agents).toEqual(before.agents);
  // 목록은 10분 동안 새것으로 봅니다. 1분 뒤 다시 모으도록 모은 때를 9분 앞당겨 적습니다.
  expect(Date.now() - after.at).toBeGreaterThanOrEqual(9 * 60000);
});

test("refreshRoster reads ~/.config/herdr-core/strengths.json so a new family becomes a candidate, rereads it after a minute, and ignores a broken file", async () => {
  const list = () => ["gpt-6.3-astra", "gpt-7-nova"];
  const file = JSON.stringify({
    strengths: [{ kind: "codex", model: "gpt-7-nova", tier: "Top tier", good: "New family" }],
    bench: [{ kind: "codex", id: "gpt-7-nova", iq: [70, 61] }],
    prices: { "gpt-7-nova": { in: 5, out: 25 } },
  });
  const good = app({ [STRENGTHS_JSON]: file }, list);
  try {
    setSystemTime(new Date(Date.UTC(2026, 11, 19, 3)));
    await good.api.refreshRoster(true);
    const auto = good.store.get("chat.model-priority-auto") as any;
    expect(auto.unknown).toEqual([]);
    expect(auto.tiers.find((t: any) => t.id === "heavy").order.map((m: any) => m.id).sort()).toEqual(["gpt-6.3-astra", "gpt-7-nova"]);
    expect((good.store.get("chat.prices") as any)["gpt-7-nova"]).toEqual({ in: 5, out: 25 });
    expect(good.api.hcGuide("codex")).toContain("- Codex gpt-7-nova · 최상위 · New family");
    expect(good.api.hcGuide("codex")).toContain("- Codex gpt-7-nova: 지능 70(가장 높은 설정) · 61(medium), 과제당 $없음, 출력 속도 없음");
    // 대화 탭의 30초 고리(main.js)처럼, 첫 순위 매기기가 바꾼 값(넘기기 기준점)으로 한 번 더 매기면 안정됩니다.
    if (await good.api.rankingStale()) await good.api.refreshRanking();
    expect(await good.api.rankingStale()).toBe(false);
    // 1분 안에는 다시 읽지 않고, 1분이 지나면 목록이 새것이어도(신선도 검사 앞에서) 다시 읽어 30초 안에 다시 매기게 합니다.
    good.files[STRENGTHS_JSON] = "{";
    await good.api.refreshRoster();
    expect(await good.api.rankingStale()).toBe(false);
    setSystemTime(new Date(Date.UTC(2026, 11, 19, 3, 1, 1)));
    await good.api.refreshRoster();
    expect(await good.api.rankingStale()).toBe(true);
    // 다시 매기면 깨진 파일이라 내장 표로 돌아가 Nova 는 등급 모름입니다.
    await good.api.refreshRanking();
    expect((good.store.get("chat.model-priority-auto") as any).unknown.map((m: any) => m.id)).toEqual(["gpt-7-nova"]);
  } finally {
    setSystemTime();
  }
  // 깨진 파일 · 객체가 아닌 값이면 내장 표 그대로라, 처음 보는 계열은 등급 모름으로 남고 strengths.json 에 적으라고 알립니다.
  for (const text of ["{", "[1, 2]", "null"]) {
    const broken = app({ [STRENGTHS_JSON]: text }, list);
    await broken.api.refreshRoster(true);
    expect((broken.store.get("chat.model-priority-auto") as any).unknown.map((m: any) => m.id)).toEqual(["gpt-7-nova"]);
    expect(broken.written.get(RANKING)).toContain("`~/.config/herdr-core/strengths.json` 에 계열과 등급을 적으면");
  }
});

// HERDR 한국어 판: CLI 가 알린 판이 공개 수치 표에 없으면 같은 별칭의 새 판 수치를 쓰고, 그 판을 밝힙니다.
test("a model version missing from the figures table says whose figures it shows", () => {
  const text = guide({ at: Date.now(), agents: [{ kind: "claude", plan: null, usage: [], models: [{ ...model("opus"), resolved: "claude-opus-5-7" }] }], log: [] })("claude");
  expect(text).toContain("- Claude opus (Opus 5.6 수치): 지능 65(가장 높은 설정)");
  const known = guide({ at: Date.now(), agents: [{ kind: "claude", plan: null, usage: [], models: [{ ...model("opus"), resolved: "claude-opus-5-6" }] }], log: [] })("claude");
  expect(known).toContain("- Claude opus: 지능 65(가장 높은 설정)");
});

// HERDR 한국어 판: 설정 › 모델에서 "아껴 쓰기" 를 켠 회사(chat.model-saving)는 다음 모델 · 탐색 · 짝 비교 후보에서 빠지고, 순위 파일과 안내가 그 까닭을 알립니다.
test("a company the user is saving is left out of the next models, and the files say so", async () => {
  const { api, store, written } = app({}, () => ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra"], true);
  store.set("chat.antigravity-models", { at: 1, models: ["gemini-4-carbon", "gemini-4-neon", "gemini-helium", "gemini-pro-orchestrator"].map(value => ({ value, label: value, description: "" })) });
  await api.refreshRoster(true);
  const kinds = () => new Set((store.get("chat.model-priority-auto") as any).tiers.flatMap((x: any) => x.order.map((m: any) => m.kind)));
  const nextKinds = () => Object.values(JSON.parse(written.get(NEXT)!).tiers).map((x: any) => x.next?.kind);
  expect(kinds()).toEqual(new Set(["codex", "antigravity"]));
  expect(nextKinds()).toContain("antigravity");
  expect(written.get(RANKING)).not.toContain("사용량을 아끼고 있습니다");
  // 처음 매길 때는 맡김을 세는 기준점(chat.unlogged-ack)이 같이 생기므로 한 번 더 매긴 뒤 봅니다.
  await api.refreshRanking();
  // 켜면 순위를 다시 매길 때가 된 것으로 보고, 모든 등급에서 빠집니다(등급을 모르는 모델 알림에서도).
  expect(await api.rankingStale()).toBe(false);
  store.set("chat.model-saving", ["antigravity"]);
  expect(await api.rankingStale()).toBe(true);
  await api.refreshRanking();
  expect(kinds()).toEqual(new Set(["codex"]));
  expect(nextKinds()).not.toContain("antigravity");
  const auto = store.get("chat.model-priority-auto") as any;
  expect(auto.saving).toEqual(["antigravity"]);
  expect(auto.unknown).toEqual([]);
  // 화면에는 등급마다 따로 남깁니다(고르는 데는 쓰지 않음).
  const saved = () => Object.fromEntries((store.get("chat.model-priority-auto") as any).tiers.map((x: any) => [x.id, x.saved.map((m: any) => m.id)]));
  expect(saved()).toEqual({ heavy: ["gemini-4-carbon"], medium: ["gemini-4-neon"], light: ["gemini-helium"] });
  expect(written.get(RANKING)).toContain("- 사용자가 Antigravity 사용량을 아끼고 있습니다.");
  expect(written.get(RANKING)).not.toContain("Antigravity gemini");
  expect(api.hcGuide("claude")).toContain("- 사용자가 Antigravity 사용량을 아끼고 있습니다.");
  // 끄면 다시 후보가 됩니다.
  store.set("chat.model-saving", null);
  await api.refreshRanking();
  expect(kinds()).toEqual(new Set(["codex", "antigravity"]));
  expect(saved()).toEqual({ heavy: [], medium: [], light: [] });
  expect(api.hcGuide("claude")).not.toContain("사용량을 아끼고 있습니다");
});

// HERDR 한국어 판: 어댑터(codex.js · claude.js · antigravity.js)의 실제 시작 함수를 돌려, 새 대화가 어느 모델로 시작하는지 봅니다.
// 대화를 띄우는 것(launch)은 실패하게 두어 바로 띄우는 길로 보내고, 에이전트에 보낸 요청만 적습니다.
const adapters = Object.fromEntries(await Promise.all(["codex", "claude", "antigravity"].map(async n => [n, strip(await readFile(new URL(`../defaults/mods/chat/${n}.js`, import.meta.url), "utf8"))])));
function chat(kind: "codex" | "claude" | "antigravity", freshModel: unknown, models: any[] = []) {
  const sent: any[] = [], argv: string[][] = [], notices: string[] = [];
  const ui = { entries: [], notice: (x: string) => notices.push(x), ready() {}, effort() {}, relayed() {}, changed() {} };
  const values: Record<string, unknown> = {
    freshModel, hcGuide: () => "", chatHooks: () => "{}", activeAccount: () => null, withAccount: (_k: string, a: string[]) => a, splitEnv: ([command, ...args]: string[]) => ({ command, args, env: {} }),
    launch: async () => { throw new Error("no core"); }, connect: async () => 1, end() {}, moving: () => false, relayError: (m: string) => new Error(m), helloLine: async () => null,
    startProcess: (cmd: string, args: string[]) => { argv.push([cmd, ...args]); return 1; }, writeProcess() {}, readProcess: async () => null, processErrors: () => "", stopProcess() {},
    agyFacts: () => null, setAgyFacts() {}, settings: () => ({}), home: () => "/home/me", translate: (x: string) => x, shared: () => null, setShared() {}, TITLE_LINES: 1,
  };
  const names = Object.keys(values), name = kind[0].toUpperCase() + kind.slice(1);
  const Agent = new Function(...names, `${adapters[kind]}; return ${name};`)(...names.map(n => values[n]));
  const c = new Agent("/w", ui);
  c.call = async (method: string, params: any) => {
    sent.push([method, params.model ?? params.modelId ?? null]);
    if (method === "model/list") return { data: models.map(m => ({ model: m.value, displayName: m.value, isDefault: m.isDefault, supportedReasoningEfforts: [] })) };
    if (method === "session/new") return { sessionId: "s1", models: { currentModelId: models.find(m => m.isDefault).value, availableModels: models.map(m => ({ modelId: m.value, name: m.value })) } };
    return { thread: { id: "t1" } };
  };
  c.write = () => {};
  c.pump = async () => {};
  if (kind === "claude") c.initialize = async () => {};
  return { c, sent, argv, notices, cx: { spawn() {} } };
}

test("a new chat doesn't start with a default model the user left out", async () => {
  const list = (base: string, ...ids: string[]) => ids.map(value => ({ value, description: value, efforts: [], isDefault: value === base }));
  const gpt = list("gpt-6.3-astra", "gpt-6.3-astra", "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.1-sol", "gpt-6-luna");
  const { api, store } = app({}, () => []);
  const started = async (kind: "codex" | "claude" | "antigravity", models: any[], resume: string | null = null, picked: string | null = null) => {
    const x = chat(kind, api.freshModel, models);
    if (picked) x.c.model = picked;
    if (kind === "antigravity") { x.c.pid = 1; await x.c.open(resume); return x.sent.filter(r => r[0] === "session/set_model").at(-1)?.[1] ?? x.c.model; }
    await x.c.start(x.cx, resume);
    return kind === "codex" ? x.sent.find(r => r[0] === (resume ? "thread/resume" : "thread/start"))![1] : x.argv[0][x.argv[0].indexOf("--model") + 1 || -1] ?? "default";
  };
  const claude = [{ ...list("default", "default")[0], resolved: "claude-fable-5-2" }, ...["opus", "fable", "sonnet"].map(v => ({ ...list("", v)[0], resolved: `claude-${v}-5-${v === "fable" ? 2 : 6}` }))];
  store.set("chat.roster", { at: Date.now(), agents: [{ kind: "claude", plan: "Max", usage: [], models: claude }] });
  const agy = list("gemini-4-carbon", "gemini-4-carbon", "gemini-helium", "gemini-4-neon");
  // 뺀 모델이 없으면 그 CLI 의 기본 모델로 시작합니다.
  expect([await started("codex", gpt), await started("claude", claude), await started("antigravity", agy)]).toEqual(["gpt-6.3-astra", "default", "gemini-4-carbon"]);
  // 기본 모델을 빼면 그 회사의 표준 모델로 시작합니다.
  store.set("chat.models-off", ["codex:astra", "claude:fable", "antigravity:carbon"]);
  expect([await started("codex", gpt), await started("claude", claude), await started("antigravity", agy)]).toEqual(["gpt-6.2-sol", "opus", "gemini-4-neon"]);
  // 직접 고른 모델은 뺀 것이어도 그대로 쓰고, 이어 여는 Claude 대화는 쓰던 대로 둡니다.
  expect([await started("codex", gpt, null, "gpt-6.3-astra"), await started("claude", claude, null, "fable"), await started("claude", claude, "s0")]).toEqual(["gpt-6.3-astra", "fable", "default"]);
  // 기본이 아닌 모델을 뺀 것은 시작 모델을 바꾸지 않습니다. 대신할 모델이 없으면 기본 모델로 시작합니다.
  store.set("chat.models-off", ["codex:sol"]);
  expect(await started("codex", gpt)).toBe("gpt-6.3-astra");
  store.set("chat.models-off", ["codex:astra"]);
  expect(await started("codex", list("gpt-6.3-astra", "gpt-6.3-astra"))).toBe("gpt-6.3-astra");
  // 등급을 모르는 새 모델이 기본이 되어도 그대로 시작합니다.
  expect(await started("codex", list("gpt-9-nova", "gpt-9-nova", "gpt-6.2-sol"))).toBe("gpt-9-nova");
});

// HERDR 한국어 판: 설정 › 모델에서 하나씩 뺀 모델(chat.models-off, "회사:계열")은 그 회사의 다른 모델은 두고 혼자 빠집니다.
// 뺀 모델이 그 CLI 의 기본 모델이면, 모델 없이 띄우는 역할 템플릿이 그 모델로 뜨지 않게 표준 모델을 적습니다.
test("one model can be left out while the rest of its company stays", async () => {
  const { api, store, written } = app({}, () => ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra"], true, "gpt-6.3-astra");
  store.set("chat.antigravity-models", { at: 1, models: ["gemini-4-carbon", "gemini-4-neon", "gemini-helium"].map(value => ({ value, label: value, description: "" })) });
  await api.refreshRoster(true);
  await api.refreshRanking();
  const auto = () => store.get("chat.model-priority-auto") as any;
  const ids = () => auto().tiers.flatMap((x: any) => x.order.map((m: any) => m.id));
  const template = () => [...written].find(([path]) => path.endsWith("/templates/codex-review.md"))![1];
  expect(ids()).toContain("gpt-6.3-astra");
  expect(auto().tiers[0].order.map((m: any) => `${m.kind}:${m.family}`)).toContain("codex:astra");
  expect(template()).toContain("command: codex --no-daemon -s read-only -a never");
  // 누른 값은 30초를 기다리지 않고 바로 알아챕니다(대화 탭이 1초마다 봄).
  expect(api.choicesChanged()).toBe(false);
  store.set("chat.models-off", ["codex:astra"]);
  expect(await api.rankingStale()).toBe(true);
  expect(api.choicesChanged()).toBe(true);
  await api.refreshRanking();
  expect(api.choicesChanged()).toBe(false);
  expect(ids().filter((id: string) => id.startsWith("gpt-"))).toEqual(["gpt-6.2-sol", "gpt-6.1-terra"]);
  expect(auto().tiers[0].order.map((m: any) => m.id)).toEqual(["gemini-4-carbon"]);
  expect(auto().off).toEqual([{ kind: "codex", launch: "gpt-6.3-astra", id: "gpt-6.3-astra", name: "GPT-6.3 Astra" }]);
  expect(auto().tiers[0].saved.map((m: any) => [m.id, m.off])).toEqual([["gpt-6.3-astra", true]]);
  const line = "- 사용자가 뺀 모델입니다: Codex gpt-6.3-astra.";
  expect(written.get(RANKING)).toContain(line);
  expect(written.get(RANKING)).not.toContain("다음 Codex gpt-6.3-astra");
  expect(api.hcGuide("claude")).toContain(line);
  expect(api.hcGuide("claude")).toContain("역할 템플릿은 gpt-6.2-sol 로 뜹니다");
  expect(template()).toContain("command: codex --no-daemon -m gpt-6.2-sol -s read-only -a never");
  // 회사 아껴 쓰기와 같이 켜도, 아끼는 회사만 남은 등급에 뺀 모델이 되살아나지 않습니다.
  store.set("chat.model-saving", ["antigravity"]);
  await api.refreshRanking();
  expect(auto().tiers.find((x: any) => x.id === "heavy").order.map((m: any) => m.id)).toEqual(["gemini-4-carbon"]);
  store.set("chat.model-saving", null);
  // 한 등급을 모두 빼면 그 등급의 일은 맡기지 않습니다. 등급은 남아 화면에서 다시 넣을 수 있고, 다른 등급은 그대로입니다.
  store.set("chat.models-off", ["codex:astra", "antigravity:carbon"]);
  await api.refreshRanking();
  const heavy = auto().tiers.find((x: any) => x.id === "heavy");
  expect([heavy.order, heavy.next, heavy.exploring, heavy.pair]).toEqual([[], null, false, false]);
  expect(heavy.saved.map((m: any) => [m.id, m.off]).sort()).toEqual([["gemini-4-carbon", true], ["gpt-6.3-astra", true]]);
  expect(auto().off.map((m: any) => m.id).sort()).toEqual(["gemini-4-carbon", "gpt-6.3-astra"]);
  const empty = "- 사용자가 모델을 모두 뺀 등급입니다: 최상위.";
  expect(written.get(RANKING)).toContain(empty);
  expect(written.get(RANKING)).not.toContain("- 최상위: 다음");
  expect(written.get(RANKING)).toContain("- 표준: 다음");
  expect(api.hcGuide("claude")).toContain(empty);
  expect(JSON.parse(written.get(NEXT)!).tiers.heavy.next).toBe(null);
  // 다시 넣으면 후보 · 템플릿이 처음으로 돌아갑니다.
  store.set("chat.models-off", null);
  await api.refreshRanking();
  expect(ids()).toContain("gpt-6.3-astra");
  expect(template()).toContain("command: codex --no-daemon -s read-only -a never");
  expect(api.hcGuide("claude")).not.toContain("사용자가 뺀 모델입니다");
});

// HERDR 한국어 판: Antigravity 가 함께 파는 Claude · GPT 모델용 한도(extra)가 차도 Gemini 는 쓸 수 있어, 한도에 닿은 회사로 보지 않습니다.
test("only a company's own limit marks it as limited", () => {
  const { api } = app({}, () => []);
  const at = (usage: unknown[]) => api.nextModels({ tiers: [] }, [{ kind: "antigravity", usage }], {}, 1).limited;
  expect(at([{ label: "Weekly Gemini", percent: 40 }, { label: "Weekly Claude · GPT", percent: 100, extra: true }])).toEqual([]);
  expect(at([{ label: "Weekly Gemini", percent: 100 }])).toEqual(["antigravity"]);
});

test("saving every company of a tier keeps that tier's models", async () => {
  const { api, store } = app({}, () => ["gpt-6.3-astra", "gpt-6.2-sol"], true);
  store.set("chat.antigravity-models", { at: 1, models: [{ value: "gemini-4-neon", label: "", description: "" }] });
  store.set("chat.model-saving", ["codex", "bogus"]);
  await api.refreshRoster(true);
  const tiers = (store.get("chat.model-priority-auto") as any).tiers;
  const of = (id: string) => tiers.find((x: any) => x.id === id).order.map((m: any) => m.kind);
  // 표준에는 Gemini 가 있어 Codex 가 빠지고, 최상위에는 Codex 뿐이라 남습니다.
  expect(of("medium")).toEqual(["antigravity"]);
  expect(of("heavy")).toEqual(["codex"]);
  // 후보로 남은 모델은 아끼는 모델 줄에 다시 나오지 않습니다.
  expect(tiers.map((x: any) => [x.id, x.saved.map((m: any) => m.id)])).toEqual([["heavy", []], ["medium", ["gpt-6.2-sol"]]]);
  expect((store.get("chat.model-priority-auto") as any).saving).toEqual(["codex"]);
});

// HERDR 한국어 판: 훅이 없는 대화 탭(Codex · Antigravity)은 하위 에이전트를 띄운 턴에 알립니다.
test("a sub-agent on an exploring tier is pointed to the next model only when that is another company's", async () => {
  const { api, store } = app({}, () => ["gpt-6.3-astra", "gpt-6.2-sol"], true);
  store.set("chat.antigravity-models", { at: 1, models: ["gemini-4-neon", "gemini-4-carbon"].map(value => ({ value, label: "", description: "" })) });
  await api.refreshRoster(true);
  const auto = store.get("chat.model-priority-auto") as any;
  // 최상위의 종류마다 다음 모델과 상태를 바꿉니다. ids 는 축마다 다음 모델, state 는 그 칸의 상태입니다.
  const next = (tier: string, id: string, ids: Record<string, string> = {}, state = "explore") => store.set("chat.model-priority-auto", { ...auto,
    tiers: auto.tiers.map((t: any) => (t.id === tier ? { ...t, exploring: true, pair: false, next: id } : t)),
    axes: auto.axes.map((a: any) => ({ ...a, tiers: a.tiers.map((t: any) => { const want = ids[a.id] ?? id; return t.id === tier ? { ...t, state, order: [...t.order].sort((x: any, y: any) => Number(y.id === want) - Number(x.id === want)) } : t; }) })) });
  const astra = auto.tiers.find((t: any) => t.id === "heavy").order.find((m: any) => m.kind === "codex").id, carbon = auto.tiers.find((t: any) => t.id === "heavy").order.find((m: any) => m.kind === "antigravity").id;
  next("heavy", astra);
  expect(api.redirectNote("antigravity", "gemini-4-carbon")).toContain("codex --no-daemon -m gpt-6.3-astra");
  expect(api.redirectNote("codex", "gpt-6.3-astra")).toBeNull();
  next("heavy", carbon);
  expect(api.redirectNote("codex", "gpt-6.3-astra")).toContain("agy --model gemini-4-carbon");
  expect(api.redirectNote("antigravity", "gemini-4-carbon")).toBeNull();
  expect(api.redirectNote("antigravity", undefined)).toBeNull();
  // 종류를 모르는 하위 에이전트라, 한 종류라도 이 회사가 다음이면 알리지 않습니다. 기록이 다 찬 등급도 알리지 않습니다.
  next("heavy", carbon, { reason: astra });
  expect(api.redirectNote("codex", "gpt-6.3-astra")).toBeNull();
  next("heavy", carbon, {}, "mine");
  expect(api.redirectNote("codex", "gpt-6.3-astra")).toBeNull();
  // 결과를 적을 때 쓸 모델 id 를 같이 알려, inherited 로 적지 않게 합니다.
  expect(api.inheritedNote("invoke_subagent", "gemini-4-neon")).toContain("이 대화의 모델(gemini-4-neon)로 돕니다");
  expect(api.inheritedNote("invoke_subagent", "gemini-4-neon")).toContain("invoke_subagent 에는 일의 등급에 맞는 모델을 적습니다");
});

// HERDR 한국어 판: 모델을 inherited 로 적은 줄은 세지 못합니다. 그 줄을 적은 대화에, 그 턴이 끝날 때 한 번 알려 고치게 합니다.
test("a chat is told once to fix the unreadable lines it just wrote to the delegation log, with the model that really ran", async () => {
  const LOG = "/home/me/.config/herdr-core/delegations.log", today = new Date().toISOString().slice(0, 10);
  const mine = `${today} | codex/inherited/default | 코딩 | 새 창 점검 | 받아들임 | 맞음`;
  const theirs = `${today} | codex/inherited/default | 추론 · 판단 | 다른 대화가 맡긴 일 | 버림 | 틀림`;
  const files: Record<string, string> = { [LOG]: `${theirs}\n${today} | codex/gpt-6.2-sol/low | 코딩 | 읽히는 줄 | 받아들임 | 맞음\n${mine}\n` };
  const { api } = app(files, () => ["gpt-6.2-sol"]);
  const ran = (command: string) => [{ kind: "tool", verb: "Run", status: "done", command }];
  const told = new Set<string>(), wrote = ran(`echo "${mine}" >> ~/.config/herdr-core/delegations.log`);
  const note = await api.unreadableNote(wrote, "gpt-6.2-sol", told);
  expect(note).toContain("delegations.log 에 적은 줄 가운데 1줄을 읽지 못해");
  expect(note).toContain("이 대화의 모델(gpt-6.2-sol)로 돌았습니다");
  expect(note).toContain(mine);
  expect(note).not.toContain("다른 대화가 맡긴 일");
  // 같은 줄은 다시 알리지 않고, 읽히는 줄만 적었거나 기록을 건드리지 않은 턴에는 알리지 않습니다.
  expect(await api.unreadableNote(wrote, "gpt-6.2-sol", told)).toBeNull();
  expect(await api.unreadableNote(ran(`echo "${today} | codex/gpt-6.2-sol/low | 코딩 | 읽히는 줄 | 받아들임 | 맞음" >> ~/.config/herdr-core/delegations.log`), "gpt-6.2-sol", new Set())).toBeNull();
  expect(await api.unreadableNote(ran("bun test"), "gpt-6.2-sol", new Set())).toBeNull();
  // 기록이 없거나 못 읽어도 오류를 내지 않습니다.
  delete files[LOG];
  expect(await api.unreadableNote(wrote, null, new Set())).toBeNull();
});
