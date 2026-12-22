// HERDR 한국어 판: 새 Claude 버전이 나와도 쓰던 모델 · 추론 수준을 이어 가게 합니다(claude.js 의 carry).
// Claude CLI 는 이어 연 대화를 기록에 남은 옛 버전에 묶어 두고, 추론 수준은 모델 버전별로(settings.json 의 modelSettings) 저장합니다.
// 그래서 새 버전은 저장된 수준이 없어 그 모델의 기본 수준(medium)으로 돌아갑니다.

const bare = id => String(id ?? "").replace(/\[[^\]]*\]$/, "");

// claude-opus-5-6 → { family: "opus", version: 506 }. 날짜가 붙은 id(claude-opus-4-20250514)는 부 버전 0 입니다.
function parse(id) {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2})(?!\d))?/.exec(bare(id));
  return m ? { family: m[1], version: Number(m[2]) * 100 + Number(m[3] ?? 0) } : null;
}

// active 가 target 과 같은 계열의 앞 버전이면 참입니다. 계열이 다르면(한도 · 과부하로 다른 모델로 옮긴 때) 거짓입니다.
export function olderVersion(active, target) {
  const a = parse(active);
  const b = parse(target);
  return Boolean(a && b && a.family === b.family && a.version < b.version);
}

// 그 모델에 저장된 수준입니다. 없으면 null 입니다.
export function savedEffort(modelSettings, id) {
  return Object.entries(modelSettings ?? {}).find(([key, value]) => bare(key) === bare(id) && value?.effortLevel)?.[1].effortLevel ?? null;
}

// id 에 저장된 수준이 없을 때 물려받을 수준입니다. 같은 계열에서 가장 가까운 앞 버전의 값이고, 없으면 null(그 모델의 기본 수준)입니다.
// efforts 는 그 모델이 받는 수준 목록입니다. 목록에 없는 수준은 물려받지 않습니다.
export function carriedEffort(modelSettings, id, efforts = []) {
  const me = parse(id);
  if (!me || savedEffort(modelSettings, id)) return null;
  let best = null;
  for (const [key, value] of Object.entries(modelSettings ?? {})) {
    if (!value?.effortLevel) continue;
    const it = parse(key);
    if (it?.family === me.family && it.version < me.version && (!best || it.version > best.version)) best = { version: it.version, level: value.effortLevel };
  }
  return best && (!efforts.length || efforts.includes(best.level)) ? best.level : null;
}
