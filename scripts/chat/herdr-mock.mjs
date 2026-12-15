// HERDR 한국어 판: 대화 mod(defaults/mods/chat)의 어댑터를 화면 없이 시험할 때 쓰는 가짜 "herdr" 모듈입니다.
// startProcess · exec 는 실제 프로그램을 띄웁니다. scripts/chat/try.mjs 가 "herdr" 를 이 파일로 바꿔 읽습니다.
import { spawn, execFile } from "node:child_process";
import os from "node:os";
import { readFile } from "node:fs/promises";

// 앱이 넘기는 것과 비슷하게 사용자 환경의 기본 변수만 넘깁니다(이 셸의 CLAUDE_* 등은 빼고).
const ENV = Object.fromEntries(["HOME", "PATH", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG"]
  .filter(k => process.env[k]).map(k => [k, process.env[k]]));
const procs = new Map();
let next = 0;

export function startProcess(command, args = [], options = {}) {
  const child = spawn(command, args, { cwd: options.cwd ?? os.homedir(), env: ENV, stdio: ["pipe", "pipe", "pipe"], detached: true });
  const p = { child, buf: "", lines: [], waiters: [], ended: false, err: "" };
  const end = () => { p.ended = true; for (const w of p.waiters.splice(0)) w(null); };
  child.stdout.on("data", d => {
    p.buf += d.toString("utf8");
    for (let i; (i = p.buf.indexOf("\n")) >= 0;) {
      const line = p.buf.slice(0, i).replace(/\r$/, "");
      p.buf = p.buf.slice(i + 1);
      globalThis.LOG?.(`<< ${line}`);
      const w = p.waiters.shift();
      if (w) w(line); else p.lines.push(line);
    }
  });
  child.stderr.on("data", d => { p.err = (p.err + d.toString()).slice(-16384); });
  child.on("close", end);
  child.on("error", e => { p.err += String(e); end(); });
  procs.set(++next, p);
  return next;
}

export function writeProcess(id, line) {
  const p = procs.get(id);
  if (!p || p.ended) return false;
  globalThis.LOG?.(`>> ${line}`);
  p.child.stdin.write(`${line}\n`);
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
export function readTextFile(path) {
  return readFile(path, "utf8").catch(e => (e.code === "ENOENT" ? null : Promise.reject(e)));
}

export function home() {
  return os.homedir();
}

// 시험 끝에 남은 프로세스 수를 봅니다.
export function running() {
  return [...procs.values()].filter(p => !p.ended).length;
}
