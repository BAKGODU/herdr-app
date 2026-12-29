import { View, div, svg, image, PathBuilder, Background } from "gpui-kit";
import { Button, h_flex, v_flex, ScrollHandle } from "gpui-base";
import { spaces, panes, checking, run, openOverlay, closeOverlay, props, theme, window, shared, setShared, layout, settings, home } from "herdr";
import { SIDEBAR, DEFAULT_SIDEBAR_WIDTH, expanded, findNode, railWidth, sidebarMode, sidebarWidthKey, resizeSidebar, rememberWidth, toggleSidebar, hideSidebar, showSidebar } from "./sidebar.js";


// Same as the agents mod: drops a status glyph, keeps a leading bracket or quote.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();
const TAB_HEIGHT = 35;
// HERDR 한국어 판: 그룹 탭이 줄어드는 가장 작은 폭입니다. 창 머리(sheet-pane 의 88)에 활성 탭 곡선 자리(18)를 더해 글이 두세 자 남습니다.
// 다 안 들어가면 그 줄(나눈 탭이면 그 구간)만 가로로 스크롤합니다.
const TAB_MIN = 106;
// 나누지 않은 탭의 그룹 탭 줄은 자리가 더 있어, 보이는 탭은 이 폭까지만 줄여 이름을 읽을 수 있게 둡니다.
const TAB_MIN_SHOWN = 160;
// 맨 위 줄에 그리는 칸 구간 수의 상한입니다. 넘는 구간은 스크롤 핸들 없이 잘라서 그립니다.
const SEG_SCROLLS = 8;

// HERDR 한국어 판: 사람이 이름을 붙이지 않은 에이전트 CLI · 셸의 탭은 일하는 폴더의 이름으로 부릅니다(어느 프로그램인지는 아이콘이 보여 줌).
const isAgent = p => Boolean(p?.program?.agent || p?.program?.colors?.length);
const placeName = p => (isAgent(p) || p?.program?.shell) && p.cwd ? folderName(p.cwd) : null;
// A tab Herdr named (unnamed, or after its program) follows its pane; a name the person gave stays.
function label(tab, lead) {
  const prog = lead?.program?.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  return (tab.name === prog || !tab.named) && placeName(lead) || base;
}

// HERDR 한국어 판: 에이전트 CLI 가 알려 준 대화 제목입니다(상태 표시는 뺌). 프로그램 이름 · 폴더 · 터미널 주소뿐이면 제목이 아니라 null 입니다.
function liveTitle(p) {
  if (!isAgent(p)) return null;
  const live = clean(p.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((p.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== p.terminal && live !== p.program.name && !path && !live.includes("@") && live.toLowerCase() !== p.program.key;
  return telling ? live : null;
}

// HERDR 한국어 판: 그룹 탭 이름입니다(창 머리 sheet-pane 의 label 과 같음). 터미널 주소("t16")는 이름으로 쓰지 않습니다.
function paneLabel(p) {
  const title = p.title && p.title !== p.terminal && !/^t\d+$/.test(p.title) ? p.title : null;
  return p.name || placeName(p) || ((isAgent(p) || p.program?.shell) && p.program.name) || title || p.program?.name || "terminal";
}
// 마우스를 올리면 나오는 글입니다. CLI · 셸은 이름 · 프로그램 · 대화 제목 · 전체 경로를 잇습니다.
const hintOf = (p, name) => placeName(p) ? `\u2060${[...new Set([p.name, p.program.name, liveTitle(p), folderOf(p.cwd)].filter(Boolean))].join(" · ")}` : name;

// HERDR 한국어 판: 대화 창 · 탭은 이름 앞의 에이전트 이름(Claude · Codex · Antigravity) 대신 아이콘을 답니다(panes() 의 chat, spaces() 탭의 chats).
// 글은 상태 표시(● · ⋯)와 대화 이름만 두고, 마우스를 올리면 에이전트까지 든 이름이 나옵니다.
// 대화 이름은 사람이 붙인 글이라 번역표를 거치지 않게 U+2060 을 앞에 붙입니다.
const chatText = chat => `\u2060${chat.mark}${chat.name}`;
const paneText = p => p.chat ? chatText(p.chat) : paneLabel(p);
const tabText = (tab, lead) => tab.chats ? tab.chats.map(chatText).join(" | ") : label(tab, lead);
// 한 탭에 나란히 연 대화들은 아이콘과 이름을 하나씩 이어 그립니다.
const chatFaces = (chats, opacity) => h_flex().min_w(0).max_w(170 + (chats.length - 1) * 21).gap(8).items_center()
  .children(chats.map(chat => h_flex().min_w(0).gap(7).items_center()
    .child(div().flex_none().opacity(opacity).child(image(chat.icon).size(14)))
    .child(div().min_w(0).truncate().child(chatText(chat)))));

// HERDR 한국어 판: 대화 탭과 에이전트 CLI 탭의 테두리는 그 에이전트의 대표색(src/programs.rs 의 brand)입니다. 색이 둘 이상이면(Antigravity 의 네 색, 한 탭에 나란히 연 다른 에이전트) 왼쪽부터 이어지는 그라데이션입니다.
let square = null;
const rect = () => square ??= PathBuilder.fill().move_to("0%", "0%").line_to("100%", "0%").line_to("100%", "100%").line_to("0%", "100%").close().build();
const EDGE = 1.5, CORNER = 9;
const brandOf = agents => [...new Set(agents.flatMap(agent => agent?.colors ?? []))];
const blend = colors => colors.length < 2 ? div().size_full().bg(colors[0])
  : h_flex().size_full().children(colors.slice(1).map((color, i) => globalThis.window.paint_path(rect(), Background.linear_gradient(90, colors[i], color)).flex_1().h_full()));
// 모서리 하나의 둥근 선입니다. 둥글기가 상자의 절반을 넘지 못해, 두 배 크기의 상자를 그리고 그 모서리 한 칸(size)만 보입니다.
// corner 는 둥근 모서리(tl · tr · bl · br)이고, 선은 그 모서리에 닿은 두 변에 있습니다.
const bend = (corner, size, color) => div().absolute().size(size).overflow_hidden().child(div().absolute().size(size * 2).border_color(color)
  .when(corner[0] === "t", el => el.top(0).border_t(EDGE)).when(corner[0] === "b", el => el.bottom(0).border_b(EDGE))
  .when(corner[1] === "l", el => el.left(0).border_l(EDGE)).when(corner[1] === "r", el => el.right(0).border_r(EDGE))[`rounded_${corner}`](size));
// 탭 안쪽을 따라 왼쪽 · 위 · 오른쪽 선을 그립니다. feet 는 활성 탭 아래 곡선(foot)이 있는 쪽으로, 그쪽 선은 곡선 앞에서 멈추고 footEdge 가 잇습니다.
function edge(colors, on, feet = {}) {
  const first = colors[0], last = colors[colors.length - 1];
  const side = color => div().absolute().top(CORNER).w(EDGE).bg(color);
  return div().absolute().top(0).bottom(0).left(on ? 0 : 1).right(on ? 0 : 1).opacity(on ? 1 : 0.45)
    .child(bend("tl", CORNER, first).top(0).left(0))
    .child(bend("tr", CORNER, last).top(0).right(0))
    .child(div().absolute().top(0).left(CORNER).right(CORNER).h(EDGE).child(blend(colors)))
    .child(side(first).left(0).bottom(feet.left ? CORNER : 0))
    .child(side(last).right(0).bottom(feet.right ? CORNER : 0));
}
// 활성 탭 아래 곡선을 따라 내용 칸까지 잇는 선입니다. 선의 안쪽이 곡선(반지름 9)과 맞고, 내용 칸 아래로 나가는 부분은 자릅니다.
const footEdge = (side, color) => div().absolute().bottom(0).w(CORNER + EDGE).h(CORNER).overflow_hidden()
  .child(bend(side === "left" ? "br" : "bl", CORNER + EDGE, color).top(0).left(0));

// HERDR 한국어 판: 12.5 크기 글의 어림 폭입니다(한글 · 한자 11.5, 대문자 · m · w 9, i · l 같은 좁은 글자와 빈칸 4.2, 그 밖 7.2).
// 탭을 얼마까지 줄일지 정할 때 씁니다. 이름이 잘리지 않게 실제보다 조금 넓게 잡습니다.
function textWidth(text) {
  const width = ch => /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uff00-\uff60]/.test(ch) ? 11.5 : /[A-HJ-Zmw@%&]/.test(ch) ? 9 : /[iIjlftr .,:;|'`()[\]!-]/.test(ch) ? 4.2 : 7.2;
  return [...text.replaceAll("\u2060", "")].reduce((sum, ch) => sum + width(ch), 0);
}

// HERDR 한국어 판: 홈 아래 폴더는 ~ 로 줄여 씁니다.
function folderOf(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : h && cwd.startsWith(h) && /[\\/]/.test(cwd[h.length]) ? "~" + cwd.slice(h.length) : cwd;
}

// 탭에 쓰는 폴더 이름입니다(홈은 ~). 번역표를 거치지 않게 U+2060 을 앞에 붙입니다.
function folderName(cwd) {
  const full = folderOf(cwd);
  return `\u2060${full.split(/[\\/]/).filter(Boolean).pop() ?? full}`;
}

// Black or white text, whichever reads better on a program's background.
function inkOn(hex) {
  const lin = v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  const [r, g, b] = [1, 3, 5].map(i => lin(parseInt(hex.slice(i, i + 2), 16)));
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (light + 0.05) / 0.05 >= 1.05 / (light + 0.05) ? "#000000" : "#ffffff";
}

function mix(background, foreground, weight) {
  return "#" + [1, 3, 5].map(i => {
    const base = parseInt(background.slice(i, i + 2), 16);
    const ink = parseInt(foreground.slice(i, i + 2), 16);
    return Math.round(base + (ink - base) * weight).toString(16).padStart(2, "0");
  }).join("");
}

function shownPanel(panel, body) {
  return panel && !panel.hidden ? body?.active ?? null : null;
}

function savedPanels() {
  try {
    const panels = JSON.parse(localStorage.getItem("panels") ?? "{}");
    if (panels && typeof panels === "object" && !Array.isArray(panels)) return panels;
  } catch {}
  return {};
}

export default class Tabs extends View {
  init(_props, cx) {
    // Opened as the popup listing tabs scrolled out of view.
    if (props()?.hidden) {
      // HERDR 한국어 판: panes 면 ids 가 그룹 탭의 창입니다.
      this.menu = { ids: props().hidden, panes: Boolean(props().panes), at: 0, focus: cx.focus_handle(), scroll: ScrollHandle.new() };
      this.menu.focus.focus();
      return;
    }
    this.pressed = null;
    // HERDR 한국어 판: 탭을 끄는 중인지와 놓으면 들어갈 자리(탭 줄의 0 ~ 탭 수)입니다.
    this.dragging = false;
    this.dropAt = null;
    // HERDR 한국어 판: 마우스가 올라간 그룹 탭과, 창을 끄는 동안 알린 놓을 자리({ pane, after })입니다.
    this.hoverPane = null;
    // HERDR 한국어 판: 오른쪽 단추 묶음의 폭입니다(나눈 탭의 칸 구간 끝을 자를 때 씀).
    this.rightWidth = 0;
    this.paneDrop = null;
    this.scroll = ScrollHandle.new();
    // HERDR 한국어 판: 칸 구간마다의 가로 스크롤과, 보이는 탭을 끌어온 마지막 기준입니다(칸 · 보이는 창 · 탭 수).
    // 스크롤 핸들은 그리는 중에 만들 수 없어 미리 SEG_SCROLLS 개를 만들어 두고 구간 순서대로 씁니다.
    this.segScrolls = Array.from({ length: SEG_SCROLLS }, () => ScrollHandle.new());
    this.segShown = new Map();
    this.swipe = { acc: 0, steps: 0, at: 0, last: 0 };
    this.shown = [];
    this.widths = new Map();
    this.edges = { left: [], right: [] };
  }

  // The scroll position only settles after layout: look once things have moved.
  measure(cx) {
    if (!this.shown.length || this.measuring) return;
    this.measuring = cx.timer.after(30, cx => {
      this.measuring = null;
      // Size observers schedule a fresh measurement when the strip gets space.
      const next = this.hidden(), key = e => `${e.left}|${e.right}`;
      if (key(next) !== key(this.edges)) { this.edges = next; cx.notify(); }
    });
  }

  // Tabs at least partly scrolled out of view on each side, nearest first.
  hidden() {
    const off = this.scroll.offset().x, view = this.scroll.viewport_size().width;
    const left = [], right = [];
    if (view <= 0) return { left, right };
    let x = 0;
    for (const { id } of this.shown) {
      const w = this.widths.get(id);
      if (w === undefined) return this.edges;
      // HERDR 한국어 판: 몇 px 잘린 것(반올림 차이)은 가려진 것으로 세지 않습니다. 보이는 탭이 가려진 탭 목록에 들어가던 것을 막습니다.
      if (x < off - 4) left.unshift(id);
      else if (x + w > off + view + 4) right.push(id);
      x += w;
    }
    return { left, right };
  }

  savePanel(space, value) {
    const panels = savedPanels();
    if (checking() || panels[space] === value) return;
    localStorage.setItem("panels", JSON.stringify({ ...panels, [space]: value }));
  }

  showPanel(value, cx) {
    const pending = { want: value };
    this.pending = pending;
    // The commands and a reset can both land before the next paint.
    cx.timer.after(1000, cx => {
      if (this.pending !== pending) return;
      this.pending = null;
      cx.notify();
    });
    if (value) {
      run("layout.select", { stack: "panel-body", child: value });
      run("layout.show", { id: "panel" });
    } else {
      run("layout.hide", { id: "panel" });
    }
  }

  choosePanel(space, value, cx) {
    if (space) this.savePanel(space.id, value);
    this.showPanel(value, cx);
  }

  syncSidebar(sidebar) {
    const previous = this.sidebarMode;
    const mode = this.sidebarMode = sidebarMode();
    if (!sidebar) return;

    const width = sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    // Only on a switch from rail, or while hidden: a visible sidebar being dragged narrow is the user's.
    if (mode === "hide" && !expanded(width) && (previous === "rail" || sidebar.hidden)) {
      if (previous === "rail" && !sidebar.hidden) hideSidebar();
      const remembered = shared(sidebarWidthKey());
      resizeSidebar(expanded(remembered) ? remembered : DEFAULT_SIDEBAR_WIDTH);
    } else if (mode === "rail" && previous === "hide" && sidebar.hidden) {
      if (expanded(width)) setShared(sidebarWidthKey(), width);
      resizeSidebar(railWidth());
      showSidebar();
    }
  }

  // One tab per wheel notch. A touchpad or smooth-scrolling mouse sends many
  // small events per gesture: a short swipe or one smoothed notch (about
  // 25 px) switches one tab, a longer swipe keeps going a tab per 60 px, at
  // most one every 100 ms so each shows.
  wheel(e) {
    if (e.delta_lines) {
      if (e.delta_lines.y) run(e.delta_lines.y > 0 ? "tab.prev" : "tab.next");
      return;
    }
    const s = this.swipe, now = Date.now();
    // Phases often arrive only as moves (a macOS touchpad included): a pause
    // or a turn starts a new gesture.
    if (e.touch_phase === "started" || now - s.at > 250 || e.delta.y * s.acc < 0) Object.assign(s, { acc: 0, steps: 0 });
    s.at = now;
    s.acc += e.delta.y;
    const need = s.steps ? 60 : 20;
    if (Math.abs(s.acc) < need || now - s.last < 100) return;
    s.acc -= Math.sign(s.acc) * need;
    s.steps++;
    s.last = now;
    run(e.delta.y > 0 ? "tab.prev" : "tab.next");
  }

  // The first space follows the saved layout clicks. Only a space switch
  // restores a panel from the tab row's own store.
  syncPanel(space, panel, body, enabled, cx) {
    if (!space || !panel) return;
    const now = shownPanel(panel, body);
    const stored = savedPanels()[space.id];
    if (space.id !== this.space) {
      const switching = this.space !== undefined;
      this.space = space.id;
      this.pending = null;
      const want = enabled.includes(stored) ? stored : null;
      if (switching && want !== now) {
        this.showPanel(want, cx);
        return;
      }
    }
    if (this.pending && this.pending.want !== now) return;
    this.pending = null;
    // Keep choices for panels available in a different composition.
    if (now !== null || typeof stored !== "string" || enabled.includes(stored)) {
      this.savePanel(space.id, now);
    }
  }

  renderMenu(t) {
    const close = () => closeOverlay(props().overlay);
    const allPanes = panes();
    const tabs = this.menu.panes
      ? this.menu.ids.map(id => allPanes.find(p => p.pane === id)).filter(Boolean).map(p => ({ id: p.pane, status: p.status, pane: p }))
      : (spaces().find(s => s.active)?.tabs ?? []).filter(tab => this.menu.ids.includes(tab.id));
    const pick = tab => { close(); if (tab.pane) run("pane.focus", { pane: tab.id }); else run("tab.select", { id: tab.id }); };
    return v_flex().id("hidden-tabs").track_focus(this.menu.focus).w_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
      .when(tabs.length > 9, el => el.h(300).overflow_y_scrollbar().mode("hover").track_scroll(this.menu.scroll))
      .on_key_down((e, cx) => {
        if (e.key === "escape") close();
        else if ((e.key === "up" || e.key === "down") && tabs.length) {
          this.menu.at = (this.menu.at + (e.key === "down" ? 1 : tabs.length - 1)) % tabs.length;
          if (tabs.length > 9) this.menu.scroll.scroll_to_item(this.menu.at);
        }
        else if (e.key === "enter") { if (tabs[this.menu.at]) pick(tabs[this.menu.at]); }
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .children(tabs.map((tab, i) => {
        const lead = tab.pane ?? allPanes.find(p => p.tab === tab.id && p.program?.agent) ?? allPanes.find(p => p.tab === tab.id);
        const program = tab.chats?.[0] ?? lead?.chat ?? lead?.program;
        return h_flex().id(`hidden-tab-${tab.id}`).h(31).px(8).gap(9).rounded(7).items_center().flex_none()
          .text_color(t.foreground).when(i === this.menu.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
          .on_click(() => pick(tab))
          .child(div().size(14).flex_none().when(Boolean(program?.icon), el => el.child(program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14))))
          .child(div().flex_1().min_w(0).truncate().child(tab.pane ? paneText(tab.pane) : tabText(tab, lead)))
          .when(tab.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
          .when(tab.status === "blocked" || tab.status === "done", el => el.child(div().size(6).rounded(3).flex_none().bg(t[tab.status])));
      }));
  }

  // HERDR 한국어 판: 누른 탭을 끄는 동안 들어갈 자리(at)를 고칩니다. 제자리(바로 앞 · 뒤)면 끄는 중이 아닙니다.
  dragOver(at, shown, e, cx) {
    if (!this.pressed || e.pressed_button !== "left") return;
    const from = shown.findIndex(tab => tab.id === this.pressed);
    const moving = from >= 0 && at !== from && at !== from + 1;
    const dropAt = moving ? at : null;
    if (moving === this.dragging && dropAt === this.dropAt) return;
    this.dragging = moving;
    this.dropAt = dropAt;
    cx.notify();
  }

  // 탭 줄에서 놓았습니다. 끄는 중이었으면 들어갈 자리로 옮깁니다(tab.move 의 index 는 1 부터, 옮기는 탭을 뺀 순서).
  drop(shown, cx) {
    const from = this.pressed, at = this.dropAt, dragging = this.dragging;
    this.pressed = null; this.dragging = false; this.dropAt = null;
    if (!dragging || !from || at === null) return;
    const src = shown.findIndex(tab => tab.id === from);
    if (src < 0) return;
    // HERDR 한국어 판: 탭 줄에는 떼어 낸 탭이 빠져 있어, 놓은 자리를 스페이스의 전체 탭 순서로 바꿉니다.
    const all = (spaces().find(p => p.active)?.tabs ?? []).map(tab => tab.id);
    const anchor = shown[Math.min(at, shown.length - 1)]?.id;
    const target = anchor === undefined ? all.length : all.indexOf(anchor) + (at >= shown.length ? 1 : 0);
    const fromAll = all.indexOf(from);
    run("tab.move", { id: from, index: target <= fromAll ? target + 1 : target });
    cx?.notify();
  }

  // HERDR 한국어 판: 창을 끄는 동안 포인터 아래의 그룹 탭과 그 앞 · 뒤를 앱에 알립니다(pane.drop_at). 놓으면 그 자리로 옮깁니다.
  overPane(pane, after, cx) {
    // `새 탭으로` 칸 위에서는 그 칸이 놓을 자리를 정합니다(그 칸 아래에 겹친 그룹 탭 줄이 덮어쓰지 않게).
    if (this.overTear) return;
    if (this.paneDrop?.pane === pane && this.paneDrop.after === after) return;
    this.paneDrop = { pane, after };
    run("pane.drop_at", { pane, after });
    cx.notify();
  }

  // HERDR 한국어 판: 떼어 낸 창의 탭을 탭이 여럿인 탭 줄로 끌면, 포인터 아래의 탭과 그 앞 · 뒤를 앱에 알립니다. 놓으면 그 자리에 따로 탭으로 돌아옵니다.
  overTab(tab, after, cx) {
    if (this.paneDrop?.tab === tab && this.paneDrop.after === after) return;
    this.paneDrop = { tab, after };
    run("pane.drop_at", { tab, after });
    cx.notify();
  }

  // HERDR 한국어 판: 창을 끄는 동안 `새 탭으로` 칸 위면 앱에 알립니다(pane.drop_at 의 new_tab). 놓으면 그 창을 떼어 새 탭으로 엽니다.
  overNewTab(cx) {
    if (this.paneDrop?.newTab) return;
    this.paneDrop = { newTab: true };
    run("pane.drop_at", { new_tab: true });
    cx.notify();
  }

  // 포인터가 탭 줄을 나가면 알린 자리를 지웁니다(그대로 두면 다른 곳에 놓아도 그 자리로 옮겨짐).
  leavePane(cx) {
    if (!this.paneDrop) return;
    this.paneDrop = null;
    run("pane.drop_at", {});
    cx.notify();
  }

  render(cx) {
    const t = theme();
    if (this.menu) return this.renderMenu(t);
    // HERDR 한국어 판: 떼어 낸 창의 탭 줄이면 그 탭 id 입니다(앱이 props 의 detached 로 줌). 그 창은 그 탭 하나만 보이고, 사이드바 · 패널이 없습니다.
    const own = props()?.detached ?? null;
    const space = own ? spaces().find(s => s.tabs.some(tab => tab.id === own)) : spaces().find(p => p.active);
    // 다른 OS 창에 떼어 낸 탭은 그 창에 있으므로 메인 창 탭 줄에 두지 않습니다.
    const shown = (space?.tabs ?? []).filter(tab => own ? tab.id === own : !tab.detached);
    const active = own ? shown.length - 1 : shown.findIndex(tab => tab.active);
    const selected = shown[active]?.id;
    const allPanes = panes();
    // HERDR 한국어 판: 스페이스에 탭이 하나뿐이고 나누지 않았으면(panes() 의 alone) 창 머리 대신 이 줄이 그 그룹의 탭을 그립니다.
    const members = allPanes.filter(p => p.tab === selected && p.alone).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const alone = members.length > 0;
    const current = alone ? members.find(o => o.shown) ?? members[0] : null;
    const paneDragging = allPanes.some(p => p.dragging);
    if (!paneDragging && this.paneDrop) this.paneDrop = null;
    if (!paneDragging) this.overTear = false;
    // HERDR 한국어 판: 끄는 창의 탭에 창이 둘 이상이면 탭 줄 오른쪽에 `새 탭으로` 칸을 둡니다(놓으면 그 창만 담은 새 탭).
    const dragged = allPanes.find(p => p.dragging && p.shown) ?? allPanes.find(p => p.dragging);
    // HERDR 한국어 판: 한 줄 탭 레이아웃(one_row)에서는 새 탭이 탭 줄을 두 줄로 만들어 `새 탭으로` 칸을 두지 않습니다(창 밖으로 끌면 새 창).
    // HERDR 한국어 판: 꺼낸 창에서 끌어 온 탭이면(incoming) 들어갈 자리에 그 탭의 이름을 단 칸을 끼워 보입니다.
    const incoming = !own && dragged && spaces().some(s => s.tabs.some(tab => tab.id === dragged.tab && tab.detached)) ? dragged : null;
    const canTear = Boolean(dragged) && !incoming && !dragged.one_row && allPanes.filter(p => p.tab === dragged.tab).length > 1;
    // HERDR 한국어 판: 나눈 탭에서 맨 위에 닿은 칸(panes() 의 lift)은 창 머리 대신 이 줄의 그 칸 자리에 그룹 탭을 그립니다.
    // lift 는 이 줄 기준 가로 자리(x, 폭)이고, 칸의 보이는 창에만 실립니다. 같은 그룹의 다른 창은 그 칸의 탭으로 같이 그립니다.
    const units = alone ? [] : allPanes.filter(p => p.tab === selected && p.lift).map(p => ({
      key: p.group ?? p.pane, x: p.lift.x, w: p.lift.w, current: p,
      members: p.group ? allPanes.filter(o => o.group === p.group).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)) : [p],
    }));
    // 탭 줄이 보이는 것으로 맞추는 칸입니다: 그룹 탭이면 보이는 창, 아니면 고른 탭입니다.
    const scrollKey = alone ? current.pane : selected;
    const scrollAt = alone ? members.indexOf(current) : active;
    // 떼어 낸 창의 상태(최대화 · 전체 화면 · 창 단추를 그릴지 · 초점 창)는 그 탭의 window 에 있습니다.
    const root = layout(), sidebar = own ? null : findNode(root, SIDEBAR.id), w = own ? { ...window(), ...shown[0]?.window } : window();
    if (!own) {
      rememberWidth(root, sidebar);
      this.syncSidebar(sidebar);
    }
    // HERDR 한국어 판: 사이드바가 있어도 내용 칸을 오른쪽과 같은 여백만큼 띄웁니다.
    // 사이드바에 붙이면 내용 칸의 둥근 모서리와 활성 탭 아래 곡선이 이어져 턱처럼 보입니다.
    const leftMargin = findNode(root, "sheet-left-margin");
    if (!own && leftMargin?.hidden) run("layout.show", { id: "sheet-left-margin" });
    const sheetInset = leftMargin?.size?.px ?? 0;
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(0, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 0;
    if (scrollKey !== this.selected || scrollAt !== this.selectedIndex) {
      this.selected = scrollKey;
      this.selectedIndex = scrollAt;
      if (scrollAt >= 0) this.scroll.scroll_to_item(scrollAt);
    }
    // HERDR 한국어 판: 레이아웃의 panel-body 에 대화 목록(sessions)이 있으면 그 버튼도 둡니다.
    // 패널이 왼쪽 메뉴 안에 있으면(탭 줄로 바꿔 봄) 이 줄에는 패널 단추를 두지 않습니다.
    const sidePanel = Boolean(findNode(sidebar, "panel-body"));
    const chats = !sidePanel && !own && Boolean(findNode(root, "panel-body")?.children?.some(c => c.id === "sessions"));
    const enabled = sidePanel || own ? [] : [...(shared("workspace.panels") ?? ["files", "changes"]), ...(chats ? ["sessions"] : [])];
    const windows = w?.platform === "windows";
    const rowWidth = (this.rowWidth ?? Infinity) / settings().zoom;
    const captions = w?.buttons ? 3 * (windows ? 28 : 22) + 2 * 8 + 16 : 0;
    const restore = sidebar?.hidden ? 28 : 0;
    const compact = rowWidth - Math.max(11, lightsPadding) - 12 - captions - restore - 28 < 90;
    // HERDR 한국어 판: 첫 탭은 내용 칸 왼쪽 선(sheetInset)에서 시작하고(flush), 활성이면 왼쪽 곡선 없이 내용 칸 왼쪽 선으로 곧게 이어집니다.
    // 내용 칸의 왼쪽 위 모서리는 각져 있습니다(defaults/layouts/main.json 의 sheet). 둥근 모서리와 탭 곡선이 만나 생기던 턱을 없앱니다.
    const left = Math.max((compact ? 4 : 0) + sheetInset, lightsPadding);
    const flush = !compact && left === sheetInset;
    const right = compact ? 4 : 12;
    const captionWidth = w?.buttons && compact ? 3 * 20 + 2 * 4 : captions;
    const tabRoom = rowWidth - left - right - restore - captionWidth - 28;
    // Keep room for the active tab before giving any of it to the panels.
    // 대화(sessions) 단추는 자리가 모자라면 먼저 뺍니다. 파일 · 변경 사항 단추는 원본과 같은 폭에서 보입니다.
    const panelWidths = (enabled.includes("files") ? 64 : 0) + (enabled.includes("changes") ? 86 : 0) + (chats ? 72 : 0);
    const iconWidths = enabled.filter(panel => panel === "files" || panel === "changes").length * 32;
    const panelLabels = tabRoom >= 110 + panelWidths;
    const panelIcons = panelLabels || tabRoom >= 110 + iconWidths;
    const chatButton = chats && (panelLabels || tabRoom >= 110 + iconWidths + 32);
    const tabWidth = tabRoom - (panelLabels ? panelWidths : panelIcons ? iconWidths + (chatButton ? 32 : 0) : 0);
    const narrowTab = tabWidth < 145;

    const stop = (_e, cx) => cx.stop_propagation();
    // HERDR 한국어 판: + 는 새 메뉴를 열고, 거기서 고른 것은 `pane` 의 그룹에 탭으로 들어갑니다(떼어 낸 창의 + 면 그 창에).
    const openNew = pane => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512, ...(pane ? { props: { pane } } : {}) });
    const button = (id, icon, label, action, round = false, size = round ? 22 : 28) => div().id(id).size(size).flex_none().flex().items_center().justify_center()
      .rounded(round ? size / 2 : 6).when(round, el => el.bg(t.raised)).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .accessibility_label(label).when(!paneDragging, el => el.tooltip(label)).on_mouse_down("left", stop).on_click(action).child(icon);
    // A full-screen program that paints its own background (black, say) fills the sheet under the
    // active tab: the tab takes that color too, so it still reads as part of the sheet.
    const onSheet = allPanes.filter(p => p.tab === selected);
    const sheetColor = (alone ? current : onSheet.find(p => p.zoomed) ?? (onSheet.length === 1 ? onSheet[0] : null))?.program_background ?? null;
    const sheetInk = sheetColor && inkOn(sheetColor);
    const closeInk = sheetColor && mix(sheetColor, sheetInk, 0.78);
    const foot = side => svg(`mods/sheet-tabs/foot-${side}.svg`).size(9).absolute().bottom(0).text_color(sheetColor ?? t.background);
    const item = (c, i) => {
      const lead = allPanes.find(p => p.tab === c.id && p.program?.agent) ?? allPanes.find(p => p.tab === c.id);
      // 사람이 이름을 바꾼 대화 탭도 에이전트의 아이콘 · 색은 그대로 보입니다.
      const program = lead?.chat ?? lead?.program;
      const name = label(c, lead);
      const programSheet = c.active && sheetColor;
      const ink = c.active ? sheetInk ?? t.foreground : t.muted;
      const squeeze = c.active && narrowTab;
      const mark = incoming && this.paneDrop?.tab === c.id ? this.paneDrop : null;
      const colors = brandOf(c.chats ?? [program]);
      const feet = { left: c.active && !compact && !(flush && i === 0), right: c.active && !compact };
      const tab = h_flex().id(`tab-${c.id}`).h(TAB_HEIGHT).px(squeeze ? 4 : 13).gap(squeeze ? 4 : 7).rounded_t(9).items_center().flex_none().text_size(12.5)
        .when(c.active, el => el.bg(sheetColor ?? t.background).font_medium()
          .when(Number.isFinite(tabWidth), tab => tab.max_w(Math.max(0, tabWidth - (compact ? 0 : 18))).when(!paneDragging, el => el.tooltip(c.chats ? name : hintOf(lead, name)))))
        .when(!programSheet, el => el.hover(s => s.bg(t.hover)))
        .text_color(ink)
        // HERDR 한국어 판: 보이지 않는 탭은 끌어서 보이는 창 가장자리에 놓으면 그쪽에 나눠 붙습니다(tab.drag). 탭 줄에 놓으면 지금처럼 고르기 · 순서 바꾸기입니다.
        // 보이는 탭도 tab.drag 로 끌어, 창 밖으로 놓으면 새 창으로 떼어 냅니다(자기 창에는 붙지 않음).
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = c.id; if (e.click_count === 2) run("tab.rename", { id: c.id }); else run("tab.drag", { id: c.id }); })
        .on_mouse_up("left", () => {
          // 끄는 중이면 탭 줄(sheet-tab-row)의 놓기가 들어갈 자리로 옮깁니다.
          if (this.dragging) return;
          const from = this.pressed; this.pressed = null;
          if (from && from !== c.id && shown.some(tab => tab.id === from)) run("tab.move", { id: from, index: i + 1 });
          else run("tab.select", { id: c.id });
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); })
        .when(colors.length > 0, el => el.relative().child(edge(colors, c.active, feet)))
        .when(Boolean(c.chats), el => el.child(chatFaces(c.chats, c.active ? 1 : 0.6)))
        .when(!c.chats && Boolean(program?.icon), el => el.child(div().flex_none().opacity(c.active ? 1 : 0.6)
          .child(program.tint ? svg(program.icon).size(14).text_color(ink) : image(program.icon).size(14))))
        .when(!c.chats, el => el.child(div().min_w(0).max_w(170).truncate().child(name)))
        .when(!squeeze && Boolean(c.zoomed), el => el.child(svg("mods/pane/unzoom.svg").size(12).flex_none().text_color(t.accent)))
        .when(!squeeze && c.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(!squeeze && (c.status === "blocked" || c.status === "done"), el => el.child(div().size(6).rounded(3).bg(t[c.status])))
        .when(c.active && !squeeze, el => el.child(div().id(`close-${c.id}`).flex_none().text_color(closeInk ?? t.dim).hover(s => s.text_color(ink))
          .accessibility_label("Close tab").tooltip("Close tab")
          .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); }).child(svg("mods/pane/close.svg").size(12))));
      return h_flex().id(`tab-slot-${c.id}`).relative().h(TAB_HEIGHT).items_start().flex_none()
        .when(c.active && !compact, el => flush && i === 0 ? el.pr(9) : el.px(9))
        // HERDR 한국어 판: 끄는 동안 탭의 왼쪽 반이면 앞, 오른쪽 반이면 뒤를 들어갈 자리로 보입니다.
        .on_mouse_move((e, cx) => {
          if (!incoming) return this.dragOver(e.local_position.x < e.bounds.width / 2 ? i : i + 1, shown, e, cx);
          const slot = mark ? slotWidth * settings().zoom : 0;
          this.overTab(c.id, e.local_position.x - (mark?.after ? 0 : slot) >= (e.bounds.width - slot) / 2, cx);
        })
        .when(this.dragging && c.id === this.pressed, el => el.opacity(0.5))
        .when(this.dragging && this.dropAt === i, el => el.child(div().absolute().left(0).top(6).bottom(0).w(2).rounded(1).bg(t.accent)))
        .when(this.dragging && this.dropAt === shown.length && i === shown.length - 1,
          el => el.child(div().absolute().right(0).top(6).bottom(0).w(2).rounded(1).bg(t.accent)))
        // A rename or status dot on this or an earlier tab can push the active one out.
        .on_size_change((size, cx) => {
          if (incoming) return;
          this.widths.set(c.id, size.width / settings().zoom);
          if (i <= active) { this.scroll.scroll_to_item(active); cx.notify(); }
          this.measure(cx);
        })
        .when(Boolean(mark) && !mark.after, el => el.child(slotFor(false)))
        .child(tab)
        .when(Boolean(mark) && mark.after, el => el.child(slotFor(true)))
        .when(feet.left, el => el.child(foot("left").left(mark && !mark.after ? slotWidth : 0))
          .when(colors.length > 0, el => el.child(footEdge("left", colors[0]).left(mark && !mark.after ? slotWidth : 0))))
        .when(feet.right, el => el.child(foot("right").right(mark && mark.after ? slotWidth : 0))
          .when(colors.length > 0, el => el.child(footEdge("right", colors[colors.length - 1]).right(mark && mark.after ? slotWidth : 0))));
    };
    // HERDR 한국어 판: 이름이 다 보이는 탭 하나의 폭입니다(여백 · 아이콘 · 상태 · 닫기 포함). 활성 탭은 양옆 곡선 자리가 더 있습니다.
    const tabNeed = (name, on, status) => Math.min(170, Math.ceil(textWidth(name))) + 68 + (on ? 18 : 0) + (status === "working" ? 19 : status === "blocked" || status === "done" ? 13 : 0);
    // HERDR 한국어 판: 꺼낸 창에서 끌어 온 탭이 들어갈 칸입니다. 폭을 정해 두어, 끼운 칸을 뺀 탭의 앞 · 뒤 반을 셉니다(groupItem 의 on_mouse_move).
    const slotWidth = incoming ? Math.min(170, Math.ceil(textWidth(paneText(incoming)))) + 54 : 0;
    const slotFor = after => h_flex().id("tab-incoming").h(TAB_HEIGHT).w(slotWidth - 6).flex_none().px(10).gap(6).items_center().rounded_t(9).text_size(12.5)
      .when(after, el => el.ml(6)).when(!after, el => el.mr(6))
      .border_1().border_color(t.accent).bg(mix(t.chrome, t.accent, 0.18)).text_color(t.foreground)
      .when(Boolean((incoming.chat ?? incoming.program)?.icon), el => el.child(div().flex_none()
        .child(incoming.program?.tint ? svg(incoming.program.icon).size(14).text_color(t.foreground) : image((incoming.chat ?? incoming.program).icon).size(14))))
      .child(div().flex_1().min_w(0).truncate().child(paneText(incoming)));
    // HERDR 한국어 판: 그룹 탭 하나입니다(창 머리 sheet-pane 의 탭과 같은 동작).
    // 누르면 그 창을 보이고, 누른 채 끌면 옮기며(pane.drag), 두 번 누르면 이름을 바꿉니다.
    // shown: 그 칸에서 보이는 창, lead: 초점이 그 칸에 있는지(나눈 탭에서 초점 없는 칸의 보이는 탭은 흐리게 씁니다).
    // 자리가 모자라면 탭이 TAB_MIN(이름이 짧으면 그 이름의 폭) 까지 줄고 넘친 글은 탭 안에서 잘립니다. sized: 탭의 폭이 정해지면 부를 함수입니다.
    // tight: 줄여야 하는 자리면 안 보이는 닫기 단추의 자리까지 이름에 씁니다. 마우스를 올리면 단추가 이름 끝에 겹쳐 나옵니다.
    const groupItem = (o, i, { shown = current, lead = true, tight = false, sized = null } = {}) => {
      const on = o === shown;
      const program = o.chat ?? o.program;
      const name = paneLabel(o), text = paneText(o);
      const ink = on && lead ? sheetInk ?? t.foreground : t.muted;
      const squeeze = on && narrowTab;
      const closable = on || this.hoverPane === o.pane;
      const least = tight ? Math.max(40, Math.min(tabNeed(text, on, o.status), on && alone ? TAB_MIN_SHOWN : TAB_MIN, tabWidth)) : 0;
      const mark = paneDragging && this.paneDrop?.pane === o.pane ? this.paneDrop : null;
      const colors = brandOf([program]);
      const feet = { left: on && !compact && !(flush && i === 0), right: on && !compact };
      const tab = h_flex().id(`gtab-${o.pane}`).h(TAB_HEIGHT).px(squeeze ? 4 : alone ? 13 : 10).gap(squeeze ? 4 : alone ? 7 : 6).rounded_t(9).items_center().text_size(12.5)
        // 자리(gtab-slot)의 가장 작은 폭이 이름보다 넓으면 탭이 그 자리를 채웁니다. 안 채우면 테두리 · 아래 곡선 사이가 벌어집니다.
        .flex_auto().min_w(0).overflow_hidden()
        .when(on, el => el.bg(sheetColor ?? t.background).font_medium()
          .when(Number.isFinite(tabWidth), tab => tab.max_w(Math.max(0, tabWidth - (compact ? 0 : 18)))))
        .when(on || tight || colors.length > 0, el => el.relative())
        // 초점 없는 칸의 보이는 탭은 글처럼 테두리도 흐리게 둡니다.
        .when(colors.length > 0, el => el.child(edge(colors, on, feet).when(on && !lead, el => el.opacity(0.6))))
        // 끄는 동안에는 이름 풍선이 들어갈 자리를 가리므로 띄우지 않습니다.
        .when((on || tight) && !paneDragging, el => el.tooltip(hintOf(o, name)))
        .when(!(on && sheetColor), el => el.hover(s => s.bg(t.hover)))
        .text_color(ink)
        .on_hover((hovered, cx) => { this.hoverPane = hovered ? o.pane : this.hoverPane === o.pane ? null : this.hoverPane; cx.notify(); })
        .on_mouse_down("left", (e, cx) => {
          cx.stop_propagation();
          if (e.click_count === 2) { run("pane.rename", { pane: o.pane }); return; }
          if (!on || !o.focused) run("pane.focus", { pane: o.pane });
          run("pane.drag", { pane: o.pane });
        })
        // HERDR 한국어 판: 오른쪽 클릭은 그 창의 메뉴(확대 · 새 탭으로 열기 등)입니다.
        .on_mouse_down("right", (_e, cx) => {
          cx.stop_propagation();
          openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "pane", target: { pane: o.pane, terminal: o.terminal } } });
        })
        .when(Boolean(program?.icon), el => el.child(div().flex_none().opacity(on ? 1 : 0.6)
          .child(program.tint ? svg(program.icon).size(14).text_color(ink) : image(program.icon).size(14))))
        .child(div().min_w(0).max_w(170).truncate().child(text))
        .when(!squeeze && o.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(!squeeze && (o.status === "blocked" || o.status === "done"), el => el.child(div().size(6).rounded(3).bg(t[o.status])))
        .when(!squeeze && (closable || !tight), el => el.child(div().id(`gclose-${o.pane}`).flex_none().text_color(closeInk ?? t.dim).hover(s => s.text_color(ink))
          .when(!closable, el => el.opacity(0))
          .when(tight && !on, el => el.absolute().right(6).top(8).size(18).rounded(4).flex().items_center().justify_center().bg(t.raised))
          .accessibility_label("Close tab").tooltip("Close tab")
          .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run("pane.close", { pane: o.pane }); }).child(svg("mods/pane/close.svg").size(12))));
      return h_flex().id(`gtab-slot-${o.pane}`).relative().h(TAB_HEIGHT).items_start().min_w(least)
        .when(Boolean(sized), el => el.on_size_change(sized))
        .when(on && !compact, el => flush && i === 0 ? el.pr(9) : el.px(9))
        // 창을 끄는 동안 탭의 왼쪽 반이면 앞, 오른쪽 반이면 뒤를 놓을 자리로 알리고 세로줄로 보입니다.
        .on_mouse_move((e, cx) => {
          if (!paneDragging) return;
          // 이 탭을 감싼 칸 구간이 같은 움직임으로 "마지막 탭 뒤" 를 덮어쓰지 않게 합니다.
          cx.stop_propagation();
          // 끼운 칸(slotFor)은 빼고 탭의 가운데를 셉니다. 칸까지 세면 칸이 생길 때마다 가운데가 옮겨져 앞뒤로 깜박입니다.
          const slot = mark && incoming ? slotWidth * settings().zoom : 0;
          this.overPane(o.pane, e.local_position.x - (mark?.after ? 0 : slot) >= (e.bounds.width - slot) / 2, cx);
        })
        .when(Boolean(o.dragging), el => el.opacity(0.5))
        .when(Boolean(mark) && !incoming, el => el.child(div().absolute().top(6).bottom(0).w(2).rounded(1).bg(t.accent)
          .when(mark.after, d => d.right(0)).when(!mark.after, d => d.left(0))))
        .when(Boolean(mark) && Boolean(incoming) && !mark.after, el => el.child(slotFor(false)))
        .child(tab)
        .when(Boolean(mark) && Boolean(incoming) && mark.after, el => el.child(slotFor(true)))
        .when(feet.left, el => el.child(foot("left").left(mark && incoming && !mark.after ? slotWidth : 0))
          .when(colors.length > 0, el => el.child(footEdge("left", colors[0]).left(mark && incoming && !mark.after ? slotWidth : 0).when(!lead, el => el.opacity(0.6)))))
        .when(feet.right, el => el.child(foot("right").right(mark && incoming && mark.after ? slotWidth : 0))
          .when(colors.length > 0, el => el.child(footEdge("right", colors[colors.length - 1]).right(mark && incoming && mark.after ? slotWidth : 0).when(!lead, el => el.opacity(0.6)))));
    };
    // 그룹 탭의 폭이 바뀌면 보이는 탭을 다시 끌어오고, 가려진 탭을 다시 셉니다(Herdr 탭의 tab-slot 과 같음).
    const groupSized = (o, i) => (size, cx) => {
      // 끌어 온 탭의 칸을 끼운 동안의 폭은 재지 않습니다(탭 줄이 밀려 놓을 자리가 흔들림).
      if (incoming) return;
      this.widths.set(o.pane, size.width / settings().zoom);
      if (i <= scrollAt) { this.scroll.scroll_to_item(scrollAt); cx.notify(); }
      this.measure(cx);
    };
    const leadOf = c => allPanes.find(p => p.tab === c.id && p.program?.agent) ?? allPanes.find(p => p.tab === c.id);
    const groupNeed = (list, front) => list.reduce((sum, o) => sum + tabNeed(paneText(o), o === front, o.status), 0) + (incoming && this.paneDrop && list.some(o => o.pane === this.paneDrop.pane) ? slotWidth : 0);
    // HERDR 한국어 판: 칸 구간의 가로 자리입니다. 왼쪽은 창 단추 · 사이드바 열기 단추 뒤에서, 오른쪽은 패널 · 창 단추 앞에서 자릅니다.
    const span = (u) => ({
      start: Math.max(u.x, left + restore),
      end: Math.min(u.x + u.w, (Number.isFinite(rowWidth) ? rowWidth : u.x + u.w) - this.rightWidth - right),
    });
    // HERDR 한국어 판: 나눈 탭의 칸 구간 하나입니다. 그 칸의 그룹 탭과 + (그 칸에 새 탭)를 둡니다.
    const segment = (u, n) => {
      const { start, end } = span(u);
      if (end - start < 60) return null;
      const lead = u.members.some(o => own ? o.pane === w.focused : o.focused);
      const tight = groupNeed(u.members, u.current) > end - start - 30;
      const last = u.members[u.members.length - 1].pane;
      const scroll = this.segScrolls[n] ?? null;
      // 보이는 창이 바뀌거나 탭 수가 바뀌면 그 탭을 스크롤 안으로 끌어옵니다(한 번만, 그 뒤 손으로 스크롤한 자리는 그대로).
      const shownKey = `${u.current.pane}:${u.members.length}`, shownAt = Math.max(0, u.members.indexOf(u.current));
      const reveal = (_size, cx) => {
        if (!scroll || this.segShown.get(u.key) === shownKey) return;
        this.segShown.set(u.key, shownKey);
        scroll.scroll_to_item(shownAt);
        cx.notify();
      };
      const plus = div().h(TAB_HEIGHT).flex_none().flex().items_center().pl(2)
        .child(button(`seg-new-${u.key}`, svg("mods/workspace-chrome/plus.svg").size(14), "New tab", () => {
          if (!lead) run("pane.focus", { pane: u.current.pane });
          openNew(u.current.pane);
        }));
      return h_flex().id(`seg-${u.key}`).absolute().left(start).w(end - start).bottom(0).h(TAB_HEIGHT).items_end().overflow_hidden()
        // 탭이 없는 빈자리에 놓으면 그 칸의 마지막 탭 뒤입니다.
        .on_mouse_move((_e, cx) => { if (paneDragging) this.overPane(last, true, cx); })
        .child(h_flex().id(`seg-tabs-${u.key}`).min_w(0).h_full().items_end().overflow_x_scroll().when(Boolean(scroll), el => el.track_scroll(scroll))
          .children(u.members.map((o, i) => groupItem(o, i, { shown: u.current, lead, tight, sized: o === u.current ? reveal : null }))))
        .child(plus)
        .child(div().flex_1().min_w(0).h_full());
    };
    // HERDR 한국어 판: 이 줄에 그리는 탭들입니다. 나누지 않은 탭이면 그 그룹의 탭이고, 나눈 탭 하나면 칸 구간이 그려 비어 있습니다.
    const strip = alone ? members.map(o => ({ id: o.pane })) : shown.length > 1 ? shown : [];
    this.shown = strip;
    const ids = new Set(strip.map(tab => tab.id));
    for (const id of this.widths.keys()) if (!ids.has(id)) this.widths.delete(id);
    if (!strip.length) {
      this.measuring?.cancel();
      this.measuring = null;
      this.edges = { left: [], right: [] };
    }
    const stripNeed = alone ? groupNeed(members, current)
      : strip.reduce((sum, tab) => sum + (this.widths.get(tab.id) ?? tabNeed(tabText(tab, leadOf(tab)), tab.active, tab.status)), 0) + (incoming && this.paneDrop?.tab ? slotWidth : 0);
    const stripRoom = rowWidth - left - right - restore - this.rightWidth - 28;
    const tight = stripNeed > stripRoom;
    const shape = `${[...ids]}|${scrollKey}|${this.rowWidth}`;
    if (shape !== this.shape) { this.shape = shape; this.measure(cx); }
    const hiddenLeft = this.edges.left.filter(id => ids.has(id)), hiddenRight = this.edges.right.filter(id => ids.has(id));
    // How many tabs are off that side; a click lists them.
    const more = (side, hidden) => div().h(TAB_HEIGHT).self_end().flex_none().flex().items_center().when(side === "left", el => el.mr(4)).when(side === "right", el => el.ml(4).mr(6))
      .child(h_flex().id(`more-${side}`).h(22).px(7).items_center().rounded(11).text_size(11.5).font_medium()
        .bg(t.raised).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
        .accessibility_label(`${hidden.length} more tabs`).tooltip(`${hidden.length} more`)
        .on_mouse_down("left", stop).on_click(() => openOverlay({ mod: "sheet-tabs", kind: "popup", width: 220,
          height: Math.min(310, hidden.length * 31 + 10), props: { hidden, panes: alone } }))
        .child(side === "left" ? `‹ ${hidden.length}` : `${hidden.length} ›`));
    const fade = side => div().absolute().top(0).h_full().w(36).when(side === "left", el => el.left(0)).when(side === "right", el => el.right(0))
      .child(globalThis.window.paint_path(rect(), Background.linear_gradient(side === "left" ? 270 : 90, `${t.chrome}00`, t.chrome)).absolute().top(0).left(0).size_full());
    const panel = sidePanel ? null : findNode(root, "panel"), body = findNode(root, "panel-body");
    if (!own) this.syncPanel(space, panel, body, enabled, cx);
    const panelButton = (id, label, icon) => {
      const on = panel && !panel.hidden && body?.active === id;
      return h_flex().id(`panel-${id}`).h(28).px(9).gap(6).flex_none().items_center().rounded(7)
        .accessibility_label(label).when(!panelLabels, el => el.tooltip(label))
        .text_size(12.5).when(on, el => el.bg(t.selected)).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click((_e, cx) => this.choosePanel(space, on ? null : id, cx)).child(svg(icon).size(14)).when(panelLabels, el => el.child(label));
    };
    const windowIcon = name => svg(`mods/tabs/win-${name}.svg`).size(windows && !compact ? 16 : 14);
    const captionSize = compact ? 20 : windows ? 28 : 22;
    // HERDR 한국어 판: + 와 그 뒤 빈자리로 끌면 마지막 탭 뒤가 들어갈 자리입니다.
    const overEnd = (e, cx) => {
      if (alone && paneDragging) this.overPane(members[members.length - 1].pane, true, cx);
      else if (incoming && shown.length > 1) this.overTab(shown[shown.length - 1].id, true, cx);
      else this.dragOver(shown.length, shown, e, cx);
    };
    return h_flex().id("sheet-tab-row").relative().size_full().min_w(0).pl(left).pr(right)
      .on_size_change(({ width }, cx) => {
        if (width === this.rowWidth) return;
        this.rowWidth = width;
        cx.notify();
      })
      .on_hover((hovered, cx) => { if (!hovered) this.leavePane(cx); })
      .on_window_mouse_move((e, cx) => {
        if (e.pressed_button === "left") return;
        const was = this.dragging;
        this.pressed = null; this.dragging = false; this.dropAt = null;
        if (was) cx?.notify();
      })
      .on_mouse_up("left", (_e, cx) => this.drop(shown, cx))
      .on_scroll_wheel((e, cx) => { if (!own) this.wheel(e); this.measure(cx); })
      .when(Boolean(sidebar?.hidden), el => el.child(h_flex().h(TAB_HEIGHT).self_end().flex_none().items_center()
        .child(Button.new("restore-sidebar").size(28).flex_none().flex().items_center().justify_center().rounded(6)
          .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).focus(s => s.bg(t.selected))
          .accessibility_label("Show sidebar").tooltip("Show sidebar").on_mouse_down("left", stop)
          .on_click(toggleSidebar).child(svg("mods/workspace-chrome/sidebar.svg").size(15)))))
      .when(hiddenLeft.length > 0, el => el.child(more("left", hiddenLeft)))
      .child(div().relative().flex_initial().min_w(0).h_full()
        .child(h_flex().id("tab-scroll").h_full().items_end().overflow_x_scroll().track_scroll(this.scroll)
          .on_size_change((_size, cx) => { if (scrollAt >= 0) { this.scroll.scroll_to_item(scrollAt); cx.notify(); } this.measure(cx); })
          // HERDR 한국어 판: 하나뿐인 탭을 나누지 않았으면 그 그룹의 탭을, Herdr 탭이 둘 이상이면 Herdr 탭을 둡니다.
          // 나눈 탭 하나면 여기는 비고, 칸마다 창 머리가 그룹 탭을 그립니다.
          .children(alone ? members.map((o, i) => groupItem(o, i, { tight, sized: groupSized(o, i) })) : strip.map(item)))
        .when(hiddenLeft.length > 0, el => el.child(fade("left")))
        .when(hiddenRight.length > 0, el => el.child(fade("right"))))
      .when(hiddenRight.length > 0, el => el.child(more("right", hiddenRight)))
      // HERDR 한국어 판: 나눈 탭 하나면 + 는 창 머리의 그룹 탭 줄 끝에 있습니다. 여기에는 그룹 탭을 그릴 때, 탭이 없거나(빈 스페이스) 여럿일 때 둡니다.
      .when(shown.length !== 1 || alone, el => el.child(div().id("tab-new-slot").h(TAB_HEIGHT).self_end().flex_none().flex().items_center().on_mouse_move(overEnd)
        .child(button("tab-new", svg("mods/workspace-chrome/plus.svg").size(15), "New tab", () => openNew(current?.pane)))))
      // HERDR 한국어 판: 탭 뒤 빈자리로 끌면 맨 끝이 들어갈 자리입니다. 그룹 탭을 그릴 때는 보이는 창의 폴더 · 브랜치를 둡니다(창 머리에 있던 것).
      .child(div().id("tab-row-end").flex_1().min_w(0).h_full().flex().items_end()
        .on_mouse_move(overEnd)
        .when(alone && Boolean(current?.cwd), el => el.child(h_flex().h(TAB_HEIGHT).flex_1().min_w(0).px(8).items_center().justify_end()
          .text_size(12).text_color(t.dim).child(div().min_w(0).truncate()
            .child(current.branch ? `${folderOf(current.cwd)} · ${current.branch}` : folderOf(current.cwd))))))
      // HERDR 한국어 판: 나눈 탭의 칸 구간들입니다(그 칸의 자리에 겹쳐 그림).
      .children(units.map(segment).filter(Boolean))
      // HERDR 한국어 판: 창을 끄는 동안만 보이는 `새 탭으로` 칸입니다. 칸 구간 위에 겹쳐 그려 포인터를 먼저 받습니다.
      .when(canTear, el => {
        const on = Boolean(this.paneDrop?.newTab);
        const ink = on ? (t.solid_foreground ?? t.background) : t.muted;
        return el.child(h_flex().id("tear-to-tab").absolute().bottom(0).h(TAB_HEIGHT).right(right + this.rightWidth + 6).items_center()
          .on_hover((hovered, cx) => {
            this.overTear = hovered;
            if (!hovered && this.paneDrop?.newTab) this.leavePane(cx);
          })
          .on_mouse_move((_e, cx) => { cx.stop_propagation(); this.overTear = true; this.overNewTab(cx); })
          .child(h_flex().h(TAB_HEIGHT - 9).px(10).gap(5).items_center().rounded(6).border_1().text_size(12)
            .border_color(on ? t.accent : t.border).bg(on ? t.accent : t.background).text_color(ink)
            .child(svg("mods/workspace-chrome/plus.svg").size(13).text_color(ink))
            .child("To a new tab")));
      })
      .child(h_flex().h(TAB_HEIGHT).self_end().flex_none().items_center()
        .on_size_change(({ width }, cx) => {
          const w = width / settings().zoom;
          if (Math.abs(w - this.rightWidth) > 0.5) { this.rightWidth = w; cx.notify(); }
        })
        .when(panelIcons && enabled.includes("files"), el => el.child(panelButton("files", "Files", "mods/files/file.svg")))
        .when(panelIcons && enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))
        .when(chatButton, el => el.child(panelButton("sessions", "Chats", "mods/chat/chats.svg")))
        .when(w?.buttons, el => el.child(h_flex().ml(compact ? 0 : 16).gap(compact ? 4 : 8).flex_none()
          .child(button("minimize", windowIcon("min"), "Minimize", () => run("window.minimize", own ? { tab: own } : {}), !windows, captionSize))
          .child(button("maximize", windowIcon(w.maximized ? "restore" : "max"), w.maximized ? "Restore" : "Maximize", () => run("window.maximize", own ? { tab: own } : {}), !windows, captionSize))
          .child(button("close-window", windowIcon("close"), "Close window", () => run("window.close", own ? { tab: own } : {}), !windows, captionSize)))));
  }
}
