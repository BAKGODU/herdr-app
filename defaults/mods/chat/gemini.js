// HERDR 한국어 판: Gemini CLI 를 ACP(Agent Client Protocol, `gemini --acp`)로 띄워 대화 탭(main.js)의 항목으로 옮깁니다.
// 한 줄에 JSON-RPC 2.0 한 건입니다. 진행은 session/update 알림이고, 턴의 끝은 session/prompt 요청의 답(stopReason · usage)입니다.
// 승인은 에이전트가 보내는 session/request_permission 요청에, 고른 선택지의 optionId 로 답합니다.
// gemini 는 코어 터미널의 중계(relay.js)에서 돌고, 이 파일은 중계 소켓으로 같은 줄을 주고받습니다.
import { startProcess, writeProcess, readProcess, processErrors, stopProcess, knownAgents, setShared } from "herdr";
import { fence, relative, firstLine, diff, looksLimited } from "./common.js";
import { launch, connect, end, moving, relayError, helloLine } from "./relay.js";
import { hcGuide, GEMINI_MODELS } from "./roster.js";

// hc 안내를 싣는 내장 자료(embedded resource)의 주소입니다. gemini 는 글에 @주소 를 남기고 내용을 질문 끝에 붙입니다.
const GUIDE_URI = "herdr://hc-guide";
// 이어 열 때 gemini 가 다시 보내는 사용자 글에는 붙인 파일 · 내장 자료의 내용이 이 표시 뒤에 같이 옵니다.
const REFERENCED = "\n--- Content from referenced ";

// 계획 모드는 Claude 와 같은 이름(계획만(Plan))으로 보입니다. 그 밖의 모드는 gemini 가 준 이름을 씁니다.
const MODE_LABELS = { plan: "Plan mode" };

// 도구 종류(ACP 의 kind) → 대화 항목의 동사입니다.
const VERBS = { read: "Read", edit: "Edit", delete: "Delete", move: "Move", search: "Search", execute: "Run", think: "Think", fetch: "Fetch", switch_mode: "Mode", other: "Tool" };

export class Gemini {
  constructor(folder, ui) {
    this.folder = folder;
    this.ui = ui;
    this.name = "Gemini";
    this.kind = "gemini";
    this.icon = "icons/gemini.svg";
    // 아이콘은 한 색 그림이라 이 색으로 칠합니다(defaults/programs.json 의 gemini 색).
    this.tint = "#8e75b2";
    // 모드 · 모델 목록은 세션을 열 때 gemini 가 알려 줍니다. 빈 값은 아직 고르지 않았다는 뜻이라 gemini 의 지금 값을 그대로 씁니다.
    this.modes = [{ value: "", label: "Default", description: "" }];
    this.mode = "";
    this.models = [{ value: "", label: "Default model" }];
    this.model = "";
    this.effortLevel = null;
    this.shownEffort = null;
    this.costTotal = 0;
    // 중계 소켓(또는 중계 없이 띄운 gemini)의 id 입니다.
    this.pid = null;
    this.relay = null;
    this.terminal = null;
    this.session = null;
    this.seq = 0;
    this.waiting = new Map();
    this.items = new Map();
    // initialize 의 agentCapabilities(loadSession · promptCapabilities)입니다.
    this.caps = {};
    this.turning = false;
    this.turnStarted = 0;
    // 일하는 중에 보낸 글입니다. ACP 는 턴 중간에 넣을 수 없어 턴이 끝나면 차례로 보냅니다.
    this.queue = [];
    // 지금 흘러오는 글 항목({ kind, entry })과 이번 턴의 계획 항목입니다.
    this.stream = null;
    this.plan = null;
    // 이 세션에 hc 안내를 보냈는지입니다. 새 세션의 첫 질문에만 붙입니다.
    this.guided = false;
  }

  // 생각 수준은 ACP 에 없습니다.
  get efforts() {
    return [];
  }

  setEffort() {}

  // 새 중계를 띄워 붙습니다. session 이 있으면 그 세션을 이어 엽니다(session/load).
  async start(cx, session = null) {
    this.end();
    const token = this.token = {};
    // 중계는 프로그램을 못 찾으면 까닭을 남기지 않고 끝나므로, 띄우기 전에 설치됐는지 봅니다.
    // 앱의 knownAgents 가 macOS 는 로그인 셸, 윈도우는 코어의 PowerShell 로 PATH 를 찾습니다(못 물으면 띄워 봄).
    const found = await knownAgents({}).then(list => list.some(a => a.run?.[0] === "gemini" && a.installed), () => true);
    if (token !== this.token) return;
    if (!found) {
      this.ui.notice("Gemini CLI is not installed. Install it, run gemini once in a terminal to sign in, then open a new chat.", "error");
      this.ui.exited("", cx);
      return;
    }
    let relay = null;
    try {
      relay = await launch("gemini", ["gemini", "--acp"], this.folder);
    } catch (e) {
      this.ui.notice(`No terminal address: ${e?.message ?? e}`, "dim");
    }
    if (token !== this.token) {
      if (relay) end(relay.name);
      return;
    }
    try {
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
        // 중계를 못 띄우면 gemini 를 바로 띄웁니다(다른 에이전트가 이 대화에 보낼 수 없습니다).
        this.pid = startProcess("gemini", ["--acp"], { cwd: this.folder });
      }
    } catch (e) {
      this.ui.notice(`gemini --acp: ${e?.message ?? e}`, "error");
      this.end();
      this.ui.relayed(null);
      this.ui.exited("", cx);
      return;
    }
    const pid = this.pid;
    cx.spawn(async cx => this.pump(pid, cx));
    this.ready = this.initialize(null);
    await this.ready;
    await this.open(session);
  }

  // 돌고 있는 중계에 다시 붙습니다(앱을 다시 켰을 때). 쉬는 중이면 session/load 로 지난 글을 다시 그립니다.
  async attach(cx, relay) {
    this.relay = relay;
    // 일하는 중에 붙으면 지난 글을 불러오지 않으므로, 저장해 둔 모드 · 모델 목록으로 단추를 채웁니다.
    if (relay.modes?.length) this.modes = relay.modes;
    if (relay.models?.length) this.models = relay.models;
    this.guided = relay.guided ?? true;
    this.pid = await connect(relay, cx);
    const pid = this.pid;
    const hello = await this.hello(pid, cx);
    this.host(hello);
    cx.spawn(async cx => this.pump(pid, cx));
    this.ready = this.initialize(hello.init?.result ?? null);
    await this.ready;
    if (!this.session) return this.open(null);
    if (this.caps.loadSession && !this.ui.entries.length && hello.state !== "working" && hello.state !== "blocked") {
      const r = await this.loadSession(this.session).catch(e => this.ui.notice(`history: ${e?.message ?? e}`, "error"));
      if (r) await this.adopt(r);
    }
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

  // initialize 는 프로세스마다 한 번입니다. 다시 붙을 때는 중계가 기억한 답(cached)을 씁니다.
  async initialize(cached) {
    try {
      const r = cached ?? await this.call("initialize", {
        protocolVersion: 1,
        // 파일 읽기 · 쓰기와 터미널은 gemini 가 스스로 합니다.
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: "herdr", title: "Herdr", version: "1" },
      });
      this.caps = r.agentCapabilities ?? {};
    } catch (e) {
      this.ui.notice(`initialize: ${e?.message ?? e}`, "error");
    }
    this.ui.ready();
  }

  // 세션을 엽니다. 이어 열 세션이 있고 gemini 가 이어 열기를 받으면 session/load, 아니면 session/new 입니다.
  async open(session) {
    let r;
    try {
      if (session && this.caps.loadSession) {
        r = await this.loadSession(session);
      } else {
        if (session) this.ui.notice("Gemini could not reopen the previous chat", "dim");
        r = await this.call("session/new", { cwd: this.folder, mcpServers: [] });
        this.session = r.sessionId ?? null;
        this.guided = false;
      }
    } catch (e) {
      // 로그인하지 않은 gemini 는 세션을 만들지 못합니다.
      this.ui.notice(/auth|login|credential/i.test(String(e?.message ?? e))
        ? "Gemini is not logged in. Run gemini once in a terminal to sign in, then open a new chat."
        : `session: ${e?.message ?? e}`, "error");
      return;
    }
    await this.adopt(r);
    this.ui.relayed(this.saved());
  }

  // 지난 세션을 엽니다. gemini 가 지난 글을 session/update 로 다시 보내고, 그것을 항목으로 그립니다.
  async loadSession(id) {
    this.session = id;
    // 이어 여는 세션은 첫 질문에 이미 안내를 받았습니다.
    this.guided = true;
    this.items = new Map();
    this.stream = null;
    this.loading = true;
    try {
      return await this.call("session/load", { sessionId: id, cwd: this.folder, mcpServers: [] });
    } finally {
      this.loading = false;
      this.stream = null;
      for (const t of this.items.values()) {
        if (t.status === "running") t.status = "done";
        t.open = false;
      }
    }
  }

  // 세션의 모드 · 모델 목록을 받고, 저장해 둔 값(다시 켤 때)이 있으면 그것으로 맞춥니다.
  async adopt(r) {
    const wantMode = this.mode, wantModel = this.model;
    const modes = r?.modes?.availableModes ?? [];
    if (modes.length) {
      this.modes = modes.map(m => ({ value: m.id, label: MODE_LABELS[m.id] ?? m.name ?? m.id, description: m.description ?? "" }));
      this.mode = r.modes.currentModeId ?? this.modes[0].value;
    }
    const models = r?.models?.availableModels ?? [];
    if (models.length) {
      this.models = models.map(m => ({ value: m.modelId, label: m.name ?? m.modelId, description: m.description ?? "" }));
      this.model = r.models.currentModelId ?? this.models[0].value;
      // HERDR 한국어 판: 이 계정에서 쓸 수 있는 Gemini 모델 목록을 둡니다. 다른 대화 탭이 맡길 후보로 씁니다(roster.js 의 candidatesOf).
      setShared(GEMINI_MODELS, { at: Date.now(), models: this.models });
    }
    if (wantMode && wantMode !== this.mode && this.modes.some(m => m.value === wantMode)) await this.setMode(wantMode);
    if (wantModel && wantModel !== this.model && this.models.some(m => m.value === wantModel)) await this.setModel(wantModel);
  }

  // 대화 탭에 다시 붙을 때 쓰는 값입니다(main.js 가 창 id 와 함께 둡니다).
  saved() {
    return this.relay ? { ...this.relay, session: this.session, model: this.model, mode: this.mode, modes: this.modes, models: this.models, guided: this.guided } : null;
  }

  // 소켓만 닫습니다. 중계와 gemini 는 계속 돕니다(앱을 끌 때).
  detach() {
    if (this.pid !== null) stopProcess(this.pid);
    this.pid = null;
    for (const w of this.waiting.values()) w.reject(new Error("stopped"));
    this.waiting.clear();
  }

  // 중계와 gemini 를 끝냅니다(탭을 닫을 때).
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
      try {
        if (m.herdr_host) this.host(m.herdr_host);
        else this.handle(m);
      } catch (e) { this.ui.notice(String(e?.message ?? e), "error"); }
      this.ui.changed(cx);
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

  // 중계가 보낸 줄입니다: 인사 · 다른 에이전트가 넣은 글 · 그 턴의 끝 · gemini 가 끝남.
  host(h) {
    switch (h.type) {
      case "hello":
        this.terminal = h.terminal ?? null;
        if (h.session) this.session = h.session;
        this.ui.attached(h.state === "working" || h.state === "blocked");
        return;
      case "input":
        this.ui.received(h.text ?? "");
        this.begin();
        return;
      case "prompt_done":
        this.finish(h.result ?? null, h.error ? new Error(h.error.message ?? "error") : null);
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
    return this.pid !== null && writeProcess(this.pid, JSON.stringify({ jsonrpc: "2.0", ...message }));
  }

  call(method, params) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      if (!this.write({ id, method, params })) return reject(new Error("gemini is not running"));
      this.waiting.set(id, { resolve, reject });
    });
  }

  notify(method, params) {
    this.write({ method, params });
  }

  // 글 · 붙인 파일(resource_link) · 그림을 한 턴으로 보냅니다. 일하는 중이면 그 턴이 끝난 뒤 보냅니다.
  async send(text, cx, images = [], files = []) {
    const prompt = [];
    if (text) prompt.push({ type: "text", text });
    for (const f of files) prompt.push({ type: "resource_link", uri: `file://${f.path}`, name: f.path.split("/").pop() || f.path });
    if (images.length) {
      if (this.caps.promptCapabilities?.image) for (const i of images) prompt.push({ type: "image", mimeType: i.mediaType, data: i.data });
      else this.ui.notice("Gemini did not accept pictures", "dim");
    }
    // HERDR 한국어 판: 보낼 것이 없으면(그림을 받지 않는 세션에 그림만) 쉬는 중이면 턴을 닫고,
    // 일하는 중에 보탠 것이면 지금 턴은 그대로 두고 그 글만 이 턴의 글에서 뺍니다.
    if (!prompt.length) return this.turning ? this.ui.unsent?.() : this.ui.done("");
    try {
      if (this.pid === null) await this.start(cx, this.session);
      await this.ready;
      if (!this.session) await this.open(null);
      // HERDR 한국어 판: 세션을 열지 못해 턴을 시작하지 못했습니다(턴 기록에는 남기지 않음).
      if (!this.session) return this.ui.done({ end: "error", started: false });
      prompt.push(...this.guide());
      if (this.turning) {
        this.queue.push(prompt);
        // HERDR 한국어 판: 이 글은 지금 턴이 끝난 뒤 새 턴으로 보냅니다. 턴 기록이 그 턴에 붙이게 알립니다.
        this.ui.deferred?.();
        return;
      }
      await this.prompt(prompt);
    } catch (e) {
      this.ui.notice(String(e?.message ?? e), "error");
      // HERDR 한국어 판: 턴을 시작하지 못했습니다. 턴 기록에는 오류로 남깁니다.
      this.ui.done({ end: "error" });
    }
  }

  // 중계(코어 터미널)에서 돌 때만, 새 세션의 첫 질문에 hc 안내를 내장 자료로 붙입니다. ACP 에는 시스템 프롬프트를 넘기는 자리가 없습니다.
  guide() {
    if (!this.relay || this.guided || !this.caps.promptCapabilities?.embeddedContext) return [];
    this.guided = true;
    this.ui.relayed(this.saved());
    return [{ type: "resource", resource: { uri: GUIDE_URI, mimeType: "text/markdown", text: hcGuide("gemini") } }];
  }

  begin() {
    this.turning = true;
    this.turnStarted = Date.now();
    this.stream = null;
    this.plan = null;
  }

  async prompt(prompt) {
    this.begin();
    let r = null, error = null;
    try {
      r = await this.call("session/prompt", { sessionId: this.session, prompt });
    } catch (e) {
      error = e;
    }
    this.finish(r, error);
  }

  // 턴이 끝났습니다. 시간과 토큰을 적고, 그사이 보낸 글이 있으면 이어서 보냅니다.
  finish(r, error) {
    this.turning = false;
    this.stream = null;
    for (const t of this.items.values()) if (t.status === "running") t.status = "stopped";
    this.ui.settle();
    if (error) this.ui.notice(String(error.message ?? error), "error");
    else if (r?.stopReason === "cancelled") this.ui.notice("Stopped", "dim");
    else if (r?.stopReason === "refusal") this.ui.notice("Gemini refused to continue", "error");
    else if (r?.stopReason === "max_tokens") this.ui.notice("Stopped at the token limit", "dim");
    // 출력 토큰에는 생각에 쓴 토큰(thoughtTokens)을 더합니다. gemini 는 금액을 알리지 않습니다.
    const u = r?.usage;
    // HERDR 한국어 판: 턴 기록(turnlog.js)에는 캐시 안 된 입력(입력 토큰은 캐시 읽기를 포함함)과 끝난 상태를 넘깁니다.
    // 토큰 · 턴 요청 한도로 멈춘 턴은 limit, 거절은 refused 입니다.
    // 토큰 수가 없는 사용량(usage: {})은 모름으로 둡니다. 사용량 한도 오류는 limit 입니다.
    const stop = r?.stopReason;
    const counted = typeof u?.inputTokens === "number" && typeof u?.outputTokens === "number";
    this.ui.done({ ms: this.turnStarted ? Date.now() - this.turnStarted : undefined,
      input: counted ? u.inputTokens : undefined, output: counted ? u.outputTokens + (u.thoughtTokens ?? 0) : undefined,
      uncached: counted ? Math.max(0, u.inputTokens - (u.cachedReadTokens ?? 0)) : undefined,
      cacheRead: counted ? u.cachedReadTokens : undefined, reasoning: counted ? u.thoughtTokens : undefined,
      end: error ? (looksLimited(String(error.message ?? error)) ? "limit" : "error")
        : stop === "cancelled" ? "stopped" : stop === "refusal" ? "refused" : stop === "max_tokens" || stop === "max_turn_requests" ? "limit" : "ok" });
    const next = this.queue.shift();
    if (next) {
      this.ui.working();
      this.prompt(next);
    }
  }

  interrupt() {
    if (!this.session || !this.turning) return;
    this.queue = [];
    // HERDR 한국어 판: 대기열에 넣은 글을 버렸습니다. 턴 기록에서도 그 글을 다음 턴에 붙이지 않게 알립니다.
    this.ui.dropDeferred?.();
    this.notify("session/cancel", { sessionId: this.session });
  }

  async setModel(value) {
    const before = this.model;
    this.model = value;
    if (this.session && this.pid !== null) {
      // HERDR 한국어 판: 바꾸지 못했으면 원래 모델로 되돌립니다(턴 기록이 실제로 쓰는 모델을 남기게).
      await this.call("session/set_model", { sessionId: this.session, modelId: value }).catch(e => {
        this.model = before;
        this.ui.notice(`model: ${e?.message ?? e}`, "error");
      });
    }
    this.ui.relayed(this.saved());
  }

  async setMode(value) {
    this.mode = value;
    if (this.session && this.pid !== null) {
      await this.call("session/set_mode", { sessionId: this.session, modeId: value }).catch(e => this.ui.notice(`mode: ${e?.message ?? e}`, "error"));
    }
    this.ui.relayed(this.saved());
  }

  handle(m) {
    if (m.method === undefined && m.id !== undefined) {
      const w = this.waiting.get(m.id);
      if (!w) return;
      this.waiting.delete(m.id);
      if (m.error) w.reject(new Error(m.error.message ?? JSON.stringify(m.error)));
      else w.resolve(m.result ?? {});
      return;
    }
    if (m.id !== undefined) return this.request(m);
    if (m.method === "session/update") this.update(m.params?.update ?? {});
  }

  update(u) {
    switch (u.sessionUpdate) {
      // HERDR 한국어 판: 입력 칸의 / 목록에 쓸 명령입니다.
      case "available_commands_update":
        this.commands = (u.availableCommands ?? []).map(c => ({ name: c.name, description: c.description ?? "", hint: c.input?.hint ?? "", prefix: "/" }));
        return;
      // 이어 열 때 gemini 가 다시 보내는 사용자 글입니다.
      // 붙인 파일 · hc 안내의 내용은 빼고 사용자가 쓴 글만 둡니다.
      case "user_message_chunk": {
        const text = u.content?.type === "text" ? u.content.text ?? "" : "";
        if (this.stream?.kind === "user") {
          if (this.stream.cut) return;
          this.stream.entry.text += text;
        } else this.stream = { kind: "user", entry: this.ui.add({ kind: "user", text }) };
        const e = this.stream.entry;
        const cut = e.text.indexOf(REFERENCED);
        if (cut >= 0) {
          e.text = e.text.slice(0, cut);
          this.stream.cut = true;
        }
        e.text = e.text.replace(`@${GUIDE_URI}`, "").trimEnd();
        return;
      }
      case "agent_message_chunk":
        return this.chunk("assistant", u.content);
      case "agent_thought_chunk":
        return this.chunk("thinking", u.content);
      case "tool_call":
      case "tool_call_update":
        return this.tool(u);
      case "plan": {
        const text = (u.entries ?? []).map(e => `${e.status === "completed" ? "☑" : "☐"} ${e.content ?? ""}`).join("\n");
        if (this.plan) this.plan.text = text;
        else this.plan = this.ui.add({ kind: "assistant", text });
        this.ui.plan?.((u.entries ?? []).map(e => ({ text: e.content ?? "", status: e.status ?? "pending" })));
        this.stream = null;
        return;
      }
      case "current_mode_update":
        if (u.currentModeId) this.mode = u.currentModeId;
        this.ui.relayed(this.saved());
        return;
    }
  }

  // 글 조각을 이어 붙입니다. 종류가 바뀌거나 도구가 끼면 새 항목으로 시작합니다.
  chunk(kind, content) {
    const text = content?.type === "text" ? content.text ?? "" : "";
    if (!text) return;
    if (this.stream?.kind === kind) this.stream.entry.text += text;
    else this.stream = { kind, entry: this.ui.add({ kind, text }) };
  }

  // 도구 호출(tool_call)과 그 갱신(tool_call_update)을 한 항목으로 둡니다.
  tool(u) {
    const id = u.toolCallId;
    if (!id) return null;
    let t = this.items.get(id);
    if (!t) {
      t = this.ui.add({ kind: "tool", verb: VERBS[u.kind] ?? "Tool", target: "", detail: "", output: "", status: "running" });
      this.items.set(id, t);
    }
    this.stream = null;
    if (u.kind) t.verb = VERBS[u.kind] ?? "Tool";
    if (u.title) t.target = firstLine(u.title);
    else if (!t.target && u.locations?.length) t.target = u.locations.map(l => relative(l.path, this.folder)).join(", ");
    if (u.rawInput && !t.detail) t.detail = fence(JSON.stringify(u.rawInput, null, 2), "json");
    // HERDR 한국어 판: 셸 도구는 실제 명령을 따로 둡니다(detail 은 JSON). 턴 기록이 읽기 · 고치기 명령을 가려내는 데 씁니다.
    if (typeof u.rawInput?.command === "string") t.command = u.rawInput.command;
    for (const c of u.content ?? []) {
      if (c.type === "diff") {
        const path = relative(c.path ?? "", this.folder);
        const d = { path, text: diff(c.oldText ?? "", c.newText ?? "") };
        t.diffs = [...(t.diffs ?? []).filter(x => x.path !== path), d];
      } else if (c.type === "content" && c.content?.type === "text") {
        t.output = c.content.text ?? "";
      }
    }
    if (u.status) t.status = u.status === "completed" ? "done" : u.status === "failed" ? "error" : "running";
    return t;
  }

  // 에이전트가 묻는 것입니다. 승인만 받고, 나머지(파일 · 터미널)는 못 한다고 답합니다.
  request(m) {
    const p = m.params ?? {};
    if (m.method !== "session/request_permission") {
      this.write({ id: m.id, error: { code: -32601, message: `Herdr chat does not handle ${m.method}` } });
      return;
    }
    const t = this.tool({ ...(p.toolCall ?? {}) }) ?? this.ui.add({ kind: "tool", verb: "Tool", target: "", detail: "", output: "", status: "running" });
    const options = p.options ?? [];
    const pick = kind => options.find(o => o.kind === kind);
    const map = { allow: pick("allow_once"), session: pick("allow_always"), deny: pick("reject_once") ?? pick("reject_always") };
    const choices = ["allow", ...(map.session ? ["session"] : []), "deny"];
    // 중계 터미널에서 답하면(answered) 이 카드를 찾아 닫습니다.
    (this.asked ??= new Map()).set(String(m.id), t);
    this.ui.ask(t, choices, "", "Allow for this conversation", choice => {
      const o = map[choice];
      this.write({ id: m.id, result: { outcome: o ? { outcome: "selected", optionId: o.optionId } : { outcome: "cancelled" } } });
    });
  }

  async resume(id, cx) {
    if (this.pid === null) return this.start(cx, id);
    await this.ready;
    const r = await this.loadSession(id);
    await this.adopt(r);
    this.ui.relayed(this.saved());
  }
}
