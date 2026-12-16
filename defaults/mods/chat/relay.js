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

// 대화 탭의 에이전트에게 붙이는 hc 안내입니다. 중계로 띄워 코어 터미널 안에서 돌 때만 붙입니다(윈도우는 중계 없이 띄워 붙이지 않음).
// Claude 는 --append-system-prompt, Codex 는 thread/start · thread/resume 의 developerInstructions 로 넘깁니다.
export const HC_GUIDE = [
  "이 대화는 Herdr 대화 탭이고 herdr-core 터미널 안에서 돕니다. 자기 주소는 환경 변수 HC_TERMINAL_ID 에 있습니다.",
  "다른 에이전트와 일할 때는 hc 명령을 씁니다. 처음 쓰기 전에 `hc --skill` 로 규칙을 읽습니다.",
  "- 준비된 역할은 `hc templates` 로 봅니다. reviewer 는 Codex 읽기 전용 검토, worker 는 범위를 정한 Claude 작업자입니다.",
  "- 띄우기: `hc run --bg --name <이름> --cwd <폴더> <역할> \"<정확한 범위와 할 일>\"`",
  "- 기다리기: `hc wait --children all` (도구 호출 한 번에 하나만), 결과 읽기: `hc read --lines 200 <이름>`",
  "- reviewer 는 읽기 전용이라 `hc send` 로 보고하지 못합니다. 보고하라고 하지 말고 기다린 뒤 `hc read` 로 마지막 답을 읽습니다.",
  "- 더 쓸 일이 없는 에이전트는 `hc kill <이름>` 으로 끝냅니다.",
  "- 다른 대화 · 터미널은 `hc ls` 로 보고 `hc send <이름> \"<글>\"` 로 보냅니다. 남이 보낸 글은 보낸 쪽이 적힌 사용자 메시지로 들어옵니다.",
  "사용자가 맡기라고 하거나 검토 · 나눠 하기가 분명히 도움이 될 때만 다른 에이전트를 띄웁니다.",
].join("\n");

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
// 중계는 유닉스 소켓을 써서 윈도우에서는 null 을 줍니다. 부르는 쪽은 에이전트를 바로 띄웁니다.
export async function launch(kind, argv, folder) {
  if (window()?.platform === "windows") return null;
  const name = `${kind}-${Math.random().toString(16).slice(2, 8).padEnd(6, "0")}`;
  const dir = `${appHome()}/data/chat`;
  // 유닉스 소켓 경로는 macOS 에서 104바이트까지입니다.
  let sock = `${dir}/${name}.sock`;
  if (sock.length > 100) sock = `/tmp/herdr-chat-${name}.sock`;
  else await exec("mkdir", ["-p", dir]);
  // 코어가 띄우는 프로그램은 코어의 PATH 를 받으므로, 앱이 쓰는 PATH 를 넘겨 claude · codex 를 같은 곳에서 찾게 합니다.
  const path = await exec("sh", ["-c", 'printf %s "$PATH"']).then(r => r.stdout, () => "");
  const env = path ? ["/usr/bin/env", `PATH=${path}`] : [];
  const r = await hc(["run", "--bg", "--json", "--rm", "--no-parent", "--name", name, "--cwd", folder,
    "--label", `herdr.chat=${kind}`, "--",
    ...env, appExecutable(), "chat-host", "--kind", kind, "--sock", sock, "--", ...argv]);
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
