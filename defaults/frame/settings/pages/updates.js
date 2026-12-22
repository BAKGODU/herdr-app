import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, run, updates, window } from "herdr";
import { MONO } from "../ui.js";

// HERDR 한국어 판: 다시 빌드하는 스크립트입니다(운영체제별). 윈도우는 손으로 돌립니다.
const INSTALL = { macos: "scripts/install-macos", linux: "scripts/install-linux" };
const shortCommit = (c) => (c ? c.slice(0, 8) : null);

export const updatesPage = {
  // 소스 폴더에서 원격의 새 커밋을 받아 와(git fetch) 빌드한 커밋 뒤로 올라온 커밋을 셉니다.
  checkSource(source, cx) {
    if (this.sourceCheck?.busy) return;
    this.sourceCheck = { busy: true };
    cx.notify();
    cx.spawn(async (cx) => {
      const git = async (args, timeout) => {
        const r = await exec("git", ["-C", source.dir, ...args], timeout ? { timeout } : {});
        return { ok: r.code === 0, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
      };
      try {
        const fetched = await git(["fetch", "--quiet"], 120_000);
        if (!fetched.ok) throw new Error(fetched.err || "git fetch failed.");
        const upstream = await git(["rev-parse", "--abbrev-ref", "@{u}"]);
        if (!upstream.ok) throw new Error("The source folder's branch has no upstream.");
        const base = source.commit || "HEAD";
        const log = await git(["log", "--format=%h%x09%s", `${base}..@{u}`]);
        const unbuilt = source.commit ? await git(["rev-list", "--count", `${source.commit}..HEAD`]) : { ok: true, out: "0" };
        this.sourceCheck = {
          upstream: upstream.out,
          commits: log.out ? log.out.split("\n").map((l) => l.split("\t")) : [],
          unbuilt: Number(unbuilt.out) || 0,
          at: Date.now(),
        };
      } catch (error) {
        this.sourceCheck = { error: String(error?.message ?? error) };
      }
      cx.notify();
    });
  },

  // 새 탭에서 받아서(git pull --ff-only) 서브모듈을 맞추고 설치 스크립트로 다시 빌드 · 설치합니다. 끝나면 셸이 남습니다.
  rebuildSource(source) {
    const script = INSTALL[window()?.platform];
    if (!script) return;
    run("tab.new", {
      name: "Herdr update", folder: source.dir, group: false,
      argv: ["sh", "-c", `git pull --ff-only && git submodule update --init --recursive && ${script}; exec "\${SHELL:-sh}" -l`],
    });
  },

  sourceUpdate(t, source) {
    const s = this.sourceCheck ?? {};
    const built = shortCommit(source.commit);
    const where = `\u2060${source.dir}${built ? ` @ ${built}` : ""}`;
    const lines = [`Built from source: ${where}.`];
    if (s.busy) lines.push("Checking for new commits…");
    else if (s.error) lines.push(`Could not check: ${s.error}`);
    else if (s.commits?.length) lines.push(`${s.commits.length} new commits on ${s.upstream}: ${s.commits.slice(0, 3).map(([, subject]) => `\u2060${subject}`).join(" · ")}${s.commits.length > 3 ? " · …" : ""}`);
    else if (s.at) lines.push(`Up to date with ${s.upstream}.`);
    if (s.unbuilt > 0) lines.push(`The source has ${s.unbuilt} commits that aren't built yet.`);
    const canRebuild = Boolean(INSTALL[window()?.platform]) && (s.commits?.length > 0 || s.unbuilt > 0);
    const buttons = h_flex().gap(8)
      .child(this.button(t, "st-source-check", "Check for new commits", (_e, cx) => this.checkSource(source, cx)))
      .when(canRebuild, (el) => el.child(this.button(t, "st-source-rebuild", "Update and rebuild", () => this.rebuildSource(source), "primary")));
    // 문장마다 따로 그려 문장마다 번역표를 거칩니다.
    return [v_flex().gap(2).children(lines.map((l) => div().child(l))), buttons];
  },

  // HERDR 한국어 판: 내려받은 릴리스 판입니다. 릴리스 페이지가 GitHub 이면 앱이 켜질 때와 하루에 한 번 최신 릴리스를 보고(src/update.rs 의 start_ko_check),
  // 새 판이 있으면(source.latest) 그 릴리스를 엽니다. 받고 깔기는 직접 합니다(서명 없는 앱).
  releaseUpdate(t, source) {
    const url = source.releases, latest = source.latest;
    if (latest) {
      return [v_flex().gap(2).child(div().child(`New version ${latest.version} is out.`)).child(div().child("Download it from the release page and install it over this one.")),
        this.button(t, "st-release-new", "Open the new release", () => run("app.open_link", { link: latest.url || url }), "primary")];
    }
    const github = /^https:\/\/github\.com\//.test(url);
    return [div().child(github ? "This build checks GitHub for a new release when it starts and once a day." : "This build doesn't check for updates. New releases are on the releases page."),
      this.button(t, "st-releases", "Open releases page", () => run("app.open_link", { link: url }))];
  },

  stopUpdateCheck() {
    this.updateCheck?.cancel();
    this.updateCheck = null;
    this.asked = null;
  },

  followUpdateCheck(cx) {
    this.updateCheck = cx.timer.after(300, (cx) => {
      if (updates().checking) this.asked = Date.now();
      if (Date.now() - this.asked < 3000) this.followUpdateCheck(cx);
      else this.stopUpdateCheck();
      cx.notify();
    });
  },


  updates(t) {
    const u = updates();
    const a = u.app;
    const c = u.core;
    const checks = !u.off_because && u.checks !== false;
    const at = (secs) => {
      const d = new Date(secs * 1000);
      return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    };
    const asked = this.asked && Date.now() - this.asked < 3000;
    const current = !a.ready && !a.available && !c.ready;
    const result = u.checking ? null : u.checked
      ? `${current ? `${asked ? "✓ " : ""}Up to date. ` : ""}Checked at ${at(u.checked)}.`
      : u.check_failed
        ? "No successful check. Check your connection and try again."
        : u.mode === "off" ? "Automatic checks are off." : "Checks for updates every hour.";
    const check = u.checking
      ? div().px(12).py(5).text_size(13).text_color(t.dim).child("Checking…")
      : this.button(t, "st-check-updates", "Check now", (_e, cx) => {
          this.stopUpdateCheck();
          this.asked = Date.now();
          run("app.check_updates");
          this.followUpdateCheck(cx);
          cx.notify();
        });
    const disabled = "Updates are turned off by HERDR_APP_NO_UPDATE.";
    const ready = !u.off_because && a.updates && a.ready;
    const staged = !ready ? null : u.mode === "auto"
      ? `${ready} is ready. It installs when you quit or restart.`
      : `${ready} is ready. Restart to install it.`;
    const appCanDownload = !u.off_because && a.updates && !a.downloading && Boolean(a.available);
    const primaryId = ready ? "st-app-update" : appCanDownload ? "st-app-download" : c.error ? "st-core-retry" : "st-core-update";
    const action = (id, label, callback) =>
      this.button(t, id, label, callback, id === primaryId ? "primary" : "secondary");
    let app;
    if (u.off_because) {
      app = [disabled, null];
    } else if (!a.updates && u.source?.releases) {
      app = this.releaseUpdate(t, u.source);
    } else if (!a.updates && u.source) {
      // HERDR 한국어 판: 소스에서 빌드한 판은 그 소스 폴더의 새 커밋을 확인하고, 받아서 다시 빌드합니다.
      app = this.sourceUpdate(t, u.source);
    } else if (!a.updates) {
      app = ["This build updates with git.", null];
    } else if (a.downloading) {
      app = [a.available ? `Downloading ${a.available}…` : "Downloading…", null];
    } else if (a.available || a.error) {
      app = [
        a.error ? `Download failed. ${a.error}` : `${a.available} is available.`,
        a.available ? action("st-app-download", a.error ? "Try again" : "Download", () => run("app.download_update")) : null,
      ];
    } else {
      app = [null, null];
    }
    const core = u.off_because
      ? ["In-app core updates are off.", null]
      : c.managed
        ? [`Managed by ${c.managed}.${c.ready ? ` ${c.ready} is available.` : ""}`, null]
        : c.updating
          ? ["Updating… your terminals keep running.", null]
          : c.error
            ? [`The update failed: ${c.error}`, action("st-core-retry", "Try again", () => run("app.update_core"))]
            : c.ready
              ? [`${c.ready} is available. Your terminals keep running through the update.`, action("st-core-update", "Update herdr-core", () => run("app.update_core"))]
              : checks
                ? [null, null]
                : ["This build does not check for new core releases.", null];

    const version = (label, value) => h_flex().items_center().gap(6).child(label)
      .when(Boolean(value), el => el.child(div().font_family(MONO).text_size(12).text_color(t.dim).child(value)));
    const descriptions = {
      auto: "Checks hourly and installs downloaded updates when you quit or restart.",
      notify: "Checks hourly. You choose when to download and restart.",
      off: "Checks only when you choose Check now.",
    };
    return v_flex().w_full().gap(20)
      .when(checks, (el) => el.child(this.group(t, "Update mode", [
        this.row(t, "App updates", descriptions[u.mode], this.segmented(t, "st-updates", [
          ["auto", "Automatic"], ["notify", "Notify only"], ["off", "Off"],
        ], u.mode, (value, cx) => this.change((p) => {
          if (value === "auto") delete p.updates;
          else p.updates = value;
        }, cx, "updates")), "updates"),
        this.row(t, "Check for updates", result, check),
      ])))
      .child(this.group(t, "Herdr", [
        this.row(t, version("Herdr", a.version), typeof app[0] === "object" && app[0] ? app[0] : [app[0], staged].filter(Boolean).join(" "), h_flex().max_w_full().flex_wrap().gap(8)
          .child(this.button(t, "st-whats-new", "What's new", () => run("app.whats_new")))
          .when(Boolean(app[1]), (el) => el.child(app[1]))
          .when(Boolean(ready), (el) => el.child(action("st-app-update", "Restart to update", () => run("app.update"))))),
      ]))
      .child(this.group(t, "herdr-core", [
        this.row(t, version("herdr-core", c.version), core[0], core[1]),
      ]));
  },
};
