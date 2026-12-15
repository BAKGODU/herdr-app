// HERDR 한국어 판: codex app-server 를 띄워 대화 탭(main.js)의 항목으로 옮깁니다.
// 한 줄에 JSON-RPC 한 건("jsonrpc" 필드 없음)을 주고받습니다. 승인은 서버가 보내는 요청(item/*/requestApproval)에 답합니다.
import { startProcess, writeProcess, readProcess, processErrors, stopProcess } from "herdr";
import { fence, relative, firstLine } from "./common.js";

// 권한 모드입니다. 모드마다 샌드박스와 승인 정책을 정하고, 다음 턴부터 적용합니다.
const MODES = [
  { value: "read-only", label: "Read only", sandbox: "read-only", policy: "on-request", turn: { type: "readOnly", networkAccess: false } },
  { value: "auto", label: "Auto", sandbox: "workspace-write", policy: "on-request", turn: { type: "workspaceWrite", writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false } },
  { value: "full", label: "Full access", sandbox: "danger-full-access", policy: "never", turn: { type: "dangerFullAccess" } },
];

export class Codex {
  constructor(folder, ui) {
    this.folder = folder;
    this.ui = ui;
    this.name = "Codex";
    this.icon = "icons/codex.svg";
    this.modes = MODES;
    this.mode = "auto";
    this.models = [{ value: "", label: "Default" }];
    this.model = "";
    this.pid = null;
    this.thread = null;
    this.turn = null;
    this.seq = 0;
    this.waiting = new Map();
    this.items = new Map();
  }

  get rules() {
    return MODES.find(m => m.value === this.mode) ?? MODES[1];
  }

  start(cx) {
    this.stop();
    const pid = startProcess("codex", ["app-server"], { cwd: this.folder });
    this.pid = pid;
    cx.spawn(async cx => this.pump(pid, cx));
    this.ready = this.call("initialize", { clientInfo: { name: "herdr", title: "Herdr", version: "1" }, capabilities: null })
      .then(() => {
        this.notify("initialized");
        return this.call("model/list", {});
      })
      .then(r => {
        const models = (r.data ?? []).filter(m => !m.hidden).map(m => ({ value: m.model, label: m.displayName ?? m.model, description: m.description ?? "", isDefault: m.isDefault }));
        if (models.length) {
          this.models = models;
          if (!this.model) this.model = (models.find(m => m.isDefault) ?? models[0]).value;
        }
        this.ui.ready();
      }, e => this.ui.notice(`initialize: ${e.message ?? e}`, "error"));
  }

  // 새 대화는 프로세스를 그대로 두고 스레드만 새로 엽니다(첫 메시지 때).
  fresh(cx) {
    this.thread = null;
    this.turn = null;
    this.items = new Map();
    if (this.pid === null) this.start(cx);
    else this.ui.ready();
  }

  stop() {
    if (this.pid !== null) stopProcess(this.pid);
    this.pid = null;
    for (const w of this.waiting.values()) w.reject(new Error("stopped"));
    this.waiting.clear();
  }

  async pump(pid, cx) {
    for (;;) {
      const line = await readProcess(pid);
      if (line === null || pid !== this.pid) break;
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      try { this.handle(m); } catch (e) { this.ui.notice(String(e?.message ?? e), "error"); }
      this.ui.changed(cx);
    }
    if (pid !== this.pid) return;
    const errors = processErrors(pid).trim();
    this.stop();
    this.ui.exited(errors, cx);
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

  async send(text, cx) {
    try {
      if (this.pid === null) {
        this.start(cx);
        await this.ready;
        if (this.thread) await this.call("thread/resume", { threadId: this.thread, cwd: this.folder, approvalPolicy: this.rules.policy, sandbox: this.rules.sandbox, excludeTurns: true });
      }
      await this.ready;
      if (!this.thread) {
        const r = await this.call("thread/start", { cwd: this.folder, approvalPolicy: this.rules.policy, sandbox: this.rules.sandbox, ...(this.model ? { model: this.model } : {}) });
        this.thread = r.thread?.id ?? null;
      }
      const r = await this.call("turn/start", {
        threadId: this.thread,
        input: [{ type: "text", text, text_elements: [] }],
        approvalPolicy: this.rules.policy,
        sandboxPolicy: this.rules.turn,
        ...(this.model ? { model: this.model } : {}),
      });
      this.turn = r.turn?.id ?? this.turn;
    } catch (e) {
      this.ui.notice(String(e?.message ?? e), "error");
      this.ui.done("");
    }
  }

  interrupt() {
    if (!this.thread || !this.turn) return;
    this.call("turn/interrupt", { threadId: this.thread, turnId: this.turn }).catch(e => this.ui.notice(`interrupt: ${e.message ?? e}`, "error"));
  }

  // 모델 · 모드는 다음 turn/start 에 실어 보냅니다.
  setModel(value) { this.model = value; }
  setMode(value) { this.mode = value; }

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
    const p = m.params ?? {};
    switch (m.method) {
      case "turn/started":
        this.turn = p.turn?.id ?? this.turn;
        return;
      case "item/started":
      case "item/completed":
        return this.item(p.item ?? {}, m.method === "item/completed");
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
        const turn = p.turn ?? {};
        for (const t of this.items.values()) if (t.status === "running") t.status = "stopped";
        this.ui.settle();
        if (turn.status === "failed") this.ui.notice(turn.error?.message ?? "The turn failed", "error");
        else if (turn.status === "interrupted") this.ui.notice("Stopped", "dim");
        this.turn = null;
        this.ui.done(typeof turn.durationMs === "number" ? `${(turn.durationMs / 1000).toFixed(1)}s` : "");
        return;
      }
      case "error":
        if (!p.willRetry) this.ui.notice(p.error?.message ?? "error", "error");
        return;
    }
  }

  entry(id, make) {
    let t = this.items.get(id);
    if (!t) {
      t = this.ui.add(make());
      this.items.set(id, t);
    }
    return t;
  }

  // 항목 하나(명령 · 파일 변경 · 메시지 …)를 대화 항목으로 옮깁니다. 시작과 끝에 한 번씩 옵니다.
  item(item, completed) {
    const rel = p => relative(p, this.folder);
    switch (item.type) {
      case "agentMessage": {
        const t = this.entry(item.id, () => ({ kind: "assistant", text: "" }));
        if (completed && item.text) t.text = item.text;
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
        const t = this.entry(item.id, () => tool("Run", firstLine(unwrap(item.command)), fence(unwrap(item.command), "bash")));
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
    const choices = ["allow", ...(offered.includes("acceptForSession") ? ["session"] : []), "deny"];
    this.ui.ask(t, choices, p.reason ?? "", "Allow for this conversation", choice => this.write({ id: m.id, result: { decision: decide[choice] } }));
  }

  async history() {
    if (this.pid === null) return [];
    await this.ready;
    const r = await this.call("thread/list", { cwd: this.folder, limit: 30 });
    return (r.data ?? []).map(x => ({ id: x.id, at: x.updatedAt ?? x.createdAt, title: firstLine(x.name || x.preview || x.id, 80) }));
  }

  async resume(id, cx) {
    if (this.pid === null) this.start(cx);
    await this.ready;
    const r = await this.call("thread/resume", { threadId: id, cwd: this.folder, approvalPolicy: this.rules.policy, sandbox: this.rules.sandbox, ...(this.model ? { model: this.model } : {}) });
    this.thread = r.thread?.id ?? id;
    this.items = new Map();
    for (const turn of r.thread?.turns ?? []) {
      for (const item of turn.items ?? []) {
        if (item.type === "userMessage") {
          const text = (item.content ?? []).filter(c => c.type === "text").map(c => c.text).join("\n");
          if (text) this.ui.add({ kind: "user", text });
        } else {
          this.item(item, true);
        }
      }
    }
    for (const t of this.items.values()) {
      if (t.status === "running") t.status = "done";
      t.open = false;
    }
  }
}

function tool(verb, target, detail) {
  return { kind: "tool", verb, target, detail, output: "", status: "running" };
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
