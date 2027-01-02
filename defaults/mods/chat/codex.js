// HERDR 한국어 판: codex app-server 를 띄워 대화 탭(main.js)의 항목으로 옮깁니다.
// 한 줄에 JSON-RPC 한 건("jsonrpc" 필드 없음)을 주고받습니다. 승인은 서버가 보내는 요청(item/*/requestApproval)에 답합니다.
// codex 는 코어 터미널의 중계(relay.js)에서 돌고, 이 파일은 중계 소켓으로 같은 줄을 주고받습니다.
import { startProcess, writeProcess, readProcess, processErrors, stopProcess, translate } from "herdr";
import { fence, relative, firstLine, limitResetFromText, looksLimited } from "./common.js";
import { launch, connect, end, moving, relayError, helloLine } from "./relay.js";
import { freshModel, hcGuide, inheritedNote, redirectNote } from "./roster.js";
import { activeAccount } from "./accounts.js";
import { codexLimits } from "./sessions.js";

// 권한 모드입니다. 모드마다 샌드박스와 승인 정책을 정하고, 다음 턴부터 적용합니다.
// 이름 · 설명은 codex 의 권한 메뉴(Read Only · Default · Full Access)를 따릅니다.
const MODES = [
  { value: "read-only", label: "Read Only", description: "Read workspace files, with approval required for edits or internet access", sandbox: "read-only", policy: "on-request", turn: { type: "readOnly", networkAccess: false } },
  { value: "auto", label: "Default access", description: "Read and edit workspace files and run commands, with approval required for internet access or edits outside the workspace", sandbox: "workspace-write", policy: "on-request", turn: { type: "workspaceWrite", writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false } },
  { value: "full", label: "Full Access", description: "Use with caution: Codex can edit files outside this workspace and access the internet without approval", sandbox: "danger-full-access", policy: "never", turn: { type: "dangerFullAccess" } },
];

// 생각 수준(reasoningEffort) 이름입니다. Claude 쪽과 같은 이름을 씁니다.
const EFFORTS = { none: "No reasoning", minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max", ultra: "Ultra" };

// HERDR 한국어 판: "끝까지 이어 하기" 로 거는 목표입니다. Codex 가 턴을 끝낼 때마다 이 글을 보고 남은 일이 있으면 이어 합니다(목표 글은 4,000자까지).
const GOAL_TEXT = `Finish everything the user asked for in this chat, including earlier requests that are still open and were not called off.

Latest message:
{}

How to finish:
- Do not end with a list of remaining work. Do that work now.
- Work handed to subagents or other agents is part of this. Wait for each result, check it, then go on.
- If the message is only a question, answering it completes the goal.
- Work the user stopped stays stopped unless they ask for it again.
- This goal allows nothing new. Publishing, deleting, paying and anything else that needs the user's approval still needs it.
- If everything left needs the user's answer or approval, ask for it in one plain message and stop.`;
const goalText = text => translate(GOAL_TEXT).replace("{}", () => String(text).slice(0, 2500));
// Herdr 가 건 목표인지 봅니다(화면 언어를 바꿨어도 알아봄). 사용자가 codex 에서 직접 건 목표(/goal)는 건드리지 않습니다.
const ourGoal = text => [GOAL_TEXT, translate(GOAL_TEXT)].some(x => String(text ?? "").startsWith(x.split("{}")[0]));

export class Codex {
  constructor(folder, ui) {
    this.folder = folder;
    this.ui = ui;
    this.name = "Codex";
    this.kind = "codex";
    this.icon = "icons/codex.svg";
    this.modes = MODES;
    this.mode = "auto";
    this.models = [{ value: "", label: "Default model" }];
    this.model = "";
    // 생각 수준입니다. effortLevel 은 사용자가 고른 값, configEffort 는 스레드를 열 때 codex 설정의 값, shownEffort 는 지금 쓰는 값입니다.
    this.effortLevel = null;
    this.configEffort = null;
    this.shownEffort = null;
    // 이 턴의 토큰입니다(thread/tokenUsage/updated 의 누계 차이, 아래 알림 처리). 턴이 끝나면 비웁니다.
    this.turnTokens = null;
    this.turnBase = null;
    // HERDR 한국어 판: 한도로 실패한 턴 id 입니다(턴 기록의 끝 상태 limit).
    this.limitTurns = new Set();
    // 중계 소켓(또는 중계 없이 띄운 codex)의 id 입니다. writeProcess · readProcess 로 씁니다.
    this.pid = null;
    // 중계 터미널 { name, sock, kind } 와 그 주소(t7)입니다.
    this.relay = null;
    this.terminal = null;
    this.thread = null;
    this.turn = null;
    this.seq = 0;
    this.waiting = new Map();
    this.items = new Map();
    // 하위 에이전트(multi_agent)의 스레드 id → 그 에이전트 줄입니다.
    this.agents = new Map();
    // 이번 턴에 하위 에이전트를 띄웠는지, 쉬는 상태로 먼저 끝낸 턴 id, 턴을 시작한 시각입니다.
    this.spawned = false;
    this.closed = null;
    this.turnStarted = 0;
    // HERDR 한국어 판: "끝까지 이어 하기" 입니다. finish 는 스위치, goal 은 Codex 목표(thread/goal)의 지금 상태,
    // chained 는 지금 턴이 사람이 보낸 글이 아니라 목표로 이어진 턴인지입니다. 이어 하기는 Codex 가 스스로 하고, 여기서는 목표를 걸고 멈춥니다.
    this.finish = false;
    this.goal = null;
    this.chained = false;
    // aimed 는 마지막으로 사람이 보낸 글, aiming 은 목표를 거는 요청이 가 있는 수, halts 는 멈춘 횟수입니다(보내는 사이 멈췄으면 목표를 걸지 않음).
    this.aimed = null;
    this.aiming = 0;
    this.halts = 0;
  }

  get rules() {
    return MODES.find(m => m.value === this.mode) ?? MODES[1];
  }

  // 새 중계를 띄워 붙습니다. thread 가 있으면 그 스레드를 이어 갑니다.
  async start(cx, thread = null) {
    this.end();
    // 앞 계정의 한도 시각은 버립니다.
    this.limitReset = null;
    const token = this.token = {};
    let relay = null;
    try {
      // HERDR 한국어 판: Codex 는 ~/.codex 의 로그인 파일을 쓰므로 계정은 띄울 때의 지금 계정입니다(accounts.js).
      this.account = activeAccount("codex");
      relay = await launch("codex", ["codex", "app-server"], this.folder);
    } catch (e) {
      this.ui.notice(`No terminal address: ${e?.message ?? e}`, "dim");
    }
    if (token !== this.token) {
      if (relay) end(relay.name);
      return;
    }
    if (relay) {
      this.relay = relay;
      this.ui.relayed(this.saved());
      try {
        this.pid = await connect(relay, cx);
        this.host(await this.hello(this.pid, cx));
      } catch (e) {
        // HERDR 한국어 판: 중계가 소켓을 열지 못했거나 인사하지 않았으면 중계를 끝내고 아래에서 바로 띄웁니다.
        if (!e?.relay) throw e;
        end(relay.name);
        // 그사이 새로 시작했으면(다른 대화를 엶) 그쪽 상태를 건드리지 않습니다.
        if (token !== this.token) return;
        this.relay = null;
        this.pid = null;
        this.ui.relayed(this.saved());
        this.ui.notice(`No terminal address: ${e.message}`, "dim");
      }
    }
    if (!this.relay) {
      // 중계를 못 띄우면 codex 를 바로 띄웁니다(다른 에이전트가 이 대화에 보낼 수 없습니다).
      this.pid = startProcess("codex", ["app-server"], { cwd: this.folder });
    }
    const pid = this.pid;
    cx.spawn(async cx => this.pump(pid, cx));
    this.ready = this.initialize(null);
    await this.ready;
    await this.open(thread);
  }

  // 돌고 있는 중계에 다시 붙습니다(앱을 다시 켰을 때). initialize 는 중계가 기억한 답을 쓰고, 지난 글을 읽어 그립니다.
  async attach(cx, relay) {
    this.relay = relay;
    // HERDR 한국어 판: 다시 붙을 때는 띄울 때 남긴 계정 칸을 되살립니다(saved 의 account).
    if (relay && "account" in relay) this.account = relay.account;
    this.pid = await connect(relay, cx);
    const pid = this.pid;
    const hello = await this.hello(pid, cx);
    this.host(hello);
    cx.spawn(async cx => this.pump(pid, cx));
    this.ready = this.initialize(hello.init?.result ?? null);
    await this.ready;
    if (!this.thread) return this.open(null);
    const r = await this.call("thread/read", { threadId: this.thread, includeTurns: true });
    if (!this.ui.entries.length) this.load(r.thread?.turns ?? [], this.turn !== null);
    // HERDR 한국어 판: 앱을 끈 사이에도 Codex 는 목표를 이어 갑니다. 지금 상태만 다시 읽습니다.
    this.call("thread/goal/get", { threadId: this.thread }).then(g => { this.goal = g.goal?.status ?? null; }, () => {});
    this.defaults();
  }

  // 중계의 첫 줄(hello)을 읽습니다.
  async hello(pid, cx) {
    let h = null;
    try { h = JSON.parse(await helloLine(pid, cx) ?? "null")?.herdr_host ?? null; } catch { /* 아래에서 다룹니다 */ }
    // HERDR 한국어 판: 중계가 알아듣는 터미널 명령(caps: allow · answer · lang)을 저장해 둡니다(chat.relays). 옛 중계는 없어서, 브라우저로 보기가 그 대화의 허용 · 답을 막고 안내합니다.
    if (h?.type === "hello") { if (this.relay) this.relay = { ...this.relay, caps: Array.isArray(h.caps) ? h.caps : [] }; return h; }
    stopProcess(pid);
    this.pid = null;
    throw relayError("the chat relay did not answer");
  }

  // initialize 는 프로세스마다 한 번입니다. 다시 붙을 때는 중계가 기억한 답(cached)이 있어 보내지 않습니다.
  async initialize(cached) {
    try {
      if (!cached) {
        await this.call("initialize", { clientInfo: { name: "herdr", title: "Herdr", version: "1" }, capabilities: null });
        this.notify("initialized");
      }
      // HERDR 한국어 판: 입력 칸의 / 목록에 쓸 스킬입니다. Codex 는 $스킬 꼴로 넣습니다. 못 읽어도 대화는 그대로 엽니다.
      this.call("skills/list", { cwds: [this.folder] }).then(s => {
        this.commands = (s.data ?? []).flatMap(e => e.skills ?? []).filter(k => k.enabled !== false)
          .map(k => ({ name: k.name, description: k.description ?? "", hint: "", prefix: "$" }));
      }, () => {});
      const r = await this.call("model/list", {});
      const models = (r.data ?? []).filter(m => !m.hidden).map(m => ({
        value: m.model, label: m.displayName ?? m.model, description: m.description ?? "", isDefault: m.isDefault,
        efforts: (m.supportedReasoningEfforts ?? []).map(e => e.reasoningEffort), defaultEffort: m.defaultReasoningEffort ?? null,
      }));
      if (models.length) {
        this.models = models;
        // HERDR 한국어 판: 기본 모델을 설정 › 모델에서 뺐으면 그 회사의 표준 모델로 시작합니다. 고른 모델이 있으면 그대로 둡니다.
        if (!this.model) this.model = freshModel("codex", models) ?? (models.find(m => m.isDefault) ?? models[0]).value;
      }
    } catch (e) {
      this.ui.notice(`initialize: ${e?.message ?? e}`, "error");
    }
    // 다시 붙을 때는 스레드를 새로 열지 않으므로, 모델 목록을 받은 여기서 생각 수준을 한 번 보입니다.
    this.effort(null);
    this.ui.ready();
  }

  // 스레드를 엽니다(이어 가거나 새로). 다른 에이전트가 첫 메시지 전에도 hc send 로 보낼 수 있게 미리 엽니다.
  // HERDR 한국어 판: 여는 중에 첫 질문이 오면(준비 직후 보내는 이어 하기 탭 등) 새로 열지 않고 여는 중인 것을 기다립니다.
  // 따로 열면 스레드가 둘 생기고, 턴이 돈 스레드의 끝 알림을 다른 스레드 것으로 보고 걸러 턴이 끝나지 않습니다.
  open(thread) {
    if (!this.opening) this.opening = this.openThread(thread).finally(() => { this.opening = null; });
    return this.opening;
  }

  async openThread(thread) {
    const rules = { cwd: this.folder, approvalPolicy: this.rules.policy, sandbox: this.rules.sandbox, ...(this.model ? { model: this.model } : {}), ...this.guide() };
    const from = this.forkFrom, upTo = this.forkAt;
    this.forkFrom = null;
    this.forkAt = null;
    // HERDR 한국어 판: 새 스레드와 되감아 만든 스레드에는 앞 스레드의 목표가 없습니다.
    this.goal = null;
    this.chained = false;
    this.aimed = null;
    const r = from
      ? await this.call("thread/fork", { threadId: from, ...rules, excludeTurns: true, ...(upTo ? { lastTurnId: upTo } : {}) })
      : thread
        ? await this.quietGoal(thread).then(() => this.call("thread/resume", { threadId: thread, ...rules, excludeTurns: true }))
        : await this.call("thread/start", rules);
    this.thread = r.thread?.id ?? thread;
    this.effort(r);
    this.defaults();
    this.ui.relayed(this.saved());
  }

  // HERDR 한국어 판: 목표를 건 채 닫은 대화는 다시 여는 순간 Codex 가 스스로 일을 이어 갑니다. 열어 보기만 해도 일하지 않게 열기 전에 멈춰 둡니다.
  // 사용자가 글을 보내면(또는 계정을 옮기고 이어 하라고 보내면) 다시 겁니다(send 의 aim).
  async quietGoal(thread) {
    try {
      const r = await this.call("thread/goal/get", { threadId: thread });
      this.goal = r.goal?.status ?? null;
      if (this.goal === "active" && ourGoal(r.goal.objective)) await this.setGoal({ status: "paused" }, thread);
    } catch { /* 목표가 없는 옛 codex 입니다. 그대로 엽니다. */ }
  }

  async setGoal(change, threadId = this.thread) {
    const r = await this.call("thread/goal/set", { threadId, origin: "user", ...change });
    this.goal = r.goal?.status ?? this.goal;
  }

  // "끝까지 이어 하기" 를 켜고 끕니다. 일하는 중에 켜면 마지막으로 보낸 글(said 는 화면에 남은 글, 앱을 다시 켠 뒤에 씀)로 바로 걸고, 끄면 이 턴까지만 합니다.
  setFinish(on, said = null) {
    this.finish = Boolean(on);
    this.ui.relayed(this.saved());
    if (!this.thread || this.pid === null) return;
    const failed = e => this.ui.notice(`goal: ${e?.message ?? e}`, "error");
    if (!this.finish) {
      this.chained = false;
      if (this.goal || this.aiming) this.call("thread/goal/clear", { threadId: this.thread, origin: "user" }).then(() => { this.goal = null; }, failed);
    } else if (this.turn && (this.aimed ?? said)) this.aimGoal("user", this.aimed ?? said);
  }

  // 보낸 글에 맞춰 목표를 겁니다. aim 은 user(사람이 보낸 글 · 그 글이 목표) · resume(한도가 풀려 이어 함 · 앞 목표 그대로)이고, 없으면 그대로 둡니다.
  // 보낸 뒤 그사이 멈췄으면(halts 가 바뀜) 걸지 않습니다.
  async aimGoal(aim, text, halts = this.halts) {
    if (aim === "user" && text) this.aimed = text;
    if (!this.finish || !aim || halts !== this.halts) return;
    this.aiming++;
    try {
      if (aim === "resume" && this.goal && this.goal !== "complete") await this.setGoal({ status: "active" });
      else if (aim === "user" && text) await this.setGoal({ objective: goalText(text), status: "active" });
    } catch (e) {
      // 목표를 걸지 못해도 보낸 글은 그대로 처리됩니다. 이어 하기만 되지 않습니다.
      this.ui.notice(translate("Keep going isn't available: {}").replace("{}", () => String(e?.message ?? e)), "error");
    } finally {
      this.aiming--;
    }
  }

  // 스레드를 열 때 받은 생각 수준을 입력 칸 아래에 보입니다. 사용자가 고른 수준이 있으면 그것을, codex 설정에 없으면 모델의 기본 수준을 씁니다.
  effort(r) {
    if (r && "reasoningEffort" in r) this.configEffort = r.reasoningEffort ?? null;
    const model = this.models.find(m => m.value === this.model);
    this.shownEffort = this.effortLevel ?? this.configEffort ?? model?.defaultEffort ?? null;
    this.ui.effort(this.shownEffort ? EFFORTS[this.shownEffort] ?? this.shownEffort : null);
  }

  // 지금 모델이 고를 수 있는 생각 수준입니다(모델 메뉴의 추론 수준 줄).
  get efforts() {
    return (this.models.find(m => m.value === this.model)?.efforts ?? []).map(value => ({ value, label: EFFORTS[value] ?? value }));
  }

  // 생각 수준은 다음 turn/start 의 effort 로 보냅니다(그 턴부터 이어집니다).
  setEffort(value) {
    this.effortLevel = value;
    this.effort(null);
    this.defaults();
    this.ui.relayed(this.saved());
  }

  // 터미널(hc send)로 들어온 글로 턴을 열 때 중계가 쓸 설정입니다.
  defaults() {
    if (!this.relay) return;
    this.write({ herdr: "defaults", turn: { approvalPolicy: this.rules.policy, sandboxPolicy: this.rules.turn, ...this.turnChoices() } });
  }

  // 중계(코어 터미널)에서 돌 때만 hc 안내를 개발자 지시로 붙입니다.
  guide() {
    return this.relay ? { developerInstructions: hcGuide("codex") } : {};
  }

  // 사용자가 고른 모델 · 생각 수준입니다(turn/start 에 싣습니다).
  turnChoices() {
    return { ...(this.model ? { model: this.model } : {}), ...(this.effortLevel ? { effort: this.effortLevel } : {}) };
  }

  // 대화 탭에 다시 붙을 때 쓰는 값입니다(main.js 가 창 id 와 함께 둡니다).
  // HERDR 한국어 판: account 는 이 대화를 띄운 계정 칸입니다(claude.js 의 saved 와 같음).
  saved() {
    return this.relay ? { ...this.relay, session: this.thread, model: this.model, mode: this.mode, effort: this.effortLevel, finish: this.finish, ...(this.account !== undefined ? { account: this.account } : {}) } : null;
  }

  // 소켓만 닫습니다. 중계와 codex 는 계속 돕니다(앱을 끌 때).
  detach() {
    if (this.pid !== null) stopProcess(this.pid);
    this.pid = null;
    for (const w of this.waiting.values()) w.reject(new Error("stopped"));
    this.waiting.clear();
  }

  // 중계와 codex 를 끝냅니다(탭을 닫을 때).
  end() {
    this.token = null;
    this.detach();
    if (this.relay) end(this.relay.name);
    this.relay = null;
    this.terminal = null;
  }

  async pump(pid, cx) {
    for (;;) {
      const line = await readProcess(pid);
      if (line === null || pid !== this.pid) break;
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      // 시간 한도에 걸려 끊기면 catch 도 돌지 않고 이 반복이 통째로 끝납니다. 표시가 남아 있으면 main.js 가 다시 읽게 합니다(revive).
      this.handling = true;
      try {
        if (m.herdr_host) this.host(m.herdr_host);
        else this.handle(m, cx);
      } catch (e) { this.ui.notice(String(e?.message ?? e), "error"); }
      this.ui.changed(cx);
      this.handling = false;
    }
    if (pid !== this.pid) return;
    // 대화 목록에서 다른 창 옆으로 옮기는 중이면 새 창이 중계를 넘겨받았으므로 끝내지 않습니다.
    if (moving(this.ui.pane)) {
      this.detach();
      this.relay = null;
      return;
    }
    const errors = (this.relay ? this.exitErrors ?? "" : processErrors(pid)).trim();
    this.exitErrors = null;
    this.end();
    this.ui.relayed(null);
    this.ui.exited(errors, cx);
  }

  // 중계가 보낸 줄입니다: 인사 · 다른 에이전트가 넣은 글 · codex 가 끝남.
  host(h) {
    switch (h.type) {
      case "hello":
        this.terminal = h.terminal ?? null;
        if (h.session) this.thread = h.session;
        this.turn = h.turn ?? null;
        this.ui.attached(h.state === "working" || h.state === "blocked");
        return;
      case "input":
        this.ui.received(h.text ?? "");
        // HERDR 한국어 판: 쉬는 중에 폰에서 보낸 글은 중계가 바로 턴을 엽니다. 이 탭에서 보낸 것과 같게 목표를 겁니다(다른 에이전트가 보낸 글은 걸지 않음).
        if (!fromAgent(h.text)) this.aimGoal("user", h.text);
        return;
      // HERDR 한국어 판: 폰 · hc interrupt 가 멈췄습니다. 목표는 중계가 멈췄고, 보내던 글이 목표를 다시 걸지 않게 합니다.
      case "interrupt":
        this.chained = false;
        this.halts++;
        this.ui.halted?.();
        return;
      case "exited":
        this.exitErrors = h.stderr ?? "";
        return;
      // HERDR 한국어 판: 일하는 중에 중계 터미널(폰 · hc send)로 온 글입니다. 턴이 끝나면 들어가고, 그때까지 대기 중으로 보입니다.
      case "queued":
        this.ui.queuedElsewhere?.(h.text ?? "");
        return;
      case "answered": {
        // HERDR 한국어 판: 중계 터미널(폰 · hc send 의 /허용 · /거부)이 이 승인에 답했습니다. 카드를 답한 상태로 닫습니다.
        const t = this.asked?.get(String(h.id));
        this.asked?.delete(String(h.id));
        if (t) this.ui.answeredElsewhere?.(t, Boolean(h.allow));
        return;
      }
    }
  }

  write(message) {
    return this.pid !== null && writeProcess(this.pid, JSON.stringify(message));
  }

  call(method, params) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      if (!this.write({ id, method, params })) return reject(new Error("codex is not running"));
      this.waiting.set(id, { resolve, reject });
    });
  }

  notify(method, params) {
    this.write(params === undefined ? { method } : { method, params });
  }

  // HERDR 한국어 판: 지금 글을 넣을 수 있는 턴이 돌고 있는지입니다(main.js 의 takesNotes).
  get midTurn() {
    return this.pid !== null && Boolean(this.turn);
  }

  // 턴이 돌고 있으면 turn/steer 로 그 턴에 넣고, 그사이 끝났으면 새 턴을 엽니다. 그림은 파일 경로(localImage)로 보냅니다.
  // 붙인 파일 · 폴더는 글 끝에 경로 목록으로 적습니다. codex 가 필요하면 그 경로를 읽습니다.
  // HERDR 한국어 판: into 는 지금 턴에만 넣을 글(맡긴 일의 알림)입니다. 턴이 없거나 받지 않는 턴(압축 · 리뷰)이면 새 턴을 열지 않고 false 를 돌려줍니다.
  async send(text, cx, images = [], files = [], into = false, aim = null) {
    if (into && !this.midTurn) return false;
    const turn = this.turn, said = text, halts = this.halts;
    if (files.length) text = [text, `Attached files:\n${files.map(f => `- ${f.path}`).join("\n")}`].filter(Boolean).join("\n\n");
    const input = [...(text ? [{ type: "text", text, text_elements: [] }] : []), ...images.map(i => ({ type: "localImage", path: i.path }))];
    try {
      if (this.pid === null) await this.start(cx, this.thread);
      await this.ready;
      if (!this.thread) await this.open(null);
      if (into && this.turn !== turn) return false;
      if (this.turn) {
        try {
          await this.call("turn/steer", { threadId: this.thread, input, expectedTurnId: this.turn });
          await this.aimGoal(aim, said, halts);
          return;
        } catch {
          if (into) return false;
          // 턴이 막 끝났습니다. 새 턴으로 보냅니다.
        }
      }
      this.chained = false;
      const r = await this.call("turn/start", {
        threadId: this.thread,
        input,
        approvalPolicy: this.rules.policy,
        sandboxPolicy: this.rules.turn,
        ...this.turnChoices(),
      });
      this.turn = r.turn?.id ?? this.turn;
      await this.aimGoal(aim, said, halts);
    } catch (e) {
      if (into) return false;
      this.ui.notice(String(e?.message ?? e), "error");
      // HERDR 한국어 판: 턴을 시작하지 못했습니다(started: false). 모델의 실패가 아니라 턴 기록에는 남기지 않습니다.
      this.ui.done({ end: "error", started: false });
    }
  }

  interrupt() {
    if (!this.thread) return;
    // HERDR 한국어 판: 멈추면 목표도 멈춥니다. 켜진 채 두면 대화를 다시 열 때 스스로 이어 합니다.
    this.chained = false;
    this.halts++;
    if (this.goal === "active" || this.aiming) this.setGoal({ status: "paused" }).catch(() => {});
    if (!this.turn) return;
    this.call("turn/interrupt", { threadId: this.thread, turnId: this.turn }).catch(e => this.ui.notice(`interrupt: ${e.message ?? e}`, "error"));
  }

  // 모델 · 모드는 다음 turn/start 에 실어 보냅니다.
  // 새 모델이 고른 생각 수준을 받지 않으면 그 모델의 기본 수준으로 돌립니다.
  setModel(value) {
    this.model = value;
    const m = this.models.find(x => x.value === value);
    if (this.effortLevel && m?.efforts?.length && !m.efforts.includes(this.effortLevel)) this.effortLevel = null;
    this.effort(null);
    this.defaults();
    this.ui.relayed(this.saved());
  }

  setMode(value) {
    this.mode = value;
    this.defaults();
    this.ui.relayed(this.saved());
  }

  handle(m, cx) {
    if (m.method === undefined && m.id !== undefined) {
      const w = this.waiting.get(m.id);
      if (!w) return;
      this.waiting.delete(m.id);
      if (m.error) w.reject(new Error(m.error.message ?? JSON.stringify(m.error)));
      else w.resolve(m.result ?? {});
      return;
    }
    if (m.id !== undefined) return this.request(m);
    const p = m.params ?? {};
    // 하위 에이전트(multi_agent)의 스레드 알림도 같은 연결로 옵니다. 메인 스레드 것만 그리고, 하위 에이전트는 마지막 답만 그 에이전트 줄의 결과로 둡니다.
    if (p.threadId && this.thread && p.threadId !== this.thread) {
      const t = this.agents.get(p.threadId);
      if (t && m.method === "item/completed" && p.item?.type === "agentMessage") t.output = p.item.text ?? "";
      return;
    }
    switch (m.method) {
      case "turn/started":
        // HERDR 한국어 판: 하위 에이전트를 띄운 턴은 끝 알림이 없습니다. 목표로 바로 이어진 턴이 아래의 1.5초보다 먼저 오면 앞 턴을 여기서 끝냅니다.
        if (this.spawned && this.turn && p.turn?.id && p.turn.id !== this.turn) {
          this.closed = this.turn;
          this.completeTurn({ status: "completed", durationMs: Date.now() - this.turnStarted });
        }
        this.turn = p.turn?.id ?? this.turn;
        this.turnTokens = null;
        // HERDR 한국어 판: 턴 기록용 턴을 엽니다(보낸 글로 이미 열었으면 그대로, turn/steer 가 늦어 새 턴으로 보낸 글이면 그 글로 엶).
        this.ui.working?.();
        this.spawned = false;
        this.turnStarted = Date.now();
        return;
      // 하위 에이전트를 띄운 턴은 메인 턴 끝(turn/completed)이 오지 않아, 메인 스레드가 쉬는 상태가 되면 끝냅니다.
      case "thread/status/changed":
        if (this.spawned && this.turn && p.status?.type === "idle") {
          const turn = this.turn;
          cx?.timer.after(1500, cx => {
            if (this.turn !== turn) return;
            this.closed = turn;
            this.completeTurn({ status: "completed", durationMs: Date.now() - this.turnStarted });
            this.ui.changed(cx);
          });
        }
        return;
      // HERDR 한국어 판: 목표의 상태가 바뀌었습니다. 사용자의 답이 있어야 하면(blocked) 이어 하지 않고 멈춘 까닭을 알립니다.
      case "thread/goal/updated": {
        const before = this.goal;
        this.goal = p.goal?.status ?? null;
        if (this.goal === "blocked" && before !== "blocked") this.ui.notice("Keep going paused: it needs your answer. It continues after your next message.", "dim");
        return;
      }
      case "thread/goal/cleared":
        this.goal = null;
        return;
      case "item/started":
      case "item/completed":
        return this.item(p.item ?? {}, m.method === "item/completed", p.turnId ?? this.turn);
      case "item/agentMessage/delta": {
        const t = this.entry(p.itemId, () => ({ kind: "assistant", text: "" }));
        t.text += p.delta ?? "";
        return;
      }
      case "item/reasoning/summaryTextDelta": {
        const t = this.entry(p.itemId, () => ({ kind: "thinking", text: "" }));
        if (t.part !== undefined && t.part !== p.summaryIndex) t.text += "\n\n";
        t.part = p.summaryIndex;
        t.text += p.delta ?? "";
        return;
      }
      case "item/commandExecution/outputDelta": {
        const t = this.items.get(p.itemId);
        if (t) t.output += p.delta ?? "";
        return;
      }
      case "turn/completed": {
        // HERDR 한국어 판: 이미 끝낸 턴(하위 에이전트를 띄운 턴)의 진짜 끝이 실패 · 멈춤이면 턴 기록의 끝 상태를 고칩니다.
        if (p.turn?.id && p.turn.id === this.closed) {
          if (p.turn.status === "failed") this.ui.amendTurn?.(this.limitTurns.has(p.turn.id) ? "limit" : "error", p.turn.id);
          else if (p.turn.status === "interrupted") this.ui.amendTurn?.("stopped", p.turn.id);
          return;
        }
        return this.completeTurn(p.turn ?? {});
      }
      // HERDR 한국어 판: 이 턴을 다른 모델이 맡았습니다. 턴 기록에는 실제로 돈 모델을 남깁니다.
      case "model/rerouted":
        if (!this.turn || p.turnId === this.turn) this.ui.turnModel?.(p.toModel);
        return;
      case "error":
        if (!p.willRetry) {
          const text = p.error?.message ?? "error";
          this.ui.notice(text, "error");
          // HERDR 한국어 판: 한도에 걸려 멈췄으면 초기화 시각(오류 글 · 마지막 한도 알림)을 화면에 넘깁니다(그 뒤 자동으로 이어 함).
          const info = JSON.stringify(p.error?.codexErrorInfo ?? "");
          if (/usageLimit|rateLimit/i.test(info) || looksLimited(text)) {
            // HERDR 한국어 판: 한도로 실패한 턴입니다. 턴마다 두어, 늦게 온 끝 알림도 그 턴의 값으로 봅니다.
            const id = p.turnId ?? this.turn;
            if (id) this.limitTurns.add(id);
            this.ui.limited?.(limitResetFromText(text) ?? this.limitReset ?? null);
          }
        }
        return;
      // 한도 알림입니다. 다 쓴 한도의 초기화 시각(초)을 기억합니다.
      case "account/rateLimits/updated": {
        const r = p.rateLimits ?? {};
        const full = [r.primary, r.secondary].filter(x => x && x.usedPercent >= 100 && typeof x.resetsAt === "number");
        this.limitReset = full.length ? Math.max(...full.map(x => x.resetsAt)) * 1000 : null;
        // 사용량 칸에 바로 반영합니다(limits.js). 모델 전용 한도(limitId 가 codex 가 아닌 것)는 계정 한도가 아니라 뺍니다.
        if (!r.limitId || r.limitId === "codex") this.ui.accountLimits?.(codexLimits(r));
        return;
      }
      // HERDR 한국어 판: 계획이 바뀌었습니다. 단계마다 글 · 상태(pending · inProgress · completed)를 입력 칸 위 계획 칸에 넘깁니다.
      case "turn/plan/updated":
        this.ui.plan?.((p.plan ?? []).map(s => ({ text: s.step ?? "", status: s.status === "inProgress" ? "in_progress" : s.status ?? "pending" })));
        return;
      case "thread/tokenUsage/updated": {
        // 마지막 요청이 쓴 토큰(입력 + 출력)을 모델의 문맥 창에 견줍니다.
        const u = p.tokenUsage ?? {};
        // HERDR 한국어 판: 턴 기록(turnlog.js)에 쓸 이 턴의 토큰입니다. 알림마다 last 를 더하면 같은 알림이 다시 오거나
        // 앞 턴의 알림이 늦게 올 때 부풀어, 그 턴의 첫 알림에서 (누계 - 그 요청분)을 기준으로 잡고 마지막 누계와의 차이로 셉니다.
        // 다른 턴(turnId)의 알림은 셈에서 뺍니다.
        // 누계가 줄어든 알림(늦게 다시 온 앞 알림)은 건너뜁니다. 숫자가 없는 알림은 모름으로 둡니다.
        const counted = x => typeof x?.inputTokens === "number" && typeof x?.outputTokens === "number" && typeof x?.totalTokens === "number";
        if (counted(u.total) && counted(u.last) && p.turnId && (!this.turn || p.turnId === this.turn)) {
          const keys = ["inputTokens", "cachedInputTokens", "cacheWriteInputTokens", "outputTokens", "reasoningOutputTokens"];
          if (this.turnBase?.turn !== p.turnId) this.turnBase = { turn: p.turnId, top: 0, ...Object.fromEntries(keys.map(k => [k, (u.total[k] ?? 0) - (u.last[k] ?? 0)])) };
          if (u.total.totalTokens >= this.turnBase.top) {
            this.turnBase.top = u.total.totalTokens;
            const d = k => Math.max(0, (u.total[k] ?? 0) - this.turnBase[k]);
            this.turnTokens = { input: d("inputTokens"), cached: d("cachedInputTokens"), cacheWrite: d("cacheWriteInputTokens"), output: d("outputTokens"), reasoning: d("reasoningOutputTokens") };
          }
        }
        const used = u.last?.totalTokens, max = u.modelContextWindow;
        if (typeof used === "number" && max) this.ui.context({ percent: Math.round(used / max * 100), used, max });
        return;
      }
    }
  }

  // HERDR 한국어 판: Herdr 가 에이전트에게 알리는 글을 지금 턴에 넣고(turn/steer) 화면에도 흐리게 보입니다. 턴이 없으면 넣지 않습니다.
  steerNote(text) {
    if (!text || !this.thread || !this.turn) return;
    this.ui.notice(text, "dim");
    this.call("turn/steer", { threadId: this.thread, input: [{ type: "text", text, text_elements: [] }], expectedTurnId: this.turn }).catch(() => {});
  }

  // 턴이 끝났습니다(turn/completed, 또는 하위 에이전트를 띄운 턴은 메인 스레드가 쉬는 상태가 됨).
  completeTurn(turn) {
    // HERDR 한국어 판: 목표가 걸려 있고 잘 끝난 턴은 Codex 가 곧바로 다음 턴을 엽니다(more). 도는 하위 에이전트는 그 턴이 기다리므로 그대로 둡니다.
    const more = this.finish && this.goal === "active" && turn.status === "completed";
    this.chained = more;
    for (const t of [...this.items.values(), ...(more ? [] : this.agents.values())]) if (t.status === "running") t.status = "stopped";
    this.ui.settle();
    if (turn.status === "failed") this.ui.notice(turn.error?.message ?? "The turn failed", "error");
    else if (turn.status === "interrupted") this.ui.notice("Stopped", "dim");
    this.turn = null;
    this.spawned = false;
    // codex 는 금액을 알리지 않아 시간과 토큰만 적습니다.
    const tk = this.turnTokens;
    // HERDR 한국어 판: 입력 토큰은 캐시 읽기 · 쓰기를 포함한 수라, 캐시 안 된 입력은 그 둘을 뺀 값입니다.
    this.ui.done({ ms: turn.durationMs, input: tk?.input, output: tk?.output,
      uncached: tk ? Math.max(0, tk.input - tk.cached - tk.cacheWrite) : undefined, cacheRead: tk?.cached, cacheWrite: tk?.cacheWrite, reasoning: tk?.reasoning,
      end: turn.status === "failed" ? (this.limitTurns.has(turn.id) ? "limit" : "error") : turn.status === "interrupted" ? "stopped" : "ok",
      // HERDR 한국어 판: 턴 id 가 없는 끝 알림은 늦게 오는 끝 상태(amend)를 붙일 턴이 없어 비웁니다(예전 턴에 잘못 붙지 않게).
      agentTurn: turn.id ?? null, more });
    this.turnTokens = null;
  }

  entry(id, make) {
    let t = this.items.get(id);
    if (!t) {
      // HERDR 한국어 판: Codex 항목 id 를 남깁니다. 기록을 다시 불러와도 같아, 활동 탭에서 그 답을 찾을 때 씁니다(main.js 의 revealIndex).
      t = this.ui.add({ ...make(), item: id });
      this.items.set(id, t);
    }
    return t;
  }

  // 항목 하나(명령 · 파일 변경 · 메시지 …)를 대화 항목으로 옮깁니다. 시작과 끝에 한 번씩 옵니다.
  item(item, completed, turn = null) {
    const rel = p => relative(p, this.folder);
    switch (item.type) {
      // 하위 에이전트를 띄우거나(started) 끝낸(completed) 기록입니다. 에이전트마다 한 줄을 두고, 띄울 때 고른 모델을 붙입니다.
      case "subAgentActivity": {
        const id = item.agentThreadId ?? item.id;
        let t = this.agents.get(id);
        if (!t) {
          // HERDR 한국어 판: spawn_agent 에 model 을 적지 않으면 대화의 모델을 물려받습니다(inherited, 턴 기록이 셈). 모델이 오면 풉니다.
          t = this.ui.add({ ...tool("Agent", (item.agentPath ?? "").split("/").pop() || "", ""), name: "agent", thread: id, inherited: !item.model });
          this.agents.set(id, t);
        }
        this.spawned = true;
        if (item.model) {
          t.model = this.models.find(x => x.value === item.model)?.label ?? item.model;
          t.inherited = false;
          // HERDR 한국어 판: 탐색 중인 등급인데 다음이 다른 회사면 이 턴에 알립니다(Claude 의 Agent 훅과 같은 일, 한 에이전트에 한 번).
          if (!t.noted) { t.noted = true; this.steerNote(redirectNote("codex", item.model)); }
        }
        // HERDR 한국어 판: 모델 없이 띄운 하위 에이전트가 끝나면, 등급에 맞는 모델을 적으라고 이 턴에 알립니다.
        if (item.kind === "completed" && t.inherited && !t.noted) { t.noted = true; this.steerNote(inheritedNote("spawn_agent", this.model)); }
        if (item.kind === "completed") t.status = "done";
        else if (item.kind === "interrupted") t.status = "stopped";
        return;
      }
      case "agentMessage": {
        const t = this.entry(item.id, () => ({ kind: "assistant", text: "" }));
        if (completed && item.text) t.text = item.text;
        // HERDR 한국어 판: 이 답이 든 턴 id 입니다. 그 답에서 갈래 칠 때 thread/fork 의 lastTurnId 로 넘깁니다.
        if (turn) t.at = turn;
        return;
      }
      case "plan": {
        const t = this.entry(item.id, () => ({ kind: "assistant", text: "" }));
        if (item.text) t.text = item.text;
        return;
      }
      case "reasoning": {
        const text = [...(item.summary ?? [])].join("\n\n");
        if (!text && !this.items.has(item.id)) return;
        const t = this.entry(item.id, () => ({ kind: "thinking", text: "" }));
        if (completed && text) t.text = text;
        return;
      }
      case "commandExecution": {
        const t = this.entry(item.id, () => { const [verb, target] = commandLabel(item); return tool(verb, target, fence(unwrap(item.command), "bash")); });
        // HERDR 한국어 판: Codex 가 나눠 알려 준 명령 종류(read · listFiles · search · unknown)입니다. 턴 기록이 읽기 명령을 가려내는 데 씁니다.
        if (Array.isArray(item.commandActions)) t.actions = item.commandActions.map(a => a?.type).filter(Boolean);
        if (completed) {
          if (item.aggregatedOutput) t.output = item.aggregatedOutput;
          t.status = status(item.status, item.exitCode);
        }
        return;
      }
      case "fileChange": {
        const changes = item.changes ?? [];
        const verb = changes.every(c => c.kind?.type === "add") ? "Write" : changes.every(c => c.kind?.type === "delete") ? "Delete" : "Edit";
        const t = this.entry(item.id, () => tool(verb, "", ""));
        t.verb = verb;
        t.target = changes.map(c => rel(c.path)).join(", ");
        // HERDR 한국어 판: 파일 하나를 바꾼 것이면 카드의 이름을 눌러 그 파일을 엽니다(main.js 의 openPath).
        if (changes.length === 1) t.path = changes[0].path;
        t.diffs = changes.map(c => ({ path: rel(c.path), text: c.diff ?? "" }));
        if (completed) t.status = status(item.status);
        return;
      }
      case "mcpToolCall": {
        const t = this.entry(item.id, () => tool("Tool", `${item.server}.${item.tool}`, item.arguments ? fence(JSON.stringify(item.arguments, null, 2), "json") : ""));
        if (completed) {
          t.output = item.error?.message ?? (item.result?.content ?? []).filter(c => c.type === "text").map(c => c.text).join("\n");
          t.status = item.error ? "error" : "done";
        }
        return;
      }
      case "webSearch": {
        const t = this.entry(item.id, () => tool("Web search", item.query ?? "", ""));
        if (item.query) t.target = item.query;
        if (completed) t.status = "done";
        return;
      }
      case "contextCompaction":
        if (completed) this.ui.notice("Compacted the conversation", "dim");
        return;
    }
  }

  // 서버가 묻는 것입니다. 명령 · 파일 변경 승인만 받고, 나머지는 못 한다고 답합니다.
  request(m) {
    const p = m.params ?? {};
    if (m.method !== "item/commandExecution/requestApproval" && m.method !== "item/fileChange/requestApproval") {
      this.write({ id: m.id, error: { code: -32601, message: `Herdr chat does not handle ${m.method}` } });
      return;
    }
    const command = m.method.startsWith("item/commandExecution");
    const t = this.items.get(p.itemId) ?? this.entry(p.itemId, () => command
      ? tool("Run", firstLine(unwrap(p.command)), fence(unwrap(p.command ?? ""), "bash"))
      : tool("Edit", p.grantRoot ? relative(p.grantRoot, this.folder) : "", ""));
    // 영구 규칙을 더하는 결정(…Amendment)은 버튼으로 두지 않습니다.
    const offered = (p.availableDecisions ?? ["accept", "acceptForSession", "decline", "cancel"]).filter(d => typeof d === "string");
    const decide = { allow: "accept", session: "acceptForSession", deny: offered.includes("decline") ? "decline" : "cancel" };
    // HERDR 한국어 판: hc 의 샌드박스 밖 실행은 Codex 가 "이번 대화 동안" 을 주지 않아 명령마다 묻습니다.
    // hc 만으로 된 명령이면 Herdr 가 그 단추를 붙이고, 고른 대화에서는 다음 hc 명령을 묻지 않고 허용합니다(앱을 다시 켜면 다시 묻습니다).
    const hcSession = command && !offered.includes("acceptForSession") && onlyHc(unwrap(p.command));
    if (hcSession && this.hcAllowed) {
      this.write({ id: m.id, result: { decision: "accept" } });
      return;
    }
    const choices = ["allow", ...(offered.includes("acceptForSession") || hcSession ? ["session"] : []), "deny"];
    const label = hcSession ? "Allow hc for this conversation" : "Allow for this conversation";
    // 중계 터미널에서 답하면(answered) 이 카드를 찾아 닫습니다.
    (this.asked ??= new Map()).set(String(m.id), t);
    this.ui.ask(t, choices, p.reason ?? "", label, choice => {
      if (hcSession && choice === "session") this.hcAllowed = true;
      this.write({ id: m.id, result: { decision: hcSession && choice === "session" ? "accept" : decide[choice] } });
    });
  }

  async history() {
    if (this.pid === null) return [];
    await this.ready;
    const r = await this.call("thread/list", { cwd: this.folder, limit: 30 });
    return (r.data ?? []).map(x => ({ id: x.id, at: x.updatedAt ?? x.createdAt, title: firstLine(x.name || x.preview || x.id, 80) }));
  }

  // fork 면 이어 가지 않고 같은 기록의 새 스레드(thread/fork)를 엽니다(대화 목록의 복제).
  async resume(id, cx, fork = false, at = null) {
    if (fork) {
      this.forkFrom = id;
      this.forkAt = at;
      if (this.pid === null) await this.start(cx, null);
      else {
        await this.ready;
        await this.open(null);
      }
      return this.read(this.thread);
    }
    if (this.pid === null) return this.start(cx, id).then(() => this.read(id));
    await this.ready;
    const r = await this.call("thread/resume", { threadId: id, cwd: this.folder, approvalPolicy: this.rules.policy, sandbox: this.rules.sandbox, ...(this.model ? { model: this.model } : {}), ...this.guide() });
    this.thread = r.thread?.id ?? id;
    this.effort(r);
    this.load(r.thread?.turns ?? []);
    this.defaults();
    this.ui.relayed(this.saved());
  }

  // HERDR 한국어 판: 하위 에이전트 기록의 단계입니다: [{ kind: "tool" | "text", text }]. 하위 스레드를 thread/read 로 읽습니다.
  async subagentLog(t) {
    if (!t.thread) return null;
    const r = await this.call("thread/read", { threadId: t.thread, includeTurns: true }).catch(() => null);
    const steps = [];
    for (const turn of r?.thread?.turns ?? []) {
      for (const it of turn.items ?? []) {
        if (it.type === "agentMessage" && it.text) steps.push({ kind: "text", text: it.text });
        else if (it.type === "commandExecution") steps.push({ kind: "tool", text: commandLabel(it).join(" ") });
        else if (it.type === "fileChange") steps.push({ kind: "tool", text: `Edit ${(it.changes ?? []).map(c => c.path).join(", ")}` });
        else if (it.type === "mcpToolCall") steps.push({ kind: "tool", text: `${it.server ?? ""}.${it.tool ?? ""}` });
        else if (it.type === "webSearch") steps.push({ kind: "tool", text: `Search ${it.query ?? ""}` });
      }
    }
    return steps.slice(-80);
  }

  async read(id) {
    const r = await this.call("thread/read", { threadId: id, includeTurns: true });
    this.load(r.thread?.turns ?? []);
  }

  // 지난 턴의 항목을 대화 항목으로 되살립니다. live 면 끝나지 않은 항목을 작업 중으로 둡니다.
  load(turns, live = false) {
    this.items = new Map();
    this.agents = new Map();
    for (const turn of turns) {
      for (const item of turn.items ?? []) {
        if (item.type === "userMessage") {
          const text = (item.content ?? []).filter(c => c.type === "text").map(c => c.text).join("\n");
          const images = (item.content ?? []).filter(c => c.type === "localImage").map(c => c.path);
          const pictures = (item.content ?? []).filter(c => c.type === "image").length;
          if (text || images.length || pictures) this.ui.add({ kind: "user", text, images, pictures });
        } else {
          this.item(item, true, turn.id);
        }
      }
    }
    for (const t of [...this.items.values(), ...this.agents.values()]) {
      if (t.status === "running" && !live) t.status = "done";
      t.open = false;
    }
  }
}

// HERDR 한국어 판: 다른 에이전트가 hc send 로 보낸 글이나 맡긴 일의 알림인지 봅니다. 사람의 부탁이 아니라 목표로 삼지 않습니다.
export const fromAgent = text => /^\s*<hc[ >]/.test(String(text ?? ""));

// HERDR 한국어 판: 명령 줄에 보일 [하는 일, 글]입니다. Codex 는 Claude · Antigravity 와 달리 명령의 설명을 보내지 않습니다.
// 대신 읽기 · 찾기만 하는 명령은 나눠서 알려 주므로(commandActions) 파일 이름 · 찾는 말로 보이고, 하나라도 모르는 명령이 섞이면 명령 그대로 보입니다.
// 폰이 쓰는 src/chat_host.rs 의 codex_label 과 같은 규칙입니다.
export function commandLabel(item) {
  const raw = ["Run", firstLine(unwrap(item.command ?? ""))];
  const actions = Array.isArray(item.commandActions) ? item.commandActions : [];
  if (!actions.length || !actions.every(a => ["read", "search", "listFiles"].includes(a?.type))) return raw;
  const of = type => actions.filter(a => a.type === type), once = list => [...new Set(list.filter(Boolean))];
  const reads = once(of("read").map(a => a.name)), finds = once(of("search").map(a => (a.query ? [`"${a.query}"`, a.path].filter(Boolean).join(" ") : a.path)));
  const lists = once(of("listFiles").map(a => a.path));
  if (reads.length) return ["Read", [reads.join(", "), ...finds].join(" · ")];
  if (finds.length) return ["Search", finds.join(" · ")];
  return lists.length ? ["Find files", lists.join(", ")] : raw;
}

function tool(verb, target, detail) {
  return { kind: "tool", verb, target, detail, output: "", status: "running" };
}

// HERDR 한국어 판: hc 만으로 된 명령인지 봅니다. && · ; 로 이은 조각이 모두 hc 로 시작해야 하고,
// 명령 치환($( ) · 백틱) · 리다이렉트 · 파이프 · 백그라운드(&) · 줄바꿈 · 따옴표 밖 역슬래시가 있으면 아닙니다(따옴표 안의 글은 인자로 봅니다).
export function onlyHc(command) {
  const s = (command ?? "").trim();
  if (!s || /`|\$\(/.test(s)) return false;
  let bare = "", quote = null;
  for (const ch of s) {
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      bare += " _ ";
      continue;
    }
    bare += ch;
  }
  if (quote || /[<>|\n\\&]/.test(bare.replace(/&&/g, " "))) return false;
  return bare.split(/&&|;/).every(part => /^\s*hc(\s|$)/.test(part));
}

// codex 는 명령을 /bin/zsh -lc "…" 로 감싸 보냅니다. 보일 때는 안쪽 명령만 씁니다.
function unwrap(command) {
  const m = /^\S*\/(?:ba|z)?sh -lc (["'])([\s\S]*)\1$/.exec(command ?? "");
  return m ? m[2].replace(/\\(["\\$`])/g, "$1") : (command ?? "");
}

function status(s, code) {
  if (s === "declined") return "denied";
  if (s === "failed") return "error";
  if (s === "completed") return code === undefined || code === null || code === 0 ? "done" : "error";
  return "running";
}
