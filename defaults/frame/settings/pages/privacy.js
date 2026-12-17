import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { appHome, telemetry } from "herdr";
import { readdir, readFile } from "fs/promises";

import { MONO } from "../ui.js";

// HERDR 한국어 판: mod.json 의 permissions 이름과 화면 글입니다.
const PERMISSIONS = { exec: "Runs programs", network: "Network", files: "Writes any file", clipboard: "Clipboard" };

export const privacyPage = {
  // HERDR 한국어 판: 기본 mod 가 아닌 mod(직접 넣은 것)와 mod.json 의 permissions 를 읽습니다.
  // 기본 mod 는 installed.json 에 적힌 것입니다. permissions 가 없는 mod 는 제한 없이 돕니다.
  loadUserMods(cx) {
    cx.spawn(async (cx) => {
      const home = appHome();
      let shipped = {};
      try { shipped = JSON.parse(await readFile(`${home}/installed.json`, "utf8")) ?? {}; } catch {}
      const list = [];
      try {
        for (const name of (await readdir(`${home}/mods`)).filter((n) => !n.startsWith(".")).sort()) {
          if (shipped[name]) continue;
          let permissions = null;
          try {
            const declared = JSON.parse(await readFile(`${home}/mods/${name}/mod.json`, "utf8")).permissions;
            if (Array.isArray(declared)) permissions = declared.filter((p) => typeof p === "string");
          } catch {}
          list.push({ name, permissions });
        }
      } catch {}
      this.userMods = list;
      cx.notify();
    });
  },

  userModsGroup(t) {
    const list = this.userMods ?? [];
    const rows = list.length
      ? list.map((m) => this.row(
        t,
        `\u2060${m.name}`,
        m.permissions ? (m.permissions.length ? m.permissions.map((p) => PERMISSIONS[p] ?? p).join(" · ") : "No extra access") : null,
        m.permissions ? null : this.pill(t, "Not declared: full access", "warn"),
      ))
      : [this.row(t, "No mods of your own", "Mods you add to the mods folder show here.")];
    return this.group(t, "Your mods", rows, "A mod can limit itself with \"permissions\" in its mod.json: exec, network, files, clipboard. Without it, a mod can run programs, reach the network and write files.");
  },

  // A report as it goes out, one line per line of JSON.
  report(t, id, title, about, report) {
    const lines = JSON.stringify(report, null, 2).split("\n");
    return v_flex()
      .w_full()
      .px(16)
      .py(12)
      .gap(4)
      .child(div().text_size(13.5).font_medium().text_color(t.foreground).child(title))
      .when(Boolean(about), (el) => el.child(div().text_size(12).line_height("17px").text_color(t.muted).child(about)))
      .child(
        v_flex()
          .id(id)
          .mt(4)
          .w_full()
          .min_w(0)
          .p(10)
          .rounded(8)
          .border_1()
          .border_color(t.subtleBorder)
          .bg(t.rail)
          .children(lines.map((l) => div().font_family(MONO).text_size(12).line_height("17px").text_color(t.muted).child(l || " "))),
      );
  },

  privacy(t) {
    const s = telemetry();
    const on = s ? s.setting : this.person.telemetry !== false;
    const at = (secs) => new Date(secs * 1000).toLocaleString();
    const why = s?.off_because ? `Off for now: ${s.off_because} is set where Herdr started.` : null;
    const rows = [
      this.row(
          t,
          "Share anonymous usage data",
          why ?? "Once a day: which agents and features you use, how many spaces and tabs, your system and Herdr's version. Never what's in your terminals, never names of files, folders or projects.",
          this.toggle(t, "st-telemetry", on, (_e, cx) =>
            this.change((p) => {
              if (on) p.telemetry = false;
              else delete p.telemetry;
            }, cx, "telemetry"),
          ),
          "telemetry",
      ),
      this.row(
          t,
          "What we send",
          s && !s.sends ? "This build never sends: it's built from source. You can still see what a release would send." : "Exactly what leaves your computer, word for word.",
          this.button(t, "st-telemetry-show", this.showData ? "Hide" : "Show", (_e, cx) => {
            this.showData = !this.showData;
            cx.notify();
          }),
      ),
    ];
    const page = (usage) => v_flex().w_full().gap(26).child(usage).child(this.userModsGroup(t));
    if (!this.showData) return page(this.group(t, "Usage data", rows));
    if (!s?.enabled) return page(this.group(t, "Usage data", rows, "Nothing is collected or sent while it's off."));
    rows.push(...s.queued.map((r, i) => this.report(t, `st-tq-${i}`, `Waiting to send: ${r.day}`, "Sent as is, soon.", r)));
    if (s.draft) rows.push(this.report(t, "st-td", "Today so far", "A draft: it changes until the day ends (UTC), then goes out once.", s.draft));
    if (s.last_sent) rows.push(this.report(t, "st-tl", `Last sent: ${s.last_sent.report.day}`, `Sent ${at(s.last_sent.at)}.`, s.last_sent.report));
    return page(this.group(t, "Usage data", rows));
  },
};
