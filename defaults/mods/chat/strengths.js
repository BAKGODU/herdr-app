// HERDR 한국어 판: 모델마다 근거가 있는 강점입니다. 글은 영어 원문이고 roster.js 가 사전(defaults/i18n/ko.json)으로 옮겨 안내에 넣습니다. 대화 탭 에이전트가 맡길 모델을 고를 때 씁니다(roster.js 의 hcGuide).
// 근거는 두 가지만 적습니다: 그 회사의 공식 자료(모델 안내 · 가격 · 시스템 카드)와 우리가 같은 일을 시켜 본 실측.
// 모델 설명 한 줄만으로 강점을 정하지 않습니다. 이 표에 없는 모델은 그 CLI 가 알려 준 설명을 씁니다.
// 고칠 때는 확인한 날짜와 출처를 같이 적습니다. model 은 각 CLI 의 모델 목록에 나오는 값(roster.js 의 models[].value)입니다.

const ANTHROPIC = "Anthropic model overview (platform.claude.com/docs/en/about-claude/models/overview), model table of the Claude API skill, 2026-11-03 version";
const OPENAI = "OpenAI model selection guide (developers.openai.com/api/docs/guides/model-selection) checked 2026-12-17; prices from the first table on the pricing page (developers.openai.com/api/docs/pricing)";
const HELIUM = "Google's Gemini Helium announcement (blog.google/innovation-and-ai/models-and-research/gemini-models/introducing-gemini-helium) checked 2026-12-23";
const GOOGLE = "Google Cloud model selection guide (docs.cloud.google.com/gemini/platform/models/gemini/choosing-a-model) checked 2026-12-17";

// 공식 자료에 적힌 강점입니다. tier 는 Top tier · Standard tier · Light tier · Mini tier 가운데 하나입니다(turnlog.js 의 TIERS name 과 같은 글자).
// 등급은 점수가 아니라 그 회사가 맡긴 자리(값 · 견주는 상대)로 정합니다. 점수로 정하면 추론 수준 · 지수 판에 따라 등급이 바뀝니다.
// replaces: 이름(계열)이 달라졌지만 이 모델이 대신하는 모델 id 입니다. 둘 다 쓸 수 있으면 대신하는 쪽만 후보 · 안내에 넣습니다(dropReplaced).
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
  { kind: "antigravity", model: "gemini-helium", tier: "Light tier", replaces: "gemini-4-hydrogen", good: "High-volume work · parallel subagents · complex everyday tasks", note: "Google compares it with GPT-6.1 Terra and Claude Sonnet 5.5, $1.50 · $7.50", source: HELIUM },
  { kind: "antigravity", model: "gemini-4-hydrogen", tier: "Light tier", good: "Fast everyday coding · tool use · sub-task workers", note: "$1.50 · $7.50 (as listed by Artificial Analysis)", source: GOOGLE },
  { kind: "antigravity", model: "gemini-3.5-flash-lite", tier: "Mini tier", good: "High-volume classifying · routing · extracting, light sub-task workers", note: "", source: GOOGLE },
];

// 독립 기관 셋이 잰 수치입니다. 한 기관의 값만으로 판단하지 않도록, 모델마다 첫 줄은 Artificial Analysis, 둘째 줄은 Vals AI · Zapier 입니다(어느 열이 어느 기관인지는 turnlog.js 의 METRIC_BY).
// 첫 줄: artificialanalysis.ai/leaderboards/models · /models/<모델>, 2026-12-23 확인.
// 지능 지수는 v5.1 입니다. 판이 바뀌면 같은 모델도 값이 달라지므로(v5.0 → v5.1 에서 2~5 내려감), 고칠 때는 모든 줄을 같은 판으로 함께 바꿉니다.
// 지능은 가장 높은 추론 설정과 medium, 과제 · 속도는 가장 높은 설정의 지능 지수 과제당 비용 · 초당 출력 토큰입니다.
// 가장 높은 설정은 Claude · OpenAI 는 max, Gemini 는 Neon · Hydrogen · Helium xhigh, Carbon · Argon high 입니다.
// 코딩은 Terminal-Bench 4.1(터미널 에이전트 코딩) · FrontierCode-AA 2.0, 그림은 MMMU-Pro · VIALS-AA(과학 그림 추론) · MKA(여러 매체 업무)입니다.
// Gemini 의 MMMU-Pro 는 medium 값입니다. 페이지에 없는 값은 null 입니다(Argon 은 v5.1 지능 지수가 없음). model 은 CLI 목록의 값(Claude 는 별칭), id 는 정확한 모델 id 입니다.
// 둘째 줄: vals.ai/benchmarks/<시험>(vtb: Terminal-Bench 4.1 을 Vals 가 따로 돌린 값, vcm: Code Migration, vibe: Vibe Code Bench 1.1, vidx: Vals Index 2.3, vsci: Terminal-Bench Science, vmm: SWE-bench Multimodal),
// ab 는 AutomationBench 1.5 를 만든 Zapier 의 순위표(zapier.com/benchmarks, 다섯 번 모두 푼 비율, 가장 높은 설정)입니다. 모두 2026-12-30 에 페이지의 원본 자료에서 확인했습니다.
// 같은 시험(Terminal-Bench 4.1)은 두 기관의 값이 대체로 6점 안에서 맞고, Gemini Helium 만 61.6 과 47.0 으로 크게 다릅니다.
export const BENCH_CHECKED = "2026-12-23"; // 가장 오래된 확인 날짜
export const BENCH = [
  { kind: "claude", model: "fable", id: "claude-fable-5-2", iq: [62, 54], task: 32.63, speed: 109, tb: 61.6, fc: 48.8, mmmu: null, vials: 69, mka: 57,
    vtb: 66.2, ab: 45, vcm: 85.8, vibe: 83.5, vidx: 70.4, vsci: 60.0, vmm: 62.3 },
  // 같은 별칭(opus · sonnet)은 새 판을 앞에 둡니다. CLI 가 실제 id 를 알리지 않으면 앞 줄을 씁니다(turnlog.js 의 resolveModel). 5.5 줄은 옛 CLI(별칭이 5.5)를 위해 둡니다.
  { kind: "claude", model: "opus", id: "claude-opus-5-6", iq: [65, 59], task: 11.56, speed: 128, tb: 73.2, fc: 50.9, mmmu: null, vials: 68, mka: 57,
    vtb: 67.2, ab: 63, vcm: 85.7, vibe: 80.5, vidx: 70.0, vsci: 71.4, vmm: 61.7 },
  { kind: "claude", model: "opus", id: "claude-opus-5-5", iq: [55, 45], task: 12.22, speed: 113, tb: 59.1, fc: 46.9, mmmu: 88, vials: 64, mka: 53,
    vtb: 62.1, ab: 27, vcm: 80.5, vibe: 78.5, vidx: 68.6, vsci: 50.0, vmm: 70.2 },
  { kind: "claude", model: "sonnet", id: "claude-sonnet-5-6", iq: [59, 49], task: 7.89, speed: 170, tb: 62.6, fc: 48.9, mmmu: null, vials: 69, mka: 54,
    vtb: 62.6, ab: 50, vcm: 84.5, vibe: 83.3, vidx: 68.3, vsci: 55.7, vmm: 50.0 },
  { kind: "claude", model: "sonnet", id: "claude-sonnet-5-5", iq: [52, 28], task: 12.25, speed: 146, tb: 65.2, fc: 41.9, mmmu: null, vials: 62, mka: 52,
    vtb: 63.6, ab: 35, vcm: 87.4, vibe: 80.9, vidx: 69.7, vsci: 50.0, vmm: 58.3 },
  { kind: "claude", model: "haiku", id: "claude-haiku-5-5", iq: [34, 22], task: 2.28, speed: 257, tb: 33.3, fc: 34.9, mmmu: null, vials: 51, mka: 41,
    vtb: 35.9, ab: 6, vcm: 50.2, vibe: 76.6, vidx: 57.2, vsci: 11.4, vmm: 44.0 },
  { kind: "codex", model: "gpt-6.3-astra", id: "gpt-6.3-astra", iq: [61, 54], task: 8.06, speed: 53, tb: 66.2, fc: 48.4, mmmu: 88, vials: 70, mka: 56,
    vtb: 71.7, ab: 45, vcm: 89.6, vibe: 85.2, vidx: 71.7, vsci: 81.4, vmm: 43.1 },
  { kind: "codex", model: "gpt-6.2-sol", id: "gpt-6.2-sol", iq: [54, 48], task: 1.14, speed: 66, tb: 60.1, fc: 44.4, mmmu: null, vials: 65, mka: null,
    vtb: 58.1, ab: null, vcm: 85.3, vibe: 79.5, vidx: 65.0, vsci: 67.1, vmm: null },
  { kind: "codex", model: "gpt-6.1-terra", id: "gpt-6.1-terra", iq: [47, 34], task: 1.08, speed: 63, tb: 56.6, fc: 42.1, mmmu: 85, vials: 63, mka: 44,
    vtb: 51.0, ab: 24, vcm: 72.2, vibe: 75.5, vidx: 59.8, vsci: null, vmm: null },
  { kind: "codex", model: "gpt-6-luna", id: "gpt-6-luna", iq: [24, 16], task: 0.27, speed: 141, tb: 12.6, fc: 25.2, mmmu: 80, vials: 27, mka: 37,
    vtb: null, ab: 5, vcm: null, vibe: 65.3, vidx: null, vsci: 4.3, vmm: 37.5 },
  { kind: "antigravity", model: "gemini-4-neon", id: "gemini-4-neon", iq: [59, 51], task: 7.52, speed: 132, tb: 65.2, fc: 44.4, mmmu: null, vials: 71, mka: 56,
    vtb: 63.6, ab: 71, vcm: 75.8, vibe: 80.2, vidx: 69.8, vsci: 68.6, vmm: null },
  { kind: "antigravity", model: "gemini-4-carbon", id: "gemini-4-carbon", iq: [55, 53], task: 8.80, speed: 93, tb: 66.2, fc: 40.6, mmmu: 89, vials: 66, mka: 54,
    vtb: 64.1, ab: 45, vcm: 80.1, vibe: 75.8, vidx: 69.3, vsci: null, vmm: null },
  { kind: "antigravity", model: "gemini-helium", id: "gemini-helium", iq: [55, 40], task: 3.80, speed: 234, tb: 61.6, fc: 40.2, mmmu: null, vials: null, mka: 54,
    vtb: 47.0, ab: 52, vcm: 63.2, vibe: 74.9, vidx: 63.6, vsci: null, vmm: null },
  { kind: "antigravity", model: "gemini-4-hydrogen", id: "gemini-4-hydrogen", iq: [50, 36], task: 3.61, speed: 221, tb: 55.1, fc: 39.0, mmmu: null, vials: 65, mka: null,
    vtb: 53.5, ab: 44, vcm: 82.7, vibe: 76.2, vidx: 67.3, vsci: null, vmm: null },
  { kind: "antigravity", model: "gemini-4-argon", id: "gemini-4-argon", iq: [null, null], task: null, speed: 96, tb: 58.1, fc: 25.7, mmmu: 88, vials: null, mka: 51,
    vtb: null, ab: 28, vcm: null, vibe: 75.4, vidx: null, vsci: 48.6, vmm: 56.0 },
];

// HERDR 한국어 판: 회사가 새 모델을 내며 경쟁 모델과 견준 표입니다(turnlog.js 의 companyEdge 가 같은 칸의 최신 모델끼리만 견줘 씀).
// 자기 모델에 유리한 시험을 고르는 경향이 있어 독립 수치의 절반만 치고, 발표한 회사의 모델이 이긴 견줌과 한 회사만 낸 견줌은 거기서 다시 절반씩만 칩니다.
// 위 BENCH 의 독립 기관이 잰 시험(Terminal-Bench 4.1 · Terminal-Bench Science · FrontierCode · AutomationBench · Vals Index · Vals Code Migration · MMMU-Pro · MKA)은 넣지 않습니다.
// 두 번 세지 않으려는 것이고, 발표 값이 독립 측정과 다르기도 합니다(Terminal-Bench Science: Anthropic 표는 Fable 5.2 74.6 · Sonnet 5.6 74.9, Vals AI 는 60.0 · 55.7). Elo 처럼 비율로 견줄 수 없는 점수와 의료 · 법률 · 로봇 같은 한 분야 시험도 뺍니다.
// 점수는 발표의 가장 높은 추론 설정 값이고, scores 의 이름은 정확한 모델 id 입니다. 옛 판의 점수를 새 판 것으로 쓰지 않습니다.
// 줄마다 한 회사가 같은 조건으로 잰 값입니다. 같은 시험이라도 발표마다 조건이 달라 줄을 합치지 않습니다. 회사마다 평균한 뒤 회사끼리 평균합니다(회사 하나가 한 표).
// 원문의 표 · 그래프 자료에서 2026-12-30 에 확인했습니다. Gemini 4 Carbon 카드(GPT-6 Astra · Fable 5.1 과 견줌)와 GPT-6 Sol · Luna 발표(Opus 5 · Fable 5.1 과 견줌)는 지금 판끼리 견준 줄이 없고, GPT-6.3 Astra 발표는 모두 독립 기관이 잰 시험이라 넣지 않았습니다.
const PAGES = {
  opus56: { by: "claude", at: "2026-12-21", url: "https://www.anthropic.com/claude-opus-5-6-and-sonnet-5-6" },
  fable52: { by: "claude", at: "2026-11-09", url: "https://www.anthropic.com/claude-fable-and-mythos-5-2" },
  haiku55: { by: "claude", at: "2026-10-07", url: "https://www.anthropic.com/claude-haiku-5-5" },
  sol62: { by: "codex", at: "2026-11-17", url: "https://openai.com/index/introducing-gpt-6-2-astra-sol/" },
  terra61: { by: "codex", at: "2026-10-26", url: "https://openai.com/index/introducing-gpt-6-1-terra/" },
  helium: { by: "antigravity", at: "2026-12", url: "https://deepmind.google/models/model-cards/gemini-helium/" },
  neon: { by: "antigravity", at: "2026-11", url: "https://deepmind.google/models/model-cards/gemini-4-neon/" },
};
const said = (page, test, axes, scores) => ({ ...PAGES[page], test, axes, scores });
export const ANNOUNCED = [
  said("opus56", "BenchCAD", ["image"], { "claude-opus-5-6": 91.4, "claude-sonnet-5-6": 82, "claude-opus-5-5": 65.3, "claude-sonnet-5-5": 60.9, "claude-fable-5-2": 83.5, "gpt-6.2-sol": 73.1 }),
  said("fable52", "FrontierSWE", ["agent"], { "claude-fable-5-2": 69.9, "claude-opus-5-5": 62.3, "gemini-4-carbon": 61.2 }),
  said("fable52", "OSWorld 2.1", ["agent"], { "claude-fable-5-2": 89.3, "claude-opus-5-5": 87.2, "gemini-4-carbon": 81.5 }),
  said("fable52", "Chartography", ["image"], { "claude-fable-5-2": 73.4, "claude-opus-5-5": 64.4, "gemini-4-carbon": 72.5 }),
  said("haiku55", "OSWorld 2.1", ["agent"], { "claude-haiku-5-5": 72.4, "gpt-6-luna": 48.9, "claude-sonnet-5-5": 83.9 }),
  said("haiku55", "Chartography", ["image"], { "claude-haiku-5-5": 46.4, "gpt-6-luna": 29.1, "claude-sonnet-5-5": 61.6 }),
  said("sol62", "Agents' Last Exam", ["agent"], { "gpt-6.2-sol": 73, "claude-opus-5-5": 71.6, "claude-fable-5-2": 72.8, "gemini-4-carbon": 77.4 }),
  said("sol62", "GDPval", ["reason"], { "gpt-6.2-sol": 46.9, "claude-opus-5-5": 43.5, "claude-fable-5-2": 44.8, "gemini-4-carbon": 48.8 }),
  said("terra61", "OSWorld 2.1", ["agent"], { "gpt-6.1-terra": 74.2, "gpt-6-luna": 55.5, "claude-sonnet-5-5": 83.9 }),
  said("helium", "SWE-sweep", ["agent"], { "gemini-helium": 9.1, "gemini-4-hydrogen": 5.3, "gpt-6.1-terra": 6.2, "claude-sonnet-5-5": 6.1 }),
  said("helium", "Agents' Last Exam", ["agent"], { "gemini-helium": 74.3, "gemini-4-hydrogen": 67.3, "gpt-6.1-terra": 65, "claude-sonnet-5-5": 68.8 }),
  said("helium", "HLE-Diamond", ["reason"], { "gemini-helium": 64.7, "gemini-4-hydrogen": 58.8, "gpt-6.1-terra": 47.3, "claude-sonnet-5-5": 53.3 }),
  said("neon", "SWE-sweep", ["agent"], { "gemini-4-neon": 12.8, "claude-opus-5-5": 3.6, "gpt-6.2-sol": 11.6 }),
  said("neon", "Agents' Last Exam", ["agent"], { "gemini-4-neon": 75.8, "claude-opus-5-5": 71.6, "gpt-6.2-sol": 73 }),
  said("neon", "Chartography", ["image"], { "gemini-4-neon": 73.5, "claude-opus-5-5": 66.3, "gpt-6.2-sol": 75.1 }),
  said("neon", "RiemannBench", ["reason"], { "gemini-4-neon": 84, "claude-opus-5-5": 80, "gpt-6.2-sol": 80 }),
  said("neon", "HLE-Diamond", ["reason"], { "gemini-4-neon": 71.3, "claude-opus-5-5": 67.9, "gpt-6.2-sol": 64 }),
];

// 위 독립 수치와 회사 발표를 읽은 요약입니다. 수치가 바뀌면 같이 고칩니다.
export const FINDINGS = [
  "Top tier: Fable 5.2 (intelligence 62) and GPT-6.3 Astra (61) are almost equal, and Astra's cost per task is about a quarter ($8.06 vs $32.63). On this index Opus 5.6 in the Standard tier (65) is higher than both.",
  "Standard tier: Opus 5.6 (65 at its highest setting, 59 at medium) is higher than GPT-6.2 Sol (54, 48). Sol's cost per task is about a tenth at the highest setting ($1.14 vs $11.56) and about a third at medium ($0.47 vs $1.62).",
  "Terminal agent coding (Terminal-Bench 4.1) is highest for Opus 5.6 (73.2%), then GPT-6.3 Astra · Gemini 4 Carbon (66.2%) and Gemini 4 Neon (65.2%); Sonnet 5.6 is 62.6%, and Fable 5.2 · Gemini Helium are 61.6%. For coding pieces you delegate, look first at whichever of these you can use.",
  "For image understanding OpenAI recommends terra, but on independent figures Gemini 4 Carbon (MMMU-Pro 89) and Astra · Gemini 4 Argon (88) are higher than terra (85). On science figures (VIALS-AA) Gemini 4 Neon (71), Astra (70) and Fable 5.2 · Sonnet 5.6 (69) lead terra (63). terra's advantage is its low price.",
  "Gemini: Google recommends Carbon for the hardest work, but Neon (59, xhigh) has a higher intelligence index than Carbon (55) and a lower cost per task ($7.52 vs $8.80).",
  "Gemini Helium takes Hydrogen's place at the same price: 55 vs 50 at xhigh and 40 vs 36 at medium, at 234 tokens per second. Its xhigh index is close to GPT-6.2 Sol's highest (54), but it is lower than Hydrogen on FrontierCode at medium (23.8% vs 31.5%) and makes up answers more often (18% vs 9% at xhigh), so use high or xhigh for coding and check facts.",
  "Mini tier: Haiku 5.5 is higher than GPT-6 Luna on intelligence (34 vs 24), coding (33.3% vs 12.6%) and speed (257 vs 141), and Luna's cost per task is about an eighth ($0.27 vs $2.28).",
  "Two independent organisations ran Terminal-Bench 4.1. They agree within about 6 points for every model (Opus 5.6 73.2% and 67.2%, Sonnet 5.6 62.6% and 62.6%, GPT-6.2 Sol 60.1% and 58.1%) except Gemini Helium (61.6% at Artificial Analysis, 47.0% at Vals AI), so check Helium's coding work more closely.",
  "AutomationBench (business work across apps, scored by its author Zapier) is highest for Gemini 4 Neon (71%), then Opus 5.6 (63%), Gemini Helium (52%) and Sonnet 5.6 (50%); GPT-6.1 Terra is 24%, Haiku 5.5 6% and GPT-6 Luna 5%.",
  "Company tables can be higher than independent runs: Anthropic's table gives Fable 5.2 74.6% and Sonnet 5.6 74.9% on Terminal-Bench Science, while Vals AI measured 60.0% and 55.7%. So a test an independent organisation has run is never taken from a company table.",
  "Company announcements also compare rivals on tests nobody else has run. They count half as much as the independent figures, half again when the announcer's own model wins, and half again when only one company made the comparison. Between current versions: Fable 5.2 beat Gemini 4 Carbon on FrontierSWE (69.9% vs 61.2%) and OSWorld 2.1 (89.3% vs 81.5%) in Anthropic's table, but lost on Agents' Last Exam (72.8% vs 77.4%) and GDPval (44.8% vs 48.8%) in OpenAI's; Haiku 5.5 beat GPT-6 Luna on OSWorld 2.1 (72.4% vs 48.9%) in Anthropic's.",
];

// HERDR 한국어 판: 회사에 따라 아예 할 수 없는 일입니다. 순위는 어느 회사나 할 수 있는 일만 견주므로, 이 일은 순위에 넣지 않고 할 수 있는 회사로 보냅니다(turnlog.js 의 MEDIA_ALIAS).
// 근거: Claude 는 그림을 읽기만 하고 만들지 못합니다(platform.claude.com/docs/en/build-with-claude/vision), 영상 · 소리 입력도 모델 안내에 없습니다.
// OpenAI 에서 영상 · 소리를 읽는 모델은 GPT-6.3 Astra 뿐이고(developers.openai.com/api/docs/guides/audio-understanding · tools-video-understanding) Codex CLI 는 그림만 첨부합니다(codex --image).
// Codex 는 $imagegen 으로 그림을 만듭니다(developers.openai.com/codex/image-generation). Gemini 는 그림 · 영상 · 소리를 모두 읽습니다(ai.google.dev/gemini-api/docs/models/gemini-helium). 2026-12-30 확인.
export const ABILITIES = [
  "Making or editing pictures goes to Codex ($imagegen) or Antigravity. Claude reads pictures but cannot make them.",
  "Watching video or listening to audio goes to Antigravity (Gemini). The other CLIs take still pictures only, so hand them captured frames or a transcript.",
];

// 정확한 모델 id 별 API 단가입니다(100만 토큰당 달러, 2026-12-17 각 회사 가격 문서에서 확인, Gemini Helium 은 2026-12-23 발표 글).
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
  "gemini-helium": { in: 1.5, out: 7.5, read: 0.075, write: 1.5 },
  "gemini-4-hydrogen": { in: 1.5, out: 7.5, read: 0.075, write: 1.5 },
  "gemini-3.5-flash-lite": { in: 0.3, out: 2.5, read: 0.03, write: 0.3 },
};

// 우리가 같은 일을 시켜 본 실측입니다. 모델 · 일 · 결과 · 언제 · 어디서를 적습니다.
// 우리가 같은 일을 시켜 본 실측은 컴퓨터마다 다르고 사내 · 고객 일이 들어가므로 레포에 두지 않습니다.
// 각자 ~/.config/herdr-core/measured.json([{ "kind": "codex", "model": "gpt-6.2-sol", "text": "…" }])에 적으면 roster.js 가 안내에 붙입니다.
export const MEASURED = [];

// 대신하는 모델(STRENGTHS 의 replaces)이 같이 있으면 옛 모델을 뺍니다. idOf 는 항목에서 모델 id 를 꺼내는 함수입니다.
export const dropReplaced = (list, idOf) => list.filter(x => !STRENGTHS.some(s => s.replaces && s.kind === x.kind && s.replaces === idOf(x)
  && list.some(o => o.kind === s.kind && idOf(o) === s.model)));

// 목록에 있어도 일부러 순위에 넣지 않는 모델입니다. 손댈 것이 없으므로 "등급을 몰라 빠진 모델" 로 알리지 않습니다(roster.js 의 unknownModels).
// - Antigravity 가 함께 파는 다른 회사 모델(지금은 Claude): 그 회사 CLI 로 부르고, 한도도 Gemini 와 따로입니다.
// - Orchestrator: 새 모델이 아니라 Neon · Carbon 이 계획하고 Helium 이 고치는 묶음이라, 그 모델들과 겹칩니다.
// ~/.config/herdr-core/strengths.json 에 계열과 등급을 적으면 후보가 됩니다.
const UNRANKED = { antigravity: /^(claude-|gpt-|gemini-pro-orchestrator)/ };
export const isUnranked = (kind, id) => Boolean(UNRANKED[kind]?.test(id));

// 대화 탭의 모델 메뉴에 보일 모델입니다. 대신하는 모델이 같이 있는 옛 모델은 빼고, 지금 쓰는 모델(current)이면 남깁니다.
export function menuModels(kind, models, current) {
  const kept = new Set(dropReplaced(models.map(m => ({ kind, value: m.value })), m => m.value).map(m => m.value));
  return models.filter(m => kept.has(m.value) || m.value === current);
}

// 여러 회사 안내가 같은 말을 하는 고르는 요령입니다.
export const ADVICE = [
  "Before switching or splitting models, first check whether a lower reasoning level of the same model is enough (Anthropic cost · performance guide, OpenAI model selection guide).",
  "Compare two settings on the same input and keep the lightest one whose quality is enough (OpenAI model selection guide).",
];

// 맡긴 결과를 한 줄씩 남기는 파일입니다(`날짜 | 회사/모델/수준 | 축 | 맡긴 일 | 결과 | 이유`).
// turnlog.js 가 날짜 · 모델 · 축 · 결과와 이유 뒤의 지적 · 짝 칸만 읽어 축 · 등급마다 받아들임 비율로 씁니다. 맡긴 일 · 이유 글은 읽지 않습니다.
export const DELEGATION_LOG = "~/.config/herdr-core/delegations.log";

// HERDR 한국어 판: 앱 밖에서 위 STRENGTHS · BENCH · PRICES · ANNOUNCED 를 덮는 파일입니다. 앱을 새로 내지 않고 새 계열 · 새 판 · 수치 · 단가를 넣습니다.
// 꼴: { "strengths": [{ kind, model, tier, … }], "bench": [{ kind, id, … }], "prices": { "<id>": { in, out, … } }, "announced": [{ by, test, url, axes, scores }] }(항목마다 위 표와 같은 꼴).
// 같은 키(strengths 는 kind + model, bench 는 kind + id, prices 는 id)는 적은 칸만 바꾸고, 새 키는 추가합니다. 꼴이 틀린 항목은 건너뜁니다.
// roster.js 의 loadStrengths 가 1분마다 읽어 overrideTables 에 넘깁니다. 파일이 없거나 깨졌으면 내장 표 그대로입니다.
export const STRENGTHS_FILE = "~/.config/herdr-core/strengths.json";
const KINDS = ["claude", "codex", "antigravity"];
// 예전 판의 파일에는 구글 모델의 회사가 gemini 로 적혀 있어 antigravity 로 읽습니다.
export const companyKind = kind => (kind === "gemini" ? "antigravity" : kind);
// turnlog.js 의 TIERS name 과 같은 글자입니다.
const TIER_NAMES = ["Top tier", "Standard tier", "Light tier", "Mini tier"];
const BENCH_NUMBERS = ["task", "speed", "tb", "fc", "mmmu", "vials", "mka", "vtb", "ab", "vcm", "vibe", "vidx", "vsci", "vmm"];
const PRICE_NUMBERS = ["in", "out", "read", "write", "write1h"];
const BUILTIN = {
  strengths: STRENGTHS.map(x => ({ ...x })),
  bench: BENCH.map(x => ({ ...x })),
  prices: Object.fromEntries(Object.entries(PRICES).map(([k, v]) => [k, { ...v }])),
  announced: ANNOUNCED.map(x => ({ ...x, scores: { ...x.scores } })),
};
// turnlog.js 의 AXES id 와 같은 글자입니다. 표를 덮는 파일에 예전 id 인 code 로 적은 축은 agent(코딩)로 읽습니다.
const AXIS_IDS = ["agent", "image", "reason"];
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
    for (const k of ["tier", "replaces", "good", "note", "source"]) if (typeof x[k] === "string") row[k] = x[k];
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
  // 회사 발표 표는 회사 · 시험 · 주소가 같은 줄이면 적은 점수만 바꾸고, 아니면 줄을 추가합니다.
  const announced = BUILTIN.announced.map(x => ({ ...x, scores: { ...x.scores } }));
  for (const x of (Array.isArray(file.announced) ? file.announced : [])) {
    const by = companyKind(x?.by);
    if (!isObject(x) || !KINDS.includes(by) || typeof x.test !== "string" || !x.test || !isObject(x.scores)) continue;
    const row = announced.find(r => r.by === by && r.test === x.test && r.url === x.url);
    const axes = [...new Set((Array.isArray(x.axes) ? x.axes : row?.axes ?? []).map(a => (a === "code" ? "agent" : a)))].filter(a => AXIS_IDS.includes(a));
    const scores = Object.fromEntries(Object.entries(x.scores).filter(([, v]) => isNumber(v) && v >= 0));
    if (!axes.length || !Object.keys(scores).length) continue;
    if (row) Object.assign(row, { axes, scores: { ...row.scores, ...scores } });
    else announced.push({ by, at: typeof x.at === "string" ? x.at : "", url: typeof x.url === "string" ? x.url : "", test: x.test, axes, scores });
    taken++;
  }
  STRENGTHS.splice(0, STRENGTHS.length, ...strengths);
  ANNOUNCED.splice(0, ANNOUNCED.length, ...announced);
  BENCH.splice(0, BENCH.length, ...bench);
  for (const k of Object.keys(PRICES)) delete PRICES[k];
  Object.assign(PRICES, prices);
  return taken;
}
