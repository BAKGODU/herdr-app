#!/usr/bin/env node
// HERDR 한국어 판: agy CLI 없이 대화 탭의 Antigravity 어댑터(defaults/mods/chat/antigravity.js)를 돌려 보는 가짜 `agy acp` 입니다.
// ACP(Agent Client Protocol)의 JSON-RPC 2.0 줄을 표준 입출력으로 주고받고, 계정 · 네트워크 · 모델을 쓰지 않습니다.
// scripts/chat/try.mjs 가 FAKE_ANTIGRAVITY 로 시작하는 변수를 보면 이 파일을 시험 PATH 에만 agy 이름으로 겁니다.
// 턴마다 생각 → 명령 실행(승인 요청) → 파일 편집(diff) → 계획 → 답 순서로 보냅니다.
// 글에 slow 나 세 자리 이상 숫자가 있으면 그 수(slow 는 3000)까지 숫자를 0.1초마다 하나씩 흘려 중지 · 일하는 중 보태기(steering)를 시험합니다.
// 받은 줄은 FAKE_ANTIGRAVITY_LOG(안 넣으면 남기지 않음)에, 대화 기록은 FAKE_ANTIGRAVITY_DIR(안 넣으면 <임시 폴더>/fake-antigravity)에 둡니다.
// FAKE_ANTIGRAVITY_LOGIN=needed 면 authenticate 를 받을 때까지 세션을 열지 않습니다. 안 넣으면 로그인된 것으로 봅니다.
// FAKE_ANTIGRAVITY_STEER=now 면 보탠 글에 바로, after 면 원래 글의 답 뒤에 답합니다. 안 넣으면 턴이 끝날 때 보탠 글부터 답합니다.
// 글에 logout 이 있으면 대화 중에 로그인이 풀린 것처럼 답하고, crash 가 있으면 답하다 끝납니다(exit 1).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

const LOG = process.env.FAKE_ANTIGRAVITY_LOG;
const DIR = process.env.FAKE_ANTIGRAVITY_DIR || path.join(os.tmpdir(), "fake-antigravity");
fs.mkdirSync(DIR, { recursive: true });

const MODES = {
  availableModes: [
    { id: "default", name: "Default", description: "Prompts for approval" },
    { id: "accept-edits", name: "Accept edits", description: "Approve file edits in the workspace without asking" },
    { id: "auto", name: "Auto", description: "Approve edits and safe commands" },
    { id: "plan", name: "Plan", description: "Plan before executing" },
  ],
  // 처음 모드입니다. 승인 없이 끝까지 돌려 볼 때 FAKE_ANTIGRAVITY_MODE=auto 처럼 넣습니다. 안 넣으면 default
  currentModeId: process.env.FAKE_ANTIGRAVITY_MODE || "default",
};
const MODELS = [
  { value: "gemini-4-neon", name: "Gemini 4 Neon", description: "Fast frontier model", levels: ["low", "medium", "high", "xhigh"] },
  { value: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", description: "Fast everyday model", levels: ["low", "medium", "high"] },
  { value: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash-Lite", description: "", levels: [] },
];
const LEVEL_NAMES = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra" };
// 세션 설정입니다. 추론 수준(thought_level)은 고를 수 있는 모델일 때만 넣습니다.
const optionsOf = s => {
  const levels = MODELS.find(m => m.value === s.model)?.levels ?? [];
  return [
    { id: "model", name: "Model", category: "model", type: "select", currentValue: s.model, options: MODELS.map(({ value, name, description }) => ({ value, name, description })) },
    ...(levels.length ? [{ id: "thought_level", name: "Thinking level", category: "thought_level", type: "select", currentValue: s.effort, options: levels.map(value => ({ value, name: LEVEL_NAMES[value] })) }] : []),
    { id: "mode", name: "Mode", category: "mode", type: "select", currentValue: s.mode, options: MODES.availableModes.map(m => ({ value: m.id, name: m.name, description: m.description })) },
  ];
};
let loggedIn = process.env.FAKE_ANTIGRAVITY_LOGIN !== "needed";

const sleep = ms => new Promise(r => setTimeout(r, ms));
const send = m => {
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
  if (LOG) fs.appendFileSync(LOG, `> ${JSON.stringify(m)}\n`);
};
const update = (sessionId, u) => send({ method: "session/update", params: { sessionId, update: u } });

// 세션마다 { cwd, mode, model, effort, system(덧붙인 시스템 프롬프트), history: [{ role, text }] } 입니다. 파일에 두어 새 프로세스의 session/load 에도 답합니다.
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
  if (!s) return send({ id, error: { code: -32002, message: `Session not found: ${params.sessionId}` } });
  const blocks = params.prompt ?? [];
  const text = blocks.filter(b => b.type === "text").map(b => b.text).join("\n");
  const links = blocks.filter(b => b.type === "resource_link");
  const resources = blocks.filter(b => b.type === "resource").map(b => b.resource);
  const read = l => { try { return fs.readFileSync(l.uri.replace(/^file:\/\//, ""), "utf8").split("\n")[0]; } catch { return "(unreadable)"; } };
  const extras = [...links.map(l => `${l.name}: ${read(l)}`), ...blocks.filter(b => b.type === "image").map(() => "image"),
    ...resources.map(r => r.uri === "herdr://hc-guide" ? "hc guide" : r.uri)];
  // agy 처럼 사용자 글 뒤에 붙인 파일 · 내장 자료의 내용을 이어 기록합니다. 이어 열 때 이 글을 그대로 다시 보냅니다.
  let stored = blocks.map(b => b.type === "text" ? b.text : b.type === "resource" ? `@${b.resource.uri}` : "").join("");
  if (links.length) stored += `\n--- Content from referenced files ---${links.map(l => `\nContent from @${l.uri.replace(/^file:\/\//, "")}:\n${read(l)}`).join("")}\n--- End of content ---`;
  if (resources.length) stored += `\n--- Content from referenced context ---${resources.map(r => `\nContent from @${r.uri}:\n${r.text ?? ""}`).join("")}`;
  if (turn) {
    // 일하는 중에 온 글은 그 턴에 넣습니다(steering).
    turn.steers.push({ id, text });
    s.history.push({ role: "user", text });
    if (process.env.FAKE_ANTIGRAVITY_STEER === "now") send({ id, result: { stopReason: "end_turn" } });
    return;
  }
  const me = turn = { cancelled: false, steers: [], told: 0 };
  const sid = params.sessionId;
  // 턴의 끝입니다. 보탠 글마다도 답합니다.
  const end = result => {
    turn = null;
    save(sid, s);
    const order = process.env.FAKE_ANTIGRAVITY_STEER;
    const steered = () => { if (order !== "now") for (const x of me.steers) send({ id: x.id, result: { stopReason: "end_turn", usage: {} } }); };
    if (order !== "after") steered();
    send({ id, result });
    if (order === "after") steered();
  };
  const stop = () => end({ stopReason: "cancelled" });
  // 보탠 글을 받았으면 지금 턴의 답에서 알립니다.
  const steer = () => {
    while (me.told < me.steers.length) {
      const said = `\n\nSteered: ${me.steers[me.told++].text}\n\n`;
      update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: said } });
      s.history.push({ role: "agent", text: said });
    }
  };
  if (!loggedIn) { turn = null; return send({ id, error: { code: -32000, message: "Authentication required" } }); }
  s.history.push({ role: "user", text: stored });

  // 질문에 logout 이 있으면 대화 중에 로그인이 풀린 것처럼, crash 가 있으면 답하다 죽은 것처럼 합니다.
  if (/logout/.test(text)) {
    loggedIn = false;
    turn = null;
    save(sid, s);
    return send({ id, error: { code: -32000, message: "Authentication required" } });
  }
  if (/crash/.test(text)) {
    save(sid, s);
    update(sid, { sessionUpdate: "tool_call", toolCallId: `run-${++calls}`, title: "sleep 5", kind: "execute", status: "in_progress" });
    update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "half an ans" } });
    await sleep(300);
    process.stderr.write("fake antigravity crashed\n");
    process.exit(1);
  }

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
    if (r?.outcome?.optionId === "proceed_always") s.mode = "accept-edits";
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
    if (me.told < me.steers.length) { steer(); break; }
    update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `${i}${i < upto ? ", " : "\n\n"}` } });
    await sleep(100);
  }

  const model = MODELS.find(m => m.value === s.model)?.name ?? s.model;
  const answer = `**Fake Antigravity** (${model}, ${s.effort}, ${s.mode}${s.system ? ", hc guide in the system prompt" : ""}) got: ${text || "(no text)"}${extras.length ? `\n\nAttached: ${extras.join(", ")}` : ""}\n\n- turn ${s.history.filter(h => h.role === "user").length}\n- files: ${listing.split("\n").length}`;
  for (const piece of answer.match(/[\s\S]{1,24}/g)) {
    if (me.cancelled) return stop();
    update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: piece } });
    await sleep(40);
  }
  s.history.push({ role: "agent", text: answer });
  update(sid, { sessionUpdate: "usage_update", used: 25000 + text.length, size: 1000000 });
  end({ stopReason: "end_turn", usage: { inputTokens: 1200 + text.length, outputTokens: answer.length, thoughtTokens: 32, totalTokens: 1232 + text.length + answer.length } });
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
      return send({ id: m.id, result: {
        protocolVersion: 1,
        agentCapabilities: { loadSession: true, promptCapabilities: { image: true, audio: true, embeddedContext: true }, _meta: { antigravity: { systemPrompt: { append: true } } } },
        authMethods: [{ id: "oauth-personal", name: "Continue with Google" }],
      } });
    case "authenticate":
      return void sleep(300).then(() => { loggedIn = true; send({ id: m.id, result: {} }); });
    case "session/new": {
      if (!loggedIn) return send({ id: m.id, error: { code: -32000, message: "Authentication required" } });
      const sid = `fake-${Date.now().toString(36)}`;
      const s = { cwd: p.cwd ?? process.cwd(), mode: MODES.currentModeId, model: MODELS[0].value, effort: "medium", system: Boolean(p._meta?.antigravity?.systemPrompt?.append), history: [] };
      sessions.set(sid, s);
      save(sid, s);
      return send({ id: m.id, result: { sessionId: sid, modes: MODES, configOptions: optionsOf(s) } });
    }
    case "session/load": {
      if (!loggedIn) return send({ id: m.id, error: { code: -32000, message: "Authentication required" } });
      const s = load(p.sessionId);
      if (!s) return send({ id: m.id, error: { code: -32002, message: `Session not found: ${p.sessionId}` } });
      s.system = Boolean(p._meta?.antigravity?.systemPrompt?.append);
      for (const h of s.history) update(p.sessionId, { sessionUpdate: h.role === "user" ? "user_message_chunk" : "agent_message_chunk", content: { type: "text", text: h.text } });
      return send({ id: m.id, result: { modes: { ...MODES, currentModeId: s.mode }, configOptions: optionsOf(s) } });
    }
    case "session/prompt":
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
    case "session/set_config_option": {
      const s = load(p.sessionId);
      const o = s && optionsOf(s).find(x => x.id === p.configId);
      if (!o?.options.some(x => x.value === p.value)) return send({ id: m.id, error: { code: -32602, message: `invalid ${p.configId}: ${p.value}` } });
      s[{ model: "model", thought_level: "effort", mode: "mode" }[p.configId]] = p.value;
      // 새 모델이 지금 수준을 받지 않으면 medium 으로 돌아갑니다.
      const levels = MODELS.find(x => x.value === s.model).levels;
      if (levels.length && !levels.includes(s.effort)) s.effort = "medium";
      save(p.sessionId, s);
      return send({ id: m.id, result: { configOptions: optionsOf(s) } });
    }
    default:
      if (m.id !== undefined) send({ id: m.id, error: { code: -32601, message: `fake antigravity does not handle ${m.method}` } });
  }
}

const rl = readline.createInterface({ input: process.stdin });
rl.on("line", line => {
  if (LOG) fs.appendFileSync(LOG, `< ${line}\n`);
  try { handle(JSON.parse(line)); } catch (e) { process.stderr.write(`fake antigravity: ${e.message}\n`); }
});
rl.on("close", () => process.exit(0));
