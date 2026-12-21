import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { appHome, home, listDir, readTextFile, telemetry, writeTextFile } from "herdr";
import { readdir, readFile } from "fs/promises";

import { MONO } from "../ui.js";

// HERDR 한국어 판: mod.json 의 permissions 이름과 화면 글입니다.
const PERMISSIONS = { exec: "Runs programs", network: "Network", files: "Writes any file", clipboard: "Clipboard" };

// HERDR 한국어 판: Claude 대화 보관 기간입니다. Claude Code 는 마지막 활동 뒤 cleanupPeriodDays 일이 지난 대화 기록을 지웁니다(~/.claude/settings.json, 안 넣으면 30).
// Codex 는 대화를 지우지 않아, 대화 목록의 보관 · 삭제로 정리합니다.
const KEEP_DAYS = [[30, "30 days"], [90, "90 days"], [365, "1 year"], [3650, "10 years"]];

// 고칠 settings.json 들입니다. 계정 폴더(<앱 폴더>/accounts/claude/<id>)의 것은 대개 ~/.claude 것을 가리키는 링크라 건너뛰고,
// 윈도우처럼 복사본인 것만 같이 고칩니다. writeTextFile 은 파일을 통째로 바꿔 끼워, 링크에 쓰면 링크가 일반 파일로 바뀌기 때문입니다.
async function claudeSettingsFiles() {
  const main = `${home()}/.claude`;
  const mainLink = ((await listDir(main)) ?? []).find((e) => e.name === "settings.json")?.link ?? false;
  const files = [{ path: `${main}/settings.json`, main: true, link: mainLink }];
  const accounts = `${appHome()}/accounts/claude`;
  for (const a of (await listDir(accounts)) ?? []) {
    if (!a.dir) continue;
    const entry = ((await listDir(`${accounts}/${a.name}`)) ?? []).find((e) => e.name === "settings.json");
    if (entry && !entry.link) files.push({ path: `${accounts}/${a.name}/settings.json`, main: false, link: false });
  }
  return files;
}

export const privacyPage = {
  loadChatKeep(cx) {
    cx.spawn(async (cx) => {
      try {
        const text = await readTextFile(`${home()}/.claude/settings.json`);
        const days = text ? JSON.parse(text).cleanupPeriodDays : undefined;
        this.chatKeep = { days: Number.isInteger(days) && days > 0 ? days : 30, error: null };
      } catch (e) {
        this.chatKeep = { days: null, error: String(e?.message ?? e) };
      }
      cx.notify();
    });
  },

  setChatKeep(days, cx) {
    cx.spawn(async (cx) => {
      let error = null;
      for (const f of await claudeSettingsFiles()) {
        if (f.link) { error = "~/.claude/settings.json is a link, so Herdr leaves it alone. Set cleanupPeriodDays in the file it points to."; break; }
        try {
          const old = await readTextFile(f.path);
          if (old === null && !f.main) continue;
          const value = old ? JSON.parse(old) : {};
          value.cleanupPeriodDays = days;
          await writeTextFile(f.path, `${JSON.stringify(value, null, 2)}\n`, old);
        } catch (e) {
          error = `${f.path}: ${e?.message ?? e}`;
          break;
        }
      }
      this.chatKeep = { days: error ? this.chatKeep?.days ?? null : days, error };
      cx.notify();
    });
  },

  chatKeepGroup(t) {
    const keep = this.chatKeep;
    const current = keep?.days ?? null;
    const options = KEEP_DAYS.some(([d]) => d === current) || current === null ? KEEP_DAYS : [...KEEP_DAYS, [current, `${current} days`]];
    return this.group(t, "Chat history", [
      this.row(t, "Keep Claude chats for",
        "Claude Code deletes chats that haven't been used for this long (cleanupPeriodDays in ~/.claude/settings.json). Codex keeps chats until you archive or delete them in the chat list.",
        this.segmented(t, "st-chat-keep", options, current, (value, cx) => this.setChatKeep(value, cx))),
      keep?.error ? this.row(t, "Could not change it", keep.error, null) : null,
    ].filter(Boolean));
  },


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
    const page = (usage) => v_flex().w_full().gap(26).child(usage).child(this.chatKeepGroup(t)).child(this.userModsGroup(t));
    if (!this.showData) return page(this.group(t, "Usage data", rows));
    if (!s?.enabled) return page(this.group(t, "Usage data", rows, "Nothing is collected or sent while it's off."));
    rows.push(...s.queued.map((r, i) => this.report(t, `st-tq-${i}`, `Waiting to send: ${r.day}`, "Sent as is, soon.", r)));
    if (s.draft) rows.push(this.report(t, "st-td", "Today so far", "A draft: it changes until the day ends (UTC), then goes out once.", s.draft));
    if (s.last_sent) rows.push(this.report(t, "st-tl", `Last sent: ${s.last_sent.report.day}`, `Sent ${at(s.last_sent.at)}.`, s.last_sent.report));
    return page(this.group(t, "Usage data", rows));
  },
};
