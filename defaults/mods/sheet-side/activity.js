// HERDR 한국어 판: 활동 피드(chat mod 의 logActivity 가 적는 공유 값 chat.activity)의 안 읽음 판정입니다.
// 안 읽은 것은 오른쪽 클릭으로 안 읽음 표시한 것(unread), 또는 아직 누르지 않았고 활동 탭을 마지막으로 본 뒤 생긴 것입니다.
export const activityUnread = (x, seen) => Boolean(x.unread) || (!x.read && x.at > seen);
