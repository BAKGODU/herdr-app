// HERDR 한국어 판: 되감기용 작업 폴더 체크포인트입니다(Orca 의 git-checkpoint-capture.ts 와 같은 방식).
// 질문을 보낼 때마다 임시 git 인덱스(GIT_INDEX_FILE)에 작업 폴더를 담아 커밋 객체로 만들고 refs/herdr/checkpoints/<대화>/<시각> 에 둡니다.
// 실제 인덱스 · 브랜치 · HEAD 는 건드리지 않고, .gitignore 에 걸린 파일은 담지 않습니다. git 레포가 아니면 아무것도 하지 않습니다.
import { exec } from "herdr";

// 커밋 객체에 쓰는 이름입니다(사용자 git 설정이 없어도 만들 수 있게).
const ENV = "GIT_AUTHOR_NAME=herdr GIT_AUTHOR_EMAIL=herdr@localhost GIT_COMMITTER_NAME=herdr GIT_COMMITTER_EMAIL=herdr@localhost";

// 지금 작업 폴더를 담은 트리를 만드는 셸 조각입니다. $tree 에 트리 id 가 남습니다.
const SNAPSHOT = [
  'gd=$(git rev-parse --absolute-git-dir) || exit 0',
  'tmp=$(mktemp) || exit 0',
  'cp "$gd/index" "$tmp" 2>/dev/null || : > "$tmp"',
  'GIT_INDEX_FILE="$tmp" git add -A -- . >/dev/null 2>&1',
  'tree=$(GIT_INDEX_FILE="$tmp" git write-tree 2>/dev/null)',
  'rm -f "$tmp"',
  '[ -n "$tree" ] || exit 0',
];

// 체크포인트를 만듭니다. 돌려주는 값: { top(레포 맨 위 폴더), commit } 또는 null(레포가 아니거나 실패).
export async function capture(folder, tag) {
  const script = [
    'top=$(git rev-parse --show-toplevel 2>/dev/null) || exit 0',
    'cd "$top" || exit 0',
    ...SNAPSHOT,
    'parent=$(git rev-parse -q --verify HEAD 2>/dev/null)',
    `c=$(env ${ENV} git commit-tree "$tree" \${parent:+-p "$parent"} -m "herdr checkpoint" 2>/dev/null) || exit 0`,
    'git update-ref "refs/herdr/checkpoints/$1" "$c" 2>/dev/null',
    'printf "%s\\n%s\\n" "$top" "$c"',
  ].join("\n");
  const ref = `${String(tag).replace(/[^\w.-]/g, "-")}/${Date.now()}`;
  const r = await exec("sh", ["-c", script, "sh", ref], { cwd: folder, timeout: 60000 }).catch(() => null);
  const [top, commit] = (r?.stdout ?? "").trim().split("\n");
  return top && commit ? { top, commit } : null;
}

// 체크포인트 뒤로 바뀐 파일입니다: [{ status: "A" | "M" | "D" | "T", path }]. A 는 그 뒤 새로 생긴 파일입니다.
export async function changedSince(point) {
  const script = [...SNAPSHOT, 'git diff -z --name-status --no-renames "$1^{tree}" "$tree"'].join("\n");
  const r = await exec("sh", ["-c", script, "sh", point.commit], { cwd: point.top, timeout: 60000 }).catch(() => null);
  const parts = (r?.stdout ?? "").split("\0").filter(Boolean);
  const out = [];
  for (let i = 0; i + 1 < parts.length; i += 2) out.push({ status: parts[i], path: parts[i + 1] });
  return out;
}

// 체크포인트 때로 파일을 되돌립니다. 새로 생긴 파일은 지우고, 바뀌거나 지워진 파일은 그 때 내용으로 돌려놓습니다(인덱스는 그대로).
export async function restore(point, files) {
  const added = files.filter(f => f.status === "A").map(f => f.path);
  const back = files.filter(f => f.status !== "A").map(f => f.path);
  if (added.length) await exec("rm", ["-f", "--", ...added], { cwd: point.top, timeout: 60000 });
  if (back.length) {
    const r = await exec("git", ["restore", `--source=${point.commit}`, "--worktree", "--", ...back], { cwd: point.top, timeout: 60000 });
    if (r.code !== 0) throw new Error((r.stderr || "git restore failed").trim());
  }
  return added.length + back.length;
}
