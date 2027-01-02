// HERDR 한국어 판: 대화 탭(main.js)과 두 어댑터(claude.js · codex.js)가 같이 쓰는 도우미입니다.

// 보여 줄 출력의 끝부분 줄 수입니다. 앞부분은 줄 수만 알립니다.
export const OUTPUT_LINES = 120;

// 글 안의 백틱보다 긴 울타리로 감싸, 명령 · 출력이 마크다운으로 깨지지 않게 합니다.
export function fence(text, lang = "") {
  const longest = Math.max(2, ...[...String(text).matchAll(/`+/g)].map(m => m[0].length));
  const f = "`".repeat(longest + 1);
  return `${f}${lang}\n${text}\n${f}`;
}

// 대화 폴더 아래 경로는 폴더 기준으로 줄여 보입니다.
export function relative(path, folder) {
  if (!path) return "";
  const base = folder.endsWith("/") ? folder : `${folder}/`;
  return path.startsWith(base) ? path.slice(base.length) : path;
}

// 출력은 끝 OUTPUT_LINES 줄만 보이고, 숨긴 줄 수를 같이 돌려줍니다.
// 출력이 길어도(수십만 자) 화면을 그릴 때마다 부르므로, 전체를 나누지 않고 끝에서부터 그 줄 수만큼만 찾습니다.
export function tail(text, keep = OUTPUT_LINES) {
  const all = String(text ?? "").trimEnd();
  let from = all.length;
  for (let i = 0; i < keep; i++) {
    from = from > 0 ? all.lastIndexOf("\n", from - 1) : -1;
    if (from < 0) return { text: all, hidden: 0 };
  }
  let hidden = 1;
  for (let at = all.indexOf("\n"); at >= 0 && at < from; at = all.indexOf("\n", at + 1)) hidden++;
  return { text: all.slice(from + 1), hidden };
}

// HERDR 한국어 판: 도구 출력의 "전체 보기" 에서 보이는 줄 수입니다(더 많으면 앞을 숨김).
export const FULL_OUTPUT_LINES = 5000;

// HERDR 한국어 판: 답의 코드 블록(``` 로 감싼 것)들의 내용입니다. "코드 복사" 가 이어 붙여 복사합니다.
export function codeBlocks(text) {
  const out = [];
  const re = /```[^\n]*\n([\s\S]*?)```/g;
  let m;
  while ((m = re.exec(String(text ?? "")))) out.push(m[1].replace(/\n$/, ""));
  return out;
}

// HERDR 한국어 판: 답의 "복사" 가 쓰는 글입니다. 마크다운 기호를 빼고 화면에 보이는 글로 바꿉니다.
// 링크는 글자만, 표는 칸을 탭으로 나눠(엑셀 · 노션에 표로 붙음) 두고, 코드 블록 안 글은 그대로 둡니다.
export function plainText(text) {
  const out = [];
  let open = null;
  for (const line of String(text ?? "").replace(/\r\n/g, "\n").split("\n")) {
    const f = line.match(/^(\s*)(`{3,}|~{3,})/);
    if (open) {
      if (f && line.trim() === f[2] && f[2][0] === open.mark[0] && f[2].length >= open.mark.length) open = null;
      else out.push(line.startsWith(open.indent) ? line.slice(open.indent.length) : line.trimStart());
      continue;
    }
    if (f) { open = { indent: f[1], mark: f[2] }; continue; }
    const s = line.trim();
    if (/^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(s) && s.includes("-") && s.includes("|")) continue;
    if (s.startsWith("|") && s.length > 1) {
      const cells = s.replace(/\\\|/g, "\uE002").replace(/^\||\|$/g, "").split("|");
      out.push(cells.map(c => inlineText(c.trim().replace(/\uE002/g, "\\|"))).join("\t"));
      continue;
    }
    if (/^([-*_])(\s*\1){2,}$/.test(s)) continue;
    const body = line.replace(/^\s{0,3}#{1,6}\s+/, "").replace(/\s+#+\s*$/, "").replace(/^(\s*)>\s?/, "$1");
    out.push(...inlineText(body).split(/<br\s*\/?>/i).map(l => l.trimEnd()));
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

// 한 줄 안의 마크다운 기호를 뺍니다. 인라인 코드 · 백슬래시로 막은 글자는 먼저 떼어 두었다가 그대로 돌려놓습니다.
function inlineText(s) {
  const kept = [];
  const keep = v => `\uE000${kept.push(v) - 1}\uE001`;
  return String(s)
    .replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, _t, code) => keep(code.trim()))
    .replace(/\\([\\`*_{}\[\]()#+\-.!|~<>])/g, (_, c) => keep(c))
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<((?:https?|mailto):[^>\s]+)>/g, "$1")
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, "$1")
    .replace(/(^|[^\w])__(?=\S)([\s\S]*?\S)__(?!\w)/g, "$1$2")
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, "$1")
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, "$1$2")
    .replace(/\uE000(\d+)\uE001/g, (_, i) => kept[Number(i)]);
}

// HERDR 한국어 판: 멈춘 대화를 이어 가려고 Herdr 가 사용자 대신 에이전트에게 보내는 글(의 첫 줄)입니다(main.js).
// 차례로 한도가 풀렸을 때, 앱이 꺼진 사이 턴이 끊겼을 때, 고른 계정으로 옮기며 뒤에서 돌던 일이 끊겼을 때(main.js 의 cutText 가 끊긴 일을 이어 적음)입니다.
export const CONTINUE_TEXT = "The usage limit has reset. Continue from where you stopped.";
export const RESUME_TEXT = "The response was cut off. Continue from where you stopped.";
export const MOVED_TEXT = "This chat moved to another account, so its background work stopped.";

// 위의 글인지 봅니다. 사용자의 질문이 아니라서 대화 제목으로 쓰지 않습니다. 보낼 때 화면 언어로 바꾸므로 그 글(translate)도 같이 봅니다.
export function sentByHerdr(text, translate) {
  return [CONTINUE_TEXT, RESUME_TEXT, MOVED_TEXT].some(t => [t, translate(t)].some(x => String(text ?? "").startsWith(x)));
}

// HERDR 한국어 판: Claude 기록 파일에서 대화 제목을 정하는 줄입니다(대화 목록 · 이전 대화가 끝 부분에서 찾음).
export const TITLE_LINES = ['"type":"custom-title"', '"type":"ai-title"', '"type":"last-prompt"'];

export function firstLine(text, max = 120) {
  const line = String(text ?? "").split("\n").find(l => l.trim()) ?? "";
  return line.length > max ? `${line.slice(0, max)}…` : line;
}

// 바꾸기 전 · 뒤 글을 줄 단위로 견줘 diff 글로 만듭니다. 바뀐 줄과 앞뒤 context 줄만 남기고, 건너뛴 자리는 @@ 로 둡니다.
export function diff(before, after, context = 3) {
  const a = before ? String(before).split("\n") : [];
  const b = after ? String(after).split("\n") : [];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let ea = a.length, eb = b.length;
  while (ea > start && eb > start && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  const A = a.slice(start, ea), B = b.slice(start, eb);
  const ops = a.slice(0, start).map(l => [" ", l]);
  if (A.length * B.length > 1500000) {
    // 너무 크면 견주지 않고 지운 줄 · 더한 줄로 둡니다.
    ops.push(...A.map(l => ["-", l]), ...B.map(l => ["+", l]));
  } else {
    // 가장 긴 공통 부분열(LCS) 표를 뒤에서부터 채우고 앞에서부터 따라갑니다.
    const w = B.length + 1, L = new Int32Array((A.length + 1) * w);
    for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) {
      L[i * w + j] = A[i] === B[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
    }
    let i = 0, j = 0;
    while (i < A.length || j < B.length) {
      if (i < A.length && j < B.length && A[i] === B[j]) { ops.push([" ", A[i]]); i++; j++; }
      else if (i < A.length && (j >= B.length || L[(i + 1) * w + j] >= L[i * w + j + 1])) ops.push(["-", A[i++]]);
      else ops.push(["+", B[j++]]);
    }
  }
  ops.push(...a.slice(ea).map(l => [" ", l]));
  const near = ops.map(() => false);
  ops.forEach(([sign], k) => { if (sign !== " ") for (let d = -context; d <= context; d++) if (ops[k + d]) near[k + d] = true; });
  const out = [];
  ops.forEach(([sign, line], k) => {
    if (near[k]) out.push(`${sign}${line}`);
    else if (k === 0 || near[k - 1]) out.push("@@ ⋯");
  });
  return out.join("\n");
}

// 확장자로 코드 울타리의 언어를 고릅니다(없으면 글자 그대로).
export function language(path) {
  const ext = /\.([A-Za-z0-9]+)$/.exec(path ?? "")?.[1]?.toLowerCase() ?? "";
  const known = { rs: "rust", py: "python", js: "javascript", mjs: "javascript", ts: "typescript", tsx: "tsx", jsx: "jsx", sh: "bash", zsh: "bash", md: "markdown", yml: "yaml", tf: "hcl", hcl: "hcl", kt: "kotlin", rb: "ruby" };
  return known[ext] ?? ext;
}

// 기록 목록의 시각(초 또는 밀리초)을 "방금 · 5분 전 · 12-15" 꼴로 보입니다.
export function when(at) {
  if (!at) return "";
  const ms = at > 1e12 ? at : at * 1000;
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  const d = new Date(ms);
  return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// div 글자는 모두 번역표를 거칩니다. 코드 · 경로 · 명령은 보이지 않는 글자(U+2060)를 앞에 붙여 번역표와 겹치지 않게 합니다.
export function raw(text) {
  return `\u2060${text ?? ""}`;
}

// diff 글을 줄로 나눕니다. 파일 머리(---/+++)는 빼고, 덩어리 머리(@@)는 따로 표시합니다.
export function diffLines(text) {
  return String(text ?? "").replace(/\n$/, "").split("\n")
    .filter(l => !l.startsWith("--- ") && !l.startsWith("+++ ") && !l.startsWith("diff --git") && !l.startsWith("index "))
    .map(l => (l.startsWith("@@") ? { sign: "@", text: l } : { sign: l[0] === "+" || l[0] === "-" ? l[0] : " ", text: l.slice(1) }));
}

// "#rrggbb" 색에 투명도를 붙입니다(diff 줄 바탕).
export function tint(color, alpha) {
  const a = Math.round(alpha * 255).toString(16).padStart(2, "0");
  return /^#[0-9a-f]{6}$/i.test(color ?? "") ? `${color}${a}` : /^#[0-9a-f]{8}$/i.test(color ?? "") ? `${color.slice(0, 7)}${a}` : color;
}

// HERDR 한국어 판: 한도에 걸렸다는 글에서 초기화 시각(ms)을 읽습니다. 모르면 null 입니다(Orca 의 claude-limit-line.ts · codex-usage-limits.ts 와 같은 꼴).
// Claude 옛 꼴 "Claude AI usage limit reached|<초>", Codex "... try again at 3:05 PM." · "try again at Jan 2nd, 2027 3:05 PM."
export function limitResetFromText(text, now = Date.now()) {
  const t = String(text ?? "");
  const legacy = /Claude AI usage limit reached\|(\d{9,11})/i.exec(t);
  if (legacy) return Number(legacy[1]) * 1000;
  // Claude 새 꼴 "resets 3pm" · "resets 3:30pm" 은 이 컴퓨터 시각으로 보고, 지났으면 다음 날입니다(보통은 rate_limit_event 의 시각이 먼저 옵니다).
  const r = /\bresets (\d{1,2})(?::(\d{2}))? ?([ap]m)\b/i.exec(t);
  if (r) {
    const d = new Date(now);
    const at = new Date(d.getFullYear(), d.getMonth(), d.getDate(), (Number(r[1]) % 12) + (r[3].toLowerCase() === "pm" ? 12 : 0), Number(r[2] ?? 0)).getTime();
    return at > now ? at : at + 24 * 60 * 60 * 1000;
  }
  // Antigravity "Your quota will reset after 4h37m1s."
  const left = /\breset after ((?:\d+[dhms])+)/i.exec(t);
  if (left) return now + [...left[1].matchAll(/(\d+)([dhms])/gi)].reduce((ms, [, n, unit]) => ms + n * { d: 86400000, h: 3600000, m: 60000, s: 1000 }[unit.toLowerCase()], 0);
  const m = /\btry again at (?:([a-z]{3}) (\d{1,2})(?:st|nd|rd|th), (\d{4}) )?(\d{1,2}):(\d{2}) ([ap]m)\./i.exec(t);
  if (!m) return null;
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const d = new Date(now);
  const month = m[1] ? months.indexOf(m[1].toLowerCase()) : d.getMonth();
  if (month < 0) return null;
  const hour = (Number(m[4]) % 12) + (m[6].toLowerCase() === "pm" ? 12 : 0);
  const at = new Date(m[3] ? Number(m[3]) : d.getFullYear(), month, m[2] ? Number(m[2]) : d.getDate(), hour, Number(m[5])).getTime();
  return at > now ? at : null;
}

// 한도에 걸렸다는 글인지 봅니다(초기화 시각을 못 읽어도).
export function looksLimited(text) {
  return /usage limit|hit your (?:[\w-]+ )*limit|rate limit|try again at|limit reached|exhausted your (?:capacity|quota)|quota (?:limit )?reached/i.test(String(text ?? ""));
}

// HERDR 한국어 판: 일하는 중에 보낸 글(Claude 세션 파일의 queued_command 첨부)의 prompt 를 { text, pictures } 로 읽습니다.
// prompt 는 글자이거나, 글 · 그림 조각의 목록입니다(그림을 붙였거나 대화 탭 대기열로 보낸 글).
export function queuedPrompt(prompt) {
  const blocks = Array.isArray(prompt) ? prompt : [{ type: "text", text: prompt }];
  const text = blocks.filter(b => b?.type === "text" && typeof b.text === "string").map(b => b.text).join("\n");
  return { text, pictures: blocks.filter(b => b?.type === "image").length };
}

// HERDR 한국어 판: 시스템 프롬프트에 덧붙이기를 받지 않는 agy 에서 hc 안내를 싣는 내장 자료(embedded resource)의 주소입니다. 글에 @주소 가 남고 내용이 질문 끝에 붙습니다.
export const GUIDE_URI = "herdr://hc-guide";
// 이어 열 때 agy 가 다시 보내는 사용자 글에는 붙인 파일 · 내장 자료의 내용이 이 표시 뒤에 같이 옵니다.
export const REFERENCED = "\n--- Content from referenced ";

// HERDR 한국어 판: 에이전트의 소식을 읽던 반복(pump)이 한 줄을 다루다 끊겼으면 다시 읽게 합니다. 다시 읽게 했으면 true 입니다.
// 스크립트가 시간 한도에 걸리면 catch 도 돌지 않아, 그대로 두면 그 탭은 앱을 다시 켤 때까지 새 글을 그리지 못합니다.
// 한 줄은 한 번에 다루므로, 다른 때(1초 타이머)에 표시(handling)가 남아 있으면 끊긴 것입니다.
export function revive(chat, cx) {
  if (!chat?.handling) return false;
  chat.handling = false;
  const pid = chat.pid;
  if (pid === null || pid === undefined) return false;
  cx.spawn(async cx => chat.pump(pid, cx));
  return true;
}
