// HERDR 한국어 판: 되감기 체크포인트(defaults/mods/chat/checkpoints.js)를 실제 git 으로 돌려 봅니다.
// sh 없이 git 을 바로 부르고(exec 의 env 옵션으로 임시 인덱스), 실제 인덱스 · HEAD 는 건드리지 않는지 봅니다.
import { test, expect } from "bun:test";
import { readFile, writeFile, mkdtemp, rm, copyFile as fsCopy, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const strip = (s: string) => s.replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");
const source = strip(await readFile(new URL("../defaults/mods/chat/checkpoints.js", import.meta.url), "utf8"));

test("checkpoints capture, list and restore changes with git alone, leaving the real index and HEAD as they were", async () => {
  const repo = await mkdtemp(join(tmpdir(), "herdr-checkpoints-"));
  const programs: string[] = [];
  const exec = async (command: string, args: string[], o: { cwd?: string; env?: Record<string, string> } = {}) => {
    programs.push(command);
    const p = Bun.spawnSync([command, ...args], { cwd: o.cwd, env: { ...process.env, ...(o.env ?? {}) } });
    return { code: p.exitCode, stdout: p.stdout.toString(), stderr: p.stderr.toString() };
  };
  const copyFile = (from: string, to: string) => fsCopy(from, to);
  const removeFile = async (path: string) => { await rm(path); return true; };
  const listDir = async (dir: string) => (await readdir(dir).catch(() => null))?.map(name => ({ name, dir: false, link: false, size: 0, modified: Date.now() })) ?? null;
  const readLines = async (path: string) => ((await Bun.file(path).exists()) ? [] : null);
  const api = new Function("copyFile", "exec", "listDir", "readLines", "removeFile", `${source}; return { capture, changedSince, restore };`)(copyFile, exec, listDir, readLines, removeFile);
  const git = (...args: string[]) => Bun.spawnSync(["git", ...args], { cwd: repo }).stdout.toString();
  try {
    git("init", "-q");
    git("config", "user.email", "t@t");
    git("config", "user.name", "t");
    await writeFile(join(repo, "a.txt"), "a\n");
    await writeFile(join(repo, "b.txt"), "b\n");
    await writeFile(join(repo, ".gitignore"), "ignored.txt\n");
    git("add", "-A");
    git("commit", "-qm", "first");
    await writeFile(join(repo, "a.txt"), "a 고침 전\n");
    git("add", "a.txt");
    const head = git("rev-parse", "HEAD"), status = git("status", "--porcelain");
    const point = await api.capture(repo, "대화 1");
    expect(point?.commit).toMatch(/^[0-9a-f]{40}$/);
    // 실제 인덱스 · HEAD 는 그대로이고, 임시 인덱스는 남지 않습니다.
    expect(git("rev-parse", "HEAD")).toBe(head);
    expect(git("status", "--porcelain")).toBe(status);
    expect((await readdir(join(repo, ".git"))).filter(n => n.startsWith("herdr-checkpoint-"))).toEqual([]);
    expect(git("for-each-ref", "refs/herdr/checkpoints")).toContain(point.commit);
    // 그 뒤에 바꾼 것 · 새로 만든 것 · 지운 것을 찾고(무시 파일은 빼고), 되돌립니다.
    await writeFile(join(repo, "a.txt"), "a 고친 뒤\n");
    await writeFile(join(repo, "new.txt"), "new\n");
    await writeFile(join(repo, "ignored.txt"), "x\n");
    await rm(join(repo, "b.txt"));
    const changed = await api.changedSince(point);
    expect(changed.sort((x: any, y: any) => x.path.localeCompare(y.path))).toEqual([
      { status: "M", path: "a.txt" }, { status: "D", path: "b.txt" }, { status: "A", path: "new.txt" },
    ]);
    expect(await api.restore(point, changed)).toBe(3);
    expect(await readFile(join(repo, "a.txt"), "utf8")).toBe("a 고침 전\n");
    expect(await readFile(join(repo, "b.txt"), "utf8")).toBe("b\n");
    expect(await Bun.file(join(repo, "new.txt")).exists()).toBe(false);
    expect(await api.changedSince(point)).toEqual([]);
    // 원본 인덱스가 있는데 옮기지 못하면 체크포인트를 만들지 않습니다(빈 인덱스로 담지 않음).
    const broken = new Function("copyFile", "exec", "listDir", "readLines", "removeFile", `${source}; return { capture };`)(
      async () => { throw new Error("disk full"); }, exec, listDir, readLines, removeFile);
    expect(await broken.capture(repo, "대화 2")).toBe(null);
    // 레포가 아니면 아무것도 하지 않습니다. sh 같은 다른 프로그램은 부르지 않습니다.
    expect(await api.capture(tmpdir(), "x")).toBe(null);
    expect([...new Set(programs)]).toEqual(["git"]);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});
