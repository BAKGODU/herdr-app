// HERDR 한국어 판: 보낼 글 안의 탭으로 나눈 표(엑셀 · Numbers · 표 미리보기에서 복사한 칸)를 마크다운 표로 바꿉니다(main.js 의 submit).
// 대화 말풍선에 표로 보이고 에이전트도 표로 읽습니다. 따옴표로 감싼 칸(칸 안 줄바꿈 · 탭 · "")은 TSV 규칙대로 읽고, 칸 안 줄바꿈은 띄어쓰기로 잇습니다.
// 바꾸는 것: 2줄 이상 이어지고 줄마다 칸 수(2개 이상)가 같은 덩어리입니다. 첫 줄이 머리줄이 됩니다.
// 두는 것: 코드 블록(```) 안, 모든 줄의 첫 칸이 빈 덩어리(탭 들여쓰기 코드), 따옴표가 닫히지 않은 글입니다.

// 글을 줄(레코드) 단위로 나눕니다. raw 는 그 줄의 원래 글(줄 끝 포함)이라 바꾸지 않는 줄은 그대로 되돌립니다. 따옴표가 열린 채 끝나면 null.
function records(text) {
  const out = [];
  let fields = [], field = "", raw = "", quoted = false, atStart = true;
  const end = eol => { fields.push(field); out.push({ fields, raw: raw + eol }); fields = []; field = ""; raw = ""; atStart = true; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      raw += ch;
      if (ch !== '"') field += ch;
      else if (text[i + 1] === '"') { field += '"'; raw += '"'; i++; }
      else quoted = false;
      continue;
    }
    if (ch === '"' && atStart) { quoted = true; atStart = false; raw += ch; continue; }
    if (ch === "\t") { fields.push(field); field = ""; raw += ch; atStart = true; continue; }
    if (ch === "\r" && text[i + 1] === "\n") { end("\r\n"); i++; continue; }
    if (ch === "\n") { end("\n"); continue; }
    field += ch; raw += ch; atStart = false;
  }
  if (quoted) return null;
  if (raw || fields.length) end("");
  return out;
}

const cell = v => v.replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim() || " ";
export const markdownTable = rows => [
  `| ${rows[0].map(cell).join(" | ")} |`,
  `|${rows[0].map(() => " --- ").join("|")}|`,
  ...rows.slice(1).map(row => `| ${row.map(cell).join(" | ")} |`),
].join("\n");

function convert(text) {
  if (!text.includes("\t")) return text;
  const recs = records(text);
  if (!recs) return text;
  let out = "";
  for (let i = 0; i < recs.length;) {
    const n = recs[i].fields.length;
    let j = i;
    while (j < recs.length && recs[j].fields.length === n) j++;
    const run = recs.slice(i, j);
    if (n >= 2 && run.length >= 2 && !run.every(r => r.fields[0] === "")) {
      // 표는 앞뒤를 빈 줄로 떼어야 문단에 붙지 않고 표로 읽힙니다.
      if (out && !/\n\s*\n$/.test(out) ) out += out.endsWith("\n") ? "\n" : "\n\n";
      out += markdownTable(run.map(r => r.fields));
      out += j < recs.length ? "\n\n" : run[run.length - 1].raw.endsWith("\n") ? "\n" : "";
    } else out += run.map(r => r.raw).join("");
    i = j;
  }
  return out;
}

export function tsvTables(text) {
  if (typeof text !== "string" || !text.includes("\t")) return text;
  // 코드 블록은 그대로 두고 그 밖만 바꿉니다(홀수 조각이 코드 블록).
  return text.split(/(```[\s\S]*?```)/).map((part, i) => (i % 2 ? part : convert(part))).join("");
}

// HERDR 한국어 판: 붙인 글 전체가 표이면 행 · 칸 값을, 아니면 null 을 줍니다(입력 칸의 표 칩, main.js 의 paste).
// vendor 입력 칸의 looks_like_table(B35)과 같은 규칙입니다.
export function tableRows(text) {
  if (typeof text !== "string" || !text.includes("\t")) return null;
  const recs = records(text);
  if (!recs) return null;
  const rows = recs.filter((r, i) => !(i === recs.length - 1 && r.fields.length === 1 && r.fields[0] === "")).map(r => r.fields);
  const n = rows[0]?.length ?? 0;
  if (rows.length < 2 || n < 2 || rows.some(r => r.length !== n) || rows.every(r => r[0] === "")) return null;
  return rows;
}
