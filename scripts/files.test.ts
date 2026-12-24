import { test, expect } from "bun:test";
import { readFile, mkdtemp, mkdir, writeFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const source = await readFile(new URL("../defaults/mods/files/main.js", import.meta.url), "utf8");
const directorySource = source.slice(source.indexOf("async function directory("), source.indexOf("\nexport default class"));
const loadDirectory = (exec: Function, platform: string, settings = {}) => new Function("exec", "window", "settings", `${directorySource}; return directory;`)(exec, () => ({ platform }), () => settings);
const directory = loadDirectory(
  async (command: string, args: string[]) => {
    // Hidden like the app's spawns: a visible console would give PowerShell UTF-8 and hide code page bugs.
    const p = Bun.spawn([command, ...args], { stdout: "pipe", stderr: "pipe", windowsHide: true });
    const [code, stdout, stderr] = await Promise.all([p.exited, new Response(p.stdout).text(), new Response(p.stderr).text()]);
    return { code, stdout, stderr };
  },
  process.platform === "win32" ? "windows" : process.platform,
);

test("Files previews guest files under / without constructing a UNC path", async () => {
  const reads: string[] = [];
  const Files = new Function("View", "readTextFile", `${source.replace(/^import .*;$/gm, "").replace("export default class", "class")}; return Files;`)(
    class {}, async (path: string) => { reads.push(path); return null; },
  );
  const files = new Files();
  files.root = "/";
  files.current = () => true;
  let pending: Promise<void> | undefined;
  files.show("etc/hosts", { spawn: (f: (cx: { notify(): void }) => Promise<void>) => { pending = f({ notify() {} }); } });
  await pending;
  expect(reads).toEqual(["/etc/hosts"]);
});

// HERDR ko: 드라이브 · 공유 폴더 최상위를 연 스페이스에서 구분자가 겹치지 않는지 봅니다.
test("Files joins drive and share roots without doubling the separator", () => {
  const under = new Function(`${source.match(/^const under = .*;$/m)![0]}; return under;`)();
  expect(under("Z:\\", "POC/a.pdf")).toBe("Z:\\POC/a.pdf");
  expect(under("\\\\Mac\\Git\\", "a.pdf")).toBe("\\\\Mac\\Git\\a.pdf");
  expect(under("C:\\work", "a.pdf")).toBe("C:\\work/a.pdf");
  expect(under("C:/", "a.pdf")).toBe("C:/a.pdf");
  // macOS · Linux 에서는 \ 도 폴더 이름의 글자입니다.
  expect(under("/tmp/odd\\", "a.pdf")).toBe("/tmp/odd\\/a.pdf");
});

// HERDR ko: 파일을 누르면 왼쪽 패널이 아니라 편집기 창 · 탭에서 열리는지 봅니다.
const openFile = (o: { panes: any[]; focused: any; root: string; on?: string; path?: string; temporary?: boolean; platform?: string; times?: number }) => {
  const calls: any[] = [], shared: any = {}, shown: any[] = [];
  const Files = new Function("View", "panes", "focused", "run", "setShared", "shared", "window", "settings", `${source.replace(/^import .*;$/gm, "").replace("export default class", "class")}; return Files;`)(
    class {}, () => o.panes, () => o.focused, (...a: any[]) => { calls.push(a); }, (k: string, v: any) => { shared[k] = v; }, (k: string) => shared[k], () => ({ platform: o.platform ?? "macos" }), () => ({}),
  );
  const files = new Files();
  files.root = o.root; files.on = o.on;
  files.show = (path: any) => { if (path) shown.push(path); };
  for (let i = 0; i < (o.times ?? 1); i++) files.open(o.path ?? "sub/a.md", o.temporary ?? true, {});
  return { calls, asked: shared["file-editor.open"], shown };
};
const shell = { tab: "t1", pane: "p1", mod: null };

test("Files opens a file as a tab of the pane in use, without splitting", () => {
  const { calls, asked, shown } = openFile({ panes: [{ tab: "t2", pane: "p9" }, shell], focused: { tab: "t1", pane: "p1" }, root: "/w" });
  expect(calls).toEqual([["tab.new", { pane: "p1", mod: "file-editor", props: { tab: "t1" } }]]);
  expect(asked).toMatchObject({ tab: "t1", path: "/w/sub/a.md", on: null, temporary: true });
  expect(shown).toEqual([]);
});

test("Files reuses the tab's editor, and a double click keeps the file", () => {
  const { calls, asked } = openFile({ panes: [shell, { tab: "t1", pane: "p2", mod: "file-editor" }], focused: { tab: "t1", pane: "p1" }, root: "/w", temporary: false });
  expect(calls).toEqual([["pane.focus", { pane: "p2" }]]);
  expect(asked.temporary).toBe(false);
});

test("Files opens one new tab when the space has none, even on a double click", () => {
  for (const focused of [null, { tab: null, pane: null }]) {
    const { calls, shown } = openFile({ panes: [], focused, root: "Z:\\", platform: "windows", path: "a/b.pdf", times: 2 });
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe("tab.new");
    expect(calls[0][1]).toMatchObject({ mod: "file-editor", props: { first: { path: "Z:/a/b.pdf", temporary: false } } });
    // 숫자 props 는 앱을 다시 켜면 다른 모양으로 읽혀, 편집기가 남긴 열린 파일을 못 찾습니다.
    expect(typeof calls[0][1].props.first.at).toBe("string");
    expect(shown).toEqual([]);
  }
});

test("Files keeps remote Windows files in its own preview", () => {
  const { calls, shown } = openFile({ panes: [shell], focused: { tab: "t1", pane: "p1" }, root: "C:/work", on: "winvm" });
  expect(calls).toEqual([]);
  expect(shown).toEqual(["sub/a.md"]);
});

test("Files retries a remote Windows directory with PowerShell on that machine", async () => {
  const calls: { command: string; args: string[]; on: string }[] = [];
  const list = loadDirectory(async (command: string, args: string[], options: { on: string }) => {
    calls.push({ command, args, on: options.on });
    if (command === "sh") throw new Error("herdr.exec: cannot start sh: program not found");
    return { code: 0, stdout: '{"name":"中文.txt","dir":false}', stderr: "" };
  }, "linux");
  const path = "C:/O’Brien's $folder";
  expect(await list(path, "winvm")).toEqual([{ name: "中文.txt", dir: false }]);
  expect(calls.map(c => [c.command, c.on])).toEqual([["sh", "winvm"], ["powershell", "winvm"]]);
  expect(calls[0].args.at(-1)).toBe(path);
  expect(calls[1].args.at(-1)).toContain("'C:/O’’Brien''s $folder'");
  expect(calls[1].args.at(-1)).toContain("[Console]::OutputEncoding");
});

test("Files does not mask remote command failures with PowerShell", async () => {
  for (const failure of [new Error("connection lost"), new Error("cannot start sh: permission denied"), { code: 1, stdout: "", stderr: "folder denied" }]) {
    const calls: string[] = [];
    const list = loadDirectory(async (command: string) => {
      calls.push(command);
      if (failure instanceof Error) throw failure;
      return failure;
    }, "linux");
    await expect(list("/folder", "linuxvm")).rejects.toThrow(failure instanceof Error ? failure.message : failure.stderr);
    expect(calls).toEqual(["sh"]);
  }
});

test("Files keeps remote POSIX directory listings on sh", async () => {
  const calls: string[] = [];
  const list = loadDirectory(async (command: string) => {
    calls.push(command);
    return { code: 0, stdout: "d\0folder\0f\0file.txt\0", stderr: "" };
  }, "windows");
  expect(await list("/folder", "linuxvm")).toEqual([{ name: "folder", dir: true }, { name: "file.txt", dir: false }]);
  expect(calls).toEqual(["sh"]);
});

test("Files lists literal folder names, not shell expressions", async () => {
  const root = await mkdtemp(join(process.platform === "linux" ? "/var/tmp" : tmpdir(), "herdr-files-"));
  try {
    for (const name of ["Test Folder (ACME)", "O'Brien $folder; (ACME)", "O’Brien ‘quoted’ ‚low‛"]) {
      const folder = join(root, name);
      await mkdir(join(folder, "child"), { recursive: true });
      await writeFile(join(folder, "hello.txt"), "hello");
      const entries = await directory(folder, null);
      expect(entries.sort((a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name))).toEqual([
        { name: "child", dir: true }, { name: "hello.txt", dir: false },
      ]);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Files preserves Unicode names when listing and expanding folders", async () => {
  const root = await mkdtemp(join(tmpdir(), "herdr-files-unicode-"));
  try {
    const folder = "中文目录 O'Brien (测试)", file = "项目说明.txt", child = "子文件.txt";
    await mkdir(join(root, folder));
    await writeFile(join(root, file), "hello");
    await writeFile(join(root, folder, child), "hello");
    const entries = await directory(root, null);
    expect(entries).toHaveLength(2);
    expect(entries).toContainEqual({ name: folder, dir: true });
    expect(entries).toContainEqual({ name: file, dir: false });
    expect(await directory(join(root, folder), null)).toEqual([{ name: child, dir: false }]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Files follows directory links one level at a time", async () => {
  const root = await mkdtemp(join(tmpdir(), "herdr-files-links-"));
  try {
    const target = join(root, "versions");
    await mkdir(target);
    for (let minor = 1; minor <= 9; minor++) {
      await mkdir(join(target, `0.${minor}.0`));
    }
    await writeFile(join(target, "0.9.0", "STORY.md"), "story preview");
    await mkdir(join(root, ".hidden"));
    await writeFile(join(root, "ordinary.txt"), "ordinary");
    await symlink("versions", join(root, ".kb"), "dir");
    if (process.platform === "win32") await symlink(target, join(root, "junction"), "junction");
    await symlink(join(root, "ordinary.txt"), join(root, "file-link"), "file");
    await symlink(join(root, "missing"), join(root, "dangling"), "dir");
    // A cycle must be listed without recursively walking it.
    await symlink(target, join(target, "loop"), "dir");

    const entries = await directory(root, null);
    expect(entries).toHaveLength(process.platform === "win32" ? 7 : 6);
    if (process.platform === "win32") expect(entries).toContainEqual({ name: "junction", dir: true });
    expect(entries).toContainEqual({ name: ".kb", dir: true });
    expect(entries).toContainEqual({ name: "versions", dir: true });
    expect(entries).toContainEqual({ name: ".hidden", dir: true });
    expect(entries).toContainEqual({ name: "ordinary.txt", dir: false });
    expect(entries).toContainEqual({ name: "file-link", dir: false });
    expect(entries).toContainEqual({ name: "dangling", dir: false });
    const versions = await directory(join(root, ".kb"), null);
    expect(versions).toHaveLength(10);
    for (let minor = 1; minor <= 9; minor++) {
      expect(versions).toContainEqual({ name: `0.${minor}.0`, dir: true });
    }
    expect(versions).toContainEqual({ name: "loop", dir: true });
    expect(await directory(join(root, ".kb", "0.9.0"), null)).toEqual([{ name: "STORY.md", dir: false }]);
    expect(await readFile(join(root, ".kb", "0.9.0", "STORY.md"), "utf8")).toBe("story preview");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Files uses guest shell only for WSL or remote folders on Windows", async () => {
  for (const [platform, wsl, on, command] of [
    ["windows", null, null, "powershell"],
    ["windows", "Ubuntu", null, "sh"],
    ["windows", null, "remote", "sh"],
    ["linux", null, null, "sh"],
    ["macos", null, null, "sh"],
  ]) {
    const calls: [string, string[], unknown][] = [];
    const list = loadDirectory(
      async (name: string, args: string[], options: unknown) => {
        calls.push([name, args, options]);
        return { code: 0, stdout: name === "sh" ? "f\0note.txt\0" : '[{"name":"note.txt","dir":false}]', stderr: "" };
      }, platform as string, { wsl },
    );
    const path = "/home/O'Brien [literal]/中文";
    expect(await list(path, on)).toEqual([{ name: "note.txt", dir: false }]);
    expect(calls[0][0]).toBe(command);
    if (command === "sh") {
      expect(calls[0][1].at(-1)).toBe(path);
      expect(calls[0][2]).toEqual({ on });
    }
  }
});
