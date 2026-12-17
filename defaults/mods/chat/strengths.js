// HERDR 한국어 판: 모델마다 근거가 있는 강점입니다. 대화 탭 에이전트가 맡길 모델을 고를 때 씁니다(roster.js 의 hcGuide).
// 근거는 두 가지만 적습니다: 그 회사의 공식 자료(모델 안내 · 가격 · 시스템 카드)와 우리가 같은 일을 시켜 본 실측.
// 모델 설명 한 줄만으로 강점을 정하지 않습니다. 이 표에 없는 모델은 그 CLI 가 알려 준 설명을 씁니다.
// 고칠 때는 확인한 날짜와 출처를 같이 적습니다. model 은 각 CLI 의 모델 목록에 나오는 값(roster.js 의 models[].value)입니다.

const ANTHROPIC = "Anthropic 모델 안내(platform.claude.com/docs/en/about-claude/models/overview), Claude API 스킬의 모델 표 2026-11-03 판";
const OPENAI = "OpenAI 모델 고르기 안내(developers.openai.com/api/docs/guides/model-selection) 2026-12-17 확인, 가격은 가격 페이지(developers.openai.com/api/docs/pricing)의 첫 표";
const GOOGLE = "Google Cloud 모델 고르기 안내(docs.cloud.google.com/gemini/platform/models/gemini/choosing-a-model) 2026-12-17 확인";

// 공식 자료에 적힌 강점입니다. tier 는 무거움 · 중간 · 가벼움 · 제일 가벼움 가운데 하나입니다.
export const STRENGTHS = [
  { kind: "claude", model: "fable", tier: "무거움", good: "가장 어려운 추론 · 오래 걸리는 에이전트 일", note: "추론 수준은 high 부터, 입력 · 출력 100만 토큰당 $8 · $40", source: ANTHROPIC },
  { kind: "claude", model: "opus", tier: "중간", good: "기본 모델, 일상 · 복잡한 일 전반", note: "기본 추론 수준 medium, $4 · $20", source: ANTHROPIC },
  { kind: "claude", model: "sonnet", tier: "가벼움", good: "일상 코딩 · 에이전트 일을 빠르게, 판단이 더 필요한 하위 작업", note: "에이전트 코딩은 medium 부터, $2 · $10", source: ANTHROPIC },
  { kind: "claude", model: "haiku", tier: "제일 가벼움", good: "빠른 답, 읽기 위주의 하위 작업", note: "$0.10 · $0.50", source: ANTHROPIC },
  { kind: "codex", model: "gpt-6.3-astra", tier: "무거움", good: "여러 서비스를 넘는 버그 추적, 목업으로 화면 만들기, 가설을 코드로 시험", note: "최대 24시간 이어 가는 추론(persistent), $8 · $40", source: OPENAI },
  { kind: "codex", model: "gpt-6.2-sol", tier: "중간", good: "코드 쓰고 시험하기, 문서 초안, 여러 단계 작업", note: "대부분은 sol medium 부터 시작하라고 함, $2 · $10", source: OPENAI },
  { kind: "codex", model: "gpt-6.1-terra", tier: "가벼움", good: "차트 · 스크린샷 같은 그림 해석, 데스크톱 앱 조작, 짧은 요약, 범위가 좁은 버그", note: "$1 · $5", source: OPENAI },
  { kind: "codex", model: "gpt-6-luna", tier: "제일 가벼움", good: "작은 반복 일, 파일 작은 수정, 필드 뽑기, 분류", note: "$0.10 · $0.50", source: OPENAI },
  { kind: "gemini", model: "gemini-4-carbon", tier: "무거움", good: "가장 어려운 장기 엔지니어링 · 금융 · 법률 · 과학 연구, 깊이가 속도보다 중요할 때", note: "기본 생각 수준 medium(low · high 도 됨)", source: GOOGLE },
  { kind: "gemini", model: "gemini-4-neon", tier: "중간", good: "복잡한 코딩 · 분석 추론 · 에이전트 일, 응답이 빨라야 할 때. 복잡한 일은 여기서 시작", note: "기본 생각 수준 high(xhigh 까지), 입력 · 출력 $3 · $15", source: GOOGLE },
  { kind: "gemini", model: "gemini-4-argon", tier: "중간", good: "깊은 추론을 지역 · 판 유지 조건으로 쓸 때", note: "", source: GOOGLE },
  { kind: "gemini", model: "gemini-4-hydrogen", tier: "가벼움", good: "빠른 일상 코딩 · 도구 사용 · 하위 작업자", note: "$1.50 · $7.50(Artificial Analysis 표기)", source: GOOGLE },
  { kind: "gemini", model: "gemini-3.5-flash-lite", tier: "제일 가벼움", good: "많은 양의 분류 · 라우팅 · 뽑기, 가벼운 하위 작업자", note: "", source: GOOGLE },
];

// 독립 기관이 같은 시험으로 잰 수치입니다(Artificial Analysis, artificialanalysis.ai/models/<모델>, 2026-12-17 확인).
// 지능은 지능 지수의 가장 높은 추론 설정과 medium, 과제 · 속도는 가장 높은 설정의 지능 지수 과제당 비용 · 초당 출력 토큰입니다.
// 가장 높은 설정은 Claude · OpenAI 는 max, Gemini 는 Neon · Hydrogen xhigh, Carbon · Argon high 입니다(Astra 의 코딩은 persistent).
// 코딩은 Terminal-Bench 4.1(터미널 에이전트 코딩) · FrontierCode-AA 2.0, 그림은 MMMU-Pro · VIALS-AA(과학 그림 추론) · MKA(여러 매체 업무)입니다.
// Gemini 의 MMMU-Pro 는 medium 값입니다. 페이지에 없는 값은 null 입니다. model 은 CLI 목록의 값(Claude 는 별칭), id 는 정확한 모델 id 입니다.
export const BENCH_CHECKED = "2026-12-17";
export const BENCH = [
  { kind: "claude", model: "fable", id: "claude-fable-5-2", iq: [65, 56], task: 26.54, speed: 108, tb: 61.6, fc: 48.8, mmmu: null, vials: 67, mka: 57 },
  { kind: "claude", model: "opus", id: "claude-opus-5-5", iq: [59, 48], task: 10.04, speed: 113, tb: 59.1, fc: 46.9, mmmu: 88, vials: 61, mka: 53 },
  { kind: "claude", model: "sonnet", id: "claude-sonnet-5-5", iq: [55, 31], task: 10.02, speed: 146, tb: 65.2, fc: 41.9, mmmu: null, vials: 60, mka: 52 },
  { kind: "claude", model: "haiku", id: "claude-haiku-5-5", iq: [37, 25], task: 1.87, speed: 255, tb: 33.3, fc: 34.9, mmmu: null, vials: 49, mka: 41 },
  { kind: "codex", model: "gpt-6.3-astra", id: "gpt-6.3-astra", iq: [64, 57], task: 6.13, speed: 60, tb: 63.6, fc: 48.1, mmmu: 88, vials: null, mka: 56 },
  { kind: "codex", model: "gpt-6.2-sol", id: "gpt-6.2-sol", iq: [57, 52], task: 1.01, speed: 67, tb: 60.1, fc: 44.4, mmmu: null, vials: 63, mka: null },
  { kind: "codex", model: "gpt-6.1-terra", id: "gpt-6.1-terra", iq: [51, 38], task: 0.96, speed: 59, tb: 56.6, fc: 42.1, mmmu: 85, vials: 60, mka: 44 },
  { kind: "codex", model: "gpt-6-luna", id: "gpt-6-luna", iq: [28, 18], task: 0.20, speed: 148, tb: 12.6, fc: 25.2, mmmu: 80, vials: 27, mka: 37 },
  { kind: "gemini", model: "gemini-4-neon", id: "gemini-4-neon", iq: [62, 55], task: 6.44, speed: 119, tb: 65.2, fc: 44.4, mmmu: null, vials: null, mka: 56 },
  { kind: "gemini", model: "gemini-4-carbon", id: "gemini-4-carbon", iq: [60, 58], task: 7.76, speed: 84, tb: 66.2, fc: 40.6, mmmu: 89, vials: 64, mka: 54 },
  { kind: "gemini", model: "gemini-4-hydrogen", id: "gemini-4-hydrogen", iq: [54, 41], task: 3.16, speed: 195, tb: 55.1, fc: 39.0, mmmu: null, vials: null, mka: null },
  { kind: "gemini", model: "gemini-4-argon", id: "gemini-4-argon", iq: [51, 48], task: 7.06, speed: 79, tb: 58.1, fc: 25.7, mmmu: 88, vials: 60, mka: 51 },
];

// 위 독립 수치와 회사 발표를 읽은 요약입니다. 수치가 바뀌면 같이 고칩니다.
export const FINDINGS = [
  "무거움: Fable 5.2(지능 65)와 GPT-6.3 Astra(64)가 거의 같고, 과제당 비용은 Astra 가 약 4분의 1입니다. 그림 · 여러 매체 업무는 Fable 이 조금 높습니다.",
  "중간: 기본 추론(medium)에서는 GPT-6.2 Sol(52)이 Opus 5.5(48)보다 높고 과제당 비용은 약 10분의 1입니다. 출력 속도는 Opus 가 빠릅니다(113 대 67).",
  "터미널 에이전트 코딩(Terminal-Bench 4.1)은 Gemini 4 Carbon(66.2%), Sonnet 5.5 · Gemini 4 Neon(65.2%)이 가장 높습니다. 나눠 맡기는 코딩 조각은 이 셋 가운데 쓸 수 있는 모델을 먼저 봅니다.",
  "그림 이해는 OpenAI 가 terra 를 권하지만 독립 수치로는 Gemini 4 Carbon(MMMU-Pro 89), Opus 5.5 · Astra · Gemini 4 Argon(88)이 terra(85)보다 높고, 과학 그림 추론(VIALS-AA)은 Sonnet 과 terra 가 같습니다(60). terra 의 장점은 싼 값입니다.",
  "Gemini 4: Google 은 Carbon 을 가장 어려운 일에 권하지만 지능 지수는 Neon(62, xhigh)이 Carbon(60)보다 높고 과제당 비용도 낮습니다($6.44 대 $7.76). Hydrogen 은 초당 195토큰으로 빠르고 지수 54(xhigh)로 Sonnet 5.5(55)와 비슷합니다.",
  "제일 가벼움: Haiku 5.5 가 GPT-6 Luna 보다 지능(37 대 28) · 코딩(33.3% 대 12.6%) · 속도(255 대 148) 모두 높고, Luna 는 과제당 비용이 약 9분의 1입니다.",
  "회사 발표(같은 조건이 아님): OpenAI 는 Terminal-Bench 4.1 에서 Astra 67.3%, Fable 5.2 · Opus 5.5 65.8% 라고 했고(openai.com/index/introducing-gpt-6-3-astra), Anthropic 은 OSWorld 2.1 일부 과제에서 Fable 5.2 89.3%, Opus 5.5 87.2% 라고 했습니다(anthropic.com/claude-fable-and-mythos-5-2).",
];

// 정확한 모델 id 별 API 단가입니다(100만 토큰당 달러, 2026-12-17 각 회사 가격 문서에서 확인).
// in · out: 입력 · 출력, read: 캐시 읽기, write: 캐시 쓰기(Claude 는 5분 캐시), write1h: Claude 1시간 캐시 쓰기.
// 캐시 읽기 배율은 모델마다 다릅니다(Opus · Sonnet 5.5 는 0.05배, Fable 5.2 는 0.025배, Haiku 5.5 · GPT-6 Luna 는 0.1배, 그 밖은 0.05배).
// OpenAI · Google 은 캐시 쓰기에 웃돈이 없어 write 를 입력 단가로 둡니다(Google 은 2027-01-12 부터 1.25배라고 적음).
// Claude Haiku 5.5 의 10만 토큰 넘는 요청 단가 · Gemini 4 Argon 은 넣지 않았습니다(Argon 은 가격 문서에서 확인 못 함).
// 턴 기록의 환산 금액(turnlog.js 의 costOf)을 볼 때 계산합니다. 앞으로 고를 모델을 견주는 값이라 지난 기록도 지금 단가로 다시 셉니다.
// 출처: https://platform.claude.com/docs/en/about-claude/pricing, https://developers.openai.com/api/docs/pricing, https://aistudio.google.com/docs/pricing
export const PRICES = {
  "claude-fable-5-2": { in: 8, out: 40, read: 0.2, write: 10, write1h: 16 },
  "claude-opus-5-5": { in: 4, out: 20, read: 0.2, write: 5, write1h: 8 },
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
export const MEASURED = [
  { kind: "codex", model: "gpt-6.1-terra", text: "번역(추론 low): 줄마다 2.0~3.3초, 로컬 Gemma 를 예비로 두고 GPT 를 먼저 씀(2026-12-14, 내부 시험)" },
  { kind: "codex", model: "gpt-6-luna", text: "질문 분류 · 짧은 글 · 근거 검사(GPT-6 Luna, 추론 medium): 근거 없는 답 0/85, 출력 길이 제한을 두면 추론이 다 써서 빈 답이 남(2026-11-27, 내부 시험)" },
  { kind: "codex", model: "gpt-6.2-sol", text: "답 다시 쓰기는 GPT-6 Sol(low) 유지: Luna 로 바꿔도 10초를 못 줄임(2026-11-27, 내부 시험, 이전 판 Sol 기준)" },
];

// 여러 회사 안내가 같은 말을 하는 고르는 요령입니다.
export const ADVICE = [
  "모델을 바꾸거나 나누기 전에, 같은 모델의 낮은 추론 수준으로 충분한지 먼저 봅니다(Anthropic 비용 · 성능 안내, OpenAI 모델 고르기 안내).",
  "같은 입력으로 두 설정을 견줘 품질을 채우는 가장 가벼운 설정을 남깁니다(OpenAI 모델 고르기 안내).",
];

// 맡긴 결과를 한 줄씩 남기는 파일입니다(`날짜 | 회사/모델/수준 | 축 | 맡긴 일 | 결과 | 이유`).
// turnlog.js 가 날짜 · 모델 · 축 · 결과만 읽어 축 · 등급마다 받아들임 비율로 씁니다. 맡긴 일 · 이유 글은 읽지 않습니다.
export const DELEGATION_LOG = "~/.config/herdr-core/delegations.log";
