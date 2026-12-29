// HERDR 한국어 판: 계정과 사용량 한도를 언제 다시 읽을지 정하고, 읽은 값을 공유 값 chat.accounts 에 둡니다.
// 사용량 칸 · 대화 목록(panel.js) · 브라우저로 보기(src/phone.rs) · 다른 에이전트 안내(roster.js)가 그 값을 같이 씁니다.
// - 평소에는 IDLE 간격으로 묻고, 값이 오르는 동안에는 FAST 간격으로 묻습니다. 마지막으로 오른 뒤 CALM 이 지나면 평소 간격으로 돌아갑니다.
// - Claude · Codex 대화는 응답마다 서버가 한도를 같이 알려 줘(pushLimits), 묻지 않고 바로 반영합니다.
// - Claude 의 사용량 주소는 자주 물으면 막혀(429, 수십 분) 오르는 중에도 IDLE 간격으로만 묻습니다. 대화 중의 값은 위 알림으로 받습니다.
// - 계정을 확인하지 못하면(failed) 알던 계정과 사용량을 둡니다. 계정을 바꾼 직후에만 앞 계정을 지웁니다.
// - 묻기에 실패하면 앞의 값을 두고, 실패할 때마다 간격을 두 배로 늘립니다(WAIT_MAX 까지).
import { shared, setShared } from "herdr";
import { activeAccount } from "./accounts.js";
import { antigravityAccount, antigravityUsage, checkTargets, claudeAccount, claudeUsage, codexAccount, codexUsage, installed } from "./sessions.js";

// 읽은 값입니다: { at(ms), accounts: { claude, codex, antigravity }, usage: { claude: [{ label, percent, resets }], … } }.
export const ACCOUNTS = "chat.accounts";
// 다른 곳(대화 탭의 로그인)이 계정이 바뀐 시각을 적는 자리입니다. 바뀌면 간격을 기다리지 않고 다시 읽습니다.
export const ACCOUNTS_CHANGED = "chat.accounts-changed";
export const LIMIT_KINDS = ["claude", "codex", "antigravity"];
const MIN = 60000;
const IDLE = { claude: 5 * MIN, codex: MIN, antigravity: MIN };
const FAST = { claude: 5 * MIN, codex: 15000, antigravity: 15000 };
const CALM = MIN;
const WAIT_MAX = 30 * MIN;
// 누구로 로그인했는지는 이 간격으로 봅니다.
const WHO = 5 * MIN;
// ↻ 를 거푸 눌러도 이 안에는 한 번만 묻습니다.
const AGAIN = 10000;
// 값이 그대로일 때 읽은 시각(at)만 새로 쓰는 간격입니다.
const STAMP = MIN;

// 에이전트마다: tried(마지막으로 물은 때) · who(계정을 본 때) · rose(값이 오른 때) · pushed(대화가 알려 준 때) · fails(이어진 실패 수) · busy(묻는 중).
const fresh = () => ({ tried: 0, who: 0, rose: 0, pushed: 0, fails: 0, busy: null });
const state = Object.fromEntries(LIMIT_KINDS.map(k => [k, fresh()]));
let changeSeen = 0;

// 다음에 물을 때까지 두는 간격입니다.
export function waitMs(kind, s, now) {
  if (s.fails) return Math.min(WAIT_MAX, IDLE[kind] * 2 ** s.fails);
  // 대화가 값을 알려 주는 중이면 빨리 물을 까닭이 없습니다.
  return now - s.rose < CALM && now - s.pushed >= CALM ? FAST[kind] : IDLE[kind];
}

// 오른 것만 셉니다. Antigravity 는 쓰지 않는 동안 한도가 조금씩 다시 채워져, 내린 것까지 세면 빠른 간격이 끝나지 않습니다.
const rose = (before, after) => after.some(u => {
  const b = before.find(x => x.label === u.label);
  return b && u.percent - b.percent >= 0.1;
});

function put(kind, { account, usage }, now = Date.now()) {
  const kept = shared(ACCOUNTS) ?? {};
  const next = { accounts: { ...kept.accounts }, usage: { ...kept.usage } };
  if (account !== undefined) next.accounts[kind] = account;
  if (usage) {
    if (rose(next.usage[kind] ?? [], usage)) state[kind].rose = now;
    next.usage[kind] = usage;
  }
  const same = JSON.stringify([kept.accounts, kept.usage]) === JSON.stringify([next.accounts, next.usage]);
  if (!same || !kept.at || now - kept.at >= STAMP) setShared(ACCOUNTS, { at: now, ...next });
}

// 대화가 알려 준 한도(patch, 일부 창만 올 수 있음)를 읽어 둔 값에 겹칩니다. 바뀐 것이 없으면 null 입니다.
// 한 창 안에서는 쓴 비율이 줄지 않으므로, 더 낮은 값과 이미 지난 창의 값은 늦게 온 알림으로 보고 버립니다.
export function mergeLimits(before, patch) {
  const out = [...before];
  let changed = false;
  for (const u of patch) {
    const i = out.findIndex(x => x.label === u.label), old = out[i];
    const gap = old?.resets && u.resets ? u.resets - old.resets : 0;
    if (old && (gap < -MIN || (gap <= MIN && u.percent <= old.percent))) continue;
    changed = true;
    if (old) out[i] = { ...old, percent: u.percent, resets: u.resets ?? old.resets };
    else if (u.label === "5-hour") out.unshift(u);
    else out.push(u);
  }
  return changed ? out : null;
}

// 대화 탭이 받은 한도 알림입니다. account 는 그 대화의 계정이고, 지금 계정이 아니면 버립니다.
export function pushLimits(kind, account, patch) {
  if (!state[kind] || !patch?.length || (account ?? null) !== (activeAccount(kind) ?? null)) return;
  state[kind].pushed = Date.now();
  const usage = mergeLimits(shared(ACCOUNTS)?.usage?.[kind] ?? [], patch);
  if (usage) put(kind, { usage });
}

// 한도에 걸린 대화가 다른 계정으로 옮겼습니다. 앞 계정의 사용량(100%)을 비우고, 새 계정을 바로 읽게 합니다.
// 비우지 않으면 새 계정의 더 낮은 값이 늦게 온 알림으로 버려지고(mergeLimits), 대화 목록이 닫혀 있는 동안 이 회사에 일을 맡기지 않습니다.
export function movedAccount(kind) {
  const kept = shared(ACCOUNTS);
  if (kept?.usage?.[kind]) setShared(ACCOUNTS, { ...kept, usage: { ...kept.usage, [kind]: [] } });
  setShared(ACCOUNTS_CHANGED, Date.now());
}

// 한 에이전트를 읽습니다. who 면 계정도, limits 면 한도도 묻습니다. 묻는 동안 계정을 바꿨으면 버립니다.
// changed 는 계정이 바뀐 뒤의 읽기입니다. 그때 확인하지 못하면 앞 계정을 두지 않습니다.
async function read(kind, who, limits, changed) {
  const s = state[kind], id = kind === "antigravity" ? null : activeAccount(kind);
  const now = Date.now();
  if (who) s.who = now;
  if (limits) s.tried = now;
  const done = ({ account, ...got }) => {
    if (kind !== "antigravity" && activeAccount(kind) !== id) return;
    const keep = account?.failed && !changed && shared(ACCOUNTS)?.accounts?.[kind];
    put(kind, keep ? got : { ...got, account });
  };
  let asked = limits;
  try {
    if (kind === "codex" && who) {
      // 계정과 한도를 앱 서버 한 번으로 같이 묻습니다.
      const a = await codexAccount(id ?? undefined, { limits }).catch(() => null);
      done({ account: a ?? { failed: true }, usage: a?.none ? [] : a && limits && !a.limitsFailed ? a.usage : undefined });
      if (limits && (!a || a.limitsFailed)) throw new Error("codex limits");
    } else if (kind === "antigravity") {
      let account = shared(ACCOUNTS)?.accounts?.antigravity ?? null;
      if (who) {
        await checkTargets();
        account = installed("antigravity") ? await antigravityAccount().catch(() => ({ failed: true })) : null;
        done({ account, usage: !account || account.none ? [] : undefined });
      }
      asked = limits && Boolean(account) && !account.none;
      if (asked) done({ usage: await antigravityUsage() });
    } else {
      const usageOf = kind === "claude" ? claudeUsage : codexUsage;
      await Promise.all([
        who ? claudeAccount(id ?? undefined).catch(() => ({ failed: true })).then(account => done({ account, usage: account.none ? [] : undefined })) : null,
        limits ? usageOf(id ?? undefined).then(usage => done({ usage })) : null,
      ]);
    }
    if (asked) s.fails = 0;
  } catch {
    if (asked) s.fails++;
  }
}

// 때가 된 에이전트를 읽습니다. 칸이 보이는 동안 몇 초마다 부릅니다. force(↻)는 셋 다 바로, 계정이 바뀐 때는 묻는 중이어도 끝난 뒤 다시 읽습니다.
// 돌려주는 것: 이번에 시작한 읽기가 모두 끝나면 풀리는 약속. 시작한 것이 없으면 null 입니다.
export function readLimits({ force = false, changed = false } = {}) {
  const now = Date.now(), change = shared(ACCOUNTS_CHANGED) ?? 0;
  if (change > changeSeen) { changeSeen = change; changed = true; }
  const works = [];
  for (const kind of LIMIT_KINDS) {
    const s = state[kind];
    if (s.busy && !changed) continue;
    const account = shared(ACCOUNTS)?.accounts?.[kind];
    const who = changed || (force && now - s.who >= AGAIN) || now - s.who >= WHO;
    const limits = changed || (force && now - s.tried >= AGAIN) || now - s.tried >= waitMs(kind, s, now);
    // 로그인하지 않았거나 설치하지 않은 에이전트는 계정을 볼 때만 봅니다.
    if (!who && (!limits || !account || account.none)) continue;
    const work = Promise.resolve(s.busy).then(() => read(kind, who, limits, changed));
    s.busy = work;
    works.push(work.finally(() => { if (s.busy === work) s.busy = null; }));
  }
  return works.length ? Promise.all(works) : null;
}
