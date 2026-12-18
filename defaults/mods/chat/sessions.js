// HERDR 한국어 판: 대화 목록(세션 패널 · 이전 대화)이 읽는 것들입니다. 모두 읽기만 합니다.
// - Claude 세션: ~/.claude/projects/<폴더>/<id>.jsonl, 묶음 · 보관은 VS Code Claude 확장의 상태(state.vscdb)
// - 다른 곳에서 열린 Claude 세션: ~/.claude/sessions/<pid>.json(VS Code · 터미널의 claude 가 씁니다)
// - Codex 스레드: ~/.codex/state_<번호>.sqlite 의 threads · thread_sections
// - Herdr 대화 탭에서 열린 세션: shared("chat.relays")(relay.js · main.js 가 씁니다)
// - 로그인한 계정: claude auth status --json, codex app-server 의 account/read(대화 탭은 같은 CLI 를 띄우므로 같은 계정입니다)
// - 사용량: claude 의 get_usage 제어 요청, codex app-server 의 account/rateLimits/read(둘 다 모델을 부르지 않습니다)
// - 다른 에이전트로 이어 하기(handOff): 세션의 기록 파일을 찾아, 받는 에이전트의 새 대화 탭 첫 질문에 경로를 넣습니다
// 계정 바꾸기(claudeLogin · codexLogin)만 로그인을 씁니다. 로그아웃하지 않고 새 로그인으로 덮어써서, 취소하면 지금 계정이 남습니다.
import { exec, hc, home, appHome, run, window, knownAgents, shared, setShared, panes, startProcess, writeProcess, readProcess, stopProcess, processErrors, appendTextFile, listDir, readLines, readTextFile, writeTextFile } from "herdr";
import { firstLine, TITLE_LINES } from "./common.js";
import { withAccount } from "./accounts.js";

const VSCODE_DB = () => `${home()}/Library/Application Support/Code/User/globalStorage/state.vscdb`;

// 폴더의 실제 경로입니다(심볼릭 링크를 풀어야 claude 가 쓰는 폴더 이름과 맞습니다).
async function real(folder) {
  return exec("pwd", ["-P"], { cwd: folder }).then(r => r.stdout.trim() || folder, () => folder);
}

// ~/.claude/projects/<폴더 실제 경로의 영숫자 밖 글자를 - 로 바꾼 이름>
export async function claudeDir(folder) {
  return `${home()}/.claude/projects/${(await real(folder)).replace(/[^A-Za-z0-9]/g, "-")}`;
}

// 이 폴더의 Claude 세션입니다. 최근 limit 개와 ids(묶음에 든 것)의 제목 · 고친 때를 읽습니다.
// 앱의 파일 기능으로 읽습니다(sh 없이 macOS · 윈도우가 같음): 고친 시각 순 목록, custom-title.json, 끝 2 MB 의 제목 줄, 첫 질문 줄.
export async function claudeSessions(folder, ids = [], limit = 40) {
  const dir = await claudeDir(folder);
  const files = new Map(((await listDir(dir).catch(() => null)) ?? []).filter(e => !e.dir && e.name.endsWith(".jsonl")).map(e => [e.name.slice(0, -".jsonl".length), e]));
  const ok = id => /^[0-9a-f-]{8,}$/i.test(id);
  const recent = [...files.values()].sort((a, b) => b.modified - a.modified).slice(0, limit).map(e => e.name.slice(0, -".jsonl".length));
  const out = [];
  for (const id of new Set([...recent, ...ids.filter(ok)])) {
    if (!files.has(id)) continue;
    const file = `${dir}/${id}.jsonl`;
    const custom = await readTextFile(`${dir}/${id}/custom-title.json`).catch(() => null);
    const titles = (await readLines(file, { from: "end", bytes: 2000000, contains: TITLE_LINES, count: 6 }).catch(() => null)) ?? [];
    // 제목 · 마지막 질문 글이 없을 때 쓰는 첫 질문 줄입니다(앞 4000자만).
    const user = (await readLines(file, { contains: ['"type":"user"'], count: 1, cut: 4000 }).catch(() => null)) ?? [];
    out.push(sessionTitle(id, files.get(id).modified, [custom?.replace(/\n/g, ""), ...titles].filter(Boolean), user[0] ?? ""));
  }
  return out;
}

// 기록 파일의 제목 줄들로 대화 목록 한 줄을 만듭니다. 뒤에 있는 줄이 앞 줄을 덮습니다.
function sessionTitle(id, modified, lines, userLine) {
  let custom = "", ai = "", prompt = "";
  const first = firstPrompt(userLine);
  for (const line of lines) {
    try {
      const o = JSON.parse(line);
      if (o.type === "custom-title" || (o.type === undefined && o.customTitle)) custom = o.customTitle ?? custom;
      else if (o.type === "ai-title") ai = o.aiTitle ?? ai;
      else if (o.type === "last-prompt") prompt = o.lastPrompt ?? prompt;
    } catch { /* 모양이 다른 줄 */ }
  }
  return { kind: "claude", id, at: Math.floor(modified / 1000), title: firstLine(custom || ai || prompt || first || id, 80) };
}

// 잘린 user 줄에서 첫 질문 글을 꺼냅니다. 다른 에이전트가 보낸 글(<hc from=…>)은 겉을 벗깁니다.
function firstPrompt(line) {
  const m = line.match(/"role":"user","content":(?:"((?:[^"\\]|\\.)*)"|\[[^\]]*?"text":"((?:[^"\\]|\\.)*)")/);
  if (!m) return "";
  try {
    return JSON.parse(`"${m[1] ?? m[2]}"`).replace(/^<hc from="[^"]*"[^>]*>\n?/, "").replace(/\n?<\/hc>\s*$/, "").trim();
  } catch {
    return "";
  }
}

// VS Code Claude 확장이 이 폴더에 둔 묶음 · 보관한 세션 · 안 읽은 세션입니다.
export async function vscodeClaude(folder) {
  const empty = { groups: [], hidden: [], unread: [] };
  const r = await exec("sqlite3", ["-readonly", VSCODE_DB(), "select value from ItemTable where key='Anthropic.claude-code'"], { timeout: 5000 }).catch(() => null);
  if (!r || r.code !== 0 || !r.stdout.trim()) return empty;
  try {
    const d = JSON.parse(r.stdout);
    return { groups: d[`sessionGroups:${folder}`] ?? [], hidden: d.hiddenSessionIds ?? [], unread: d[`sessionUnread:${folder}`] ?? [] };
  } catch {
    return empty;
  }
}

// 지금 다른 곳(VS Code · 터미널)에서 열린 Claude 세션입니다: 세션 id → { where, status, pid }.
export async function claudeElsewhere() {
  const script = [
    'cd "$HOME/.claude/sessions" 2>/dev/null || exit 0',
    'for f in *.json; do',
    '  [ -f "$f" ] || continue',
    '  pid="${f%.json}"',
    '  kill -0 "$pid" 2>/dev/null || continue',
    // Herdr 대화 탭의 중계(herdr-app chat-host)가 띄운 claude 는 탭으로 따로 셉니다.
    '  ppid=$(ps -o ppid= -p "$pid" | tr -d " ")',
    '  ps -o command= -p "$ppid" 2>/dev/null | grep -q " chat-host " && continue',
    '  tr -d "\\n" < "$f"; echo',
    "done",
  ].join("\n");
  const out = await exec("sh", ["-c", script], { timeout: 5000 }).catch(() => ({ stdout: "" }));
  const live = new Map();
  for (const line of out.stdout.split("\n")) {
    try {
      const o = JSON.parse(line);
      if (!o.sessionId) continue;
      const where = o.entrypoint === "claude-vscode" ? "VS Code" : "Terminal";
      // 한 세션이 VS Code 와 터미널에 다 열려 있으면 VS Code 를 보입니다.
      if (live.get(o.sessionId)?.where === "VS Code") continue;
      live.set(o.sessionId, { where, status: o.status === "busy" ? "working" : "idle", pid: o.pid, cwd: o.cwd });
    } catch { /* 쓰는 중인 파일 */ }
  }
  return live;
}

// 가장 최근 Codex 상태 DB 입니다(state_5.sqlite 처럼 번호가 붙습니다).
async function codexDb() {
  const r = await exec("sh", ["-c", 'ls -t "$HOME"/.codex/state_*.sqlite 2>/dev/null | head -n 1'], { timeout: 5000 }).catch(() => null);
  return native(r?.stdout.trim()) || null;
}

// 윈도우의 Git sh 는 $HOME 아래 경로를 /c/Users/… 로 줍니다. 윈도우 프로그램이 읽는 C:/Users/… 로 바꿉니다.
const native = path => (window()?.platform === "windows" ? path?.replace(/^\/([a-z])\//i, (_m, d) => `${d.toUpperCase()}:/`) : path);

const quote = s => `'${String(s).replaceAll("'", "''")}'`;

// 이 폴더의 Codex 스레드와 묶음입니다.
export async function codexSessions(folder, limit = 60) {
  const db = await codexDb();
  if (!db) return { threads: [], sections: [] };
  const where = `cwd in (${quote(folder)}, ${quote(await real(folder))}) and coalesce(first_user_message, '') <> ''`;
  const sql = `select id, coalesce(name, '') as name, title, first_user_message as first, updated_at as at, archived, is_pinned as pinned, coalesce(thread_section_id, '') as section from threads where ${where} order by updated_at desc limit ${Number(limit)};`;
  const [threads, sections] = await Promise.all([
    exec("sqlite3", ["-readonly", "-json", db, sql], { timeout: 5000 }),
    exec("sqlite3", ["-readonly", "-json", db, "select id, name from thread_sections;"], { timeout: 5000 }),
  ].map(p => p.then(r => (r.code === 0 && r.stdout.trim() ? JSON.parse(r.stdout) : []), () => [])));
  return {
    threads: threads.map(x => ({ kind: "codex", id: x.id, at: x.at, archived: Boolean(x.archived), pinned: Boolean(x.pinned), section: x.section,
      title: firstLine(x.name || x.title || x.first || x.id, 80) })),
    sections,
  };
}

// Herdr 대화 탭에서 열린 세션입니다: "<kind>:<세션 id>" → { pane, name, title }.
export function openInHerdr() {
  const live = new Set(panes().filter(p => p.mod === "chat").map(p => p.pane));
  const out = new Map();
  for (const [pane, info] of Object.entries(shared("chat.relays") ?? {})) {
    if (info?.session && live.has(pane)) out.set(`${info.kind}:${info.session}`, { pane, name: info.name, title: info.title });
  }
  return out;
}

// 중계 터미널의 상태입니다: 이름 → working · blocked · done · idle.
export async function relayStatus() {
  const r = await hc(["ls", "--json"]).catch(() => null);
  const out = new Map();
  try {
    for (const t of JSON.parse(r?.stdout ?? "{}").terminals ?? []) if (t.name) out.set(t.name, t.status ?? "idle");
  } catch { /* 코어가 답하지 않음 */ }
  return out;
}

// 요금제 이름의 첫 글자를 대문자로 씁니다(max → Max, team → Team).
function plan(word) {
  return word ? `${word[0].toUpperCase()}${word.slice(1)}` : null;
}

// Claude 가 쓰는 로그인입니다. { email, plan } 또는 { none: true }(로그인 안 됨)입니다.
// HERDR 한국어 판: id 는 계정(accounts.js)입니다. 안 주면 지금 계정입니다.
export async function claudeAccount(id) {
  const [cmd, ...args] = withAccount("claude", ["claude", "auth", "status", "--json"], id);
  const r = await exec(cmd, args, { timeout: 20000 });
  const d = JSON.parse(r.stdout || "{}");
  if (!d.loggedIn) return { none: true };
  if (d.authMethod && !d.email) return { email: null, plan: d.apiKeySource ? "API key" : d.authMethod };
  return { email: d.email ?? null, plan: plan(d.subscriptionType) };
}

// Claude 계정의 사용량 한도(주간 · 모델별 주간 · 5시간)입니다. claude 를 잠깐 띄워 get_usage 로 묻습니다.
// 돌려주는 것: [{label, percent, resets(ms)}]. API 키 로그인처럼 한도가 없으면 [] 입니다.
export async function claudeUsage(id) {
  return (await claudeFacts(id)).usage;
}

// HERDR 한국어 판: Claude 의 사용량 한도와 모델 목록입니다. initialize 의 답에 모델 목록(이름 · 설명)이 옵니다(모델을 부르지 않음).
// 돌려주는 것: { usage: [{ label, percent, resets }], models: [{ value, label, description, isDefault, efforts, resolved }] }
export async function claudeFacts(id) {
  let models = [];
  const usage = await claudeLimits(list => { models = list; }, id);
  return { usage, models };
}

async function claudeLimits(onModels, id) {
  const args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--no-session-persistence"];
  const [cmd, ...rest] = withAccount("claude", ["claude", ...args], id);
  const pid = startProcess(cmd, rest, { cwd: home() });
  try {
    writeProcess(pid, JSON.stringify({ type: "control_request", request_id: "init", request: { subtype: "initialize" } }));
    writeProcess(pid, JSON.stringify({ type: "control_request", request_id: "usage", request: { subtype: "get_usage" } }));
    for (let i = 0; i < 400; i++) {
      const line = await readProcess(pid);
      if (line === null) break;
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      if (m.type === "control_response" && m.response?.request_id === "init") {
        onModels((m.response.response?.models ?? []).map(x => ({
          value: x.value, label: x.displayName ?? x.value, description: x.description ?? "", isDefault: x.value === "default",
          // 그 모델이 받는 추론 수준입니다(--effort 값). 비어 있으면 수준을 고를 수 없는 모델입니다.
          efforts: x.supportedEffortLevels ?? [],
          // HERDR 한국어 판: 그 이름이 지금 가리키는 정확한 모델 id 입니다(opus → claude-opus-5-5). 맡길 모델 고르기(roster.js)가 씁니다.
          resolved: x.resolvedModel ?? null,
        })));
        continue;
      }
      if (m.type !== "control_response" || m.response?.request_id !== "usage") continue;
      if (m.response.subtype === "error") return [];
      const r = m.response.response ?? {};
      const at = s => (s ? Date.parse(s) || null : null);
      const rl = r.rate_limits ?? {};
      const limits = (rl.limits ?? r.limits ?? []).filter(l => typeof l.percent === "number").map(l => ({
        label: l.kind === "weekly_all" ? "Weekly"
          : l.kind === "weekly_scoped" ? `Weekly ${l.scope?.model?.display_name ?? l.scope_key ?? ""}`.trim()
          : l.kind === "five_hour" ? "5-hour" : l.kind,
        percent: l.percent,
        resets: at(l.resets_at),
      }));
      if (limits.length) return limits;
      // limits 가 없는 판은 rate_limits 의 창(0~100)을 씁니다.
      return [["five_hour", "5-hour"], ["seven_day", "Weekly"]].filter(([k]) => typeof rl[k]?.utilization === "number")
        .map(([k, label]) => ({ label, percent: rl[k].utilization, resets: at(rl[k].resets_at) }));
    }
    return [];
  } finally {
    stopProcess(pid);
  }
}

// Codex 가 쓰는 로그인과 사용량 한도입니다. 앱 서버를 잠깐 띄워 account/read · account/rateLimits/read 로 묻습니다(모델을 부르지 않아 사용량이 들지 않습니다).
export async function codexAccount(id) {
  const [cmd, ...rest] = withAccount("codex", ["codex", "app-server"], id);
  const pid = startProcess(cmd, rest, { cwd: home() });
  try {
    writeProcess(pid, JSON.stringify({ id: 1, method: "initialize", params: { clientInfo: { name: "herdr", title: "Herdr", version: "1" }, capabilities: null } }));
    writeProcess(pid, JSON.stringify({ method: "initialized" }));
    writeProcess(pid, JSON.stringify({ id: 2, method: "account/read", params: {} }));
    writeProcess(pid, JSON.stringify({ id: 3, method: "account/rateLimits/read" }));
    // HERDR 한국어 판: 모델 목록(이름 · 설명 · 기본 표시)도 같이 묻습니다. 다른 에이전트 안내(roster.js)가 씁니다.
    writeProcess(pid, JSON.stringify({ id: 4, method: "model/list", params: {} }));
    let account = null, usage = null, models = null;
    for (let i = 0; i < 200 && (account === null || usage === null || models === null); i++) {
      const line = await readProcess(pid);
      if (line === null) break;
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      if (m.id === 2) {
        const a = m.result?.account;
        account = !a ? { none: true } : a.type === "apiKey" ? { email: null, plan: "API key" } : { email: a.email ?? null, plan: plan(a.planType) };
        if (account.none) break;
      } else if (m.id === 3) {
        usage = codexLimits(m.result?.rateLimits);
      } else if (m.id === 4) {
        models = (m.result?.data ?? []).filter(x => !x.hidden).map(x => ({
          value: x.model, label: x.displayName ?? x.model, description: x.description ?? "", isDefault: Boolean(x.isDefault),
          // 그 모델이 받는 추론 수준(-c model_reasoning_effort 값)과 기본 수준입니다.
          efforts: (x.supportedReasoningEfforts ?? []).map(e => e.reasoningEffort).filter(Boolean), defaultEffort: x.defaultReasoningEffort ?? null,
        }));
      }
    }
    return { ...(account ?? { none: true }), usage: usage ?? [], models: models ?? [] };
  } finally {
    stopProcess(pid);
  }
}

// ---- 다른 에이전트로 이어 하기 ----
// 기록을 새 파일로 내보내지 않고, 받는 에이전트의 첫 질문에 이전 기록 파일 경로와 뽑기 명령(mods/chat/history.py)을 적어 보냅니다.
// 받는 쪽이 그 명령으로 최근 질문 · 답만 읽어 이어 갑니다. 보내는 쪽은 모델을 부르지 않습니다.

export const AGENT_NAMES = { claude: "Claude", codex: "Codex", gemini: "Gemini" };
// 메뉴 글자입니다. 번역표가 글자 그대로 찾도록 이름을 끼워 만들지 않습니다.
export const CONTINUE_IN = { claude: "Continue in Claude", codex: "Continue in Codex", gemini: "Continue in Gemini" };
// 새 메뉴(new-menu)가 knownAgents() 결과를 남기는 공유 값입니다. 이 컴퓨터는 "" 칸입니다.
const KNOWN = "new-menu.agents";

// 이 컴퓨터에 설치된 대화 에이전트 중 except 를 뺀 것입니다. 아직 확인 전이면 셋 다 둡니다.
export function chatTargets(except) {
  const known = shared(KNOWN)?.[""];
  return Object.keys(AGENT_NAMES).filter(k => k !== except && (!known?.length || known.some(a => a.key === k && a.installed)));
}

// 설치된 에이전트를 다시 확인해 그 공유 값을 채웁니다. 코어가 1분 동안 결과를 재사용해 자주 불러도 가볍습니다.
export async function checkTargets() {
  const agents = await knownAgents({}).catch(() => null);
  if (agents) setShared(KNOWN, { ...shared(KNOWN), "": agents });
}

// 세션의 기록 파일 경로입니다. 못 찾으면 null 입니다.
// - Claude: ~/.claude/projects/<폴더>/<id>.jsonl
// - Codex: 상태 DB 의 threads.rollout_path, 없으면 ~/.codex 아래 *-<id>.jsonl
// - Gemini: ~/.gemini/tmp/<프로젝트>/chats 아래 그 세션 id 가 적힌 파일(파일 이름의 짧은 id 로 먼저 찾음)
// Claude · Gemini 는 앱의 파일 기능으로 찾습니다(sh 없이 macOS · 윈도우가 같음). Codex 는 아직 sqlite3 · sh 를 씁니다.
export async function historyFile(kind, folder, id) {
  const sid = String(id ?? "");
  if (!/^[A-Za-z0-9_-]{8,}$/.test(sid)) return null;
  let script;
  let args;
  if (kind === "claude") {
    // count 0 은 파일이 있는지만 봅니다(있으면 빈 목록, 없으면 null).
    const file = `${await claudeDir(folder)}/${sid}.jsonl`;
    return (await readLines(file, { count: 0 }).catch(() => null)) ? file : null;
  } else if (kind === "codex") {
    const db = await codexDb();
    const r = db ? await exec("sqlite3", ["-readonly", db, `select rollout_path from threads where id=${quote(sid)};`], { timeout: 5000 }).catch(() => null) : null;
    script = '[ -n "$1" ] && [ -f "$1" ] && { printf "%s" "$1"; exit 0; }; find "$HOME/.codex/sessions" "$HOME/.codex/archived_sessions" -name "*-$2.jsonl" 2>/dev/null | head -n 1 | tr -d "\\n"';
    args = [r?.code === 0 ? r.stdout.trim() : "", sid];
  } else if (kind === "gemini") {
    // 파일 이름에 짧은 id(첫 - 앞)가 든 것부터 보고, 세션 id 가 든 파일을 고릅니다(줄 앞 64 KiB 에서 찾음).
    const tmp = `${home()}/.gemini/tmp`, short = sid.split("-")[0];
    const chats = [];
    for (const p of ((await listDir(tmp).catch(() => null)) ?? []).filter(e => e.dir)) {
      for (const f of (await listDir(`${tmp}/${p.name}/chats`).catch(() => null)) ?? []) if (!f.dir) chats.push({ path: `${tmp}/${p.name}/chats/${f.name}`, named: f.name.includes(short) });
    }
    for (const c of [...chats.filter(c => c.named), ...chats.filter(c => !c.named)]) {
      if ((await readLines(c.path, { contains: [sid], count: 1, cut: 1 }).catch(() => null))?.length) return c.path;
    }
    return null;
  } else {
    return null;
  }
  const out = await exec("sh", ["-c", script, "sh", ...args], { timeout: 20000 }).catch(() => null);
  return native(out?.stdout.trim()) || null;
}

// 받는 에이전트에게 보내는 첫 질문입니다.
export function handoffTask(from, file) {
  const python = window()?.platform === "windows" ? "python" : "python3";
  const read = `${python} "${appHome()}/mods/chat/history.py" "${file}"`;
  return [
    `이전 ${AGENT_NAMES[from] ?? from} 대화를 이어서 해 주세요.`,
    `대화 기록 파일: ${file}`,
    "기록 파일은 도구 출력까지 들어 있어 큽니다. 통째로 읽지 말고, 아래 명령으로 최근 질문 · 답만 뽑아 읽어 주세요.",
    `${read} --tail 40000`,
    `더 앞이 필요하면 ${read} --skip 40000 처럼 건너뛸 글자 수를 늘려 앞부분을 읽습니다.`,
    "읽은 뒤 지금까지 한 일과 남은 일을 짧게 정리하고, 제 지시를 기다려 주세요.",
  ].join("\n");
}

// from 에이전트의 세션을 target 에이전트의 새 대화 탭으로 넘깁니다.
// near(그 세션이 열린 창)가 있으면 그 창의 묶음에, 없으면 지금 초점 창의 묶음에 탭으로 넣습니다.
export async function handOff(from, folder, id, target, near = null) {
  const file = await historyFile(from, folder, id);
  if (!file) throw new Error("Could not find the history file");
  if (near) run("pane.focus", { pane: near });
  run("tab.new", { mod: "chat", name: AGENT_NAMES[target] ?? target, group: true, props: { agent: target, folder, task: handoffTask(from, file) } });
}

// HERDR 한국어 판: Claude 세션 이름을 바꿉니다. 터미널 claude 의 /rename 처럼 기록 파일(<id>.jsonl) 끝에 custom-title 줄을 붙이고,
// 세션 폴더의 custom-title.json 도 씁니다. VS Code Claude 확장은 기록 끝 → 이 파일 → 기록 앞 순서로 이름을 고릅니다.
// 기록 파일은 수백 MB 가 되기도 해 통째로 다시 쓰지 않고 앱의 appendTextFile 로 줄만 붙입니다(sh 없이 macOS · 윈도우가 같음).
export async function renameClaude(folder, id, name) {
  if (!/^[0-9a-f-]{8,}$/i.test(id)) throw new Error(`no session ${id}`);
  const dir = await claudeDir(folder);
  if (!(await readLines(`${dir}/${id}.jsonl`, { count: 0 }).catch(() => null))) throw new Error(`no session ${id}`);
  await appendTextFile(`${dir}/${id}.jsonl`, `${JSON.stringify({ type: "custom-title", customTitle: name, sessionId: id })}\n`);
  // custom-title.json 은 VS Code 확장도 쓰므로, 그사이 바뀌었으면 다시 읽고 몇 번 더 씁니다.
  // 끝내 못 써도 이름은 기록 끝 줄로 정해지므로(이 파일보다 먼저 읽힘) 넘어갑니다.
  const titleFile = `${dir}/${id}/custom-title.json`, title = JSON.stringify({ customTitle: name });
  for (let i = 0; i < 3; i++) {
    const old = await readTextFile(titleFile).catch(() => undefined);
    if (old === undefined || old === title) break;
    if (await writeTextFile(titleFile, title, old).then(() => true, () => false)) break;
  }
}

// HERDR 한국어 판: Codex 스레드 이름을 바꿉니다. codex app-server 의 thread/name/set 이 상태 DB(threads.name)를 바꿉니다.
export async function renameCodex(id, name) {
  const pid = startProcess("codex", ["app-server"], { cwd: home() });
  try {
    writeProcess(pid, JSON.stringify({ id: 1, method: "initialize", params: { clientInfo: { name: "herdr", title: "Herdr", version: "1" }, capabilities: null } }));
    writeProcess(pid, JSON.stringify({ method: "initialized" }));
    writeProcess(pid, JSON.stringify({ id: 2, method: "thread/name/set", params: { threadId: id, name } }));
    for (let i = 0; i < 200; i++) {
      const line = await readProcess(pid);
      if (line === null) break;
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      if (m.id !== 2) continue;
      if (m.error) throw new Error(m.error.message ?? `no thread ${id}`);
      return;
    }
    throw new Error("codex app-server did not answer");
  } finally {
    stopProcess(pid);
  }
}

// Claude 계정 바꾸기입니다. claude auth login 이 브라우저를 열고, 브라우저에서 로그인을 마치면 끝납니다.
// 돌려주는 것: { done: Promise<{ ok, error }>, cancel() }. 취소하면 { ok: false, error: null } 입니다.
export function claudeLogin(id) {
  const [cmd, ...rest] = withAccount("claude", ["claude", "auth", "login"], id);
  const pid = startProcess(cmd, rest, { cwd: home() });
  let canceled = false;
  const done = (async () => {
    let said = "";
    try {
      for (;;) {
        const line = await readProcess(pid);
        if (line === null) break;
        said += `${line}\n`;
      }
      if (canceled) return { ok: false, error: null };
      if (/Login successful/i.test(said)) return { ok: true, error: null };
      return { ok: false, error: firstLine(processErrors(pid)) || firstLine(said.trim().split("\n").pop() ?? "") || "claude auth login failed" };
    } finally {
      stopProcess(pid);
    }
  })();
  return { done, cancel: () => { canceled = true; stopProcess(pid); } };
}

// Codex 계정 바꾸기입니다. 앱 서버에 account/login/start 를 보내 받은 주소를 open(url) 으로 브라우저에 열고,
// account/login/completed 를 기다립니다. 돌려주는 것은 claudeLogin 과 같습니다.
export function codexLogin(open, id) {
  const [cmd, ...rest] = withAccount("codex", ["codex", "app-server"], id);
  const pid = startProcess(cmd, rest, { cwd: home() });
  let canceled = false, loginId = null;
  const done = (async () => {
    try {
      writeProcess(pid, JSON.stringify({ id: 1, method: "initialize", params: { clientInfo: { name: "herdr", title: "Herdr", version: "1" }, capabilities: null } }));
      writeProcess(pid, JSON.stringify({ method: "initialized" }));
      writeProcess(pid, JSON.stringify({ id: 2, method: "account/login/start", params: { type: "chatgpt" } }));
      for (;;) {
        const line = await readProcess(pid);
        if (line === null) return { ok: false, error: canceled ? null : firstLine(processErrors(pid)) || "codex app-server ended" };
        let m;
        try { m = JSON.parse(line); } catch { continue; }
        if (m.id === 2) {
          if (m.error) return { ok: false, error: m.error.message ?? "account/login/start failed" };
          loginId = m.result?.loginId ?? null;
          if (canceled) cancelCodex(pid, loginId);
          else if (m.result?.authUrl) open(m.result.authUrl);
        } else if (m.method === "account/login/completed") {
          const ok = Boolean(m.params?.success);
          return { ok, error: ok || canceled ? null : m.params?.error ?? "login failed" };
        }
      }
    } finally {
      stopProcess(pid);
    }
  })();
  return {
    done,
    cancel: () => {
      canceled = true;
      if (loginId) cancelCodex(pid, loginId);
    },
  };
}

function cancelCodex(pid, loginId) {
  if (!writeProcess(pid, JSON.stringify({ id: 3, method: "account/login/cancel", params: { loginId } }))) stopProcess(pid);
}

// rateLimits 의 primary · secondary 창(분 단위 길이, 쓴 비율, 초 단위 초기화 시각)을 [{label, percent, resets(ms)}] 로 바꿉니다.
function codexLimits(rl) {
  return [rl?.primary, rl?.secondary].filter(w => w && typeof w.usedPercent === "number").map(w => ({
    label: w.windowDurationMins === 10080 ? "Weekly" : w.windowDurationMins ? `${Math.round(w.windowDurationMins / 60)}-hour` : "Limit",
    percent: w.usedPercent,
    resets: w.resetsAt ? w.resetsAt * 1000 : null,
  }));
}

// HERDR 한국어 판: 대화를 터미널에서 이어 갑니다. 같은 기록의 사본을 대화형 CLI 로 새 터미널 탭에 엽니다(원래 대화는 그대로).
// Claude 는 claude --resume <id> --fork-session, Codex 는 codex fork <id> 입니다. Gemini 는 사본을 여는 명령이 없어 null 입니다.
export function terminalArgv(kind, id) {
  if (!id) return null;
  if (kind === "claude") return ["claude", "--resume", id, "--fork-session"];
  if (kind === "codex") return ["codex", "fork", id];
  return null;
}
