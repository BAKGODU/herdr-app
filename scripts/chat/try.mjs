// HERDR 한국어 판: 대화 mod 의 어댑터(defaults/mods/chat/claude.js · codex.js)를 실제 claude · codex 로 돌려 봅니다.
// 화면 없이 대화 항목만 찍습니다. 짧은 대화마다 사용량이 들고, 로그인한 계정으로 돌아갑니다.
//   node scripts/chat/try.mjs claude basic,approve,deny,session,interrupt,switch,resume,rewrite
//   node scripts/chat/try.mjs codex basic,approve,deny,session,interrupt,switch,resume
// 오간 줄은 모두 시험 폴더(마지막 줄에 경로가 나옴)의 talk.log 에 남습니다.
import { registerHooks } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MOCK = new URL("./herdr-mock.mjs", import.meta.url).href;
registerHooks({ resolve: (spec, ctx, next) => (spec === "herdr" ? { url: MOCK, shortCircuit: true } : next(spec, ctx)) });
const { running } = await import(MOCK);
const { Claude } = await import("../../defaults/mods/chat/claude.js");
const { Codex } = await import("../../defaults/mods/chat/codex.js");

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
  settle() { for (const e of this.entries) if (e.ask && !e.ask.picked) e.ask.picked = "expired"; }
  ask(tool, choices, reason, label, answer) {
    this.asks++;
    tool.ask = { choices, reason, label, answer, picked: null };
    const c = this.policy(tool, choices);
    out(`  ASK ${tool.verb} ${tool.target} [${choices}] session="${label}" -> ${c}`);
    setTimeout(() => { tool.ask.picked = c; if (c === "deny") tool.status = "denied"; answer(c); }, 300);
  }
  done(summary) { say(`DONE ${summary}`); this.turnDone?.(); }
  exited(errors) { say(`EXITED ${errors.slice(-800)}`); this.turnDone?.(); }
  changed() {}
}
const cx = { spawn(fn) { Promise.resolve().then(() => fn(cx)); }, timer: { after(ms, fn) { setTimeout(() => fn(cx), ms); } }, notify() {} };

function make(scenario) {
  const ui = new UI();
  const chat = agent === "codex" ? new Codex(WORK, ui) : new Claude(WORK, ui);
  // 비용을 줄이려고 Claude 는 haiku 로 돌립니다. codex 의 자동 모드는 작업 폴더 쓰기를 묻지 않으므로 승인 시험은 읽기 전용입니다.
  if (agent !== "codex" && scenario !== "switch") chat.model = "haiku";
  if (agent === "codex" && ["approve", "deny", "session"].includes(scenario)) chat.mode = "read-only";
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
    if (e.kind === "tool") out(`  [tool] ${e.verb} ${e.target} status=${e.status}${e.ask ? ` ask=${e.ask.picked}` : ""}`);
    else out(`  [${e.kind}${e.tone ? `:${e.tone}` : ""}] ${JSON.stringify(String(e.text).slice(0, 140))}`);
  }
}
const exists = f => fs.existsSync(path.join(WORK, f));
const write = f => `이 폴더에 ${f} 파일을 만들고 hi 한 줄만 적어 주세요. 다른 일은 하지 마세요.`;

const SCENARIOS = {
  async basic() {
    const c = await open("basic");
    out(`models: ${c.chat.models.map(m => m.value).join(", ")} | model: ${c.chat.model} | mode: ${c.chat.mode}`);
    await turn(c, "2 더하기 3 은? 숫자만 답하세요.");
    dump(c);
    c.chat.stop();
  },
  async approve() {
    const c = await open("approve");
    await turn(c, write("a.txt"));
    dump(c);
    out(`a.txt ${exists("a.txt")} | asks ${c.ui.asks}`);
    c.chat.stop();
  },
  async deny() {
    const c = await open("deny");
    c.ui.policy = () => "deny";
    await turn(c, `${write("b.txt")} 거부되면 다시 시도하지 말고 바로 끝내세요.`);
    dump(c);
    out(`b.txt ${exists("b.txt")} | asks ${c.ui.asks}`);
    c.chat.stop();
  },
  async session() {
    const c = await open("session");
    c.ui.policy = (_t, choices) => (choices.includes("session") ? "session" : "allow");
    await turn(c, write("c.txt"));
    const first = c.ui.asks;
    await turn(c, write("d.txt"));
    dump(c);
    out(`c.txt ${exists("c.txt")} d.txt ${exists("d.txt")} | asks ${first} then ${c.ui.asks} | mode ${c.chat.mode}`);
    c.chat.stop();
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
    c.chat.stop();
  },
  async switch() {
    const c = await open("switch");
    c.chat.setModel(agent === "codex" ? c.chat.models.at(-1).value : "haiku");
    c.chat.setMode(agent === "codex" ? "full" : "acceptEdits");
    await sleep(1500);
    await turn(c, write("e.txt"));
    dump(c);
    out(`e.txt ${exists("e.txt")} | asks ${c.ui.asks} | model ${c.chat.model} | mode ${c.chat.mode}`);
    c.chat.stop();
  },
  // 있는 파일을 통째로 다시 쓰면(Write) 쓰기 전 파일과 견준 diff 가 남는지 봅니다.
  async rewrite() {
    fs.writeFileSync(path.join(WORK, "r.txt"), `${Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join("\n")}\n`);
    const c = await open("rewrite");
    await turn(c, "r.txt 의 line 10 을 line ten 으로 바꿔 주세요. Edit 말고 Write 도구로 파일 전체를 한 번에 쓰세요.");
    dump(c);
    const t = c.ui.entries.find(e => e.kind === "tool" && e.name === "Write");
    out(`write diff:\n${t?.diffs?.[0]?.text ?? "(없음)"}`);
    c.chat.stop();
  },
  async resume() {
    const c = await open("resume");
    const list = await c.chat.history();
    out(`history ${list.length}: ${list.slice(0, 3).map(h => `"${h.title}"`).join(" | ")}`);
    if (!list.length) return c.chat.stop();
    await c.chat.resume(list[0].id, cx);
    await until(() => c.chat.pid !== null);
    const n = c.ui.entries.length;
    out(`restored ${n} entries`);
    dump(c);
    await turn(c, "이 대화에서 앞서 내가 한 부탁을 한 문장으로 답하세요.");
    dump(c, n);
    c.chat.stop();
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
