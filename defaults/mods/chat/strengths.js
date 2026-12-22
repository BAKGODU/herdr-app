// HERDR 한국어 판: 모델마다 근거가 있는 강점입니다. 글은 영어 원문이고 roster.js 가 사전(defaults/i18n/ko.json)으로 옮겨 안내에 넣습니다. 대화 탭 에이전트가 맡길 모델을 고를 때 씁니다(roster.js 의 hcGuide).
// 근거는 두 가지만 적습니다: 그 회사의 공식 자료(모델 안내 · 가격 · 시스템 카드)와 우리가 같은 일을 시켜 본 실측.
// 모델 설명 한 줄만으로 강점을 정하지 않습니다. 이 표에 없는 모델은 그 CLI 가 알려 준 설명을 씁니다.
// 고칠 때는 확인한 날짜와 출처를 같이 적습니다. model 은 각 CLI 의 모델 목록에 나오는 값(roster.js 의 models[].value)입니다.

const ANTHROPIC = "Anthropic model overview (platform.claude.com/docs/en/about-claude/models/overview), model table of the Claude API skill, 2026-11-03 version";
const OPENAI = "OpenAI model selection guide (developers.openai.com/api/docs/guides/model-selection) checked 2026-12-17; prices from the first table on the pricing page (developers.openai.com/api/docs/pricing)";
const GOOGLE = "Google Cloud model selection guide (docs.cloud.google.com/gemini/platform/models/gemini/choosing-a-model) checked 2026-12-17";

// 공식 자료에 적힌 강점입니다. tier 는 Top tier · Standard tier · Light tier · Mini tier 가운데 하나입니다(turnlog.js 의 TIERS name 과 같은 글자).
export const STRENGTHS = [
  { kind: "claude", model: "fable", tier: "Top tier", good: "The hardest reasoning · long-running agent work", note: "Reasoning level from high, $8 · $40 per million input · output tokens", source: ANTHROPIC },
  { kind: "claude", model: "opus", tier: "Standard tier", good: "Default model, everyday and complex work in general", note: "Default reasoning level medium, $4 · $20", source: ANTHROPIC },
  { kind: "claude", model: "sonnet", tier: "Light tier", good: "Everyday coding · agent work, fast; subtasks that need more judgment", note: "Agent coding from medium, $2 · $10", source: ANTHROPIC },
  { kind: "claude", model: "haiku", tier: "Mini tier", good: "Quick answers, read-mostly subtasks", note: "$0.10 · $0.50", source: ANTHROPIC },
  { kind: "codex", model: "gpt-6.3-astra", tier: "Top tier", good: "Tracing bugs across services, building screens from mockups, testing hypotheses in code", note: "Reasoning that runs up to 24 hours (persistent), $8 · $40", source: OPENAI },
  { kind: "codex", model: "gpt-6.2-sol", tier: "Standard tier", good: "Writing and testing code, document drafts, multi-step work", note: "Says to start most work at sol medium, $2 · $10", source: OPENAI },
  { kind: "codex", model: "gpt-6.1-terra", tier: "Light tier", good: "Reading charts · screenshots, operating desktop apps, short summaries, narrowly scoped bugs", note: "$1 · $5", source: OPENAI },
  { kind: "codex", model: "gpt-6-luna", tier: "Mini tier", good: "Small repetitive work, small file edits, extracting fields, classifying", note: "$0.10 · $0.50", source: OPENAI },
  { kind: "antigravity", model: "gemini-4-carbon", tier: "Top tier", good: "The hardest long-term engineering · finance · law · science research, when depth matters more than speed", note: "Default thinking level medium (low · high also work)", source: GOOGLE },
  { kind: "antigravity", model: "gemini-4-neon", tier: "Standard tier", good: "Complex coding · analytical reasoning · agent work, when responses must be fast. Start complex work here", note: "Default thinking level high (up to xhigh), $3 · $15 per input · output", source: GOOGLE },
  { kind: "antigravity", model: "gemini-4-argon", tier: "Standard tier", good: "Deep reasoning under region · version pinning conditions", note: "", source: GOOGLE },
  { kind: "antigravity", model: "gemini-4-hydrogen", tier: "Light tier", good: "Fast everyday coding · tool use · sub-task workers", note: "$1.50 · $7.50 (as listed by Artificial Analysis)", source: GOOGLE },
  { kind: "antigravity", model: "gemini-3.5-flash-lite", tier: "Mini tier", good: "High-volume classifying · routing · extracting, light sub-task workers", note: "", source: GOOGLE },
];

// 독립 기관이 같은 시험으로 잰 수치입니다(Artificial Analysis, artificialanalysis.ai/models/<모델>, 2026-12-17 확인, Claude Opus · Sonnet 5.6 은 2026-12-22 확인).
// 지능은 지능 지수의 가장 높은 추론 설정과 medium, 과제 · 속도는 가장 높은 설정의 지능 지수 과제당 비용 · 초당 출력 토큰입니다.
// 가장 높은 설정은 Claude · OpenAI 는 max, Gemini 는 Neon · Hydrogen xhigh, Carbon · Argon high 입니다(Astra 의 코딩은 persistent).
// 코딩은 Terminal-Bench 4.1(터미널 에이전트 코딩) · FrontierCode-AA 2.0, 그림은 MMMU-Pro · VIALS-AA(과학 그림 추론) · MKA(여러 매체 업무)입니다.
// Gemini 의 MMMU-Pro 는 medium 값입니다. 페이지에 없는 값은 null 입니다. model 은 CLI 목록의 값(Claude 는 별칭), id 는 정확한 모델 id 입니다.
export const BENCH_CHECKED = "2026-12-17";
export const BENCH = [
  { kind: "claude", model: "fable", id: "claude-fable-5-2", iq: [65, 56], task: 26.54, speed: 108, tb: 61.6, fc: 48.8, mmmu: null, vials: 67, mka: 57 },
  // 같은 별칭(opus · sonnet)은 새 판을 앞에 둡니다. CLI 가 실제 id 를 알리지 않으면 앞 줄을 씁니다(turnlog.js 의 resolveModel).
  // 5.6 은 발표 다음 날이라 출력 속도 · MMMU-Pro · VIALS 가 아직 페이지에 없습니다(null). 5.5 줄은 옛 CLI(별칭이 5.5)를 위해 둡니다.
  { kind: "claude", model: "opus", id: "claude-opus-5-6", iq: [65, 59], task: 11.56, speed: null, tb: 73.2, fc: 50.9, mmmu: null, vials: null, mka: 57 },
  { kind: "claude", model: "opus", id: "claude-opus-5-5", iq: [59, 48], task: 10.04, speed: 113, tb: 59.1, fc: 46.9, mmmu: 88, vials: 61, mka: 53 },
  { kind: "claude", model: "sonnet", id: "claude-sonnet-5-6", iq: [59, 49], task: 7.89, speed: null, tb: 62.6, fc: 48.9, mmmu: null, vials: null, mka: 54 },
  { kind: "claude", model: "sonnet", id: "claude-sonnet-5-5", iq: [55, 31], task: 10.02, speed: 146, tb: 65.2, fc: 41.9, mmmu: null, vials: 60, mka: 52 },
  { kind: "claude", model: "haiku", id: "claude-haiku-5-5", iq: [37, 25], task: 1.87, speed: 255, tb: 33.3, fc: 34.9, mmmu: null, vials: 49, mka: 41 },
  { kind: "codex", model: "gpt-6.3-astra", id: "gpt-6.3-astra", iq: [64, 57], task: 6.13, speed: 60, tb: 63.6, fc: 48.1, mmmu: 88, vials: null, mka: 56 },
  { kind: "codex", model: "gpt-6.2-sol", id: "gpt-6.2-sol", iq: [57, 52], task: 1.01, speed: 67, tb: 60.1, fc: 44.4, mmmu: null, vials: 63, mka: null },
  { kind: "codex", model: "gpt-6.1-terra", id: "gpt-6.1-terra", iq: [51, 38], task: 0.96, speed: 59, tb: 56.6, fc: 42.1, mmmu: 85, vials: 60, mka: 44 },
  { kind: "codex", model: "gpt-6-luna", id: "gpt-6-luna", iq: [28, 18], task: 0.20, speed: 148, tb: 12.6, fc: 25.2, mmmu: 80, vials: 27, mka: 37 },
  { kind: "antigravity", model: "gemini-4-neon", id: "gemini-4-neon", iq: [62, 55], task: 6.44, speed: 119, tb: 65.2, fc: 44.4, mmmu: null, vials: null, mka: 56 },
  { kind: "antigravity", model: "gemini-4-carbon", id: "gemini-4-carbon", iq: [60, 58], task: 7.76, speed: 84, tb: 66.2, fc: 40.6, mmmu: 89, vials: 64, mka: 54 },
  { kind: "antigravity", model: "gemini-4-hydrogen", id: "gemini-4-hydrogen", iq: [54, 41], task: 3.16, speed: 195, tb: 55.1, fc: 39.0, mmmu: null, vials: null, mka: null },
  { kind: "antigravity", model: "gemini-4-argon", id: "gemini-4-argon", iq: [51, 48], task: 7.06, speed: 79, tb: 58.1, fc: 25.7, mmmu: 88, vials: 60, mka: 51 },
];

// 위 독립 수치와 회사 발표를 읽은 요약입니다. 수치가 바뀌면 같이 고칩니다.
export const FINDINGS = [
  "Top tier: Fable 5.2 (intelligence 65) and GPT-6.3 Astra (64) are almost equal, and Astra's cost per task is about a quarter. Fable is slightly higher on images and multi-media work.",
  "Standard tier: Opus 5.6 reaches 65 at its highest setting, the same as Fable 5.2, at less than half the cost per task ($11.56 vs $26.54). At default reasoning (medium), Opus 5.6 (59) is higher than GPT-6.2 Sol (52), and Sol's cost per task is about a tenth ($1.01).",
  "Terminal agent coding (Terminal-Bench 4.1) is highest for Opus 5.6 (73.2%), then Gemini 4 Carbon (66.2%) and Gemini 4 Neon (65.2%); Sonnet 5.6 is 62.6%. For coding pieces you delegate, look first at whichever of these you can use.",
  "For image understanding OpenAI recommends terra, but on independent figures Gemini 4 Carbon (MMMU-Pro 89) and Astra · Gemini 4 Argon (88) are higher than terra (85). Opus 5.6 and Sonnet 5.6 have no MMMU-Pro or VIALS-AA figures yet, and on multi-media work (MKA) Opus 5.6 (57) equals Fable 5.2. terra's advantage is its low price.",
  "Gemini 4: Google recommends Carbon for the hardest work, but Neon (62, xhigh) has a higher intelligence index than Carbon (60) and a lower cost per task ($6.44 vs $7.76). Hydrogen is fast at 195 tokens per second, and its index of 54 (xhigh) is a little below Sonnet 5.6 (59).",
  "Mini tier: Haiku 5.5 is higher than GPT-6 Luna on intelligence (37 vs 28), coding (33.3% vs 12.6%) and speed (255 vs 148), and Luna's cost per task is about a ninth.",
  "Company announcements (not the same conditions): OpenAI said Astra scored 67.3% and Fable 5.2 · Opus 5.5 65.8% on Terminal-Bench 4.1 (openai.com/index/introducing-gpt-6-3-astra), and Anthropic said Fable 5.2 scored 89.3% and Opus 5.5 87.2% on some OSWorld 2.1 tasks (anthropic.com/claude-fable-and-mythos-5-2).",
];

// 정확한 모델 id 별 API 단가입니다(100만 토큰당 달러, 2026-12-17 각 회사 가격 문서에서 확인).
// in · out: 입력 · 출력, read: 캐시 읽기, write: 캐시 쓰기(Claude 는 5분 캐시), write1h: Claude 1시간 캐시 쓰기.
// 캐시 읽기 배율은 모델마다 다릅니다(Opus · Sonnet 5.5 · 5.6 은 0.05배, Fable 5.2 는 0.025배, Haiku 5.5 · GPT-6 Luna 는 0.1배, 그 밖은 0.05배).
// OpenAI · Google 은 캐시 쓰기에 웃돈이 없어 write 를 입력 단가로 둡니다(Google 은 2027-01-12 부터 1.25배라고 적음).
// Claude Haiku 5.5 의 10만 토큰 넘는 요청 단가 · Gemini 4 Argon 은 넣지 않았습니다(Argon 은 가격 문서에서 확인 못 함).
// 턴 기록의 환산 금액(turnlog.js 의 costOf)을 볼 때 계산합니다. 앞으로 고를 모델을 견주는 값이라 지난 기록도 지금 단가로 다시 셉니다.
// 출처: https://platform.claude.com/docs/en/about-claude/pricing, https://developers.openai.com/api/docs/pricing, https://aistudio.google.com/docs/pricing
export const PRICES = {
  "claude-fable-5-2": { in: 8, out: 40, read: 0.2, write: 10, write1h: 16 },
  "claude-opus-5-6": { in: 4, out: 20, read: 0.2, write: 5, write1h: 8 },
  "claude-opus-5-5": { in: 4, out: 20, read: 0.2, write: 5, write1h: 8 },
  "claude-sonnet-5-6": { in: 2, out: 10, read: 0.1, write: 2.5, write1h: 4 },
  "claude-sonnet-5-5": { in: 2, out: 10, read: 0.1, write: 2.5, write1h: 4 },
  "claude-haiku-5-5": { in: 0.1, out: 0.5, read: 0.01, write: 0.125, write1h: 0.2 },
  "gpt-6.3-astra": { in: 8, out: 40, read: 0.4, write: 8 },
  "gpt-6.2-sol": { in: 2, out: 10, read: 0.1, write: 2 },
  "gpt-6.1-terra": { in: 1, out: 5, read: 0.05, write: 1 },
  "gpt-6-luna": { in: 0.1, out: 0.5, read: 0.01, write: 0.1 },
  "gemini-4-carbon": { in: 4, out: 20, read: 0.2, write: 4 },
  "gemini-4-neon": { in: 3, out: 15, read: 0.15, write: 3 },
  "gemini-4-hydrogen": { in: 1.5, out: 7.5, read: 0.075, write: 1.5 },
  "gemini-3.5-flash-lite": { in: 0.3, out: 2.5, read: 0.03, write: 0.3 },
};

// 우리가 같은 일을 시켜 본 실측입니다. 모델 · 일 · 결과 · 언제 · 어디서를 적습니다.
// 우리가 같은 일을 시켜 본 실측은 컴퓨터마다 다르고 사내 · 고객 일이 들어가므로 레포에 두지 않습니다.
// 각자 ~/.config/herdr-core/measured.json([{ "kind": "codex", "model": "gpt-6.2-sol", "text": "…" }])에 적으면 roster.js 가 안내에 붙입니다.
export const MEASURED = [];

// 여러 회사 안내가 같은 말을 하는 고르는 요령입니다.
export const ADVICE = [
  "Before switching or splitting models, first check whether a lower reasoning level of the same model is enough (Anthropic cost · performance guide, OpenAI model selection guide).",
  "Compare two settings on the same input and keep the lightest one whose quality is enough (OpenAI model selection guide).",
];

// 맡긴 결과를 한 줄씩 남기는 파일입니다(`날짜 | 회사/모델/수준 | 축 | 맡긴 일 | 결과 | 이유`).
// turnlog.js 가 날짜 · 모델 · 축 · 결과만 읽어 축 · 등급마다 받아들임 비율로 씁니다. 맡긴 일 · 이유 글은 읽지 않습니다.
export const DELEGATION_LOG = "~/.config/herdr-core/delegations.log";

// HERDR 한국어 판: 앱 밖에서 위 STRENGTHS · BENCH · PRICES 를 덮는 파일입니다. 앱을 새로 내지 않고 새 계열 · 새 판 · 수치 · 단가를 넣습니다.
// 꼴: { "strengths": [{ kind, model, tier, … }], "bench": [{ kind, id, … }], "prices": { "<id>": { in, out, … } } }(항목마다 위 표와 같은 꼴).
// 같은 키(strengths 는 kind + model, bench 는 kind + id, prices 는 id)는 적은 칸만 바꾸고, 새 키는 추가합니다. 꼴이 틀린 항목은 건너뜁니다.
// roster.js 의 loadStrengths 가 1분마다 읽어 overrideTables 에 넘깁니다. 파일이 없거나 깨졌으면 내장 표 그대로입니다.
export const STRENGTHS_FILE = "~/.config/herdr-core/strengths.json";
const KINDS = ["claude", "codex", "antigravity"];
// 예전 판의 파일에는 구글 모델의 회사가 gemini 로 적혀 있어 antigravity 로 읽습니다.
export const companyKind = kind => (kind === "gemini" ? "antigravity" : kind);
// turnlog.js 의 TIERS name 과 같은 글자입니다.
const TIER_NAMES = ["Top tier", "Standard tier", "Light tier", "Mini tier"];
const BENCH_NUMBERS = ["task", "speed", "tb", "fc", "mmmu", "vials", "mka"];
const PRICE_NUMBERS = ["in", "out", "read", "write", "write1h"];
const BUILTIN = {
  strengths: STRENGTHS.map(x => ({ ...x })),
  bench: BENCH.map(x => ({ ...x })),
  prices: Object.fromEntries(Object.entries(PRICES).map(([k, v]) => [k, { ...v }])),
};
const isObject = x => Boolean(x) && typeof x === "object" && !Array.isArray(x);
const isNumber = x => typeof x === "number" && Number.isFinite(x);

// 파일의 값(JSON.parse 한 것, 없거나 깨졌으면 null)으로 표를 다시 만듭니다. 늘 내장 표에서 시작해, 파일에서 지운 항목은 내장 값으로 돌아갑니다.
// 다른 모듈이 가져간 표를 그대로 쓰도록 배열 · 객체를 제자리에서 바꿉니다. 바꾼 뒤 turnlog.js 의 rebuildTiers 로 계열별 등급도 다시 만듭니다.
// 돌려주는 값은 파일에서 받아들인 항목 수입니다.
export function overrideTables(v) {
  const strengths = BUILTIN.strengths.map(x => ({ ...x }));
  const bench = BUILTIN.bench.map(x => ({ ...x }));
  const prices = Object.fromEntries(Object.entries(BUILTIN.prices).map(([k, p]) => [k, { ...p }]));
  let taken = 0;
  const file = isObject(v) ? v : {};
  const rows = list => (Array.isArray(list) ? list : []).map(x => (isObject(x) ? { ...x, kind: companyKind(x.kind) } : x));
  for (const x of rows(file.strengths)) {
    if (!isObject(x) || !KINDS.includes(x.kind) || typeof x.model !== "string" || !x.model) continue;
    const i = strengths.findIndex(s => s.kind === x.kind && s.model === x.model);
    const row = { ...(i >= 0 ? strengths[i] : { good: "", note: "", source: STRENGTHS_FILE }) };
    for (const k of ["tier", "good", "note", "source"]) if (typeof x[k] === "string") row[k] = x[k];
    if (!TIER_NAMES.includes(row.tier)) continue;
    Object.assign(row, { kind: x.kind, model: x.model });
    if (i >= 0) strengths[i] = row;
    else strengths.push(row);
    taken++;
  }
  for (const x of rows(file.bench)) {
    if (!isObject(x) || !KINDS.includes(x.kind) || typeof x.id !== "string" || !x.id) continue;
    const i = bench.findIndex(b => b.kind === x.kind && b.id === x.id);
    // 새 행의 model(CLI 목록의 값)은 적지 않으면 id 입니다. 수치는 숫자나 null(모름)만 받습니다.
    const row = { ...(i >= 0 ? bench[i] : { model: x.id, iq: [null, null], ...Object.fromEntries(BENCH_NUMBERS.map(k => [k, null])) }), kind: x.kind, id: x.id };
    if (typeof x.model === "string" && x.model) row.model = x.model;
    if (Array.isArray(x.iq)) row.iq = [0, 1].map(n => (isNumber(x.iq[n]) ? x.iq[n] : null));
    for (const k of BENCH_NUMBERS) if (isNumber(x[k]) || x[k] === null) row[k] = x[k];
    if (i >= 0) bench[i] = row;
    else bench.push(row);
    taken++;
  }
  for (const [id, p] of Object.entries(isObject(file.prices) ? file.prices : {})) {
    if (!isObject(p)) continue;
    const row = { ...(prices[id] ?? {}) };
    for (const k of PRICE_NUMBERS) if (isNumber(p[k]) && p[k] >= 0) row[k] = p[k];
    // 입력 · 출력 단가가 없으면 금액을 셀 수 없어 넣지 않습니다.
    if (!isNumber(row.in) || !isNumber(row.out)) continue;
    prices[id] = row;
    taken++;
  }
  STRENGTHS.splice(0, STRENGTHS.length, ...strengths);
  BENCH.splice(0, BENCH.length, ...bench);
  for (const k of Object.keys(PRICES)) delete PRICES[k];
  Object.assign(PRICES, prices);
  return taken;
}
