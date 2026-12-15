// HERDR 한국어 판: Claude Code · Codex 를 터미널 화면 대신 VS Code 확장 같은 대화 화면으로 씁니다.
// 탭 하나가 대화 하나입니다. tab.new {mod: "chat", props: {agent: "claude" | "codex", folder}} 로 엽니다.
// 프로그램과는 startProcess 로 한 줄씩 JSON 을 주고받고(claude.js · codex.js), 이 파일은 항목을 그립니다.
import { View, div, image } from "gpui-kit";
import { v_flex, h_flex, TextareaState, Textarea, TextView, ScrollHandle } from "gpui-base";
import { theme, props, panes, spaces, run, systemNotify, settings, checking, home, window, shared, setShared } from "herdr";
import { Claude } from "./claude.js";
import { Codex } from "./codex.js";
import { fence, tail, when, raw, diffLines, tint } from "./common.js";

// 화면에 그리는 마지막 항목 수입니다. 앞 항목은 숨긴 수만 알립니다.
const SHOWN = 300;
// props.task(첫 질문)를 보낸 탭들입니다. 다시 켤 때 레이아웃에서 되살아난 탭이 또 보내지 않게 합니다.
const SENT = "chat.sent-tasks";
// 한 도구 카드에 그리는 diff 줄 수입니다.
const DIFF_LINES = 400;

const MARK = { running: "…", done: "✓", error: "✗", denied: "⊘", stopped: "■" };
const CHOICE = { allow: "Allow", deny: "Deny" };
const PICKED = { allow: "Allowed", session: "Allowed", deny: "Denied", expired: "Not answered" };

export default class Chat extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.tab = mine()?.tab ?? null;
    // 폴더를 안 받았으면(팔레트) 이 탭이 든 스페이스의 폴더를 씁니다.
    const space = spaces().find(s => s.tabs?.some(tb => tb.id === this.tab)) ?? spaces().find(s => s.active);
    this.folder = p.folder || space?.folder || home();
    this.chat = p.agent === "codex" ? new Codex(this.folder, this) : new Claude(this.folder, this);
    this.entries = [];
    this.keys = 0;
    this.busy = false;
    this.started = false;
    this.menu = null;
    this.history = null;
    this.follow = true;
    this.input = TextareaState.new({ placeholder: p.agent === "codex" ? "Ask Codex" : "Ask Claude", submit_on_enter: true });
    this.input.set_auto_grow(1, 12);
    this.input.on("submit", (e, cx) => { if (!e.shift) this.submit(cx); });
    this.inputFocused = true;
    this.input.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });
    this.input.focus();
    cx.timer.after(400, () => this.input.focus());
    this.scroll = ScrollHandle.new();
    this.handle = cx.focus_handle();
    this.title = this.chat.name;
    this.shownTitle = null;
    if (checking()) return;
    // 프로세스는 이 컴퓨터에서만 띄웁니다. 원격 머신의 스페이스에서는 시작하지 않습니다.
    if (space?.machine) {
      this.notice("Chat tabs run on this computer only. Open one in a local space.", "error");
      this.started = true;
      this.remote = true;
      return;
    }
    this.launch(cx, () => this.chat.start(cx));
    // 새 탭의 창 정보는 init 다음에 들어올 수 있어, 자기 탭을 잠시 더 찾은 뒤 이름을 달고 첫 질문을 보냅니다.
    cx.spawn(async cx => {
      for (let i = 0; i < 20 && !this.tab; i++) {
        await cx.sleep(100);
        this.tab = mine()?.tab ?? null;
      }
      this.retitle();
      if (p.task) this.firstTask(String(p.task), cx);
    });
  }

  // tab.new {mod: "chat", props: {agent, task}} 로 열면 준비되는 대로 첫 질문을 보냅니다.
  firstTask(task, cx) {
    const key = `${this.tab}:${task}`;
    const sent = shared(SENT) ?? [];
    if (!this.tab || sent.includes(key)) return;
    setShared(SENT, [...sent, key].slice(-20));
    cx.spawn(async cx => {
      while (!this.started) await cx.sleep(200);
      this.input.set_value(task);
      this.submit(cx);
    });
  }

  async close() {
    this.chat.stop();
  }

  launch(cx, start) {
    try {
      start();
    } catch (e) {
      this.notice(String(e?.message ?? e), "error");
      this.started = true;
      cx.notify();
    }
  }

  // ---- 어댑터가 부르는 것 ----

  add(entry) {
    entry.key = ++this.keys;
    this.entries.push(entry);
    return entry;
  }

  notice(text, tone = "dim") {
    return this.add({ kind: "notice", text, tone });
  }

  ready() {
    this.started = true;
  }

  // 답이 안 온 승인 요청은 턴이 끝나면 닫습니다.
  settle() {
    for (const e of this.entries) if (e.ask && !e.ask.picked) e.ask.picked = "expired";
  }

  ask(tool, choices, reason, label, answer) {
    tool.ask = { choices, reason, label, answer, picked: null };
    tool.open = true;
    this.follow = true;
    this.attention("ask");
  }

  done(summary) {
    this.busy = false;
    if (summary) this.notice(summary, "meta");
    this.attention("done");
  }

  exited(errors, cx) {
    this.busy = false;
    this.started = true;
    this.settle();
    const last = errors.split("\n").slice(-12).join("\n").trim();
    if (last) this.add({ kind: "notice", text: last, tone: "error", raw: true });
    else this.notice(`${this.chat.name} stopped`, "dim");
    this.changed(cx);
  }

  // 스트리밍 줄마다 그리지 않고 40ms 에 한 번 그립니다.
  changed(cx) {
    this.retitle();
    if (this.queued) return;
    this.queued = true;
    cx.timer.after(40, cx => {
      this.queued = false;
      cx.notify();
    });
  }

  // ---- 사람이 하는 것 ----

  submit(cx) {
    const text = this.input.value().trim();
    if (!text || this.busy || this.remote || this.waiting()) return;
    this.input.set_value("");
    this.add({ kind: "user", text });
    this.busy = true;
    this.follow = true;
    this.menu = null;
    this.tab = mine()?.tab ?? this.tab;
    if (this.title === this.chat.name) this.title = `${this.chat.name}: ${short(text)}`;
    this.launch(cx, () => this.chat.send(text, cx));
    this.retitle();
    cx.notify();
  }

  stop(cx) {
    if (!this.busy) return;
    this.chat.interrupt();
    cx.notify();
  }

  answer(tool, choice, cx) {
    if (!tool.ask || tool.ask.picked) return;
    tool.ask.picked = choice;
    tool.ask.answer(choice);
    if (choice === "deny") tool.status = "denied";
    this.retitle();
    this.input.focus();
    cx.notify();
  }

  fresh(cx) {
    this.entries = [];
    this.busy = false;
    this.menu = null;
    this.title = this.chat.name;
    this.retitle();
    this.launch(cx, () => this.chat.fresh(cx));
    this.input.focus();
    cx.notify();
  }

  openMenu(name, cx) {
    this.menu = this.menu === name ? null : name;
    if (this.menu === "history") {
      this.history = null;
      cx.spawn(async cx => {
        try { this.history = await this.chat.history(); }
        catch (e) { this.history = []; this.notice(`history: ${e?.message ?? e}`, "error"); }
        cx.notify();
      });
    }
    cx.notify();
  }

  pick(kind, item, cx) {
    this.menu = null;
    if (kind === "model") this.chat.setModel(item.value);
    else if (kind === "mode") this.chat.setMode(item.value);
    else if (kind === "history") {
      this.chat.stop();
      this.entries = [];
      this.busy = false;
      this.title = `${this.chat.name}: ${short(item.title)}`;
      this.retitle();
      cx.spawn(async cx => {
        try { await this.chat.resume(item.id, cx); }
        catch (e) { this.notice(String(e?.message ?? e), "error"); }
        this.follow = true;
        cx.notify();
      });
    }
    this.input.focus();
    cx.notify();
  }

  key(e, cx) {
    if (e.key !== "escape") return;
    if (this.menu) this.menu = null;
    else if (this.busy) this.chat.interrupt();
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  // ---- 상태 ----

  waiting() {
    return this.entries.some(e => e.ask && !e.ask.picked);
  }

  // 탭 이름 앞에 상태를 붙입니다(승인 대기 ●, 작업 중 ⋯). 창 머리에는 대화 제목을 답니다.
  retitle() {
    if (!this.tab) return;
    const mark = this.waiting() ? "● " : this.busy ? "⋯ " : "";
    const name = `${mark}${this.title}`;
    if (name === this.shownTitle) return;
    this.shownTitle = name;
    run("tab.rename", { id: this.tab, name });
    const pane = panes().find(x => x.tab === this.tab && x.mod === "chat");
    if (pane && pane.name !== this.title) run("pane.rename", { pane: pane.pane, name: this.title });
  }

  // 이 탭을 보고 있지 않을 때만 시스템 알림을 띄웁니다.
  attention(kind) {
    const mine = panes().find(x => x.tab === this.tab && x.mod === "chat");
    if (window()?.active && mine?.focused) return;
    systemNotify({ tag: `chat-${this.tab ?? this.keys}`, title: this.title, body: kind === "ask" ? "Needs your approval" : "Finished" });
  }

  // ---- 그리기 ----

  render() {
    const t = theme();
    const mono = settings().font_family ?? "JetBrains Mono";
    const shown = this.entries.slice(-SHOWN);
    const rows = [];
    if (this.entries.length > shown.length) rows.push(div().text_size(11.5).text_color(t.dim).child(`${this.entries.length - shown.length} earlier items hidden`));
    if (!this.entries.length) rows.push(this.empty(t));
    for (const e of shown) {
      const row = this.entry(e, t, mono);
      if (row) rows.push(row);
    }
    if (this.busy && !this.waiting()) rows.push(div().text_size(12).text_color(t.dim).child("Working…"));
    // 맨 아래를 보고 있었으면 새 줄이 생겨도 맨 아래에 둡니다.
    const off = this.scroll.offset(), view = this.scroll.viewport_size(), all = this.scroll.content_size();
    if (this.follow || off.y + view.height >= all.height - 24) this.scroll.scroll_to_item(rows.length);
    this.follow = false;
    return v_flex().id("chat").track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(13)
      .child(this.header(t))
      .when(this.menu !== null, el => el.child(this.menuView(t)))
      .child(v_flex().id("chat-log").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).px(16).py(12).gap(10)
        .children(rows)
        .child(div().h(1).flex_none()))
      .child(this.composer(t));
  }

  header(t) {
    const model = this.chat.models.find(m => m.value === this.chat.model)?.label ?? this.chat.model;
    const mode = this.chat.modes.find(m => m.value === this.chat.mode)?.label ?? this.chat.mode;
    const chip = (id, text, action) => h_flex().id(id).h(24).px(8).gap(4).items_center().rounded(6).flex_none().cursor_pointer()
      .text_size(11.5).text_color(this.menu === id ? t.foreground : t.dim).when(this.menu === id, el => el.bg(t.selected))
      .hover(s => s.bg(t.hover)).on_click((_e, cx) => action(cx)).child(text);
    return h_flex().h(36).px(10).gap(6).items_center().flex_none().border_b_1().border_color(t.border).bg(t.chrome)
      .child(image(this.chat.icon).size(15).flex_none())
      .child(div().flex_none().text_size(12.5).font_medium().child(this.chat.name))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(raw(this.folder.replace(home(), "~"))))
      .child(chip("model", model, cx => this.openMenu("model", cx)))
      .child(chip("mode", mode, cx => this.openMenu("mode", cx)))
      .child(chip("history", "Previous chats", cx => this.openMenu("history", cx)))
      .child(chip("new", "New chat", cx => this.fresh(cx)));
  }

  menuView(t) {
    const kind = this.menu;
    const items = kind === "model" ? this.chat.models : kind === "mode" ? this.chat.modes : this.history;
    const current = kind === "model" ? this.chat.model : kind === "mode" ? this.chat.mode : null;
    const list = v_flex().id("chat-menu").flex_none().max_h(320).overflow_y_scrollbar().px(6).py(5)
      .border_b_1().border_color(t.border).bg(t.popover).text_size(12.5);
    if (items === null) return list.child(div().px(8).py(5).text_color(t.dim).child("Loading…"));
    if (!items.length) return list.child(div().px(8).py(5).text_color(t.dim).child("No previous conversations in this folder"));
    return list.children(items.map((item, i) => h_flex().id(`menu-${i}`).h(28).px(8).gap(8).items_center().rounded(6).flex_none().cursor_pointer()
      .hover(s => s.bg(t.selected)).on_click((_e, cx) => this.pick(kind, item, cx))
      .child(div().w(12).flex_none().text_color(t.accent).child(item.value !== undefined && item.value === current ? "✓" : ""))
      .child(div().flex_none().max_w(360).truncate().child(kind === "history" ? raw(item.title) : item.label))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(kind === "history" ? when(item.at) : item.description ?? ""))));
  }

  empty(t) {
    const text = this.started ? `Ask ${this.chat.name} about this folder` : `Starting ${this.chat.name}…`;
    return v_flex().pt(40).items_center().gap(6).text_color(t.dim)
      .child(image(this.chat.icon).size(28))
      .child(div().text_size(13).child(text))
      .child(div().text_size(11.5).child(raw(this.folder.replace(home(), "~"))));
  }

  // diff 를 줄마다 색 바탕으로 그립니다(더한 줄 초록, 지운 줄 빨강, 덩어리 머리는 흐리게).
  diff(e, t, mono) {
    const rows = [];
    let left = DIFF_LINES;
    for (const d of e.diffs) {
      if (e.diffs.length > 1) rows.push(div().px(8).py(3).bg(t.raised).text_color(t.dim).child(raw(d.path)));
      const lines = diffLines(d.text);
      for (const l of lines.slice(0, Math.max(0, left))) {
        const bg = l.sign === "+" ? tint(t.ansi2, 0.14) : l.sign === "-" ? tint(t.ansi1, 0.14) : null;
        const color = l.sign === "+" ? t.ansi2 : l.sign === "-" ? t.ansi1 : t.dim;
        rows.push(h_flex().px(8).items_start().when(Boolean(bg), el => el.bg(bg)).when(l.sign === "@", el => el.text_color(t.dim))
          .child(div().w(14).flex_none().text_color(color).child(l.sign === "@" || l.sign === " " ? "" : l.sign))
          .child(div().flex_1().min_w(0).child(raw(l.text))));
      }
      left -= lines.length;
    }
    if (left < 0) rows.push(div().px(8).py(3).text_color(t.dim).child(`${-left} more lines`));
    return v_flex().w_full().py(4).rounded(6).border_1().border_color(t.border).bg(t.background)
      .font_family(mono).text_size(12).children(rows);
  }

  entry(e, t, mono) {
    const md = (id, text) => TextView.markdown(`${id}-${e.key}`, text).selectable().raw_html(false);
    switch (e.kind) {
      case "user":
        return v_flex().w_full().px(11).py(8).rounded(8).bg(t.raised).border_1().border_color(t.border)
          .child(md("u", e.text.replace(/\n/g, "  \n")));
      case "assistant":
        return e.text ? div().w_full().child(md("a", e.text)) : null;
      case "thinking":
        if (!e.text.trim()) return null;
        return v_flex().w_full().gap(4)
          .child(this.toggle(e, t, h_flex().gap(6).items_center().text_size(12).text_color(t.dim)
            .child(div().w(10).child(e.open ? "▾" : "▸")).child(div().child("Thinking"))))
          .when(Boolean(e.open), el => el.child(div().pl(16).text_size(12).text_color(t.dim).child(md("t", e.text))));
      case "tool":
        return this.tool(e, t, mono, md);
      case "notice":
        if (e.raw) return div().w_full().text_color(t.ansi1).child(md("n", fence(e.text)));
        return div().text_size(e.tone === "meta" ? 11 : 12).text_color(e.tone === "error" ? t.ansi1 : t.dim).child(e.text);
    }
    return null;
  }

  toggle(e, t, row) {
    return row.id(`toggle-${e.key}`).cursor_pointer().on_click((_ev, cx) => { e.open = !this.isOpen(e); cx.notify(); });
  }

  isOpen(e) {
    if (e.open !== undefined) return e.open;
    return e.kind === "tool" && !e.quiet && Boolean(e.diffs?.length);
  }

  tool(e, t, mono, md) {
    const open = this.isOpen(e) || Boolean(e.ask && !e.ask.picked);
    const color = { running: t.dim, done: t.done, error: t.ansi1, denied: t.ansi1, stopped: t.dim }[e.status] ?? t.dim;
    const pending = e.ask && !e.ask.picked;
    const out = tail(e.output);
    const body = v_flex().px(10).pb(9).gap(6)
      .when(Boolean(e.diffs?.length), el => el.child(this.diff(e, t, mono)))
      .when(Boolean(e.detail), el => el.child(md("d", e.detail)))
      .when(Boolean(out.text) && !e.quiet, el => el
        .when(out.hidden > 0, el => el.child(div().text_size(11).text_color(t.dim).child(`${out.hidden} earlier lines hidden`)))
        .child(md("o", fence(out.text))))
      .when(Boolean(out.text) && e.quiet, el => el.child(div().text_size(11.5).text_color(t.dim).child(`${out.text.split("\n").length} lines`)));
    return v_flex().w_full().rounded(8).border_1().border_color(pending ? t.accent : t.border).bg(t.surface ?? t.raised)
      .child(this.toggle(e, t, h_flex().h(30).px(10).gap(8).items_center()
        .child(div().w(12).flex_none().text_color(color).child(MARK[e.status] ?? ""))
        .child(div().flex_none().text_size(12.5).font_medium().child(e.verb))
        .child(div().flex_1().min_w(0).truncate().font_family(mono).text_size(12).text_color(t.dim).child(raw(e.target)))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(open ? "▾" : "▸"))))
      .when(open && Boolean(e.detail || out.text || e.diffs?.length), el => el.child(body))
      .when(Boolean(e.ask), el => el.child(this.approval(e, t, md)));
  }

  approval(e, t, md) {
    const a = e.ask;
    const button = (choice, primary) => h_flex().id(`ask-${choice}-${e.key}`).h(28).px(12).items_center().rounded(7).flex_none().cursor_pointer()
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12).font_medium()
      .hover(s => s.opacity(0.88)).on_click((_ev, cx) => this.answer(e, choice, cx)).child(choice === "session" ? a.label : CHOICE[choice]);
    return v_flex().px(10).pb(10).gap(8)
      .when(Boolean(a.reason) && !a.picked, el => el.child(div().text_size(12).text_color(t.dim).child(md("r", a.reason))))
      .child(a.picked
        ? div().text_size(11.5).text_color(a.picked === "deny" ? t.ansi1 : t.dim).child(PICKED[a.picked])
        : h_flex().gap(6).items_center().children(a.choices.map((c, i) => button(c, i === 0))));
  }

  composer(t) {
    const hint = !this.started ? "Starting…"
      : this.waiting() ? "Waiting for your approval"
      : this.busy ? "Working… Esc to stop"
      : "Enter to send, Shift+Enter for a new line";
    const action = this.busy
      ? h_flex().id("chat-stop").h(24).px(10).items_center().rounded(6).cursor_pointer().border_1().border_color(t.input).bg(t.raised)
        .text_size(11.5).text_color(t.foreground).hover(s => s.opacity(0.88)).on_click((_e, cx) => this.stop(cx)).child("Stop")
      : h_flex().id("chat-send").h(24).px(10).items_center().rounded(6).cursor_pointer().bg(t.solid)
        .text_size(11.5).text_color(t.solid_foreground).hover(s => s.opacity(0.88)).on_click((_e, cx) => this.submit(cx)).child("Send");
    return v_flex().flex_none().px(12).pt(8).pb(10).gap(6).border_t_1().border_color(t.border).bg(t.chrome)
      .child(Textarea.new(this.input).w_full().px(10).py(7).rounded(9).border_1()
        .border_color(this.inputFocused ? t.accent : t.input).bg(t.background).text_size(13).text_color(t.foreground))
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(hint))
        .child(action));
  }
}

function short(text) {
  const line = String(text).split("\n").find(l => l.trim())?.trim() ?? "";
  return line.length > 24 ? `${line.slice(0, 24)}…` : line;
}

// 지금 초점이 있는 대화 창입니다. 탭을 새로 열거나 입력할 때는 이 탭의 창입니다.
function mine() {
  return panes().find(x => x.focused && x.mod === "chat");
}
