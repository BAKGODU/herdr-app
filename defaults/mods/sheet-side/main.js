import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle, InputState, Input } from "gpui-base";
import { agents, checking, hc, keepAwake, keys, layout, openOverlay, panes, props, run, setBadge, setShared, settings, shared, spaces, startProcess, stopProcess, theme, updates, window } from "herdr";
import { activityUnread, openActivity } from "./activity.js";
import { modelsView } from "./models.js";
import { tick as automationTick } from "./automations.js";
import { AgentList, groupedBySpace } from "./agents.js";
import { SidebarMenu, formatShortcut, icon } from "./menus.js";
import { PhonePopup } from "./phone.js";
import { SpaceList } from "./spaces.js";
import { SIDEBAR, DEFAULT_SIDEBAR_WIDTH, expanded, findNode, sidebarMode, rememberWidth, toggleSidebar } from "./sidebar.js";
import { railCell, railLine, railRow } from "./rail.js";

// HERDR 한국어 판: 왼쪽 메뉴 탭 줄(props {part: "switch"})이 바꿔 보는 레이아웃 panel-body 의 칸과 이름입니다. 이 순서로 놓습니다.
const TABS = { spaces: "Spaces", files: "Files", changes: "Changes", sessions: "Chats", activity: "Activity", models: "Models" };
// 접힌 사이드바에서 탭 대신 보이는 아이콘입니다. 스페이스는 아이콘 대신 목록을 그대로 보입니다.
const TAB_ICONS = { files: "mods/workspace-chrome/files", changes: "mods/workspace-chrome/git-compare", sessions: "mods/sheet-side/chats", activity: "mods/workspace-chrome/bell", models: "mods/sheet-side/models" };
// 활동 피드(chat mod 의 logActivity 가 적음)와 마지막으로 본 시각입니다. 안 읽은 수를 활동 탭 이름 옆과 Dock 배지에 보입니다.
const ACTIVITY = "chat.activity";
const ACTIVITY_SEEN = "chat.activity-seen";
const unreadCount = () => {
  const seen = shared(ACTIVITY_SEEN) ?? 0;
  return (shared(ACTIVITY) ?? []).filter(x => activityUnread(x, seen)).length;
};
// 활동 탭의 거르기입니다: 모두 · 안 읽음 · 승인 기다림 · 오류 · 끝남. 앱을 다시 켜도 남습니다.
const ACTIVITY_FILTER = "sheet-side.activity-filter";
const ACTIVITY_FILTERS = [["all", "All"], ["unread", "Unread"], ["ask", "Needs you"], ["error", "Errors"], ["done", "Done"]];
// 지우기를 되돌릴 수 있는 시간(ms)입니다.
const UNDO_CLEAR_MS = 30000;
// 스페이스 거르기 칸을 열었는지입니다(정렬 메뉴의 "스페이스 거르기"가 켬). 다시 켜면 닫혀 있습니다.
const SPACE_FILTER = "sheet-side.space-filter";
// 사이드바를 접을 때 보던 탭입니다. 접힌 동안은 스페이스 아이콘만 보이고, 펼치면 이 탭으로 돌아갑니다.
const BEFORE_RAIL = "sheet-side.tab-before-rail";
// 접힌 동안 에이전트 칸을 숨긴 레이아웃들입니다({ 이름: true }). 접히면 스페이스 목록이 에이전트까지 이어 그려, 두 칸 사이가 비지 않습니다.
const RAIL_AGENTS = "sheet-side.rail-agents";
// 에이전트 목록의 간략히 보기(아이콘 · 상태 점을 가로로 줄지음)와, 간략히로 바꾸기 전 칸 크기입니다. 앱을 다시 켜도 남습니다.
const AGENTS_COMPACT = "sheet-side.agents-compact";
const AGENTS_SIZE = "sheet-side.agents-size";
// 잠자기 막기입니다: "agents"(에이전트가 일하는 동안, 기본) · "on"(늘) · "off". 맥은 caffeinate -i 를 띄우고, 윈도우는 앱의 keepAwake(src/awake.rs)로 막습니다.
const KEEP_AWAKE = "sheet-side.keep-awake";
const AWAKE_MODES = ["agents", "on", "off"];
const AWAKE_LABELS = { agents: "Keep awake: while agents work", on: "Keep awake: always", off: "Keep awake: off" };

// 잠자기 막기를 하는 운영체제입니다.
const awakePlatform = () => ["macos", "windows"].includes(window()?.platform);

export default class SheetSide extends View {
  init(_props, cx) {
    const options = props();
    if (options?.menu === "phone") { this.menu = new PhonePopup(options, cx); return; }
    if (options?.menu) { this.menu = new SidebarMenu(options, cx); return; }
    this.part = options?.part ?? "spaces";
    // HERDR 한국어 판: 맨 아래 줄이 잠자기 막기를 맡습니다. 5초마다 에이전트 상태를 보고 막거나 풉니다.
    if (this.part === "foot" && !checking() && awakePlatform()) {
      this.keepAwake(cx);
      cx.timer.every(5000, cx => this.keepAwake(cx));
    }
    // HERDR 한국어 판: 활동 피드의 안 읽은 수를 Dock 배지로 보입니다(바뀔 때만). 다른 운영체제는 앱이 무시합니다.
    if (this.part === "foot" && !checking()) {
      const badge = () => {
        const n = unreadCount();
        if (n === this.badge) return;
        this.badge = n;
        setBadge(n ? String(n) : null);
      };
      badge();
      cx.timer.every(2000, badge);
      // HERDR 한국어 판: 예약 자동화를 30초마다 봅니다(automations.js). 시작 직후에도 한 번 봐서 놓친 실행을 따라잡습니다.
      cx.timer.after(5000, () => automationTick());
      cx.timer.every(30000, () => automationTick());
    }
    // 스페이스 목록이 탭 줄 아래 칸에 들어가면 검색 줄 · "스페이스" 머리를 탭 줄이 대신 그립니다.
    this.bare = Boolean(options?.bare);
    const persist = !checking();
    if (this.part === "spaces") {
      this.spaces = new SpaceList(cx, persist);
      this.agents = new AgentList(cx, persist);
      if (persist && shared(SPACE_FILTER)) setShared(SPACE_FILTER, null);
      this.scroll = ScrollHandle.new();
      // 스페이스 거르기 칸입니다(spaceFilter 가 그립니다).
      this.filterInput = InputState.new({ placeholder: "Filter spaces" });
      this.filterInput.on("change", (_e, cx) => { this.spaces.filterText = this.filterInput.value(); cx.notify(); });
    } else if (this.part === "agents") {
      this.agents = new AgentList(cx, persist);
      if (shared("herd.enabled") && persist && !shared("herd.discoveryDismissed")) {
        const refresh = cx => {
          if (!window()?.visible || this.loadingHerd || this.herdUnsupported || shared("herd.discoveryDismissed")) return;
          this.loadingHerd = true;
          cx.spawn(async cx => {
            try {
              const result = await hc(["--json", "network", "status"]);
              let status = null;
              try { status = JSON.parse(result.stdout || result.stderr); } catch {}
              if (result.code !== 0) {
                const kind = status?.error?.kind;
                if (!status || ["usage", "unknown_method", "method_not_found"].includes(kind)) {
                  this.herdUnsupported = true;
                }
                return;
              }
              this.unpaired = status.joined === false && status.sync_state !== "removed";
              if (status.joined) setShared("herd.discoveryDismissed", true);
              cx.notify();
            } catch {} finally { this.loadingHerd = false; }
          });
        };
        refresh(cx);
        cx.timer.every(60000, refresh);
      }
    }
  }

  button(t, id, glyph, label, action) {
    return h_flex().id(id).size(26).flex_none().items_center().justify_center().rounded(7)
      .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip(label)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action).child(icon(glyph, 15));
  }

  // HERDR 한국어 판: 접힌 사이드바의 아이콘 단추입니다. glyph 는 확장자를 뺀 svg 경로입니다.
  railButton(t, id, glyph, label, action) {
    return railCell(id, label).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action).child(svg(`${glyph}.svg`).size(17).flex_none());
  }

  // 접힌 사이드바의 맨 위 묶음입니다: 펼치기 · 검색 · 탭(누르면 펼치며 그 탭을 엶). 펼치기는 신호등이 없으면 맨 위 줄이 그립니다(top).
  railHead(t, mac, ids) {
    const lights = mac && !window()?.fullscreen && window()?.titlebar === "none";
    const open = id => { setShared(BEFORE_RAIL, id); toggleSidebar(); };
    const unread = unreadCount();
    return v_flex().w_full().flex_none().items_center().gap(2)
      .when(lights, el => el.child(this.railButton(t, "sheet-sidebar-toggle", "mods/workspace-chrome/sidebar", "Expand sidebar", toggleSidebar)))
      .child(this.railButton(t, "sheet-search", "mods/workspace-chrome/search", "Search or run", () => run("app.palette")))
      .children(ids.filter(id => TAB_ICONS[id]).map(id => this.railButton(t, `sheet-switch-${id}`, TAB_ICONS[id], TABS[id], () => open(id))
        .when(id === "activity" && unread > 0, el => el.child(h_flex().absolute().right(2).top(2).h(13).min_w(13).px(3).justify_center().items_center().rounded_full()
          .bg(t.accent).text_color(t.solid_foreground ?? t.background).text_size(9).child(String(unread))))))
      .child(railLine(t));
  }

  // 접히면 에이전트 칸을 숨기고(스페이스 목록이 이어 그림), 펼치면 되돌립니다. 스페이스 목록이 안 보이는 레이아웃은 그대로 둡니다.
  railAgents(root, narrow) {
    const hid = shared(RAIL_AGENTS) ?? {}, name = shared("layout") ?? "";
    const id = partNode(root, "agents");
    if (narrow) {
      if (!id || findNode(root, id).hidden || !partShown(root, "spaces")) return;
      setShared(RAIL_AGENTS, { ...hid, [name]: true });
      run("layout.hide", { id });
    } else if (hid[name]) {
      const { [name]: _, ...rest } = hid;
      setShared(RAIL_AGENTS, rest);
      if (id) run("layout.show", { id });
    }
  }

  search(t, mac, width) {
    const hint = formatShortcut(keys().find(k => k.section === "global" && k.action === "app.palette")?.keys, mac);
    return h_flex().id("sheet-search").h(28).flex_1().min_w(0).items_center().px(9).gap(8).rounded(7)
      .bg(t.hover).text_color(t.dim).hover(s => s.bg(t.selected).text_color(t.foreground)).cursor_pointer()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => run("app.palette"))
      .child(image("frame/welcome/herdr.png").size(16).rounded(4).flex_none())
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).child("Search or run"))
      .when(Boolean(hint) && width >= 210, el => el.child(div().flex_none().text_size(11).child(hint)));
  }

  top(t, narrow, mac, width) {
    const label = narrow ? "Expand sidebar" : sidebarMode() === "hide" ? "Hide sidebar" : "Fold sidebar";
    const toggle = this.button(t, "sheet-sidebar-toggle", "sidebar", label,
      toggleSidebar);
    const hasLights = mac && !window()?.fullscreen;
    if (narrow) {
      // The bottom expand button stays clear of the native title bar at any zoom.
      const rail = h_flex().size_full().justify_center();
      return hasLights && window()?.titlebar === "none" ? rail : rail.pt(11).items_center().child(toggle);
    }

    // The window buttons take this row's left side, so the search field sits under them.
    // pt(11): the row's middle meets the tab labels' (46 - 35/2), one line across the top.
    if (hasLights) return h_flex().size_full().pt(11).pr(8).items_center().justify_end().child(toggle);
    return h_flex().size_full().pt(11).pl(10).pr(8).gap(3).items_center().child(this.search(t, mac, width)).child(toggle);
  }

  // "Agents 12": the window has no status row to count them. Grouped by space, no
  // "Needs you" group says how many need you, so the heading does.
  agentsTitle(t) {
    // HERDR 한국어 판: 상태 순 보기는 쉬는 에이전트를 빼고 보이므로(agents.js), 수도 보이는 것만 셉니다.
    const list = groupedBySpace() ? agents() : agents().filter(a => a.pinned || a.status !== "idle");
    const needs = groupedBySpace() ? list.filter(a => a.status === "blocked").length : 0;
    return h_flex().gap(6).items_center().child("Agents")
      .when(list.length > 0, el => el.child(div().text_color(t.dim).opacity(0.8).child(String(list.length))))
      .when(needs > 0, el => el.child(div().text_color(t.blocked).child(`${needs} ${needs === 1 ? "needs" : "need"} you`)));
  }

  heading(t, title) {
    return h_flex().h(30).flex_none().px(8).items_center().justify_between()
      .text_size(11.5).font_medium().text_color(t.dim).child(title);
  }

  // 일하는 에이전트(대화 탭 안 하위 에이전트 포함)가 있으면 시스템 잠자기를 막습니다. 맥은 caffeinate -i 를 띄우고(이 mod 가 사라지면 함께 끝남),
  // 윈도우는 앱이 막습니다(keepAwake, 앱이 끝나면 풀림). this.caffeine 이 null 이 아니면 막는 중입니다.
  keepAwake(cx) {
    const mode = shared(KEEP_AWAKE) ?? "agents";
    // 닫힌 터미널에 남은 하위 에이전트 기록은 세지 않습니다. 세면 일하는 것이 없어도 맥이 잠들지 않습니다.
    const list = agents(), subagents = shared("chat.subagents") ?? {};
    const busy = list.some(a => a.status === "working" || subagents[a.address]?.length > 0);
    const need = mode === "on" || (mode === "agents" && busy);
    if (need === (this.caffeine != null)) return;
    if (window()?.platform === "windows") {
      if (need) this.caffeine = keepAwake(true) ? "windows" : null;
      else { keepAwake(false); this.caffeine = null; }
    } else if (need) {
      try { this.caffeine = startProcess("caffeinate", ["-i"]); } catch { this.caffeine = null; }
    } else {
      stopProcess(this.caffeine);
      this.caffeine = null;
    }
    cx.notify();
  }

  awakeButton(t) {
    const mode = shared(KEEP_AWAKE) ?? "agents";
    const on = this.caffeine != null;
    return h_flex().id("sheet-keep-awake").size(26).flex_none().items_center().justify_center().rounded(7)
      .text_color(on ? t.accent : mode === "off" ? t.dim : t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
      .tooltip(AWAKE_LABELS[mode]).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        setShared(KEEP_AWAKE, AWAKE_MODES[(AWAKE_MODES.indexOf(mode) + 1) % AWAKE_MODES.length]);
        this.keepAwake(cx);
      })
      .child(svg("mods/sheet-side/coffee.svg").size(15).when(mode === "off", el => el.opacity(0.5)));
  }

  footer(t, narrow) {
    const machine = spaces().find(s => s.active)?.machine ?? null;
    const label = machine ?? "This computer";
    const openMachines = () => openOverlay({ mod: "sheet-side", kind: "popup", width: 220, height: 320,
      props: { menu: "machines" } });
    const { app, mode } = updates();
    // HERDR 한국어 판: 폰에서 보기 팝업(phone.js)을 엽니다. 머신 메뉴처럼 바로 켜기 · 네트워크 · QR · 연결된 기기를 봅니다.
    const openPhone = () => openOverlay({ mod: "sheet-side", kind: "popup", width: 340, height: 700, props: { menu: "phone" } });
    const update = el => el.when(Boolean(app.ready || (app.available && !(mode === "auto" && app.downloading))), el => el.child(div().absolute().top(3).right(3).size(5).rounded_full().bg(t.accent)));
    if (narrow) return v_flex().size_full().items_center().gap(2)
      .child(this.railButton(t, "sheet-machines", `mods/workspace-chrome/${machine ? "server" : "monitor"}`, label, openMachines))
      .child(this.railButton(t, "sheet-phone", "frame/settings/smartphone", "Browser access", openPhone))
      .child(update(this.railButton(t, "sheet-settings", "mods/workspace-chrome/settings", "Settings", () => run("app.settings"))));
    const phone = h_flex().id("sheet-phone").h(28).flex_none().px(8).gap(7).items_center().justify_center().rounded(7)
      .text_size(12.5).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip("Browser access")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(openPhone)
      .child(svg("frame/settings/smartphone.svg").size(15).flex_none())
      .child(div().child("Browser")).child(icon("chevron-down", 13));
    const settings = update(this.button(t, "sheet-settings", "settings", "Settings", () => run("app.settings")).relative());

    // A hairline like the one over Agents: a long list ends here instead of running into the footer.
    return h_flex().size_full().px(8).items_center().justify_between().border_t(1).border_color(t.border)
      .child(h_flex().min_w(0).gap(2).items_center()
        .child(h_flex().id("sheet-machines").h(28).min_w(0).px(8).gap(9).items_center().rounded(7)
          .text_size(12.5).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().on_click(openMachines)
          .child(icon(machine ? "server" : "monitor", 15))
          .child(div().min_w(0).truncate().child(label)).child(icon("chevron-down", 13)))
        .child(phone))
      .child(h_flex().flex_none().gap(2).items_center().when(awakePlatform(), el => el.child(this.awakeButton(t))).child(settings));
  }

  revealSpace() {
    if (this.spaces.activeAt >= 0) this.scroll.scroll_to_item(this.spaces.activeAt);
  }

  cancelSpaceDrag(cx) {
    if (this.spaces.pressed === null) return;
    this.spaces.pressed = this.spaces.over = null;
    cx.notify();
  }

  // HERDR 한국어 판: 왼쪽 메뉴의 탭 줄입니다. panel-body 의 스페이스 · 파일 · 변경 사항 · 대화 가운데 하나를 골라 그 아래 칸에 보입니다.
  // 맥에서는 신호등 줄 아래의 검색 줄도 여기 둡니다(어느 탭을 골라도 보이게). 이 칸(switch)의 높이는 내용에 맞춥니다.
  switcher(t, narrow, mac, width, root) {
    const body = findNode(root, "panel-body");
    const ids = Object.keys(TABS).filter(id => body?.children?.some(c => c.id === id));
    const select = child => run("layout.select", { stack: "panel-body", child });
    if (narrow) {
      // 접힌 사이드바는 스페이스 아이콘만 보입니다. 보던 탭은 펼칠 때 돌려놓습니다.
      if (body && body.active !== "spaces" && ids.includes("spaces")) {
        setShared(BEFORE_RAIL, body.active);
        select("spaces");
      }
      return this.fit(this.railHead(t, mac, ids), root);
    }
    const before = shared(BEFORE_RAIL);
    if (before) {
      setShared(BEFORE_RAIL, null);
      if (body?.active === "spaces" && ids.includes(before)) select(before);
    }
    const searchRow = mac && !window()?.fullscreen;
    // 탭 이름 양옆의 여백입니다. 메뉴가 좁으면 7 에서 4 까지 줄입니다.
    const pad = Math.max(4, Math.min(7, Math.floor((width - 240) / 16)));
    const tab = id => {
      const on = body?.active === id;
      return h_flex().id(`sheet-switch-${id}`).h(24).px(pad).flex_none().items_center().rounded(6)
        .text_size(12).text_color(on ? t.foreground : t.muted).when(on, el => el.bg(t.selected).font_medium())
        .hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => select(id)).child(TABS[id])
        .when(id === "activity" && unreadCount() > 0, el => el.child(div().ml(4).px(4).rounded(6).bg(t.accent).text_color(t.solid_foreground ?? t.background).text_size(10).child(String(unreadCount()))));
    };
    return this.fit(v_flex().w_full().flex_none().pb(2)
      .when(searchRow, el => el.child(h_flex().flex_none().px(8).child(this.search(t, mac, width))))
      // 여백을 줄여도 한 줄에 다 못 들어가면 정렬 · 새 스페이스 단추부터 다음 줄로 내려갑니다(가려지는 탭이 없게).
      .child(h_flex().min_h(30).mt(searchRow ? 4 : 0).px(8).py(3).gap(2).items_center().flex_wrap().children(ids.map(tab))
        .when(body?.active === "spaces", el => el.child(h_flex().ml_auto().flex_none().gap(2).items_center()
          .child(this.sortButton(t).size(24)).child(this.button(t, "sheet-new-space", "plus", "New space", () => run("space.new")).size(24))))), root);
  }

  // HERDR 한국어 판: 활동 탭입니다(props {part: "activity"}). 끝난 턴 · 오류 · 승인 기다림을 새 것부터 보이고, 누르면 그 대화로 갑니다.
  // 이 탭이 보이면 모두 읽음으로 합니다(오른쪽 클릭으로 안 읽음 표시한 것은 남깁니다).
  // 위 줄에서 종류로 거르고, 오른쪽 클릭으로 그 대화로 가기 · 읽음/안 읽음 · 지우기를 고릅니다. 모두 지우기는 30초 안에 되돌립니다.
  activityList(t, root, cx) {
    const all = shared(ACTIVITY) ?? [];
    const seen = shared(ACTIVITY_SEEN) ?? 0;
    const shown = findNode(root, "panel-body")?.active === "activity" && !findNode(root, SIDEBAR.id)?.hidden;
    if (shown && all.some(x => !x.read && !x.unread && x.at > seen)) setShared(ACTIVITY_SEEN, Date.now());
    const filter = shared(ACTIVITY_FILTER) ?? "all";
    const items = all.filter(x => filter === "all" || (filter === "unread" ? activityUnread(x, seen) : (x.kind ?? "done") === filter));
    const undo = this.clearedActivity && Date.now() - this.clearedActivity.at < UNDO_CLEAR_MS ? this.clearedActivity : null;
    if (undo && !this.undoTimer) {
      // 되돌리기 단추가 30초 뒤에 사라지게 한 번 다시 그립니다.
      this.undoTimer = true;
      cx?.timer.after(UNDO_CLEAR_MS + 100, cx => { this.undoTimer = false; cx.notify(); });
    }
    const mark = { done: ["✓", t.done ?? t.dim], error: ["✗", t.ansi1], ask: ["●", t.blocked] };
    // 대화 목록(chat mod 의 when)과 같은 글입니다: just now · 5m ago · 3h ago · 12-17.
    const ago = at => {
      const sec = Math.max(0, Math.floor((Date.now() - at) / 1000));
      if (sec < 60) return "just now";
      if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
      if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
      const d = new Date(at);
      return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    };
    const raw = text => `\u2060${text ?? ""}`;
    const headButton = (id, label, action) => div().id(id).px(6).rounded(5).cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { action(); cx.notify(); }).child(label);
    const chip = ([id, label]) => div().id(`activity-filter-${id}`).px(7).py(1).rounded(9).flex_none().cursor_pointer()
      .text_size(11).text_color(filter === id ? t.foreground : t.dim).when(filter === id, el => el.bg(t.selected))
      .hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_click(() => setShared(ACTIVITY_FILTER, id === "all" ? null : id)).child(label);
    const empty = filter === "all" ? "Finished turns and approvals show up here." : "Nothing here with this filter.";
    return v_flex().size_full().min_h(0).text_size(12.5)
      .child(h_flex().h(28).flex_none().px(12).items_center().justify_between().text_size(11.5).text_color(t.dim)
        .child(div().child("Activity"))
        .child(h_flex().gap(2).items_center()
          .when(Boolean(undo), el => el.child(headButton("activity-undo", "Undo clear", () => {
            setShared(ACTIVITY, [...(shared(ACTIVITY) ?? []), ...undo.items].slice(0, 60));
            this.clearedActivity = null;
          })))
          .when(all.length > 0, el => el.child(headButton("activity-clear", "Clear", () => {
            this.clearedActivity = { items: all, at: Date.now() };
            setShared(ACTIVITY, []);
          })))))
      .when(all.length > 0, el => el.child(h_flex().flex_none().px(10).pb(4).gap(2).items_center().overflow_hidden().children(ACTIVITY_FILTERS.map(chip))))
      .when(!items.length, el => el.child(div().px(14).py(4).text_size(12).text_color(t.dim).child(empty)))
      .child(v_flex().id("sheet-activity").flex_1().min_h(0).px(6).overflow_y_scrollbar().mode("hover").children(items.map(x => {
        const [m, color] = mark[x.kind] ?? mark.done;
        const unread = activityUnread(x, seen);
        return h_flex().id(`act-${x.id}`).px(6).py(4).gap(8).items_start().rounded(6).cursor_pointer().hover(s => s.bg(t.hover))
          .on_click(() => {
            // HERDR 한국어 판: 그 대화로 가서 그 답을 보여 주고, 닫힌 대화는 새 탭으로 엽니다(activity.js 의 openActivity).
            openActivity(x, { panes, shared, setShared, run });
            setShared(ACTIVITY, (shared(ACTIVITY) ?? []).map(y => (y.id === x.id ? { ...y, read: true, unread: false } : y)));
          })
          .on_mouse_down("right", () => openOverlay({ mod: "sheet-side", kind: "popup", width: 200, height: x.pane || x.session ? 114 : 83, props: { menu: "activity", item: x.id } }))
          .child(div().w(12).flex_none().text_color(color).child(m))
          .child(v_flex().flex_1().min_w(0)
            .child(div().truncate().when(unread, el => el.font_medium()).text_color(unread ? t.foreground : t.muted).child(raw(x.title)))
            .when(Boolean(x.preview), el => el.child(div().truncate().text_size(11.5).text_color(t.dim).child(raw(x.preview)))))
          .child(div().flex_none().text_size(11).text_color(t.dim).child(ago(x.at)));
      })));
  }

  // 내용 높이에 맞춰 이 mod 가 든 칸의 높이를 바꿉니다(layout.resize). 크기는 창 px 라 줌으로 나눕니다.
  // 칸 높이가 맞춘 값과 다르면(저장된 예전 크기 · 경계 끌기) 그릴 때 다시 맞춥니다.
  fit(el, root) {
    const node = this.node ? findNode(root, this.node) : null;
    if (node && this.fitted != null && node.size?.px !== this.fitted) run("layout.resize", { id: this.node, px: this.fitted });
    return el.on_size_change(({ height }) => {
      const px = Math.ceil(height / (Number(settings().zoom) || 1));
      if (!this.node || px === this.fitted) return;
      this.fitted = px;
      run("layout.resize", { id: this.node, px });
    });
  }

  spaceList(t, narrow, mac, width, root) {
    const searchRow = mac && !window()?.fullscreen && !this.bare;
    const allSpaces = spaces();
    const spaceRows = this.spaces.rows(t, narrow, allSpaces);
    const active = allSpaces.find(s => s.active)?.id;
    if (active !== this.revealed || this.spaces.activeAt !== this.revealedAt || this.narrow !== narrow) {
      this.revealed = active;
      this.revealedAt = this.spaces.activeAt;
      this.narrow = narrow;
      this.revealSpace();
    }
    if (narrow) return this.railList(t, mac, spaceRows, root);
    return v_flex().size_full().min_h(0).text_size(13)
      .on_window_mouse_move((e, cx) => {
        if (e.pressed_button !== "left") this.cancelSpaceDrag(cx);
      })
      .when(searchRow, el => el.child(h_flex().flex_none().px(8).child(this.search(t, mac, width))))
      .when(!this.bare, el => el.child(this.heading(t, "Spaces").mt(1).mx(8)
        .child(h_flex().gap(2).items_center().child(this.sortButton(t)).child(this.button(t, "sheet-new-space", "plus", "New space", () => run("space.new"))))))
      .when(Boolean(shared(SPACE_FILTER)), el => el.child(this.spaceFilter(t)))
      .child(v_flex().id("sheet-spaces").flex_1().min_h(0).px(8).when(this.bare, el => el.pt(2))
        .overflow_y_scrollbar().mode("hover").track_scroll(this.scroll)
        .on_size_change((_size, cx) => {
          if (this.spaces.activeAt < 0) return;
          this.revealSpace();
          cx.notify();
        })
        .on_mouse_up("left", (_e, cx) => this.cancelSpaceDrag(cx))
        .children(spaceRows));
  }

  // 접힌 사이드바의 스페이스와 에이전트입니다. 둘 다 내용만큼만 차지하고, 자리가 모자라면 나눠 갖고 따로 스크롤합니다(적어도 세 칸은 보임).
  railList(t, mac, spaceRows, root) {
    const agentRows = shared(RAIL_AGENTS)?.[shared("layout") ?? ""] ? this.agents.rows(t, "column") : [];
    const list = (id, rows) => v_flex().id(id).w_full().flex_initial().min_h(Math.min(rows.length, 3) * 34).gap(2).overflow_y_scroll().children(rows);
    return v_flex().size_full().min_h(0).pb(8).text_size(13)
      // 탭 줄이 없는 레이아웃은 맨 위 묶음을 여기서 그립니다.
      .when(!partNode(root, "switch"), el => el.child(this.railHead(t, mac, [])))
      .child(list("sheet-spaces", spaceRows).track_scroll(this.scroll))
      .child(railRow(this.railButton(t, "sheet-new-space", "mods/workspace-chrome/plus", "New space", () => run("space.new"))).mt(2))
      .when(agentRows.length > 0, el => el.child(railLine(t)).child(list("sheet-rail-agents", agentRows)));
  }

  // HERDR 한국어 판: 스페이스 정렬 · 거르기 메뉴를 여는 단추입니다. 정렬이 기본(직접 정렬)이 아니면 강조합니다.
  sortButton(t) {
    const sorted = (shared("space.sort") ?? "manual") !== "manual";
    return this.button(t, "sheet-space-sort", "arrow-up-down", "Sort and filter spaces",
      () => openOverlay({ mod: "sheet-side", kind: "popup", width: 220, height: 180, props: { menu: "space-sort" } }))
      .when(sorted, el => el.text_color(t.accent));
  }

  // HERDR 한국어 판: 스페이스 거르기 칸입니다. 이름 · 폴더 · 브랜치에 든 글자로 거릅니다. Esc 나 × 로 닫으면 거르기를 풉니다.
  // 칸(filterInput)은 init 에서 만들어 둡니다. 그리는 중에는 InputState 를 만들 수 없습니다.
  spaceFilter(t) {
    if (!this.filterShown) {
      this.filterShown = true;
      this.filterInput.focus();
    }
    const close = cx => {
      this.filterShown = false;
      this.filterInput.set_value("");
      this.spaces.filterText = "";
      setShared(SPACE_FILTER, null);
      cx?.notify();
    };
    return h_flex().id("sheet-space-filter").flex_none().mx(8).mb(4).h(26).px(8).gap(6).items_center().rounded(6).bg(t.raised)
      .on_key_down((e, cx) => { if (e.key === "escape") { close(cx); cx.stop_propagation(); } })
      .child(icon("search", 12).text_color(t.dim))
      .child(Input.new(this.filterInput).flex_1().h_full().text_size(12.5).text_color(t.foreground))
      .child(this.button(t, "sheet-space-filter-close", "x", "Close filter", (_e, cx) => close(cx)).size(20));
  }

  herdDiscovery(t) {
    return v_flex().id("herd-discovery").flex_none().mx(8).mb(7).p(8).gap(4).rounded(8)
      .bg(t.raised).border_1().border_color(t.border)
      .child(h_flex().items_start().gap(5)
        .child(div().flex_1().min_w(0).font_medium().text_size(12).text_color(t.foreground).child("Reach your spaces from anywhere"))
        .child(this.button(t, "herd-discovery-dismiss", "x", "Dismiss herd setup", () => setShared("herd.discoveryDismissed", true)).size(19)))
      .child(div().text_size(11.5).line_height("15px").text_color(t.muted).child("Pair your phone or other computers without SSH config."))
      .child(div().id("herd-discovery-setup").self_start().px(7).py(3).rounded(5).bg(t.hover).text_size(11.5)
        .text_color(t.foreground).cursor_pointer().hover(s => s.bg(t.selected))
        .on_click(() => run("mod.open", { name: "machine-add" })).child("Set up"));
  }

  // HERDR 한국어 판: 간략히로 갈 때는 지금 칸 크기를 기억했다가, 자세히로 돌아올 때 되돌립니다.
  toggleCompact(compact, root) {
    if (!compact) setShared(AGENTS_SIZE, findNode(root, this.node)?.size ?? null);
    else {
      const size = shared(AGENTS_SIZE);
      this.fitted = null;
      if (this.node) run("layout.resize", { id: this.node, ...(size?.px ? { px: size.px } : { weight: size?.weight ?? 1 }) });
    }
    setShared(AGENTS_COMPACT, !compact);
  }

  agentList(t, narrow, root) {
    const grouped = groupedBySpace();
    const sort = this.button(t, "sheet-agent-sort", grouped ? "layers" : "clock",
      `Sort agents: ${grouped ? "Grouped by space" : "Priority"}`,
      () => openOverlay({ mod: "agents", kind: "popup", width: 200, height: 140, props: { sortMenu: true } }));
    // HERDR 한국어 판: 간략히 보기는 에이전트를 아이콘 · 상태 점 칸(접힌 사이드바의 칸)으로 가로로 줄지어, 칸 높이를 그만큼 줄입니다.
    const compact = Boolean(shared(AGENTS_COMPACT));
    const fold = this.button(t, "sheet-agent-compact", compact ? "chevron-right" : "chevron-down", compact ? "Full view" : "Compact view",
      () => this.toggleCompact(compact, root));
    const tools = h_flex().flex_none().gap(1).items_center().child(sort).child(fold);
    if (compact) return this.fit(v_flex().w_full().flex_none().text_size(13)
      .when(!narrow, el => el.child(this.heading(t, this.agentsTitle(t)).mx(8).mt(6).child(tools)))
      .child(h_flex().flex_none().flex_wrap().px(narrow ? 0 : 8).pb(6).gap(2).children(this.agents.rows(t, true))), root);
    if (this.fitted != null) this.fitted = null;
    return v_flex().size_full().min_h(0).text_size(13)
      .when(!narrow, el => el.child(this.heading(t, this.agentsTitle(t)).mx(8).mt(6).child(tools)))
      .when(!narrow && agents().length === 0, el => el.child(div().px(16).text_size(12).line_height("18px").text_color(t.dim)
        .tooltip("Older versions and agents inside tmux may not report it.")
        .child("Agents show up here once they report their status.")))
      .child(v_flex().id("sheet-agents").flex_1().min_h(0).px(narrow ? 0 : 8)
        .overflow_y_scrollbar().mode("hover").children(this.agents.rows(t, narrow)))
      .when(!narrow && this.unpaired && !shared("herd.discoveryDismissed"), el => el.child(this.herdDiscovery(t)))
      .when(narrow, el => el.child(h_flex().h(28).flex_none().items_center().justify_center()
        .child(div().id("sheet-agents-expand").text_color(t.dim).hover(s => s.text_color(t.foreground)).tooltip("Expand sidebar")
          .on_click(toggleSidebar).child("»"))));
  }

  render(cx) {
    const t = theme();
    if (this.menu) return this.menu.render(t);
    const root = layout();
    const node = findNode(root, SIDEBAR.id);
    const width = node?.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    const narrow = !expanded(width);
    if (this.part === "top") {
      rememberWidth(root, node);
      this.railAgents(root, narrow);
    }
    // HERDR 한국어 판: 맨 위 줄(신호등 · 검색)과 맨 아래 줄(이 컴퓨터 · 설정)은 높이가 정해진 칸입니다.
    // 끌어서 바뀐 높이가 저장돼 있으면(사이드바 경계를 끌 수 있던 레이아웃) 제 높이로 되돌립니다.
    const fixed = { top: 46, foot: narrow ? 108 : 32 }[this.part];
    if (fixed) {
      const id = partNode(root, this.part);
      const now = id ? findNode(root, id)?.size?.px : undefined;
      if (id && typeof now === "number" && now !== fixed) run("layout.resize", { id, px: fixed });
    }
    switch (this.part) {
      case "top": return this.top(t, narrow, window()?.platform === "macos", width);
      case "switch":
        this.node = partNode(root, "switch");
        return this.switcher(t, narrow, window()?.platform === "macos", width, root);
      case "foot": return this.footer(t, narrow);
      case "activity": return this.activityList(t, root, cx);
      // HERDR 한국어 판: 모델 탭입니다(탐색 진행 · 축 × 등급 칸 지도 · 고른 축의 후보별 진행, models.js). 고른 축은 이 화면의 modelsAxis 에 둡니다.
      case "models": return modelsView(t, this, width);
      case "agents":
        this.node = partNode(root, "agents");
        return this.agents ? this.agentList(t, narrow, root) : div().size_full();
      default: return this.spaces ? this.spaceList(t, narrow, window()?.platform === "macos", width, root) : div().size_full();
    }
  }
}

// HERDR 한국어 판: 이 mod 의 부분(props {part})이 든 레이아웃 칸의 id 입니다. 탭 줄이 제 칸의 높이를 맞출 때 씁니다.
function partNode(n, part) {
  if (!n || typeof n !== "object") return null;
  const c = n.content;
  if (c?.mod === "sheet-side" && c.props?.part === part) return n.id ?? null;
  for (const child of n.children ?? []) {
    const found = partNode(child, part);
    if (found) return found;
  }
  return null;
}

// 그 부분이 화면에 보이는지입니다(숨긴 칸과 고르지 않은 탭은 뺌).
function partShown(n, part) {
  if (!n || typeof n !== "object" || n.hidden) return false;
  if (n.content?.mod === "sheet-side" && n.content.props?.part === part) return true;
  const kids = n.children ?? [];
  return (n.type === "stack" ? kids.filter(c => c.id === n.active) : kids).some(c => partShown(c, part));
}
