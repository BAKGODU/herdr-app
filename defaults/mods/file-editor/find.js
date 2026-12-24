// HERDR 한국어 판: 글 편집기가 아닌 미리보기에서 찾는 도구입니다(main.js 의 찾기 막대가 씀).
// 표(엑셀 · CSV)는 칸마다, 쪽 그림 문서(PDF · 워드 · 파워포인트)는 쪽마다, 글만 보이는 문서는 덩어리마다 찾습니다.
// 찾은 것 하나는 자리와 그 글 안의 범위입니다: 표 { sheet, row, col }, 쪽 { page }, 덩어리 { part } 에 { start, end }.
import { matcher, MOST } from "./edit.js";

// 글자 폭의 비율입니다(낱말 상자 안에서 일부 글자의 자리를 어림할 때).
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/;
const SLIM = /[\s.,:;'|!iIljft()\[\]·]/, BROAD = /[A-Z0-9@#%&mwMW]/;
const share = ch => WIDE.test(ch) ? 12.5 : SLIM.test(ch) ? 3.6 : BROAD.test(ch) ? 7.8 : 6.6;

// 쪽에서 찾는 식입니다. 쪽의 글은 줄이 바뀌는 자리에 \n 이 있어, 띄어쓰기는 줄바꿈과도 맞고 한글 · 한자는 낱말 가운데서 줄이 바뀌어도 맞습니다.
// 정규식은 쓴 그대로입니다.
export function pagePattern(query, o, flags) {
  if (o.regex) return new RegExp(query, flags + (o.cs ? "" : "i"));
  const chars = [...query];
  const source = chars.map((ch, i) => {
    const one = /\s/.test(ch) ? "\\s" : ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return one + (WIDE.test(ch) && WIDE.test(chars[i + 1] ?? "") ? "\\n?" : "");
  }).join("");
  return new RegExp(source, flags + (o.cs ? "" : "i"));
}

// 표에서 찾습니다. tables 는 시트마다 { count, texts(행) → 칸 글들, prepare? } 입니다. 한 행 볼 때마다 쉬어, 부르는 쪽이 시간을 나눕니다.
export function* findCells(tables, query, o, add) {
  const { all } = matcher(query, o);
  for (const [sheet, table] of tables.entries()) {
    if (table.prepare) yield* table.prepare();
    for (let row = 0; row < table.count(); row++) {
      const cells = table.texts(row);
      for (let col = 0; col < cells.length; col++) {
        const text = cells[col];
        if (text) for (const m of all(String(text))) if (!add({ sheet, row, col, ...m })) return;
      }
      yield;
    }
  }
}

// 쪽에서 찾습니다. pages 는 읽는 대로 늘어나는 [{ text }] 이고, ended() 가 참이면 더 늘지 않습니다. 아직 읽지 않은 쪽은 기다립니다(true 를 내놓음).
export function* findPages(pages, ended, query, o, add) {
  const { all } = matcher(query, o, pagePattern);
  for (let i = 0; ; i++) {
    while (i >= pages.length) {
      if (ended()) return;
      yield true;
    }
    for (const m of all(pages[i].text)) if (!add({ page: i + 1, ...m })) return;
    yield;
  }
}

export function* findParts(parts, query, o, add) {
  const { all } = matcher(query, o);
  for (const [part, text] of parts.entries()) {
    for (const m of all(text)) if (!add({ part, ...m })) return;
    yield;
  }
}

// 찾기 한 번입니다. run(until) 은 until(Date.now 값)까지 이어서 찾고, 다 찾았으면 true 를 돌려줍니다. MOST 개에서 멈춥니다.
// byPlace 는 자리(placeOf)마다 찾은 것들입니다. 그릴 때 칸 · 쪽 · 덩어리마다 씁니다.
export const placeOf = m => m.page != null ? `${m.page}` : m.part != null ? `${m.part}` : `${m.sheet}:${m.row}:${m.col}`;
export function scan(start) {
  const s = { matches: [], byPlace: new Map(), done: false, waiting: false };
  const steps = start(m => {
    s.matches.push(m);
    const key = placeOf(m), here = s.byPlace.get(key);
    if (here) here.push(m); else s.byPlace.set(key, [m]);
    return s.matches.length < MOST;
  });
  s.run = until => {
    s.waiting = false;
    while (!s.done && !s.waiting) {
      const next = steps.next();
      s.done = Boolean(next.done);
      s.waiting = next.value === true;
      if (Date.now() >= until) break;
    }
    return s.done;
  };
  return s;
}

const KEYS = ["sheet", "page", "part", "row", "col", "start"];
// 두 자리의 앞뒤입니다(앞이면 음수). 없는 값은 0 으로 봅니다.
export function order(a, b) {
  for (const key of KEYS) {
    const by = (a[key] ?? 0) - (b[key] ?? 0);
    if (by) return by;
  }
  return 0;
}
// 차례대로 놓인 matches 에서 spot 과 같거나 그 뒤인 첫 번째입니다(없으면 matches.length).
export function firstFrom(matches, spot) {
  let lo = 0, hi = matches.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (order(matches[mid], spot) < 0) lo = mid + 1; else hi = mid;
  }
  return lo;
}

// 칸 글(\r\n · \r · \n 이 든 글)에서 줄마다의 [시작, 끝] 입니다.
export function lineSpans(text) {
  const spans = [];
  let from = 0;
  for (const m of text.matchAll(/\r\n|\r|\n/g)) { spans.push([from, m.index]); from = m.index + m[0].length; }
  spans.push([from, text.length]);
  return spans;
}
// 글의 [from, to] 부분에 걸친 것들을 그 부분 안의 자리로 옮깁니다: [{ start, end, now }]. now 는 지금 서 있는 것(current)입니다.
export function within(matches, from, to, current) {
  const out = [];
  for (const m of matches) if (m.start < to && m.end > from) out.push({ start: Math.max(m.start, from) - from, end: Math.min(m.end, to) - from, now: m === current });
  return out;
}

// 쪽의 줄들([[글, x0, y0, x1, y1, 앞에 붙음], …], 자리는 쪽 크기의 비율)을 찾을 글 하나와 낱말마다의 자리로 바꿉니다. between 은 한 줄의 떨어진 낱말 사이에 넣는 글입니다.
export function pageOf(lines, between = " ") {
  const words = [];
  let text = "";
  for (const line of lines) {
    if (text && line.length) text += "\n";
    line.forEach(([word, x0, y0, x1, y1, glued], i) => {
      if (i && !glued) text += between;
      words.push({ start: text.length, end: text.length + word.length, x0, y0, x1, y1 });
      text += word;
    });
  }
  return { text, words };
}

// 한 줄의 낱말([글, x0, y0, x1, y1], 쪽과 같은 단위)의 높이를 글자 크기에 맞춥니다. 글꼴이 적어 둔 위 · 아래 여백까지 든 상자(글자의 두 배쯤 되기도 함)를 그대로 칠하면 윗줄 · 아랫줄을 덮습니다.
// 글자 크기는 줄의 폭으로 어림합니다(share 의 13.6 이 글자 크기 하나). 세로쓰기처럼 폭보다 훨씬 높은 것은 그대로 둡니다.
export function trimLine(line) {
  const units = line.reduce((sum, [text]) => sum + [...text].reduce((all, ch) => all + share(ch), 0), 0);
  const em = units ? line.reduce((sum, [, x0, , x1]) => sum + x1 - x0, 0) / units * 13.6 : 0;
  return line.map(word => {
    const [text, x0, y0, x1, y1] = word, high = y1 - y0;
    if (high <= em * 1.35 || high > em * 3) return word;
    const base = y0 + high * 0.77;
    return [text, x0, base - em * 0.88, x1, base + em * 0.22];
  });
}

// 쪽에서 찾은 글([start, end])이 놓인 네모들입니다(쪽 크기의 비율). 낱말 안에서는 글자 폭으로 나누고, 한 줄에 이어진 것은 하나로 합칩니다.
export function boxes(page, { start, end }) {
  const out = [];
  let lo = 0, hi = page.words.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (page.words[mid].end <= start) lo = mid + 1; else hi = mid; }
  for (let i = lo; i < page.words.length && page.words[i].start < end; i++) {
    const w = page.words[i], chars = page.text.slice(w.start, w.end).split("");
    const from = Math.max(0, start - w.start), to = Math.min(chars.length, end - w.start);
    if (from >= to) continue;
    let before = 0, inside = 0, all = 0;
    chars.forEach((ch, n) => { const wide = share(ch); all += wide; if (n < from) before += wide; else if (n < to) inside += wide; });
    const x0 = w.x0 + (w.x1 - w.x0) * before / all, x1 = w.x0 + (w.x1 - w.x0) * (before + inside) / all, last = out.at(-1);
    const middle = (w.y0 + w.y1) / 2;
    if (last && middle > last.y0 && middle < last.y1 && x0 >= last.x0) {
      last.x1 = Math.max(last.x1, x1); last.y0 = Math.min(last.y0, w.y0); last.y1 = Math.max(last.y1, w.y1);
    } else out.push({ x0, y0: w.y0, x1, y1: w.y1 });
  }
  return out;
}

// 찾은 글의 앞뒤입니다(찾기 막대가 보임).
export function around(text, m) {
  const from = Math.max(text.lastIndexOf("\n", m.start - 1) + 1, m.start - 32), end = text.indexOf("\n", m.end);
  return {
    before: text.slice(from, m.start).trimStart(),
    hit: text.slice(m.start, Math.min(m.end, m.start + 80)).split("\n")[0],
    after: text.slice(m.end, Math.min(end < 0 ? text.length : end, m.end + 80)),
  };
}

// 글만 보이는 문서를 그릴 덩어리로 나눕니다. 덩어리는 줄 끝에서 끊고, 찾은 덩어리로 스크롤합니다.
export function parts(text, lines = 12) {
  const out = [];
  for (let from = 0; from <= text.length;) {
    let to = from - 1;
    for (let i = 0; i < lines; i++) { const at = text.indexOf("\n", to + 1); if (at < 0) { to = text.length; break; } to = at; }
    out.push(text.slice(from, to));
    from = to + 1;
  }
  return out;
}
