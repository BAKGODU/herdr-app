// HERDR 한국어 판: 변경 사항 패널의 PR · MR 과 CI 상태(defaults/mods/changes/review.js)를 가짜 gh · glab 응답으로 봅니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

const source = (await readFile(new URL("../defaults/mods/changes/review.js", import.meta.url), "utf8"))
  .replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");

function review(answers: Record<string, { code: number; stdout?: string; stderr?: string }>) {
  const writes: [string, string][] = [];
  const api = new Function("exec", "appHome", "writeTextFile",
    `${source}; return { ghChecks, glabPipeline, reviewStatus, collectFailures, fixTask, createCommand };`)(
    async (cmd: string, args: string[]) => answers[[cmd, ...args].join(" ")] ?? { code: 1, stderr: `unexpected: ${cmd} ${args.join(" ")}` },
    () => "/app",
    async (path: string, text: string) => { writes.push([path, text]); },
  );
  return { ...api, writes };
}

const git = (url: string) => ({
  "git rev-parse --abbrev-ref --symbolic-full-name @{u}": { code: 0, stdout: "origin/feature\n" },
  "git remote get-url origin": { code: 0, stdout: `${url}\n` },
  "git branch --show-current": { code: 0, stdout: "feature\n" },
});

test("check states fold into passed, running or failed", () => {
  const { ghChecks, glabPipeline } = review({});
  expect(ghChecks([])).toBeNull();
  expect(ghChecks([{ status: "COMPLETED", conclusion: "SUCCESS" }])).toBe("passed");
  expect(ghChecks([{ status: "IN_PROGRESS" }, { status: "COMPLETED", conclusion: "SUCCESS" }])).toBe("running");
  expect(ghChecks([{ status: "COMPLETED", conclusion: "FAILURE" }, { status: "IN_PROGRESS" }])).toBe("failed");
  expect(ghChecks([{ state: "ERROR" }])).toBe("failed");
  expect(glabPipeline("success")).toBe("passed");
  expect(glabPipeline("canceled")).toBe("failed");
  expect(glabPipeline("pending")).toBe("running");
});

test("GitHub: the branch's PR and its checks, or no PR with the last run", async () => {
  const withPr = review({
    ...git("git@github.com:me/repo.git"),
    "gh --version": { code: 0 },
    "gh pr view --json number,title,state,url,isDraft,statusCheckRollup": { code: 0, stdout: JSON.stringify({ number: 7, title: "Fix", state: "OPEN", url: "https://github.com/me/repo/pull/7", isDraft: false, statusCheckRollup: [{ status: "COMPLETED", conclusion: "FAILURE" }] }) },
  });
  expect(await withPr.reviewStatus("/r", null)).toEqual({ cli: "gh", branch: "feature", pr: { number: 7, title: "Fix", state: "open", url: "https://github.com/me/repo/pull/7", draft: false }, ci: "failed", failed: [] });

  const noPr = review({
    ...git("https://github.com/me/repo"),
    "gh --version": { code: 0 },
    "gh pr view --json number,title,state,url,isDraft,statusCheckRollup": { code: 1, stderr: "no pull requests found for branch \"feature\"" },
    "gh run list --branch feature --limit 1 --json status,conclusion": { code: 0, stdout: '[{"status":"completed","conclusion":"success"}]' },
  });
  expect(await noPr.reviewStatus("/r", null)).toMatchObject({ cli: "gh", pr: null, ci: "passed" });
});

test("GitLab: the MR, the pipeline's failed jobs, and their logs handed to an agent", async () => {
  const r = review({
    ...git("https://gitlab.com/me/repo.git"),
    "glab --version": { code: 0 },
    "glab mr view --output json": { code: 0, stdout: JSON.stringify({ iid: 3, title: "Add", state: "opened", web_url: "https://gitlab.com/me/repo/-/merge_requests/3", draft: true }) },
    "glab ci get --output json --with-job-details": { code: 0, stdout: JSON.stringify({ status: "failed", jobs: [{ id: 11, name: "test", status: "failed" }, { id: 12, name: "lint", status: "success" }] }) },
    "glab ci trace 11": { code: 0, stdout: "line 1\nassert failed\n" },
  });
  const status = await r.reviewStatus("/r", null);
  expect(status).toEqual({ cli: "glab", branch: "feature", pr: { number: 3, title: "Add", state: "open", url: "https://gitlab.com/me/repo/-/merge_requests/3", draft: true }, ci: "failed", failed: [{ id: 11, name: "test" }] });
  const path = await r.collectFailures(status, "/r", null);
  expect(path).toMatch(/^\/app\/data\/ci-logs\/feature-\d+\.log$/);
  expect(r.writes[0][1]).toContain("===== test (job 11) =====\nline 1\nassert failed");
  expect(r.fixTask(status, path)).toContain("CI failed for MR https://gitlab.com/me/repo/-/merge_requests/3");
  expect(r.createCommand("glab")).toBe("glab mr create --fill --yes");
});

test("no CLI for the remote: nothing to show", async () => {
  const r = review({ ...git("https://gitlab.com/me/repo.git"), "glab --version": { code: 127 } });
  expect(await r.reviewStatus("/r", null)).toBeNull();
});
