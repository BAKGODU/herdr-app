// HERDR 한국어 판: 지금 브랜치의 PR(GitHub, gh) · MR(GitLab, glab)과 CI 상태입니다. 변경 사항 패널(main.js) 위쪽 줄이 씁니다.
// - 원격 주소가 github.com 이면 gh, 아니면 glab 을 씁니다. 그 명령이 없거나 로그인이 안 됐으면 줄을 숨깁니다.
// - CI 가 실패했으면 실패한 작업의 로그를 앱 홈 data/ci-logs/ 에 모아, 그 경로를 첫 질문에 넣은 대화 탭을 엽니다.
// - PR · MR 만들기는 새 터미널 탭에서 gh pr create / glab mr create 를 돌려 사람이 보며 답하게 합니다.

import { exec, appHome, writeTextFile } from "herdr";

const LOG_LINES = 300;

async function run(cmd, args, cwd, on) {
  try {
    const r = await exec(cmd, args, { cwd, on, timeout: 30_000 });
    return { ok: r.code === 0, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
  } catch (error) {
    return { ok: false, out: "", err: String(error?.message ?? error) };
  }
}

// gh 의 statusCheckRollup 을 한 낱말로 줄입니다: failed · running · passed · null(검사 없음).
export function ghChecks(rollup) {
  if (!Array.isArray(rollup) || !rollup.length) return null;
  const bad = new Set(["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "ERROR", "STARTUP_FAILURE"]);
  if (rollup.some((c) => bad.has(c.conclusion) || bad.has(c.state))) return "failed";
  if (rollup.some((c) => (c.status && c.status !== "COMPLETED") || c.state === "PENDING" || c.state === "EXPECTED")) return "running";
  return "passed";
}

// GitLab 파이프라인 상태를 같은 낱말로 줄입니다.
export function glabPipeline(status) {
  if (!status) return null;
  if (["failed", "canceled"].includes(status)) return "failed";
  if (["success", "skipped", "manual"].includes(status)) return "passed";
  return "running";
}

export async function forgeOf(root, on) {
  const upstream = await run("git", ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], root, on);
  const remote = upstream.ok ? upstream.out.split("/")[0] : "origin";
  const url = await run("git", ["remote", "get-url", remote], root, on);
  if (!url.ok) return null;
  const cli = /github\.com[:/]/.test(url.out) ? "gh" : "glab";
  const ok = await run(cli, ["--version"], root, on);
  return ok.ok ? { cli, remote } : null;
}

// { cli, branch, pr: { number, title, state, url, draft } | null, ci, pipeline, failed: [{ id, name }] } 또는 null(쓸 수 없음).
export async function reviewStatus(root, on) {
  const forge = await forgeOf(root, on);
  if (!forge) return null;
  const branch = (await run("git", ["branch", "--show-current"], root, on)).out;
  if (!branch) return null;
  if (forge.cli === "gh") {
    const view = await run("gh", ["pr", "view", "--json", "number,title,state,url,isDraft,statusCheckRollup"], root, on);
    if (view.ok) {
      const p = JSON.parse(view.out);
      return { cli: "gh", branch, pr: { number: p.number, title: p.title, state: String(p.state).toLowerCase(), url: p.url, draft: p.isDraft }, ci: ghChecks(p.statusCheckRollup), failed: [] };
    }
    if (!/no (open )?pull requests? found/i.test(view.err)) return { cli: "gh", branch, pr: null, ci: null, failed: [], error: view.err };
    const runs = await run("gh", ["run", "list", "--branch", branch, "--limit", "1", "--json", "status,conclusion"], root, on);
    const last = runs.ok ? JSON.parse(runs.out)[0] : null;
    const ci = !last ? null : last.status !== "completed" ? "running" : last.conclusion === "success" ? "passed" : "failed";
    return { cli: "gh", branch, pr: null, ci, failed: [] };
  }
  const view = await run("glab", ["mr", "view", "--output", "json"], root, on);
  let pr = null;
  if (view.ok) {
    const m = JSON.parse(view.out);
    pr = { number: m.iid, title: m.title, state: m.state === "opened" ? "open" : m.state, url: m.web_url, draft: Boolean(m.draft ?? m.work_in_progress) };
  }
  const pipeline = await run("glab", ["ci", "get", "--output", "json", "--with-job-details"], root, on);
  let ci = null, failed = [];
  if (pipeline.ok && pipeline.out) {
    const p = JSON.parse(pipeline.out);
    ci = glabPipeline(p.status);
    failed = (p.jobs ?? []).filter((j) => j.status === "failed").map((j) => ({ id: j.id, name: j.name }));
  }
  return { cli: "glab", branch, pr, ci, failed };
}

// 실패한 작업의 로그를 모아 파일에 쓰고 그 경로를 돌려줍니다(작업마다 마지막 LOG_LINES 줄).
export async function collectFailures(status, root, on) {
  let text = "";
  if (status.cli === "gh") {
    const runs = await run("gh", ["run", "list", "--branch", status.branch, "--limit", "1", "--json", "databaseId"], root, on);
    const id = runs.ok ? JSON.parse(runs.out)[0]?.databaseId : null;
    if (!id) throw new Error("No workflow run found for this branch.");
    const log = await run("gh", ["run", "view", String(id), "--log-failed"], root, on);
    text = log.out.split("\n").slice(-LOG_LINES * 4).join("\n");
  } else {
    if (!status.failed.length) throw new Error("No failed jobs in the latest pipeline.");
    for (const job of status.failed) {
      const log = await run("glab", ["ci", "trace", String(job.id)], root, on);
      text += `===== ${job.name} (job ${job.id}) =====` + "\n" + log.out.split("\n").slice(-LOG_LINES).join("\n") + "\n\n";
    }
  }
  const safe = status.branch.replace(/[^\w.-]+/g, "-");
  const path = `${appHome()}/data/ci-logs/${safe}-${Date.now()}.log`;
  await writeTextFile(path, text || "(no log output)\n");
  return path;
}

// 대화 탭의 첫 질문입니다.
export function fixTask(status, path) {
  const what = status.pr ? `${status.cli === "gh" ? "PR" : "MR"} ${status.pr.url}` : `branch ${status.branch}`;
  return `CI failed for ${what}. The failed job logs are in ${path}. Read them, find the cause, fix it in this checkout, and tell me what you changed.`;
}

export function createCommand(cli) {
  return cli === "gh" ? "gh pr create --fill" : "glab mr create --fill --yes";
}
