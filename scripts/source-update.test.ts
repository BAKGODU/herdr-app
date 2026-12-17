// HERDR 한국어 판: 설정 > 업데이트의 소스 빌드 판이 새 커밋 · 빌드 안 한 커밋을 세고, 받아서 다시 빌드하는 탭을 여는지 봅니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

const source = (await readFile(new URL("../defaults/frame/settings/pages/updates.js", import.meta.url), "utf8"))
  .replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");

function page(answers: Record<string, { code: number; stdout?: string; stderr?: string }>, platform = "macos") {
  const calls: string[][] = [];
  const runs: [string, any][] = [];
  const el: any = new Proxy({ texts: [] as string[] }, { get: (target, m) => m === "texts" ? target.texts : (...a: any[]) => {
    if (m === "child" && typeof a[0] === "string") target.texts.push(a[0]);
    if (m === "child" && a[0]?.texts) target.texts.push(...a[0].texts);
    if (m === "children") for (const c of a[0]) target.texts.push(...(c?.texts ?? []));
    if (m === "when" && a[0]) a[1](el);
    return el;
  } });
  const make = () => { const fresh: any = new Proxy({ texts: [] as string[] }, { get: (target, m) => m === "texts" ? target.texts : (...a: any[]) => {
    if (m === "child" && typeof a[0] === "string") target.texts.push(a[0]);
    if (m === "child" && a[0]?.texts) target.texts.push(...a[0].texts);
    if (m === "children") for (const c of a[0]) target.texts.push(...(c?.texts ?? []));
    if (m === "when" && a[0]) a[1](fresh);
    return fresh;
  } }); return fresh; };
  const { updatesPage } = new Function("div", "v_flex", "h_flex", "exec", "run", "updates", "window", "MONO", `${source}; return { updatesPage };`)(
    make, make, make,
    async (_cmd: string, args: string[]) => { calls.push(args); return answers[args.slice(2).join(" ")] ?? { code: 0, stdout: "" }; },
    (name: string, args: any) => runs.push([name, args]), () => ({}), () => ({ platform }), "mono",
  );
  const view: any = Object.assign(Object.create(updatesPage), { button: (_t: any, id: string, label: string, act: any) => { const b = make(); b.texts.push(label); b.id = id; b.act = act; return b; } });
  let pending = Promise.resolve();
  const cx = { notify() {}, spawn: (f: any) => { pending = f(cx); } };
  return { view, calls, runs, cx, done: () => pending, el };
}

test("new and unbuilt commits are counted, and rebuild runs the install script", async () => {
  const src = { dir: "/src/herdr", commit: "aaaaaaaa1111" };
  const p = page({
    "fetch --quiet": { code: 0 },
    "rev-parse --abbrev-ref @{u}": { code: 0, stdout: "gitlab/ko\n" },
    "log --format=%h%x09%s aaaaaaaa1111..@{u}": { code: 0, stdout: "b1\tfix: one\nb2\tfeat: two\n" },
    "rev-list --count aaaaaaaa1111..HEAD": { code: 0, stdout: "1\n" },
  });
  p.view.checkSource(src, p.cx);
  await p.done();
  expect(p.view.sourceCheck).toMatchObject({ upstream: "gitlab/ko", unbuilt: 1, commits: [["b1", "fix: one"], ["b2", "feat: two"]] });
  const [about] = p.view.sourceUpdate({}, src);
  const text = about.texts.join("\n");
  expect(text).toContain("Built from source: \u2060/src/herdr @ aaaaaaaa.");
  expect(text).toContain("2 new commits on gitlab/ko: \u2060fix: one · \u2060feat: two");
  expect(text).toContain("The source has 1 commits that aren't built yet.");
  p.view.rebuildSource(src);
  expect(p.runs[0][0]).toBe("tab.new");
  expect(p.runs[0][1].folder).toBe("/src/herdr");
  expect(p.runs[0][1].argv[2]).toContain("git pull --ff-only && git submodule update --init --recursive && scripts/install-macos");
});

test("a failed fetch is reported and Windows gets no rebuild button", async () => {
  const p = page({ "fetch --quiet": { code: 1, stderr: "no network" } }, "windows");
  p.view.checkSource({ dir: "/src/herdr", commit: null }, p.cx);
  await p.done();
  expect(p.view.sourceCheck).toEqual({ error: "no network" });
  p.view.rebuildSource({ dir: "/src/herdr" });
  expect(p.runs).toEqual([]);
});
