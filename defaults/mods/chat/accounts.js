// HERDR 한국어 판: 계정 여러 개입니다(Orca 의 계정 바꾸기와 같은 방식). 추가한 계정마다 <앱 폴더>/accounts/<에이전트>/<id> 폴더를 둡니다.
// Claude: 그 폴더를 CLAUDE_CONFIG_DIR 로 씁니다. 로그인은 폴더별 키체인 항목(Claude 2.1+)이라 서로 덮지 않고, 대화 기록 폴더들은 ~/.claude 의 것을 링크해 같이 씁니다.
// Codex: ~/.codex 하나를 그대로 쓰고 로그인 파일(auth.json)만 바꿔 끼웁니다. 상태 DB(SQLite)를 계정끼리 나누면 기록이 어긋나기 때문입니다.
//   로그인은 그 계정 폴더를 CODEX_HOME 으로 잠깐 써서 하고, 바꿀 때 지금 auth.json 을 지금 계정 쪽에 되돌려 둔 뒤 새 계정 것을 넣습니다.
// 기본 계정(null)은 원래 폴더 · 로그인 그대로입니다.
import { appHome, copyFile, home, linkPath, listDir, readLines, readTextFile, removeFile, shared, setShared, writeTextFile } from "herdr";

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

// HERDR 한국어 판: 계정 앞머리(["env", "이름=값", …])를 떼어 startProcess · exec 의 env 옵션으로 넘길 꼴로 바꿉니다(윈도우에는 env 프로그램이 없음).
export function splitEnv(argv) {
  const env = {};
  let i = argv[0] === "env" ? 1 : 0;
  for (; i > 0 && i < argv.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(argv[i]); i++) {
    const at = argv[i].indexOf("=");
    env[argv[i].slice(0, at)] = argv[i].slice(at + 1);
  }
  return { command: argv[i], args: argv.slice(i + 1), env };
}

// 그 파일이 있는지입니다(readLines 의 count 0).
const exists = path => readLines(path, { count: 0 }).then(Boolean, () => false);

// 지금 계정을 바꿉니다. Codex 는 로그인 파일을 바꿔 끼웁니다(지금 것은 지금 계정 쪽에 되돌려 둠, 기본 계정은 accounts/codex/default).
// 앱의 파일 기능으로 하므로 sh 없이 macOS · 윈도우가 같습니다. 맡겨 두는 사본은 copyFile 로 권한(0600)째 옮기고,
// ~/.codex/auth.json 은 writeTextFile 로 임시 파일에 쓴 뒤 바꿔(권한 유지) 도는 Codex 가 반쪽 파일을 읽지 않게 합니다.
export async function activate(kind, id) {
  if ((activeAccount(kind) ?? null) === (id ?? null)) return;
  if (kind === "codex") {
    const store = x => `${appHome()}/accounts/codex/${x ?? "default"}`;
    const auth = `${home()}/.codex/auth.json`, next = `${store(id)}/auth.json`;
    if (!(await exists(next))) throw new Error(`no login in ${store(id)}`);
    // 맡겨 둘 사본을 만든 뒤 다시 읽어, 그사이 Codex 가 토큰을 새로 고쳤으면 처음부터 다시 합니다.
    for (let i = 0; ; i++) {
      if (i === 3) throw new Error("The Codex login changed while switching accounts. Try again.");
      const now = await readTextFile(auth).catch(() => null);
      if (now !== null) await copyFile(auth, `${store(activeAccount("codex"))}/auth.json`);
      if ((await readTextFile(auth).catch(() => null)) !== now) continue;
      const done = now === null ? copyFile(next, auth) : writeTextFile(auth, await readTextFile(next), now);
      if (await done.then(() => true, () => false)) break;
    }
  }
  setShared(ACTIVE, { ...(shared(ACTIVE) ?? {}), [kind]: id });
}

export const autoSwitch = () => shared(AUTO) !== false;
export const setAutoSwitch = on => setShared(AUTO, Boolean(on));

// 계정 폴더를 만들고 기본 폴더의 기록 · 설정을 링크합니다. Claude 는 전역 설정 파일(.claude.json)을 복사해 둡니다(로그인하면 그 계정으로 바뀜).
// 앱의 linkPath 가 macOS 는 심볼릭 링크, 윈도우는 폴더면 정션 · 파일이면 심볼릭(안 되면 하드) 링크를 만들어 sh 없이 같습니다.
export async function createAccount(kind) {
  const id = `a${Date.now().toString(36)}`;
  const dir = accountDir(kind, id), base = `${home()}/${BASE[kind]}`;
  // 계정 폴더를 만듭니다(로그인이 그 폴더를 씀).
  await writeTextFile(`${dir}/.herdr-account`, `${kind} ${id}\n`, null);
  const have = new Map(((await listDir(base).catch(() => null)) ?? []).map(e => [e.name, e]));
  const there = new Set(((await listDir(dir).catch(() => null)) ?? []).map(e => e.name));
  // 링크 하나가 안 돼도 계정은 만듭니다(예전 ln 처럼). 윈도우에서 개발자 모드가 아니면 파일은 링크가 안 돼 복사합니다(계정마다 따로 바뀜).
  for (const name of SHARE[kind].filter(n => have.has(n) && !there.has(n))) {
    await linkPath(`${base}/${name}`, `${dir}/${name}`).catch(() => (have.get(name).dir ? null : copyFile(`${base}/${name}`, `${dir}/${name}`).catch(() => null)));
  }
  if (kind === "claude" && (await exists(`${home()}/.claude.json`)) && !(await exists(`${dir}/.claude.json`))) {
    await copyFile(`${home()}/.claude.json`, `${dir}/.claude.json`);
  }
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
  if (dir.startsWith(`${appHome()}/accounts/`)) await removeFile(dir, { folder: true }).catch(() => {});
}

// 한도에 걸렸을 때 옮겨 갈 다음 계정입니다(기본 계정 → 추가한 순서로 돌아감). 다른 계정이 없으면 undefined 입니다.
export function nextAccount(kind, from) {
  const order = [null, ...savedAccounts(kind).map(a => a.id)];
  if (order.length < 2) return undefined;
  const at = order.indexOf(from ?? null);
  return order[(at + 1) % order.length];
}
