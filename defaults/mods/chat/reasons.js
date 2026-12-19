// HERDR 한국어 판: Claude Code 가 승인을 물을 때 보내는 이유 글(decision_reason)을 한국어로 바꿉니다(claude.js 의 승인 카드, 화면 언어가 한국어일 때).
// 문구는 Claude Code 2.1.331 에 들어 있는 것을 따릅니다. 문장마다 아는 꼴과 맞춰 보고, 하나라도 모르는 문장이 있으면 원문을 그대로 둡니다(반만 번역된 글을 내지 않음).
// Claude Code 가 문구를 바꾸면 그 문장은 원문으로 보입니다. 새 문구는 SENTENCES 에 꼴을 더합니다.
const VERB = { edit: "을(를) 고치려고", "write to": "에 쓰려고", "read from": "을(를) 읽으려고", use: "을(를) 쓰려고", glob: "을(를) 찾으려고" };
const WHO = "(?:Claude Code|Claude)";
// 잡는 조각은 문장 끝(마침표 + 빈칸)을 넘지 않습니다. 넘으면 앞 문장까지 경로로 삼켜 영어가 번역문에 섞입니다.
const PART = "((?:(?!\\.\\s).)+?)";

// [앞에서부터 맞출 꼴, 맞은 조각 → 한국어 문장]
const SENTENCES = [
  [new RegExp(`^${WHO} requested permissions to edit ${PART} which is a sensitive file\\.\\s*`), a => `Claude 가 민감한 파일 ${a} 을(를) 고치려고 합니다.`],
  [new RegExp(`^${PART} resolves through a symlink to ${PART}, which is outside the allowed working directories\\.?\\s*`), (a, b) => `${a} 은(는) 바로 가기를 거쳐 작업 폴더 밖의 ${b} 로 이어집니다.`],
  [new RegExp(`^${WHO} requested permissions to (edit|write to|read from|use|glob) ${PART}, but you haven't granted it yet\\.\\s*`), (v, a) => `Claude 가 ${a} ${VERB[v]} 합니다. 아직 허락하지 않은 일입니다.`],
  [new RegExp(`^${WHO} requested permissions to (edit|write to|read from) ${PART}, which is outside the allowed working directories\\.?\\s*`), (v, a) => `Claude 가 작업 폴더 밖의 ${a} ${VERB[v]} 합니다.`],
  [new RegExp(`^${WHO} requested permissions to (write to|read from) ${PART}, which contains a suspicious Windows path pattern that requires manual approval\\.\\s*`),
    (v, a) => `Claude 가 ${a} ${VERB[v]} 합니다. 의심스러운 윈도우 경로 꼴이라 직접 승인해야 합니다.`],
];

export function koReason(text) {
  let rest = String(text ?? "").trim();
  if (!rest) return text;
  const out = [];
  while (rest) {
    // 여러 꼴이 맞으면 가장 짧게 맞은 것(한 문장)을 씁니다.
    const hit = SENTENCES.map(([re, make]) => [rest.match(re), make]).filter(([m]) => m).sort((a, b) => a[0][0].length - b[0][0].length)[0];
    if (!hit) return text;
    const [m, make] = hit;
    out.push(make(...m.slice(1)));
    rest = rest.slice(m[0].length).trimStart();
  }
  return out.join(" ");
}
