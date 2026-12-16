// HERDR 한국어 판: 대화 목록입니다(레이아웃 panel-body 의 sessions, props {panel: "sessions"}).
// 지금 스페이스 폴더의 Claude 세션 · Codex 스레드를 묶음별로 보이고, 누르면 그 대화의 탭으로 갑니다.
// Claude 묶음 · 보관은 VS Code Claude 확장이 둔 것을 그대로 읽기만 합니다.
// 같은 클래스가 왼쪽 메뉴의 사용량 칸(props {panel: "usage"})도 그립니다. 사용량 칸이 따로 있는 레이아웃은 목록에 {usage: false} 를 줍니다.
import { div, image } from "gpui-kit";
import { v_flex, h_flex, Popup, InputState, Input } from "gpui-base";
import { spaces, run, openOverlay, layout, home, focused, panes, setShared, shared, settings } from "herdr";
import { when, raw } from "./common.js";
import { saved, markMoving } from "./relay.js";
import { coreReady } from "./roster.js";
import { claudeSessions, vscodeClaude, claudeElsewhere, codexSessions, openInHerdr, relayStatus, claudeAccount, codexAccount, claudeUsage, claudeLogin, codexLogin, renameClaude, renameCodex, chatTargets, checkTargets, handOff, CONTINUE_IN } from "./sessions.js";

// 목록은 30초, 상태(점)는 4초마다 다시 읽습니다. 패널이 보일 때만 읽습니다.
const LIST_MS = 30000;
const STATUS_MS = 4000;
// 계정 · 사용량은 처음, ↻, 그리고 패널이 보이는 동안 5분마다 읽습니다.
const ACCOUNT_MS = 300000;
// 목록 · 사용량 칸이 같이 보일 때 계정을 두 번 읽지 않게, 읽은 값을 여기 둡니다: { at, accounts, usage }.
const ACCOUNTS = "chat.accounts";
const DOT = { working: "⋯", blocked: "●", done: "✓", idle: "", error: "✗" };
// 에이전트마다 이름 · 아이콘 · 색입니다. 색은 아이콘의 색(Claude 주황, Codex 파랑)이고, 두 에이전트를 한눈에 가르려고 씁니다.
const AGENTS = {
  claude: { name: "Claude", icon: "icons/claude.svg", color: "#D97757" },
  codex: { name: "Codex", icon: "icons/codex.svg", color: "#7A9DFF" },
};

export class SessionPanel {
  constructor(view, cx, options = {}) {
    this.view = view;
    // "sessions"(대화 목록) 또는 "usage"(사용량 칸)입니다. 목록의 usage: false 는 맨 아래 사용량 카드를 빼라는 뜻입니다.
    this.kind = options.panel === "usage" ? "usage" : "sessions";
    this.showUsage = options.usage !== false;
    this.folder = null;
    this.claude = null;
    this.codex = null;
    this.live = new Map();
    this.relays = new Map();
    this.collapsed = new Map();
    this.hovered = null;
    this.listAt = 0;
    // 로그인한 계정과 사용량 한도입니다. 읽는 중에는 다시 읽지 않습니다.
    this.accounts = { claude: null, codex: null };
    this.usage = { claude: [], codex: [] };
    this.accountsAt = 0;
    this.reading = 0;
    // 계정 바꾸기입니다: 에이전트 → { cancel } (브라우저 로그인을 기다리는 중) 또는 { error }(실패, 잠깐 보입니다).
    this.login = { claude: null, codex: null };
    // 오른쪽 클릭 메뉴가 열린 줄, 이름을 바꾸는 중인 줄({ key, item, state }), 저장 중인 새 이름(줄 → 이름), 잠깐 보이는 알림입니다.
    this.menu = null;
    this.renaming = null;
    this.titles = new Map();
    this.notice = null;
    cx.spawn(async cx => {
      for (;;) {
        if (this.shown()) {
          if (this.kind === "usage") this.usageTick(cx);
          else await this.refresh(cx).catch(() => {});
        }
        await cx.sleep(STATUS_MS);
      }
    });
  }

  // 사용량 칸은 목록을 읽지 않고 계정 · 사용량만 읽습니다. 목록 쪽이 더 새로 읽었으면(계정 바꾸기 등) 그 값으로 바꿉니다.
  usageTick(cx) {
    const kept = shared(ACCOUNTS);
    if (!this.reading && kept && kept.at > this.accountsAt) {
      this.accountsAt = kept.at;
      this.accounts = { ...kept.accounts };
      this.usage = { ...kept.usage };
      cx.notify();
    }
    if (Date.now() - this.accountsAt > ACCOUNT_MS) this.accountsLater(cx);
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

  // 계정은 목록과 따로 읽어, 느리거나 실패해도 목록을 막지 않습니다.
  accountsLater(cx, again = false) {
    if (this.reading && !again) return;
    this.accountsAt = Date.now();
    // 다른 칸(목록 · 사용량)이 방금 읽은 값이 있으면 그것을 씁니다. ↻ · 계정 바꾸기(again)는 늘 새로 읽습니다.
    const kept = shared(ACCOUNTS);
    if (!again && kept && Date.now() - kept.at < ACCOUNT_MS) {
      this.accounts = { ...kept.accounts };
      this.usage = { ...kept.usage };
      cx.notify();
      return;
    }
    this.reading += 3;
    const end = () => {
      if (--this.reading === 0) setShared(ACCOUNTS, { at: Date.now(), accounts: this.accounts, usage: this.usage });
      cx.notify();
    };
    claudeAccount().then(a => { this.accounts.claude = a; }, () => { this.accounts.claude = { failed: true }; }).then(end);
    claudeUsage().then(u => { this.usage.claude = u; }, () => {}).then(end);
    codexAccount().then(a => { this.accounts.codex = a; this.usage.codex = a.usage ?? []; }, () => { this.accounts.codex = { failed: true }; }).then(end);
  }

  // 계정을 바꿉니다. 로그아웃하지 않고 브라우저에서 새로 로그인해 덮어쓰므로, 취소하면 지금 계정이 남습니다.
  // 이미 열린 대화는 시작할 때의 로그인으로 돌 수 있어, 새 계정은 새 대화부터 확실합니다.
  switchAccount(kind, cx) {
    if (this.login[kind]?.cancel) return;
    cx.spawn(async cx => {
      const flow = kind === "claude" ? claudeLogin() : codexLogin(url => cx.open_url(url));
      const mine = { cancel: flow.cancel };
      this.login[kind] = mine;
      cx.notify();
      const r = await flow.done.catch(e => ({ ok: false, error: e?.message ?? String(e) }));
      if (this.login[kind] !== mine) return;
      this.login[kind] = r.error ? { error: r.error } : null;
      if (r.ok) this.accountsLater(cx, true);
      cx.notify();
      if (r.error) {
        await cx.sleep(8000);
        if (this.login[kind]?.error === r.error) {
          this.login[kind] = null;
          cx.notify();
        }
      }
    });
  }

  cancelLogin(kind, cx) {
    this.login[kind]?.cancel?.();
    this.login[kind] = null;
    cx.notify();
  }

  async refresh(cx, force = false) {
    if (force || Date.now() - this.accountsAt > ACCOUNT_MS) this.accountsLater(cx);
    const folder = this.space()?.folder ?? home();
    const stale = force || folder !== this.folder || Date.now() - this.listAt > LIST_MS;
    if (stale) {
      this.folder = folder;
      this.listAt = Date.now();
      const vs = await vscodeClaude(folder);
      const [claude, codex] = await Promise.all([
        claudeSessions(folder, vs.groups.flatMap(g => g.sessionIds ?? [])).catch(() => []),
        codexSessions(folder).catch(() => ({ threads: [], sections: [] })),
      ]);
      this.claude = { vs, list: claude };
      this.codex = codex;
    }
    const [live, relays] = await Promise.all([claudeElsewhere(), relayStatus()]);
    this.live = live;
    this.relays = relays;
    cx.notify();
  }

  // ---- 누르면 ----

  props(item) {
    return { agent: item.kind, folder: this.folder, resume: item.id, title: item.title };
  }

  // Herdr 에서 열려 있으면 그 탭으로 가고, 아니면 지금 묶음의 새 탭(beside 면 지금 창 옆)에 엽니다.
  // 다른 탭에 열린 대화를 beside 로 열면 그 창을 지금 창 옆으로 옮깁니다.
  // 옆에 열 때는 VS Code 의 옆에 열기처럼 그 줄의 창 너비를 같게 맞춥니다(pane.split even).
  // 다른 곳(VS Code · 터미널)에서 열린 Claude 세션은 묻고 엽니다.
  open(item, beside) {
    const here = openInHerdr().get(`${item.kind}:${item.id}`);
    const target = beside ? besideOf() : null;
    if (here) {
      if (target && away(here)) this.move(item, here, target);
      else run("pane.focus", { pane: here.pane });
      return;
    }
    const command = target
      ? { name: "pane.split", args: { pane: target, direction: "right", mod: "chat", even: true, props: this.props(item) } }
      : { name: "tab.new", args: { mod: "chat", name: item.title, props: this.props(item) } };
    const elsewhere = item.kind === "claude" ? this.live.get(item.id) : null;
    if (elsewhere) {
      openOverlay({ mod: "confirm", kind: "dialog", width: 420, height: 190, props: {
        title: `Open a chat that is open in ${elsewhere.where}?`,
        detail: "Questions and answers can mix if the same conversation continues in two places.\nWe recommend using it in only one place.",
        command,
      } });
      return;
    }
    run(command.name, command.args);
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
    run("pane.close", { pane: here.pane });
    run("pane.split", { pane: target, direction: "right", mod: "chat", even: true, props: { ...this.props(item), attach: info } });
  }

  fresh(agent) {
    const name = agent === "codex" ? "Codex" : "Claude";
    run("tab.new", { mod: "chat", name, props: { agent, folder: this.folder } });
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

  // 새 이름을 줄에 바로 보이고, Claude 는 세션 기록에 · Codex 는 app-server 로 저장합니다. 열린 대화 탭은 chat.renamed 를 보고 제목을 바꿉니다(main.js).
  finishRename(cx) {
    const r = this.renaming;
    if (!r) return;
    this.renaming = null;
    const name = r.state.value().trim();
    if (!name || name === r.title) return cx.notify();
    const { item, key } = r;
    this.titles.set(key, name);
    cx.notify();
    cx.spawn(async cx => {
      try {
        if (item.kind === "claude") await renameClaude(this.folder, item.id, name);
        else await renameCodex(item.id, name);
        setShared("chat.renamed", { key, title: name, at: Date.now() });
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
    return v_flex().id(`menu-${key}`).w(180).p(4).rounded(8).border_1().border_color(t.border).bg(t.popover).text_color(t.foreground)
      .on_mouse_down_out((_e, cx) => { if (this.menu === key) { this.menu = null; cx.notify(); } })
      .child(entry(`menu-rename-${key}`, "Rename", cx => this.startRename(item, key, title, cx)))
      .child(entry(`menu-open-${key}`, "Open chat", cx => { this.menu = null; this.open(item, false); cx.notify(); }))
      .child(entry(`menu-duplicate-${key}`, "Duplicate", cx => this.duplicate(item, cx)))
      .children(chatTargets(item.kind).map(k => entry(`menu-handoff-${k}-${key}`, CONTINUE_IN[k], cx => this.handOff(item, k, cx))));
  }

  // HERDR 한국어 판: 오른쪽 클릭 메뉴의 복제입니다. 같은 기록을 가진 새 대화(Claude --fork-session · Codex thread/fork)를
  // 지금 묶음의 새 탭으로 엽니다. 원래 대화는 그대로 두고, 이어 쓰면 두 대화가 따로 갈라집니다.
  duplicate(item, cx) {
    this.menu = null;
    run("tab.new", { mod: "chat", name: item.title, props: { ...this.props(item), fork: true } });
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

  toggle(key, cx) {
    this.collapsed.set(key, !this.collapsed.get(key));
    cx.notify();
  }

  // ---- 그리기 ----

  render(t) {
    if (this.kind === "usage") return this.usageBox(t);
    const rows = [];
    if (this.claude === null) {
      rows.push(div().px(12).py(10).text_size(12).text_color(t.dim).child("Loading…"));
    } else {
      rows.push(...this.claudeRows(t), ...this.codexRows(t));
    }
    const button = (id, label, action) => h_flex().id(id).h(24).px(8).items_center().rounded(6).flex_none().cursor_pointer()
      .text_size(11.5).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => action(cx)).child(label);
    return v_flex().id("chat-sessions").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12.5)
      .child(h_flex().h(36).px(10).gap(4).items_center().flex_none().border_b_1().border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(raw((this.folder ?? "").replace(home(), "~"))))
        .child(button("new-claude", "+ Claude", () => this.fresh("claude")))
        .child(button("new-codex", "+ Codex", () => this.fresh("codex")))
        .child(button("reload", "↻", cx => this.refresh(cx, true))))
      .when(Boolean(this.notice), el => el.child(div().px(12).py(6).flex_none().text_size(11.5).text_color(t.ansi1).child(this.notice)))
      .child(v_flex().id("chat-sessions-list").flex_1().min_h(0).overflow_y_scrollbar().py(4).children(rows))
      .when(this.showUsage && this.usage.claude.length + this.usage.codex.length > 0, el => el.child(this.usageView(t)));
  }

  // 왼쪽 메뉴의 사용량 칸입니다. 카드 높이에 맞춰 이 칸의 높이를 바꾸고(layout.resize), 읽은 값이 없으면 높이 0 으로 둡니다.
  usageBox(t) {
    // 사이드바를 접은 동안(폭 160 미만, sheet-side 의 접힌 모양)에는 카드가 잘리므로 숨깁니다.
    const L = layout();
    const width = sidebarNode(L)?.size?.px;
    const folded = typeof width === "number" && width < 160;
    const has = !folded && this.usage.claude.length + this.usage.codex.length > 0;
    return (has ? this.usageView(t).w_full() : div().w_full().h(0)).on_size_change(({ height }) => {
      const px = Math.ceil(height / (Number(settings().zoom) || 1));
      const id = usageNode(L);
      if (!id || px === this.fitted) return;
      this.fitted = px;
      run("layout.resize", { id, px });
    });
  }

  // 맨 아래에 에이전트마다 사용량 한도를 막대로 보입니다(쓴 비율과 초기화 시각).
  usageView(t) {
    const pad = n => String(n).padStart(2, "0");
    const stamp = ms => {
      const d = new Date(ms);
      return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };
    const limit = (key, l, base) => {
      const pct = Math.max(0, Math.min(100, Math.round(l.percent)));
      const color = pct >= 90 ? t.ansi1 : pct >= 75 ? t.ansi3 : base;
      return v_flex().id(`usage-${key}`).gap(3)
        .child(h_flex().gap(6).items_center().text_size(11)
          .child(div().flex_none().text_color(t.dim).child(l.label))
          .child(div().flex_1())
          .when(Boolean(l.resets), el => el.child(div().min_w(0).truncate().text_size(10.5).text_color(t.dim).child(`Resets ${stamp(l.resets)}`)))
          .child(div().flex_none().font_medium().child(`${pct}%`)))
        .child(div().w_full().h(4).rounded(2).bg(t.border).overflow_hidden().child(div().h_full().w(`${Math.max(1, pct)}%`).bg(color)));
    };
    // 에이전트마다 칸을 나누고, 머리에 이름(에이전트 색)과 그 한도를 쓰는 계정 · 요금제를 적습니다.
    const card = kind => {
      const a = AGENTS[kind], who = whoText(this.accounts[kind]);
      return v_flex().id(`usage-${kind}`).px(10).py(8).gap(6).rounded(8).border_1().border_color(t.border).bg(t.background)
        .child(h_flex().gap(6).items_center()
          .child(image(a.icon).size(14).flex_none())
          .child(div().flex_none().text_size(12).font_semibold().text_color(a.color).child(a.name))
          .when(Boolean(who), el => el.child(div().flex_1()).child(div().min_w(0).truncate().text_size(10.5).text_color(t.dim).child(who))))
        .children(this.usage[kind].map((l, i) => limit(`${kind}-${i}`, l, a.color)));
    };
    return v_flex().id("chat-usage").flex_none().px(10).pt(8).pb(10).gap(8).border_t_1().border_color(t.border).bg(t.chrome)
      .child(div().px(2).text_size(11).text_color(t.dim).child("Usage"))
      .children(["claude", "codex"].filter(kind => this.usage[kind].length).map(card));
  }

  // 에이전트 묶음의 머리줄입니다. 이름은 에이전트 색으로 적고, 오른쪽에 쓰는 계정과 요금제를 적습니다.
  // 둘째 묶음(Codex)은 위에 선을 그어 앞 묶음과 나눕니다.
  // 오른쪽 끝에는 계정 바꾸기(로그인 안 됐으면 로그인) 단추를 두고, 브라우저 로그인을 기다리는 동안은 취소 단추를 둡니다.
  heading(t, kind, account, divided = false) {
    const a = AGENTS[kind], who = whoText(account), login = this.login[kind];
    const text = login?.cancel ? "Waiting for browser sign-in…" : login?.error ? raw(login.error) : who;
    const tone = login?.error || (!login && account?.none) ? t.ansi1 : t.dim;
    const link = (id, label, action) => h_flex().id(id).h(20).px(6).flex_none().items_center().rounded(5).cursor_pointer()
      .text_size(10.5).text_color(t.dim).border_1().border_color(t.border).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => action(cx)).child(label);
    return h_flex().px(12).pt(10).pb(5).gap(6).items_center()
      .when(divided, el => el.mt(8).border_t_1().border_color(t.border).pt(12))
      .child(image(a.icon).size(15).flex_none())
      .child(div().flex_none().text_size(12.5).font_semibold().text_color(a.color).child(a.name))
      .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(tone).when(Boolean(text), el => el.child(text)))
      .child(login?.cancel ? link(`login-cancel-${kind}`, "Cancel", cx => this.cancelLogin(kind, cx))
        : link(`login-${kind}`, account?.none ? "Log in" : "Switch account", cx => this.switchAccount(kind, cx)));
  }

  group(t, key, label, items, collapsed, raw_label = false) {
    if (!items.length) return [];
    const closed = this.collapsed.get(key) ?? collapsed;
    const head = h_flex().id(`group-${key}`).h(24).px(12).gap(6).items_center().cursor_pointer().text_size(11.5).text_color(t.dim)
      .hover(s => s.text_color(t.foreground)).on_click((_e, cx) => this.toggle(key, cx))
      .child(div().w(10).flex_none().child(closed ? "▸" : "▾"))
      .child(div().flex_1().min_w(0).truncate().child(raw_label ? raw(label) : label))
      .child(div().flex_none().child(String(items.length)));
    return [head, ...(closed ? [] : items.map(item => this.row(t, item)))];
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
    const elsewhere = item.kind === "claude" ? this.live.get(item.id) : null;
    const status = here ? this.relays.get(here.name) ?? "idle" : elsewhere?.status ?? null;
    // Herdr 탭과 VS Code · 터미널에 함께 열려 있으면 둘 다 표시합니다.
    const places = [here ? "Tab" : null, elsewhere?.where ?? null].filter(Boolean);
    const hovered = this.hovered === key;
    const row = h_flex().id(`row-${key}`).h(28).mx(4).px(8).gap(8).items_center().rounded(6).cursor_pointer()
      .hover(s => s.bg(t.hover)).when(this.menu === key, el => el.bg(t.hover))
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        this.menu = key;
        cx.notify();
        cx.spawn(async cx => { await checkTargets(); cx.notify(); });
      })
      .on_hover((on, cx) => {
        if (on) this.hovered = key;
        else if (this.hovered === key) this.hovered = null;
        cx.notify();
      })
      .on_click((_e, _cx) => this.open(item, false))
      .child(div().w(12).flex_none().text_size(11).text_color(status === "blocked" ? t.accent : status === "working" ? t.foreground : t.done ?? t.dim)
        .child(DOT[status] ?? ""))
      .child(div().flex_1().min_w(0).truncate().when(Boolean(item.unread), el => el.font_medium()).child(raw(title)))
      .when(!hovered, el => el.children(places.map(where => div().flex_none().px(5).rounded(4).border_1()
        .border_color(places.length > 1 ? t.accent : t.border).text_size(10.5).text_color(places.length > 1 ? t.accent : t.dim).child(where))))
      .when(!hovered, el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(when(item.at))))
      .when(hovered && (!here || away(here)), el => el.child(h_flex().id(`beside-${key}`).h(20).px(6).items_center().rounded(5).flex_none()
        .text_size(11).text_color(t.dim).hover(s => s.bg(t.selected).text_color(t.foreground))
        .on_click((_e, cx) => { cx.stop_propagation(); this.open(item, true); })
        .child(here ? "Move beside" : "Open beside")));
    // HERDR 한국어 판: 오른쪽 클릭하면 줄 아래에 메뉴(이름 바꾸기 · 옆에 열기 · 다른 에이전트로 이어 하기)가 열립니다.
    return Popup.new(`row-menu-${key}`, row).anchor("top_right").when(this.menu === key, el => el.content(this.menuView(t, item, key, title)));
  }

  claudeRows(t) {
    const { vs, list } = this.claude;
    const byId = new Map(list.map(x => [x.id, { ...x, unread: vs.unread.includes(x.id) }]));
    const hidden = new Set(vs.hidden);
    const grouped = new Set();
    const rows = [this.heading(t, "claude", this.accounts.claude)];
    for (const g of vs.groups) {
      const items = (g.sessionIds ?? []).map(id => byId.get(id)).filter(x => x && !hidden.has(x.id));
      for (const x of items) grouped.add(x.id);
      rows.push(...this.group(t, `claude-${g.id}`, g.name, items, Boolean(g.collapsed), true));
    }
    const rest = list.filter(x => !grouped.has(x.id) && !hidden.has(x.id)).map(x => byId.get(x.id));
    rows.push(...this.group(t, "claude-ungrouped", "Ungrouped", rest, false));
    rows.push(...this.group(t, "claude-archived", "Archived", list.filter(x => hidden.has(x.id)), true));
    if (rows.length === 1) rows.push(div().px(12).py(4).text_size(11.5).text_color(t.dim).child("No previous conversations in this folder"));
    return rows;
  }

  codexRows(t) {
    const { threads, sections } = this.codex ?? { threads: [], sections: [] };
    const rows = [this.heading(t, "codex", this.accounts.codex, true)];
    const live = threads.filter(x => !x.archived);
    rows.push(...this.group(t, "codex-pinned", "Pinned", live.filter(x => x.pinned), false));
    for (const s of sections) rows.push(...this.group(t, `codex-${s.id}`, s.name, live.filter(x => !x.pinned && x.section === s.id), false, true));
    rows.push(...this.group(t, "codex-ungrouped", "Ungrouped", live.filter(x => !x.pinned && !sections.some(s => s.id === x.section)), false));
    rows.push(...this.group(t, "codex-archived", "Archived", threads.filter(x => x.archived), true));
    if (rows.length === 1) rows.push(div().px(12).py(4).text_size(11.5).text_color(t.dim).child("No previous conversations in this folder"));
    return rows;
  }
}

// 계정 · 요금제 한 줄입니다. 아직 못 읽었거나 읽기에 실패했으면 null 입니다.
function whoText(account) {
  return !account ? null
    : account.none ? "Not logged in"
    : account.failed ? null
    : !account.email && account.plan === "API key" ? "API key"
    // 조각마다 raw 를 붙입니다. 번역표는 " · " 로 나눈 조각도 따로 찾아, 요금제 Max 가 "최대" 로 바뀌었습니다.
    : [account.email, account.plan].filter(Boolean).map(raw).join(" · ");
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
