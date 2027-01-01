import { div, image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, terminals, panes, focused, spaces, hc, run, shared, setShared, setAgentOrder, window, layoutOptions } from "herdr";
import { railCell, railRow, railStatus } from "./rail.js";

const rank = { blocked: 4, done: 3, working: 2, idle: 1 };
const urgency = status => rank[status] ?? 0;
const sections = { blocked: "Needs you", done: "Done", working: "Working", idle: "Idle" };
export const groupedBySpace = () => shared("agents.sort") === "grouped";
// HERDR 한국어 판: 글자는 모두 번역표를 거칩니다. 하위 에이전트의 설명 · 모델 이름은 보이지 않는 글자(U+2060)를 앞에 붙여 그대로 둡니다.
const raw = text => `\u2060${text ?? ""}`;

// HERDR 한국어 판: 실행 명령이 띄운 에이전트의 종류입니다. 프로그램 이름만 봅니다(다른 프로그램의 인자나 할 일 글에 든 codex · claude 는 보지 않음).
// node · env · sh -c 처럼 다른 프로그램을 띄우는 것은 건너뛰고 그다음 것을 봅니다. 폰 쪽(src/phone.rs 의 started_kind)과 같은 규칙입니다.
const KINDS = { codex: "codex", claude: "claude", "claude-code": "claude", agy: "antigravity", antigravity: "antigravity" };
const RUNNERS = new Set(["node", "bun", "bunx", "npx", "env", "nice", "sh", "bash", "zsh", "fish", "cmd", "powershell", "pwsh"]);
export function startedKind(argv) {
  for (const word of Array.isArray(argv) ? argv : []) {
    if (/^-|^\/[a-z]$|^\w+=/i.test(word)) continue;
    const program = word.trim().split(/\s+/)[0].split(/[\\/]/).pop().toLowerCase().replace(/\.(?:exe|cmd|bat|ps1|m?js)$/, "");
    if (KINDS[program]) return KINDS[program];
    if (!RUNNERS.has(program)) return null;
  }
  return null;
}

// HERDR 한국어 판: hc 로 띄운 에이전트의 모델과 추론 수준입니다. 실행 명령의 -m · --model 값을 읽고, 없으면 그 CLI 의 기본 모델로 봅니다.
// 이름은 대화 mod 가 모은 계정 정보(chat.roster, 각 CLI 가 알려 준 모델 목록)의 이름을 씁니다.
function launchedModel(k) {
  const words = [k.foreground?.argv, k.argv].flatMap(a => (Array.isArray(a) ? a : [])).join(" ");
  const kind = startedKind(k.foreground?.argv) ?? startedKind(k.argv) ?? KINDS[k.agent] ?? null;
  if (!kind) return null;
  const roster = (shared("chat.roster")?.agents ?? []).find(a => a.kind === kind);
  const value = /(?:^|\s)(?:-m|--model)(?:\s+|=)["']?([\w.:\/\[\]-]+)/.exec(words)?.[1] ?? null;
  const known = roster?.models?.find(m => (value ? m.value === value : m.isDefault));
  // 추론 수준입니다: Claude 는 --effort, Codex 는 -c model_reasoning_effort=.
  const effort = /(?:^|\s)--effort(?:\s+|=)["']?([\w-]+)/.exec(words)?.[1] ?? /model_reasoning_effort=["']?([\w-]+)/.exec(words)?.[1] ?? null;
  const name = value ? known?.label ?? value : known ? (known.value === "default" ? "Default" : known.label) : null;
  return name && effort ? `${name} · ${effort}` : name;
}

// Keep the same title rules as the shipped Agents list.
const clean = s => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

function labelsFor(list) {
  const leads = new Map();
  for (const pane of panes()) {
    if (!pane.terminal) continue;
    const lead = leads.get(pane.tab);
    if (!lead || (!lead.program?.agent && (pane.program?.agent || (!lead.focused && pane.focused)))) leads.set(pane.tab, pane);
  }
  const tabs = new Map(spaces().flatMap(s => s.tabs).map(tab => [tab.id, tab]));
  const counts = new Map();
  for (const a of list) counts.set(a.tab, (counts.get(a.tab) ?? 0) + 1);
  const labels = new Map();
  const seen = new Map();
  for (const a of list) {
    const tab = tabs.get(a.tab);
    const many = counts.get(a.tab) > 1;
    const lead = many ? a : leads.get(a.tab);
    const program = lead?.program?.name;
    const live = clean(lead?.title);
    const path = /^[~/]|^[A-Za-z]:\\/.test((lead?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
    const telling = live && live !== (lead?.terminal ?? lead?.address) && live !== program && !path && !live.includes("@") && live.toLowerCase() !== lead?.program?.key;
    // HERDR 한국어 판: 대화는 줄 앞에 에이전트 아이콘이 있어 그 대화의 이름만 씁니다. 탭 이름은 나란히 연 대화들을 이은 것이라 어느 대화인지 알 수 없습니다.
    const label = a.chat ? `\u2060${a.chat.name}` : tab ? ((tab.name === program || !tab.named || many) && telling ? live : tab.name) : a.title || a.program?.name || "";
    const detail = /^\d+$/.test(label) ? null : label;
    const key = JSON.stringify([a.space_name, detail]);
    seen.set(key, (seen.get(key) ?? 0) + 1);
    labels.set(a.address, { label, detail, key });
  }
  for (const entry of labels.values()) {
    if (entry.detail === null && seen.get(entry.key) > 1) entry.detail = entry.label;
  }
  return labels;
}

function age(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

function appIcon(program, size, t) {
  if (!program?.icon) return null;
  return program.tint
    ? svg(program.icon).size(size).flex_none().text_color(t.foreground)
    : image(program.icon).size(size).flex_none();
}

function mark(t, status, compact = false) {
  if (status === "blocked") return h_flex().h(18).px(compact ? 4 : 6).flex_none().items_center().justify_center().rounded(5)
    .bg(t.blocked + "26").text_color(t.blocked).text_size(10.5).font_semibold().child(compact ? "!" : "Needs you");
  const slot = h_flex().w(14).flex_none().items_center().justify_center();
  if (status === "working") return slot.child(svg("mods/workspace-chrome/spinner.svg").size(12).text_color(t.working).spin(900));
  const dot = div().size(7).rounded_full();
  if (status === "idle") return slot.child(dot.border(1.5).border_color(t.idle ?? t.dim));
  return status === "done" ? slot.child(dot.bg(t.done)) : slot;
}

// Agent address -> helpers folded (true) or shown (false), as the person last chose. Read fresh
// each time: several copies of this mod share the store, and none may write over another's click.
function helperChoices() {
  try {
    const value = JSON.parse(localStorage.getItem("helpers.folded") ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}
const saveHelperChoices = choices => localStorage.setItem("helpers.folded", JSON.stringify(choices));

// Agent address -> its last state and when that began.
function changedTimes() {
  try {
    const value = JSON.parse(localStorage.getItem("agents.changed") ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

export class AgentList {
  constructor(cx, persist) {
    this.persist = persist;
    this.idleOpen = localStorage.getItem("idle.open") === "true";
    this.folded = new Set();
    this.pendingPins = new Map();
    this.writingPins = new Set();
    this.restoringPins = new Set();
    this.changed = changedTimes();
    if (persist) cx.timer.every(30000, cx => { if (window()?.visible && agents().length) cx.notify(); });
  }

  restorePins(all) {
    const stored = localStorage.getItem("agents.pendingPins");
    if (!stored) return;
    let pins;
    try { pins = JSON.parse(stored); } catch { return; }
    if (!Array.isArray(pins) || !pins.length) return;

    const live = new Map(all.filter(terminal => terminal.state === "live").map(terminal => [terminal.address, terminal]));
    // The core's label is the confirmation, even if the write was sent earlier.
    const pending = pins.filter(address => {
      if (typeof address !== "string" || !address) return false;
      const terminal = live.get(address);
      if (!terminal || terminal.labels?.["herdr.pinned"]) {
        this.restoringPins.delete(address);
        return !terminal;
      }
      if (!this.restoringPins.has(address)) {
        this.restoringPins.add(address);
        run("terminal.pin", { terminal: address, pinned: true });
      }
      return true;
    });
    if (pending.length !== pins.length) localStorage.setItem("agents.pendingPins", JSON.stringify(pending));
  }

  togglePin(agent, cx) {
    const request = this.pendingPins.get(agent.address);
    this.writePin(agent.address, !(request?.visible ? request.pinned : agent.pinned), cx);
  }

  writePin(address, pinned, cx) {
    const request = { pinned, accepted: false, visible: true };
    this.pendingPins.set(address, request);
    this.hovered = null;
    cx.notify();
    // The feedback can expire while an older request still holds up this one.
    cx.timer.after(4000, cx => {
      if (this.pendingPins.get(address) !== request) return;
      request.visible = false;
      if (request.accepted) this.pendingPins.delete(address);
      cx.notify();
    });

    // Use the same core label as terminal.pin, with a result we can check.
    // Serialize clicks on one row so a slow pin cannot overwrite a newer unpin.
    if (this.writingPins.has(address)) return;
    this.writingPins.add(address);
    cx.spawn(async cx => {
      try {
        for (let next = this.pendingPins.get(address); next; next = this.pendingPins.get(address)) {
          let accepted = false;
          try {
            const result = await hc(["label", address, `herdr.pinned=${next.pinned ? "1" : ""}`]);
            accepted = result.code === 0;
          } catch {}
          if (this.pendingPins.get(address) !== next) continue;
          if (accepted && next.visible) next.accepted = true;
          else this.pendingPins.delete(address);
          cx.notify();
          break;
        }
      } finally {
        this.writingPins.delete(address);
      }
    });
  }

  track(list, now) {
    let dirty = false;
    // HERDR 한국어 판: 접힌 사이드바는 다른 목록이 그리므로(main.js 의 rail), 그동안 적힌 시각을 이어받게 그릴 때마다 읽습니다.
    if (this.persist) this.changed = changedTimes();
    for (const a of list) {
      const status = a.status === "done" ? "idle" : a.status;
      const previous = this.changed[a.address];
      if ((previous?.s ?? previous?.status) === status) continue;
      this.changed[a.address] = { s: status, at: now };
      dirty = true;
    }
    if (!dirty) return;
    const addresses = new Set(list.map(a => a.address));
    for (const [address, entry] of Object.entries(this.changed)) {
      if (!addresses.has(address) && now - entry.at > 30 * 86400000) {
        delete this.changed[address];
      }
    }
    // A fold outlives its agent only as long as the agent's age record does.
    if (this.persist) {
      const choices = helperChoices();
      const stale = Object.keys(choices).filter(a => !addresses.has(a) && !(a in this.changed));
      if (stale.length) { for (const a of stale) delete choices[a]; saveHelperChoices(choices); }
    }
    if (this.persist) localStorage.setItem("agents.changed", JSON.stringify(this.changed));
  }

  row(t, a, { label, detail }, members, now, byPriority, folded, forced) {
    const toggle = (_e, cx) => {
      cx.stop_propagation();
      saveHelperChoices({ ...helperChoices(), [a.address]: !folded });
      cx.notify();
    };
    const duration = age(now - this.changed[a.address].at);
    const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
    const pic = appIcon(a.program, 15, t);
    const full = byPriority || a.pinned;
    const title = full ? a.space_name || label : detail ?? (/^\d+$/.test(label) ? a.program?.name || label : label);
    const helperStatus = members.reduce((top, kid) => urgency(kid.status) > urgency(top) ? kid.status : top, null);
    return h_flex().id(`agent-${a.address}`).h(30).px(8).gap(7).rounded(7).flex_none().items_center()
      .when(a.focused, el => el.bg(t.selected))
      .hover(s => s.bg(t.hover)).cursor_pointer()
      .tooltip([a.space_name, detail, machine].filter(Boolean).join(" · "))
      .on_hover((over, cx) => {
        if (over) this.hovered = a.address;
        else if (this.hovered === a.address) this.hovered = null;
        cx.notify();
      })
      .on_click(() => run("pane.focus", { pane: a.pane }))
      .when(Boolean(pic), el => el.child(div().id(`agent-icon-${a.address}`).flex_none().child(pic)
        .when(members.length > 0 && !forced, icon => icon.on_click(toggle))))
      .child(h_flex().flex_1().min_w(0).items_center().gap(5)
        .child(div().min_w(0).max_w(full && detail ? 112 : 200).truncate().text_color(a.status === "idle" && !a.focused ? t.muted : t.foreground).child(title))
        .when(full && Boolean(detail), el => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`· ${detail}`))))
      .when(Boolean(machine), el => el.child(div().text_size(10).text_color(t.dim).child(machine)))
      .when(members.length > 0, el => el.child(h_flex().id(`helper-fold-${a.address}`).gap(2).flex_none().items_center()
        .text_size(11.5).text_color(folded ? t[helperStatus] ?? t.dim : t.dim)
        .when(!forced, btn => btn.h(18).px(3).rounded(4).cursor_pointer()
          .hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(toggle).tooltip(folded ? "Show helpers" : "Hide helpers"))
        .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11))
        .when(folded, btn => btn.child(String(members.length)))))
      // HERDR 한국어 판: 마우스를 올리면 지난 시간 자리에 고정 단추를 겹쳐 띄웁니다. 시간 글은 자리를 둔 채 숨겨 이름 폭이 바뀌지 않게 합니다.
      .child(h_flex().relative().h(18).flex_none().items_center()
        .child(div().text_size(11.5).text_color(t.dim).when(this.hovered === a.address, el => el.opacity(0)).child(duration))
        .when(this.hovered === a.address, el => el.child(
          div().id(`pin-${a.address}`).absolute().right(0).top(0).p(2).rounded(4).text_color(t.dim).cursor_pointer()
            .hover(s => s.bg(t.hover).text_color(t.foreground))
            .tooltip(a.pinned ? "Unpin" : "Pin to the top")
            .on_click((_e, cx) => {
              cx.stop_propagation();
              this.togglePin(a, cx);
            })
            .child(svg(`mods/workspace-chrome/${a.pinned ? "pin-off" : "pin"}.svg`).size(13)))))
      .child(mark(t, a.status, byPriority && !a.pinned));
  }

  subRow(t, parent, { terminal: k, status, lines }, shown, listed, byPriority) {
    const pic = appIcon(k.program, 14, t);
    return h_flex().id(`helper-${parent}-${k.address}`).h(26).pl(28).pr(8).rounded(7).flex_none().items_center()
      .when(k.address === shown, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
      .on_click(() => {
        if (!k.inner) return run(listed.has(k.address) ? "pane.focus" : "terminal.peek", { terminal: k.address });
        // 대화 안 하위 에이전트는 그 대화 창으로 가서 기록을 펼칩니다(chat mod 가 chat.show-subagent 를 읽음).
        run("pane.focus", { pane: k.pane });
        setShared("chat.show-subagent", { address: k.parent, key: k.subKey, name: String(k.name ?? "").replace(/^\u2060/, ""), at: Date.now() });
      })
      .children(lines.map(line => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(line), el => el.border_l(1.5).border_color(t.input))
        .when(line === "└" || line === "├", el => el.border_b(1.5).rounded_bl(6))))
      .when(Boolean(pic), el => el.child(div().mr(8).child(pic)))
      .child(div().flex_1().min_w(0).truncate().text_color(k.address === shown ? t.foreground : t.muted).child(k.name || k.template || k.program?.name || k.address))
      .when(Boolean(k.model), el => el.child(div().flex_none().ml(6).text_size(11).text_color(t.dim).child(raw(k.model))))
      .child(mark(t, status, byPriority));
  }

  // rail: 아이콘 칸만 그립니다. "column" 은 접힌 사이드바(세로 한 줄), true 는 간략히 보기(가로로 줄지음)입니다.
  rows(t, rail) {
    const all = terminals();
    if (this.persist) this.restorePins(all);
    const list = agents().map(agent => {
      const request = this.pendingPins.get(agent.address);
      if (!request?.visible) return agent;
      if (request.accepted && agent.pinned === request.pinned) {
        this.pendingPins.delete(agent.address);
        return agent;
      }
      return { ...agent, pinned: request.pinned };
    });
    const listed = new Map(list.map(a => [a.address, a.status]));
    const families = new Map();
    for (const k of all) {
      if (!k.parent || k.state !== "live") continue;
      if (!families.has(k.parent)) families.set(k.parent, []);
      families.get(k.parent).push(k);
    }
    const tree = (parent, lead = []) => {
      const members = families.get(parent) ?? [];
      return members.flatMap((k, i) => {
        const last = i === members.length - 1;
        const status = listed.get(k.address) ?? (k.status === "error" ? "blocked" : k.status === "done" ? "idle" : k.status);
        return [{ terminal: { ...k, model: launchedModel(k) }, status, lines: [...lead, last ? "└" : "├"] }, ...tree(k.address, [...lead, last ? "" : "│"])];
      });
    };
    // HERDR 한국어 판: 대화 탭이 돌리는 하위 에이전트(chat mod 의 chat.subagents, 대화 터미널 주소별)를 hc 로 띄운 자식보다 먼저 붙입니다.
    // 터미널이 없는 줄이라 누르면 그 대화의 창으로 갑니다.
    const subagents = shared("chat.subagents") ?? {};
    const inner = a => {
      const kids = tree(a.address), subs = subagents[a.address] ?? [];
      return [...subs.map((sub, i) => ({
        terminal: { address: `sub-${a.address}-${sub.key}`, name: raw(sub.name), model: sub.model, pane: a.pane, program: a.program, inner: true, parent: a.address, subKey: sub.key },
        status: "working", lines: [i === subs.length - 1 && !kids.length ? "└" : "├"],
      })), ...kids];
    };
    const helpers = new Map(list.map(a => [a.address, inner(a)]));
    const nested = new Set([...helpers.values()].flatMap(ks => ks.map(k => k.terminal.address)));
    const status = a => [a.status, ...helpers.get(a.address).map(k => k.status === "done" ? "idle" : k.status)]
      .reduce((top, next) => urgency(next) > urgency(top) ? next : top, null);
    const now = Date.now();
    this.track(list, now);
    const top = list.filter(a => rail || a.pinned || !nested.has(a.address)).map(a => ({ agent: a, state: status(a) }));
    const byPriority = !groupedBySpace();
    if (byPriority) top.sort((a, b) => urgency(b.state) - urgency(a.state)
      || this.changed[b.agent.address].at - this.changed[a.agent.address].at
      || b.agent.seq - a.agent.seq);
    const pinned = top.filter(item => item.agent.pinned);
    // HERDR 한국어 판: 상태 순 보기는 쉬는 에이전트(대기 중)를 빼고 일하는 것(작업 중 · 입력 필요 · 끝남)만 보입니다. 고정한 것은 남깁니다.
    const rest = top.filter(item => !item.agent.pinned && (!byPriority || (item.state ?? "idle") !== "idle"));

    const ordered = [...pinned, ...rest];
    setAgentOrder(ordered.map(({ agent }) => agent.address));
    // A fixed cell centered in the rail: the rail is wider where window buttons sit above it.
    // HERDR 한국어 판: 아이콘 칸(접힌 사이드바 · 간략히 보기)에도 하위 에이전트(hc 자식 · 대화 안 하위 에이전트)를 수(+N)로 붙이고,
    // 마우스를 올리면 하나씩 이름 · 모델을 보입니다. 상태 점은 하위 에이전트까지 합친 상태입니다.
    if (rail) return ordered.map(({ agent: a, state }, i) => {
      const kids = helpers.get(a.address) ?? [];
      const tip = [`${a.space_name} · ${a.tab_name}`, ...kids.map(k => `└ ${String(k.terminal.name || k.terminal.template || k.terminal.address).replace(/^\u2060/, "")}${k.terminal.model ? ` · ${k.terminal.model}` : ""}`)].join("\n");
      if (rail === "column") return railRow(railCell(`agent-${a.address}`, kids.length ? raw(tip) : tip).cursor_pointer()
        .when(a.focused, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).on_click(() => run("pane.focus", { pane: a.pane }))
        .child(appIcon(a.program, 17, t) ?? div().text_color(a.focused ? t.foreground : t.muted).child(String(i + 1)))
        .when(kids.length > 0, el => el.child(div().absolute().right(0).top(1).px(1).rounded(4).bg(t.chrome).text_size(9).line_height("11px").text_color(t.muted).child(`+${kids.length}`)))
        .when(["blocked", "working", "done"].includes(state ?? a.status), el => el.child(railStatus(t, state ?? a.status))));
      return h_flex().flex_none().justify_center().child(h_flex().id(`agent-${a.address}`).when(!kids.length, el => el.w(36)).when(kids.length > 0, el => el.min_w(36).pr(3)).h(26).px(1).gap(3)
        .rounded(6).flex_none().items_center().when(a.focused, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
        .tooltip(kids.length ? raw(tip) : tip).on_click(() => run("pane.focus", { pane: a.pane }))
        .child(h_flex().flex_1().min_w(0).justify_end().child(appIcon(a.program, 15, t) ?? div().text_color(a.focused ? t.foreground : t.muted).child(String(i + 1))))
        .when(kids.length > 0, el => el.child(div().flex_none().text_size(10).text_color(t.dim).child(`+${kids.length}`)))
        .child(mark(t, state ?? a.status, true)));
    });

    const titles = labelsFor(ordered.map(({ agent }) => agent));
    const shown = focused()?.agent;
    // HERDR 한국어 판: 상태 순 보기는 상태 머리(작업 중 · 대기 중 등) 없이 한 목록입니다. 상태는 줄마다 점으로 보입니다.
    if (byPriority) {
      if (!ordered.length) return list.length ? [div().px(8).py(4).text_size(12).text_color(t.dim).child("No agents working")] : [];
      const choices = helperChoices();
      return ordered.flatMap(({ agent: a }) => {
        const kids = helpers.get(a.address);
        const forced = kids.some(k => k.status === "blocked");
        const folded = (choices[a.address] ?? layoutOptions().helpers === "folded") && !forced;
        return [this.row(t, a, titles.get(a.address), kids, now, byPriority, folded, forced),
          ...(folded ? [] : kids.map(k => this.subRow(t, a.address, k, shown, listed, byPriority)))];
      });
    }
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", members: pinned }] : [];
    for (const item of rest) {
      const { agent, state } = item;
      const section = state ?? "idle";
      const id = byPriority ? `status-${section}` : `space-${agent.space}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(item);
      else groups.push({ id, label: byPriority ? sections[section] : agent.space_name, members: [item], state: byPriority ? section : null });
    }
    return groups.flatMap(({ id, label, members, state }) => {
      const idle = state === "idle";
      const open = idle ? this.idleOpen : !this.folded.has(id);
      const top = members.reduce((top, { agent }) => urgency(agent.status) > urgency(top) ? agent.status : top, null);
      const header = h_flex().id(`agent-section-${id}`).mt(4).h(26).px(8).gap(7).flex_none().items_center().text_size(11.5)
        .text_color(idle ? t.muted : t[state] ?? t.dim).child(div().font_medium().truncate().child(label))
        .when(byPriority || !open, el => el.child(div().text_color(t.dim).child(String(members.length))))
        .rounded(7).hover(s => s.bg(t.hover)).cursor_pointer()
        .on_click((_e, cx) => {
          if (idle) {
            this.idleOpen = !open;
            if (this.persist) localStorage.setItem("idle.open", String(this.idleOpen));
          } else if (open) this.folded.add(id);
          else this.folded.delete(id);
          cx.notify();
        })
        .child(div().flex_1())
        .when(!open && !byPriority && top && top !== "idle", el => el.child(mark(t, top, true)))
        .when(!open || idle, el => el.child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(13).text_color(t.dim)));
      const choices = helperChoices();
      return [header, ...(open ? members.flatMap(({ agent: a }) => {
        const kids = helpers.get(a.address);
        const forced = kids.some(k => k.status === "blocked");
        // Until the person chooses, the layout's option decides; a helper that needs you always shows.
        const folded = (choices[a.address] ?? layoutOptions().helpers === "folded") && !forced;
        return [this.row(t, a, titles.get(a.address), kids, now, byPriority, folded, forced),
          ...(folded ? [] : kids.map(k => this.subRow(t, a.address, k, shown, listed, byPriority)))];
      }) : [])];
    });
  }
}
