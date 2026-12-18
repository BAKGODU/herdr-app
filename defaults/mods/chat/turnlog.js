// HERDR 한국어 판: 대화 탭의 턴 기록과 에이전트가 남긴 맡긴 결과를 읽어, 성능 축 · 등급마다 맡길 모델을 고릅니다.
// 쓰는 곳: 대화 탭(main.js 가 기록, roster.js 가 순위 파일 · 안내), 왼쪽 메뉴 모델 탭(sheet-side/models.js), 설정 › 모델(frame/settings/pages/models.js).
//
// 턴 기록: 턴이 끝날 때마다 앱 폴더의 data/chat/turns/<UTC 날짜>.jsonl 에 한 줄을 덧붙입니다.
// 하루 파일에 셸의 >> 로 덧붙여, 여러 대화 탭이 동시에 써도 줄이 섞이거나 사라지지 않습니다. RETAIN_DAYS 가 지난 파일은 지웁니다.
// 셸(sh)이 없는 곳(윈도우)에서는 앱의 파일 기능(readTextFile · writeTextFile)으로 읽고 다시 씁니다(runShell 아래 설명).
// 질문 · 답 글은 남기지 않고 아래 값만 남깁니다. 설정 › 모델에서 기록을 끌 수 있습니다(공유 값 chat.turnlog-off).
// - 누가: 에이전트 · 정확한 모델 id(턴을 시작할 때의 모델, 에이전트가 실제로 돈 모델을 알리면 그 값) · 추론 수준
// - 얼마나: 입력(캐시 안 된 것) · 캐시 읽기 · 캐시 쓰기 · 출력 · 추론 토큰, 걸린 시간과 그중 승인 · 질문을 기다린 시간
// - 어떻게 끝났나: END 의 값. 되감기와 늦게 알려진 끝 상태는 그 턴 id 로 따로 한 줄(event: rewind · amend)
// - 무슨 일: 성능 축(AXES)과 그 근거 신호
//
// 맡긴 결과: 에이전트가 DELEGATION_LOG 에 `날짜 | 회사/모델/수준 | 축 | 맡긴 일 | 결과 | 이유` 로 남긴 줄에서 날짜 · 모델 · 축 · 결과만 읽습니다.
//
// 고르기: 같은 등급 안의 모델끼리만 견줍니다.
// - 탐색: 등급마다, 모델별 맡긴 결과가 축과 상관없이 EXPLORE_DELEGATIONS 건이 될 때까지 가장 적게 맡긴 모델에 돌아가며 맡깁니다.
//   축 × 등급 칸마다 따로 채우면 16칸 × 후보 × 건수가 필요해 드문 칸은 끝나지 않아, 탐색은 등급 단위(4등급 × 후보 × 건수)로 셉니다.
// - 그 뒤 축 칸마다: 그 칸의 후보가 모두 그 축 결과 MIN_DELEGATIONS 건 이상이면 그 축 기록(basis "axis"), 아니면 그 등급의 모든 축 기록(basis "tier")으로
//   받아들임 비율(표본이 적으면 낮춰 봄) > 턴 안정성 > 환산 금액 > 그 축의 공개 수치 > 걸린 시간 순입니다.
//   EXPLORE_EVERY 번에 한 번은 2위에 맡겨, 판이 바뀌거나 패치로 달라진 것을 봅니다.
import { appHome, exec, home, readTextFile, writeTextFile } from "herdr";
import { BENCH, BENCH_CHECKED, DELEGATION_LOG, PRICES, STRENGTHS } from "./strengths.js";

const DAY = 86400000;

// 성능 축입니다. metrics 는 그 축의 공개 지표(strengths.js 의 BENCH 열)이고, 여럿이면 맞춰 합칩니다(publicScore).
export const AXES = [
  { id: "agent", name: "Agent coding", ko: "에이전트 코딩", metrics: ["tb"] },
  { id: "code", name: "Code writing", ko: "코드 작성", metrics: ["fc", "tb"] },
  { id: "image", name: "Image understanding", ko: "그림 이해", metrics: ["mmmu", "vials", "mka"] },
  { id: "reason", name: "Reasoning", ko: "추론 · 판단", metrics: ["iq"] },
];
export const METRICS = { tb: "Terminal-Bench 4.1", fc: "FrontierCode", mmmu: "MMMU-Pro", vials: "VIALS", mka: "MKA", iq: "Intelligence index" };
// 등급입니다. 모델의 등급은 strengths.js 의 STRENGTHS 에서 계열로 찾습니다(새 판도 같은 계열이면 같은 등급).
export const TIERS = [
  { id: "heavy", ko: "최상위" },
  { id: "medium", ko: "표준" },
  { id: "light", ko: "경량" },
  { id: "lightest", ko: "초경량" },
];
// 턴이 끝난 상태입니다. 안정성에는 ok(되감지 않은 것)만 성공으로 세고, stopped(사용자가 멈춤)는 빼고, 나머지는 실패로 셉니다.
// limit: 토큰 · 턴 · 사용량 한도, refused: 모델이 거절, error: 요청 · 턴 오류, exited: 프로세스가 끝남.
export const END = ["ok", "stopped", "limit", "refused", "error", "exited"];
// 맡긴 결과의 값입니다.
export const OUTCOMES = [["받아들임", 1], ["고쳐 씀", 0.5], ["버림", 0]];
// 축 칸의 모델이 모두 그 축 맡긴 결과를 이만큼 가지면 그 축 기록으로 고릅니다. 받아들임 비율도 이만큼부터 봅니다.
export const MIN_DELEGATIONS = 5;
// 등급마다 모델별 맡긴 결과(축과 상관없이)가 이만큼 쌓이면 그 등급의 탐색을 마칩니다.
// 10건이면 모두 받아들였을 때 하한이 72%(5건은 57%)라 받아들임 90% 와 60% 를 가를 수 있고, 4등급 × 후보 2개면 합 80건입니다.
export const EXPLORE_DELEGATIONS = 10;
// 턴 안정성은 판정한 턴이 이만큼 있어야 봅니다.
export const MIN_TURNS = 10;
// 탐색을 마친 칸에서 이만큼 맡길 때마다 한 번은 2위에 맡깁니다.
export const EXPLORE_EVERY = 10;
// 공개 수치가 이만큼 지나면 다시 확인하라고 알립니다(일).
export const STALE_DAYS = 60;
// 판정은 최근 이만큼의 기록만 씁니다(일).
export const WINDOW_DAYS = 90;
// 최근 이만큼(일)과 그 전을 같은 추론 수준끼리 견줘, 비율이 SHIFT_POINTS %p 이상 달라지면 "최근 달라짐" 으로 보고 최근만 씁니다.
export const RECENT_DAYS = 30;
export const SHIFT_POINTS = 15;
// 기록 파일을 두는 기간입니다(일).
export const RETAIN_DAYS = 180;

const EDIT = new Set(["Write", "Edit", "Delete", "Move"]);
const READ = new Set(["Read", "Find files", "Search"]);
const WEB = new Set(["Web search", "Fetch page", "Fetch"]);
const IMAGE = /\.(png|jpe?g|gif|webp|heic)$/i;
// 읽기만 하는 셸 명령입니다(파이프 · && 로 이은 조각이 모두 이것이면 읽기로 셈).
const READ_CMD = /^(?:cd\s+\S+$|cat|head|tail|less|ls|find|fd|rg|grep|ag|wc|tree|stat|file|du|jq|nl|sort|uniq|sed\s+-n|git\s+(?:log|show|diff|status|blame|grep|ls-files|rev-parse|branch)|hc\s+(?:read|ls|wait|--skill))\b/;
// 파일을 바꾸는 셸 명령입니다(제자리 고치기 · apply_patch · tee · 파일로 내보내기, /dev/ · &숫자 로 보내는 것은 뺌).
const WRITE_CMD = /\b(?:sed|perl)\s+-[a-zA-Z]*i|\bapply_patch\b|\btee\s|(?:^|[^0-9&>])>>?\s*(?!&|\/dev\/)[\w.~/-]/;

// 셸 명령 하나가 읽기 · 고치기 · 실행 가운데 무엇인지입니다. actions 는 Codex 가 나눠 알려 준 종류(read · listFiles · search · unknown)입니다.
export function shellKind(command, actions = []) {
  const cmd = String(command ?? "");
  if (WRITE_CMD.test(cmd)) return "edit";
  if (actions.length && actions.every(a => a === "read" || a === "listFiles" || a === "search")) return "read";
  const parts = cmd.split(/&&|\|\||;|\||\n/).map(s => s.trim()).filter(Boolean);
  return parts.length && parts.every(p => READ_CMD.test(p)) ? "read" : "run";
}

// 셸 명령이 실제로 다른 에이전트를 띄우는 `hc run` 인지 봅니다(맡김 수).
// 파일 내용을 담은 부분(<<'EOF' 아래 · 같은 끝 표시 줄까지)은 빼고, 명령 조각(줄 · && · || · ; · | 로 나눔)의 맨 앞에서 hc run 을 부르며
// 띄우는 것이 에이전트(claude · codex · gemini, 역할 템플릿 <에이전트>-review · -work · reviewer · worker)일 때만 셉니다. --help 는 빼고 셉니다.
// 글 안에 "hc run" 이 들어 있을 뿐인 명령(파일 쓰기 · 문서 고치기 · 커밋 메시지)을 맡김으로 세지 않으려는 것입니다.
export function launchesAgent(command) {
  const lines = String(command ?? "").split("\n");
  const kept = [];
  let until = null;
  for (const line of lines) {
    if (until) {
      if (line.trim() === until) until = null;
      continue;
    }
    kept.push(line);
    const m = line.match(/<<-?\s*(['"]?)([A-Za-z_][\w]*)\1/);
    if (m) until = m[2];
  }
  return kept.join("\n").split(/&&|\|\||;|\||\n/).some(part => {
    const m = part.trim().match(/^(?:\S*[\\/])?hc(?:\.exe)?\s+run\b(.*)$/);
    return Boolean(m) && !/(^|\s)(--help|-h)(\s|$)/.test(m[1]) && /\b(claude|codex|gemini|reviewer|worker)\b|-(review|work|work-wt)\b/.test(m[1]);
  });
}

// 도구 항목의 셸 명령 전문입니다. 어댑터가 command 를 주면 그 값(Gemini 는 detail 이 JSON), 없으면 ```bash 로 감싼 detail, 그것도 없으면 첫 줄입니다.
const commandOf = e => String(e.command || e.detail || e.target || "").replace(/^```\w*\n?/, "").replace(/\n?```\s*$/, "");

// 한 턴의 신호를 셉니다. users: 그 턴에 실제로 보낸 사용자 글(시작한 글과 턴 중에 보탠 글), items: 그 턴에 생긴 항목.
// 거부된 도구는 세지 않고, 실패 · 중간에 멈춘 편집은 편집으로 세지 않습니다. 읽기만 하는 셸 명령은 읽기, 파일을 바꾸는 셸 명령은 편집으로 셉니다.
export function signalsOf(users, items) {
  const s = { shell: 0, edits: 0, reads: 0, web: 0, images: 0, delegated: 0 };
  for (const u of users ?? []) {
    s.images += (u?.images?.length ?? 0) + (u?.pictures ?? 0) + (u?.files ?? []).filter(f => IMAGE.test(f?.path ?? f ?? "")).length;
  }
  for (const e of items ?? []) {
    if (e?.kind !== "tool" || e.status === "denied") continue;
    const failed = e.status === "error" || e.status === "stopped";
    if (e.verb === "Run") {
      const cmd = commandOf(e);
      if (launchesAgent(cmd)) s.delegated += 1;
      else {
        const k = shellKind(cmd, e.actions ?? []);
        if (k === "read") s.reads += 1;
        else if (k === "edit") s.edits += failed ? 0 : 1;
        else s.shell += 1;
      }
    } else if (EDIT.has(e.verb)) s.edits += failed ? 0 : 1;
    else if (READ.has(e.verb)) s.reads += 1;
    else if (WEB.has(e.verb)) s.web += 1;
    else if (e.verb === "Agent") s.delegated += 1;
  }
  return s;
}

// 신호로 성능 축을 정합니다. 고치고 실행까지 했으면 에이전트 코딩, 고치기만 했으면 코드 작성,
// 고치지 않고 그림을 다뤘으면 그림 이해, 그 밖은 추론 · 판단입니다(버그 스크린샷을 붙여 고친 턴은 코딩으로 셈).
export function axisOf(s) {
  if (s.edits > 0) return s.shell > 0 ? "agent" : "code";
  if (s.images > 0) return "image";
  return "reason";
}

// 모델 id 를 계열 · 판으로 나눕니다(claude-opus-5-5 → opus · 5.5, gpt-6.2-sol → sol · 6.2, gemini-4-neon → neon · 4).
// 별칭(opus · default · auto)처럼 판이 없으면 판은 null 이고, 판정에 쓰지 않습니다.
export function familyOf(id) {
  const s = String(id ?? "");
  let m = s.match(/^claude-([a-z]+)-(\d+(?:-\d+)?)/);
  if (m) return { family: m[1], version: m[2].replace("-", ".") };
  m = s.match(/^gpt-([\d.]+)-([a-z]+)/);
  if (m) return { family: m[2], version: m[1] };
  m = s.match(/^gemini-([\d.]+)-(.+)$/);
  if (m) return { family: m[2], version: m[1] };
  return { family: s || "default", version: null };
}

// 판 a 가 b 보다 새것인지입니다(5.5 > 5, 6.10 > 6.9).
export function newer(a, b) {
  const pa = String(a ?? "0").split(".").map(Number), pb = String(b ?? "0").split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  }
  return false;
}

// STRENGTHS 의 모델 이름(fable · gpt-6.2-sol · gemini-4-neon)을 계열로 바꿔 등급을 찾습니다.
const TIER_BY_KO = Object.fromEntries(TIERS.map(t => [t.ko, t.id]));
const TIER_BY_FAMILY = new Map(STRENGTHS.map(x => [`${x.kind}:${familyOf(x.kind === "claude" ? `claude-${x.model}-0` : x.model).family}`, TIER_BY_KO[x.tier]]));
export const tierOf = (kind, id) => TIER_BY_FAMILY.get(`${kind}:${familyOf(id).family}`) ?? null;

// 모델 id 끝의 날짜(-20261201) · 문맥 표시([1m])를 떼어 가격표 · 공개 수치와 같은 id 로 맞춥니다.
export const cleanModel = id => (id == null ? null : String(id).trim().replace(/\[[^\]]*\]$/, "").replace(/-\d{8}$/, ""));

// 별칭(opus · sonnet)을 정확한 id 로 바꿉니다. aliases 는 이 컴퓨터의 CLI 가 알려 준 실제 id({ "claude:opus": "claude-opus-5-5" })이고, 없으면 BENCH 의 id 입니다.
export function resolveModel(kind, value, aliases = {}) {
  const v = cleanModel(value) ?? "";
  if (familyOf(v).version) return v;
  return aliases[`${kind}:${v}`] ?? BENCH.find(b => b.kind === kind && b.model === v)?.id ?? null;
}

// 한 턴의 API 환산 금액(달러)입니다. 가격표에 없는 모델이거나 출력 토큰을 모르면 null(모름)입니다.
// 입력은 캐시 안 된 것 · 캐시 읽기 · 캐시 쓰기(5분 · 1시간)를 그 모델 단가로 따로 셉니다.
export function costOf(turn, prices = PRICES) {
  const p = prices[turn.model], t = turn.tokens;
  if (!p || !t || typeof t.output !== "number") return null;
  const read = t.cacheRead ?? 0, write = t.cacheWrite ?? 0, write1h = t.cacheWrite1h ?? 0;
  const uncached = typeof t.uncached === "number" ? t.uncached : typeof t.input === "number" ? Math.max(0, t.input - read - write - write1h) : null;
  if (uncached === null) return null;
  return (uncached * p.in + read * (p.read ?? p.in) + write * (p.write ?? p.in) + write1h * (p.write1h ?? p.write ?? p.in) + t.output * p.out) / 1e6;
}

function median(xs) {
  const v = xs.filter(x => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
  return v.length ? v[Math.floor(v.length / 2)] : null;
}

// 표본이 적으면 낮춰 보는 비율입니다(Wilson 하한, 95%). 5건 모두 받아들이면 0.57, 20건 모두면 0.84 입니다.
export function lowerBound(sum, n) {
  if (!n) return 0;
  const z = 1.96, p = sum / n;
  return (p + z * z / (2 * n) - z * Math.sqrt((p * (1 - p) + z * z / (4 * n)) / n)) / (1 + z * z / n);
}

// 기록 한 줄이 읽을 만한지 봅니다. 미래 시각(하루 넘게)과 모양이 다른 줄은 뺍니다.
export function validRecord(x, now = Date.now()) {
  if (!x || typeof x !== "object" || Array.isArray(x)) return false;
  const at = Date.parse(x.at);
  if (!Number.isFinite(at) || at > now + DAY) return false;
  if (x.event) return (x.event === "rewind" || x.event === "amend") && typeof x.turn === "string";
  return typeof x.kind === "string" && typeof x.model === "string" && AXES.some(a => a.id === x.axis) && END.includes(x.end);
}

export function parseLines(text, now = Date.now()) {
  const out = [];
  for (const l of String(text ?? "").split("\n")) {
    if (!l.trim()) continue;
    let x;
    try { x = JSON.parse(l); } catch { continue; }
    if (validRecord(x, now)) out.push(x);
  }
  return out;
}

const axisIdOf = s => {
  const k = String(s ?? "").replace(/[\s·]/g, "");
  return AXES.find(a => k === a.id || k === a.ko.replace(/[\s·]/g, ""))?.id ?? null;
};
const outcomeOf = s => OUTCOMES.find(([w]) => String(s ?? "").trim().startsWith(w))?.[1] ?? null;

// 맡긴 결과 한 줄을 읽습니다. 축 칸이 없는 예전 줄(`날짜 | 회사/모델/수준 | 맡긴 일 | 결과 | 이유`)은 축이 null 입니다.
// 맡긴 일에 | 가 들어가도 읽게, 결과는 축(없으면 모델) 칸 뒤에서 처음 나오는 결과 낱말 칸으로 찾습니다.
// 날짜만 있으면 이 컴퓨터 시간대의 자정으로 봅니다.
export function parseDelegation(line, aliases = {}) {
  const f = String(line ?? "").split("|").map(s => s.trim());
  if (f.length < 5) return null;
  const day = f[0].match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const at = day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])).getTime() : Date.parse(f[0]);
  const [kind, raw, effort] = f[1].split("/").map(s => s.trim());
  if (!Number.isFinite(at) || !["claude", "codex", "gemini"].includes(kind)) return null;
  const axis = axisIdOf(f[2]);
  const outcome = f.slice(axis ? 4 : 3).map(outcomeOf).find(x => x !== null) ?? null;
  const model = resolveModel(kind, raw, aliases);
  if (outcome === null || !model) return null;
  return { at: new Date(at).toISOString(), kind, model, effort: effort || null, axis, outcome };
}

// 최근 RECENT_DAYS 와 그 전을 추론 수준마다 견줘(양쪽 모두 min 건 이상인 수준만) 하나라도 크게 달라졌으면 최근 것만으로 비율을 냅니다.
// 표본 수(count)는 달라져도 전부를 셉니다. 달라진 모델이 탐색으로 되돌아가거나 공개 수치로 다시 오르지 않게 하려는 것입니다.
function rateOf(units, score, min, now) {
  const all = units.map(u => ({ at: Date.parse(u.at), s: score(u), effort: u.effort ?? null }));
  const cut = now - RECENT_DAYS * DAY;
  const recent = all.filter(u => u.at >= cut);
  const mean = xs => xs.reduce((a, u) => a + u.s, 0) / xs.length;
  const shifted = [...new Set(all.map(u => u.effort))].some(effort => {
    const r = recent.filter(u => u.effort === effort), b = all.filter(u => u.at < cut && u.effort === effort);
    return r.length >= min && b.length >= min && Math.round(Math.abs(mean(r) - mean(b)) * 100) >= SHIFT_POINTS;
  });
  const use = shifted ? recent : all;
  const sum = use.reduce((a, u) => a + u.s, 0);
  return { n: use.length, sum, shifted };
}

// 한 축 · 한 모델의 요약입니다.
function statsOf(g, now) {
  // 사용자가 멈춘 턴은 빼되, 멈추고 되감은 턴은 실패로 셉니다.
  const judged = g.turns.filter(t => t.end !== "stopped" || t.rewound);
  const del = rateOf(g.delegations, d => d.outcome, MIN_DELEGATIONS, now);
  const rel = rateOf(judged, t => (t.end === "ok" && !t.rewound ? 1 : 0), MIN_TURNS, now);
  const ok = g.turns.filter(t => t.end === "ok");
  return {
    kind: g.kind, model: g.model,
    delegations: g.delegations.length, allDelegations: g.all, delN: del.n, delSum: del.sum, delShifted: del.shifted,
    turns: g.turns.length, judged: judged.length, relN: rel.n, relSum: rel.sum, relShifted: rel.shifted,
    rewound: g.turns.filter(t => t.rewound).length,
    // 걸린 시간에서 승인 · 질문을 기다린 시간은 뺍니다.
    ms: median(ok.map(t => (typeof t.ms === "number" ? t.ms - (t.wait ?? 0) : null))),
    cost: median(ok.map(t => costOf(t))),
  };
}

// 턴 기록과 맡긴 결과를 축 · 모델(정확한 id)별로 요약합니다. 최근 WINDOW_DAYS 만 씁니다.
// 되감긴 턴은 실패로, 늦게 알려진 끝 상태(amend)는 그 값으로 바꿔 셉니다. 판이 없는 모델(auto · 별칭)은 비중에만 셉니다.
export function summarize(records, delegations = [], now = Date.now()) {
  const from = now - WINDOW_DAYS * DAY;
  const inWindow = x => { const t = Date.parse(x?.at); return t >= from && t <= now + DAY; };
  const rewound = new Set(), amended = new Map();
  for (const e of records) {
    if (!e.event || !inWindow(e)) continue;
    if (e.event === "rewind") rewound.add(e.turn);
    else if (e.event === "amend" && END.includes(e.end)) amended.set(e.turn, e.end);
  }
  const turns = records.filter(x => !x.event && inWindow(x)).map(t => ({ ...t, end: amended.get(t.id) ?? t.end, rewound: rewound.has(t.id) }));
  const dels = delegations.filter(d => d?.axis && inWindow(d));
  // 2위 확인 주기는 판정 창 밖까지 센 누적 건수로 셉니다(창에서 빠지는 만큼 들어와도 주기가 멈추지 않게).
  const allCount = new Map();
  for (const d of delegations) if (d?.axis) allCount.set(`${d.axis}:${d.kind}:${d.model}`, (allCount.get(`${d.axis}:${d.kind}:${d.model}`) ?? 0) + 1);
  const axes = AXES.map(axis => {
    const groups = new Map();
    const group = (kind, model) => {
      const k = `${kind}:${model}`;
      if (!groups.has(k)) groups.set(k, { kind, model, turns: [], delegations: [], all: allCount.get(`${axis.id}:${k}`) ?? 0 });
      return groups.get(k);
    };
    const mine = turns.filter(t => t.axis === axis.id);
    for (const t of mine) if (familyOf(t.model).version) group(t.kind, t.model).turns.push(t);
    for (const d of dels) if (d.axis === axis.id) group(d.kind, d.model).delegations.push(d);
    return { id: axis.id, turns: mine.length, share: turns.length ? mine.length / turns.length : 0, models: [...groups.values()].map(g => statsOf(g, now)) };
  });
  // 축과 상관없이 모은 모델별 요약입니다(등급 단위 탐색 · 등급 판정용). 축 칸이 없는 예전 맡긴 결과도 여기에는 셉니다.
  const pooledAll = new Map();
  for (const d of delegations) if (d) pooledAll.set(`${d.kind}:${d.model}`, (pooledAll.get(`${d.kind}:${d.model}`) ?? 0) + 1);
  const pooled = new Map();
  const pool = (kind, model) => {
    const k = `${kind}:${model}`;
    if (!pooled.has(k)) pooled.set(k, { kind, model, turns: [], delegations: [], all: pooledAll.get(k) ?? 0 });
    return pooled.get(k);
  };
  for (const t of turns) if (familyOf(t.model).version) pool(t.kind, t.model).turns.push(t);
  for (const d of delegations) if (d && inWindow(d)) pool(d.kind, d.model).delegations.push(d);
  const overall = [...pooled.values()].map(g => statsOf(g, now));
  const counted = delegations.filter(d => d && inWindow(d));
  // 턴 기록이 센 맡김(hc run · Agent 도구) 가운데 맡긴 결과가 적히지 않은 수입니다. 턴 기록이 있는 기간만 견줍니다.
  // v3 기록부터 실제로 에이전트를 띄운 hc run 만 세므로(launchesAgent), 그 전 기록(글에 hc run 이 든 명령까지 셈)은 뺍니다.
  const counting = turns.filter(t => (t.v ?? 0) >= 3);
  const firstTurn = counting.reduce((m, t) => Math.min(m, Date.parse(t.at) || m), Infinity);
  const delegatedTurns = counting.reduce((a, t) => a + (t.signals?.delegated ?? 0), 0);
  const loggedSince = counted.filter(d => Date.parse(d.at) >= firstTurn - DAY).length;
  const first = [...turns, ...counted].reduce((m, t) => Math.min(m, Date.parse(t.at) || m), Infinity);
  return {
    at: now, turns: turns.length, delegations: counted.length, since: Number.isFinite(first) ? new Date(first).toISOString().slice(0, 10) : null,
    delegatedTurns, unlogged: Math.max(0, delegatedTurns - loggedSince), axes, overall,
  };
}

const metricOf = (b, m) => (m === "iq" ? b?.iq?.[0] : b?.[m]);

// 공개 수치를 축마다 0~1 로 맞춘 점수입니다. 지표마다 표의 가장 낮은 값을 0, 가장 높은 값을 1 로 바꾸고, 그 모델에 있는 지표만 평균합니다.
// 그림 축처럼 지표가 빠진 모델(MMMU-Pro 없음)도 다른 지표(VIALS · MKA)로 점수를 받습니다.
export function publicScore(axis, row) {
  const vals = [];
  for (const m of axis.metrics) {
    const v = metricOf(row, m);
    if (typeof v !== "number") continue;
    const all = BENCH.map(b => metricOf(b, m)).filter(x => typeof x === "number");
    const lo = Math.min(...all), hi = Math.max(...all);
    vals.push(hi > lo ? (v - lo) / (hi - lo) : 1);
  }
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
}

// 그 축의 공개 지표 값들입니다: [["MMMU-Pro", 88], ["MKA", 53]].
export const publicValues = (axis, row) => axis.metrics.map(m => [METRICS[m], metricOf(row, m)]).filter(([, v]) => typeof v === "number");

// 공개 수치를 확인한 지 오래됐는지입니다.
export function publicStale(now = Date.now()) {
  return (now - Date.parse(BENCH_CHECKED)) / DAY > STALE_DAYS;
}

const EMPTY = { delegations: 0, allDelegations: 0, delN: 0, delSum: 0, turns: 0, judged: 0, relN: 0, relSum: 0, rewound: 0, ms: null, cost: null };

// 후보 하나의 요약입니다. 그 판의 맡긴 결과가 모자라면 같은 계열의 이전 판 기록을 비율에만 더해 보고 older 로 표시합니다.
// 탐색 건수(delegations)와 2위 확인 주기(allDelegations)는 그 판의 기록만 셉니다. 이전 판도 후보면(둘 다 목록에 있음) 더하지 않습니다.
function candidateStats(c, models, candidateIds) {
  const own = models.find(m => m.kind === c.kind && m.model === c.id) ?? EMPTY;
  const fam = familyOf(c.id);
  const older = own.delegations >= MIN_DELEGATIONS ? [] : models.filter(m => m.kind === c.kind && m.model !== c.id && !candidateIds.has(`${m.kind}:${m.model}`)
    && familyOf(m.model).family === fam.family && newer(fam.version, familyOf(m.model).version));
  const all = [own, ...older];
  const add = k => all.reduce((a, m) => a + (m[k] ?? 0), 0);
  const s = {
    delegations: own.delegations, allDelegations: own.allDelegations, delN: add("delN"), delSum: add("delSum"), turns: add("turns"), judged: add("judged"),
    relN: add("relN"), relSum: add("relSum"), rewound: add("rewound"),
    ms: own.ms ?? older.find(m => m.ms != null)?.ms ?? null, cost: own.cost ?? older.find(m => m.cost != null)?.cost ?? null,
    shifted: all.some(m => m.delShifted || m.relShifted), older: older.some(m => m.delegations || m.turns),
  };
  s.accepted = s.delN ? s.delSum / s.delN : null;
  s.acceptedLow = lowerBound(s.delSum, s.delN);
  s.reliable = s.relN ? s.relSum / s.relN : null;
  return s;
}

// 한 칸 안의 순서입니다: 받아들임 하한(5% 단위) > 턴 안정성(5% 단위) > 환산 금액 > 공개 점수 > 걸린 시간.
// 환산 금액은 칸의 모든 후보가 알 때만 봅니다(일부만 알 때 견주면 순서가 돌고 돌아 입력 순서에 따라 1위가 바뀜). useCost 는 rank 가 칸마다 정합니다.
export function byMerit(a, b, useCost = false) {
  const q = x => (x.delegations >= MIN_DELEGATIONS ? Math.round(x.acceptedLow * 20) : -1);
  const r = x => (x.judged >= MIN_TURNS && x.reliable != null ? Math.round(x.reliable * 20) : -1);
  return q(b) - q(a) || r(b) - r(a)
    || (useCost ? a.cost - b.cost : 0)
    || (b.public ?? -1) - (a.public ?? -1)
    || (a.ms ?? Infinity) - (b.ms ?? Infinity)
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

// 축 · 등급마다 다음에 맡길 모델과 순서를 정합니다.
// cands: 이 컴퓨터에서 쓸 수 있는 모델({ kind, launch, id, name, tier, bench, benchOther }, roster.js 의 candidatesOf),
// summary: summarize 의 값, manual: 설정에서 축마다 고른 회사({ agent: "codex" }).
// 칸의 state: pinned(사용자 지정) · only(후보 하나) · explore(그 등급 탐색 중) · mine(기록으로 고름) · check(2위 확인 차례),
// basis: 기록으로 고를 때 쓴 기록(axis 그 축 · tier 그 등급의 모든 축). 후보의 delegations 등은 basis 의 값입니다(탐색 중이면 tier).
// explore: 전체 탐색 진행 { need, got, settled, total, per(모델별 건수) }. 회사를 지정해 탐색하지 않는 칸만 남은 등급은 셈에서 뺍니다.
export function rank(cands, summary, manual = {}, now = Date.now()) {
  const candidateIds = new Set(cands.map(c => `${c.kind}:${c.id}`));
  const pinnedIn = (axisId, pool) => Boolean(manual?.[axisId] && pool.some(c => c.kind === manual[axisId]));
  const tierInfo = TIERS.map(tier => {
    const pool = cands.filter(c => c.tier === tier.id);
    const stats = new Map(pool.map(c => [c, candidateStats(c, summary?.overall ?? [], candidateIds)]));
    const exploring = pool.length > 1 && pool.some(c => stats.get(c).delegations < EXPLORE_DELEGATIONS);
    const needed = pool.length > 1 && AXES.some(a => !pinnedIn(a.id, pool));
    return { id: tier.id, pool, stats, exploring, needed };
  });
  const axes = AXES.map(axis => {
    const s = summary?.axes?.find(x => x.id === axis.id);
    const pinned = manual?.[axis.id] ?? null;
    const tiers = tierInfo.map(ti => {
      if (!ti.pool.length) return { id: ti.id, state: "none", basis: null, order: [] };
      const own = new Map(ti.pool.map(c => [c, candidateStats(c, s?.models ?? [], candidateIds)]));
      const basis = ti.pool.length > 1 && ti.pool.every(c => own.get(c).delegations >= MIN_DELEGATIONS) ? "axis" : "tier";
      const rows = ti.pool.map(c => ({
        ...c, public: c.bench ? publicScore(axis, c.bench) : null, values: c.bench ? publicValues(axis, c.bench) : [],
        ...(basis === "axis" ? own.get(c) : ti.stats.get(c)),
        axisDelegations: own.get(c).delegations, tierDelegations: ti.stats.get(c).delegations,
      }));
      const useCost = rows.every(c => c.cost != null);
      const order = [...rows].sort((a, b) => byMerit(a, b, useCost));
      let state, pick;
      if (pinnedIn(axis.id, ti.pool)) {
        state = "pinned";
        pick = order.find(c => c.kind === pinned);
      } else if (rows.length === 1) {
        state = "only";
        pick = order[0];
      } else if (ti.exploring) {
        state = "explore";
        pick = [...order].sort((a, b) => a.delegations - b.delegations)[0];
      } else {
        const done = rows.reduce((a, c) => a + c.allDelegations, 0);
        state = done % EXPLORE_EVERY === EXPLORE_EVERY - 1 ? "check" : "mine";
        pick = order[state === "check" ? 1 : 0];
      }
      return { id: ti.id, state, basis, order: [pick, ...order.filter(c => c !== pick)] };
    });
    return { id: axis.id, name: axis.name, share: s?.share ?? 0, turns: s?.turns ?? 0, pinned, tiers };
  });
  // 등급마다 후보와 그 등급(모든 축)의 맡긴 결과입니다. 왼쪽 메뉴 · 설정의 등급별 탐색에 씁니다.
  // next 는 탐색 중이면 가장 적게 맡긴 모델(같은 수면 축마다 공개 수치로 갈려 표시하지 않음), 탐색을 마쳤으면 등급 기록으로 앞선 모델입니다.
  const tierView = tierInfo.filter(ti => ti.pool.length).map(ti => {
    const rows = ti.pool.map(c => ({ kind: c.kind, launch: c.launch, id: c.id, name: c.name, ...ti.stats.get(c) }));
    let next = null;
    if (ti.exploring) {
      const least = Math.min(...rows.map(r => r.delegations));
      const fewest = rows.filter(r => r.delegations === least);
      next = fewest.length === 1 ? fewest[0].id : null;
    } else if (rows.length > 1) {
      const useCost = rows.every(r => r.cost != null);
      next = [...rows].sort((a, b) => byMerit(a, b, useCost))[0].id;
    }
    return { id: ti.id, exploring: ti.exploring, needed: ti.needed, next, order: rows };
  });
  const active = tierInfo.filter(ti => ti.needed);
  const explore = {
    need: active.reduce((a, ti) => a + ti.pool.length * EXPLORE_DELEGATIONS, 0),
    got: active.reduce((a, ti) => a + ti.pool.reduce((b, c) => b + Math.min(ti.stats.get(c).delegations, EXPLORE_DELEGATIONS), 0), 0),
    settled: active.filter(ti => !ti.exploring).length, total: active.length, per: EXPLORE_DELEGATIONS,
  };
  return {
    at: now, turns: summary?.turns ?? 0, delegations: summary?.delegations ?? 0, since: summary?.since ?? null,
    stale: publicStale(now), checked: BENCH_CHECKED, explore, delegatedTurns: summary?.delegatedTurns ?? 0, unlogged: summary?.unlogged ?? 0,
    tiers: tierView, axes,
  };
}

const dir = () => `${appHome()}/data/chat/turns`;
const dayOf = ms => new Date(ms).toISOString().slice(0, 10);

// 셸(sh) 명령을 돌립니다. 셸이 없으면(윈도우: "cannot start sh: program not found") 그 뒤로는 부르지 않고 null 을 돌려줘,
// 부르는 쪽이 앱의 파일 기능으로 대신하게 합니다. 셸은 있는데 명령이 실패하면 그 결과({ code, stdout, stderr })를 돌려줍니다.
let noShell = false;
export async function runShell(script, args = [], timeout = 5000) {
  if (noShell) return null;
  try {
    return await exec("sh", ["-c", script, "sh", ...args], { timeout });
  } catch (e) {
    if (/cannot start sh|program not found/i.test(String(e?.message ?? e))) noShell = true;
    return null;
  }
}

// 홈 폴더 기준 경로입니다(~/.config/... → <홈>/.config/...). 윈도우에서도 / 로 이어 씁니다(앱의 파일 기능이 받음).
export const homePath = rel => `${home()}/${String(rel).replace(/^~\//, "")}`;

// 앱의 파일 기능으로 한 줄을 덧붙입니다. 쓰기는 앱 안에서 한 번에 하나씩이고, 그사이 다른 탭이 썼으면 다시 읽고 덧붙입니다.
async function appendByFile(path, line) {
  let last = null;
  for (let i = 0; i < 10; i++) {
    const old = await readTextFile(path).catch(() => null);
    try {
      await writeTextFile(path, `${old ?? ""}${line}\n`, old);
      return;
    } catch (e) {
      last = e;
    }
  }
  throw last ?? new Error("could not append the turn record");
}

// 기록 한 줄을 그 기록 시각(UTC)의 하루 파일 끝에 덧붙입니다. 실패하면 오류를 던집니다.
export async function appendRecord(record) {
  const name = `${dayOf(Date.parse(record.at) || Date.now())}.jsonl`, line = JSON.stringify(record);
  const r = await runShell('mkdir -p "$1" && printf "%s\\n" "$2" >> "$1/$3"', [dir(), line, name]);
  if (r?.code === 0) return;
  if (r && r.code !== 0) throw new Error((r.stderr || `exit ${r.code}`).trim());
  await appendByFile(`${dir()}/${name}`, line);
}

// 지난 날 파일은 더 바뀌지 않아 한 번 읽은 것을 둡니다(어제 · 오늘 파일만 매번 읽음).
const days = new Map();
let swept = null;

// 최근 WINDOW_DAYS 의 기록을 읽고, RETAIN_DAYS 가 지난 파일은 지웁니다. 모양이 다른 줄은 건너뜁니다.
// 셸이 있으면 파일 목록을 읽고, 없으면 판정 창의 날짜마다 파일을 열어 봅니다(없는 지난 날은 빈 날로 둠).
export async function readRecords(now = Date.now()) {
  const drop = dayOf(now - RETAIN_DAYS * DAY), from = dayOf(now - WINDOW_DAYS * DAY), to = dayOf(now + DAY), settled = dayOf(now - DAY);
  const listing = await runShell('ls "$1" 2>/dev/null', [dir()]);
  let found;
  if (listing) {
    found = listing.stdout.split("\n").map(n => n.trim()).filter(n => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(n)).map(n => n.slice(0, 10));
    const old = found.filter(d => d < drop);
    // 지우기 · 다시 읽기도 sh 안에서 합니다(윈도우는 Git 의 sh 만 찾아 쓰고, rm · cat 은 sh 밖의 PATH 에 없음).
    if (old.length) await runShell('rm -f -- "$@"', old.map(d => `${dir()}/${d}.jsonl`));
  } else {
    found = [];
    for (let t = now - WINDOW_DAYS * DAY; dayOf(t) <= to; t += DAY) found.push(dayOf(t));
    // 셸이 없으면(윈도우) 하루에 한 번, 보관 기한을 막 넘긴 30일치 파일을 cmd 의 del 로 지웁니다(없는 파일은 넘어감).
    if (swept !== dayOf(now)) {
      swept = dayOf(now);
      const gone = [];
      for (let i = 1; i <= 30; i++) gone.push(`${dir()}/${dayOf(now - (RETAIN_DAYS + i) * DAY)}.jsonl`.replace(/\//g, "\\"));
      await exec("cmd", ["/c", "del", "/q", ...gone], { timeout: 10000 }).catch(() => null);
    }
  }
  const out = [];
  for (const d of [...new Set(found)].filter(d => d >= from && d <= to).sort()) {
    let lines = days.get(d);
    if (!lines) {
      // 파일 읽기는 1 MiB 까지라, 못 읽으면 셸로 다시 읽습니다. 읽은 것만 둡니다(못 읽은 날은 다음에 다시 읽음).
      const path = `${dir()}/${d}.jsonl`;
      let text = await readTextFile(path).catch(() => undefined);
      if (text === undefined && listing) text = await runShell('cat "$1"', [path], 10000).then(r => (r?.code === 0 ? r.stdout : undefined));
      if (text === undefined) continue;
      lines = parseLines(text, now);
      if (d < settled) days.set(d, lines);
    }
    out.push(...lines);
  }
  return out;
}

// 맡긴 결과 기록의 마지막 20000줄(한 줄 약 200바이트, 약 4 MB)을 읽습니다. 셸이 없으면 앱의 파일 기능으로 읽습니다(1 MiB 까지).
// aliases 는 resolveModel 과 같습니다.
export async function readDelegations(aliases = {}) {
  const r = await runShell('tail -n 20000 "$HOME/$1" 2>/dev/null', [DELEGATION_LOG.replace(/^~\//, "")], 10000);
  const text = r ? r.stdout : await readTextFile(homePath(DELEGATION_LOG)).catch(() => null);
  return String(text ?? "").split("\n").map(l => parseDelegation(l, aliases)).filter(Boolean);
}
