// HERDR 한국어 판: 대화 탭의 에이전트를 코어 터미널에서 중계 프로그램(src/chat_host.rs, herdr-app chat-host)으로 돌립니다.
// 대화마다 터미널 이름 · 주소(claude-1a2b3c · t7)가 생겨 다른 에이전트가 hc send · hc read · hc wait 로 주고받습니다.
// 대화 탭은 중계의 유닉스 소켓에 붙습니다. 앱을 꺼도 중계는 남고, 다시 켜면 같은 창(paneId)이 다시 붙습니다.
import { hc, exec, appHome, appExecutable, connectProcess, shared, setShared, window } from "herdr";

// 창 id → { name, sock, kind } 입니다. 앱을 다시 켤 때 다시 붙을 중계를 찾습니다.
const SAVED = "chat.relays";

export function saved(pane) {
  return pane ? (shared(SAVED) ?? {})[pane] ?? null : null;
}

export function remember(pane, info) {
  if (!pane) return;
  const all = { ...(shared(SAVED) ?? {}) };
  if (info) all[pane] = info;
  else delete all[pane];
  setShared(SAVED, all);
}

// HERDR 한국어 판: 닫은 대화 탭의 마지막 정보입니다: 창 id → info(최근 CLOSED_KEEP 개).
// 닫은 탭 다시 열기(tab.reopen, ⌘⇧T)는 같은 창 id 로 열어, begin() 이 이 정보로 그 대화를 이어 엽니다.
const CLOSED = "chat.closed";
const CLOSED_KEEP = 20;

export function rememberClosed(pane, info) {
  if (!pane || !info) return;
  const all = Object.entries(shared(CLOSED) ?? {}).filter(([key]) => key !== pane);
  setShared(CLOSED, Object.fromEntries([...all, [pane, info]].slice(-CLOSED_KEEP)));
}

// HERDR 한국어 판: 대화(세션)마다 마지막으로 고른 모델 · 권한 모드 · 추론 수준입니다: "종류:세션 id" → { model, mode, effort }(최근 PREFS_KEEP 개).
// 대화 목록에서 연 탭은 새 창이라 창 id 로 저장한 값(chat.relays)이 없어, 이것으로 그 대화의 설정을 되살립니다.
const PREFS = "chat.session-prefs";
const PREFS_KEEP = 200;

export function rememberPrefs(kind, session, prefs) {
  if (!kind || !session) return;
  const key = `${kind}:${session}`;
  const all = shared(PREFS) ?? {};
  if (JSON.stringify(all[key] ?? null) === JSON.stringify(prefs)) return;
  const rest = Object.entries(all).filter(([k]) => k !== key);
  setShared(PREFS, Object.fromEntries([...rest, [key, prefs]].slice(-PREFS_KEEP)));
}

// 없으면 열린 탭(chat.relays) · 닫은 탭(chat.closed)에 남은 그 대화의 값을 씁니다.
export function sessionPrefs(kind, session) {
  if (!kind || !session) return null;
  const kept = (shared(PREFS) ?? {})[`${kind}:${session}`];
  if (kept) return kept;
  const info = [...Object.values(shared(SAVED) ?? {}), ...Object.values(shared(CLOSED) ?? {}).reverse()]
    .find(x => x?.kind === kind && x?.session === session);
  return info ? { model: info.model ?? null, mode: info.mode ?? null, effort: info.effort ?? null } : null;
}

// 닫은 대화 정보를 꺼내고 지웁니다(한 번만 씀).
export function takeClosed(pane) {
  const all = { ...(shared(CLOSED) ?? {}) };
  const info = pane ? all[pane] ?? null : null;
  if (info) {
    delete all[pane];
    setShared(CLOSED, all);
  }
  return info;
}

// HERDR 한국어 판: 대화 탭의 쓰던 글과 대기열입니다: 창 id → { text, queue: [{ text, files }], at }(최근 DRAFTS_KEEP 개).
// 앱을 다시 켜거나 닫은 탭을 다시 열면(같은 창 id) 되살립니다. 붙여 넣은 그림은 크기가 커서 저장하지 않습니다.
const DRAFTS = "chat.drafts";
const DRAFTS_KEEP = 50;

export function loadDraft(pane) {
  return pane ? (shared(DRAFTS) ?? {})[pane] ?? null : null;
}

// 비었으면 지웁니다. 같은 내용이면 쓰지 않도록 부르는 쪽이 비교합니다.
export function saveDraft(pane, draft) {
  if (!pane) return;
  const all = Object.entries(shared(DRAFTS) ?? {}).filter(([key]) => key !== pane);
  const empty = !draft || (!draft.text && !(draft.queue ?? []).length);
  if (!empty) all.push([pane, { ...draft, at: Date.now() }]);
  all.sort((a, b) => (a[1]?.at ?? 0) - (b[1]?.at ?? 0));
  setShared(DRAFTS, Object.fromEntries(all.slice(-DRAFTS_KEEP)));
}

// 다른 창 옆으로 옮기는 중인 창입니다: 창 id → 표시한 시각(ms). 옮기는 창은 닫혀도 중계를 끝내지 않습니다.
const MOVING = "chat.moving";
// 표시가 남아 있어도 이만큼 지나면 보지 않습니다(창 닫기가 실패한 경우).
const MOVING_MS = 10000;

export function markMoving(pane) {
  setShared(MOVING, { ...(shared(MOVING) ?? {}), [pane]: Date.now() });
}

export function moving(pane) {
  const at = pane ? (shared(MOVING) ?? {})[pane] : undefined;
  return typeof at === "number" && Date.now() - at < MOVING_MS;
}

export function moved(pane) {
  const all = { ...(shared(MOVING) ?? {}) };
  delete all[pane];
  setShared(MOVING, all);
}

// 대화 탭의 에이전트에게 붙이는 hc 안내는 roster.js 의 hcGuide 가 띄울 때마다 만듭니다(설치 · 로그인된 에이전트, 모델 목록, 남은 사용량).

// 중계 터미널이 아직 돌고 있는지 봅니다(hc get <이름>).
export async function alive(name) {
  if (!name) return false;
  const r = await hc(["get", name, "--json"]).catch(() => null);
  if (!r || r.code !== 0) return false;
  try {
    return JSON.parse(r.stdout).state === "live";
  } catch {
    return false;
  }
}

// hc run --bg 로 중계를 띄우고 { name, sock, kind } 를 돌려줍니다. argv 는 에이전트 명령입니다(["claude", "-p", …]).
// 윈도우도 같습니다(중계가 윈도우의 유닉스 소켓을 씀). 소켓 폴더는 중계가 만듭니다(윈도우에는 mkdir 프로그램이 없음).
export async function launch(kind, argv, folder) {
  const windows = window()?.platform === "windows";
  const name = `${kind}-${Math.random().toString(16).slice(2, 8).padEnd(6, "0")}`;
  const dir = `${appHome()}/data/chat`;
  // 유닉스 소켓 경로는 macOS 에서 104바이트, 윈도우에서 108바이트까지입니다.
  let sock = `${dir}/${name}.sock`;
  if (sock.length > 100 && !windows) sock = `/tmp/herdr-chat-${name}.sock`;
  else if (!windows) await exec("mkdir", ["-p", dir]);
  // 코어가 띄우는 프로그램은 코어의 PATH 를 받으므로, 앱이 쓰는 PATH 를 넘겨 claude · codex 를 같은 곳에서 찾게 합니다.
  // 윈도우는 셸이 없어 넘기지 않습니다(코어의 PATH 를 그대로 씀).
  const path = windows ? "" : await exec("sh", ["-c", 'printf %s "$PATH"']).then(r => r.stdout, () => "");
  const env = path ? ["/usr/bin/env", `PATH=${path}`] : [];
  // 윈도우는 앱 옆의 콘솔 프로그램 herdr-chat-host.exe 로 띄웁니다(창 프로그램인 앱은 터미널에 붙지 못함, src/bin/herdr-chat-host.rs).
  const host = windows ? [`${appExecutable().replace(/[\\/][^\\/]*$/, "")}\\herdr-chat-host.exe`] : [appExecutable(), "chat-host"];
  const r = await hc(["run", "--bg", "--json", "--rm", "--no-parent", "--name", name, "--cwd", folder,
    "--label", `herdr.chat=${kind}`, "--",
    ...env, ...host, "--kind", kind, "--sock", sock, "--", ...argv]);
  if (r.code !== 0) throw new Error(`hc run: ${(r.stderr || r.stdout).trim()}`);
  return { name, sock, kind };
}

// 중계 소켓에 붙습니다. 막 띄운 중계는 소켓을 열 때까지 잠깐 기다립니다.
export async function connect(sock, cx, wait = 5000) {
  for (let waited = 0; ; waited += 100) {
    try {
      return connectProcess(sock);
    } catch (e) {
      if (waited >= wait) throw e;
      await cx.sleep(100);
    }
  }
}

// 중계를 끝냅니다(에이전트도 같이 끝납니다). --rm 으로 띄웠으므로 터미널도 사라집니다.
export function end(name) {
  if (name) hc(["kill", name]).catch(() => {});
}
