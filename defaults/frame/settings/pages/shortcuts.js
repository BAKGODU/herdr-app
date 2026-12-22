// HERDR 한국어 판: 설정 > 단축키입니다. keys.json 의 단축키를 구역(global · terminal · mod:…)마다 보이고,
// 줄마다 바꾸기(누른 키를 그대로 녹화) · 지우기 · 기본값으로를 합니다. 같은 구역이나 global 의 다른 명령과 겹치면
// 바꾸기 전에 묻고, 바꾸면 겹친 쪽을 지웁니다. 모두 keys.json 을 고쳐 쓰고(앱이 바로 다시 읽음), 다른 곳에서 그사이
// 파일을 고쳤으면 쓰지 않습니다(writeTextFile 의 expected).

import { div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { appHome, defaultKeys, keys, readTextFile, translate, window, writeTextFile } from "herdr";

const MODIFIER_KEYS = new Set(["shift", "control", "alt", "platform", "function", "capslock"]);

export function formatShortcut(keys, mac) {
  const labels = mac
    ? { control: "⌃", alt: "⌥", shift: "⇧", platform: "⌘", function: "Fn" }
    : { control: "Ctrl", alt: "Alt", shift: "⇧", platform: "Super", function: "Fn" };
  const modifier = new Map([
    ["ctrl", "control"], ["alt", "alt"], ["shift", "shift"], ["fn", "function"],
    ["cmd", "platform"], ["super", "platform"], ["win", "platform"],
    ["secondary", mac ? "platform" : "control"],
  ]);
  const keyLabels = new Map([...Object.entries(labels), ["escape", "Esc"], ["pageup", "Page Up"], ["pagedown", "Page Down"]]);
  return (keys ?? "").split(/\s+/).filter(Boolean).map((stroke) => {
    const parts = stroke.split("-");
    const held = new Set();
    let key;
    for (let i = 0; i < parts.length; i++) {
      const lower = parts[i].toLowerCase();
      const mod = modifier.get(lower);
      if (mod && i < parts.length - 1) held.add(mod);
      else if (parts[i] === "" && i === parts.length - 1) key = "-";
      else key = lower;
    }
    if (key === undefined) return stroke;
    const first = [...key][0] ?? "";
    const label = keyLabels.get(key) ?? first.toUpperCase() + key.slice(first.length);
    return [...Object.keys(labels).filter((m) => held.has(m)).map((m) => labels[m]), label].join(mac ? "" : " ");
  }).join(", ");
}

// 한 번 누름(stroke)을 견줄 수 있게 바꿉니다: 수식 키는 정해진 순서로, secondary 는 운영체제에 맞게.
export function normalStroke(keys, mac) {
  const order = ["ctrl", "alt", "shift", "cmd"];
  const alias = { control: "ctrl", option: "alt", platform: "cmd", super: "cmd", win: "cmd", secondary: mac ? "cmd" : "ctrl" };
  const parts = (keys ?? "").trim().toLowerCase().split("-");
  const key = parts.pop() || "-";
  const mods = [...new Set(parts.filter(Boolean).map((p) => alias[p] ?? p))].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return [...mods, key].join("-");
}

// 누른 키(GPUI 의 key_down)를 keys.json 글자로 바꿉니다. 수식 키만 누른 것은 null 입니다.
export function strokeOf(e, mac) {
  const key = String(e.key ?? "").toLowerCase();
  if (!key || MODIFIER_KEYS.has(key)) return null;
  const m = e.modifiers ?? {};
  const mods = [m.control && "ctrl", m.alt && "alt", m.shift && "shift", m.platform && (mac ? "cmd" : "super")].filter(Boolean);
  return [...mods, key].join("-");
}

// 명령 이름을 단축키 안내 창(mods/help)과 같은 글로 씁니다: "pane.go:left" → "pane go left".
export function actionLabel(action) {
  if (action.startsWith("send:")) return "type " + JSON.stringify(action.slice(5));
  const [name, arg] = action.split(":");
  const words = name.replace(/[._]/g, " ");
  return arg ? `${words} ${arg}` : words;
}

// keys.json 의 값(글 또는 객체)입니다. keys() 는 객체 값을 JSON 글로 주므로 되돌립니다.
const bindingValue = (action) => {
  if (action.startsWith("{")) {
    try { return JSON.parse(action); } catch {}
  }
  return action;
};

// keys.json 을 고칩니다. edit(sections) 가 구역 객체를 바꾸고, 파일이 그사이 바뀌었으면 쓰지 않고 알립니다.
export async function editKeys(edit) {
  const path = `${appHome()}/keys.json`;
  const before = await readTextFile(path);
  const sections = before ? JSON.parse(before) : {};
  // 편집기 구역이 파일에 없으면 앱이 기본값으로 채워 씁니다(src/keys.rs 의 with_editor). 한 키만 고쳐도 나머지가 남게, 고치기 전에 그 구역을 옮겨 적습니다.
  const filled = new Set(keys().map((k) => k.section).filter((name) => name.startsWith("mod:file-editor") && !sections[name]));
  for (const k of keys()) if (filled.has(k.section)) (sections[k.section] ??= {})[k.keys] = bindingValue(k.action);
  edit(sections);
  // 편집기 구역은 비어도 남깁니다. 지우면 다음에 기본값으로 다시 채워집니다.
  for (const [name, section] of Object.entries(sections)) if (section && !Object.keys(section).length && !name.startsWith("mod:file-editor")) delete sections[name];
  await writeTextFile(path, JSON.stringify(sections, null, 2) + "\n", before ?? undefined);
}

export const shortcutsPage = {
  // 입력 칸은 그리는 중에 만들 수 없어 설정 창이 시작할 때(main.js 의 init) 만듭니다.
  initShortcuts() {
    if (this.shortcutFilter) return;
    this.shortcutFilter = InputState.new({ placeholder: "Filter shortcuts" });
    this.shortcutFilter.on("change", (_e, cx) => cx.notify());
  },

  // 바꾸기를 누르면 다음 키 누름을 녹화합니다(설정 창의 on_key_down 이 recordKey 로 넘김). Esc 는 그만둡니다.
  recordKey(e, cx) {
    const r = this.recording;
    if (e.key === "escape") {
      this.recording = null;
      cx.notify();
      return;
    }
    const mac = window()?.platform === "macos";
    const stroke = strokeOf(e, mac);
    if (!stroke) return;
    const wanted = normalStroke(stroke, mac);
    const other = keys().find((k) => (k.section === r.section || k.section === "global" || r.section === "global")
      && normalStroke(k.keys, mac) === wanted && !(k.section === r.section && k.keys === r.keys));
    this.recording = { ...r, stroke, other: other ?? null };
    if (!other) this.applyRecording(cx);
    cx.notify();
  },

  applyRecording(cx) {
    const r = this.recording;
    if (!r?.stroke) return;
    this.recording = null;
    this.runKeysEdit(cx, (sections) => {
      const section = (sections[r.section] ??= {});
      const value = section[r.keys] ?? bindingValue(r.action);
      delete section[r.keys];
      if (r.other) delete (sections[r.other.section] ?? {})[r.other.keys];
      section[r.stroke] = value;
    });
  },

  runKeysEdit(cx, edit) {
    this.shortcutError = null;
    cx.spawn(async (cx) => {
      try {
        await editKeys(edit);
      } catch (error) {
        this.shortcutError = `Could not save keys.json: ${error?.message ?? error}`;
      }
      cx.notify();
    });
  },

  removeShortcut(k, cx) {
    this.runKeysEdit(cx, (sections) => { delete (sections[k.section] ?? {})[k.keys]; });
  },

  // 그 명령의 이 구역 단축키를 기본값으로 돌립니다(기본값의 키와 겹치던 다른 명령의 키는 지웁니다).
  resetShortcut(k, defaults, cx) {
    this.runKeysEdit(cx, (sections) => {
      const section = (sections[k.section] ??= {});
      for (const [key, value] of Object.entries(section)) {
        if ((typeof value === "string" ? value : JSON.stringify(value)) === k.action) delete section[key];
      }
      for (const d of defaults) section[d.keys] = bindingValue(d.action);
    });
  },

  resetAllShortcuts(cx) {
    this.runKeysEdit(cx, (sections) => {
      for (const name of Object.keys(sections)) delete sections[name];
      for (const d of defaultKeys()) (sections[d.section] ??= {})[d.keys] = bindingValue(d.action);
    });
  },

  shortcuts(t) {
    const mac = window()?.platform === "macos";
    const filter = (this.shortcutFilter?.value() ?? "").trim().toLowerCase();
    const defaults = defaultKeys();
    const defaultsOf = (k) => defaults.filter((d) => d.section === k.section && d.action === k.action);
    // 앱이 늘 붙이는 비상 단축키(ctrl-alt-shift-escape → app.reset)는 keys.json 에 없어 바꿀 수 없으므로 뺍니다.
    const list = keys().filter((k) => !(k.section === "global" && k.action === "app.reset" && k.keys === "ctrl-alt-shift-escape"));
    const shown = list.filter((k) => {
      const shortcut = formatShortcut(k.keys, mac);
      const words = [k.keys, shortcut, actionLabel(k.action), k.section];
      return (!filter || words.some((w) => w.toLowerCase().includes(filter) || this.matchesQueryText(w, filter)))
        && (!this.query?.trim() || this.matchesQuery(...words));
    });
    const sections = [...new Set(shown.map((k) => k.section))].sort((a, b) => (a === "global" ? -1 : b === "global" ? 1 : a.localeCompare(b)));
    const r = this.recording;
    const small = (id, label, act, kind) => this.button(t, id, label, act, kind);
    const row = (k, i) => {
      const recording = r && r.section === k.section && r.keys === k.keys;
      const base = defaultsOf(k);
      // 기본값에 같은 키가 있으면(한 명령에 기본 키가 여럿인 것 포함) 바뀌지 않은 것으로 봅니다.
      const changed = !base.some((d) => normalStroke(d.keys, mac) === normalStroke(k.keys, mac));
      const keyText = recording
        ? (r.other ? formatShortcut(r.stroke, mac) : "Press keys…")
        : formatShortcut(k.keys, mac);
      return v_flex().id(`st-key-${k.section}-${i}`).w_full().px(14).py(8).gap(6)
        .child(h_flex().gap(10).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(t.foreground).child(actionLabel(k.action)))
          .child(div().flex_none().px(8).py(2).rounded(5).border_1().border_color(recording ? t.accent : t.subtleBorder)
            .text_size(12).text_color(recording ? t.accent : t.muted).child(recording && !r.other ? keyText : `\u2060${keyText}`))
          .child(h_flex().flex_none().gap(6)
            .when(!recording, (el) => el
              .child(small(`st-key-change-${k.section}-${i}`, "Change", (_e, cx) => { this.recording = { section: k.section, keys: k.keys, action: k.action }; this.handle.focus(); cx.notify(); }))
              .when(changed && base.length > 0, (el) => el.child(small(`st-key-reset-${k.section}-${i}`, "Use default", (_e, cx) => this.resetShortcut(k, base, cx))))
              .child(small(`st-key-remove-${k.section}-${i}`, "Remove", (_e, cx) => this.removeShortcut(k, cx))))
            .when(recording, (el) => el.child(small(`st-key-cancel-${k.section}-${i}`, "Cancel", (_e, cx) => { this.recording = null; cx.notify(); })))))
        .when(Boolean(recording && r.other), (el) => el.child(h_flex().gap(8).items_center().flex_wrap()
          .child(div().text_size(12).text_color(t.blocked).child(`Already used by ${actionLabel(r.other.action)}${r.other.section !== k.section ? ` (${r.other.section})` : ""}.`))
          .child(small(`st-key-replace-${k.section}-${i}`, "Replace", (_e, cx) => this.applyRecording(cx), "primary"))));
    };
    return v_flex().w_full().gap(16)
      .child(h_flex().gap(10).items_center()
        .child(Input.new(this.shortcutFilter).flex_1().h(30).px(10).rounded(6).border_1().border_color(t.subtleBorder).bg(t.card).text_size(12.5).text_color(t.foreground))
        // HERDR 한국어 판: 바꾼 단축키를 모두 지우므로 한 번 더 눌러야 초기화합니다.
        .child(this.button(t, "st-keys-reset-all", this.confirmResetAll ? "Click again to reset all" : "Reset all", (_e, cx) => {
          if (!this.confirmResetAll) { this.confirmResetAll = true; cx.notify(); return; }
          this.confirmResetAll = false;
          this.resetAllShortcuts(cx);
        })))
      .when(Boolean(this.shortcutError), (el) => el.child(this.notice(t, this.shortcutError)))
      .when(Boolean(r), (el) => el.child(div().text_size(12).text_color(t.muted).child("Press the new shortcut. Esc cancels.")))
      .children(sections.map((name) => this.group(t, name === "global" ? "Everywhere" : `\u2060${name}`,
        shown.filter((k) => k.section === name).map(row).map((el) => { if (this.query?.trim()) (this.searchHits ??= new Set()).add(el); return el; }))))
      .when(!shown.length, (el) => el.child(div().text_size(12.5).text_color(t.dim).child("No shortcuts match.")));
  },

  // 단축키 칸의 거르기 글이 화면에 보이는 번역에 들었는지입니다.
  matchesQueryText(text, filter) {
    return translate(text).toLowerCase().includes(filter);
  },
};
