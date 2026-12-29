"""대화 탭 / 메뉴의 명령 · 스킬 설명 가운데 번역이 없는 것을 찾습니다(이 컴퓨터에 설치한 에이전트에 물음).

  python3 -I scripts/i18n/commands.py              # 저장소 루트에서(한국어)
  python3 -I scripts/i18n/commands.py --lang ja    # 다른 언어(defaults/i18n/ja.json)
  python3 -I scripts/i18n/commands.py --folder ~/x # 그 폴더의 프로젝트 스킬까지

설명은 Herdr 글이 아니라 에이전트(claude · codex · agy)가 넘겨 주는 원문이라 판이 오르면 바뀝니다.
에이전트를 올린 뒤 돌려, 나온 설명의 앞부분과 번역을 defaults/i18n/<코드>.json 의 commands 에 추가합니다.
목록만 받고 모델은 부르지 않습니다. 번역이 없는 것이 있으면 종료 코드 1 을 냅니다.
"""
import json, os, queue, re, subprocess, sys, threading, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from check import SCRIPT, TABLE, Table  # noqa: E402  (--lang 은 check.py 가 읽음)

FOLDER = os.path.abspath(os.path.expanduser(sys.argv[sys.argv.index("--folder") + 1] if "--folder" in sys.argv else "."))


def ask(argv, first, step, limit=60):
    """argv 를 띄워 first 를 보내고, 받은 줄마다 step(줄, 보내기) 를 부릅니다. step 이 목록을 돌려주면 끝냅니다."""
    try:
        p = subprocess.Popen(argv, cwd=FOLDER, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, encoding="utf-8", bufsize=1)
    except OSError:
        return None
    lines = queue.Queue()

    def pump():
        for line in p.stdout: lines.put(line)
        lines.put(None)

    def send(*messages):
        for m in messages: p.stdin.write(json.dumps(m) + "\n")
        p.stdin.flush()

    threading.Thread(target=pump, daemon=True).start()
    end = time.time() + limit
    try:
        send(*first)
        while time.time() < end:
            line = lines.get(timeout=max(0.1, end - time.time()))
            if line is None: return None
            try: m = json.loads(line)
            except ValueError: continue
            got = step(m, send)
            if got is not None: return got
    except (queue.Empty, OSError, KeyError, TypeError):
        return None
    finally:
        p.kill()
    return None


def claude():
    return ask(["claude", "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"],
               [{"type": "control_request", "request_id": "1", "request": {"subtype": "initialize"}}],
               lambda m, send: m["response"]["response"]["commands"] if m.get("type") == "control_response" else None)


def codex():
    return ask(["codex", "app-server"],
               [{"id": 1, "method": "initialize", "params": {"clientInfo": {"name": "herdr", "title": "Herdr", "version": "1"}, "capabilities": None}},
                {"method": "initialized"}, {"id": 2, "method": "skills/list", "params": {"cwds": [FOLDER]}}],
               lambda m, send: [s for e in m["result"]["data"] for s in e["skills"]] if m.get("id") == 2 else None)


def antigravity():
    def step(m, send):
        if m.get("id") == 1: send({"jsonrpc": "2.0", "id": 2, "method": "session/new", "params": {"cwd": FOLDER, "mcpServers": []}})
        u = (m.get("params") or {}).get("update") or {}
        return u.get("availableCommands") if u.get("sessionUpdate") == "available_commands_update" else None
    return ask(["agy", "acp"], [{"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": 1, "clientCapabilities": {}}}], step)


def main():
    table = Table(json.load(open(TABLE, encoding="utf-8")))
    missing = 0
    for name, read in (("claude", claude), ("codex", codex), ("agy", antigravity)):
        items = read()
        if items is None:
            print(f"## {name}: 목록을 받지 못했습니다(설치 · 로그인 확인)")
            continue
        rest = []
        for c in items:
            text = (c.get("description") or "").strip()
            # 그 언어로 쓴 스킬(직접 만든 것 등)은 번역하지 않습니다
            if text and table.command_help(text) is None and not (SCRIPT and re.search(SCRIPT, text[:200])): rest.append((c["name"], text))
        print(f"## {name}: {len(items)}개 중 번역 없음 {len(rest)}개")
        for n, text in rest: print(f"- {n}\t{json.dumps(' '.join(text.split())[:160], ensure_ascii=False)}")
        missing += len(rest)
    return 1 if missing else 0


if __name__ == "__main__":
    sys.exit(main())
