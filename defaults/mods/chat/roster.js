// HERDR 한국어 판: 대화 탭 에이전트에게 붙이는 안내(hc 쓰는 법 + 다른 모델에 맡기기)를 만듭니다.
// 이 컴퓨터에 설치 · 로그인된 Claude · Codex · Gemini 와, 각 CLI 가 알려 준 모델 목록(이름 · 설명 · 기본 표시), 남은 사용량을 넣습니다.
// 모으는 데 몇 초 걸려 shared("chat.roster")에 두고 10분마다 다시 모읍니다(모두 모델을 부르지 않는 요청). 안내는 띄울 때 그 값으로 바로 만듭니다.
// 다른 회사 모델은 등급으로 짝짓지 않고, 그 회사의 설명과 기본 표시로 고르게 합니다.
// 부를 때 쓰는 역할 템플릿(~/.config/herdr-core/templates/<에이전트>-review · -work)도 설치된 에이전트마다 씁니다.
import { exec, knownAgents, machines, shared, setShared } from "herdr";
import { claudeAccount, claudeFacts, codexAccount } from "./sessions.js";
import { STRENGTHS, BENCH, FINDINGS, MEASURED, ADVICE, DELEGATION_LOG } from "./strengths.js";

const KEY = "chat.roster";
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
    const known = await knownAgents({}).catch(() => []);
    const has = key => known.some(a => a.key === key && a.installed);
    const [cAccount, cFacts, xAccount] = await Promise.all([
      has("claude") ? claudeAccount().catch(() => null) : null,
      has("claude") ? claudeFacts().catch(() => null) : null,
      has("codex") ? codexAccount().catch(() => null) : null,
    ]);
    const agents = [];
    if (has("claude") && cAccount && !cAccount.none) agents.push({ kind: "claude", plan: cAccount.plan ?? null, usage: cFacts?.usage ?? [], models: cFacts?.models ?? [] });
    if (has("codex") && xAccount && !xAccount.none) agents.push({ kind: "codex", plan: xAccount.plan ?? null, usage: xAccount.usage ?? [], models: xAccount.models ?? [] });
    // Gemini 는 로그인 · 모델 목록을 묻는 길이 없어(ACP 세션을 열어야 함) 설치 여부만 봅니다.
    if (has("gemini")) agents.push({ kind: "gemini", plan: null, usage: [], models: [] });
    // HERDR 한국어 판: 맡긴 결과 기록(strengths.js 의 DELEGATION_LOG)의 마지막 20줄입니다. 안내에 넣어 다음 고르기의 근거로 씁니다.
    const log = await exec("sh", ["-c", 'tail -n 20 "$HOME/$1" 2>/dev/null', "sh", DELEGATION_LOG.replace(/^~\//, "")], { timeout: 5000 })
      .then(r => r.stdout.split("\n").map(l => l.trim()).filter(Boolean), () => []);
    setShared(KEY, { at: Date.now(), agents, log });
    await writeTemplates(agents.map(a => a.kind));
  } finally {
    busy = false;
  }
}

// 설치된 에이전트마다 검토 · 작업 템플릿을 씁니다. 사람이 고친 템플릿(managed: herdr 줄을 지운 것)은 덮어쓰지 않습니다.
async function writeTemplates(kinds) {
  const files = [];
  for (const kind of kinds) {
    const c = COMMANDS[kind];
    if (!c) continue;
    for (const [role, body, about] of [["review", REVIEW, "읽기 전용 검토"], ["work", WORK, "범위를 정한 작업자"], ["work-wt", WORK_WT, "새 git worktree 에서 일하는 작업자"]]) {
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
  if (!files.length) return;
  const script = [
    'dir="${XDG_CONFIG_HOME:-$HOME/.config}/herdr-core/templates"',
    'mkdir -p "$dir" || exit 0',
    'while [ $# -ge 2 ]; do',
    '  f="$dir/$1.md"',
    '  if [ ! -f "$f" ] || grep -qx "managed: herdr" "$f"; then printf "%s" "$2" > "$f"; fi',
    '  shift 2',
    'done',
  ].join("\n");
  await exec("sh", ["-c", script, "sh", ...files], { timeout: 10000 }).catch(() => null);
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
  const agents = roster?.agents ?? [];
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
  } else {
    lines.push("부를 수 있는 에이전트를 아직 모르면 `hc templates` 와 각 CLI 의 설치 여부를 보고 고릅니다.");
  }
  lines.push(
    "",
    "본 작업(설계 · 고치기 · 시험 · 커밋 · 보고)은 지금 대화가 하고, 아래 조각만 등급에 맞는 모델에 나눠 맡깁니다.",
    "등급과 강점은 아래 \"근거 있는 강점\" 을 먼저 보고, 거기 없는 모델만 위 목록의 설명과 (기본) 표시로 고릅니다.",
    "- 무거움(그 회사가 가장 뛰어나다고 한 모델): 막힌 원인 진단, 어려운 설계 판단. 첫 짐작이 틀렸거나 원인이 확실하지 않을 때만 쓰고, 증상만 주고 내 짐작은 주지 않습니다.",
    "- 중간(그 회사의 기본 모델): 서로 안 겹치는 고칠 일 하나를 `<에이전트>-work-wt` 로 맡기기, 위험한 변경의 diff 만 읽기 전용 검토(vendor 패치 · 저장된 상태를 바꾸는 코드 · 창 · 스레드를 넘나드는 처리 · 보안).",
    "- 가벼움(효율적이라고 한 모델): 정해진 반복 수정, 여러 파일 읽고 정리, 스크린샷 읽기 · 화면 견주기(그림 이해에 강하다고 한 모델).",
    "- 제일 가벼움(빠르다 · 쉬운 일에 싸다고 한 모델): 찾기 · 짧은 요약 · 목록 뽑기.",
    "모델 고르는 순서: 사용자가 정한 모델 > 할 일이 근거 있는 강점과 맞는 모델 > 같은 등급에서 주간 사용량이 더 남은 회사.",
    "- 같은 회사는 자기 하위 에이전트 기능(Claude 는 Agent 도구의 model, Codex 는 spawn_agent 의 model)으로, 다른 회사는 hc 로 부릅니다.",
    "- 한쪽만 주간 사용량이 70% 를 넘으면 70% 아래인 회사에 맡기고, 둘 다 넘으면 그래도 더 남은 회사에 맡깁니다.",
    "- 한도에 닿은 회사에는 풀릴 때까지 맡기지 않습니다.",
    "- 등급이 비슷해 보여도 다른 회사 모델을 같은 모델로 보지 않습니다.",
    "- 추론 수준 고르기: 사용자가 정한 수준 > 무거운 일은 그 모델이 받는 높은 수준 > 가벼운 일은 낮은 수준 > 모르면 기본",
    "맡기는 법과 받은 뒤:",
    "- 할 일 · 볼 파일 · 결과 모양을 좁게 줍니다. 읽기 전용이 기본이고, 고치게 할 때는 고칠 파일을 정하며 같은 파일을 둘이 동시에 고치지 않습니다.",
    "- 맡은 쪽은 그 일을 다른 모델에 다시 넘기지 않습니다. 시크릿 · 개인 정보는 넘기지 않습니다.",
    "- 받은 결과는 직접 확인하고 맞는 것만 씁니다. 보고에 누구에게 무엇을 맡겼고 무엇을 받아들였는지 적습니다.",
    "- 작은 수정 · 이미 확인한 것은 맡기지 않습니다. 사용자가 맡기라고 하면 이 기준보다 그 말을 따릅니다.",
    `- 맡긴 결과를 받으면 \`${DELEGATION_LOG}\` 에 한 줄을 덧붙입니다: \`날짜 | 회사/모델/수준 | 맡긴 일 | 받아들임 · 고쳐 씀 · 버림 | 한 줄 이유\`. 시크릿 · 개인 정보는 적지 않습니다.`,
  );
  lines.push(...evidence(roster));
  return lines.join("\n");
}

// HERDR 한국어 판: 근거 있는 강점(strengths.js)과 맡긴 결과 기록을 안내 끝에 붙입니다. 이 컴퓨터의 목록에 있는 모델만 넣습니다.
// 모델 목록을 읽을 수 없는 에이전트(Gemini: 로그인 · 모델을 묻는 길이 없음)는 설치돼 있으면 표에 적은 그 회사 모델을 모두 넣습니다.
function evidence(roster) {
  const agents = roster?.agents ?? [];
  const listed = new Set(agents.flatMap(a => (a.models ?? []).map(m => `${a.kind}:${m.value}`)));
  const unlisted = new Set(agents.filter(a => !(a.models ?? []).length).map(a => a.kind));
  const has = x => listed.has(`${x.kind}:${x.model}`) || unlisted.has(x.kind);
  const out = ["", "## 근거 있는 강점"];
  if (unlisted.size) {
    out.push(`${[...unlisted].map(k => NAMES[k]).join(" · ")} 는 모델 목록 · 사용량을 읽지 못해, 아래 표의 모델 이름으로 띄웁니다(-m <모델>). 사용량을 모르므로 근거가 분명히 나을 때나 다른 회사가 한도일 때 맡깁니다.`);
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
  const log = roster?.log ?? [];
  if (log.length) out.push(`최근 맡긴 결과(\`${DELEGATION_LOG}\` 의 마지막 ${log.length}줄):`, ...log.map(l => `- ${l}`));
  return out;
}
