// HERDR 한국어 판: 되감기용 작업 폴더 체크포인트입니다(Orca 의 git-checkpoint-capture.ts 와 같은 방식).
// 질문을 보낼 때마다 임시 git 인덱스(GIT_INDEX_FILE)에 작업 폴더를 담아 커밋 객체로 만들고 refs/herdr/checkpoints/<대화>/<시각> 에 둡니다.
// 실제 인덱스 · 브랜치 · HEAD 는 건드리지 않고, .gitignore 에 걸린 파일은 담지 않습니다. git 레포가 아니면 아무것도 하지 않습니다.
// git 을 sh 없이 바로 부르고, 임시 인덱스는 exec 의 env 옵션 · 앱의 copyFile · removeFile 로 다룹니다(macOS · 윈도우가 같음, git 만 있으면 됨).
import { copyFile, exec, listDir, readLines, removeFile } from "herdr";

// 커밋 객체에 쓰는 이름입니다(사용자 git 설정이 없어도 만들 수 있게).
const AUTHOR = { GIT_AUTHOR_NAME: "herdr", GIT_AUTHOR_EMAIL: "herdr@localhost", GIT_COMMITTER_NAME: "herdr", GIT_COMMITTER_EMAIL: "herdr@localhost" };

// git 을 부르고 표준 출력을 돌려줍니다. 실패하면(git 이 없거나 레포가 아님) null 입니다.
const git = (args, cwd, env = {}) => exec("git", args, { cwd, timeout: 60000, env }).then(r => (r.code === 0 ? r.stdout : null), () => null);

// 지금 작업 폴더를 담은 트리 id 입니다. 실제 인덱스를 임시 인덱스로 복사해(없으면 빈 인덱스) git add -A 로 담고, 임시 인덱스는 지웁니다.
async function snapshot(top) {
  const gd = (await git(["rev-parse", "--absolute-git-dir"], top))?.trim();
  if (!gd) return null;
  // 앱이 도중에 꺼져 남은 임시 인덱스(10분 넘은 것)를 지웁니다.
  for (const e of ((await listDir(gd).catch(() => null)) ?? []).filter(e => /^herdr-checkpoint-.*\.index$/.test(e.name) && Date.now() - e.modified > 600000)) {
    await removeFile(`${gd}/${e.name}`).catch(() => false);
  }
  const tmp = `${gd}/herdr-checkpoint-${Date.now()}-${Math.random().toString(16).slice(2, 8)}.index`;
  // 원본 인덱스가 없을 때만 빈 인덱스로 시작합니다. 있는데 못 옮기면 체크포인트를 만들지 않습니다
  // (빈 인덱스로 담으면 추적 중인 무시 파일이 빠져, 되돌릴 때 새 파일로 보고 지울 수 있음).
  if (await readLines(`${gd}/index`, { count: 0 }).catch(() => null)) {
    if (!(await copyFile(`${gd}/index`, tmp).then(() => true, () => false))) return null;
  }
  try {
    const env = { GIT_INDEX_FILE: tmp };
    await git(["add", "-A", "--", "."], top, env);
    return (await git(["write-tree"], top, env))?.trim() || null;
  } finally {
    await removeFile(tmp).catch(() => false);
  }
}

// 체크포인트를 만듭니다. 돌려주는 값: { top(레포 맨 위 폴더), commit } 또는 null(레포가 아니거나 실패).
export async function capture(folder, tag) {
  const top = (await git(["rev-parse", "--show-toplevel"], folder))?.trim();
  const tree = top ? await snapshot(top) : null;
  if (!tree) return null;
  const parent = (await git(["rev-parse", "-q", "--verify", "HEAD"], top))?.trim();
  const commit = (await git(["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", "herdr checkpoint"], top, AUTHOR))?.trim();
  if (!commit) return null;
  await git(["update-ref", `refs/herdr/checkpoints/${String(tag).replace(/[^\w.-]/g, "-")}/${Date.now()}`, commit], top);
  return { top, commit };
}

// 체크포인트 뒤로 바뀐 파일입니다: [{ status: "A" | "M" | "D" | "T", path }]. A 는 그 뒤 새로 생긴 파일입니다.
export async function changedSince(point) {
  const tree = await snapshot(point.top);
  const out = tree ? await git(["diff", "-z", "--name-status", "--no-renames", `${point.commit}^{tree}`, tree], point.top) : null;
  const parts = (out ?? "").split("\0").filter(Boolean);
  const files = [];
  for (let i = 0; i + 1 < parts.length; i += 2) files.push({ status: parts[i], path: parts[i + 1] });
  return files;
}

// 체크포인트 때로 파일을 되돌립니다. 새로 생긴 파일은 지우고, 바뀌거나 지워진 파일은 그 때 내용으로 돌려놓습니다(인덱스는 그대로).
export async function restore(point, files) {
  const added = files.filter(f => f.status === "A").map(f => f.path);
  const back = files.filter(f => f.status !== "A").map(f => f.path);
  for (const path of added) await removeFile(`${point.top}/${path}`).catch(() => false);
  if (back.length) {
    const r = await exec("git", ["restore", `--source=${point.commit}`, "--worktree", "--", ...back], { cwd: point.top, timeout: 60000 });
    if (r.code !== 0) throw new Error((r.stderr || "git restore failed").trim());
  }
  return added.length + back.length;
}
