// HERDR 한국어 판: Claude Code 를 stream-json 으로 띄워 대화 탭(main.js)의 항목으로 옮깁니다.
// claude -p --input-format stream-json --output-format stream-json 이 주고받는 줄 형식을 따릅니다.
// 승인은 --permission-prompt-tool stdio 로 control_request(can_use_tool)가 와서 대화 탭이 답합니다.
// claude 는 코어 터미널의 중계(relay.js)에서 돌고, 이 파일은 중계 소켓으로 같은 줄을 주고받습니다.
import { startProcess, writeProcess, readProcess, processErrors, stopProcess, exec, home, listDir, readLines, readTextFile, settings, translate } from "herdr";
import { fence, relative, firstLine, diff, language, limitResetFromText, looksLimited, TITLE_LINES, queuedPrompt, sentByHerdr } from "./common.js";
import { launch, connect, end, moving, relayError, helloLine, chatHooks } from "./relay.js";
import { freshModel, hcGuide } from "./roster.js";
import { splitEnv, withAccount, activeAccount } from "./accounts.js";
import { koReason } from "./reasons.js";
import { olderVersion, savedEffort, carriedEffort } from "./carry.js";

// 권한 모드입니다. 이름 · 설명은 VS Code 확장의 모드 메뉴를 따릅니다. default 는 CLI 에 넘기지 않습니다(claude 의 기본값).
// bypassPermissions 는 --dangerously-skip-permissions 로 띄운 세션에서만 바꿀 수 있어 넣지 않습니다.
const MODES = [
  { value: "default", label: "Manual", description: "Asks before edits and most commands" },
  { value: "acceptEdits", label: "Accept edits", description: "Edits and deletes project files without asking" },
  { value: "plan", label: "Plan mode", description: "Explores and presents a plan before editing" },
  { value: "auto", label: "Auto", description: "Runs what it judges lower-risk, blocks the rest, rarely asks" },
];

// 생각 수준(effortLevel) 이름입니다. VS Code 확장이 쓰는 이름을 따릅니다.
const EFFORTS = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };

export class Claude {
  constructor(folder, ui) {
    this.folder = folder;
    this.ui = ui;
    this.name = "Claude";
    this.kind = "claude";
    this.icon = "icons/claude.svg";
    this.modes = MODES;
    this.mode = "default";
    this.models = [{ value: "default", label: "Default model" }];
    this.model = "default";
    // claude 가 알린, 지금 실제로 쓰는 모델 id 입니다(claude-opus-5-5 등). 기본 모델(Default)은 계정 · 상황에 따라 바뀝니다.
    this.activeModel = null;
    // 생각 수준입니다. effortLevel 은 사용자가 고른 값(null 은 설정 파일대로), shownEffort 는 claude 가 지금 쓰는 값입니다.
    this.effortLevel = null;
    this.shownEffort = null;
    // HERDR 한국어 판: 앱이 claude 에 넘긴 수준입니다(carry, 넘긴 적이 없으면 null). 사용자가 고른 값이 아니라서 effortLevel 과 나눕니다.
    this.carried = null;
    // claude 가 알린 금액 누계(total_cost_usd)입니다. 턴마다 이 값과의 차이를 그 턴의 금액으로 씁니다.
    this.costTotal = 0;
    // 중계 소켓(또는 중계 없이 띄운 claude)의 id 입니다. writeProcess · readProcess 로 씁니다.
    this.pid = null;
    // 중계 터미널 { name, sock, kind } 와 그 주소(t7)입니다.
    this.relay = null;
    this.terminal = null;
    this.session = null;
    // HERDR 한국어 판: 지금 계정으로 뜬 때(ms)입니다. 그 뒤에 사람이 다른 계정을 골랐으면 옮깁니다(accounts.js 의 shouldMove).
    this.accountAt = null;
    this.seq = 0;
    this.waiting = new Map();
    this.tools = new Map();
    this.blocks = new Map();
  }

  // relayed: 중계(코어 터미널)에서 띄울 때입니다. 그때만 hc 안내를 붙입니다.
  args(resume, relayed = false, fork = false, at = null) {
    const args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
      "--include-partial-messages", "--permission-prompts", "host", "--permission-prompt-tool", "stdio"];
    if (relayed) args.push("--append-system-prompt", hcGuide("claude"));
    // HERDR 한국어 판: 하위 에이전트 모델 고르기 · 맡긴 결과 적기를 지키게 하는 훅입니다(relay.js 의 chatHooks). 바로 띄울 때도 같습니다.
    // Stop 훅은 이번에 띄운 뒤의 기록만 봅니다(이어 연 긴 대화의 옛 맡김으로 되돌리지 않게).
    args.push("--settings", chatHooks(new Date().toISOString()));
    if (this.model !== "default") args.push("--model", this.model);
    if (this.mode !== "default") args.push("--permission-mode", this.mode);
    if (this.effortLevel) args.push("--effort", this.effortLevel);
    if (resume) args.push("--resume", resume);
    // HERDR 한국어 판: 복제는 같은 기록으로 새 세션 id 를 만듭니다(claude --fork-session). 새 id 는 첫 질문 때 init 이 알립니다.
    if (resume && fork) args.push("--fork-session");
    // 답에서 갈래 칠 때는 그 답(기록 줄 uuid)까지만 이어 갑니다(Claude 숨은 옵션, Orca 와 같은 방식).
    if (resume && fork && at) args.push("--resume-session-at", at);
    return args;
  }

  // 새 중계를 띄워 붙습니다. resume 이 있으면 그 세션을 이어 갑니다.
  async start(cx, resume = null) {
    this.end();
    // 복제로 띄울 때는 원래 세션 id 를 내 것으로 두지 않습니다(새 id 는 init 이 알림). 복제는 이번 한 번만입니다.
    const fork = Boolean(this.forkNext);
    const at = this.forkAt ?? null;
    this.forkNext = false;
    this.forkAt = null;
    this.session = fork ? null : resume;
    this.carried = null;
    // 새 프로세스는 금액 누계를 0 부터 셉니다. 앞 계정의 한도 시각도 버립니다.
    this.costTotal = 0;
    this.limitReset = undefined;
    // HERDR 한국어 판: 새 대화인데 기본 모델을 설정 › 모델에서 뺐으면 다른 모델로 시작합니다. 이어 여는 대화는 쓰던 대로 둡니다.
    if (!resume && this.model === "default") this.model = freshModel("claude") ?? "default";
    const token = this.token = {};
    let relay = null;
    try {
      // HERDR 한국어 판: 지금 계정(accounts.js)의 설정 폴더로 띄웁니다. 한도 때 다음 계정으로 옮기는 데 씁니다.
      this.account = activeAccount("claude");
      this.accountAt = Date.now();
      relay = await launch("claude", withAccount("claude", ["claude", ...this.args(resume, true, fork, at)], this.account), this.folder);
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
        return await this.attach(cx, relay, false);
      } catch (e) {
        // HERDR 한국어 판: 중계가 소켓을 열지 못했거나 인사하지 않았으면 중계를 끝내고 아래에서 바로 띄웁니다.
        if (!e?.relay) throw e;
        end(relay.name);
        // 그사이 새로 시작했으면(다른 대화를 엶) 그쪽 상태를 건드리지 않습니다.
        if (token !== this.token) return;
        this.relay = null;
        this.ui.relayed(this.saved());
        this.ui.notice(`No terminal address: ${e.message}`, "dim");
      }
    }
    // 중계를 못 띄우면 claude 를 바로 띄웁니다(다른 에이전트가 이 대화에 보낼 수 없습니다).
    const proc = splitEnv(withAccount("claude", ["claude", ...this.args(resume, false, fork, at)], this.account));
    this.pid = startProcess(proc.command, proc.args, { cwd: this.folder, env: proc.env });
    cx.spawn(async cx => this.pump(this.pid, cx));
    return this.initialize(null);
  }

  // HERDR 한국어 판: 중계는 그대로 두고 그 안의 claude 만 지금 계정으로 바꿔 띄웁니다(계정을 옮길 때, src/chat_host.rs 의 swap).
  // 터미널 주소가 그대로라, 이 대화가 hc 로 맡긴 일도 계속 돌고 다른 대화가 보내던 주소도 바뀌지 않습니다.
  // 돌려주는 값: true 는 바뀜(이어서 rejoin 을 부름), "busy" 는 중계 쪽에서 턴이 막 시작됨, null 은 그사이 다른 대화를 열었거나 닫음,
  // false 는 못 바꿈(옛 중계 · 오류)입니다. false 면 부르는 쪽이 중계까지 끝내고 새로 띄웁니다(main.js).
  async swap(cx) {
    if (this.pid === null || !this.relay?.caps?.includes("swap")) return false;
    const token = this.token = {}, account = activeAccount("claude");
    const done = new Promise(resolve => {
      this.swapDone = resolve;
      cx.sleep(20000).then(() => resolve(false), () => {});
    });
    // 계정(tag)은 중계가 바꾼 뒤에 돌려주는 것을 적습니다(placed). 바꾸는 사이 앱을 끄거나 거절당해도 실제 계정과 어긋나지 않습니다.
    writeProcess(this.pid, JSON.stringify({ herdr: "swap", argv: withAccount("claude", ["claude", ...this.args(this.session, true)], account), tag: { account, accountAt: Date.now() } }));
    const swapped = await done;
    this.swapDone = null;
    return token === this.token ? swapped : null;
  }

  // 중계가 알린 지금 계정입니다(hello · swapped 의 tag). 한 번도 바꾸지 않은 중계와 옛 중계는 알리지 않아, 띄울 때 남긴 값을 씁니다.
  // 같은 계정이면 늦은 시각을 둡니다. 그 뒤에 지금 계정에 남기를 골랐을 수 있습니다(main.js 의 keepAccount).
  placed(tag) {
    if (!tag) return;
    const same = (this.account ?? null) === (tag.account ?? null);
    this.account = tag.account ?? null;
    this.accountAt = same ? Math.max(this.accountAt ?? 0, tag.accountAt ?? 0) : tag.accountAt;
  }

  // 중계 안의 claude 가 바뀌었습니다. 앞 claude 에 보낸 요청의 답은 오지 않고, 새 claude 는 금액 누계를 0 부터 셉니다.
  replaced(tag) {
    this.placed(tag);
    for (const w of this.waiting.values()) w.reject(new Error("stopped"));
    this.waiting.clear();
    this.turning = false;
    this.interrupting = false;
    this.owed = false;
    this.silentRename = false;
    this.carried = null;
    this.costTotal = 0;
    this.limitReset = undefined;
    this.ui.relayed(this.saved());
  }

  // swap 으로 바뀐 claude 와 다시 맞춥니다. 지난 글은 기록에서 다시 그립니다(부르는 쪽이 화면을 비운 뒤).
  async rejoin() {
    if (this.session) await this.load(this.session).catch(e => this.ui.notice(`history: ${e?.message ?? e}`, "error"));
    return this.initialize(null);
  }

  // 돌고 있는 중계에 붙습니다. 다시 붙을 때(again)는 중계가 기억한 initialize 답과 지난 글을 씁니다.
  async attach(cx, relay, again) {
    this.relay = relay;
    // HERDR 한국어 판: 다시 붙을 때는 띄울 때 남긴 계정 칸을 되살립니다(saved 의 account).
    if (again && relay && "account" in relay) this.account = relay.account;
    if (again) this.accountAt = relay?.accountAt ?? null;
    if (again) this.carried = relay?.carried ?? null;
    const pid = await connect(relay, cx);
    this.pid = pid;
    // 첫 줄은 중계의 인사(hello)입니다. 지난 글을 먼저 그린 뒤에 그다음 줄을 읽습니다.
    let hello = null;
    try { hello = JSON.parse(await helloLine(pid, cx) ?? "null")?.herdr_host ?? null; } catch { /* 아래에서 다룹니다 */ }
    if (hello?.type !== "hello") {
      stopProcess(pid);
      this.pid = null;
      throw relayError("the chat relay did not answer");
    }
    // HERDR 한국어 판: 중계가 알아듣는 터미널 명령(caps: allow · answer · lang)을 저장해 둡니다(chat.relays). 옛 중계는 없어서, 브라우저로 보기가 그 대화의 허용 · 답을 막고 안내합니다.
    this.relay = { ...relay, caps: Array.isArray(hello.caps) ? hello.caps : [] };
    // 이어 연 claude 는 첫 질문 전까지 세션 id 를 알리지 않아, 중계가 모를 때는 저장해 둔 id 를 씁니다.
    if (again && relay.session) this.session = relay.session;
    this.host(hello);
    if (again && this.session && !this.ui.entries.length) {
      await this.load(this.session, this.turning).catch(e => this.ui.notice(`history: ${e?.message ?? e}`, "error"));
    }
    cx.spawn(async cx => this.pump(pid, cx));
    return this.initialize(again ? hello.init?.response?.response : null);
  }

  // 모델 목록 · 권한 모드를 받습니다. 다시 붙을 때는 중계가 기억한 답(cached)을 씁니다.
  async initialize(cached) {
    try {
      const r = cached ?? await this.request({ subtype: "initialize" });
      // 기본 모델 이름은 번역표에 맞게 "Default model" 로 씁니다(설명 칸에 실제 모델이 나옵니다).
      const models = (r.models ?? []).map(m => ({ value: m.value, label: m.value === "default" ? "Default model" : m.displayName ?? m.value, description: m.description ?? "", efforts: m.supportedEffortLevels ?? [], resolved: m.resolvedModel ?? null }));
      if (models.length) this.models = models;
      // HERDR 한국어 판: 입력 칸의 / 목록에 쓸 명령 · 스킬입니다(이름 · 설명 · 인자 힌트).
      this.commands = (r.commands ?? []).map(c => ({ name: c.name, description: c.description ?? "", hint: c.argumentHint ?? "", prefix: "/" }));
      if (r.current_permission_mode && !cached) this.mode = r.current_permission_mode;
    } catch (e) {
      // "stopped" 는 기다리는 사이 탭을 닫았거나 claude 를 바꾼 것이라 오류가 아닙니다.
      if (e?.message !== "stopped") this.ui.notice(`initialize: ${e?.message ?? e}`, "error");
    }
    // HERDR 한국어 판: 새로 띄웠을 때는 모델 · 추론 수준을 맞춘 뒤에 첫 글을 받습니다(첫 턴부터 그 값으로 돌게).
    if (cached) this.effortLater();
    else await this.effortLater();
    this.ui.ready();
    this.contextLater();
  }

  // 지금 모델이 고를 수 있는 생각 수준입니다(모델 메뉴의 추론 수준 줄).
  get efforts() {
    return (this.models.find(m => m.value === this.model)?.efforts ?? []).map(value => ({ value, label: EFFORTS[value] ?? value }));
  }

  // 지금 쓰는 생각 수준입니다(get_settings 의 applied.effort, 모델을 부르지 않습니다). 못 읽으면 설정 파일을 읽습니다.
  effortLater() {
    if (this.pid === null) return this.effortFromFiles();
    return this.request({ subtype: "get_settings" }).then(r => this.carry(r)).then(r => {
      // 지금 실제로 쓰는 모델도 같은 답에 있습니다(프로젝트 설정까지 반영, 첫 턴 전의 모델 단추).
      if (r?.applied?.model) this.activeModel = r.applied.model;
      const level = r?.applied?.effort ?? r?.effective?.effortLevel ?? null;
      if (!level) return this.effortFromFiles();
      this.shownEffort = level;
      this.ui.effort(EFFORTS[level] ?? level);
      if (this.cx) this.ui.changed(this.cx);
    }, () => this.effortFromFiles());
  }

  // HERDR 한국어 판: 새 버전이 나온 뒤에도 쓰던 대로 이어 갑니다(carry.js). r 은 get_settings 의 답이고, 바꿨으면 다시 읽은 답을 돌려줍니다.
  async carry(r) {
    try {
      // 기본 모델로 둔 대화를 CLI 가 옛 버전에 묶어 두었으면 지금 기본 모델로 올립니다. 설정 파일에 모델을 정해 두었으면 그대로 둡니다.
      const target = this.models.find(m => m.value === "default")?.resolved;
      if (this.model === "default" && !r?.effective?.model && olderVersion(r?.applied?.model, target)) {
        // 도는 턴의 모델은 바꾸지 않고, 그 턴이 끝나면 올립니다(finish).
        if (this.turning) this.raiseLater = true;
        else {
          const from = r.applied.model;
          await this.request({ subtype: "set_model", model: "default" });
          r = await this.request({ subtype: "get_settings" });
          this.ui.notice(`Moved this chat to the new default model: ${modelName(from)} → ${modelName(r?.applied?.model ?? target)}`, "dim");
        }
      }
      // 이 대화에서 고른 수준이 없으면, 저장된 수준이 없는 새 버전에 앞 버전의 수준을 물려줍니다.
      // 한 번 넘긴 수준은 모델을 바꿔도 남고, null 로 거두면 CLI 가 저장된 수준 대신 모델 기본값을 씁니다. 그래서 바꾼 모델의 저장된 수준을 직접 넘깁니다.
      if (this.effortLevel) return r;
      const model = r?.applied?.model;
      const all = r?.effective?.modelSettings;
      const inherited = carriedEffort(all, model, this.models.find(m => m.resolved === model)?.efforts);
      if (inherited === null && this.carried === null) return r;
      const want = inherited ?? savedEffort(all, model);
      if (want !== r?.applied?.effort) {
        await this.request({ subtype: "apply_flag_settings", settings: { effortLevel: want } });
        r = await this.request({ subtype: "get_settings" });
      }
      if (this.carried !== want) {
        this.carried = want;
        this.ui.relayed(this.saved());
      }
    } catch (e) {
      // 탭을 닫아 끊긴 요청은 알리지 않습니다.
      if (this.pid !== null) this.ui.notice(`model: ${e?.message ?? e}`, "error");
    }
    return r;
  }

  // 설정 파일의 effortLevel 입니다(뒤에 읽은 파일이 이깁니다).
  effortFromFiles() {
    const files = [`${home()}/.claude/settings.json`, `${this.folder}/.claude/settings.json`, `${this.folder}/.claude/settings.local.json`];
    Promise.all(files.map(f => readTextFile(f).catch(() => null))).then(texts => {
      let level = null;
      for (const text of texts) {
        try { level = JSON.parse(text ?? "{}").effortLevel ?? level; } catch { /* 깨진 설정 파일은 건너뜁니다 */ }
      }
      this.shownEffort = this.effortLevel ?? level;
      this.ui.effort(this.shownEffort ? EFFORTS[this.shownEffort] ?? this.shownEffort : null);
      if (this.cx) this.ui.changed(this.cx);
    }, () => {});
  }

  // 문맥 사용량(get_context_usage)입니다. 모델을 부르지 않습니다.
  contextLater() {
    if (this.pid === null) return;
    this.request({ subtype: "get_context_usage" }).then(r => {
      if (typeof r.percentage !== "number") return;
      this.ui.context({ percent: r.percentage, used: r.totalTokens ?? null, max: r.maxTokens ?? null });
      if (this.cx) this.ui.changed(this.cx);
    }, () => {});
  }

  // 도는 작업(백그라운드 명령 · 하위 에이전트)을 멈춥니다.
  stopTask(id) {
    this.request({ subtype: "stop_task", task_id: id }).catch(e => this.ui.notice(`stop_task: ${e?.message ?? e}`, "error"));
  }

  // 대화 탭에 다시 붙을 때 쓰는 값입니다(main.js 가 창 id 와 함께 둡니다).
  // HERDR 한국어 판: account 는 이 대화가 실제로 쓰는 계정 칸입니다(한도 때 다음 계정으로 옮기면 바뀜). 계정 메뉴가 쓰는 칸을 지우지 않게 봅니다.
  // 이 기록 전에 띄운 중계는 모르므로 넣지 않습니다.
  saved() {
    return this.relay ? { ...this.relay, session: this.session, model: this.model, mode: this.mode, effort: this.effortLevel, carried: this.carried, costTotal: this.costTotal, ...(this.account !== undefined ? { account: this.account } : {}), ...(this.accountAt ? { accountAt: this.accountAt } : {}) } : null;
  }

  // 소켓만 닫습니다. 중계와 claude 는 계속 돕니다(앱을 끌 때).
  detach() {
    if (this.pid !== null) stopProcess(this.pid);
    this.pid = null;
    this.swapDone?.(null);
    for (const w of this.waiting.values()) w.reject(new Error("stopped"));
    this.waiting.clear();
  }

  // 중계와 claude 를 끝냅니다(탭을 닫거나 다른 대화로 바꿀 때).
  end() {
    this.token = null;
    this.detach();
    if (this.relay) end(this.relay.name);
    this.relay = null;
    this.terminal = null;
    this.turning = false;
    this.interrupting = false;
    this.owed = false;
    this.silentRename = false;
  }

  async pump(pid, cx) {
    for (;;) {
      const line = await readProcess(pid);
      if (line === null || pid !== this.pid) break;
      this.cx = cx;
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      // 시간 한도에 걸려 끊기면 catch 도 돌지 않고 이 반복이 통째로 끝납니다. 표시가 남아 있으면 main.js 가 다시 읽게 합니다(revive).
      this.handling = true;
      try {
        if (m.herdr_host) this.host(m.herdr_host);
        else this.handle(m);
      } catch (e) { this.ui.notice(String(e?.message ?? e), "error"); }
      this.ui.changed(cx);
      this.handling = false;
    }
    if (pid !== this.pid) return;
    // 계정을 옮기려고 claude 를 바꾸다 중계가 끝났습니다. 부르는 쪽이 중계부터 새로 띄웁니다(swap).
    if (this.swapDone && !moving(this.ui.pane)) return this.swapDone(false);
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

  // 중계가 보낸 줄입니다: 인사 · 다른 에이전트가 넣은 글 · claude 가 끝남.
  host(h) {
    switch (h.type) {
      case "hello":
        this.terminal = h.terminal ?? null;
        if (h.session) this.session = h.session;
        this.placed(h.tag);
        this.turning = h.state === "working" || h.state === "blocked";
        // 이어 연 claude 의 빈 턴(finish) 도중에 붙었으면 기다릴 답이 없습니다. 옛 중계는 알리지 않아 턴이 있으면 있는 것으로 봅니다.
        this.owed = this.turning && h.owed !== false;
        this.ui.attached(this.turning);
        return;
      case "input":
        this.owed = true;
        this.turning = true;
        this.interrupting = false;
        this.ui.received(h.text ?? "");
        return;
      case "interrupt":
        this.interrupting = true;
        return;
      case "exited":
        this.exitErrors = h.stderr ?? "";
        return;
      // HERDR 한국어 판: 계정을 옮기려고 중계 안의 claude 를 바꾼 결과입니다(swap). 바꾸는 사이 탭을 다른 창 옆으로 옮겼으면 기다리는 쪽이 없어 여기서 다시 맞춥니다.
      case "swapped":
        this.replaced(h.tag);
        if (this.swapDone) this.swapDone(true);
        else this.initialize(null);
        return;
      case "swap_failed":
        this.swapDone?.(h.busy ? "busy" : false);
        return;
      // HERDR 한국어 판: 일하는 중에 중계 터미널(폰 · hc send)로 온 글입니다. 턴이 끝나면 들어가고, 그때까지 대기 중으로 보입니다.
      case "queued":
        this.ui.queuedElsewhere?.(h.text ?? "");
        return;
      case "answered": {
        // HERDR 한국어 판: 중계 터미널(폰 · hc send 의 /허용 · /거부)이 이 승인에 답했습니다. 카드를 답한 상태로 닫습니다.
        const t = this.asked?.get(String(h.id));
        this.asked?.delete(String(h.id));
        // 질문 양식은 받은 답(answers, 넘겼으면 null)으로 닫습니다(브라우저로 보기 · hc send 의 /답).
        if (t?.form) this.ui.formAnsweredElsewhere?.(t, h.answers ?? null);
        else if (t) this.ui.answeredElsewhere?.(t, Boolean(h.allow));
        return;
      }
    }
  }

  write(message) {
    return this.pid !== null && writeProcess(this.pid, JSON.stringify(message));
  }

  request(body) {
    const id = `herdr-${++this.seq}`;
    return new Promise((resolve, reject) => {
      if (!this.write({ type: "control_request", request_id: id, request: body })) return reject(new Error("claude is not running"));
      this.waiting.set(id, { resolve, reject });
    });
  }

  reply(id, response) {
    this.write({ type: "control_response", response: { subtype: "success", request_id: id, response } });
  }

  // 일하는 중에 보내도 됩니다. claude 가 그 턴에 넣거나, 턴이 끝난 뒤 새 턴으로 처리합니다(system init 이 다시 옵니다).
  // 붙인 파일 · 폴더는 글 앞에 @경로 로 적습니다. claude 가 그 파일을 읽어 함께 봅니다(빈칸이 든 경로는 @"경로").
  // HERDR 한국어 판: into 는 지금 턴에만 넣을 글(맡긴 일의 알림)입니다. 턴이 막 끝났으면 false 를 돌려줍니다.
  async send(text, cx, images = [], files = [], into = false) {
    if (into && !this.midTurn) return false;
    if (this.pid === null) await this.start(cx, this.session);
    this.owed = true;
    this.turning = true;
    this.interrupting = false;
    const mentions = files.map(f => (/\s/.test(f.path) ? `@"${f.path}"` : `@${f.path}`)).join(" ");
    if (mentions) text = text ? `${mentions}\n\n${text}` : mentions;
    const pictures = images.map(i => ({ type: "image", source: { type: "base64", media_type: i.mediaType, data: i.data } }));
    const content = pictures.length ? [...pictures, ...(text ? [{ type: "text", text }] : [])] : text;
    const wrote = this.write({ type: "user", message: { role: "user", content } });
    if (into && wrote === false) return false;
  }

  // HERDR 한국어 판: 지금 글을 넣을 수 있는 턴이 돌고 있는지입니다(main.js 의 takesNotes).
  get midTurn() {
    return this.pid !== null && this.turning;
  }

  // HERDR 한국어 판: 대화 목록에서 이름을 바꾸면 도는 claude 에도 /rename 으로 알립니다.
  // 기록 파일에만 쓰면 claude 가 들고 있는 옛 이름을 턴마다 다시 써서(세션 머리 정보 custom-title) 이름이 되돌아갑니다.
  // 일하는 중이면 턴이 끝난 뒤, 앞의 /rename 이 아직 끝나지 않았으면 그 결과 뒤에 보냅니다(마지막 이름만).
  // /rename 은 모델을 부르지 않고, 그 합성 답 · 결과는 대화와 턴 기록에 넣지 않습니다.
  renameLive(name) {
    const clean = String(name ?? "").replace(/\s+/g, " ").trim();
    if (this.pid === null || !clean) return;
    if (this.turning || this.silentRename) { this.pendingRename = clean; return; }
    this.pendingRename = null;
    this.silentRename = true;
    this.write({ type: "user", message: { role: "user", content: `/rename ${clean}` } });
  }

  // 쉬고 있을 때 보낸 중단은 다음 턴을 끊으므로, 응답 중일 때만 보냅니다.
  interrupt() {
    if (!this.turning || this.interrupting) return;
    this.interrupting = true;
    this.request({ subtype: "interrupt" }).catch(e => this.ui.notice(`interrupt: ${e.message ?? e}`, "error"));
  }

  // HERDR 한국어 판: 지금 실제로 도는 모델의 메뉴 항목 값입니다(메뉴의 ✓ · 입력 아래 모델 단추).
  // 고른 항목(기본 모델 등)이 가리키는 판과 실제 판이 다르면(이어 연 대화를 CLI 가 옛 판에 붙잡아 둔 때) 실제 판을 가리키는 항목
  // (「Opus 5.5 · Newer version available」 등)을 고릅니다. 그런 항목이 없거나 실제 판을 아직 모르면 고른 항목입니다.
  get runningModel() {
    const bare = id => String(id ?? "").replace(/\[[^\]]*\]$/, "");
    const chosen = this.models.find(m => m.value === this.model);
    const active = bare(this.activeModel);
    if (!active || !chosen?.resolved || bare(chosen.resolved) === active) return this.model;
    return this.models.find(m => m !== chosen && (bare(m.resolved) === active || bare(m.value) === active))?.value ?? this.model;
  }

  // 입력 아래 모델 단추의 글자입니다. 고른 모델 이름 뒤에 지금 실제로 쓰는 모델을 붙입니다(기본 모델(Default) · Opus 5.5).
  // 첫 턴 전에는 initialize 가 알린 resolvedModel 을 씁니다. 고른 이름이 실제 이름으로 시작하면 실제 이름만 씁니다.
  get modelLabel() {
    const chosen = this.models.find(m => m.value === this.runningModel);
    const label = chosen?.label ?? this.model;
    const active = modelName(this.activeModel ?? chosen?.resolved);
    if (!active) return label;
    return active.startsWith(label) ? active : `${label} · ${active}`;
  }

  // 모델마다 생각 수준 기본값이 달라, 바꾼 뒤 지금 쓰는 수준을 다시 읽습니다.
  setModel(value) {
    this.model = value;
    // 다음 턴이 알리기 전까지는 고른 모델의 resolvedModel 로 보입니다.
    this.activeModel = null;
    if (this.pid !== null) this.request({ subtype: "set_model", model: value }).then(() => this.effortLater(), e => this.ui.notice(`model: ${e.message ?? e}`, "error"));
    this.ui.relayed(this.saved());
  }

  // 생각 수준은 apply_flag_settings 로 이 대화에만 바꿉니다(VS Code 확장과 같은 방식, 설정 파일은 그대로).
  setEffort(value) {
    this.effortLevel = value;
    this.shownEffort = value;
    this.ui.effort(EFFORTS[value] ?? value);
    if (this.pid !== null) {
      this.request({ subtype: "apply_flag_settings", settings: { effortLevel: value } })
        .then(() => this.effortLater(), e => this.ui.notice(`effort: ${e.message ?? e}`, "error"));
    }
    this.ui.relayed(this.saved());
  }

  setMode(value) {
    this.mode = value;
    if (this.pid !== null) this.request({ subtype: "set_permission_mode", mode: value }).catch(e => this.ui.notice(`mode: ${e.message ?? e}`, "error"));
    this.ui.relayed(this.saved());
  }

  handle(m) {
    if (m.parent_tool_use_id) return; // 하위 에이전트의 줄은 그 도구 항목의 결과로만 봅니다.
    switch (m.type) {
      case "control_response": {
        const r = m.response ?? {};
        const w = this.waiting.get(r.request_id);
        if (!w) return;
        this.waiting.delete(r.request_id);
        if (r.subtype === "error") w.reject(new Error(r.error ?? "error"));
        else w.resolve(r.response ?? {});
        return;
      }
      case "control_request": return this.control(m);
      case "system":
        if (m.subtype === "init") {
          const known = this.session;
          this.session = m.session_id ?? this.session;
          if (this.session !== known) this.ui.relayed();
          if (m.permissionMode) this.mode = m.permissionMode;
          if (m.model) this.activeModel = m.model;
          // 일하는 중에 보낸 글이 다음 턴으로 넘어가 새 턴이 시작됐습니다.
          // HERDR 한국어 판: 이름 바꾸기(/rename)도 init 으로 시작합니다. 모델을 부르지 않아 일하는 중으로 두지 않고, 다른 턴이면 그 답이 올 때 둡니다.
          if (!this.silentRename) this.woke();
        } else if (m.subtype === "status") {
          // 대화 요약(압축)의 시작은 compacting, 끝은 compact_result(success · failed)로 옵니다. 멈춘 요약도 failed 입니다.
          if (m.status === "compacting") this.ui.compacting(true);
          else if (m.compact_result) this.ui.compacting(false, m.compact_result === "success" ? "done" : this.interrupting ? "stopped" : "failed", m.compact_error);
        } else if (m.subtype === "compact_boundary") {
          this.ui.compacted(m.compact_metadata?.duration_ms);
        } else if (m.subtype === "task_started") {
          this.ui.taskStarted({ id: m.task_id, kind: m.task_type ?? "", description: m.description ?? "", agent: m.subagent_type ?? null, background: Boolean(m.is_backgrounded), owned: m.owned_by_subagent ? m.parent_task_id ?? true : false });
        } else if (m.subtype === "task_updated") {
          const status = m.patch?.status;
          // HERDR 한국어 판: 한도에 걸려 끊긴 하위 에이전트는 적어 두었다가, 대화를 이어 갈 때 같이 이어 돌리라고 보냅니다(main.js 의 taskLimited).
          // 까닭은 error 로 봅니다. 뒤이어 오는 task_notification 의 summary 는 기록 파일의 알림(Agent "이름" failed: …)과 달리 이름이 없습니다.
          if (status === "failed" && looksLimited(m.patch.error)) this.ui.taskLimited?.(m.task_id);
          if (status && status !== "running" && status !== "pending") this.ui.taskEnded(m.task_id);
        } else if (m.subtype === "task_notification") {
          this.ui.taskEnded(m.task_id);
          // HERDR 한국어 판: 이어 연 claude 는 앞 프로세스와 같이 끊긴 일을 처음에 알립니다. 앱을 다시 켜서 대화 탭이 돌던 일을 모를 때도 이것으로 압니다.
          // 명령은 이름 없이 알려, 기록에서 그 명령의 설명을 찾습니다.
          if (m.reason === "unfinished_at_resume") {
            const agent = m.task_type === "local_agent";
            this.ui.workCut?.({ id: m.task_id, reopened: true, agent, name: agent ? /^Background agent "(.*)" didn't finish/s.exec(m.summary ?? "")?.[1] : this.tools.get(m.tool_use_id)?.target });
          }
        } else if (m.subtype === "background_tasks_changed") {
          // 지금 뒤에서 도는 작업의 전체 목록입니다. 놓친 시작 · 끝을 이것으로 맞춥니다.
          // HERDR 한국어 판: 시작 알림(task_started)보다 먼저 오므로, 하위 에이전트가 돌리는 명령인지(owned)도 여기서 같이 적습니다.
          this.ui.backgroundTasks((m.tasks ?? []).map(k => ({ id: k.task_id, kind: k.task_type ?? "", description: k.description ?? "", background: true, owned: (k.task_type !== "local_agent" && k.parent_task_id) || false })));
        }
        return;
      case "stream_event":
        if (this.silentRename) this.woke();
        return this.stream(m.event ?? {});
      case "assistant":
        // HERDR 한국어 판: 이름 바꾸기(/rename)의 합성 답("Session renamed to: …")은 대화에 넣지 않습니다.
        // 그 글인지 내용으로 가립니다(다른 합성 답 · 진짜 답을 버리지 않게).
        if (this.silentRename && m.message?.model === "<synthetic>" && renameReply(m.message)) return;
        if (this.silentRename) this.woke();
        // HERDR 한국어 판: API 오류 · 한도 · 로그인 만료 · 거절 때 Claude Code 가 만든 답은 모델이 <synthetic> 이라 모델로 쓰지 않습니다
        // (그 턴의 실패가 고른 모델의 기록에서 빠져 정상 비율이 부풀지 않게).
        if (m.message?.model && !m.message.model.startsWith("<")) {
          this.activeModel = m.message.model;
          // HERDR 한국어 판: 턴 기록에 이 턴이 실제로 쓴 모델을 알립니다.
          if (this.turning) this.ui.turnModel?.(m.message.model);
        }
        return this.assistant(m.message ?? {}, m.uuid);
      case "user": return this.results(m.message ?? {}, m.tool_use_result);
      case "result":
        // 이름 바꾸기의 결과(모델을 부르지 않아 턴 0 · "Session renamed to: …")는 턴이 아니라 턴 기록 · 화면에 넣지 않습니다.
        // 일하는 중에 보낸 /rename 이 진짜 턴 끝 결과보다 늦게 오므로, 그 결과인지 꼭 가려서 버립니다(턴 끝을 놓치면 탭이 작업 중으로 남음).
        if (this.silentRename && !m.num_turns && /^Session renamed/.test(String(m.result ?? ""))) {
          this.silentRename = false;
          if (this.pendingRename) this.renameLive(this.pendingRename);
          return;
        }
        return this.finish(m);
      // HERDR 한국어 판: 한도 상태입니다. 막혔으면(rejected) 초기화 시각(초)을 기억했다가 실패한 턴 끝에 화면에 알립니다.
      case "rate_limit_event": {
        const info = m.rate_limit_info ?? {};
        if (info.status === "rejected") this.limitReset = typeof info.resetsAt === "number" ? info.resetsAt * 1000 : this.limitReset ?? null;
        else if (info.status === "allowed") this.limitReset = undefined;
        // 응답마다 오는 계정 한도입니다(비율은 0~1, 초기화 시각은 초). 사용량 칸에 바로 반영합니다(limits.js).
        this.ui.accountLimits?.([["five_hour", "5-hour"], ["seven_day", "Weekly"]].flatMap(([key, label]) => {
          const w = info.unifiedWindows?.[key];
          return typeof w?.utilization === "number" ? [{ label, percent: Math.round(w.utilization * 1000) / 10, resets: typeof w.resetsAt === "number" ? w.resetsAt * 1000 : null }] : [];
        }));
        return;
      }
    }
  }

  stream(e) {
    switch (e.type) {
      case "message_start":
        this.message = e.message?.id ?? null;
        this.blocks = new Map();
        return;
      case "content_block_start": {
        const b = e.content_block ?? {};
        if (b.type === "text") this.blocks.set(e.index, this.ui.add({ kind: "assistant", text: b.text ?? "", message: this.message }));
        // HERDR 한국어 판: Claude 의 생각 글은 속생각이 아니라 사용자에게 하는 짧은 설명 · 답이라(속생각은 빈 글로 옴), 답(note)으로 보입니다.
        else if (b.type === "thinking") this.blocks.set(e.index, this.ui.add({ kind: "assistant", note: true, text: b.thinking ?? "", message: this.message }));
        else if (b.type === "tool_use") {
          const t = this.tool(b.id, b.name, {});
          t.json = "";
          this.blocks.set(e.index, t);
        }
        return;
      }
      case "content_block_delta": {
        const t = this.blocks.get(e.index);
        const d = e.delta ?? {};
        if (!t) return;
        if (d.type === "text_delta") t.text += d.text ?? "";
        else if (d.type === "thinking_delta") t.text += d.thinking ?? "";
        else if (d.type === "input_json_delta") t.json += d.partial_json ?? "";
        return;
      }
      case "content_block_stop": {
        const t = this.blocks.get(e.index);
        if (t?.kind === "tool" && t.json) {
          try { this.describe(t, JSON.parse(t.json)); } catch { /* 완성된 assistant 줄이 다시 채웁니다 */ }
        }
        return;
      }
    }
  }

  // 완성된 메시지입니다. 스트리밍으로 이미 받은 글은 건너뛰고, 도구 입력만 확정합니다.
  // uuid 는 이 줄의 기록 줄 id 입니다. 그 답에서 갈래 칠 때 --resume-session-at 으로 넘깁니다.
  assistant(message, uuid = null) {
    for (const b of message.content ?? []) {
      if (b.type === "tool_use") this.tool(b.id, b.name, b.input ?? {});
      else if (b.type === "text" && b.text && !this.ui.entries.some(x => x.kind === "assistant" && !x.note && x.message === message.id)) {
        this.ui.add({ kind: "assistant", text: b.text, message: message.id });
      }
    }
    if (uuid) for (const x of this.ui.entries) if (x.kind === "assistant" && !x.note && x.message === message.id) x.at = uuid;
  }

  // detail 은 그 줄의 도구 결과 정보(stream-json 의 tool_use_result, 기록 파일의 toolUseResult)입니다.
  // 하위 에이전트(Agent)는 거기에 실제로 쓴 모델(resolvedModel)이 있어 그 도구 항목에 붙입니다(Sonnet 5.5).
  results(message, detail = null) {
    if (!Array.isArray(message.content)) return;
    const blocks = message.content.filter(b => b.type === "tool_result");
    for (const b of blocks) {
      const t = this.tools.get(b.tool_use_id);
      if (!t) continue;
      t.output = resultText(b.content);
      if (t.status === "running") t.status = b.is_error ? "error" : "done";
      if (blocks.length === 1 && /^claude-/.test(detail?.resolvedModel ?? "")) t.model = modelName(detail.resolvedModel);
    }
  }

  // 에이전트가 턴을 시작했습니다. 보낸 글로 이미 일하는 중이면 그대로 둡니다.
  woke() {
    if (this.turning) return;
    this.turning = true;
    this.interrupting = false;
    this.ui.working();
  }

  finish(m) {
    // HERDR 한국어 판: 이어 연 claude 는 앞 프로세스와 같이 끊긴 일(하위 에이전트 · 명령)마다 모델을 부르지 않은 빈 턴을 냅니다.
    // 턴으로 세지 않습니다. 보낸 글(owed)이 있으면 그 답의 턴이 뒤따르므로 기다리고, 없으면 조용히 쉬는 상태로 돌아갑니다.
    if (m.origin?.kind === "task-notification" && !m.num_turns && !m.is_error) {
      if (this.owed) return;
      this.turning = false;
      return this.ui.idle?.();
    }
    this.owed = false;
    for (const t of this.tools.values()) if (t.status === "running") t.status = "stopped";
    this.ui.settle();
    const stopped = this.interrupting;
    this.turning = false;
    if (this.raiseLater) { this.raiseLater = false; this.effortLater(); }
    this.interrupting = false;
    if (stopped) this.ui.notice("Stopped", "dim");
    else if (m.is_error || (m.subtype && m.subtype !== "success")) {
      const text = String(m.result || (m.errors ?? []).join("\n") || m.subtype);
      this.ui.notice(text, "error");
      // HERDR 한국어 판: 한도에 걸려 멈춘 턴이면 초기화 시각을 화면에 넘깁니다(그 뒤 자동으로 이어 함).
      if (this.limitReset !== undefined || looksLimited(text)) this.ui.limited?.(this.limitReset ?? limitResetFromText(text));
    }
    if (!stopped && !(m.is_error || (m.subtype && m.subtype !== "success"))) this.limitReset = undefined;
    // usage 는 이 턴만의 토큰이고, total_cost_usd 는 누계(API 가격으로 셈)라 지난 누계와의 차이를 씁니다.
    // HERDR 한국어 판: 이어 연 claude 는 누계를 앞 프로세스의 값부터 세어, 첫 턴에 지난 금액이 다시 더해집니다.
    // 그래서 claude 가 그 턴의 금액을 모델별로 알리면(model_usage_since_last_result) 그 합을 먼저 씁니다.
    const total = typeof m.total_cost_usd === "number" ? m.total_cost_usd : null;
    const own = m.model_usage_since_last_result && Object.values(m.model_usage_since_last_result).reduce((sum, x) => sum + (x?.costUSD ?? 0), 0);
    const cost = total === null ? undefined : typeof own === "number" ? own : total >= this.costTotal ? total - this.costTotal : total;
    if (total !== null) this.costTotal = total;
    const u = m.usage;
    const input = u ? (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) : undefined;
    // HERDR 한국어 판: 턴 기록(turnlog.js)에 쓸 캐시 읽기 · 쓰기(5분 · 1시간 따로)와 끝난 상태를 같이 넘깁니다.
    // 사용량 한도 · 최대 턴 수 · 예산으로 멈춘 턴은 limit, 그 밖의 실패는 error 입니다.
    const failed = m.is_error || (m.subtype && m.subtype !== "success");
    const limited = failed && (this.limitReset !== undefined || /^error_max_/.test(m.subtype ?? "") || looksLimited([m.result, ...(m.errors ?? [])].filter(Boolean).join("\n")));
    const hour = u?.cache_creation?.ephemeral_1h_input_tokens;
    this.ui.done({ ms: m.duration_ms, input, output: u?.output_tokens, cost,
      uncached: u?.input_tokens, cacheRead: u?.cache_read_input_tokens,
      cacheWrite: typeof hour === "number" ? Math.max(0, (u?.cache_creation_input_tokens ?? 0) - hour) : u?.cache_creation_input_tokens,
      cacheWrite1h: hour,
      end: stopped ? "stopped" : limited ? "limit" : failed ? "error" : "ok" });
    this.ui.relayed(this.saved());
    this.contextLater();
    // 일하는 중에 바꾼 이름은 턴이 끝난 지금 보냅니다.
    if (this.pendingRename) this.renameLive(this.pendingRename);
  }

  control(m) {
    const r = m.request ?? {};
    if (r.subtype !== "can_use_tool") {
      this.write({ type: "control_response", response: { subtype: "error", request_id: m.request_id, error: `Herdr chat does not handle ${r.subtype}` } });
      return;
    }
    const t = this.tools.get(r.tool_use_id) ?? this.tool(r.tool_use_id ?? `ask-${m.request_id}`, r.tool_name, r.input ?? {});
    if (r.input) this.describe(t, r.input);
    // 질문 도구(AskUserQuestion)는 고른 답을 updatedInput 의 answers(질문 글 → 고른 이름, 여럿이면 쉼표로 이음)로 돌려줍니다.
    if (r.tool_name === "AskUserQuestion") {
      // 중계 터미널(브라우저로 보기 · /답)에서 답하면(answered) 이 양식을 찾아 닫습니다.
      (this.asked ??= new Map()).set(String(m.request_id), t);
      this.ui.question(t, r.input?.questions ?? [], answers => {
        if (!answers) this.reply(m.request_id, { behavior: "deny", message: "The user declined to answer the questions." });
        else this.reply(m.request_id, { behavior: "allow", updatedInput: { ...(r.input ?? {}), answers } });
      });
      return;
    }
    // "이번 대화 동안 허용" 은 제안된 규칙을 이 세션에만 넣습니다(설정 파일에 쓰지 않습니다).
    const rules = (r.permission_suggestions ?? []).map(s => ({ ...s, destination: "session" }));
    const choices = rules.length ? ["allow", "session", "deny"] : ["allow", "deny"];
    // 편집 모드 제안은 편집 전체를, 규칙 제안은 그 요청(같은 명령 · 같은 파일)만 다시 묻지 않습니다.
    const label = rules.some(s => s.type === "setMode") ? "Allow edits for this conversation" : "Don't ask again for this in this conversation";
    // HERDR 한국어 판: 거부하며 쓴 말(reason)은 거부 응답에 넣어 모델이 바로 읽습니다. 넣었으면 true 를 돌려줍니다.
    // 중계 터미널에서 답하면(answered) 이 카드를 찾아 닫습니다.
    (this.asked ??= new Map()).set(String(m.request_id), t);
    // HERDR 한국어 판: 화면이 한국어면 Claude Code 의 이유 글을 한국어로 바꿔 보입니다(아는 문장만, 모르면 원문).
    const why = r.decision_reason ?? r.description ?? "";
    this.ui.ask(t, choices, settings()?.language === "ko" ? koReason(why) : why, label, (choice, reason) => {
      if (choice === "deny") {
        this.reply(m.request_id, { behavior: "deny", message: reason ? `The user declined this tool use and said: ${reason}` : "The user declined this tool use." });
        return Boolean(reason);
      }
      this.reply(m.request_id, { behavior: "allow", updatedInput: r.input ?? {}, ...(choice === "session" ? { updatedPermissions: rules } : {}) });
    });
  }

  tool(id, name, input) {
    let t = this.tools.get(id);
    if (!t) {
      t = this.ui.add({ kind: "tool", name, verb: "Tool", target: name, detail: "", output: "", status: "running", useId: id });
      this.tools.set(id, t);
    }
    if (input && Object.keys(input).length) this.describe(t, input);
    return t;
  }

  // HERDR 한국어 판: 하위 에이전트(Agent 도구) 기록의 단계입니다: [{ kind: "tool" | "text", text }].
  // 세션 폴더의 subagents/agent-*.meta.json 가운데 toolUseId 가 이 도구 사용 id 인 것의 짝 기록(.jsonl)을 읽습니다.
  // 작업 목록에만 남은 것(t.task)은 작업 id 가 기록 이름(agent-<id>.jsonl)입니다. 기록 첫 줄의 시각을 시작한 때(t.since)로 적습니다.
  async subagentLog(t) {
    if ((!t.useId && !t.task) || !this.session) return null;
    const real = await exec("pwd", ["-P"], { cwd: this.folder }).then(r => r.stdout.trim(), () => this.folder);
    const dir = `${home()}/.claude/projects/${(real || this.folder).replace(/[^A-Za-z0-9]/g, "-")}/${this.session}/subagents`;
    // 앱의 파일 기능으로 찾고 읽습니다(sh 없이 macOS · 윈도우가 같음).
    let file = t.task ? `${dir}/agent-${t.task}.jsonl` : t.logFile;
    if (!file) for (const m of ((await listDir(dir).catch(() => null)) ?? []).filter(e => /^agent-.*\.meta\.json$/.test(e.name))) {
      const meta = await readTextFile(`${dir}/${m.name}`).catch(() => null);
      if (!meta?.includes(`"toolUseId":"${t.useId}"`)) continue;
      file = t.logFile = `${dir}/${m.name.replace(/\.meta\.json$/, ".jsonl")}`;
      break;
    }
    const lines = file ? await readLines(file, { from: "end", count: 400 }).catch(() => null) : null;
    if (lines?.length && !t.dated) {
      t.dated = true;
      try { t.since = Date.parse(JSON.parse((await readLines(file, { count: 1 }))[0]).timestamp) || t.since; } catch {}
    }
    const steps = [];
    for (const line of lines ?? []) {
      let o;
      try { o = JSON.parse(line); } catch { continue; }
      if (o.type !== "assistant") continue;
      for (const b of o.message?.content ?? []) {
        const i = b.input ?? {};
        if (b.type === "tool_use") steps.push({ kind: "tool", text: `${b.name} ${firstLine(String(i.description ?? i.command ?? i.file_path ?? i.pattern ?? i.path ?? i.url ?? i.query ?? ""))}`.trim() });
        else if (b.type === "text" && b.text?.trim()) steps.push({ kind: "text", text: b.text.trim() });
        else if (b.type === "thinking" && b.thinking?.trim()) steps.push({ kind: "text", text: b.thinking.trim() });
      }
    }
    return steps.slice(-80);
  }

  // 도구 이름과 입력으로 한 줄 제목과 펼친 내용(diff · 명령)을 만듭니다.
  describe(t, input) {
    const rel = p => relative(p, this.folder);
    t.input = input;
    switch (t.name) {
      case "Bash":
        t.verb = "Run";
        t.target = input.description || firstLine(input.command);
        t.detail = fence(input.command ?? "", "bash");
        return;
      case "AskUserQuestion": {
        const qs = input.questions ?? [];
        t.verb = "Question";
        t.target = qs.map(q => q.header || q.question).filter(Boolean).join(" · ");
        t.detail = "";
        return;
      }
      case "Read":
        t.verb = "Read";
        t.target = rel(input.file_path);
        t.path = input.file_path;
        t.detail = "";
        t.quiet = true;
        return;
      case "Write":
        t.verb = "Write";
        t.target = rel(input.file_path);
        t.path = input.file_path;
        t.diffs = [{ path: t.target, text: diff(t.before ?? "", input.content ?? "") }];
        this.against(t, input.file_path);
        return;
      case "Edit":
        t.verb = "Edit";
        t.target = rel(input.file_path);
        t.path = input.file_path;
        t.diffs = [{ path: t.target, text: diff(input.old_string, input.new_string) }];
        return;
      case "MultiEdit":
        t.verb = "Edit";
        t.target = rel(input.file_path);
        t.path = input.file_path;
        t.diffs = [{ path: t.target, text: (input.edits ?? []).map(e => diff(e.old_string, e.new_string)).join("\n") }];
        return;
      case "NotebookEdit":
        t.verb = "Edit";
        t.target = rel(input.notebook_path);
        t.path = input.notebook_path;
        t.detail = fence(input.new_source ?? "", language(input.notebook_path));
        return;
      case "Glob":
        t.verb = "Find files";
        t.target = input.pattern ?? "";
        t.quiet = true;
        return;
      case "Grep":
        t.verb = "Search";
        t.target = input.pattern ?? "";
        t.quiet = true;
        return;
      case "WebFetch":
        t.verb = "Fetch page";
        t.target = input.url ?? "";
        return;
      case "WebSearch":
        t.verb = "Web search";
        t.target = input.query ?? "";
        return;
      case "Task":
      case "Agent":
        t.verb = "Agent";
        t.target = input.description ?? "";
        t.detail = input.prompt ?? "";
        // HERDR 한국어 판: 띄울 때 고른 모델(sonnet · fable 등)을 먼저 붙이고, 끝나면 실제로 쓴 모델(resolvedModel)로 바꿉니다.
        if (input.model && !t.model) t.model = `${input.model[0].toUpperCase()}${input.model.slice(1)}`;
        // model 을 비워 대화의 모델을 물려받은 호출입니다(fork 는 늘 대화 모델이라 뺌). 턴 기록의 signals.inherited 로 셉니다.
        t.inherited = !String(input.model ?? "").trim() && input.subagent_type !== "fork";
        return;
      case "TodoWrite":
        t.verb = "Plan";
        t.target = `${(input.todos ?? []).filter(x => x.status === "completed").length}/${(input.todos ?? []).length}`;
        t.detail = (input.todos ?? []).map(x => `- [${x.status === "completed" ? "x" : " "}] ${x.status === "in_progress" ? `**${x.content}**` : x.content}`).join("\n");
        t.open = true;
        // HERDR 한국어 판: 최신 계획을 입력 칸 위에 고정해 보입니다(main.js 의 plan).
        this.ui.plan?.((input.todos ?? []).map(x => ({ text: x.content ?? "", status: x.status ?? "pending" })));
        return;
      case "ExitPlanMode":
        t.verb = "Plan";
        t.target = "";
        t.detail = input.plan ?? "";
        t.open = true;
        return;
      default:
        t.verb = "Tool";
        t.target = t.name;
        t.detail = Object.keys(input).length ? fence(JSON.stringify(input, null, 2), "json") : "";
    }
  }

  // 있는 파일을 통째로 쓰면, 쓰기 전 파일(t.before)과 견준 diff 로 바꿉니다.
  // 처음 입력이 올 때 한 번 읽으므로 아직 쓰기 전이고, describe 가 다시 불려도 t.before 와 견줍니다.
  against(t, file) {
    if (!file || t.against === file) return;
    t.against = file;
    readTextFile(file).then(old => {
      const content = t.input?.content ?? "";
      if (!old || old === content) return;
      t.before = old;
      t.diffs = [{ path: t.target, text: diff(old, content) }];
      if (this.cx) this.ui.changed(this.cx);
    }, () => {});
  }

  // 이 폴더의 이전 대화입니다. ~/.claude/projects/<폴더 경로의 영숫자 밖 글자를 - 로 바꾼 이름>/*.jsonl
  async history() {
    const real = await exec("pwd", ["-P"], { cwd: this.folder }).then(r => r.stdout.trim(), () => this.folder);
    const dir = `${home()}/.claude/projects/${(real || this.folder).replace(/[^A-Za-z0-9]/g, "-")}`;
    // 최근 고친 30개의 끝 2 MB 에서 제목 줄을 찾습니다(앱의 파일 기능, sh 없이 macOS · 윈도우가 같음).
    const recent = ((await listDir(dir).catch(() => null)) ?? []).filter(e => !e.dir && e.name.endsWith(".jsonl")).sort((a, b) => b.modified - a.modified).slice(0, 30);
    const out = [];
    for (const e of recent) {
      const lines = (await readLines(`${dir}/${e.name}`, { from: "end", bytes: 2000000, contains: TITLE_LINES, count: 6 }).catch(() => null)) ?? [];
      const id = e.name.slice(0, -".jsonl".length), at = Math.floor(e.modified / 1000);
      let custom = "", ai = "", prompt = "";
      for (const line of lines) {
        try {
          const o = JSON.parse(line);
          if (o.type === "custom-title") custom = o.customTitle ?? custom;
          else if (o.type === "ai-title") ai = o.aiTitle ?? ai;
          else if (o.type === "last-prompt" && !sentByHerdr(o.lastPrompt, translate)) prompt = o.lastPrompt ?? prompt;
        } catch { /* 모양이 다른 줄 */ }
      }
      out.push({ id, at, title: firstLine(custom || ai || prompt || id, 80) });
    }
    return out;
  }

  // 지난 대화의 글을 항목으로 되살리고, 그 세션을 이어서 띄웁니다.
  // fork 면 같은 기록을 가진 새 세션으로 갈라 냅니다(대화 목록의 복제).
  // at 은 갈래 칠 답의 기록 줄 uuid 입니다(그 답까지의 기록으로 새 세션).
  async resume(id, cx, fork = false, at = null) {
    this.loadUntil = fork ? at : null;
    await this.load(id);
    this.loadUntil = null;
    this.forkNext = fork;
    this.forkAt = fork ? at : null;
    await this.start(cx, id);
  }

  // HERDR 한국어 판: 기록을 1000줄 더 앞에서부터 다시 읽어 그립니다(쉬는 동안만).
  async loadEarlier() {
    if (!this.session) return;
    this.historyLines = (this.historyLines ?? 500) + 1000;
    this.ui.entries = [];
    await this.load(this.session, false);
  }

  // 세션 파일(jsonl)의 글을 항목으로 되살립니다. live 면 아직 결과가 없는 도구를 작업 중으로 둡니다.
  async load(id, live = false) {
    const real = await exec("pwd", ["-P"], { cwd: this.folder }).then(r => r.stdout.trim(), () => this.folder);
    const file = `${home()}/.claude/projects/${(real || this.folder).replace(/[^A-Za-z0-9]/g, "-")}/${id}.jsonl`;
    // 긴 대화의 기록 파일은 수백 MB 라, 끝 64MB 만 읽어 끝 500줄을 찾습니다(잘린 첫 줄은 readLines 가 버립니다).
    // HERDR 한국어 판: 앞 기록 더 불러오기(loadEarlier)는 줄 수(historyLines)와 읽는 크기를 함께 늘립니다.
    const lines = this.historyLines ?? 500;
    const bytes = Math.min(512, 64 * Math.ceil(lines / 500)) * 1048576;
    // 앱의 readLines 가 파일을 흘려 읽어 기록 줄(머리 {"parentUuid)만 고르고, 300 KB 넘는 줄은 건너뜁니다(sh 없이 macOS · 윈도우가 같음).
    // 파일이 없으면 빈 기록이고, 읽기 오류는 부르는 쪽이 대화에 알립니다.
    const read = (await readLines(file, { from: "end", bytes, prefix: '{"parentUuid', maxLine: 299999, count: lines })) ?? [];
    // 읽은 줄이 한도만큼이면 앞에 더 있을 수 있습니다(대화 화면의 앞 기록 더 불러오기).
    this.ui.historyCut = read.length >= lines;
    this.tools = new Map();
    let last = null;
    for (const line of read) {
      let o;
      try { o = JSON.parse(line); } catch { continue; }
      if (o.isSidechain || o.isMeta) continue;
      // HERDR 한국어 판: 일하는 중에 보낸 글(대기열 · 폰 · hc send)은 user 줄이 아니라 queued_command 첨부로 남습니다. 사용자 글로 보입니다.
      if (o.type === "attachment" && o.attachment?.type === "queued_command") {
        // prompt 는 글자이거나 글 · 그림 조각의 목록입니다(queuedPrompt).
        const { text, pictures } = queuedPrompt(o.attachment.prompt);
        const shown = typed(text) ? text : "";
        if (shown || pictures) this.ui.add({ kind: "user", text: shown, pictures });
        last = null;
        continue;
      }
      if (o.type !== "user" && o.type !== "assistant") continue;
      const c = o.message?.content;
      if (o.type === "user") {
        // HERDR 한국어 판: 멈춘 턴에 Claude 가 남기는 "[Request interrupted by user …]" 줄은 살아 있을 때처럼 흐린 "Stopped" 알림으로 그립니다.
        const plain = typeof c === "string" ? c : Array.isArray(c) ? c.filter(b => b.type === "text").map(b => b.text).join("\n") : "";
        if (/^\[Request interrupted by user[^\]\n]*\]$/.test(plain.trim())) {
          this.ui.add({ kind: "notice", text: "Stopped", tone: "dim" });
          this.results(o.message, o.toolUseResult);
          last = null;
          continue;
        }
        if (typeof c === "string") {
          if (typed(c)) this.ui.add({ kind: "user", text: c });
        } else if (Array.isArray(c)) {
          const text = c.filter(b => b.type === "text" && typed(b.text)).map(b => b.text).join("\n");
          const pictures = c.filter(b => b.type === "image").length;
          if (text || pictures) this.ui.add({ kind: "user", text, pictures });
          this.results(o.message, o.toolUseResult);
        }
        last = null;
        continue;
      }
      for (const b of Array.isArray(c) ? c : []) {
        if (b.type === "text" && b.text) {
          if (last && last.message === o.message.id) last.text += b.text;
          else last = this.ui.add({ kind: "assistant", text: b.text, message: o.message.id });
          if (o.uuid) last.at = o.uuid;
        } else if (b.type === "thinking" && b.thinking?.trim()) {
          // 살아 있을 때(stream)처럼 답으로 보입니다. 도구를 부르기 전의 글이라 갈래 칠 자리(at)는 두지 않습니다.
          this.ui.add({ kind: "assistant", note: true, text: b.thinking, message: o.message.id });
          last = null;
        } else if (b.type === "tool_use") {
          this.tool(b.id, b.name, b.input ?? {});
          last = null;
        }
      }
      // HERDR 한국어 판: 답에서 갈래 친 대화는 그 답(기록 줄 uuid)까지만 그립니다.
      if (this.loadUntil && o.uuid === this.loadUntil) break;
    }
    for (const t of this.tools.values()) {
      if (t.status === "running" && !live) t.status = "done";
      t.open = false;
    }
  }
}

// 사람이나 다른 에이전트(<hc from=…>)가 쓴 글입니다. claude 가 붙인 <command-name> 같은 줄은 뺍니다.
// HERDR 한국어 판: /rename 의 합성 답인지 봅니다("Session renamed to: …").
function renameReply(message) {
  const c = message?.content;
  const text = typeof c === "string" ? c : Array.isArray(c) ? c.filter(b => b?.type === "text").map(b => b.text).join("") : "";
  return /^Session renamed/.test(text);
}

function typed(text) {
  return typeof text === "string" && Boolean(text) && (!text.startsWith("<") || text.startsWith("<hc "));
}

function resultText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter(b => b.type === "text").map(b => b.text).join("\n");
}

// claude-opus-5-5 같은 모델 id 를 Opus 5.5 로 씁니다. 모르는 꼴이면 id 그대로입니다.
function modelName(id) {
  const m = /^claude-([a-z]+)-(\d+)-(\d+)/.exec(id ?? "");
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}.${m[3]}` : (id || null);
}
