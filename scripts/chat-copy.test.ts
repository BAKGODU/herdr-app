// HERDR 한국어 판: 대화 탭 답의 "복사" 가 마크다운 기호를 뺀 화면 글을 넘기는지 봅니다.
// 대상은 defaults/mods/chat/common.js 의 plainText 입니다(main.js 의 답 복사 단추가 씀).
import { test, expect } from "bun:test";
import { plainText, codeBlocks, queuedPrompt, tail } from "../defaults/mods/chat/common.js";

test("링크는 글자만, 굵게 · 인라인 코드 기호는 뺍니다", () => {
  const md = "12-01 에 돌린 8곳입니다.([노션 페이지](https://app.notion.com/p/abc) 결과 절, 파이프라인 [10027](https://x/-/pipelines/10027))\n"
    + "- **네이버**: `naver.com` 의 로그 주소가 막혔습니다.";
  expect(plainText(md)).toBe(
    "12-01 에 돌린 8곳입니다.(노션 페이지 결과 절, 파이프라인 10027)\n"
    + "- 네이버: naver.com 의 로그 주소가 막혔습니다.");
});

test("표는 구분 줄을 빼고 칸을 탭으로 나눕니다", () => {
  const md = "| 사이트 | 페이지 | 결과 |\n|---|---|---|\n| 예시 회사 (example.com) | 1 | 통과 |\n| **다음** | 1 | 오류 1 \\| 글자 57% |";
  expect(plainText(md)).toBe("사이트\t페이지\t결과\n예시 회사 (example.com)\t1\t통과\n다음\t1\t오류 1 | 글자 57%");
});

test("코드 블록은 울타리만 빼고 안의 글은 그대로 둡니다", () => {
  const md = "이름을 넣습니다.\n\n```text\n- **그대로** [링크](u) `코드`\n```\n\n끝입니다.";
  expect(plainText(md)).toBe("이름을 넣습니다.\n\n- **그대로** [링크](u) `코드`\n\n끝입니다.");
});

test("불릿 아래 들여 쓴 코드 블록은 들여쓰기를 뺍니다", () => {
  const md = "- **실행**\n  ```bash\n  cd app && make\n    echo 안쪽\n  ```";
  expect(plainText(md)).toBe("- 실행\ncd app && make\n  echo 안쪽");
});

test("제목 · 인용 · 가로줄 · 이스케이프 · 기울임을 정리합니다", () => {
  const md = "## 결과\n> 인용입니다\n---\n2026-12 \\~ 진행 중, *기울임*, snake_case_name, 2 * 3 * 4";
  expect(plainText(md)).toBe("결과\n인용입니다\n2026-12 ~ 진행 중, 기울임, snake_case_name, 2 * 3 * 4");
});

test("코드 복사(codeBlocks)는 그대로 코드 블록 안 글만 넘깁니다", () => {
  expect(codeBlocks("앞\n```text\n- 한 줄\n```\n뒤")).toEqual(["- 한 줄"]);
});

// HERDR 한국어 판: 일하는 중에 보낸 글(queued_command)의 prompt 는 글자이거나 조각 목록입니다. 목록이어도 멈추지 않고 읽습니다.
test("queued prompts read both plain text and block lists", () => {
  expect(queuedPrompt("그냥 글")).toEqual({ text: "그냥 글", pictures: 0 });
  expect(queuedPrompt([{ type: "text", text: "조각 하나" }, { type: "image", source: {} }, { type: "text", text: "조각 둘" }])).toEqual({ text: "조각 하나\n조각 둘", pictures: 1 });
  expect(queuedPrompt(undefined)).toEqual({ text: "", pictures: 0 });
});

// 출력 칸은 끝 줄만 보입니다. 숨긴 줄 수까지 전체를 나눠 센 것과 같아야 합니다.
test("tool output keeps its last lines and counts the hidden ones", () => {
  for (const text of ["", "하나", "\n\n앞이 빈 줄", "가\n나\n다\n", "가\n\n나\n\n\n다  \n\n", "\n".repeat(5), Array.from({ length: 300 }, (_, i) => `줄 ${i}`).join("\n")]) {
    for (const keep of [1, 2, 3, 120]) {
      const lines = text.trimEnd().split("\n");
      expect(tail(text, keep)).toEqual({ text: lines.slice(-keep).join("\n"), hidden: Math.max(0, lines.length - keep) });
    }
  }
  expect(tail(null)).toEqual({ text: "", hidden: 0 });
});
