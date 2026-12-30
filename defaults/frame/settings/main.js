import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, ScrollHandle, InputState, Input } from "gpui-base";
import { theme, settings, updates, props, run, closeOverlay, nextCommand, window } from "herdr";
import { MONO, palette, ui } from "./ui.js";
import { store } from "./store.js";
import { lookPage } from "./pages/look.js";
import { keyboardPage } from "./pages/keyboard.js";
import { herdEnabled, herdPage } from "./pages/herd.js";
import { alertsPage } from "./pages/alerts.js";
import { updatesPage } from "./pages/updates.js";
import { privacyPage } from "./pages/privacy.js";
import { shortcutsPage } from "./pages/shortcuts.js";
import { modelsPage } from "./pages/models.js";
import { phonePage } from "./pages/phone.js";

const sections = () => [
  { id: "look", title: "Look", icon: "palette" },
  ...(window()?.platform === "macos" ? [{ id: "keyboard", title: "Keyboard", icon: "keyboard" }] : []),
  // HERDR 한국어 판: 단축키 보기 · 바꾸기(pages/shortcuts.js)입니다.
  { id: "shortcuts", title: "Shortcuts", icon: "keyboard" },
  { id: "machines", title: herdEnabled() ? "Your herd" : "Machines", icon: "server" },
  { id: "alerts", title: "Alerts", icon: "bell" },
  // HERDR 한국어 판: 성능 축마다 쓸 모델의 자동 순위와 고정(pages/models.js).
  { id: "models", title: "Models", icon: "layers" },
  // HERDR 한국어 판: 같은 네트워크의 폰 브라우저로 에이전트를 보고 시킵니다(pages/phone.js, src/phone.rs).
  { id: "phone", title: "Browser access", icon: "smartphone" },
  { id: "updates", title: "Updates", icon: "refresh" },
  { id: "privacy", title: "Privacy", icon: "shield" },
];

export default class Settings extends View {
  init(_props, cx) {
    this.person = {};
    this.stack = [];
    this.section = null;
    this.handle = cx.focus_handle();
    this.picking = null;
    this.initLook();
    this.initHerd();
    this.initShortcuts();
    // HERDR 한국어 판: 왼쪽 위 검색 칸입니다. 글이 있으면 모든 화면에서 제목 · 설명에 그 글이 든 줄만 모아 보입니다.
    this.query = "";
    this.search = InputState.new({ placeholder: "Search settings" });
    this.search.on("change", (_e, cx) => { this.query = this.search.value(); this.rootScroll?.release(); this.rootScroll = ScrollHandle.new(); cx.notify(); });
    this.selectSection(props()?.section ?? "look", cx);
    // HERDR 한국어 판: 폰 화면을 보는 동안 3초마다 상태(짝 맺은 폰 · 코드를 썼는지)를 다시 읽습니다.
    cx.timer.every(3000, cx => {
      if (this.section !== "phone" || this.stack.length) return;
      this.loadPhone();
      cx.notify();
    });
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "focus") this.focus(cx);
        else if (command.startsWith("section:")) this.selectSection(command.slice(8), cx);
      }
    });
  }

  reload(cx) {
    cx.spawn(async (cx) => {
      await this.load();
      cx.notify();
    });
  }

  focus(cx) {
    this.handle.focus();
    this.reload(cx);
  }

  selectSection(asked, cx) {
    const section = sections().some((option) => option.id === asked) ? asked : "look";
    const previous = this.section;
    this.picking = null;
    this.stack.length = 0;
    this.cancelHerdEdit();
    if (previous !== section) {
      if (previous === "machines") this.leaveHerd();
      if (previous === "updates") this.stopUpdateCheck();
      this.section = section;
      this.rootScroll?.release();
      this.rootScroll = ScrollHandle.new();
      if (section === "machines") this.enterHerd(cx);
      // HERDR 한국어 판: 개인정보 화면은 직접 넣은 mod 와 그 권한을 함께 보입니다.
      if (section === "privacy") { this.loadUserMods(cx); this.loadChatKeep(cx); }
      if (section === "phone") this.openPhone(cx);
    }
    this.focus(cx);
    cx.notify();
  }

  pushDevice(member, cx) {
    this.cancelHerdEdit();
    this.stack.push({ key: member.key, name: member.name });
    this.detailScroll?.release();
    this.detailScroll = ScrollHandle.new();
    this.handle.focus();
    cx.notify();
  }

  popPage(cx) {
    this.stack.pop();
    this.cancelHerdEdit();
    this.handle.focus();
    cx.notify();
  }

  dismiss(cx) {
    if (this.picking) this.picking = null;
    else if (!this.cancelHerdEdit()) {
      if (this.stack.length) this.popPage(cx);
      else this.closeWindow();
      return;
    }
    this.handle.focus();
    cx.notify();
  }

  // HERDR 한국어 판: 검색 결과입니다. 기기 그룹(머신) 화면을 뺀 모든 화면을 검색 걸러내기로 그려, 맞는 묶음이 있는 화면만 제목과 함께 모읍니다.
  searchPage(t, cx) {
    this.searchHits = new Set();
    const found = [];
    for (const s of sections()) {
      if (s.id === "machines") continue;
      this.searchCount = 0;
      const page = this[s.id](t, cx);
      if (this.searchCount > 0) found.push(v_flex().w_full().gap(10).child(div().text_size(14).font_semibold().text_color(t.foreground).child(s.title)).child(page));
    }
    return found.length ? v_flex().w_full().gap(26).children(found) : div().text_size(13).text_color(t.dim).child("No settings match.");
  }

  closeWindow() {
    closeOverlay(props().overlay);
  }

  header(t, padding, detail, title, action) {
    return h_flex().id("st-header").h(48).flex_none().pl(padding).pr(Math.max(10, padding - 10))
      .gap(10).items_center().border_b(1).border_color(t.subtleBorder)
      .on_mouse_down("left", (_e, cx) => this.focus(cx))
      .when(Boolean(detail), el => el
        .child(h_flex().id("st-device-back").flex_none().h(26).pl(4).pr(8).gap(3).rounded(6).items_center()
          .text_size(12.5).text_color(t.dim).cursor_pointer().role("button")
          .hover(s => s.bg(t.controlHover).text_color(t.foreground))
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => this.popPage(cx))
          .child(svg("mods/workspace-chrome/chevron-left.svg").size(13))
          .child("Your herd"))
        .child(div().text_size(12.5).text_color(t.dim).child("/")))
      .child(div().flex_1().min_w(0).truncate().text_size(detail ? 15 : 17)
        .font_semibold().text_color(t.foreground).child(title))
      .when(Boolean(action), el => el.child(action))
      .child(div().id("st-close").size(26).flex_none().rounded(6).flex().items_center().justify_center()
        .cursor_pointer().text_color(t.dim).hover(s => s.bg(t.controlHover).text_color(t.foreground))
        .role("button").accessibility_label("Close Settings").tooltip("Close Settings")
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click(() => this.closeWindow())
        .child(svg("mods/workspace-chrome/x.svg").size(14)));
  }

  navigation(t, compact) {
    const u = updates();
    // HERDR 한국어 판: 릴리스 판이 GitHub 에서 새 판을 찾았으면(source.latest) 업데이트 줄에도 점을 찍습니다.
    const waiting = Boolean(u.app.ready || (u.app.available && !(u.mode === "auto" && u.app.downloading)) || (u.core.ready && !u.core.managed) || u.source?.latest);
    return v_flex().id("st-nav").flex_none().w(compact ? 144 : 188).h_full().min_h(0)
      .bg(t.rail).border_r(1).border_color(t.subtleBorder)
      .child(h_flex().id("st-brand").h(48).flex_none().px(compact ? 12 : 10).items_center().justify_between().gap(6)
        .on_mouse_down("left", (_e, cx) => this.focus(cx))
        .child(h_flex().gap(7).items_center()
          .child(image("frame/welcome/herdr.png").size(16).rounded(4).flex_none())
          .child(div().text_size(13).font_semibold().text_color(t.foreground).child("Settings")))
        .when(Boolean(u.app.version), el => el.child(div().flex_none().text_size(9.5).font_family(MONO).text_color(t.dim).child(u.app.version))))
      // HERDR 한국어 판: 설정 검색 칸입니다.
      .child(div().px(8).pb(6).flex_none()
        .child(Input.new(this.search).h(28).px(8).rounded(6).border_1().border_color(this.query ? t.accent : t.subtleBorder)
          .bg(t.card).text_size(12.5).text_color(t.foreground)))
      .child(div().id("st-nav-scroll").flex_1().min_h(0).overflow_y_scrollbar()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(v_flex().min_h_full().px(8).pb(8).gap(2).children(sections().map(({ id, title, icon }) => {
          const selected = id === this.section;
          return h_flex().id("st-s-" + id).relative().h(30).flex_none().gap(9).px(9).items_center()
            .rounded(6).cursor_pointer()
            .when(selected, el => el.bg(t.navActive).font_medium()
              .child(div().absolute().left(0).top(6).w(2).h(16).rounded(1).bg(t.accent)))
            .when(!selected, el => el.hover(s => s.bg(t.navHover).text_color(t.foreground)))
            .text_color(selected ? t.foreground : t.muted)
            .on_click((_e, cx) => {
              // HERDR 한국어 판: 검색 중에 화면을 고르면 검색을 풉니다.
              if (this.query) { this.query = ""; this.search.set_value(""); }
              this.selectSection(id, cx);
            })
            .child(svg("frame/settings/" + icon + ".svg").size(14).flex_none().text_color(selected ? t.foreground : t.dim))
            .child(div().flex_1().min_w(0).truncate().text_size(13).child(title))
            .when(id === "updates" && waiting, el => el.child(div().w(7).h(7).flex_none().rounded_full().bg(t.accent)));
        }))
        .child(div().flex_1())
        .child(div().mt(8).pt(6).border_t(1).border_color(t.subtleBorder)
          .child(h_flex().id("st-feedback").h(28).px(9).gap(8).items_center().rounded(6)
            .text_size(12).text_color(t.dim).cursor_pointer().role("button")
            .hover(s => s.bg(t.navHover).text_color(t.foreground))
            .on_click(() => run("app.feedback"))
            .child(svg("frame/welcome/messages.svg").size(13))
            .child("Send feedback")))));
  }

  render(cx) {
    const colors = theme();
    const t = { ...colors, ...palette(colors) };
    const active = Boolean(window()?.active && this.handle.is_focused());
    if (active && !this.active) this.reload(cx);
    this.active = active;
    const { width, height } = globalThis.window.viewport_size();
    const zoom = settings().zoom;
    const compact = width / zoom < 700;
    const padding = compact ? 14 : 28;
    const detail = this.stack.at(-1);
    const member = detail && this.herd?.members?.find(({ key }) => key === detail.key);
    const searching = !detail && Boolean(this.query?.trim());
    const page = detail ? (member ? this.deviceDetail(t, member) : this.notice(t, "This device is no longer available."))
      : searching ? this.searchPage(t, cx) : this[this.section ?? "look"](t, cx);
    const title = detail ? member?.name ?? detail.name : searching ? "Search" : sections().find(({ id }) => id === this.section)?.title ?? "Look";
    const action = !detail && !searching && this.section === "machines" ? this.machineHeaderAction(t) : null;
    const scrollId = detail ? "st-detail-body" : "st-body";
    return h_flex().id("settings").track_focus(this.handle).w_full().bg(t.canvas)
      .h(Math.max(1, Math.min(740, height * 0.86 / zoom) - 2))
      .on_key_down((e, cx) => {
        // HERDR 한국어 판: 단축키를 녹화하는 동안은 누른 키를 단축키 화면이 받습니다(pages/shortcuts.js).
        if (this.recording) {
          this.recordKey(e, cx);
          cx.stop_propagation();
          return;
        }
        if (e.key !== "escape") return;
        this.dismiss(cx);
        cx.stop_propagation();
      })
      .child(this.navigation(t, compact))
      .child(v_flex().id("st-content").flex_1().min_w(0).h_full()
        .child(this.header(t, padding, detail, title, action))
        .child(div().relative().flex_1().min_h(0)
          .id("st-page")
          .on_mouse_down("left", (_e, cx) => {
            if (!this.picking && !this.renameFocused && !this.handle.is_focused()) this.focus(cx);
            cx.stop_propagation();
          })
          .child(div().id(scrollId).size_full().overflow_y_scroll().track_scroll(detail ? this.detailScroll : this.rootScroll)
            .child(v_flex().w_full().max_w(736).mx_auto().px(padding).py(20).gap(14)
              .when(this.broken || Boolean(this.readError), el => el.child(div().px(12).py(8).rounded(8)
                .border_1().border_color(t.blocked + "45").bg(t.blocked + "12")
                .child(this.notice(t, this.broken ? "settings.json has errors. Check settings.error before making changes." : this.readError))))
              .child(page)))
          .child(Scrollbar.vertical(scrollId).mode("always").absolute().inset_0())));
  }
}

Object.assign(Settings.prototype, ui, store, lookPage, keyboardPage, herdPage, alertsPage, updatesPage, privacyPage, shortcutsPage, modelsPage, phonePage);
