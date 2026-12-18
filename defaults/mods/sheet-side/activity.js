// HERDR 한국어 판: 활동 피드(chat mod 의 logActivity 가 적는 공유 값 chat.activity)의 안 읽음 판정입니다.
// 안 읽은 것은 오른쪽 클릭으로 안 읽음 표시한 것(unread), 또는 아직 누르지 않았고 활동 탭을 마지막으로 본 뒤 생긴 것입니다.
export const activityUnread = (x, seen) => Boolean(x.unread) || (!x.read && x.at > seen);

// HERDR 한국어 판: 활동 한 줄의 대화를 엽니다(활동 탭 클릭 · 오른쪽 클릭의 "대화로 가기"). 열었으면 true 입니다.
// - 그 대화의 칸이 열려 있으면 그 칸으로 갑니다. 칸이 없으면(탭을 닫았다 다시 연 경우 등) 같은 세션을 연 대화 칸을 찾습니다(공유 값 chat.relays).
// - 그 칸의 대화 탭에 그 답을 보여 달라고 알립니다(공유 값 chat.reveal: { pane, entry, check, nonce }).
//   대화 탭은 찾기처럼 그 답과 앞뒤만 보여 주고, "전체 대화 보기" 로 돌아갑니다(defaults/mods/chat/main.js 의 revealing).
// - 대화가 닫혔으면 대화 목록처럼 그 세션을 새 탭으로 열고(tab.new, props.resume), 열면서 그 답을 보여 줍니다(props.reveal).
// entry 는 그 대화 탭 안 항목 번호(탭을 다시 열면 바뀜)이고, check 는 그 답의 첫 줄(다시 연 대화에서 찾을 때 · 번호를 확인할 때 씀)입니다.
// 세션 · 첫 줄을 적기 전에 생긴 예전 항목은 열린 칸으로만 갑니다.
export function openActivity(x, { panes, shared, setShared, run }) {
  const live = new Set((panes() ?? []).filter(p => p.mod === "chat").map(p => p.pane));
  let pane = x.pane && live.has(x.pane) ? x.pane : null;
  if (!pane && x.session) {
    pane = Object.entries(shared("chat.relays") ?? {})
      .find(([p, info]) => live.has(p) && info?.session === x.session && (!x.agent || info?.kind === x.agent))?.[0] ?? null;
  }
  const reveal = { entry: pane && pane === x.pane ? x.entry ?? null : null, check: x.check ?? null };
  const wants = reveal.entry != null || Boolean(reveal.check);
  if (pane) {
    run("pane.focus", { pane });
    if (wants) setShared("chat.reveal", { pane, ...reveal, nonce: Date.now() });
    return true;
  }
  if (x.session && x.agent) {
    run("tab.new", { mod: "chat", name: x.title, props: { agent: x.agent, folder: x.folder ?? null, resume: x.session, title: x.title, ...(wants ? { reveal } : {}) } });
    return true;
  }
  return false;
}
