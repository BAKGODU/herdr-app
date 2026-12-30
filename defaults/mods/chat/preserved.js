// HERDR 한국어 판: 생각 블록이 만든 계정(또는 연결된 계정)에서만 쓰이는 Claude 모델입니다. 다른 계정에서는 API 가 그 블록을 오류 없이 버립니다.
// 한도에 닿아 다음 계정으로 옮길 때(main.js 의 switchTo) 앞 계정의 생각이 이어지지 않는다고 알리는 데 씁니다.
// 출처: https://platform.claude.com/docs/en/build-with-claude/preserved-thinking#account-bound-thinking (2026-12-22 확인, Opus 5.5 는 묶이지 않음)
const BOUND = /^claude-(?:fable-5-2|mythos-5-2|opus-5-6|sonnet-5-6|sonnet-5-5|haiku-5-5)(?![0-9])/;

// id 는 실제 모델 이름(claude-opus-5-6 · claude-opus-5-6[1m] 처럼)입니다. 모르면(null) 묶이지 않은 것으로 봅니다.
export const accountBound = id => typeof id === "string" && BOUND.test(id);

// 묶이는 모델로 하던 대화를 옮겼을 때 대화에 남기는 알림입니다.
export const BOUND_NOTE = "This model keeps its reasoning in the account that made it, so the reasoning from before the switch doesn't carry over. The chat history is unchanged.";
