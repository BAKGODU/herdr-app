// HERDR 한국어 판: 대화 목록입니다(레이아웃 panel-body 의 sessions, props {panel: "sessions"}).
// 지금 스페이스 폴더의 Claude 세션 · Codex 스레드 · Antigravity 세션을 묶음별로 보이고, 누르면 그 대화의 탭으로 갑니다.
// VS Code(Claude) · Codex 앱의 묶음과 보관은 읽기만 하고, Herdr 에서 만들고 바꾼 묶음을 덮어 보입니다(groups.js).
// 같은 클래스가 왼쪽 메뉴의 사용량 칸(props {panel: "usage"})도 그립니다. 사용량 칸이 따로 있는 레이아웃은 목록에 {usage: false} 를 줍니다.
import { div, image, svg, PathBuilder, Background } from "gpui-kit";
import { v_flex, h_flex, Popup, InputState, Input } from "gpui-base";
import { spaces, run, layout, home, focused, panes, setShared, shared, settings, readTextFile, appHome, window } from "herdr";
import { when, raw } from "./common.js";
import { saved, markMoving, rememberRename, openedChats } from "./relay.js";
import { coreReady } from "./roster.js";
import { savedAccounts, activeAccount, createAccount, rememberAccount, removeAccount, activate, autoKind, autoSwitch, setAutoSwitch, clearLimited, manyAccounts, pickAccount } from "./accounts.js";
import { claudeSessions, vscodeClaude, claudeElsewhere, codexSessions, openInHerdr, relayStatus, claudeAccount, codexAccount, antigravityAccount, claudeLogin, codexLogin, antigravityLogin, renameClaude, renameCodex, deleteChat, archiveCodex, chatTargets, checkTargets, handOff, deliver, openChat, orphanRelay, CONTINUE_IN, terminalArgv, installed, missing, ANTIGRAVITY_INSTALL, antigravitySessions } from "./sessions.js";
import { ACCOUNTS, movedAccount, readLimits } from "./limits.js";
import { sendPicker } from "./sendpick.js";
import { GROUPS, HISTORY, groupsOf, sections, addGroup, moveToGroup, renameGroup, forgetChat } from "./groups.js";
import { phoneListPlan, lastKnown } from "./phonelist.js";

// 목록은 30초, 상태(점)는 4초마다 다시 읽습니다. 패널이 보일 때만 읽습니다.
const LIST_MS = 30000;
const STATUS_MS = 4000;
// HERDR 한국어 판: 브라우저로 보기의 목록 요청을 마지막으로 처리한 번호입니다(창마다 목록이 있어 한 곳만 처리).
const LIST_SEQ = "chat.remote-list-seq";
// 왼쪽 메뉴 사용량 칸의 간략히 보기(에이전트마다 한 줄)입니다. 앱을 다시 켜도 남습니다.
const USAGE_COMPACT = "chat.usage-compact";
const DOT = { working: "⋯", blocked: "●", done: "✓", idle: "", error: "✗" };
// 에이전트마다 이름 · 아이콘 · 색입니다. 색은 아이콘의 색이고, 에이전트를 한눈에 가르려고 씁니다. 탭 테두리(src/programs.rs 의 brand)와 같은 색입니다.
// colors 가 있으면 이름과 사용량 막대를 그 색들이 이어지는 그라데이션으로 그립니다. color 는 한 색만 쓸 수 있는 자리의 색입니다.
const AGENTS = {
  claude: { name: "Claude", icon: "icons/claude.svg", color: "#D97757" },
  codex: { name: "Codex", icon: "icons/codex.svg", color: "#7A9DFF" },
  antigravity: { name: "Antigravity", icon: "icons/antigravity.svg", color: "#4285F4", colors: ["#4285F4", "#34A853", "#FBBC04", "#EA4335"] },
};
const KINDS = Object.keys(AGENTS);
let square = null;
const rect = () => square ??= PathBuilder.fill().move_to("0%", "0%").line_to("100%", "0%").line_to("100%", "100%").line_to("0%", "100%").close().build();
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const mixed = (a, b, part) => "#" + rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * part).toString(16).padStart(2, "0")).join("");
// 에이전트 이름입니다. 색이 여럿이면 글자마다 색을 이어 칠합니다. 밝은 테마에서는 노랑 · 초록이 안 읽혀 어둡게 섞습니다.
function brandName(t, a) {
  if (!a.colors) return div().text_color(a.color).child(a.name);
  const [r, g, b] = rgb(t.background), light = 0.299 * r + 0.587 * g + 0.114 * b > 140;
  const letters = [...a.name], steps = a.colors.length - 1;
  return h_flex().accessibility_label(a.name).children(letters.map((letter, i) => {
    const at = i / (letters.length - 1) * steps, n = Math.min(steps - 1, Math.floor(at)), color = mixed(a.colors[n], a.colors[n + 1], at - n);
    return div().flex_none().text_color(light ? mixed(color, "#000000", 0.35) : color).child(letter);
  }));
}
// 계정 · 사용량의 빈 값입니다. 예전 판이 둔 값(chat.accounts)에 없는 에이전트는 이것으로 채웁니다.
const NO_ACCOUNTS = { claude: null, codex: null, antigravity: null };
const NO_USAGE = { claude: [], codex: [], antigravity: [] };

export class SessionPanel {
  constructor(view, cx, options = {}) {
    this.view = view;
    // "sessions"(대화 목록) 또는 "usage"(사용량 칸)입니다. 목록의 usage: false 는 맨 아래 사용량 카드를 빼라는 뜻입니다.
    this.kind = options.panel === "usage" ? "usage" : "sessions";
    this.showUsage = options.usage !== false;
    this.folder = null;
    this.claude = null;
    this.codex = null;
    // Antigravity 세션 목록입니다. 아직 못 읽었으면 null 입니다.
    this.antigravity = null;
    // HERDR 한국어 판: 이번에 목록을 읽지 못한 에이전트입니다. 앞서 읽은 목록을 그대로 두고, 읽지 못했다는 줄을 보입니다.
    this.failed = {};
    this.live = new Map();
    this.relays = new Map();
    this.collapsed = new Map();
    this.hovered = null;
    this.listAt = 0;
    // 로그인한 계정과 사용량 한도입니다. limits.js 가 읽어 공유 값에 둔 것(accountsAt 때의 값)입니다.
    this.accounts = { ...NO_ACCOUNTS };
    this.usage = { ...NO_USAGE };
    this.accountsAt = 0;
    // 계정 바꾸기입니다: 에이전트 → { cancel } (브라우저 로그인을 기다리는 중) 또는 { error }(실패, 잠깐 보입니다).
    this.login = { ...NO_ACCOUNTS };
    // 오른쪽 클릭 메뉴가 열린 줄, 이름을 바꾸는 중인 줄({ key, item, state }), 저장 중인 새 이름(줄 → 이름), 잠깐 보이는 알림입니다.
    this.menu = null;
    this.renaming = null;
    this.titles = new Map();
    this.notice = null;
    // HERDR 한국어 판: 지우기를 한 번 누른 줄(다시 눌러야 지움)과, 지운 뒤 목록을 다시 읽기 전까지 숨기는 줄입니다.
    this.confirmDelete = null;
    this.gone = new Set();
    cx.spawn(async cx => {
      for (;;) {
        if (this.shown()) {
          if (this.kind === "usage") this.accountsTick(cx);
          else await this.refresh(cx).catch(() => {});
        }
        await cx.sleep(STATUS_MS);
      }
    });
    // HERDR 한국어 판: 브라우저로 보기의 대화 목록 동작(이름 바꾸기 · 보관 · 보관 풀기 · 지우기)을 이 목록이 처리합니다.
    if (this.kind === "sessions") {
      cx.spawn(async cx => {
        for (;;) {
          await this.applyListRequests(cx).catch(() => {});
          await cx.sleep(1500);
        }
      });
    }
  }

  // HERDR 한국어 판: src/phone.rs 가 <앱 폴더>/data/phone/remote.json 에 쌓은 목록 요청({ seq, at, list: { action, kind, id, name, folder, on } })입니다.
  // 창이 여럿이면 목록도 여럿이라, 공유 값 chat.remote-list-seq 로 한 곳만 처리합니다. 메뉴와 같은 함수를 쓰고, 지우기도 메뉴처럼 열린 대화는 지우지 않습니다.
  // 폰이 목록을 볼 때(list.refresh, src/phone.rs 의 ask_list_refresh)나 목록을 아직 읽지 않았을 때는 먼저 읽습니다.
  // 목록은 이 칸이 보일 때만 읽어서(shown), 왼쪽 메뉴의 대화 탭이 닫혀 있으면 폰이 낡은 목록을 보고 지우기 요청도 버려졌습니다.
  async applyListRequests(cx) {
    const text = await readTextFile(`${appHome()}/data/phone/remote.json`).catch(() => null);
    if (!text || text === this.listRemoteText) return;
    let all;
    try { all = JSON.parse(text)?.requests ?? []; } catch { this.listRemoteText = text; return; }
    const { fresh, refresh } = phoneListPlan(all, shared(LIST_SEQ), Boolean(this.claude || this.codex));
    if (refresh) await this.refresh(cx, false).catch(() => {});
    this.listRemoteText = text;
    for (const r of fresh) {
      const l = r.list;
      if ((shared(LIST_SEQ) ?? 0) >= r.seq) continue;
      if (l.action === "refresh") { setShared(LIST_SEQ, r.seq); continue; }
      if (l.folder && l.folder !== this.folder) continue;
      if (l.action === "history" && KINDS.includes(l.kind)) { setShared(LIST_SEQ, r.seq); this.showHistory(l.kind, l.on === true, cx); continue; }
      const item = KINDS.includes(l.kind) ? this.chatsOf(l.kind).find(x => x.id === l.id) : null;
      if (!item) continue;
      setShared(LIST_SEQ, r.seq);
      const key = `${item.kind}:${item.id}`;
      if (l.action === "rename" && typeof l.name === "string" && l.name.trim()) this.applyRename(item, key, item.title, l.name.trim(), cx);
      else if (l.action === "archive" || l.action === "unarchive") this.archive(item, l.action === "archive", cx);
      else if (l.action === "delete") { this.confirmDelete = key; this.remove(item, key, cx); }
    }
  }

  // 사용량 칸은 목록을 읽지 않고 계정 · 사용량만 읽습니다. 목록 쪽이 더 새로 읽었으면(계정 바꾸기 등) 그 값으로 바꿉니다.
  // 계정 · 사용량을 때가 되면 다시 읽고(간격은 limits.js), 다른 칸이나 대화가 새로 둔 값이 있으면 가져옵니다.
  // force 는 ↻ 입니다. 계정을 바꾼 뒤(changed)에는 묻는 중이어도 새 계정으로 다시 읽습니다.
  accountsTick(cx, options) {
    const take = () => {
      const kept = shared(ACCOUNTS);
      if (!kept || kept.at === this.accountsAt) return;
      this.accountsAt = kept.at;
      this.takeAccounts(kept);
      cx.notify();
    };
    take();
    readLimits(options)?.then(take, () => {});
  }

  takeAccounts(kept) {
    this.accounts = { ...NO_ACCOUNTS, ...kept.accounts };
    this.usage = { ...NO_USAGE, ...kept.usage };
  }

  // 패널(오른쪽 패널이나 왼쪽 메뉴의 탭 칸)이 보이고 이 목록이 골라져 있을 때입니다. 사용량 칸은 왼쪽 메뉴가 보이면 늘 보입니다.
  shown() {
    const find = (n, id) => (!n || typeof n !== "object" ? null : n.id === id ? n : (n.children ?? []).reduce((a, c) => a ?? find(c, id), null));
    const L = layout();
    if (!coreReady()) return false;
    const sidebar = find(L, "sidebar");
    const inSidebar = Boolean(find(sidebar, "panel-body"));
    if (inSidebar && sidebar.hidden) return false;
    if (this.kind === "usage") return true;
    const panel = find(L, "panel"), body = find(L, "panel-body");
    return Boolean(panel && !panel.hidden && body?.active === "sessions");
  }

  space() {
    return spaces().find(s => s.active) ?? null;
  }

  // 계정을 바꿉니다. 로그아웃하지 않고 브라우저에서 새로 로그인해 덮어쓰므로, 취소하면 지금 계정이 남습니다.
  // 이미 열린 대화는 시작할 때의 로그인으로 돌 수 있어, 새 계정은 새 대화부터 확실합니다.
  // fresh 는 새로 추가하는 계정의 id 입니다(그 계정 폴더로 로그인하고, 성공하면 저장한 뒤 그 계정으로 바꿈).
  switchAccount(kind, cx, fresh = null) {
    if (this.login[kind]?.cancel) return;
    const id = fresh ?? activeAccount(kind);
    cx.spawn(async cx => {
      const flow = kind === "claude" ? claudeLogin(fresh ?? undefined) : kind === "antigravity" ? antigravityLogin(fresh ?? undefined) : codexLogin(url => cx.open_url(url), fresh ?? undefined);
      const mine = { cancel: flow.cancel };
      this.login[kind] = mine;
      cx.notify();
      const r = await flow.done.catch(e => ({ ok: false, error: e?.message ?? String(e) }));
      if (this.login[kind] !== mine) {
        // HERDR 한국어 판: 계정 추가를 그만뒀으면 만들어 둔 계정 폴더를 지웁니다.
        if (fresh) await removeAccount(kind, fresh).catch(() => {});
        return;
      }
      // 오류는 닫거나 다시 로그인할 때까지 둡니다. 잠깐 보였다 사라지면 까닭 · 확인 주소를 놓칩니다.
      this.login[kind] = r.error ? { error: r.error, link: r.link ?? null } : null;
      if (fresh && r.ok) {
        rememberAccount(kind, fresh);
        await activate(kind, fresh).catch(e => { this.login[kind] = { error: String(e?.message ?? e) }; });
      } else if (fresh) {
        await removeAccount(kind, fresh).catch(() => {});
      }
      // 다른 계정으로 로그인했을 수 있어, 그 칸이 한도에 걸렸다고 적은 것을 지웁니다.
      if (r.ok) clearLimited(kind, id);
      if (r.ok) this.accountsTick(cx, { changed: true });
      cx.notify();
    });
  }

  // HERDR 한국어 판: 새 계정 폴더를 만들고 그 폴더로 로그인합니다. 만드는 동안에도 로그인 중으로 두어, 또 눌러 쓰지 않는 폴더가 하나 더 생기지 않게 합니다.
  addAccount(kind, cx) {
    if (this.login[kind]?.cancel) return;
    const making = this.login[kind] = { cancel() {} };
    cx.notify();
    cx.spawn(async cx => {
      let id = null, error = null;
      try { id = await createAccount(kind); } catch (e) { error = { error: String(e?.message ?? e) }; }
      if (this.login[kind] !== making) return id && removeAccount(kind, id).catch(() => {});
      this.login[kind] = error;
      if (id) this.switchAccount(kind, cx, id);
      cx.notify();
    });
  }

  cancelLogin(kind, cx) {
    this.login[kind]?.cancel?.();
    this.login[kind] = null;
    cx.notify();
  }

  async refresh(cx, force = false) {
    this.accountsTick(cx, { force });
    const folder = this.space()?.folder ?? home();
    const stale = force || folder !== this.folder || Date.now() - this.listAt > LIST_MS;
    let google = null;
    if (stale) {
      const same = folder === this.folder;
      // 다시 켠 뒤 아직 못 읽었으면 켜기 전에 내보낸 목록(chat.index)부터 보입니다. publishIndex 가 덮어쓰기 전에 꺼냅니다.
      const known = same ? null : shared("chat.index");
      if (!same) { this.antigravity = lastKnown(known, folder, "antigravity"); this.failed = {}; }
      this.folder = folder;
      this.listAt = Date.now();
      // Herdr 묶음에 든 대화는 오래돼 최근 목록에서 밀려도 읽습니다.
      const assign = shared(GROUPS)?.assign ?? {};
      const grouped = kind => Object.keys(assign).filter(k => assign[k] && k.startsWith(`${kind}:`)).map(k => k.slice(kind.length + 1));
      google = this.readAntigravity(folder, grouped("antigravity"), cx);
      const vs = await vscodeClaude(folder);
      const [claude, codex] = await Promise.all([
        claudeSessions(folder, [...vs.groups.flatMap(g => g.sessionIds ?? []), ...grouped("claude")]).catch(() => []),
        codexSessions(folder, grouped("codex"), 60, cx).catch(() => ({ threads: [], sections: [], failed: true })),
      ]);
      this.claude = { vs, list: claude };
      this.failed.codex = Boolean(codex.failed) && installed("codex");
      this.codex = !codex.failed ? codex : same && this.codex ? this.codex : { threads: lastKnown(known, folder, "codex") ?? [], sections: [] };
    }
    const [live, relays] = await Promise.all([claudeElsewhere(), relayStatus()]);
    this.live = live;
    this.relays = relays;
    this.publishIndex();
    cx.notify();
    // agy 는 처음 뜰 때 몇 초 걸리기도 해, 다른 목록을 먼저 보이고 기다립니다.
    if (google && await google) {
      this.publishIndex();
      cx.notify();
    }
  }

  // 이 폴더의 Antigravity 세션을 읽습니다. 못 읽으면(로그인 안 됨 · 시간 초과 등) 앞서 읽은 목록을 두고 failed 에 적습니다. 목록이 바뀌었으면 true 입니다.
  async readAntigravity(folder, ids, cx) {
    // 설치하고 돌아온 때도 바로 알도록 늘 다시 확인합니다(코어가 1분 동안 결과를 재사용함).
    await checkTargets();
    if (!installed("antigravity")) {
      // 지운 것이 확실하면 켜기 전에 내보낸 목록도 보이지 않습니다.
      if (!missing("antigravity") || !this.antigravity) return false;
      this.antigravity = null;
      return true;
    }
    // 설치하기 전에 읽어 둔 계정 값에는 Antigravity 가 없어, 로그인 단추가 나오도록 새로 읽습니다.
    if (!this.accounts.antigravity) this.accountsTick(cx, { force: true });
    const list = await antigravitySessions(folder, ids, 60, cx).catch(() => null);
    if (this.folder !== folder) return false;
    // 로그인하지 않아 못 읽은 것은 계정 줄이 이미 알립니다.
    this.failed.antigravity = !list && !this.accounts.antigravity?.none;
    this.antigravity = list ?? this.antigravity ?? [];
    return true;
  }

  // ---- 목록 ----

  // 그 에이전트의 대화들입니다: [{ kind, id, at(초), title, unread, archived, pinned, delegated }].
  // delegated 는 다른 대화가 맡긴 일입니다(sessions.js). Herdr 대화 탭으로 연 적이 있으면 보통 대화로 봅니다.
  // Claude 의 보관은 VS Code 확장이 보관한 것(hiddenSessionIds)에 Herdr 에서 보관 · 보관 풀기 한 것을 덮고, Antigravity 는 보관 · 이름을 Herdr 쪽에만 둡니다(groups.js).
  chatsOf(kind) {
    const opened = openedChats(), delegated = x => Boolean(x.delegated) && !opened.has(`${kind}:${x.id}`);
    if (kind === "codex") return (this.codex?.threads ?? []).map(x => ({ ...x, delegated: delegated(x) }));
    const { archived = {}, names = {} } = shared(GROUPS) ?? {};
    const vs = kind === "claude" ? this.claude?.vs : null;
    const list = kind === "claude" ? this.claude?.list : this.antigravity;
    return (list ?? []).map(x => {
      const key = `${kind}:${x.id}`;
      return { ...x, title: names[key] ?? x.title, unread: Boolean(vs?.unread.includes(x.id)), archived: archived[key] ?? Boolean(vs?.hidden.includes(x.id)), delegated: delegated(x) };
    });
  }

  // VS Code(Claude) · Codex 앱에서 만든 묶음입니다: [{ id, name, ids, collapsed }]. agy 에는 묶음이 없습니다.
  baseGroups(kind) {
    if (kind === "claude") return (this.claude?.vs?.groups ?? []).map(g => ({ id: g.id ?? g.name, name: g.name, ids: g.sessionIds ?? [], collapsed: g.collapsed }));
    if (kind === "codex") return (this.codex?.sections ?? []).map(sec => ({ id: sec.id, name: sec.name, ids: this.codex.threads.filter(x => x.section === sec.id).map(x => x.id) }));
    return [];
  }

  groupsOf(kind) {
    return groupsOf(shared(GROUPS), this.folder, kind, this.baseGroups(kind));
  }

  sectionsOf(kind) {
    return sections(kind, this.chatsOf(kind), this.groupsOf(kind), Boolean(shared(HISTORY)?.[kind]));
  }

  // HERDR 한국어 판: 에이전트 기록 묶음을 보이거나 숨깁니다(에이전트마다 따로, 대화는 지우지 않음). 보이면 펼쳐 둡니다.
  showHistory(kind, on, cx) {
    setShared(HISTORY, { ...(shared(HISTORY) ?? {}), [kind]: on });
    this.menu = null;
    if (on) this.collapsed.set(`${kind}-delegated`, false);
    this.publishIndex();
    cx.notify();
  }

  // HERDR 한국어 판: 폰에서 보기(src/phone.rs)가 PC 와 같은 대화 목록을 보이도록, 이 목록을 공유 값 chat.index 로 둡니다(바뀌었을 때만).
  // { folder, at, sections: [{ kind, failed, history, groups: [{ name, archived, delegated, items: [{ id, title, at, unread }] }] }] }. 묶음 나누기는 화면(agentRows)과 같습니다.
  // history 는 에이전트 기록입니다: { count, shown }. 숨겼으면 묶음은 넣지 않고 수만 둡니다. 하나도 없으면 없습니다.
  // failed 는 이번에 읽지 못해 앞서 읽은 목록이라는 뜻이고, 값은 이 컴퓨터의 OS("macos" 등)입니다. 읽었으면 없습니다.
  publishIndex() {
    const loaded = { claude: this.claude, codex: this.codex, antigravity: this.antigravity };
    const history = groups => { const g = groups.find(g => g.delegated); return g?.items.length ? { history: { count: g.items.length, shown: !g.hidden } } : {}; };
    const all = KINDS.filter(kind => loaded[kind]).map(kind => [kind, this.sectionsOf(kind)]).map(([kind, groups]) => ({ kind, ...(this.failed[kind] ? { failed: window()?.platform ?? "unknown" } : {}), ...history(groups), groups: groups.filter(g => g.items.length && !g.hidden)
      .map(g => ({ name: g.name, archived: Boolean(g.archived), ...(g.delegated ? { delegated: true } : {}), items: g.items.map(x => ({ id: x.id, title: x.title, at: (x.at ?? 0) * 1000, unread: Boolean(x.unread) })) })) }));
    const index = { folder: this.folder, sections: all };
    const text = JSON.stringify(index);
    if (text === this.indexText) return;
    this.indexText = text;
    setShared("chat.index", { ...index, at: Date.now() });
  }

  // ---- 누르면 ----

  props(item) {
    // 막 바꾼 이름은 목록을 다시 읽기 전이라도 새 이름으로 엽니다.
    return { agent: item.kind, folder: this.folder, resume: item.id, title: this.titles.get(`${item.kind}:${item.id}`) ?? item.title };
  }

  // Herdr 에서 열려 있으면 그 탭으로 가고, 아니면 지금 묶음의 새 탭(beside 면 지금 창 옆)에 엽니다(sessions.js 의 openChat).
  // 다른 탭에 열린 대화를 beside 로 열면 그 창을 지금 창 옆으로 옮깁니다.
  open(item, beside) {
    const here = openInHerdr().get(`${item.kind}:${item.id}`);
    const target = beside ? besideOf() : null;
    if (here) {
      if (target && away(here)) this.move(item, here, target);
      else run("pane.focus", { pane: here.pane });
      return;
    }
    openChat(item, this.folder, { live: this.live, relays: this.relays, target });
  }

  // 다른 탭의 대화 창을 target 옆으로 옮깁니다.
  // 옛 창을 닫고 새 창이 같은 중계에 다시 붙어서, 돌던 답 · 승인 요청이 끊기지 않습니다.
  move(item, here, target) {
    const info = saved(here.pane);
    if (!info) {
      run("pane.focus", { pane: here.pane });
      return;
    }
    markMoving(here.pane);
    // 옮기는 창은 중계가 이어지므로 묻지 않고, 닫은 탭으로 기억하지도 않습니다.
    run("pane.close", { pane: here.pane, confirmed: true, reopen: false });
    run("pane.split", { pane: target, direction: "right", mod: "chat", even: true, props: { ...this.props(item), attach: info } });
  }

  // ---- 이름 바꾸기 ----

  // 오른쪽 클릭 메뉴의 "이름 바꾸기" 입니다. 그 줄을 입력 칸으로 바꾸고, Enter 로 저장 · Esc 나 다른 곳 누르기로 그만둡니다.
  startRename(item, key, title, cx) {
    this.menu = null;
    const state = InputState.new({ value: title });
    state.set_selected_range({ start: 0, end: title.length });
    state.on("submit", (_e, cx) => this.finishRename(cx));
    state.on("blur", (_e, cx) => { if (this.renaming?.state === state) this.cancelRename(cx); });
    this.renaming = { key, item, state, title };
    state.focus();
    cx.notify();
  }

  cancelRename(cx) {
    this.renaming = null;
    cx.notify();
  }

  // 새 이름을 줄에 바로 보이고, Claude 는 세션 기록에 · Codex 는 app-server 로 · Antigravity 는 Herdr 쪽(chat.groups 의 names)에 저장합니다. 열린 대화 탭은 rememberRename 이 남긴 값을 보고 제목을 바꿉니다(main.js 의 followRename).
  finishRename(cx) {
    const r = this.renaming;
    if (!r) return;
    this.renaming = null;
    this.applyRename(r.item, r.key, r.title, r.state.value().trim(), cx);
  }

  // 이름 바꾸기입니다(목록의 입력 칸 · 브라우저로 보기).
  applyRename(item, key, old, name, cx) {
    if (!name || name === old) return cx.notify();
    this.titles.set(key, name);
    cx.notify();
    cx.spawn(async cx => {
      try {
        if (item.kind === "claude") await renameClaude(this.folder, item.id, name);
        else if (item.kind === "codex") await renameCodex(item.id, name);
        else this.saveGroups(store => { (store.names ??= {})[key] = name; });
        rememberRename(key, name);
        await this.refresh(cx, true);
        this.titles.delete(key);
        cx.notify();
      } catch (e) {
        this.titles.delete(key);
        this.notice = `Could not rename: ${e?.message ?? e}`;
        cx.notify();
        await cx.sleep(8000);
        this.notice = null;
        cx.notify();
      }
    });
  }

  // 줄의 오른쪽 클릭 메뉴입니다. 밖을 누르면 닫힙니다.
  menuView(t, item, key, title) {
    const entry = (id, label, action) => h_flex().id(id).h(28).px(10).items_center().rounded(6).cursor_pointer().text_size(12.5)
      .hover(s => s.bg(t.hover)).on_click((_e, cx) => { cx.stop_propagation(); action(cx); }).child(label);
    const archived = Boolean(item.archived);
    const sure = this.confirmDelete === key;
    return v_flex().id(`menu-${key}`).w(this.sendPick === key ? 250 : 180).p(4).rounded(8).border_1().border_color(t.border).bg(t.popover).text_color(t.foreground)
      .on_mouse_down_out((_e, cx) => { if (this.menu === key) { this.menu = null; this.confirmDelete = null; cx.notify(); } })
      .child(entry(`menu-rename-${key}`, "Rename", cx => this.startRename(item, key, title, cx)))
      .child(entry(`menu-open-${key}`, "Open chat", cx => { this.menu = null; this.open(item, false); cx.notify(); }))
      .child(entry(`menu-duplicate-${key}`, "Duplicate", cx => this.duplicate(item, cx)))
      .when(Boolean(terminalArgv(item.kind, item.id)), el => el.child(entry(`menu-terminal-${key}`, "Continue in terminal", cx => this.toTerminal(item, cx))))
      .child(entry(`menu-group-${key}`, "Move to group…", cx => { this.groupPick = this.groupPick === key ? null : key; cx.notify(); }))
      .when(this.groupPick === key, el => el.child(this.groupPicker(t, item, key)))
      .children(chatTargets(item.kind).map(k => entry(`menu-handoff-${k}-${key}`, CONTINUE_IN[k], cx => this.handOff(item, k, cx))))
      .child(entry(`menu-send-${key}`, "Send to another tab…", cx => { this.sendPick = this.sendPick === key ? null : key; cx.notify(); }))
      .when(this.sendPick === key, el => el.child(sendPicker(t, { id: `send-to-${key}`, pane: openInHerdr().get(key)?.pane ?? null, key, hover: t.hover, pick: (to, cx) => this.sendTo(item, title, to, cx) })))
      // HERDR 한국어 판: 보관 · 보관 풀기 · 지우기입니다. 지우기는 한 번 더 눌러야 지웁니다.
      .child(div().my(4).h(1).bg(t.border))
      .child(entry(`menu-archive-${key}`, archived ? "Unarchive" : "Archive", cx => this.archive(item, !archived, cx)))
      .child(entry(`menu-delete-${key}`, sure ? (openInHerdr().has(key) ? "Click again to close the tab and delete" : "Click again to delete") : "Delete", cx => this.remove(item, key, cx))
        .when(sure, el => el.text_color(t.ansi1)));
  }

  // ---- 보관 · 지우기 ----

  // 보관(on) · 보관 풀기입니다. Codex 는 app-server 로 바꿔 Codex 앱과 같이 바뀌고,
  // Claude(VS Code 상태 파일을 고치지 않음) · Antigravity(agy 에 보관이 없음)는 Herdr 쪽(chat.groups 의 archived)에만 적습니다.
  archive(item, on, cx) {
    this.menu = null;
    this.confirmDelete = null;
    if (item.kind !== "codex") {
      this.saveGroups(store => { (store.archived ??= {})[`${item.kind}:${item.id}`] = on; });
      return cx.notify();
    }
    cx.notify();
    cx.spawn(async cx => {
      try {
        await archiveCodex(item.id, on);
        await this.refresh(cx, true);
      } catch (e) {
        await this.flash(`Could not change the archive: ${e?.message ?? e}`, cx);
      }
    });
  }

  // 지우기입니다. 처음 누르면 글이 "한 번 더 누르면 지웁니다" 로 바뀌고, 다시 눌러야 지웁니다.
  // HERDR 한국어 판: Herdr 탭에 열린 대화는 그 탭을 닫고(중계 · 에이전트가 끝남) 지웁니다. 처음 누르면 "탭을 닫고 지웁니다" 로 알립니다.
  // VS Code · 터미널에 열린 대화는 지우지 않습니다. 쓰는 중인 기록을 지우면 그쪽 대화가 깨지고, 여기서 닫을 수 없습니다.
  remove(item, key, cx) {
    if (this.confirmDelete !== key) {
      this.confirmDelete = key;
      return cx.notify();
    }
    this.menu = null;
    this.confirmDelete = null;
    const tab = openInHerdr().get(key);
    const where = !tab && item.kind === "claude" ? this.live.get(item.id)?.where ?? null : null;
    if (where) {
      cx.spawn(cx => this.flash(`It is open in ${where}. Close it there, then delete it.`, cx));
      return cx.notify();
    }
    // 닫은 탭으로 기억하지 않고 닫습니다. 탭이 닫히며 중계가 끝나므로, 기록 파일을 다 놓을 때까지 잠깐 기다린 뒤 지웁니다.
    if (tab) run("pane.close", { pane: tab.pane, confirmed: true, reopen: false });
    this.gone.add(key);
    cx.notify();
    cx.spawn(async cx => {
      try {
        if (tab) await cx.sleep(1500);
        await deleteChat(item.kind, this.folder, item.id);
        // 지운 대화는 닫은 탭 다시 열기(⌘⇧T) 기록에서도 뺍니다.
        const closed = { ...(shared("chat.closed") ?? {}) };
        let dropped = false;
        for (const [pane, info] of Object.entries(closed)) if (info?.session === item.id) { delete closed[pane]; dropped = true; }
        if (dropped) setShared("chat.closed", closed);
        // 지운 대화의 Herdr 묶음 소속 · 보관 표시 · 이름도 지웁니다.
        this.saveGroups(store => forgetChat(store, key));
        await this.refresh(cx, true);
        this.gone.delete(key);
      } catch (e) {
        this.gone.delete(key);
        await this.flash(`Could not delete: ${e?.message ?? e}`, cx);
      }
    });
  }

  // 목록 위에 알림을 8초 보입니다.
  async flash(text, cx) {
    this.notice = text;
    cx.notify();
    await cx.sleep(8000);
    if (this.notice === text) this.notice = null;
    cx.notify();
  }

  // 묶음으로 옮기기의 고르는 칸입니다: 다른 묶음들 · 기본 묶음 · 새 묶음.
  groupPicker(t, item, key) {
    const { groups, of, placed } = this.groupsOf(item.kind);
    const now = of(item.id), aside = Boolean(item.delegated) && !placed(item.id);
    const pick = (id, label, action) => h_flex().id(id).h(26).pl(18).pr(10).items_center().rounded(6).cursor_pointer().text_size(12)
      .hover(s => s.bg(t.hover)).on_click((_e, cx) => { cx.stop_propagation(); action(cx); }).child(label);
    return v_flex().id(`group-pick-${key}`).pt(2).border_t_1().border_color(t.border)
      .children(groups.map(g => g.name).filter(n => n !== now).map((n, i) => pick(`group-to-${key}-${i}`, raw(n), cx => this.moveToGroup(item, n, cx))))
      .when(Boolean(now) || aside, el => el.child(pick(`group-out-${key}`, "Default group", cx => this.moveToGroup(item, null, cx))))
      .child(this.naming?.key === `new:${key}`
        ? h_flex().h(28).pl(14).pr(4).items_center().on_key_down((e, cx) => { if (e.key === "escape") { cx.stop_propagation(); this.naming = null; cx.notify(); } })
          .child(Input.new(this.naming.state).flex_1().h(24).text_size(12))
        : pick(`group-new-${key}`, "New group…", cx => this.askName(`new:${key}`, "", (name, cx) => this.moveToGroup(item, name, cx), cx)));
  }

  // HERDR 한국어 판: 오른쪽 클릭 메뉴의 복제입니다. 같은 기록을 가진 새 대화(Claude --fork-session · Codex thread/fork · Antigravity session/fork)를
  // 지금 묶음의 새 탭으로 엽니다. 원래 대화는 그대로 두고, 이어 쓰면 두 대화가 따로 갈라집니다.
  duplicate(item, cx) {
    this.menu = null;
    const group = this.groupsOf(item.kind).of(item.id);
    run("tab.new", { mod: "chat", name: item.title, props: { ...this.props(item), fork: true, ...(group ? { group } : {}) } });
    cx.notify();
  }

  // 오른쪽 클릭 메뉴의 터미널에서 이어 하기입니다(sessions.js 의 terminalArgv).
  toTerminal(item, cx) {
    this.menu = null;
    const argv = terminalArgv(item.kind, item.id, item.title);
    if (argv) run("tab.new", { name: item.title, folder: this.folder, argv });
    cx.notify();
  }

  // 오른쪽 클릭 메뉴의 "…로 이어 하기" 입니다. 그 세션의 기록 파일 경로를 첫 질문에 넣은 다른 에이전트의 대화 탭을 엽니다(sessions.js).
  // 이 세션이 Herdr 탭에 열려 있으면 그 창의 묶음에, 아니면 지금 초점 창의 묶음에 넣습니다.
  handOff(item, target, cx) {
    this.menu = null;
    cx.notify();
    const here = openInHerdr().get(`${item.kind}:${item.id}`);
    cx.spawn(async cx => {
      try {
        await handOff(item.kind, this.folder, item.id, target, here?.pane ?? null);
      } catch (e) {
        this.notice = String(e?.message ?? e);
        cx.notify();
        await cx.sleep(8000);
        this.notice = null;
        cx.notify();
      }
    });
  }

  // HERDR 한국어 판: "다른 탭으로 전달하기" 의 목록(sendpick.js)에서 고른 대화에 이 대화의 질문 · 답을 전달합니다(sessions.js 의 deliver).
  sendTo(item, title, to, cx) {
    this.menu = null;
    this.sendPick = null;
    cx.notify();
    cx.spawn(async cx => {
      try {
        await deliver(item.kind, this.folder, item.id, title, to);
      } catch (e) {
        await this.flash(String(e?.message ?? e), cx);
      }
    });
  }

  // ---- 묶음(Herdr 쪽) ----

  // 저장값의 사본을 고쳐 저장합니다. 규칙은 groups.js 에 있습니다.
  saveGroups(change) {
    const store = JSON.parse(JSON.stringify(shared(GROUPS) ?? {}));
    change(store);
    setShared(GROUPS, store);
    this.publishIndex();
  }

  // 대화를 묶음으로 옮깁니다(name null 은 기본 묶음). 없는 이름이면 이 폴더의 묶음으로 만듭니다.
  moveToGroup(item, name, cx) {
    this.saveGroups(store => moveToGroup(store, this.folder, item.kind, this.baseGroups(item.kind), item.id, name));
    this.menu = null;
    this.groupPick = null;
    this.sendPick = null;
    cx.notify();
  }

  // 묶음의 이름을 바꾸거나(to) 지웁니다(to null, 대화는 지우지 않음). VS Code · Codex 앱에서 만든 묶음도 되고, 그쪽 화면에는 그대로 남습니다.
  renameGroup(kind, from, to, cx) {
    this.saveGroups(store => renameGroup(store, this.folder, kind, this.baseGroups(kind), this.chatsOf(kind).map(x => x.id), from, to));
    this.menu = null;
    this.confirmDelete = null;
    cx.notify();
  }

  // 새 묶음 이름 · 묶음 이름 바꾸기 입력 칸입니다. done 은 입력한 이름을 받습니다.
  askName(key, value, done, cx) {
    const state = InputState.new({ value });
    state.set_selected_range({ start: 0, end: value.length });
    state.on("submit", (_e, cx) => {
      const name = state.value().trim();
      this.naming = null;
      if (name) done(name, cx);
      cx.notify();
    });
    state.on("blur", (_e, cx) => { if (this.naming?.state === state) { this.naming = null; cx.notify(); } });
    this.naming = { key, state };
    state.focus();
    cx.notify();
  }

  toggle(key, closed, cx) {
    this.collapsed.set(key, !closed);
    cx.notify();
  }

  // ---- 그리기 ----

  render(t) {
    if (this.kind === "usage") return this.usageBox(t);
    const rows = [];
    if (this.claude === null) {
      rows.push(div().px(12).py(10).text_size(12).text_color(t.dim).child("Loading…"));
    } else {
      KINDS.forEach((kind, i) => rows.push(...this.agentRows(t, kind, i > 0)));
    }
    const button = (id, label, action) => h_flex().id(id).h(24).px(8).items_center().rounded(6).flex_none().cursor_pointer()
      .text_size(11.5).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => action(cx)).child(label);
    return v_flex().id("chat-sessions").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12.5)
      .child(h_flex().h(36).px(10).gap(4).items_center().flex_none().border_b_1().border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(raw((this.folder ?? "").replace(home(), "~"))))
        // HERDR 한국어 판: 새 대화는 탭 줄의 + 메뉴(Claude · Codex · Antigravity 대화 · 새 worktree)로 엽니다. 여기에는 다시 읽기만 둡니다.
        .child(button("reload", "↻", cx => this.refresh(cx, true))))

      .when(Boolean(this.notice), el => el.child(div().px(12).py(6).flex_none().text_size(11.5).text_color(t.ansi1).child(this.notice)))
      .child(v_flex().id("chat-sessions-list").flex_1().min_h(0).overflow_y_scrollbar().py(4).children(rows));
  }

  // 왼쪽 메뉴의 사용량 칸입니다. 카드 높이에 맞춰 이 칸의 높이를 바꾸고(layout.resize), 읽은 값이 없으면 높이 0 으로 둡니다.
  usageBox(t) {
    // 사이드바를 접은 동안(폭 160 미만, sheet-side 의 접힌 모양)에는 카드가 잘리므로 숨깁니다.
    const L = layout();
    const width = sidebarNode(L)?.size?.px;
    const folded = typeof width === "number" && width < 160;
    const has = !folded && KINDS.some(k => this.usage[k].length || this.accounts[k]?.none || this.login[k]);
    const id = usageNode(L);
    // 칸 높이가 카드 높이와 다르면(저장된 예전 크기 등) 다시 맞춥니다.
    if (id && this.fitted != null && findId(L, id)?.size?.px !== this.fitted) run("layout.resize", { id, px: this.fitted });
    return (has ? this.usageView(t, true).w_full() : div().w_full().h(0)).on_size_change(({ height }) => {
      const px = Math.ceil(height / (Number(settings().zoom) || 1));
      if (!id || px === this.fitted) return;
      this.fitted = px;
      run("layout.resize", { id, px });
    });
  }

  // 맨 아래에 에이전트마다 사용량 한도를 막대로 보입니다(쓴 비율과 초기화 시각).
  // box 는 왼쪽 메뉴의 사용량 칸입니다. 머리 오른쪽 단추로 간략히 보기(에이전트마다 가장 많이 쓴 한도 한 줄)와 자세히 보기를 바꿉니다.
  usageView(t, box = false, only = null) {
    const pad = n => String(n).padStart(2, "0");
    const stamp = ms => {
      const d = new Date(ms);
      return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };
    // 80% 를 넘으면 노랑, 90% 를 넘으면 빨강입니다. 80% 는 안내 글의 "주간 80% 넘으면 다른 회사에 맡김" 기준과 같습니다.
    const tone = (pct, base) => (pct >= 90 ? t.ansi1 : pct >= 80 ? t.ansi3 : base);
    // 막대에 80% 눈금을 둡니다.
    // 색이 여럿이면 막대 전체에 그라데이션을 깔고 쓴 만큼만 보입니다. 80% 를 넘으면 위 색 하나로 칠합니다.
    const bar = (pct, color, h, colors = null) => div().w_full().h(h).rounded(2).bg(t.border).overflow_hidden().relative()
      .child(div().h_full().w(`${Math.max(1, pct)}%`).relative().overflow_hidden()
        .when(!colors || pct >= 80, el => el.bg(color))
        .when(Boolean(colors) && pct < 80, el => el.child(h_flex().absolute().top(0).left(0).h_full().w(`${10000 / Math.max(1, pct)}%`)
          .children(colors.slice(1).map((next, i) => globalThis.window.paint_path(rect(), Background.linear_gradient(90, colors[i], next)).flex_1().h_full())))))
      .child(div().absolute().top(0).h_full().w(1).left("80%").bg(t.dim).opacity(0.6));
    // Antigravity 의 Claude 모델 한도(sessions.js 의 "Weekly Claude")는 Claude 색으로 그립니다.
    const shade = (kind, l) => (kind === "antigravity" && /\bClaude\b/.test(l?.label ?? "") ? AGENTS.claude : AGENTS[kind]);
    const limit = (key, l, { color: base, colors }) => {
      const pct = Math.max(0, Math.min(100, Math.round(l.percent)));
      const color = tone(pct, base);
      return v_flex().id(`usage-${key}`).gap(3)
        .child(h_flex().gap(6).items_center().text_size(11)
          .child(div().flex_none().text_color(t.dim).child(l.label))
          .child(div().flex_1())
          .when(Boolean(l.resets), el => el.child(div().min_w(0).truncate().text_size(10.5).text_color(t.dim).child(`Resets ${stamp(l.resets)}`)))
          .child(div().flex_none().font_medium().when(pct >= 80, el => el.text_color(color)).child(`${pct}%`)))
        .child(bar(pct, color, 4, colors));
    };
    // 에이전트마다 칸을 나누고, 머리에 이름(에이전트 색)과 그 한도를 쓰는 계정 · 요금제를 적습니다.
    // 왼쪽 메뉴의 사용량 칸(box)은 대화 목록이 안 보일 때도 계정을 바꿀 수 있게 머리에 계정 바꾸기 단추를 둡니다.
    const card = kind => {
      const a = AGENTS[kind], account = this.accounts[kind];
      const who = box ? this.loginText(kind, account) : whoText(account);
      return v_flex().id(`usage-${kind}`).px(10).py(8).gap(6).rounded(8).border_1().border_color(t.border).bg(t.background)
        .child(h_flex().gap(6).items_center()
          .child(image(a.icon).size(14).flex_none())
          .child(div().flex_none().text_size(12).font_semibold().child(brandName(t, a)))
          .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.dim).when(Boolean(who), el => el.child(who)))
          .children(box ? [this.loginLink(t, kind, account, "usage-")].filter(Boolean) : []))
        .children(box ? [this.loginError(t, kind, "usage-")].filter(Boolean) : [])
        .children(this.usage[kind].map((l, i) => limit(`${kind}-${i}`, l, shade(kind, l))));
    };
    // 간략히 보기: 에이전트마다 아이콘 · 이름 · 가장 많이 쓴 한도의 막대 · 비율 · 한도 이름 한 줄입니다.
    const line = kind => {
      const a = AGENTS[kind];
      const top = this.usage[kind].reduce((m, l) => (l.percent > (m?.percent ?? -1) ? l : m), null);
      const pct = Math.max(0, Math.min(100, Math.round(top?.percent ?? 0)));
      const paint = shade(kind, top), color = tone(pct, paint.color);
      return h_flex().id(`usage-line-${kind}`).h(20).gap(6).items_center().text_size(11)
        .tooltip(this.usage[kind].map(l => `${l.label} ${Math.round(l.percent)}%`).join(" · "))
        .child(image(a.icon).size(13).flex_none())
        .child(div().w(44).flex_none().truncate().text_color(a.color).font_semibold().child(a.name))
        .child(div().flex_1().child(bar(pct, color, 4, paint.colors)))
        .child(div().flex_none().font_medium().when(pct >= 80, el => el.text_color(color)).child(`${pct}%`))
        .child(div().flex_none().text_size(10.5).text_color(t.dim).child(top?.label ?? ""));
    };
    // only 는 대화 목록 머리줄 아래에 그 에이전트 한도만 머리 없이 보일 때입니다.
    if (only) {
      return v_flex().id(`usage-inline-${only}`).px(12).pb(6).gap(5)
        .children(this.usage[only].map((l, i) => limit(`${only}-${i}`, l, shade(only, l))));
    }
    const compact = box && Boolean(shared(USAGE_COMPACT));
    // 왼쪽 메뉴 칸은 로그인하지 않았거나 로그인 중인 에이전트도 카드로 보여 로그인 단추를 둡니다.
    const kinds = KINDS.filter(kind => this.usage[kind].length || (box && (this.accounts[kind]?.none || this.login[kind])));
    const toggle = h_flex().id("usage-compact").size(20).flex_none().items_center().justify_center().rounded(5).cursor_pointer()
      .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip(compact ? "Full view" : "Compact view")
      .on_click((_e, cx) => { setShared(USAGE_COMPACT, !compact); cx.notify(); })
      .child(svg(`mods/workspace-chrome/chevron-${compact ? "right" : "down"}.svg`).size(13));
    return v_flex().id("chat-usage").flex_none().px(10).pt(compact ? 4 : 8).pb(compact ? 6 : 10).gap(compact ? 2 : 8).border_t_1().border_color(t.border).bg(t.chrome)
      .child(h_flex().h(20).px(2).gap(4).items_center().text_size(11).text_color(t.dim).child(div().flex_1().child("Usage"))
        // HERDR 한국어 판: 날짜 · 모델별 사용량 통계 탭을 엽니다(stats.js).
        .child(div().id("usage-stats").px(5).rounded(4).cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => run("tab.new", { mod: "chat", name: "Usage stats", group: true, props: { panel: "stats" } })).child("Stats"))
        .when(box, el => el.child(toggle)))
      .children(kinds.map(kind => (compact && this.usage[kind].length ? line(kind) : card(kind))));
  }

  // 에이전트의 머리줄입니다. 이름은 에이전트 색으로 적고, 오른쪽에 쓰는 계정과 요금제를 적습니다.
  // 둘째 에이전트부터는 위에 선을 그어 앞 에이전트와 나눕니다. 폴더 + 단추는 새 묶음을 만듭니다.
  // 오른쪽 끝에는 계정 바꾸기(로그인 안 됐으면 로그인) 단추를 두고, 브라우저 로그인을 기다리는 동안은 취소 단추를 둡니다.
  // 계정 바꾸기(로그인 안 됐으면 로그인) 단추입니다. 브라우저 로그인을 기다리는 동안은 취소 단추입니다.
  // 대화 목록의 머리줄과 왼쪽 메뉴의 사용량 카드가 같이 씁니다. where 는 단추 id 를 가르는 글자입니다.
  // Antigravity CLI 를 설치하지 않은 컴퓨터에는 그 자리에 설치 안내 단추를 둡니다.
  loginLink(t, kind, account, where = "") {
    const login = this.login[kind];
    const link = (id, label, action) => h_flex().id(id).h(20).px(6).flex_none().items_center().rounded(5).cursor_pointer()
      .text_size(10.5).text_color(t.dim).border_1().border_color(t.border).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => action(cx)).child(label);
    if (this.absent(kind)) return link(`install-${where}${kind}`, "How to install", cx => cx.open_url(ANTIGRAVITY_INSTALL));
    if (login?.cancel) return link(`login-cancel-${where}${kind}`, "Cancel", cx => this.cancelLogin(kind, cx));
    if (account?.none && !savedAccounts(kind).length) return link(`login-${where}${kind}`, "Log in", cx => this.switchAccount(kind, cx));
    const key = `acct:${kind}`;
    const button = link(`login-${where}${kind}`, "Switch account", cx => {
      this.menu = this.menu === key ? null : key;
      if (this.menu && manyAccounts(kind)) this.readAccounts(kind, cx);
      cx.notify();
    });
    return Popup.new(`acct-pop-${where}${kind}`, button).anchor("top_right").when(this.menu === key, el => el.content(manyAccounts(kind) ? this.accountMenu(t, kind) : this.antigravityMenu(t)));
  }

  // 윈도우의 Antigravity 계정 메뉴입니다. 윈도우의 agy 는 로그인을 컴퓨터에 하나만 둬서(accounts.js 의 manyAccounts), 다른 계정으로 다시 로그인하는 줄만 둡니다.
  antigravityMenu(t) {
    const key = "acct:antigravity";
    const line = id => h_flex().id(id).h(28).px(10).gap(6).items_center().rounded(6).text_size(12.5);
    return v_flex().id("acct-menu-antigravity").w(240).p(4).rounded(8).border_1().border_color(t.border).bg(t.popover).text_color(t.foreground)
      .on_mouse_down_out((_e, cx) => { if (this.menu === key) { this.menu = null; cx.notify(); } })
      .child(line("acct-antigravity-now").child(div().w(10).flex_none().child(raw("✓"))).child(div().min_w(0).truncate().child(whoText(this.accounts.antigravity) ?? "Default account")))
      .child(div().h(1).my(3).bg(t.border))
      .child(line("acct-relogin-antigravity").cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => { cx.stop_propagation(); this.menu = null; this.switchAccount("antigravity", cx); }).child("Log in with another account…"))
      .child(div().px(10).py(4).text_size(11.5).text_color(t.dim)
        .child("agy keeps one login on this computer, so the new account replaces this one, in the Antigravity app too."));
  }

  // HERDR 한국어 판: 계정 메뉴입니다(계정 바꾸기 단추). 기본 계정 · 추가한 계정 가운데 지금 계정을 고르고(새 대화부터 씀, Claude 는 열린 대화도 옮김),
  // 계정 추가(새 계정 폴더로 브라우저 로그인) · 지우기 · 지금 계정 다시 로그인 · 한도 때 자동 전환을 둡니다.
  accountMenu(t, kind) {
    const info = this.acctInfo?.[kind] ?? {};
    const now = activeAccount(kind);
    const ids = [null, ...savedAccounts(kind).map(a => a.id)];
    // 이메일 · 요금제를 아직 못 읽었으면 순서 이름입니다(짧은 틀 번역이 다른 글을 바꾸지 않게 언어별로 씀).
    const name = (id, i) => whoText(info[id ?? "default"]) ?? (id ? raw(settings().language === "ko" ? `계정 ${i}` : `Account ${i}`) : "Default account");
    // HERDR 한국어 판: 두 칸이 같은 이메일로 로그인돼 있으면 알립니다. 다시 로그인이 고른 칸을 덮어써, 칸마다 다른 계정이라 믿다가 한 계정만 쓰게 됩니다.
    // 이번에 다시 읽지 못한 칸(stale)은 옛 이메일이라 견주지 않습니다.
    const emails = ids.map(id => info[id ?? "default"]).filter(a => a && !a.stale).map(a => a.email?.toLowerCase()).filter(Boolean);
    const twice = emails.length !== new Set(emails).size;
    // HERDR 한국어 판: 열린 대화가 지금 쓰는 칸은 지우지 않습니다(chat.relays 의 account, 한도 때 다음 계정으로 옮기면 그 칸으로 바뀜).
    // 지우면 그 대화의 설정 폴더(CLAUDE_CONFIG_DIR)가 사라져, 그 뒤 기록이 다른 파일로 갈라집니다.
    // 지금 열린 대화 창의 기록만 봅니다(앱을 끈 사이 끝난 중계가 남긴 기록이 칸을 막지 않게).
    const open = new Set(panes().filter(p => p.mod === "chat").map(p => p.pane));
    const inUse = id => Object.entries(shared("chat.relays") ?? {}).some(([pane, r]) => open.has(pane) && r?.kind === kind && r.account === id);
    const item = (id, label, action, extra = null) => h_flex().id(id).h(28).px(10).gap(8).items_center().rounded(6).cursor_pointer().text_size(12.5)
      .hover(s => s.bg(t.hover)).on_click((_e, cx) => { cx.stop_propagation(); action(cx); }).child(div().flex_1().min_w(0).truncate().child(label))
      .when(Boolean(extra), el => el.child(extra));
    return v_flex().id(`acct-menu-${kind}`).w(240).p(4).rounded(8).border_1().border_color(t.border).bg(t.popover).text_color(t.foreground)
      .on_mouse_down_out((_e, cx) => { if (this.menu === `acct:${kind}`) { this.menu = null; this.confirmAccount = null; cx.notify(); } })
      .children(ids.map((id, i) => item(`acct-${kind}-${id ?? "default"}`, h_flex().gap(6).child(div().w(10).flex_none().child(raw((id ?? null) === now ? "✓" : ""))).child(div().min_w(0).truncate().child(name(id, i))), cx => {
        this.menu = null;
        cx.spawn(async cx => {
          try {
            await activate(kind, id);
            // HERDR 한국어 판: 열린 Claude 대화도 이 계정으로 옮깁니다(main.js 의 1초 반복). 다른 에이전트는 새로 여는 대화부터 씁니다.
            if (kind === "claude") pickAccount(kind);
          } catch (e) { this.login[kind] = { error: String(e?.message ?? e) }; }
          // HERDR 한국어 판: 맡길 후보(roster.js)가 앞 계정의 사용량을 기본 계정의 것으로 읽지 않게 비웁니다.
          if (kind === "antigravity") movedAccount(kind);
          this.accountsTick(cx, { changed: true });
          cx.notify();
        });
        cx.notify();
      }, id ? h_flex().id(`acct-x-${kind}-${id}`).px(4).rounded(4).text_color(this.confirmAccount === `${kind}:${id}` ? t.ansi1 : t.dim)
        .hover(s => s.bg(t.selected).text_color(t.foreground))
        .tooltip(inUse(id) ? "An open chat uses this account" : this.confirmAccount === `${kind}:${id}` ? "Click again to remove this account and its login" : "Remove account").on_click((_e, cx) => {
          cx.stop_propagation();
          if (inUse(id)) {
            this.confirmAccount = null;
            this.menu = null;
            this.login[kind] = { error: "An open chat uses this account. Close that chat, then remove the account.", known: true };
            cx.notify();
            return;
          }
          // HERDR 한국어 판: 로그인 정보까지 지우므로 대화 지우기처럼 한 번 더 눌러야 지웁니다. 실패하면 이유를 로그인 안내 줄에 보입니다.
          if (this.confirmAccount !== `${kind}:${id}`) { this.confirmAccount = `${kind}:${id}`; cx.notify(); return; }
          this.confirmAccount = null;
          this.menu = null;
          cx.spawn(async cx => {
            try { await removeAccount(kind, id); } catch (e) { this.login[kind] = { error: String(e?.message ?? e) }; }
            if (kind === "antigravity") movedAccount(kind);
            this.accountsTick(cx, { changed: true });
            cx.notify();
          });
        }).child(this.confirmAccount === `${kind}:${id}` ? "Remove?" : "✕") : null)))
      .when(twice, el => el.child(div().px(10).py(4).text_size(11.5).text_color(t.ansi3)
        .child("Two slots are logged in to the same account. Pick one and log it in again to the other account.")))
      .when(kind === "claude" && ids.length > 1, el => el.child(div().px(10).py(4).text_size(11.5).text_color(t.dim)
        .child("Open chats move to the account you pick. A chat that is answering moves when it finishes.")))
      .child(div().h(1).my(3).bg(t.border))
      .child(item(`acct-add-${kind}`, "Add account…", cx => {
        this.menu = null;
        this.addAccount(kind, cx);
      }))
      // 다시 로그인은 ✓ 칸의 로그인을 브라우저 로그인으로 덮어씁니다. 어느 칸을 바꾸는지 이름에 드러냅니다.
      .child(item(`acct-relogin-${kind}`, "Log in again to the ✓ account", cx => { this.menu = null; this.switchAccount(kind, cx); }))
      // HERDR 한국어 판: 켜짐 · 꺼짐이 한눈에 보이게 설정 화면과 같은 모양의 스위치로 보입니다(☑ · ☐ 글자는 작아서 구분이 어려움).
      .when(autoKind(kind), el => el.child(item(`acct-auto-${kind}`, "Switch accounts at limits", cx => { setAutoSwitch(kind, !autoSwitch(kind)); cx.notify(); }, toggleView(t, `acct-auto-switch-${kind}`, autoSwitch(kind)))));
  }

  // 계정 메뉴를 열 때 계정마다 이메일 · 요금제를 읽습니다(모델을 부르지 않음).
  readAccounts(kind, cx) {
    this.acctInfo ??= {};
    this.acctInfo[kind] ??= {};
    for (const id of [null, ...savedAccounts(kind).map(a => a.id)]) {
      // 읽지 못하면 이름은 옛 값으로 두고 stale 로 표시합니다(같은 계정 경고에서 뺌).
      const key = id ?? "default";
      (kind === "claude" ? claudeAccount(id) : kind === "antigravity" ? antigravityAccount(id) : codexAccount(id))
        .then(a => { this.acctInfo[kind][key] = a; cx.notify(); },
          () => { const old = this.acctInfo[kind][key]; if (old) { this.acctInfo[kind][key] = { ...old, stale: true }; cx.notify(); } });
    }
  }

  // 계정 칸의 글입니다: 로그인 기다리는 중 · 계정과 요금제. 실패해도 쓰던 계정이 남으므로 계정을 그대로 적고, 오류는 아래 줄(loginError)에 적습니다.
  loginText(kind, account) {
    if (this.absent(kind)) return "Not installed";
    return this.login[kind]?.cancel ? "Waiting for browser sign-in…" : whoText(account);
  }

  // 로그인 · 계정 바꾸기가 실패했을 때 머리줄 아래에 두는 칸입니다: 받은 글 전체와 닫기 단추. 없으면 null 입니다.
  // Google 이 계정 확인을 요구한 실패(link 가 있거나 글에 verif)는 까닭과 할 일을 먼저 적고, 확인 주소가 있으면 여는 단추를 둡니다.
  loginError(t, kind, where = "") {
    const login = this.login[kind];
    if (!login?.error) return null;
    const verify = kind === "antigravity" && (Boolean(login.link) || /verif/i.test(login.error));
    const button = (id, label, action) => h_flex().id(`${id}-${where}${kind}`).h(20).px(6).flex_none().items_center().rounded(5).cursor_pointer()
      .text_size(10.5).text_color(t.foreground).border_1().border_color(t.border).hover(s => s.bg(t.hover)).on_click((_e, cx) => action(cx)).child(label);
    return v_flex().id(`login-error-${where}${kind}`).px(8).py(6).gap(4).rounded(6).bg(t.raised).text_size(11)
      .child(div().text_color(t.ansi1).child(verify ? "Google asks you to verify this account first" : "Couldn't log in"))
      .when(verify, el => el.child(div().text_color(t.foreground).child(login.link
        ? "Open the verification page, finish it, wait a few minutes, then switch accounts again. Until then the earlier login stays."
        : "Run agy login in a terminal to see how to verify it, wait a few minutes, then switch accounts again. Until then the earlier login stays.")))
      // known 은 Herdr 가 정한 안내 글이라 번역표로 옮깁니다(그 밖의 오류는 받은 글 그대로).
      .child(div().text_color(t.dim).child(login.known ? login.error : raw(login.error)))
      .child(h_flex().gap(6)
        .when(Boolean(login.link), el => el.child(button("login-verify", "Open verification page", cx => cx.open_url(login.link))))
        .child(button("login-dismiss", "Close", cx => { this.login[kind] = null; cx.notify(); })));
  }

  // Antigravity CLI(agy)가 없는 컴퓨터입니다. 머리줄에 설치 안 됨과 설치 안내만 두고, 묶음은 두지 않습니다.
  absent(kind) {
    return kind === "antigravity" && missing(kind);
  }

  // history 는 에이전트 기록 묶음입니다(sectionsOf 의 값). 하나라도 있으면 ⋯ 나 오른쪽 클릭으로 보이고 숨기는 메뉴를 엽니다.
  heading(t, kind, account, divided = false, history = null) {
    const a = AGENTS[kind], login = this.login[kind];
    const text = this.loginText(kind, account);
    const tone = !login?.cancel && account?.none ? t.ansi1 : t.dim;
    const menu = `agent:${kind}`, has = Boolean(history?.items.length);
    const openMenu = cx => { this.menu = menu; this.confirmDelete = null; cx.notify(); };
    const head = h_flex().id(`agent-head-${kind}`).px(12).pt(10).pb(5).gap(6).items_center()
      .when(divided, el => el.mt(8).border_t_1().border_color(t.border).pt(12))
      .on_hover((on, cx) => this.hover(menu, on, cx))
      .when(has, el => el.on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openMenu(cx); }))
      .child(image(a.icon).size(15).flex_none())
      .child(div().flex_none().text_size(12.5).font_semibold().child(brandName(t, a)))
      .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(tone).when(Boolean(text), el => el.child(text)))
      .when(has && (this.hovered === menu || this.menu === menu), el => el.child(this.dots(t, `adots-${kind}`, "Agent menu", openMenu)))
      .when(!this.absent(kind), el => el.child(h_flex().id(`group-add-${kind}`).size(20).flex_none().items_center().justify_center().rounded(5).cursor_pointer().text_color(t.dim)
        .hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip("New group")
        .on_click((_e, cx) => this.askName(`add:${kind}`, "", (name, cx) => this.saveGroups(store => addGroup(store, this.folder, kind, this.baseGroups(kind), name)), cx))
        .child(svg("mods/workspace-chrome/folder-plus.svg").size(13))))
      .children([this.loginLink(t, kind, account)].filter(Boolean));
    return has ? Popup.new(`apop-${kind}`, head).anchor("top_right").when(this.menu === menu, el => el.content(this.historyMenu(t, kind, history, menu))) : head;
  }

  // HERDR 한국어 판: 에이전트 머리줄의 메뉴입니다: 에이전트 기록 보이기 · 숨기기와 그 수, 무엇인지 두 줄.
  historyMenu(t, kind, history, menu) {
    return v_flex().id(`amenu-${kind}`).w(250).p(4).rounded(8).border_1().border_color(t.border).bg(t.popover).text_color(t.foreground)
      .on_mouse_down_out((_e, cx) => { if (this.menu === menu) { this.menu = null; cx.notify(); } })
      .child(h_flex().id(`ahistory-${kind}`).h(28).px(10).gap(8).items_center().rounded(6).cursor_pointer().text_size(12.5)
        .hover(s => s.bg(t.hover)).on_click((_e, cx) => { cx.stop_propagation(); this.showHistory(kind, history.hidden, cx); })
        .child(div().flex_1().min_w(0).truncate().child(history.hidden ? "Show agent history" : "Hide agent history"))
        .child(div().flex_none().text_size(11.5).text_color(t.dim).child(String(history.items.length))))
      .child(v_flex().px(10).pt(2).pb(6).gap(2).text_size(11).text_color(t.dim)
        .child("Work that other chats handed off.").child("Hiding it does not delete any chat."));
  }

  // HERDR 한국어 판: 대화 목록의 에이전트 머리줄 바로 아래에 그 에이전트의 사용량 한도를 막대로 보입니다(계정 · 사용량 · 계정 바꾸기를 한 자리에).
  // 레이아웃이 사용량 칸을 따로 두면(목록에 usage: false) 보이지 않습니다.
  usageRows(t, kind) {
    if (!this.showUsage || !this.usage[kind].length) return [];
    return [this.usageView(t, false, kind)];
  }

  // 묶음 이름을 쓰는 입력 칸입니다(새 묶음 · 이름 바꾸기). Enter 로 저장하고 Esc 나 다른 곳 누르기로 그만둡니다.
  nameInput(id) {
    return h_flex().id(id).h(26).px(8).items_center()
      .on_key_down((e, cx) => { if (e.key === "escape") { cx.stop_propagation(); this.naming = null; cx.notify(); } })
      .child(Input.new(this.naming.state).flex_1().h(22).text_size(11.5));
  }

  // 줄 · 묶음 머리에 마우스를 올리면 나오는 메뉴 단추(⋯)입니다. 오른쪽 클릭과 같은 메뉴를 엽니다.
  dots(t, id, tip, open) {
    return h_flex().id(id).size(20).flex_none().items_center().justify_center().rounded(5).cursor_pointer().text_size(12).text_color(t.dim)
      .hover(s => s.bg(t.selected).text_color(t.foreground)).tooltip(tip)
      .on_click((_e, cx) => { cx.stop_propagation(); open(cx); }).child(raw("⋯"));
  }

  // 묶음 하나입니다(sectionsOf 의 값). 이름이 있는 묶음(named)은 ⋯ 나 오른쪽 클릭으로 이름을 바꾸고 지웁니다. 빈 묶음은 Herdr 에서 만든 것과 기본 묶음(own)만 보입니다.
  group(t, kind, g) {
    const { key, named } = g;
    if (g.hidden) return [];
    const items = g.items.filter(x => !this.gone.has(`${x.kind}:${x.id}`));
    if (!items.length && !g.own) return [];
    if (this.naming?.key === `group:${key}`) return [this.nameInput(`group-${key}`)];
    const closed = this.collapsed.get(key) ?? Boolean(g.collapsed);
    const menu = `group:${key}`;
    const openMenu = cx => { this.menu = menu; this.confirmDelete = null; cx.notify(); };
    const head = h_flex().id(`group-${key}`).h(24).px(12).gap(6).items_center().cursor_pointer().text_size(11.5).text_color(t.dim)
      .hover(s => s.text_color(t.foreground)).on_click((_e, cx) => this.toggle(key, closed, cx))
      .when(Boolean(named), el => el.on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openMenu(cx); }))
      .on_hover((on, cx) => this.hover(menu, on, cx))
      .child(div().w(10).flex_none().child(closed ? "▸" : "▾"))
      .child(div().flex_1().min_w(0).truncate().child(named ? raw(g.name) : g.archived ? "Archived" : g.name ?? "Default group"))
      .when(Boolean(named) && (this.hovered === menu || this.menu === menu), el => el.child(this.dots(t, `gdots-${key}`, "Group menu", openMenu)))
      .child(div().flex_none().child(String(items.length)));
    const top = named ? Popup.new(`gpop-${key}`, head).anchor("top_right").when(this.menu === menu, el => el.content(this.groupMenu(t, kind, g, menu))) : head;
    return [top, ...(closed ? [] : items.map(item => this.row(t, item)))];
  }

  // 묶음의 메뉴입니다. 지우기는 한 번 더 눌러야 지우고, 안의 대화는 지우지 않습니다.
  groupMenu(t, kind, g, menu) {
    const sure = this.confirmDelete === menu;
    const entry = (id, text, action) => h_flex().id(id).h(28).px(10).items_center().rounded(6).cursor_pointer().text_size(12.5)
      .hover(s => s.bg(t.hover)).on_click((_e, cx) => { cx.stop_propagation(); action(cx); }).child(text);
    return v_flex().id(`gmenu-${g.key}`).w(210).p(4).rounded(8).border_1().border_color(t.border).bg(t.popover).text_color(t.foreground)
      .on_mouse_down_out((_e, cx) => { if (this.menu === menu) { this.menu = null; this.confirmDelete = null; cx.notify(); } })
      .child(entry(`grename-${g.key}`, "Rename group", cx => { this.menu = null; this.askName(menu, g.name, (name, cx) => this.renameGroup(kind, g.name, name, cx), cx); }))
      .child(entry(`gdelete-${g.key}`, sure ? "Click again to delete (chats stay)" : "Delete group", cx => {
        if (sure) return this.renameGroup(kind, g.name, null, cx);
        this.confirmDelete = menu;
        cx.notify();
      }).when(sure, el => el.text_color(t.ansi1)));
  }

  hover(key, on, cx) {
    if (on) this.hovered = key;
    else if (this.hovered === key) this.hovered = null;
    cx.notify();
  }

  row(t, item) {
    const key = `${item.kind}:${item.id}`;
    // 이름을 바꾸는 중이면 줄 대신 입력 칸입니다.
    if (this.renaming?.key === key) {
      return h_flex().id(`row-${key}`).h(28).mx(4).px(4).items_center()
        .on_key_down((e, cx) => { if (e.key === "escape") { cx.stop_propagation(); this.cancelRename(cx); } })
        .child(Input.new(this.renaming.state).flex_1().h(24).text_size(12.5));
    }
    const title = this.titles.get(key) ?? item.title;
    const here = openInHerdr().get(key);
    // HERDR 한국어 판: 탭 없이 도는 Herdr 중계는 터미널이 아니라 "Herdr(탭 없음)" 로 보이고, 누르면 새 탭이 다시 붙습니다(sessions.js 의 orphanRelay).
    const orphan = here ? null : orphanRelay(item, this.relays);
    const elsewhere = item.kind === "claude" && !orphan ? this.live.get(item.id) : null;
    const status = here ? this.relays.get(here.name) ?? "idle" : orphan ? this.relays.get(orphan.info.name) ?? "idle" : elsewhere?.status ?? null;
    // Herdr 탭과 VS Code · 터미널에 함께 열려 있으면 둘 다 표시합니다.
    const places = [here ? "Tab" : null, orphan ? "Herdr (no tab)" : null, elsewhere?.where ?? null].filter(Boolean);
    const hovered = this.hovered === key;
    const beside = hovered && (!here || away(here));
    const openMenu = cx => {
      this.menu = key;
      this.confirmDelete = null;
      cx.notify();
      cx.spawn(async cx => { await checkTargets(); cx.notify(); });
    };
    const row = h_flex().id(`row-${key}`).h(28).mx(4).px(8).gap(8).items_center().rounded(6).cursor_pointer()
      .hover(s => s.bg(t.hover)).when(this.menu === key, el => el.bg(t.hover))
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        openMenu(cx);
      })
      .on_hover((on, cx) => this.hover(key, on, cx))
      .on_click((_e, _cx) => this.open(item, false))
      .child(div().w(12).flex_none().text_size(11).text_color(status === "blocked" ? t.accent : status === "working" ? t.foreground : t.done ?? t.dim)
        .child(DOT[status] ?? ""))
      .child(div().flex_1().min_w(0).truncate().when(Boolean(item.unread), el => el.font_medium()).child(raw(title)))
      // HERDR 한국어 판: 마우스를 올리면 위치 표시 · 시각 자리에 옆에 열기 · 메뉴(⋯) 단추를 겹쳐 띄웁니다.
      // 위치 표시 · 시각은 자리를 둔 채 숨겨 제목 폭이 바뀌지 않게 합니다(단추가 더 넓으면 제목 끝 위에 겹침).
      .child(h_flex().relative().h(20).flex_none().gap(8).items_center()
        .children(places.map(where => div().flex_none().px(5).rounded(4).border_1().when(hovered, el => el.opacity(0))
          .border_color(places.length > 1 ? t.accent : t.border).text_size(10.5).text_color(places.length > 1 ? t.accent : t.dim).child(where)))
        .child(div().flex_none().text_size(11).text_color(t.dim).when(hovered, el => el.opacity(0)).child(when(item.at)))
        .when(hovered, el => el.child(h_flex().absolute().right(0).top(0).h(20).items_center().rounded(5).bg(t.hover)
          .when(beside, el => el.child(h_flex().id(`beside-${key}`).h(20).px(6).items_center().rounded(5).text_size(11).text_color(t.dim)
            .hover(s => s.bg(t.selected).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); this.open(item, true); })
            .child(here ? "Move beside" : "Open beside")))
          .child(this.dots(t, `dots-${key}`, "Chat menu", openMenu)))));
    // HERDR 한국어 판: 오른쪽 클릭하면 줄 아래에 메뉴(이름 바꾸기 · 옆에 열기 · 다른 에이전트로 이어 하기)가 열립니다.
    return Popup.new(`row-menu-${key}`, row).anchor("top_right").when(this.menu === key, el => el.content(this.menuView(t, item, key, title)));
  }

  // 에이전트 하나의 줄들입니다: 머리줄 → 사용량 → (새 묶음 이름 칸) → 묶음들.
  agentRows(t, kind, divided) {
    if (this.absent(kind)) return [this.heading(t, kind, null, divided)];
    const failed = this.loginError(t, kind), groups = this.sectionsOf(kind);
    const rows = [this.heading(t, kind, this.accounts[kind], divided, groups.find(g => g.delegated)), ...(failed ? [div().px(12).pb(6).child(failed)] : []), ...this.usageRows(t, kind)];
    if (this.naming?.key === `add:${kind}`) rows.push(this.nameInput(`group-new-${kind}`));
    // 읽지 못해 앞서 읽은 목록이면 알립니다. macOS 는 폴더 접근을 묻는 창에 답하기 전까지 읽지 못하는 일이 많아 같이 적습니다.
    if (this.failed[kind]) {
      const line = text => div().px(12).py(2).text_size(11.5).text_color(t.dim).child(text);
      rows.push(line("Could not read this list. Showing the last one."));
      if (window()?.platform === "macos") rows.push(line("If macOS is asking for folder access, click Allow."));
    }
    if (kind === "antigravity" && this.antigravity === null) return [...rows, div().px(12).py(4).text_size(11.5).text_color(t.dim).child("Loading…")];
    return [...rows, ...groups.flatMap(g => this.group(t, kind, g))];
  }
}

// HERDR 한국어 판: 켜기 · 끄기 스위치입니다(설정 화면 defaults/frame/settings/ui.js 의 toggle 과 같은 모양, 조금 작게). 누르기는 줄이 받습니다.
function toggleView(t, id, on) {
  return div().id(id).flex_none().w(30).h(16).rounded_full().p(2).flex().bg(on ? t.accent : t.border).when(on, el => el.justify_end())
    .child(div().size(12).rounded_full().bg(on ? t.accent_foreground : "#ffffff"));
}

// 요금제 · 계정 한 줄입니다(main.js 의 계정을 옮긴 알림도 씀). 좁으면 뒤가 잘리므로, 짧고 자주 보는 요금제를 앞에 둡니다. 아직 못 읽었거나 읽기에 실패했으면 null 입니다.
export function whoText(account) {
  return !account ? null
    : account.none ? "Not logged in"
    : account.failed ? null
    : !account.email && account.plan === "API key" ? "API key"
    // 조각마다 raw 를 붙입니다. 번역표는 " · " 로 나눈 조각도 따로 찾아, 요금제 Max 가 "최대" 로 바뀌었습니다.
    : [account.plan, account.email].filter(Boolean).map(raw).join(" · ");
}

// 옆에 열 창입니다: 초점이 있는 창, 없으면 지금 탭의 첫 창입니다. 빈 스페이스면 null(새 탭으로 엽니다).
function besideOf() {
  const now = focused();
  if (!now?.tab) return null;
  return now.pane ?? panes().find(x => x.tab === now.tab)?.pane ?? null;
}

// Herdr 의 다른 탭에 열려 있으면 true 입니다.
function away(here) {
  const tab = panes().find(x => x.pane === here.pane)?.tab;
  return Boolean(tab) && tab !== focused()?.tab;
}

// 레이아웃에서 사용량 칸(chat mod, props {panel: "usage"})이 든 칸의 id 입니다.
function usageNode(n) {
  if (!n || typeof n !== "object") return null;
  const c = n.content;
  if (c?.mod === "chat" && c.props?.panel === "usage") return n.id ?? null;
  for (const child of n.children ?? []) {
    const found = usageNode(child);
    if (found) return found;
  }
  return null;
}

// 레이아웃의 사이드바 칸입니다(폭으로 접혔는지 봅니다).
function sidebarNode(n) {
  if (!n || typeof n !== "object") return null;
  if (n.id === "sidebar") return n;
  for (const child of n.children ?? []) {
    const found = sidebarNode(child);
    if (found) return found;
  }
  return null;
}

// 레이아웃에서 id 로 칸을 찾습니다.
function findId(n, id) {
  if (!n || typeof n !== "object") return null;
  if (n.id === id) return n;
  for (const child of n.children ?? []) {
    const found = findId(child, id);
    if (found) return found;
  }
  return null;
}
