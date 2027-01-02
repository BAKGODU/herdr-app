// HERDR 한국어 판: 에이전트끼리 주고받는 글입니다(맡긴 일의 알림 · 다른 대화가 보낸 글). 사람이 쓴 글과 달리 턴이 끝날 때까지 대기열에 쌓지 않고, 하던 일에 바로 넣습니다(main.js 의 takeNotes).
// 상태 알림은 hc 가 스스로 보낸 것(<hc>t3 이름 is blocked (auth). See: hc read t3</hc>)이고, 보고는 이 대화가 띄운 터미널이 hc send 로 보낸 것(<hc from="t3 이름">…</hc>)입니다.
// 다른 대화가 보낸 글(message)은 보고와 모양이 같지만, 쉬는 중에는 새 턴을 여는 말이라 글마다 따로 보냅니다.

// 막힘 알림은 이만큼 두었다가, 아직 막혀 있을 때만 전합니다. Antigravity 는 뜨면서 잠깐 막힘(auth)으로 알렸다가 바로 일하기도 합니다.
export const BLOCKED_HOLD = 8000;
// 에이전트가 지금 받지 않으면(Codex 의 압축 · 리뷰 턴) 이만큼 뒤에 다시 전합니다.
export const NOTE_RETRY = 10000;
// 곧 전할 알림은 대기열 카드에 보이지 않습니다. 이만큼 지나도 전하지 못했으면(승인을 기다리는 중 등) 보입니다.
export const NOTE_HIDE = BLOCKED_HOLD + 3000;

// 에이전트가 보낸 글이면 { address, kind: "blocked" | "status" | "report" | "message" }, 사람이 쓴 글이면 null 입니다. mine 은 그 주소가 이 대화가 띄운 터미널인지 봅니다.
export function noteOf(text, mine = () => false) {
  const body = String(text ?? "").trim();
  const status = /^<hc>(\S+) ((?:(?!<\/hc>)[\s\S])+)<\/hc>$/.exec(body);
  // 오류 글에 "is blocked" 가 들어 있을 수 있어, 이름 뒤에 처음 나오는 말로 가립니다.
  if (status) return { address: status[1], kind: /^.*?(?:(is blocked)|hit an error|exited)\b/.exec(status[2])?.[1] ? "blocked" : "status" };
  const from = /^<hc from="(\S+?)(?: [^"]*)?"[^>]*>[\s\S]*<\/hc>$/.exec(body);
  return from ? { address: from[1], kind: mine(from[1]) ? "report" : "message" } : null;
}

// 터미널마다 마지막 것만 남기는 상태 알림인지입니다. 보고와 다른 대화의 글은 모두 둡니다.
const isState = q => q.note?.kind === "blocked" || q.note?.kind === "status";
// 다른 대화가 보낸 글인지입니다.
export const isMessage = q => q?.note?.kind === "message";

// 알림을 대기열에 넣습니다. 상태 알림은 터미널마다 마지막 것만 두고, 보고 · 다른 대화의 글은 모두 둡니다.
export function addNote(queue, item) {
  const old = q => isState(q) && q.note.address === item.note.address;
  return [...(isState(item) ? queue.filter(q => !old(q)) : queue), item];
}

// 에이전트가 받지 않은 알림을 대기열 맨 앞에 돌려놓습니다(after 부터 다시 전함). 보내는 사이 같은 터미널의 새 상태 알림이 왔으면 옛것은 버립니다.
export function returnNotes(queue, held, after) {
  const newer = q => queue.some(x => isState(x) && x.note.address === q.note?.address);
  return [...held.filter(q => !isState(q) || !newer(q)).map(q => ({ ...q, after })), ...queue];
}

// 지금 전할 알림(due)과 남는 대기열(rest)입니다. stateOf 는 그 터미널의 지금 상태이고, 모르면 null 입니다.
// 막힘이 이미 풀렸거나 터미널이 없어졌으면 전할 것이 없어 버립니다.
// 한 터미널의 앞 글이 아직 때가 아니면 뒤 글도 기다려, 보낸 차례가 바뀌지 않습니다.
export function dueNotes(queue, now, stateOf) {
  const due = [], rest = [], late = new Set();
  for (const q of queue) {
    if (!q.note || now < (q.after ?? 0) || (!isState(q) && late.has(q.note.address))) {
      if (q.note && !isState(q)) late.add(q.note.address);
      rest.push(q);
      continue;
    }
    const state = q.note.kind === "blocked" ? stateOf(q.note.address) : null;
    if (!state || state === "blocked") due.push(q);
  }
  return { due, rest };
}
