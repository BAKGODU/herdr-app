import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Scrollbar, v_virtual_list } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, watchFolder, theme, settings, window, props, shared, setShared, hc, run, translate } from "herdr";
import { reviewStatus, collectFailures, fixTask, createCommand } from "./review.js";

// The panels share data in one VM, but their host tasks belong to separate copies.
const scans = globalThis[Symbol.for("herdr.repoStatus.v2")] ??= new Map();

async function repoStatus(root, on, { after, visiting, urgent, allowInactive }, cx, current) {
  const repo = JSON.stringify([on, root]), now = Date.now();
  for (const [key, scan] of scans) {
    if (scan.pollAt <= now || (!scan.pollAt && scan.task.is_done())) scans.delete(key);
  }
  while (current()) {
    let scan = scans.get(repo);
    const pending = scan && !scan.pollAt && !scan.task.is_done();
    const reusable = scan?.status?.code === 0 && Date.now() < scan.pollAt
      && (scan.started >= after || (!urgent && Date.now() < scan.watchAt));
    if (!reusable && (!pending || (visiting && scan.started !== undefined && scan.started < after))) {
      if (!allowInactive && window()?.active === false) return null;
      const next = {};
      next.task = cx.spawn(async cx => {
        await cx.sleep(25); // Let both listeners for a watch batch join before starting Git.
        if (!allowInactive && window()?.active === false) return;
        next.started = Date.now();
        try {
          next.status = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: root, on });
        } catch (error) {
          next.error = error;
        } finally {
          const finished = Date.now(), duration = finished - next.started;
          const delay = duration < 500 ? 0 : Math.min(60000, 5 * duration);
          next.watchAt = finished + delay;
          next.pollAt = finished + Math.max(10000, delay);
          if (next.status?.code !== 0 && scans.get(repo) === next) scans.delete(repo);
        }
      });
      scans.set(repo, next);
      scan = next;
    }
    // Resume through our own host task, so another copy's close cannot cancel our follow-up work.
    while (current() && !scan.pollAt && !scan.task.is_done()) await cx.sleep(50);
    if (!current()) return null;
    if (!scan.pollAt) continue; // The scanning copy closed or reloaded.
    return scan;
  }
  return null;
}

function location() {
  const space = spaces().find((s) => s.active), f = focused();
  // HERDR 한국어 판: 대화 탭 · 명령 팔레트가 폴더를 정해 새 탭으로 연 검토 화면은 그 폴더를 봅니다(props.folder).
  if (props()?.folder) return { cwd: props().folder, on: space?.machine ?? null };
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on };
}
const key = () => JSON.stringify(location());
// Reads write nothing under .git (no index refresh or lock, no fsmonitor cookie):
// the folder watch would see it, and every refresh would start the next one.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
const countLines = (text) => text ? text.split("\n").length - Number(text.endsWith("\n")) : 0;
const wideGlyph = /[\p{Ideographic}\p{Emoji_Presentation}\p{Extended_Pictographic}\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\ufe10-\ufe19\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6]/gu;

// Keep room for spacing marks and give wide glyphs at least two columns.
function displayColumns(text) {
  let columns = text.length;
  for (const glyph of text.match(wideGlyph) ?? []) {
    if (glyph.length === 1) columns++;
  }
  return columns;
}

// The diff was laid out for 11px text: 20px rows, 7px characters.
const rowHeight = size => Math.ceil(size * 1.8), charWidth = size => size * 0.64;

// Text draws a tab as nothing: pad each to the next 4-column stop.
const untab = (text) => text.replace(/[^\t]*\t/g, (s) => s.slice(0, -1).padEnd((s.length - 1) - (s.length - 1) % 4 + 4));

// Numbers each diff line once, so a frame only draws the rows on screen.
function diffRows(lines) {
  let old = 0, next = 0;
  return lines.map((line) => {
    const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (match) { old = +match[1]; next = +match[2]; return { kind: "@", text: line }; }
    const kind = line[0];
    if (kind === "-") return { kind, number: old++, text: untab(line.slice(1)) || " " };
    if (kind === "+") return { kind, number: next++, text: untab(line.slice(1)) || " " };
    if (kind === " ") { old++; return { kind, number: next++, text: untab(line.slice(1)) || " " }; }
    return { kind: "", text: line };
  });
}

// HERDR 한국어 판: diff 줄 메모입니다. 레포 맨 위 폴더별로 shared.json 의 review.notes 에 둡니다:
// { <레포>: [{ id, path, number, kind("+" 추가 · "-" 지움 · " " 그대로), text(그 줄), note, sent(보낸 적 있음) }] }.
// "에이전트에게 보내기" 는 해결하지 않은 메모를 줄 위치째 한 질문으로 묶어 열린 대화(hc send)나 새 대화로 보냅니다.
const NOTES = "review.notes";
// 에이전트에게 보내는 글은 영어 원문이고 화면 언어로 옮깁니다(defaults/i18n).
const KIND = { "+": "added line", "-": "removed line", " ": "unchanged line" };

function reviewPrompt(notes) {
  const kind = k => translate(KIND[k] ?? "line");
  return [
    translate("Below are review notes on the changes (git diff). Check and fix each note. When you are done, tell me what you changed for each note number."),
    "",
    ...notes.flatMap((n, i) => [
      `${i + 1}. ${n.path}:${n.number} (${kind(n.kind)})`,
      `   \`${String(n.text).trim().slice(0, 300)}\``,
      `   ${translate("Note:")} ${n.note}`,
    ]),
  ].join("\n");
}

export default class Changes extends View {
  init(_props, cx) {
    this.files = []; this.rows = []; this.longest = 0; this.gutterChars = 4; this.message = ""; this.handle = cx.focus_handle();
    this.input = InputState.new({ placeholder: "Commit message" });
    this.input.on("change", (_e, cx) => {
      const hadMessage = Boolean(this.message.trim());
      this.message = this.input.value();
      if (hadMessage !== Boolean(this.message.trim())) cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.commit(cx));
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.refresh(cx);
    cx.timer.every(500, cx => this.refreshIfDue(cx));
  }

  // HERDR 한국어 판: 지금 브랜치의 PR · MR 과 CI 상태를 읽습니다(review.js). 저장소가 바뀌면 바로, 아니면 2분마다 읽습니다.
  loadReview(cx, force = false) {
    const root = this.root, on = this.on ?? null;
    if (!root || this.reviewLoading) return;
    if (!force && this.reviewRoot === root && Date.now() - (this.reviewAt ?? 0) < 120_000) return;
    this.reviewLoading = true;
    if (this.reviewRoot !== root) this.review = null;
    this.reviewRoot = root;
    this.reviewAt = Date.now();
    cx.spawn(async cx => {
      try {
        const status = await reviewStatus(root, on);
        if (this.reviewRoot === root) this.review = status;
      } catch {
        if (this.reviewRoot === root) this.review = null;
      }
      this.reviewLoading = false;
      cx.notify();
    });
  }

  // CI 실패 로그를 모아 그 에이전트의 대화 탭에 넘깁니다.
  fixCi(agent, cx) {
    const status = this.review, root = this.root, on = this.on ?? null;
    if (!status || this.reviewBusy) return;
    this.reviewBusy = true;
    this.reviewNote = null;
    cx.notify();
    cx.spawn(async cx => {
      try {
        const path = await collectFailures(status, root, on);
        run("tab.new", { mod: "chat", name: agent === "codex" ? "Codex" : "Claude", folder: root, group: true, props: { agent, folder: root, task: fixTask(status, path) } });
      } catch (error) {
        this.reviewNote = String(error?.message ?? error);
      }
      this.reviewBusy = false;
      cx.notify();
    });
  }

  reviewBar(t) {
    const r = this.review;
    if (!r) return null;
    const word = r.cli === "gh" ? "PR" : "MR";
    const ci = { passed: ["✓", t.ansi2, "Checks passed"], failed: ["✗", t.ansi1, "Checks failed"], running: ["●", t.blocked, "Checks running"] }[r.ci];
    const button = (id, label, act) => div().id(id).px(7).py(2).rounded(5).flex_none().border_1().border_color(t.border).cursor_pointer()
      .text_size(11).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => act(cx)).child(label);
    return v_flex().flex_none().px(14).py(6).gap(4).border_b(1).border_color(t.border).text_size(12)
      .child(h_flex().gap(8).items_center()
        .when(Boolean(r.pr), el => el
          .child(div().flex_none().font_medium().child(`\u2060${word} ${r.cli === "gh" ? "#" : "!"}${r.pr.number}`))
          .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(`\u2060${r.pr.title}`))
          .when(r.pr.state !== "open", el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(`\u2060${r.pr.state}`))))
        .when(!r.pr, el => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`No ${word} for \u2060${r.branch}`)))
        .when(Boolean(ci), el => el.child(h_flex().flex_none().gap(4).items_center().child(div().text_color(ci[1]).child(ci[0])).child(div().text_size(11).text_color(t.muted).child(ci[2]))))
        .when(Boolean(r.pr), el => el.child(button("review-open", "Open", () => run("app.open_link", { link: r.pr.url }))))
        .when(!r.pr, el => el.child(button("review-create", `Create ${word}`, () => run("tab.new", { name: `Create ${word}`, folder: this.root, argv: ["sh", "-c", `${createCommand(r.cli)}; exec "\${SHELL:-sh}" -l`] }))))
        .child(button("review-refresh", this.reviewLoading ? "…" : "Refresh", cx => this.loadReview(cx, true))))
      .when(r.ci === "failed", el => el.child(h_flex().gap(6).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(this.reviewBusy ? "Collecting the failed logs…" : r.failed?.length ? `Failed: \u2060${r.failed.map(j => j.name).join(", ")}` : "Hand the failed logs to an agent"))
        .child(button("review-fix-claude", "Fix with Claude", cx => this.fixCi("claude", cx)))
        .child(button("review-fix-codex", "Fix with Codex", cx => this.fixCi("codex", cx)))))
      .when(Boolean(this.reviewNote), el => el.child(div().text_size(11).text_color(t.ansi1).child(this.reviewNote)))
      .when(Boolean(r.error), el => el.child(div().text_size(11).text_color(t.dim).truncate().child(`\u2060${r.error}`)));
  }

  refreshIfDue(cx) {
    // HERDR 한국어 판: 보이는 동안 PR · CI 상태도 따라 읽습니다.
    if (this.root && window()?.active !== false) this.loadReview(cx);
    const active = window()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || this.loading || this.busy) return;
    const now = Date.now();
    if (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) this.refresh(cx);
  }

  watch(root, context, cx) {
    if (context.on || context.watch?.root === root) return;
    context.watch?.pending?.cancel();
    const watch = { root };
    context.watch = watch;
    cx.spawn(async cx => {
      try {
        while (this.context === context && context.watch === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watch === watch && this.current(context)) {
            context.dirtyAt = Date.now() + 1;
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watch === watch) context.watch = null;
      }
    });
  }

  // One visit to a folder: results from an earlier visit to the same folder are stale too.
  current(context) {
    return this.context === context && key() === context.key;
  }

  refresh(cx, force = false) {
    const { cwd, on } = location(), next = key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      this.context?.watch?.pending?.cancel();
      this.context = { key: next, on, dirtyAt: 0 }; this.root = null; this.files = []; this.open = null;
      this.setLines([]); this.message = ""; this.input.set_value(""); this.error = null; this.note = null; this.closed = false; this.limited = false;
      this.loading = false;
    }
    // A load left behind in another folder (a slow git, a read that never ends) must not hold this one.
    const context = this.context;
    const now = Date.now();
    if (!cwd) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + 10000;
      return;
    }
    if (this.loading || this.busy) return;
    if (force || (context.catchUp && !context.dirtyAt)) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
      visiting,
      urgent: force || visiting || context.catchUp,
      allowInactive: force || visiting,
    };
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
        if (!this.current(context)) return;
        if (top.code !== 0) { this.root = null; this.files = []; this.setLines([]); this.open = null; this.error = "Not a git repository"; return; }
        const root = top.stdout.trim(), git = (args) => exec("git", [...READ, ...args], { cwd: root, on });
        this.watch(root, context, cx);
        const scan = await repoStatus(root, on, request, cx, () => this.context === context);
        if (!scan || !this.current(context)) return;
        const { status, started, pollAt, watchAt } = scan;
        context.lastStatus = started;
        context.pollAt = pollAt;
        context.watchAt = watchAt;
        // A failed scan still answers the edit that asked for it: retrying at once would spin.
        if (context.dirtyAt <= started) context.dirtyAt = 0;
        if (scan.error) throw scan.error;
        if (status.code !== 0) throw new Error(status.stderr);
        if (request.urgent && request.after > started) context.catchUp = true;
        const entries = status.stdout.split("\0").filter(Boolean), shown = entries.slice(0, 1000);
        const tracked = shown.some(entry => !entry.startsWith("??"));
        const hasHead = tracked && (await git(["rev-parse", "--verify", "HEAD"])).code === 0;
        const stats = {};
        const results = !tracked ? [] : hasHead ? [await git(["diff", "HEAD", "--numstat", "-z", "--no-renames"])] : [await git(["diff", "--cached", "--numstat", "-z", "--no-renames"]), await git(["diff", "--numstat", "-z", "--no-renames"])];
        for (const result of results) {
          if (result.code !== 0) throw new Error(result.stderr);
          for (const entry of result.stdout.split("\0")) {
            const [a, d, ...parts] = entry.split("\t");
            if (!parts.length) continue;
            const path = parts.join("\t"), old = stats[path] ?? { add: 0, del: 0 };
            stats[path] = { add: old.add + (Number(a) || 0), del: old.del + (Number(d) || 0), binary: a === "-" };
          }
        }
        const files = [];
        for (const entry of shown) {
          const xy = entry.slice(0, 2), path = entry.slice(3), fresh = xy === "??";
          const conflict = xy.includes("U") || xy === "AA" || xy === "DD";
          const s = conflict ? "U" : xy.includes("D") ? "D" : fresh || xy.includes("A") ? "A" : "M";
          const stat = stats[path] ?? { add: 0, del: 0 };
          files.push({ path, status: s, fresh, ...stat });
        }
        if (!this.current(context)) return;
        this.root = root; this.on = on; this.hasHead = hasHead; this.files = files; this.limited = entries.length > 1000; this.error = null;
        if (this.open && !files.some((f) => f.path === this.open)) { this.open = null; this.setLines([]); }
        // The first file's diff shows until you pick another.
        if (!this.open && !this.closed && files.length) this.open = files[0].path;
        if (this.open) {
          try { await this.load(this.open, context); }
          catch { if (this.current(context)) this.setLines(["Cannot preview this diff (too large or unreadable)"]); }
        }
      } catch (e) { if (this.current(context)) this.error = String(e); }
      finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  async load(path, context) {
    const file = this.files.find((f) => f.path === path), root = this.root, on = this.on;
    if (!file) return;
    let lines;
    if (file.fresh || (!this.hasHead && file.status === "A")) {
      const text = await readTextFile(`${root}/${path}`, { on }).catch(() => null);
      if (text === null) lines = ["Cannot preview this file (binary, too large, or unreadable)"];
      else if (text.includes("\0")) lines = ["Binary file · no text diff"];
      else {
        file.add = countLines(text);
        lines = [`@@ -0,0 +1,${file.add} @@`, ...text.slice(0, 400000).replace(/\n$/, "").split("\n").slice(0, 1500).map(l => `+${l}`)];
      }
    } else {
      const r = await exec("git", [...READ, "diff", ...(this.hasHead ? ["HEAD"] : []), "--no-ext-diff", "--no-textconv", "--no-color", "--", path], { cwd: root, on });
      if (r.code !== 0) throw new Error(r.stderr);
      const all = r.stdout.replace(/\n$/, "").split("\n"), first = all.findIndex((l) => l.startsWith("@@"));
      lines = first < 0 ? [file.binary ? "Binary file changed" : "No text diff available"] : all.slice(first);
    }
    if (this.current(context) && this.open === path) this.setLines(lines.slice(0, 1500).map(line => line.length > 4000 ? line.slice(0, 4000) + "… (line truncated)" : line));
  }

  setLines(lines) {
    this.rows = diffRows(lines);
    this.longest = Math.max(0, ...this.rows.map(row => displayColumns(row.text)));
    this.gutterChars = Math.max(4, String(Math.max(0, ...this.rows.map(row => row.number ?? 0))).length);
  }

  pick(path, cx) {
    this.open = this.open === path ? null : path; this.setLines([]); this.note = null;
    this.closed = !this.open;
    const context = this.context;
    if (this.open) cx.spawn(async (cx) => {
      try { await this.load(path, context); }
      catch (e) { if (this.current(context) && this.open === path) this.note = `Cannot preview this diff (too large or unreadable): ${e}`; }
      cx.notify();
    });
    cx.notify();
  }

  commit(cx) {
    if (!this.message.trim() || !this.root || this.busy || this.loading || this.context?.key !== key()) return;
    const root = this.root, on = this.on, context = this.context, message = this.message.trim();
    this.busy = true; this.note = null;
    cx.spawn(async (cx) => {
      try {
        for (const args of [["add", "-A"], ["commit", "-m", message]]) {
          const r = await exec("git", args, { cwd: root, on });
          if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
        }
        if (this.current(context)) { this.message = ""; this.input.set_value(""); }
      } catch (e) { if (this.current(context)) this.note = `Commit failed: ${e}`; }
      finally { this.busy = false; this.refresh(cx, true); cx.notify(); }
    });
    cx.notify();
  }

  gutter(size) { return Math.ceil(this.gutterChars * charWidth(size)) + 2; }

  notes() {
    return this.root ? (shared(NOTES) ?? {})[this.root] ?? [] : [];
  }

  setNotes(list) {
    if (!this.root) return;
    setShared(NOTES, { ...(shared(NOTES) ?? {}), [this.root]: list });
  }

  // diff 줄을 누르면 그 줄에 다는 메모 입력 줄을 엽니다(diff 아래). 이미 메모가 있으면 그 글로 엽니다.
  startNote(row, cx) {
    if (!this.open || row.number === undefined || row.kind === "@") return;
    const old = this.notes().find(n => n.path === this.open && n.number === row.number && n.kind === row.kind);
    const state = InputState.new({ placeholder: "Note for this line", value: old?.note ?? "" });
    state.on("submit", (_e, cx) => this.saveNote(cx));
    this.noting = { path: this.open, number: row.number, kind: row.kind, text: row.text, state, id: old?.id ?? null };
    state.focus();
    cx.notify();
  }

  saveNote(cx) {
    const n = this.noting;
    if (!n) return;
    const note = n.state.value().trim();
    const rest = this.notes().filter(x => x.id !== n.id);
    // HERDR 한국어 판: 내용을 비워 지운 메모도 되돌릴 수 있게 둡니다.
    const old = this.notes().find(x => x.id === n.id);
    if (!note && old) this.undoNote = old;
    this.setNotes(note ? [...rest, { id: n.id ?? `${Date.now()}-${Math.random().toString(16).slice(2, 6)}`, path: n.path, number: n.number, kind: n.kind, text: n.text, note, sent: false }] : rest);
    this.noting = null;
    cx.notify();
  }

  // 받을 곳: 열린 대화 탭(중계 이름이 있는 것)과 새 Claude · Codex 대화입니다.
  targets() {
    const relays = shared("chat.relays") ?? {};
    const open = panes().filter(p => p.mod === "chat" && relays[p.pane]?.name)
      .map(p => ({ id: p.pane, label: p.title || p.name || relays[p.pane].name, relay: relays[p.pane].name }));
    return [...open, { id: "new-claude", label: "New Claude chat", agent: "claude" }, { id: "new-codex", label: "New Codex chat", agent: "codex" }];
  }

  sendNotes(target, cx) {
    const list = this.notes();
    if (!list.length) return;
    const prompt = reviewPrompt(list);
    this.sendPick = false;
    if (target.relay) {
      hc(["send", target.relay, prompt]).then(r => { if (r.code !== 0) this.note = `Send failed: ${(r.stderr || r.stdout).trim()}`; cx.notify(); }, e => { this.note = `Send failed: ${e}`; cx.notify(); });
      run("pane.focus", { pane: target.id });
    } else {
      run("tab.new", { mod: "chat", name: target.agent === "codex" ? "Codex" : "Claude", folder: this.root, group: true, props: { agent: target.agent, folder: this.root, task: prompt } });
    }
    this.setNotes(list.map(n => ({ ...n, sent: true })));
    cx.notify();
  }

  // 메모 입력 줄과 메모 목록 · 보내기입니다(커밋 칸 위).
  notesView(t) {
    const list = this.notes();
    const btn = (id, label, action, strong = false) => div().id(id).h(22).px(8).flex().flex_none().items_center().rounded(6).cursor_pointer().text_size(11.5)
      .border_1().border_color(strong ? t.accent : t.border).text_color(strong ? t.accent : t.foreground).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { cx.stop_propagation(); action(cx); }).child(label);
    const n = this.noting;
    return v_flex().flex_none().border_t(1).border_color(t.border)
      .when(Boolean(n), el => el.child(h_flex().p(8).gap(8).items_center()
        .child(div().flex_none().max_w(220).truncate().text_size(11.5).text_color(t.dim).child(`${n.path}:${n.number}`))
        .child(div().flex_1().min_w(0).h(28).px(8).flex().items_center().rounded(7).border_1().border_color(t.accent)
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(n.state).h_full().text_size(12)))
        .child(btn("note-save", "Save", cx => this.saveNote(cx), true))
        .child(btn("note-cancel", "Cancel", cx => { this.noting = null; cx.notify(); }))))
      .when(list.length > 0, el => el.child(v_flex().px(10).py(6).gap(4)
        .child(h_flex().gap(8).items_center().text_size(11.5).text_color(t.dim)
          .child(div().font_medium().child("Notes")).child(div().child(String(list.length))).child(div().flex_1())
          .child(btn("notes-send", "Send to agent", cx => { this.sendPick = !this.sendPick; cx.notify(); }, true)))
        .when(Boolean(this.sendPick), el => el.child(v_flex().p(4).rounded(7).border_1().border_color(t.border).bg(t.popover ?? t.background)
          .children(this.targets().map(tg => div().id(`send-${tg.id}`).h(26).px(8).flex().items_center().rounded(6).cursor_pointer().text_size(12)
            .hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.sendNotes(tg, cx)).child(tg.label)))))
        .child(v_flex().id("notes-list").max_h(160).overflow_y_scroll().gap(2).children(list.map(x => h_flex().id(`note-${x.id}`).gap(8).items_start().py(2)
          .child(div().flex_none().max_w(200).truncate().text_size(11).text_color(t.dim).cursor_pointer()
            .on_click((_e, cx) => { if (this.open !== x.path) this.pick(x.path, cx); }).child(`${x.path}:${x.number}`))
          .child(div().flex_1().min_w(0).text_size(12).child(x.note))
          .when(Boolean(x.sent), el => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child("Sent")))
          .child(btn(`note-done-${x.id}`, "Resolve", cx => { this.undoNote = x; this.setNotes(this.notes().filter(y => y.id !== x.id)); cx.notify(); })))))))
      // HERDR 한국어 판: 해결하거나 비워 지운 마지막 메모를 되돌립니다. 목록이 비어도 보이게 목록 묶음 밖에 둡니다.
      .when(Boolean(this.undoNote), el => el.child(h_flex().px(10).py(4).gap(8).items_center().text_size(11.5).text_color(t.dim)
        .child(div().flex_1().min_w(0).truncate().child(`${this.undoNote.path}:${this.undoNote.number} · ${this.undoNote.note}`))
        .child(btn("note-undo", "Undo", cx => {
          const back = this.undoNote;
          this.undoNote = null;
          if (back && !this.notes().some(y => y.id === back.id)) this.setNotes([...this.notes(), back]);
          cx.notify();
        }))));
  }

  diffRow(row, t, size, marked) {
    const { kind, number, text } = row;
    const height = rowHeight(size);
    if (kind === "@") return div().w_full().px(12).h(height).flex_none().truncate().bg(t.raised).text_color(t.dim).child(text);
    // HERDR 한국어 판: 줄을 누르면 그 줄에 메모를 답니다(가상 목록의 on_item_click 이 받음). 메모가 있는 줄은 번호 앞에 ● 를 둡니다.
    return h_flex().id(`row-${kind}${number}`).w_full().h(height).flex_none().gap(10).cursor_pointer().when(kind === "+", (e) => e.bg(t.ansi2 + "18")).when(kind === "-", (e) => e.bg(t.ansi1 + "18"))
      .hover((s) => s.bg(t.hover))
      .child(div().w(this.gutter(size) + 10).flex_none().text_right().text_color(marked ? t.accent : t.dim).child(number === undefined ? "" : `${marked ? "● " : ""}${number}`))
      .child(div().flex_1().min_w(0).truncate().child(text));
  }

  render(cx) {
    if (key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    const t = theme(), size = settings().font_size, add = this.files.reduce((n, f) => n + f.add, 0), del = this.files.reduce((n, f) => n + f.del, 0);
    const enabled = Boolean(this.message.trim() && this.root && !this.busy && !this.loading);
    const bare = props()?.bare === true;
    const marks = new Set(this.notes().filter(n => n.path === this.open).map(n => `${n.kind}${n.number}`));
    return v_flex().id("changes").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .when(!bare, el => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape" && this.typing) { this.typing = false; this.handle.focus(); cx.stop_propagation(); cx.notify(); }
      })
      .child(h_flex().h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
        .when(bare, el => el.text_size(12.5))
        .when(!bare, el => el.border_b(1).border_color(t.border))
        .child((bare ? div().font_medium() : div().font_semibold()).child("Changes"))
        .child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted).child(`${this.files.length} files`))
        .child(div().flex_1()).child(div().text_size(11).text_color(t.ansi2).child(`+${add}`)).child(div().text_size(11).text_color(t.ansi1).child(`−${del}`)))
      // HERDR 한국어 판: 지금 브랜치의 PR · MR 과 CI 상태 줄입니다(gh · glab 이 없으면 숨김).
      .when(Boolean(this.review), el => el.child(this.reviewBar(t)))
      // overflow_y_scrollbar() wraps the list, so its flex sizing never reached the panel's layout.
      .child(div().flex_1().min_h(44).max_h(this.files.length * 28 + 12).relative().border_b(1).border_color(t.border)
        .child(v_flex().id("changes-list").absolute().inset_0().overflow_y_scroll().p(6).children(this.files.map((f) => {
        const parts = f.path.split("/"), name = parts.pop();
        return h_flex().id(`change-${f.path}`).h(28).flex_none().px(8).gap(8).items_center().rounded(7).cursor_pointer().when(this.open === f.path, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.pick(f.path, cx))
          .child(div().w(14).text_size(11).text_color(f.status === "A" ? t.ansi2 : f.status === "D" ? t.ansi1 : f.status === "U" ? t.ansi1 : t.blocked).child(f.status))
          .child(h_flex().flex_1().min_w(0).child(div().text_color(t.dim).truncate().child(parts.length ? parts.join("/") + "/" : "")).child(div().max_w(260).min_w(0).truncate().child(name)))
          .when(f.add > 0, (e) => e.child(div().text_size(11).text_color(t.ansi2).child(`+${f.add}`))).when(f.del > 0, (e) => e.child(div().text_size(11).text_color(t.ansi1).child(`−${f.del}`)));
      })).when(!this.files.length, (e) => e.child(div().p(8).text_color(t.dim).child(this.error || (this.loading ? "Loading changes…" : this.root ? "No uncommitted changes" : "No folder")))))
        .child(Scrollbar.vertical("changes-list").absolute().inset_0()))
      .when(this.limited, el => el.child(div().px(12).py(4).text_size(11).text_color(t.dim).child("Showing the first 1,000 changed files")))
      .child(div().flex_1().min_h(0).relative().font_family(settings().font_family ?? "JetBrains Mono").text_size(size)
        .child(div().id("changes-diff-x").size_full().overflow_x_scrollbar()
          .child(div().w_full().min_w(Math.max(300, this.longest * charWidth(size) + this.gutter(size) + 20)).h_full().child(v_virtual_list("changes-diff", this.rows.length, rowHeight(size), (i) => String(i),
            (range) => this.rows.slice(range.start, range.end).map((row) => this.diffRow(row, t, size, marks.has(`${row.kind}${row.number}`))))
            // 가상 목록의 줄은 그리기마다 다시 만들어져 줄마다 on_click 을 달 수 없어, 목록이 누른 줄의 키(줄 번호)를 받습니다.
            .on_item_click((key, cx) => { const row = this.rows[Number(key)]; if (row && row.kind !== "@") this.startNote(row, cx); })
            .size_full())))
        .child(Scrollbar.vertical("changes-diff").viewport_from_layout().absolute().inset_0())
        .when(!this.open && this.files.length > 0, (e) => e.child(div().absolute().top(6).px(12).text_size(11).text_color(t.dim).child("Select a file to view its changes"))))
      .when(Boolean(this.note), (e) => e.child(div().px(10).pb(8).text_size(11).text_color(t.ansi1).child(this.note)))
      .child(this.notesView(t))
      .child(h_flex().flex_none().p(10).gap(8).border_t(1).border_color(t.border)
        .child(div().id("commit-message").flex_1().min_w(0).h(32).px(10).flex().items_center().rounded(8).border_1().border_color(this.typing ? t.accent : t.border).cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.input).h_full().text_size(12).text_color(t.foreground)))
        .child(div().id("commit").h(32).px(14).flex().items_center().rounded(8).bg(enabled ? t.solid : t.raised).text_color(enabled ? t.solid_foreground : t.dim).text_size(12).when(enabled, (e) => e.cursor_pointer()).on_click((_e, cx) => this.commit(cx)).child(this.busy ? "Committing…" : "Commit")));
  }
}
