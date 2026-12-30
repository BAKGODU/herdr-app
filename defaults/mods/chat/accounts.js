// HERDR 한국어 판: 계정 여러 개입니다(Orca 의 계정 바꾸기와 같은 방식). 추가한 계정마다 <앱 폴더>/accounts/<에이전트>/<id> 폴더를 둡니다.
// Claude: 그 폴더를 CLAUDE_CONFIG_DIR 로 씁니다. 로그인은 폴더별 키체인 항목(Claude 2.1+)이라 서로 덮지 않고, 대화 기록 폴더들은 ~/.claude 의 것을 링크해 같이 씁니다.
// Codex: ~/.codex 하나를 그대로 쓰고 로그인 파일(auth.json)만 바꿔 끼웁니다. 상태 DB(SQLite)를 계정끼리 나누면 기록이 어긋나기 때문입니다.
//   로그인은 그 계정 폴더를 CODEX_HOME 으로 잠깐 써서 하고, 바꿀 때 지금 auth.json 을 지금 계정 쪽에 되돌려 둔 뒤 새 계정 것을 넣습니다.
// Antigravity(맥): agy 에는 설정 폴더를 바꾸는 변수가 없어, 그 폴더를 홈 폴더(HOME)로 줍니다. 로그인은 agy 가 그 폴더의 전용 키체인에 직접 하고, Herdr 는 읽지 않습니다.
//   대화 기록 · 설정은 원래 폴더의 것을 링크해 같이 씁니다. agy 가 돌리는 명령(git · gh 등)은 셸 시작 파일(.zshenv · .bash_env)이 원래 홈 폴더로 되돌립니다.
// 기본 계정(null)은 원래 폴더 · 로그인 그대로입니다.
import { appHome, copyFile, exec, home, linkPath, listDir, readLines, readProcess, readTextFile, removeFile, shared, setShared, startProcess, stopProcess, translate, window, writeProcess, writeTextFile } from "herdr";

// 추가한 계정: { claude: [{ id }], codex: [{ id }], antigravity: [{ id }] }. 지금 계정: { claude: id | null, … }.
const SAVED = "chat.accounts.saved";
const ACTIVE = "chat.accounts.active";
// 사람이 계정 메뉴에서 계정을 고른 때(ms)입니다: { claude }. 그 전에 뜬 열린 대화도 그 계정으로 옮깁니다(shouldMove).
// 한도 때문에 자동으로 바뀐 계정은 여기 적지 않습니다. 멀쩡히 도는 다른 대화까지 옮기지 않게 합니다. src/window.rs 의 load_waiting_chats 도 읽습니다.
const PICKED = "chat.accounts.picked";
// 한도에 닿으면 다음 계정으로 자동으로 바꿀지입니다: { claude: true | false, codex: …, antigravity: … }. 안 넣은 에이전트는 켬.
// 0.1.36 까지는 셋이 같이 쓰는 true | false 하나였습니다. 그 값이 남아 있으면 에이전트마다 그 값에서 시작합니다.
const AUTO = "chat.accounts.auto";
// 자동으로 바꾸는 에이전트의 목록입니다(shared.json). 안 넣으면 claude · codex 입니다.
const AUTO_KINDS = "chat.accounts.auto-kinds";
// 한도에 걸린 계정입니다: { claude: { [id | "default"]: { [모델]: { until(ms), known, at(걸린 때) } } } }. 이어 갈 계정을 고를 때 건너뜁니다(availableAccount).
// 모델 전용 한도도 있어 대화에서 고른 모델(default · opus 등)마다 따로 적습니다. 고른 값은 계정을 옮겨도 같아, 대화는 계정마다 한 번씩만 해 봅니다.
// 실제 모델로 적으면 안 됩니다. 기본 모델이 계정마다 다르면(Opus · Sonnet) 막힌 두 계정을 끝없이 오갑니다.
const LIMITED = "chat.accounts.limited";
// 풀리는 시각을 모르는 한도는 이만큼 막힌 것으로 봅니다. 그 뒤에는 다시 옮겨 가 볼 수 있습니다.
const HOLD = 15 * 60000;
const VAR = { claude: "CLAUDE_CONFIG_DIR", codex: "CODEX_HOME", antigravity: "HOME" };
const BASE = { claude: ".claude", codex: ".codex" };
// Antigravity 계정마다 둔 전용 키체인의 암호를 로그인 키체인에 두는 항목 이름입니다(계정은 그 id).
const KEYCHAIN_ITEM = "Herdr Antigravity account";
// 계정마다 agy 가 알려 준 모델 목록 · 요금제입니다: { at, models, plan, accounts: { [id]: { at, models, plan } } }.
// 맨 위는 기본 계정의 것입니다. 다른 에이전트가 맡기는 agy 는 늘 기본 계정으로 돌아, 맡길 후보(roster.js)는 이것만 봅니다.
const AGY_FACTS = "chat.antigravity-models";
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
  // BASH_ENV 는 agy 가 bash 로 명령을 돌릴 때 읽는 파일입니다(zsh 는 HOME 의 .zshenv 를 스스로 읽음).
  // ZDOTDIR 은 사용자가 zsh 설정 폴더를 따로 정해 둔 때에도 그 .zshenv 를 읽게 합니다(없으면 HOME 을 봄).
  if (kind === "antigravity" && id) return ["env", `HOME=${accountDir(kind, id)}`, `ZDOTDIR=${accountDir(kind, id)}`, `BASH_ENV=${accountDir(kind, id)}/.bash_env`, ...argv];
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

// 사람이 계정을 골랐다고 적습니다(panel.js 의 계정 메뉴). 이미 ✓ 인 계정을 눌러도 적어, 다른 계정에 남은 대화를 데려옵니다.
export const pickAccount = kind => setShared(PICKED, { ...(shared(PICKED) ?? {}), [kind]: Date.now() });
// 고른 계정으로 옮길 대화인지입니다. account 는 그 대화가 쓰는 계정, since 는 그 계정으로 뜬 때(ms)입니다(chat.relays 의 account · accountAt).
export const shouldMove = (kind, account, since) => (shared(PICKED)?.[kind] ?? 0) > (since ?? 0) && (account ?? null) !== activeAccount(kind);

// 계정을 여러 개 둘 수 있는지입니다. 윈도우의 agy 는 로그인을 HOME 과 상관없는 자격 증명 관리자에 하나만 둡니다.
export const manyAccounts = kind => kind !== "antigravity" || window()?.platform === "macos";

export const autoKind = kind => (shared(AUTO_KINDS) ?? ["claude", "codex"]).includes(kind);
const autoOn = kind => {
  const kept = shared(AUTO);
  return (kept && typeof kept === "object" ? kept[kind] : kept) !== false;
};
export const autoSwitch = kind => autoKind(kind) && autoOn(kind);
export const setAutoSwitch = (kind, on) => setShared(AUTO, { ...Object.fromEntries(Object.keys(VAR).map(k => [k, autoOn(k)])), [kind]: Boolean(on) });

// 계정 폴더를 만들고 기본 폴더의 기록 · 설정을 링크합니다. Claude 는 전역 설정 파일(.claude.json)을 복사해 둡니다(로그인하면 그 계정으로 바뀜).
// 앱의 linkPath 가 macOS 는 심볼릭 링크, 윈도우는 폴더면 정션 · 파일이면 심볼릭(안 되면 하드) 링크를 만들어 sh 없이 같습니다.
export async function createAccount(kind) {
  const id = `a${Date.now().toString(36)}`;
  if (kind === "antigravity") return createAgyAccount(id);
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

// 셸 작은따옴표 안에 넣을 글입니다.
const quoted = text => `'${text.replace(/'/g, `'\\''`)}'`;

// Antigravity 계정 폴더를 채웁니다($1 원래 홈 폴더, $2 계정 폴더, $3 .zshenv, $4 .bash_env). 이미 있는 것은 두므로 띄울 때마다 불러도 됩니다.
// 대화 기록 · 이름 DB · 설정 · 스킬은 원래 것을 링크하고, 로그인 · 캐시 · 도는 agy 의 목록은 계정마다 따로 둡니다.
// 대화 탭과 목록이 같은 때 부를 수 있어, 셸 시작 파일은 다 쓴 뒤 바꿔 넣고 링크는 남이 먼저 만들었으면 그대로 씁니다(-n 은 그 링크 안에 또 만들지 않음).
const AGY_FOLDER = `umask 077
a=.gemini/antigravity-cli
mkdir -p "$2/$a" "$2/Library/Keychains" "$2/Library/Preferences" || exit 1
printf %s "$3" > "$2/.zshenv.$$" && mv -f "$2/.zshenv.$$" "$2/.zshenv" || exit 1
printf %s "$4" > "$2/.bash_env.$$" && mv -f "$2/.bash_env.$$" "$2/.bash_env" || exit 1
for n in annotations brain conversations implicit; do mkdir -p "$1/$a/$n" || exit 1; done
for n in $a/annotations $a/brain $a/conversations $a/implicit $a/conversation_summaries.db; do
  [ -e "$2/$n" ] || [ -L "$2/$n" ] || ln -sn "$1/$n" "$2/$n" 2>/dev/null || [ -L "$2/$n" ] || exit 1
done
for n in $a/settings.json $a/history.jsonl .gemini/config .gemini/GEMINI.md .agents .gitconfig .npmrc; do
  [ ! -e "$1/$n" ] || [ -e "$2/$n" ] || [ -L "$2/$n" ] || ln -sn "$1/$n" "$2/$n" 2>/dev/null
done
exit 0`;

async function fillAgyFolder(id) {
  const back = `export HOME=${quoted(home())}`;
  const zsh = `# Herdr: only agy uses this folder as its home. Commands it runs get your own home folder back.\n${back}\nunset ZDOTDIR BASH_ENV\n[ -r "$HOME/.zshenv" ] && . "$HOME/.zshenv"\n`;
  // agy 자신이 bash 스크립트일 수 있어(Homebrew 의 껍데기), 명령(bash -c)일 때만 되돌립니다.
  const bash = `# Herdr: same as .zshenv, for commands run with bash -c.\ncase $- in *c*) ${back}; unset ZDOTDIR BASH_ENV ;; esac\n`;
  const r = await exec("/bin/sh", ["-c", AGY_FOLDER, "sh", home(), accountDir("antigravity", id), zsh, bash], { timeout: 20000 });
  if (r.code !== 0) throw new Error(r.stderr?.trim() || translate("Couldn't make the account folder"));
}

// security 에 명령을 표준 입력으로 넘깁니다(암호가 명령 줄에 보이지 않게). 폴더(dir)를 HOME 으로 주어 그 폴더의 키체인 설정만 바꿉니다.
// head 가 줄 수만큼 받고 입력을 닫아야 security 가 끝납니다. 이 명령들은 잘되면 아무 글도 내지 않아, 나온 글은 모두 오류입니다.
// 맥이 묻는 창에 답하지 않는 등으로 1분이 넘으면 멈추고 오류로 봅니다. 끝나지 않으면 그 계정의 대화가 모두 기다립니다.
const SECURITY = `in=$(head -n "$1")
printf '%s\\n' "$in" | /usr/bin/security -i 2>&1 & p=$!
{ sleep 60; kill $p; } >/dev/null 2>&1 & w=$!
wait $p 2>/dev/null || [ $? -lt 128 ] || echo "security: no answer for 60 seconds"
kill $w 2>/dev/null
exit 0`;
async function security(dir, lines) {
  const pid = startProcess("/bin/sh", ["-c", SECURITY, "sh", String(lines.length)], { cwd: dir, env: { HOME: dir } });
  try {
    for (const line of lines) writeProcess(pid, line);
    let failed = null;
    for (let line; (line = await readProcess(pid)) !== null;) failed ??= line.trim() || null;
    if (failed) throw new Error(failed);
  } finally {
    stopProcess(pid);
  }
}

const agyKeychain = id => `"${accountDir("antigravity", id)}/Library/Keychains/agy.keychain-db"`;

// 새 Antigravity 계정 폴더와 전용 키체인을 만듭니다. 전용 키체인이 없으면 agy 가 로그인을 저장할 때 맥이 "키체인을 찾을 수 없음" 을 묻습니다.
// 암호는 무작위로 만들어 사용자의 로그인 키체인에 둡니다. 다시 켠 뒤 이것으로 엽니다(ready).
async function createAgyAccount(id) {
  const dir = accountDir("antigravity", id), chain = agyKeychain(id);
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const secret = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  try {
    await writeTextFile(`${dir}/.herdr-account`, `antigravity ${id}\n`, null);
    await fillAgyFolder(id);
    await security(home(), [`add-generic-password -U -s "${KEYCHAIN_ITEM}" -a "${id}" -w "${secret}"`]);
    await security(dir, [`create-keychain -p "${secret}" ${chain}`, `list-keychains -d user -s ${chain}`, `default-keychain -d user -s ${chain}`, `set-keychain-settings ${chain}`]);
  } catch (e) {
    await removeAccount("antigravity", id).catch(() => {});
    throw e;
  }
  return id;
}

// 그 계정으로 agy 를 띄우기 전에 부릅니다. 빠진 링크를 채우고, 맥을 다시 켠 뒤 잠긴 전용 키체인을 엽니다. 잠긴 채 띄우면 맥이 암호를 묻습니다.
// 계정마다 앱을 켠 뒤 한 번이고, 실패하면 다음에 다시 합니다. 다른 에이전트 · 기본 계정은 할 일이 없습니다.
const opened = new Map();
export function ready(kind, id = activeAccount(kind)) {
  if (kind !== "antigravity" || !id) return Promise.resolve();
  if (!opened.has(id)) {
    opened.set(id, (async () => {
      await fillAgyFolder(id);
      const r = await exec("/usr/bin/security", ["find-generic-password", "-s", KEYCHAIN_ITEM, "-a", id, "-w"], { timeout: 60000 });
      if (r.code !== 0) throw new Error(translate("The keychain entry for this account is missing. Remove the account and add it again."));
      await security(accountDir(kind, id), [`unlock-keychain -p "${r.stdout.trim()}" ${agyKeychain(id)}`]);
    })().catch(e => { opened.delete(id); throw e; }));
  }
  return opened.get(id);
}

export const agyFacts = (id = activeAccount("antigravity")) => {
  const all = shared(AGY_FACTS);
  return (id ? all?.accounts?.[id] : all) ?? null;
};
// facts 가 null 이면 그 계정의 것을 지웁니다.
export function setAgyFacts(id, facts) {
  const all = shared(AGY_FACTS) ?? {};
  if (!id) return setShared(AGY_FACTS, { ...all, ...facts });
  const { [id]: old, ...others } = all.accounts ?? {};
  setShared(AGY_FACTS, { ...all, accounts: facts ? { ...others, [id]: { ...old, ...facts } } : others });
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
  clearLimited(kind, id);
  if (kind === "antigravity") {
    // 이 계정을 여는 중이면 끝난 뒤 지웁니다. 먼저 지우면 폴더를 다시 만듭니다.
    const opening = opened.get(id);
    opened.delete(id);
    await opening?.catch(() => {});
    if (agyFacts(id)) setAgyFacts(id, null);
    await exec("/usr/bin/security", ["delete-generic-password", "-s", KEYCHAIN_ITEM, "-a", id], { timeout: 20000 }).catch(() => {});
  }
  const dir = accountDir(kind, id);
  if (dir.startsWith(`${appHome()}/accounts/`)) await removeFile(dir, { folder: true }).catch(() => {});
}

const slot = id => id ?? "default";
// 그 계정이 그 모델로 걸린 한도({ until, known, at })입니다. 이미 풀렸을 수도 있고, 적은 것이 없으면 undefined 입니다.
export const limitOf = (kind, id, model) => shared(LIMITED)?.[kind]?.[slot(id)]?.[model];

// 한도가 바뀐 계정 하나를 적습니다. edit 는 그 계정의 { [모델]: 한도 } 를 고쳐 돌려줍니다. 이미 풀린 것은 이때 같이 지웁니다.
function editLimits(kind, id, edit, now) {
  const all = shared(LIMITED) ?? {}, mine = all[kind] ?? {};
  const next = Object.entries({ ...mine, [slot(id)]: edit({ ...mine[slot(id)] }) })
    .map(([k, by]) => [k, Object.fromEntries(Object.entries(by).filter(([, x]) => x.until > now))])
    .filter(([, by]) => Object.keys(by).length);
  setShared(LIMITED, { ...all, [kind]: Object.fromEntries(next) });
}

// 계정이 그 모델로 한도에 걸렸다고 적습니다. until 은 풀리는 시각(ms)이고, 모르면 null 입니다(이미 아는 시각이 있으면 그것을 둠).
export function markLimited(kind, id, model, until, now = Date.now()) {
  editLimits(kind, id, by => {
    const old = by[model]?.known && by[model].until > now ? by[model] : { until: now + HOLD, known: false };
    return { ...by, [model]: { ...(until ? { until, known: true } : old), at: now } };
  }, now);
}

// 한도에 걸렸다고 적은 것을 지웁니다. model 을 안 주면(다시 로그인 · 계정 지우기) 그 계정의 것을 모두 지웁니다.
// since 는 답을 받은 턴이 시작한 때입니다. 그 뒤에 다른 대화가 걸렸으면 지우지 않습니다.
export function clearLimited(kind, id, model, since = Infinity) {
  const by = shared(LIMITED)?.[kind]?.[slot(id)];
  if (!by || (model !== undefined && !(by[model]?.at <= since))) return;
  editLimits(kind, id, ({ [model]: _gone, ...left }) => (model === undefined ? {} : left), Date.now());
}

// 이어 갈 계정을 고릅니다. from 부터 기본 계정 → 추가한 순서로 돌며, 그 모델로 한도에 걸리지 않은 첫 계정입니다(from 이 풀렸으면 from).
// others 가 false 면 from 만 봅니다(자동으로 바꾸기를 끔).
// 돌려주는 것: { id } 는 지금 쓸 수 있는 계정, { until } 은 모두 막혔을 때 가장 먼저 풀리는 시각(ms, 아는 것이 없으면 null)입니다.
export function availableAccount(kind, from, model, others = true, now = Date.now()) {
  const order = others ? [null, ...savedAccounts(kind).map(a => a.id)] : [from ?? null];
  // 그사이 지운 계정이면 기본 계정부터 봅니다.
  const at = Math.max(0, order.indexOf(from ?? null));
  let until = null;
  for (let i = 0; i < order.length; i++) {
    const id = order[(at + i) % order.length];
    const limit = limitOf(kind, id, model);
    if (!limit || limit.until <= now) return { id };
    if (limit.known && (until === null || limit.until < until)) until = limit.until;
  }
  return { until };
}
