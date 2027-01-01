// HERDR 한국어 판: 대화 탭의 에이전트를 코어 터미널에서 중계 프로그램(src/chat_host.rs, herdr-app chat-host)으로 돌립니다.
// 대화마다 터미널 이름 · 주소(claude-1a2b3c · t7)가 생겨 다른 에이전트가 hc send · hc read · hc wait 로 주고받습니다.
// 대화 탭은 중계의 유닉스 소켓에 붙습니다. 앱을 꺼도 중계는 남고, 다시 켜면 같은 창(paneId)이 다시 붙습니다.
import { hc, home, appHome, appExecutable, programPath, connectProcess, writeProcess, readProcess, stopProcess, shared, setShared, window, settings } from "herdr";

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
// Herdr 로 연 적이 있는 대화인지도 이것으로 봅니다(openedChats).
const PREFS = "chat.session-prefs";
const PREFS_KEEP = 500;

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
  return info ? { model: info.model ?? null, mode: info.mode ?? null, effort: info.effort ?? null, ...(info.finish !== undefined ? { finish: info.finish } : {}) } : null;
}

// HERDR 한국어 판: Herdr 대화 탭으로 연 적이 있는 대화들입니다("종류:세션 id"). 목록이 한 번 맡긴 일과 나눌 때 봅니다(panel.js 의 chatsOf).
export function openedChats() {
  const tabs = [...Object.values(shared(SAVED) ?? {}), ...Object.values(shared(CLOSED) ?? {})];
  return new Set([...Object.keys(shared(PREFS) ?? {}), ...tabs.filter(x => x?.session).map(x => `${x.kind}:${x.session}`)]);
}

// HERDR 한국어 판: 대화 목록에서 바꾼 이름입니다: "종류:세션 id" → { title, at }(최근 RENAMED_KEEP 개). 열린 대화 탭이 보고 제목을 바꿉니다(main.js 의 followRename).
// 0.1.41 까지는 마지막 하나만 { key, title, at } 로 두어, 잇달아 바꾸면 앞의 것을 잃었습니다. 그 모양도 읽습니다.
const RENAMED = "chat.renamed";
const RENAMED_KEEP = 100;

function renames() {
  const all = shared(RENAMED) ?? {};
  return typeof all.key === "string" ? { [all.key]: { title: all.title, at: all.at } } : all;
}

export function rememberRename(key, title) {
  const rest = Object.entries(renames()).filter(([k]) => k !== key);
  setShared(RENAMED, Object.fromEntries([...rest, [key, { title, at: Date.now() }]].slice(-RENAMED_KEEP)));
}

export function renameOf(kind, session) {
  return session ? renames()[`${kind}:${session}`] ?? null : null;
}

// HERDR 한국어 판: 첫 질문(props.task)을 보낸 창들입니다(최근 FIRST_KEEP 개). 첫 질문은 창 정보에 계속 남아 있어, 되살아난 창이 또 보내지 않게 적어 둡니다.
// 창 id 로 적습니다. 탭 id 는 닫은 탭을 다시 열거나 창을 다른 탭으로 옮기면 바뀌고, 한 탭에 같은 글로 여는 다른 대화(자동화 다시 실행)와도 겹칩니다.
const FIRST = "chat.sent-tasks";
const FIRST_KEEP = 500;

// 이 창에서 이미 대화를 했는지입니다(열린 · 닫은 대화의 기록). 대화 탭이 중계를 띄우기 전에 봐야, 새로 띄운 것과 섞이지 않습니다.
export function hadChat(pane) {
  return Boolean(pane && (saved(pane) || (shared(CLOSED) ?? {})[pane]));
}

// 첫 질문을 보내도 되는지입니다. 한 창에서 한 번만 true 이고, 이미 대화를 한 창(had)이면 보내지 않습니다.
export function claimFirst(pane, tab, task, had = false) {
  const key = pane ?? (tab ? `${tab}:${task}` : null);
  const sent = shared(FIRST) ?? [];
  if (!key || sent.includes(key)) return false;
  setShared(FIRST, [...sent, key].slice(-FIRST_KEEP));
  return !had;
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

// HERDR 한국어 판: 대화 탭의 쓰던 글 · 붙인 것 · 대기열입니다: 창 id → { text, images, files, queue: [{ text, images, files }], at }(최근 DRAFTS_KEEP 개).
// 앱을 다시 켜거나 닫은 탭을 다시 열면(같은 창 id) 되살립니다. 그림은 크기가 커서 경로만 두고 되살릴 때 다시 읽습니다.
const DRAFTS = "chat.drafts";
const DRAFTS_KEEP = 50;

export function loadDraft(pane) {
  return pane ? (shared(DRAFTS) ?? {})[pane] ?? null : null;
}

// 비었으면 지웁니다. 같은 내용이면 쓰지 않도록 부르는 쪽이 비교합니다.
export function saveDraft(pane, draft) {
  if (!pane) return;
  const all = Object.entries(shared(DRAFTS) ?? {}).filter(([key]) => key !== pane);
  const empty = !draft || (!draft.text && !(draft.queue ?? []).length && !(draft.images ?? []).length && !(draft.files ?? []).length);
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

// HERDR 한국어 판: 중계를 쓸 수 없다는 오류입니다(소켓을 못 엶 · 인사가 없음 · 소켓 경로가 너무 김).
// 새로 띄울 때 이 오류면 부르는 쪽(claude.js · codex.js · antigravity.js)이 중계를 끝내고 에이전트를 바로 띄웁니다.
export function relayError(message) {
  return Object.assign(new Error(message), { relay: true });
}

// UTF-8 바이트 수입니다. 유닉스 소켓 경로의 한도는 글자 수가 아니라 바이트로 잽니다(한글은 글자마다 3바이트).
export function utf8Bytes(text) {
  let n = 0;
  for (const c of text) {
    const p = c.codePointAt(0);
    n += p < 0x80 ? 1 : p < 0x800 ? 2 : p < 0x10000 ? 3 : 4;
  }
  return n;
}

// 중계 소켓 경로입니다. 유닉스 소켓 경로는 끝의 0 을 빼고 macOS 103바이트, 윈도우 107바이트까지라 100바이트를 넘으면 짧은 곳으로 옮깁니다.
// macOS 는 /tmp, 윈도우는 사용자 폴더 아래(나만 열 수 있는 곳)입니다. 그래도 길면 중계 없이 띄웁니다.
export function socketPath(name, windows, appDir = appHome(), homeDir = home()) {
  const sock = `${appDir}/data/chat/${name}.sock`;
  if (utf8Bytes(sock) <= 100) return sock;
  const short = windows ? `${homeDir}/.herdr-chat/${name}.sock` : `/tmp/herdr-chat-${name}.sock`;
  if (utf8Bytes(short) <= 100) return short;
  throw relayError(`the chat socket path is too long (${utf8Bytes(short)} bytes): ${short}`);
}

// hc run --bg 로 중계를 띄우고 { name, sock, kind, token } 을 돌려줍니다. argv 는 에이전트 명령입니다(["claude", "-p", …]).
// 윈도우도 같습니다(중계가 윈도우의 유닉스 소켓을 씀). 소켓 폴더는 중계가 만들고 나만 열 수 있게 둡니다(src/chat_host.rs).
// token 은 대화 탭이 소켓에 붙을 때 첫 줄로 보내는 값입니다. 중계는 이 값이 맞는 연결만 탭으로 받습니다.
export async function launch(kind, argv, folder) {
  const windows = window()?.platform === "windows";
  const name = `${kind}-${Math.random().toString(16).slice(2, 8).padEnd(6, "0")}`;
  const sock = socketPath(name, windows);
  // HERDR 한국어 판: 접속 확인 값이라 예측할 수 있는 Math.random 대신 암호용 난수(crypto.getRandomValues, 16바이트)로 만듭니다.
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const token = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  // 코어가 띄우는 프로그램은 코어의 PATH 를 받으므로, 앱이 쓰는 PATH(programPath)를 넘겨 claude · codex 를 같은 곳에서 찾게 합니다.
  // 윈도우는 넘기지 않고, 중계가 레지스트리의 사용자 · 시스템 PATH 를 더해 찾습니다(src/launch.rs).
  const path = windows ? "" : programPath();
  const env = path ? ["/usr/bin/env", `PATH=${path}`] : [];
  const host = hostArgv(windows);
  const r = await hc(["run", "--bg", "--json", "--rm", "--no-parent", "--name", name, "--cwd", folder,
    "--label", `herdr.chat=${kind}`, "--",
    ...env, ...host, "--kind", kind, "--sock", sock, "--token", token, "--lang", settings()?.language ?? "en", "--", ...argv]);
  if (r.code !== 0) throw new Error(`hc run: ${(r.stderr || r.stdout).trim()}`);
  return { name, sock, kind, token };
}

// 중계 프로그램을 띄우는 명령 앞부분입니다. macOS 는 앱의 chat-host, 윈도우는 앱 옆의 콘솔 프로그램 herdr-chat-host.exe 입니다
// (창 프로그램인 앱은 터미널에 붙지 못함, src/bin/herdr-chat-host.rs).
export function hostArgv(windows = window()?.platform === "windows") {
  return windows ? [`${appExecutable().replace(/[\\/][^\\/]*$/, "")}\\herdr-chat-host.exe`] : [appExecutable(), "chat-host"];
}

// HERDR 한국어 판: claude 의 --settings 로 넘기는 훅입니다. 둘 다 중계 프로그램이 맡습니다(src/chat_host.rs, 권한 모드와 상관없이 걸림).
// - PreToolUse(Agent): `hook agent-model` 이 model 을 비운 호출과, 탐색 중인 등급에서 다른 회사가 다음인 호출을 되돌립니다(model-next.json).
// - Stop: `hook delegations <since>` 가 since(이 claude 를 띄운 시각) 뒤에 결과를 받은 맡김보다 delegations.log 에 적은 줄이 적으면 한 번 되돌립니다.
export function chatHooks(since, windows = window()?.platform === "windows") {
  const run = (...args) => [...hostArgv(windows), "hook", ...args].map((a, i) => (i === 0 ? `"${a}"` : a)).join(" ");
  return JSON.stringify({ hooks: {
    PreToolUse: [{ matcher: "Agent|Task", hooks: [{ type: "command", command: run("agent-model") }] }],
    Stop: [{ hooks: [{ type: "command", command: run("delegations", since) }] }],
  } });
}

// 중계 소켓에 붙고, 확인 값(token)이 있으면 첫 줄로 보냅니다. 막 띄운 중계는 소켓을 열 때까지 5초까지 기다리고,
// 그 사이 중계 터미널이 끝났으면(에이전트를 못 띄움 등) 더 기다리지 않습니다. 못 붙으면 relayError 입니다.
export async function connect(relay, cx, wait = 5000) {
  for (let waited = 0; ; waited += 100) {
    try {
      const pid = connectProcess(relay.sock);
      if (relay.token) writeProcess(pid, JSON.stringify({ herdr: "auth", token: relay.token }));
      return pid;
    } catch (e) {
      if (waited >= wait) throw relayError(`the chat relay did not open its socket: ${e?.message ?? e}`);
      if (waited % 1000 === 900 && relay.name && !(await alive(relay.name))) throw relayError("the chat relay ended before it opened its socket");
      await cx.sleep(100);
    }
  }
}

// 중계의 첫 줄(hello)을 읽습니다. 붙은 뒤 ms 안에 오지 않으면 그 연결을 닫아 null 이 됩니다(부르는 쪽이 relayError 로 다룸).
export async function helloLine(pid, cx, ms = 10000) {
  let done = false;
  cx.sleep(ms).then(() => { if (!done) stopProcess(pid); }, () => {});
  try {
    return await readProcess(pid);
  } finally {
    done = true;
  }
}

// 중계를 끝냅니다(에이전트도 같이 끝납니다). --rm 으로 띄웠으므로 터미널도 사라집니다.
export function end(name) {
  if (name) hc(["kill", name]).catch(() => {});
}

// HERDR 한국어 판: 끝낸 중계가 사라질 때까지 기다립니다(길어도 wait ms). 에이전트가 끝나며 대화 기록에 쓰는 줄까지 이어 열 때 읽게 합니다.
export async function gone(name, cx, wait = 5000) {
  for (const until = Date.now() + wait; name && Date.now() < until && await alive(name);) await cx.sleep(200);
}
