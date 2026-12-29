import { View, div, svg, image, PathBuilder, Background } from "gpui-kit";
import { h_flex, ScrollHandle } from "gpui-base";
import { panes, props, run, theme, home, openOverlay } from "herdr";

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

function folder(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : h && cwd.startsWith(h) && /[\\/]/.test(cwd[h.length]) ? "~" + cwd.slice(h.length) : cwd;
}

// HERDR 한국어 판: 탭에 쓰는 폴더 이름입니다(탭 줄 sheet-tabs 의 folderName 과 같음).
function folderName(cwd) {
  const full = folder(cwd);
  return `\u2060${full.split(/[\\/]/).filter(Boolean).pop() ?? full}`;
}

function programInk(theme, background) {
  const rgb = [1, 3, 5].map(i => parseInt(background.slice(i, i + 2), 16));
  const linear = channel => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  const light = 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
  const black = (light + 0.05) / 0.05;
  const white = 1.05 / (light + 0.05);
  const ink = black >= white ? 0 : 255;
  const mix = weight => "#" + rgb.map(channel =>
    Math.round(channel + (ink - channel) * weight).toString(16).padStart(2, "0")
  ).join("");
  const foreground = mix(1);
  return {
    ...theme, foreground, muted: foreground, dim: mix(0.78), hover: mix(0.12),
    accent: foreground, working: foreground, blocked: foreground, done: foreground,
  };
}

// 창 이름입니다. 제목을 정하지 않은 프로그램은 터미널 주소("t16")를 남기는데, 그것은 이름이 아닙니다.
function label(p) {
  const title = p.title && p.title !== p.terminal && !/^t\d+$/.test(p.title) ? p.title : null;
  // HERDR 한국어 판: 에이전트 CLI · 셸은 일하는 폴더의 이름으로 부릅니다(탭 줄 sheet-tabs 의 placeName 과 같음).
  const own = p.program?.agent || p.program?.colors?.length || p.program?.shell;
  return p.name || (own && (p.cwd ? folderName(p.cwd) : p.program.name)) || title || p.program?.name || "terminal";
}

// HERDR 한국어 판: 대화 창은 이름 앞의 에이전트 이름 대신 아이콘을 답니다(탭 줄 sheet-tabs 의 paneText 와 같음). 대화 이름은 번역표를 거치지 않게 합니다.
const paneText = p => p.chat ? `\u2060${p.chat.mark}${p.chat.name}` : label(p);

// HERDR 한국어 판: 대화 탭과 에이전트 CLI 탭의 밑줄은 그 에이전트의 대표색입니다(탭 줄 sheet-tabs 의 테두리와 같은 색). 색이 여럿이면 왼쪽부터 이어지는 그라데이션입니다.
let square = null;
const rect = () => square ??= PathBuilder.fill().move_to("0%", "0%").line_to("100%", "0%").line_to("100%", "100%").line_to("0%", "100%").close().build();
const blend = colors => colors.length < 2 ? div().size_full().bg(colors[0])
  : h_flex().size_full().children(colors.slice(1).map((color, i) => globalThis.window.paint_path(rect(), Background.linear_gradient(90, colors[i], color)).flex_1().h_full()));

// HERDR 한국어 판: 그룹 탭이 줄어드는 가장 작은 폭입니다(아이콘 · 글 두세 자 · ✕). 다 안 들어가면 탭 줄을 가로로 스크롤합니다.
const TAB_MIN = 88;

export default class Pane extends View {
  init() { this.hovered = false; this.hoverTab = null; this.dropAt = null; this.scroll = ScrollHandle.new(); this.scrolledTo = null; }

  // HERDR 한국어 판: 창이나 탭을 끄는 동안 포인터 아래의 그룹 탭과 그 앞 · 뒤를 앱에 알립니다(pane.drop_at). 놓으면 그 자리에 들어갑니다.
  over(pane, after, cx) {
    if (this.dropAt?.pane === pane && this.dropAt.after === after) return;
    this.dropAt = { pane, after };
    run("pane.drop_at", { pane, after });
    cx.notify();
  }

  button(t, id, icon, command, args) {
    return div()
      .id(id)
      .p(3)
      .rounded(4)
      .text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        run(command, args);
      })
      .child(svg(`mods/pane/${icon}.svg`).size(14));
  }

  // HERDR 한국어 판: 그룹 탭 하나입니다. 누르면 그 창을 보이고 초점을 옮기며, 누른 채 끌면 다른 그룹 · 가장자리로 옮깁니다(pane.drag).
  tab(t, o, active, focused, dragging, reveal = null) {
    const pic = icon(o.chat ?? o.program, 13, active ? t.foreground : t.dim);
    const st = o.status;
    const closable = active || this.hoverTab === o.pane;
    const mark = dragging && this.dropAt?.pane === o.pane ? this.dropAt : null;
    const colors = active ? (o.chat ?? o.program)?.colors ?? [] : [];
    return h_flex()
      .id(`ph-tab-${o.pane}`)
      .relative()
      .on_mouse_move((e, cx) => {
        if (!dragging) return;
        cx.stop_propagation();
        this.over(o.pane, e.local_position.x >= e.bounds.width / 2, cx);
      })
      .when(Boolean(mark), el => el.child(div().absolute().top(5).bottom(5).w(2).rounded(1).bg(t.accent)
        .when(mark.after, d => d.right(0)).when(!mark.after, d => d.left(0))))
      // 보이는 탭은 자리가 정해진 뒤 스크롤 안으로 끌어옵니다(처음 그릴 때는 탭 자리를 아직 몰라 끌어오기가 먹지 않음).
      .when(Boolean(reveal), el => el.on_size_change(reveal))
      .h_full()
      // HERDR 한국어 판: 칸이 좁으면 탭이 TAB_MIN 까지 줄고, 넘친 아이콘 · 글 · ✕ 는 탭 안에서 잘립니다(옆 탭 · + 위에 겹치지 않음).
      .min_w(TAB_MIN)
      .max_w(240)
      .overflow_hidden()
      .pl(10)
      .pr(6)
      .gap(6)
      .items_center()
      .border_b(2)
      .border_color(active && !colors.length ? (focused ? t.accent : t.dim) : "#00000000")
      .when(colors.length > 0, el => el.child(div().absolute().left(0).right(0).bottom(-2).h(2).opacity(focused ? 1 : 0.5).child(blend(colors))))
      .cursor_pointer()
      .on_hover((hovered, cx) => { this.hoverTab = hovered ? o.pane : (this.hoverTab === o.pane ? null : this.hoverTab); cx.notify(); })
      .on_mouse_down("left", (_e, cx) => {
        cx.stop_propagation();
        if (!active) run("pane.focus", { pane: o.pane });
        run("pane.drag", { pane: o.pane });
      })
      // HERDR 한국어 판: 오른쪽 클릭은 그 창의 메뉴(이름 바꾸기 · 나누기 · 확대 · 새 탭으로 열기 · 닫기)입니다.
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "pane", target: { pane: o.pane, terminal: o.terminal } } });
      })
      .when(Boolean(pic), (el) => el.child(div().flex_none().opacity(active ? 1 : 0.6).child(pic)))
      .child(div().min_w(0).truncate().font_medium().text_color(active ? (focused ? t.foreground : t.muted) : t.dim).child(paneText(o)))
      .when(st === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(11).flex_none().text_color(t.working).spin(900)))
      .when(st === "blocked", el => el.child(div().size(7).flex_none().rounded(4).bg(t.blocked).tooltip("Needs you")))
      .when(st === "done", el => el.child(div().size(7).flex_none().rounded(4).bg(t.done)))
      .child(div().id(`ph-tab-x-${o.pane}`).flex_none().p(2).rounded(4).text_color(t.dim)
        .when(!closable, el => el.opacity(0))
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); run("pane.close", { pane: o.pane }); })
        .child(svg("mods/pane/close.svg").size(11)));
  }

  render() {
    const pane = props()?.pane;
    const all = panes();
    const p = all.find(p => p.pane === pane);
    if (!p) return div();
    const base = theme();
    const background = p.program_background;
    const t = background ? programInk(base, background) : base;
    // HERDR 한국어 판: 같은 그룹(겹친 칸)의 창을 탭으로 늘어놓습니다. 그룹에 들지 않은 창은 자기 하나가 탭입니다.
    // 그룹에서는 보이는 창의 머리만 그려지므로, 이 머리가 곧 그 그룹의 탭 줄입니다.
    const members = p.group ? all.filter(o => o.group === p.group).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)) : [p];
    // 무엇이든 끄는 중이면(panes() 의 dragging, 또는 맨 위 줄의 탭) 그룹 탭이 놓을 자리를 받습니다.
    const dragging = all.some(o => o.dragging);
    if (!dragging && this.dropAt) this.dropAt = null;
    // 보이는 창이 바뀌거나 탭 수가 바뀌면 그 탭을 스크롤 안으로 끌어옵니다(한 번만, 그 뒤 손으로 스크롤한 자리는 그대로).
    const shownKey = `${pane}:${members.length}`, shownAt = Math.max(0, members.findIndex(o => o.pane === pane));
    const reveal = (_size, cx) => {
      if (this.scrolledTo === shownKey) return;
      this.scrolledTo = shownKey;
      this.scroll.scroll_to_item(shownAt);
      cx.notify();
    };
    return h_flex()
      .id(`pane-head-${pane}`)
      .relative()
      .size_full()
      .pr(14)
      .gap(8)
      .items_center()
      .when(!background, el => el.bg(t.background))
      .text_size(12.5)
      .on_hover((hovered, cx) => { this.hovered = hovered; cx.notify(); })
      .on_click(() => run("pane.focus", { pane }))
      // 탭이 없는 오른쪽 빈자리에 놓으면 마지막 탭 뒤입니다.
      .on_mouse_move((_e, cx) => { if (dragging) this.over(members[members.length - 1].pane, true, cx); })
      // HERDR 한국어 판: 탭이 다 안 들어가면 탭 줄만 가로로 스크롤하고(세로 휠도 가로로), + 는 스크롤 밖에 둬 늘 보입니다.
      .child(h_flex().id(`ph-tabs-${pane}`).min_w(0).h_full().items_center().overflow_x_scroll().track_scroll(this.scroll)
        // 칸 폭이 바뀌면(칸 경계 끌기 · 창 크기) 보이는 탭을 다시 끌어옵니다(좁아지면 스크롤이 처음으로 돌아가 가려짐).
        .on_size_change((_size, cx) => { this.scroll.scroll_to_item(shownAt); cx.notify(); })
        .children(members.map(o => this.tab(t, o, o.pane === pane, p.focused, dragging, o.pane === pane ? reveal : null))))
      // 마지막 탭 뒤의 + 는 이 그룹에 초점을 옮기고 새 메뉴를 엽니다(새 메뉴는 초점 그룹에 탭으로 넣습니다).
      .child(div().id(`ph-new-${pane}`).flex_none().ml(-4).p(4).rounded(5).text_color(t.dim)
        .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("New tab")
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => {
          cx.stop_propagation();
          if (!p.focused) run("pane.focus", { pane });
          openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512, props: { pane } });
        })
        .child(svg("mods/workspace-chrome/plus.svg").size(13)))
      .when(p.zoomed, el => el.child(h_flex().id(`ph-zoomed-${pane}`).flex_none().h(20).px(7).gap(5).items_center().rounded(6)
        .bg(t.accent + "24").text_size(11).font_medium().text_color(t.accent).cursor_pointer()
        .hover(s => s.bg(t.accent + "38")).tooltip("Show all panes")
        .on_click((_e, cx) => { cx.stop_propagation(); run("pane.zoom", { pane }); })
        .child(svg("mods/pane/unzoom.svg").size(12))
        .child(`Zoomed · ${all.filter(o => o.tab === p.tab).length} panes`)))
      .child(div().flex_1().min_w(0).truncate().text_right().text_color(t.dim).child(p.cwd ? (p.branch ? `${folder(p.cwd)} · ${p.branch}` : folder(p.cwd)) : ""))
      // HERDR 한국어 판: 마우스를 올리면 나누기 · 확대 단추를 머리 오른쪽 끝 위에 겹쳐 띄웁니다(폴더 · 브랜치 글이 밀리지 않게).
      .when(this.hovered, el => el.child(h_flex().absolute().top(0).bottom(0).right(14).pl(8).gap(8).items_center()
        .bg(background ?? t.background)
        .child(this.button(t, `ph-r-${pane}`, "split-right", "pane.split", { direction: "right", pane }))
        .child(this.button(t, `ph-d-${pane}`, "split-down", "pane.split", { direction: "down", pane }))
        .child(this.button(t, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane }))));
  }
}
