// HERDR 한국어 판: 활동 피드(chat mod 의 logActivity 가 적는 공유 값 chat.activity)의 안 읽음 판정입니다.
// 안 읽은 것은 오른쪽 클릭으로 안 읽음 표시한 것(unread), 또는 아직 누르지 않았고 활동 탭을 마지막으로 본 뒤 생긴 것입니다.
export const activityUnread = (x, seen) => Boolean(x.unread) || (!x.read && x.at > seen);

// HERDR 한국어 판: 활동 한 줄의 대화를 엽니다(활동 탭 클릭 · 오른쪽 클릭의 "대화로 가기"). 열었으면 true 입니다.
// - 그 대화의 칸이 열려 있으면 그 칸으로 갑니다. 칸이 없으면(탭을 닫았다 다시 연 경우 등) 같은 세션을 연 대화 칸을 찾습니다(공유 값 chat.relays).
// - 그 칸의 대화 탭에 그 답을 보여 달라고 알립니다(공유 값 chat.reveal: { pane, entry, check, nonce }).
//   대화 탭은 찾기처럼 그 답과 앞뒤만 보여 주고, "전체 대화 보기" 로 돌아갑니다(defaults/mods/chat/main.js 의 revealing).
// - 대화가 닫혔으면 대화 목록처럼 그 세션을 새 탭으로 열고(tab.new, props.resume), 열면서 그 답을 보여 줍니다(props.reveal).
// entry 는 그 대화 탭 안 항목 번호(탭을 다시 열면 바뀜), stable 은 기록을 다시 불러와도 남는 id(Claude 메시지 · Codex 항목),
// check 는 그 답의 첫 줄, nth 는 그 뒤에 첫 줄이 같은 답이 몇 개였는지입니다(흔한 첫 줄이어도 그 답을 고르게).
// 세션 · 첫 줄을 적기 전에 생긴 예전 항목은 열린 칸으로만 갑니다.
// 칸이 살아 있어도 그 칸의 세션이 바뀌었으면(되감기로 갈라짐) 같은 세션의 다른 칸을 찾거나 새 탭으로 엽니다.
// 닫힌 대화는 몇 초 안에 다시 눌러도 새 탭을 또 열지 않습니다(공유 값 chat.activity-opening, 세션 → 연 시각).
export function openActivity(x, { panes, shared, setShared, run }) {
  const live = new Set((panes() ?? []).filter(p => p.mod === "chat").map(p => p.pane));
  const relays = shared("chat.relays") ?? {};
  const sessionOf = p => relays[p]?.session ?? null;
  let pane = x.pane && live.has(x.pane) && (!x.session || !sessionOf(x.pane) || sessionOf(x.pane) === x.session) ? x.pane : null;
  if (!pane && x.session) {
    pane = Object.entries(relays).find(([p, info]) => live.has(p) && info?.session === x.session && (!x.agent || info?.kind === x.agent))?.[0] ?? null;
  }
  const reveal = { entry: pane && pane === x.pane ? x.entry ?? null : null, stable: x.stable ?? null, check: x.check ?? null, nth: x.nth ?? 0 };
  const wants = reveal.entry != null || Boolean(reveal.stable) || Boolean(reveal.check);
  if (pane) {
    run("pane.focus", { pane });
    if (wants) setShared("chat.reveal", { pane, ...reveal, nonce: Date.now() });
    return true;
  }
  if (x.session && x.agent) {
    const opening = shared("chat.activity-opening") ?? {};
    if (Date.now() - (opening[x.session] ?? 0) < 5000) return true;
    setShared("chat.activity-opening", { [x.session]: Date.now() });
    run("tab.new", { mod: "chat", name: x.title, props: { agent: x.agent, folder: x.folder ?? null, resume: x.session, title: x.title, ...(wants ? { reveal: { ...reveal, at: Date.now() } } : {}) } });
    return true;
  }
  return false;
}
