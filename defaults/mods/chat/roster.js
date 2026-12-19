// HERDR 한국어 판: 대화 탭 에이전트에게 붙이는 안내(hc 쓰는 법 + 다른 모델에 맡기기)를 만듭니다.
// 이 컴퓨터에 설치 · 로그인된 Claude · Codex · Gemini 와, 각 CLI 가 알려 준 모델 목록(이름 · 설명 · 기본 표시), 남은 사용량을 넣습니다.
// 모으는 데 몇 초 걸려 shared("chat.roster")에 두고 10분마다 다시 모읍니다(모두 모델을 부르지 않는 요청). 안내는 띄울 때 그 값으로 바로 만듭니다.
// 다른 회사 모델은 등급으로 짝짓지 않고, 그 회사의 설명과 기본 표시로 고르게 합니다.
// 축 · 등급마다 다음에 맡길 모델은 턴 기록 · 맡긴 결과(turnlog.js)로 고르고, 턴이 끝날 때마다 순위 파일(RANKING_FILE)에 다시 씁니다.
// 부를 때 쓰는 역할 템플릿(~/.config/herdr-core/templates/<에이전트>-review · -work)도 설치된 에이전트마다 씁니다.
import { coreConfigDir, knownAgents, listDir, machines, readTextFile, shared, setShared, writeTextFile, window } from "herdr";
import { claudeAccount, claudeFacts, codexAccount } from "./sessions.js";
import { STRENGTHS, BENCH, FINDINGS, MEASURED, ADVICE, DELEGATION_LOG, PRICES } from "./strengths.js";
import { AXES, TIERS, MIN_DELEGATIONS, EXPLORE_DELEGATIONS, EXPLORE_EVERY, cleanModel, familyOf, homePath, newer, rank, readDelegations, readRecords, resolveModel, summarize, tierOf } from "./turnlog.js";

const KEY = "chat.roster";
// HERDR 한국어 판: 축 · 등급마다 자동으로 고른 모델(turnlog.js 의 rank, 왼쪽 메뉴 모델 탭 · 설정 › 모델이 읽음)과,
// 사람이 설정에서 축마다 고른 회사({ agent: "codex" })입니다.
export const PRIORITY_AUTO = "chat.model-priority-auto";
export const PRIORITY_MANUAL = "chat.model-priority";
// HERDR 한국어 판: Gemini 대화 탭이 세션을 열 때 받은 모델 목록입니다(gemini.js). 받은 적이 있어야 Gemini 모델을 후보로 둡니다.
export const GEMINI_MODELS = "chat.gemini-models";
// HERDR 한국어 판: 턴 기록을 끄는 설정(설정 › 모델)과 마지막 저장 실패입니다.
export const TURNLOG_OFF = "chat.turnlog-off";
export const TURNLOG_ERROR = "chat.turnlog-error";
// HERDR 한국어 판: 다시 쌓기를 누른 모델입니다({ "kind:id": { at(누른 시각 ms), line(그때 맡긴 결과 기록의 줄 수, 순위를 매길 때 채움) } }).
// 모델 탭 · 설정 › 모델의 ↻ 가 씁니다. 그 모델은 그 뒤의 턴 · 맡긴 결과만으로 다시 탐색합니다(지난 기록은 지우지 않음).
export const MODEL_RESET = "chat.model-reset";
// HERDR 한국어 판: 결과가 안 적힌 맡김을 넘긴 때입니다({ at(누른 시각 ms), line(그때 맡긴 결과 기록의 줄 수, 순위를 매길 때 채움) }).
// 모델 탭의 "결과가 안 적힌 맡김" 줄을 누르면 씁니다. 덜 적힌 수는 그 뒤의 턴 · 결과 줄만 견줍니다.
export const UNLOGGED_ACK = "chat.unlogged-ack";
// HERDR 한국어 판: 모델 단가(100만 토큰당 달러, strengths.js 의 PRICES)입니다. 브라우저로 보기(src/phone.rs)가 턴 금액을 PC 처럼 셀 때 읽습니다.
export const PRICES_KEY = "chat.prices";
// HERDR 한국어 판: 에이전트가 맡기기 직전에 읽는 순위 파일입니다. 턴이 끝날 때마다 다시 씁니다.
export const RANKING_FILE = "~/.config/herdr-core/model-ranking.md";
// HERDR 한국어 판: 등급별 다음 모델을 담은 파일입니다. 대화 탭 claude 의 Agent 훅(src/chat_host.rs 의 agent_model_refusal)이 읽습니다.
export const NEXT_FILE = "~/.config/herdr-core/model-next.json";
// 다시 모으는 간격(밀리초)입니다.
const FRESH = 10 * 60 * 1000;
const NAMES = { claude: "Claude", codex: "Codex", gemini: "Gemini" };

// 역할 템플릿의 명령입니다: 프로그램 · 모델 옵션 · 추론 수준 옵션 · 검토(읽기 전용) 옵션 · 작업 옵션.
// Codex 는 --no-daemon 이 있어야 명령이 hc 안에서 돕니다(hc --skill). Gemini 의 승인 방식 값은 실제 CLI 로 확인하지 못했습니다.
const COMMANDS = {
  claude: { bin: "claude", model: "--model", effort: "--effort <수준>", review: "--permission-mode plan", work: "--permission-mode acceptEdits" },
  codex: { bin: "codex --no-daemon", model: "-m", effort: "-c model_reasoning_effort=<수준>", review: "-s read-only -a never", work: "-s workspace-write -a never" },
  gemini: { bin: "gemini", model: "-m", review: "--approval-mode plan", work: "--approval-mode auto_edit" },
};
const REVIEW = [
  "다른 에이전트가 띄운 검토자입니다.",
  "맡긴 범위만 읽고, 파일을 고치거나 다른 에이전트를 띄우지 않습니다.",
  "찾은 문제를 심각한 것부터 파일:줄 · 무엇이 틀렸는지 · 왜 그런지로 적고, 확인하지 못한 것은 따로 적습니다.",
  "문제가 없으면 없다고 적습니다.",
  "모든 결과는 마지막 답에 적습니다. 띄운 쪽이 hc read 로 읽습니다.",
];
// 새 worktree 작업자의 지시입니다. 끝나면 브랜치와 바꾼 것을 알려, 띄운 쪽이 확인하고 합치게 합니다.
const WORK_WT = [
  "다른 에이전트가 띄운 작업자이고, 새 git worktree(브랜치 herdr/<자기 주소>)에서 일합니다.",
  "맡긴 파일과 목표 안에서만 고치고, 다른 에이전트를 띄우지 않습니다. 원래 작업 폴더는 건드리지 않습니다.",
  "끝나면 바꾼 것을 이 브랜치에 커밋하고, 브랜치 이름 · 바꾼 파일 · 확인한 방법을 마지막 답에 적습니다. 띄운 쪽이 hc read 로 읽고 합칩니다.",
];
const WORK = [
  "다른 에이전트가 띄운 작업자입니다.",
  "맡긴 파일과 목표 안에서만 고치고, 다른 에이전트를 띄우지 않습니다.",
  "범위가 불분명하면 고치기 전에 마지막 답으로 묻습니다.",
  "끝나면 바꾼 파일 · 무엇을 왜 바꿨는지 · 어떻게 확인했는지를 마지막 답에 적습니다. 띄운 쪽이 hc read 로 읽습니다.",
];

let busy = false;

// 이 컴퓨터의 코어가 준비됐는지 봅니다(코어에서 스페이스 문서를 받음). 그 전에는 계정 · 사용량을 읽지 않습니다.
// 코어 없이 뜨는 창(앱 시험)에서 claude · codex 를 띄우지 않으려는 것입니다.
export function coreReady() {
  return (machines() ?? []).some(m => m.name == null && m.layout === "ready");
}

// 모은 지 10분이 지났으면 다시 모읍니다. 대화 탭 · 대화 목록이 열릴 때 부르고, 기다리지 않아도 됩니다.
export async function refreshRoster(force = false) {
  const now = shared(KEY);
  if (busy || (!force && now?.at && Date.now() - now.at < FRESH)) return;
  busy = true;
  try {
    const known = await knownAgents({}).catch(() => null);
    // 설치 확인 자체가 실패하면 목록을 그대로 두고 1분 뒤 다시 봅니다(모든 에이전트가 빠지지 않게).
    if (!known) {
      if (now) setShared(KEY, { ...now, at: Date.now() - FRESH + 60000 });
      return;
    }
    const has = key => known.some(a => a.key === key && a.installed);
    const [cAccount, cFacts, xAccount] = await Promise.all([
      has("claude") ? claudeAccount().catch(() => null) : null,
      has("claude") ? claudeFacts().catch(() => null) : null,
      has("codex") ? codexAccount().catch(() => null) : null,
    ]);
    const agents = [];
    // HERDR 한국어 판: 조회가 잠깐 실패하면(null · 모델 목록 없음) 직전 값을 그대로 두고 1분 뒤 다시 모읍니다.
    // 예전에는 한 번 실패로 그 에이전트가 10분 동안 목록 · 순위에서 빠졌습니다. 로그아웃(none) · 설치 안 됨은 바로 뺍니다.
    const before = new Map((now?.agents ?? []).map(a => [a.kind, a]));
    let failed = false;
    const keep = (kind, fresh) => {
      if (fresh) return fresh;
      failed = true;
      return before.get(kind) ?? null;
    };
    const claude = has("claude") && !cAccount?.none
      ? keep("claude", cAccount && cFacts?.models?.length ? { kind: "claude", plan: cAccount.plan ?? null, usage: cFacts?.usage ?? [], models: cFacts.models } : null) : null;
    const codex = has("codex") && !xAccount?.none
      ? keep("codex", xAccount && xAccount.models?.length ? { kind: "codex", plan: xAccount.plan ?? null, usage: xAccount.usage ?? [], models: xAccount.models } : null) : null;
    if (claude) agents.push(claude);
    if (codex) agents.push(codex);
    // Gemini 는 로그인 · 모델 목록을 묻는 길이 없어(ACP 세션을 열어야 함) 설치 여부만 봅니다.
    if (has("gemini")) agents.push({ kind: "gemini", plan: null, usage: [], models: [] });
    // 실패가 있었으면 모은 시각을 9분 앞당겨 1분 뒤 다시 모읍니다.
    setShared(KEY, { at: Date.now() - (failed ? FRESH - 60000 : 0), agents });
    await writeTemplates(agents.map(a => a.kind));
  } finally {
    busy = false;
  }
  await refreshRanking();
}

let ranking = false, rerank = false, rankedSign = null, rankedAt = 0;

// HERDR 한국어 판: 턴 기록 · 맡긴 결과를 다시 읽어 축 · 등급마다 다음 모델을 고르고, 공유 값과 순위 파일에 씁니다.
// 턴이 끝날 때 · 설정에서 회사를 고를 때 · 에이전트 목록을 다시 모을 때 부릅니다. 도는 중에 또 부르면 끝난 뒤 한 번 더 돕니다.
export async function refreshRanking() {
  if (ranking) { rerank = true; return; }
  ranking = true;
  if (JSON.stringify(shared(PRICES_KEY) ?? null) !== JSON.stringify(PRICES)) setShared(PRICES_KEY, PRICES);
  try {
    do {
      rerank = false;
      const agents = shared(KEY)?.agents ?? [];
      // 에이전트 목록을 아직 못 모았으면(계정 조회가 잠깐 실패) 모델 없는 순위로 덮어쓰지 않습니다.
      if (!agents.length) break;
      const aliases = aliasesOf(agents);
      const sign = await signature();
      const [records, delegations] = await Promise.all([readRecords().catch(() => []), readDelegations(aliases).catch(() => [])]);
      // 다시 쌓기를 막 눌렀으면 지금 맡긴 결과 기록의 줄 수를 적어, 그 뒤에 덧붙은 결과만 셉니다.
      const resets = { ...(shared(MODEL_RESET) ?? {}) };
      if (Object.values(resets).some(r => typeof r?.line !== "number") && typeof delegations.total === "number") {
        for (const [k, r] of Object.entries(resets)) if (typeof r?.line !== "number") resets[k] = { ...r, line: delegations.total };
        setShared(MODEL_RESET, resets);
      }
      let ack = shared(UNLOGGED_ACK) ?? null;
      if (ack?.at && typeof ack.line !== "number" && typeof delegations.total === "number") {
        ack = { ...ack, line: delegations.total };
        setShared(UNLOGGED_ACK, ack);
      }
      const manual = shared(PRIORITY_MANUAL) ?? {};
      // Gemini 는 대화 탭에서 세션을 열었거나(받은 모델 목록) 받아들이거나 고쳐 쓴 맡긴 결과가 있으면 로그인 · 실행을 확인한 것으로 봅니다.
      const geminiRan = delegations.some(d => d.kind === "gemini" && d.outcome > 0);
      const auto = {
        ...rank(candidatesOf(agents, shared(GEMINI_MODELS)?.models, geminiRan), summarize(records, delegations, Date.now(), resets, ack), manual, Date.now(), resets),
        unknown: unknownModels(agents, shared(GEMINI_MODELS)?.models, geminiRan),
      };
      // 순위 값은 먼저 넣고, 순위 파일을 못 쓰면 이 표시를 남기지 않아 30초 뒤 다시 매깁니다.
      setShared(PRIORITY_AUTO, auto);
      await writeNextFile(nextModels(auto, agents, shared(PRIORITY_MANUAL) ?? {}, Date.now())).catch(() => {});
      if (await writeRankingFile(auto).then(() => true, () => false)) {
        rankedSign = sign;
        rankedAt = Date.now();
      }
    } while (rerank);
  } finally {
    ranking = false;
  }
}

// HERDR 한국어 판: 순위에 들어가는 것 가운데 턴 기록 밖에서 바뀌는 것들의 표시입니다.
// 설정에서 고른 회사 · Gemini 모델 목록 · 에이전트 목록 · 맡긴 결과 파일의 크기 · 고친 시각(에이전트가 덧붙임)입니다.
async function signature() {
  const path = homePath(DELEGATION_LOG), parent = path.replace(/\/[^/]*$/, "");
  const log = (await listDir(parent).catch(() => null))?.find(e => e.name === path.slice(parent.length + 1));
  return JSON.stringify([shared(PRIORITY_MANUAL) ?? {}, shared(GEMINI_MODELS)?.at ?? null, shared(KEY)?.at ?? null, log ? [log.size, log.modified] : null, shared(MODEL_RESET) ?? {}, shared(UNLOGGED_ACK) ?? null]);
}

// HERDR 한국어 판: 이 창에서 아직 순위를 매기지 않았거나, 위 표시가 바뀌었거나, 한 시간이 지났는지입니다(대화 탭이 30초마다 봄).
// 한 시간마다 다시 매기는 것은 오래된 기록이 판정 창에서 빠지고 보관 기한이 지난 파일을 지우려는 것입니다.
export async function rankingStale() {
  return rankedSign === null || Date.now() - rankedAt > 60 * 60 * 1000 || rankedSign !== await signature();
}

// 별칭(opus · sonnet)이 이 컴퓨터에서 가리키는 정확한 id 입니다({ "claude:opus": "claude-opus-5-5" }).
function aliasesOf(agents) {
  const out = {};
  for (const a of agents) for (const m of a.models ?? []) {
    const id = cleanModel(m.resolved);
    if (id && familyOf(id).version) out[`${a.kind}:${m.value}`] = id;
  }
  return out;
}

// HERDR 한국어 판: 이 컴퓨터에서 쓸 수 있는 모델입니다: { kind, launch(띄울 때 -m 값), id(정확한 id), name, tier, bench(공개 수치 행), benchOther(공개 수치가 다른 판의 것) }.
// 같은 계열(Sol · Astra 등)은 가장 새 판만 넣습니다. Codex 는 옛 판(gpt-6-sol · gpt-6.1-sol)도 목록에 알려 주는데, 옛 판에 맡기면 안 되기 때문입니다.
// Claude · Codex 는 그 CLI 가 알려 준 모델 목록, Gemini 는 대화 탭에서 세션을 열 때 받은 목록(geminiModels)을 씁니다(로그인 · 권한을 확인한 것).
// Gemini 목록이 없어도 받아들이거나 고쳐 쓴 맡긴 결과가 있으면(geminiRan) 실행을 확인한 것으로 보고 표의 Gemini 모델을 넣습니다.
// 표에 없는 판은 같은 계열의 가장 새 판 수치를 쓰고 benchOther 로 표시합니다. 계열을 몰라 등급을 정할 수 없는 모델은 넣지 않습니다.
// default · auto 처럼 고정된 모델이 아닌 값은 넣지 않습니다.
export function candidatesOf(agents, geminiModels, geminiRan = false) {
  const out = [];
  for (const x of listedModels(agents, geminiModels, geminiRan)) {
    if (!x.tier) continue;
    const exact = BENCH.find(b => b.kind === x.kind && b.id === x.id);
    const same = exact ?? BENCH.filter(b => b.kind === x.kind && familyOf(b.id).family === familyOf(x.id).family)
      .sort((p, q) => (newer(familyOf(p.id).version, familyOf(q.id).version) ? -1 : 1))[0];
    out.push({ ...x, bench: same ?? null, benchOther: same && !exact ? displayName(same.id) : null });
  }
  return out;
}

// HERDR 한국어 판: CLI 목록에 있지만 계열을 strengths.js 표에서 찾지 못해 등급을 정할 수 없는 모델입니다({ kind, launch, id, name }).
// 순위에서는 빠지고, 모델 탭 · 설정 › 모델 · 순위 파일에 "등급 모름" 으로 알려 표에 넣게 합니다(넣으면 그때부터 후보).
export function unknownModels(agents, geminiModels, geminiRan = false) {
  return listedModels(agents, geminiModels, geminiRan).filter(x => !x.tier).map(({ kind, launch, id, name }) => ({ kind, launch, id, name }));
}

// 이 컴퓨터에서 쓸 수 있는 고정 모델(판이 있는 id)입니다. 같은 회사 · 같은 계열은 가장 새 판 하나만 남깁니다.
function listedModels(agents, geminiModels, geminiRan) {
  const out = [];
  for (const a of agents ?? []) {
    const ranList = geminiRan ? STRENGTHS.filter(b => b.kind === "gemini").map(b => ({ value: b.model })) : [];
    const list = a.kind === "gemini" ? (geminiModels?.length ? geminiModels : ranList) : a.models ?? [];
    for (const m of list) {
      if (!m?.value || m.value === "default" || /^auto/.test(m.value)) continue;
      const id = cleanModel(m.resolved) ?? resolveModel(a.kind, m.value) ?? m.value;
      if (!familyOf(id).version || out.some(c => c.kind === a.kind && c.id === id)) continue;
      out.push({ kind: a.kind, launch: m.value, id, name: displayName(id), tier: tierOf(a.kind, id) });
    }
  }
  return out.filter(c => !out.some(o => o !== c && o.kind === c.kind && familyOf(o.id).family === familyOf(c.id).family && newer(familyOf(o.id).version, familyOf(c.id).version)));
}

const AXIS_KO = Object.fromEntries(AXES.map(a => [a.id, a.ko]));
const TIER_KO = Object.fromEntries(TIERS.map(t => [t.id, t.ko]));
const STATE_KO = { pinned: "사용자 지정", only: "후보 하나", explore: "탐색 중", refill: "기록 채우는 중(최근 90일 결과가 5건 안 되는 후보부터)", check: "2위 아래 확인 차례" };
// 기록으로 고른 칸이 그 축 기록을 썼는지, 그 등급의 모든 축 기록을 썼는지입니다.
const stateKo = t => (t.state === "mine" ? (t.basis === "axis" ? "이 축 기록으로 고름" : "등급 전체 기록으로 고름") : STATE_KO[t.state]);

// 순위 한 모델의 근거입니다(맡긴 결과 · 턴 · 환산 금액 · 공개 수치).
function basis(m) {
  const pc = x => `${Math.round((x ?? 0) * 100)}%`;
  const parts = [];
  parts.push(m.delegations ? `맡긴 결과 ${m.delegations}건 · 받아들임 ${pc(m.accepted)}` : "맡긴 결과 없음");
  if (m.axisDelegations != null && m.axisDelegations !== m.delegations) parts.push(`그중 이 축 ${m.axisDelegations}건`);
  if (m.judged) parts.push(`턴 ${m.judged}건 · 정상 ${pc(m.reliable)}`);
  if (m.cost != null) parts.push(`턴당 $${m.cost.toFixed(3)}`);
  if (m.values?.length) parts.push(`공개 ${m.values.map(([k, v]) => `${k} ${v}`).join(" · ")}${m.benchOther ? `(${m.benchOther} 수치)` : ""}`);
  else parts.push("공개 수치 없음");
  if (m.shifted) parts.push("최근 달라짐");
  if (m.older) parts.push("받아들임 비율에 이전 판 기록 포함(순서에는 안 씀)");
  if (m.reset) parts.push(`${when(m.reset).slice(0, 5)} 부터 다시 쌓는 중`);
  return parts.join(", ");
}

// HERDR 한국어 판: 순위 파일의 글입니다. 에이전트가 맡기기 직전에 읽습니다.
export function rankingText(auto) {
  const pc = x => `${Math.round((x ?? 0) * 100)}%`;
  const who = m => `${NAMES[m.kind]} ${m.launch}`;
  const lines = [
    `# 축 · 등급별 다음 모델(${when(auto.at)} 기준)`,
    "Herdr 가 턴이 끝날 때마다 다시 씁니다. 맡길 조각의 축과 등급을 정하고, 그 칸의 \"다음\" 모델에 맡깁니다.",
    "그 회사가 한도이거나 쓸 수 없으면 같은 칸의 그다음 모델로 갑니다. 사용자가 모델을 정하면 그것을 따릅니다.",
    `- 탐색 중: 등급마다 모델별 맡긴 결과가 축과 상관없이 ${EXPLORE_DELEGATIONS}건이 될 때까지, 그 등급에서 가장 적게 맡긴 모델이 다음입니다.`,
    `- 기록으로 고름: 그 칸의 모델이 모두 그 축 결과 ${MIN_DELEGATIONS}건 이상이면 그 축 기록, 아니면 그 등급의 모든 축 기록으로 받아들임 비율(표본이 적으면 낮춰 봄)이 높은 모델이 다음입니다.`,
    `- ${EXPLORE_EVERY}번에 한 번은 2위 아래가 다음입니다(2위 아래 확인 차례, 후보가 셋 이상이면 차례로).`,
    "- 축: 고치고 실행까지 하면 에이전트 코딩, 고치기만 하면 코드 작성, 고치지 않고 그림을 다루면 그림 이해, 그 밖은 추론 · 판단입니다.",
    "- 등급: 최상위(막힌 원인 진단 · 어려운 설계 판단), 표준(겹치지 않는 고칠 일 · 위험한 변경의 diff 검토), 경량(정해진 반복 수정 · 여러 파일 정리 · 스크린샷 읽기), 초경량(찾기 · 짧은 요약 · 목록 뽑기).",
  ];
  if (auto.turns || auto.delegations) lines.push(`내 기록: ${auto.since ?? ""} 부터 턴 ${auto.turns}건 · 맡긴 결과 ${auto.delegations}건(최근 90일).`);
  if (auto.explore?.total) lines.push(`탐색 진행: ${Math.round(auto.explore.got / auto.explore.need * 100)}%(맡긴 결과 ${auto.explore.got}/${auto.explore.need}건), 탐색을 마친 등급 ${auto.explore.settled}/${auto.explore.total}.`);
  const exploring = (auto.tiers ?? []).filter(t => t.exploring).map(t => TIER_KO[t.id]);
  if (exploring.length) lines.push(`탐색 중인 등급(${exploring.join(" · ")})에 맞는 조각이 생기면, 작은 일이라도 그 등급의 "다음" 모델에 맡겨 기록을 쌓습니다. 사용자가 서두르거나 맡기지 말라고 하면 그 말을 따릅니다.`);
  if (auto.unparsed) lines.push(`맡긴 결과 기록에 읽지 못한 줄이 ${auto.unparsed}개 있습니다. 형식(날짜 | 회사/모델/수준 | 축 | 맡긴 일 | 결과 | 이유)에 맞춰 적습니다.`);
  if (auto.inherited) lines.push(`하위 에이전트를 model 없이 띄워 대화의 모델을 그대로 물려받은 것이 ${auto.inherited}번 있습니다(최근 90일). 하위 에이전트에는 등급에 맞는 model 을 꼭 적습니다.`);
  if (auto.unlogged) lines.push(`턴 기록에는 맡김(hc run · Agent 도구)이 ${auto.delegatedTurns}번 있는데 맡긴 결과가 ${auto.unlogged}건 덜 적혔습니다. 맡긴 결과를 받으면 꼭 한 줄 적고, 쓰지 않고 끝난 맡김도 결과를 안 씀으로 적습니다.`);
  if (auto.stale) lines.push(`공개 수치를 확인한 지 60일이 지났습니다(${auto.checked} 확인). 사용자에게 다시 확인하자고 알립니다.`);
  if (auto.unknown?.length) lines.push(`등급을 몰라 순위에서 빠진 모델: ${auto.unknown.map(who).join(", ")}. defaults/mods/chat/strengths.js 의 STRENGTHS · BENCH 표에 넣어야 후보가 됩니다. 사용자에게 알립니다.`);
  for (const a of auto.axes) {
    lines.push("", `## ${AXIS_KO[a.id]}(내 턴의 ${pc(a.share)})`);
    if (a.pinned) lines.push(`사용자가 ${NAMES[a.pinned] ?? a.pinned} 를 먼저 쓰라고 정했습니다.`);
    for (const t of a.tiers) {
      if (!t.order.length) continue;
      const [next, ...rest] = t.order;
      const state = t.state === "explore" ? `탐색 중 ${Math.min(next.explored ?? 0, EXPLORE_DELEGATIONS)}/${EXPLORE_DELEGATIONS}` : stateKo(t);
      lines.push(`- ${TIER_KO[t.id]}: 다음 ${who(next)} [${state}] (${basis(next)})`);
      for (const m of rest) lines.push(`  - 그다음 ${who(m)} (${basis(m)})`);
    }
  }
  return lines.join("\n") + "\n";
}

// 앱의 writeTextFile 은 있는 파일을 임시 파일에 쓴 뒤 이름을 바꿔, 에이전트가 쓰는 도중의 빈 · 반쪽 파일을 읽지 않습니다.
// 다른 탭이 그사이 썼으면 다시 읽어, 같은 글이면 그대로 둡니다. 끝내 못 쓰면 오류를 던집니다.
async function writeRankingFile(auto) {
  const text = rankingText(auto);
  const path = homePath(RANKING_FILE);
  let last = null;
  for (let i = 0; i < 3; i++) {
    const old = await readTextFile(path);
    if (old === text) return;
    try {
      await writeTextFile(path, text, old);
      return;
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

// HERDR 한국어 판: Agent 훅이 읽는 등급별 다음 모델입니다(NEXT_FILE).
// tiers: 등급마다 { ko, exploring, next: { kind, launch, name, review, work } }, review · work 는 그 모델을 hc 로 띄우는 명령입니다.
// limited: 사용량 한도(100%)에 닿은 회사, pinned: 사용자가 설정 › 모델에서 먼저 쓰게 한 회사입니다.
export function nextModels(auto, agents, manual, now) {
  const tiers = {};
  for (const t of auto.tiers ?? []) {
    const row = (t.order ?? []).find(r => r.id === t.next) ?? null;
    const c = row && COMMANDS[row.kind];
    const cmd = role => (c ? [c.bin, c.model, row.launch, c[role]].filter(Boolean).join(" ") : null);
    tiers[t.id] = { ko: TIER_KO[t.id], exploring: Boolean(t.exploring),
      next: row ? { kind: row.kind, launch: row.launch, name: row.name, review: cmd("review"), work: cmd("work") } : null };
  }
  const limited = (agents ?? []).filter(a => (a.usage ?? []).some(u => (u.percent ?? 0) >= 100)).map(a => a.kind);
  return { at: now, limited, pinned: [...new Set(Object.values(manual ?? {}).filter(Boolean))], tiers };
}

async function writeNextFile(next) {
  const path = homePath(NEXT_FILE);
  const text = `${JSON.stringify(next, null, 2)}\n`;
  const old = await readTextFile(path);
  // 시각만 바뀐 것은 쓰지 않습니다(턴마다 파일을 바꾸지 않게). 하루가 지나면 시각을 새로 씁니다.
  const same = old && (() => { try { const o = JSON.parse(old); return JSON.stringify({ ...o, at: 0 }) === JSON.stringify({ ...next, at: 0 }) && next.at - o.at < 86400000; } catch { return false; } })();
  if (!same) await writeTextFile(path, text, old);
}

// 설치된 에이전트마다 검토 · 작업 템플릿을 씁니다. 사람이 고친 템플릿(managed: herdr 줄을 지운 것)은 덮어쓰지 않습니다.
// 앱의 파일 기능으로 씁니다(sh 없이 macOS · 윈도우가 같음). work-wt 의 명령만 sh 문법이라 윈도우에서는 쓰지 않습니다.
async function writeTemplates(kinds) {
  const windows = window()?.platform === "windows";
  const files = [];
  for (const kind of kinds) {
    const c = COMMANDS[kind];
    if (!c) continue;
    for (const [role, body, about] of [["review", REVIEW, "읽기 전용 검토"], ["work", WORK, "범위를 정한 작업자"], ["work-wt", WORK_WT, "새 git worktree 에서 일하는 작업자"]]) {
      if (windows && role === "work-wt") continue;
      const name = `${kind}-${role}`;
      // work-wt 는 띄울 때 새 worktree(브랜치 herdr/<터미널 주소>, 레포 옆 .worktrees 폴더)를 만들고 그 안에서 작업자로 뜹니다. git 레포가 아니면 그 폴더에서 뜹니다.
      const command = role === "work-wt"
        ? `top=$(git rev-parse --show-toplevel 2>/dev/null) && wt="$(dirname "$top")/.worktrees/$(basename "$top")-$HC_TERMINAL_ID" && git -C "$top" worktree add -q -b "herdr/$HC_TERMINAL_ID" "$wt" HEAD && cd "$wt"; exec ${c.bin} ${c.work}`
        : `${c.bin} ${c[role]}`;
      files.push(name, [
        "---", `name: ${name}`, `description: ${NAMES[kind]} ${about}(그 CLI 의 기본 모델). Herdr 가 설치된 에이전트마다 만듭니다.`,
        `command: ${command}`, "managed: herdr", "---", ...body, "",
      ].join("\n"));
    }
  }
  // 코어가 템플릿을 읽는 폴더입니다(윈도우 %APPDATA%\herdr-core, 그 밖은 $XDG_CONFIG_HOME 이나 ~/.config 아래 herdr-core).
  const dir = `${coreConfigDir() ?? homePath("~/.config/herdr-core")}/templates`;
  for (let i = 0; i + 1 < files.length; i += 2) {
    const path = `${dir}/${files[i]}.md`, text = files[i + 1];
    // 못 읽으면(1 MiB 넘음 · UTF-8 아님) 사람이 둔 파일로 보고 건드리지 않습니다.
    const old = await readTextFile(path).catch(() => undefined);
    if (old === undefined || old === text) continue;
    if (old !== null && !old.split("\n").some(l => l.trimEnd() === "managed: herdr")) continue;
    await writeTextFile(path, text, old).catch(() => null);
  }
}

const pct = n => `${Math.round(n)}%`;
const two = n => String(n).padStart(2, "0");
const when = t => { const d = new Date(t); return `${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`; };
const limits = usage => usage.map(u => `${u.label === "Weekly" ? "주간" : u.label === "5-hour" ? "5시간" : u.label.replace(/^Weekly /, "주간 ")} ${pct(u.percent)} 사용`).join(" · ");

// 대화 탭 에이전트에게 붙이는 안내입니다. me: 지금 대화의 에이전트(claude · codex · gemini).
export function hcGuide(me) {
  const roster = shared(KEY);
  const lines = [
    "이 대화는 Herdr 대화 탭이고 herdr-core 터미널 안에서 돕니다. 자기 주소는 환경 변수 HC_TERMINAL_ID 에 있습니다.",
    "다른 에이전트와 일할 때는 hc 명령을 씁니다. 처음 쓰기 전에 `hc --skill` 로 규칙을 읽습니다.",
    "- 띄우기: `hc run --bg --name <이름> --cwd <폴더> <역할 템플릿 또는 프로그램> \"<정확한 범위와 할 일>\"`",
    "- 기다리기: `hc wait --children all` (도구 호출 한 번에 하나만), 결과 읽기: `hc read --lines 200 <이름>`",
    "- 읽기 전용으로 띄운 에이전트는 `hc send` 로 보고하지 못합니다. 보고하라고 하지 말고 기다린 뒤 `hc read` 로 마지막 답을 읽습니다.",
    "- 더 쓸 일이 없는 에이전트는 `hc kill <이름>` 으로 끝냅니다.",
    "- 다른 대화 · 터미널은 `hc ls` 로 보고 `hc send <이름> \"<글>\"` 로 보냅니다. 남이 보낸 글은 보낸 쪽이 적힌 사용자 메시지로 들어옵니다.",
    "- Claude 를 처음 여는 폴더에 띄우면 \"이 폴더를 믿습니까\" 확인(기본 선택 No, exit)에서 멈추고 할 일이 들어가지 않습니다(hc run 답의 first_message.sent 가 false). `hc read` 로 화면을 보고, 지금 대화의 폴더와 같을 때만 `hc keys <이름> down enter` 로 믿음을 고른 뒤 `hc send` 로 할 일을 보냅니다. 다른 폴더면 사용자에게 묻습니다.",
  ];
  if (me === "codex") lines.push("- hc 는 샌드박스 안에서 코어에 붙지 못합니다. hc 명령은 샌드박스 밖 실행을 요청해 돌리고, 다른 명령과 잇지 않고 hc 만 따로 돌립니다. 사용자가 \"이번 대화 동안 hc 허용\" 을 고르면 다음 hc 명령은 다시 묻지 않습니다.");
  lines.push("", "## 다른 모델에 맡기기");
  const agents = withGemini(roster?.agents ?? []);
  if (agents.length) {
    lines.push(`이 컴퓨터에서 부를 수 있는 에이전트입니다(설치 · 로그인 기준, ${when(roster.at)} 확인).`);
    for (const a of agents) {
      const c = COMMANDS[a.kind];
      const head = [`${NAMES[a.kind]}${a.kind === me ? "(지금 대화)" : ""}`, a.plan, limits(a.usage)].filter(Boolean).join(" · ");
      lines.push(`- ${head}`);
      if (a.models.length) {
        // 모델마다 받는 추론 수준을 붙입니다(Codex 는 그 모델의 기본 수준도). 수준이 없는 모델은 고를 수 없는 것입니다.
        const levels = m => (m.efforts?.length ? ` [수준 ${m.efforts.join("/")}${m.defaultEffort ? `, 기본 ${m.defaultEffort}` : ""}]` : "");
        lines.push(`  - 모델(${NAMES[a.kind]} 가 알려 준 설명): ${a.models.map(m => `${m.value}${m.isDefault ? "(기본)" : ""} "${m.description || m.label}"${levels(m)}`).join(", ")}`);
      } else if (a.kind === "gemini") {
        lines.push("  - 모델 목록과 아래 승인 방식 값은 확인하지 못했습니다. 띄우기 전에 `gemini --help` 로 봅니다.");
      }
      if (c) lines.push(`  - 역할 템플릿: \`${a.kind}-review\`(읽기 전용) · \`${a.kind}-work\`(작업), 그 CLI 의 기본 모델로 뜹니다. 모델을 고를 때는 직접 띄웁니다: 검토 \`${c.bin} ${c.model} <모델>${c.effort ? ` ${c.effort}` : ""} ${c.review}\`, 작업 \`${c.bin} ${c.model} <모델>${c.effort ? ` ${c.effort}` : ""} ${c.work}\``);
    }
    lines.push("- 직접 띄울 때는 할 일 앞에 역할(읽기 전용인지, 고칠 범위, 결과는 마지막 답에)을 적습니다.");
    lines.push("- 추론 수준(<수준>)은 모델을 정했을 때만, 그 모델 줄의 [수준 …] 에 있는 값으로 넣습니다. 없거나 모르면 빼서 그 모델의 기본 수준으로 띄웁니다.");
    lines.push("- 고칠 일을 여럿에게 나눠 맡기거나 지금 고치는 파일과 겹칠 수 있으면 `<에이전트>-work-wt` 로 띄웁니다. 새 git worktree(브랜치 herdr/<주소>)에서 일하므로, 끝나면 그 브랜치의 커밋을 확인하고 합칩니다(git merge 또는 cherry-pick). 다 합치면 git worktree remove 로 정리합니다.");
    lines.push("- `<에이전트>-work-wt` 는 그 CLI 의 기본 모델로 뜹니다. 모델을 정해 worktree 에서 일하게 할 때는 먼저 `git -C <레포> worktree add -b herdr/<이름> <레포 옆 .worktrees/<레포 이름>-<이름>> HEAD` 로 만들고, 그 폴더를 --cwd 로 해서 위 작업 명령을 직접 띄웁니다.");
  } else {
    lines.push("부를 수 있는 에이전트를 아직 모르면 `hc templates` 와 각 CLI 의 설치 여부를 보고 고릅니다.");
  }
  lines.push(
    "",
    "본 작업(설계 · 고치기 · 시험 · 커밋 · 보고)은 지금 대화가 하고, 아래 조각만 등급에 맞는 모델에 나눠 맡깁니다.",
    "등급과 강점은 아래 \"근거 있는 강점\" 을 먼저 보고, 거기 없는 모델만 위 목록의 설명과 (기본) 표시로 고릅니다.",
    "- 최상위(그 회사가 가장 뛰어나다고 한 모델): 막힌 원인 진단, 어려운 설계 판단. 첫 짐작이 틀렸거나 원인이 확실하지 않을 때만 쓰고, 증상만 주고 내 짐작은 주지 않습니다.",
    "- 표준(그 회사의 기본 모델): 서로 안 겹치는 고칠 일 하나를 `<에이전트>-work-wt` 로 맡기기, 위험한 변경의 diff 만 읽기 전용 검토(vendor 패치 · 저장된 상태를 바꾸는 코드 · 창 · 스레드를 넘나드는 처리 · 보안).",
    "- 경량(효율적이라고 한 모델): 정해진 반복 수정, 여러 파일 읽고 정리, 스크린샷 읽기 · 화면 견주기(그림 이해에 강하다고 한 모델).",
    "- 초경량(빠르다 · 쉬운 일에 싸다고 한 모델): 찾기 · 짧은 요약 · 목록 뽑기.",
    `모델 고르는 순서: 사용자가 정한 모델 > 순위 파일(\`${RANKING_FILE}\`)에서 그 축 · 등급의 "다음" 모델 > 할 일이 근거 있는 강점과 맞는 모델 > 같은 등급에서 주간 사용량이 더 남은 회사.`,
    "- 순위 파일은 Herdr 가 턴이 끝날 때마다 내 기록(맡긴 결과 · 턴)으로 다시 씁니다. 맡기기 직전에 읽고, 이 안내를 받은 때의 기억으로 고르지 않습니다.",
    "- 처음에는 등급마다 모델을 돌아가며 맡겨(탐색) 기록을 쌓습니다. 탐색 중인 칸은 공개 수치가 낮은 모델이 \"다음\" 이어도 그대로 맡깁니다.",
    "- 같은 회사는 자기 하위 에이전트 기능(Claude 는 Agent 도구의 model, Codex 는 spawn_agent 의 model)으로, 다른 회사는 hc 로 부릅니다. 하위 에이전트 기능이 없거나 확인되지 않은 에이전트(Gemini)는 같은 회사 모델도 hc 로 띄웁니다.",
    "- 하위 에이전트의 model 은 비우지 않습니다. 비우면 이 대화의 모델(Opus · Sol 등)을 그대로 물려받아 등급이 무시됩니다. 지금 모델이 맞는 일도 그 이름을 적습니다(fork 는 예외).",
    "  - Herdr 대화 탭의 Claude 는 model 을 비운 Agent 호출이 되돌아오니, 등급에 맞는 model(fable · opus · sonnet · haiku)을 적어 다시 부릅니다.",
    "- 탐색 중인 등급은 순위 파일의 \"다음\" 모델에 맡겨 기록을 골고루 쌓습니다. 같은 회사라 부르기 쉽다고 다른 모델로 바꾸지 않습니다.",
    "  - Herdr 대화 탭의 Claude 는 탐색 중인 등급의 다음이 다른 회사 모델이면 Agent 호출이 되돌아오니, 알려 준 hc 명령으로 그 모델에 맡깁니다. 사용자가 모델을 정했으면 description 앞에 [사용자 지정] 을 붙입니다.",
    "  - 결과를 받은 맡김을 delegations.log 에 적지 않고 턴을 끝내면 한 번 되돌아옵니다.",
    "- 한도에 닿은 회사에는 풀릴 때까지 맡기지 않습니다.",
    "- 등급이 비슷해 보여도 다른 회사 모델을 같은 모델로 보지 않습니다.",
    "- 추론 수준 고르기: 사용자가 정한 수준 > 무거운 일은 그 모델이 받는 높은 수준 > 가벼운 일은 낮은 수준 > 모르면 기본",
    "맡기는 법과 받은 뒤:",
    "- 할 일 · 볼 파일 · 결과 모양을 좁게 줍니다. 읽기 전용이 기본이고, 고치게 할 때는 고칠 파일을 정하며 같은 파일을 둘이 동시에 고치지 않습니다.",
    "- 맡은 쪽은 그 일을 다른 모델에 다시 넘기지 않습니다. 시크릿 · 개인 정보는 넘기지 않습니다.",
    "- 받은 결과는 직접 확인하고 맞는 것만 씁니다. 보고에 누구에게 무엇을 맡겼고 무엇을 받아들였는지 적습니다.",
    "- 작은 수정 · 이미 확인한 것은 맡기지 않습니다. 다만 순위 파일에 탐색 중인 등급이 있으면, 그 등급에 맞는 조각(찾기 · 요약 · 목록 뽑기 · diff 검토 등)은 작은 일이라도 맡겨 기록을 쌓습니다.",
    "- 사용자가 맡기라고 하거나 맡기지 말라고 하면 이 기준보다 그 말을 따릅니다.",
    `- 맡긴 결과를 받으면 \`${DELEGATION_LOG}\` 에 한 줄을 덧붙입니다: \`날짜 | 회사/모델/수준 | 축 | 맡긴 일 | 받아들임 · 고쳐 씀 · 버림 · 안 씀 | 한 줄 이유\`.`,
    "  - 결과는 받은 것을 직접 확인한 뒤 적습니다. 받아들임은 확인하고 그대로 쓴 것, 고쳐 씀은 일부를 고치거나 보태서 쓴 것, 버림은 틀렸거나 못 써서 내가 다시 한 것입니다.",
    "  - 확인하지 않았거나 쓰지 않고 끝난 일(사용자가 멈춤 · 멈추고 다시 띄움 등)은 결과를 안 씀으로 적습니다. 순위에는 넣지 않고, 덜 적힌 맡김을 세는 데만 씁니다.",
    "  - 축은 넷(에이전트 코딩 · 코드 작성 · 그림 이해 · 추론 · 판단) 가운데 맡길 때 정한 것입니다. 추론 · 판단은 한 축입니다.",
    "  - 회사는 claude · codex · gemini 로 적습니다. 예: `2026-12-18 | codex/gpt-6.2-sol/medium | 추론 · 판단 | diff 검토 | 받아들임 | 찾은 문제가 맞음`",
    "  - 모델은 결과에 보인 실제 id(claude-sonnet-5-5 처럼)를 적고, 모르면 띄울 때 쓴 값을 적습니다. 날짜는 YYYY-MM-DD 입니다.",
    "  - 순위는 날짜 · 모델 · 축 · 결과만 읽습니다. 맡긴 일 · 이유에는 시크릿 · 개인 정보 · 고객 이름을 적지 않습니다.",
  );
  lines.push(...evidence({ ...roster, agents }));
  return lines.join("\n");
}

// HERDR 한국어 판: Gemini 대화 탭이 세션을 열 때 받은 모델 목록이 있으면 Gemini 줄에 넣습니다(roster 는 Gemini 모델 목록을 묻지 못함).
function withGemini(agents) {
  const models = shared(GEMINI_MODELS)?.models;
  return Array.isArray(models) && models.length ? agents.map(a => (a.kind === "gemini" && !a.models?.length ? { ...a, models } : a)) : agents;
}

// HERDR 한국어 판: 근거 있는 강점(strengths.js)을 안내 끝에 붙입니다. 이 컴퓨터의 목록에 있는 모델만 넣습니다.
// 모델 목록을 읽을 수 없는 에이전트(Gemini: 로그인 · 모델을 묻는 길이 없음)는 설치돼 있으면 표에 적은 그 회사 모델을 모두 넣습니다.
function evidence(roster) {
  const agents = roster?.agents ?? [];
  const listed = new Set(agents.flatMap(a => (a.models ?? []).map(m => `${a.kind}:${m.value}`)));
  const unlisted = new Set(agents.filter(a => !(a.models ?? []).length).map(a => a.kind));
  const has = x => listed.has(`${x.kind}:${x.model}`) || unlisted.has(x.kind);
  const out = ["", "## 근거 있는 강점"];
  if (unlisted.size) {
    out.push(`${[...unlisted].map(k => NAMES[k]).join(" · ")} 는 모델 목록 · 사용량을 읽지 못해, 아래 표의 모델 이름으로 띄웁니다(-m <모델>). 사용량을 모르므로 근거가 분명히 나을 때나 다른 회사가 한도일 때 맡깁니다.`);
    out.push("로그인 · 모델 접근을 확인하지 못한 회사는 순위 파일에 없습니다. 그 회사에 맡겨 실패하면 맡긴 결과에 버림으로 적고 다른 회사로 갑니다.");
  }
  const strengths = STRENGTHS.filter(has);
  if (strengths.length) {
    out.push("공식 자료에 적힌 것입니다(모델 · 등급 · 강점 · 참고 · 출처).");
    for (const x of strengths) out.push(`- ${NAMES[x.kind]} ${x.model} · ${x.tier} · ${x.good} · ${x.note} · ${x.source}`);
  } else {
    out.push("이 컴퓨터의 모델 목록과 맞는 공식 자료가 아직 없습니다. 위 목록의 설명으로 고릅니다.");
  }
  const bench = BENCH.filter(has);
  if (bench.length) {
    const v = (x, unit = "") => (x == null ? "없음" : `${x}${unit}`);
    out.push("독립 기관(Artificial Analysis)이 같은 시험으로 잰 수치입니다(2026-12-17 확인, 그 모델의 가장 높은 추론 설정 기준).");
    for (const x of bench) {
      out.push(`- ${NAMES[x.kind]} ${x.model}: 지능 ${x.iq[0]}(가장 높은 설정) · ${x.iq[1]}(medium), 과제당 $${x.task}, 초당 ${x.speed}토큰, `
        + `코딩 Terminal-Bench 4.1 ${v(x.tb, "%")} · FrontierCode ${v(x.fc, "%")}, 그림 MMMU-Pro ${v(x.mmmu, "%")} · VIALS ${v(x.vials, "%")} · MKA ${v(x.mka, "%")}`);
    }
    out.push("수치를 읽은 요약:", ...FINDINGS.map(f => `- ${f}`));
  }
  const measured = MEASURED.filter(has);
  if (measured.length) {
    out.push("우리가 같은 일을 시켜 본 실측입니다.");
    for (const x of measured) out.push(`- ${NAMES[x.kind]} ${x.model}: ${x.text}`);
  }
  out.push("고르는 요령:", ...ADVICE.map(a => `- ${a}`));
  return out;
}

// HERDR 한국어 판: 정확한 모델 id 의 보이는 이름입니다(claude-sonnet-5-5 → Claude Sonnet 5.5, gpt-6.2-sol → GPT-6.2 Sol, gemini-4-neon → Gemini 4 Neon).
export function displayName(id) {
  const s = String(id ?? "");
  const cap = w => w.split("-").map(x => x.charAt(0).toUpperCase() + x.slice(1)).join(" ");
  let m = s.match(/^claude-([a-z]+)-(\d+)-(\d+)$/);
  if (m) return `Claude ${cap(m[1])} ${m[2]}.${m[3]}`;
  m = s.match(/^gpt-([\d.]+)-([a-z]+)$/);
  if (m) return `GPT-${m[1]} ${cap(m[2])}`;
  m = s.match(/^gemini-([\d.]+)-(.+)$/);
  if (m) return `Gemini ${m[1]} ${cap(m[2])}`;
  return s;
}

