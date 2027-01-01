// HERDR 한국어 판: 대화 탭 에이전트에게 붙이는 안내(hc 쓰는 법 + 다른 모델에 맡기기)를 만듭니다.
// 이 컴퓨터에 설치 · 로그인된 Claude · Codex · Antigravity(구글 Gemini 모델) 와, 각 CLI 가 알려 준 모델 목록(이름 · 설명 · 기본 표시), 남은 사용량을 넣습니다.
// 모으는 데 몇 초 걸려 shared("chat.roster")에 두고 10분마다 다시 모읍니다(모두 모델을 부르지 않는 요청). 안내는 띄울 때 그 값으로 바로 만듭니다.
// 다른 회사 모델은 등급으로 짝짓지 않고, 그 회사의 설명과 기본 표시로 고르게 합니다.
// 축 · 등급마다 다음에 맡길 모델은 턴 기록 · 맡긴 결과(turnlog.js)로 고르고, 턴이 끝날 때마다 순위 파일(RANKING_FILE)에 다시 씁니다.
// 모을 때마다 같은 계열이 새 판으로 바뀌었는지 보고(versionChanges), 강점 · 공개 수치 · 단가 표는 앱 밖 파일(STRENGTHS_FILE)로 덮을 수 있습니다(loadStrengths).
// 부를 때 쓰는 역할 템플릿(~/.config/herdr-core/templates/<에이전트>-review · -work)도 설치된 에이전트마다 씁니다.
import { coreConfigDir, knownAgents, listDir, machines, readTextFile, removeFile, shared, setShared, translate, writeTextFile, window } from "herdr";
import { activeAccount } from "./accounts.js";
import { antigravityAccount, antigravityUsage, claudeAccount, claudeFacts, codexAccount } from "./sessions.js";
import { ABILITIES, STRENGTHS, BENCH, FINDINGS, MEASURED, ADVICE, DELEGATION_LOG, PRICES, STRENGTHS_FILE, companyKind, dropReplaced, isUnranked, overrideTables } from "./strengths.js";
import { measureDelegations } from "./measure.js";
import { AXES, TIERS, MIN_DELEGATIONS, PUBLIC_UNTIL, EXPLORE_EVERY, PAIR_EVERY, cleanModel, familyOf, homePath, loggedText, newer, rank, readDelegations, readRecords, rebuildTiers, resolveModel, summarize, tierOf, wroteLine } from "./turnlog.js";

const KEY = "chat.roster";
// HERDR 한국어 판: 축 · 등급마다 자동으로 고른 모델(turnlog.js 의 rank, 왼쪽 메뉴 모델 탭 · 설정 › 모델이 읽음)과,
// 사람이 설정에서 축마다 고른 회사({ agent: "codex" })입니다.
export const PRIORITY_AUTO = "chat.model-priority-auto";
export const PRIORITY_MANUAL = "chat.model-priority";
// HERDR 한국어 판: 사용량을 아낄 회사들입니다(["antigravity"], 설정 › 모델의 "아껴 쓰기"). 안 넣으면 아끼는 회사가 없습니다.
// 그 회사 모델은 다음 모델 · 탐색 · 짝 비교 후보에서 빠지고, 사용자가 시켰거나 그 회사 모델만 할 수 있는 일에만 쓰라고 안내합니다.
export const SAVING = "chat.model-saving";
export const savingKinds = () => (Array.isArray(shared(SAVING)) ? shared(SAVING) : []).filter(k => NAMES[k]);
// 아끼는 회사의 모델을 뺍니다. 같은 등급에 다른 회사 모델이 없으면 그 등급에서는 그대로 둡니다.
export const withoutSaving = (cands, saving) => cands.filter(c => !saving.includes(c.kind) || !cands.some(o => o.tier === c.tier && !saving.includes(o.kind)));
// HERDR 한국어 판: 하나씩 뺀 모델입니다(["codex:astra"], "회사:계열", 설정 › 모델의 "빼기"). 안 넣으면 뺀 모델이 없습니다.
// 계열로 적어, 그 모델의 옛 판 · 새 판도 같이 빠집니다. 후보에서 빠지고, 사용자가 그 모델을 시켰을 때만 쓰라고 안내합니다.
export const MODELS_OFF = "chat.models-off";
export const modelsOff = () => (Array.isArray(shared(MODELS_OFF)) ? shared(MODELS_OFF) : []).filter(k => typeof k === "string");
const isOff = (c, off) => off.includes(`${c.kind}:${familyOf(c.id).family}`);
// 뺀 모델을 뺍니다. 한 등급을 모두 뺄 수도 있고, 그러면 그 등급의 일은 맡기지 않습니다(emptied, emptyLine).
export const withoutOff = (cands, off) => cands.filter(c => !isOff(c, off));
// 후보를 모두 빼서 맡길 모델이 없는 등급들입니다. left 는 withoutOff 를 거친 후보입니다.
const emptied = (all, left) => TIERS.map(t => t.id).filter(id => all.some(c => c.tier === id) && !left.some(c => c.tier === id));
// HERDR 한국어 판: Antigravity 대화 탭이 세션을 열 때 받은 모델 목록입니다(antigravity.js). 받은 적이 있어야 구글 모델을 후보로 둡니다.
export const ANTIGRAVITY_MODELS = "chat.antigravity-models";
// HERDR 한국어 판: 턴 기록을 끄는 설정(설정 › 모델)과 마지막 저장 실패입니다.
export const TURNLOG_OFF = "chat.turnlog-off";
export const TURNLOG_ERROR = "chat.turnlog-error";
// HERDR 한국어 판: 다시 쌓기를 누른 모델입니다({ "kind:id": { at(누른 시각 ms), line(그때 맡긴 결과 기록의 줄 수, 순위를 매길 때 채움) } }).
// 모델 탭 · 설정 › 모델의 ↻ 가 씁니다. 그 모델은 그 뒤의 턴 · 맡긴 결과만으로 다시 탐색합니다(지난 기록은 지우지 않음).
export const MODEL_RESET = "chat.model-reset";
// HERDR 한국어 판: 결과가 안 적힌 맡김을 넘긴 때입니다({ at(누른 시각 ms), line(그때 맡긴 결과 기록의 줄 수, 순위를 매길 때 채움) }).
// 모델 탭의 "결과가 안 적힌 맡김" 줄을 누르면 씁니다. 덜 적힌 수는 그 뒤의 턴 · 결과 줄만 견줍니다.
export const UNLOGGED_ACK = "chat.unlogged-ack";
// 덜 적힌 맡김을 세는 방식의 판입니다. 올리면 그 판을 처음 켠 때부터 다시 셉니다.
export const UNLOGGED_COUNTING = 2;
// HERDR 한국어 판: 모델 단가(100만 토큰당 달러, strengths.js 의 PRICES)입니다. 브라우저로 보기(src/phone.rs)가 턴 금액을 PC 처럼 셀 때 읽습니다.
export const PRICES_KEY = "chat.prices";
// HERDR 한국어 판: 후보의 계열마다 지난번에 본 정확한 id 입니다({ "claude:opus": "claude-opus-5-5" }). 에이전트 목록을 모을 때 견줍니다(versionChanges).
export const MODEL_VERSIONS = "chat.model-versions";
// HERDR 한국어 판: 같은 계열이 새 판으로 바뀐 기록입니다([{ kind, from, to, at(ms) }], 최근 CHANGE_DAYS 일 · 최대 CHANGE_MAX 개).
// 모델 탭 · 설정 › 모델 · 순위 파일이 순위 값의 changes(recentChanges)로 보입니다.
export const MODEL_CHANGES = "chat.model-changes";
// HERDR 한국어 판: 모델 탭에서 새 판 알림을 확인한 때입니다({ at(ms) }). 그 뒤에 바뀐 것만 모델 탭에 보입니다(설정 › 모델 · 순위 파일은 모두 보임).
export const MODEL_CHANGES_ACK = "chat.model-changes-ack";
export const CHANGE_DAYS = 14;
export const CHANGE_MAX = 10;
// HERDR 한국어 판: 에이전트가 맡기기 직전에 읽는 순위 파일입니다. 턴이 끝날 때마다 다시 씁니다.
export const RANKING_FILE = "~/.config/herdr-core/model-ranking.md";
// HERDR 한국어 판: 등급별 다음 모델을 담은 파일입니다. 대화 탭 claude 의 Agent 훅(src/chat_host.rs 의 agent_model_refusal)이 읽습니다.
export const NEXT_FILE = "~/.config/herdr-core/model-next.json";
// 다시 모으는 간격(밀리초)입니다.
const FRESH = 10 * 60 * 1000;
// HERDR 한국어 판: limits.js 가 자주 읽어 두는 계정별 사용량입니다({ at, usage: { claude: […], … } }).
// 안내 · 한도에 닿은 회사 가리기는 목록을 모은 때의 값 대신 이 값을 씁니다. 목록이 더 새것이면 목록의 값입니다.
const LIVE = "chat.accounts";
// 다른 에이전트가 맡기는 agy 는 늘 기본 계정으로 돕니다. 대화 탭이 추가한 계정을 쓰는 동안 그 값(LIVE)은 다른 계정의 것이라 쓰지 않습니다.
const liveIsOurs = kind => kind !== "antigravity" || !activeAccount(kind);
const withLiveUsage = roster => {
  const now = shared(LIVE);
  return (roster?.agents ?? []).map(a => (liveIsOurs(a.kind) && now?.usage?.[a.kind]?.length && (now.at ?? 0) >= (roster.at ?? 0) ? { ...a, usage: now.usage[a.kind] } : a));
};
const full = a => (a.usage ?? []).some(u => !u.extra && (u.percent ?? 0) >= 100);
const NAMES = { claude: "Claude", codex: "Codex", antigravity: "Antigravity" };
// HERDR 한국어 판: 에이전트 안내의 글은 영어 원문이고, 화면 언어가 한국어면 사전(defaults/i18n/ko.json)의 번역으로 바뀝니다.
// 첫 인자는 큰따옴표 글자 하나(점검 스크립트가 뽑아 사전과 맞춰 봄), 값이 들어갈 자리는 "{}" 입니다. 값은 한 번에 앞에서부터 채웁니다.
const L = (s, ...a) => { let i = 0; return translate(s).replace(/\{\}/g, () => String(a[i++])); };

// 역할 템플릿의 명령입니다: 프로그램 · 모델 옵션 · 추론 수준 옵션 · 검토(읽기 전용) 옵션 · 작업 옵션.
// Codex 는 --no-daemon 이 있어야 명령이 hc 안에서 돕니다(hc --skill). ask 는 할 일 바로 앞에 두는 옵션입니다(agy 는 -p 뒤가 할 일).
// first 는 hc 로 바로 띄우면서 할 일을 붙일 때 그 앞에 두는 옵션입니다. agy 1.6.1 은 -i 없이 붙인 할 일을 거부하고 끝납니다. 역할 템플릿은 hc 가 뜬 뒤에 글을 넣어 쓰지 않습니다.
const COMMANDS = {
  // HERDR 한국어 판: once 는 한 번 돌고 답을 내고 끝나는 읽기 전용 실행입니다(터미널을 띄우지 않음, 찾기 · 요약 · 짧은 검토).
  claude: { bin: "claude", model: "--model", effort: "--effort <level>", review: "--permission-mode plan", work: "--permission-mode acceptEdits", once: "claude -p --permission-mode plan --model" },
  codex: { bin: "codex --no-daemon", model: "-m", effort: "-c model_reasoning_effort=<level>", review: "-s read-only -a never", work: "-s workspace-write -a never", once: "codex exec -c approval_policy=never -s read-only -o <answer file> -m" },
  antigravity: { bin: "agy", model: "--model", effort: "--effort <level>", review: "--mode plan", work: "--mode accept-edits", once: "agy --mode plan --model", ask: "-p", first: "-i" },
};
const REVIEW = [
  "You are a reviewer started by another agent.",
  "Read only the scope you were given, and do not edit files or start other agents.",
  "List the problems you find, most serious first, as file:line · what is wrong · why. List what you could not check separately.",
  "If there are no problems, say so.",
  "Put all results in your final answer. The agent that started you reads it with hc read.",
];
// 새 worktree 작업자의 지시입니다. 끝나면 브랜치와 바꾼 것을 알려, 띄운 쪽이 확인하고 합치게 합니다.
const WORK_WT = [
  "You are a worker started by another agent, working in a new git worktree (branch herdr/<your address>).",
  "Edit only the files and goal you were given, and do not start other agents. Do not touch the original working folder.",
  "When done, commit your changes to this branch and give the branch name · changed files · how you checked in your final answer. The agent that started you reads it with hc read and merges it.",
];
const WORK = [
  "You are a worker started by another agent.",
  "Edit only the files and goal you were given, and do not start other agents.",
  "If the scope is unclear, ask in your final answer before editing.",
  "When done, give the changed files · what you changed and why · how you checked in your final answer. The agent that started you reads it with hc read.",
];

let busy = false;

// 이 컴퓨터의 코어가 준비됐는지 봅니다(코어에서 스페이스 문서를 받음). 그 전에는 계정 · 사용량을 읽지 않습니다.
// 코어 없이 뜨는 창(앱 시험)에서 claude · codex 를 띄우지 않으려는 것입니다.
export function coreReady() {
  return (machines() ?? []).some(m => m.name == null && m.layout === "ready");
}

// 모은 지 10분이 지났으면 다시 모읍니다. 대화 탭 · 대화 목록이 열릴 때 부르고, 기다리지 않아도 됩니다.
// HERDR 한국어 판: 이 컴퓨터에서 직접 잰 실측(~/.config/herdr-core/measured.json)입니다. 레포에는 두지 않고 에이전트 안내에만 붙입니다.
const MEASURED_FILE = "~/.config/herdr-core/measured.json";
let localMeasured = [];
let measuredAt = 0;

// 실측 파일은 목록 모으기(10분)와 따로 1분마다 다시 읽습니다. 앱을 다시 켠 뒤 목록이 아직 새것이어도 실측이 빠지지 않게 합니다.
async function loadMeasured() {
  if (Date.now() - measuredAt < 60000) return;
  measuredAt = Date.now();
  localMeasured = await readTextFile(homePath(MEASURED_FILE))
    .then(text => JSON.parse(text))
    .then(v => (Array.isArray(v) ? v.filter(x => ["kind", "model", "text"].every(k => typeof x?.[k] === "string")).map(x => ({ ...x, kind: companyKind(x.kind) })) : []))
    .catch(() => []);
}

// HERDR 한국어 판: 강점 · 공개 수치 · 단가 표를 앱 밖에서 덮는 파일(strengths.js 의 STRENGTHS_FILE)도 실측 파일처럼 1분마다 다시 읽습니다.
// 글이 바뀌었을 때만 표와 계열별 등급을 다시 만들고 tablesSeq 를 올려, 순위를 30초 안에 다시 매기게 합니다(signature).
// 파일이 없거나 · 못 읽거나 · JSON 이 깨졌으면 내장 표로 돌아갑니다.
let strengthsText;
let strengthsAt = 0;
let tablesSeq = 0;
export async function loadStrengths() {
  if (Date.now() - strengthsAt < 60000) return;
  strengthsAt = Date.now();
  const text = await readTextFile(homePath(STRENGTHS_FILE)).catch(() => null);
  if (text === strengthsText) return;
  strengthsText = text;
  let value = null;
  try { value = text ? JSON.parse(text) : null; } catch { value = null; }
  overrideTables(value);
  rebuildTiers();
  tablesSeq++;
}

export async function refreshRoster(force = false) {
  await loadMeasured();
  await loadStrengths();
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
    // 사용량은 limits.js 가 자주 읽어 두므로, 그 값이 새것이면 다시 묻지 않습니다(Claude 의 사용량 주소는 자주 물으면 막힘).
    const kept = shared(LIVE);
    const live = kind => (liveIsOurs(kind) && kept?.at && Date.now() - kept.at < FRESH && kept.usage?.[kind]?.length ? kept.usage[kind] : null);
    const [cAccount, cFacts, xAccount, gAccount, gUsage] = await Promise.all([
      has("claude") ? claudeAccount().catch(() => null) : null,
      has("claude") ? claudeFacts(undefined, { limits: !live("claude") }).catch(() => null) : null,
      has("codex") ? codexAccount().catch(() => null) : null,
      has("antigravity") ? antigravityAccount(null).catch(() => null) : null,
      has("antigravity") ? live("antigravity") ?? antigravityUsage(null).catch(() => null) : null,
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
      ? keep("claude", cAccount && cFacts?.models?.length ? { kind: "claude", plan: cAccount.plan ?? null, usage: cFacts.usage ?? live("claude") ?? before.get("claude")?.usage ?? [], models: cFacts.models } : null) : null;
    const codex = has("codex") && !xAccount?.none
      ? keep("codex", xAccount && xAccount.models?.length ? { kind: "codex", plan: xAccount.plan ?? null, usage: xAccount.usage ?? [], models: xAccount.models } : null) : null;
    if (claude) agents.push(claude);
    if (codex) agents.push(codex);
    // Antigravity 는 설치돼 있으면 넣고, 로그인했으면 요금제 · 사용량을 붙입니다. 모델 목록은 대화 탭이 세션을 열 때 받습니다(ANTIGRAVITY_MODELS).
    // 계정을 확인하지 못했으면(null) 요금제도 직전 값을 두고 1분 뒤 다시 봅니다.
    if (has("antigravity") && !gAccount) failed = true;
    if (has("antigravity")) agents.push({ kind: "antigravity", plan: (gAccount ?? before.get("antigravity"))?.plan ?? null, usage: gUsage ?? (gAccount?.none ? [] : before.get("antigravity")?.usage ?? []), models: [] });
    // 실패가 있었으면 모은 시각을 9분 앞당겨 1분 뒤 다시 모읍니다.
    setShared(KEY, { at: Date.now() - (failed ? FRESH - 60000 : 0), agents });
    // HERDR 한국어 판: 같은 계열이 새 판으로 바뀌었는지 봅니다. 아래 순위 매기기가 그 기록을 모델 탭 · 설정 › 모델 · 순위 파일에 넣습니다.
    const noted = versionChanges(candidatesOf(agents, shared(ANTIGRAVITY_MODELS)?.models), shared(MODEL_VERSIONS), shared(MODEL_CHANGES), Date.now());
    setShared(MODEL_VERSIONS, noted.versions);
    setShared(MODEL_CHANGES, noted.changes.length ? noted.changes : null);
    await syncTemplates(agents, true);
  } finally {
    busy = false;
  }
  await refreshRanking();
}

let ranking = false, rerank = false, rankedSign = null, rankedAt = 0, rankedChoices = null;

// HERDR 한국어 판: 설정 › 모델 · 모델 탭에서 사람이 눌러 바꾸는 값들입니다(먼저 쓸 회사 · 아껴 쓰기 · 빼기 · 다시 쌓기).
// 마지막으로 순위를 매긴 뒤 바뀌었는지를 대화 탭이 1초마다 보고, 바뀌었으면 30초를 기다리지 않고 다시 매깁니다(main.js).
const choices = () => JSON.stringify([shared(PRIORITY_MANUAL) ?? {}, savingKinds(), modelsOff(), Object.entries(shared(MODEL_RESET) ?? {}).map(([k, r]) => [k, r?.at])]);
export const choicesChanged = () => rankedChoices !== null && rankedChoices !== choices();

// HERDR 한국어 판: 턴 기록 · 맡긴 결과를 다시 읽어 축 · 등급마다 다음 모델을 고르고, 공유 값과 순위 파일에 씁니다.
// 턴이 끝날 때 · 설정에서 회사를 고를 때 · 에이전트 목록을 다시 모을 때 부릅니다. 도는 중에 또 부르면 끝난 뒤 한 번 더 돕니다.
export async function refreshRanking() {
  if (ranking) { rerank = true; return; }
  ranking = true;
  if (JSON.stringify(shared(PRICES_KEY) ?? null) !== JSON.stringify(PRICES)) setShared(PRICES_KEY, PRICES);
  try {
    do {
      rerank = false;
      rankedChoices = choices();
      const agents = withLiveUsage(shared(KEY));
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
      // 지금 세는 방식(모델을 정한 맡김만, 턴 끝 훅이 결과 적기를 챙김)은 이 판을 처음 켠 때부터 셉니다.
      // 그 전 맡김은 지금 와서 결과를 적을 수 없어, 처음 한 번 기준점을 저절로 잡습니다(넘기기와 같음).
      if ((ack?.counting ?? 0) < UNLOGGED_COUNTING) {
        ack = { at: Date.now(), counting: UNLOGGED_COUNTING };
        setShared(UNLOGGED_ACK, ack);
      }
      if (ack?.at && typeof ack.line !== "number" && typeof delegations.total === "number") {
        ack = { ...ack, line: delegations.total };
        setShared(UNLOGGED_ACK, ack);
      }
      const manual = shared(PRIORITY_MANUAL) ?? {};
      // Antigravity 는 대화 탭에서 세션을 열었거나(받은 모델 목록) 받아들이거나 고쳐 쓴 맡긴 결과가 있으면 로그인 · 실행을 확인한 것으로 봅니다.
      const googleRan = delegations.some(d => d.kind === "antigravity" && d.outcome > 0);
      const saving = savingKinds();
      const all = candidatesOf(agents, shared(ANTIGRAVITY_MODELS)?.models, googleRan);
      const off = modelsOff(), left = withoutOff(all, off);
      const cands = withoutSaving(left, saving);
      const dropped = all.filter(c => !left.includes(c));
      await syncTemplates(agents).catch(() => {});
      // HERDR 한국어 판: 맡겨서 돈 일의 걸린 시간 · 금액을 세션 기록에서 잽니다(measure.js, 10분에 한 번 훑음).
      const measured = await measureDelegations(records).catch(() => []);
      const auto = {
        ...rank(cands, summarize(records, delegations, Date.now(), resets, ack, measured), manual, Date.now(), resets, all.filter(c => !cands.includes(c)).map(c => ({ ...c, off: dropped.includes(c) }))),
        unknown: unknownModels(agents, shared(ANTIGRAVITY_MODELS)?.models, googleRan).filter(m => !saving.includes(m.kind)),
        saving,
        off: dropped.map(({ kind, launch, id, name }) => ({ kind, launch, id, name })),
        changes: recentChanges(shared(MODEL_CHANGES), cands, Date.now()),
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
// 설정에서 고른 회사 · 아끼는 회사 · 뺀 모델 · Antigravity 모델 목록 · 에이전트 목록 · 맡긴 결과 파일의 크기 · 고친 시각(에이전트가 덧붙임) · 표를 덮는 파일을 다시 읽은 횟수 · 한도에 닿은 회사입니다.
async function signature() {
  const path = homePath(DELEGATION_LOG), parent = path.replace(/\/[^/]*$/, "");
  const log = (await listDir(parent).catch(() => null))?.find(e => e.name === path.slice(parent.length + 1));
  return JSON.stringify([shared(PRIORITY_MANUAL) ?? {}, savingKinds(), modelsOff(), shared(ANTIGRAVITY_MODELS)?.at ?? null, shared(KEY)?.at ?? null, log ? [log.size, log.modified] : null, shared(MODEL_RESET) ?? {}, shared(UNLOGGED_ACK) ?? null, tablesSeq, withLiveUsage(shared(KEY)).filter(full).map(a => a.kind)]);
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
// Claude · Codex 는 그 CLI 가 알려 준 모델 목록, Antigravity 는 대화 탭에서 세션을 열 때 받은 목록(googleModels)을 씁니다(로그인 · 권한을 확인한 것).
// 그 목록이 없어도 받아들이거나 고쳐 쓴 맡긴 결과가 있으면(googleRan) 실행을 확인한 것으로 보고 표의 Gemini 모델을 넣습니다.
// 표에 없는 판은 같은 계열의 가장 새 판 수치를 쓰고 benchOther 로 표시합니다. 계열을 몰라 등급을 정할 수 없는 모델은 넣지 않습니다.
// default · auto 처럼 고정된 모델이 아닌 값은 넣지 않습니다.
export function candidatesOf(agents, googleModels, googleRan = false) {
  const out = [];
  for (const x of listedModels(agents, googleModels, googleRan)) {
    if (!x.tier) continue;
    const exact = BENCH.find(b => b.kind === x.kind && b.id === x.id);
    const same = exact ?? BENCH.filter(b => b.kind === x.kind && familyOf(b.id).family === familyOf(x.id).family)
      .sort((p, q) => (newer(familyOf(p.id).version, familyOf(q.id).version) ? -1 : 1))[0];
    out.push({ ...x, bench: same ?? null, benchOther: same && !exact ? displayName(same.id) : null });
  }
  return out;
}

// HERDR 한국어 판: CLI 목록에 있지만 계열을 strengths.js 표(덮는 파일 포함)에서 찾지 못해 등급을 정할 수 없는 모델입니다({ kind, launch, id, name }).
// 순위에서는 빠지고, 모델 탭 · 설정 › 모델 · 순위 파일에 "등급 모름" 으로 알려 ~/.config/herdr-core/strengths.json 에 적게 합니다(적으면 loadStrengths 가 다시 읽은 뒤 후보).
// 일부러 순위에 넣지 않는 모델(strengths.js 의 UNRANKED)은 알리지 않습니다.
export function unknownModels(agents, googleModels, googleRan = false) {
  return listedModels(agents, googleModels, googleRan).filter(x => !x.tier && !isUnranked(x.kind, x.id)).map(({ kind, launch, id, name }) => ({ kind, launch, id, name }));
}

// 이 컴퓨터에서 쓸 수 있는 고정 모델(판이 있는 id)입니다. 같은 회사 · 같은 계열은 가장 새 판 하나만 남기고, 다른 이름의 새 모델이 대신한 것(Hydrogen → Helium)도 뺍니다.
function listedModels(agents, googleModels, googleRan) {
  const out = [];
  for (const a of agents ?? []) {
    const ranList = googleRan ? STRENGTHS.filter(b => b.kind === "antigravity").map(b => ({ value: b.model })) : [];
    const list = a.kind === "antigravity" ? (googleModels?.length ? googleModels : ranList) : a.models ?? [];
    for (const m of list) {
      if (!m?.value || m.value === "default" || /^auto/.test(m.value)) continue;
      const id = cleanModel(m.resolved) ?? resolveModel(a.kind, m.value) ?? m.value;
      if (!familyOf(id).version || out.some(c => c.kind === a.kind && c.id === id)) continue;
      out.push({ kind: a.kind, launch: m.value, id, name: displayName(id), tier: tierOf(a.kind, id) });
    }
  }
  const newest = out.filter(c => !out.some(o => o !== c && o.kind === c.kind && familyOf(o.id).family === familyOf(c.id).family && newer(familyOf(o.id).version, familyOf(c.id).version)));
  return dropReplaced(newest, c => c.id);
}

const CHANGE_MS = CHANGE_DAYS * 86400000;
const recent = (changes, now) => (Array.isArray(changes) ? changes : [])
  .filter(c => c && typeof c.kind === "string" && typeof c.from === "string" && typeof c.to === "string" && typeof c.at === "number" && now - c.at < CHANGE_MS);

// HERDR 한국어 판: 후보(candidatesOf)의 계열마다 정확한 id 를 지난번 값(versions, MODEL_VERSIONS)과 견줍니다.
// 같은 계열이 더 새 판이 됐으면 changes 끝에 { kind, from, to, at } 을 추가하고, 최근 CHANGE_DAYS 일 · 최대 CHANGE_MAX 개만 남깁니다.
// 지난 값이 없으면(처음 켤 때) · 처음 보는 계열이면 알리지 않고 적어만 둡니다. 목록에서 잠깐 빠진 계열(로그아웃 등)은 지난 값을 그대로 둡니다.
// 옛 판으로 돌아간 것(계정을 바꿔 옛 판만 보임)은 알리지 않고 지난 값도 두어, 계정을 오갈 때마다 다시 알리지 않습니다.
export function versionChanges(cands, versions, changes, now) {
  const first = !versions || typeof versions !== "object" || Array.isArray(versions);
  const next = first ? {} : { ...versions };
  const out = recent(changes, now);
  for (const c of cands ?? []) {
    const key = `${c.kind}:${familyOf(c.id).family}`;
    const was = typeof next[key] === "string" ? next[key] : null;
    if (was === c.id || (was && !newer(familyOf(c.id).version, familyOf(was).version))) continue;
    next[key] = c.id;
    if (!first && was) out.push({ kind: c.kind, from: was, to: c.id, at: now });
  }
  return { versions: next, changes: out.slice(-CHANGE_MAX) };
}

// 보이는 짧은 이름입니다(claude-opus-5-6 → Opus 5.6, gpt-6.4-astra → GPT-6.4 Astra). 공개 수치 요약(FINDINGS)과 같은 표기입니다.
const brief = id => displayName(id).replace(/^Claude /, "");

// HERDR 한국어 판: 모델 탭 · 설정 › 모델 · 순위 파일에 보일 최근 새 판입니다. 이름과, 새 판의 공개 수치가 다른 판 것이면 그 판(numbersFrom)을 붙입니다.
// numbersFrom 은 지금 표로 셉니다(표를 덮는 파일에 새 판 수치를 넣으면 그때부터 빠짐).
export function recentChanges(changes, cands, now) {
  return recent(changes, now).map(c => {
    const row = (cands ?? []).find(x => x.kind === c.kind && x.id === c.to);
    return { ...c, fromName: brief(c.from), toName: brief(c.to), numbersFrom: row?.benchOther && row.bench?.id ? brief(row.bench.id) : null };
  });
}

// HERDR 한국어 판: 아끼는 회사를 어떻게 다룰지 알리는 줄입니다(순위 파일 · 에이전트 안내가 같이 씀).
const savingLine = saving => L("- The user is saving {}'s usage. Do not delegate to it, even to explore or compare. Use it only when the user asks for it, or for a job only its models can do (such as listening to audio).", saving.map(k => NAMES[k]).join(" · "));

// HERDR 한국어 판: 하나씩 뺀 모델을 어떻게 다룰지 알리는 줄입니다(순위 파일 · 에이전트 안내가 같이 씀).
const offLine = models => L("- The user left out these models: {}. Do not delegate to them, even to explore or compare. Use one only when the user asks for it by name.", models.map(m => `${NAMES[m.kind]} ${m.launch}`).join(" · "));
// HERDR 한국어 판: 모델을 모두 뺀 등급을 어떻게 다룰지 알리는 줄입니다(순위 파일 · 에이전트 안내가 같이 씀).
const emptyLine = tiers => L("- The user left out every model of this tier: {}. Do not delegate jobs that fit it, not to another tier's model either; this chat does them itself.", tiers.map(tierName).join(" · "));

const AXIS_KO = Object.fromEntries(AXES.map(a => [a.id, a.ko]));
const TIER_KO = Object.fromEntries(TIERS.map(t => [t.id, t.ko]));
// 안내 · 순위 파일에 쓰는 축 · 등급 이름입니다(영어 원문을 사전으로 옮김).
const AXIS_NAME = Object.fromEntries(AXES.map(a => [a.id, a.name]));
const TIER_NAME = Object.fromEntries(TIERS.map(t => [t.id, t.name]));
const axisName = id => L(AXIS_NAME[id]);
const tierName = id => L(TIER_NAME[id]);
const lead = t => { const m = t.order.find(x => x.rank === 1) ?? t.order[0]; return `${NAMES[m.kind]} ${m.launch}`; };
const stateText = t => {
  if (t.state === "mine") return t.basis === "axis" ? L("Chosen by this axis's records") : L("Chosen by this axis's records and public figures");
  return { pinned: () => L("Set by user"), only: () => L("Only candidate"), explore: () => L("Exploring"), refill: () => L("Filling records (candidates with under 5 results in the last 90 days first)"), check: () => L("Rechecking a lower rank; 1st is {}", lead(t)) }[t.state]?.();
};

// 걸린 시간을 짧게 씁니다(45초 · 3분 · 1시간 5분).
const duration = ms => {
  if (typeof ms !== "number") return "?";
  const s = Math.round(ms / 1000);
  if (s < 60) return L("{}s", s);
  const m = Math.round(s / 60);
  return m < 60 ? L("{}m", m) : L("{}h {}m", Math.floor(m / 60), m % 60);
};

// 순위 한 모델의 근거입니다(맡긴 결과 · 턴 · 환산 금액 · 공개 수치).
function basis(m) {
  const pc = x => `${Math.round((x ?? 0) * 100)}%`;
  const parts = [];
  parts.push(m.delegations ? L("{} delegated results · {} accepted", m.delegations, pc(m.accepted)) : m.short ? L("no delegated results on this axis") : L("no delegated results"));
  if (m.short) parts.push(L("public figures count as {} of {} results", m.short, PUBLIC_UNTIL));
  if (m.judged) parts.push(L("{} turns · {} normal", m.judged, pc(m.reliable)));
  if (m.cost != null) parts.push(L("${} per turn", m.cost.toFixed(3)));
  // HERDR 한국어 판: 맡긴 일 한 건의 걸린 시간 · 환산 금액(세션 기록에서 잰 중앙값)과 짝 비교 승패(이 축 · 등급 전체)입니다.
  if (m.measured) parts.push(L("{} delegations measured · median {} · ${} each", m.measured, duration(m.dms), m.dcost == null ? "?" : m.dcost.toFixed(3)));
  const won = w => (Number.isInteger(w) ? w : w.toFixed(1));
  if (m.duelN) parts.push(L("pair comparisons on this axis {} · won {}", m.duelN, won(m.duelWins)));
  if (m.pairN > (m.duelN ?? 0)) parts.push(L("pair comparisons across the tier {} · won {}", m.pairN, won(m.pairWins)));
  if (m.values?.length) {
    const shown = [...new Set(m.values.map(([, , by]) => by))].map(by => `${by}: ${m.values.filter(x => x[2] === by).map(([k, v]) => `${k} ${v}`).join(" · ")}`).join(" / ");
    parts.push(m.benchOther ? L("public {} ({} figures)", shown, m.benchOther) : L("public {}", shown));
  } else parts.push(L("no public figures"));
  if (m.shifted) parts.push(L("changed lately"));
  if (m.older) parts.push(L("accepted rate includes records of an earlier version (not used for the order)"));
  if (m.reset) parts.push(L("rebuilding since {}", when(m.reset).slice(0, 5)));
  return parts.join(", ");
}

// HERDR 한국어 판: 순위 파일의 글입니다. 에이전트가 맡기기 직전에 읽습니다.
export function rankingText(auto) {
  const pc = x => `${Math.round((x ?? 0) * 100)}%`;
  const who = m => `${NAMES[m.kind]} ${m.launch}`;
  const lines = [
    L("# Next model by axis and tier (as of {})", when(auto.at)),
    L("Herdr rewrites this every time a turn ends. Pick the axis and tier of the piece you delegate, and give it to the \"next\" model in that cell."),
    L("If that company is at its limit or unavailable, go to the next model in the same cell. If the user picked a model, follow that."),
    L("- Exploring: a cell is one axis in one tier. Until every model in a cell has {} delegated results on that axis, the model with the fewest there is next. The order so far is shown too.", MIN_DELEGATIONS),
    L("- Chosen by records: the model with the higher accepted rate on that axis (lowered when samples are few) is next. Until a model has {} results on that axis, the missing ones are filled in from the public figures for that axis, so the records count for more as they grow.", PUBLIC_UNTIL),
    L("- Public figures: three independent organisations (Artificial Analysis, Vals AI, Zapier) with one vote each, compared only on tests both models took. Company comparison tables are used only for tests none of them has run; they count half as much, half again when the announcer's own model wins and half again when only one company made the comparison. Only the latest version of each model is compared."),
    L("- One in every {} goes to a model below 1st place, to see whether the order still holds (rechecking a lower rank; in turn when there are three or more candidates).", EXPLORE_EVERY),
    L("- Pair comparisons on that axis move the accepted rate up or down by how far a model leads the others (a few comparisons count less). When that is close, wins across the tier's pair comparisons (every axis) come next, then how often turns end normally, the public figures, the measured cost of a delegation (differences within 25% count as equal) and the measured time. Cost decides only between models of similar quality."),
    L("- Pair comparison: once in every {} delegated results in a tier, give the same review or diagnosis job to two of its models and compare.", PAIR_EVERY),
    L("- Axis: Coding if it edits files, Image understanding if it handles pictures without editing, Reasoning otherwise."),
    L("- Jobs not every company can do are not ranked. Send them to a company that can: {}", ABILITIES.map(x => L(x)).join(" ")),
    L("- Tier: Top tier (diagnosing a stuck cause · hard design calls), Standard tier (non-overlapping edits · diff review of risky changes), Light tier (fixed repetitive edits · tidying many files · reading screenshots), Mini tier (searching · short summaries · listing)."),
  ];
  if (auto.saving?.length) lines.push(savingLine(auto.saving));
  if (auto.off?.length) lines.push(offLine(auto.off));
  const none = (auto.tiers ?? []).filter(t => !t.order?.length).map(t => t.id);
  if (none.length) lines.push(emptyLine(none));
  if (auto.turns || auto.delegations) lines.push(L("My records since {}: {} turns · {} delegated results (last 90 days).", auto.since ?? "", auto.turns, auto.delegations));
  if (auto.explore?.total) lines.push(L("Exploration: {}% ({}/{} delegated results), cells filled {}/{}.", Math.round(auto.explore.got / auto.explore.need * 100), auto.explore.got, auto.explore.need, auto.explore.settled, auto.explore.total));
  if ((auto.tiers ?? []).some(t => t.exploring)) lines.push(L("When a piece fits a cell that is still exploring, give it to that cell's \"next\" model even if it is small, to build records. If the user is in a hurry or says not to delegate, follow that."));
  for (const t of (auto.tiers ?? []).filter(x => x.pair)) {
    const names = (t.pairWith?.length ? t.pairWith : t.order ?? []).map(r => who(r)).join(" · ");
    lines.push(L("{} is due for a pair comparison: give its next review or diagnosis job to both {} with the same task, start the Agent description with [pair], and log both lines with the same `pair <name>` cell.", tierName(t.id), names));
  }
  if (auto.axisBad?.length) lines.push(L("Delegation log lines {} have an axis that is not one of the three. Fix the axis to Coding · Image understanding · Reasoning.", auto.axisBad.slice(-10).join(", ")));
  if (auto.unparsed) lines.push(L("The delegation log has {} lines that could not be read. Write them in the format ({}).", auto.unparsed, L("date | company/model/effort | axis | task | result | reason")));
  if (auto.inherited) lines.push(L("{} sub-agents were started without a model and inherited the chat's model (last 90 days). Always give a sub-agent a model that fits its tier.", auto.inherited));
  if (auto.unlogged) lines.push(L("The turn records show {} delegations (hc run · Agent tool), but {} delegated results are not logged. Always log one line when you receive a result, and log delegations that ended unused as unused.", auto.delegatedTurns, auto.unlogged));
  if (auto.stale) lines.push(L("The public figures were last checked over 60 days ago ({}). Tell the user to check them again.", auto.checked));
  if (auto.changes?.length) {
    const change = c => (c.numbersFrom ? L("{} → {} (public numbers from {})", c.fromName, c.toName, c.numbersFrom) : `${c.fromName} → ${c.toName}`);
    lines.push(L("New versions in the last {} days: {}. A new version keeps its family's tier and builds its own records again.", CHANGE_DAYS, auto.changes.map(change).join(", ")));
  }
  if (auto.unknown?.length) {
    const sample = { strengths: [{ kind: auto.unknown[0].kind, model: auto.unknown[0].launch, tier: TIERS.map(t => t.name).join(" | ") }] };
    lines.push(L("Models left out of the ranking because their tier is unknown: {}. Writing their family and tier in `{}` (for example `{}`) makes them candidates. Tell the user.", auto.unknown.map(who).join(", "), STRENGTHS_FILE, JSON.stringify(sample)));
  }
  for (const a of auto.axes) {
    lines.push("", L("## {} ({} of my turns)", axisName(a.id), pc(a.share)));
    if (a.pinned) lines.push(L("The user chose {} to use first.", NAMES[a.pinned] ?? a.pinned));
    for (const t of a.tiers) {
      if (!t.order.length) continue;
      const [next, ...rest] = t.order;
      const state = t.state === "explore" ? L("Exploring {}/{}; 1st so far is {}", Math.min(next.explored ?? 0, MIN_DELEGATIONS), MIN_DELEGATIONS, lead(t)) : stateText(t);
      lines.push("- " + L("{}: next {} [{}] ({})", tierName(t.id), who(next), state, basis(next)));
      for (const m of rest) lines.push("  - " + L("then {} ({})", who(m), basis(m)));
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
// tiers: 등급마다 { ko, exploring, pair, next, axes }. next 는 { kind, launch, name, review, work, exec }, review · work 는 그 모델을 hc 로 띄우는 명령이고,
// exec 는 한 번 돌고 끝나는 읽기 전용 실행 명령(뒤에 할 일을 붙임)입니다. pair 는 그 등급이 짝 비교 차례인지입니다.
// axes 는 축(일의 종류)마다 { name, filling(기록을 채우는 중인지), next } 입니다. 축마다 다음이 갈리면 등급의 next 는 null 입니다.
// limited: 사용량 한도(100%)에 닿은 회사, pinned: 사용자가 설정 › 모델에서 먼저 쓰게 한 회사입니다.
export function nextModels(auto, agents, manual, now) {
  const tiers = {};
  const start = row => {
    const c = row && COMMANDS[row.kind];
    const cmd = role => (c ? [c.bin, c.model, row.launch, c[role], c.first].filter(Boolean).join(" ") : null);
    return row ? { kind: row.kind, launch: row.launch, name: row.name, review: cmd("review"), work: cmd("work"), exec: c?.once ? [c.once, row.launch, c.ask].filter(Boolean).join(" ") : null } : null;
  };
  for (const t of auto.tiers ?? []) {
    const cells = (auto.axes ?? []).map(a => [a, a.tiers.find(x => x.id === t.id)]).filter(([, x]) => x?.order?.length);
    tiers[t.id] = { ko: TIER_KO[t.id], exploring: Boolean(t.exploring), pair: Boolean(t.pair),
      next: start((t.order ?? []).find(r => r.id === t.next) ?? null),
      axes: Object.fromEntries(cells.map(([a, x]) => [a.id, { name: AXIS_NAME[a.id], filling: x.state === "explore" || x.state === "refill", next: start(x.order[0]) }])) };
  }
  const limited = (agents ?? []).filter(full).map(a => a.kind);
  return { at: now, limited, pinned: [...new Set(Object.values(manual ?? {}).filter(Boolean))], tiers };
}

// HERDR 한국어 판: 훅이 없는 대화 탭(Codex · Antigravity)에서 하위 에이전트를 띄웠을 때 알릴 글입니다. Claude 는 PreToolUse 훅이 띄우기 전에 되돌립니다(chat_host.rs).
// 띄울 때 축(일의 종류)을 알 수 없으므로, 고른 모델의 등급에서 어느 축도 이 회사가 다음이 아닐 때만(기록을 채우는 축이 있고 짝 비교 차례 · 한도 · 사용자가 이 회사를 먼저 쓰게 함은 빼고)
// 채우는 중인 축마다 다음 모델을 알립니다.
export function redirectNote(kind, model) {
  const auto = shared(PRIORITY_AUTO), agents = withLiveUsage(shared(KEY));
  if (!auto || !model) return null;
  const next = nextModels(auto, agents, shared(PRIORITY_MANUAL) ?? {}, Date.now());
  const id = resolveModel(kind, model, aliasesOf(agents)) ?? cleanModel(model);
  const tier = tierOf(kind, id), t = tier && next.tiers[tier], cells = Object.values(t?.axes ?? {});
  if (!t || t.pair || next.pinned.includes(kind) || cells.some(c => c.next.kind === kind)) return null;
  const others = cells.filter(c => c.filling && !next.limited.includes(c.next.kind));
  if (!others.length) return null;
  return L("Herdr: The {} is still building records, and its next models are other companies' (model ranking file model-ranking.md). Give the next job of that kind to the model listed. {} Log the result you get in delegations.log as one line.",
    tierName(tier), others.map(c => L("{}: {} (read-only `{}`, to make changes `{}`, one-shot `{}`).", L(c.name), c.next.name, c.next.review ?? "-", c.next.work ?? "-", c.next.exec ?? "-")).join(" "));
}
export const inheritedNote = (tool, model) => L("Herdr: The sub-agent you just started has no model of its own, so it runs on this chat's model ({}). Let it finish, and write that id as the model when you log its result. From the next one on, give {} a model that fits the job's tier (next model per tier in model-ranking.md).", model || L("unknown"), tool);
export const unloggedNote = (received, logged) => L("Herdr: {} delegations in this chat returned results, but delegations.log has {} lines for them. Write one line per result you got (date | company/model/effort | axis | task | accepted · revised · rejected · unused | one-line reason). A delegation that ended without being used (stopped · restarted) gets the result unused. If you already wrote them, you can end as is.", received, logged);

// HERDR 한국어 판: 이 턴에 맡긴 결과 기록에 적은 줄 가운데 Herdr 가 못 읽는 줄(모델을 inherited 로 적음 등)을 바로 고치라고 알리는 글입니다. 없으면 null 입니다.
// 순위 파일의 알림은 다음에 맡길 때에야 읽히고, 그때는 어떤 모델이 돌았는지 모르는 일이 많습니다.
// items: 그 턴의 항목, model: 이 대화의 모델 id(모델 없이 띄운 하위 에이전트가 돈 모델), told: 이 대화에 이미 알린 줄(Set, 한 줄에 한 번만 알림).
export async function unreadableNote(items, model, told) {
  const wrote = loggedText(items);
  if (!wrote) return null;
  const { badLines } = await readDelegations(aliasesOf(withLiveUsage(shared(KEY))));
  const lines = badLines.filter(l => !told.has(l) && wroteLine(wrote, l));
  if (!lines.length) return null;
  for (const l of lines) told.add(l);
  return [
    L("Herdr: {} lines you just wrote to delegations.log cannot be read, so they are not counted. Fix those lines in place without adding new ones.", lines.length),
    ...lines.slice(0, 5).map(l => `- \`${l.length > 160 ? `${l.slice(0, 160)}…` : l}\``),
    L("- The second cell is company/model/effort with the actual model id. inherited and default are not model ids: a sub-agent started without a model ran on this chat's model, {}.", model || L("unknown")),
    L("- The result cell is exactly one of accepted · revised · rejected · unused. If you cannot tell which model ran, write unused."),
  ].join("\n");
}

async function writeNextFile(next) {
  const path = homePath(NEXT_FILE);
  const text = `${JSON.stringify(next, null, 2)}\n`;
  const old = await readTextFile(path);
  // 시각만 바뀐 것은 쓰지 않습니다(턴마다 파일을 바꾸지 않게). 하루가 지나면 시각을 새로 씁니다.
  const same = old && (() => { try { const o = JSON.parse(old); return JSON.stringify({ ...o, at: 0 }) === JSON.stringify({ ...next, at: 0 }) && next.at - o.at < 86400000; } catch { return false; } })();
  if (!same) await writeTextFile(path, text, old);
}

// HERDR 한국어 판: 그 CLI 의 기본 모델을 사용자가 뺐으면 역할 템플릿이 대신 띄울 모델입니다(표준 등급부터). 기본 모델을 빼지 않았거나 모르면, 또는 남은 모델이 없으면 null 입니다.
// left 는 뺀 모델을 거른 후보(withoutOff)입니다.
function startModel(agent, left, off) {
  const base = (agent.models ?? []).find(m => m.isDefault);
  const id = base && (cleanModel(base.resolved) ?? resolveModel(agent.kind, base.value) ?? base.value);
  if (!id || !isOff({ kind: agent.kind, id }, off)) return null;
  const mine = left.filter(c => c.kind === agent.kind && !isOff(c, off));
  return ["medium", "heavy", "light", "lightest"].map(tier => mine.find(c => c.tier === tier)).find(Boolean)?.launch ?? null;
}

// HERDR 한국어 판: 새 대화 탭이 기본 모델 대신 시작할 모델입니다(역할 템플릿과 같은 규칙). 기본 모델을 빼지 않았거나 대신할 모델이 없으면 null 입니다.
// models 는 어댑터가 받은 모델 목록이고, 안 넣으면 모아 둔 에이전트 목록(chat.roster)에서 봅니다(Claude 는 띄우기 전에 정해야 함). 사용자가 모델을 고른 대화에는 부르지 않습니다.
export function freshModel(kind, models = null) {
  const off = modelsOff();
  const agent = !off.length ? null : models ? { kind, models } : (shared(KEY)?.agents ?? []).find(a => a.kind === kind);
  if (!agent?.models?.length) return null;
  const start = startModel(agent, candidatesOf([agent], kind === "antigravity" ? agent.models : null), off);
  return agent.models.some(m => m.value === start) ? start : null;
}

// 역할 템플릿을 맞춰 씁니다. 에이전트 목록을 모을 때(force)와, 뺀 모델이 바뀌어 띄울 모델이 달라졌을 때 씁니다.
let templated = null;
async function syncTemplates(agents, force = false) {
  const off = modelsOff(), left = withoutOff(candidatesOf(agents, shared(ANTIGRAVITY_MODELS)?.models), off);
  const starts = Object.fromEntries(withGoogle(agents).map(a => [a.kind, startModel(a, left, off)]));
  const sign = JSON.stringify(starts);
  if (!force && sign === templated) return;
  templated = sign;
  await writeTemplates(starts);
}

// 설치된 에이전트마다 검토 · 작업 템플릿을 씁니다. starts: 에이전트 → 띄울 모델(null 이면 그 CLI 의 기본 모델). 사람이 고친 템플릿(managed: herdr 줄을 지운 것)은 덮어쓰지 않습니다.
// 앱의 파일 기능으로 씁니다(sh 없이 macOS · 윈도우가 같음).
// HERDR 한국어 판: 윈도우에서는 쓰지 않고, 예전에 쓴 것(managed: herdr)은 지웁니다.
// 윈도우의 herdr-core(0.1.23)는 템플릿 명령을 sh 로 띄워 "cannot start \"sh\"" 로 멈춥니다. 그곳의 맡기기 안내는 명령을 바로 띄우게 합니다.
async function writeTemplates(starts) {
  const windows = window()?.platform === "windows";
  const files = [];
  for (const [kind, start] of Object.entries(starts)) {
    const c = COMMANDS[kind];
    if (!c) continue;
    const bin = start ? `${c.bin} ${c.model} ${start}` : c.bin;
    for (const [role, body, about] of [["review", REVIEW, "read-only review"], ["work", WORK, "worker with a set scope"], ["work-wt", WORK_WT, "worker in a new git worktree"]]) {
      const name = `${kind}-${role}`;
      // work-wt 는 띄울 때 새 worktree(브랜치 herdr/<터미널 주소>, 레포 옆 .worktrees 폴더)를 만들고 그 안에서 작업자로 뜹니다. git 레포가 아니면 그 폴더에서 뜹니다.
      const command = role === "work-wt"
        ? `top=$(git rev-parse --show-toplevel 2>/dev/null) && wt="$(dirname "$top")/.worktrees/$(basename "$top")-$HC_TERMINAL_ID" && git -C "$top" worktree add -q -b "herdr/$HC_TERMINAL_ID" "$wt" HEAD && cd "$wt"; exec ${bin} ${c.work}`
        : `${bin} ${c[role]}`;
      files.push(name, [
        "---", `name: ${name}`, "description: " + (start ? L("{} {} ({}, because you left out the default model). Herdr writes one for each installed agent.", NAMES[kind], L(about), start)
          : L("{} {} (the CLI's default model). Herdr writes one for each installed agent.", NAMES[kind], L(about))),
        `command: ${command}`, "managed: herdr", "---", ...body.map(l => L(l)), "",
      ].join("\n"));
    }
  }
  // 코어가 템플릿을 읽는 폴더입니다(윈도우 %APPDATA%\herdr-core, 그 밖은 $XDG_CONFIG_HOME 이나 ~/.config 아래 herdr-core).
  const dir = `${coreConfigDir() ?? homePath("~/.config/herdr-core")}/templates`;
  // 예전 판이 쓴 Gemini CLI 템플릿은 지웁니다(사람이 고친 것은 그대로 둠).
  for (const role of ["review", "work", "work-wt"]) {
    const path = `${dir}/gemini-${role}.md`, old = await readTextFile(path).catch(() => null);
    if (old?.split("\n").some(l => l.trimEnd() === "managed: herdr")) await removeFile(path).catch(() => false);
  }
  for (let i = 0; i + 1 < files.length; i += 2) {
    const path = `${dir}/${files[i]}.md`, text = files[i + 1];
    // 못 읽으면(1 MiB 넘음 · UTF-8 아님) 사람이 둔 파일로 보고 건드리지 않습니다.
    const old = await readTextFile(path).catch(() => undefined);
    if (old === undefined) continue;
    if (old !== null && !old.split("\n").some(l => l.trimEnd() === "managed: herdr")) continue;
    if (windows) {
      if (old !== null) await removeFile(path).catch(() => false);
      continue;
    }
    if (old === text) continue;
    await writeTextFile(path, text, old).catch(() => null);
  }
}

const pct = n => `${Math.round(n)}%`;
const two = n => String(n).padStart(2, "0");
const when = t => { const d = new Date(t); return `${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`; };
const limitLabel = label => (label === "Weekly" ? L("Weekly") : label === "5-hour" ? L("5-hour") : /^Weekly /.test(label) ? L("Weekly {}", label.slice(7)) : /^5-hour /.test(label) ? L("5-hour {}", label.slice(7)) : label);
const limits = usage => usage.map(u => L("{} {} used", limitLabel(u.label), pct(u.percent))).join(" · ");

// 대화 탭 에이전트에게 붙이는 안내입니다. me: 지금 대화의 에이전트(claude · codex · antigravity).
export function hcGuide(me) {
  const roster = shared(KEY);
  // 창 정보를 못 읽는 곳(시험의 가짜 herdr 모듈)에서는 윈도우가 아닌 것으로 봅니다.
  let windows = false;
  try { windows = window()?.platform === "windows"; } catch {}
  const lines = [
    L("This chat is a Herdr chat tab and runs inside a herdr-core terminal. Your own address is in the environment variable HC_TERMINAL_ID."),
    L("To work with other agents, use the hc command. Before first use, read its rules with `hc --skill`."),
    L("- Start: `hc run --bg --name <name> --cwd <folder> <role template or program> \"<exact scope and task>\"`"),
    L("- Wait: `hc wait --children all` (one per tool call). Read the result: `hc read --lines 200 <name>`"),
    L("- An agent started read-only cannot report with `hc send`. Do not ask it to report: wait, then read its final answer with `hc read`."),
    L("- End an agent you no longer need with `hc kill <name>`."),
    L("- See other chats and terminals with `hc ls` and send to them with `hc send <name> \"<text>\"`. Text from others arrives as a user message that names the sender."),
    L("- If you start Claude in a folder it opens for the first time, it stops at the \"Do you trust this folder?\" check (default No, exit) and the task is not delivered (first_message.sent is false in the hc run reply). Look at the screen with `hc read`, and only when the folder is the same as this chat's, choose trust with `hc keys <name> down enter`, then send the task with `hc send`. If it is a different folder, ask the user."),
  ];
  if (me === "codex") lines.push(L("- hc cannot reach the core from inside the sandbox. Ask to run hc commands outside the sandbox, and run hc alone, not chained with other commands. If the user chooses \"allow hc for this chat\", the next hc commands are not asked about again."));
  // Gemini 는 명령 요약(toolSummary)과 중간 설명을 영어로 적습니다. 생각(thinking)은 이 줄로도 영어 그대로입니다.
  if (me === "antigravity") lines.push(L("- Text the user sees must be in the language the user writes in: the toolSummary of every tool call, and one short sentence before you start each new step that says what you are checking or doing."));
  lines.push("", L("## Delegating to other models"));
  const agents = withGoogle(withLiveUsage(roster));
  const off = modelsOff(), all = off.length ? candidatesOf(agents, shared(ANTIGRAVITY_MODELS)?.models) : [], left = withoutOff(all, off), dropped = all.filter(c => !left.includes(c));
  if (agents.length) {
    lines.push(L("Agents you can call on this computer (installed and logged in, checked {}).", when(roster.at)));
    for (const a of agents) {
      const c = COMMANDS[a.kind];
      const head = [a.kind === me ? L("{} (this chat)", NAMES[a.kind]) : NAMES[a.kind], a.plan, limits(a.usage)].filter(Boolean).join(" · ");
      lines.push(`- ${head}`);
      if (a.models.length) {
        // 모델마다 받는 추론 수준을 붙입니다(Codex 는 그 모델의 기본 수준도). 수준이 없는 모델은 고를 수 없는 것입니다.
        const levels = m => (m.efforts?.length ? ` [${L("level {}", m.efforts.join("/"))}${m.defaultEffort ? `, ${L("default {}", m.defaultEffort)}` : ""}]` : "");
        lines.push("  - " + L("Models (as described by {}): {}", NAMES[a.kind], a.models.map(m => `${m.value}${m.isDefault ? L("(default)") : ""} "${m.description || m.label}"${levels(m)}`).join(", ")));
      } else if (a.kind === "antigravity") {
        lines.push("  - " + L("Its model list has not been read yet, because no Antigravity chat has been opened. `agy models` lists the models once you are logged in."));
      }
      if (c) {
        // 기본 모델을 뺐으면 모델 없이 띄우는 명령이 그 모델로 뜨지 않게 합니다.
        const instead = startModel(a, left, off), plain = mode => [c.bin, ...(instead ? [c.model, instead] : []), mode, ...(c.first ? [c.first] : [])].join(" ");
        const start = mode => `${c.bin} ${c.model} ${L("<model>")}${c.effort ? ` ${L(c.effort)}` : ""} ${mode}${c.first ? ` ${c.first}` : ""}`;
        // HERDR 한국어 판: 윈도우의 herdr-core 는 역할 템플릿을 띄우지 못해("cannot start \"sh\""), 명령을 바로 띄우게 안내합니다.
        if (windows) lines.push("  - " + L("On Windows, hc can't start role templates, so start the command itself: review `{}`, work `{}`. To choose a model: review `{}`, work `{}`", plain(c.review), plain(c.work), start(c.review), start(c.work)));
        else lines.push("  - " + L("Role templates: `{}-review` (read-only) · `{}-work` (work). They start with that CLI's default model. To choose a model, start it yourself: review `{}`, work `{}`", a.kind, a.kind, start(c.review), start(c.work)));
        if (instead && !windows) lines.push("  - " + L("The user left out this CLI's default model, so its role templates start with {}. When you start it yourself, always give a model.", instead));
        // HERDR 한국어 판: 찾기 · 요약 · 짧은 검토처럼 한 번 답하고 끝나는 읽기 전용 일은 터미널 없이 돌립니다.
        if (c.once) lines.push("  - " + L("One-shot (read-only, answers once and ends, no terminal): `{}`. Use it for searching · summaries · short reviews; run it in the background when it may take long.", `${[c.once, L("<model>"), c.ask].filter(Boolean).join(" ")} "${L("<task>")}"`));
      }
    }
    lines.push(L("- When you start one yourself, put its role (read-only or not, the scope it may edit, results in the final answer) before the task."));
    lines.push(L("- Give the effort level (<level>) only when you chose a model, using a value from [level …] on that model's line. If there is none or you do not know it, leave it out and the model starts at its default level."));
    if (!windows) lines.push(L("- If you split edits among several agents, or they may overlap with the files you are editing, start `<agent>-work-wt`. It works in a new git worktree (branch herdr/<address>), so when it ends, check that branch's commits and merge them (git merge or cherry-pick). When all are merged, clean up with git worktree remove."));
    if (!windows) lines.push(L("- `<agent>-work-wt` starts with that CLI's default model. To choose a model and work in a worktree, first create it with `git -C <repo> worktree add -b herdr/<name> <.worktrees/<repo name>-<name> next to the repo> HEAD`, then start the work command above yourself with that folder as --cwd."));
  } else {
    lines.push(L("If you do not yet know which agents you can call, check `hc templates` and whether each CLI is installed, then choose."));
  }
  lines.push(
    "",
    L("The main work (design · editing · testing · commits · reports) is done by this chat; only the pieces below are split off to a model that fits their tier."),
    L("Look at \"Strengths with sources\" below first for tiers and strengths. Choose by the list's descriptions and (default) marks above only for models that are not there."),
    L("- Top tier (the model the company calls its strongest): diagnosing a stuck cause, hard design calls. Use it only when the first guess was wrong or the cause is unclear, and give it the symptoms, not your guess."),
    L("- Standard tier (the company's default model): handing one non-overlapping edit to `<agent>-work-wt`, and read-only review of the diff of a risky change (vendor patches · code that changes saved state · work across windows and threads · security)."),
    L("- Light tier (the model called efficient): fixed repetitive edits, reading and tidying many files, reading screenshots · comparing screens (the model called strong at image understanding)."),
    L("- Mini tier (the model called fast · cheap for easy work): searching · short summaries · listing."),
    L("Order for choosing a model: the model the user chose > the \"next\" model for that axis and tier in the ranking file (`{}`) > the model that fits the task in the strengths with sources > the company with more weekly usage left in the same tier.", RANKING_FILE),
    L("- Herdr rewrites the ranking file from my records (delegated results · turns) every time a turn ends. Read it right before delegating, and do not choose from what you remember of this guide."),
    L("- At first, delegate to the models of each cell (axis × tier) in turn (exploring) to build records. For a cell that is exploring, delegate to the \"next\" model even if its public figures are lower."),
    L("- Call the same company through its own sub-agent feature (Claude: the Agent tool's model, Codex: spawn_agent's model, Antigravity: invoke_subagent's Model), and other companies with hc. For an agent whose sub-agent feature is missing, start even the same company's models with hc."),
    L("- Never leave a sub-agent's model empty. If empty, it inherits this chat's model (Opus · Sol, etc.) and the tier is ignored. Name it even when the current model fits (fork is the exception)."),
    "  " + L("- Claude in a Herdr chat tab gets an Agent call with an empty model sent back, so call it again with a model that fits the tier (fable · opus · sonnet · haiku)."),
    L("- Give a cell that is exploring to the \"next\" model in the ranking file so records build evenly. Do not switch to another model because the same company is easier to call."),
    "  " + L("- Claude in a Herdr chat tab starts the Agent description with the axis in brackets ({}). The call is sent back when that axis is exploring and its next model is another company's, so delegate to that model with the hc command you were given. If the user chose the model, put {} before the description.", AXES.map(a => `[${L(a.name)}]`).join(" · "), L("[user chosen]")),
    "  " + L("- If you end a turn without logging a delegation whose result you received in delegations.log, it is sent back once."),
    L("- Jobs not every company can do are not ranked. Send them to a company that can: {}", ABILITIES.map(x => L(x)).join(" ")),
    L("- Do not delegate to a company that has reached its limit until it resets."),
    ...(savingKinds().length ? [savingLine(savingKinds())] : []),
    ...(dropped.length ? [offLine(dropped)] : []),
    ...(emptied(all, left).length ? [emptyLine(emptied(all, left))] : []),
    L("- Even when tiers look alike, do not treat another company's model as the same model."),
    L("- Choosing the effort level: the level the user chose > a high level the model accepts for heavy work > a low level for light work > the default if unsure"),
    L("How to delegate and what to do after:"),
    L("- Give a narrow task · files to look at · result shape. Read-only is the default; when it may edit, name the files, and never have two edit the same file at once."),
    L("- The one who is delegated to does not pass the task on to another model. Do not pass on secrets · personal information."),
    L("- Check the result you receive yourself and use only what is right. In your report, say who you delegated what to and what you accepted."),
    L("- Do not delegate small edits or things you already checked. But if the ranking file has a cell that is exploring, delegate pieces that fit that cell (searching · summaries · listing · diff review, etc.) even when small, to build records."),
    L("- If the user says to delegate or not to delegate, follow that over these rules."),
    L("- When you receive a delegated result, append one line to `{}`: `{}`.", DELEGATION_LOG, L("date | company/model/effort | axis | task | accepted · revised · rejected · unused | one-line reason")),
    "  " + L("- Log the result after you check what you received. accepted is checked and used as is, revised is used after fixing or adding some, rejected is wrong or unusable so I redid it."),
    "  " + L("- Log work you did not check or that ended unused (the user stopped it · it was stopped and started again, etc.) as unused. It is not counted in the ranking and is used only to count unlogged delegations."),
    "  " + L("- The axis is one of three (Coding · Image understanding · Reasoning), the one you chose when you delegated. Reasoning is a single axis."),
    "  " + L("- For making pictures write Image making as the axis, and for video or audio write Video · audio. They are logged but not ranked."),
    "  " + L("- Write the company as claude · codex · antigravity. Example: `{}`", L("2026-12-18 | codex/gpt-6.2-sol/medium | Reasoning | diff review | accepted | the problems found were right")),
    "  " + L("- Write the model as the actual id shown in the result (like claude-sonnet-5-5); if you do not know it, write the value you used to start it. For a sub-agent started without a model, write this chat's model id. A line with inherited or default as the model cannot be counted. The date is YYYY-MM-DD."),
    "  " + L("- The ranking reads only the date · model · axis · result and the findings · pair cells. Do not write secrets · personal information · customer names in the task · reason."),
    "  " + L("- For a review or diagnosis, add a cell `{}` after the reason: of the problems it pointed out, how many were right out of all. Unless rejected, this ratio is used as the score. If you checked only a sample, leave the cell out.", L("findings <right>/<total>")),
    "  " + L("- For a pair comparison (the ranking file says a tier is due), give the same task to the two models it names, and add the same `{}` cell to both lines. Check every problem of both in the same way, because the one that found more right problems with fewer wrong ones wins.", L("pair <name>")),
  );
  lines.push(...evidence({ ...roster, agents }));
  return lines.join("\n");
}

// HERDR 한국어 판: Antigravity 대화 탭이 세션을 열 때 받은 모델 목록이 있으면 Antigravity 줄에 넣습니다.
function withGoogle(agents) {
  const models = shared(ANTIGRAVITY_MODELS)?.models;
  return Array.isArray(models) && models.length ? agents.map(a => (a.kind === "antigravity" && !a.models?.length ? { ...a, models } : a)) : agents;
}

// HERDR 한국어 판: 근거 있는 강점(strengths.js)을 안내 끝에 붙입니다. 이 컴퓨터의 목록에 있는 모델만 넣습니다.
// 모델 목록을 아직 읽지 못한 에이전트(대화 탭을 연 적 없는 Antigravity)는 설치돼 있으면 표에 적은 그 회사 모델을 모두 넣습니다.
function evidence(roster) {
  const agents = roster?.agents ?? [];
  const listed = new Set(agents.flatMap(a => (a.models ?? []).map(m => `${a.kind}:${m.value}`)));
  const unlisted = new Set(agents.filter(a => !(a.models ?? []).length).map(a => a.kind));
  const has = x => listed.has(`${x.kind}:${x.model}`) || unlisted.has(x.kind);
  // HERDR 한국어 판: 같은 별칭에 판이 여럿인 수치 줄(opus 5.6 · 5.5)은 이 컴퓨터 CLI 가 가리키는 판(resolved)의 줄만 넣고, 판을 모르거나 표에 없으면 앞 줄(새 판)을 넣습니다.
  const resolved = new Map(agents.flatMap(a => (a.models ?? []).map(m => [`${a.kind}:${m.value}`, cleanModel(m.resolved)])));
  const rowOf = x => {
    const same = BENCH.filter(b => b.kind === x.kind && b.model === x.model);
    const want = resolved.get(`${x.kind}:${x.model}`);
    return same.find(b => b.id === want) ?? same[0];
  };
  const out = ["", L("## Strengths with sources")];
  if (unlisted.size) {
    out.push(L("{} could not read the model list · usage, so start it with the model names in the table below (-m <model>). Its usage is unknown, so delegate to it only when the evidence is clearly better or the other companies are at their limit.", [...unlisted].map(k => NAMES[k]).join(" · ")));
    out.push(L("Companies whose login · model access could not be checked are not in the ranking file. If you delegate to one and it fails, log rejected in the delegation results and go to another company."));
  }
  const strengths = dropReplaced(STRENGTHS.filter(has), x => x.model);
  if (strengths.length) {
    out.push(L("What the official sources say (model · tier · strengths · notes · source)."));
    for (const x of strengths) out.push(`- ${NAMES[x.kind]} ${x.model} · ${L(x.tier)} · ${L(x.good)} · ${L(x.note)} · ${L(x.source)}`);
  } else {
    out.push(L("There are no official sources yet that match this computer's model list. Choose by the descriptions in the list above."));
  }
  const bench = dropReplaced(BENCH.filter(x => has(x) && rowOf(x) === x), x => x.id);
  if (bench.length) {
    const v = (x, unit = "") => (x == null ? L("none") : `${x}${unit}`);
    out.push(L("Figures from three independent organisations, at the model's highest reasoning setting: Artificial Analysis (checked 2026-12-23, Intelligence Index v5.1) unless another name is given, Vals AI and Zapier (checked 2026-12-30)."));
    // 표를 덮는 파일에서 더한 행은 수치가 빠져 있을 수 있어(null) 모든 칸을 v 로 씁니다.
    for (const x of bench) {
      // 출력 속도가 아직 없는 새 판(Opus 5.6 등)은 "초당 없음토큰" 대신 "출력 속도 없음" 으로 적습니다.
      const head = x.speed == null
        ? L("intelligence {} (highest setting) · {} (medium), ${} per task, output speed none,", v(x.iq?.[0]), v(x.iq?.[1]), v(x.task))
        : L("intelligence {} (highest setting) · {} (medium), ${} per task, {} tokens per second,", v(x.iq?.[0]), v(x.iq?.[1]), v(x.task), v(x.speed));
      // CLI 가 알린 판이 표에 없어 다른 판 줄을 쓰면 그 판을 밝힙니다(Opus 5.7 에 Opus 5.6 수치).
      const want = resolved.get(`${x.kind}:${x.model}`);
      const other = want && want !== x.id ? ` ${L("(figures from {})", brief(x.id))}` : "";
      out.push(`- ${NAMES[x.kind]} ${x.model}${other}: ` + head
        + " " + L("coding Terminal-Bench 4.1 {} · FrontierCode {}, images MMMU-Pro {} · VIALS {} · MKA {}", v(x.tb, "%"), v(x.fc, "%"), v(x.mmmu, "%"), v(x.vials, "%"), v(x.mka, "%"))
        + ", " + L("Vals AI Terminal-Bench 4.1 {} · Vals Index {}, Zapier AutomationBench {}", v(x.vtb, "%"), v(x.vidx, "%"), v(x.ab, "%")));
    }
    out.push(L("Summary of the figures:"), ...FINDINGS.map(f => `- ${L(f)}`));
  }
  const measured = [...MEASURED, ...localMeasured].filter(has);
  if (measured.length) {
    out.push(L("Our own measurements of giving the same work."));
    for (const x of measured) out.push(`- ${NAMES[x.kind]} ${x.model}: ${x.text}`);
  }
  out.push(L("How to choose:"), ...ADVICE.map(a => `- ${L(a)}`));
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
  m = s.match(/^gemini-([a-z][a-z-]*)$/);
  if (m) return `Gemini ${cap(m[1])}`;
  return s;
}

