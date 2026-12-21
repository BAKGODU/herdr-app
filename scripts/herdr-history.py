#!/usr/bin/env python3
# HERDR 한국어 판: 원본(origin/master)과 갈라진 뒤 지금 브랜치의 커밋을 날짜별 md 로 냅니다(docs/herdr/history.md).
# 쓰는 법: git fetch origin 뒤 python3 -I scripts/herdr-history.py > docs/herdr/history.md
# 합치기 커밋은 빼고, 커밋 본문의 `- ` 항목은 그 커밋 아래 불릿으로 둡니다.
import subprocess
import sys

FS, RS = "\x1f", "\x1e"


def git(*args):
    return subprocess.run(["git", *args], capture_output=True, text=True, check=True).stdout


def main():
    base = git("merge-base", "HEAD", "origin/master").strip()
    base_short, base_date = git("log", "-1", "--format=%h %ad", "--date=short", base).split()
    raw = git("log", "--no-merges", f"--format=%h{FS}%ad{FS}%s{FS}%b{RS}", "--date=short", f"{base}..HEAD")
    days = {}
    for record in filter(None, (r.strip("\n") for r in raw.split(RS))):
        short, date, subject, body = record.split(FS, 3)
        items = [line[2:].strip() for line in body.splitlines() if line.startswith("- ")]
        days.setdefault(date, []).append((short, subject, items))
    out = [
        "# 한국어 판 커밋 기록",
        "",
        f"원본 `herdrdev/herdr-app` 의 `master` 와 갈라진 `{base_short}`({base_date}) 뒤의 커밋입니다.(합치기 커밋 제외)<br>",
        "`python3 -I scripts/herdr-history.py > docs/herdr/history.md` 로 다시 만듭니다.",
    ]
    for date in sorted(days, reverse=True):
        out += ["", "<br>", "<br>", "", f"## {date}", ""]
        for short, subject, items in days[date]:
            out.append(f"- **`{short}` {subject}**")
            out += [f"  - {item}" for item in items]
    sys.stdout.write("\n".join(out) + "\n")


if __name__ == "__main__":
    main()
