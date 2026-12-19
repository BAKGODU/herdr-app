// HERDR 한국어 판: 승인 카드의 이유 글(Claude Code 의 decision_reason)을 한국어로 바꾸는 defaults/mods/chat/reasons.js 를 봅니다.
import { test, expect } from "bun:test";
import { koReason } from "../defaults/mods/chat/reasons.js";

test("민감한 파일과 바로 가기를 거친 작업 폴더 밖 경로를 함께 옮깁니다", () => {
  const a = "/Users/me/.config/herdr-app/accounts/claude/x/projects/p/memory/note.md";
  const b = "/Users/me/.claude/projects/p/memory/note.md";
  expect(koReason(`Claude requested permissions to edit ${a} which is a sensitive file. ${a} resolves through a symlink to ${b}, which is outside the allowed working directories.`))
    .toBe(`Claude 가 민감한 파일 ${a} 을(를) 고치려고 합니다. ${a} 은(는) 바로 가기를 거쳐 작업 폴더 밖의 ${b} 로 이어집니다.`);
});

test("아직 허락하지 않은 쓰기 · 도구 쓰기를 옮깁니다", () => {
  expect(koReason("Claude requested permissions to write to /tmp/a b.txt, but you haven't granted it yet."))
    .toBe("Claude 가 /tmp/a b.txt 에 쓰려고 합니다. 아직 허락하지 않은 일입니다.");
  expect(koReason("Claude requested permissions to use Bash, but you haven't granted it yet."))
    .toBe("Claude 가 Bash 을(를) 쓰려고 합니다. 아직 허락하지 않은 일입니다.");
});

test("모르는 문장이 하나라도 있으면 원문 그대로 둡니다", () => {
  const mixed = "Claude requested permissions to use Bash, but you haven't granted it yet. Some new sentence.";
  expect(koReason(mixed)).toBe(mixed);
  expect(koReason("Run git push?")).toBe("Run git push?");
  expect(koReason("")).toBe("");
});

test("문장 경계를 넘어 잡지 않습니다(Claude Code 가 두 문장을 이어 보내는 실제 꼴)", () => {
  expect(koReason("Claude requested permissions to write to /x/a.md, but you haven't granted it yet. /x/a.md resolves through a symlink to /y/b.md, which is outside the allowed working directories."))
    .toBe("Claude 가 /x/a.md 에 쓰려고 합니다. 아직 허락하지 않은 일입니다. /x/a.md 은(는) 바로 가기를 거쳐 작업 폴더 밖의 /y/b.md 로 이어집니다.");
  expect(koReason("Claude requested permissions to edit /x, which is outside the allowed working directories. Claude requested permissions to use Bash, but you haven't granted it yet."))
    .toBe("Claude 가 작업 폴더 밖의 /x 을(를) 고치려고 합니다. Claude 가 Bash 을(를) 쓰려고 합니다. 아직 허락하지 않은 일입니다.");
  const unknownFirst = "Some new sentence. /a resolves through a symlink to /b, which is outside the allowed working directories.";
  expect(koReason(unknownFirst)).toBe(unknownFirst);
});
