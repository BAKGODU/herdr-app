// HERDR 한국어 판: 대화 목록(세션 패널 · 이전 대화)이 읽는 것들입니다. 모두 읽기만 합니다.
// - Claude 세션: ~/.claude/projects/<폴더>/<id>.jsonl, 묶음 · 보관은 VS Code Claude 확장의 상태(state.vscdb)
// - 다른 곳에서 열린 Claude 세션: ~/.claude/sessions/<pid>.json(VS Code · 터미널의 claude 가 씁니다)
// - Codex 스레드: ~/.codex/state_<번호>.sqlite 의 threads · thread_sections
// - Herdr 대화 탭에서 열린 세션: shared("chat.relays")(relay.js · main.js 가 씁니다)
// - 로그인한 계정: claude auth status --json, codex app-server 의 account/read(대화 탭은 같은 CLI 를 띄우므로 같은 계정입니다)
import { exec, hc, home, shared, panes, startProcess, writeProcess, readProcess, stopProcess } from "herdr";
import { firstLine } from "./common.js";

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
export async function claudeSessions(folder, ids = [], limit = 40) {
  const script = [
    'cd "$1" 2>/dev/null || exit 0',
    'n="$2"; shift 2',
    '{ ls -t -- *.jsonl 2>/dev/null | head -n "$n"; for id in "$@"; do printf "%s.jsonl\\n" "$id"; done; } | awk \'!seen[$0]++\' | while IFS= read -r f; do',
    '  [ -f "$f" ] || continue',
    '  id="${f%.jsonl}"',
    '  printf \'\\036%s\\t%s\\n\' "$id" "$(date -r "$f" +%s)"',
    '  [ -f "$id/custom-title.json" ] && { tr -d "\\n" < "$id/custom-title.json"; echo; }',
    '  tail -c 2000000 "$f" | grep -E \'"type":"(custom-title|ai-title|last-prompt)"\' | tail -n 6',
    // 제목 · 마지막 질문 글이 없을 때 쓰는 첫 질문 줄입니다(앞 4000자만, 머리 \037).
    '  printf "\\037"; grep -m 1 \'"type":"user"\' "$f" | cut -c 1-4000; echo',
    "done",
  ].join("\n");
  const ok = id => /^[0-9a-f-]{8,}$/i.test(id);
  const out = await exec("sh", ["-c", script, "sh", await claudeDir(folder), String(limit), ...ids.filter(ok)], { timeout: 20000 });
  return out.stdout.split("\x1e").filter(Boolean).map(chunk => {
    const [head, ...rest] = chunk.split("\n");
    const [id, at] = head.split("\t");
    let custom = "", ai = "", prompt = "", first = "";
    for (const line of rest) {
      if (line.startsWith("\x1f")) {
        first = firstPrompt(line.slice(1));
        continue;
      }
      try {
        const o = JSON.parse(line);
        if (o.type === "custom-title" || (o.type === undefined && o.customTitle)) custom = o.customTitle ?? custom;
        else if (o.type === "ai-title") ai = o.aiTitle ?? ai;
        else if (o.type === "last-prompt") prompt = o.lastPrompt ?? prompt;
      } catch { /* 잘린 첫 줄 */ }
    }
    return { kind: "claude", id, at: Number(at), title: firstLine(custom || ai || prompt || first || id, 80) };
  });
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
  return r?.stdout.trim() || null;
}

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
export async function claudeAccount() {
  const r = await exec("claude", ["auth", "status", "--json"], { timeout: 20000 });
  const d = JSON.parse(r.stdout || "{}");
  if (!d.loggedIn) return { none: true };
  if (d.authMethod && !d.email) return { email: null, plan: d.apiKeySource ? "API key" : d.authMethod };
  return { email: d.email ?? null, plan: plan(d.subscriptionType) };
}

// Codex 가 쓰는 로그인입니다. 앱 서버를 잠깐 띄워 account/read 로 묻습니다(모델을 부르지 않아 사용량이 들지 않습니다).
export async function codexAccount() {
  const pid = startProcess("codex", ["app-server"], { cwd: home() });
  try {
    writeProcess(pid, JSON.stringify({ id: 1, method: "initialize", params: { clientInfo: { name: "herdr", title: "Herdr", version: "1" }, capabilities: null } }));
    writeProcess(pid, JSON.stringify({ method: "initialized" }));
    writeProcess(pid, JSON.stringify({ id: 2, method: "account/read", params: {} }));
    for (let i = 0; i < 200; i++) {
      const line = await readProcess(pid);
      if (line === null) break;
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      if (m.id !== 2) continue;
      const a = m.result?.account;
      if (!a) return { none: true };
      if (a.type === "apiKey") return { email: null, plan: "API key" };
      return { email: a.email ?? null, plan: plan(a.planType) };
    }
    return { none: true };
  } finally {
    stopProcess(pid);
  }
}
