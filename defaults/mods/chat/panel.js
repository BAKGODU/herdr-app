// HERDR 한국어 판: 오른쪽 패널의 대화 목록입니다(레이아웃 panel-body 의 sessions, props {panel: "sessions"}).
// 지금 스페이스 폴더의 Claude 세션 · Codex 스레드를 묶음별로 보이고, 누르면 그 대화의 탭으로 갑니다.
// Claude 묶음 · 보관은 VS Code Claude 확장이 둔 것을 그대로 읽기만 합니다.
import { div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, run, openOverlay, layout, home, focused, panes } from "herdr";
import { when, raw } from "./common.js";
import { saved, markMoving } from "./relay.js";
import { claudeSessions, vscodeClaude, claudeElsewhere, codexSessions, openInHerdr, relayStatus, claudeAccount, codexAccount } from "./sessions.js";

// 목록은 30초, 상태(점)는 4초마다 다시 읽습니다. 패널이 보일 때만 읽습니다.
const LIST_MS = 30000;
const STATUS_MS = 4000;
const DOT = { working: "⋯", blocked: "●", done: "✓", idle: "", error: "✗" };

export class SessionPanel {
  constructor(view, cx) {
    this.view = view;
    this.folder = null;
    this.claude = null;
    this.codex = null;
    this.live = new Map();
    this.relays = new Map();
    this.collapsed = new Map();
    this.hovered = null;
    this.listAt = 0;
    // 로그인한 계정입니다. 처음과 ↻ 를 눌렀을 때만 읽습니다.
    this.accounts = { claude: null, codex: null };
    this.accountsAt = 0;
    cx.spawn(async cx => {
      for (;;) {
        if (this.shown()) await this.refresh(cx).catch(() => {});
        await cx.sleep(STATUS_MS);
      }
    });
  }

  // 오른쪽 패널이 열려 있고 이 목록이 골라져 있을 때입니다.
  shown() {
    const find = (n, id) => (!n || typeof n !== "object" ? null : n.id === id ? n : (n.children ?? []).reduce((a, c) => a ?? find(c, id), null));
    const L = layout();
    const panel = find(L, "panel"), body = find(L, "panel-body");
    return Boolean(panel && !panel.hidden && body?.active === "sessions");
  }

  space() {
    return spaces().find(s => s.active) ?? null;
  }

  // 계정은 목록과 따로 읽어, 느리거나 실패해도 목록을 막지 않습니다.
  accountsLater(cx) {
    this.accountsAt = Date.now();
    claudeAccount().then(a => { this.accounts.claude = a; cx.notify(); }, () => { this.accounts.claude = { failed: true }; cx.notify(); });
    codexAccount().then(a => { this.accounts.codex = a; cx.notify(); }, () => { this.accounts.codex = { failed: true }; cx.notify(); });
  }

  async refresh(cx, force = false) {
    if (force || !this.accountsAt) this.accountsLater(cx);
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

  // Herdr 에서 열려 있으면 그 탭으로 가고, 아니면 새 탭(beside 면 지금 창 옆)에 엽니다.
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

  toggle(key, cx) {
    this.collapsed.set(key, !this.collapsed.get(key));
    cx.notify();
  }

  // ---- 그리기 ----

  render(t) {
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
      .child(v_flex().id("chat-sessions-list").flex_1().min_h(0).overflow_y_scrollbar().py(4).children(rows));
  }

  // 머리줄 오른쪽에 그 에이전트가 쓰는 계정과 요금제를 적습니다.
  heading(t, icon, text, account) {
    const who = !account ? null
      : account.none ? "Not logged in"
      : account.failed ? null
      : !account.email && account.plan === "API key" ? "API key"
      : raw([account.email, account.plan].filter(Boolean).join(" · "));
    return h_flex().px(12).pt(10).pb(4).gap(6).items_center()
      .child(image(icon).size(13).flex_none())
      .child(div().flex_none().text_size(11.5).font_medium().text_color(t.dim).child(text))
      .when(Boolean(who), el => el.child(div().flex_1()).child(div().min_w(0).truncate().text_size(10.5)
        .text_color(account?.none ? t.ansi1 : t.dim).child(who)));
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
    const here = openInHerdr().get(key);
    const elsewhere = item.kind === "claude" ? this.live.get(item.id) : null;
    const status = here ? this.relays.get(here.name) ?? "idle" : elsewhere?.status ?? null;
    // Herdr 탭과 VS Code · 터미널에 함께 열려 있으면 둘 다 표시합니다.
    const places = [here ? "Tab" : null, elsewhere?.where ?? null].filter(Boolean);
    const hovered = this.hovered === key;
    return h_flex().id(`row-${key}`).h(28).mx(4).px(8).gap(8).items_center().rounded(6).cursor_pointer()
      .hover(s => s.bg(t.hover))
      .on_hover((on, cx) => {
        if (on) this.hovered = key;
        else if (this.hovered === key) this.hovered = null;
        cx.notify();
      })
      .on_click((_e, _cx) => this.open(item, false))
      .child(div().w(12).flex_none().text_size(11).text_color(status === "blocked" ? t.accent : status === "working" ? t.foreground : t.done ?? t.dim)
        .child(DOT[status] ?? ""))
      .child(div().flex_1().min_w(0).truncate().when(Boolean(item.unread), el => el.font_medium()).child(raw(item.title)))
      .when(!hovered, el => el.children(places.map(where => div().flex_none().px(5).rounded(4).border_1()
        .border_color(places.length > 1 ? t.accent : t.border).text_size(10.5).text_color(places.length > 1 ? t.accent : t.dim).child(where))))
      .when(!hovered, el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(when(item.at))))
      .when(hovered && (!here || away(here)), el => el.child(h_flex().id(`beside-${key}`).h(20).px(6).items_center().rounded(5).flex_none()
        .text_size(11).text_color(t.dim).hover(s => s.bg(t.selected).text_color(t.foreground))
        .on_click((_e, cx) => { cx.stop_propagation(); this.open(item, true); })
        .child(here ? "Move beside" : "Open beside")));
  }

  claudeRows(t) {
    const { vs, list } = this.claude;
    const byId = new Map(list.map(x => [x.id, { ...x, unread: vs.unread.includes(x.id) }]));
    const hidden = new Set(vs.hidden);
    const grouped = new Set();
    const rows = [this.heading(t, "icons/claude.svg", "Claude", this.accounts.claude)];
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
    const rows = [this.heading(t, "icons/codex.svg", "Codex", this.accounts.codex)];
    const live = threads.filter(x => !x.archived);
    rows.push(...this.group(t, "codex-pinned", "Pinned", live.filter(x => x.pinned), false));
    for (const s of sections) rows.push(...this.group(t, `codex-${s.id}`, s.name, live.filter(x => !x.pinned && x.section === s.id), false, true));
    rows.push(...this.group(t, "codex-ungrouped", "Ungrouped", live.filter(x => !x.pinned && !sections.some(s => s.id === x.section)), false));
    rows.push(...this.group(t, "codex-archived", "Archived", threads.filter(x => x.archived), true));
    if (rows.length === 1) rows.push(div().px(12).py(4).text_size(11.5).text_color(t.dim).child("No previous conversations in this folder"));
    return rows;
  }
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
