#!/usr/bin/env node
// HERDR 한국어 판: gemini CLI 없이 대화 탭의 Gemini 어댑터(defaults/mods/chat/gemini.js)를 돌려 보는 가짜 `gemini --acp` 입니다.
// ACP(Agent Client Protocol)의 JSON-RPC 2.0 줄을 표준 입출력으로 주고받고, 계정 · 네트워크 · 모델을 쓰지 않습니다.
// 시험 PATH 에만 gemini 이름으로 겁니다. 예: printf '#!/bin/sh\nexec node <레포>/scripts/chat/fake-gemini.mjs "$@"\n' > <bin>/gemini
// 턴마다 생각 → 명령 실행(승인 요청) → 파일 편집(diff) → 계획 → 답 순서로 보냅니다.
// 글에 slow 나 세 자리 이상 숫자가 있으면 그 수(slow 는 3000)까지 숫자를 0.1초마다 하나씩 흘려 중지 · 대기열을 시험합니다.
// 받은 줄은 FAKE_GEMINI_LOG(안 넣으면 남기지 않음)에, 대화 기록은 FAKE_GEMINI_DIR(안 넣으면 <임시 폴더>/fake-gemini)에 둡니다.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

const LOG = process.env.FAKE_GEMINI_LOG;
const DIR = process.env.FAKE_GEMINI_DIR || path.join(os.tmpdir(), "fake-gemini");
fs.mkdirSync(DIR, { recursive: true });

const MODES = {
  availableModes: [
    { id: "default", name: "Default", description: "Prompts for approval" },
    { id: "autoEdit", name: "Auto Edit", description: "Auto-approves edit tools" },
    { id: "yolo", name: "YOLO", description: "Auto-approves all tools" },
    { id: "plan", name: "Plan", description: "Read-only mode" },
  ],
  // 처음 모드입니다. 승인 없이 끝까지 돌려 볼 때 FAKE_GEMINI_MODE=yolo 처럼 넣습니다. 안 넣으면 default
  currentModeId: process.env.FAKE_GEMINI_MODE || "default",
};
const MODELS = {
  availableModels: [
    { modelId: "auto", name: "Auto", description: "Let Gemini pick" },
    { modelId: "gemini-fake-pro", name: "Gemini Fake Pro" },
    { modelId: "gemini-fake-flash", name: "Gemini Fake Flash" },
  ],
  currentModelId: "auto",
};

const sleep = ms => new Promise(r => setTimeout(r, ms));
const send = m => {
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
  if (LOG) fs.appendFileSync(LOG, `> ${JSON.stringify(m)}\n`);
};
const update = (sessionId, u) => send({ method: "session/update", params: { sessionId, update: u } });

// 세션마다 { cwd, mode, model, history: [{ role, text }] } 입니다. 파일에 두어 새 프로세스의 session/load 에도 답합니다.
const file = id => path.join(DIR, `${id.replace(/[^A-Za-z0-9-]/g, "")}.json`);
const sessions = new Map();
const load = id => sessions.get(id) ?? (fs.existsSync(file(id)) ? sessions.set(id, JSON.parse(fs.readFileSync(file(id), "utf8"))).get(id) : null);
const save = (id, s) => fs.writeFileSync(file(id), JSON.stringify(s));

// 에이전트가 보내는 요청(승인)의 답을 기다립니다.
let seq = 0;
const waiting = new Map();
const ask = (method, params) => new Promise(resolve => {
  const id = `perm-${++seq}`;
  waiting.set(id, resolve);
  send({ id, method, params });
});

let turn = null;
// 도구 호출 id 입니다. 턴이 달라도 겹치지 않게 셉니다.
let calls = 0;

async function prompt(id, params) {
  const s = load(params.sessionId);
  if (!s) return send({ id, error: { code: -32602, message: `unknown session ${params.sessionId}` } });
  const blocks = params.prompt ?? [];
  const text = blocks.filter(b => b.type === "text").map(b => b.text).join("\n");
  const links = blocks.filter(b => b.type === "resource_link");
  const resources = blocks.filter(b => b.type === "resource").map(b => b.resource);
  const read = l => { try { return fs.readFileSync(l.uri.replace(/^file:\/\//, ""), "utf8").split("\n")[0]; } catch { return "(unreadable)"; } };
  const extras = [...links.map(l => `${l.name}: ${read(l)}`), ...blocks.filter(b => b.type === "image").map(() => "image"),
    ...resources.map(r => r.uri === "herdr://hc-guide" ? "hc guide" : r.uri)];
  // gemini 처럼 사용자 글 뒤에 붙인 파일 · 내장 자료의 내용을 이어 기록합니다. 이어 열 때 이 글을 그대로 다시 보냅니다.
  let stored = blocks.map(b => b.type === "text" ? b.text : b.type === "resource" ? `@${b.resource.uri}` : "").join("");
  if (links.length) stored += `\n--- Content from referenced files ---${links.map(l => `\nContent from @${l.uri.replace(/^file:\/\//, "")}:\n${read(l)}`).join("")}\n--- End of content ---`;
  if (resources.length) stored += `\n--- Content from referenced context ---${resources.map(r => `\nContent from @${r.uri}:\n${r.text ?? ""}`).join("")}`;
  const me = turn = { cancelled: false };
  const sid = params.sessionId;
  const stop = () => {
    turn = null;
    send({ id, result: { stopReason: "cancelled" } });
  };
  s.history.push({ role: "user", text: stored });

  update(sid, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Looking at the folder " } });
  await sleep(150);
  update(sid, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "before answering." } });

  // 명령 실행은 기본 모드에서 승인을 받습니다.
  const runId = `run-${++calls}`;
  update(sid, { sessionUpdate: "tool_call", toolCallId: runId, title: "ls -1", kind: "execute", status: "pending", rawInput: { command: "ls -1" } });
  let allowed = s.mode !== "plan";
  if (s.mode === "default") {
    const r = await ask("session/request_permission", {
      sessionId: sid,
      toolCall: { toolCallId: runId, title: "ls -1", kind: "execute" },
      options: [
        { optionId: "proceed_once", name: "Allow", kind: "allow_once" },
        { optionId: "proceed_always", name: "Always allow", kind: "allow_always" },
        { optionId: "cancel", name: "Reject", kind: "reject_once" },
      ],
    });
    allowed = r?.outcome?.outcome === "selected" && r.outcome.optionId !== "cancel";
    if (r?.outcome?.optionId === "proceed_always") s.mode = "autoEdit";
  }
  if (me.cancelled) return stop();
  const listing = fs.readdirSync(s.cwd).filter(f => !f.startsWith(".")).slice(0, 8).join("\n") || "(empty)";
  update(sid, { sessionUpdate: "tool_call_update", toolCallId: runId, status: allowed ? "completed" : "failed",
    content: [{ type: "content", content: { type: "text", text: allowed ? listing : "Rejected by the user" } }] });

  // 파일 편집은 실제로 쓰지 않고 diff 만 보냅니다.
  const notes = path.join(s.cwd, "notes.md");
  update(sid, { sessionUpdate: "tool_call", toolCallId: `edit-${++calls}`, title: "Edit notes.md", kind: "edit", status: "completed",
    locations: [{ path: notes }], content: [{ type: "diff", path: notes, oldText: "# Notes\nhello\n", newText: "# Notes\nhello\nworld\n" }] });

  update(sid, { sessionUpdate: "plan", entries: [
    { content: "List the folder", status: "completed", priority: "high" },
    { content: "Answer", status: "in_progress", priority: "medium" },
  ] });

  const upto = /slow/i.test(text) ? 3000 : Number(/\d{3,}/.exec(text)?.[0] ?? 0);
  for (let i = 1; i <= upto; i++) {
    if (me.cancelled) return stop();
    update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `${i}${i < upto ? ", " : "\n\n"}` } });
    await sleep(100);
  }

  const model = MODELS.availableModels.find(m => m.modelId === s.model)?.name ?? s.model;
  const answer = `**Fake Gemini** (${model}, ${s.mode}) got: ${text || "(no text)"}${extras.length ? `\n\nAttached: ${extras.join(", ")}` : ""}\n\n- turn ${s.history.filter(h => h.role === "user").length}\n- files: ${listing.split("\n").length}`;
  for (const piece of answer.match(/[\s\S]{1,24}/g)) {
    if (me.cancelled) return stop();
    update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: piece } });
    await sleep(40);
  }
  s.history.push({ role: "agent", text: answer });
  save(sid, s);
  turn = null;
  send({ id, result: { stopReason: "end_turn", usage: { inputTokens: 1200 + text.length, outputTokens: answer.length, thoughtTokens: 32, totalTokens: 1232 + text.length + answer.length } } });
}

function handle(m) {
  if (m.method === undefined) {
    const w = waiting.get(m.id);
    if (w) { waiting.delete(m.id); w(m.result); }
    return;
  }
  const p = m.params ?? {};
  switch (m.method) {
    case "initialize":
      return send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, promptCapabilities: { image: true, embeddedContext: true } }, authMethods: [] } });
    case "session/new": {
      const sid = `fake-${Date.now().toString(36)}`;
      const s = { cwd: p.cwd ?? process.cwd(), mode: MODES.currentModeId, model: MODELS.currentModelId, history: [] };
      sessions.set(sid, s);
      save(sid, s);
      return send({ id: m.id, result: { sessionId: sid, modes: MODES, models: MODELS } });
    }
    case "session/load": {
      const s = load(p.sessionId);
      if (!s) return send({ id: m.id, error: { code: -32602, message: `unknown session ${p.sessionId}` } });
      for (const h of s.history) update(p.sessionId, { sessionUpdate: h.role === "user" ? "user_message_chunk" : "agent_message_chunk", content: { type: "text", text: h.text } });
      return send({ id: m.id, result: { modes: { ...MODES, currentModeId: s.mode }, models: { ...MODELS, currentModelId: s.model } } });
    }
    case "session/prompt":
      if (turn) return send({ id: m.id, error: { code: -32000, message: "a turn is already running" } });
      return void prompt(m.id, p);
    case "session/cancel":
      if (turn) turn.cancelled = true;
      for (const [id, w] of waiting) { waiting.delete(id); w({ outcome: { outcome: "cancelled" } }); }
      return;
    case "session/set_mode": {
      const s = load(p.sessionId);
      if (s) { s.mode = p.modeId; save(p.sessionId, s); }
      send({ id: m.id, result: {} });
      return update(p.sessionId, { sessionUpdate: "current_mode_update", currentModeId: p.modeId });
    }
    case "session/set_model": {
      const s = load(p.sessionId);
      if (s) { s.model = p.modelId; save(p.sessionId, s); }
      return send({ id: m.id, result: {} });
    }
    default:
      if (m.id !== undefined) send({ id: m.id, error: { code: -32601, message: `fake gemini does not handle ${m.method}` } });
  }
}

const rl = readline.createInterface({ input: process.stdin });
rl.on("line", line => {
  if (LOG) fs.appendFileSync(LOG, `< ${line}\n`);
  try { handle(JSON.parse(line)); } catch (e) { process.stderr.write(`fake gemini: ${e.message}\n`); }
});
rl.on("close", () => process.exit(0));
