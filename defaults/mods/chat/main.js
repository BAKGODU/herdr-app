// HERDR 한국어 판: Claude Code · Codex · Gemini CLI 를 터미널 화면 대신 VS Code 확장 같은 대화 화면으로 씁니다.
// 탭 하나가 대화 하나입니다. tab.new {mod: "chat", props: {agent: "claude" | "codex" | "gemini", folder}} 로 엽니다.
// 에이전트는 코어 터미널의 중계(relay.js)에서 돌고, 한 줄씩 JSON 을 주고받는 것은 claude.js · codex.js · gemini.js 가 맡습니다.
// 이 파일은 항목을 그립니다. 탭을 닫으면 중계를 끝내고, 앱을 끄면 중계를 두었다가 다시 켤 때 다시 붙습니다.
import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, TextareaState, Textarea, TextView, ScrollHandle, InputState, Input, NumberInput } from "gpui-base";
import { theme, props, panes, spaces, run, systemNotify, settings, checking, home, window, shared, setShared, paneId, quitting, clipboardImages, clipboardFiles, droppedFiles } from "herdr";
import { Claude } from "./claude.js";
import { Codex } from "./codex.js";
import { Gemini } from "./gemini.js";
import { fence, tail, raw, diffLines, tint } from "./common.js";
import { saved, remember, alive, moving, moved } from "./relay.js";
import { SessionPanel } from "./panel.js";
import { chatTargets, checkTargets, handOff, CONTINUE_IN } from "./sessions.js";
import { refreshRoster, coreReady } from "./roster.js";

// 화면에 그리는 마지막 항목 수입니다. 앞 항목은 숨긴 수만 알립니다.
const SHOWN = 300;
// props.task(첫 질문)를 보낸 탭들입니다. 다시 켤 때 레이아웃에서 되살아난 탭이 또 보내지 않게 합니다.
const SENT = "chat.sent-tasks";
// 한 도구 카드에 그리는 diff 줄 수입니다.
const DIFF_LINES = 400;

const MARK = { running: "…", done: "✓", error: "✗", denied: "⊘", stopped: "■" };
const CHOICE = { allow: "Allow", deny: "Deny" };
const PICKED = { allow: "Allowed", session: "Allowed", deny: "Denied", expired: "Not answered" };
// 대화마다 돌고 있는 하위 에이전트입니다(publishSubagents). 왼쪽 에이전트 목록이 읽습니다.
const SUBAGENTS = "chat.subagents";

export default class Chat extends View {
  init(_props, cx) {
    const p = props() ?? {};
    // HERDR 한국어 판: 에이전트에게 붙일 '다른 모델에 맡기기' 안내의 재료(설치 · 로그인 · 모델 · 사용량)를 10분에 한 번 모읍니다(roster.js).
    cx.spawn(async cx => {
      while (!coreReady()) await cx.sleep(1000);
      await refreshRoster().catch(() => {});
    });
    // 대화 목록(props {panel: "sessions"})과 사용량 칸(props {panel: "usage"})은 panel.js 가 그립니다.
    if (p.panel === "sessions" || p.panel === "usage") {
      this.panel = new SessionPanel(this, cx, p);
      return;
    }
    // 작업 목록이 펼쳐져 있는 동안 1초마다 다시 그려 걸린 시간을 늘립니다.
    cx.spawn(async cx => {
      for (;;) {
        await cx.sleep(1000);
        if (!this.tasksFolded && this.tasks.length) cx.notify();
      }
    });
    // 이 창의 id 입니다. 앱을 다시 켜도 같아서, 이것으로 돌고 있던 중계를 찾습니다.
    this.pane = paneId();
    this.tab = panes().find(x => x.pane === this.pane)?.tab ?? mine()?.tab ?? null;
    // 폴더를 안 받았으면(팔레트) 이 탭이 든 스페이스의 폴더를 씁니다.
    const space = spaces().find(s => s.tabs?.some(tb => tb.id === this.tab)) ?? spaces().find(s => s.active);
    this.folder = p.folder || space?.folder || home();
    const Agent = { codex: Codex, gemini: Gemini }[p.agent] ?? Claude;
    this.chat = new Agent(this.folder, this);
    this.entries = [];
    this.keys = 0;
    this.busy = false;
    this.started = false;
    this.menu = null;
    this.follow = true;
    this.stick = true;
    this.lastY = 0;
    this.input = TextareaState.new({ placeholder: `Ask ${this.chat.name}`, submit_on_enter: true });
    this.input.set_auto_grow(1, 12);
    this.input.on("submit", (e, cx) => { if (!e.shift) this.submit(cx); });
    // 글이 아닌 붙여 넣기는 첨부로 붙입니다. 스크린샷 · 그림 파일은 그림으로, 그 밖의 복사한 파일 · 폴더는 경로로 보냅니다.
    this.images = [];
    this.files = [];
    // 입력 칸 아래 상태 줄의 값입니다. 생각 수준 이름, 문맥 사용량 {percent, used, max}, 돌고 있는 작업 목록입니다.
    this.effortLabel = null;
    this.ctx = null;
    this.tasks = [];
    // HERDR 한국어 판: 작업 목록은 작업이 있으면 펼쳐 보이고, 입력 아래 칩으로 접습니다. 작업이 모두 끝나면 다시 펼침으로 돌아갑니다.
    this.tasksFolded = false;
    this.input.on("paste_other", (_e, cx) => this.paste(cx));
    this.inputFocused = true;
    this.input.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });
    this.input.focus();
    cx.timer.after(400, () => this.input.focus());
    this.scroll = ScrollHandle.new();
    this.handle = cx.focus_handle();
    this.title = this.chat.name;
    this.shownTitle = null;
    if (checking()) return;
    // 프로세스는 이 컴퓨터에서만 띄웁니다. 원격 머신의 스페이스에서는 시작하지 않습니다.
    if (space?.machine) {
      this.notice("Chat tabs run on this computer only. Open one in a local space.", "error");
      this.started = true;
      this.remote = true;
      return;
    }
    this.launch(cx, cx => this.begin(cx));
    // 새 탭의 창 정보는 init 다음에 들어올 수 있어, 자기 탭을 잠시 더 찾은 뒤 이름을 달고 첫 질문을 보냅니다.
    cx.spawn(async cx => {
      const listed = () => panes().find(x => x.pane === this.pane);
      for (let i = 0; i < 20 && !(this.tab && (!this.pane || listed())); i++) {
        await cx.sleep(100);
        this.tab = listed()?.tab ?? this.tab ?? mine()?.tab ?? null;
      }
      this.retitle();
      if (p.task) this.firstTask(String(p.task), cx);
    });
  }

  // 이 창이 쓰던 중계가 돌고 있으면 다시 붙고, 아니면 새로 띄웁니다.
  // 대화 목록에서 연 탭(props.resume)은 그 세션을 이어서 띄웁니다.
  // 대화 목록에서 옆으로 옮긴 창(props.attach)은 옛 창이 쓰던 중계를 넘겨받습니다.
  async begin(cx) {
    const p = props() ?? {};
    const handed = saved(this.pane) ? null : p.attach ?? null;
    const info = saved(this.pane) ?? handed;
    // 고른 모델 · 권한 모드 · 추론 수준과 제목은 중계가 살아 있든 없든 되살립니다(재부팅하면 중계가 사라집니다).
    const mine = info?.kind === this.chat.kind ? info : null;
    if (mine) {
      if (mine.model !== undefined) this.chat.model = mine.model;
      if (mine.mode !== undefined) this.chat.mode = mine.mode;
      if (mine.effort) this.chat.effortLevel = mine.effort;
      if (mine.title) this.title = mine.title;
    }
    if (mine && await alive(mine.name)) {
      // 금액 누계는 같은 프로세스일 때만 이어 셉니다.
      if (typeof mine.costTotal === "number") this.chat.costTotal = mine.costTotal;
      try {
        await this.chat.attach(cx, info, true);
        if (handed) this.save();
        this.retitle();
        await this.pin(cx);
        return;
      } catch (e) {
        this.notice(`Could not reattach to ${info.name}: ${e?.message ?? e}`, "dim");
      }
    }
    if (info) remember(this.pane, null);
    // 중계가 사라졌으면 저장해 둔 세션을 이어서 띄웁니다. 대화 목록에서 연 탭(props.resume)보다 저장값이 최근입니다.
    const resume = mine?.session ?? p.resume ?? null;
    // HERDR 한국어 판: 대화 목록의 복제(props.fork)는 처음 열 때만 새 대화로 갈라 냅니다. 그 뒤에는 저장된 새 세션을 잇습니다.
    const fork = !mine?.session && Boolean(p.fork);
    if (resume) {
      const copy = fork ? (settings().language === "ko" ? " (복제)" : " (copy)") : "";
      if (!mine?.title) this.title = `${this.chat.name}: ${short(p.title || resume)}${copy}`;
      this.retitle();
      await this.chat.resume(String(resume), cx, fork);
      this.save();
      await this.pin(cx);
      return;
    }
    await this.chat.start(cx);
  }

  // 불러온 글(마크다운)은 그린 뒤에 해석되어 몇 화면에 걸쳐 높이가 늘어납니다. 그동안 다시 그려 맨 아래에 맞춥니다.
  async pin(cx, ms = 1500) {
    this.follow = true;
    for (const until = Date.now() + ms; Date.now() < until && this.stick;) {
      cx.notify();
      await cx.sleep(100);
    }
    cx.notify();
  }

  // tab.new {mod: "chat", props: {agent, task}} 로 열면 준비되는 대로 첫 질문을 보냅니다.
  firstTask(task, cx) {
    const key = `${this.tab}:${task}`;
    const sent = shared(SENT) ?? [];
    if (!this.tab || sent.includes(key)) return;
    setShared(SENT, [...sent, key].slice(-20));
    cx.spawn(async cx => {
      while (!this.started) await cx.sleep(200);
      this.input.set_value(task);
      this.submit(cx);
    });
  }

  // 앱을 끄는 중이면 소켓만 닫고(다시 켤 때 다시 붙습니다), 탭 · 창을 닫았으면 중계를 끝냅니다.
  // 대화 목록에서 다른 창 옆으로 옮기는 창이면 소켓만 닫습니다(새 창이 중계를 넘겨받습니다).
  async close() {
    if (this.panel) return;
    // 닫히는 대화의 하위 에이전트는 에이전트 목록에서 뺍니다.
    const subs = { ...(shared(SUBAGENTS) ?? {}) };
    if (this.subagentsAt && subs[this.subagentsAt]) {
      delete subs[this.subagentsAt];
      setShared(SUBAGENTS, subs);
    }
    if (this.pane && quitting()) {
      this.chat.detach();
      return;
    }
    if (moving(this.pane)) {
      this.chat.detach();
      moved(this.pane);
    } else {
      this.chat.end();
    }
    remember(this.pane, null);
    this.retitleRest();
  }

  // 창이 닫히면 같은 탭에 남은 대화 창 이름을 이어 탭 이름으로 씁니다.
  retitleRest() {
    if (!this.tab) return;
    const rest = panes().filter(x => x.tab === this.tab && x.mod === "chat" && x.pane !== this.pane && x.name);
    if (rest.length) run("tab.rename", { id: this.tab, name: rest.map(x => x.name).join(" | ") });
  }

  // 어댑터 일을 비동기 문맥(cx.sleep 이 있는 cx)에서 돌리고, 실패는 대화에 적습니다.
  launch(cx, work) {
    cx.spawn(async cx => {
      try {
        await work(cx);
      } catch (e) {
        this.notice(String(e?.message ?? e), "error");
        this.started = true;
        this.busy = false;
      }
      cx.notify();
    });
  }

  // 다시 켤 때 다시 붙을 수 있게 중계 · 모델 · 모드 · 제목을 창 id 와 함께 둡니다.
  save() {
    const info = this.chat.saved();
    remember(this.pane, info ? { ...info, title: this.title } : null);
  }

  // ---- 어댑터가 부르는 것 ----

  add(entry) {
    entry.key = ++this.keys;
    this.entries.push(entry);
    return entry;
  }

  notice(text, tone = "dim") {
    return this.add({ kind: "notice", text, tone });
  }

  ready() {
    this.started = true;
  }

  // 중계가 바뀌었습니다(새로 띄움 · 모델 · 모드 · 끝남).
  relayed() {
    this.save();
  }

  // 중계에 붙었습니다. 일하는 중이면 끝날 때까지 작업 중으로 둡니다.
  attached(working) {
    if (working) this.busy = true;
  }

  // 다른 에이전트가 hc send 로 이 대화에 넣은 글입니다.
  received(text) {
    this.add({ kind: "user", text });
    this.busy = true;
    this.follow = true;
    if (this.title === this.chat.name) {
      this.title = `${this.chat.name}: ${short(envelope(text)?.text ?? text)}`;
      this.save();
    }
  }

  // 답이 안 온 승인 요청 · 질문은 턴이 끝나면 닫습니다.
  settle() {
    for (const e of this.entries) {
      if (e.ask && !e.ask.picked) e.ask.picked = "expired";
      if (e.form && !e.form.done) e.form.done = "expired";
    }
  }

  // 일하는 중에 보낸 글이 다음 턴으로 넘어가 새 턴이 시작됐습니다.
  working() {
    this.busy = true;
    this.follow = true;
  }

  // 질문 도구(AskUserQuestion)의 질문을 양식으로 받습니다. answer 에 {질문 글: 답} 또는 null(건너뜀)을 넘깁니다.
  question(tool, questions, answer) {
    tool.form = {
      answer,
      done: null,
      questions: questions.map(q => {
        const kind = q.kind ?? "choice";
        const value = kind === "number" ? String(q.defaultValue ?? q.min ?? 0) : "";
        const placeholder = kind === "choice" ? "Type your own answer" : q.placeholder ?? "";
        return { ...q, kind, picked: [], other: false, state: InputState.new({ placeholder, value }) };
      }),
    };
    tool.open = true;
    this.follow = true;
    this.attention("ask");
  }

  ask(tool, choices, reason, label, answer) {
    tool.ask = { choices, reason, label, answer, picked: null };
    tool.open = true;
    this.follow = true;
    this.attention("ask");
  }

  effort(label) {
    this.effortLabel = label;
  }

  context(usage) {
    this.ctx = usage;
  }

  // 작업(백그라운드 명령 · 하위 에이전트)이 시작 · 끝났습니다. 같은 작업이 두 번 와도 하나로 둡니다.
  taskStarted(task) {
    if (!this.tasks.some(x => x.id === task.id)) this.tasks.push({ ...task, started: Date.now() });
  }

  taskEnded(id) {
    this.tasks = this.tasks.filter(x => x.id !== id);
    if (!this.tasks.length) this.tasksFolded = false;
  }

  // 돌고 있는 백그라운드 작업의 전체 목록입니다. 목록에 없는 백그라운드 작업은 끝난 것으로 봅니다.
  backgroundTasks(list) {
    const ids = new Set(list.map(x => x.id));
    this.tasks = this.tasks.filter(x => !x.background || ids.has(x.id));
    for (const x of list) this.taskStarted({ ...x, background: true });
    if (!this.tasks.length) this.tasksFolded = false;
  }

  // 턴이 끝났습니다. stats 는 그 턴만의 { ms(걸린 시간), input · output(토큰), cost(달러) } 이고, 없는 값은 빠집니다.
  done(stats) {
    this.busy = false;
    // 턴 안에서 돈 작업(하위 에이전트 등)은 턴과 함께 끝납니다. 백그라운드 작업만 남깁니다.
    this.tasks = this.tasks.filter(x => x.background);
    const parts = typeof stats === "string" ? [stats].filter(Boolean) : turnParts(stats);
    if (parts.length) this.add({ kind: "notice", tone: "meta", parts });
    this.attention("done");
  }

  exited(errors, cx) {
    this.busy = false;
    this.started = true;
    this.tasks = [];
    this.settle();
    const last = errors.split("\n").slice(-12).join("\n").trim();
    if (last) this.add({ kind: "notice", text: last, tone: "error", raw: true });
    else this.notice(`${this.chat.name} stopped`, "dim");
    this.changed(cx);
  }

  // 스트리밍 줄마다 그리지 않고 40ms 에 한 번 그립니다.
  changed(cx) {
    this.retitle();
    if (this.queued) return;
    this.queued = true;
    cx.timer.after(40, cx => {
      this.queued = false;
      cx.notify();
    });
  }

  // ---- 사람이 하는 것 ----

  // 일하는 중에도 보냅니다. Claude 는 그 턴에 넣거나 끝난 뒤 새 턴으로, Codex 는 turn/steer 로 그 턴에 넣습니다.
  submit(cx) {
    const text = this.input.value().trim();
    const images = this.images;
    const files = this.files;
    if ((!text && !images.length && !files.length) || !this.started || this.remote) return;
    this.input.set_value("");
    this.images = [];
    this.files = [];
    this.add({ kind: "user", text, images: images.map(i => i.path), files });
    this.busy = true;
    this.follow = true;
    this.menu = null;
    this.tab = panes().find(x => x.pane === this.pane)?.tab ?? mine()?.tab ?? this.tab;
    if (this.title === this.chat.name && text) {
      this.title = `${this.chat.name}: ${short(text)}`;
      this.save();
    }
    this.launch(cx, cx => this.chat.send(text, cx, images, files));
    this.retitle();
    cx.notify();
  }

  paste(cx) {
    let got = [], files = [];
    try {
      got = clipboardImages();
      files = clipboardFiles();
    } catch (e) {
      this.notice(`paste: ${e?.message ?? e}`, "error");
    }
    this.attach(got, files, cx);
  }

  // 끌어다 놓은 파일입니다. 그림은 그림으로, 그 밖의 파일 · 폴더는 첨부로 받습니다.
  drop(paths, cx) {
    let got = { images: [], files: [] };
    try {
      got = droppedFiles(paths ?? []);
    } catch (e) {
      this.notice(`drop: ${e?.message ?? e}`, "error");
    }
    this.attach(got.images, got.files, cx);
  }

  attach(images, files, cx) {
    if (!images.length && !files.length) return;
    for (const i of images) if (!this.images.some(x => x.path === i.path)) this.images.push(i);
    for (const f of files) if (!this.files.some(x => x.path === f.path)) this.files.push(f);
    this.input.focus();
    cx.notify();
  }

  // 질문의 선택지를 고릅니다. 여럿 고르기면 켜고 끄고, 하나 고르기면 바꿉니다.
  pickOption(q, label, cx) {
    if (q.multiSelect) q.picked = q.picked.includes(label) ? q.picked.filter(x => x !== label) : [...q.picked, label];
    else {
      q.picked = [label];
      q.other = false;
    }
    cx.notify();
  }

  pickOther(q, cx) {
    q.other = q.multiSelect ? !q.other : true;
    if (!q.multiSelect) q.picked = [];
    if (q.other) q.state.focus();
    cx.notify();
  }

  // 고른 답을 보냅니다. 답하지 않은 질문은 빼고, 여럿 고른 답은 쉼표로 잇습니다.
  answerForm(e, skip, cx) {
    const f = e.form;
    if (!f || f.done) return;
    if (skip) {
      f.done = "skipped";
      f.answer(null);
    } else {
      const answers = {};
      for (const q of f.questions) {
        const own = q.state.value().trim();
        const a = q.kind === "choice" ? [...q.picked, ...(q.other && own ? [own] : [])].join(", ") : own;
        if (a) answers[q.question] = a;
      }
      f.done = answers;
      f.answer(answers);
    }
    this.retitle();
    this.input.focus();
    cx.notify();
  }

  stop(cx) {
    if (!this.busy) return;
    this.chat.interrupt();
    cx.notify();
  }

  answer(tool, choice, cx) {
    if (!tool.ask || tool.ask.picked) return;
    tool.ask.picked = choice;
    tool.ask.answer(choice);
    if (choice === "deny") tool.status = "denied";
    this.retitle();
    this.input.focus();
    cx.notify();
  }

  openMenu(name, cx) {
    this.menu = this.menu === name ? null : name;
    if (this.menu === "handoff") cx.spawn(async cx => { await checkTargets(); cx.notify(); });
    cx.notify();
  }

  toggleTasks(cx) {
    this.tasksFolded = !this.tasksFolded;
    cx.notify();
  }


  stopTask(task, cx) {
    this.chat.stopTask?.(task.id);
    task.stopping = true;
    cx.notify();
  }

  // 대화 줄의 높이가 바뀌었습니다(새 글, 마크다운 · 표를 다 잼, 숨었다 다시 보임). 따라가는 중이면 맨 아래에 다시 맞춥니다.
  grew(cx) {
    if (!this.stick || !this.wasVisible) return;
    this.scroll.scroll_to_item(1);
    cx.notify();
  }

  // 사람이 대화를 굴리거나 끌었습니다. 바로 다시 그려 위로 올렸는지 봅니다.
  touch(cx) {
    this.touchedAt = Date.now();
    cx.notify();
  }

  // 모델 메뉴에서 고르면 메뉴를 열어 두어 모델을 이어서 고를 수 있게 하고, 입력 칸 위 줄에서 고르면 닫습니다.
  pickEffort(value, cx) {
    this.chat.setEffort?.(value);
    if (this.menu === "effort") this.menu = null;
    cx.notify();
  }

  pick(kind, item, cx) {
    this.menu = null;
    if (kind === "model") this.chat.setModel(item.value);
    else if (kind === "mode") this.chat.setMode(item.value);
    this.input.focus();
    cx.notify();
  }

  key(e, cx) {
    if (e.key !== "escape") return;
    if (this.menu) this.menu = null;
    else if (this.busy) this.chat.interrupt();
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  // ---- 상태 ----

  waiting() {
    return this.entries.some(e => (e.ask && !e.ask.picked) || (e.form && !e.form.done));
  }

  // 창 머리에 상태(승인 대기 ●, 작업 중 ⋯)와 대화 제목을 답니다.
  // 탭 이름은 그 탭의 대화 창 이름을 이은 것입니다(Claude · Codex 를 나란히 열면 둘 다 보입니다).
  retitle() {
    if (!this.tab) return;
    const mark = this.waiting() ? "● " : this.busy ? "⋯ " : "";
    const name = `${mark}${this.title}`;
    // 자기 창 id(paneId)를 알면 그 창만 고칩니다. 막 나눈 창은 목록에 늦게 들어와, 같은 탭의 다른 대화 창으로 대신하면 그 이름을 덮습니다.
    const all = panes();
    const mine = this.pane ? all.find(x => x.pane === this.pane) : all.find(x => x.tab === this.tab && x.mod === "chat");
    if (name === this.shownTitle && mine?.name === name) return;
    this.shownTitle = name;
    if (mine && mine.name !== name) run("pane.rename", { pane: mine.pane, name });
    // 탭의 대화 창 이름을 창 순서대로 잇습니다(자기 창이 아직 목록에 없으면 끝에 둡니다).
    const names = all.filter(x => x.tab === this.tab && x.mod === "chat").map(x => (x.pane === mine?.pane ? name : x.name || ""));
    if (!mine) names.push(name);
    run("tab.rename", { id: this.tab, name: names.length > 1 ? names.filter(Boolean).join(" | ") : name });
  }

  // 다른 앱을 보고 있을 때만 시스템 알림을 띄웁니다. 앱 안에서는 앱이 중계 상태로 토스트 · 소리를 냅니다(src/window.rs 의 alert).
  // 중계 없이 띄운 대화(윈도우)는 앱이 상태를 모르므로, 이 탭을 보고 있지 않으면 띄웁니다.
  attention(kind) {
    const mine = this.pane ? panes().find(x => x.pane === this.pane) : panes().find(x => x.tab === this.tab && x.mod === "chat");
    if (window()?.active && (mine?.focused || this.chat.relay)) return;
    systemNotify({ tag: `chat-${this.tab ?? this.keys}`, title: this.title, body: kind === "ask" ? "Needs your approval" : "Finished" });
  }

  // ---- 그리기 ----

  // HERDR 한국어 판: 지금 돌고 있는 하위 에이전트(Claude 의 Agent 도구 · Codex 의 spawn_agent)를 공유 값 chat.subagents 에
  // 이 대화의 터미널 주소별로 둡니다: { t7: [{ key, name, model }] }. 왼쪽 에이전트 목록(sheet-side)이 이 대화 줄 아래에 그립니다.
  publishSubagents() {
    const address = this.chat?.terminal ?? null;
    // 도구 항목은 앞에서 도는 하위 에이전트이고, 백그라운드로 띄운 Claude 하위 에이전트는 작업 목록(local_agent)에만 남습니다.
    // 같은 설명이면 하나로 두고, 모델은 같은 설명의 Agent 항목(고른 모델 또는 실제 모델)에서 가져옵니다.
    const agentsRun = this.entries.filter(e => e.kind === "tool" && e.verb === "Agent");
    const running = agentsRun.filter(e => e.status === "running");
    const modelOf = name => agentsRun.findLast?.(e => e.target === name)?.model ?? agentsRun.filter(e => e.target === name).at(-1)?.model ?? null;
    const list = address ? [
      ...running.map(e => ({ key: `e${e.key}`, name: e.target || "Agent", model: e.model ?? null })),
      ...this.tasks.filter(x => x.kind === "local_agent" && !running.some(e => e.target === x.description))
        .map(x => ({ key: `k${x.id}`, name: x.description || x.agent || "Agent", model: modelOf(x.description) })),
    ] : [];
    const sig = JSON.stringify([address, list]);
    if (sig === this.subagentsSig) return;
    const all = { ...(shared(SUBAGENTS) ?? {}) };
    if (this.subagentsAt && this.subagentsAt !== address) delete all[this.subagentsAt];
    if (address && list.length) all[address] = list;
    else if (address) delete all[address];
    this.subagentsSig = sig;
    this.subagentsAt = address;
    setShared(SUBAGENTS, all);
  }

  render(cx) {
    if (this.panel) return this.panel.render(theme());
    this.publishSubagents();
    // 대화 목록에서 이 대화의 이름을 바꾸면(panel.js 의 chat.renamed) 탭 · 창 이름도 따라 바꿉니다.
    const renamed = shared("chat.renamed");
    if (renamed && renamed.at !== this.renamedAt && renamed.key === `${this.chat.kind}:${this.chat.session ?? this.chat.thread}`) {
      this.renamedAt = renamed.at;
      this.title = `${this.chat.name}: ${short(renamed.title)}`;
      this.save();
      cx?.timer.after(0, () => this.retitle());
    }
    // 탭을 끌어 다른 탭에 붙이면 이 창의 탭이 바뀝니다. 자기 탭을 다시 잡고 그 탭 이름을 고칩니다.
    const tab = this.pane ? panes().find(x => x.pane === this.pane)?.tab : null;
    if (tab && tab !== this.tab) {
      this.tab = tab;
      this.shownTitle = null;
      cx?.timer.after(0, () => this.retitle());
    }
    const t = theme();
    const mono = settings().font_family ?? "JetBrains Mono";
    const shown = this.entries.slice(-SHOWN);
    const rows = [];
    if (this.entries.length > shown.length) rows.push(div().text_size(11.5).text_color(t.dim).child(`${this.entries.length - shown.length} earlier items hidden`));
    if (!this.entries.length) rows.push(this.empty(t));
    for (const e of shown) {
      const row = this.entry(e, t, mono);
      if (row) rows.push(row);
    }
    // 일하는 동안 턴을 시작한 뒤 지난 시간(분:초)을 붙입니다. 긴 생각 · 오래 도는 도구에도 멈춘 것이 아님을 보이려는 것입니다.
    if (!this.busy) this.busySince = null;
    else this.busySince ??= Date.now();
    if (this.busy && !this.waiting()) {
      rows.push(h_flex().gap(6).text_size(12).text_color(t.dim).child("Working…").child(raw(clock(Date.now() - this.busySince))));
    }
    // 맨 아래를 따라가는 중이면 새 줄 · 늘어난 글을 따라 내려갑니다. 사용자가 위로 굴리면 멈추고, 다시 맨 아래로 오면 이어 갑니다.
    // 다른 탭을 보는 동안에도 새 글마다 그려지는데, 그때 읽는 위치 · 크기는 화면에 없는 값이라 따라가기를 바꾸지 않습니다.
    // 다시 보이면 글 높이를 새로 재는 동안(1.5초) 맨 아래에 다시 맞춥니다.
    const shownTab = spaces().find(s => s.active)?.tabs?.find(x => x.active)?.id ?? null;
    // 그룹 안에 가려진 대화 창은 탭이 보여도 보이지 않는 창입니다(panes() 의 shown).
    const visible = (!this.tab || this.tab === shownTab) && panes().find(x => x.pane === this.pane)?.shown !== false;
    if (visible && !this.wasVisible) this.pinUntil = Date.now() + 1500;
    this.wasVisible = visible;
    if (visible) {
      const off = this.scroll.offset(), view = this.scroll.viewport_size(), all = this.scroll.content_size();
      const bottom = off.y + view.height >= all.height - 24;
      // 위로 올라간 것은 사람이 굴리거나 끈 직후(touched)에만 따라가기를 끕니다. 글 높이를 새로 재거나 탭이 다시 보일 때 바뀌는 위치로는 끄지 않습니다.
      const touched = Date.now() - (this.touchedAt ?? 0) < 1000;
      if (this.follow || bottom) this.stick = true;
      else if (touched && off.y < this.lastY - 1) this.stick = false;
      if (this.stick) this.scroll.scroll_to_item(1);
      this.lastY = off.y;
      this.follow = this.stick && Date.now() < this.pinUntil;
      if (this.follow) cx?.timer.after(100, cx => cx.notify());
      // 지난 시간을 늘리려고 1초 뒤에 다시 그립니다. 한 번에 하나만 걸어 둡니다.
      if (this.busy && !this.ticking) {
        this.ticking = true;
        cx?.timer.after(1000, cx => { this.ticking = false; if (this.busy) cx.notify(); });
      }
    }
    return v_flex().id("chat").track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .on_drop((e, cx) => this.drop(e.paths, cx))
      .size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(13)
      // 창 제목(위 탭 이름 줄)과 대화를 선으로 나눕니다.
      .border_t_1().border_color(t.border)
      .child(v_flex().id("chat-log").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).px(16).py(12)
        .on_scroll_wheel((_e, cx) => this.touch(cx))
        .on_mouse_move((e, cx) => { if (e.pressed_button === "left") this.touch(cx); })
        // 글 높이는 그린 뒤에도 마크다운 · 표를 재며 늘어납니다. 줄 전체를 한 상자에 담아 높이가 바뀔 때마다 맨 아래에 다시 맞춥니다.
        .child(v_flex().id("chat-rows").w_full().gap(10).on_size_change((_size, cx) => this.grew(cx)).children(rows))
        // 맨 아래 표시입니다. scroll_to_item(1) 이 이 줄을 화면에 넣어 맨 아래로 갑니다.
        .child(div().h(1).flex_none()))
      .child(this.composer(t));
  }

  menuView(t) {
    const kind = this.menu;
    const items = kind === "model" ? this.chat.models : this.chat.modes;
    const current = kind === "model" ? this.chat.model : this.chat.mode;
    // 스크롤 막대 감싸개(overflow_y_scrollbar)는 최대 높이까지 채워 빈 공간이 생겨, 높이가 항목에 맞는 overflow_y_scroll 을 씁니다.
    const list = v_flex().id("chat-menu").w_full().flex_none().max_h(360).overflow_y_scroll().px(6).py(5)
      .rounded(8).border_1().border_color(t.border).bg(t.background).text_size(12.5);
    const check = item => div().w(12).flex_none().text_color(t.accent).child(item.value !== undefined && item.value === current ? "✓" : "");
    const row = (item, i) => h_flex().id(`menu-${i}`).px(8).gap(8).rounded(6).flex_none().cursor_pointer()
      .hover(s => s.bg(t.selected)).on_click((_e, cx) => this.pick(kind, item, cx));
    // 모델 메뉴 맨 위에는 VS Code 처럼 지금 모델이 고를 수 있는 추론 수준을 둡니다.
    const efforts = kind === "model" ? this.chat.efforts ?? [] : [];
    // 모드 · 모델은 VS Code 메뉴처럼 이름 아래에 설명을 둡니다.
    return list.when(efforts.length > 0, el => el.child(this.effortRow(t, "menu-effort").pt(3).pb(7).mb(3).border_b_1().border_color(t.border))).children(items.map((item, i) => row(item, i).py(4).items_start()
      .child(check(item))
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().child(item.label))
        .when(Boolean(item.description), el => el.child(div().truncate().text_size(11).text_color(t.dim).child(item.description))))));
  }

  // 다른 에이전트로 이어 하기 메뉴입니다. 이 대화의 기록 파일 경로를 첫 질문에 넣은 다른 에이전트의 대화 탭을 이 창의 묶음에 엽니다(sessions.js).
  handoffView(t) {
    return v_flex().id("chat-handoff").w_full().flex_none().px(6).py(5).rounded(8).border_1().border_color(t.border).bg(t.background).text_size(12.5)
      .children(chatTargets(this.chat.kind).map(k => h_flex().id(`handoff-${k}`).h(28).px(8).items_center().rounded(6).flex_none().cursor_pointer()
        .hover(s => s.bg(t.selected)).on_click((_e, cx) => this.handOff(k, cx)).child(CONTINUE_IN[k])));
  }

  handOff(target, cx) {
    this.menu = null;
    cx.notify();
    cx.spawn(async cx => {
      try {
        await handOff(this.chat.kind, this.folder, this.chat.session ?? this.chat.thread, target, this.pane);
      } catch (e) {
        this.notice(String(e?.message ?? e), "error");
        cx.notify();
      }
    });
  }

  // 추론 수준 단추 줄입니다. 모델 메뉴 맨 위와, 입력 아래 추론 수준을 눌렀을 때 입력 칸 위에 씁니다.
  effortRow(t, id) {
    return h_flex().id(id).px(8).gap(6).items_center().flex_wrap()
      .child(div().flex_none().mr(4).text_size(11.5).text_color(t.dim).child("Effort"))
      .children((this.chat.efforts ?? []).map((e, i) => {
        const on = e.value === this.chat.shownEffort;
        return h_flex().id(`${id}-${i}`).h(22).px(8).flex_none().items_center().rounded(5).cursor_pointer().text_size(11.5)
          .border_1().border_color(on ? t.accent : t.border).text_color(on ? t.foreground : t.dim).when(on, el => el.bg(t.selected))
          .hover(s => s.bg(t.hover)).on_click((_e, cx) => this.pickEffort(e.value, cx)).child(e.label);
      }));
  }

  empty(t) {
    const text = this.started ? `Ask ${this.chat.name} about this folder` : `Starting ${this.chat.name}…`;
    return v_flex().pt(40).items_center().gap(6).text_color(t.dim)
      // Gemini 아이콘은 한 색 svg 라 그 색으로 칠합니다.
      .child(this.chat.tint ? svg(this.chat.icon).size(28).text_color(this.chat.tint) : image(this.chat.icon).size(28))
      .child(div().text_size(13).child(text))
      .child(div().text_size(11.5).child(raw(this.folder.replace(home(), "~"))));
  }

  // diff 를 줄마다 색 바탕으로 그립니다(더한 줄 초록, 지운 줄 빨강, 덩어리 머리는 흐리게).
  diff(e, t, mono) {
    const rows = [];
    let left = DIFF_LINES;
    for (const d of e.diffs) {
      if (e.diffs.length > 1) rows.push(div().px(8).py(3).bg(t.raised).text_color(t.dim).child(raw(d.path)));
      const lines = diffLines(d.text);
      for (const l of lines.slice(0, Math.max(0, left))) {
        const bg = l.sign === "+" ? tint(t.ansi2, 0.14) : l.sign === "-" ? tint(t.ansi1, 0.14) : null;
        const color = l.sign === "+" ? t.ansi2 : l.sign === "-" ? t.ansi1 : t.dim;
        rows.push(h_flex().px(8).items_start().when(Boolean(bg), el => el.bg(bg)).when(l.sign === "@", el => el.text_color(t.dim))
          .child(div().w(14).flex_none().text_color(color).child(l.sign === "@" || l.sign === " " ? "" : l.sign))
          .child(div().flex_1().min_w(0).child(raw(l.text))));
      }
      left -= lines.length;
    }
    if (left < 0) rows.push(div().px(8).py(3).text_color(t.dim).child(`${-left} more lines`));
    return v_flex().w_full().py(4).rounded(6).border_1().border_color(t.border).bg(t.background)
      .font_family(mono).text_size(12).children(rows);
  }

  entry(e, t, mono) {
    const md = (id, text) => TextView.markdown(`${id}-${e.key}`, text).selectable().raw_html(false);
    switch (e.kind) {
      case "user": {
        // 다른 에이전트가 보낸 글(<hc from="t3 lead">…</hc>)은 보낸 쪽을 위에 적습니다.
        const env = envelope(e.text);
        const pics = e.images ?? [];
        const files = e.files ?? [];
        return v_flex().w_full().px(11).py(8).gap(6).rounded(8).bg(t.raised).border_1().border_color(env ? t.accent : t.border)
          .when(Boolean(env), el => el.child(div().text_size(11).text_color(t.dim).child(`From ${env.from}`)))
          .when(pics.length > 0, el => el.child(h_flex().gap(6).flex_wrap().children(pics.map((path, i) => div().id(`pic-${e.key}-${i}`)
            .size(96).rounded(6).overflow_hidden().border_1().border_color(t.border).bg(t.background).child(image(path).size_full())))))
          .when(!pics.length && e.pictures > 0, el => el.child(div().text_size(11).text_color(t.dim).child(`${e.pictures} images attached`)))
          .when(files.length > 0, el => el.child(h_flex().gap(6).flex_wrap().children(files.map((f, i) => fileChip(t, `ufile-${e.key}-${i}`, f)))))
          .when(Boolean(e.text), el => el.child(md("u", (env?.text ?? e.text).replace(/\n/g, "  \n"))));
      }
      case "assistant":
        return e.text ? div().w_full().child(md("a", e.text)) : null;
      case "thinking":
        if (!e.text.trim()) return null;
        return v_flex().w_full().gap(4)
          .child(this.toggle(e, t, h_flex().gap(6).items_center().text_size(12).text_color(t.dim)
            .child(div().w(10).child(e.open ? "▾" : "▸")).child(div().child("Thinking"))))
          .when(Boolean(e.open), el => el.child(div().pl(16).text_size(12).text_color(t.dim).child(md("t", e.text))));
      case "tool":
        return this.tool(e, t, mono, md);
      case "notice":
        if (e.raw) return div().w_full().text_color(t.ansi1).child(md("n", fence(e.text)));
        // 턴 끝 줄은 조각마다 따로 그려 조각마다 번역표를 거칩니다.
        if (e.parts) return h_flex().gap(5).items_center().text_size(11).text_color(t.dim)
          .children(e.parts.flatMap((p, i) => (i ? [div().child(raw("·")), div().child(p)] : [div().child(p)])));
        return div().text_size(e.tone === "meta" ? 11 : 12).text_color(e.tone === "error" ? t.ansi1 : t.dim).child(e.text);
    }
    return null;
  }

  toggle(e, t, row) {
    return row.id(`toggle-${e.key}`).cursor_pointer().on_click((_ev, cx) => { e.open = !this.isOpen(e); cx.notify(); });
  }

  isOpen(e) {
    if (e.open !== undefined) return e.open;
    return e.kind === "tool" && !e.quiet && Boolean(e.diffs?.length);
  }

  tool(e, t, mono, md) {
    const pending = Boolean(e.ask && !e.ask.picked) || Boolean(e.form && !e.form.done);
    const open = this.isOpen(e) || pending;
    const color = { running: t.dim, done: t.done, error: t.ansi1, denied: t.ansi1, stopped: t.dim }[e.status] ?? t.dim;
    const out = tail(e.output);
    const body = v_flex().px(10).pb(9).gap(6)
      .when(Boolean(e.diffs?.length), el => el.child(this.diff(e, t, mono)))
      .when(Boolean(e.detail), el => el.child(md("d", e.detail)))
      .when(Boolean(out.text) && !e.quiet, el => el
        .when(out.hidden > 0, el => el.child(div().text_size(11).text_color(t.dim).child(`${out.hidden} earlier lines hidden`)))
        .child(md("o", fence(out.text))))
      .when(Boolean(out.text) && e.quiet, el => el.child(div().text_size(11.5).text_color(t.dim).child(`${out.text.split("\n").length} lines`)));
    return v_flex().w_full().rounded(8).border_1().border_color(pending ? t.accent : t.border).bg(t.surface ?? t.raised)
      .child(this.toggle(e, t, h_flex().h(30).px(10).gap(8).items_center()
        .child(div().w(12).flex_none().text_color(color).child(MARK[e.status] ?? ""))
        .child(div().flex_none().text_size(12.5).font_medium().child(e.verb))
        .child(div().flex_1().min_w(0).truncate().font_family(mono).text_size(12).text_color(t.dim).child(raw(e.target)))
        // 하위 에이전트가 실제로 쓴 모델입니다(claude.js 의 results).
        .when(Boolean(e.model), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(raw(e.model))))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(open ? "▾" : "▸"))))
      .when(open && !e.form && Boolean(e.detail || out.text || e.diffs?.length), el => el.child(body))
      .when(Boolean(e.form), el => el.child(this.form(e, t)))
      .when(Boolean(e.ask), el => el.child(this.approval(e, t, md)));
  }

  // 질문 양식입니다. 답한 뒤에는 질문마다 고른 답을 한 줄씩 남깁니다.
  form(e, t) {
    const f = e.form;
    if (f.done === "skipped" || f.done === "expired") {
      return div().px(10).pb(10).text_size(11.5).text_color(t.dim).child(f.done === "skipped" ? "Skipped" : "Not answered");
    }
    if (f.done) {
      return v_flex().px(10).pb(10).gap(4).children(f.questions.map(q => h_flex().gap(8).items_start().text_size(12)
        .child(div().flex_none().max_w(220).text_color(t.dim).child(raw(q.header || q.question)))
        .child(f.done[q.question] ? div().flex_1().min_w(0).child(raw(f.done[q.question])) : div().flex_1().text_color(t.dim).child("No answer"))));
    }
    const box = el => el.w_full().px(9).py(6).gap(8).items_start().rounded(7).cursor_pointer().border_1().hover(s => s.opacity(0.9));
    const field = state => div().w_full().h(30).px(8).flex().items_center().rounded(6).border_1().border_color(t.input).bg(t.background)
      .on_mouse_down("left", (_ev, cx) => cx.stop_propagation()).child(Input.new(state).w_full().text_size(12.5).text_color(t.foreground));
    const questions = f.questions.map((q, qi) => {
      const mark = on => (q.multiSelect ? (on ? "■" : "□") : on ? "●" : "○");
      const option = (o, oi) => {
        const on = q.picked.includes(o.label);
        return box(h_flex().id(`q-${e.key}-${qi}-${oi}`)).border_color(on ? t.accent : t.border).bg(on ? t.raised : t.background)
          .on_click((_ev, cx) => this.pickOption(q, o.label, cx))
          .child(div().w(14).flex_none().text_color(on ? t.accent : t.dim).child(mark(on)))
          .child(v_flex().flex_1().min_w(0).gap(1)
            .child(div().text_size(12.5).font_medium().child(raw(o.label)))
            .when(Boolean(o.description), el => el.child(div().text_size(11.5).text_color(t.dim).child(raw(o.description)))));
      };
      const shown = q.options?.find(o => q.picked.includes(o.label) && o.preview);
      return v_flex().w_full().gap(6)
        .child(h_flex().gap(6).items_center()
          .when(Boolean(q.header), el => el.child(div().px(6).rounded(4).border_1().border_color(t.border).bg(t.raised).text_size(10.5).text_color(t.dim).child(raw(q.header))))
          .when(Boolean(q.multiSelect), el => el.child(div().text_size(10.5).text_color(t.dim).child("Choose any"))))
        .child(div().text_size(12.5).font_medium().child(raw(q.question)))
        .when(Boolean(q.description), el => el.child(div().text_size(11.5).text_color(t.dim).child(raw(q.description))))
        .when(q.kind === "choice", el => el
          .children((q.options ?? []).map(option))
          .child(box(h_flex().id(`q-${e.key}-${qi}-other`)).border_color(q.other ? t.accent : t.border).bg(q.other ? t.raised : t.background)
            .on_click((_ev, cx) => this.pickOther(q, cx))
            .child(div().w(14).flex_none().text_color(q.other ? t.accent : t.dim).child(mark(q.other)))
            .child(div().flex_1().text_size(12.5).font_medium().child("Other")))
          .when(q.other, el => el.child(field(q.state)))
          .when(Boolean(shown), el => el.child(TextView.markdown(`pv-${e.key}-${qi}`, fence(shown.preview)).selectable().raw_html(false))))
        .when(q.kind === "text", el => el.child(field(q.state)))
        .when(q.kind === "number", el => el.child(h_flex().gap(8).items_center()
          .child(div().w(160).on_mouse_down("left", (_ev, cx) => cx.stop_propagation()).child(NumberInput.new(q.state)))
          .child(div().text_size(11.5).text_color(t.dim).child(raw(`${q.min} ~ ${q.max}${q.unit ? ` ${q.unit}` : ""}`)))));
    });
    const button = (id, label, primary, onClick) => h_flex().id(`${id}-${e.key}`).h(28).px(12).items_center().rounded(7).flex_none().cursor_pointer()
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12).font_medium()
      .hover(s => s.opacity(0.88)).on_click(onClick).child(label);
    return v_flex().px(10).pb(10).gap(14)
      .children(questions)
      .child(h_flex().gap(6).items_center()
        .child(button("form-send", "Submit answers", true, (_ev, cx) => this.answerForm(e, false, cx)))
        .child(button("form-skip", "Skip", false, (_ev, cx) => this.answerForm(e, true, cx))));
  }

  approval(e, t, md) {
    const a = e.ask;
    const button = (choice, primary) => h_flex().id(`ask-${choice}-${e.key}`).h(28).px(12).items_center().rounded(7).flex_none().cursor_pointer()
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12).font_medium()
      .hover(s => s.opacity(0.88)).on_click((_ev, cx) => this.answer(e, choice, cx)).child(choice === "session" ? a.label : CHOICE[choice]);
    return v_flex().px(10).pb(10).gap(8)
      .when(Boolean(a.reason) && !a.picked, el => el.child(div().text_size(12).text_color(t.dim).child(md("r", a.reason))))
      .child(a.picked
        ? div().text_size(11.5).text_color(a.picked === "deny" ? t.ansi1 : t.dim).child(PICKED[a.picked])
        : h_flex().gap(6).items_center().children(a.choices.map((c, i) => button(c, i === 0))));
  }

  composer(t) {
    const hint = !this.started ? "Starting…"
      : this.entries.some(e => e.form && !e.form.done) ? "Answer the questions above"
      : this.waiting() ? "Waiting for your approval"
      : this.busy ? "Working… Enter adds to this turn, Esc stops"
      : "Enter to send, Shift+Enter for a new line";
    const status = this.status(t);
    const stop = h_flex().id("chat-stop").h(24).px(10).items_center().rounded(6).cursor_pointer().border_1().border_color(t.input).bg(t.raised)
      .text_size(11.5).text_color(t.foreground).hover(s => s.opacity(0.88)).on_click((_e, cx) => this.stop(cx)).child("Stop");
    const send = h_flex().id("chat-send").h(24).px(10).items_center().rounded(6).cursor_pointer().bg(t.solid)
      .text_size(11.5).text_color(t.solid_foreground).hover(s => s.opacity(0.88)).on_click((_e, cx) => this.submit(cx)).child("Send");
    const pics = h_flex().gap(6).flex_wrap().children(this.images.map((img, i) => div().id(`att-${i}`).relative().size(56).rounded(6)
      .overflow_hidden().border_1().border_color(t.border).bg(t.background).child(image(img.path).size_full())
      .child(div().id(`att-x-${i}`).absolute().top(2).right(2).size(16).rounded(8).flex().items_center().justify_center()
        .bg(t.chrome).border_1().border_color(t.border).text_size(10).text_color(t.foreground).cursor_pointer()
        .on_click((_e, cx) => { this.images.splice(i, 1); cx.notify(); }).child("×"))));
    const files = h_flex().gap(6).flex_wrap().children(this.files.map((f, i) => fileChip(t, `file-${i}`, f, cx => { this.files.splice(i, 1); cx.notify(); })));
    return v_flex().flex_none().px(12).pt(8).pb(10).gap(6).border_t_1().border_color(t.border).bg(t.chrome)
      .when(this.menu === "model" || this.menu === "mode", el => el.child(this.menuView(t)))
      .when(!this.tasksFolded && this.tasks.length > 0, el => el.child(this.tasksView(t)))
      .when(this.menu === "handoff", el => el.child(this.handoffView(t)))
      .when(this.menu === "effort" && (this.chat.efforts ?? []).length > 0, el => el.child(this.effortRow(t, "composer-effort").px(2).pb(2)))
      .when(this.images.length > 0, el => el.child(pics))
      .when(this.files.length > 0, el => el.child(files))
      .child(Textarea.new(this.input).w_full().px(10).py(7).rounded(9).border_1()
        .border_color(this.inputFocused ? t.accent : t.input).bg(t.background).text_size(13).text_color(t.foreground))
      // HERDR 한국어 판: 입력 아래는 두 줄입니다. 윗줄은 고르는 단추(모델 · 추론 수준 · 모드 · 다른 에이전트로),
      // 아랫줄은 컨텍스트 · 작업 · 안내와 오른쪽의 주소 · 중지 · 보내기입니다. 윗줄은 창이 좁으면 다음 줄로 내립니다.
      .child(v_flex().gap(3)
        .child(h_flex().min_w(0).overflow_hidden().flex_wrap().gap_x(8).gap_y(2).items_center().children(status.picks))
        .child(h_flex().gap(8).items_center()
        .child(h_flex().flex_1().min_w(0).overflow_hidden().gap(8).items_center()
          .children(status.facts)
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(hint)))
        .child(h_flex().flex_none().gap(8).items_center()
          // 다른 에이전트가 hc send · hc read 로 이 대화를 부를 때 쓰는 터미널 주소 · 이름입니다. 마우스를 올리면 폴더가 보입니다.
          .when(Boolean(this.chat.terminal), el => el.child(div().id("chat-address").flex_none().px(6).rounded(5).border_1().border_color(t.border)
            .text_size(10.5).text_color(t.dim).tooltip(this.folder.replace(home(), "~")).child(raw(`${this.chat.terminal} · ${this.chat.relay?.name ?? ""}`))))
          .when(this.busy, el => el.child(stop))
          .child(send))));
  }

  // 입력 칸 아래 상태입니다. 문맥 사용량, 돌고 있는 작업 수(누르면 목록), 생각 수준을 VS Code 확장처럼 둡니다.
  // HERDR 한국어 판: picks(고르는 단추, 윗줄)와 facts(컨텍스트 · 작업, 아랫줄)로 나눠 줍니다.
  status(t) {
    // 모델 · 추론 수준 · 권한 모드 단추입니다. 누르면 입력 칸 바로 위에 그 메뉴가 열리고, 다시 누르거나 Esc 로 닫습니다.
    const chip = (id, text, menu) => {
      const open = this.menu === menu;
      // 창이 좁아 칩 하나가 왼쪽 묶음보다 넓으면 묶음 폭까지만 두고 글자는 말줄임으로 자릅니다(오른쪽 주소 칸 위로 넘치지 않게).
      return h_flex().id(id).h(20).px(6).max_w_full().min_w(0).items_center().rounded(5).cursor_pointer()
        .text_size(11).text_color(open ? t.foreground : t.dim).when(open, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
        .on_click((_e, cx) => this.openMenu(menu, cx)).child(div().min_w(0).truncate().child(text));
    };
    // 어댑터가 실제 모델을 알면(modelLabel) 그것을, 아니면 고른 모델 이름을 씁니다.
    const model = this.chat.modelLabel ?? this.chat.models.find(m => m.value === this.chat.model)?.label ?? this.chat.model;
    const mode = this.chat.modes.find(m => m.value === this.chat.mode)?.label ?? this.chat.mode;
    const picks = [chip("chat-model", model, "model")];
    if (this.effortLabel) picks.push(chip("chat-effort", `Effort ${this.effortLabel}`, "effort"));
    picks.push(chip("chat-mode", mode, "mode"));
    // 질문이 한 번 오간 세션만 다른 에이전트로 넘길 기록이 있습니다(Gemini 는 질문 전에도 세션 id 가 있습니다).
    if ((this.chat.session ?? this.chat.thread) && this.entries.some(e => e.kind === "user")) picks.push(chip("chat-handoff", "Continue in…", "handoff"));
    const out = [];
    const c = this.ctx;
    if (c && typeof c.percent === "number") {
      const pct = Math.max(0, Math.min(100, Math.round(c.percent)));
      const color = pct >= 90 ? t.ansi1 : pct >= 75 ? t.ansi3 : t.dim;
      out.push(h_flex().id("chat-context").flex_none().gap(5).items_center().text_size(11).text_color(color)
        .child(div().w(28).h(4).rounded(2).bg(t.border).overflow_hidden().child(div().h_full().w(Math.max(1, pct * 28 / 100)).bg(color)))
        .child(`Context ${pct}%`));
    }
    if (this.tasks.length) {
      const open = !this.tasksFolded;
      out.push(h_flex().id("chat-tasks").h(20).px(6).flex_none().items_center().rounded(5).cursor_pointer()
        .text_size(11).text_color(open ? t.foreground : t.accent).when(open, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
        .on_click((_e, cx) => this.toggleTasks(cx))
        .child(this.tasks.length === 1 ? "1 task" : `${this.tasks.length} tasks`));
    }
    return { picks, facts: out };
  }

  // 돌고 있는 작업 목록입니다. 종류 · 설명 · 걸린 시간과 중지 단추를 둡니다.
  tasksView(t) {
    const now = Date.now();
    return v_flex().id("chat-task-list").w_full().max_h(200).overflow_y_scroll().py(4).rounded(8).border_1().border_color(t.border).bg(t.background)
      .children(this.tasks.map((task, i) => h_flex().id(`task-${i}`).px(9).py(4).gap(8).items_center().text_size(12)
        .child(div().flex_none().px(5).rounded(4).border_1().border_color(t.border).text_size(10.5).text_color(t.dim)
          .child(task.kind === "local_agent" ? "Agent" : task.kind === "local_bash" ? "Command" : task.kind || "Task"))
        .child(div().flex_1().min_w(0).truncate().child(raw(task.description || task.agent || task.id)))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(clock(now - task.started)))
        .child(h_flex().id(`task-stop-${i}`).h(22).px(8).flex_none().items_center().rounded(5).border_1().border_color(t.input).bg(t.raised)
          .text_size(11).text_color(task.stopping ? t.dim : t.foreground)
          .when(!task.stopping, el => el.cursor_pointer().hover(s => s.opacity(0.88)).on_click((_e, cx) => this.stopTask(task, cx)))
          .child(task.stopping ? "Stopping…" : "Stop"))));
  }
}

// 턴 끝 줄의 조각입니다: 걸린 시간, 토큰(입력 · 출력), 금액(그 턴에 늘어난 만큼, API 가격으로 셈).
function turnParts(s = {}) {
  const parts = [];
  if (typeof s.ms === "number") parts.push(`${(s.ms / 1000).toFixed(1)}s`);
  if (typeof s.input === "number" && typeof s.output === "number") parts.push(`In ${tokens(s.input)} · Out ${tokens(s.output)} tokens`);
  if (typeof s.cost === "number") parts.push(`$${s.cost.toFixed(s.cost < 1 ? 3 : 2)}`);
  return parts;
}

// 걸린 시간을 분:초로 씁니다(1:05).
function clock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// 토큰 수를 줄여 씁니다. 한국어면 만 단위(3.1만), 그 밖에는 k 단위(31k)입니다.
function tokens(n) {
  const short = x => x.toFixed(1).replace(/\.0$/, "");
  if (settings().language === "ko") return n >= 10000 ? `${short(n / 10000)}만` : String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return n >= 1000 ? `${short(n / 1000)}k` : String(n);
}

// hc send 가 감싼 글입니다: <hc from="t3 lead" reach="…">글</hc>
function envelope(text) {
  const m = /^<hc from="([^"]*)"[^>]*>\n?([\s\S]*?)\n?<\/hc>\s*$/.exec(String(text ?? "").trim());
  return m ? { from: m[1], text: m[2] } : null;
}

function short(text) {
  const line = String(text).split("\n").find(l => l.trim())?.trim() ?? "";
  return line.length > 24 ? `${line.slice(0, 24)}…` : line;
}

// 붙인 파일 · 폴더 하나를 이름으로 보입니다. remove 를 주면 지우는 단추를 답니다.
function fileChip(t, id, file, remove) {
  const name = file.path.split(/[\\/]/).filter(Boolean).pop() ?? file.path;
  return h_flex().id(id).h(26).max_w(240).pl(8).pr(remove ? 4 : 8).gap(6).items_center().rounded(6).border_1().border_color(t.border).bg(t.background)
    .text_size(11.5)
    .child(div().flex_none().text_color(t.dim).child(file.folder ? "▸" : "≡"))
    .child(div().min_w(0).truncate().child(raw(file.folder ? `${name}/` : name)))
    .when(Boolean(remove), el => el.child(div().id(`${id}-x`).size(16).flex_none().rounded(8).flex().items_center().justify_center()
      .cursor_pointer().text_size(10).text_color(t.dim).hover(s => s.bg(t.hover)).on_click((_e, cx) => remove(cx)).child("×")));
}

// 지금 초점이 있는 대화 창입니다. 탭을 새로 열거나 입력할 때는 이 탭의 창입니다.
function mine() {
  return panes().find(x => x.focused && x.mod === "chat");
}
