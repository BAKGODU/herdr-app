// HERDR 한국어 판: 맡겨서 돈 일을 에이전트가 남긴 세션 기록에서 재어, 모델별 걸린 시간 · 환산 금액을 순위에 넘깁니다(turnlog.js 의 summarize).
// 맡긴 결과 줄(delegations.log)은 에이전트가 손으로 적어 시간 · 금액이 없으므로, 앱이 세션 기록을 직접 읽습니다.
//
// 읽는 곳(모두 이 컴퓨터의 파일, 앱의 listDir · readLines 로 읽어 sh 없이 macOS · 윈도우에서 같음):
// - Claude 하위 에이전트(Agent 도구): <설정 폴더>/projects/<폴더>/<세션>/subagents/agent-*.jsonl. 메시지마다 모델 · 토큰이 있습니다.
// - Codex 하위 에이전트(대화 탭의 spawn_agent): ~/.codex/sessions/<연>/<월>/<일>/rollout-*.jsonl 가운데 originator 가 herdr 이고 thread_source 가 subagent 인 것.
// - hc run 으로 띄운 Codex · Claude, codex exec: 같은 세션 기록 가운데 대화 탭 턴 기록의 launches(그 턴에 띄운 것)와 시각 · 폴더가 맞는 것.
//   Codex 는 originator codex-tui(hc run) · codex_exec(codex exec), Claude 는 entrypoint 가 cli 인 세션입니다(대화 탭은 sdk-cli).
//
// 파일마다 크기로 읽은 값을 앱 폴더의 data/chat/measured.json 에 두고, 크기가 바뀐 파일만 다시 읽습니다. 읽기는 SCAN_EVERY 에 한 번입니다.
import { appHome, home, listDir, readLines, readTextFile, writeTextFile } from "herdr";
import { PRICES } from "./strengths.js";
import { WINDOW_DAYS, cleanModel, costOf } from "./turnlog.js";

const MDAY = 86400000;
// 세션 기록을 다시 훑는 간격입니다. 턴마다 순위를 다시 매겨도 파일은 이 간격으로만 훑습니다.
const SCAN_EVERY = 10 * 60000;
// 턴 기록의 띄우기와 세션 시작을 잇는 여유입니다(턴이 끝난 뒤 늦게 뜬 세션).
const LATE = 2 * 60000;

const cacheFile = () => `${appHome()}/data/chat/measured.json`;
let last = null;

const dayParts = ms => { const d = new Date(ms); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")]; };
const firstMatch = (text, re) => String(text ?? "").match(re)?.[1] ?? null;
const unescape = s => { try { return JSON.parse(`"${s}"`); } catch { return s; } };
// 폴더 경로를 견줄 수 있게 맞춥니다(~ 를 홈으로, \ 를 / 로, 끝 / 를 뗌). 상대 경로는 모르는 것으로 봅니다.
export function samePath(p) {
  if (!p) return null;
  let s = String(p).replace(/\\/g, "/");
  if (s.startsWith("~")) s = `${home().replace(/\\/g, "/")}${s.slice(1)}`;
  if (!/^(?:\/|[A-Za-z]:\/)/.test(s)) return null;
  return s.replace(/\/+$/, "").toLowerCase();
}

// Codex 세션 기록 하나를 읽습니다: { start, end, originator, source, cwd, model, effort, tokens }. 못 읽으면 null.
export async function readCodexRollout(path) {
  const head = (await readLines(path, { count: 1, cut: 4000 }).catch(() => null))?.[0];
  if (!head) return null;
  const ctx = (await readLines(path, { contains: ['"turn_context"'], count: 1, cut: 4000 }).catch(() => null))?.[0] ?? "";
  const tail = (await readLines(path, { from: "end", count: 1, cut: 200 }).catch(() => null))?.[0] ?? "";
  const tokenLine = (await readLines(path, { from: "end", count: 1, contains: ['"token_count"'] }).catch(() => null))?.[0];
  let usage = null;
  try { usage = JSON.parse(tokenLine).payload?.info?.total_token_usage ?? null; } catch {}
  const cwd = firstMatch(head, /"cwd":"((?:[^"\\]|\\.)*)"/);
  return {
    start: firstMatch(head, /"timestamp":"([^"]+)"/),
    end: firstMatch(tail, /"timestamp":"([^"]+)"/),
    originator: firstMatch(head, /"originator":"([^"]*)"/),
    source: firstMatch(head, /"thread_source":"([^"]*)"/),
    cwd: cwd == null ? null : unescape(cwd),
    model: cleanModel(firstMatch(ctx, /"model":"([^"]+)"/)),
    effort: firstMatch(ctx, /"effort":"([^"]+)"/),
    // Codex 의 input_tokens 는 캐시 읽기를 포함합니다(턴 기록과 같은 셈).
    tokens: usage && typeof usage.output_tokens === "number" ? {
      input: usage.input_tokens ?? 0, cacheRead: usage.cached_input_tokens ?? 0, cacheWrite: usage.cache_write_input_tokens ?? 0, output: usage.output_tokens,
    } : null,
  };
}

// Claude 세션 기록(하위 에이전트 기록 포함) 하나를 읽습니다. 메시지 id 마다 한 번만 토큰을 더합니다(한 메시지가 여러 줄로 나뉨).
export async function readClaudeSession(path) {
  const head = (await readLines(path, { count: 1, cut: 4000 }).catch(() => null))?.[0];
  if (!head) return null;
  const lines = (await readLines(path, { contains: ['"usage"'] }).catch(() => null)) ?? [];
  const seen = new Map();
  let end = null, model = null;
  for (const l of lines) {
    let x;
    try { x = JSON.parse(l); } catch { continue; }
    const m = x?.message;
    if (x?.type !== "assistant" || !m?.usage) continue;
    if (x.timestamp && (!end || x.timestamp > end)) end = x.timestamp;
    if (/^claude-/.test(m.model ?? "")) model = m.model;
    seen.set(m.id ?? `${seen.size}`, m.usage);
  }
  if (!seen.size) return null;
  const t = { uncached: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, output: 0 };
  for (const u of seen.values()) {
    const hour = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
    t.uncached += u.input_tokens ?? 0;
    t.cacheRead += u.cache_read_input_tokens ?? 0;
    t.cacheWrite += Math.max(0, (u.cache_creation_input_tokens ?? 0) - hour);
    t.cacheWrite1h += hour;
    t.output += u.output_tokens ?? 0;
  }
  return {
    start: firstMatch(head, /"timestamp":"([^"]+)"/), end,
    entrypoint: firstMatch(head, /"entrypoint":"([^"]*)"/), cwd: (c => (c == null ? null : unescape(c)))(firstMatch(head, /"cwd":"((?:[^"\\]|\\.)*)"/)),
    model: cleanModel(model), effort: null, tokens: t,
  };
}

// 읽은 세션 하나를 재어 둔 값으로 바꿉니다.
function measuredOf(s, kind, via, id) {
  const start = Date.parse(s?.start), end = Date.parse(s?.end);
  if (!s?.model || !Number.isFinite(start)) return null;
  const turn = { model: s.model, tokens: s.tokens };
  return { id, at: new Date(start).toISOString(), kind, via, model: s.model, effort: s.effort ?? null,
    ms: Number.isFinite(end) && end >= start ? end - start : null, cost: s.tokens ? costOf(turn, PRICES) : null };
}

// 폴더 안 항목을 읽습니다. 없으면 빈 목록입니다.
const entries = async dir => (await listDir(dir).catch(() => null)) ?? [];

// Claude 설정 폴더들(기본 ~/.claude 와 앱의 계정 폴더)의 projects 입니다. 계정 폴더가 기본 것을 링크해도 파일 이름으로 한 번만 셉니다.
async function claudeRoots() {
  const roots = [`${home()}/.claude/projects`];
  for (const a of await entries(`${appHome()}/accounts/claude`)) if (a.dir) roots.push(`${appHome()}/accounts/claude/${a.name}/projects`);
  return roots;
}
async function codexRoots() {
  const roots = [`${home()}/.codex/sessions`];
  for (const a of await entries(`${appHome()}/accounts/codex`)) if (a.dir) roots.push(`${appHome()}/accounts/codex/${a.name}/sessions`);
  return roots;
}

// 판정 창 안의 세션 기록 파일을 모읍니다: [{ path, name, size, kind, sub }]. sub 는 Claude 하위 에이전트 기록입니다.
async function sessionFiles(now) {
  const from = now - WINDOW_DAYS * MDAY, out = [], names = new Set();
  const add = (path, e, kind, sub) => {
    if (e.dir || e.modified < from || names.has(e.name)) return;
    names.add(e.name);
    out.push({ path, name: e.name, size: e.size, kind, sub });
  };
  for (const root of await claudeRoots()) {
    for (const p of await entries(root)) {
      if (!p.dir) continue;
      const folder = `${root}/${p.name}`;
      for (const e of await entries(folder)) {
        if (!e.dir && /\.jsonl$/.test(e.name)) add(`${folder}/${e.name}`, e, "claude", false);
        else if (e.dir && e.modified >= from) {
          for (const f of await entries(`${folder}/${e.name}/subagents`)) if (/^agent-.*\.jsonl$/.test(f.name)) add(`${folder}/${e.name}/subagents/${f.name}`, f, "claude", true);
        }
      }
    }
  }
  for (const root of await codexRoots()) {
    for (let t = now - WINDOW_DAYS * MDAY; t <= now + MDAY; t += MDAY) {
      const [y, m, d] = dayParts(t), dir = `${root}/${y}/${m}/${d}`;
      for (const e of await entries(dir)) if (/^rollout-.*\.jsonl$/.test(e.name)) add(`${dir}/${e.name}`, e, "codex", false);
    }
  }
  return out;
}

// 세션의 첫 줄만 읽어 맡김인지 가릴 값을 냅니다: { role, start, cwd }. 대화 탭 기록은 커서 통째로 읽지 않습니다.
// role: agent(하위 에이전트) · hc(hc run 으로 띄운 터미널 에이전트) · exec(한 번 돌고 끝나는 실행) · null(맡김이 아님).
// Claude 의 한 번 실행(claude -p)은 대화 탭과 같은 sdk-cli 라 exec 로 두고, 턴 기록의 띄우기와 이어진 것만 셉니다.
async function readHead(f) {
  const head = (await readLines(f.path, { count: 1, cut: 4000 }).catch(() => null))?.[0];
  if (!head) return null;
  const cwd = firstMatch(head, /"cwd":"((?:[^"\\]|\\.)*)"/);
  const base = { start: firstMatch(head, /"timestamp":"([^"]+)"/), cwd: cwd == null ? null : unescape(cwd) };
  if (f.kind === "codex") {
    const o = firstMatch(head, /"originator":"([^"]*)"/), src = firstMatch(head, /"thread_source":"([^"]*)"/);
    return { ...base, role: o === "herdr" && src === "subagent" ? "agent" : o === "codex_exec" ? "exec" : o === "codex-tui" ? "hc" : null };
  }
  const entry = firstMatch(head, /"entrypoint":"([^"]*)"/);
  return { ...base, role: f.sub ? "agent" : entry === "cli" ? "hc" : entry === "sdk-cli" ? "exec" : null };
}

// 턴 기록의 띄우기(launches)와 세션을 잇습니다. 띄운 턴의 시간 안에서 시작한, 같은 회사 · 같은 방식(hc · exec) · 같은 폴더(알면)의 세션을
// 이른 것부터 하나씩 짝짓습니다. 이은 세션만 맡김으로 셉니다(사용자가 따로 연 codex · claude 는 빠짐).
export function matchLaunches(records, sessions) {
  const slots = [];
  for (const r of records ?? []) {
    if (r?.event || !Array.isArray(r.launches) || !r.launches.length) continue;
    const end = Date.parse(r.at);
    if (!Number.isFinite(end)) continue;
    const start = end - (typeof r.ms === "number" ? r.ms : 30 * 60000) - 5000;
    for (const l of r.launches) slots.push({ ...l, from: start, to: end + LATE });
  }
  slots.sort((a, b) => a.from - b.from);
  const taken = new Set(), out = [];
  const pool = sessions.filter(s => s.role === "hc" || s.role === "exec").map(s => ({ ...s, t: Date.parse(s.start) })).filter(s => Number.isFinite(s.t)).sort((a, b) => a.t - b.t);
  for (const slot of slots) {
    const want = samePath(slot.cwd);
    const hit = pool.find(s => !taken.has(s.id) && s.role === slot.via && (!slot.kind || s.kind === slot.kind) && s.t >= slot.from && s.t <= slot.to
      && (!want || samePath(s.cwd) === want));
    if (hit) {
      taken.add(hit.id);
      out.push(hit);
    }
  }
  return out;
}

// 재어 둔 맡김 목록입니다: [{ id, at, kind, via, model, effort, ms, cost }]. SCAN_EVERY 안에 다시 부르면 지난 값을 돌려줍니다(force 면 다시 읽음).
// 파일마다 첫 줄(head)과, 맡김으로 쓰는 세션만 통째로 읽은 값(full)을 크기와 같이 둡니다. 크기가 바뀌면 다시 읽습니다.
export async function measureDelegations(records, { now = Date.now(), force = false } = {}) {
  if (!force && last && now - last.at < SCAN_EVERY) return last.list;
  // 앱의 writeTextFile 은 읽은 내용(prior)이 지금도 그대로일 때만 씁니다. 그래서 읽은 글을 두었다가 쓸 때 넘깁니다.
  let cache = {}, prior = null;
  try {
    prior = (await readTextFile(cacheFile())) ?? null;
    cache = JSON.parse(prior ?? "{}")?.files ?? {};
  } catch { cache = {}; }
  const files = await sessionFiles(now);
  const next = {}, sessions = [];
  for (const f of files) {
    const hit = cache[f.path]?.size === f.size ? cache[f.path] : null;
    const head = hit?.head !== undefined ? hit.head : await readHead(f).catch(() => null);
    next[f.path] = { size: f.size, head, full: hit?.full };
    if (head?.role) sessions.push({ ...head, kind: f.kind, id: f.path, sub: f.sub });
  }
  const full = async s => {
    const entry = next[s.id];
    if (entry.full === undefined) entry.full = (await (s.kind === "codex" ? readCodexRollout(s.id) : readClaudeSession(s.id)).catch(() => null)) ?? null;
    return entry.full ? { ...entry.full, cwd: s.cwd } : null;
  };
  const list = [];
  for (const s of sessions.filter(x => x.role === "agent")) list.push(measuredOf(await full(s), s.kind, "agent", s.id));
  for (const s of matchLaunches(records, sessions)) list.push(measuredOf(await full(s), s.kind, s.role, s.id));
  // 그사이 다른 창이 먼저 고쳐 써서 거부되면 이번 값은 버리고, 다음 훑기에 다시 씁니다.
  writeTextFile(cacheFile(), JSON.stringify({ v: 1, files: next }), prior).catch(() => {});
  last = { at: now, list: list.filter(Boolean) };
  return last.list;
}
