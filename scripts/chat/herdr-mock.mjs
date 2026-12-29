// HERDR 한국어 판: 대화 mod(defaults/mods/chat)의 어댑터를 화면 없이 시험할 때 쓰는 가짜 "herdr" 모듈입니다.
// startProcess · exec · hc 는 실제 프로그램을 띄웁니다. scripts/chat/try.mjs 가 "herdr" 를 이 파일로 바꿔 읽습니다.
// 중계(herdr-app chat-host)는 target/debug/herdr-app 을 쓰고, 코어는 HC_SESSION 이 가리키는 것을 씁니다(시험은 HC_SESSION=hct 처럼 따로 둡니다).
import { spawn, execFile } from "node:child_process";
import os from "node:os";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { readFile } from "node:fs/promises";

// 앱이 넘기는 것과 비슷하게 사용자 환경의 기본 변수만 넘깁니다(이 셸의 CLAUDE_* 등은 빼고).
const ENV = Object.fromEntries(["HOME", "PATH", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG", "HC_SESSION"]
  .filter(k => process.env[k]).map(k => [k, process.env[k]]));
const procs = new Map();
let next = 0;

// 프로세스 · 소켓의 출력을 줄로 나눠 readProcess 에 넘깁니다.
function lines(p, stream) {
  stream.setEncoding("utf8");
  stream.on("data", d => {
    p.buf += d;
    for (let i; (i = p.buf.indexOf("\n")) >= 0;) {
      const line = p.buf.slice(0, i).replace(/\r$/, "");
      p.buf = p.buf.slice(i + 1);
      globalThis.LOG?.(`<< ${line}`);
      const w = p.waiters.shift();
      if (w) w(line); else p.lines.push(line);
    }
  });
}

export function startProcess(command, args = [], options = {}) {
  const child = spawn(command, args, { cwd: options.cwd ?? os.homedir(), env: ENV, stdio: ["pipe", "pipe", "pipe"], detached: true });
  const p = { child, buf: "", lines: [], waiters: [], ended: false, err: "" };
  const end = () => { p.ended = true; for (const w of p.waiters.splice(0)) w(null); };
  lines(p, child.stdout);
  child.stderr.on("data", d => { p.err = (p.err + d.toString()).slice(-16384); });
  child.on("close", end);
  child.on("error", e => { p.err += String(e); end(); });
  procs.set(++next, p);
  return next;
}

// 앱은 소켓이 없으면 바로 던집니다. 여기서는 소켓 파일이 있는지로 봅니다.
export function connectProcess(at) {
  if (!fs.existsSync(at)) throw new Error(`nothing listens at ${at}`);
  const sock = net.createConnection(at);
  const p = { sock, buf: "", lines: [], waiters: [], ended: false, err: "" };
  const end = () => { p.ended = true; for (const w of p.waiters.splice(0)) w(null); };
  lines(p, sock);
  sock.on("close", end);
  sock.on("error", e => { p.err += String(e); end(); });
  procs.set(++next, p);
  return next;
}

export function appExecutable() {
  return new URL("../../target/debug/herdr-app", import.meta.url).pathname;
}

export function appHome() {
  return process.env.HERDR_APP_HOME ?? `${os.homedir()}/.hkt`;
}

export function hc(args) {
  return new Promise(resolve => execFile(`${os.homedir()}/.local/bin/hc`, args, { env: ENV, timeout: 30000 },
    (e, stdout, stderr) => resolve({ code: e ? (typeof e.code === "number" ? e.code : 1) : 0, stdout, stderr })));
}

const SHARED = new Map();
export function shared(key) { return SHARED.get(key) ?? null; }
export function setShared(key, value) { SHARED.set(key, value); return null; }
export function paneId() { return "pe-test"; }
export function quitting() { return false; }
export function window() { return { platform: process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux" }; }
export function clipboardImages() { return globalThis.CLIPBOARD_IMAGES ?? []; }
export function clipboardFiles() { return globalThis.CLIPBOARD_FILES ?? []; }
export function droppedFiles() { return { images: [], files: [] }; }
export function panes() { return globalThis.PANES ?? []; }
// 이 컴퓨터의 코어가 준비된 것으로 둡니다(roster.js 의 coreReady).
export function machines() { return [{ name: null, layout: "ready" }]; }
// 앱처럼 PATH 에서 찾은 에이전트를 돌려줍니다. roster.js 가 안내에 넣을 에이전트를 고를 때 씁니다.
export async function knownAgents() {
  return Promise.all([["claude", "claude"], ["codex", "codex"], ["antigravity", "agy"]].map(([key, bin]) => exec("sh", ["-c", `command -v ${bin}`])
    .then(r => ({ key, installed: r.code === 0 && r.stdout.trim() !== "" }), () => ({ key, installed: false }))));
}
// 앱 명령(tab.new 등)은 화면이 없어 기록만 합니다.
export function run(command, args) {
  globalThis.LOG?.(`RUN ${command} ${JSON.stringify(args ?? {})}`);
  return null;
}
export function openOverlay(name) { globalThis.LOG?.(`OVERLAY ${name}`); }

export function writeProcess(id, line) {
  const p = procs.get(id);
  if (!p || p.ended) return false;
  globalThis.LOG?.(`>> ${line}`);
  (p.child?.stdin ?? p.sock).write(`${line}\n`);
  return true;
}

export function readProcess(id) {
  const p = procs.get(id);
  if (!p) return Promise.resolve(null);
  if (p.lines.length) return Promise.resolve(p.lines.shift());
  if (p.ended) return Promise.resolve(null);
  return new Promise(r => p.waiters.push(r));
}

export function processErrors(id) {
  return procs.get(id)?.err ?? "";
}

// 앱처럼 입력을 닫고, 2초 뒤에도 살아 있으면 프로세스 그룹째 끝냅니다.
export function stopProcess(id) {
  const p = procs.get(id);
  if (!p) return null;
  procs.delete(id);
  if (p.sock) {
    p.sock.destroy();
    for (const w of p.waiters.splice(0)) w(null);
    return null;
  }
  p.child.stdin.end();
  setTimeout(() => { if (!p.ended) try { process.kill(-p.child.pid, "SIGTERM"); } catch { /* 이미 끝남 */ } }, 2000);
  for (const w of p.waiters.splice(0)) w(null);
  return null;
}

export function exec(command, args = [], options = {}) {
  return new Promise((resolve, reject) => execFile(command, args,
    { cwd: options.cwd, env: ENV, maxBuffer: 8 << 20, timeout: options.timeout ?? 30000 },
    (e, stdout, stderr) => (e && typeof e.code !== "number" ? reject(e) : resolve({ code: e ? e.code : 0, stdout, stderr }))));
}

// 앱처럼 없는 파일은 null 입니다.
export function readTextFile(file) {
  return readFile(file, "utf8").catch(e => (e.code === "ENOENT" ? null : Promise.reject(e)));
}

export function home() {
  return os.homedir();
}

export function programPath() { return process.env.PATH ?? ""; }
export function settings() { return { language: "ko" }; }
export function translate(text) { return text; }
export function coreConfigDir() { return `${os.homedir()}/.config/herdr-core`; }
export function aliveProcesses(pids) { return pids.filter(p => { try { process.kill(p, 0); return true; } catch (e) { return e.code === "EPERM"; } }); }
// 앱처럼 읽기 전용으로 열고, 못 읽으면 오류입니다. 행은 값의 배열입니다.
export async function readSqlite(file, sql, params = []) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(file, { readOnly: true });
  try { return db.prepare(sql).all(...params).map(Object.values); } finally { db.close(); }
}

export async function listDir(dir) {
  const names = await fs.promises.readdir(dir).catch(e => (e.code === "ENOENT" ? null : Promise.reject(e)));
  if (!names) return null;
  return (await Promise.all(names.map(async name => {
    const file = path.join(dir, name);
    const [st, l] = await Promise.all([fs.promises.stat(file).catch(() => null), fs.promises.lstat(file).catch(() => null)]);
    return st && l ? { name, dir: st.isDirectory(), link: l.isSymbolicLink(), size: st.size, modified: st.mtimeMs } : null;
  }))).filter(Boolean);
}

export async function readLines(file, { from = "start", count = Infinity, prefix, contains = [], maxLine = Infinity, cut } = {}) {
  const text = await readTextFile(file);
  if (text == null) return null;
  const all = text.split("\n").map(l => l.replace(/\r$/, "")).filter((l, i, a) => i < a.length - 1 || l !== "");
  const hit = all.filter(l => (!prefix || l.startsWith(prefix)) && contains.every(c => l.includes(c)) && l.length <= maxLine);
  const some = from === "end" ? hit.slice(-count) : hit.slice(0, count);
  return cut ? some.map(l => l.slice(0, cut)) : some;
}

// 쓰고 지우는 함수는 임시 폴더 안에서만 합니다. 시험이 사용자의 실제 기록 · 템플릿을 바꾸지 않게 하려는 것입니다.
const TEMP = [os.tmpdir(), fs.realpathSync(os.tmpdir()), "/tmp", "/private/tmp"].map(d => `${path.resolve(d)}/`);
const inTemp = (what, file) => {
  const ok = TEMP.some(d => path.resolve(file).startsWith(d));
  if (!ok) globalThis.LOG?.(`SKIP ${what} ${file}`);
  return ok;
};
async function put(what, file, write) {
  if (!inTemp(what, file)) return null;
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  await write();
  return null;
}
export function writeTextFile(file, text) { return put("write", file, () => fs.promises.writeFile(file, text)); }
export function appendTextFile(file, text) { return put("append", file, () => fs.promises.appendFile(file, text)); }
export function copyFile(from, to) { return put("copy", to, () => fs.promises.copyFile(from, to)); }
export function linkPath(target, link) { return put("link", link, () => fs.promises.symlink(target, link)); }
export async function removeFile(file, { folder = false } = {}) {
  if (!inTemp("remove", file) || !fs.existsSync(file)) return false;
  await fs.promises.rm(file, { recursive: folder });
  return true;
}

// 시험 끝에 남은 프로세스 수를 봅니다.
export function running() {
  return [...procs.values()].filter(p => !p.ended).length;
}
