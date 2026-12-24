import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, spaces, panes, knownAgents, run, openOverlay, closeOverlay, props, window, keys, shared, setShared } from "herdr";

// The last agents each machine reported, shown at once while knownAgents() checks again.
const KNOWN = "new-menu.agents";

function formatShortcut(keys, mac) {
  const labels = mac
    ? { control: "⌃", alt: "⌥", shift: "⇧", platform: "⌘", function: "Fn" }
    : { control: "Ctrl", alt: "Alt", shift: "⇧", platform: "Super", function: "Fn" };
  const modifier = new Map([
    ["ctrl", "control"], ["alt", "alt"], ["shift", "shift"], ["fn", "function"],
    ["cmd", "platform"], ["super", "platform"], ["win", "platform"],
    ["secondary", mac ? "platform" : "control"],
  ]);
  const keyLabels = new Map([...Object.entries(labels), ["escape", "Esc"], ["pageup", "Page Up"], ["pagedown", "Page Down"]]);
  const lowerAscii = text => text.replace(/[A-Z]/g, letter => letter.toLowerCase());

  return (keys ?? "").split(/\p{White_Space}+/u).filter(Boolean).map(stroke => {
    const parts = stroke.split("-");
    const held = new Set();
    let key;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const lower = lowerAscii(part);
      const mod = modifier.get(lower);
      if (mod) {
        held.add(mod);
      } else if (i === parts.length - 1) {
        if (/^[A-Z]$/.test(part)) held.add("shift");
        key = lower;
      } else if (parts[i + 1] === "" && stroke.endsWith("-")) {
        key = "-";
        break;
      } else if (parts[i + 1].length > 1 && parts[i + 1].startsWith(">")) {
        key = part;
        i++;
      } else {
        return stroke;
      }
    }
    // A modifier-only stroke presses the first held key in GPUI's priority order.
    if (key === undefined) {
      key = ["shift", "control", "alt", "platform", "function"].find(mod => held.has(mod));
      if (key === undefined) return stroke;
      held.delete(key);
    }
    const first = [...key][0] ?? "";
    const label = keyLabels.get(key) ?? first.toUpperCase() + key.slice(first.length);
    return [...Object.keys(labels).filter(mod => held.has(mod)).map(mod => labels[mod]), label].join(mac ? "" : " ");
  }).join(", ");
}

function shortcut(name) {
  const k = keys().find(b => b.section === "global" && b.action === name);
  return formatShortcut(k?.keys, window()?.platform === "macos");
}

// HERDR 한국어 판: 새 메뉴로 여는 것은 + 를 누른 창(props 의 pane)의 그룹에 탭으로 들어갑니다. 떼어 낸 창의 + 면 그 창입니다.
// 창을 받지 않았으면 보이는 탭의 초점 그룹이고, 보이는 탭이 없으면 새 탭입니다.
function where() {
  const own = props().pane ? panes().find(p => p.pane === props().pane) : undefined;
  const at = own ?? panes().find(p => p.focused);
  const space = (own && spaces().find(s => s.tabs.some(tab => tab.id === own.tab))) ?? spaces().find(s => s.active);
  return { at, space, into: { space: space?.id, group: true, ...(own ? { pane: own.pane } : {}) } };
}

export default class NewMenu extends View {
  init(_props, cx) {
    const machine = where().space?.machine;
    const key = machine ?? "";
    this.agents = shared(KNOWN)?.[key] ?? [];
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.spawn(async cx => {
      try {
        this.agents = await knownAgents({ on: machine });
        setShared(KNOWN, { ...shared(KNOWN), [key]: this.agents });
      }
      catch { this.failed = true; }
      cx.notify();
    });
  }
  row(id, icon, name, action, hint = "", enabled = true) {
    const t = theme();
    return h_flex().id(id).h(31).px(9).gap(10).rounded(7).items_center().flex_none()
      .text_color(enabled ? t.foreground : t.dim).when(enabled, el => el.hover(s => s.bg(t.selected)))
      .on_click(() => { if (enabled) { closeOverlay(props().overlay); action(); } })
      .child(icon).child(div().flex_1().child(name)).child(div().text_size(11).text_color(t.dim).child(hint));
  }
  render() {
    const t = theme();
    const { at, space, into } = where();
    const startAgent = agent => run("tab.new", { ...into, argv: agent.run });
    // HERDR 한국어 판: 대화 탭(defaults/mods/chat)은 이 컴퓨터의 스페이스에서만 엽니다.
    const folder = at?.cwd ?? space?.folder;
    const openChat = agent => run("tab.new", { ...into, mod: "chat", name: { codex: "Codex", antigravity: "Antigravity" }[agent] ?? "Claude", props: { agent, ...(folder ? { folder } : {}) } });
    // HERDR 한국어 판: 설치되지 않은 에이전트는 시작 목록 · 대화 줄 모두 두지 않습니다. 확인하는 동안에는 대화 줄을 모두 두고, 확인에 실패해 아는 것이 없으면 두지 않습니다.
    const chatShown = key => (this.agents.length === 0 && !this.failed) || this.agents.some(a => a.key === key && a.installed);
    const chats = [["claude", image("icons/claude.svg").size(14), "Claude chat"], ["codex", image("icons/codex.svg").size(14), "Codex chat"],
      ["antigravity", image("icons/antigravity.svg").size(14), "Antigravity chat"]].filter(([key]) => chatShown(key));
    const installed = this.agents.filter(a => a.installed);
    // 높이는 위아래 여백 10 · 터미널 31 · 목록 머리 30 · 구분선 둘 22 · 아래 다섯 줄 155 를 더한 248 에 줄마다 31 입니다.
    return v_flex().min_h(0).w_full().h(Math.min(560, 248 + (chats.length + Math.max(1, installed.length + (this.failed ? 1 : 0))) * 31)).bg(t.popover).p(5).text_size(12.8)
      .id("new-menu").track_focus(this.handle)
      .on_key_down((e) => {
        if (e.modifiers.control || e.modifiers.platform || e.modifiers.alt) return;
        const agent = /^[1-9]$/.test(e.key) ? installed[Number(e.key) - 1] : null;
        if (!agent) return;
        closeOverlay(props().overlay);
        startAgent(agent);
      })
      .child(this.row("terminal", svg("icons/shell.svg").size(14), "Terminal", () => run("tab.new", into), shortcut("tab.new")))
      .child(div().px(9).pt(8).pb(4).text_size(11).text_color(t.dim).child("Start an agent"))
      .child(v_flex().flex_1().min_h(0).overflow_y_scrollbar()
        .children(installed.map((a, i) => this.row(a.key, a.tint ? svg(a.icon).size(14).text_color(t.foreground) : image(a.icon).size(14), a.name,
          () => startAgent(a), i < 9 ? String(i + 1) : "")))
        .when(this.failed || this.agents.length === 0, el => el.child(div().px(9).py(6).text_color(t.dim).child(this.failed ? "Could not check installed agents" : "Checking installed agents…"))))
      .child(div().h(1).mx(4).my(5).bg(t.border))
      .children(chats.map(([key, icon, name]) => this.row(`chat-${key}`, icon, name, () => openChat(key), "", !space?.machine)))
      .child(div().h(1).mx(4).my(5).bg(t.border))
      .child(this.row("space", div().w(14).child("+"), "New space", () => run("space.new"), shortcut("space.new")))
      .child(this.row("space-open", svg("mods/workspace-chrome/folder.svg").size(14), "Open folder\u2026", () => run("space.open"), shortcut("space.open")))
      .child(this.row("worktree", svg("mods/workspace-chrome/branch.svg").size(14), "New worktree…", () => openOverlay({ mod: "worktree", kind: "dialog", width: 460, height: 360, props: { space: space?.id, folder: at?.cwd, action: "new" } }), "", Boolean(space)))
      .child(this.row("worktree-open", svg("mods/workspace-chrome/branch.svg").size(14), "Open worktree\u2026", () => openOverlay({ mod: "worktree", kind: "dialog", width: 560, height: 480, props: { space: space?.id, folder: at?.cwd, action: "open" } }), "", Boolean(space)))
      // HERDR 한국어 판: 변경 사항(git diff)을 넓은 탭으로 열어 줄마다 메모를 달고 에이전트에게 보냅니다(changes mod).
      .child(this.row("review", svg("mods/workspace-chrome/git-compare.svg").size(14), "Review changes",
        () => run("tab.new", { ...into, mod: "changes", name: "Review", ...(folder ? { props: { folder } } : {}) }), "", Boolean(space)));
  }
}
