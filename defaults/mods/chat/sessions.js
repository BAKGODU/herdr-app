// HERDR 한국어 판: 대화 목록(세션 패널 · 이전 대화)이 읽는 것들입니다. 모두 읽기만 합니다.
// - Claude 세션: ~/.claude/projects/<폴더>/<id>.jsonl, 묶음 · 보관은 VS Code Claude 확장의 상태(state.vscdb)
// - 다른 곳에서 열린 Claude 세션: ~/.claude/sessions/<pid>.json(VS Code · 터미널의 claude 가 씁니다)
// - Codex 스레드: codex app-server 의 thread/list · threadSection/list, 고정 표시만 ~/.codex/state_<번호>.sqlite(readSqlite)
// - Antigravity 세션: `agy acp` 의 session/list(폴더별), 계정은 `agy login --status`, 사용량은 `agy usage --json`(셋 다 모델을 부르지 않습니다)
// - Herdr 대화 탭에서 열린 세션: shared("chat.relays")(relay.js · main.js 가 씁니다)
// - 로그인한 계정: claude auth status --json, codex app-server 의 account/read(대화 탭은 같은 CLI 를 띄우므로 같은 계정입니다)
// - 사용량: claude 의 get_usage 제어 요청, codex app-server 의 account/rateLimits/read(둘 다 모델을 부르지 않습니다)
// - 다른 에이전트로 이어 하기(handOff): 세션의 기록 파일에서 질문 · 답만 뽑아 <앱 폴더>/data/chat/handoff 에 나눠 쓰고, 받는 에이전트의 첫 질문에 그 경로를 넣습니다
// 계정 바꾸기(claudeLogin · codexLogin · antigravityLogin)만 로그인을 씁니다. 로그아웃하지 않고 새 로그인으로 덮어써서, 취소하면 지금 계정이 남습니다.
import { exec, hc, home, appHome, coreConfigDir, run, window, knownAgents, shared, setShared, panes, startProcess, writeProcess, readProcess, stopProcess, processErrors, appendTextFile, listDir, readLines, readTextFile, readSqlite, translate, writeTextFile, removeFile, aliveProcesses, openOverlay } from "herdr";
import { firstLine, TITLE_LINES, GUIDE_URI, REFERENCED, sentByHerdr } from "./common.js";
import { activeAccount, agyFacts, ready, setAgyFacts, splitEnv, withAccount } from "./accounts.js";
import { claudeHead, claudeRole, launchBook } from "./measure.js";
import { openedChats, remember } from "./relay.js";

// HERDR 한국어 판: 다른 에이전트로 이어 하기 글은 영어 원문이고, 화면 언어가 한국어면 사전(defaults/i18n/ko.json)의 번역으로 바뀝니다.
// 첫 인자는 큰따옴표 글자 하나(점검 스크립트가 뽑아 사전과 맞춰 봄), 값이 들어갈 자리는 "{}" 입니다. 값은 한 번에 앞에서부터 채웁니다.
const L = (s, ...a) => { let i = 0; return translate(s).replace(/\{\}/g, () => String(a[i++])); };

// VS Code 의 전역 상태 DB 입니다. macOS 는 ~/Library/Application Support, 윈도우는 %APPDATA%, 리눅스는 $XDG_CONFIG_HOME(없으면 ~/.config) 아래입니다.
// 윈도우 · 리눅스의 그 폴더는 코어 설정 폴더(coreConfigDir 의 %APPDATA%\herdr-core · ~/.config/herdr-core)의 상위입니다. WSL 에서는 없음(null)입니다.
function vscodeDb() {
  if (window()?.platform === "macos") return `${home()}/Library/Application Support/Code/User/globalStorage/state.vscdb`;
  const core = coreConfigDir();
  if (!core) return null;
  const sep = window()?.platform === "windows" ? "\\" : "/";
  return `${core.replace(/[\\/][^\\/]*$/, "")}${sep}Code${sep}User${sep}globalStorage${sep}state.vscdb`;
}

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
  const recent = [...files.values()].sort((a, b) => b.modified - a.modified).map(e => e.name.slice(0, -".jsonl".length));
  const out = [], want = new Set(ids.filter(ok));
  // HERDR 한국어 판: 다른 대화가 맡긴 일에 delegated 를 답니다. claude -p 로 돌려 제목이 없는 것과, 띄우기 기록과 이어진 것(hc run)입니다.
  // 맡긴 일이 많아도 직접 연 대화가 최근 limit 개에서 밀리지 않게, 맡긴 일(일 수 있는 것)은 세지 않습니다(읽는 기록은 limit 의 세 배까지).
  // Herdr 로 연 적이 있는 대화(relay.js 의 openedChats)는 기록의 모양이 claude -p 와 같아도 보통 대화입니다.
  // 그래도 터미널에서 돈 것(hc)은 짝짓기에는 넣습니다. 빼면 그 띄우기가 비어, 비슷한 때에 사람이 직접 연 대화와 이어집니다.
  const opened = openedChats(), book = await launchBook(), maybe = [];
  let own = 0;
  for (const [n, id] of [...new Set([...recent, ...want])].entries()) {
    if (!files.has(id) || ((own >= limit || n >= limit * 3) && !want.has(id))) continue;
    const file = `${dir}/${id}.jsonl`;
    const custom = await readTextFile(`${dir}/${id}/custom-title.json`).catch(() => null);
    const titles = (await readLines(file, { from: "end", bytes: 2000000, contains: TITLE_LINES, count: 6 }).catch(() => null)) ?? [];
    // 제목 · 마지막 질문 글이 없을 때 쓰는 첫 질문 줄입니다(앞 4000자만).
    // HERDR 한국어 판: 첫 줄이 명령 안내 글(<local-command-caveat>)뿐이면 다음 줄의 명령 이름을 쓰도록 세 줄까지 봅니다.
    const user = (await readLines(file, { contains: ['"type":"user"'], count: 3, cut: 4000 }).catch(() => null)) ?? [];
    const item = sessionTitle(id, files.get(id).modified, [custom?.replace(/\n/g, ""), ...titles].filter(Boolean), user);
    const run = await howRun(file, id), kept = opened.has(`claude:${id}`);
    item.delegated = !kept && !item.named && run?.role === "exec";
    const launched = run && !(kept && run.role === "exec") ? { ...run, kind: "claude", id } : null;
    const fits = Boolean(launched && book.fits(launched));
    if (fits) maybe.push(launched);
    if (kept || !(fits || item.delegated)) own++;
    out.push(item);
  }
  const handed = book.match(maybe);
  for (const item of out) if (handed.has(item.id) && !opened.has(`claude:${item.id}`)) item.delegated = true;
  return out;
}

// HERDR 한국어 판: Claude 기록을 어떻게 띄웠는지입니다: { role: "hc"(터미널) · "exec"(대화 탭 · claude -p), start, cwd }. 모르면 null 입니다.
// 바뀌지 않는 값이라 한 번 읽은 것은 기억합니다(VS Code 확장처럼 띄운 방식이 다른 것도 null 로 기억).
const runs = new Map();
async function howRun(file, id) {
  if (runs.has(id)) return runs.get(id);
  const head = await claudeHead(file), role = claudeRole(head?.entrypoint);
  if (!head?.entrypoint) return null;
  const run = role ? { role, start: head.start, cwd: head.cwd } : null;
  runs.set(id, run);
  return run;
}

// 기록 파일의 제목 줄들로 대화 목록 한 줄을 만듭니다. 뒤에 있는 줄이 앞 줄을 덮습니다.
function sessionTitle(id, modified, lines, userLines) {
  let custom = "", ai = "", prompt = "";
  const first = (Array.isArray(userLines) ? userLines : [userLines]).map(l => promptTitle(firstPrompt(l ?? ""))).find(Boolean) ?? "";
  for (const line of lines) {
    try {
      const o = JSON.parse(line);
      if (o.type === "custom-title" || (o.type === undefined && o.customTitle)) custom = o.customTitle ?? custom;
      else if (o.type === "ai-title") ai = o.aiTitle ?? ai;
      else if (o.type === "last-prompt" && !sentByHerdr(o.lastPrompt, translate)) prompt = o.lastPrompt ?? prompt;
    } catch { /* 모양이 다른 줄 */ }
  }
  return { kind: "claude", id, at: Math.floor(modified / 1000), named: Boolean(custom || ai), title: firstLine(custom || ai || promptTitle(prompt) || first || id, 80) };
}

// HERDR 한국어 판: 질문 글을 제목으로 쓸 때, Claude Code 가 직접 돌린 명령(/mcp 등)의 안내 글은 명령 이름으로 바꿉니다.
// <local-command-caveat> · <command-name> · <local-command-stdout> 같은 겉 글이 제목에 그대로 보이던 것입니다.
export function promptTitle(text) {
  const t = String(text ?? "");
  const command = t.match(/<command-name>\s*([^<]+?)\s*<\/command-name>/);
  if (command) {
    const args = t.match(/<command-args>([^<]*)<\/command-args>/)?.[1]?.trim();
    return args ? `${command[1]} ${args}` : command[1];
  }
  const rest = t.replace(/<(local-command-caveat|local-command-stdout|local-command-stderr|system-reminder)>[\s\S]*?<\/\1>/g, "").trim();
  return /^<(local-command|command-)/.test(rest) ? "" : rest;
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
// 앱의 readSqlite 로 VS Code 상태 DB 를 읽기 전용으로 읽습니다(sqlite3 프로그램 없이 macOS · 윈도우가 같음).
export async function vscodeClaude(folder) {
  const empty = { groups: [], hidden: [], unread: [] };
  const db = vscodeDb();
  const rows = db ? await readSqlite(db, "select value from ItemTable where key = ?", ["Anthropic.claude-code"]).catch(() => null) : null;
  const value = rows?.[0]?.[0];
  if (typeof value !== "string" || !value.trim()) return empty;
  try {
    const d = JSON.parse(value);
    return { groups: d[`sessionGroups:${folder}`] ?? [], hidden: d.hiddenSessionIds ?? [], unread: d[`sessionUnread:${folder}`] ?? [] };
  } catch {
    return empty;
  }
}

// 지금 다른 곳(VS Code · 터미널)에서 열린 Claude 세션입니다: 세션 id → { where, status, pid }.
export async function claudeElsewhere() {
  // ~/.claude/sessions/<pid>.json 가운데 프로세스가 살아 있는 것만 봅니다(앱의 파일 · 프로세스 기능, sh 없이 macOS · 윈도우가 같음).
  const dir = `${home()}/.claude/sessions`;
  const files = ((await listDir(dir).catch(() => null)) ?? []).filter(e => !e.dir && /^\d+\.json$/.test(e.name));
  const alive = new Set(aliveProcesses(files.map(e => Number(e.name.slice(0, -".json".length)))));
  // 지금 Herdr 대화 탭에 열린 Claude 세션은 탭으로 따로 셉니다(openInHerdr: 살아 있는 대화 창의 chat.relays).
  const herdr = new Set([...openInHerdr().keys()].filter(k => k.startsWith("claude:")).map(k => k.slice("claude:".length)));
  const lines = [];
  for (const e of files.filter(e => alive.has(Number(e.name.slice(0, -".json".length))))) {
    const text = await readTextFile(`${dir}/${e.name}`).catch(() => null);
    if (text) lines.push(text.replace(/\n/g, ""));
  }
  const live = new Map();
  for (const line of lines) {
    try {
      const o = JSON.parse(line);
      if (!o.sessionId || herdr.has(o.sessionId)) continue;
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
  const dir = `${home()}/.codex`;
  const dbs = ((await listDir(dir).catch(() => null)) ?? []).filter(e => !e.dir && /^state_\d+\.sqlite$/.test(e.name)).sort((a, b) => b.modified - a.modified);
  return dbs.length ? `${dir}/${dbs[0].name}` : null;
}

// codex app-server 를 잠깐 띄워 요청들을 보내고, 요청마다 답(result, 오류면 null)을 차례로 돌려줍니다. 모델을 부르지 않는 요청만 씁니다.
// cx 를 주면 8초 넘게 답이 없을 때(키체인 허용 창 등) app-server 를 끊어, 부르는 쪽(대화 목록 갱신)이 멈추지 않게 합니다.
async function codexAsk(requests, cx = null) {
  const proc = splitEnv(withAccount("codex", ["codex", "app-server"]));
  const pid = startProcess(proc.command, proc.args, { cwd: home(), env: proc.env });
  cx?.sleep?.(8000).then(() => stopProcess(pid), () => {});
  try {
    writeProcess(pid, JSON.stringify({ id: 1, method: "initialize", params: { clientInfo: { name: "herdr", title: "Herdr", version: "1" }, capabilities: null } }));
    writeProcess(pid, JSON.stringify({ method: "initialized" }));
    requests.forEach((r, i) => writeProcess(pid, JSON.stringify({ id: i + 2, method: r.method, params: r.params ?? {} })));
    const got = new Map();
    for (let i = 0; i < 400 && got.size < requests.length; i++) {
      const line = await readProcess(pid);
      if (line === null) break;
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      if (typeof m.id === "number" && m.id >= 2 && m.id < requests.length + 2) got.set(m.id, m.error ? null : m.result ?? null);
    }
    return requests.map((_, i) => got.get(i + 2) ?? null);
  } finally {
    stopProcess(pid);
  }
}

// 대화 목록에 넣는 Codex 스레드 출처입니다(하위 에이전트 스레드는 뺍니다). 빈 목록이면 app-server 는 대화형 출처만 줍니다.
const CODEX_KINDS = ["cli", "vscode", "exec", "appServer", "unknown"];

// 고정한 Codex 스레드입니다. app-server 가 알려 주지 않아 상태 DB 를 앱의 readSqlite 로 읽습니다(못 읽으면 빈 집합).
async function codexPinned() {
  const db = await codexDb();
  const rows = db ? await readSqlite(db, "select id from threads where is_pinned = 1").catch(() => null) : null;
  return new Set((rows ?? []).map(r => r[0]).filter(id => typeof id === "string" && id));
}

// 이 폴더의 Codex 스레드와 묶음입니다. codex app-server 의 thread/list · threadSection/list 로 읽습니다(sqlite3 없이 macOS · 윈도우가 같음).
// ids(Herdr 묶음에 든 스레드)는 최근 limit 개에 들지 않아도 넣습니다.
export async function codexSessions(folder, ids = [], limit = 60, cx = null) {
  const cwd = [...new Set([folder, await real(folder)])];
  // HERDR 한국어 판: 다른 대화가 hc run 으로 띄운 스레드에도 delegated 를 답니다. 많아도 직접 연 대화가 밀리지 않게 limit 의 세 배까지 받아 따로 셉니다.
  const opened = openedChats(), book = await launchBook();
  const list = (archived, sourceKinds = CODEX_KINDS) => ({ method: "thread/list", params: { cwd, limit: archived ? limit : limit * 3, sortKey: "updated_at", archived, sourceKinds, useStateDbOnly: true } });
  const kept = ids.length ? [{ method: "thread/list", params: { cwd, includedThreadIds: ids, limit: ids.length, archived: false, sourceKinds: CODEX_KINDS, useStateDbOnly: true } }] : [];
  // HERDR 한국어 판: 한 번 실행한 것(codex exec)은 따로 받아, 많아도 직접 연 대화가 최근 limit 개에서 밀리지 않게 합니다.
  const [open, archived, once, sections, grouped] = await codexAsk([list(false, CODEX_KINDS.filter(k => k !== "exec")), list(true), list(false, ["exec"]), { method: "threadSection/list", params: {} }, ...kept], cx).catch(() => [null, null, null, null]);
  const pinned = await codexPinned();
  // Herdr 로 연 적이 있는 스레드도 짝짓기에는 넣고 결과에서만 뺍니다(claudeSessions 와 같음).
  const matched = book.match([...new Map([...(open?.data ?? []), ...(archived?.data ?? []), ...(grouped?.data ?? [])].map(t => [t.id, t])).values()].filter(t => t.source === "cli" && t.createdAt)
    .map(t => ({ id: t.id, kind: "codex", role: "hc", start: new Date(t.createdAt * 1000).toISOString(), cwd: t.cwd ?? null })));
  const handed = new Set([...matched].filter(id => !opened.has(`codex:${id}`)));
  const all = [...(open?.data ?? []).map(t => [t, false]), ...(archived?.data ?? []).map(t => [t, true])]
    .filter(([t]) => t.preview)
    .sort(([a], [b]) => b.updatedAt - a.updatedAt);
  const recent = [...all.filter(([t]) => !handed.has(t.id)).slice(0, limit), ...all.filter(([t]) => handed.has(t.id)).slice(0, limit), ...(once?.data ?? []).filter(t => t.preview).slice(0, limit).map(t => [t, false])];
  const have = new Set(recent.map(([t]) => t.id)), want = new Set(ids);
  // Codex 앱의 고정은 처음부터 있는 "Pinned" 묶음입니다. 묶음 목록에서 빼고 고정됨으로 보입니다.
  const groups = (sections?.data ?? []).filter(x => x.name !== "Pinned");
  const fixed = new Set((sections?.data ?? []).filter(x => x.name === "Pinned").map(x => x.id));
  const threads = [...recent, ...(grouped?.data ?? []).filter(t => t.preview && want.has(t.id) && !have.has(t.id)).map(t => [t, false])]
    .map(([t, archived]) => ({ kind: "codex", id: t.id, at: t.updatedAt, archived, pinned: pinned.has(t.id) || fixed.has(t.section?.id), section: t.section?.id ?? "", delegated: t.source === "exec" || handed.has(t.id),
      title: firstLine(t.name || t.preview || t.id, 80) }));
  // failed 는 답을 받지 못한 것입니다(시간 초과 · 띄우지 못함). 대화가 없는 것과 달라, 부르는 쪽이 앞서 읽은 목록을 둡니다.
  return { threads, sections: groups.map(x => ({ id: x.id, name: x.name })), failed: !open };
}

// ---- Antigravity ----

// 이 컴퓨터에 설치됐는지입니다(checkTargets 가 채운 값). 아직 확인 전이면 false 입니다.
export const installed = kind => Boolean(shared(KNOWN)?.[""]?.some(a => a.key === kind && a.installed));
// 확인해 보니 설치되지 않은 것입니다. 아직 확인 전이면 false 입니다.
export const missing = kind => Boolean(shared(KNOWN)?.[""]?.length) && !installed(kind);
// Antigravity CLI(agy)의 설치 안내 쪽입니다(macOS · 윈도우 · Linux).
export const ANTIGRAVITY_INSTALL = "https://antigravity.google/docs/install/?tab=cli";

// 그 계정으로 agy 를 부르는 명령입니다({ command, args, env }). id 를 안 주면 지금 계정, null 이면 기본 계정입니다.
async function agy(args, id) {
  await ready("antigravity", id);
  return splitEnv(withAccount("antigravity", ["agy", ...args], id));
}

// `agy acp` 를 잠깐 띄워 work(call, updates) 를 돌립니다. call(요청, 값)은 답을, updates 는 그사이 온 session/update 들을 줍니다.
// 모델을 부르지 않는 요청만 씁니다. ms 가 넘으면 agy 를 끊어, 부르는 쪽이 멈추지 않게 합니다.
async function agyAsk(folder, work, cx = null, ms = 15000) {
  const proc = await agy(["acp"]);
  const pid = startProcess(proc.command, proc.args, { cwd: folder, env: proc.env });
  cx?.sleep?.(ms).then(() => stopProcess(pid), () => {});
  const updates = [];
  let seq = 0;
  const call = async (method, params) => {
    const id = ++seq;
    writeProcess(pid, JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    for (;;) {
      const line = await readProcess(pid);
      if (line === null) throw new Error(firstLine(processErrors(pid)) || "agy acp ended");
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      if (m.method === "session/update") updates.push(m.params?.update ?? {});
      if (m.method || m.id !== id) continue;
      if (m.error) throw new Error(m.error.message ?? method);
      return m.result ?? {};
    }
  };
  try {
    await call("initialize", { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: "herdr", title: "Herdr", version: "1" } });
    return await work(call, updates);
  } finally {
    stopProcess(pid);
  }
}

// 이 폴더의 Antigravity 세션입니다. 질문을 한 번도 안 한 세션은 agy 가 목록에 넣지 않습니다.
// ids(Herdr 묶음에 든 세션)는 최근 limit 개에 들지 않아도 넣습니다.
export async function antigravitySessions(folder, ids = [], limit = 60, cx = null) {
  const cwds = [...new Set([folder, await real(folder)])], opened = openedChats(), typed = await typedInAgy();
  return agyAsk(folder, async call => {
    const found = new Map();
    for (const cwd of cwds) {
      for (let cursor = null, page = 0; page < 10; page++) {
        const r = await call("session/list", { cwd, ...(cursor ? { cursor } : {}) });
        for (const s of r.sessions ?? []) {
          found.set(s.sessionId, { kind: "antigravity", id: s.sessionId, at: Math.floor((Date.parse(s.updatedAt ?? "") || 0) / 1000), title: firstLine(s.title || s.sessionId, 80) });
        }
        cursor = r.nextCursor ?? null;
        if (!cursor) break;
      }
    }
    return recentOf([...found.values()].sort((a, b) => b.at - a.at), ids, limit, async id => !opened.has(`antigravity:${id}`) && !typed.has(id) && outsideHerdr(id));
  }, cx);
}

// 최근 순의 대화(all)에 맡긴 일인지(delegated)를 달고 최근 limit 개와 ids 를 고릅니다. 맡긴 일이 많아도 직접 연 대화가 밀리지 않게 따로 셉니다.
// outside(id) 는 대화마다 파일 하나를 읽으므로 스무 개씩, limit 의 세 배까지만 봅니다.
async function recentOf(all, ids, limit, outside) {
  const want = new Set(ids), look = list => Promise.all(list.map(async x => { x.delegated = await outside(x.id); }));
  let seen = [];
  while (seen.length < Math.min(all.length, limit * 3) && seen.filter(x => !x.delegated).length < limit) {
    const next = all.slice(seen.length, seen.length + 20);
    await look(next);
    seen = [...seen, ...next];
  }
  await look(all.filter(x => want.has(x.id) && x.delegated === undefined));
  const recent = new Set([true, false].flatMap(d => seen.filter(x => x.delegated === d).slice(0, limit)));
  return all.filter(x => recent.has(x) || want.has(x.id));
}

// HERDR 한국어 판: 사람이 agy 화면에 직접 글을 친 대화들입니다. agy 는 화면에 친 글을 대화 id 와 함께 history.jsonl 에 남기고,
// agy -p 와 처음에 넘긴 글(agy -i)은 남기지 않습니다. 다른 에이전트가 hc send 로 친 글에는 <hc from= 이 붙어 있어 뺍니다.
async function typedInAgy() {
  const lines = await readLines(`${home()}/.gemini/antigravity-cli/history.jsonl`, { from: "end", bytes: 4000000, contains: ['"conversationId":"'] }).catch(() => null);
  return new Set((lines ?? []).flatMap(l => {
    try {
      const x = JSON.parse(l);
      return x.conversationId && !/<hc from=/.test(x.display ?? "") ? [x.conversationId] : [];
    } catch { return []; }
  }));
}

// HERDR 한국어 판: 대화 탭이 아니라 터미널에서 돌린 Antigravity 대화인지입니다. 다른 대화나 스크립트가 맡긴 일(agy -p · hc run)이 여기 듭니다.
// 사람이 직접 연 것은 typedInAgy 로 먼저 뺍니다.
// Herdr 대화 탭은 안내를 붙여 세션을 열어(antigravity.js 의 opening) agy 가 그 대화의 DB 에 acp_system_prompt 를 남깁니다.
// 바뀌지 않는 값이라 한 번 읽은 것은 기억합니다. 못 읽으면 보통 대화로 두고 다음에 다시 봅니다.
const outside = new Map();
async function outsideHerdr(id) {
  if (outside.has(id)) return outside.get(id);
  const rows = await readSqlite(`${home()}/.gemini/antigravity-cli/conversations/${id}.db`, "select max(instr(data, cast('acp_system_prompt' as blob))) from trajectory_metadata_blob").catch(() => null);
  const at = rows?.[0]?.[0];
  if (typeof at !== "number") return false;
  outside.set(id, at === 0);
  return at === 0;
}

// Antigravity 에 로그인한 계정입니다. { email, plan } 또는 { none: true }(로그인 안 됨)입니다. 확인하지 못했으면 던집니다.
// agy 는 로그인이 안 됐을 때도, 인터넷이 안 돼 확인하지 못했을 때도 1 로 끝납니다. 글로 나눕니다(agy 1.6.1 에서 확인).
// "not signed in" 과 만료 · 취소된 로그인(invalid_grant)만 로그아웃입니다.
// 요금제는 agy 가 세션을 열 때만 알려 줘, 대화 탭이 남긴 값(antigravity.js 의 adopt)을 씁니다. 연 적이 없으면 null 입니다.
// id 를 안 주면 지금 계정, null 이면 기본 계정입니다(antigravityUsage · antigravityLogin 도 같음).
export async function antigravityAccount(id) {
  const proc = await agy(["login", "--status"], id);
  const r = await exec(proc.command, proc.args, { timeout: 20000, env: proc.env });
  if (r.code !== 0) {
    const said = `${r.stderr ?? ""}\n${r.stdout ?? ""}`.trim();
    if (/not (signed|logged) in|invalid_grant/i.test(said)) return { none: true };
    throw new Error(said ? `agy login --status: ${firstLine(said)}` : "agy login --status: no answer");
  }
  return { email: /[^\s<>()]+@[^\s<>()]+/.exec(r.stdout)?.[0] ?? null, plan: agyFacts(id)?.plan ?? null };
}

// Antigravity 계정의 사용량 한도입니다: [{label, percent, resets(ms)}]. agy 는 남은 비율(remaining_fraction)을 알려 줘, 쓴 비율로 바꿉니다.
// 모델 묶음(groups)이 여럿이면 이름에 묶음 이름을 붙입니다.
// HERDR 한국어 판: 유료 요금제는 Gemini 말고 Claude 모델용 한도(구글이 함께 파는 것, Claude 계정과 따로)도 알려 줍니다.
// 그 묶음의 이름은 "Claude and GPT models" 이지만 들어 있는 모델(description)은 Claude 뿐이라, 이름 가운데 실제로 들어 있는 회사만 보입니다.
// 쓴 적이 없는 그 묶음은 보이지 않고, 쓰면 extra 를 붙여 보입니다. extra 는 Antigravity 가 한도에 닿았는지 볼 때 셈하지 않습니다(roster.js 의 nextModels).
// 답을 못 받으면 던집니다(빈 목록이면 한도가 없는 계정으로 보임).
export async function antigravityUsage(id) {
  const proc = await agy(["usage", "--json"], id);
  const r = await exec(proc.command, proc.args, { timeout: 60000, env: proc.env });
  const answer = JSON.parse(r.stdout || "{}");
  if (!Array.isArray(answer?.command?.data?.groups)) throw new Error("agy usage: no answer");
  return antigravityLimits(answer);
}

export function antigravityLimits(answer) {
  const extra = g => Boolean(g.name) && !/gemini/i.test(g.name);
  const used = g => (g.buckets ?? []).some(b => typeof b.remaining_fraction === "number" && b.remaining_fraction < 1);
  const nameOf = g => {
    const names = g.name.replace(/ models$/i, "").split(/ and /i);
    const real = names.filter(n => (g.description ?? "").toLowerCase().includes(n.toLowerCase()));
    return (real.length ? real : names).join(" · ");
  };
  const groups = (answer?.command?.data?.groups ?? []).filter(g => !extra(g) || used(g));
  return groups.flatMap(g => (g.buckets ?? []).filter(b => typeof b.remaining_fraction === "number").map(b => {
    const kind = `${b.window ?? ""} ${b.id ?? ""} ${b.name ?? ""}`;
    const label = /week/i.test(kind) ? "Weekly" : /5.?h|five/i.test(kind) ? "5-hour" : b.name ?? "Limit";
    return { label: groups.length > 1 && g.name ? `${label} ${nameOf(g)}` : label, percent: (1 - b.remaining_fraction) * 100, resets: Date.parse(b.reset_time ?? "") || null, ...(extra(g) ? { extra: true } : {}) };
  }));
}

// 이어 열 때 agy 가 다시 보내는 지난 글(session/update)을 대화 탭의 항목 모양으로 모읍니다(다른 에이전트로 이어 하기용).
export function replayed(updates) {
  const out = [];
  let last = null;
  for (const u of updates) {
    const kind = { user_message_chunk: "user", agent_message_chunk: "assistant" }[u.sessionUpdate];
    if (kind) {
      const text = u.content?.type === "text" ? u.content.text ?? "" : "";
      if (last?.kind === kind) last.text += text;
      else out.push(last = { kind, text });
    } else if (u.sessionUpdate === "tool_call") {
      last = null;
      out.push({ kind: "tool", verb: "", target: u.title ?? "" });
    }
  }
  // 붙인 파일 · hc 안내의 내용은 빼고 사용자가 쓴 글만 둡니다.
  for (const e of out) if (e.kind === "user") e.text = e.text.split(REFERENCED)[0].replace(`@${GUIDE_URI}`, "").trimEnd();
  return out.filter(e => e.kind === "tool" || e.text);
}

// ~/.codex/sessions(날짜 폴더) · archived_sessions 아래에서 *-<id>.jsonl 을 찾습니다(app-server 가 경로를 모를 때).
async function codexRollout(sid, dir = null, depth = 0) {
  const dirs = dir ? [dir] : [`${home()}/.codex/sessions`, `${home()}/.codex/archived_sessions`];
  for (const d of dirs) {
    const entries = ((await listDir(d).catch(() => null)) ?? []).sort((a, b) => b.modified - a.modified);
    const hit = entries.find(e => !e.dir && e.name.endsWith(`-${sid}.jsonl`));
    if (hit) return `${d}/${hit.name}`;
    if (depth < 3) {
      for (const e of entries.filter(e => e.dir)) {
        const found = await codexRollout(sid, `${d}/${e.name}`, depth + 1);
        if (found) return found;
      }
    }
  }
  return null;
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

// Herdr 에 열린 대화 탭 가운데 except(창)를 뺀 것입니다: [{ pane, kind, title }]. 제목은 앞의 "Claude: " 를 뺀 이름입니다.
export function openChats(except = null) {
  const relays = shared("chat.relays") ?? {};
  return panes().filter(p => p.mod === "chat" && p.pane !== except && AGENT_NAMES[relays[p.pane]?.kind]).map(p => {
    const { kind, title } = relays[p.pane], head = `${AGENT_NAMES[kind]}: `;
    return { pane: p.pane, kind, title: String(title ?? "").startsWith(head) ? title.slice(head.length) : title || AGENT_NAMES[kind] };
  });
}

// HERDR 한국어 판: 탭이 닫힌 대화입니다: [{ kind, id, title, at(초), folder }]. 대화 목록이 남긴 공유 값(chat.index, panel.js 의 publishIndex)에서
// 보관한 것 · 탭에 열린 것 · except("<kind>:<id>")를 빼고, 최근 것부터 줍니다.
export function closedChats(except = null) {
  const { folder, sections } = shared("chat.index") ?? {};
  const open = openInHerdr();
  return (sections ?? []).filter(s => AGENT_NAMES[s.kind])
    .flatMap(s => s.groups.filter(g => !g.archived).flatMap(g => g.items.map(x => ({ kind: s.kind, id: x.id, title: x.title, at: (x.at ?? 0) / 1000, folder }))))
    .filter(x => `${x.kind}:${x.id}` !== except && !open.has(`${x.kind}:${x.id}`))
    .sort((a, b) => b.at - a.at);
}

// HERDR 한국어 판: 이 대화를 돌리는데 붙은 탭이 없는 Herdr 중계입니다({ pane(옛 창 id), info(chat.relays 값) }). 중계 터미널이 살아 있을 때만입니다(relays 는 relayStatus 의 값).
export function orphanRelay(item, relays) {
  const live = new Set(panes().filter(p => p.mod === "chat").map(p => p.pane));
  for (const [pane, info] of Object.entries(shared("chat.relays") ?? {})) {
    if (info?.kind === item.kind && info.session === item.id && !live.has(pane) && info.name && relays.has(info.name)) return { pane, info };
  }
  return null;
}

// 닫힌 대화를 지금 묶음의 새 탭(target 창을 주면 그 옆)에 엽니다. live · relays 는 claudeElsewhere · relayStatus 의 값입니다.
// 옆에 열 때는 VS Code 의 옆에 열기처럼 그 줄의 창 너비를 같게 맞춥니다(pane.split even).
// 다른 곳(VS Code · 터미널)에서 열린 Claude 세션은 묻고 엽니다.
// HERDR 한국어 판: delivery 는 그 탭의 입력 칸에 넣을 글의 표(chat.deliveries 의 이름, deliver)입니다.
export function openChat(item, folder, { live, relays, target = null, delivery = null }) {
  const props = { agent: item.kind, folder, resume: item.id, title: item.title, ...(delivery ? { delivery } : {}) };
  const command = props => target
    ? { name: "pane.split", args: { pane: target, direction: "right", mod: "chat", even: true, props } }
    : { name: "tab.new", args: { mod: "chat", name: item.title, props } };
  // HERDR 한국어 판: 탭은 없는데 Herdr 중계는 살아 있는 대화(앱을 다시 켜는 사이 탭만 사라진 것)는 새 탭을 그 중계에 다시 붙입니다.
  // 다른 곳(터미널)에서 열린 것으로 묻지 않고, 돌던 답 · 승인 요청도 그대로 이어집니다. 옛 창 id 의 저장값은 새 창이 다시 씁니다.
  const orphan = orphanRelay(item, relays);
  if (orphan) {
    remember(orphan.pane, null);
    const { name, args } = command({ ...props, attach: orphan.info });
    run(name, args);
    return;
  }
  const elsewhere = item.kind === "claude" ? live.get(item.id) : null;
  if (elsewhere) {
    openOverlay({ mod: "confirm", kind: "dialog", width: 420, height: 190, props: {
      title: `Open a chat that is open in ${elsewhere.where}?`,
      detail: "Questions and answers can mix if the same conversation continues in two places.\nWe recommend using it in only one place.",
      command: command(props),
    } });
    return;
  }
  const { name, args } = command(props);
  run(name, args);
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

// Claude 가 쓰는 로그인입니다. { email, plan } 또는 { none: true }(로그인 안 됨)입니다. 답을 못 받았으면(시간 초과 등) 던집니다.
// HERDR 한국어 판: id 는 계정(accounts.js)입니다. 안 주면 지금 계정입니다.
export async function claudeAccount(id) {
  const proc = splitEnv(withAccount("claude", ["claude", "auth", "status", "--json"], id));
  const r = await exec(proc.command, proc.args, { timeout: 20000, env: proc.env });
  const d = JSON.parse(r.stdout || "{}");
  if (typeof d.loggedIn !== "boolean") throw new Error("claude auth status: no answer");
  if (!d.loggedIn) return { none: true };
  if (d.authMethod && !d.email) return { email: null, plan: d.apiKeySource ? "API key" : d.authMethod };
  return { email: d.email ?? null, plan: plan(d.subscriptionType) };
}

// Claude 계정의 사용량 한도(주간 · 모델별 주간 · 5시간)입니다. claude 를 잠깐 띄워 get_usage 로 묻습니다.
// 돌려주는 것: [{label, percent, resets(ms)}]. API 키 로그인처럼 한도가 없으면 [] 입니다.
export async function claudeUsage(id) {
  const { usage } = await claudeFacts(id);
  if (!usage) throw new Error("claude get_usage: no answer");
  return usage;
}

// HERDR 한국어 판: Claude 의 사용량 한도와 모델 목록입니다. initialize 의 답에 모델 목록(이름 · 설명)이 옵니다(모델을 부르지 않음).
// 돌려주는 것: { usage: [{ label, percent, resets }], models: [{ value, label, description, isDefault, efforts, resolved }] }
// limits 가 false 면 모델 목록만 묻습니다. 묻지 않았거나 한도만 답을 못 받았으면 usage 는 null 입니다. 사용량 주소는 자주 물으면 막힙니다(limits.js).
export async function claudeFacts(id, { limits = true } = {}) {
  let models = [];
  const usage = await claudeLimits(list => { models = list; }, id, limits).catch(e => { if (!models.length) throw e; return null; });
  return { usage, models };
}

// skip_behaviors 는 최근 대화 기록을 모두 읽어 만드는 사용 분석을 빼라는 뜻입니다. 안 넣으면 기록이 많은 컴퓨터에서 한 번에 CPU 를 십몇 초 씁니다.
const CLAUDE_USAGE = [{ subtype: "get_usage", skip_behaviors: true }, { subtype: "get_usage" }];

async function claudeLimits(onModels, id, withLimits = true) {
  const args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--no-session-persistence"];
  const proc = splitEnv(withAccount("claude", ["claude", ...args], id));
  const pid = startProcess(proc.command, proc.args, { cwd: home(), env: proc.env });
  try {
    writeProcess(pid, JSON.stringify({ type: "control_request", request_id: "init", request: { subtype: "initialize" } }));
    let ask = 0;
    const usage = () => writeProcess(pid, JSON.stringify({ type: "control_request", request_id: `usage-${ask}`, request: CLAUDE_USAGE[ask] }));
    if (withLimits) usage();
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
        if (!withLimits) return null;
        continue;
      }
      if (m.type !== "control_response" || m.response?.request_id !== `usage-${ask}`) continue;
      // skip_behaviors 를 모르는 CLI 가 거절하면 빼고 한 번 더 묻습니다.
      if (m.response.subtype === "error") {
        if (++ask >= CLAUDE_USAGE.length) return [];
        usage();
        continue;
      }
      const r = m.response.response ?? {};
      // 한도가 있는 계정인데 값이 비었으면 서버가 답하지 않은 것(429 등)입니다. 던지면 앞의 값을 두고 더 뒤에 다시 묻습니다.
      if (r.rate_limits_available && !r.rate_limits) throw new Error("claude get_usage: no limits");
      const at = s => (s ? Date.parse(s) || null : null);
      const rl = r.rate_limits ?? {};
      const limits = (rl.limits ?? r.limits ?? []).filter(l => typeof l.percent === "number").map(l => ({
        label: l.kind === "weekly_all" ? "Weekly"
          : l.kind === "weekly_scoped" ? `Weekly ${l.scope?.model?.display_name ?? l.scope_key ?? ""}`.trim()
          // Team 계정은 5시간 한도를 session 으로 알려 줍니다.
          : l.kind === "five_hour" || l.kind === "session" ? "5-hour" : l.kind,
        percent: l.percent,
        resets: at(l.resets_at),
      }));
      if (limits.length) return limits;
      // limits 가 없는 판은 rate_limits 의 창(0~100)을 씁니다.
      return [["five_hour", "5-hour"], ["seven_day", "Weekly"]].filter(([k]) => typeof rl[k]?.utilization === "number")
        .map(([k, label]) => ({ label, percent: rl[k].utilization, resets: at(rl[k].resets_at) }));
    }
    // 답 없이 끝났습니다. 모델 목록은 이미 넘겼을 수 있어, 한도만 실패로 던집니다.
    if (withLimits) throw new Error("claude get_usage: no response");
    return null;
  } finally {
    stopProcess(pid);
  }
}

// Codex 가 쓰는 로그인과 사용량 한도입니다. 앱 서버를 잠깐 띄워 account/read · account/rateLimits/read 로 묻습니다(모델을 부르지 않아 사용량이 들지 않습니다).
// limits 가 false 면 한도는 묻지 않습니다. 한도만 답을 못 받았으면 limitsFailed 를 붙입니다.
export async function codexAccount(id, { limits = true } = {}) {
  const proc = splitEnv(withAccount("codex", ["codex", "app-server"], id));
  const pid = startProcess(proc.command, proc.args, { cwd: home(), env: proc.env });
  try {
    writeProcess(pid, JSON.stringify({ id: 1, method: "initialize", params: { clientInfo: { name: "herdr", title: "Herdr", version: "1" }, capabilities: null } }));
    writeProcess(pid, JSON.stringify({ method: "initialized" }));
    writeProcess(pid, JSON.stringify({ id: 2, method: "account/read", params: {} }));
    if (limits) writeProcess(pid, JSON.stringify({ id: 3, method: "account/rateLimits/read" }));
    // HERDR 한국어 판: 모델 목록(이름 · 설명 · 기본 표시)도 같이 묻습니다. 다른 에이전트 안내(roster.js)가 씁니다.
    writeProcess(pid, JSON.stringify({ id: 4, method: "model/list", params: {} }));
    let account = null, usage = limits ? null : [], models = null, limitsFailed = false;
    for (let i = 0; i < 200 && (account === null || usage === null || models === null); i++) {
      const line = await readProcess(pid);
      if (line === null) break;
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      if (m.id === 2) {
        // HERDR 한국어 판: 오류 응답은 로그아웃이 아니라 조회 실패입니다. 던지면 roster.js 가 직전 목록을 두고 1분 뒤 다시 묻습니다.
        if (m.error) throw new Error(`codex account/read: ${m.error.message ?? "error"}`);
        const a = m.result?.account;
        account = !a ? { none: true } : a.type === "apiKey" ? { email: null, plan: "API key" } : { email: a.email ?? null, plan: plan(a.planType) };
        if (account.none) break;
      } else if (m.id === 3) {
        limitsFailed = Boolean(m.error);
        usage = codexLimits(m.result?.rateLimits);
      } else if (m.id === 4) {
        models = (m.result?.data ?? []).filter(x => !x.hidden).map(x => ({
          value: x.model, label: x.displayName ?? x.model, description: x.description ?? "", isDefault: Boolean(x.isDefault),
          // 그 모델이 받는 추론 수준(-c model_reasoning_effort 값)과 기본 수준입니다.
          efforts: (x.supportedReasoningEfforts ?? []).map(e => e.reasoningEffort).filter(Boolean), defaultEffort: x.defaultReasoningEffort ?? null,
        }));
      }
    }
    // HERDR 한국어 판: 계정 응답을 받기 전에 앱 서버가 끝났으면 로그아웃이 아니라 조회 실패입니다.
    if (account === null) throw new Error("codex account/read: no response");
    return { ...account, usage: usage ?? [], models: models ?? [], ...(limitsFailed || usage === null ? { limitsFailed: true } : {}) };
  } finally {
    stopProcess(pid);
  }
}

// HERDR 한국어 판: Codex 의 사용량 한도만 묻습니다. 자주 묻는 자리(limits.js)가 씁니다. 답을 못 받으면 던집니다.
export async function codexUsage(id) {
  const proc = splitEnv(withAccount("codex", ["codex", "app-server"], id));
  const pid = startProcess(proc.command, proc.args, { cwd: home(), env: proc.env });
  try {
    writeProcess(pid, JSON.stringify({ id: 1, method: "initialize", params: { clientInfo: { name: "herdr", title: "Herdr", version: "1" }, capabilities: null } }));
    writeProcess(pid, JSON.stringify({ method: "initialized" }));
    writeProcess(pid, JSON.stringify({ id: 3, method: "account/rateLimits/read" }));
    for (let i = 0; i < 200; i++) {
      const line = await readProcess(pid);
      if (line === null) break;
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      if (m.id !== 3) continue;
      if (m.error) throw new Error(`codex account/rateLimits/read: ${m.error.message ?? "error"}`);
      return codexLimits(m.result?.rateLimits);
    }
    throw new Error("codex account/rateLimits/read: no response");
  } finally {
    stopProcess(pid);
  }
}

// ---- 다른 에이전트로 이어 하기 ----
// 앱이 이전 기록 파일에서 질문 · 답과 도구 호출 한 줄만 뽑아 <앱 폴더>/data/chat/handoff/<시각>-<에이전트>-<id 앞 8자>/ 에
// 40000자씩 나눠 쓰고(1.md 가 가장 최근), 받는 에이전트의 첫 질문에 그 폴더를 적어 보냅니다.
// 받는 쪽에 Python 같은 도구가 없어도 되고 OS 와 상관없이 같습니다. 보내는 쪽은 모델을 부르지 않습니다.

export const AGENT_NAMES = { claude: "Claude", codex: "Codex", antigravity: "Antigravity" };
// 메뉴 글자입니다. 번역표가 글자 그대로 찾도록 이름을 끼워 만들지 않습니다.
export const CONTINUE_IN = { claude: "Continue in Claude", codex: "Continue in Codex", antigravity: "Continue in Antigravity" };
// 다른 대화로 전달한 글입니다: 받는 창(닫힌 대화면 새로 열 탭의 props.delivery) → { text, at }. 그 탭이 입력 칸에 넣고 지웁니다(main.js 의 takeDelivery).
export const DELIVERIES = "chat.deliveries";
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
// - Antigravity: 기록 파일을 읽지 않습니다. 대화 탭이 agy 에서 받은 항목을 바로 씁니다(handOff 의 entries).
// 앱의 파일 기능과 codex app-server 로 찾습니다(sh · sqlite3 없이 macOS · 윈도우가 같음).
export async function historyFile(kind, folder, id) {
  const sid = String(id ?? "");
  if (!/^[A-Za-z0-9_-]{8,}$/.test(sid)) return null;
  if (kind === "claude") {
    // count 0 은 파일이 있는지만 봅니다(있으면 빈 목록, 없으면 null).
    const file = `${await claudeDir(folder)}/${sid}.jsonl`;
    return (await readLines(file, { count: 0 }).catch(() => null)) ? file : null;
  } else if (kind === "codex") {
    const all = ["cli", "vscode", "exec", "appServer", "subAgent", "subAgentReview", "subAgentCompact", "subAgentThreadSpawn", "subAgentOther", "unknown"];
    const ask = archived => ({ method: "thread/list", params: { includedThreadIds: [sid], archived, sourceKinds: all, limit: 1 } });
    const found = await codexAsk([ask(false), ask(true)]).catch(() => [null, null]);
    const path = found.flatMap(r => r?.data ?? []).find(t => t.id === sid)?.path;
    if (path && (await readLines(path, { count: 0 }).catch(() => null))) return path;
    return codexRollout(sid);
  }
  return null;
}

// Claude 가 사용자 글에 덧붙이는 안내 블록(<system-reminder> 등)은 대화가 아니라 뺍니다.
const INJECTED = /<(system-reminder|command-[a-z-]+|local-command-[a-z-]+)>[\s\S]*?<\/\1>/g;
// Codex 가 첫 사용자 글로 넣는 규약 · 환경 안내입니다.
const CODEX_PREAMBLE = ["# AGENTS.md instructions", "<environment_context>", "<user_instructions>", "<permissions instructions>"];
// 나눠 쓰는 한 파일의 글자 수와, 쓰는 파일 수의 상한(그보다 앞은 원래 기록 파일을 보라고 적음)입니다.
const HANDOFF_PART = 40000;
const HANDOFF_PARTS = 50;
// 4 MiB 넘는 기록 줄(도구 출력 · 그림)은 읽지 않습니다. 질문 · 답 줄은 그보다 훨씬 짧습니다.
const HANDOFF_LINE = 4 << 20;
// 기록 파일은 끝에서부터 이만큼씩 거슬러 읽습니다. 몇 GB 가 되기도 해, 한꺼번에 읽으면 스크립트 메모리(256 MiB)를 넘습니다.
const HANDOFF_WINDOW = 8 << 20;
// 질문 · 답이 든 줄(Claude 는 message.role, Codex 는 response_item)과, 그 가운데 쓰지 않는 도구 출력 · Codex 의 생각 줄입니다.
const TALK_LINES = ['"role":"user"', '"role":"assistant"', '"type":"response_item"'];
const NOT_TALK = ['"type":"tool_result"', '"type":"function_call_output"', '"type":"reasoning"'];
// 넘긴 지 7일 지난 폴더는 다음 넘기기 때 지웁니다.
const HANDOFF_KEEP_MS = 7 * 86400000;

// 값 하나를 한 줄로 줄입니다(빈칸은 하나로, 160자까지).
function oneLine(value, limit = 160) {
  const text = (typeof value === "string" ? value : JSON.stringify(value) ?? "").split(/\s+/).filter(Boolean).join(" ");
  return text.length <= limit ? text : `${text.slice(0, limit)}…`;
}

// 문자열 · 조각 목록 · {text} 꼴의 글을 이어 붙입니다(생각 · 도구 결과 · 그림은 뺌).
function textOf(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map(textOf).filter(Boolean).join("\n");
  if (content && typeof content === "object") {
    if (["thinking", "reasoning", "tool_result", "image", "redacted_thinking"].includes(content.type)) return "";
    for (const key of ["text", "content", "parts"]) if (key in content) return textOf(content[key]);
  }
  return "";
}

// 기록 한 건에서 [누가, 글] 을 뽑습니다. Claude · Codex 기록을 줄마다 알아봅니다.
function* talkOf(m) {
  if (!m || typeof m !== "object") return;
  if (m.type === "response_item") {
    const p = m.payload ?? {};
    if (p.type === "message" && (p.role === "user" || p.role === "assistant")) {
      const text = (p.content ?? []).filter(c => c?.type === "input_text" || c?.type === "output_text").map(c => c.text ?? "").join("\n");
      if (p.role === "user" && CODEX_PREAMBLE.some(x => text.trimStart().startsWith(x))) return;
      yield [p.role === "user" ? L("User") : "Codex", text];
    } else if (p.type === "function_call") yield [L("Tool"), `${p.name} ${oneLine(p.arguments ?? "")}`];
  } else if ((m.type === "user" || m.type === "assistant") && m.message && typeof m.message === "object") {
    if (m.isSidechain || m.isMeta) return;
    const who = m.type === "user" ? L("User") : "Claude";
    const content = m.message.content;
    if (typeof content === "string") return yield [who, content];
    for (const b of content ?? []) {
      if (b?.type === "text" && b.text) yield [who, b.text];
      // Claude 의 생각 글은 일하는 중에 사용자에게 한 설명 · 답이라 같이 넘깁니다(대화 탭에서도 답으로 보임).
      else if (b?.type === "thinking" && b.thinking) yield [who, b.thinking];
      else if (b?.type === "tool_use") yield [L("Tool"), `${b.name} ${oneLine(b.input)}`];
    }
  }
}

// [누가, 글] 들을 "### 누가\n글" 꼴로 이은 질문 · 답 전체입니다(안내 블록을 빼고 빈 글은 버림).
function joinTalk(talk) {
  const out = [];
  for (const [who, text] of talk) {
    const clean = String(text ?? "").replace(INJECTED, "").trim();
    if (clean) out.push(`### ${who}\n${clean}`);
  }
  return out.join("\n\n");
}

// 기록 파일의 줄들에서 뽑은 질문 · 답 전체입니다.
export const talkText = records => joinTalk(records.flatMap(m => [...talkOf(m)]));

// HERDR 한국어 판: 대화 탭의 항목에서 뽑은 질문 · 답 전체입니다. 기록 파일의 모양이 정해져 있지 않은 에이전트(Antigravity)에 씁니다.
export const entriesTalk = (entries, name) => joinTalk((entries ?? []).flatMap(e =>
  e.kind === "user" ? [[L("User"), e.text]] : e.kind === "assistant" ? [[name, e.text]] : e.kind === "tool" ? [[L("Tool"), `${e.verb ?? ""} ${oneLine(e.target ?? "")}`]] : []));

// 질문 · 답 전체를 끝에서부터 HANDOFF_PART 자씩 나눕니다. [0] 이 가장 최근입니다.
// all 이 false 면 whole 은 대화의 최근 부분만이라(recentTalk), 전체 글자 수로 적지 않습니다.
export function handoffParts(whole, all = true) {
  const parts = [];
  for (let end = whole.length; end > 0 && parts.length < HANDOFF_PARTS; end -= HANDOFF_PART) {
    const start = Math.max(0, end - HANDOFF_PART);
    const n = parts.length + 1;
    const more = start > 0 ? (n < HANDOFF_PARTS ? L("Earlier text is in {}.md.", n + 1) : L("Earlier text is in the original history file.")) : L("This is the earliest part.");
    const where = all
      ? L("Of {} characters of questions and answers in the earlier chat, this is {}~{}. {}", whole.length, start, end, more)
      : L("Of the latest {} characters of questions and answers in the earlier chat, this is {}~{}. {}", whole.length, start, end, more);
    parts.push(`(${where})\n\n${whole.slice(start, end)}\n`);
  }
  return parts;
}

// 받는 에이전트에게 보내는 첫 질문입니다. dir 은 나눈 파일이 든 폴더, count 는 파일 수입니다. 원래 기록 파일(file)이 없으면 그 줄을 뺍니다.
export function handoffTask(from, file, dir, count) {
  return [
    L("Please continue the earlier {} chat.", AGENT_NAMES[from] ?? from),
    L("From the earlier chat I split only the questions · answers and one line per tool call into the folder below (tool output · thinking are left out)."),
    // HERDR 한국어 판: 경로는 코드로 감쌉니다. 화면의 마크다운이 윈도우 경로의 \. 를 이스케이프로 읽어 역슬래시를 지우지 않게 합니다.
    L("Folder: {}", `\`${dir}\``),
    L("1.md is the most recent part. Read 1.md first, and if you need earlier text, read 2.md onward in order ({} files in all).", count),
    ...(file ? [L("Original history file: {}", `\`${file}\``)] : []),
    L("After reading, briefly sum up what has been done and what is left, and wait for my instructions."),
  ].join("\n");
}

// 기록 파일의 질문 · 답을 끝에서부터 모읍니다. 넘길 만큼(HANDOFF_PART × HANDOFF_PARTS 자) 모이면 멈추고, all 은 처음까지 다 읽었는지입니다.
export async function recentTalk(file) {
  const cut = Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\"));
  const size = (await listDir(file.slice(0, cut)))?.find(e => e.name === file.slice(cut + 1))?.size;
  if (typeof size !== "number") throw new Error("Could not find the history file");
  const found = [];
  let length = 0, end = size;
  while (end > 0 && length <= HANDOFF_PART * HANDOFF_PARTS) {
    const at = Math.max(0, end - HANDOFF_WINDOW);
    const lines = (await readLines(file, { at, bytes: end - at, contains: TALK_LINES, without: NOT_TALK, maxLine: HANDOFF_LINE })) ?? [];
    const text = talkText(lines.map(line => { try { return JSON.parse(line); } catch { return null; } }));
    if (text) found.push(text);
    length += text.length;
    end = at;
  }
  return { talk: found.reverse().join("\n\n"), all: end === 0 };
}

// 기록 파일(또는 이미 뽑은 질문 · 답 given)을 나눠 쓰고 { dir, count } 를 돌려줍니다. 7일 지난 넘기기 폴더는 지웁니다.
export async function writeHandoff(from, id, file, now = Date.now(), given = null) {
  const { talk, all } = given === null ? await recentTalk(file) : { talk: given, all: true };
  const windows = window()?.platform === "windows";
  const sep = windows ? "\\" : "/";
  const root = `${appHome()}${sep}data${sep}chat${sep}handoff`;
  for (const e of (await listDir(root).catch(() => null)) ?? []) {
    if (e.dir && !e.link && now - e.modified > HANDOFF_KEEP_MS) await removeFile(`${root}${sep}${e.name}`, { folder: true }).catch(() => {});
  }
  const stamp = new Date(now).toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  const dir = `${root}${sep}${stamp}-${from}-${String(id).replace(/[^0-9A-Za-z-]/g, "").slice(0, 8)}`;
  const parts = handoffParts(talk, all);
  if (!parts.length) parts.push(`(${L("There are no questions · answers to extract from the earlier chat.")})\n`);
  for (const [i, text] of parts.entries()) await writeTextFile(`${dir}${sep}${i + 1}.md`, text, null);
  return { dir, count: parts.length };
}

// 세션의 질문 · 답을 넘길 파일로 씁니다: { file(원래 기록 파일, 없으면 null), dir, count }.
// entries(그 대화 탭의 항목)가 있으면 기록 파일 대신 그것을 씁니다.
async function talkFiles(from, folder, id, entries) {
  // HERDR 한국어 판: Antigravity 는 기록 파일 모양이 정해져 있지 않아, 대화 목록에서 넘길 때는 agy 가 다시 보내는 지난 글을 씁니다.
  if (!entries && from === "antigravity") {
    entries = await agyAsk(folder, async (call, updates) => {
      await call("session/load", { sessionId: id, cwd: folder, mcpServers: [] });
      return replayed(updates);
    });
  }
  const file = entries ? null : await historyFile(from, folder, id);
  if (!file && !entries) throw new Error("Could not find the history file");
  return { file, ...await writeHandoff(from, id, file, Date.now(), entries && entriesTalk(entries, AGENT_NAMES[from] ?? from)) };
}

// 다른 대화 탭의 입력 칸에 넣는 글입니다. 끝의 빈 줄 뒤에 사용자가 시킬 일을 이어 씁니다.
export function deliveryText(from, title, file, dir, count) {
  return [
    L("I'm passing on another {} chat: {}", AGENT_NAMES[from] ?? from, title),
    L("From the earlier chat I split only the questions · answers and one line per tool call into the folder below (tool output · thinking are left out)."),
    L("Folder: {}", `\`${dir}\``),
    L("1.md is the most recent part. Read 1.md first, and if you need earlier text, read 2.md onward in order ({} files in all).", count),
    ...(file ? [L("Original history file: {}", `\`${file}\``)] : []),
  ].join("\n") + "\n\n";
}

// HERDR 한국어 판: 세션의 질문 · 답을 다른 대화에 전달합니다. to 는 열린 대화 탭의 창 id, 또는 탭이 닫힌 대화(closedChats 의 값)입니다.
// 그 탭으로 옮겨 가거나 탭을 열어 입력 칸에 글을 넣어 두고, 보내지는 않습니다.
// 받는 대화가 하던 일이 있으므로, 무엇을 시킬지는 사용자가 이어 쓰고 보냅니다.
export async function deliver(from, folder, id, title, to, entries = null) {
  const { file, dir, count } = await talkFiles(from, folder, id, entries);
  // 파일을 쓰는 사이에 그 대화의 탭이 열렸으면 그 탭에 전달합니다.
  const pane = typeof to === "string" ? to : openInHerdr().get(`${to.kind}:${to.id}`)?.pane ?? null;
  const [live, relays] = pane ? [] : await Promise.all([claudeElsewhere(), relayStatus()]);
  const now = Date.now(), slot = pane ?? `open-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  // 받을 탭이 닫혔거나 열기를 그만둬 한 시간 넘게 남은 글은 버립니다.
  const kept = Object.entries(shared(DELIVERIES) ?? {}).filter(([, d]) => now - (d?.at ?? 0) < 3600000);
  setShared(DELIVERIES, { ...Object.fromEntries(kept), [slot]: { text: deliveryText(from, title, file, dir, count), at: now } });
  if (pane) run("pane.focus", { pane });
  else openChat(to, to.folder, { live, relays, delivery: slot });
}

// from 에이전트의 세션을 target 에이전트의 새 대화 탭으로 넘깁니다.
// near(그 세션이 열린 창)가 있으면 그 창의 묶음에, 없으면 지금 초점 창의 묶음에 탭으로 넣습니다.
// entries(그 대화 탭의 항목)가 있으면 기록 파일 대신 그것을 넘깁니다.
export async function handOff(from, folder, id, target, near = null, entries = null) {
  const { file, dir, count } = await talkFiles(from, folder, id, entries);
  if (near) run("pane.focus", { pane: near });
  run("tab.new", { mod: "chat", name: AGENT_NAMES[target] ?? target, group: true, props: { agent: target, folder, task: handoffTask(from, file, dir, count) } });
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

// HERDR 한국어 판: 대화 목록의 지우기입니다. 되돌릴 수 없습니다.
// Claude 는 기록 파일(~/.claude/projects/<폴더>/<id>.jsonl)과 같은 이름의 폴더(하위 에이전트 기록 · 정한 이름)를 지웁니다.
// Codex 는 app-server 의 thread/delete 로 지웁니다(Codex 앱 목록에서도 사라짐).
// Antigravity 는 agy conversations clean 으로 그 대화 하나만 지웁니다(기록은 계정끼리 같이 써서 어느 계정이든 같음).
export async function deleteChat(kind, folder, id) {
  if (kind === "antigravity") {
    if (!/^[0-9a-z-]{8,}$/i.test(id)) throw new Error(`not a session id: ${id}`);
    const r = await exec("agy", ["conversations", "clean", "--yes", id], { timeout: 30000 });
    if (r.code !== 0) throw new Error(firstLine(r.stderr || r.stdout) || "agy did not delete it");
    return;
  }
  if (kind === "codex") {
    const [r] = await codexAsk([{ method: "thread/delete", params: { threadId: id } }]);
    if (!r) throw new Error("Codex did not delete it");
    return;
  }
  if (!/^[0-9a-f-]{8,}$/i.test(id)) throw new Error(`not a session id: ${id}`);
  const dir = await claudeDir(folder);
  await removeFile(`${dir}/${id}.jsonl`);
  if (await listDir(`${dir}/${id}`).catch(() => null)) await removeFile(`${dir}/${id}`, { folder: true });
}

// HERDR 한국어 판: Codex 스레드를 보관하거나(on) 보관을 풉니다. app-server 의 thread/archive · thread/unarchive 라 Codex 앱과 같이 바뀝니다.
export async function archiveCodex(id, on) {
  const [r] = await codexAsk([{ method: on ? "thread/archive" : "thread/unarchive", params: { threadId: id } }]);
  if (!r) throw new Error(on ? "Codex did not archive it" : "Codex did not unarchive it");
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
  const proc = splitEnv(withAccount("claude", ["claude", "auth", "login"], id));
  const pid = startProcess(proc.command, proc.args, { cwd: home(), env: proc.env });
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

// agy login 이 실패하며 낸 글에서 보일 글과 확인 주소를 뽑습니다: { error, link }.
// Google 이 새 계정에 계정 확인(Account verification)을 요구하면, 브라우저 로그인은 끝나도 agy 가 거절하고 확인할 주소를 글에 같이 적습니다.
// 주소는 글자 색 · 링크 제어 글자 안에도 있어 지우기 전에 찾고, 구글의 https 주소만 씁니다. 로그인을 시작한 주소(oauth2)는 뺍니다.
export function loginFailure(text) {
  const raw = String(text ?? "");
  const link = (raw.match(/https:\/\/[^\s\u0007\u001b"'<>]+/g) ?? []).map(u => u.replace(/[).,]+$/, ""))
    .find(u => /^https:\/\/([a-z0-9-]+\.)*(google\.com|antigravity\.google)([/?#]|$)/i.test(u) && !/\/oauth2\//.test(u)) ?? null;
  const plain = raw.replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, "").replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "");
  const lines = plain.split("\n").map(l => l.replace(/https:\/\/\S+/g, "").trim()).filter(Boolean);
  const error = lines.join(" ").replace(/^error:\s*/i, "");
  return { error: error.length > 400 ? `${error.slice(0, 400)}…` : error, link };
}

// Antigravity 계정 바꾸기입니다. agy 의 공식 로그인 명령(agy login)이 브라우저를 열고, 마치면 끝납니다. 돌려주는 것은 claudeLogin 과 같습니다.
// 새 로그인이 그 계정 칸의 앞 로그인을 대신합니다. 기본 계정의 로그인은 Antigravity 앱과 같이 쓰고(맥은 키체인), 추가한 계정은 그 계정 폴더에만 둡니다(accounts.js).
// Herdr 는 로그인 정보를 읽거나 저장하지 않습니다.
// 이미 로그인했어도 새 로그인을 시작하고, 그만두면 지금 계정이 남습니다(agy 1.6.1 에서 확인).
export function antigravityLogin(id = activeAccount("antigravity")) {
  const before = antigravityAccount(id).catch(() => null);
  let pid = null, canceled = false;
  const done = (async () => {
    const old = await before;
    if (canceled) return { ok: false, error: null };
    const proc = await agy(["login"], id);
    if (canceled) return { ok: false, error: null };
    pid = startProcess(proc.command, proc.args, { cwd: home(), env: proc.env });
    let said = "";
    try {
      for (let line; (line = await readProcess(pid)) !== null;) said += `${line}\n`;
      if (canceled) return { ok: false, error: null };
      // 오류 글이 비어 있으면 출력의 마지막 줄을 씁니다(앞줄은 브라우저를 여는 안내).
      const failed = loginFailure(processErrors(pid).trim() || (said.trim().split("\n").pop() ?? ""));
      const now = await antigravityAccount(id).catch(() => null);
      if (!now?.email || (now.email === old?.email && !/signed in as/i.test(said))) return { ok: false, error: failed.error || "agy login failed", link: failed.link ?? loginFailure(said).link };
      // 요금제는 앞 계정의 값이라 지웁니다. 새 계정으로 대화 탭을 열면 다시 채워집니다.
      if (agyFacts(id)?.plan) setAgyFacts(id, { plan: null });
      return { ok: true, error: null };
    } finally {
      stopProcess(pid);
    }
  })();
  return { done, cancel: () => { canceled = true; if (pid !== null) stopProcess(pid); } };
}

// Codex 계정 바꾸기입니다. 앱 서버에 account/login/start 를 보내 받은 주소를 open(url) 으로 브라우저에 열고,
// account/login/completed 를 기다립니다. 돌려주는 것은 claudeLogin 과 같습니다.
export function codexLogin(open, id) {
  const proc = splitEnv(withAccount("codex", ["codex", "app-server"], id));
  const pid = startProcess(proc.command, proc.args, { cwd: home(), env: proc.env });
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
export function codexLimits(rl) {
  return [rl?.primary, rl?.secondary].filter(w => w && typeof w.usedPercent === "number").map(w => ({
    label: w.windowDurationMins === 10080 ? "Weekly" : w.windowDurationMins ? `${Math.round(w.windowDurationMins / 60)}-hour` : "Limit",
    percent: w.usedPercent,
    resets: w.resetsAt ? w.resetsAt * 1000 : null,
  }));
}

// HERDR 한국어 판: 대화를 터미널에서 이어 갑니다. 같은 기록의 사본을 대화형 CLI 로 새 터미널 탭에 엽니다(원래 대화는 그대로).
// Claude 는 claude --resume <id> --fork-session, Codex 는 codex fork <id> 입니다. Antigravity 는 사본을 여는 명령이 없어 null 입니다.
// title(대화 이름)을 주면 Claude 사본의 이름을 "<이름> (터미널)" 로 정합니다. 사본은 원래 이름을 물려받아, 목록에 같은 이름이 둘 생기기 때문입니다.
export function terminalArgv(kind, id, title = null) {
  if (!id) return null;
  // 이름은 질문 글일 수도 있어, 명령 줄에서 뜻이 있는 글자(윈도우 claude.cmd 의 & · % 등)와 맨 앞의 - 를 뺍니다.
  const name = String(title ?? "").replace(/[\x00-\x1f"'`%&|<>^!$\\]/g, " ").replace(/\s+/g, " ").replace(/^[\s-]+/, "").trim();
  if (kind === "claude") return ["claude", "--resume", id, "--fork-session", ...(name ? ["--name", L("{} (terminal)", name)] : [])];
  if (kind === "codex") return ["codex", "fork", id];
  return null;
}
