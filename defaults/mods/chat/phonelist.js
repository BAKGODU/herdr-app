// HERDR 한국어 판: 브라우저로 보기가 쌓은 대화 목록 요청(src/phone.rs 의 push_remote, data/phone/remote.json)을 고르는 규칙입니다.
// panel.js 의 applyListRequests 가 쓰고, scripts/chat-phonelist.test.ts 가 시험합니다.

// 목록을 읽지 못했을 때 대신 보일 대화들입니다. 앱을 다시 켜기 전에 내보낸 목록(공유 값 chat.index)에서 같은 폴더의 것을 되살립니다. 없으면 null 입니다.
// 새 버전을 처음 켜면 macOS 가 폴더 접근을 다시 물어, 답하기 전에는 그 폴더에서 띄운 agy · codex 가 멈춥니다. 그때 빈 목록을 보이면 대화가 지워진 것처럼 보입니다.
export function lastKnown(index, folder, kind) {
  const section = index?.folder === folder ? index.sections?.find(s => s.kind === kind) : null;
  if (!section) return null;
  const items = new Map();
  for (const g of section.groups ?? []) for (const x of g.items ?? []) {
    if (!items.has(x.id)) items.set(x.id, { kind, id: x.id, at: Math.floor((x.at ?? 0) / 1000), title: x.title, archived: Boolean(g.archived), delegated: Boolean(g.delegated), pinned: g.name === "Pinned", section: "" });
  }
  return [...items.values()];
}

// 60초 안의 목록 요청을 seq 순으로 고르고, 아직 처리하지 않은 것(lastSeq 보다 뒤)과, 그 전에 목록을 새로 읽을지 정합니다.
// 새로 읽기: 폰이 목록을 볼 때 보낸 refresh 가 있거나, 이 목록이 아직 한 번도 읽지 않았는데 처리할 요청이 있을 때입니다.
export function phoneListPlan(requests, lastSeq, loaded, now = Date.now()) {
  const fresh = (requests ?? []).filter(r => r?.list && now - (r.at ?? 0) <= 60000).sort((a, b) => a.seq - b.seq);
  const pending = fresh.filter(r => (lastSeq ?? 0) < r.seq);
  return { fresh, pending, refresh: pending.length > 0 && (!loaded || pending.some(r => r.list.action === "refresh")) };
}
