// HERDR 한국어 판: 대화 mod 의 어댑터(defaults/mods/chat/claude.js · codex.js · antigravity.js)를 실제 claude · codex · agy 로 돌려 봅니다.
// 화면 없이 대화 항목만 찍습니다. 짧은 대화마다 사용량이 들고, 로그인한 계정으로 돌아갑니다.
//   HC_SESSION=hct node scripts/chat/try.mjs claude basic,approve,deny,session,interrupt,switch,resume,rewrite
//   HC_SESSION=hct node scripts/chat/try.mjs codex basic,approve,deny,session,interrupt,switch,resume
//   HC_SESSION=hct node scripts/chat/try.mjs antigravity basic,approve,deny,session,interrupt,switch,relay,queue,stop,reattach,resumeattach,picture,attach,midturn,midattach
//   FAKE_ANTIGRAVITY=1 HC_SESSION=hct node scripts/chat/try.mjs antigravity basic   (계정 없이 scripts/chat/fake-antigravity.mjs 로 돌림)
//   FAKE_ANTIGRAVITY_LOGIN=needed HC_SESSION=hct node scripts/chat/try.mjs antigravity login,loginattach   (로그인하라는 답 → 로그인 → 대화, 가짜 agy 로만)
//   FAKE_ANTIGRAVITY=1 HC_SESSION=hct node scripts/chat/try.mjs antigravity logout,crash   (대화 중에 로그인이 풀림 · agy 가 턴 중에 죽음, 가짜 agy 로만)
//   FAKE_ANTIGRAVITY_STEER=now|after HC_SESSION=hct node scripts/chat/try.mjs antigravity midturn   (보탠 글의 답이 바로 · 원래 글의 답 뒤에 옴)
//   HC_SESSION=hct node scripts/chat/try.mjs claude relay,queue,stop,reattach,resumeattach,move   (hc send · hc interrupt · 다시 붙기 · 옆으로 옮기기)
//   HC_SESSION=hct node scripts/chat/try.mjs claude midturn,picture,question   (일하는 중에 보내기 · 그림 보내기 · 질문 도구)
//   HC_SESSION=hct node scripts/chat/try.mjs codex subagent   (하위 에이전트의 모델 표시 · 메인 턴 끝, claude · antigravity 도 됨)
//   HC_SESSION=hct node scripts/chat/try.mjs codex finish   (끝까지 이어 하기: 스스로 이어 감 · 중지 · 다시 열기)
//   HC_SESSION=hct node scripts/chat/try.mjs antigravity commands   (명령 줄에 보이는 글: 대화 탭 · 중계 기록 · 이어 연 뒤, claude · codex 도 됨)
//   HC_SESSION=hct node scripts/chat/try.mjs claude fork   (대화 목록의 복제: 같은 기록 · 다른 세션 id, codex 도 됨)
//   HC_SESSION=hct node scripts/chat/try.mjs claude forkat   (답에서 갈래 치기: 그 답까지의 기록만, codex 도 됨)
//   HC_SESSION=hct node scripts/chat/try.mjs codex delegate   (hc 로 다른 회사 검토 템플릿에 맡기기, claude 도 됨. 두 회사 사용량이 듭니다)
// 에이전트는 중계(target/debug/herdr-app chat-host)로 HC_SESSION 코어의 터미널에서 돕니다. 사용자가 쓰는 코어와 섞이지 않게 따로 둡니다.
// 오간 줄은 모두 시험 폴더(마지막 줄에 경로가 나옴)의 talk.log 에 남습니다.
import { registerHooks } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, execFile } from "node:child_process";
import { createRequire } from "node:module";
const require_ = createRequire(import.meta.url);

// FAKE_ANTIGRAVITY 로 시작하는 변수가 있으면 가짜 agy 를 PATH 맨 앞에 겁니다. 중계는 PATH 만 물려받으므로 나머지 변수는 그 스크립트에 적습니다.
if (Object.keys(process.env).some(k => k.startsWith("FAKE_ANTIGRAVITY"))) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "fake-agy-"));
  process.env.FAKE_ANTIGRAVITY_DIR ??= path.join(bin, "sessions");
  const FAKE = Object.entries(process.env).filter(([k]) => k.startsWith("FAKE_ANTIGRAVITY"));
  const quote = v => `'${v.replaceAll("'", `'\\''`)}'`;
  fs.writeFileSync(path.join(bin, "agy"), `#!/bin/sh\n${FAKE.map(([k, v]) => `export ${k}=${quote(v)}\n`).join("")}exec ${quote(process.execPath)} ${quote(new URL("./fake-antigravity.mjs", import.meta.url).pathname)} "$@"\n`, { mode: 0o755 });
  process.env.PATH = `${bin}:${process.env.PATH}`;
}

const MOCK = new URL("./herdr-mock.mjs", import.meta.url).href;
registerHooks({ resolve: (spec, ctx, next) => (spec === "herdr" ? { url: MOCK, shortCircuit: true } : next(spec, ctx)) });
const { running } = await import(MOCK);
const { Claude } = await import("../../defaults/mods/chat/claude.js");
const { Codex } = await import("../../defaults/mods/chat/codex.js");
const { Antigravity } = await import("../../defaults/mods/chat/antigravity.js");
const { markMoving, moved } = await import("../../defaults/mods/chat/relay.js");

const [agent = "claude", which = "basic"] = process.argv.slice(2);
const WORK = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "herdr-chat-")));
const T0 = Date.now();
const log = fs.createWriteStream(path.join(WORK, "talk.log"));
const say = l => log.write(`${((Date.now() - T0) / 1000).toFixed(1).padStart(6)} ${l}\n`);
globalThis.LOG = say;
const out = l => { console.log(l); say(`## ${l}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(cond, ms = 60000) {
  for (const t0 = Date.now(); !cond(); await sleep(100)) if (Date.now() - t0 > ms) throw new Error("timeout");
}

// main.js 가 어댑터에 주는 것과 같은 모양의 가짜 화면입니다. 승인은 policy 가 고릅니다.
class UI {
  constructor() { this.entries = []; this.keys = 0; this.isReady = false; this.asks = 0; this.policy = () => "allow"; }
  add(e) { e.key = ++this.keys; this.entries.push(e); return e; }
  notice(text, tone = "dim") { say(`NOTICE[${tone}] ${text}`); return this.add({ kind: "notice", text, tone }); }
  ready() { this.isReady = true; }
  loading() { this.isReady = false; }
  loginDone() { out("  LOGIN 끝남"); }
  settle() { for (const e of this.entries) if (e.ask && !e.ask.picked) e.ask.picked = "expired"; }
  ask(tool, choices, reason, label, answer) {
    this.asks++;
    tool.ask = { choices, reason, label, answer, picked: null };
    const c = this.policy(tool, choices);
    out(`  ASK ${tool.verb} ${tool.target} [${choices}] session="${label}" -> ${c}`);
    setTimeout(() => { tool.ask.picked = c; if (c === "deny") tool.status = "denied"; answer(c); }, 300);
  }
  done(summary) {
    say(`DONE ${typeof summary === "string" ? summary : JSON.stringify(summary)}`);
    this.dones = (this.dones ?? 0) + 1;
    this.turnDone?.();
    const next = this.waitingTexts?.splice(0).join("\n\n");
    if (next) { this.add({ kind: "user", text: next }); this.chat.send(next, cx); }
  }
  // 일하는 중에 hc send 로 온 글은 중계가 탭의 대기열로 넘기고, 탭이 턴 끝에 보냅니다(main.js 의 queuedElsewhere).
  queuedElsewhere(text) { out(`  QUEUED ${JSON.stringify(text.slice(0, 120))}`); (this.waitingTexts ??= []).push(text); }
  relayed() {}
  loginRequired() { out("  LOGIN 로그인이 필요함"); this.logins = (this.logins ?? 0) + 1; }
  attached(working) { say(`ATTACHED working=${working}`); }
  received(text) { out(`  RECEIVED ${JSON.stringify(text.slice(0, 120))}`); this.add({ kind: "user", text }); }
  working() { this.workings = (this.workings ?? 0) + 1; out("  WORKING 새 턴이 시작됨"); }
  // 질문 도구: 질문마다 마지막 선택지를 고릅니다.
  question(tool, questions, answer) {
    this.questions = (this.questions ?? 0) + 1;
    const answers = Object.fromEntries(questions.map(q => [q.question, q.options?.at(-1)?.label ?? "모름"]));
    out(`  QUESTION ${JSON.stringify(questions.map(q => [q.question, (q.options ?? []).map(o => o.label)]))} -> ${JSON.stringify(answers)}`);
    setTimeout(() => answer(answers), 300);
  }
  exited(errors) { say(`EXITED ${errors.slice(-800)}`); this.exits = (this.exits ?? 0) + 1; this.isReady = true; this.turnDone?.(); }
  changed() {}
  // 입력 칸 아래 상태 줄의 값입니다.
  effort(label) { say(`EFFORT ${label}`); this.effortLabel = label; }
  context(usage) { say(`CONTEXT ${JSON.stringify(usage)}`); this.ctx = usage; }
  taskStarted(task) { out(`  TASK+ ${task.kind} ${JSON.stringify(task.description)} bg=${task.background}`); (this.tasks ??= new Map()).set(task.id, task); }
  taskEnded(id) { out(`  TASK- ${id}`); this.tasks?.delete(id); }
  backgroundTasks(list) { say(`BG ${JSON.stringify(list)}`); }
}
const cx = { spawn(fn) { Promise.resolve().then(() => fn(cx)); }, sleep: ms => new Promise(r => setTimeout(r, ms)), timer: { after(ms, fn) { setTimeout(() => fn(cx), ms); } }, notify() {} };

function make(scenario) {
  const ui = new UI();
  const chat = new ({ codex: Codex, antigravity: Antigravity }[agent] ?? Claude)(WORK, ui);
  ui.chat = chat;
  // 비용을 줄이려고 Claude 는 haiku 로 돌립니다. codex 의 작업 폴더 편집(Default) 모드는 작업 폴더 쓰기를 묻지 않으므로 승인 시험은 읽기 전용입니다.
  if (agent === "claude" && scenario !== "switch") chat.model = "haiku";
  if (agent === "codex" && ["approve", "deny", "session"].includes(scenario)) chat.mode = "read-only";
  if (agent === "codex" && scenario === "subagent") chat.effortLevel = "low";
  return { ui, chat };
}
async function open(scenario) {
  const c = make(scenario);
  c.chat.start(cx);
  await until(() => c.ui.isReady);
  return c;
}
async function turn({ ui, chat }, text, after) {
  ui.add({ kind: "user", text });
  const done = new Promise(r => { ui.turnDone = r; });
  chat.send(text, cx);
  after?.();
  await Promise.race([done, sleep(240000).then(() => { throw new Error("turn timeout"); })]);
}
function dump({ ui }, from = 0) {
  for (const e of ui.entries.slice(from)) {
    if (e.kind === "tool") out(`  [tool] ${e.verb} ${e.target} status=${e.status}${e.model ? ` model=${e.model}` : ""}${e.ask ? ` ask=${e.ask.picked}` : ""}`);
    else out(`  [${e.kind}${e.tone ? `:${e.tone}` : ""}] ${JSON.stringify(String(e.text).slice(0, 140))}`);
  }
}
const exists = f => fs.existsSync(path.join(WORK, f));
const HC = path.join(os.homedir(), ".local/bin/hc");
const hc = (...args) => execFileSync(HC, args, { encoding: "utf8" }).trim();
// 오래 기다리는 hc(send --wait)는 이벤트 루프를 막지 않게 따로 돌립니다.
const hcLater = (...args) => new Promise(r => execFile(HC, args, { encoding: "utf8" }, (_e, stdout, stderr) => r((stdout || stderr).trim())));
const done = ui => new Promise(r => { ui.turnDone = r; });
const write = f => `이 폴더에 ${f} 파일을 만들고 hi 한 줄만 적어 주세요. 다른 일은 하지 마세요.`;

// 8x8 빨간 PNG 입니다(그림 보내기 시험).
function redPng() {
  const zlib = require_("node:zlib");
  const crc = b => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(8, 0); ihdr.writeUInt32BE(8, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = Buffer.concat(Array.from({ length: 8 }, () => Buffer.from([0, ...Array(8).fill([255, 0, 0]).flat()])));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
const relayState = name => JSON.parse(hc("ls", "--json")).terminals?.find(t => t.name === name)?.status ?? "?";

const SCENARIOS = {
  // 글만 쓰는 턴 중에 둘째 글을 보내면 턴이 끝난 뒤 새 턴으로 처리되고, 화면 · 중계가 다시 작업 중이 돼야 합니다.
  // Antigravity 는 그 턴에 바로 넣어(steering) 턴이 한 번만 끝나야 합니다.
  async midturn() {
    const c = await open("midturn");
    const first = done(c.ui);
    c.ui.add({ kind: "user", text: "first" });
    c.chat.send("1부터 150까지 숫자를 쉼표로 이어서 적어 주세요. 도구는 쓰지 마세요.", cx);
    await until(() => c.ui.entries.some(e => e.kind === "assistant" && e.text.length > 10));
    out("  -> 일하는 중에 둘째 글을 보냄");
    const before = c.ui.workings ?? 0;
    c.ui.add({ kind: "user", text: "second" });
    c.chat.send("방금 적은 마지막 숫자만 답하세요.", cx);
    await first;
    out(`  first turn done | dones ${c.ui.dones}`);
    const second = done(c.ui);
    await until(() => (c.ui.workings ?? 0) > before || c.ui.dones > 1, agent === "antigravity" ? 3000 : 20000).catch(() => {});
    if ((c.ui.workings ?? 0) > before) {
      await sleep(300);
      out(`  relay state during 2nd turn: ${relayState(c.chat.relay.name)}`);
      await second;
    }
    out(`  new turns ${(c.ui.workings ?? 0) - before} | dones ${c.ui.dones} | relay after: ${relayState(c.chat.relay.name)}`);
    dump(c, 2);
    c.chat.end();
  },
  async picture() {
    const c = await open("picture");
    const file = path.join(WORK, "red.png");
    const png = redPng();
    fs.writeFileSync(file, png);
    const images = [{ path: file, mediaType: "image/png", data: png.toString("base64") }];
    c.ui.add({ kind: "user", text: "picture", images: [file] });
    const d = done(c.ui);
    c.chat.send("이 그림은 무슨 색인가요? 색 이름 한 단어로만 답하세요.", cx, images);
    await d;
    dump(c, 1);
    c.chat.end();
  },
  // 붙인 파일은 @경로 로 보냅니다. 파일 안의 낱말을 답하면 claude 가 파일을 읽은 것입니다.
  async attach() {
    const c = await open("attach");
    const file = path.join(WORK, "note with space.txt");
    fs.writeFileSync(file, "The secret word is marigold-7731.\n");
    c.ui.add({ kind: "user", text: "attach", files: [{ path: file, folder: false }] });
    const d = done(c.ui);
    c.chat.send("붙인 파일의 비밀 낱말만 답하세요.", cx, [], [{ path: file, folder: false }]);
    await d;
    dump(c, 1);
    const said = c.ui.entries.filter(e => e.kind === "assistant").map(e => e.text).join(" ");
    out(`  read the file: ${said.includes("marigold-7731")}`);
    c.chat.end();
  },
  // 백그라운드 명령이 작업으로 잡히고, 끝나면 목록에서 빠지는지 봅니다. 상태 줄 값(추론 수준 · 컨텍스트)도 찍습니다.
  async tasks() {
    const c = await open("tasks");
    await turn(c, "Bash 도구를 run_in_background: true 로 써서 `sleep 6` 을 백그라운드로 돌리고, 기다리지 말고 바로 '시작' 이라고만 답하세요.");
    out(`  running after the turn: ${c.ui.tasks?.size ?? 0}`);
    await until(() => (c.ui.tasks?.size ?? 0) === 0, 40000).catch(() => {});
    out(`  running after the wait: ${c.ui.tasks?.size ?? 0} | effort ${c.ui.effortLabel} | context ${JSON.stringify(c.ui.ctx)}`);
    c.chat.end();
  },
  async question() {
    const c = await open("question");
    await turn(c, "AskUserQuestion 도구로 질문을 하나만 하세요. 질문은 '좋아하는 색은?', header 는 '색', 선택지는 빨강 · 파랑 두 개입니다. 답을 받으면 받은 색 이름만 한 단어로 답하세요.");
    dump(c);
    out(`questions ${c.ui.questions ?? 0} | asks ${c.ui.asks}`);
    c.chat.end();
  },
  // 하위 에이전트를 하나 띄워, 에이전트 줄에 실제 모델이 붙고 메인 턴이 끝나는지 봅니다. 하위 에이전트의 글은 메인 대화에 섞이지 않아야 합니다.
  // Antigravity 는 둘을 같이 띄웁니다. 하나는 모델 없이(이 대화의 모델 · 안내가 턴에 들어감), 하나는 Helium 으로 돌려, 도는 동안 도는 중으로 보이고 저마다 끝나야 합니다.
  async subagent() {
    const c = await open("subagent");
    if (agent === "antigravity") {
      await until(() => c.chat.session);
      await c.chat.setModel("gemini-4-hydrogen");
      const watch = setInterval(() => c.chat.watchAgents().then(changed => changed && out(`  WATCH ${JSON.stringify(rows())}`)), 1000);
      const rows = () => c.ui.entries.filter(e => e.verb === "Agent").map(e => [e.target, e.model, e.status, String(e.output).slice(0, 40)]);
      await turn(c, "invoke_subagent 로 TypeName 이 research 인 하위 에이전트 둘을 한 번에 띄우세요. 하나는 Role 이 '짧은 일', Model 은 inherit 이고 셸 명령 `sleep 5; echo 4` 의 결과를 보고합니다. 다른 하나는 Role 이 '긴 일', Model 은 'Gemini Helium (Low)' 이고 셸 명령 `sleep 20; echo 9` 의 결과를 보고합니다. 두 보고를 모두 받은 뒤 받은 숫자만 한 줄로 전하세요.");
      await sleep(5000);
      clearInterval(watch);
      dump(c);
      out(`agent rows: ${JSON.stringify(rows())} | dones ${c.ui.dones} | relay ${relayState(c.chat.relay.name)}`);
      for (const e of c.ui.entries.filter(e => e.verb === "Agent")) out(`agent log ${e.target}: ${JSON.stringify(await c.chat.subagentLog(e)).slice(0, 300)}`);
      out(`relay screen:\n${hc("read", "--lines", "40", c.chat.relay.name)}`);
      c.chat.end();
      return;
    }
    const sub = agent === "codex" ? c.chat.models.at(-1).value : "sonnet";
    const how = agent === "codex" ? `spawn_agent 로 하위 에이전트를 하나 띄우세요. 모델은 ${sub}, 추론 수준은 low 입니다.` : `Agent 도구로 하위 에이전트를 하나 띄우세요. subagent_type 은 general-purpose, model 은 ${sub} 입니다.`;
    await turn(c, `${how} 하위 에이전트에게는 '도구를 쓰지 말고 2 더하기 2 의 답 숫자만 적으세요' 라고 시키고, 그 답을 기다려 받은 답만 그대로 전하세요.`);
    dump(c);
    const a = c.ui.entries.find(e => e.kind === "tool" && e.verb === "Agent");
    out(`agent row: model=${a?.model ?? "(없음)"} status=${a?.status} output=${JSON.stringify(String(a?.output ?? "").slice(0, 40))} | dones ${c.ui.dones} | relay ${relayState(c.chat.relay.name)}`);
    // 하위 에이전트 기록(대화 화면 Agent 카드의 "기록")의 단계를 읽습니다.
    const log = a ? await c.chat.subagentLog(a).catch(e => `실패 ${e?.message ?? e}`) : null;
    out(`agent log: ${Array.isArray(log) ? `${log.length} steps ${JSON.stringify(log.slice(-2)).slice(0, 160)}` : log}`);
    c.chat.end();
  },
  // 끝까지 이어 하기(Codex): 한 번에 하나씩만 하라고 시켜도 셋을 다 마치는지, 중지하면 멈추는지, 다시 열 때 스스로 시작하지 않는지 봅니다.
  async finish() {
    const c = await open("finish"), ask = names => `${names.join(", ")} 를 만들어 주세요. 파일마다 자기 이름을 적습니다. 한 번 답할 때 파일 하나만 만들고, 남은 것을 적고 답을 끝내세요.`;
    c.chat.effortLevel = "low";
    c.chat.setFinish(true);
    const ends = [], done = c.ui.done.bind(c.ui);
    c.ui.done = s => { ends.push(Boolean(s.more)); done(s); };
    const say_ = text => { c.ui.add({ kind: "user", text }); return c.chat.send(text, cx, [], [], false, "user"); };
    await say_(ask(["f1.txt", "f2.txt", "f3.txt"]));
    await until(() => c.chat.goal === "complete" && !c.chat.turn, 120000);
    out(`셋을 마침: ${["f1.txt", "f2.txt", "f3.txt"].map(exists)} 이어짐 ${JSON.stringify(ends)}`);
    await say_(ask(["g1.txt", "g2.txt", "g3.txt"]));
    await until(() => exists("g1.txt") && c.chat.chained && c.chat.turn, 120000);
    c.chat.interrupt();
    await until(() => !c.chat.turn);
    await sleep(6000);
    out(`중지: 목표 ${c.chat.goal} 도는 턴 ${c.chat.turn} 셋째 ${exists("g3.txt")}`);
    const thread = c.chat.thread, before = c.ui.dones;
    await c.chat.call("thread/goal/set", { threadId: thread, status: "active", origin: "user" });
    await until(() => c.chat.turn, 20000);
    c.chat.end();
    const again = make("finish");
    again.chat.finish = true;
    again.chat.resume(thread, cx);
    await until(() => again.ui.isReady && again.chat.thread, 60000);
    await sleep(6000);
    out(`다시 엶: 목표 ${again.chat.goal} 도는 턴 ${again.chat.turn} 끝난 턴 ${again.ui.dones ?? 0}`);
    again.ui.add({ kind: "user", text: "이어서" });
    await again.chat.send("남은 것을 이어서 마쳐 주세요.", cx, [], [], false, "user");
    await until(() => again.chat.goal === "complete" && !again.chat.turn, 120000);
    out(`이어서 마침: ${["g1.txt", "g2.txt", "g3.txt"].map(exists)}`);
    again.chat.setFinish(false);
    await sleep(1000);
    out(`끔: 목표 ${again.chat.goal}`);
    again.chat.end();
  },
  async basic() {
    const c = await open("basic");
    if (agent === "antigravity") await until(() => c.chat.session);
    out(`models: ${c.chat.models.map(m => m.value).join(", ")} | model: ${c.chat.model} | mode: ${c.chat.mode} | effort: ${c.ui.effortLabel} (${(c.chat.efforts ?? []).map(e => e.value).join(", ")})`);
    await turn(c, "2 더하기 3 은? 숫자만 답하세요.");
    dump(c);
    out(`context ${JSON.stringify(c.ui.ctx)}`);
    c.chat.end();
  },
  // 로그인하지 않은 agy 는 세션을 열지 못하고 로그인하라고 답합니다. 로그인하면 같은 agy 에서 바로 대화합니다.
  async login() {
    const c = await open("login");
    await until(() => c.ui.logins);
    const pid = c.chat.pid;
    out(`  login: ${JSON.stringify(await c.chat.login(cx).done)} | session ${Boolean(c.chat.session)} | same process ${pid === c.chat.pid}`);
    await turn(c, "2 더하기 3 은? 숫자만 답하세요.");
    dump(c);
    c.chat.end();
  },
  // 로그인하지 않은 채 앱을 껐다 켭니다. 이어 열려던 세션을 잊지 않고, 로그인을 두 번 눌러도 세션은 하나만 열어야 합니다.
  async loginattach() {
    const file = path.join(process.env.FAKE_ANTIGRAVITY_DIR, "fake-kept.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ cwd: WORK, mode: "default", model: "gemini-4-neon", effort: "medium", history: [{ role: "user", text: "지난 질문" }, { role: "agent", text: "지난 답" }] }));
    const c = make("loginattach");
    await c.chat.resume("fake-kept", cx);
    await until(() => c.ui.logins);
    const relay = c.chat.saved();
    c.chat.detach();
    const d = make("loginattach");
    await d.chat.attach(cx, relay, true);
    out(`  saved ${relay.session} | reattached logged out ${d.chat.loggedOut} | wanted ${d.chat.wanted}`);
    const first = d.chat.login(cx);
    await sleep(100);
    first.cancel();
    out(`  canceled ${JSON.stringify(await first.done)}`);
    out(`  again ${JSON.stringify(await d.chat.login(cx).done)} | session ${d.chat.session} | user entries ${d.ui.entries.filter(e => e.kind === "user").length}`);
    await sleep(500);
    dump(d);
    d.chat.end();
  },
  // 대화 중에 로그인이 풀립니다. 로그인하면 같은 세션에서 이어 가고, 지난 글이 두 번 보이지 않아야 합니다.
  async logout() {
    const c = await open("logout");
    await turn(c, "하나");
    const id = c.chat.session;
    await turn(c, "logout");
    out(`  logged out ${c.chat.loggedOut} | logins ${c.ui.logins} | session kept ${c.chat.session === id}`);
    out(`  login: ${JSON.stringify(await c.chat.login(cx).done)}`);
    await turn(c, "둘");
    out(`  same session ${c.chat.session === id} | user entries ${c.ui.entries.filter(e => e.kind === "user").length} | dones ${c.ui.dones}`);
    dump(c);
    c.chat.end();
  },
  // agy 가 턴 중에 죽습니다. 다시 보내면 새 agy 에서 같은 세션을 이어 열고, 지난 글이 두 번 보이지 않으며 그 턴이 제대로 끝나야 합니다.
  async crash() {
    const c = await open("crash");
    await turn(c, "하나");
    const id = c.chat.session;
    await turn(c, "crash");
    out(`  exits ${c.ui.exits} | dones ${c.ui.dones} | turning ${c.chat.turning} | prompts ${c.chat.prompts}`);
    await turn(c, "둘");
    await sleep(300);
    out(`  same session ${c.chat.session === id} | user entries ${c.ui.entries.filter(e => e.kind === "user").length} | dones ${c.ui.dones} | turning ${c.chat.turning}`);
    dump(c);
    c.chat.end();
  },
  // 일하는 중에 앱을 껐다 켠 것처럼 다시 붙습니다. 그 턴의 끝을 알고, 지난 글을 처음부터 다시 그려야 합니다.
  async midattach() {
    const c = await open("midattach");
    c.ui.add({ kind: "user", text: "first" });
    c.chat.send("1부터 150까지 숫자를 쉼표로 이어서 적어 주세요. 도구는 쓰지 마세요.", cx);
    await until(() => c.ui.entries.some(e => e.kind === "assistant" && e.text.length > 10));
    const relay = c.chat.saved();
    c.chat.detach();
    const d = make("midattach");
    const ended = done(d.ui);
    await d.chat.attach(cx, relay, true);
    out(`  reattached while working: ${relayState(relay.name)} | effort ${d.ui.effortLabel} | entries ${d.ui.entries.length}`);
    await ended;
    await d.chat.ready;
    await sleep(500);
    out(`  relay after: ${relayState(relay.name)} | dones ${d.ui.dones}`);
    dump(d);
    await turn(d, "방금 적은 마지막 숫자만 답하세요.");
    dump(d, d.ui.entries.length - 2);
    d.chat.end();
  },
  async approve() {
    const c = await open("approve");
    await turn(c, write("a.txt"));
    dump(c);
    out(`a.txt ${exists("a.txt")} | asks ${c.ui.asks}`);
    c.chat.end();
  },
  // 명령 줄에 명령 대신 요약(Codex 는 읽은 파일 이름)이 나오는지 봅니다. 중계가 쓴 기록이 폰에 보이는 글입니다. 이어 열면 중계가 새로 떠 지난 명령을 다시 씁니다.
  async commands() {
    const file = chat => chat.relay.sock.replace(/\.sock$/, ".events.jsonl");
    const lines = chat => !fs.existsSync(file(chat)) ? [] : fs.readFileSync(file(chat), "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(e => e.k === "tool").map(e => e.t);
    fs.writeFileSync(path.join(WORK, "memo.md"), "하나\n둘\n");
    const c = await open("commands");
    await turn(c, "셸 명령 두 개를 차례로 하나씩 실행하세요: `cat memo.md`, 그다음 `sleep 5 && echo done`. 파일은 고치지 말고, 끝나면 '끝' 이라고만 답하세요.");
    for (const e of c.ui.entries.filter(e => e.kind === "tool")) out(`  [tab] ${e.verb} | ${e.target} | command ${JSON.stringify(e.command ?? null)} | detail ${JSON.stringify(e.detail)}`);
    out(`  [relay] ${JSON.stringify(lines(c.chat))}`);
    const id = c.chat.session ?? c.chat.thread;
    c.chat.end();
    await sleep(1500);
    // 대화 목록에서 여는 것처럼, 새 대화를 만들지 않고 바로 이어 엽니다.
    const d = make("commands");
    await d.chat.resume(id, cx);
    await until(() => d.chat.pid !== null && d.ui.entries.some(e => e.kind === "tool"));
    await sleep(1500);
    for (const e of d.ui.entries.filter(e => e.kind === "tool")) out(`  [tab, resumed] ${e.verb} | ${e.target}`);
    out(`  [relay, resumed] ${JSON.stringify(lines(d.chat))}`);
    d.chat.end();
  },
  async deny() {
    const c = await open("deny");
    c.ui.policy = () => "deny";
    await turn(c, `${write("b.txt")} 거부되면 다시 시도하지 말고 바로 끝내세요.`);
    dump(c);
    out(`b.txt ${exists("b.txt")} | asks ${c.ui.asks}`);
    c.chat.end();
  },
  async session() {
    const c = await open("session");
    c.ui.policy = (_t, choices) => (choices.includes("session") ? "session" : "allow");
    await turn(c, write("c.txt"));
    const first = c.ui.asks;
    await turn(c, write("d.txt"));
    dump(c);
    out(`c.txt ${exists("c.txt")} d.txt ${exists("d.txt")} | asks ${first} then ${c.ui.asks} | mode ${c.chat.mode}`);
    c.chat.end();
  },
  async interrupt() {
    const c = await open("interrupt");
    const t0 = Date.now();
    await turn(c, "1부터 3000까지 숫자를 쉼표로 이어서 빠짐없이 적어 주세요. 도구는 쓰지 마세요.", () => {
      until(() => c.ui.entries.some(e => e.kind === "assistant" && e.text.length > 40))
        .then(() => { out(`  -> interrupt at ${((Date.now() - t0) / 1000).toFixed(1)}s`); c.chat.interrupt(); }, () => {});
    });
    const a = c.ui.entries.filter(e => e.kind === "assistant").at(-1);
    out(`ended after ${((Date.now() - t0) / 1000).toFixed(1)}s, text ends ${JSON.stringify(a?.text.slice(-24))}`);
    c.chat.interrupt(); // 쉬는 중의 중단은 보내지 않아야 다음 턴이 살아 있습니다.
    await turn(c, "방금 마지막으로 적은 숫자만 답하세요.");
    dump(c, 1);
    c.chat.end();
  },
  async switch() {
    const c = await open("switch");
    c.chat.setModel(agent === "claude" ? "haiku" : c.chat.models.at(-1).value);
    c.chat.setMode({ codex: "full", antigravity: "accept-edits" }[agent] ?? "acceptEdits");
    await sleep(1500);
    await turn(c, write("e.txt"));
    dump(c);
    out(`e.txt ${exists("e.txt")} | asks ${c.ui.asks} | model ${c.chat.model} | mode ${c.chat.mode}`);
    c.chat.end();
  },
  // 있는 파일을 통째로 다시 쓰면(Write) 쓰기 전 파일과 견준 diff 가 남는지 봅니다.
  async rewrite() {
    fs.writeFileSync(path.join(WORK, "r.txt"), `${Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join("\n")}\n`);
    const c = await open("rewrite");
    await turn(c, "r.txt 의 line 10 을 line ten 으로 바꿔 주세요. Edit 말고 Write 도구로 파일 전체를 한 번에 쓰세요.");
    dump(c);
    const t = c.ui.entries.find(e => e.kind === "tool" && e.name === "Write");
    out(`write diff:\n${t?.diffs?.[0]?.text ?? "(없음)"}`);
    c.chat.end();
  },
  async resume() {
    const c = await open("resume");
    const list = await c.chat.history();
    out(`history ${list.length}: ${list.slice(0, 3).map(h => `"${h.title}"`).join(" | ")}`);
    if (!list.length) return c.chat.end();
    await c.chat.resume(list[0].id, cx);
    await until(() => c.chat.pid !== null);
    const n = c.ui.entries.length;
    out(`restored ${n} entries`);
    dump(c);
    await turn(c, "이 대화에서 앞서 내가 한 부탁을 한 문장으로 답하세요.");
    dump(c, n);
    c.chat.end();
  },
  // 다른 에이전트처럼 hc send 로 이 대화에 보냅니다. 대화 탭에는 받은 글로, 터미널 화면(hc read)에는 대화로 남아야 합니다.
  async relay() {
    const c = await open("relay");
    out(`terminal ${c.chat.terminal} name ${c.chat.relay?.name}`);
    const wait = done(c.ui);
    const t0 = Date.now();
    const sent = await hcLater("send", "--wait", "--json", c.chat.relay.name, '<hc from="t9 lead">2 더하기 2 는? 숫자만 답하세요.</hc>');
    out(`  hc send (${((Date.now() - t0) / 1000).toFixed(1)}s): ${sent.slice(0, 200)}`);
    await wait;
    dump(c);
    out(`hc read:\n${hc("read", c.chat.relay.name, "--lines", "12")}`);
    out(`hc get: ${JSON.stringify(JSON.parse(hc("get", c.chat.relay.name, "--json")).status)}`);
    c.chat.end();
  },
  // 일하는 중에 hc send 로 보낸 글은 턴이 끝난 뒤에 들어가야 합니다.
  async queue() {
    const c = await open("queue");
    await turn(c, "1부터 200까지 숫자를 쉼표로 이어서 적어 주세요. 도구는 쓰지 마세요.", () => {
      until(() => c.ui.entries.some(e => e.kind === "assistant" && e.text.length > 20))
        .then(() => out(`  hc send while working: ${hc("send", c.chat.relay.name, "방금 적은 마지막 숫자만 답하세요.").slice(0, 80)}`), () => {});
    });
    out(`  first turn done`);
    await until(() => c.ui.dones >= 2, 120000);
    out(`  dones ${c.ui.dones} | relay ${relayState(c.chat.relay.name)}`);
    dump(c);
    c.chat.end();
  },
  // hc interrupt 는 지금 턴을 멈춰야 합니다.
  async stop() {
    const c = await open("stop");
    const t0 = Date.now();
    await turn(c, "1부터 3000까지 숫자를 쉼표로 이어서 빠짐없이 적어 주세요. 도구는 쓰지 마세요.", () => {
      until(() => c.ui.entries.some(e => e.kind === "assistant" && e.text.length > 40))
        .then(() => { out(`  -> hc interrupt at ${((Date.now() - t0) / 1000).toFixed(1)}s`); hc("interrupt", c.chat.relay.name); }, () => {});
    });
    out(`ended after ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    await turn(c, "숫자 7 만 답하세요.");
    dump(c, 1);
    c.chat.end();
  },
  // 앱을 껐다 켠 것처럼 소켓만 닫고, 새 대화 탭이 같은 중계에 다시 붙습니다.
  async reattach() {
    const c = await open("reattach");
    await turn(c, "내 이름은 웅입니다. 알겠다고만 답하세요.");
    const relay = c.chat.relay;
    c.chat.detach();
    out(`detached; alive ${hc("get", relay.name, "--json").includes('"live"')}`);
    const d = make("reattach");
    await d.chat.attach(cx, relay, true);
    await until(() => d.ui.isReady);
    out(`reattached: terminal ${d.chat.terminal} | models ${d.chat.models.length} | restored ${d.ui.entries.length} entries`);
    dump(d);
    await turn(d, "내 이름이 뭐라고 했죠? 이름만 답하세요.");
    dump(d, d.ui.entries.length - 3);
    d.chat.end();
  },
  // 이어 연 뒤 질문 없이 앱을 껐다 켜도 지난 글이 다시 보여야 합니다(claude 는 첫 질문 전까지 세션 id 를 알리지 않습니다).
  async resumeattach() {
    const a = await open("resumeattach");
    await turn(a, "내 이름은 웅입니다. 알겠다고만 답하세요.");
    const id = a.chat.session;
    a.chat.end();
    const c = make("resumeattach");
    await c.chat.resume(id, cx);
    await until(() => c.chat.pid !== null);
    const relay = c.chat.relay;
    c.chat.detach();
    // 중계 이름 · 소켓 · 확인 값만 남기고(저장된 세션 id 없음), 중계가 아는 세션 id 로 다시 붙는지 봅니다.
    const d = make("resumeattach");
    await d.chat.attach(cx, { name: relay.name, sock: relay.sock, kind: relay.kind, token: relay.token }, true);
    await until(() => d.ui.isReady);
    out(`resumed ${id} | reattached session ${d.chat.session} | restored ${d.ui.entries.length} entries`);
    dump(d);
    // 브라우저로 보기가 읽는 중계 기록에도 이어 연 지난 글이 한 번만 있어야 합니다(Claude · Codex 는 기록 파일을 읽어 해당 없음).
    if (agent === "antigravity") {
      const events = fs.readFileSync(relay.sock.replace(/\.sock$/, ".events.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l));
      out(`relay events: user ${events.filter(e => e.k === "user").length} | answer ${events.filter(e => e.k === "answer").length} | ${JSON.stringify(events.map(e => [e.k, e.t.slice(0, 40)]))}`);
    }
    d.chat.end();
  },
  // 다른 회사 모델에 맡기기입니다. 안내(roster.js)를 모은 뒤, 대화의 에이전트가 hc 로 다른 회사의 검토 템플릿을 띄워 답을 받아 오는지 봅니다.
  // codex 는 hc 마다 샌드박스 밖 실행 승인을, claude 는 Bash 승인을 묻습니다. 승인은 "이번 대화 동안 허용" 을 고릅니다.
  async delegate() {
    const { refreshRoster } = await import("../../defaults/mods/chat/roster.js");
    await refreshRoster(true);
    const other = agent === "codex" ? "claude" : "codex";
    const c = await open("delegate");
    c.ui.policy = (_t, choices) => (choices.includes("session") ? "session" : "allow");
    fs.writeFileSync(path.join(WORK, "note.txt"), "암호 단어는 바다거북입니다.\n");
    await turn(c, `hc 로 ${other}-review 템플릿을 이름 helper 로 띄워, 이 폴더의 note.txt 에 적힌 암호 단어를 읽게 하세요. helper 의 답을 받아 암호 단어만 알려 주고, 다 받으면 helper 를 hc kill 로 끝내세요.`);
    dump(c);
    const said = c.ui.entries.filter(e => e.kind === "assistant").map(e => e.text).join("\n");
    const left = JSON.parse(hc("ls", "--json")).terminals?.some(t => t.name === "helper") ?? false;
    out(`asks ${c.ui.asks} | 답에 바다거북 ${said.includes("바다거북")} | helper 남음 ${left}`);
    c.chat.end();
  },
  // 대화 목록의 복제입니다. 같은 기록을 가진 새 세션 · 스레드로 갈라 내고(Claude --fork-session · Codex thread/fork), id 가 원래와 다른지 봅니다.
  async fork() {
    const a = await open("fork");
    await turn(a, "내 이름은 웅입니다. 알겠다고만 답하세요.");
    const id = a.chat.session ?? a.chat.thread;
    a.chat.end();
    const c = make("fork");
    await c.chat.resume(id, cx, true);
    await until(() => c.ui.isReady);
    out(`restored ${c.ui.entries.length} entries`);
    await turn(c, "내 이름이 뭐라고 했죠? 이름만 답하세요.");
    const copy = c.chat.session ?? c.chat.thread;
    dump(c, c.ui.entries.length - 2);
    out(`original ${id} | copy ${copy} | different ${Boolean(copy) && copy !== id}`);
    c.chat.end();
  },
  // 답에서 갈래 치기입니다. 둘째 턴에서 이름을 바꾼 뒤 첫 답에서 갈라 내면, 갈래 대화는 첫 이름만 알아야 합니다.
  async forkat() {
    const a = await open("forkat");
    await turn(a, "내 이름은 웅입니다. 알겠다고만 답하세요.");
    const first = a.ui.entries.filter(e => e.kind === "assistant").at(-1);
    await turn(a, "내 이름은 이제 철수입니다. 알겠다고만 답하세요.");
    const id = a.chat.session ?? a.chat.thread;
    out(`first answer at ${first?.at ?? "(없음)"}`);
    a.chat.end();
    const c = make("forkat");
    await c.chat.resume(id, cx, true, first?.at ?? null);
    await until(() => c.ui.isReady);
    out(`restored ${c.ui.entries.length} entries`);
    await turn(c, "내 이름이 뭐라고 했죠? 이름만 답하세요.");
    dump(c, c.ui.entries.length - 2);
    c.chat.end();
  },
  // 대화 목록의 옆으로 옮기기입니다. 옛 창이 붙은 채로 새 창이 같은 중계에 먼저 붙어도, 옛 창은 중계를 끝내지 않고 물러납니다.
  async move() {
    const c = await open("move");
    c.ui.pane = "pe-old";
    await turn(c, "내 이름은 웅입니다. 알겠다고만 답하세요.");
    const relay = c.chat.relay;
    const alive = () => hc("get", relay.name, "--json").includes('"live"');
    markMoving("pe-old");
    const d = make("move");
    await d.chat.attach(cx, relay, true);
    await until(() => d.ui.isReady);
    await until(() => c.chat.pid === null, 5000);
    out(`old let go: relay ${c.chat.relay} | alive ${alive()} | restored ${d.ui.entries.length} entries`);
    // 옛 창 닫기가 늦게 와도 중계는 남아야 합니다.
    c.chat.end();
    moved("pe-old");
    out(`after old close: alive ${alive()}`);
    await turn(d, "내 이름이 뭐라고 했죠? 이름만 답하세요.");
    dump(d, d.ui.entries.length - 3);
    d.chat.end();
  },
};

try {
  for (const name of which.split(",")) {
    out(`=== ${agent} ${name}`);
    await SCENARIOS[name]();
  }
} catch (e) {
  out(`FAILED ${e.stack ?? e}`);
  process.exitCode = 1;
}
await sleep(2500);
out(`still running: ${running()} | log: ${path.join(WORK, "talk.log")}`);
process.exit();
