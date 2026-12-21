// HERDR 한국어 판: 예약 자동화 편집 창입니다(팔레트의 Automations, mod.open {name: "automations"}).
// 정해 둔 때(매일 · 평일 · 매주 · N시간마다)에 그 폴더에서 Claude · Codex 대화 탭을 열고 프롬프트를 보냅니다.
// 정의는 공유 값 automations 에 쓰고, 실제로 때를 보고 여는 일은 왼쪽 메뉴(sheet-side/automations.js)가 30초마다 합니다.
// 다음 · 마지막 실행(automations.state)과 실행 기록(automations.runs)도 거기서 씁니다.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { closeOverlay, home, props, run, setShared, shared, theme } from "herdr";

const KINDS = [["daily", "Every day"], ["weekdays", "Weekdays"], ["weekly", "Weekly"], ["hours", "Every N hours"]];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const HOW = { run: "Ran", "catch-up": "Caught up", skip: "Skipped (missed)", now: "Ran now" };

const pad = (n) => String(n).padStart(2, "0");
const when = (ms) => {
  if (!ms) return "-";
  const d = new Date(ms);
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export function scheduleLabel(s) {
  if (s?.kind === "hours") return `Every ${Math.max(1, Number(s.every) || 1)} hours`;
  if (s?.kind === "weekdays") return `Weekdays at ${s.time}`;
  if (s?.kind === "weekly") return `Every ${DAYS[Number(s.day ?? 1)]} at ${s.time}`;
  return `Every day at ${s?.time ?? "09:00"}`;
}

// 편집 칸의 값으로 정의 하나를 만듭니다. 틀리면 { error } 입니다.
export function buildAutomation(form, old, now = Date.now()) {
  const prompt = form.prompt.trim();
  if (!prompt) return { error: "Write the prompt to send." };
  const time = form.time.trim() || "09:00";
  if (form.kind !== "hours" && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(time)) return { error: "Write the time as HH:MM, e.g. 09:30." };
  const every = Number(form.every);
  if (form.kind === "hours" && !(every >= 1 && every <= 168)) return { error: "Hours must be between 1 and 168." };
  const [h, m] = time.split(":");
  const schedule = { kind: form.kind, ...(form.kind === "hours" ? { every } : { time: `${pad(Number(h))}:${m}` }), ...(form.kind === "weekly" ? { day: form.day } : {}) };
  return {
    id: old?.id ?? `a${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    created: old?.created ?? now,
    name: form.name.trim() || prompt.split("\n")[0].slice(0, 40),
    prompt,
    folder: form.folder.trim() || home(),
    agent: form.agent,
    schedule,
    enabled: old?.enabled ?? true,
  };
}

export default class Automations extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.editing = null; // null: 목록, "new" 또는 고치는 항목의 id
    this.error = "";
    this.inputs = {
      name: InputState.new({ placeholder: "Name (optional)" }),
      prompt: InputState.new({ placeholder: "Prompt to send, e.g. Summarize yesterday's commits and open issues" }),
      folder: InputState.new({ placeholder: `Folder (default: ${home()})` }),
      time: InputState.new({ placeholder: "09:00" }),
      every: InputState.new({ placeholder: "3" }),
    };
    this.form = { agent: "claude", kind: "daily", day: 1 };
  }

  list() {
    const list = shared("automations");
    return Array.isArray(list) ? list : [];
  }

  save(list) {
    setShared("automations", list);
  }

  edit(a) {
    this.editing = a?.id ?? "new";
    this.error = "";
    const s = a?.schedule ?? { kind: "daily", time: "09:00" };
    this.form = { agent: a?.agent ?? "claude", kind: s.kind ?? "daily", day: Number(s.day ?? 1) };
    this.inputs.name.set_value(a?.name ?? "");
    this.inputs.prompt.set_value(a?.prompt ?? "");
    this.inputs.folder.set_value(a?.folder ?? "");
    this.inputs.time.set_value(s.time ?? "09:00");
    this.inputs.every.set_value(String(s.every ?? 3));
  }

  submit(cx) {
    const old = this.list().find((a) => a.id === this.editing);
    const built = buildAutomation({
      ...this.form,
      name: this.inputs.name.value(), prompt: this.inputs.prompt.value(), folder: this.inputs.folder.value(),
      time: this.inputs.time.value(), every: this.inputs.every.value(),
    }, old);
    if (built.error) {
      this.error = built.error;
    } else {
      this.save(old ? this.list().map((a) => (a.id === old.id ? built : a)) : [...this.list(), built]);
      this.editing = null;
    }
    cx.notify();
  }

  runNow(a) {
    const agent = a.agent === "codex" ? "codex" : "claude";
    run("tab.new", { mod: "chat", name: a.name || "Automation", folder: a.folder || undefined, props: { agent, folder: a.folder || undefined, task: a.prompt } });
    setShared("automations.runs", [{ id: a.id, name: a.name, at: Date.now(), slot: Date.now(), how: "now" }, ...(shared("automations.runs") ?? [])].slice(0, 100));
  }

  segmented(t, id, options, value, pick) {
    return h_flex().gap(2).p(2).rounded(7).bg(t.raised).children(options.map(([v, label]) => div().id(`${id}-${v}`).px(9).py(3).rounded(5).cursor_pointer()
      .text_size(12).text_color(v === value ? t.foreground : t.muted).when(v === value, (el) => el.bg(t.background))
      .hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => { pick(v); cx.notify(); }).child(label)));
  }

  button(t, id, label, act, primary = false) {
    return div().id(id).px(10).py(4).rounded(6).flex_none().cursor_pointer().text_size(12)
      .border_1().border_color(primary ? t.accent : t.border).when(primary, (el) => el.bg(t.accent).text_color(t.accent_foreground ?? t.background))
      .when(!primary, (el) => el.text_color(t.foreground).hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => { act(cx); cx.notify(); }).child(label);
  }

  field(t, label, input, width) {
    return v_flex().gap(4).when(Boolean(width), (el) => el.w(width)).when(!width, (el) => el.flex_1().min_w(0))
      .child(div().text_size(11.5).text_color(t.dim).child(label))
      .child(Input.new(input).h(30).px(9).rounded(6).border_1().border_color(t.input ?? t.border).bg(t.background).text_size(12.5).text_color(t.foreground));
  }

  formView(t) {
    const f = this.form;
    return v_flex().gap(12)
      .child(this.field(t, "Prompt", this.inputs.prompt))
      .child(h_flex().gap(10).child(this.field(t, "Name", this.inputs.name)).child(this.field(t, "Folder", this.inputs.folder)))
      .child(v_flex().gap(4).child(div().text_size(11.5).text_color(t.dim).child("Agent"))
        .child(this.segmented(t, "auto-agent", [["claude", "Claude"], ["codex", "Codex"]], f.agent, (v) => { f.agent = v; })))
      .child(v_flex().gap(6).child(div().text_size(11.5).text_color(t.dim).child("When"))
        .child(this.segmented(t, "auto-kind", KINDS, f.kind, (v) => { f.kind = v; }))
        .when(f.kind === "weekly", (el) => el.child(this.segmented(t, "auto-day", DAYS.map((d, i) => [i, d]), f.day, (v) => { f.day = v; })))
        .child(f.kind === "hours" ? this.field(t, "Every … hours", this.inputs.every, 120) : this.field(t, "Time (HH:MM)", this.inputs.time, 120)))
      .when(Boolean(this.error), (el) => el.child(div().text_size(12).text_color(t.ansi1).child(this.error)))
      .child(h_flex().gap(8).justify_end()
        .child(this.button(t, "auto-cancel", "Cancel", () => { this.editing = null; }))
        .child(this.button(t, "auto-save", "Save", (cx) => this.submit(cx), true)));
  }

  listView(t) {
    const state = shared("automations.state") ?? {};
    const list = this.list();
    const runs = (shared("automations.runs") ?? []).slice(0, 8);
    const row = (a) => v_flex().id(`auto-${a.id}`).px(12).py(10).gap(4).rounded(8).border_1().border_color(t.border).bg(t.background)
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().font_medium().text_color(a.enabled ? t.foreground : t.dim).child(`\u2060${a.name}`))
        .child(this.button(t, `auto-toggle-${a.id}`, a.enabled ? "Pause" : "Turn on", () => this.save(this.list().map((x) => (x.id === a.id ? { ...x, enabled: !x.enabled } : x)))))
        .child(this.button(t, `auto-run-${a.id}`, "Run now", () => this.runNow(a)))
        .child(this.button(t, `auto-edit-${a.id}`, "Edit", () => this.edit(a)))
        // HERDR 한국어 판: 일정 · 프롬프트를 다시 써야 하므로 한 번 더 눌러야 지웁니다.
        .child(this.button(t, `auto-delete-${a.id}`, this.confirmDelete === a.id ? "Click again to delete" : "Delete", () => {
          if (this.confirmDelete !== a.id) { this.confirmDelete = a.id; return; }
          this.confirmDelete = null;
          this.save(this.list().filter((x) => x.id !== a.id));
        })))
      .child(div().text_size(12).text_color(t.muted).child(`${scheduleLabel(a.schedule)} · ${a.agent === "codex" ? "Codex" : "Claude"} · \u2060${a.folder}`))
      .child(div().text_size(11.5).text_color(t.dim).child(a.enabled ? `Next: ${when(state[a.id]?.next)} · Last: ${when(state[a.id]?.last)}` : "Paused"))
      .child(div().text_size(11.5).text_color(t.dim).truncate().child(`\u2060${a.prompt}`));
    return v_flex().gap(10)
      .child(h_flex().items_start().gap(12).child(div().flex_1().min_w(0).text_size(12).text_color(t.muted)
        .child("Opens a chat tab in the folder and sends the prompt at the time you set. Runs missed while Herdr was closed catch up once, within 12 hours."))
        .child(this.button(t, "auto-new", "New automation", () => this.edit(null), true)))
      .when(!list.length, (el) => el.child(div().py(20).text_size(12.5).text_color(t.dim).child("No automations yet.")))
      .children(list.map(row))
      .when(runs.length > 0, (el) => el.child(v_flex().gap(3).pt(6)
        .child(div().text_size(11.5).font_medium().text_color(t.dim).child("Recent runs"))
        .children(runs.map((r, i) => h_flex().id(`auto-run-log-${i}`).gap(8).text_size(11.5).text_color(t.muted)
          .child(div().w(90).flex_none().child(when(r.at)))
          .child(div().w(120).flex_none().child(HOW[r.how] ?? r.how))
          .child(div().flex_1().min_w(0).truncate().child(`\u2060${r.name ?? ""}`))))));
  }

  render() {
    const t = theme();
    return v_flex().id("automations").track_focus(this.handle).size_full().min_h(0).p(18).gap(14).bg(t.popover).text_color(t.foreground).text_size(13)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        if (this.editing) this.editing = null;
        else closeOverlay(props().overlay);
        cx.stop_propagation();
        cx.notify();
      })
      .child(h_flex().items_center()
        .child(div().flex_1().text_size(16).font_semibold().child(this.editing === "new" ? "New automation" : this.editing ? "Edit automation" : "Automations"))
        .child(div().id("auto-close").px(6).rounded(5).cursor_pointer().text_size(11).text_color(t.dim).hover((s) => s.bg(t.hover)).on_click(() => closeOverlay(props().overlay)).child("Esc")))
      .child(div().id("auto-body").flex_1().min_h(0).overflow_y_scroll().child(this.editing ? this.formView(t) : this.listView(t)));
  }
}
