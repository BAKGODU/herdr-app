// HERDR 한국어 판: Ctrl+Tab 으로 여는 최근 창 목록입니다(VS Code 의 최근 편집기 전환과 같은 방식).
// 최근에 초점을 둔 순서(panes() 의 recent)로 창(그룹 탭)을 늘어놓고, 처음에는 바로 앞에 쓰던 창을 고릅니다.
// Ctrl 을 누른 채 Tab 으로 다음, Shift+Tab 으로 이전(keys.json 의 "mod:tab-switcher" 구역이 next · prev 로 보냄),
// Ctrl 을 떼거나 Enter 를 누르면 그 창으로 갑니다. Esc 는 그대로 닫습니다. ↑↓ · 마우스로도 고릅니다.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { panes, spaces, run, theme, props, closeOverlay, nextCommand, checking } from "herdr";

// 목록에 둘 창입니다: 최근에 쓴 것부터, 쓴 적 없는 창은 뒤에 탭 순서대로.
function recentPanes() {
  const tabs = new Map();
  for (const s of spaces()) for (const t of s.tabs ?? []) tabs.set(t.id, { space: s, tab: t });
  return panes()
    .filter((p) => p.tab && tabs.has(p.tab))
    .map((p, i) => ({ ...p, at: i }))
    .sort((a, b) => (a.recent ?? Infinity) - (b.recent ?? Infinity) || a.at - b.at)
    .map((p) => {
      const { space, tab } = tabs.get(p.tab);
      // 창 · 스페이스 이름은 사람이 붙인 글이라 번역표를 거치지 않게 U+2060 을 앞에 붙입니다.
      // 이름이 없는 터미널은 도는 프로그램 이름(zsh · Claude Code 등)과 폴더 이름으로 부릅니다.
      const folder = p.cwd ? String(p.cwd).replace(/\/+$/, "").split("/").pop() : "";
      const program = p.program?.name ?? null;
      // 대화 창은 앞의 에이전트 이름 대신 아이콘을 답니다(탭 줄 sheet-tabs 와 같음).
      const text = chat => `${chat.mark}${chat.name}`;
      const name = "\u2060" + ((p.chat && text(p.chat)) || p.name || p.title || (p.terminal ? [program ?? "Terminal", folder].filter(Boolean).join(" · ") : p.mod) || p.pane);
      const where = "\u2060" + [space.name, tab.chats?.map(text).join(" | ") ?? tab.name].filter(Boolean).join(" · ");
      return { pane: p.pane, name, where, icon: (p.chat ?? p.program)?.icon ?? null, tint: Boolean(p.program?.tint), detached: Boolean(tab.detached) };
    });
}

export default class TabSwitcher extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.list = checking() ? [] : recentPanes();
    this.at = this.list.length > 1 ? 1 : 0;
    this.done = false;
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "next") this.step(1);
        else if (command === "prev") this.step(-1);
        cx.notify();
      }
    });
  }

  step(by) {
    if (!this.list.length) return;
    this.at = (this.at + by + this.list.length) % this.list.length;
  }

  // 고른 창으로 가고 닫습니다. Ctrl 떼기와 Enter 가 함께 와도 한 번만 갑니다.
  go() {
    if (this.done) return;
    this.done = true;
    const p = this.list[this.at];
    closeOverlay(props().overlay);
    if (p) run("pane.focus", { pane: p.pane });
  }

  render() {
    const t = theme();
    return v_flex()
      .id("tab-switcher")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "enter") this.go();
        else if (e.key === "escape") closeOverlay(props().overlay);
        else if (e.key === "down" || (e.key === "tab" && !e.modifiers.shift)) this.step(1);
        else if (e.key === "up" || (e.key === "tab" && e.modifiers.shift)) this.step(-1);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      // Ctrl 을 떼면 고른 창으로 갑니다(Ctrl+Tab 으로 열었을 때).
      .on_modifiers_changed((e) => { if (!e.modifiers.control && !e.modifiers.platform) this.go(); })
      .size_full()
      .min_h(0)
      .p(6)
      .gap(2)
      .bg(t.popover)
      .text_color(t.foreground)
      .text_size(13)
      .child(div().px(8).py(4).text_size(11).text_color(t.dim).child("Recent tabs"))
      .when(!this.list.length, (el) => el.child(div().px(8).py(6).text_color(t.dim).child("No tabs yet")))
      .children(this.list.map((p, i) => h_flex()
        .id(`recent-${i}`)
        .px(8)
        .py(5)
        .gap(10)
        .items_center()
        .rounded(6)
        .cursor_pointer()
        .when(i === this.at, (el) => el.bg(t.selected))
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { this.at = i; this.go(); cx.notify(); })
        // 아이콘이 없는 줄도 이름이 같은 자리에서 시작하게 칸은 늘 둡니다.
        .child(div().size(14).flex_none().when(Boolean(p.icon), (el) => el.child(p.tint ? svg(p.icon).size(14).text_color(t.muted) : image(p.icon).size(14))))
        .child(div().flex_1().min_w(0).truncate().child(p.name))
        .child(div().flex_none().max_w(220).truncate().text_size(11.5).text_color(t.dim).child(p.where))
        .when(p.detached, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child("↗")))));
  }
}
