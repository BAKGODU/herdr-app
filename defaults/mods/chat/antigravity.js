// HERDR 한국어 판: 구글 Antigravity CLI 를 ACP(Agent Client Protocol, `agy acp`)로 띄워 대화 탭(main.js)의 항목으로 옮깁니다.
// 한 줄에 JSON-RPC 2.0 한 건입니다. 진행은 session/update 알림이고, 턴의 끝은 session/prompt 요청의 답(stopReason · usage)입니다.
// 승인은 에이전트가 보내는 session/request_permission 요청에, 고른 선택지의 optionId 로 답합니다.
// agy 는 코어 터미널의 중계(relay.js)에서 돌고, 이 파일은 중계 소켓으로 같은 줄을 주고받습니다.
import { startProcess, writeProcess, readProcess, processErrors, stopProcess, knownAgents, setShared, shared, home, readLines, readSqlite } from "herdr";
import { fence, relative, firstLine, diff, limitResetFromText, looksLimited, GUIDE_URI, REFERENCED } from "./common.js";
import { activeAccount, agyFacts, limitOf, ready, setAgyFacts, splitEnv, withAccount } from "./accounts.js";
import { launch, connect, end, moving, relayError, helloLine } from "./relay.js";
import { freshModel, hcGuide, inheritedNote, redirectNote } from "./roster.js";
import { antigravityUsage } from "./sessions.js";

// 이어 열 때 agy 가 다시 보내는 지난 대화의 알림입니다.
const REPLAYED = ["user_message_chunk", "agent_message_chunk", "agent_thought_chunk", "tool_call", "tool_call_update", "plan"];

// 권한 모드의 이름 · 설명입니다. agy 가 주는 id 로 찾고, 여기 없는 모드는 agy 가 준 이름 · 설명을 씁니다.
const MODES = {
  default: { label: "Default", description: "Asks before edits and most commands" },
  "accept-edits": { label: "Accept edits", description: "Edits files in this folder without asking" },
  auto: { label: "Auto", description: "Runs edits and safe commands, asks before what can't be undone" },
  plan: { label: "Plan mode", description: "Explores and presents a plan before editing" },
};
const modeOf = (value, name, description) => ({ value, label: MODES[value]?.label ?? name ?? value, description: MODES[value]?.description ?? description ?? "" });
// 추론 수준 이름입니다. Claude · Codex 쪽과 같은 이름을 씁니다.
const EFFORTS = { none: "No reasoning", low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };
// agy 가 세션 설정(configOptions)으로 주는 모델 · 추론 수준 · 권한 모드의 id 입니다.
const OPTION = { model: "model", effort: "thought_level", mode: "mode" };
// 브라우저로 구글 계정에 로그인하는 방법의 id 입니다(initialize 의 authMethods).
const GOOGLE_LOGIN = "oauth-personal";
// 로그인하지 않은 agy 의 오류 글입니다(-32000).
const AUTH = /authentication required/i;
// 소켓을 닫거나 agy 가 끝나 답을 받지 못한 요청의 오류입니다. 끝난 것은 main.js 의 exited 가 알리므로 따로 적지 않습니다.
const STOPPED = new Error("stopped");
// 토큰 수가 들어 있는 사용량인지입니다. 보탠 글의 답에는 빈 사용량이 올 수 있습니다.
const counted = u => typeof u?.inputTokens === "number" && typeof u?.outputTokens === "number";
// 턴이 끝난 이유입니다. 뒤로 갈수록 먼저 알려야 하는 것입니다.
const STOPS = ["end_turn", "cancelled", "max_turn_requests", "max_tokens", "refusal"];
// 한 턴에 답이 여럿이면(보탠 글마다 답이 옴) 하나로 합칩니다. 답이 오는 순서와 상관없이 토큰 수와 먼저 알릴 이유를 남깁니다.
const merge = (a, b) => !a ? b : !b ? a : { ...b, usage: counted(b.usage) ? b.usage : a.usage,
  stopReason: STOPS.indexOf(a.stopReason) > STOPS.indexOf(b.stopReason) ? a.stopReason : b.stopReason };
// 선택지는 묶음({ group, options })으로 올 수도 있어 한 줄로 폅니다.
const choices = o => (o?.options ?? []).flatMap(x => x.options ?? [x]);

// 도구 종류(ACP 의 kind) → 대화 항목의 동사입니다.
const VERBS = { read: "Read", edit: "Edit", delete: "Delete", move: "Move", search: "Search", execute: "Run", think: "Think", fetch: "Fetch", switch_mode: "Mode", other: "Tool" };

// HERDR 한국어 판: 하위 에이전트 기록에 적힌 도구 이름을 대화의 도구 줄과 같은 말로 보입니다. 없는 것은 적힌 이름 그대로입니다.
const STEPS = { run_command: "Run", read_file: "Read", edit_file: "Edit", write_file: "Write", search_web: "Search" };

// HERDR 한국어 판: 하위 에이전트를 띄우는 도구입니다. 띄우자마자 끝난 것으로 오고, 하위 에이전트가 끝났는지는 알려 주지 않습니다.
const SPAWN = "invoke_subagent";
// agy 는 하위 에이전트마다 대화를 하나 만들어, 부모 대화 id 와 아직 도는지(not_fully_idle)를 이 DB 에 적습니다.
const AGY = () => `${home()}/.gemini/antigravity-cli`;
const CHILDREN = "select conversation_id, not_fully_idle, killed from conversation_summaries where parent_conversation_id = ? order by rowid";
// 대화 하나의 기록입니다. 첫 줄은 받은 일, 그 뒤는 답(PLANNER_RESPONSE)과 도구 결과입니다.
const transcript = id => `${AGY()}/brain/${id}/.system_generated/logs/transcript.jsonl`;
// 하위 에이전트가 쓴 도구는 번호 앞에 그 대화 id 가 붙어 옵니다("<id>:call_…").
const fromChild = id => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}:/.test(id);
const parsed = line => { try { return JSON.parse(line); } catch { return null; } };
// 기록의 도구 인자는 JSON 글자로 한 번 더 싸여 있습니다('"ls"').
const plain = v => { const x = typeof v === "string" ? parsed(v) ?? v : v; return typeof x === "string" ? x : x == null ? "" : JSON.stringify(x); };
const squeeze = s => String(s ?? "").replace(/\s+/g, " ").trim();
// 받은 일(첫 줄)과 띄울 때 넘긴 글이 앞에서부터 몇 글자나 같은지입니다.
const alike = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };

export class Antigravity {
  constructor(folder, ui) {
    this.folder = folder;
    this.ui = ui;
    this.name = "Antigravity";
    this.kind = "antigravity";
    this.icon = "icons/antigravity.svg";
    // 모드 · 모델 목록은 세션을 열 때 agy 가 알려 줍니다. 빈 값은 아직 고르지 않았다는 뜻이라 agy 의 지금 값을 그대로 씁니다.
    this.modes = [{ value: "", label: "Default", description: "" }];
    this.mode = "";
    this.models = [{ value: "", label: "Default model" }];
    this.model = "";
    // 추론 수준입니다. effortLevel 은 사용자가 고른 값, shownEffort 는 agy 가 지금 쓰는 값, levels 는 지금 모델이 받는 수준입니다.
    this.effortLevel = null;
    this.shownEffort = null;
    this.levels = [];
    // 세션 설정을 configOptions 로 받았는지입니다. 못 받으면 modes · models 로 받은 목록과 옛 요청(set_model · set_mode)을 씁니다.
    this.optioned = false;
    // 로그인하지 않아 세션을 못 열었는지입니다(main.js 가 입력 칸 위에 로그인 안내를 띄움).
    this.loggedOut = false;
    this.costTotal = 0;
    // 중계 소켓(또는 중계 없이 띄운 agy)의 id 입니다.
    this.pid = null;
    this.relay = null;
    this.terminal = null;
    this.session = null;
    // 요청 번호는 시각에서 시작합니다. 앱을 다시 켜고 도는 턴에 붙어도, 앞 창이 보낸 요청의 번호와 겹치지 않습니다.
    this.seq = Date.now();
    this.waiting = new Map();
    this.items = new Map();
    // initialize 의 agentCapabilities(loadSession · promptCapabilities · _meta.antigravity)입니다.
    this.caps = {};
    this.turning = false;
    this.turnStarted = 0;
    // 답을 기다리는 session/prompt 의 수입니다. 일하는 중에 보낸 글은 지금 턴에 들어가고(steering), 마지막 답이 오면 턴이 끝난 것입니다.
    this.prompts = 0;
    // 이번 턴에 먼저 온 답들을 합친 것입니다(merge).
    this.result = null;
    // 세션을 여는 일의 약속입니다. 끝나기 전에 보낸 글은 이것을 기다립니다(prepare).
    this.ready = null;
    // 로그인한 뒤 세션을 여는 일의 약속입니다(signedIn).
    this.signing = null;
    // 로그인하기 전이라 열지 못한 세션 id 입니다. 로그인한 뒤 이 세션을 엽니다.
    this.wanted = null;
    // 이어 열 세션을 복제해 여는지입니다(대화 목록의 복제). 복제하면 끕니다(open).
    this.forking = false;
    // HERDR 한국어 판: 이 대화를 띄운 계정(accounts.js)과, 한도 때 옮겨 왔으면 돌아갈 곳({ id, until, pool, model, effort })입니다(main.js 의 comesBack).
    this.account = null;
    this.away = null;
    // 일하는 중에 다시 붙어 지난 글을 아직 불러오지 못했는지입니다. 그 턴이 끝나면 불러옵니다.
    this.missed = false;
    // 다시 붙은 중계가 턴이 끝나면 넣을 글을 쥐고 있는지입니다. 그 글의 턴까지 끝난 뒤에 지난 글을 불러옵니다.
    this.relayQueue = false;
    // 이미 화면에 있는 대화를 다시 여는 중인지입니다. 다시 오는 지난 글을 그리지 않습니다.
    this.quiet = false;
    // 지금 흘러오는 글 항목({ kind, entry })과 이번 턴의 계획 항목입니다.
    this.stream = null;
    this.plan = null;
    // 이 세션에 hc 안내를 보냈는지입니다. 새 세션의 첫 질문에만 붙입니다.
    this.guided = false;
    // HERDR 한국어 판: 하위 에이전트를 마지막으로 살핀 시각과, 띄운 항목 없이 도는 것({ id: 이름 }, 일하는 중에 다시 붙었을 때)입니다.
    this.watchedAt = 0;
    this.orphans = new Map();
    // 이번 턴에 에이전트에게 알린 글입니다. 하위 에이전트를 여럿 띄워도 같은 글은 한 번만 넣습니다(steerNote).
    this.steered = new Set();
  }

  // 지금 모델이 받는 추론 수준입니다. 수준을 고를 수 없는 모델이면 비어 있습니다.
  get efforts() {
    return this.levels;
  }

  async setEffort(value) {
    const before = this.effortLevel;
    this.effortLevel = value;
    if (this.session && this.pid !== null && !(await this.setOption(OPTION.effort, value))) this.effortLevel = before;
    this.showEffort();
    this.ui.relayed(this.saved());
  }

  showEffort() {
    const now = this.shownEffort;
    this.ui.effort?.(now ? this.levels.find(e => e.value === now)?.label ?? now : null);
  }

  // 실패를 대화에 적습니다. agy 가 끝나 답을 못 받은 것은 적지 않습니다.
  failed(what, e) {
    if (e !== STOPPED) this.ui.notice(`${what}: ${e?.message ?? e}`, "error");
  }

  // 세션을 여는 일을 돌립니다. 끝날 때까지 입력을 받지 않고(ui.loading · ui.ready), 그사이 보낸 글은 ready 를 기다립니다.
  prepare(work) {
    this.ui.loading?.();
    const ready = this.ready = work().catch(e => this.failed("session", e)).finally(() => {
      // agy 가 끝났거나(exited 가 알림) 다른 준비가 시작됐으면 그쪽을 따릅니다.
      if (this.ready === ready) this.ui.ready();
    });
    return ready;
  }

  // 세션 설정 하나를 바꿉니다. 바뀌었으면 true 이고, 답으로 온 새 목록을 받습니다(모델을 바꾸면 추론 수준 목록도 바뀝니다).
  async setOption(configId, value) {
    try {
      this.take((await this.call("session/set_config_option", { sessionId: this.session, configId, value }))?.configOptions);
      return true;
    } catch (e) {
      this.failed(configId, e);
      return false;
    }
  }

  // 새 중계를 띄워 붙습니다. session 이 있으면 그 세션을 이어 엽니다(session/load).
  async start(cx, session = null) {
    this.end();
    const token = this.token = {};
    // HERDR 한국어 판: 지금 계정으로 띄웁니다. 기다리는 사이 다른 대화가 계정을 바꿀 수 있어 먼저 정합니다.
    // 한도 때문에 떠났던 계정으로 돌아왔고 그 한도가 풀렸으면 그때의 모델 · 추론 수준으로 되돌립니다.
    // 아직 안 풀렸으면(옮겨 간 계정도 한도에 걸려 돌아옴) 지금 모델로 이어 가고, 풀린 뒤에 되돌립니다(main.js 의 comesBack). 바로 되돌리면 두 계정을 끝없이 오갑니다.
    this.account = activeAccount("antigravity");
    const away = this.away;
    if (away && away.id === this.account && Date.now() >= Math.max(away.until, limitOf("antigravity", away.id, away.pool)?.until ?? 0)) Object.assign(this, { model: this.away.model, effortLevel: this.away.effort, away: null });
    // 중계는 프로그램을 못 찾으면 까닭을 남기지 않고 끝나므로, 띄우기 전에 설치됐는지 봅니다.
    // 앱의 knownAgents 가 macOS 는 로그인 셸, 윈도우는 코어의 PowerShell 로 PATH 를 찾습니다(못 물으면 띄워 봄).
    const found = await knownAgents({}).then(list => list.some(a => a.key === "antigravity" && a.installed), () => true);
    if (token !== this.token) return;
    if (!found) {
      this.ui.notice("Antigravity CLI (agy) is not installed. Install it, then open a new chat.", "error");
      this.ui.exited("", cx);
      return;
    }
    // 그 계정을 못 열면 다른 계정으로 띄우지 않고 까닭을 적습니다.
    try {
      await ready("antigravity", this.account);
    } catch (e) {
      if (token !== this.token) return;
      this.ui.notice(`Couldn't open this Antigravity account: ${e?.message ?? e}`, "error");
      this.ui.exited("", cx);
      return;
    }
    if (token !== this.token) return;
    let relay = null;
    try {
      relay = await launch("antigravity", withAccount("antigravity", ["agy", "acp"], this.account), this.folder);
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
        // 중계를 못 띄우면 agy 를 바로 띄웁니다(다른 에이전트가 이 대화에 보낼 수 없습니다).
        const proc = splitEnv(withAccount("antigravity", ["agy", "acp"], this.account));
        this.pid = startProcess(proc.command, proc.args, { cwd: this.folder, env: proc.env });
      }
    } catch (e) {
      this.ui.notice(`agy acp: ${e?.message ?? e}`, "error");
      this.end();
      this.ui.relayed(null);
      this.ui.exited("", cx);
      return;
    }
    const pid = this.pid;
    cx.spawn(async cx => this.pump(pid, cx));
    await this.prepare(async () => {
      await this.initialize(null);
      await this.open(session);
    });
  }

  // 돌고 있는 중계에 다시 붙습니다(앱을 다시 켰을 때). 쉬는 중이면 session/load 로 지난 글을 다시 그립니다.
  async attach(cx, relay) {
    this.relay = relay;
    this.account = relay.account ?? null;
    this.away = relay.away ?? null;
    // 일하는 중에 붙으면 지난 글을 불러오지 않으므로, 저장해 둔 모드 · 모델 목록으로 단추를 채웁니다.
    if (relay.modes?.length) this.modes = relay.modes;
    if (relay.models?.length) this.models = relay.models;
    if (relay.efforts?.length) this.levels = relay.efforts;
    this.effortLevel = relay.effort ?? null;
    this.shownEffort = relay.shownEffort ?? null;
    this.optioned = Boolean(relay.optioned);
    this.showEffort();
    this.guided = relay.guided ?? true;
    this.pid = await connect(relay, cx);
    const pid = this.pid;
    const hello = await this.hello(pid, cx);
    this.host(hello);
    cx.spawn(async cx => this.pump(pid, cx));
    await this.prepare(async () => {
      await this.initialize(hello.init?.result ?? null);
      // 로그인하기 전이라 열지 못한 세션이 있으면(saved 의 session) 그것을 엽니다.
      if (!this.session) return this.open(relay.session ?? null);
      this.missed = !this.ui.entries.length;
      if (this.missed && !this.prompts && hello.state !== "blocked") await this.reload();
    });
  }

  // 지난 글을 처음부터 다시 그립니다. 못 불러오면 지금 화면을 그대로 둡니다.
  async reload() {
    const shown = this.ui.entries;
    this.missed = false;
    if (!this.caps.loadSession) return;
    this.ui.entries = [];
    try {
      await this.adopt(await this.loadSession(this.session));
      // 방금 끝난 턴의 알림(멈춤 · 오류 · 걸린 시간)은 agy 가 다시 보내지 않으므로 이어 붙입니다.
      this.ui.entries.push(...shown.filter(e => e.kind === "notice"));
    } catch (e) {
      this.ui.entries = shown;
      // 로그인이 풀렸으면 로그인한 뒤에 불러옵니다(signedIn).
      if (this.needsLogin(e)) this.missed = true;
      else this.failed("history", e);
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
        // 파일 읽기 · 쓰기와 터미널은 agy 가 스스로 합니다.
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: "herdr", title: "Herdr", version: "1" },
      });
      this.caps = r.agentCapabilities ?? {};
    } catch (e) {
      if (e === STOPPED) throw e;
      this.failed("initialize", e);
    }
  }

  // 구글 계정으로 로그인합니다. agy 가 브라우저를 열고, 로그인을 마치면 답이 옵니다. 돌려주는 것은 sessions.js 의 claudeLogin 과 같습니다.
  // 로그인하면 이 agy 에 바로 세션을 엽니다(다시 띄우지 않음). 터미널에서 이미 로그인했으면 묻지 않고 엽니다.
  // agy 가 끝났으면 다시 띄웁니다. 대화 중에 로그인이 풀렸으면 열린 세션을 그대로 씁니다.
  login(cx) {
    let cancel = () => {};
    const canceled = new Promise(resolve => { cancel = () => resolve({ ok: false, error: null }); });
    const asked = async () => {
      if (this.pid === null) await this.start(cx, this.session ?? this.wanted);
      // 띄우지 못한 까닭은 start 가 대화에 적습니다.
      if (this.pid === null) return { ok: false, error: null };
      await this.ready;
      if (this.loggedOut && !this.session) await this.signedIn();
      if (this.loggedOut) {
        await this.call("authenticate", { methodId: GOOGLE_LOGIN });
        await this.signedIn();
      }
      return { ok: !this.loggedOut, error: this.loggedOut ? "Antigravity is still not logged in" : null };
    };
    return { done: Promise.race([asked().catch(e => ({ ok: false, error: e?.message ?? String(e) })), canceled]), cancel };
  }

  // 로그인한 뒤 세션을 엽니다. 취소하고 다시 눌러 로그인 답이 둘 와도 한 번만 엽니다.
  // 취소한 뒤 브라우저에서 로그인을 마친 것도 여기로 와서, 로그인 안내를 내립니다(ui.loginDone).
  signedIn() {
    return this.signing ??= (async () => {
      if (!this.loggedOut) return;
      if (!this.session) await this.prepare(() => this.open(this.wanted));
      else {
        this.loggedOut = false;
        if (this.missed) await this.prepare(() => this.reload());
      }
      if (!this.loggedOut) this.ui.loginDone?.();
    })().finally(() => { this.signing = null; });
  }

  // 로그인이 안 됐거나 풀린 오류(-32000 Authentication required)면 로그인 안내를 띄우고 true 를 돌려줍니다.
  needsLogin(e) {
    if (!AUTH.test(String(e?.message ?? e))) return false;
    this.loggedOut = true;
    this.ui.loginRequired?.();
    return true;
  }

  // 세션을 열 때 같이 보내는 값입니다. 중계(코어 터미널)에서 돌고 agy 가 받으면 hc 안내를 시스템 프롬프트 끝에 붙입니다.
  opening() {
    const append = this.relay && this.caps._meta?.antigravity?.systemPrompt?.append;
    return { cwd: this.folder, mcpServers: [], ...(append ? { _meta: { antigravity: { systemPrompt: { append: hcGuide("antigravity") } } } } : {}) };
  }

  // 세션을 엽니다. 이어 열 세션이 있고 agy 가 이어 열기를 받으면 session/load, 아니면 session/new 입니다.
  async open(session) {
    let r = null;
    try {
      if (session && this.forking) {
        // 복제: 같은 기록을 가진 새 세션을 만들고(session/fork) 그것을 엽니다. 못 하면 원래 대화를 열지 않고 알립니다.
        if (!this.caps.sessionCapabilities?.fork) throw new Error("this version of agy can't duplicate a chat");
        const copy = (await this.call("session/fork", { sessionId: session, ...this.opening() })).sessionId;
        this.forking = false;
        r = await this.loadSession(copy);
      } else if (session && this.caps.loadSession) {
        // 지난 세션이 없어졌으면(다른 기기의 대화 · 지운 대화) 새 세션을 엽니다. 로그인 문제는 아래에서 다룹니다.
        r = await this.loadSession(session).catch(e => { if (e === STOPPED || AUTH.test(String(e?.message ?? e))) throw e; return null; });
      }
      if (!r) {
        if (session) this.ui.notice("Antigravity could not reopen the previous chat", "dim");
        const opening = this.opening();
        r = await this.call("session/new", opening);
        this.session = r.sessionId ?? null;
        this.guided = Boolean(opening._meta);
      }
    } catch (e) {
      // 로그인하지 않은 agy 는 세션을 만들지 못합니다. 이어 열 세션은 로그인한 뒤에 엽니다.
      if (this.needsLogin(e)) {
        this.wanted = session;
        this.session = null;
        this.ui.relayed(this.saved());
      } else {
        if (this.forking) this.forking = false, this.wanted = null;
        this.failed("session", e);
      }
      return;
    }
    this.loggedOut = false;
    this.wanted = null;
    await this.adopt(r, !session);
    this.ui.relayed(this.saved());
  }

  // 지난 세션을 엽니다. agy 가 지난 글을 session/update 로 다시 보내고, 그것을 항목으로 그립니다.
  // 대화가 이미 화면에 있으면(agy 가 끝나 다시 띄움) 또 그리지 않습니다.
  async loadSession(id) {
    this.session = id;
    // 이어 여는 세션은 첫 질문에 이미 안내를 받았습니다.
    this.guided = true;
    this.items = new Map();
    this.stream = null;
    this.quiet = this.ui.entries.some(e => e.kind === "user" || e.kind === "assistant");
    try {
      return await this.call("session/load", { sessionId: id, ...this.opening() });
    } finally {
      this.quiet = false;
      this.stream = null;
      for (const t of this.items.values()) {
        if (t.status === "running") t.status = "done";
        t.open = false;
      }
      // HERDR 한국어 판: 턴에 넣었던 Herdr 의 안내(steerNote)는 사용자가 쓴 글로 다시 오므로, 그때처럼 흐린 알림으로 되돌립니다.
      for (const e of this.ui.entries) if (e.kind === "user" && e.text?.startsWith("Herdr: ")) Object.assign(e, { kind: "notice", tone: "dim" });
    }
  }

  // 세션 설정 목록(configOptions)에서 모델 · 추론 수준 · 권한 모드를 받습니다. 받은 것이 있으면 true 입니다.
  take(options) {
    if (!Array.isArray(options)) return false;
    const of = id => options.find(o => o.id === id || o.category === id);
    const model = of(OPTION.model), mode = of(OPTION.mode), effort = of(OPTION.effort);
    if (model && choices(model).length) {
      this.models = choices(model).map(m => ({ value: m.value, label: m.name ?? m.value, description: m.description ?? "" }));
      this.model = model.currentValue ?? this.models[0].value;
    }
    if (mode && choices(mode).length) {
      this.modes = choices(mode).map(m => modeOf(m.value, m.name, m.description));
      this.mode = mode.currentValue ?? this.modes[0].value;
    }
    this.levels = choices(effort).map(e => ({ value: e.value, label: EFFORTS[e.value] ?? e.name ?? e.value }));
    this.shownEffort = effort?.currentValue ?? null;
    this.showEffort();
    return Boolean(model || mode || effort);
  }

  // 세션의 모드 · 모델 목록을 받고, 저장해 둔 값(다시 켤 때)이 있으면 그것으로 맞춥니다. fresh 는 새로 연 세션인지입니다.
  async adopt(r, fresh = false) {
    const wantMode = this.mode, wantModel = this.model, wantEffort = this.effortLevel;
    const wantName = this.models.find(m => m.value === wantModel)?.label ?? wantModel;
    const modes = r?.modes?.availableModes ?? [];
    if (modes.length) {
      this.modes = modes.map(m => modeOf(m.id, m.name, m.description));
      this.mode = r.modes.currentModeId ?? this.modes[0].value;
    }
    const models = r?.models?.availableModels ?? [];
    if (models.length) {
      this.models = models.map(m => ({ value: m.modelId, label: m.name ?? m.modelId, description: m.description ?? "" }));
      this.model = r.models.currentModelId ?? this.models[0].value;
    }
    this.optioned = this.take(r?.configOptions);
    // HERDR 한국어 판: 이 계정에서 쓸 수 있는 모델 목록을 둡니다. 기본 계정의 것은 다른 대화 탭이 맡길 후보로 씁니다(roster.js 의 candidatesOf).
    // plan 은 이 계정의 요금제입니다. 세션을 열 때만 알려 줘, 대화 목록의 머리줄(sessions.js 의 antigravityAccount)이 여기서 읽습니다.
    const tier = r?._meta?.antigravity?.tier;
    const plan = tier ? (tier.id === "free-tier" ? "Free" : tier.name ?? null) : agyFacts(this.account)?.plan ?? null;
    if (this.optioned || models.length) setAgyFacts(this.account, { at: Date.now(), models: this.models, plan });
    if (wantMode && wantMode !== this.mode && this.modes.some(m => m.value === wantMode)) await this.setMode(wantMode);
    if (wantModel && wantModel !== this.model && this.models.some(m => m.value === wantModel)) await this.setModel(wantModel);
    // 계정마다 쓸 수 있는 모델이 다릅니다(무료 계정에는 Neon · Carbon 이 없음). 고른 모델이 없으면 agy 가 정한 모델로 이어 가고 알립니다.
    else if (wantModel && this.models.length && wantModel !== this.model) {
      this.ui.notice(`This account doesn't have ${wantName}, so this chat continues with ${this.models.find(m => m.value === this.model)?.label ?? this.model}.`, "dim");
    }
    // HERDR 한국어 판: 새 대화인데 agy 가 정한 모델을 설정 › 모델에서 뺐으면 다른 모델로 시작합니다.
    else if (fresh && !wantModel) {
      const start = freshModel("antigravity", this.models.map(m => ({ ...m, isDefault: m.value === this.model })));
      if (start) await this.setModel(start);
    }
    if (wantEffort && wantEffort !== this.shownEffort && this.levels.some(e => e.value === wantEffort)) await this.setEffort(wantEffort);
  }

  // 대화 탭에 다시 붙을 때 쓰는 값입니다(main.js 가 창 id 와 함께 둡니다).
  saved() {
    return this.relay ? { ...this.relay, account: this.account, away: this.away, session: this.session ?? this.wanted, model: this.model, mode: this.mode, effort: this.effortLevel, shownEffort: this.shownEffort,
      modes: this.modes, models: this.models, efforts: this.levels, optioned: this.optioned, guided: this.guided } : null;
  }

  // 소켓만 닫습니다. 중계와 agy 는 계속 돕니다(앱을 끌 때).
  detach() {
    if (this.pid !== null) stopProcess(this.pid);
    this.pid = null;
    this.ready = null;
    // 돌던 턴은 여기서 끊깁니다. 다시 띄운 agy 의 첫 턴이 이 턴에 이어지지 않게 비웁니다.
    this.prompts = 0;
    this.turning = false;
    this.result = null;
    this.relayQueue = false;
    for (const w of this.waiting.values()) w.reject(STOPPED);
    this.waiting.clear();
  }

  // 중계와 agy 를 끝냅니다(탭을 닫을 때).
  end() {
    this.token = null;
    this.detach();
    if (this.relay) end(this.relay.name);
    this.relay = null;
    this.terminal = null;
  }

  async pump(pid, cx) {
    this.redraw = () => this.ui.changed(cx);
    for (;;) {
      const line = await readProcess(pid);
      if (line === null || pid !== this.pid) break;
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
    // 대화 목록에서 다른 창 옆으로 옮기는 중이면 새 창이 중계를 넘겨받았으므로 끝내지 않습니다.
    if (moving(this.ui.pane)) {
      this.detach();
      this.relay = null;
      return;
    }
    const errors = (this.relay ? this.exitErrors ?? "" : processErrors(pid)).trim();
    this.exitErrors = null;
    this.end();
    for (const t of this.items.values()) if (t.status === "running") t.status = "stopped";
    this.ui.relayed(null);
    this.ui.exited(errors, cx);
  }

  // 중계가 보낸 줄입니다: 인사 · 다른 에이전트가 넣은 글 · 그 턴의 끝 · agy 가 끝남.
  host(h) {
    switch (h.type) {
      case "hello":
        this.terminal = h.terminal ?? null;
        if (h.session) this.session = h.session;
        // 도는 턴에 다시 붙었습니다. 그 턴의 끝은 중계가 prompt_done 으로 알립니다.
        this.prompts = h.prompts ?? 0;
        this.relayQueue = Boolean(h.queued);
        if (this.prompts) this.begin();
        this.ui.attached(this.prompts > 0);
        return;
      case "input":
        this.ui.received(h.text ?? "");
        this.relayQueue = false;
        this.prompts += 1;
        this.begin();
        return;
      case "prompt_done":
        this.answered(h.result ?? null, h.error ? new Error(h.error.message ?? "error") : null);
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
      if (!this.write({ id, method, params })) return reject(new Error("agy is not running"));
      this.waiting.set(id, { resolve, reject });
    });
  }

  notify(method, params) {
    this.write({ method, params });
  }

  // 글 · 붙인 파일(resource_link) · 그림을 보냅니다. 일하는 중이면 agy 가 지금 턴에 넣어 하던 일의 방향을 바꿉니다(steering).
  // HERDR 한국어 판: into 는 지금 턴에만 넣을 글(맡긴 일의 알림)입니다. 턴이 막 끝났거나 agy 가 거절하면 false 를 돌려줍니다(답은 턴이 끝날 때 옴).
  async send(text, cx, images = [], files = [], into = false) {
    if (into) return this.midTurn && await this.prompt([{ type: "text", text }], true) !== false ? undefined : false;
    const prompt = [];
    if (text) prompt.push({ type: "text", text });
    for (const f of files) prompt.push({ type: "resource_link", uri: `file://${f.path}`, name: f.path.split("/").pop() || f.path });
    if (images.length) {
      if (this.caps.promptCapabilities?.image) for (const i of images) prompt.push({ type: "image", mimeType: i.mediaType, data: i.data });
      else this.ui.notice("Antigravity did not accept pictures", "dim");
    }
    // HERDR 한국어 판: 보낼 것이 없으면(그림을 받지 않는 세션에 그림만) 쉬는 중이면 턴을 닫고,
    // 일하는 중에 보탠 것이면 지금 턴은 그대로 두고 그 글만 이 턴의 글에서 뺍니다.
    if (!prompt.length) return this.turning ? this.ui.unsent?.() : this.ui.done("");
    try {
      if (this.pid === null) await this.start(cx, this.session ?? this.wanted);
      await this.ready;
      if (!this.session && !this.loggedOut && this.pid !== null) await this.prepare(() => this.open(this.wanted));
      // HERDR 한국어 판: 세션을 열지 못해 턴을 시작하지 못했습니다(턴 기록에는 남기지 않음).
      if (!this.session || this.pid === null) {
        if (this.loggedOut) this.ui.notice("Not sent because you aren't logged in. Log in first.", "error");
        return this.ui.done({ end: "error", started: false });
      }
      prompt.push(...this.guide());
      await this.prompt(prompt);
    } catch (e) {
      this.ui.notice(String(e?.message ?? e), "error");
      // HERDR 한국어 판: 턴을 시작하지 못했습니다. 턴 기록에는 오류로 남깁니다.
      this.ui.done({ end: "error" });
    }
  }

  // 중계(코어 터미널)에서 도는데 시스템 프롬프트에 안내를 붙이지 못했으면(옛 판), 새 세션의 첫 질문에 내장 자료로 붙입니다.
  guide() {
    if (!this.relay || this.guided || !this.caps.promptCapabilities?.embeddedContext) return [];
    this.guided = true;
    this.ui.relayed(this.saved());
    return [{ type: "resource", resource: { uri: GUIDE_URI, mimeType: "text/markdown", text: hcGuide("antigravity") } }];
  }

  begin() {
    this.turning = true;
    this.result = null;
    this.turnStarted = Date.now();
    this.stream = null;
    this.plan = null;
    this.steered = new Set();
  }

  // HERDR 한국어 판: Herdr 가 에이전트에게 알리는 글을 지금 턴에 넣고 화면에도 흐리게 보입니다(codex.js 의 steerNote 와 같은 일). 턴이 없으면 넣지 않습니다.
  steerNote(text) {
    if (!text || !this.session || !this.turning || this.pid === null || this.steered.has(text)) return;
    this.steered.add(text);
    this.ui.notice(text, "dim");
    this.prompt([{ type: "text", text }]);
  }

  async prompt(prompt, into = false) {
    if (!this.turning) {
      this.begin();
      // 보탠 글을 준비하는 사이 앞 턴이 끝났으면, 이 글이 새 턴을 엽니다.
      this.ui.working?.();
    }
    // 일하는 중에 보탠 글 뒤의 답은 그 글 아래에 새 항목으로 시작합니다.
    this.stream = null;
    this.prompts += 1;
    let r = null, error = null;
    try {
      r = await this.call("session/prompt", { sessionId: this.session, prompt });
    } catch (e) {
      // agy 가 끝났거나 소켓을 닫았습니다. 끊긴 턴은 main.js 의 exited 가 남깁니다.
      if (e === STOPPED) return;
      error = e;
    }
    // HERDR 한국어 판: 거절된 알림은 다시 전하므로(send 의 into) 오류로 적지 않습니다. 이 턴의 마지막 답이면 턴의 끝이라 그대로 넘깁니다.
    this.answered(r, into && this.prompts > 1 ? null : error);
    return !error;
  }

  // HERDR 한국어 판: 지금 글을 넣을 수 있는 턴이 돌고 있는지입니다(main.js 의 takesNotes).
  get midTurn() {
    return this.pid !== null && Boolean(this.session) && this.turning;
  }

  // session/prompt 하나의 답이 왔습니다. 같은 턴에 보탠 글의 답이 남아 있으면 턴은 아직 끝나지 않았습니다.
  answered(r, error) {
    this.prompts = Math.max(0, this.prompts - 1);
    this.result = merge(this.result, r);
    if (!this.prompts) return this.finish(this.result, error);
    if (error) this.ui.notice(String(error.message ?? error), "error");
  }

  // 턴이 끝났습니다. 시간과 토큰을 적습니다.
  // HERDR 한국어 판: 지금 모델이 쓰는 한도입니다. agy 는 한도를 Gemini 모델끼리, 그 밖의 모델끼리 같이 쓰게 합니다(sessions.js 의 antigravityLimits).
  get pool() {
    return !this.model || /^gemini/i.test(this.model) ? "gemini" : "other";
  }

  // HERDR 한국어 판: 한도에 걸린 턴이면 풀리는 시각을 먼저 알리고(ui.limited) 끝냅니다. 글에 시각이 없으면 다 쓴 한도의 시각을 agy 에 묻습니다.
  finish(r, error) {
    const text = error ? String(error.message ?? error) : "";
    if (!looksLimited(text)) return this.close(r, error);
    const at = limitResetFromText(text);
    if (at) {
      this.ui.limited?.(at);
      return this.close(r, error);
    }
    const pid = this.pid, pool = this.pool;
    return antigravityUsage(this.account).catch(() => []).then(list => {
      // 묻는 사이 보탠 글이 있으면 그 글의 답이 턴을 끝냅니다.
      if (pid !== this.pid || this.prompts) return;
      const used = list.filter(u => (u.extra ? "other" : "gemini") === pool && u.percent >= 99.5 && u.resets).map(u => u.resets);
      this.ui.limited?.(used.length ? Math.max(...used) : null);
      this.close(r, error);
      this.redraw?.();
    });
  }

  close(r, error) {
    this.turning = false;
    this.stream = null;
    // HERDR 한국어 판: agy 는 하위 에이전트가 모두 끝나야 턴을 끝냅니다. 그래서 남은 하위 에이전트 항목은 끝난 것으로 둡니다.
    const ended = !error && r?.stopReason !== "cancelled";
    for (const t of this.items.values()) if (t.status === "running") t.status = ended && t.launched ? "done" : "stopped";
    this.ui.settle();
    if (error) this.needsLogin(error) || this.ui.notice(String(error.message ?? error), "error");
    else if (r?.stopReason === "cancelled") this.ui.notice("Stopped", "dim");
    else if (r?.stopReason === "refusal") this.ui.notice("Antigravity refused to continue", "error");
    else if (r?.stopReason === "max_tokens") this.ui.notice("Stopped at the token limit", "dim");
    // 출력 토큰에는 생각에 쓴 토큰(thoughtTokens)을 더합니다. agy 는 금액을 알리지 않습니다.
    const u = r?.usage;
    // HERDR 한국어 판: 턴 기록(turnlog.js)에는 캐시 안 된 입력(입력 토큰은 캐시 읽기를 포함함)과 끝난 상태를 넘깁니다.
    // 토큰 · 턴 요청 한도로 멈춘 턴은 limit, 거절은 refused 입니다.
    // 토큰 수가 없는 사용량(usage: {})은 모름으로 둡니다. 사용량 한도 오류는 limit 입니다.
    const stop = r?.stopReason;
    const known = counted(u);
    this.ui.done({ ms: this.turnStarted ? Date.now() - this.turnStarted : undefined,
      input: known ? u.inputTokens : undefined, output: known ? u.outputTokens + (u.thoughtTokens ?? 0) : undefined,
      uncached: known ? Math.max(0, u.inputTokens - (u.cachedReadTokens ?? 0)) : undefined,
      cacheRead: known ? u.cachedReadTokens : undefined, reasoning: known ? u.thoughtTokens : undefined,
      end: error ? (looksLimited(String(error.message ?? error)) ? "limit" : "error")
        : stop === "cancelled" ? "stopped" : stop === "refusal" ? "refused" : stop === "max_tokens" || stop === "max_turn_requests" ? "limit" : "ok" });
    if (this.missed && !this.loggedOut && !this.relayQueue && this.session && this.pid !== null) this.prepare(() => this.reload());
  }

  interrupt() {
    if (!this.session || !this.turning) return;
    this.notify("session/cancel", { sessionId: this.session });
  }

  async setModel(value) {
    const before = this.model;
    this.model = value;
    if (this.session && this.pid !== null) {
      // HERDR 한국어 판: 바꾸지 못했으면 원래 모델로 되돌립니다(턴 기록이 실제로 쓰는 모델을 남기게).
      if (this.optioned) {
        if (!(await this.setOption(OPTION.model, value))) this.model = before;
        // 고른 추론 수준을 새 모델도 받으면 이어 갑니다.
        else if (this.effortLevel && this.effortLevel !== this.shownEffort && this.levels.some(e => e.value === this.effortLevel)) await this.setOption(OPTION.effort, this.effortLevel);
      } else await this.call("session/set_model", { sessionId: this.session, modelId: value }).catch(e => {
        this.model = before;
        this.failed("model", e);
      });
    }
    this.ui.relayed(this.saved());
  }

  async setMode(value) {
    const before = this.mode;
    this.mode = value;
    if (this.session && this.pid !== null) {
      await this.call("session/set_mode", { sessionId: this.session, modeId: value }).catch(e => {
        this.mode = before;
        this.failed("mode", e);
      });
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
    if (this.quiet && REPLAYED.includes(u.sessionUpdate)) return;
    switch (u.sessionUpdate) {
      // HERDR 한국어 판: 입력 칸의 / 목록에 쓸 명령입니다.
      case "available_commands_update":
        this.commands = (u.availableCommands ?? []).map(c => ({ name: c.name, description: c.description ?? "", hint: c.input?.hint ?? "", prefix: "/" }));
        return;
      // 이어 열 때 agy 가 다시 보내는 사용자 글입니다.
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
      case "config_option_update":
        this.take(u.configOptions);
        this.ui.relayed(this.saved());
        return;
      // 문맥 창을 얼마나 썼는지입니다(used · size 는 토큰 수).
      case "usage_update":
        if (typeof u.used === "number" && u.size > 0) this.ui.context?.({ percent: Math.round(u.used / u.size * 100), used: u.used, max: u.size });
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

  // 도구 호출(tool_call)과 그 갱신(tool_call_update)을 한 항목으로 둡니다. asked 는 허용을 묻는 도구입니다.
  tool(u, asked = false) {
    const id = u.toolCallId;
    if (!id) return null;
    let t = this.items.get(id);
    // HERDR 한국어 판: 하위 에이전트가 쓴 도구는 그 에이전트의 기록(subagentLog)에서 보이고, 이 대화에는 허용을 묻는 것만 그립니다.
    if (!t && !asked && fromChild(id)) return null;
    if (!t) {
      t = this.ui.add({ kind: "tool", verb: VERBS[u.kind] ?? "Tool", target: "", detail: "", output: "", status: "running" });
      this.items.set(id, t);
    }
    this.stream = null;
    if (u.kind) t.verb = VERBS[u.kind] ?? "Tool";
    // HERDR 한국어 판: agy 는 명령마다 무엇을 하는지 한 줄(toolSummary)을 같이 보냅니다. Claude 의 명령 설명처럼 그 글을 보이고,
    // 실제 명령은 펼친 칸에 둡니다. 승인을 물을 때는 칸이 펼쳐져 있어, 요약만 보고 허용하는 일이 없습니다.
    // command 는 턴 기록이 읽기 · 고치기 · 맡기기 명령을 가려내는 데도 씁니다.
    const input = u.rawInput ?? {}, command = input.CommandLine ?? input.command;
    if (typeof command === "string") t.command = command;
    if (typeof input.toolSummary === "string" && input.toolSummary.trim()) t.about = firstLine(input.toolSummary.trim());
    if (t.about) t.target = t.about;
    // 파일 도구의 제목은 "File <경로>" 입니다. 앞에 읽기 · 고치기가 붙으므로 경로만 보입니다.
    else if (u.title) t.target = firstLine(u.title).replace(/^File (?=\S)/, "");
    else if (!t.target && u.locations?.length) t.target = u.locations.map(l => relative(l.path, this.folder)).join(", ");
    if (u.rawInput && !t.detail) t.detail = typeof command === "string" ? fence(command, "bash") : fence(JSON.stringify(u.rawInput, null, 2), "json");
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
    if (u.name === SPAWN) this.spawned(t, u.rawInput ?? {});
    return t;
  }

  // HERDR 한국어 판: 하위 에이전트를 띄운 항목입니다. Claude · Codex 처럼 에이전트 줄로 보이고, 끝날 때까지 도는 중으로 둡니다(watchAgents).
  // Model 을 정하지 않거나 inherit 면 이 대화의 모델로 돕니다(inherited, 턴 기록이 셈).
  // 그림 만들기(image-generator)는 모델에 일을 맡긴 것이 아니라 그림 도구를 부른 것이라 맡김으로 세지 않습니다(uncounted).
  spawned(t, input) {
    const inherited = !input.Model || input.Model === "inherit";
    Object.assign(t, { verb: "Agent", name: "agent", target: firstLine(input.Role || input.TypeName || ""), prompt: input.Prompt ?? "", inherited,
      uncounted: input.TypeName === "image-generator",
      model: inherited ? this.models.find(m => m.value === this.model)?.label ?? null : input.Model });
    if (t.status !== "done") return;
    t.launched = true;
    t.status = "running";
    // 모델 없이 띄웠거나, 탐색 중인 등급인데 다음이 다른 회사면 이 턴에 알립니다(Claude 의 Agent 훅 · codex.js 와 같은 일).
    // Model 은 "Gemini Carbon (High)" 처럼 모델 이름 뒤에 추론 수준을 붙인 값입니다.
    if (t.uncounted) return;
    const name = String(input.Model ?? "").replace(/\s*\([^)]*\)$/, "");
    this.steerNote(inherited ? inheritedNote("invoke_subagent", this.model) : redirectNote("antigravity", this.models.find(m => m.label === name || m.value === name)?.value));
  }

  // 이 대화가 띄운 하위 에이전트의 대화들입니다: [{ id, busy, killed }]. DB 를 못 읽으면 null 입니다.
  async children() {
    const rows = this.session ? await readSqlite(`${AGY()}/conversation_summaries.db`, CHILDREN, [this.session]).catch(() => null) : null;
    return rows?.map(([id, busy, killed]) => ({ id, busy: Boolean(busy), killed: Boolean(killed) })) ?? null;
  }

  // 하위 대화가 받은 일(기록의 첫 줄)과 가장 많이 같은 글로 띄운 것을 고릅니다. 이름이 같은 것을 여럿 띄워도 섞이지 않습니다.
  // 띄운 글이 없는 대화(그림 만들기 도구가 스스로 띄운 것 등)는 null 입니다.
  async spawnOf(id, spawns) {
    const first = parsed((await readLines(transcript(id), { count: 1 }).catch(() => null))?.[0] ?? "")?.content;
    if (!first) return null;
    const got = squeeze(first.slice(first.indexOf(" content=") + 9));
    let best = null, most = 0;
    for (const s of spawns) {
      const want = squeeze(s.prompt), same = alike(got, want);
      if (same > most && same >= Math.min(40, want.length)) { best = s; most = same; }
    }
    return best;
  }

  // 에이전트 항목마다 그 하위 대화의 id(child)를 적습니다. 이미 적은 것은 다시 찾지 않습니다.
  async link(kids) {
    const agents = [...this.items.values()].filter(t => t.verb === "Agent");
    for (const k of kids) {
      if (agents.some(t => t.child === k.id)) continue;
      const t = await this.spawnOf(k.id, agents.filter(t => !t.child));
      if (t) t.child = k.id;
    }
    return agents;
  }

  // 띄운 하위 에이전트가 끝났는지 2초마다 봅니다. main.js 의 1초 반복이 부르고, 화면에 바뀐 것이 있으면 true 입니다.
  async watchAgents() {
    const open = [...this.items.values()].some(t => t.verb === "Agent" && t.launched && (t.status === "running" || !t.told));
    // 일하는 중에 다시 붙은 창에는 지난 항목이 없어, 도는 하위 에이전트를 작업 목록에 둡니다.
    const blind = this.missed && this.turning;
    if (this.watching || (!open && !blind && !this.orphans.size) || Date.now() - this.watchedAt < 2000) return false;
    this.watching = true;
    this.watchedAt = Date.now();
    try {
      const kids = await this.children();
      // DB 가 없는 판이거나 못 읽었으면 1분 뒤에 다시 봅니다. 그때까지는 턴이 끝날 때 함께 끝난 것으로 둡니다(finish).
      if (!kids) { this.watchedAt += 58000; return false; }
      let changed = false;
      for (const t of await this.link(kids)) {
        const kid = kids.find(k => k.id === t.child);
        if (!t.launched || (t.told && t.status !== "running")) continue;
        if (!kid) {
          // 끝난 항목의 기록이 끝내 없으면(지운 대화) 그만 찾습니다.
          if (t.status !== "running" && (t.tries = (t.tries ?? 0) + 1) >= 5) t.told = true;
          continue;
        }
        // 일을 받기 직전이나 단계 사이에 잠깐 쉬는 것으로 보일 수 있어, 이어서 두 번 쉬어야 끝난 것으로 봅니다.
        t.idle = kid.busy ? 0 : (t.idle ?? 0) + 1;
        if (t.status === "running" && t.idle < 2) continue;
        if (t.status === "running") t.status = kid.killed ? "stopped" : "done";
        t.output = await this.report(t.child) || t.output;
        t.told = changed = true;
      }
      const names = blind ? await this.unseen(kids.filter(k => k.busy)) : new Map();
      for (const [id, s] of names) if (!this.orphans.has(id)) {
        this.ui.taskStarted?.({ id, kind: "local_agent", description: s.target, model: s.model, background: false });
        changed = true;
      }
      for (const id of this.orphans.keys()) if (!names.has(id)) { this.ui.taskEnded?.(id); changed = true; }
      this.orphans = names;
      return changed;
    } finally {
      this.watching = false;
    }
  }

  // 항목 없이 도는 하위 에이전트의 이름 · 모델입니다: Map(id → { target, model }). 부모 대화의 기록에서 띄운 글을 찾습니다.
  async unseen(kids) {
    const found = new Map(), fresh = kids.filter(k => !this.orphans.has(k.id));
    for (const k of kids) if (this.orphans.has(k.id)) found.set(k.id, this.orphans.get(k.id));
    if (!fresh.length) return found;
    const lines = await readLines(transcript(this.session), { from: "end", count: 50, contains: [SPAWN] }).catch(() => null);
    const spawns = (lines ?? []).flatMap(l => parsed(l)?.tool_calls ?? []).filter(c => c.name === SPAWN).map(c => {
      const a = c.args ?? {}, model = plain(a.Model);
      return { prompt: plain(a.Prompt), target: firstLine(plain(a.Role) || plain(a.TypeName)), model: model && model !== "inherit" ? model : this.models.find(m => m.value === this.model)?.label ?? null };
    });
    for (const k of fresh) {
      const s = await this.spawnOf(k.id, spawns);
      if (s) { found.set(k.id, s); spawns.splice(spawns.indexOf(s), 1); }
    }
    return found;
  }

  // 하위 에이전트가 이 대화에 보낸 마지막 보고입니다. 보내지 않았으면 마지막 답입니다.
  async report(id) {
    const lines = (await readLines(transcript(id), { from: "end", count: 20, contains: ['"PLANNER_RESPONSE"'] }).catch(() => null) ?? []).map(parsed).filter(Boolean).reverse();
    const sent = lines.flatMap(l => l.tool_calls ?? []).find(c => c.name === "send_message");
    return plain(sent?.args?.Message) || (lines.find(l => l.content)?.content ?? "").trim();
  }

  // 하위 에이전트 기록의 단계입니다: [{ kind: "tool" | "text", text }].
  async subagentLog(t) {
    // 작업 목록에만 있는 것(t.task)은 작업 id 가 하위 대화의 id 입니다. 기록 첫 줄의 시각을 시작한 때(t.since)로 적습니다.
    if (!t.child && t.task) t.child = t.task;
    if (!t.child) await this.link(await this.children() ?? []);
    if (!t.child) return null;
    if (!t.dated) {
      const first = parsed((await readLines(transcript(t.child), { count: 1 }).catch(() => null))?.[0] ?? "");
      if (first) { t.dated = true; t.since = Date.parse(first.created_at) || t.since; }
    }
    const steps = [];
    for (const l of await readLines(transcript(t.child), { from: "end", count: 200, contains: ['"PLANNER_RESPONSE"'] }).catch(() => null) ?? []) {
      const o = parsed(l);
      if (o?.content?.trim()) steps.push({ kind: "text", text: o.content.trim() });
      for (const c of o?.tool_calls ?? []) {
        const a = c.args ?? {};
        steps.push({ kind: "tool", text: `${STEPS[c.name] ?? c.name} ${firstLine(plain(a.toolSummary ?? a.CommandLine ?? a.Path ?? a.query ?? a.Message ?? a.Role ?? ""))}`.trim() });
      }
    }
    return steps.slice(-80);
  }

  // 에이전트가 묻는 것입니다. 승인만 받고, 나머지(파일 · 터미널)는 못 한다고 답합니다.
  request(m) {
    const p = m.params ?? {};
    if (m.method !== "session/request_permission") {
      this.write({ id: m.id, error: { code: -32601, message: `Herdr chat does not handle ${m.method}` } });
      return;
    }
    const t = this.tool({ ...(p.toolCall ?? {}) }, true) ?? this.ui.add({ kind: "tool", verb: "Tool", target: "", detail: "", output: "", status: "running" });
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

  // fork 는 대화 목록의 복제입니다. 원래 세션은 그대로 두고 같은 기록의 새 세션을 엽니다.
  async resume(id, cx, fork = false) {
    this.forking = fork;
    if (this.pid === null) return this.start(cx, id);
    await this.ready;
    await this.prepare(() => this.open(id));
  }
}
