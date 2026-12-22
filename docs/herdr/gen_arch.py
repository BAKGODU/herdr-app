# -*- coding: utf-8 -*-
"""Herdr 한국어 판 구성도. 앱(창 · mods) ↔ 코어(hc · 대화 중계) ↔ 에이전트 CLI, 아래는 기기 브라우저 · 턴 기록 · 모델 순위입니다.
   실행: cd herdr-app && python3 -I docs/herdr/gen_arch.py   → docs/herdr/architecture.drawio
   내보내기: drawio -x -f png --scale 2 --border 20 -o docs/herdr/architecture.png docs/herdr/architecture.drawio
   근거: src/chat_host.rs · src/mods/line_process.rs 첫 설명, defaults/mods/chat/antigravity.js, docs/chat-ko.md, docs/phone-ko.md, docs/herdr/README.md"""
import html, os

HERE = os.path.dirname(os.path.abspath(__file__))
C = []
def esc(v): return html.escape(v).replace('\n', '&#10;')
def add(i, v, st, x, y, w, h):
    C.append('<mxCell id="%s" value="%s" style="%s" vertex="1" parent="1">'
             '<mxGeometry x="%d" y="%d" width="%d" height="%d" as="geometry"/></mxCell>' % (i, esc(v), st, x, y, w, h))
def node(i, v, x, y, w, h, color, fs=11):
    add(i, v, 'rounded=0;whiteSpace=wrap;html=1;fontFamily=Helvetica;fontSize=%d;fillColor=#FFFFFF;strokeColor=%s;'
        'strokeWidth=1.5;align=left;verticalAlign=middle;spacingLeft=10;fontColor=#232F3E;' % (fs, color), x, y, w, h)
def grp(i, v, x, y, w, h, fill, stroke):
    add(i, v, 'rounded=0;whiteSpace=wrap;html=1;fontFamily=Helvetica;fontSize=15;fontStyle=1;verticalAlign=top;'
        'spacingTop=8;fillColor=%s;strokeColor=%s;' % (fill, stroke), x, y, w, h)
def txt(i, v, x, y, w, h, color='#555555', fs=11):
    add(i, v, 'text;html=1;whiteSpace=wrap;fontFamily=Helvetica;align=left;verticalAlign=top;fontSize=%d;fontColor=%s;' % (fs, color), x, y, w, h)
def ed(i, s, t, label='', st=''):
    C.append('<mxCell id="%s" value="%s" style="edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;strokeWidth=2;fontSize=11;'
             'fontFamily=Helvetica;labelBackgroundColor=#FFFFFF;%s" edge="1" parent="1" source="%s" target="%s">'
             '<mxGeometry relative="1" as="geometry"/></mxCell>' % (i, esc(label), st, s, t))

H = 'exitX=1;exitY=0.5;entryX=0;entryY=0.5;'
APP, CORE, AG, LOG = '#2875E2', '#2E9E4F', '#D97757', '#8C4FFF'

TOP, RH, GAP = 40, 58, 14
row = lambda n: TOP + 50 + n * (RH + GAP)
GH = 50 + 5 * (RH + GAP) + 10                        # 세 그룹 높이(상자 5줄인 앱 기준)
AX, AW = 40, 360
BX, BW = AX + AW + 80, 360
CX, CW = BX + BW + 150, 330

# ── 앱 ──
grp('gA', 'Herdr 앱 (Rust · GPUI)', AX, TOP, AW, GH, '#F2F8FF', APP)
for n, v in enumerate(['창 · 탭 그룹 · 떼어 낸 창\n끌어 나누기 · 새 OS 윈도우로 떼기',
                       '대화 탭 (mods · JavaScript)\n대화 목록 · 계정 · 대화 되돌리기 · 대기열 · 사용량',
                       '왼쪽 메뉴\n스페이스 · 파일 · 대화 · 활동 · 모델',
                       '편집기 · 언어 서버(LSP)\n구문 강조 · 오류 표시 · 정의로 이동',
                       '브라우저로 보기 서버 (src/phone.rs)\nWebSocket · https · WebCrypto 키 · 웹 푸시']):
    node('a%d' % n, v, AX + 15, row(n), AW - 30, RH, APP, 12)

# ── 코어 ──
grp('gB', 'herdr-core (터미널 코어, 명령 hc)', BX, TOP, BW, GH, '#F1FAF4', CORE)
node('b0', '터미널 세션\n앱을 종료해도 계속 실행', BX + 15, row(0), BW - 30, RH, CORE, 12)
node('b1', '대화 중계 (chat host)\nhc run 으로 대화마다 터미널 주소', BX + 15, row(1), BW - 30, RH, CORE, 12)
node('b2', 'hc send · read · wait\n에이전트끼리 메시지를 보내고 결과를 받음', BX + 15, row(2), BW - 30, RH, CORE, 12)
txt('bn', '대화를 코어에서 실행해<br>앱 종료 · 재부팅 뒤에도 같은 대화로 돌아옵니다.', BX + 15, row(3) + 4, BW - 30, 50, '#1E6B36', 12)

# ── 에이전트 ──
grp('gC', '코딩 에이전트 CLI', CX, TOP, CW, GH, '#FFF8F3', AG)
node('c0', 'Claude Code\nclaude -p (stream-json)', CX + 15, row(0), CW - 30, RH, AG, 12)
node('c1', 'Codex\ncodex app-server', CX + 15, row(1), CW - 30, RH, AG, 12)
node('c2', 'Antigravity CLI (Gemini 모델)\nagy acp', CX + 15, row(2), CW - 30, RH, AG, 12)
txt('cn', '설치 · 로그인된 다른 회사 모델을 하위 에이전트로 부릅니다.', CX + 15, row(3) + 4, CW - 30, 50, '#8A4B2E', 12)

# ── 아랫줄: 기기 브라우저(앱 아래) · 기록 및 모델 고르기(코어 · 에이전트 아래) ──
LY = TOP + GH + 40
DEV = '#5A6B7B'
grp('gE', '폰 · 태블릿 · 다른 PC', AX, LY, AW, 110, '#F5F7F9', DEV)
node('e0', '기기 브라우저 (앱 설치 없음)\n같은 와이파이 · 핫스팟, QR · 링크로 연결하기', AX + 15, LY + 45, AW - 30, RH, DEV, 12)
grp('gD', '기록 및 모델 고르기', BX, LY, CX + CW - BX, 110, '#F7F3FF', LOG)
DW = (CX + CW - BX - 30 - 2 * 40) // 3
node('d0', '턴 기록 · 맡긴 결과\ndelegations.log', BX + 15, LY + 45, DW, RH, LOG, 12)
node('d1', '모델 순위 (축 · 등급별)\n공식 자료 · 벤치마크 · 실측', BX + 15 + DW + 40, LY + 45, DW, RH, LOG, 12)
node('d2', '맡길 모델 고르기\n등급별 다음 모델 · 탐색 중이면 차례로', BX + 15 + 2 * (DW + 40), LY + 45, DW, RH, LOG, 12)

ed('f1', 'gA', 'gB', '소켓', H)
ed('f2', 'b1', 'gC', '표준 입출력 JSON', 'exitX=1;exitY=0.5;entryX=0;entryY=%.4f;' % ((row(1) + RH / 2 - TOP) / GH))
ed('f3', 'd0', 'd1', '', H)
ed('f4', 'd1', 'd2', '', H)
ed('f5', 'gE', 'a4', 'WebSocket', 'exitX=0.5;exitY=0;entryX=0.5;entryY=1;')

PW = CX + CW + 40
xml = ('<mxfile host="herdr-app-ko">\n  <diagram name="herdr-architecture" id="herdr-architecture-1">\n'
       '    <mxGraphModel grid="0" page="0" pageWidth="%d" pageHeight="%d" math="0" shadow="0">\n' % (PW, LY + 150) +
       '      <root>\n        <mxCell id="0"/>\n        <mxCell id="1" parent="0"/>\n'
       + '\n'.join('        ' + c for c in C) + '\n      </root>\n    </mxGraphModel>\n  </diagram>\n</mxfile>\n')
open(os.path.join(HERE, 'architecture.drawio'), 'w', encoding='utf-8').write(xml)
print('  docs/herdr/architecture.drawio: 셀 %d개' % len(C))
