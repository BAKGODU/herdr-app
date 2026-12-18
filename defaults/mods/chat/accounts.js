// HERDR 한국어 판: 계정 여러 개입니다(Orca 의 계정 바꾸기와 같은 방식). 추가한 계정마다 <앱 폴더>/accounts/<에이전트>/<id> 폴더를 둡니다.
// Claude: 그 폴더를 CLAUDE_CONFIG_DIR 로 씁니다. 로그인은 폴더별 키체인 항목(Claude 2.1+)이라 서로 덮지 않고, 대화 기록 폴더들은 ~/.claude 의 것을 링크해 같이 씁니다.
// Codex: ~/.codex 하나를 그대로 쓰고 로그인 파일(auth.json)만 바꿔 끼웁니다. 상태 DB(SQLite)를 계정끼리 나누면 기록이 어긋나기 때문입니다.
//   로그인은 그 계정 폴더를 CODEX_HOME 으로 잠깐 써서 하고, 바꿀 때 지금 auth.json 을 지금 계정 쪽에 되돌려 둔 뒤 새 계정 것을 넣습니다.
// 기본 계정(null)은 원래 폴더 · 로그인 그대로입니다.
import { appHome, exec, home, shared, setShared, window } from "herdr";

// 추가한 계정: { claude: [{ id }], codex: [{ id }] }. 지금 계정: { claude: id | null, codex: id | null }.
const SAVED = "chat.accounts.saved";
const ACTIVE = "chat.accounts.active";
// 한도에 닿으면 다음 계정으로 자동으로 바꿀지입니다. 안 넣으면 켬.
const AUTO = "chat.accounts.auto";
const VAR = { claude: "CLAUDE_CONFIG_DIR", codex: "CODEX_HOME" };
const BASE = { claude: ".claude", codex: ".codex" };
// Claude 계정 폴더가 ~/.claude 에서 링크해 같이 쓰는 것입니다. 없는 것은 건너뜁니다. 실행 중 세션 목록(sessions)은 폴더마다 따로 둡니다.
const SHARE = {
  claude: ["projects", "session-env", "file-history", "shell-snapshots", "todos", "paste-cache", "tasks", "plans", "transcripts",
    "settings.json", "CLAUDE.md", "agents", "commands", "skills", "plugins"],
  codex: [],
};

export const savedAccounts = kind => (shared(SAVED) ?? {})[kind] ?? [];
export const activeAccount = kind => {
  const id = (shared(ACTIVE) ?? {})[kind] ?? null;
  return id && savedAccounts(kind).some(a => a.id === id) ? id : null;
};
export const accountDir = (kind, id) => `${appHome()}/accounts/${kind}/${id}`;

// 명령 앞에 계정 폴더 환경 변수를 붙입니다: ["claude", …] → ["env", "CLAUDE_CONFIG_DIR=…", "claude", …].
// 기본 계정이면 그대로입니다. Codex 는 지금 계정이면 그대로(~/.codex), 다른 계정을 읽을 때만(로그인 · 사용량) 그 폴더를 씁니다.
// id 를 안 주면(undefined) 지금 계정, null 이면 기본 계정입니다.
export function withAccount(kind, argv, id = activeAccount(kind)) {
  if (kind === "codex") {
    // 지금 계정의 로그인은 ~/.codex 에 있습니다. 다른 계정은 그 계정 폴더(기본 계정은 바꿔 끼울 때 맡겨 둔 default 폴더)를 읽습니다.
    if ((id ?? null) === (activeAccount("codex") ?? null)) return argv;
    return ["env", `CODEX_HOME=${appHome()}/accounts/codex/${id ?? "default"}`, ...argv];
  }
  return id ? ["env", `${VAR[kind]}=${accountDir(kind, id)}`, ...argv] : argv;
}

// 지금 계정을 바꿉니다. Codex 는 로그인 파일을 바꿔 끼웁니다(지금 것은 지금 계정 쪽에 되돌려 둠, 기본 계정은 accounts/codex/default).
export async function activate(kind, id) {
  if ((activeAccount(kind) ?? null) === (id ?? null)) return;
  if (kind === "codex") {
    const store = x => `${appHome()}/accounts/codex/${x ?? "default"}`;
    const script = [
      'set -e',
      'mkdir -p "$2"',
      '[ -f "$HOME/.codex/auth.json" ] && cp -p "$HOME/.codex/auth.json" "$2/auth.json"',
      '[ -f "$3/auth.json" ] || { echo "no login in $3" >&2; exit 2; }',
      'cp -p "$3/auth.json" "$HOME/.codex/auth.json.herdr-new" && mv -f "$HOME/.codex/auth.json.herdr-new" "$HOME/.codex/auth.json"',
    ].join("\n");
    const r = await exec("sh", ["-c", script, "sh", "", store(activeAccount("codex")), store(id)], { timeout: 20000 });
    if (r.code !== 0) throw new Error((r.stderr || "could not switch the Codex login").trim());
  }
  setShared(ACTIVE, { ...(shared(ACTIVE) ?? {}), [kind]: id });
}

export const autoSwitch = () => shared(AUTO) !== false;
export const setAutoSwitch = on => setShared(AUTO, Boolean(on));

// 계정 폴더를 만들고 기본 폴더의 기록 · 설정을 링크합니다. Claude 는 전역 설정 파일(.claude.json)을 복사해 둡니다(로그인하면 그 계정으로 바뀜).
export async function createAccount(kind) {
  // 윈도우의 Git sh 는 ln -s 가 링크 대신 복사를 해서, 기록 · 설정을 같이 쓸 수 없습니다.
  if (window()?.platform === "windows") throw new Error("Adding accounts is not supported on Windows yet");
  const id = `a${Date.now().toString(36)}`;
  const dir = accountDir(kind, id);
  const script = [
    'mkdir -p "$1" || exit 1',
    'for n in $3; do [ -e "$2/$n" ] && [ ! -e "$1/$n" ] && ln -s "$2/$n" "$1/$n"; done',
    '[ "$4" = claude ] && [ -f "$HOME/.claude.json" ] && [ ! -e "$1/.claude.json" ] && cp "$HOME/.claude.json" "$1/.claude.json"',
    "exit 0",
  ].join("\n");
  const r = await exec("sh", ["-c", script, "sh", dir, `${home()}/${BASE[kind]}`, SHARE[kind].join(" "), kind], { timeout: 20000 });
  if (r.code !== 0) throw new Error((r.stderr || "could not make the account folder").trim());
  return id;
}

export function rememberAccount(kind, id) {
  const all = { ...(shared(SAVED) ?? {}) };
  all[kind] = [...(all[kind] ?? []).filter(a => a.id !== id), { id }];
  setShared(SAVED, all);
}

// 추가한 계정을 지웁니다. 그 계정 폴더(로그인 정보 포함)도 지우고, 지금 계정이었으면 기본 계정으로 돌아갑니다.
// 링크한 기록 · 설정은 링크만 지워지고 기본 폴더의 원본은 그대로입니다.
export async function removeAccount(kind, id) {
  if (activeAccount(kind) === id) await activate(kind, null);
  const all = { ...(shared(SAVED) ?? {}) };
  all[kind] = (all[kind] ?? []).filter(a => a.id !== id);
  setShared(SAVED, all);
  const dir = accountDir(kind, id);
  if (dir.startsWith(`${appHome()}/accounts/`)) await exec("rm", ["-rf", "--", dir], { timeout: 20000 }).catch(() => {});
}

// 한도에 걸렸을 때 옮겨 갈 다음 계정입니다(기본 계정 → 추가한 순서로 돌아감). 다른 계정이 없으면 undefined 입니다.
export function nextAccount(kind, from) {
  const order = [null, ...savedAccounts(kind).map(a => a.id)];
  if (order.length < 2) return undefined;
  const at = order.indexOf(from ?? null);
  return order[(at + 1) % order.length];
}
