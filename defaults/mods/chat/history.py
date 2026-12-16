#!/usr/bin/env python3
"""HERDR 한국어 판: 다른 에이전트로 이어 할 때, 받는 쪽이 이전 대화 기록에서 질문 · 답만 뽑아 읽는 도구입니다.

기록 파일은 Claude Code(~/.claude/projects/…/<id>.jsonl) · Codex(~/.codex/sessions/…/rollout-….jsonl) ·
Gemini CLI(~/.gemini/tmp/…/chats/session-….jsonl, 예전 판은 .json 하나) 의 기록이고, 형식은 줄마다 알아봅니다.
도구 실행은 이름과 인자 앞부분 한 줄로 줄이고, 도구 출력 · 생각 · 요청 기록 · 주입된 안내 글은 뺍니다.

쓰는 법:
  python3 history.py <기록 파일>                 끝에서 40000자
  python3 history.py <기록 파일> --tail 80000    끝에서 80000자
  python3 history.py <기록 파일> --skip 40000    끝의 40000자를 건너뛰고 그 앞 40000자(더 앞을 읽을 때)
"""
import argparse
import json
import re
import sys

# Claude 가 사용자 글에 덧붙이는 안내 블록(<system-reminder> 등)은 대화가 아니라 뺍니다.
INJECTED = re.compile(r"<(system-reminder|command-[a-z-]+|local-command-[a-z-]+)>.*?</\1>", re.S)
# Codex 가 첫 사용자 글로 넣는 규약 · 환경 안내입니다.
CODEX_PREAMBLE = ("# AGENTS.md instructions", "<environment_context>", "<user_instructions>", "<permissions instructions>")


def short(value, limit=160):
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    text = " ".join(text.split())
    return text if len(text) <= limit else text[:limit] + "…"


def text_of(content):
    """문자열 · 조각 목록 · {text} 꼴의 글을 이어 붙입니다(생각 · 도구 결과 · 그림은 뺌)."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(filter(None, (text_of(c) for c in content)))
    if isinstance(content, dict):
        if content.get("type") in ("thinking", "reasoning", "tool_result", "image", "redacted_thinking"):
            return ""
        for key in ("text", "content", "parts"):
            if key in content:
                return text_of(content[key])
    return ""


def claude(m):
    if m.get("isSidechain") or m.get("isMeta"):
        return
    who = {"user": "사용자", "assistant": "Claude"}[m["type"]]
    content = (m.get("message") or {}).get("content")
    if isinstance(content, str):
        yield who, content
        return
    for block in content or []:
        kind = block.get("type")
        if kind == "text" and block.get("text"):
            yield who, block["text"]
        elif kind == "tool_use":
            yield "도구", f"{block.get('name')} {short(block.get('input'))}"


def codex(m):
    p = m.get("payload") or {}
    if p.get("type") == "message" and p.get("role") in ("user", "assistant"):
        text = "\n".join(c.get("text", "") for c in p.get("content") or [] if c.get("type") in ("input_text", "output_text"))
        if p["role"] == "user" and text.lstrip().startswith(CODEX_PREAMBLE):
            return
        yield ("사용자" if p["role"] == "user" else "Codex"), text
    elif p.get("type") == "function_call":
        yield "도구", f"{p.get('name')} {short(p.get('arguments', ''))}"


def gemini(m):
    who = "사용자" if m["type"] == "user" else "Gemini"
    yield who, text_of(m.get("content", m.get("text", m.get("parts"))))
    for call in m.get("toolCalls") or []:
        yield "도구", f"{call.get('name')} {short(call.get('args'))}"


def records(path):
    """기록 파일의 JSON 객체를 차례로 냅니다. 한 줄에 하나인 jsonl 과, 예전 Gemini CLI 의 {"messages": [...]} 파일 하나를 읽습니다."""
    with open(path, encoding="utf-8", errors="replace") as f:
        if path.endswith(".json"):
            whole = json.load(f)
            yield from (whole.get("messages") or []) if isinstance(whole, dict) else []
            return
        for line in f:
            try:
                yield json.loads(line)
            except ValueError:
                continue


def entries(path):
    for m in records(path):
        if not isinstance(m, dict):
            continue
        kind = m.get("type")
        if kind == "response_item":
            read = codex
        elif kind in ("user", "assistant") and isinstance(m.get("message"), dict):
            read = claude
        elif kind in ("user", "gemini", "model"):
            read = gemini
        else:
            continue
        for who, text in read(m):
            text = INJECTED.sub("", text or "").strip()
            if text:
                yield who, text


def main():
    parser = argparse.ArgumentParser(description="이전 대화 기록에서 질문 · 답만 뽑아 읽습니다.")
    parser.add_argument("path", help="기록 파일(jsonl)")
    parser.add_argument("--tail", type=int, default=40000, help="읽을 글자 수(끝에서부터). 기본 40000")
    parser.add_argument("--skip", type=int, default=0, help="끝에서 건너뛸 글자 수. 더 앞을 읽을 때 씁니다. 기본 0")
    a = parser.parse_args()
    try:
        whole = "\n\n".join(f"### {who}\n{text}" for who, text in entries(a.path))
    except OSError as e:
        sys.exit(f"기록 파일을 읽지 못했습니다: {e}")
    end = max(0, len(whole) - a.skip)
    start = max(0, end - a.tail)
    print(f"(질문 · 답 전체 {len(whole)}자 중 {start}~{end}자{' · 앞부분은 --skip 으로' if start > 0 else ''})\n")
    sys.stdout.write(whole[start:end] + "\n")


if __name__ == "__main__":
    main()
