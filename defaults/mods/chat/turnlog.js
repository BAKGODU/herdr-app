// HERDR 한국어 판: 대화 탭의 턴 기록과 에이전트가 남긴 맡긴 결과를 읽어, 성능 축 · 등급마다 맡길 모델을 고릅니다.
// 쓰는 곳: 대화 탭(main.js 가 기록, roster.js 가 순위 파일 · 안내), 왼쪽 메뉴 모델 탭(sheet-side/models.js), 설정 › 모델(frame/settings/pages/models.js).
//
// 턴 기록: 턴이 끝날 때마다 앱 폴더의 data/chat/turns/<UTC 날짜>.jsonl 에 한 줄을 덧붙입니다.
// 앱의 appendTextFile 로 한 번에 덧붙여, 여러 대화 탭이 동시에 써도 줄이 섞이거나 사라지지 않습니다. RETAIN_DAYS 가 지난 파일은 지웁니다.
// 읽기 · 지우기도 앱의 파일 기능(listDir · readLines · removeFile)이라 sh 없이 macOS · 윈도우에서 같습니다.
// 질문 · 답 글은 남기지 않고 아래 값만 남깁니다. 설정 › 모델에서 기록을 끌 수 있습니다(공유 값 chat.turnlog-off).
// - 누가: 에이전트 · 정확한 모델 id(턴을 시작할 때의 모델, 에이전트가 실제로 돈 모델을 알리면 그 값) · 추론 수준
// - 얼마나: 입력(캐시 안 된 것) · 캐시 읽기 · 캐시 쓰기 · 출력 · 추론 토큰, 걸린 시간과 그중 승인 · 질문을 기다린 시간
// - 어떻게 끝났나: END 의 값. 되감기와 늦게 알려진 끝 상태는 그 턴 id 로 따로 한 줄(event: rewind · amend)
// - 무슨 일: 성능 축(AXES)과 그 근거 신호
//
// 맡긴 결과: 에이전트가 DELEGATION_LOG 에 `날짜 | 회사/모델/수준 | 축 | 맡긴 일 | 결과 | 이유` 로 남긴 줄에서 날짜 · 모델 · 축 · 결과와 지적 · 짝 칸만 읽습니다.
//
// 고르기: 같은 등급 안의 모델끼리만 견줍니다.
// - 탐색: 축 × 등급 칸마다, 그 축의 맡긴 결과가 모델별로 MIN_DELEGATIONS 건이 될 때까지 가장 적게 맡긴 모델에 먼저 맡깁니다.
//   등급 단위로 세면 한 모델의 기록이 한 축에만 몰려도 탐색이 끝나, 다른 축은 끝까지 공개 수치로만 고르게 됩니다.
//   드문 칸은 오래 비어 있을 수 있지만, 순위는 탐색 중에도 매기므로 다른 칸을 막지 않습니다.
// - 순위: 축 칸마다 그 축 기록으로(basis "axis"), 그 축 결과가 PUBLIC_UNTIL 건이 안 되는 후보가 있으면 모자란 만큼을 그 축의 공개 수치로 채워(basis "mixed", expected)
//   다른 축의 기록은 받아들임 비율까지 비슷할 때만 봅니다(등급 전체의 짝 비교 승률). 맡긴 일의 종류가 달라, 그림 점검만 한 모델이 코딩을 한 모델보다 코딩에서 앞서는 일이 생깁니다.
//   받아들임 비율(표본이 적으면 낮춰 보고, 그 축의 짝 비교에서 앞선 만큼 더함) > 등급 전체의 짝 비교 승률 > 턴 안정성 > 그 축의 공개 수치 > 환산 금액 > 걸린 시간 순입니다.
//   EXPLORE_EVERY 번에 한 번은 1위가 아닌 모델에 차례로 맡겨, 판이 바뀌거나 패치로 달라진 것을 봅니다. 창 안 결과가 모자란 후보는 먼저 채웁니다.
import { appendTextFile, appHome, home, listDir, readLines, removeFile, shared } from "herdr";
import { ANNOUNCED, BENCH, BENCH_CHECKED, DELEGATION_LOG, PRICES, STRENGTHS } from "./strengths.js";

const DAY = 86400000;
const HOUR = 3600000;
// 이 컴퓨터 시간대의 날짜(YYYY-MM-DD)입니다. 맡긴 결과의 날짜도 이 시간대로 읽습니다.
const localDay = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

// 성능 축입니다. metrics 는 그 축의 공개 지표(strengths.js 의 BENCH 열)이고, 기관마다 평균한 뒤 기관끼리 평균합니다(publicEdge).
// 고치기만 한 일(예전 code)과 고치고 실행까지 한 일(agent)은 코딩 하나로 봅니다. 코드를 고치면 거의 늘 실행해 보므로, 나누면 고치기만 한 칸이 차지 않습니다.
// id 는 쌓인 기록 · 지정한 회사와 이어지게 agent 로 두고, 예전 code 는 읽을 때 agent 로 바꿉니다(axisNow).
export const AXES = [
  { id: "agent", name: "Coding", ko: "코딩", metrics: ["tb", "fc", "vtb", "vcm", "vibe", "ab"] },
  { id: "image", name: "Image understanding", ko: "그림 이해", metrics: ["mmmu", "vials", "mka", "vmm"] },
  { id: "reason", name: "Reasoning", ko: "추론 · 판단", metrics: ["iq", "vidx", "vsci"] },
];
export const METRICS = { tb: "Terminal-Bench 4.1", fc: "FrontierCode", mmmu: "MMMU-Pro", vials: "VIALS", mka: "MKA", iq: "Intelligence index",
  vtb: "Terminal-Bench 4.1", vcm: "Code Migration", vibe: "Vibe Code Bench", vidx: "Vals Index", vsci: "Terminal-Bench Science", vmm: "SWE-bench Multimodal", ab: "AutomationBench" };
// HERDR 한국어 판: 지표를 잰 독립 기관입니다. 여기 없는 열은 Artificial Analysis 입니다.
const METRIC_BY = { vtb: "Vals AI", vcm: "Vals AI", vibe: "Vals AI", vidx: "Vals AI", vsci: "Vals AI", vmm: "Vals AI", ab: "Zapier" };
const metricBy = m => METRIC_BY[m] ?? "Artificial Analysis";
// 등급입니다. 모델의 등급은 strengths.js 의 STRENGTHS(표를 덮는 파일 strengths.json 포함)에서 계열로 찾습니다(새 판도 같은 계열이면 같은 등급).
export const TIERS = [
  { id: "heavy", name: "Top tier", ko: "최상위" },
  { id: "medium", name: "Standard tier", ko: "표준" },
  { id: "light", name: "Light tier", ko: "경량" },
  { id: "lightest", name: "Mini tier", ko: "초경량" },
];
// 턴이 끝난 상태입니다. 안정성에는 ok(되감지 않은 것)만 성공으로 세고, stopped(사용자가 멈춤)는 빼고, 나머지는 실패로 셉니다.
// limit: 토큰 · 턴 · 사용량 한도, refused: 모델이 거절, error: 요청 · 턴 오류, exited: 프로세스가 끝남.
export const END = ["ok", "stopped", "limit", "refused", "error", "exited"];
// 맡긴 결과의 값입니다.
export const OUTCOMES = [["받아들임", 1], ["고쳐 씀", 0.5], ["버림", 0]];
// 축 칸의 모델이 모두 그 축 맡긴 결과를 이만큼 가지면 그 칸의 탐색을 마칩니다. 모자라면 가장 적은 모델부터 맡깁니다.
export const MIN_DELEGATIONS = 5;
// HERDR 한국어 판: 순위는 그 축 결과가 이만큼 될 때까지 모자란 만큼을 공개 수치로 채워 매깁니다(정한 값).
// 5건이면 한 건이 20%p 라, 몇 건의 우연이 공개 수치를 뒤집지 않게 기록이 쌓이는 만큼 조금씩 넘깁니다(5건이면 기록 1/4, 10건이면 절반).
export const PUBLIC_UNTIL = 20;
// 공개 수치로 채운 한 건은 실제 결과의 이만큼만 확실한 것으로 봅니다(정한 값). 비율이 비슷하면 실제 기록이 많은 모델이 앞섭니다.
export const PUBLIC_TRUST = 0.5;
// 공개 점수(publicEdge)의 차이를 받아들임 비율로 옮기는 비율입니다. 점수가 0.2 높으면 6%p 더 받아들일 것으로 봅니다(정한 값, 재어 본 것은 아님).
export const PUBLIC_WEIGHT = 0.3;
// 회사 발표에서 견준 차이(companyEdge)를 독립 공개 점수에 견줘 치는 비율입니다. 자기 모델에 유리한 시험을 고르는 경향이 있어 절반만 칩니다(정한 값).
export const COMPANY_WEIGHT = 0.5;
// 발표한 회사의 모델이 이긴 견줌은 거기서 다시 이만큼만 칩니다(정한 값).
export const OWN_WIN_WEIGHT = 0.5;
// 두 모델을 견준 회사가 하나뿐이면 다른 자료로 확인되지 않은 것이라 다시 이만큼만 칩니다(정한 값).
export const SINGLE_COMPANY_WEIGHT = 0.5;
// 턴 안정성은 판정한 턴이 이만큼 있어야 봅니다.
export const MIN_TURNS = 10;
// 탐색을 마친 칸에서 이만큼 맡길 때마다 한 번은 1위가 아닌 모델에 차례로 맡깁니다.
export const EXPLORE_EVERY = 10;
// HERDR 한국어 판: 등급에서 이만큼 맡길 때마다 한 번은 같은 일을 두 모델에 같이 맡겨 견줍니다(짝 비교, 검토 · 진단처럼 지적을 세는 일).
export const PAIR_EVERY = 10;
// 등급 전체의 짝 비교 승률은 칸의 후보가 모두 이만큼 짝을 가질 때만 봅니다.
export const MIN_PAIRS = 3;
// 그 축의 짝 비교에서 앞선 만큼(pairEdge)을 받아들임 비율로 옮기는 비율입니다(정한 값). 같은 일로 견줘 일의 어려움이 같으므로, 비율이 비슷할 때만이 아니라 늘 더합니다.
export const PAIR_WEIGHT = 0.3;
// 짝 비교가 이만큼이면 이긴 정도의 절반을, 더 쌓이면 그보다 많이 칩니다(정한 값). 한 번의 짝 비교로는 두 모델의 차이가 순위 단위(5%p)보다 크게 움직이지 않습니다.
export const PAIR_HALF = 5;
// 같은 짝 이름이라도 날짜가 이만큼(일) 넘게 떨어지면 다른 일로 봅니다.
export const PAIR_DAYS = 2;
// 맡긴 일의 금액 · 시간은 칸의 후보가 모두 이만큼 재어 둔 값을 가질 때만 봅니다.
export const MIN_MEASURED = 3;
// 금액 · 시간은 이 비율 안의 차이를 같게 봅니다(맡긴 일마다 크기가 달라 작은 차이는 우연).
const NEAR = 1.25;
// HERDR 한국어 판: 공개 점수는 이 단위로 견줍니다. 같은 단위면 금액을 봅니다(품질을 먼저 보고, 비용은 비슷할 때만 가름).
const PUBLIC_STEP = 0.05;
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

// 따옴표 안의 글을 비웁니다. 그 안의 > · | 를 리다이렉트 · 파이프로 보지 않으려는 것입니다(rg "a => b" 는 읽기).
const unquoted = cmd => String(cmd ?? "").replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, '""');

// 셸 명령 하나가 읽기 · 고치기 · 실행 가운데 무엇인지입니다. actions 는 Codex 가 나눠 알려 준 종류(read · listFiles · search · unknown)입니다.
export function shellKind(command, actions = []) {
  const cmd = unquoted(command);
  if (WRITE_CMD.test(cmd)) return "edit";
  if (actions.length && actions.every(a => a === "read" || a === "listFiles" || a === "search")) return "read";
  const parts = cmd.split(/&&|\|\||;|\||\n/).map(s => s.trim()).filter(Boolean);
  return parts.length && parts.every(p => READ_CMD.test(p)) ? "read" : "run";
}

// hc run 에서 값을 받는 옵션입니다(`hc run --help`).
const HC_RUN_VALUE = new Set(["--name", "--cwd", "--on", "--label", "--parent", "--timeout"]);
// 띄우는 것이 에이전트인지입니다: claude · codex · agy(Antigravity) · gemini 프로그램, 역할 템플릿 <에이전트>-review · -work · -work-wt · reviewer · worker.
const AGENT_PROGRAM = /^(?:claude|codex|agy|gemini)(?:\.exe|\.cmd)?$|^(?:claude|codex|antigravity|gemini)-(?:review|work|work-wt)$|^(?:reviewer|worker)$/;

// 명령 조각을 낱말로 나눕니다(따옴표 안의 빈칸은 나누지 않고 따옴표는 벗김).
function words(part) {
  const out = [], re = /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g;
  for (let m; (m = re.exec(part)); ) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

// 파일 내용을 담은 부분(<<'EOF' 아래 · 같은 끝 표시 줄까지)을 뺍니다. <<< 는 heredoc 이 아닙니다.
function withoutHeredocs(command) {
  const kept = [];
  let until = null;
  for (const line of String(command ?? "").split("\n")) {
    if (until) {
      if (line.trim() === until) until = null;
      continue;
    }
    kept.push(line);
    const m = line.match(/(?<!<)<<(?!<)-?\s*(['"]?)([A-Za-z_][\w]*)\1/);
    if (m) until = m[2];
  }
  return kept.join("\n");
}

// 명령을 조각(줄 · && · || · ; · | 로 나눔)으로 나눕니다. 따옴표 안의 구분자 · 줄바꿈은 나누지 않습니다(커밋 메시지 · echo 글).
function splitCommands(text) {
  const parts = [];
  let cur = "", quote = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      cur += ch;
      if (ch === "\\" && quote === '"') cur += text[++i] ?? "";
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === "\n" || ch === ";" || ch === "|" || (ch === "&" && text[i + 1] === "&")) {
      parts.push(cur);
      cur = "";
      if ((ch === "|" && text[i + 1] === "|") || ch === "&") i++;
    } else cur += ch;
  }
  return [...parts, cur];
}

// 띄우는 인자에서 모델 · 추론 수준을 읽습니다(-m · --model · -c model_reasoning_effort= · --effort). 없으면 null 입니다.
function launchArgs(rest) {
  let model = null, effort = null;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if ((a === "-m" || a === "--model") && rest[i + 1]) model = rest[++i];
    else if (a.startsWith("--model=")) model = a.slice(8);
    else if (a === "--effort" && rest[i + 1]) effort = rest[++i];
    else if ((a === "-c" || a === "--config") && /^model_reasoning_effort=/.test(rest[i + 1] ?? "")) effort = rest[++i].split("=")[1].replace(/^["']|["']$/g, "");
  }
  return { model, effort };
}
const kindOfProgram = w => COMPANY_ALIAS[String(w ?? "").split(/[\\/]/).pop().match(/^(claude|codex|agy|antigravity|gemini)/)?.[1]] ?? null;

// 명령에 적힌 폴더를 그 명령이 도는 폴더(base)에 맞춰 풉니다. 안 적었거나 . · $PWD · $(pwd) 면 base, 상대 경로면 base 아래입니다.
// 다른 변수가 들어 있거나 base 를 모르면 null 입니다.
export function folderAt(path, base) {
  const p = String(path ?? ".").trim().replace(/^(?:\$\{?PWD\}?|pwd\))(?=$|[\\/])/, ".").replace(/^\$\{?HOME\}?(?=$|[\\/])/, "~");
  if (/[$`%]/.test(p)) return null;
  if (/^(?:~|[\\/]|[A-Za-z]:)/.test(p)) return p;
  if (!base) return null;
  const parts = String(base).replace(/[\\/]+$/, "").split(/[\\/]/);
  for (const s of p.split(/[\\/]/)) {
    if (s === "..") parts.pop();
    else if (s && s !== ".") parts.push(s);
  }
  return parts.join("/") || "/";
}

// HERDR 한국어 판: 셸 명령이 실제로 다른 에이전트를 띄우는 것을 모읍니다(맡김). `hc run` 과, 한 번 돌고 끝나는 `codex exec` · `claude -p` · `agy -p` 입니다.
// 파일 내용(heredoc)은 빼고, 따옴표 밖 구분자로 나눈 조각마다 앞의 변수 지정(HC_X=1) · $( 를 떼고 봅니다.
// hc run 은 옵션을 건너뛴 첫 인자(띄우는 프로그램 · 템플릿)가 에이전트일 때만입니다. 그 뒤가 --help · --version 뿐이면 띄우기 확인이라 뺍니다.
// 글 안에 "hc run" 이 들어 있을 뿐인 명령, 이름 · 폴더에 claude 가 든 명령(--name codex-build -- make)은 세지 않습니다.
// 띄우기마다 { kind(모르면 null), via: "hc" · "exec", cwd(--cwd · -C, 없으면 null), model, effort } 입니다. 턴 기록에 남겨 재어 둔 사용량과 잇습니다(measure.js).
// folder 는 명령을 돌린 대화의 폴더입니다. 주면 cwd 를 앞의 cd 까지 따라가 실제 폴더로 풉니다(모르면 null).
// tree 는 새 git worktree 를 만드는 템플릿(claude-work-wt 등)이라 cwd 가 아닌 <레포 옆 .worktrees/…> 에서 돈다는 뜻입니다.
// 맡기는 말이 없는 명령은 나누지 않고 바로 비웁니다. 글자마다 나누는 일이 느려, 긴 대화에서는 스크립트의 시간 한도에 걸립니다.
const MAY_LAUNCH = /\bhc(?:\.exe)?["']?\s+["']?run\b|\bcodex(?:\.exe|\.cmd)?["']?\s+["']?exec\b|\b(?:claude|agy)(?:\.exe|\.cmd)?\b[^]*?\s["']?(?:-p|--print|--prompt)\b/;
export function launchesOf(command, folder = null) {
  if (!MAY_LAUNCH.test(String(command ?? ""))) return [];
  let here = folder;
  const placed = cwd => (folder ? folderAt(cwd, here) : cwd);
  const program = w => AGENT_PROGRAM.test(String(w ?? "").split(/[\\/]/).pop());
  const info = rest => rest.length > 0 && rest.every(a => ["--help", "-h", "--version", "-V"].includes(a));
  const out = [];
  for (const part of splitCommands(withoutHeredocs(command))) {
    const w = words(part.replace(/\$\(|`/g, " "));
    while (w.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0])) w.shift();
    if (/^\(?cd$/.test(w[0] ?? "")) {
      here = w[1]?.startsWith("-") ? null : folderAt(w[1] ?? "~", here);
      continue;
    }
    if (/^(?:\S*[\\/])?codex(?:\.exe|\.cmd)?$/.test(w[0] ?? "") && w[1] === "exec") {
      const rest = w.slice(2);
      if (info(rest)) continue;
      const cd = rest.findIndex(a => a === "-C" || a === "--cd");
      out.push({ kind: "codex", via: "exec", cwd: placed(cd >= 0 ? rest[cd + 1] ?? null : null), ...launchArgs(rest) });
      continue;
    }
    // Claude · Antigravity 의 한 번 실행(claude -p · agy -p)도 같은 맡김입니다.
    const once = a => a === "-p" || a === "--print" || a === "--prompt";
    if (/^(?:\S*[\\/])?(?:claude|agy)(?:\.exe|\.cmd)?$/.test(w[0] ?? "") && w.slice(1).some(once)) {
      const rest = w.slice(1);
      if (!info(rest.filter(a => !once(a)))) out.push({ kind: kindOfProgram(w[0]), via: "exec", cwd: placed(null), ...launchArgs(rest) });
      continue;
    }
    if (!/^(?:\S*[\\/])?hc(?:\.exe)?$/.test(w[0] ?? "") || w[1] !== "run") continue;
    let cwd = null, name = null;
    for (let i = 2; i < w.length; i++) {
      if (w[i] === "-h" || w[i] === "--help") break;
      if (w[i] === "--cwd") cwd = w[i + 1] ?? null;
      if (w[i] === "--name") name = w[i + 1] ?? null;
      if (w[i] === "--" || !w[i].startsWith("-")) {
        const at = w[i] === "--" ? i + 1 : i, rest = w.slice(at + 1);
        if (program(w[at]) && !info(rest)) out.push({ kind: kindOfProgram(w[at]), via: "hc", cwd: placed(cwd), name, ...(/-wt$/.test(w[at]) ? { tree: true } : {}), ...launchArgs(rest) });
        break;
      }
      if (HC_RUN_VALUE.has(w[i])) i++;
    }
  }
  return out;
}
export const agentLaunches = command => launchesOf(command).length;
export const launchesAgent = command => agentLaunches(command) > 0;

// 맡기기 · 결과 적기 같은 장부 일인지입니다. 축 신호에 넣지 않습니다.
// 맡긴 에이전트를 다루는 hc 명령(read · ls · wait · kill 등)과 맡긴 결과 기록을 쓰거나 읽는 조각만입니다(hc exec · hc file 은 실제 일이라 뺌).
const HC_BOOK = /^(?:\S*[\\/])?hc(?:\.exe)?\s+(?:read|ls|get|wait|kill|rm|label|templates|interrupt|send|status)\b/;
function bookkeeping(command) {
  const parts = splitCommands(withoutHeredocs(command)).map(x => unquoted(x).trim()).filter(Boolean);
  return parts.length > 0 && parts.every(p => HC_BOOK.test(p) || /delegations\.log/.test(p));
}

// 도구 항목의 셸 명령 전문입니다. 어댑터가 command 를 주면 그 값(Antigravity 는 detail 이 JSON), 없으면 ```bash 로 감싼 detail, 그것도 없으면 첫 줄입니다.
const commandOf = e => String(e.command || e.detail || e.target || "").replace(/^```\w*\n?/, "").replace(/\n?```\s*$/, "");

// 한 턴의 신호를 셉니다. users: 그 턴에 실제로 보낸 사용자 글(시작한 글과 턴 중에 보탠 글), items: 그 턴에 생긴 항목.
// 거부된 도구는 세지 않고, 실패 · 중간에 멈춘 편집 · 맡김은 세지 않습니다. 읽기만 하는 셸 명령은 읽기, 파일을 바꾸는 셸 명령은 편집으로 셉니다.
// 맡기기 · 결과 적기 같은 장부 일(hc 명령 · 맡긴 결과 기록)은 축 신호에 넣지 않습니다(맡기기만 한 턴이 코딩으로 잡히지 않게).
export function signalsOf(users, items) {
  // inherited: 하위 에이전트를 model 없이 띄워 대화의 모델을 물려받은 수입니다(Claude Agent · Codex spawn_agent · Antigravity invoke_subagent).
  // uncounted: 에이전트로 보이지만 모델에 맡긴 일이 아닌 것입니다(Antigravity 의 그림 만들기). 세지 않습니다.
  const s = { shell: 0, edits: 0, reads: 0, web: 0, images: 0, delegated: 0, inherited: 0 };
  for (const u of users ?? []) {
    s.images += (u?.images?.length ?? 0) + (u?.pictures ?? 0) + (u?.files ?? []).filter(f => IMAGE.test(f?.path ?? f ?? "")).length;
  }
  for (const e of items ?? []) {
    if (e?.kind !== "tool" || e.status === "denied") continue;
    const failed = e.status === "error" || e.status === "stopped";
    if (e.verb === "Run") {
      const cmd = commandOf(e);
      const launched = agentLaunches(cmd);
      if (launched) s.delegated += failed ? 0 : launched;
      else if (bookkeeping(cmd)) continue;
      else {
        const k = shellKind(cmd, e.actions ?? []);
        if (k === "read") s.reads += 1;
        else if (k === "edit") s.edits += failed ? 0 : 1;
        else s.shell += 1;
      }
    } else if (EDIT.has(e.verb)) {
      // 맡긴 결과 기록을 고치는 것은 장부 일입니다.
      if (!/delegations\.log/.test(String(e.target ?? "") + String(e.path ?? ""))) s.edits += failed ? 0 : 1;
    }
    else if (READ.has(e.verb)) s.reads += 1;
    else if (WEB.has(e.verb)) s.web += 1;
    else if (e.verb === "Agent" && !e.uncounted) {
      s.delegated += failed ? 0 : 1;
      if (e.inherited && !failed) s.inherited += 1;
    }
  }
  return s;
}

// HERDR 한국어 판: 한 턴에 띄운 맡김(hc run · codex exec)입니다. 거부 · 실패한 실행과 아직 허용을 기다리는 실행은 뺍니다. 턴 기록의 launches 로 남깁니다.
// at 은 그 명령을 시작한 때(ms, main.js 의 add 가 단 began), done 은 끝난 것을 안 때입니다. 띄운 세션을 찾을 때 봅니다(measure.js). 백그라운드로 돌린 명령(run_in_background)은 바로 끝난 것으로 오므로 done 을 두지 않습니다.
// id 는 그 띄우기의 이름표입니다. 같은 띄우기가 공유 값(LAUNCHING)과 턴 기록에 함께 있을 때 한 번만 셉니다. 시작한 때를 모르면 at · id 가 없습니다.
// 도는 턴은 1초마다 다시 보므로(main.js 의 tellLaunches), 끝난 명령에서 읽은 것은 기억합니다.
const launchMemo = new WeakMap();
export function launchesIn(items, folder = null) {
  const out = [];
  for (const e of items ?? []) {
    if (e?.kind !== "tool" || e.verb !== "Run" || e.status === "denied" || e.status === "error" || e.status === "stopped" || (e.ask && !e.ask.picked)) continue;
    let list = launchMemo.get(e);
    if (!list) {
      const over = e.status === "done", at = e.began;
      list = launchesOf(commandOf(e), folder).map((l, i) => (typeof at === "number" ? { ...l, id: `${at.toString(36)}.${i}.${l.name ?? l.kind ?? ""}`, at, ...(over && !e.input?.run_in_background ? { done: Date.now() } : {}) } : l));
      if (over) launchMemo.set(e, list);
    }
    out.push(...list);
  }
  return out;
}

// HERDR 한국어 판: 대화들이 hc run 으로 띄웠지만 아직 턴 기록에 없는 맡김을 두는 공유 값입니다: [launchesIn 의 값]. 대화 목록이 턴 기록과 함께 봅니다(measure.js 의 launchBook).
// 턴 기록은 턴이 끝나야 남고, 턴 기록을 껐거나 턴 도중 앱 · 탭을 닫으면 남지 않습니다. 그래서 턴 기록에 저장한 것만 뺍니다(main.js 의 tellLaunches · logTurn).
export const LAUNCHING = "chat.launching";
export const launching = () => { const kept = shared(LAUNCHING); return Array.isArray(kept) ? kept : []; };

// HERDR 한국어 판: 대화 하나의 항목에서 (결과를 받은 맡김 수, 맡긴 결과 기록에 적은 줄 수)를 셉니다. Claude 는 턴 끝 훅이 같은 일을 하고(chat_host.rs),
// 훅이 없는 Codex · Antigravity 대화 탭은 이 값으로 턴이 끝날 때 한 번 적으라고 알립니다(main.js).
// 받은 맡김: 끝난 하위 에이전트, 끝난 한 번 실행(codex exec · claude -p · agy -p), hc run 으로 띄운 뒤 그 이름을 hc read 로 읽은 에이전트입니다.
// 적은 줄: 맡긴 결과 기록을 고친 셸 명령 · 파일 변경에 든 "날짜 |" 로 시작하는 줄입니다.
const LOG_LINE = /(?:^|["'\s+])(?:20\d\d-\d\d-\d\d|\$\(date[^)]*\)) \|/gm;
// 끝난 명령에서 센 것은 기억합니다. 턴이 끝날 때마다 대화 전체를 다시 세기 때문입니다.
const tallyMemo = new WeakMap();
function tallyOf(e) {
  let kept = tallyMemo.get(e);
  if (kept) return kept;
  const cmd = commandOf(e);
  kept = { launches: launchesOf(cmd), reads: [...cmd.matchAll(/\bhc\s+read\b([^\n;&|]*)/g)].flatMap(m => words(m[1])), lines: /delegations\.log/.test(cmd) ? (cmd.match(LOG_LINE) ?? []).length : 0 };
  if (["done", "error", "stopped"].includes(e.status)) tallyMemo.set(e, kept);
  return kept;
}
export function delegationTally(entries) {
  let received = 0, logged = 0;
  const names = new Set(), read = new Set();
  for (const e of entries ?? []) {
    if (e?.kind !== "tool" || e.status === "denied" || e.uncounted) continue;
    if (e.verb === "Agent") received += e.status === "done" ? 1 : 0;
    else if (e.verb === "Run") {
      const { launches, reads, lines } = tallyOf(e);
      for (const l of launches) {
        if (l.via === "exec") received += e.status === "done" ? 1 : 0;
        else if (l.name && e.status === "done") names.add(l.name);
      }
      for (const w of reads) if (names.has(w)) read.add(w);
      logged += lines;
    } else if (EDIT.has(e.verb) && /delegations\.log/.test(String(e.target ?? "") + String(e.path ?? ""))) {
      for (const d of e.diffs ?? []) logged += String(d.text ?? "").split("\n").filter(l => l.startsWith("+") && !l.startsWith("+++") && /^\+\s*20\d\d-\d\d-\d\d \|/.test(l)).length;
    }
  }
  return { received: received + read.size, logged };
}

// HERDR 한국어 판: 맡긴 결과 기록에 적은 글(셸 명령 · 파일 변경)을 한데 모읍니다. 적은 것이 없으면 빈 글입니다.
// 따옴표 · 역슬래시 · 빈칸을 빼고 견줍니다(스크립트 안에 적은 줄도 찾게). roster.js 의 unreadableNote 가 못 읽는 줄을 누가 적었는지 가릴 때 씁니다.
const bareText = x => String(x ?? "").replace(/[\\'"`\s]/g, "");
export function loggedText(entries) {
  return (entries ?? []).filter(e => e?.kind === "tool" && e.status !== "denied").map(e => {
    if (e.verb === "Run") return /delegations\.log/.test(commandOf(e)) ? bareText(commandOf(e)) : "";
    return EDIT.has(e.verb) && /delegations\.log/.test(String(e.target ?? "") + String(e.path ?? "")) ? (e.diffs ?? []).map(d => bareText(d.text)).join("") : "";
  }).join("\n").trim();
}
// 기록의 한 줄이 그 글에서 나온 것인지입니다. 날짜는 명령으로 넣기도 해서($(date +%F)) 빼고, 그 뒤 60자로 견줍니다.
export const wroteLine = (wrote, line) => {
  const body = bareText(String(line ?? "").replace(/^[^|]*\|/, "")).slice(0, 60);
  return body.length > 10 && wrote.includes(body);
};

// 신호로 성능 축을 정합니다. 파일을 고쳤으면 코딩, 고치지 않고 그림을 다뤘으면 그림 이해, 그 밖은 추론 · 판단입니다(버그 스크린샷을 붙여 고친 턴은 코딩으로 셈).
export function axisOf(s) {
  if (s.edits > 0) return "agent";
  if (s.images > 0) return "image";
  return "reason";
}

// 모델 id 를 계열 · 판으로 나눕니다(claude-opus-5-5 → opus · 5.5, gpt-6.2-sol → sol · 6.2, gemini-4-neon → neon · 4).
// 별칭(opus · default · auto)처럼 판이 없으면 판은 null 이고, 판정에 쓰지 않습니다.
export function familyOf(id) {
  const s = String(id ?? "");
  let m = s.match(/^claude-([a-z]+)-(\d+(?:-\d+)?)/);
  if (m) return { family: m[1], version: m[2].replace("-", ".") };
  // 뒷부분 전체가 계열입니다(gpt-6.2-sol-mini 는 sol 과 다른 계열이라 등급 모름으로 알림).
  m = s.match(/^gpt-([\d.]+)-([a-z][a-z0-9-]*)$/);
  if (m) return { family: m[2], version: m[1] };
  m = s.match(/^gemini-([\d.]+)-(.+)$/);
  if (m) return { family: m[2], version: m[1] };
  // 판 번호 없이 나온 Gemini(gemini-helium)입니다. 판을 0 으로 두어 후보로 세고, 나중에 번호가 붙은 같은 계열이 나오면 그쪽을 새 판으로 봅니다.
  m = s.match(/^gemini-([a-z][a-z-]*)$/);
  if (m) return { family: m[1], version: "0" };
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
const TIER_BY_NAME = Object.fromEntries(TIERS.map(t => [t.name, t.id]));
// HERDR 한국어 판: Claude 는 별칭(opus)이나 정확한 id(claude-opus-5-6)를 받습니다(표를 덮는 파일에는 id 로 적을 수 있음).
const familyKey = x => `${x.kind}:${familyOf(x.kind === "claude" && !/^claude-/.test(x.model) ? `claude-${x.model}-0` : x.model).family}`;
let TIER_BY_FAMILY = new Map();
// HERDR 한국어 판: 계열 → 등급을 STRENGTHS 로 다시 만듭니다. 표를 덮는 파일(strengths.js 의 overrideTables)을 읽은 뒤 roster.js 가 부릅니다.
export function rebuildTiers() {
  TIER_BY_FAMILY = new Map(STRENGTHS.filter(x => TIER_BY_NAME[x.tier]).map(x => [familyKey(x), TIER_BY_NAME[x.tier]]));
}
rebuildTiers();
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

// 축을 나누던 때의 id(code)를 지금 id 로 바꿉니다.
const axisNow = id => (id === "code" ? "agent" : id);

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
    if (x?.axis) x.axis = axisNow(x.axis);
    if (validRecord(x, now)) out.push(x);
  }
  return out;
}

// 맡긴 결과 줄의 표기를 너그럽게 읽습니다(대소문자 · 띄어쓰기 · 가운뎃점 · 별칭). 에이전트마다 조금씩 다르게 적기 때문입니다.
const squash = x => String(x ?? "").toLowerCase().replace(/[\s·・_\-/]/g, "");
const COMPANY_ALIAS = { claude: "claude", anthropic: "claude", codex: "codex", openai: "codex", gpt: "codex", antigravity: "antigravity", agy: "antigravity", gemini: "antigravity", google: "antigravity" };
const AXIS_ALIAS = {
  coding: "agent", 코딩: "agent", agent: "agent", 에이전트: "agent", 에이전트코딩: "agent", agentcoding: "agent", agentic: "agent",
  code: "agent", 코드: "agent", 코드작성: "agent", codewriting: "agent",
  image: "image", 그림: "image", 그림이해: "image", 이미지: "image", imageunderstanding: "image", vision: "image",
  reason: "reason", 추론: "reason", 판단: "reason", 추론판단: "reason", reasoning: "reason",
};
// HERDR 한국어 판: 회사에 따라 할 수 없는 일(그림 만들기 · 영상과 소리 읽기, strengths.js 의 ABILITIES)입니다. 견줄 수 없으므로 적은 것으로만 세고 순위에는 넣지 않습니다.
const MEDIA_ALIAS = new Set(["그림만들기", "그림생성", "이미지생성", "imagemaking", "imagegeneration", "영상소리", "영상", "소리", "videoaudio", "video", "audio"]);
const OUTCOME_ALIAS = { 받아들임: 1, 수락: 1, accepted: 1, accept: 1, 고쳐씀: 0.5, 고쳐서씀: 0.5, 일부고쳐씀: 0.5, revised: 0.5, 버림: 0, rejected: 0, reject: 0, discarded: 0, discard: 0 };
// 안 씀: 확인하지 않았거나 쓰지 않고 끝난 맡김(멈춤 · 다시 띄움)입니다. 순위에는 넣지 않고, 덜 적힌 맡김 수에서만 뺍니다.
const UNUSED_ALIAS = new Set(["안씀", "쓰지않음", "unused", "notused"]);
const axisIdOf = x => AXIS_ALIAS[squash(x)] ?? null;
// 결과 칸 끝의 괄호 · 문장 부호는 떼고 봅니다(받아들임(확인함) · 받아들임.).
const bareOutcome = x => squash(String(x ?? "").replace(/\([^)]*\)\s*$/, "").replace(/[.!。]+\s*$/, ""));
const outcomeOf = x => OUTCOME_ALIAS[bareOutcome(x)] ?? null;

// 칸 끝의 지적과 그 앞뒤에 붙은 짝 이름입니다: 1 앞의 짝, 2 맞은 수, 3 전체 수, 4 뒤의 짝.
const TAIL_FINDINGS = /(?:^|[\s,·(\[])(?:(?:짝|pair)(?:\s*:\s*|\s+)(\S+?)[\s,·]+)?(?:지적|findings?)\s*:?\s*(\d+)\s*\/\s*(\d+)\s*건?(?:[\s,·]+(?:짝|pair)(?:\s*:\s*|\s+)(\S+))?$/i;

// 맡긴 결과 한 줄을 읽습니다. 축 칸이 없는 예전 줄(`날짜 | 회사/모델/수준 | 맡긴 일 | 결과 | 이유`)은 축이 null 입니다.
// 결과는 그 칸이 결과 낱말과 같은 칸만 봅니다(이유 · 맡긴 일에 "버림" 이 들어 있어도 결과로 보지 않음). 맡긴 일에 | 가 있어도 읽습니다.
// 날짜만 있으면 이 컴퓨터 시간대의 자정으로 봅니다. 줄 모양이 아니면 null, 줄 모양인데 못 읽으면 { bad: true } 입니다.
// 결과가 안 씀인 줄은 { unused: true } 를 붙여 돌려줍니다(모델을 못 읽어도 날짜만 맞으면 읽음).
// HERDR 한국어 판: 결과 칸 뒤의 칸에서 두 값을 더 읽습니다.
// - `지적 <맞은 수>/<전체 수>`(findings): 검토 · 진단의 지적 가운데 맞은 비율입니다. 버림이 아니면 이 비율을 점수(score)로 씁니다.
// - `짝 <이름>`(pair): 같은 일을 여러 모델에 같이 맡긴 짝 비교입니다. 같은 이름의 줄끼리 견줍니다(pairsOf).
// 앞의 | 를 빠뜨려 이유 칸 끝에 `지적 3/4` · `지적 3/4 · 짝 r1` · `짝 r1 지적 3/4` 로 붙은 것도 읽습니다. 짝만 붙은 것은 이유 글(`짝 맺기`)과 가릴 수 없어 읽지 않습니다.
// 축 칸이 위 AXES 가 아니면 axisBad 를 붙입니다(순위 파일이 그 줄을 알림). 그림 만들기 · 영상과 소리(MEDIA_ALIAS)는 안 씀처럼 순위에 넣지 않고 media 를 붙입니다.
export function parseDelegation(line, aliases = {}) {
  // md 표 · 목록 모양(| … | · - …)으로 적은 줄도 읽습니다.
  const f = String(line ?? "").trim().replace(/^[-*]\s+/, "").replace(/^\|\s*/, "").replace(/\s*\|$/, "").split("|").map(x => x.trim());
  if (f.length < 4 || !/^\d{4}-\d{2}-\d{2}/.test(f[0])) return null;
  const day = f[0].match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const at = day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])).getTime() : Date.parse(f[0]);
  const [company, raw, effort] = f[1].split("/").map(x => x.trim());
  const kind = COMPANY_ALIAS[squash(company)];
  const k = f.findIndex((x, i) => i >= 2 && outcomeOf(x) !== null);
  const model = kind ? resolveModel(kind, raw, aliases) : null;
  if (k < 0 && Number.isFinite(at) && f.some((x, i) => i >= 2 && UNUSED_ALIAS.has(bareOutcome(x)))) {
    return { at: new Date(at).toISOString(), kind: kind ?? null, model: model ?? null, effort: effort || null, axis: null, unused: true };
  }
  if (!Number.isFinite(at) || !kind || k < 0 || !model) return { bad: true, at: Number.isFinite(at) ? new Date(at).toISOString() : null };
  // 맡긴 일 칸이 없는 4칸 줄(날짜 | 모델 | 축 | 결과)도 축을 읽습니다.
  const axis = k >= 4 || (k === 3 && axisIdOf(f[2])) ? axisIdOf(f[2]) : null;
  const outcome = outcomeOf(f[k]);
  const out = { at: new Date(at).toISOString(), kind, model, effort: effort || null, axis, outcome, score: outcome };
  if (k >= 4 && MEDIA_ALIAS.has(squash(f[2]))) return { ...out, unused: true, media: true };
  if (k >= 4 && !axis) out.axisBad = true;
  for (const cell of f.slice(k + 1)) {
    const c = cell.replace(/[\s.)\]]+$/, "");
    const m = c.match(TAIL_FINDINGS);
    if (m && Number(m[2]) <= Number(m[3])) out.findings = [Number(m[2]), Number(m[3])];
    const p = m?.[4] ?? m?.[1] ?? c.match(/^(?:짝|pair)(?:\s*:\s*|\s+)(\S+)$/i)?.[1];
    if (p) out.pair = p;
  }
  // 지적 0/0(짚은 것이 없음)은 비율이 없어 결과 값을 그대로 씁니다.
  if (out.findings?.[1] && outcome > 0) out.score = out.findings[0] / out.findings[1];
  return out;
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
  const del = rateOf(g.delegations, d => d.score ?? d.outcome, MIN_DELEGATIONS, now);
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
    // HERDR 한국어 판: 맡겨서 돈 것을 재어 둔 값입니다(measure.js). 맡긴 일 한 건의 걸린 시간 · 환산 금액 중앙값입니다.
    measured: g.measured?.length ?? 0,
    dms: median((g.measured ?? []).map(m => m.ms)),
    dcost: median((g.measured ?? []).map(m => m.cost)),
  };
}

// HERDR 한국어 판: 같은 일을 한 두 결과를 견줍니다. a 가 이기면 1, 지면 0, 같으면 0.5 입니다.
// 지적을 둘 다 적었으면 맞게 짚은 수와 틀린 수를 같이 봅니다: 2 × 맞은 수 ÷ (짚은 수 + 둘 가운데 많이 맞힌 쪽의 수).
// 맞은 비율만 견주면 하나 짚어 하나 맞은 쪽(1/1)이 여섯 짚어 다섯 맞은 쪽(5/6)을 이깁니다.
// 둘 다 맞은 것이 없으면 틀린 것이 적은 쪽입니다. 버림은 늘 지고, 지적이 같거나 한쪽만 적었으면 결과(받아들임 > 고쳐 씀)로 견줍니다.
export function duel(a, b) {
  const side = (x, y) => (x > y ? 1 : x < y ? 0 : 0.5);
  if (a.outcome && b.outcome && a.findings && b.findings) {
    const most = Math.max(a.findings[0], b.findings[0]);
    const f = d => (d.findings[1] + most ? (2 * d.findings[0]) / (d.findings[1] + most) : 1);
    if (f(a) !== f(b)) return side(f(a), f(b));
    if (!most && a.findings[1] !== b.findings[1]) return side(b.findings[1], a.findings[1]);
  }
  return side(a.outcome, b.outcome);
}

// HERDR 한국어 판: 짝 비교(같은 이름의 짝 칸이 붙은 줄들)를 둘씩 견줍니다. 셋 이상에 맡겼으면 둘씩 모두입니다.
// 이름은 대화마다 따로 지어 겹칠 수 있습니다. 날짜가 PAIR_DAYS 일 넘게 떨어진 줄은 다른 일로 보고, 가까운 줄에 같은 모델이 두 번 나오면 어느 줄과 짝인지 몰라 견주지 않습니다.
// 돌려주는 값: [{ label, job(같은 일의 이름, 짝 이름 + 첫 줄의 날짜), at, axis(두 줄의 축이 다르면 null), a, b, won(a 가 이긴 몫, duel) }].
export function pairsOf(delegations) {
  const groups = new Map();
  for (const d of delegations) if (d?.pair && d.outcome != null) (groups.get(d.pair) ?? groups.set(d.pair, []).get(d.pair)).push(d);
  const pairs = [];
  const who = d => ({ kind: d.kind, model: d.model });
  for (const [label, lines] of groups) {
    const jobs = [];
    for (const d of lines.sort((x, y) => Date.parse(x.at) - Date.parse(y.at))) {
      const last = jobs.at(-1);
      if (last && Date.parse(d.at) - Date.parse(last.at(-1).at) <= PAIR_DAYS * DAY) last.push(d);
      else jobs.push([d]);
    }
    for (const job of jobs) {
      if (new Set(job.map(d => `${d.kind}:${d.model}`)).size !== job.length) continue;
      job.forEach((a, i) => {
        for (const b of job.slice(i + 1)) pairs.push({ label, job: `${label} ${job[0].at}`, at: b.at, axis: a.axis === b.axis ? a.axis : null, a: who(a), b: who(b), won: duel(a, b) });
      });
    }
  }
  return pairs;
}

// 턴 기록과 맡긴 결과를 축 · 모델(정확한 id)별로 요약합니다. 최근 WINDOW_DAYS 만 씁니다.
// 되감긴 턴은 실패로, 늦게 알려진 끝 상태(amend)는 그 값으로 바꿔 셉니다. 판이 없는 모델(auto · 별칭)은 비중에만 셉니다.
// resets: 다시 쌓기를 누른 모델({ "kind:id": { at(ms), line(그때 맡긴 결과 기록의 줄 수) } }).
// 그 모델의 판정 묶음(축 · 등급)에는 그 뒤의 턴 · 맡긴 결과만 넣고, 전체 요약(턴 수 · 축 비중 · 기록 시작일 · 덜 적힌 맡김)은 모두 셉니다.
// ack: 덜 적힌 맡김을 넘긴 때({ at(ms), line(그때 맡긴 결과 기록의 줄 수) }). 덜 적힌 수는 그 뒤의 턴 · 결과 줄만 견줍니다.
// 결과가 안 씀인 줄(unused)은 판정 · 맡긴 결과 수에 넣지 않고, 덜 적힌 수를 셀 때만 적은 줄로 봅니다.
// HERDR 한국어 판: measured 는 맡겨서 돈 것을 재어 둔 값({ at, kind, model, ms, cost }, measure.js)이고, 모델별 요약(overall)에만 넣습니다.
export function summarize(records, delegations = [], now = Date.now(), resets = {}, ack = null, measured = []) {
  const from = now - WINDOW_DAYS * DAY;
  const unparsed = delegations.bad ?? 0, total = delegations.total;
  const reset = (kind, model) => resets?.[`${kind}:${model}`];
  const keepTurn = t => !reset(t.kind, t.model) || Date.parse(t.at) >= reset(t.kind, t.model).at;
  // 결과 줄은 날짜만 있어, 기준 줄 수를 알면 그 뒤 줄만, 모르거나 기록이 그보다 줄었으면(손으로 지움) 누른 다음 날부터 셉니다.
  const keepDel = d => {
    const r = reset(d.kind, d.model);
    if (!r) return true;
    const byLine = typeof r.line === "number" && typeof d.line === "number" && !(typeof total === "number" && total < r.line);
    return byLine ? d.line >= r.line : Date.parse(d.at) > r.at;
  };
  const inWindow = x => { const t = Date.parse(x?.at); return t >= from && t <= now + DAY; };
  const rewound = new Set(), amended = new Map();
  for (const e of records) {
    if (!e.event || !inWindow(e)) continue;
    if (e.event === "rewind") rewound.add(e.turn);
    else if (e.event === "amend" && END.includes(e.end)) amended.set(e.turn, e.end);
  }
  const turns = records.filter(x => !x.event && inWindow(x)).map(t => ({ ...t, end: amended.get(t.id) ?? t.end, rewound: rewound.has(t.id) }));
  // 판정 묶음에 넣는 것(다시 쌓기 뒤)입니다.
  const judgedTurns = turns.filter(keepTurn);
  const kept = delegations.filter(d => d && !d.unused && keepDel(d));
  const dels = kept.filter(d => d.axis && inWindow(d));
  // 아래 순위 확인 주기는 판정 창 밖까지 센 누적 건수로 셉니다(창에서 빠지는 만큼 들어와도 주기가 멈추지 않게).
  const allCount = new Map();
  for (const d of kept) if (d.axis) allCount.set(`${d.axis}:${d.kind}:${d.model}`, (allCount.get(`${d.axis}:${d.kind}:${d.model}`) ?? 0) + 1);
  const axes = AXES.map(axis => {
    const groups = new Map();
    const group = (kind, model) => {
      const k = `${kind}:${model}`;
      if (!groups.has(k)) groups.set(k, { kind, model, turns: [], delegations: [], all: allCount.get(`${axis.id}:${k}`) ?? 0 });
      return groups.get(k);
    };
    const mine = turns.filter(t => t.axis === axis.id);
    for (const t of judgedTurns) if (t.axis === axis.id && familyOf(t.model).version) group(t.kind, t.model).turns.push(t);
    for (const d of dels) if (d.axis === axis.id) group(d.kind, d.model).delegations.push(d);
    // 창 밖 결과만 있는 모델도 누적 건수(탐색 완료 · 아래 순위 확인)는 셉니다.
    for (const d of kept) if (d.axis === axis.id) group(d.kind, d.model);
    return { id: axis.id, turns: mine.length, share: turns.length ? mine.length / turns.length : 0, models: [...groups.values()].map(g => statsOf(g, now)) };
  });
  // 축과 상관없이 모은 모델별 요약입니다(등급 단위 탐색 · 등급 판정용). 축 칸이 없는 예전 맡긴 결과도 여기에는 셉니다.
  const pooledAll = new Map();
  for (const d of kept) pooledAll.set(`${d.kind}:${d.model}`, (pooledAll.get(`${d.kind}:${d.model}`) ?? 0) + 1);
  const pooled = new Map();
  const pool = (kind, model) => {
    const k = `${kind}:${model}`;
    if (!pooled.has(k)) pooled.set(k, { kind, model, turns: [], delegations: [], all: pooledAll.get(k) ?? 0 });
    return pooled.get(k);
  };
  for (const t of judgedTurns) if (familyOf(t.model).version) pool(t.kind, t.model).turns.push(t);
  for (const d of kept) pool(d.kind, d.model).delegations.push(...(inWindow(d) ? [d] : []));
  for (const m of measured ?? []) {
    if (!m?.kind || !familyOf(m.model).version || !inWindow(m)) continue;
    if (reset(m.kind, m.model) && Date.parse(m.at) < reset(m.kind, m.model).at) continue;
    (pool(m.kind, m.model).measured ??= []).push(m);
  }
  const overall = [...pooled.values()].map(g => statsOf(g, now));
  const counted = delegations.filter(d => d && !d.unused && inWindow(d));
  // 턴 기록이 센 맡김(hc run · Agent 도구) 가운데 맡긴 결과가 적히지 않은 수입니다. 턴 기록이 있는 기간만 견줍니다.
  // v3 기록부터 실제로 에이전트를 띄운 hc run 만 세므로(launchesAgent), 그 전 기록(글에 hc run 이 든 명령까지 셈)은 뺍니다.
  // 끝난 지 한 시간이 안 된 턴의 맡김은 아직 도는 중일 수 있어 덜 적힌 수에서 뺍니다(맡김 수에는 셈).
  // 넘긴 때(ack)가 있으면 그 뒤에 끝난 턴과, 그때 줄 수 뒤에 덧붙은 결과 줄만 견줍니다(기록이 그보다 줄었으면 날짜로).
  const afterAck = t => !ack?.at || Date.parse(t.at) >= ack.at;
  const lineAfterAck = d => {
    if (!ack?.at) return true;
    const byLine = typeof ack.line === "number" && typeof d.line === "number" && !(typeof total === "number" && total < ack.line);
    return byLine ? d.line >= ack.line : Date.parse(d.at) > ack.at;
  };
  const counting = turns.filter(t => (t.v ?? 0) >= 3 && afterAck(t));
  const firstTurn = counting.reduce((m, t) => Math.min(m, Date.parse(t.at) || m), Infinity);
  // 모델을 정해 맡긴 것만 셉니다. 모델 없이 띄운 하위 에이전트(inherited)는 등급별 맡김이 아니라 따로 셉니다(이 대화의 모델이 그대로 돎).
  const named = t => Math.max(0, (t.signals?.delegated ?? 0) - (t.signals?.inherited ?? 0));
  const delegatedTurns = counting.reduce((a, t) => a + named(t), 0);
  // 하위 에이전트를 model 없이 띄워 대화의 모델을 물려받은 수입니다(이 값을 세기 전 기록은 0 으로 셈).
  const inherited = turns.filter(t => (t.v ?? 0) >= 3).reduce((a, t) => a + (t.signals?.inherited ?? 0), 0);
  const settledTurns = counting.filter(t => Date.parse(t.at) < now - HOUR).reduce((a, t) => a + named(t), 0);
  const loggedSince = delegations.filter(d => d && inWindow(d) && lineAfterAck(d) && Date.parse(d.at) >= firstTurn - DAY).length;
  const first = [...turns, ...counted].reduce((m, t) => Math.min(m, Date.parse(t.at) || m), Infinity);
  return {
    at: now, turns: turns.length, delegations: counted.length, since: Number.isFinite(first) ? localDay(first) : null,
    delegatedTurns, unlogged: Math.max(0, settledTurns - loggedSince), inherited, unparsed, axes, overall,
    // 축 칸을 못 읽은 결과 줄의 번호(1부터)입니다. 순위 파일이 고치라고 알립니다.
    axisBad: delegations.filter(d => d?.axisBad && inWindow(d)).map(d => (typeof d.line === "number" ? d.line + 1 : null)).filter(x => x != null),
    // 짝 비교 차례는 누적으로 세므로 창 밖의 것까지 담고, 순위에는 rank 가 창 안의 것만 씁니다.
    pairs: pairsOf(kept),
  };
}

const metricOf = (b, m) => (m === "iq" ? b?.iq?.[0] : b?.[m]);

const mean = xs => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
// 지표마다 표의 가장 낮은 값을 0, 가장 높은 값을 1 로 바꾼 값입니다(없으면 null).
function scaled(row, m) {
  const v = metricOf(row, m);
  if (typeof v !== "number") return null;
  const all = BENCH.map(b => metricOf(b, m)).filter(x => typeof x === "number");
  const lo = Math.min(...all), hi = Math.max(...all);
  return hi > lo ? (v - lo) / (hi - lo) : 1;
}

// HERDR 한국어 판: 독립 기관의 수치로 본, 칸 평균보다 얼마나 높은지입니다(-1~1, 견줄 수치가 없으면 null). pool 과 같은 순서로 돌려줍니다.
// 두 모델이 같이 잰 시험만 견주고(한쪽에만 있는 시험으로 유리해지지 않게), 기관마다 평균한 뒤 기관끼리 평균해 어느 기관이든 한 표씩 치고, 칸의 다른 모델들과의 차이를 평균합니다.
export function publicEdge(axis, pool) {
  const pair = (a, b) => {
    const by = new Map();
    for (const m of axis.metrics) {
      const x = scaled(a.bench, m), y = scaled(b.bench, m);
      if (x == null || y == null) continue;
      by.set(metricBy(m), [...(by.get(metricBy(m)) ?? []), x - y]);
    }
    return by.size ? mean([...by.values()].map(mean)) : null;
  };
  return pool.map(c => {
    const d = pool.filter(o => o !== c).map(o => pair(c, o)).filter(x => x != null);
    return d.length ? mean(d) * (d.length / (d.length + 1)) : null;
  });
}

// 그 축의 공개 지표 값들입니다: [["Terminal-Bench 4.1", 73.2, "Artificial Analysis"], ["Terminal-Bench 4.1", 67.2, "Vals AI"]].
export const publicValues = (axis, row) => axis.metrics.map(m => [METRICS[m], metricOf(row, m), metricBy(m)]).filter(([, v]) => typeof v === "number");

// HERDR 한국어 판: 이 칸의 모델이 둘 이상 나오는 회사 발표 줄입니다(strengths.js 의 ANNOUNCED). scores 는 이 칸의 모델 것만 남깁니다.
export function announcedIn(axis, pool) {
  const ids = pool.map(c => c.id);
  return ANNOUNCED.filter(r => r.axes.includes(axis.id))
    .map(({ by, at, url, test, scores }) => ({ by, at, url, test, scores: Object.fromEntries(ids.filter(id => typeof scores[id] === "number").map(id => [id, scores[id]])) }))
    .filter(r => Object.keys(r.scores).length > 1);
}

// HERDR 한국어 판: 회사 발표에서 그 모델이 같은 칸의 다른 모델보다 얼마나 앞섰는지입니다(-1~1, 견준 줄이 없으면 0). pool 과 같은 순서로 돌려줍니다.
// 둘이 같이 나온 줄만 견줘(차이 ÷ 높은 점수), 회사마다 평균한 뒤 회사끼리 평균해 회사 하나가 한 표입니다. 회사끼리 엇갈리면 서로 지워지고, 한 회사만 견줬으면 SINGLE_COMPANY_WEIGHT 만 칩니다.
// 발표한 회사의 모델이 이긴 줄은 OWN_WIN_WEIGHT 만 치고, 진 줄은 그대로 칩니다(자기에게 불리한 결과를 그대로 낸 것). 마지막으로 칸의 다른 모델들과의 차이를 평균합니다.
export function companyEdge(axis, pool) {
  const rows = announcedIn(axis, pool);
  const pair = (a, b) => {
    const votes = new Map();
    for (const r of rows) {
      const x = r.scores[a.id], y = r.scores[b.id];
      if (x == null || y == null || Math.max(x, y) <= 0) continue;
      const winner = x > y ? a : b;
      const d = ((x - y) / Math.max(x, y)) * (winner.kind === r.by ? OWN_WIN_WEIGHT : 1);
      votes.set(r.by, [...(votes.get(r.by) ?? []), d]);
    }
    return mean([...votes.values()].map(mean)) * (votes.size > 1 ? 1 : SINGLE_COMPANY_WEIGHT);
  };
  return pool.map(c => mean(pool.filter(o => o !== c).map(o => pair(c, o))));
}

// HERDR 한국어 판: 짝 비교(pairs, pairsOf 의 값)에서 그 모델이 같은 칸의 다른 모델과 견준 수 · 이긴 수와 앞선 만큼입니다. pool 과 같은 순서로 { n, wins, edge(-1~1) } 를 돌려줍니다.
// 상대마다 (이긴 수 - 진 수) ÷ (견준 수 + PAIR_HALF) 로 적은 수를 낮춰 본 뒤 더해 칸의 모델 수로 나눕니다. 약한 상대와 많이 견준 모델이 유리해지지 않게 하려는 것입니다.
// 견준 적이 없는 상대는 0 으로 봅니다. 칸 밖의 모델(다른 등급 · 이전 판 · 뺀 모델)과 견준 것은 세지 않습니다.
export function pairEdge(pool, pairs) {
  const is = (x, c) => x.kind === c.kind && x.model === c.id;
  return pool.map(c => {
    let n = 0, wins = 0, lead = 0;
    for (const o of pool) {
      if (o === c) continue;
      const won = pairs.flatMap(x => (is(x.a, c) && is(x.b, o) ? [x.won] : is(x.b, c) && is(x.a, o) ? [1 - x.won] : []));
      const sum = won.reduce((a, w) => a + w, 0);
      n += won.length;
      wins += sum;
      lead += (2 * sum - won.length) / (won.length + PAIR_HALF);
    }
    return { n, wins, edge: lead / pool.length };
  });
}

// 공개 수치를 확인한 지 오래됐는지입니다.
export function publicStale(now = Date.now()) {
  return (now - Date.parse(BENCH_CHECKED)) / DAY > STALE_DAYS;
}

const EMPTY = { delegations: 0, allDelegations: 0, delN: 0, delSum: 0, turns: 0, judged: 0, relN: 0, relSum: 0, rewound: 0, ms: null, cost: null, measured: 0, dms: null, dcost: null };

// 후보 하나의 요약입니다. 그 판의 맡긴 결과가 모자라면 같은 계열의 이전 판 기록을 비율에만 더해 보고 older 로 표시합니다.
// 탐색 건수 · 아래 순위 확인 주기(allDelegations)와 창 안 건수(delegations)는 그 판의 기록만 셉니다. 이전 판도 후보면(둘 다 목록에 있음) 더하지 않습니다.
// 다시 쌓기를 누른 모델(fresh)은 이전 판 기록도 더하지 않습니다(바뀐 모델의 예전 기록이라).
function candidateStats(c, models, candidateIds, fresh = false) {
  const own = models.find(m => m.kind === c.kind && m.model === c.id) ?? EMPTY;
  const fam = familyOf(c.id);
  const older = fresh || own.delegations >= MIN_DELEGATIONS ? [] : models.filter(m => m.kind === c.kind && m.model !== c.id && !candidateIds.has(`${m.kind}:${m.model}`)
    && familyOf(m.model).family === fam.family && newer(fam.version, familyOf(m.model).version));
  const all = [own, ...older];
  const add = k => all.reduce((a, m) => a + (m[k] ?? 0), 0);
  const s = {
    delegations: own.delegations, allDelegations: own.allDelegations, delN: add("delN"), delSum: add("delSum"), turns: add("turns"), judged: add("judged"),
    relN: add("relN"), relSum: add("relSum"), rewound: add("rewound"),
    ms: own.ms ?? older.find(m => m.ms != null)?.ms ?? null, cost: own.cost ?? older.find(m => m.cost != null)?.cost ?? null,
    shifted: all.some(m => m.delShifted || m.relShifted), older: older.some(m => m.delegations || m.turns),
    // 맡긴 일의 재어 둔 값은 그 판의 것만 씁니다.
    measured: own.measured ?? 0, dms: own.dms ?? null, dcost: own.dcost ?? null,
  };
  s.accepted = s.delN ? s.delSum / s.delN : null;
  s.acceptedLow = lowerBound(s.delSum, s.delN);
  s.reliable = s.relN ? s.relSum / s.relN : null;
  return s;
}

// 한 칸 안의 순서입니다: 받아들임 하한 + 그 축의 짝 비교에서 앞선 만큼(5% 단위) > 등급 전체의 짝 비교 승률(10% 단위) > 턴 안정성(5% 단위) > 공개 점수(회사 발표의 차이를 더함, PUBLIC_STEP 단위) > 환산 금액 > 걸린 시간 > 공개 점수의 남은 차이.
// 비용을 공개 점수 뒤에 두는 까닭: 업무에 쓰는 순위라 품질이 먼저이고, 비싼 모델은 사용자가 설정에서 직접 뺄 수 있습니다.
// HERDR 한국어 판: 금액 · 시간은 맡긴 일을 재어 둔 값(dcost · dms)을 먼저 쓰고, 없으면 대화 탭 턴의 값(cost · ms)을 씁니다.
// 맡긴 일의 금액 · 시간은 NEAR 배 안의 차이를 같게 봅니다.
// 등급 전체의 짝 비교 승률 · 턴 안정성 · 금액은 칸의 모든 후보가 알 때만 봅니다(일부만 알면 모르는 쪽이 늘 지고, 금액은 순서가 돌고 돌아 입력 순서에 따라 1위가 바뀜).
// use 는 rank 가 칸마다 정합니다: { cost, rel, pair, del }(del: 맡긴 일의 재어 둔 값을 씀). 예전처럼 (a, b, useCost, useRel) 로도 부릅니다.
export function byMerit(a, b, use = {}, useRel = false) {
  if (typeof use !== "object" || use === null) use = { cost: Boolean(use), rel: useRel };
  const low = x => x.expectedLow ?? (x.delegations >= MIN_DELEGATIONS ? x.acceptedLow : null);
  const q = x => (low(x) == null ? -1 : Math.max(0, Math.round((low(x) + (x.duel ?? 0)) * 20)));
  const p = x => (use.pair && x.pairN ? Math.round((x.pairWins / x.pairN) * 10) : -1);
  const r = x => (use.rel && x.reliable != null ? Math.round(x.reliable * 20) : -1);
  const near = v => Math.round(Math.log(v) / Math.log(NEAR));
  const cost = use.del ? near(a.dcost) - near(b.dcost) : use.cost ? a.cost - b.cost : 0;
  const ms = use.del ? near(a.dms) - near(b.dms) : (a.ms ?? Infinity) - (b.ms ?? Infinity);
  const pub = x => (x.public ?? -1) + (x.edge ?? 0), step = x => Math.round(pub(x) / PUBLIC_STEP);
  return q(b) - q(a) || p(b) - p(a) || r(b) - r(a)
    || step(b) - step(a)
    || cost
    || (Number.isNaN(ms) ? 0 : ms)
    || pub(b) - pub(a)
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

// HERDR 한국어 판: 그 축 결과가 모자란 후보가 있는 칸(basis "mixed")에서 후보마다 볼 받아들임 비율의 하한입니다.
// 그 축 결과(이 판의 것만)에, PUBLIC_UNTIL 건에서 모자란 만큼을 "등급 평균 + 공개 점수가 칸 평균보다 높은 만큼" 으로 채웁니다. 공개 수치가 없는 후보는 등급 평균으로 채웁니다.
// 회사 발표의 차이(edge)는 공개 점수에 더해 봅니다(COMPANY_WEIGHT 를 곱한 값).
// rows: [{ pub(그 축 공개 점수, publicEdge 의 값 | null), edge(회사 발표의 차이, 없으면 0), n, sum(그 축 결과), tierN, tierSum(등급 결과) }]. 돌려주는 값: 후보마다 { low, short(채운 건수) }.
export function expected(rows) {
  const total = of => rows.reduce((a, r) => a + of(r), 0), count = total(r => r.tierN);
  const mean = count ? total(r => r.tierSum) / count : 0.5;
  const pubs = rows.map(r => r.pub).filter(p => p != null);
  const avg = pubs.length ? pubs.reduce((a, b) => a + b, 0) / pubs.length : 0;
  return rows.map(r => {
    const short = Math.max(PUBLIC_UNTIL - r.n, 0);
    const guess = Math.min(1, Math.max(0, mean + PUBLIC_WEIGHT * ((r.pub == null ? 0 : r.pub - avg) + (r.edge ?? 0))));
    const n = r.n + short * PUBLIC_TRUST;
    return { low: lowerBound(((r.sum + short * guess) / (r.n + short)) * n, n), short };
  });
}

// 축 · 등급마다 다음에 맡길 모델과 순서를 정합니다.
// cands: 이 컴퓨터에서 쓸 수 있는 모델({ kind, launch, id, name, tier, bench, benchOther }, roster.js 의 candidatesOf),
// summary: summarize 의 값, manual: 설정에서 축마다 고른 회사({ agent: "codex" }).
// 칸의 state: pinned(사용자 지정) · only(후보 하나) · explore(그 축 결과가 모자란 후보 채우는 중) · refill(누적은 채웠지만 창 안 결과가 모자란 후보 채우는 중) · mine(기록으로 고름) · check(아래 순위 확인 차례),
// basis: 순위를 매길 때 쓴 기록(axis 그 축 · mixed 그 축 + 모자란 만큼 공개 수치). 후보의 delegations 등은 그 축 기록의 값입니다.
// 순위(rank, 1부터)는 탐색 중에도 매깁니다. order 는 다음에 맡길 모델이 맨 앞이고 나머지는 순위대로입니다. left 는 그 축에서 더 채울 건수입니다.
// mixed 칸의 후보에는 공개 수치로 채운 건수(short)와 견줄 때 쓴 하한(expectedLow)이 붙습니다.
// announced: 그 칸의 모델이 둘 이상 나온 회사 발표 줄(announcedIn), 후보의 edge 는 거기서 앞선 만큼에 COMPANY_WEIGHT 를 곱한 값입니다(화면 · 순위 파일의 참고 수치).
// 후보의 duelN · duelWins 는 그 축에서 같은 칸의 모델과 견준 수 · 이긴 수(pairN · pairWins 는 등급 전체), duel 은 거기서 앞선 만큼(pairEdge)에 PAIR_WEIGHT 를 곱해 받아들임 하한에 더하는 값입니다.
// tiers[].pairWith 는 짝 비교 차례일 때 같이 맡길 두 모델입니다. 서로 견준 수가 가장 적은 둘을 골라, 견준 적 없는 상대가 남지 않게 합니다.
// saved: 아끼는 회사이거나 하나씩 빼서(off: true) cands 에 없는 모델들입니다(cands 와 같은 모양, roster.js 의 withoutSaving · withoutOff). 고르는 데는 쓰지 않고, 등급마다 기록만 붙여 tiers[].saved 로 화면에 보입니다.
// explore: 전체 탐색 진행 { need, got, settled(다 채운 칸), total(채울 칸), per(칸마다 모델별 건수) }. 회사를 지정한 축과 후보가 하나인 등급은 셈에서 뺍니다.
export function rank(cands, summary, manual = {}, now = Date.now(), resets = {}, saved = []) {
  const candidateIds = new Set([...cands, ...saved].map(c => `${c.kind}:${c.id}`));
  const fresh = c => Boolean(resets?.[`${c.kind}:${c.id}`]);
  const pinnedIn = (axisId, pool) => Boolean(manual?.[axisId] && pool.some(c => c.kind === manual[axisId]));
  const statsIn = (models, c) => candidateStats(c, models ?? [], candidateIds, fresh(c));
  const axisModels = id => summary?.axes?.find(x => x.id === id)?.models;
  const recentPairs = (summary?.pairs ?? []).filter(x => Date.parse(x.at) >= now - WINDOW_DAYS * DAY);
  // 칸의 탐색에서 모자란 건수입니다(누적). 판정 창(90일)에서 빠져도 탐색으로 되돌아가지 않고, 창 안 기록만 모자라면 refill 로 다시 채웁니다.
  const need = st => Math.max(MIN_DELEGATIONS - st.allDelegations, 0);
  const tierInfo = TIERS.map(tier => {
    const pool = cands.filter(c => c.tier === tier.id);
    const stats = new Map(pool.map(c => [c, statsIn(summary?.overall, c)]));
    const cells = new Map(AXES.map(a => [a.id, new Map(pool.map(c => [c, statsIn(axisModels(a.id), c)]))]));
    // 채울 축입니다. 회사를 지정한 축은 채우지 않습니다.
    const open = pool.length > 1 ? AXES.filter(a => !pinnedIn(a.id, pool)).map(a => a.id) : [];
    const filling = open.filter(id => pool.some(c => need(cells.get(id).get(c)) > 0));
    return { id: tier.id, pool, stats, cells, open, filling };
  });
  const axes = AXES.map(axis => {
    const s = summary?.axes?.find(x => x.id === axis.id);
    const pinned = manual?.[axis.id] ?? null;
    const tiers = tierInfo.map(ti => {
      if (!ti.pool.length) return { id: ti.id, state: "none", basis: null, order: [] };
      const own = ti.cells.get(axis.id);
      const edge = new Map(companyEdge(axis, ti.pool).map((e, i) => [ti.pool[i], COMPANY_WEIGHT * e]));
      const pub = new Map(publicEdge(axis, ti.pool).map((e, i) => [ti.pool[i], e]));
      // 그 축 결과가 모자란 후보가 있으면 모자란 만큼 공개 수치로 채웁니다.
      const basis = ti.pool.length < 2 || ti.pool.every(c => own.get(c).delegations >= PUBLIC_UNTIL) ? "axis" : "mixed";
      const filled = new Map();
      if (basis === "mixed") {
        const of = (models, c) => models?.find(m => m.kind === c.kind && m.model === c.id) ?? EMPTY;
        const out = expected(ti.pool.map(c => {
          const mine = of(s?.models, c), all = of(summary?.overall, c);
          return { pub: pub.get(c), edge: edge.get(c), n: mine.delN, sum: mine.delSum, tierN: all.delN, tierSum: all.delSum };
        }));
        ti.pool.forEach((c, i) => filled.set(c, { expectedLow: out[i].low, short: out[i].short }));
      }
      // 맡긴 일의 재어 둔 값은 축을 몰라 등급 기록의 값을 씁니다.
      const tierOnly = c => { const t = ti.stats.get(c); return { measured: t.measured, dms: t.dms, dcost: t.dcost }; };
      const here = pairEdge(ti.pool, recentPairs.filter(x => x.axis === axis.id)), across = pairEdge(ti.pool, recentPairs);
      const duels = new Map(ti.pool.map((c, i) => [c, { duelN: here[i].n, duelWins: here[i].wins, duel: PAIR_WEIGHT * here[i].edge, pairN: across[i].n, pairWins: across[i].wins }]));
      const rows = ti.pool.map(c => ({
        ...c, public: pub.get(c), values: c.bench ? publicValues(axis, c.bench) : [], edge: edge.get(c),
        ...own.get(c), ...tierOnly(c), ...filled.get(c), ...duels.get(c),
        tierDelegations: ti.stats.get(c).delegations, explored: own.get(c).allDelegations, left: Math.max(MIN_DELEGATIONS - own.get(c).delegations, 0),
        reset: resets?.[`${c.kind}:${c.id}`]?.at ?? null,
      }));
      const use = {
        cost: rows.every(c => c.cost != null),
        rel: rows.every(c => c.judged >= MIN_TURNS && c.reliable != null),
        pair: rows.every(c => c.pairN >= MIN_PAIRS),
        del: rows.every(c => c.measured >= MIN_MEASURED && c.dcost != null && c.dms != null),
      };
      const order = [...rows].sort((a, b) => byMerit(a, b, use));
      order.forEach((c, i) => { c.rank = i + 1; });
      let state, pick;
      if (pinnedIn(axis.id, ti.pool)) {
        state = "pinned";
        pick = order.find(c => c.kind === pinned);
      } else if (rows.length === 1) {
        state = "only";
        pick = order[0];
      } else if (rows.some(c => c.left)) {
        // 그 축 결과가 가장 적은 후보부터 채웁니다. 같으면 등급 전체가 적은 쪽, 그 축의 공개 점수가 높은 쪽입니다.
        // 채우지 않으면 기록이 많은 모델이 하한이 높아 늘 1위라, 나머지 모델은 견줄 기회가 없습니다.
        state = ti.filling.includes(axis.id) ? "explore" : "refill";
        pick = [...rows].sort((a, b) => b.left - a.left || a.tierDelegations - b.tierDelegations || (b.public ?? -1) + b.edge - (a.public ?? -1) - a.edge || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0];
      } else {
        // 탐색을 마친 칸은 누적 EXPLORE_EVERY 번에 한 번 1위가 아닌 모델을 차례로 확인합니다(후보가 셋 이상이면 3위도 돌아가며).
        const done = rows.reduce((a, c) => a + c.allDelegations, 0);
        state = done % EXPLORE_EVERY === EXPLORE_EVERY - 1 ? "check" : "mine";
        pick = order[state === "check" ? 1 + (Math.floor(done / EXPLORE_EVERY) % (order.length - 1)) : 0];
      }
      return { id: ti.id, state, basis, use, order: [pick, ...order.filter(c => c !== pick)], announced: announcedIn(axis, ti.pool) };
    });
    return { id: axis.id, name: axis.name, share: s?.share ?? 0, turns: s?.turns ?? 0, pinned, tiers };
  });
  // 등급마다 후보와 그 등급(모든 축)의 맡긴 결과입니다. 왼쪽 메뉴 · 설정의 등급별 탐색에 씁니다.
  // state 는 지정하지 않은 축 칸의 상태가 모두 같을 때 그 상태(check 이면 아래 순위 확인 차례), 갈리면 null 입니다.
  // next 는 지정하지 않은 축 칸의 다음이 모두 같을 때 그 모델, 갈리면 null 입니다. exploring 은 채울 칸이 남았는지입니다.
  // 후보마다 kinds 는 축별 누적 맡긴 결과 수, explored · need 는 채울 축에서 채운 건수(축마다 MIN_DELEGATIONS 까지)와 필요한 건수입니다.
  // family 는 설정 › 모델에서 하나씩 뺄 때 쓰는 계열이고, off 는 그렇게 뺀 모델인지입니다.
  const rowOf = (c, st, kinds, open) => ({ kind: c.kind, launch: c.launch, id: c.id, name: c.name, family: familyOf(c.id).family, ...(c.off ? { off: true } : {}), ...st, kinds,
    explored: open.reduce((a, id) => a + Math.min(kinds[id], MIN_DELEGATIONS), 0), need: open.length * MIN_DELEGATIONS, reset: resets?.[`${c.kind}:${c.id}`]?.at ?? null });
  // 모델을 모두 뺀 등급(후보 없이 saved 만 남음)도 넣어, 화면에서 다시 넣을 수 있게 합니다. order 가 비고 next 는 null 입니다.
  const tierView = tierInfo.filter(ti => ti.pool.length || saved.some(c => c.tier === ti.id)).map(ti => {
    // 채울 축이 없는 등급(후보 하나 · 모두 지정)은 진행을 모든 축으로 셉니다.
    const open = ti.open.length ? ti.open : AXES.map(a => a.id);
    const rows = ti.pool.map(c => rowOf(c, ti.stats.get(c), Object.fromEntries(AXES.map(a => [a.id, ti.cells.get(a.id).get(c).allDelegations])), open));
    let next = null, state = null;
    // 지정하지 않은 축 칸들의 순위가 모두 같은 모델은 그 순위를 붙이고, 모두 붙으면 순위대로 놓습니다.
    const cells = axes.map(a => a.tiers.find(x => x.id === ti.id)).filter(x => x && x.state !== "pinned" && x.order.length > 1);
    for (const r of rows) {
      const ranks = new Set(cells.map(x => x.order.find(c => c.kind === r.kind && c.id === r.id)?.rank));
      r.rank = ranks.size === 1 ? [...ranks][0] ?? null : null;
    }
    if (cells.length && rows.every(r => r.rank)) rows.sort((a, b) => a.rank - b.rank);
    if (cells.length && cells.every(x => x.state === cells[0].state)) state = cells[0].state;
    if (rows.length > 1) {
      const picks = new Set(cells.map(x => x.order[0].id));
      next = picks.size === 1 ? [...picks][0] : null;
    }
    // 짝 비교 차례: 이 등급에 맡긴 결과 PAIR_EVERY 건마다 한 번입니다(탐색 중에도, 두 모델의 건수를 같이 채움).
    const inPool = x => ti.pool.some(c => c.kind === x.kind && c.id === x.model);
    // 셋 이상에 같이 맡긴 짝은 견준 수가 아니라 한 번으로 셉니다.
    const done = (summary?.pairs ?? []).filter(x => inPool(x.a) && inPool(x.b));
    const pairsDone = new Set(done.map(x => x.job)).size;
    const results = rows.reduce((a, c) => a + c.allDelegations, 0);
    const pair = rows.length > 1 && Math.floor(results / PAIR_EVERY) > pairsDone;
    const met = (a, b) => done.filter(x => [a, b].every(c => [x.a, x.b].some(y => y.kind === c.kind && y.model === c.id))).length;
    const pairWith = pair ? rows.flatMap((a, i) => rows.slice(i + 1).map(b => [a, b]))
      .sort((p, q) => met(...p) - met(...q) || p[0].allDelegations + p[1].allDelegations - q[0].allDelegations - q[1].allDelegations)[0] : [];
    const kept = saved.filter(c => c.tier === ti.id).map(c => rowOf(c, statsIn(summary?.overall, c), Object.fromEntries(AXES.map(a => [a.id, statsIn(axisModels(a.id), c).allDelegations])), open));
    return { id: ti.id, exploring: ti.filling.length > 0, needed: ti.open.length > 0, state, next, pair, pairWith, pairsDone, order: rows, saved: kept };
  });
  const all = tierInfo.flatMap(ti => ti.open.map(id => ({ done: !ti.filling.includes(id), left: ti.pool.map(c => need(ti.cells.get(id).get(c))) })));
  const explore = {
    need: all.reduce((a, x) => a + x.left.length * MIN_DELEGATIONS, 0),
    got: all.reduce((a, x) => a + x.left.reduce((b, n) => b + MIN_DELEGATIONS - n, 0), 0),
    settled: all.filter(x => x.done).length, total: all.length, per: MIN_DELEGATIONS,
  };
  return {
    at: now, turns: summary?.turns ?? 0, delegations: summary?.delegations ?? 0, since: summary?.since ?? null,
    stale: publicStale(now), checked: BENCH_CHECKED, explore, delegatedTurns: summary?.delegatedTurns ?? 0, unlogged: summary?.unlogged ?? 0, inherited: summary?.inherited ?? 0, unparsed: summary?.unparsed ?? 0,
    axisBad: summary?.axisBad ?? [],
    // 이만큼 맡길 때마다 한 번 아래 순위를 확인합니다(화면의 설명 글).
    every: EXPLORE_EVERY,
    tiers: tierView, axes,
  };
}

const dir = () => `${appHome()}/data/chat/turns`;
const dayOf = ms => new Date(ms).toISOString().slice(0, 10);

// 홈 폴더 기준 경로입니다(~/.config/... → <홈>/.config/...). 윈도우에서도 / 로 이어 씁니다(앱의 파일 기능이 받음).
export const homePath = rel => `${home()}/${String(rel).replace(/^~\//, "")}`;

// 기록 한 줄을 그 기록 시각(UTC)의 하루 파일 끝에 덧붙입니다(폴더가 없으면 만듦). 실패하면 오류를 던집니다.
export async function appendRecord(record) {
  const name = `${dayOf(Date.parse(record.at) || Date.now())}.jsonl`;
  await appendTextFile(`${dir()}/${name}`, `${JSON.stringify(record)}\n`);
}

// 지난 날 파일은 더 바뀌지 않아 한 번 읽은 것을 둡니다(어제 · 오늘 파일만 매번 읽음).
const days = new Map();

// 최근 WINDOW_DAYS 의 기록을 읽고, RETAIN_DAYS 가 지난 파일은 지웁니다. 모양이 다른 줄은 건너뜁니다.
export async function readRecords(now = Date.now()) {
  const drop = dayOf(now - RETAIN_DAYS * DAY), from = dayOf(now - WINDOW_DAYS * DAY), to = dayOf(now + DAY), settled = dayOf(now - DAY);
  const listed = (await listDir(dir()).catch(() => null)) ?? [];
  const found = listed.filter(e => !e.dir && /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(e.name)).map(e => e.name.slice(0, 10));
  for (const d of found.filter(d => d < drop)) await removeFile(`${dir()}/${d}.jsonl`).catch(() => false);
  const out = [];
  for (const d of found.filter(d => d >= from && d <= to).sort()) {
    let lines = days.get(d);
    if (!lines) {
      // 읽은 것만 둡니다(못 읽은 날은 다음에 다시 읽음).
      const read = await readLines(`${dir()}/${d}.jsonl`).catch(() => null);
      if (!read) continue;
      lines = parseLines(read.join("\n"), now);
      if (d < settled) days.set(d, lines);
    }
    out.push(...lines);
  }
  return out;
}

// HERDR 한국어 판: 최근 WINDOW_DAYS 의 턴 기록 가운데 맡김을 띄운 턴만 읽습니다(대화 목록이 30초마다 씀). 지난 날 것은 한 번 읽은 것을 둡니다.
const launchDays = new Map();
export async function launchRecords(now = Date.now()) {
  const from = dayOf(now - WINDOW_DAYS * DAY), settled = dayOf(now - DAY), out = [];
  for (const e of ((await listDir(dir()).catch(() => null)) ?? []).filter(e => !e.dir && /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(e.name))) {
    const d = e.name.slice(0, 10);
    if (d < from) continue;
    let list = launchDays.get(d);
    if (!list) {
      const read = await readLines(`${dir()}/${e.name}`, { contains: ['"launches":['] }).catch(() => null);
      if (!read) continue;
      list = parseLines(read.join("\n"), now);
      if (d < settled) launchDays.set(d, list);
    }
    out.push(...list);
  }
  return out;
}

// 맡긴 결과 기록을 읽습니다. 결과마다 기록 안의 줄 번호(line, 0부터)를 붙여, 다시 쌓기를 누른 뒤 덧붙은 줄만 셀 수 있게 합니다.
// 마지막 20000줄(한 줄 약 200바이트, 약 4 MB)만 판정에 쓰고, 못 읽은 줄 수는 배열의 bad 에, 그 줄은 badLines 에 둡니다. aliases 는 resolveModel 과 같습니다.
export async function readDelegations(aliases = {}) {
  const read = await readLines(homePath(DELEGATION_LOG)).catch(() => undefined);
  const lines = read ?? [];
  const out = [];
  out.bad = 0;
  out.badLines = [];
  // 읽기 실패면 줄 수를 모르는 것으로 둡니다(다시 쌓기 기준 줄을 0 으로 채우지 않게). 파일이 없으면 0줄입니다.
  out.total = read === undefined ? undefined : lines.length;
  const from = Date.now() - WINDOW_DAYS * DAY;
  for (let i = Math.max(0, lines.length - 20000); i < lines.length; i++) {
    const d = parseDelegation(lines[i], aliases);
    // 못 읽은 줄은 판정 창 안(날짜를 못 읽으면 셈)만 세어, 오래된 줄의 경고가 계속 남지 않게 합니다.
    if (d?.bad) {
      if (!d.at || Date.parse(d.at) >= from) { out.bad++; out.badLines.push(lines[i].trim()); }
    } else if (d) out.push({ ...d, line: i });
  }
  return out;
}
