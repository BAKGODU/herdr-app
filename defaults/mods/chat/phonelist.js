// HERDR 한국어 판: 브라우저로 보기가 쌓은 대화 목록 요청(src/phone.rs 의 push_remote, data/phone/remote.json)을 고르는 규칙입니다.
// panel.js 의 applyListRequests 가 쓰고, scripts/chat-phonelist.test.ts 가 시험합니다.

// 60초 안의 목록 요청을 seq 순으로 고르고, 아직 처리하지 않은 것(lastSeq 보다 뒤)과, 그 전에 목록을 새로 읽을지 정합니다.
// 새로 읽기: 폰이 목록을 볼 때 보낸 refresh 가 있거나, 이 목록이 아직 한 번도 읽지 않았는데 처리할 요청이 있을 때입니다.
export function phoneListPlan(requests, lastSeq, loaded, now = Date.now()) {
  const fresh = (requests ?? []).filter(r => r?.list && now - (r.at ?? 0) <= 60000).sort((a, b) => a.seq - b.seq);
  const pending = fresh.filter(r => (lastSeq ?? 0) < r.seq);
  return { fresh, pending, refresh: pending.length > 0 && (!loaded || pending.some(r => r.list.action === "refresh")) };
}
