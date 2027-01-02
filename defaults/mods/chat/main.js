// HERDR 한국어 판: Claude Code · Codex · Antigravity CLI 를 터미널 화면 대신 VS Code 확장 같은 대화 화면으로 씁니다.
// 탭 하나가 대화 하나입니다. tab.new {mod: "chat", props: {agent: "claude" | "codex" | "antigravity", folder}} 로 엽니다.
// 에이전트는 코어 터미널의 중계(relay.js)에서 돌고, 한 줄씩 JSON 을 주고받는 것은 claude.js · codex.js · antigravity.js 가 맡습니다.
// 이 파일은 항목을 그립니다. 탭을 닫으면 중계를 끝내고, 앱을 끄면 중계를 두었다가 다시 켤 때 다시 붙습니다.
import { View, div, image } from "gpui-kit";
import { v_flex, h_flex, TextareaState, Textarea, TextView, ScrollHandle, InputState, Input, NumberInput } from "gpui-base";
import { theme, props, panes, spaces, run, exec, hc, terminals, systemNotify, settings, checking, home, window, shared, setShared, nextCommand, paneId, quitting, clipboardImages, clipboardFiles, clipboardText, droppedFiles, translate, listDir, readTextFile, writeTextFile, removeFile, appHome } from "herdr";
import { Claude } from "./claude.js";
import { Codex, fromAgent } from "./codex.js";
import { Antigravity } from "./antigravity.js";
import { fence, tail, raw, diffLines, tint, codeBlocks, plainText, FULL_OUTPUT_LINES, CONTINUE_TEXT, RESUME_TEXT, MOVED_TEXT, revive } from "./common.js";
import { saved, remember, alive, gone, end as endRelay, moving, moved, rememberClosed, takeClosed, loadDraft, saveDraft, rememberPrefs, sessionPrefs, renameOf, hadChat, claimFirst } from "./relay.js";
import { SessionPanel, whoText } from "./panel.js";
import { GROUPS } from "./groups.js";
import { recordTurn, statsView } from "./stats.js";
import { END, LAUNCHING, WINDOW_DAYS, appendRecord, axisOf, cleanModel, delegationTally, launchesIn, launching, signalsOf } from "./turnlog.js";
import { chatTargets, checkTargets, handOff, deliver, DELIVERIES, AGENT_NAMES, CONTINUE_IN, terminalArgv, claudeDir, claudeAccount, codexAccount, claudeLogin, codexLogin } from "./sessions.js";
import { sendPicker } from "./sendpick.js";
import { refreshRoster, refreshRanking, rankingStale, choicesChanged, coreReady, unloggedNote, unreadableNote, TURNLOG_OFF, TURNLOG_ERROR } from "./roster.js";
import { menuModels } from "./strengths.js";
import { capture, changedSince, restore } from "./checkpoints.js";
import { activeAccount, autoSwitch, availableAccount, savedAccounts, activate, limitOf, markLimited, clearLimited, shouldMove } from "./accounts.js";
import { ACCOUNTS_CHANGED, movedAccount, pushLimits } from "./limits.js";
import { accountBound, BOUND_NOTE } from "./preserved.js";
import { tsvTables, tableRows, markdownTable } from "./tsvtable.js";
import { BLOCKED_HOLD, NOTE_HIDE, NOTE_RETRY, addNote, dueNotes, isMessage, noteOf, returnNotes } from "./notes.js";

// 화면에 그리는 마지막 항목 수입니다. 앞 항목은 숨긴 수만 알립니다.
const SHOWN = 300;
// 한 도구 카드에 그리는 diff 줄 수입니다.
const DIFF_LINES = 400;
// HERDR 한국어 판: 생각으로 온 Claude 의 글을 답으로 보이는 길이(글자)입니다. 넘으면 접힌 "생각" 줄로 둡니다. 실제 글은 거의 다 200자 안쪽입니다.
const NOTE_LIMIT = 1500;

const MARK = { running: "…", done: "✓", error: "✗", denied: "⊘", stopped: "■" };
const CHOICE = { allow: "Allow", deny: "Deny" };
const PICKED = { allow: "Allowed", session: "Allowed", deny: "Denied", expired: "Not answered" };
// 고른 계정으로 마지막에 대화 하나를 옮긴 때(ms)입니다. 모든 대화 탭이 같이 봅니다.
let pickedMoveAt = 0;
// 대화마다 돌고 있는 하위 에이전트입니다(publishSubagents). 왼쪽 에이전트 목록이 읽습니다.
const SUBAGENTS = "chat.subagents";
// HERDR 한국어 판: 새 대화가 처음 쓸 권한 모드입니다(에이전트마다): { claude: "acceptEdits", codex: "full" }. 없으면 각 에이전트 기본값입니다.
const DEFAULT_MODES = "chat.default-mode";
// HERDR 한국어 판: 마지막으로 고른 "끝까지 이어 하기" 입니다. 새 Codex 대화는 이 값으로 시작합니다.
const FINISH = "chat.finish";

export default class Chat extends View {
  init(_props, cx) {
    const p = props() ?? {};
    // HERDR 한국어 판: 이 탭에 마지막으로 적용한 이름 바꾸기의 시각입니다(followRename). 새 탭은 목록의 지금 이름으로 열려, 그 전에 바꾼 것은 보지 않습니다.
    // 되살아난 탭은 begin() 이 저장해 둔 값으로 바꿉니다.
    this.renamedAt = Date.now();
    this.bornAt = 0;
    // HERDR 한국어 판: 에이전트에게 붙일 '다른 모델에 맡기기' 안내의 재료(설치 · 로그인 · 모델 · 사용량)를 10분에 한 번 모읍니다(roster.js).
    // 축 · 등급별 다음 모델(순위 파일)은 턴이 끝날 때마다 · 설정에서 고른 값(먼저 쓸 회사 · 아껴 쓰기 · 빼기 · 다시 쌓기)이 바뀌면 1초 안에 다시 매기고,
    // 그 밖의 바뀜(맡긴 결과 · 에이전트 목록)은 30초 안에,
    // 그것도 없으면 한 시간마다 다시 매깁니다(roster.js 의 rankingStale). 에이전트 목록은 10분이 지나면 다시 모읍니다.
    // 화면(대화 탭 · 대화 목록 · 사용량 · 통계)마다 이 고리가 돌지만, 다른 화면이 25초 안에 돌았으면 건너뜁니다(모듈 값 rosterLoopAt).
    cx.spawn(async cx => {
      while (!coreReady()) await cx.sleep(1000);
      for (;;) {
        if (Date.now() - rosterLoopAt >= 25000) {
          rosterLoopAt = Date.now();
          await refreshRoster().catch(() => {});
          if (await rankingStale().catch(() => false)) await refreshRanking().catch(() => {});
        }
        for (let i = 0; i < 30; i++) {
          await cx.sleep(1000);
          if (choicesChanged()) await refreshRanking().catch(() => {});
        }
      }
    });
    // 대화 목록(props {panel: "sessions"})과 사용량 칸(props {panel: "usage"})은 panel.js 가 그립니다.
    if (p.panel === "sessions" || p.panel === "usage") {
      this.panel = new SessionPanel(this, cx, p);
      return;
    }
    // HERDR 한국어 판: 사용량 통계(props {panel: "stats"})는 stats.js 가 그립니다. 날이 바뀌면 다시 그리게 1분마다 봅니다.
    if (p.panel === "stats") {
      this.stats = true;
      cx.timer.every(60000, cx => cx.notify());
      return;
    }
    // HERDR 한국어 판: 스크립트가 부른 찾기(terminal.search)입니다. 사람이 누른 단축키는 onFind 로 옵니다.
    if (!checking()) cx.spawn(async cx => {
      for (;;) if (await nextCommand() === "find") this.openFind(cx);
    });
    // 작업 목록이 펼쳐져 있는 동안 1초마다 다시 그려 걸린 시간을 늘립니다.
    cx.spawn(async cx => {
      for (;;) {
        await cx.sleep(1000);
        if (!this.tasksFolded && this.tasks.length) cx.notify();
        // HERDR 한국어 판: 하위 에이전트가 끝난 것을 알려 주지 않는 에이전트(Antigravity)는 도는지 살펴봅니다.
        this.chat.watchAgents?.().then(changed => { if (changed) cx.notify(); }, () => {});
        if (this.watchCommands()) cx.notify();
        // HERDR 한국어 판: 펼친 하위 에이전트 기록을 읽습니다(처음 한 번, 도는 동안 3초마다).
        for (const e of this.entries) {
          if (e.logOpen && !e.logLoading && (!e.log || (e.status === "running" && Date.now() - (e.logAt ?? 0) > 3000))) {
            e.logLoading = true;
            this.chat.subagentLog?.(e).then(steps => { e.log = steps ?? []; }, () => { e.log = []; })
              .then(() => { e.logLoading = false; e.logAt = Date.now(); cx.notify(); });
          }
        }
        // 왼쪽 에이전트 목록에서 이 대화의 하위 에이전트 줄을 눌렀으면 그 기록을 펼칩니다(sheet-side 의 chat.show-subagent).
        const want = shared("chat.show-subagent");
        if (want && want.at !== this.showAt && want.address === this.chat.terminal) {
          this.showAt = want.at;
          const hit = this.entries.find(x => x.kind === "tool" && x.verb === "Agent" && (`e${x.key}` === want.key || x.target === want.name));
          if (hit) { hit.logOpen = true; hit.logAt = 0; this.follow = false; cx.notify(); }
        }
        // HERDR 한국어 판: 복제 · 갈래 친 대화는 새 id 를 받으면 원래 대화의 묶음(props.group)에 넣습니다(panel.js 의 chat.groups).
        // 갈라 낸 뒤 한 번만 적습니다. 앱을 켤 때마다 적으면 그사이 옮긴 묶음이 되돌아갑니다.
        // agy 의 목록 제목은 첫 질문이라 원래 대화와 같으므로, 탭과 같은 이름을 적어 둡니다.
        if (this.forked) {
          const id = this.chat.session ?? this.chat.thread;
          if (id && id !== p.resume) {
            const key = `${this.chat.kind}:${id}`, store = JSON.parse(JSON.stringify(shared(GROUPS) ?? {}));
            if (p.group) (store.assign ??= {})[key] = p.group;
            if (this.chat.kind === "antigravity" && this.forked.title) (store.names ??= {})[key] = this.forked.title;
            setShared(GROUPS, store);
            this.forked = null;
            this.save();
          }
        }
        // HERDR 한국어 판: 에이전트의 소식을 읽던 반복이 끊겼으면 되살립니다.
        this.reread(cx);
        this.followRename();
        // HERDR 한국어 판: 이 대화가 hc 로 맡긴 일(하위 터미널)이 승인을 기다리거나 끝나면 대화에 알립니다.
        if (this.watchChildren()) cx.notify();
        // HERDR 한국어 판: 폰에서 보기(src/phone.rs)용입니다. 이 탭의 상태를 내보내고, 폰이 바꾼 모델 · 추론 수준 · 권한 모드를 적용합니다.
        this.publishLive();
        if (await this.applyRemote(cx)) cx.notify();
        this.writeSubLogs();
        // HERDR 한국어 판: 일하는 중인지가 바뀌면 저장해 둡니다. 앱이 꺼진 사이 중계가 사라지면 다시 열 때 끊긴 턴을 알립니다.
        // 한도가 풀리기를 기다리는 시각도 같이 저장해, 앱을 다시 켜도 그때 이어 합니다.
        if (this.started && (this.busy !== this.savedBusy || this.continueAt !== this.savedContinue)) {
          this.savedBusy = this.busy;
          this.savedContinue = this.continueAt;
          this.save();
        }
        if (this.comesBack()) this.switchTo = { id: this.chat.away.id, back: true };
        // HERDR 한국어 판: 사람이 계정 메뉴에서 다른 계정을 골랐으면 이 대화도 그 계정으로 옮깁니다. 답하는 중이면 그 답이 끝난 뒤입니다.
        // 한도에 걸려 옮기려던 · 풀리기를 기다리던 대화(owed)도 고른 계정에서 이어 합니다. 여러 대화가 한꺼번에 다시 뜨지 않게 1초에 하나씩 옮깁니다.
        if (this.leavesAccount() && !this.busy && !this.switching && !this.reopening && !this.waiting() && !this.lateUsers()) {
          if (Date.now() - pickedMoveAt < 900) continue;
          pickedMoveAt = Date.now();
          const owed = this.switchTo?.picked ? this.switchTo.owed : Boolean(this.switchTo || this.continueAt);
          this.switchTo = { model: this.modelId(), ...this.switchTo, id: activeAccount(this.chat.kind), picked: true, owed };
        }
        // 한도에 걸려 다음 계정으로 옮길 차례면, 그 계정으로 바꾸고 같은 대화를 다시 열어 이어 보냅니다.
        if (this.switchTo && !this.busy && !this.switching && !this.lateUsers()) {
          const { id: to, back = false, away = null, picked = false, owed = false } = this.switchTo;
          // HERDR 한국어 판: 한도에 걸린 턴의 실제 모델입니다(limited 가 잡아 둠). 생각이 계정에 묶이는 모델이면 옮긴 뒤 알립니다(preserved.js).
          const before = this.switchTo.model ?? null, move = this.switchTo;
          this.switchTo = null;
          this.switching = true;
          this.launch(cx, async cx => {
            try {
              const who = picked ? await claudeAccount(to).catch(() => null) : null;
              if (this.closed) return;
              // 확인하는 사이에 계정을 또 골랐으면 여기서 멈추고, 다음 반복이 지금 고른 계정으로 다시 정합니다.
              // 한도로 멈춘 대화(owed)는 continueAt 을 남겨, 원래 계정으로 되돌렸어도 이어 할 차례를 잃지 않습니다.
              if (picked && (activeAccount(this.chat.kind) ?? null) !== (to ?? null)) {
                if (owed) this.continueAt ??= Date.now();
                return;
              }
              // 확인하는 사이에 턴이 시작됐으면(폰 · hc 로 온 글, 하위 에이전트의 끝남 알림) 끊지 않고 그 턴이 끝난 뒤 옮깁니다.
              if (this.busy) { this.switchTo = move; return; }
              // 고른 계정이 로그인돼 있지 않으면 옮기지 않습니다. 한도로 멈춘 대화는 원래대로 다음 계정이나 풀리는 시각을 찾습니다(continueHere).
              if (who?.none) {
                this.keepAccount();
                if (owed) this.continueAt ??= Date.now();
                return this.notice("The account you picked isn't logged in, so this chat stays on its own account.", "error");
              }
              if (!picked) {
                await activate(this.chat.kind, to);
                movedAccount(this.chat.kind);
              }
              const id = this.chat.session ?? this.chat.thread, relay = this.chat.relay?.name;
              // Claude 는 중계를 둔 채 그 안의 claude 만 바꿉니다. 주소가 그대로라 hc 로 맡긴 일도 계속 돕니다.
              // 그사이 폰 등에서 온 글로 턴이 시작됐으면(busy) 그 턴이 끝난 뒤 다시 옮깁니다. 열 번 넘게 어긋나면 아래에서 새로 띄웁니다.
              let swapped = await this.chat.swap?.(cx) ?? (this.chat.swap ? null : false);
              if (this.closed || swapped === null) return;
              if (swapped === "busy") {
                this.swapWaits = (this.swapWaits ?? 0) + 1;
                if (this.swapWaits <= 10) { this.switchTo = move; return; }
                swapped = false;
              }
              this.swapWaits = 0;
              this.takeCut(!swapped);
              // 옛 중계(0.1.39 까지)와 Codex · Antigravity 는 중계까지 끝내고 새로 띄웁니다. 그때는 hc 로 맡긴 일도 같이 끝납니다.
              if (!swapped) {
                this.chat.end();
                await gone(relay, cx);
                if (this.closed) return;
                // 중계만 일하는 중이라고 해서 끝낸 대화에, 끊긴 턴의 일하는 중 표시가 남지 않게 합니다.
                this.busy = false;
                this.turn = null;
              }
              this.entries = [];
              this.tasks = [];
              this.planSteps = [];
              // HERDR 한국어 판: 처음 떠나온 곳을 둡니다. 그 계정으로 돌아가면 어댑터가 그때의 모델로 되돌리고 비웁니다(antigravity.js 의 start).
              if (away) this.chat.away ??= away;
              if (swapped) await this.chat.rejoin();
              else if (id) await this.chat.resume(String(id), cx);
              else await this.chat.start(cx);
              // 다시 여는 사이에 탭을 닫았으면(다른 창으로 옮긴 것 포함) 글을 보내지 않습니다. 보내면 닫힌 탭이 claude 를 새로 띄웁니다.
              if (this.closed) return;
              this.save();
              // HERDR 한국어 판: 그 계정으로 agy 를 띄우지 못했으면 까닭은 어댑터가 적었습니다. 옮겼다고 알리거나 이어 보내지 않습니다.
              if (this.chat.kind === "antigravity" && this.chat.pid === null) return;
              if (back) return this.notice("The usage limit of the earlier account has reset, so this chat moved back to it.", "dim");
              if (picked) {
                // 여는 사이에 계정을 또 골랐으면, 앞에서 확인한 로그인은 이 계정의 것이 아닙니다.
                const here = (this.chat.account ?? null) === (to ?? null) ? who : null;
                if (here) this.loginNeeded = false;
                else await this.checkLogin(cx);
                if (this.closed) return;
                // 아직 아무것도 보내지 않은 새 대화는 조용히 옮깁니다.
                if (!id) return;
                const name = whoText(here);
                this.notice(name ? `This chat moved to ${name}.` : "This chat moved to the account you picked.", "dim");
                if (accountBound(before)) this.notice(BOUND_NOTE, "dim");
                // 또 옮겨야 하거나 로그인해야 하면, 이어 하라는 글과 끊긴 일(cut)은 그 뒤에 보냅니다.
                if (this.leavesAccount() || this.loginNeeded) {
                  if (owed) this.continueAt ??= Date.now();
                  else this.cutLater = true;
                  return;
                }
                // 고른 계정도 한도에 걸려 있으면 continueHere 가 다음 계정이나 풀리는 시각을 정하고, 끊긴 일은 그때 같이 보냅니다.
                if (owed) return this.continueHere() ? this.submit(cx, this.continueText(), false, "resume") : undefined;
                return this.sendCut(cx);
              }
              this.notice("Usage limit reached, so this chat moved to the next account and continues.", "dim");
              // HERDR 한국어 판: agy 가 그 대화를 열지 못해 새 대화를 열었거나 로그인이 필요하면, 앞 내용을 모르는 대화에 이어 하라고 보내지 않습니다.
              if (this.chat.kind === "antigravity" && String(this.chat.session) !== String(id)) return;
              if (accountBound(before)) this.notice(BOUND_NOTE, "dim");
              this.submit(cx, this.continueText(), false, "resume");
            } finally {
              this.switching = false;
            }
          });
          continue;
        }
        // HERDR 한국어 판: 맡긴 일의 알림과 다른 대화가 보낸 글(notes.js)은 턴이 끝나기를 기다리지 않고 하던 일에 바로 넣습니다.
        if (this.takesNotes()) {
          const before = this.queue.length, note = this.takeNotes();
          if (note) this.submit(cx, note, true);
          // 보이지 않는 탭은 그리지 않아 초안이 그대로 남습니다. 전한 알림이 다시 켠 뒤 또 가지 않게 여기서 저장합니다.
          if (before !== this.queue.length) { this.persistDraft(); cx.notify(); }
        }
        // 사람이 멈춘 턴에 전하지 못한 알림만 남았으면 그것으로 새 턴을 열지 않습니다. 다음 글을 보내면 그 턴에 같이 들어갑니다. 다른 대화의 글은 새 턴으로 보냅니다.
        if (this.haltedAt && !this.busy && this.queue.length && this.queue.every(q => q.note && !isMessage(q))) {
          this.haltedAt = null;
          this.queuePaused = true;
          cx.notify();
        }
        // 턴이 끝났고 승인 · 질문을 기다리지 않으면 대기열의 맨 앞 글을 보냅니다.
        // HERDR 한국어 판: 턴 중에 보탠 글이 다음 턴으로 미뤄졌으면(deferredUsers) 에이전트가 그 글로 새 턴을 여는 동안(5초) 기다립니다.
        // 바로 보내면 새 턴이 대기열 글로 기록되고, 미룬 글의 턴이 남의 글로 기록됩니다.
        if (this.queue.length && !this.busy && !this.switching && !this.queuePaused && this.started && !this.waiting() && !this.lateUsers() && !this.loginNeeded) {
          const before = this.queue.length, next = this.nextQueued();
          if (next) this.submit(cx, next);
          if (before !== this.queue.length) { this.persistDraft(); cx.notify(); }
          if (next) continue;
        }
        // HERDR 한국어 판: "끝까지 이어 하기" 로 이어지는 턴 사이에는 쉬는 틈이 없습니다. 앞 턴에 대기열로 보낸 글은 이어진 턴이 시작될 때 그 턴에 넣습니다.
        if (this.chainedQueue && this.busy && this.queue.length && this.chat.midTurn && !this.switching && !this.queuePaused && !this.waiting()) {
          this.chainedQueue = false;
          const next = this.nextQueued();
          if (next) this.submit(cx, next, true);
          this.persistDraft();
          cx.notify();
          if (next) continue;
        }
        // HERDR 한국어 판: 훅이 없는 대화 탭(Codex · Antigravity)이 결과를 받은 맡김을 적지 않고 턴을 끝냈으면 한 번 적으라고 보냅니다(Claude 의 턴 끝 훅과 같음).
        // 적은 줄을 못 읽을 때 고치라는 글도 여기서 보냅니다(logTurn).
        if (this.unloggedText && !this.busy && !this.switching && this.started && !this.waiting() && !this.loginNeeded) {
          const text = this.unloggedText;
          this.unloggedText = null;
          this.submit(cx, text);
          continue;
        }
        // HERDR 한국어 판: 옮긴 직후 계정을 또 골랐거나 로그인이 필요해 미룬 끊긴 일을, 이 계정에 남게 됐을 때 보냅니다.
        if (this.cutLater && !this.busy && !this.switching && !this.switchTo && !this.leavesAccount() && !this.loginNeeded && this.started) {
          this.cutLater = false;
          this.sendCut(cx);
        }
        // HERDR 한국어 판: 이어질 줄 알고 끝남을 알리지 않은 턴(done 의 more) 뒤로 5초 동안 새 턴이 없으면 이제 알립니다.
        if (this.moreAt && !this.busy && Date.now() - this.moreAt > 5000) {
          this.moreAt = null;
          this.attention("done");
        }
        // 한도가 풀릴 시각이 지났고 일하는 중이 아니면 멈춘 곳에서 이어 하라고 보냅니다.
        if (this.continueAt && Date.now() >= this.continueAt && !this.busy && !this.switching && !this.leavesAccount() && !this.loginNeeded && this.started) {
          this.continueAt = null;
          if (this.continueHere()) this.submit(cx, this.continueText(), false, "resume");
        }
      }
    });
    // 이 창의 id 입니다. 앱을 다시 켜도 같아서, 이것으로 돌고 있던 중계를 찾습니다.
    this.pane = paneId();
    this.delivery = p.delivery ?? null;
    this.tab = panes().find(x => x.pane === this.pane)?.tab ?? mine()?.tab ?? null;
    // 폴더를 안 받았으면(팔레트) 이 탭이 든 스페이스의 폴더를 씁니다.
    const space = spaces().find(s => s.tabs?.some(tb => tb.id === this.tab)) ?? spaces().find(s => s.active);
    this.folder = p.folder || space?.folder || home();
    // gemini 는 예전 판이 저장한 탭입니다. 구글이 개인 계정의 Gemini CLI 를 닫아(2026-06-18) Antigravity 로 엽니다.
    const Agent = { codex: Codex, antigravity: Antigravity, gemini: Antigravity }[p.agent] ?? Claude;
    this.chat = new Agent(this.folder, this);
    this.entries = [];
    this.keys = 0;
    this.busy = false;
    this.started = false;
    this.menu = null;
    this.follow = true;
    this.stick = true;
    this.lastY = 0;
    // HERDR 한국어 판: 마지막으로 본 대화 높이, 사람이 마지막으로 위로 굴렸는지, 다시 보인 탭에서 되돌릴 자리입니다(judgeScroll).
    this.lastHeight = 0;
    this.wentUp = false;
    this.keepY = null;
    this.input = TextareaState.new({ placeholder: `Ask ${this.chat.name}`, submit_on_enter: true });
    this.input.set_auto_grow(1, 12);
    // ⌘Enter(secondary)는 일하는 중에도 지금 턴에 보태고, Enter 는 일하는 중이면 대기열에 넣습니다.
    this.input.on("submit", (e, cx) => {
      // Shift+Enter 줄바꿈은 change 를 내지 않아, 여기서 목록을 다시 보고 ↑↓ 를 입력 칸에 돌려줍니다.
      if (e.shift) { this.updateSuggest(cx); return this.passArrows(); }
      // @ · / 목록이 열려 있으면 Enter 는 고른 항목을 넣습니다.
      if (this.suggest?.items?.length && this.acceptSuggest(cx)) return;
      this.submit(cx, null, Boolean(e.secondary));
    });
    // HERDR 한국어 판: 입력 칸의 @(파일 · 폴더) · /(명령 · 스킬) 목록입니다: { mode, start, end, items, at }.
    this.suggest = null;
    this.suggestScroll = ScrollHandle.new();
    this.input.on("change", (_e, cx) => { this.updateSuggest(cx); this.passArrows(); this.persistDraft(); });
    // 글이 아닌 붙여 넣기는 첨부로 붙입니다. 스크린샷 · 그림 파일은 그림으로, 그 밖의 복사한 파일 · 폴더는 경로로 보냅니다.
    this.images = [];
    this.files = [];
    // 입력 칸 아래 상태 줄의 값입니다. 생각 수준 이름, 문맥 사용량 {percent, used, max}, 돌고 있는 작업 목록입니다.
    this.effortLabel = null;
    this.ctx = null;
    this.tasks = [];
    // HERDR 한국어 판: 작업 목록은 작업이 있으면 펼쳐 보이고, 입력 아래 칩으로 접습니다. 작업이 모두 끝나면 다시 펼침으로 돌아갑니다.
    this.tasksFolded = false;
    // HERDR 한국어 판: 최신 계획(Claude TodoWrite · Codex turn/plan/updated · Antigravity plan)입니다: [{ text, status }]. 끝나지 않은 단계가 있으면 입력 칸 위에 고정합니다.
    this.planSteps = [];
    this.planFolded = false;
    // HERDR 한국어 판: 한도에 걸려 멈춘 턴을 이어 할 시각(ms)입니다. 입력 아래 칩을 누르면 취소합니다.
    this.continueAt = null;
    // HERDR 한국어 판: 보내기 대기열입니다: [{ id, text, images, files }]. 턴이 끝나면 맨 앞 것부터 하나씩 보냅니다.
    // 턴이 오류로 끝나면 멈추고(queuePaused), 이어 보내기를 눌러야 다시 보냅니다.
    this.queue = [];
    this.queueSeq = 0;
    this.queuePaused = false;
    this.input.on("paste_other", (_e, cx) => this.paste(cx));
    // HERDR 한국어 판: 통째로 표인 붙여 넣기는 글로 넣지 않고 paste_other 로 받아 표 칩으로 넣습니다(옛 앱에는 이 메서드가 없음).
    this.input.paste_tables?.(true);
    // 붙인 표입니다: 칩 id → { rows, md }. 입력 칸에는 칩(토큰)만 있고, 보낼 때 그 자리를 마크다운 표로 바꿉니다(composed).
    this.tables = new Map();
    this.tableSeq = 0;
    this.tableShown = null;
    this.tableHover = null;
    this.inputFocused = true;
    this.input.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });
    // HERDR 한국어 판: 한도가 풀리기를 기다리던 대화는 뒤 탭에서도 뜹니다(src/window.rs 의 load_waiting_chats). 그때는 보고 있는 창의 키보드를 가져가지 않습니다.
    // 사람이 고른 계정으로 옮기려고 뒤 탭에서 뜬 대화도 같습니다.
    const kept = saved(this.pane);
    const waiting = Boolean(kept?.continueAt) || (kept?.kind === "claude" && shouldMove("claude", kept.account, kept.accountAt));
    const focus = () => { if (!waiting || this.onScreen()) this.input.focus(); };
    focus();
    cx.timer.after(400, focus);
    this.scroll = ScrollHandle.new();
    this.handle = cx.focus_handle();
    this.title = this.chat.name;
    this.shownTitle = null;
    if (checking()) return;
    this.restoreDraft();
    // 프로세스는 이 컴퓨터에서만 띄웁니다. 원격 머신의 스페이스에서는 시작하지 않습니다.
    if (space?.machine) {
      this.notice("Chat tabs run on this computer only. Open one in a local space.", "error");
      this.started = true;
      this.remote = true;
      return;
    }
    // HERDR 한국어 판: 되살아난 창(앱 다시 켜기 · 닫은 탭 다시 열기)이면 첫 질문을 다시 보내지 않습니다. begin() 이 새 기록을 남기기 전에 봅니다.
    const had = hadChat(this.pane);
    this.launch(cx, cx => this.begin(cx));
    cx.spawn(async cx => { await this.checkLogin(cx); });
    // 새 탭의 창 정보는 init 다음에 들어올 수 있어, 자기 탭을 잠시 더 찾은 뒤 이름을 달고 첫 질문을 보냅니다.
    cx.spawn(async cx => {
      const listed = () => panes().find(x => x.pane === this.pane);
      for (let i = 0; i < 20 && !(this.tab && (!this.pane || listed())); i++) {
        await cx.sleep(100);
        this.tab = listed()?.tab ?? this.tab ?? mine()?.tab ?? null;
      }
      this.retitle();
      if (p.task) this.firstTask(String(p.task), had, cx);
    });
  }

  // 이 창이 지금 보이는지입니다. 그룹 안에 가려진 대화 창은 탭이 보여도 보이지 않는 창입니다(panes() 의 shown).
  onScreen() {
    const shownTab = spaces().find(s => s.active)?.tabs?.find(x => x.active)?.id ?? null;
    return (!this.tab || this.tab === shownTab) && panes().find(x => x.pane === this.pane)?.shown !== false;
  }

  // 이 창이 쓰던 중계가 돌고 있으면 다시 붙고, 아니면 새로 띄웁니다.
  // 대화 목록에서 연 탭(props.resume)은 그 세션을 이어서 띄웁니다.
  // 대화 목록에서 옆으로 옮긴 창(props.attach)은 옛 창이 쓰던 중계를 넘겨받습니다.
  async begin(cx) {
    const p = props() ?? {};
    // HERDR 한국어 판: 윈도우 앱이 WSL 의 코어를 쓰는 동안은 대화 탭을 띄우지 않습니다.
    // 중계(herdr-chat-host.exe) · 소켓 · 바로 띄우기가 모두 윈도우 쪽 프로그램 · 경로라 WSL 의 폴더 · 에이전트와 맞지 않습니다.
    if (settings().wsl) {
      this.notice("Chat tabs don't work while Herdr uses WSL. Run the agent in a terminal tab instead.", "error");
      this.started = true;
      this.changed(cx);
      return;
    }
    // HERDR 한국어 판: 활동 탭에서 닫힌 대화를 다시 연 탭(props.reveal)은 불러오기가 끝나면 그 답을 보여 줍니다(sheet-side/activity.js 의 openActivity).
    // 막 연 것(1분 안)만 씁니다. 레이아웃 · 닫은 탭 다시 열기로 되살아난 props 는 무시합니다.
    if (p.reveal && Date.now() - (p.reveal.at ?? 0) < 60000 && (p.reveal.stable || p.reveal.check)) {
      this.revealing = { entry: null, stable: p.reveal.stable ?? null, check: p.reveal.check ?? null, nth: p.reveal.nth ?? 0, scrolled: null, until: Date.now() + 20000 };
    }
    const handed = saved(this.pane) ? null : p.attach ?? null;
    // HERDR 한국어 판: 닫은 탭을 다시 열면(같은 창 id) 닫을 때 남긴 정보로 그 대화를 이어 엽니다.
    const info = saved(this.pane) ?? handed ?? takeClosed(this.pane);
    // HERDR 한국어 판: 폰 요청은 이미 적용한 번호 다음부터 봅니다. 앱을 다시 켜도 같은 글이 두 번 들어가지 않습니다(applyRemote).
    this.remoteSeq = info?.remoteSeq ?? 0;
    // 고른 모델 · 권한 모드 · 추론 수준과 제목은 중계가 살아 있든 없든 되살립니다(재부팅하면 중계가 사라집니다).
    const mine = info?.kind === this.chat.kind ? info : null;
    // HERDR 한국어 판: 이어 여는 대화가 아니면, 이 에이전트에 정해 둔 기본 권한 모드로 시작합니다.
    // Antigravity 는 시작한 뒤에야 모드 목록을 받으므로, 그때 목록에 있을 때만 씁니다(antigravity.js).
    const preferred = (shared(DEFAULT_MODES) ?? {})[this.chat.kind];
    if (!mine && preferred !== undefined && (this.chat.kind === "antigravity" || this.chat.modes.some(m => m.value === preferred))) this.chat.mode = preferred;
    // HERDR 한국어 판: 대화 목록에서 연 대화(props.resume)는 그 대화에서 마지막으로 고른 모델 · 모드 · 추론 수준으로 엽니다.
    const last = mine ?? sessionPrefs(this.chat.kind, p.resume ?? null);
    if (last) {
      if (last.model != null) this.chat.model = last.model;
      if (last.mode != null) this.chat.mode = last.mode;
      if (last.effort) this.chat.effortLevel = last.effort;
    }
    if (this.chat.setFinish) this.chat.finish = Boolean(last?.finish ?? shared(FINISH));
    if (mine?.away) this.chat.away = mine.away;
    if (mine?.title) this.title = mine.title;
    // 앱이 꺼지기 직전에 바꾼 이름도 적용합니다. 0.1.41 까지 저장한 탭에는 값이 없어 0 입니다.
    if (mine) this.renamedAt = mine.renamedAt ?? 0;
    this.continueAt = mine?.continueAt ?? null;
    this.cut = mine?.cut ? { agents: new Map(mine.cut.agents), work: new Map(mine.cut.work), hc: mine.cut.hc, moved: mine.cut.moved } : null;
    // 계정을 옮기고 끊긴 목록을 보내기 전에 앱을 껐으면 지금 보냅니다. 한도가 풀리기를 기다리는 중이면 그때 같이 보냅니다.
    this.cutLater = Boolean(this.cut?.moved && !this.continueAt);
    this.forked = mine?.forked ?? null;
    if (mine && await alive(mine.name)) {
      // 금액 누계는 같은 프로세스일 때만 이어 셉니다.
      if (typeof mine.costTotal === "number") this.chat.costTotal = mine.costTotal;
      try {
        await this.chat.attach(cx, info, true);
        if (handed) this.save();
        this.retitle();
        await this.pin(cx);
        return;
      } catch (e) {
        this.notice(`Could not reattach to ${info.name}: ${e?.message ?? e}`, "dim");
      }
    }
    // 이제부터 띄우는 에이전트는 기록에 적힌 이름을 읽습니다(followRename).
    this.bornAt = Date.now();
    if (info) remember(this.pane, null);
    // 예전 판의 Gemini 대화(gemini --acp) 중계는 더 쓰지 않아 끝냅니다. 이 탭은 Antigravity 로 새로 시작합니다.
    if (info?.kind === "gemini" && info.name) endRelay(info.name);
    // 중계가 사라졌으면 저장해 둔 세션을 이어서 띄웁니다. 대화 목록에서 연 탭(props.resume)보다 저장값이 최근입니다.
    const resume = mine?.session ?? p.resume ?? null;
    // HERDR 한국어 판: 대화 목록의 복제(props.fork)는 처음 열 때만 새 대화로 갈라 냅니다. 그 뒤에는 저장된 새 세션을 잇습니다.
    const fork = !mine?.session && Boolean(p.fork);
    if (resume) {
      const copy = fork ? (settings().language === "ko" ? " (복제)" : " (copy)") : "";
      if (fork) this.forked = { title: p.title ? `${p.title}${copy}` : null };
      if (!mine?.title) this.title = `${this.chat.name}: ${short(p.title || resume)}${copy}`;
      this.retitle();
      await this.chat.resume(String(resume), cx, fork, fork ? p.at ?? null : null);
      // HERDR 한국어 판: 저장할 때 일하던 중이었는데 중계가 사라졌으면(재부팅 · 중계 종료) 그 턴은 끊긴 것입니다.
      if (mine?.busy && mine?.session) this.add({ kind: "notice", tone: "dim", text: "This chat's reply stopped while Herdr was closed.", resumeTurn: true });
      this.save();
      await this.pin(cx);
      return;
    }
    await this.chat.start(cx);
  }

  // 불러온 글(마크다운)은 그린 뒤에 해석되어 몇 화면에 걸쳐 높이가 늘어납니다. 그동안 다시 그려 맨 아래에 맞춥니다.
  async pin(cx, ms = 1500) {
    this.follow = true;
    for (const until = Date.now() + ms; Date.now() < until && this.stick;) {
      cx.notify();
      await cx.sleep(100);
    }
    cx.notify();
  }

  // tab.new {mod: "chat", props: {agent, task}} 로 열면 준비되는 대로 첫 질문을 보냅니다.
  firstTask(task, had, cx) {
    if (!claimFirst(this.pane, this.tab, task, had)) return;
    cx.spawn(async cx => {
      while (!this.started) await cx.sleep(200);
      this.input.set_value(task);
      this.submit(cx);
    });
  }

  // 앱을 끄는 중이면 소켓만 닫고(다시 켤 때 다시 붙습니다), 탭 · 창을 닫았으면 중계를 끝냅니다.
  // 대화 목록에서 다른 창 옆으로 옮기는 창이면 소켓만 닫습니다(새 창이 중계를 넘겨받습니다).
  async close() {
    if (this.panel) return;
    this.closed = true;
    // HERDR 한국어 판: 도는 중에 닫으면 턴 기록이 남지 않으므로, 띄운 맡김을 먼저 둡니다.
    if (this.busy) this.tellLaunches();
    // 닫히는 대화의 하위 에이전트는 에이전트 목록에서 뺍니다.
    const subs = { ...(shared(SUBAGENTS) ?? {}) };
    if (this.subagentsAt && subs[this.subagentsAt]) {
      delete subs[this.subagentsAt];
      setShared(SUBAGENTS, subs);
    }
    if (this.subWanted?.size) removeFile(`${appHome()}/data/phone/sub-${this.pane}.json`).catch(() => {});
    if (this.pane && quitting()) {
      this.chat.detach();
      return;
    }
    if (moving(this.pane)) {
      this.chat.detach();
      moved(this.pane);
    } else {
      // HERDR 한국어 판: 닫은 탭 다시 열기로 이어 열 수 있게 마지막 정보를 남깁니다(중계는 끝나므로 세션으로 이어 엽니다).
      rememberClosed(this.pane, saved(this.pane));
      this.chat.end();
    }
    remember(this.pane, null);
    // HERDR 한국어 판: 폰에서 보기용 상태(chat.live)에서 이 창을 뺍니다.
    const live = { ...(shared("chat.live") ?? {}) };
    if (this.pane in live) { delete live[this.pane]; setShared("chat.live", live); }
    this.retitleRest();
  }

  // 창이 닫히면 같은 탭에 남은 대화 창 이름을 이어 탭 이름으로 씁니다.
  retitleRest() {
    if (!this.tab) return;
    const rest = panes().filter(x => x.tab === this.tab && x.mod === "chat" && x.pane !== this.pane && x.name);
    if (rest.length) run("tab.rename", { id: this.tab, name: rest.map(x => x.name).join(" | ") });
  }

  // 어댑터 일을 비동기 문맥(cx.sleep 이 있는 cx)에서 돌리고, 실패는 대화에 적습니다.
  launch(cx, work) {
    cx.spawn(async cx => {
      try {
        await work(cx);
      } catch (e) {
        this.notice(String(e?.message ?? e), "error");
        this.started = true;
        this.busy = false;
      }
      cx.notify();
    });
  }

  // 다시 켤 때 다시 붙을 수 있게 중계 · 모델 · 모드 · 제목을 창 id 와 함께 둡니다.
  save() {
    const kept = this.chat.saved();
    const info = kept ? { ...kept, title: this.title, renamedAt: this.renamedAt, busy: this.busy } : null;
    // HERDR 한국어 판: 앱을 다시 켜고 붙은 대화의 saved() 에는 앞서 저장한 값이 통째로 들어 있어, 이 셋은 지금 값으로 바꾸고 없으면 지웁니다.
    // 남겨 두면 이미 지난 이어 할 시각(continueAt)이 앱을 켤 때마다 되살아나, 이어 하라는 글을 또 보냅니다.
    for (const key of info ? ["continueAt", "remoteSeq", "forked"] : []) {
      if (this[key]) info[key] = this[key];
      else delete info[key];
    }
    // 한도가 풀리기를 기다리는 사이 앱을 다시 켜도, 이어 할 때 끊긴 일을 같이 적게 둡니다(cutText).
    if (info) {
      delete info.cut;
      if (this.cut) info.cut = { agents: [...this.cut.agents], work: [...this.cut.work], hc: this.cut.hc, moved: this.cut.moved };
    }
    remember(this.pane, info);
    // 중계 없이 띄운 대화는 info 가 없습니다. 목록이 Herdr 로 연 대화로 알아보게(relay.js 의 openedChats) 그때도 남깁니다.
    const session = info?.session ?? this.chat.session ?? this.chat.thread, from = info ?? { model: this.chat.model, mode: this.chat.mode, effort: this.chat.effortLevel, finish: this.chat.finish };
    if (session) rememberPrefs(this.chat.kind, session, { model: from.model ?? null, mode: from.mode ?? null, effort: from.effort ?? null, ...(this.chat.setFinish ? { finish: Boolean(from.finish) } : {}) });
  }

  // ---- 어댑터가 부르는 것 ----

  add(entry) {
    entry.key = ++this.keys;
    this.entries.push(entry);
    // HERDR 한국어 판: 도는 턴에 생긴 항목을 턴 기록용으로 모읍니다(사용자 글은 보낸 곳에서 따로 붙임).
    // began 은 생긴 때입니다. 띄운 맡김을 세션과 시각으로 이을 때 씁니다(turnlog.js 의 launchesIn).
    // 도는 대화에 다시 붙었으면(열린 턴 없음) 처음 5초에 오는 것은 지난 항목이라 두지 않고, 그 뒤에 생긴 것만 답니다.
    if (entry.kind !== "user") {
      if (this.turn || (this.busy && this.started && Date.now() - (this.startedAt ?? Infinity) > 5000)) entry.began ??= Date.now();
      this.turn?.items.push(entry);
    }
    return entry;
  }

  // HERDR 한국어 판: 지금(방금 끝난) 턴의 사용자 글과 항목입니다. 턴을 열지 못한 경우(다시 붙은 대화)는 마지막 사용자 글부터입니다.
  turnParts() {
    if (this.turn) return this.turn;
    let i = this.entries.length - 1;
    while (i >= 0 && !asksTurn(this.entries[i])) i--;
    const after = this.entries.slice(i + 1), user = e => e.kind === "user";
    return { users: [...(i >= 0 ? [this.entries[i]] : []), ...after.filter(user)], items: after.filter(e => !user(e)) };
  }

  // HERDR 한국어 판: 턴 기록(turnlog.js)용으로 새 턴을 엽니다. user 는 그 턴을 시작한 사용자 글입니다.
  // 모델 · 추론 수준은 시작할 때 값으로 둡니다(턴 중에 바꾼 값은 다음 턴 것). 에이전트가 실제로 돈 모델을 알리면(turnModel) 그 값을 씁니다.
  // 보낸 글로 여는 턴(submit · received)은 남아 있던 미룬 글을 버립니다(쉬는 동안 남은 글은 에이전트가 처리하지 않은 것).
  beginTurn(users = [], fresh = false) {
    if (fresh) this.deferredUsers = [];
    this.haltedAt = null;
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    // starters: 이 턴을 시작한 글 수(그 뒤 users 는 턴 중에 보탠 글), waits: 승인 · 질문 카드가 떠 있던 구간들(겹친 곳은 한 번만 셈).
    this.turn = { id, users: [...users], items: [], model: this.modelId(), effort: this.chat.shownEffort ?? this.chat.effortLevel ?? null, actual: null,
      starters: users.length, start: Date.now(), waits: [], picked: this.picked() };
    // 앞 턴에 넣으려던 알림이 새 턴을 열었으면 그 턴의 질문입니다(asksTurn).
    for (const u of users) { u.turnId ??= id; if (u.into) u.into = false; }
  }

  // HERDR 한국어 판: 에이전트가 이 턴에 실제로 쓴 모델을 알렸습니다(Claude 의 응답 모델, Codex 의 모델 바꿈 알림).
  turnModel(id) {
    if (this.turn && id) this.turn.actual = id;
  }

  // HERDR 한국어 판: 이 턴에 승인 · 질문 카드가 떠 있던 시간(ms, 겹친 구간은 한 번)입니다.
  turnWait(turn) {
    return waitedMs(turn);
  }

  // HERDR 한국어 판: 일하는 중에 보탠 글을 에이전트가 보내지 않았습니다(그림을 받지 않는 Antigravity 세션에 그림만). 그 글은 이 턴의 글에서 뺍니다.
  unsent() {
    if (this.turn && this.turn.users.length > (this.turn.starters ?? 1)) this.turn.users.pop();
  }

  // HERDR 한국어 판: 승인 · 질문 카드가 떠 있던 구간을 이 턴의 기다린 시간으로 모읍니다(걸린 시간에서 뺌).
  // 카드 둘이 함께 떠 있던 구간은 한 번만 세고(waitedMs), 앞 턴에 열린 카드는 이 턴이 시작한 뒤만 셉니다.
  waited(at) {
    if (this.turn && typeof at === "number") this.turn.waits.push([Math.max(at, this.turn.start ?? at), Date.now()]);
  }

  // HERDR 한국어 판: 이미 남긴 턴의 끝 상태가 늦게 알려졌습니다(Codex 가 하위 에이전트를 띄운 턴의 진짜 끝).
  // agentTurn 은 에이전트의 턴 id 이고, 그 턴을 남긴 기록 id(logTurn 의 agentTurns)로 한 줄 덧붙입니다.
  amendTurn(end, agentTurn) {
    const id = this.agentTurns?.get(agentTurn);
    if (!id || !END.includes(end) || checking() || shared(TURNLOG_OFF)) return;
    appendRecord({ v: 2, event: "amend", at: new Date().toISOString(), turn: id, end }).then(() => refreshRanking().catch(() => {}), () => {});
  }

  notice(text, tone = "dim") {
    return this.add({ kind: "notice", text, tone });
  }

  // HERDR 한국어 판: 대화를 요약(압축)하기 시작했거나 끝났습니다(end: done · stopped · failed).
  // 긴 대화는 몇 분씩 답이 없으므로, 그동안 맨 아래 줄에 요약 중이라고 지난 시간과 함께 보입니다(compactSince).
  // Claude 는 요약하는 동안 시작 신호를 30초마다 다시 보내므로, 처음 받은 시각을 그대로 둡니다.
  compacting(on, end = null, error = null) {
    this.compactSince = on ? this.compactSince ?? Date.now() : null;
    if (end === "stopped") this.notice("Stopped before the compaction finished. Your next message starts it over.", "dim");
    else if (end === "failed") this.notice(translate("Could not compact the conversation: {}").replace("{}", () => String(error ?? "")), "error");
  }

  // 요약을 마쳤습니다. ms 는 에이전트가 알려 준 걸린 시간입니다.
  compacted(ms) {
    this.compactSince = null;
    this.notice(typeof ms === "number" ? translate("Compacted the conversation in {}").replace("{}", clock(ms)) : "Compacted the conversation", "dim");
  }

  // 이 대화의 사본을 터미널에서 여는 명령입니다(sessions.js). 창 제목 "Claude: <이름>" 에서 이름만 넘깁니다.
  terminalCopy() {
    const head = `${this.chat.name}: `;
    return terminalArgv(this.chat.kind, this.chat.session ?? this.chat.thread, this.title.startsWith(head) ? this.title.slice(head.length) : null);
  }

  ready() {
    this.started = true;
    this.startedAt ??= Date.now();
  }

  // 세션을 여는 중입니다(Antigravity). ready 가 올 때까지 입력을 받지 않습니다.
  loading() {
    this.started = false;
  }

  // 중계가 바뀌었습니다(새로 띄움 · 모델 · 모드 · 끝남).
  relayed() {
    this.save();
  }

  // 중계에 붙었습니다. 일하는 중이면 끝날 때까지 작업 중으로 둡니다.
  attached(working) {
    if (working) this.busy = true;
  }

  // 다른 에이전트가 hc send 로 이 대화에 넣은 글입니다.
  received(text) {
    const e = this.add({ kind: "user", text });
    if (!this.busy) this.beginTurn([e], true);
    else this.turn?.users.push(e);
    this.busy = true;
    this.follow = true;
    if (this.title === this.chat.name) {
      this.title = `${this.chat.name}: ${short(envelope(text)?.text ?? text)}`;
      this.save();
    }
  }

  // 답이 안 온 승인 요청 · 질문은 턴이 끝나면 닫습니다.
  settle() {
    for (const e of this.entries) {
      if (e.ask && !e.ask.picked) { e.ask.picked = "expired"; this.waited(e.ask.at); }
      if (e.form && !e.form.done) { e.form.done = "expired"; this.waited(e.form.at); }
    }
  }

  // 일하는 중에 보낸 글이 다음 턴으로 넘어가 새 턴이 시작됐습니다.
  working() {
    // HERDR 한국어 판: 턴 기록용으로, 열린 턴이 없으면 새 턴을 엽니다(보낸 글로 이미 연 턴은 그대로).
    // 미뤄 둔 글(앞 턴이 끝난 뒤 받은 글)의 첫 글이 이 턴을 시작한 글입니다.
    if (!this.turn) this.beginTurn((this.deferredUsers ?? []).splice(0, 1));
    this.moreAt = null;
    this.chainedQueue = Boolean(this.chat.chained && this.queue.length);
    this.busy = true;
    this.follow = true;
  }

  // HERDR 한국어 판: 모델을 부르지 않은 빈 턴이 끝났습니다(claude.js 의 finish). 턴으로 세거나 알리지 않고, 그 턴에 넘긴 글은 다음 턴으로 돌려놓습니다.
  idle() {
    // 보낸 글을 아직 넘기는 중이면(멈춘 대화를 이어 여는 사이 등) 그 글의 턴이 곧 시작되므로, 일하는 중으로 둡니다.
    if (this.sending) return;
    if (this.turn?.users.length) (this.deferredUsers ??= []).unshift(...this.turn.users);
    this.turn = null;
    this.busy = false;
  }

  // 질문 도구(AskUserQuestion)의 질문을 양식으로 받습니다. answer 에 {질문 글: 답} 또는 null(건너뜀)을 넘깁니다.
  question(tool, questions, answer) {
    tool.form = {
      answer,
      done: null,
      at: Date.now(),
      questions: questions.map(q => {
        const kind = q.kind ?? "choice";
        const value = kind === "number" ? String(q.defaultValue ?? q.min ?? 0) : "";
        const placeholder = kind === "choice" ? "Type your own answer" : q.placeholder ?? "";
        return { ...q, kind, picked: [], other: false, state: InputState.new({ placeholder, value }) };
      }),
    };
    tool.open = true;
    this.follow = true;
    this.attention("ask");
  }

  ask(tool, choices, reason, label, answer) {
    // HERDR 한국어 판: 거부하며 다음에 할 일을 쓰는 칸입니다. Enter 로 거부와 함께 보냅니다.
    // 그리는 중에는 InputState 를 만들 수 없어(그리기가 실패해 승인 단추가 안 보임) 여기서 만듭니다.
    const why = InputState.new({ placeholder: `Or tell ${this.chat.name} what to do instead…` });
    why.on("submit", (_ev, cx) => { const said = String(why.value() ?? "").trim(); if (said) this.answer(tool, "deny", cx, said); });
    tool.ask = { choices, reason, label, answer, picked: null, why, at: Date.now() };
    tool.open = true;
    this.follow = true;
    this.attention("ask");
  }

  effort(label) {
    this.effortLabel = label;
  }

  context(usage) {
    this.ctx = usage;
  }

  // 작업(백그라운드 명령 · 하위 에이전트)이 시작 · 끝났습니다. 같은 작업이 두 번 와도 하나로 둡니다.
  taskStarted(task) {
    this.cut?.agents.delete(task.id);
    const known = this.tasks.find(x => x.id === task.id);
    if (!known) return void this.tasks.push({ started: Date.now(), ...task });
    // HERDR 한국어 판: 뒤에서 도는 작업은 전체 목록(backgroundTasks)이 시작 알림보다 먼저 옵니다. 목록에 없던 칸을 시작 알림으로 채웁니다.
    known.agent ??= task.agent;
    known.owned ||= task.owned;
  }

  // HERDR 한국어 판: 3초 넘게 도는 명령을 작업 줄(걸린 시간 · 중지)에 둡니다. Claude 는 스스로 알리고(claude.js 의 task_started),
  // Codex · Antigravity 는 도구 항목이 끝날 때까지 도는 중으로만 알려 여기서 봅니다. 1초마다 부르고, 바뀐 것이 있으면 true 입니다.
  // 명령 하나만 멈추는 길이 없어 background 를 두지 않습니다(중지를 누르면 턴을 멈춤). 허용을 기다리는 명령은 아직 도는 것이 아닙니다.
  watchCommands() {
    if (this.chat.kind === "claude") return false;
    const on = new Set();
    let changed = false;
    // 백그라운드로 돌린 명령은 그 뒤 항목에 밀려 있을 수 있어 끝에서 300개까지 봅니다.
    if (this.busy) for (const e of this.entries.slice(-300)) {
      if (e.kind !== "tool" || e.verb !== "Run" || e.status !== "running" || (e.ask && !e.ask.picked)) continue;
      e.since ??= Date.now();
      if (Date.now() - e.since < 3000) continue;
      const id = `run-${e.key}`;
      on.add(id);
      if (this.tasks.some(x => x.id === id)) continue;
      this.taskStarted({ id, kind: "local_bash", description: e.target, started: e.since });
      changed = true;
    }
    for (const x of this.tasks) if (String(x.id).startsWith("run-") && !on.has(x.id)) { this.taskEnded(x.id); changed = true; }
    return changed;
  }

  // HERDR 한국어 판: 하위 에이전트가 한도에 걸려 멈췄습니다. 이름을 작업 목록에서 찾으므로 taskEnded 보다 먼저 부릅니다.
  // 턴 중에 적은 것은 turnCut 에도 둡니다. 에이전트가 그 알림을 다음 턴에야 받을 수 있어서, 이 턴이 잘 끝나도 지우지 않습니다(done).
  taskLimited(id) {
    const x = this.tasks.find(x => x.id === id);
    if (x && x.kind !== "local_agent") return;
    this.workCut({ id, name: x?.description || x?.agent });
    if (this.busy) (this.turnCut ??= new Set()).add(id);
  }

  taskEnded(id) {
    this.tasks = this.tasks.filter(x => x.id !== id);
    if (!this.tasks.length) this.tasksFolded = false;
  }

  // 돌고 있는 백그라운드 작업의 전체 목록입니다. 목록에 없는 백그라운드 작업은 끝난 것으로 봅니다.
  backgroundTasks(list) {
    const ids = new Set(list.map(x => x.id));
    this.tasks = this.tasks.filter(x => !x.background || ids.has(x.id));
    for (const x of list) this.taskStarted({ ...x, background: true });
    // HERDR 한국어 판: 앞에서 돌다 백그라운드로 넘어간 작업도 백그라운드로 표시합니다(따로 중지할 수 있게).
    for (const x of this.tasks) if (ids.has(x.id)) x.background = true;
    if (!this.tasks.length) this.tasksFolded = false;
  }

  // 턴이 끝났습니다. stats 는 그 턴만의 { ms(걸린 시간), input · output(토큰), cost(달러) } 이고, 없는 값은 빠집니다.
  done(stats) {
    this.busy = false;
    // HERDR 한국어 판: 끝난 턴의 토큰 · 금액을 날짜 · 모델별 사용량 통계에 더합니다(stats.js). 요청이 시작도 못 한 턴({ end } 만 있음)은 빼고 셉니다.
    const ran = stats && typeof stats === "object" && ["ms", "input", "output"].some(k => typeof stats[k] === "number");
    if (ran) recordTurn(this.chat.kind, this.chat.modelLabel ?? this.chat.model, stats);
    const turnCut = this.turnCut;
    this.turnCut = null;
    // 모델이 답했으면 이 계정은 풀린 것이고(시각보다 먼저 풀렸거나 크레딧을 추가함), 이 대화도 더 기다리지 않습니다.
    if (ran && stats.end === "ok" && stats.output > 0) {
      clearLimited(this.chat.kind, this.chat.account ?? null, this.turn?.picked ?? this.picked(), this.turn?.start ?? 0);
      this.continueAt = null;
      // 이 턴 앞에 한도에 걸린 하위 에이전트는 에이전트가 그 알림을 받고 턴을 마친 것이라 지웁니다. 이 턴에 걸린 것은 다음 턴까지 둡니다(taskLimited).
      const late = [...(this.cut?.agents ?? [])].filter(([id]) => turnCut?.has(id));
      // 계정을 옮기며 끊긴 목록(moved)이 남아 있으면, 그 목록을 보내기 전에 대기열이나 사용자의 글이 먼저 답을 받은 것입니다. 이어서 보냅니다.
      if (this.cut?.moved) this.cutLater = true;
      else this.cut = late.length ? { agents: new Map(late), work: new Map(), hc: [] } : null;
    }
    // HERDR 한국어 판: 턴 기록(turnlog.js)에 한 줄을 남깁니다. Claude · Codex · Antigravity 모두 같은 모양입니다.
    // HERDR 한국어 판: 이 턴의 마지막 항목 뒤에 보낸 글은 이 턴이 처리하지 못한 것이라 다음 턴(working)으로 넘깁니다(Claude · Codex 가 다음 턴으로 보냄).
    const turn = this.turn;
    if (turn) {
      // 어댑터가 끝나며 붙인 알림(멈춤 · 오류 · 한도)은 에이전트가 처리한 항목이 아니라 빼고 봅니다.
      const last = turn.items.filter(e => e.kind !== "notice").reduce((m, e) => Math.max(m, e.key ?? 0), 0);
      const late = turn.users.filter((u, i) => i > 0 && (u.key ?? 0) > last);
      if (late.length) {
        turn.users = turn.users.filter(u => !late.includes(u));
        (this.deferredUsers ??= []).push(...late);
        this.deferredAt = Date.now();
      }
    }
    // HERDR 한국어 판: 어댑터가 턴을 시작하지 못했다고 알린 오류(started: false)는 모델의 실패가 아니라 턴 기록에 남기지 않습니다.
    if (stats && typeof stats === "object" && stats.started !== false) this.logTurn(stats);
    this.turn = null;
    // 턴 안에서 돈 작업(하위 에이전트 등)은 턴과 함께 끝납니다. 백그라운드 작업만 남깁니다.
    this.tasks = this.tasks.filter(x => x.background);
    const parts = typeof stats === "string" ? [stats].filter(Boolean) : turnParts(stats);
    this.pauseAfterError();
    // HERDR 한국어 판: 이 턴에 바뀐 파일 수와 더하고 뺀 줄 수를 붙입니다.
    const changed = turnChanges(this.entries);
    if (changed) parts.push(changed);
    // 파일을 바꾼 턴이면 요약 끝에 "검토"(변경 사항 검토 탭, diff 줄 메모)를 붙입니다.
    if (parts.length) this.add({ kind: "notice", tone: "meta", parts, review: Boolean(changed) });
    // HERDR 한국어 판: 곧 이어질 턴(codex.js 의 more)은 끝난 것이 아니라 알리지 않습니다.
    if (stats?.more) this.moreAt = Date.now();
    else this.attention("done");
  }

  // HERDR 한국어 판: 턴이 오류로 끝났으면 대기열을 멈춥니다(이어 보내기를 눌러야 다시 보냄).
  pauseAfterError() {
    if (!this.queue.length) return;
    for (let i = this.entries.length - 1; i >= 0 && !asksTurn(this.entries[i]); i--) {
      if (this.entries[i].kind === "notice" && this.entries[i].tone === "error") { this.queuePaused = true; break; }
    }
  }

  // HERDR 한국어 판: 지금 쓰는 정확한 모델 id 입니다(Claude 는 claude 가 알린 실제 모델, 없으면 고른 값).
  modelId() {
    const c = this.chat;
    return c.activeModel ?? c.models?.find(m => m.value === c.model)?.resolved ?? c.model ?? null;
  }

  // HERDR 한국어 판: 끝난 턴 하나를 턴 기록에 남깁니다. 글은 남기지 않고 모델 · 토큰 · 시간 · 끝난 상태 · 성능 축 신호만 남깁니다.
  // 그 턴에 실제로 보낸 사용자 글과 그 턴에 생긴 항목으로 셉니다(beginTurn). 턴을 열지 못한 경우(다시 붙은 대화)는 마지막 사용자 글부터 셉니다.
  // 저장에 실패하면 공유 값 chat.turnlog-error 에 남겨 왼쪽 메뉴 모델 탭이 알립니다. 저장하면 순위를 다시 매깁니다.
  logTurn(stats) {
    if (checking()) return;
    this.tellLaunches();
    if (shared(TURNLOG_OFF)) return;
    const turn = this.turn, { users, items } = this.turnParts();
    const signals = signalsOf(users, items);
    // HERDR 한국어 판: 훅이 없는 대화 탭은 결과를 받은 맡김보다 적은 줄이 적으면, 그 수가 늘었을 때 한 번만 알립니다(멈춘 턴은 빼고).
    // 이 창에서 처음 남기는 턴 앞의 항목(다시 연 지난 대화)은 기준으로 빼, 이 창에서 생긴 맡김만 셉니다(Claude 훅의 since 와 같음).
    if (this.chat.kind !== "claude" && stats.end !== "stopped") {
      const all = delegationTally(this.entries);
      this.tallyBase ??= delegationTally(this.entries.filter(e => !(items ?? []).includes(e)));
      const received = all.received - this.tallyBase.received, logged = all.logged - this.tallyBase.logged;
      if (received > logged && received > (this.unloggedAt ?? 0)) {
        this.unloggedAt = received;
        this.unloggedText = unloggedNote(received, logged);
      }
    }
    // HERDR 한국어 판: 이 턴에 적은 맡긴 결과 줄을 못 읽으면 바로 고치라고 알립니다(세 회사 모두, 같은 줄은 한 번만).
    if (stats.end !== "stopped") {
      unreadableNote(items, this.modelId(), this.toldLines ??= new Set()).then(note => {
        if (note) this.unloggedText = [this.unloggedText, note].filter(Boolean).join("\n\n");
      }, () => {});
    }
    // HERDR 한국어 판: 이 턴에 띄운 맡김(hc run · codex exec · claude -p)입니다. 재어 둔 사용량(measure.js)과 시각 · 폴더로 잇습니다.
    // 다시 붙은 턴의 지난 항목은 띄운 때를 모르므로, 앱을 끄거나 탭을 옮기기 전에 공유 값에 둔 것이 있으면 그것을 씁니다.
    const found = launchesIn(items, this.folder), known = new Set(found.map(l => l.id)), kept = launching().filter(l => !known.has(l.id));
    const launches = found.map(l => {
      const i = l.id ? -1 : kept.findIndex(k => k.kind === l.kind && k.name === l.name);
      return i < 0 ? l : kept.splice(i, 1)[0];
    });
    const n = v => (typeof v === "number" ? v : null);
    const id = turn?.id ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    for (const u of users) u.turnId ??= id;
    // 에이전트의 턴 id → 기록 id 입니다. 늦게 알려진 끝 상태(amendTurn)를 그 턴에만 붙입니다. 최근 20개만 둡니다.
    if (stats.agentTurn) {
      this.agentTurns ??= new Map();
      this.agentTurns.set(stats.agentTurn, id);
      if (this.agentTurns.size > 20) this.agentTurns.delete(this.agentTurns.keys().next().value);
    }
    appendRecord({
      // v3: 맡김 수(signals.delegated)를 실제로 에이전트를 띄운 hc run · Agent 도구만 셈(turnlog.js 의 launchesAgent).
      v: 3, id, at: new Date().toISOString(), kind: this.chat.kind,
      model: cleanModel(turn?.actual ?? turn?.model ?? this.modelId()) ?? "unknown",
      effort: turn ? turn.effort : this.chat.shownEffort ?? this.chat.effortLevel ?? null,
      tokens: {
        input: n(stats.input), uncached: n(stats.uncached), cacheRead: n(stats.cacheRead), cacheWrite: n(stats.cacheWrite),
        cacheWrite1h: n(stats.cacheWrite1h), output: n(stats.output), reasoning: n(stats.reasoning),
      },
      ms: n(stats.ms), wait: this.turnWait(turn), end: END.includes(stats.end) ? stats.end : "ok", axis: axisOf(signals), signals,
      ...(launches.length ? { launches } : {}),
    }).then(() => {
      // 턴 기록에 저장했으므로 공유 값에서 뺍니다.
      const saved = new Set(launches.map(l => l.id).filter(Boolean)), rest = launching().filter(l => !saved.has(l.id));
      if (rest.length !== launching().length) setShared(LAUNCHING, rest);
      if (shared(TURNLOG_ERROR)) setShared(TURNLOG_ERROR, null);
      refreshRanking().catch(() => {});
    }, e => setShared(TURNLOG_ERROR, { at: Date.now(), message: String(e?.message ?? e) }));
  }

  exited(errors, cx) {
    // HERDR 한국어 판: 일하는 중에 프로세스가 끝났으면 그 턴을 끊김(exited)으로 남깁니다.
    // 다시 붙은 대화처럼 열린 턴이 없어도 일하던 중이면 남깁니다(logTurn 이 마지막 사용자 글부터 셈).
    if (this.busy) this.logTurn({ end: "exited" });
    this.turn = null;
    this.busy = false;
    this.started = true;
    this.tasks = [];
    this.settle();
    const last = errors.split("\n").slice(-12).join("\n").trim();
    if (last) this.add({ kind: "notice", text: last, tone: "error", raw: true });
    else this.notice(`${this.chat.name} stopped`, "dim");
    this.changed(cx);
  }

  // 스트리밍 줄마다 그리지 않고 40ms 에 한 번 그립니다.
  changed(cx) {
    this.retitle();
    if (this.queued) return;
    this.queued = true;
    cx.timer.after(40, cx => {
      this.queued = false;
      cx.notify();
    });
  }

  // ---- 사람이 하는 것 ----

  // 일하는 중에도 보냅니다. Claude 는 그 턴에 넣거나 끝난 뒤 새 턴으로, Codex 는 turn/steer 로 그 턴에 넣습니다.
  submit(cx, given = null, steer = false, aim = typeof given === "string" || given?.note || fromAgent(given?.text) ? null : "user") {
    // given 은 입력 칸 대신 보낼 글(한도 풀린 뒤 이어 하기) 또는 대기열 항목입니다. 그때는 쓰던 글 · 첨부를 건드리지 않습니다.
    const item = given && typeof given === "object" ? given : null;
    // HERDR 한국어 판: 일하는 중에 넣는 맡긴 일의 알림 · 다른 대화의 글입니다. 사람이 보낸 것이 아니라 보던 자리 · 열린 메뉴를 그대로 둡니다.
    const note = Boolean(item?.note) && this.busy;
    if (!note) this.recallAt = null;
    // HERDR 한국어 판: 탭으로 나눈 표(엑셀 · 표 미리보기에서 복사한 칸)는 마크다운 표로 보내, 말풍선에도 표로 보입니다(tsvtable.js).
    const text = item?.note ? item.text : tsvTables(item ? item.text : given ?? this.composed());
    const images = item ? item.images ?? [] : given ? [] : this.images;
    const files = item ? item.files ?? [] : given ? [] : this.files;
    if ((!text && !images.length && !files.length) || !this.started || this.remote) return;
    // HERDR 한국어 판: 로그인 전에는 보내지 않습니다(입력 칸 위 로그인 안내). 쓴 글은 입력 칸에 그대로 둡니다.
    if (this.loginNeeded) {
      if (given) this.notice("Not sent because you aren't logged in. Log in first.", "error");
      return;
    }
    // HERDR 한국어 판: 활동에서 연 답을 보다가 보내면 전체 대화로 돌아가, 보낸 질문과 새 답이 보이게 합니다.
    if (this.revealing && !note) {
      this.revealing = null;
      this.follow = true;
      this.stick = true;
    }
    if (!given) {
      this.input.set_value("");
      this.images = [];
      this.files = [];
      this.tables.clear();
      this.tableShown = null;
      this.tableHover = null;
    }
    // 일하는 중에 Enter 로 보낸 글은 대기열에 넣습니다(⌘Enter 는 지금 턴에 보탬).
    // HERDR 한국어 판: 계정을 옮기는 중에 보낸 글도 대기열에 둡니다. 옮기면서 화면을 비우고 다시 열어, 바로 보내면 그 글이 사라집니다.
    if (!given && ((this.busy && !steer) || this.switching)) {
      this.queue.push({ id: ++this.queueSeq, text, images, files });
      cx.notify();
      return;
    }
    const asked = this.add({ kind: "user", text, images: images.map(i => i.path), files, ...(note ? { into: true } : {}) });
    const rewinds = this.rewinds;
    // HERDR 한국어 판: 턴 기록용으로, 쉬고 있었으면 새 턴을 열고 일하는 중이면 지금 턴에 보탠 글로 둡니다.
    if (!this.busy) this.beginTurn([asked], true);
    else this.turn?.users.push(asked);
    // HERDR 한국어 판: 새 턴을 열 때 작업 폴더 체크포인트를 찍어 이 질문에 붙입니다(되감기의 파일 되돌리기). 일하는 턴에 보태는 글은 찍지 않습니다.
    const checkpoint = !this.busy && this.canRewind();
    this.busy = true;
    if (!note) {
      this.follow = true;
      this.menu = null;
    }
    this.tab = panes().find(x => x.pane === this.pane)?.tab ?? mine()?.tab ?? this.tab;
    if (this.title === this.chat.name && text) {
      this.title = `${this.chat.name}: ${short(text)}`;
      this.save();
    }
    this.sending = (this.sending ?? 0) + 1;
    this.launch(cx, async cx => {
      try {
        if (checkpoint) asked.checkpoint = await capture(this.folder, this.chat.session ?? this.chat.thread ?? this.pane ?? "chat").catch(() => null);
        // HERDR 한국어 판: 알림은 지금 턴에만 넣습니다. 에이전트가 받지 않았으면(false) 대기열로 돌려놓습니다(그사이 되감았으면 버림).
        if (await this.chat.send(text, cx, images, files, note, aim) === false && rewinds === this.rewinds) this.putBack(item, asked);
      } finally {
        this.sending--;
      }
    });
    this.retitle();
    cx.notify();
  }

  paste(cx) {
    // HERDR 한국어 판: 스프레드시트 · 표 미리보기에서 복사한 표는 입력 칸에 표 칩으로 넣습니다.
    let rows = null;
    try { rows = tableRows(clipboardText()); } catch { rows = null; }
    if (rows) return this.addTable(rows, cx);
    let got = [], files = [];
    try {
      got = clipboardImages();
      files = clipboardFiles();
    } catch (e) {
      this.notice(`paste: ${e?.message ?? e}`, "error");
    }
    this.attach(got, files, cx);
  }

  // HERDR 한국어 판: 붙인 표를 입력 칸의 커서 자리에 칩(토큰)으로 넣고, 입력 칸 위에 그 표를 보입니다.
  addTable(rows, cx) {
    const id = `table-${++this.tableSeq}`;
    this.tables.set(id, { rows, md: markdownTable(rows) });
    const label = translate(`Table · ${rows.length} rows × ${rows[0].length} columns`);
    this.input.replace_with_token({ id, text: `[${label}]`, label: `▦ ${label}` });
    this.tableShown = id;
    cx.notify();
  }

  // HERDR 한국어 판: 입력 칸 글에서 표 칩 자리를 마크다운 표로 바꿔 보낼 글을 만듭니다(앞뒤 빈 줄로 떼어 표로 읽힘).
  composed() {
    const c = this.tables.size ? this.input.content?.() : null;
    if (!c?.tokens?.length) return this.input.value().trim();
    let out = "", at = 0;
    for (const span of [...c.tokens].sort((a, b) => a.range.start - b.range.start)) {
      const table = this.tables.get(span.token.id);
      out += c.text.slice(at, span.range.start) + (table ? `\n\n${table.md}\n\n` : c.text.slice(span.range.start, span.range.end));
      at = span.range.end;
    }
    return (out + c.text.slice(at)).replace(/\n{3,}/g, "\n\n").trim();
  }

  // HERDR 한국어 판: 입력 칸 위의 붙인 표 미리보기입니다. 칩에 마우스를 올리거나 누른 표, 방금 붙인 표를 보입니다.
  tableView(t, id) {
    const table = this.tables.get(id);
    return v_flex().id(`table-preview-${id}`).w_full().gap(4).p(8).rounded(8).border_1().border_color(t.border).bg(t.background)
      .child(h_flex().gap(6).items_center().text_size(11).text_color(t.dim)
        .child(div().flex_1().min_w(0).truncate().child("Pasted table · sent as a markdown table"))
        .child(div().id(`table-preview-x-${id}`).px(4).rounded(4).cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { this.tableShown = null; this.tableHover = null; cx.notify(); }).child("✕")))
      .child(div().id(`table-preview-body-${id}`).max_h(220).overflow_y_scroll().child(TextView.markdown(`tbl-${id}`, table.md).selectable().raw_html(false)));
  }

  // 끌어다 놓은 파일입니다. 그림은 그림으로, 그 밖의 파일 · 폴더는 첨부로 받습니다.
  drop(paths, cx) {
    let got = { images: [], files: [] };
    try {
      got = droppedFiles(paths ?? []);
    } catch (e) {
      this.notice(`drop: ${e?.message ?? e}`, "error");
    }
    this.attach(got.images, got.files, cx);
  }

  attach(images, files, cx) {
    if (!images.length && !files.length) return;
    for (const i of images) if (!this.images.some(x => x.path === i.path)) this.images.push(i);
    for (const f of files) if (!this.files.some(x => x.path === f.path)) this.files.push(f);
    this.input.focus();
    cx.notify();
  }

  // 질문의 선택지를 고릅니다. 여럿 고르기면 켜고 끄고, 하나 고르기면 바꿉니다.
  pickOption(q, label, cx) {
    if (q.multiSelect) q.picked = q.picked.includes(label) ? q.picked.filter(x => x !== label) : [...q.picked, label];
    else {
      q.picked = [label];
      q.other = false;
    }
    cx.notify();
  }

  pickOther(q, cx) {
    q.other = q.multiSelect ? !q.other : true;
    if (!q.multiSelect) q.picked = [];
    if (q.other) q.state.focus();
    cx.notify();
  }

  // 고른 답을 보냅니다. 답하지 않은 질문은 빼고, 여럿 고른 답은 쉼표로 잇습니다.
  answerForm(e, skip, cx) {
    const f = e.form;
    if (!f || f.done) return;
    this.waited(f.at);
    if (skip) {
      f.done = "skipped";
      f.answer(null);
    } else {
      const answers = {};
      for (const q of f.questions) {
        const own = q.state.value().trim();
        const a = q.kind === "choice" ? [...q.picked, ...(q.other && own ? [own] : [])].join(", ") : own;
        if (a) answers[q.question] = a;
      }
      f.done = answers;
      f.answer(answers);
    }
    this.retitle();
    this.input.focus();
    cx.notify();
  }

  stop(cx) {
    // HERDR 한국어 판: 이어지는 턴 사이(moreAt)에는 도는 턴이 없어도 멈출 수 있습니다. 목표만 멈춥니다.
    if (!this.busy && !this.moreAt) return;
    this.haltedAt = Date.now();
    this.halted();
    this.chat.interrupt();
    cx.notify();
  }

  // HERDR 한국어 판: 여기서나 폰에서 멈췄습니다. 이어질 턴을 기다리지 않습니다.
  halted() {
    this.chainedQueue = false;
    this.moreAt = null;
  }

  // HERDR 한국어 판: reason 은 거부하며 쓴 말입니다. 어댑터가 거부 응답에 넣지 못하면(Codex · Antigravity) 거부한 뒤 지금 턴에 보탭니다.
  answer(tool, choice, cx, reason = "") {
    if (!tool.ask || tool.ask.picked) return;
    tool.ask.picked = choice;
    this.waited(tool.ask.at);
    const used = tool.ask.answer(choice, reason);
    if (choice === "deny") tool.status = "denied";
    // 승인을 기다린 명령은 이제 시작합니다(launchesIn 의 띄운 시각).
    else if (tool.began) tool.began = Date.now();
    if (choice === "deny" && reason) {
      tool.ask.said = reason;
      if (used !== true) this.submit(cx, reason, true);
    }
    this.retitle();
    this.input.focus();
    cx.notify();
  }

  // HERDR 한국어 판: 소식을 읽던 반복이 끊겼으면 다시 읽습니다(common.js 의 revive). 턴을 마치던 중에 끊겼으면(Codex) 작업 중 표시도 마저 끝냅니다.
  reread(cx) {
    if (!revive(this.chat, cx)) return false;
    if (this.busy && this.chat.kind === "codex" && !this.chat.turn) this.done({ end: "ok", started: false });
    cx.notify();
    return true;
  }

  // HERDR 한국어 판: 지금 턴이 hc run 으로 띄운 맡김을 공유 값 chat.launching 에 더합니다(바뀌었을 때만, 도는 동안 1초마다와 턴이 끝날 때).
  // 대화 목록이 이것으로, 턴이 도는 동안에도 맡긴 일을 알아봅니다(measure.js 의 launchBook). 턴 기록에 저장하면 뺍니다(logTurn).
  // 이 턴에 넣은 것(told)이 그사이 실패 · 거부로 바뀌었으면 뺍니다. 턴 기록이 끝내 남지 않은 것은 판정에 쓰는 동안(WINDOW_DAYS) 최근 300개까지 둡니다.
  tellLaunches() {
    const turn = this.turn ?? null;
    if (this.toldTurn !== turn) { this.toldTurn = turn; this.told = new Set(); }
    const found = launchesIn(this.turnParts().items, this.folder).filter(l => l.id && l.via === "hc"), ids = new Set(found.map(l => l.id));
    if (!found.length && !this.told.size) return;
    const all = launching(), since = Date.now() - WINDOW_DAYS * 86400000;
    const next = [...all.filter(l => !ids.has(l.id) && !this.told.has(l.id) && l.at > since), ...found].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1)).slice(-300);
    this.told = ids;
    if (JSON.stringify(next) !== JSON.stringify(all)) setShared(LAUNCHING, next);
  }

  // HERDR 한국어 판: 폰에서 보기용으로 이 탭의 상태를 공유 값 chat.live 에 창 id 로 둡니다(바뀌었을 때만, 닫히면 지움).
  // { name: 중계 터미널 이름, kind, model · modelLabel · models, effort · efforts, mode · modes, context: %, busy, title, at }
  // 1초마다 부릅니다. 하위 에이전트 목록도 여기서 내보냅니다. 그릴 때만 내보내면 다른 탭을 보거나 컴퓨터가 잠긴 동안 폰과 왼쪽 목록에 안 나옵니다.
  publishLive() {
    if (!this.pane || !this.started) return;
    this.publishSubagents();
    if (this.busy) this.tellLaunches();
    const info = this.chat.saved?.();
    const live = {
      name: info?.name ?? null, kind: this.chat.kind, title: this.title,
      // HERDR 한국어 판: 모델 이름도 PC 처럼 화면 언어로 옮겨 보냅니다(「Default model · Opus 5.6」 은 " · " 조각마다 옮김).
      model: this.chat.model ?? null, modelLabel: shownModel(this.chat.modelLabel ?? this.chat.models.find(m => m.value === this.chat.model)?.label ?? this.chat.model ?? null),
      models: menuModels(this.chat.kind, this.chat.models, this.chat.model).map(m => ({ value: m.value, label: shownModel(m.label) })),
      // HERDR 한국어 판: 추론 수준 · 권한 모드 이름은 PC 화면처럼 화면 언어로 옮겨 보냅니다(폰 사전에는 이 글이 없음).
      effort: this.chat.shownEffort ?? this.chat.effortLevel ?? null, efforts: (this.chat.efforts ?? []).map(e => ({ value: e.value, label: translate(e.label) })),
      mode: this.chat.mode ?? null, modes: this.chat.modes.map(m => ({ value: m.value, label: translate(m.label) })),
      // "끝까지 이어 하기" 를 쓸 수 있는 대화(Codex)만 켜짐 · 꺼짐을 보냅니다.
      finish: this.chat.setFinish ? Boolean(this.chat.finish) : null,
      context: typeof this.ctx?.percent === "number" ? Math.round(this.ctx.percent) : null, busy: this.busy,
      // 일하기 시작한 때(폰이 "작업 중 4:14" 로 셈)와 백그라운드 작업(명령 · 하위 에이전트, 폰에서 중지 가능)입니다.
      busySince: this.busy ? (this.busySince ??= Date.now()) : null,
      // 대화를 요약하기 시작한 때입니다(폰도 "대화를 요약하는 중… 4:14" 로 보임).
      compactSince: this.busy ? this.compactSince ?? null : null,
      tasks: this.tasks.map(x => ({ id: x.id, kind: x.kind ?? null, description: x.description || x.agent || x.id, started: x.started, stopping: Boolean(x.stopping), background: Boolean(x.background) })),
      // 보낼 차례를 기다리는 글(대기열)입니다. 폰도 PC 처럼 지금 턴에 보내기 · 빼기 · 모두 하나로 보내기를 합니다.
      queue: this.shownQueue().map(q => ({ id: q.id, text: q.text ?? "", files: (q.files ?? []).length + (q.images ?? []).length })), queuePaused: Boolean(this.queuePaused),
    };
    const text = JSON.stringify(live);
    if (text === this.liveText) return;
    this.liveText = text;
    setShared("chat.live", { ...(shared("chat.live") ?? {}), [this.pane]: { ...live, at: Date.now() } });
  }

  // 폰이 넘긴 요청입니다(src/phone.rs 가 <앱 폴더>/data/phone/remote.json 에 { requests: [{ seq, at, pane, model, effort, mode, stopTask, queue, subagent }] } 로 쌓음).
  // 이 창 것 가운데 처음 보는 seq 를 차례로 적용합니다. 설정 · 중지는 60초가 지났으면 버리고, 보낸 글(queue.add)은 잃지 않게 15분까지 받습니다.
  async applyRemote(cx) {
    if (!this.pane || !this.started) return false;
    const text = await readTextFile(`${appHome()}/data/phone/remote.json`).catch(() => null);
    if (!text || text === this.remoteText) return false;
    this.remoteText = text;
    let all;
    try { all = JSON.parse(text)?.requests ?? []; } catch { return false; }
    const mine = all.filter(r => r?.pane === this.pane && r.seq > (this.remoteSeq ?? 0) && Date.now() - (r.at ?? 0) <= (r.queue?.action === "add" ? 15 * 60000 : 60000)).sort((a, b) => a.seq - b.seq);
    for (const r of mine) {
      this.remoteSeq = r.seq;
      this.applyRemoteOne(r, cx);
    }
    if (mine.length) this.save();
    return mine.length > 0;
  }

  // HERDR 한국어 판: "끝까지 이어 하기" 를 켜고 끕니다(Codex). 고른 값은 이 대화와, 다음에 여는 새 Codex 대화에 씁니다.
  setFinish(on) {
    if (!this.chat.setFinish) return;
    setShared(FINISH, Boolean(on));
    this.chat.setFinish(on, [...this.entries].reverse().find(e => e.kind === "user" && e.text && !fromAgent(e.text))?.text ?? null);
    this.save();
  }

  applyRemoteOne(r, cx) {
    // 메뉴로 고를 때(pick)와 같은 어댑터 함수를 부르되, PC 의 입력 칸 초점은 건드리지 않습니다.
    if (r.model && this.chat.models.some(m => m.value === r.model)) this.chat.setModel(r.model);
    if (r.effort && (this.chat.efforts ?? []).some(e => e.value === r.effort)) this.chat.setEffort?.(r.effort);
    if (r.mode && this.chat.modes.some(m => m.value === r.mode)) this.chat.setMode(r.mode);
    if (r.finish === "on" || r.finish === "off") this.setFinish(r.finish === "on");
    // 폰에서 누른 백그라운드 작업 중지입니다(PC 작업 목록의 Stop 과 같음).
    const task = r.stopTask ? this.tasks.find(x => x.id === r.stopTask) : null;
    if (task && !task.stopping) { this.chat.stopTask?.(task.id); task.stopping = true; }
    // 폰에서 연 하위 에이전트입니다. 한 일을 45초 동안 내보냅니다(writeSubLogs). 처음 연 것은 바로 씁니다.
    if (typeof r.subagent === "string") {
      this.subWanted ??= new Map();
      if (!this.subWanted.has(r.subagent)) this.subAt = 0;
      this.subWanted.set(r.subagent, { ...this.subWanted.get(r.subagent), until: Date.now() + 45000 });
    }
    // 폰에서 누른 대기열 동작입니다(PC 대기열의 Steer now · Edit · ✕ · Send all as one · Resume 과 같음).
    // add 는 폰에서 보낸 글을 이 탭의 대기열에 넣습니다. 쉬는 중이면 1초 반복이 바로 보냅니다.
    const q = r.queue ?? {};
    const item = q.id != null ? this.queue.find(x => x.id === q.id) : null;
    if (q.action === "add" && q.text) this.queue.push({ id: ++this.queueSeq, text: q.text, images: [], files: [] });
    // HERDR 한국어 판: 알림을 고치면 사람이 쓴 글입니다. 알림으로 두면 막힘이 풀렸을 때나 새 상태가 왔을 때 지워집니다.
    else if (q.action === "edit" && item && typeof q.text === "string") { item.text = q.text; item.note = null; }
    else if (q.action === "steer" && item && this.busy) { this.queue = this.queue.filter(x => x !== item); this.submit(cx, item, true); }
    else if (q.action === "drop" && item) this.queue = this.queue.filter(x => x !== item);
    else if (q.action === "all" && this.queue.length > 1) this.sendAllAsOne(cx);
    else if (q.action === "resume") this.queuePaused = false;
    // HERDR 한국어 판: 폰에서 누른 "여기로 되감기" 입니다. 파일까지 되돌리는 일이라 고르기는 PC 에서 하도록, 그 질문의 되감기 줄을 띄웁니다(질문 글로 찾음).
    if (typeof r.rewind === "string" && r.rewind.trim()) {
      const want = r.rewind.trim();
      const e = [...this.entries].reverse().find(x => x.kind === "user" && String(envelope(x.text)?.text ?? x.text ?? "").trim() === want);
      if (!e) this.notice("The phone asked to rewind, but that message isn't in this chat.", "dim");
      else if (this.busy || !this.canRewind() || !this.started) this.notice("The phone asked to rewind. Stop the turn first, then rewind here.", "dim");
      else this.askRewind(e, cx);
    }
    // HERDR 한국어 판: 폰의 ↑ 입니다(PC 대기열의 ↑ 와 같이 한 칸 위로).
    else if (q.action === "up" && item) this.moveUp(item);
    if (!this.queue.length) this.queuePaused = false;
  }

  // HERDR 한국어 판: 대기열의 글을 하나로 합쳐 보냅니다(PC · 폰의 모두 합쳐 보내기). 일하는 중이면 지금 턴에 보태고(지금 보태기와 같음),
  // 쉬는 중이면 대기열 맨 앞에 두어 1초 반복이 바로 보냅니다. 합치기만 하고 남겨 두면 보낸 줄 알고 기다리게 됩니다.
  // 아직 보이지 않는 알림(shownQueue)은 합치지 않고 둡니다.
  sendAllAsOne(cx) {
    const all = this.shownQueue();
    if (all.length < 2) return;
    this.queue = this.queue.filter(q => !all.includes(q));
    this.queuePaused = false;
    const merged = { id: ++this.queueSeq, text: all.map(x => x.text).filter(Boolean).join("\n\n"), images: all.flatMap(x => x.images ?? []), files: all.flatMap(x => x.files ?? []) };
    if (this.busy) this.submit(cx, merged, true);
    else this.queue.push(merged);
  }

  // 대기열에서 보이는 것끼리 한 칸 위로 올립니다.
  moveUp(item) {
    const shown = this.shownQueue(), i = shown.findIndex(q => q.id === item.id);
    if (i < 1) return;
    const a = this.queue.indexOf(shown[i - 1]), b = this.queue.indexOf(shown[i]);
    [this.queue[a], this.queue[b]] = [this.queue[b], this.queue[a]];
  }

  // HERDR 한국어 판: 일하는 중에 중계 터미널(폰 · hc send)로 온 글입니다. 이 탭의 대기열에 넣어, 지금 턴에 보내기 · 고치기 · 빼기를 여기서(폰에서도) 할 수 있습니다.
  // 맡긴 일의 알림이나 다른 대화가 보낸 글(notes.js)이면 그렇게 표시해 두고, 1초 반복이 하던 일에 바로 넣습니다.
  queuedElsewhere(text) {
    if (!text) return;
    const item = { id: ++this.queueSeq, text, images: [], files: [] };
    const note = noteOf(text, address => this.launched(address));
    if (note) {
      const at = Date.now();
      this.queue = addNote(this.queue, { ...item, note, at, after: at + (note.kind === "blocked" ? BLOCKED_HOLD : 0) });
      return;
    }
    this.queue.push(item);
    this.follow = true;
  }

  // HERDR 한국어 판: 이 대화가 띄운 터미널인지 봅니다. 끝나서 목록에서 빠진 것도 압니다(watchChildren 이 본 것).
  launched(address) {
    const me = this.chat?.terminal;
    return Boolean(this.family?.has(address)) || (Boolean(me) && terminals().some(t => t.address === address && t.parent === me));
  }

  // 맡긴 일의 알림을 지금 턴에 넣어도 되는지입니다. 승인 · 질문을 기다리거나, 멈추거나 요약하는 중이거나, 계정을 옮기는 중이면 기다립니다.
  // 턴이 도는지는 어댑터의 midTurn 으로 봅니다. Antigravity 의 send 는 턴이 끝나야 돌아와, 보내는 중(sending)으로는 알 수 없습니다.
  // 화면이 비어 있으면 지난 글을 읽는 중입니다(다시 붙은 Codex 는 화면이 비었을 때만 지난 글을 그림).
  takesNotes() {
    return this.busy && this.started && !this.remote && this.queue.some(q => q.note) && this.chat.midTurn && this.entries.length > 0 && !this.waiting() && !this.chat.interrupting
      && !this.compactSince && !this.switching && !this.switchTo && !this.reopening && !this.loginNeeded && Date.now() - (this.haltedAt ?? 0) > NOTE_RETRY;
  }

  // 지금 전할 알림을 대기열에서 꺼냅니다. 여럿이면 한 글로 잇습니다(held 는 받지 않았을 때 되돌려 놓을 원래 것들). 없으면 null 입니다.
  // 다른 대화의 글은 잇지 않고 한 번에 하나씩 꺼내, 글마다 보낸 쪽이 보입니다. 나머지는 1초 뒤 다음 차례에 꺼냅니다.
  takeNotes() {
    const ready = dueNotes(this.queue, Date.now(), address => {
      const t = terminals().find(x => x.address === address);
      if (!t) return this.family?.has(address) ? "gone" : null;
      return t.state && t.state !== "live" ? "gone" : t.status ?? null;
    });
    const cut = ready.due.findIndex(isMessage), due = cut < 0 ? ready.due : ready.due.slice(0, cut || 1);
    this.queue = this.queue.filter(q => ready.rest.includes(q) || (ready.due.includes(q) && !due.includes(q)));
    if (!this.queue.length) this.queuePaused = false;
    if (!due.length) return null;
    return { id: due[0].id, text: due.map(q => q.text).join("\n\n"), images: [], files: [], note: due[0].note, held: due };
  }

  // 쉬는 중에 다음으로 보낼 것입니다. 사람이나 다른 대화가 보낸 글부터 보내고(알림은 그 턴에 곧 들어감), 없으면 전할 알림을 모두 이어 한 턴으로 보냅니다.
  nextQueued() {
    const head = this.queue.find(q => !q.note || isMessage(q));
    if (!head) return this.takeNotes();
    this.queue = this.queue.filter(q => q !== head);
    return head;
  }

  // 에이전트가 받지 않은 알림을 대화에서 빼고 대기열 맨 앞에 돌려놓습니다.
  putBack(item, asked) {
    this.entries = this.entries.filter(e => e !== asked);
    for (const users of [this.turn?.users, this.deferredUsers]) if (users?.includes(asked)) users.splice(users.indexOf(asked), 1);
    this.queue = returnNotes(this.queue, item.held ?? [item], Date.now() + NOTE_RETRY);
    // 그사이 턴이 오류로 끝났으면(한도 등) done 이 보지 못한 대기열입니다.
    if (!this.busy) this.pauseAfterError();
  }

  // 대기열 카드와 폰에 보일 것입니다. 곧 전할 알림은 뺍니다.
  shownQueue() {
    return this.queue.filter(q => !q.note || Date.now() - (q.at ?? 0) > NOTE_HIDE);
  }

  // HERDR 한국어 판: 중계 터미널(폰 · hc send 의 /허용 · /거부)에서 답한 승인입니다. 카드를 그 답으로 닫고 다시 답하지 않습니다.
  answeredElsewhere(tool, allow) {
    if (!tool?.ask || tool.ask.picked) return;
    tool.ask.picked = allow ? "allow" : "deny";
    tool.ask.elsewhere = true;
    this.waited(tool.ask.at);
    if (!allow) tool.status = "denied";
    else if (tool.began) tool.began = Date.now();
    this.retitle();
  }

  // HERDR 한국어 판: 중계 터미널(브라우저로 보기 · hc send 의 /답)에서 답한 질문입니다. 양식을 그 답으로 닫고 다시 답하지 않습니다(넘겼으면 null).
  formAnsweredElsewhere(tool, answers) {
    const f = tool?.form;
    if (!f || f.done) return;
    f.done = answers && typeof answers === "object" ? answers : "skipped";
    f.elsewhere = true;
    this.waited(f.at);
    this.retitle();
  }

  openMenu(name, cx) {
    this.menu = this.menu === name ? null : name;
    this.sendPick = false;
    if (this.menu === "handoff") cx.spawn(async cx => { await checkTargets(); cx.notify(); });
    cx.notify();
  }

  // HERDR 한국어 판: 어댑터가 응답과 같이 받은 계정 한도입니다([{ label, percent, resets(ms) }]).
  accountLimits(list) {
    pushLimits(this.chat.kind, this.chat.account ?? null, list);
  }

  // 어댑터가 한도에 걸린 턴을 알립니다. resetsAt 은 풀리는 시각(ms)이고, 모르면 null 입니다.
  // 막히지 않은 계정이 있으면 옮겨서 바로 이어 하고, 없으면 가장 먼저 풀리는 시각 1분 뒤에 이어 합니다. 시각을 모르면 알림만 둡니다.
  limited(resetsAt) {
    // 턴 중에 모델을 바꿨어도 걸린 것은 그 턴을 시작한 모델입니다. 바꾼 모델은 걸리지 않았으면 이 계정으로 바로 이어 합니다.
    markLimited(this.chat.kind, this.chat.account ?? null, this.turn?.picked ?? this.picked(), resetsAt > Date.now() ? resetsAt : null);
    if (this.continueHere()) this.continueAt = Date.now();
  }

  // 이 대화에서 고른 모델입니다(실제 모델이 아님). 한도는 계정과 이 값으로 적습니다(accounts.js 의 LIMITED).
  // Antigravity 는 여러 모델이 한도 하나를 같이 써, 모델 대신 그 한도의 이름(pool)으로 적습니다.
  picked() {
    return this.chat.pool ?? this.chat.model ?? "default";
  }

  // HERDR 한국어 판: 한도 때문에 다른 계정으로 옮겨 온 대화(away)가 떠나온 계정으로 돌아갈 때인지입니다. 계정마다 쓸 수 있는 모델이 다른 Antigravity 만 씁니다.
  // 그 계정의 한도가 풀리고 1분이 지났고, 대화가 쉬는 중일 때입니다. 그사이 사용자가 계정을 바꿨거나 자동으로 바꾸기를 껐으면 지금 계정에 둡니다.
  comesBack() {
    const kind = this.chat.kind, away = this.chat.away;
    // 떠나온 뒤 다른 대화가 그 계정의 한도에 또 걸렸으면 그 시각까지 기다립니다.
    if (!away || Date.now() < Math.max(away.until, limitOf(kind, away.id, away.pool)?.until ?? 0) + 60000 || this.busy || this.switching || this.switchTo || this.continueAt || !this.started || this.loginNeeded || this.waiting()) return false;
    const now = activeAccount(kind) ?? null;
    if (autoSwitch(kind) && [this.chat.account ?? null, away.id].includes(now) && (away.id === null || savedAccounts(kind).some(a => a.id === away.id))) return true;
    this.chat.away = null;
    this.save();
    return false;
  }

  // 한도에 걸린 대화를 어느 계정으로 이어 갈지 정합니다. 지금 계정이 풀렸으면 true 이고, 부른 쪽이 이어 하라는 글을 보냅니다.
  // 다른 계정이면 switchTo 에 넣고(1초 반복이 그 계정으로 같은 대화를 다시 열어 이어 보냄), 모두 막혔으면 이어 할 시각(continueAt)을 정합니다.
  continueHere() {
    const kind = this.chat.kind, mine = this.chat.account ?? null;
    const others = autoSwitch(kind) && savedAccounts(kind).length > 0;
    const next = availableAccount(kind, mine, this.picked(), others);
    this.continueAt = next.until ? next.until + 60000 : null;
    if (next.id === mine) return true;
    // 한도에 걸린 그 턴의 모델을 같이 둡니다. 옮기기 전에 모델을 바꿔도 알림은 이 모델로 정합니다.
    if (next.id !== undefined) this.switchTo = { id: next.id, model: kind === "claude" ? this.modelId() : null, away: this.leaving() };
    else if (!next.until) this.notice("Usage limit reached. The reset time is unknown, so it won't continue by itself.", "dim");
    else if (others) this.notice("Every account has reached its usage limit. This chat continues with the account that resets first.", "dim");
    return false;
  }

  // HERDR 한국어 판: 턴 중에 보탠 글이 다음 턴으로 미뤄져, 에이전트가 그 글로 새 턴을 열기를 기다리는 중인지입니다(5초).
  // 그 사이에 대기열을 보내거나 에이전트를 바꾸면 그 글의 답이 사라지거나 다른 글의 답으로 적힙니다.
  lateUsers() {
    return Boolean(this.deferredUsers?.length) && Date.now() - (this.deferredAt ?? 0) < 5000;
  }

  // HERDR 한국어 판: 사람이 고른 계정으로 옮길 대화인지입니다(Claude 만). 떠 있는 claude 가 없으면(멈춤 · 원격) 다음에 띄울 때 그 계정을 써서 볼 것이 없습니다.
  // 복제한 뒤 아직 묻지 않은 대화는 세션 id 가 없어 다시 띄우면 지난 글을 잃습니다. 첫 답이 끝난 뒤에 옮깁니다.
  leavesAccount() {
    const c = this.chat;
    if (!c.session && this.entries.some(e => e.kind === "user")) return false;
    return c.kind === "claude" && c.pid !== null && this.started && !this.remote && shouldMove(c.kind, c.account, c.accountAt);
  }

  // 고른 계정으로 옮기지 않고 지금 계정에 남습니다. 계정을 다시 고르기 전에는 옮기지 않습니다.
  keepAccount() {
    // 중계의 턴이 끝나기를 기다리던 옮기기도 그만둡니다. 한도로 멈춘 대화였으면 지금 계정에서 이어 할 차례를 봅니다.
    if (this.switchTo?.picked) {
      if (this.switchTo.owed) this.continueAt ??= Date.now();
      this.switchTo = null;
    }
    this.chat.accountAt = Date.now();
    this.save();
  }

  // 대화를 옮기며 끊긴 일(cut)을 적어 둡니다: agents 는 하위 에이전트, work 는 뒤에서 돌던 명령 등(둘 다 id → 이름), hc 는 중계를 새로 띄울 때 같이 끝난 터미널입니다.
  // 한도에 걸린 하위 에이전트는 taskLimited 가, 이어 연 claude 가 끝나지 못했다고 알린 일(reopened)은 claude.js 가 부릅니다.
  // 닫아 둔 대화를 다시 연 것뿐이면 묻지 않은 일을 이어 하지 않게, reopened 는 계정을 옮기는 중에만 적습니다.
  workCut({ id, name, agent = true, reopened = false }) {
    if (reopened && !this.switching) return;
    this.cut ??= { agents: new Map(), work: new Map(), hc: [] };
    const list = agent ? this.cut.agents : this.cut.work;
    if (!list.has(id)) list.set(id, name || (agent ? "Agent" : id));
    if (reopened) this.cut.moved = true;
  }

  // 앞 에이전트와 같이 끊긴 일을 적어 둡니다. 하위 에이전트가 돌리던 명령(owned = 그 하위 에이전트의 id, 모르면 true)은
  // 그 하위 에이전트가 이어 가며 다시 하므로 뺍니다. 그 하위 에이전트가 이어 돌릴 목록에 없으면 뺄 수 없어 적습니다.
  // relay 는 중계까지 끝내는지입니다. 그때는 이 대화가 hc 로 띄운 터미널도 같이 끝납니다(--outlive-parent 로 띄운 것은 남음).
  takeCut(relay) {
    const theirs = x => x.owned === true || (x.owned && (this.tasks.some(t => t.id === x.owned) || this.cut?.agents.has(x.owned)));
    for (const x of this.tasks) if (!theirs(x)) this.workCut({ id: x.id, name: x.description || x.agent || x.kind, agent: x.kind === "local_agent" });
    const hc = relay ? [...(this.children?.values() ?? [])].filter(c => c.state !== "done" && !c.outlives).map(c => c.name) : [];
    if (hc.length) (this.cut ??= { agents: new Map(), work: new Map(), hc: [] }).hc.push(...hc);
    // 아직 보내지 않은 목록이라는 표시입니다. 보내면 목록과 같이 지워집니다(cutText). Codex · Antigravity 는 옮기고도 보내지 않을 때가 있어 두지 않습니다.
    if (this.cut && this.chat.kind === "claude") this.cut.moved = true;
  }

  // 끊긴 일을 이어 하라고 에이전트에게 보낼 글입니다. 없으면 null 이고, 한 번 보내면 비웁니다.
  // Claude 도 이어 열 때 끊긴 일을 스스로 알리지만, 이어 돌릴지는 모델이 정합니다. 그래서 새로 띄우지 말고 이어 돌리라고 이름 · id 와 함께 적습니다.
  cutText() {
    const { agents = [], work = [], hc = [] } = this.cut ?? {};
    this.cut = null;
    // 이름만 줄입니다. 뒤에 붙는 하위 에이전트 id 가 잘리면 이어 돌릴 수 없습니다.
    const short = name => String(name).split("\n")[0].slice(0, 200);
    const part = (title, lines) => (lines.length ? [[translate(title), ...lines.map(l => `- ${l}`)].join("\n")] : []);
    return [
      ...part("Continue these subagents from where they stopped with SendMessage instead of starting new ones. Skip any you already continued.", [...agents].map(([id, name]) => `${short(name)} (${id})`)),
      ...part("These background tasks stopped too. Run again only the ones you still need.", [...work].map(([, name]) => short(name))),
      ...part("These terminals you started with hc stopped too. Start again only the ones you still need.", hc.map(short)),
    ].join("\n\n") || null;
  }

  // 고른 계정으로 옮긴 대화에 끊긴 일을 이어 하라고 보냅니다. 끊긴 일이 없으면 보내지 않습니다.
  sendCut(cx) {
    const cut = this.cutText();
    if (!cut) return;
    this.submit(cx, `${translate(MOVED_TEXT)}\n\n${cut}`, false, "resume");
    this.save();
  }

  // 한도로 멈춘 대화를 이어 하라고 보낼 글입니다. 끊긴 일이 있으면 같이 적습니다.
  continueText() {
    return [translate(CONTINUE_TEXT), this.cutText()].filter(Boolean).join("\n\n");
  }

  // HERDR 한국어 판: 한도에 걸린 Antigravity 대화가 돌아올 곳(away)입니다. 풀리는 시각을 모르면 돌아오지 않습니다(null).
  leaving() {
    const { kind, model, effortLevel: effort } = this.chat, id = this.chat.account ?? null, pool = this.turn?.picked ?? this.picked();
    const limit = kind === "antigravity" ? limitOf(kind, id, pool) : null;
    return limit?.known ? { id, until: limit.until, pool, model, effort } : null;
  }

  plan(steps) {
    this.planSteps = Array.isArray(steps) ? steps : [];
  }

  // HERDR 한국어 판: 되감기는 대화를 갈래 칠 수 있는 Claude · Codex 에서만 됩니다.
  canRewind() {
    return this.chat.kind === "claude" || this.chat.kind === "codex";
  }

  // "여기로 되감기" 를 누르면 입력 칸 위에 고르는 줄을 띄우고, 체크포인트가 있으면 그 뒤 바뀐 파일을 셉니다.
  askRewind(e, cx) {
    this.rewinding = { entry: e, files: null };
    if (e.checkpoint) {
      changedSince(e.checkpoint).then(files => {
        if (this.rewinding?.entry === e) this.rewinding.files = files;
        cx.notify();
      }, () => {});
    }
    cx.notify();
  }

  // 이 질문 바로 앞 답까지의 기록으로 이 탭의 대화를 다시 엽니다(새 세션 · 스레드, 원래 기록은 남음). 질문 글은 입력 칸으로 돌아옵니다.
  // withFiles 면 질문을 보낼 때 찍은 체크포인트로 그 뒤 바뀐 파일을 되돌립니다.
  async rewindTo(e, withFiles, cx) {
    const files = this.rewinding?.files ?? [];
    this.rewinding = null;
    const at = this.entries.indexOf(e);
    const prev = this.entries.slice(0, at).reverse().find(x => x.kind === "assistant" && x.at);
    const id = this.chat.session ?? this.chat.thread;
    try {
      if (withFiles && e.checkpoint && files.length) {
        const n = await restore(e.checkpoint, files);
        this.notice(`Restored ${n} files`, "dim");
      }
      this.chat.end();
      this.entries = [];
      this.tasks = [];
      this.planSteps = [];
      this.queue = [];
      this.rewinds = (this.rewinds ?? 0) + 1;
      this.busy = false;
      this.turn = null;
      this.deferredUsers = [];
      this.agentTurns = null;
      if (prev && id) await this.chat.resume(id, cx, true, prev.at);
      else await this.chat.start(cx);
      this.input.set_value(e.text ?? "");
      this.input.focus();
      this.save();
      // HERDR 한국어 판: 되감기가 된 뒤, 이 질문으로 시작한 턴을 무른 것으로 남깁니다(그 턴의 모델 · 축의 실패로 셈).
      // 이 창에서 보낸 질문만 턴 id 가 있습니다(다시 연 대화의 지난 질문은 남기지 않음).
      if (e.turnId && !checking() && !shared(TURNLOG_OFF)) {
        appendRecord({ v: 2, event: "rewind", at: new Date().toISOString(), turn: e.turnId }).then(() => refreshRanking().catch(() => {}), () => {});
      }
    } catch (err) {
      this.notice(`Rewind: ${err?.message ?? err}`, "error");
    }
    cx.notify();
  }

  rewindView(t) {
    const r = this.rewinding;
    const files = r.files;
    const btn = (id, label, action, strong = false) => h_flex().id(id).h(22).px(8).flex_none().items_center().rounded(5).cursor_pointer().text_size(11.5)
      .border_1().border_color(strong ? t.accent : t.input).text_color(strong ? t.accent : t.foreground).hover(s => s.bg(t.hover))
      .on_click((_e, cx) => { cx.stop_propagation(); action(cx); }).child(label);
    return v_flex().id("chat-rewind").w_full().flex_none().px(10).py(7).gap(6).rounded(8).border_1().border_color(t.accent).bg(t.background)
      .child(div().text_size(12).child("Rewind to this question: the question and everything after it leave this chat, and the question goes back to the input."))
      .child(h_flex().gap(6).items_center().flex_wrap()
        .child(btn("rewind-chat", "Chat only", cx => this.launch(cx, cx => this.rewindTo(r.entry, false, cx)), true))
        .when(Boolean(r.entry.checkpoint) && files === null, el => el.child(div().text_size(11).text_color(t.dim).child("Counting changed files…")))
        .when(Boolean(files?.length), el => el.child(btn("rewind-files", files.length === 1 ? "Chat and 1 file" : `Chat and ${files.length} files`, cx => this.launch(cx, cx => this.rewindTo(r.entry, true, cx)))))
        .when(!r.entry.checkpoint, el => el.child(div().text_size(11).text_color(t.dim).child("No file checkpoint for this question")))
        .child(div().flex_1())
        .child(btn("rewind-cancel", "Cancel", cx => { this.rewinding = null; cx.notify(); })));
  }

  // 이 답까지의 기록으로 새 대화 탭을 엽니다(Claude --resume-session-at · Codex thread/fork lastTurnId). 원래 대화는 그대로입니다.
  forkFrom(e) {
    const id = this.chat.session ?? this.chat.thread;
    if (!id || !e.at) return;
    const title = this.title.replace(/^[^:]+: /, "");
    // 원래 대화를 Herdr 묶음에 넣어 뒀으면 갈래도 그 묶음에 넣습니다.
    const group = (shared("chat.groups")?.assign ?? {})[`${this.chat.kind}:${id}`] ?? null;
    run("tab.new", { mod: "chat", name: this.title, group: true, props: { agent: this.chat.kind, folder: this.folder, resume: id, fork: true, at: e.at, title, ...(group ? { group } : {}) } });
  }

  // 커서 앞 낱말이 @ 로 시작하면 파일 · 폴더, 맨 앞 낱말이 / (Codex 는 $ 도)로 시작하면 명령 · 스킬 목록을 엽니다.
  updateSuggest(cx) {
    const value = this.input.value();
    const cursor = this.input.selected_range()?.end ?? value.length;
    let start = cursor;
    while (start > 0 && !/\s/.test(value[start - 1])) start--;
    const token = value.slice(start, cursor);
    // ↑ 로 되부른 글은 / 로 시작해도 목록을 열지 않습니다(열면 다음 ↑ 가 목록으로 감).
    const mode = this.recalling(value) ? null : token.startsWith("@") ? "@" : start === 0 && (token.startsWith("/") || token.startsWith("$")) ? "/" : null;
    if (!mode) {
      if (this.suggest) { this.suggest = null; cx.notify(); }
      return;
    }
    const query = token.slice(1).toLowerCase();
    const items = mode === "@" ? this.fileItems(query, cx) : this.slashItems(token[0], query);
    this.suggest = { mode, start, end: cursor, items, at: 0, rows: rowsOf(items) };
    cx.notify();
  }

  // HERDR 한국어 판: / 메뉴입니다. VS Code Claude 확장의 / 메뉴처럼 갈래(컨텍스트 · 모델 · 사용자 설정 · 명령)로 나눠, Herdr 의 동작과 에이전트 명령을 모두 보입니다.
  // 동작(action)은 고르면 입력 칸의 / 낱말을 지우고 그 동작을 하며, 명령(insert)은 입력 칸에 넣습니다. Codex 의 $ 는 스킬만 보입니다.
  slashItems(lead, query) {
    const match = it => !query || [it.label, translate(it.label), it.keys ?? ""].some(x => x.toLowerCase().includes(query));
    const first = it => ([it.label, translate(it.label)].some(x => x.toLowerCase().startsWith(query)) ? 0 : 1);
    const actions = lead === "/" ? this.slashActions().filter(match).sort((a, b) => first(a) - first(b)) : [];
    const order = ["Context", "Model", "Customize"];
    actions.sort((a, b) => order.indexOf(a.section) - order.indexOf(b.section));
    return [...actions, ...this.commandItems(lead, query).map(c => ({ ...c, section: "Commands" }))];
  }

  // / 메뉴의 Herdr 동작입니다. 지금 쓸 수 없는 것(일하는 중의 되감기 등)은 빼고, label 은 영어 원문(번역 사전으로 바뀜)입니다.
  slashActions() {
    const out = [];
    const add = (section, label, detail, action, keys = "") => out.push({ section, label, detail, action, keys });
    const id = this.chat.session ?? this.chat.thread;
    const asked = this.entries.filter(e => e.kind === "user");
    add("Context", "Mention file", "Pick a file or folder with @", cx => this.startMention(cx), "@ file");
    if (!this.busy && this.started && this.canRewind() && asked.length) add("Context", "Rewind", "Go back to your last message", cx => this.askRewind(asked.at(-1), cx), "undo checkpoint");
    if (id && asked.length) add("Context", "Continue in another agent", "Hand this chat to Claude, Codex or Antigravity", cx => this.openMenu("handoff", cx), "handoff");
    if (id && asked.length) add("Context", "Send to another tab", "Put this chat's questions and answers in another chat's input", cx => { this.openMenu("handoff", cx); this.sendPick = this.menu === "handoff"; }, "deliver pass tab");
    const argv = this.terminalCopy();
    if (argv) add("Context", "Open in terminal", "A copy of this chat in the CLI, for screens like /mcp, /hooks and /permissions", () => run("tab.new", { name: this.title, folder: this.folder, argv }), "terminal cli mcp hooks permissions config plugin");
    add("Context", "New chat", `A new ${this.chat.name} chat in this folder`, () => run("tab.new", { mod: "chat", name: this.chat.name, props: { agent: this.chat.kind, folder: this.folder } }), "clear session");
    const model = this.chat.modelLabel ?? this.chat.models.find(m => m.value === this.chat.model)?.label ?? this.chat.model;
    add("Model", "Switch model", String(model ?? ""), cx => this.openMenu("model", cx));
    if (this.effortLabel) add("Model", "Effort", this.effortLabel, cx => this.openMenu("effort", cx), "thinking reasoning");
    if (this.chat.setFinish) add("Model", "Keep going until done", this.chat.finish ? "On" : "Off", cx => { this.setFinish(!this.chat.finish); cx.notify(); }, "goal continue finish");
    add("Model", "Permission mode", String(this.chat.modes.find(m => m.value === this.chat.mode)?.label ?? this.chat.mode ?? ""), cx => this.openMenu("mode", cx), "plan auto");
    // 지침 · 메모리는 파일이 있으면 열고, 없으면 대화에 알립니다(Claude 지침은 폴더의 CLAUDE.md, 없으면 .claude/CLAUDE.md).
    // Antigravity 는 AGENTS.md 와 GEMINI.md 를 둘 다 읽어, 있는 것을 엽니다.
    const notes = { claude: "CLAUDE.md", codex: "AGENTS.md", antigravity: "AGENTS.md" }[this.chat.kind];
    const folder = String(this.folder ?? "").replace(/[\\/]+$/, "");
    const paths = notes ? [`${folder}/${notes}`, ...(this.chat.kind === "claude" ? [`${folder}/.claude/${notes}`] : this.chat.kind === "antigravity" ? [`${folder}/GEMINI.md`] : [])] : [];
    if (notes && folder) add("Customize", "Instructions", notes, cx => this.openFirst(paths, `${notes} isn't in this folder yet.`, cx), "claude.md agents.md gemini.md");
    if (this.chat.kind === "claude" && folder) add("Customize", "Memory", "MEMORY.md", cx => cx.spawn(async cx => {
      this.openFirst([`${await claudeDir(this.folder)}/memory/MEMORY.md`], "No memory is saved for this folder yet.", cx);
    }), "memory.md");
    add("Customize", "Model settings", "Herdr Settings › Models", () => run("app.settings", { section: "models" }), "settings config");
    return out;
  }

  // HERDR 한국어 판: paths 가운데 처음 있는 파일을 열고, 하나도 없으면 missing 을 대화에 알립니다. 있는지는 앱의 listDir 로 봅니다(macOS · 윈도우가 같음).
  openFirst(paths, missing, cx) {
    cx.spawn(async cx => {
      for (const p of paths) {
        const cut = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
        const names = ((await listDir(p.slice(0, cut)).catch(() => null)) ?? []).filter(e => !e.dir).map(e => e.name);
        if (names.includes(p.slice(cut + 1))) { this.openPath(p); return; }
      }
      this.notice(missing);
      cx.notify();
    });
  }

  // / 낱말을 @ 로 바꾸고 파일 · 폴더 목록을 엽니다.
  startMention(cx) {
    const value = this.input.value();
    this.input.set_value(`@${value}`);
    this.input.set_selected_range({ start: 1, end: 1 });
    this.input.focus();
    this.updateSuggest(cx);
  }

  // 그 에이전트가 알려 준 명령 · 스킬(Claude · Antigravity 는 /, Codex 스킬은 $). / 를 치면 둘 다 보입니다.
  commandItems(lead, query) {
    const starts = c => (c.name.toLowerCase().startsWith(query) ? 0 : 1);
    return (this.chat.commands ?? []).filter(c => (lead === "/" || c.prefix === lead) && c.name.toLowerCase().includes(query))
      .sort((a, b) => starts(a) - starts(b) || a.name.localeCompare(b.name)).slice(0, 300)
      .map(c => ({ label: `${c.prefix}${c.name}${c.hint ? ` ${c.hint}` : ""}`, detail: c.description, insert: `${c.prefix}${c.name}` }));
  }

  // 대화 폴더의 파일 · 폴더입니다(git 이 추적하는 파일과 무시되지 않은 새 파일, git 이 아니면 폴더를 훑음). 1분 동안 기억합니다.
  // git 은 sh 없이 바로 부르고, 폴더는 앱의 listDir 로 훑어 macOS · 윈도우가 같습니다.
  fileItems(query, cx) {
    const cache = this.fileIndex;
    if ((!cache || cache.folder !== this.folder || Date.now() - cache.at > 60000) && !this.fileIndexing) {
      this.fileIndexing = true;
      cx.spawn(async cx => {
        const git = await exec("git", ["ls-files", "-co", "--exclude-standard"], { cwd: this.folder }).catch(() => null);
        let list = git?.code === 0 ? git.stdout.split("\n").filter(Boolean).slice(0, 20000) : [];
        if (!list.length) list = await walkFiles(this.folder, 20000);
        const dirs = new Set();
        for (const p of list) {
          const parts = p.split("/");
          for (let i = 1; i < parts.length; i++) dirs.add(`${parts.slice(0, i).join("/")}/`);
        }
        this.fileIndex = { folder: this.folder, at: Date.now(), paths: [...dirs, ...list] };
        this.fileIndexing = false;
        if (this.suggest?.mode === "@") this.updateSuggest(cx);
      });
    }
    if (!cache || cache.folder !== this.folder) return [];
    const scored = [];
    for (const p of cache.paths) {
      const low = p.toLowerCase();
      if (query && !low.includes(query)) continue;
      const base = low.replace(/\/$/, "").split("/").pop();
      scored.push([(base.startsWith(query) ? 0 : base.includes(query) ? 1 : 2) * 10000 + p.length, p]);
      if (scored.length > 5000) break;
    }
    scored.sort((a, b) => a[0] - b[0]);
    return scored.slice(0, 8).map(([, p]) => ({ label: p, detail: "", insert: `@${p}` }));
  }

  // 고른 항목으로 커서 앞 낱말을 바꾸고 뒤에 빈칸을 붙입니다.
  acceptSuggest(cx, index = null) {
    const s = this.suggest;
    const item = s?.items?.[index ?? s.at];
    if (!item) return false;
    const value = this.input.value();
    // 동작 항목은 / 낱말을 지우고 그 동작을 합니다.
    if (item.action) {
      this.suggest = null;
      this.input.set_value(`${value.slice(0, s.start)}${value.slice(s.end)}`.replace(/^\s+/, ""));
      this.input.focus();
      item.action(cx);
      cx.notify();
      return true;
    }
    const next = `${value.slice(0, s.start)}${item.insert} ${value.slice(s.end)}`;
    const pos = s.start + item.insert.length + 1;
    this.suggest = null;
    this.input.set_value(next);
    this.input.set_selected_range({ start: pos, end: pos });
    this.input.focus();
    cx.notify();
    return true;
  }

  // HERDR 한국어 판: 갈래가 있으면(/ 메뉴) 갈래 이름 줄을 두고, 길면 스크롤합니다. ↑↓ 로 고르면 고른 줄이 보이게 따라갑니다(rowsOf).
  suggestView(t) {
    const s = this.suggest;
    const rows = [];
    s.items.forEach((it, i) => {
      if (it.section && it.section !== s.items[i - 1]?.section) {
        rows.push(div().id(`suggest-head-${i}`).h(22).px(9).pt(6).flex_none().text_size(10.5).text_color(t.dim).child(translate(it.section)));
      }
      rows.push(h_flex().id(`suggest-${i}`).h(24).px(9).gap(8).flex_none().items_center().rounded(6).cursor_pointer().text_size(12)
        .when(i === s.at, el => el.bg(t.selected)).hover(st => st.bg(t.hover))
        .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.acceptSuggest(cx, i); })
        .child(div().flex_none().max_w(260).truncate().text_color(t.foreground).child(raw(it.action ? translate(it.label) : it.label)))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(raw(it.action ? translate(it.detail || "") : commandHelp(it.detail)))));
    });
    return v_flex().id("chat-suggest").w_full().flex_none().max_h(320).overflow_y_scroll().track_scroll(this.suggestScroll).py(4).rounded(8).border_1().border_color(t.border).bg(t.popover ?? t.background)
      .children(rows);
  }

  // 입력 칸 위의 대기열 카드입니다. 카드마다 지금 보태기 · 고치기 · 위로 · 빼기, 둘 이상이면 모두 합쳐 보내기를 둡니다.
  queueView(t) {
    const shown = this.shownQueue();
    const act = (id, label, action) => h_flex().id(id).h(20).px(6).flex_none().items_center().rounded(5).cursor_pointer()
      .text_size(11).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); action(cx); cx.notify(); }).child(label);
    const drop = id => { this.queue = this.queue.filter(q => q.id !== id); if (!this.queue.length) this.queuePaused = false; };
    return v_flex().id("chat-queue").w_full().flex_none().max_h(220).py(4).gap(2).rounded(8).border_1().border_color(t.border).bg(t.background)
      .child(h_flex().h(22).px(9).gap(6).items_center().text_size(11.5).text_color(t.dim)
        .child(div().flex_none().font_medium().child("Queued"))
        .child(div().flex_none().child(String(shown.length)))
        .child(div().flex_1())
        .when(this.queuePaused, el => el.child(act("queue-resume", "Resume", () => { this.queuePaused = false; })))
        .when(shown.length > 1, el => el.child(act("queue-all", "Send all as one", cx => this.sendAllAsOne(cx)))))
      .child(v_flex().id("chat-queue-items").overflow_y_scroll().px(5).children(shown.map((q, i) =>
        h_flex().id(`queue-${q.id}`).px(4).py(3).gap(4).items_start().rounded(6).hover(s => s.bg(t.hover))
          // HERDR 한국어 판: 여러 줄 글(합친 글 등)은 " · " 로 이어 한 줄로 보입니다(둘째 줄이 단추 없는 다른 글처럼 보이지 않게).
          .child(div().flex_1().min_w(0).text_size(12).truncate().child(raw(String(q.text || "").trim().replace(/\s*\n+\s*/g, " · "))))
          .when(this.busy, el => el.child(act(`queue-steer-${q.id}`, "Steer now", cx => { drop(q.id); this.submit(cx, q, true); })))
          .child(act(`queue-edit-${q.id}`, "Edit", () => {
            drop(q.id);
            // HERDR 한국어 판: 입력 칸에 쓰던 글이 있으면 덮지 않고 그 뒤에 붙입니다.
            const typed = this.input.value().trim();
            this.input.set_value(typed ? `${typed}\n\n${q.text}` : q.text);
            this.images = [...this.images, ...(q.images ?? [])];
            this.files = [...this.files, ...(q.files ?? [])];
            this.input.focus();
          }))
          .when(i > 0, el => el.child(act(`queue-up-${q.id}`, "↑", () => this.moveUp(q))))
          .child(act(`queue-drop-${q.id}`, "✕", () => drop(q.id))))));
  }

  // 입력 칸 위의 계획 칸입니다. 머리를 누르면 접고 펴고, 하는 중인 단계는 굵게 씁니다.
  planView(t) {
    const steps = this.planSteps;
    const done = steps.filter(s => s.status === "completed").length;
    const mark = s => (s.status === "completed" ? "☑" : s.status === "in_progress" ? "◐" : "☐");
    return v_flex().id("chat-plan").w_full().flex_none().max_h(220).py(4).rounded(8).border_1().border_color(t.border).bg(t.background)
      .child(h_flex().id("chat-plan-head").h(22).px(9).gap(6).items_center().cursor_pointer().text_size(11.5).text_color(t.dim)
        .hover(s => s.text_color(t.foreground)).on_click((_e, cx) => { this.planFolded = !this.planFolded; cx.notify(); })
        .child(div().w(10).flex_none().child(this.planFolded ? "▸" : "▾"))
        .child(div().flex_none().font_medium().child("Plan"))
        .child(div().flex_none().child(`${done}/${steps.length}`)))
      .when(!this.planFolded, el => el.child(v_flex().id("chat-plan-steps").overflow_y_scroll().px(9).pb(2).children(steps.map((s, i) =>
        h_flex().id(`plan-${i}`).gap(7).items_start().py(1).text_size(12)
          .text_color(s.status === "completed" ? t.dim : t.foreground)
          .child(div().w(12).flex_none().child(mark(s)))
          .child(div().flex_1().min_w(0).when(s.status === "in_progress", el => el.font_semibold()).child(raw(s.text)))))));
  }

  toggleTasks(cx) {
    this.tasksFolded = !this.tasksFolded;
    cx.notify();
  }


  stopTask(task, cx) {
    this.chat.stopTask?.(task.id);
    task.stopping = true;
    cx.notify();
  }

  // 대화 줄의 높이가 바뀌었습니다(새 글, 마크다운 · 표를 다 잼, 숨었다 다시 보임). 따라가는 중이면 맨 아래에, 다시 보인 탭이면 읽던 자리에 다시 맞춥니다.
  grew(cx) {
    if (this.wasVisible && this.slipped()) this.keepPlace();
    if (!this.wasVisible || (!this.stick && this.keepY === null)) return;
    if (this.stick) this.scroll.scroll_to_item(1);
    else this.scroll.set_offset({ y: this.keepY });
    cx.notify();
  }

  // 위로 올려 읽던 대화가 짧아지면서 자리가 위로 당겨졌는지 봅니다. 당겨진 자리는 늘 짧아진 대화의 맨 아래입니다.
  // 탭에 돌아온 것은 이것으로 압니다. 앱이 안 보이는 탭을 그리지 않아, wasVisible 은 그동안에도 참으로 남습니다.
  slipped() {
    const y = this.scroll.offset().y, height = this.scroll.content_size().height;
    return !this.stick && height < this.lastHeight - 1 && y < this.lastY - 1 && y + this.scroll.viewport_size().height >= height - 1;
  }

  // 마지막으로 읽던 자리로 되돌립니다. 정말로 짧아진 대화(접기 등)에 되풀이하지 않게 지금 높이를 적어 둡니다.
  keepPlace() {
    this.keepY = this.lastY;
    this.lastHeight = this.scroll.content_size().height;
    this.pinUntil = Date.now() + 1500;
  }

  // 사람이 대화를 굴리거나 끌었습니다. 바로 다시 그려 위로 올렸는지 봅니다.
  // HERDR 한국어 판: 휠 · 트랙패드로 위로 굴리면(up 이 양수) 조금만 움직여도 바로 따라가기를 끕니다.
  // 위치만 보면 천천히 굴리는 동안에는 늘 맨 아래 근처라 다시 맨 아래로 끌려갑니다. 다 보이는 짧은 대화는 굴릴 것이 없어 그대로 따라갑니다.
  touch(cx, up = 0) {
    this.touchedAt = Date.now();
    this.keepY = null;
    if (up > 0 && this.scroll.content_size().height > this.scroll.viewport_size().height + 1) {
      this.wentUp = true;
      this.stick = this.follow = false;
      this.pinUntil = 0;
      // 마지막으로 그린 뒤에 답이 늘어 맨 아래로 내려왔을 수 있습니다. 그것을 사람이 내린 것으로 읽지 않게 지금 자리에서 다시 셉니다.
      this.lastY = this.scroll.offset().y;
    } else if (up < 0) this.wentUp = false;
    cx.notify();
  }

  // 다시 그릴 때마다 맨 아래를 따라갈지 정합니다. 사용자가 위로 굴리면 멈추고, 다시 맨 아래로 오면 이어 갑니다.
  // 다른 탭을 보는 동안에도 새 글마다 그려지는데, 그때 읽는 위치 · 크기는 화면에 없는 값이라 따라가기를 바꾸지 않습니다.
  // 다시 보이면 글 높이를 새로 재는 동안 맨 아래에, 위로 올려 읽던 중이었으면 읽던 자리에 다시 맞춥니다.
  // 4KB 넘는 글은 다시 보일 때 늦게 해석되어 대화가 잠깐 짧아지고, 그때 위치가 위로 당겨집니다.
  // shown 은 찾기 · 활동에서 연 답을 보이는 중인지입니다. 그동안은 그 답 줄로 스크롤해 두고 따라가지 않습니다.
  judgeScroll(visible, shown, cx) {
    const back = visible && !this.wasVisible;
    this.wasVisible = visible;
    if (!visible) return;
    const off = this.scroll.offset(), view = this.scroll.viewport_size(), all = this.scroll.content_size();
    if (back && this.stick) this.pinUntil = Date.now() + 1500;
    else if (back || this.slipped()) this.keepPlace();
    // 1.5초 동안 되돌립니다. 긴 글이 아직 해석되지 않아 그 자리까지 못 가면 10초까지 기다리고, 그동안은 높이가 바뀔 때(grew)만 다시 맞춥니다.
    const pinned = Date.now() < this.pinUntil;
    const short = this.keepY > all.height - view.height + 1 && Date.now() < this.pinUntil + 8500;
    if (shown || this.follow || !(pinned || short)) this.keepY = null;
    if (this.keepY !== null) {
      this.scroll.set_offset({ y: this.keepY });
      if (pinned) cx?.timer.after(100, cx => cx.notify());
      return;
    }
    const bottom = off.y + view.height >= all.height - 24;
    // 위로 올라간 것은 사람이 굴리거나 끈 직후(touched)에만 따라가기를 끕니다. 글 높이를 새로 재거나 탭이 다시 보일 때 바뀌는 위치로는 끄지 않습니다.
    const touched = Date.now() - (this.touchedAt ?? 0) < 1000;
    // 스크롤 막대를 끌어 내려온 것은 아래로 굴린 것과 같습니다.
    if (touched && off.y > this.lastY + 1) this.wentUp = false;
    if (shown) this.stick = false;
    else if (this.follow || (bottom && !this.wentUp)) {
      this.stick = true;
      this.wentUp = false;
    } else if (touched && off.y < this.lastY - 1) this.stick = false;
    if (this.stick) this.scroll.scroll_to_item(1);
    // 따라가는 중이면 맨 아래에 맞춘 뒤의 자리를 적어 둡니다. 맞추기 전 자리를 적으면, 답이 늘어나는 동안 위로 끈 것을 알아보지 못합니다.
    this.lastY = this.stick ? Math.max(off.y, all.height - view.height - 24) : off.y;
    this.lastHeight = all.height;
    this.follow = this.stick && Date.now() < this.pinUntil;
    if (this.follow) cx?.timer.after(100, cx => cx.notify());
  }

  // 모델 메뉴에서 고르면 메뉴를 열어 두어 모델을 이어서 고를 수 있게 하고, 입력 칸 위 줄에서 고르면 닫습니다.
  pickEffort(value, cx) {
    this.chat.setEffort?.(value);
    if (this.menu === "effort") this.menu = null;
    cx.notify();
  }

  pick(kind, item, cx) {
    this.menu = null;
    if (kind === "model") this.chat.setModel(item.value);
    else if (kind === "mode") {
      const changed = item.value !== this.chat.mode;
      this.chat.setMode(item.value);
      // HERDR 한국어 판: 일하는 도중에 바꾸면 언제부터 적용되는지 알립니다. Codex 는 다음 메시지(turn/start)에 실어 보내고,
      // Claude · Antigravity 는 지금 세션에 바로 바꿔 다음 도구 사용부터 따릅니다.
      if (changed && this.busy) {
        this.notice(this.chat.kind === "codex"
          ? `${item.label} applies from your next message. This turn keeps the access it started with.`
          : `${item.label} applies from its next tool use.`, "dim");
      }
    }
    this.input.focus();
    cx.notify();
  }

  // 입력 칸의 글이 ↑ 로 되부른 그대로인지입니다(고치면 되부르기를 끝냄).
  recalling(value) {
    return this.recallAt != null && value === this.recalled;
  }

  // HERDR 한국어 판: 여러 줄 입력 칸은 ↑↓ 를 커서에 먼저 써서 key() 까지 오지 않습니다.
  // 목록이 열려 있거나 보낸 질문을 되부를 수 있을 때만 넘겨받고, 그 밖에는 입력 칸이 커서를 옮깁니다(vendor B37).
  wantsArrows() {
    const value = this.input.value();
    return Boolean(this.suggest?.items?.length) || (!this.menu && (value === "" || this.recalling(value)));
  }

  // 그리는 동안(render)에는 입력 칸을 바꿀 수 없어, 거기서는 달라졌을 때만 다음 차례로 미뤄 부릅니다.
  passArrows() {
    const on = this.wantsArrows();
    if (on === this.arrowsOut) return;
    this.input.arrows_out?.(on);
    this.arrowsOut = on;
  }

  // HERDR 한국어 판: 입력 칸이 비었을 때 ↑ 는 전에 보낸 질문을, ↓ 는 더 나중 질문을 불러옵니다(셸 기록처럼).
  // 불러온 글을 고치면 거기서 멈춥니다. 수식 키를 같이 누르면 쓰지 않습니다.
  recall(e, cx) {
    const m = e.modifiers ?? {};
    if (this.menu || m.shift || m.control || m.alt || m.platform || (e.key !== "up" && e.key !== "down")) return false;
    const now = this.input.value();
    const sent = this.entries.filter(x => x.kind === "user" && typeof x.text === "string" && x.text.trim()).map(x => x.text);
    if (this.recallAt != null && now !== sent[this.recallAt]) this.recallAt = null;
    if (this.recallAt == null && (now !== "" || e.key === "down")) return false;
    if (e.key === "up") {
      const at = this.recallAt == null ? sent.length - 1 : this.recallAt - 1;
      if (at < 0) return true;
      this.recallAt = at;
      this.recalled = sent[at];
      this.input.set_value(sent[at]);
    } else {
      const at = this.recallAt + 1;
      this.recallAt = at < sent.length ? at : null;
      this.recalled = sent[at];
      this.input.set_value(at < sent.length ? sent[at] : "");
    }
    // 불러온 글 끝에서 이어 쓰게 커서를 끝에 둡니다.
    const end = this.input.value().length;
    this.input.set_selected_range({ start: end, end });
    cx.notify();
    return true;
  }

  // HERDR 한국어 판: 대화 안 찾기입니다. 질문 · 답 · 도구 이름 · 내용 · 출력에서 찾고(대소문자 무시), 지금 일치 항목의 앞뒤를 보입니다.
  // HERDR 한국어 판: 찾기 단축키(terminal.search)는 키보드가 다른 자리에 있어도 이 창의 찾기를 엽니다. 앱이 누른 그 자리에서 불러, 바로 친 글자도 찾기 칸에 들어갑니다(src/window.rs).
  onFind(cx) {
    if (!this.panel && !this.stats) this.openFind(cx);
  }

  openFind(cx) {
    if (!this.finding) {
      const state = InputState.new({ placeholder: "Find in chat" });
      state.on("change", (_e, cx) => { this.finding.at = 0; this.finding.scrolled = null; cx.notify(); });
      state.on("submit", (e, cx) => this.stepFind(e?.shift ? -1 : 1, cx));
      state.on("focus", (_e, cx) => { this.findFocused = true; cx.notify(); });
      state.on("blur", (_e, cx) => { this.findFocused = false; cx.notify(); });
      this.finding = { state, at: 0, scrolled: null };
    }
    this.finding.state.focus();
    cx.notify();
  }

  closeFind(cx) {
    this.finding = null;
    this.findFocused = false;
    // HERDR 한국어 판: 활동에서 연 답을 보던 중이면 그 답으로 다시 스크롤합니다.
    if (this.revealing) this.revealing.scrolled = null;
    this.follow = true;
    this.stick = true;
    this.input.focus();
    cx.notify();
  }

  // HERDR 한국어 판: 활동 탭에서 누른 답의 위치(entries 안 번호)입니다. 못 찾으면 -1 입니다. 이 순서로 찾습니다.
  // 1) 기록을 다시 불러와도 남는 id(stable: Claude 메시지 id · Codex 항목 id)
  // 2) 같은 탭이면 항목 번호(entry, 탭을 다시 열면 바뀜)와 첫 줄(check)이 맞는 것
  // 3) 첫 줄이 같은 답 가운데 끝에서 nth 번째(흔한 첫 줄이어도 그 뒤에 같은 첫 줄이 몇 개였는지로 가림)
  revealIndex() {
    const r = this.revealing;
    if (!r) return -1;
    const same = e => !r.check || activityLine(e) === r.check;
    if (r.stable) {
      const ids = this.entries.map((e, i) => [e, i]).filter(([e]) => (e.item ?? e.message) === r.stable);
      const hit = ids.find(([e]) => same(e)) ?? ids[0];
      if (hit) return hit[1];
    }
    if (r.entry != null) {
      const i = this.entries.findIndex(e => e.key === r.entry);
      if (i >= 0 && same(this.entries[i])) return i;
    }
    if (!r.check) return -1;
    const hits = [];
    for (let i = this.entries.length - 1; i >= 0; i--) if (ACTIVITY_KINDS.has(this.entries[i].kind) && same(this.entries[i])) hits.push(i);
    return hits.length ? hits[Math.min(r.nth ?? 0, hits.length - 1)] : -1;
  }

  closeReveal(cx) {
    this.revealing = null;
    this.follow = true;
    this.stick = true;
    cx.notify();
  }

  // 활동에서 연 답 줄입니다: 찾았으면 "활동에서 연 답 · 전체 대화 보기", 찾는 중이면 그 안내, 못 찾았으면 그 안내와 닫기.
  revealBar(t, found) {
    if (!found && !this.revealing?.missed) {
      return h_flex().id("chat-reveal").flex_none().gap(6).px(12).py(6).items_center().border_b_1().border_color(t.border).text_size(12)
        .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child("Looking for that answer…"))
        .child(h_flex().id("reveal-close").h(22).px(8).flex_none().items_center().rounded(5).cursor_pointer().text_color(t.dim)
          .hover(st => st.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => this.closeReveal(cx)).child("Close"));
    }
    const btn = (id, label, act) => h_flex().id(id).h(22).px(8).flex_none().items_center().rounded(5).cursor_pointer().text_color(t.dim)
      .hover(st => st.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => act(cx)).child(label);
    return h_flex().id("chat-reveal").flex_none().gap(6).px(12).py(6).items_center().border_b_1().border_color(t.border).text_size(12)
      .child(div().flex_1().min_w(0).truncate().text_color(found ? t.foreground : t.dim)
        .child(found ? "Answer opened from Activity" : "Couldn't find that answer in this chat. Load earlier messages, then open it again from Activity."))
      .child(btn("reveal-close", found ? "Show whole chat" : "Close", cx => this.closeReveal(cx)));
  }

  // 일치하는 항목의 위치(entries 안 번호)들입니다.
  findMatches() {
    const q = String(this.finding?.state.value() ?? "").trim().toLowerCase();
    if (!q) return [];
    // HERDR 한국어 판: 앱이 넣은 알림 줄은 화면에 번역돼 보이므로 번역된 글로도 찾습니다.
    const text = e => [e.text, e.kind === "notice" && typeof e.text === "string" ? translate(e.text) : null, e.target, e.detail, e.output]
      .filter(x => typeof x === "string").join("\n").toLowerCase();
    const out = [];
    this.entries.forEach((e, i) => { if (text(e).includes(q)) out.push(i); });
    return out;
  }

  stepFind(by, cx) {
    const n = this.findMatches().length;
    if (!this.finding || !n) return;
    this.finding.at = (this.finding.at + by + n) % n;
    this.finding.scrolled = null;
    cx.notify();
  }

  findBar(t, matches) {
    const f = this.finding;
    const at = matches.length ? Math.min(f.at, matches.length - 1) + 1 : 0;
    const btn = (id, label, act) => h_flex().id(id).h(22).px(6).flex_none().items_center().rounded(5).cursor_pointer().text_color(t.dim)
      .hover(st => st.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => act(cx)).child(label);
    return h_flex().id("chat-find").flex_none().gap(6).px(12).py(6).items_center().border_b_1().border_color(t.border).text_size(12)
      .child(div().flex_1().min_w(0).h(26).px(8).flex().items_center().rounded(6).border_1().border_color(this.findFocused ? t.accent : t.border)
        .on_mouse_down("left", (_ev, cx) => cx.stop_propagation()).child(Input.new(f.state).w_full().text_size(12.5).text_color(t.foreground)))
      .child(div().flex_none().text_color(t.dim).child(matches.length ? raw(`${at}/${matches.length}`) : String(f.state.value() ?? "").trim() ? "No matches" : ""))
      .child(btn("find-prev", "↑", cx => this.stepFind(-1, cx)))
      .child(btn("find-next", "↓", cx => this.stepFind(1, cx)))
      .child(btn("find-close", "×", cx => this.closeFind(cx)));
  }

  key(e, cx) {
    // HERDR 한국어 판: ⌘F(윈도우 · 리눅스는 Ctrl+F)로 대화 안 찾기를 열고, 찾기 칸에서 Esc 로 닫습니다. ↑↓ 는 일치 항목을 오갑니다.
    const mods = e.modifiers ?? {};
    if (e.key === "f" && (mods.platform || (window()?.platform !== "macos" && mods.control)) && !mods.shift && !mods.alt) {
      this.openFind(cx);
      cx.stop_propagation();
      return;
    }
    if (this.finding && this.findFocused && ["escape", "up", "down"].includes(e.key)) {
      if (e.key === "escape") this.closeFind(cx);
      else this.stepFind(e.key === "up" ? -1 : 1, cx);
      cx.stop_propagation();
      return;
    }
    // @ · / 목록이 열려 있으면 ↑↓ 로 고르고 Tab 으로 넣고 Esc 로 닫습니다(Enter 는 입력 칸의 submit 이 넣음).
    const s = this.suggest;
    if (s?.items?.length && ["up", "down", "tab", "escape"].includes(e.key)) {
      if (e.key === "up") s.at = (s.at + s.items.length - 1) % s.items.length;
      else if (e.key === "down") s.at = (s.at + 1) % s.items.length;
      if (["up", "down"].includes(e.key)) this.suggestScroll.scroll_to_item(s.rows?.[s.at] ?? s.at);
      else if (e.key === "tab") this.acceptSuggest(cx);
      else this.suggest = null;
      cx.stop_propagation();
      cx.notify();
      return;
    }
    if (this.recall(e, cx)) { cx.stop_propagation(); return; }
    if (e.key !== "escape") return;
    if (this.menu) this.menu = null;
    // HERDR 한국어 판: 활동에서 연 답을 보던 중이면 Esc 는 그것을 닫습니다(일하는 에이전트를 멈추지 않음).
    else if (this.revealing) this.closeReveal(cx);
    else if (this.busy || this.moreAt) this.stop(cx);
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  // ---- 상태 ----

  waiting() {
    return this.entries.some(e => (e.ask && !e.ask.picked) || (e.form && !e.form.done));
  }

  // 창 머리에 상태(승인 대기 ●, 작업 중 ⋯)와 대화 제목을 답니다.
  // 탭 이름은 그 탭의 대화 창 이름을 이은 것입니다(Claude · Codex 를 나란히 열면 둘 다 보입니다).
  retitle() {
    if (!this.tab) return;
    const mark = this.waiting() ? "● " : this.busy ? "⋯ " : "";
    const name = `${mark}${this.title}`;
    // 자기 창 id(paneId)를 알면 그 창만 고칩니다. 막 나눈 창은 목록에 늦게 들어와, 같은 탭의 다른 대화 창으로 대신하면 그 이름을 덮습니다.
    const all = panes();
    const mine = this.pane ? all.find(x => x.pane === this.pane) : all.find(x => x.tab === this.tab && x.mod === "chat");
    if (name === this.shownTitle && mine?.name === name) return;
    this.shownTitle = name;
    if (mine && mine.name !== name) run("pane.rename", { pane: mine.pane, name });
    // 탭의 대화 창 이름을 창 순서대로 잇습니다(자기 창이 아직 목록에 없으면 끝에 둡니다).
    const names = all.filter(x => x.tab === this.tab && x.mod === "chat").map(x => (x.pane === mine?.pane ? name : x.name || ""));
    if (!mine) names.push(name);
    run("tab.rename", { id: this.tab, name: names.length > 1 ? names.filter(Boolean).join(" | ") : name });
  }

  // HERDR 한국어 판: 대화 목록에서 이 대화의 이름을 바꾸면(relay.js 의 rememberRename) 탭 · 창 이름도 따라 바꿉니다.
  // 보이지 않는 탭은 그려지지 않으므로 1초마다 도는 고리에서 봅니다. 에이전트에 다 붙은 뒤(started)여야 claude 에도 알릴 수 있습니다.
  followRename() {
    const to = this.started ? renameOf(this.chat.kind, this.chat.session ?? this.chat.thread) : null;
    if (!to || to.at <= this.renamedAt) return;
    const title = `${this.chat.name}: ${short(to.title)}`;
    // 도는 claude 에도 새 이름을 알립니다(안 그러면 claude 가 옛 이름을 다시 써서 목록 이름이 되돌아감).
    // 0.1.41 까지 저장한 탭(renamedAt 0)의 제목이 이미 같으면 그때 알린 것이라 또 보내지 않습니다.
    // 이름을 바꾼 뒤에 띄운 claude 는 기록에서 읽어 이미 알고, 그 뒤 터미널에서 또 바꾼 이름을 덮지 않게 보내지 않습니다.
    if (to.at > this.bornAt && (this.renamedAt || title !== this.title)) this.chat.renameLive?.(to.title);
    this.renamedAt = to.at;
    this.title = title;
    this.save();
    this.retitle();
  }

  // 다른 앱을 보고 있을 때만 시스템 알림을 띄웁니다. 앱 안에서는 앱이 중계 상태로 토스트 · 소리를 냅니다(src/window.rs 의 alert).
  // 중계 없이 띄운 대화(윈도우)는 앱이 상태를 모르므로, 이 탭을 보고 있지 않으면 띄웁니다.
  attention(kind) {
    const mine = this.pane ? panes().find(x => x.pane === this.pane) : panes().find(x => x.tab === this.tab && x.mod === "chat");
    this.logActivity(kind, Boolean(window()?.active && mine?.focused));
    // HERDR 한국어 판: 중계로 도는 대화는 앱이 그 터미널의 에이전트 알림으로 알리므로(src/window.rs), 여기서 또 알리면 두 번 옵니다.
    if (this.chat.relay || (window()?.active && mine?.focused)) return;
    systemNotify({ tag: `chat-${this.tab ?? this.keys}`, title: this.title, body: kind === "ask" ? "Needs your approval" : "Finished" });
  }

  // HERDR 한국어 판: 이 대화의 터미널이 hc run 으로 띄운 하위 터미널(terminals() 의 parent)을 1초마다 봅니다.
  // 승인 · 입력을 기다리게 되면, 일을 마치면(에이전트가 쉬거나 프로그램이 끝나면) 알림 줄을 남기고 결과 읽기 · 열기 단추를 답니다.
  // 처음 볼 때 이미 있던 하위 터미널은 알리지 않습니다(다시 붙은 대화).
  // 떠서 준비만 된 에이전트는 마친 것이 아니므로 일하는 것을 본 뒤에만 알리고, 막힘은 뜨면서 잠깐 그럴 때가 있어 BLOCKED_HOLD 만큼 이어질 때 알립니다.
  watchChildren() {
    const me = this.chat?.terminal;
    if (!me) return false;
    const before = this.children, at = Date.now();
    const ended = t => Boolean(t.state && t.state !== "live");
    // terminals() 의 status 는 낱말입니다(api/herdr.d.ts). 에이전트가 아닌 프로그램은 null 이라, 끝날 때까지 일하는 것으로 봅니다.
    const stateOf = t => ended(t) || t.status === "done" || t.status === "idle" ? "done" : t.status === "blocked" ? "blocked" : "working";
    const now = new Map(terminals().filter(t => t.parent === me).map(t => {
      const was = before?.get(t.address), state = stateOf(t), same = was?.state === state;
      return [t.address, {
        name: t.name || t.address, state, code: t.exit_code ?? null, outlives: t.die_with_parent === false, ended: ended(t),
        worked: t.status === "working" || (was?.state !== "done" && Boolean(was?.worked)), since: same ? was.since : at, told: same ? was.told : !before,
      }];
    }));
    this.children = now;
    for (const address of now.keys()) (this.family ??= new Set()).add(address);
    if (!before) return false;
    let changed = false;
    const tell = (address, c, text) => {
      this.add({ kind: "notice", tone: "dim", text, child: { address, name: c.name } });
      changed = true;
    };
    for (const [address, c] of now) {
      const was = before.get(address);
      if (!was) continue;
      if (c.state === "blocked") {
        if (c.told || at - c.since < BLOCKED_HOLD) continue;
        c.told = true;
        tell(address, c, `${c.name} is waiting for approval or input`);
      } else if (c.state === "done" && was.state !== "done" && (c.ended || was.worked)) tell(address, c, `${c.name} finished its work`);
    }
    for (const [address, c] of before) {
      if (!now.has(address) && c.state !== "done") tell(address, c, `${c.name} has ended`);
    }
    return changed;
  }

  // 하위 터미널의 마지막 출력을 알림 줄 아래에 펼칩니다(hc read). 터미널이 없어졌으면 그렇게 적습니다.
  readChild(e, cx) {
    if (e.result !== undefined) { e.open = !e.open; cx.notify(); return; }
    e.result = null;
    e.open = true;
    cx.notify();
    cx.spawn(async cx => {
      try {
        const r = await hc(["read", "--lines", "60", e.child.address]);
        e.result = r.code === 0 ? tail(r.stdout.replace(/\s+$/, ""), 60) : "This terminal is no longer available.";
      } catch (err) {
        e.result = String(err?.message ?? err);
      }
      cx.notify();
    });
  }

  // HERDR 한국어 판: 활동 피드(왼쪽 메뉴 활동 탭 · Dock 배지)에 한 건 적습니다: 끝남(done) · 오류(error) · 승인 기다림(ask).
  // 보고 있던 대화의 일은 읽음으로 적습니다. 최근 60건까지 둡니다.
  logActivity(kind, read) {
    let k = kind === "ask" ? "ask" : "done";
    for (let i = this.entries.length - 1; k === "done" && i >= 0 && !asksTurn(this.entries[i]); i--) {
      if (this.entries[i].kind === "notice" && this.entries[i].tone === "error") k = "error";
    }
    // 이번 턴(마지막 사용자 글 뒤)에서 찾습니다. 답 글이 없는 턴(오류 · 도구만)은 그 턴의 알림이나 마지막 항목을 가리킵니다.
    let from = this.entries.length - 1;
    while (from >= 0 && !asksTurn(this.entries[from])) from--;
    const turn = this.entries.slice(from + 1).reverse();
    const last = k === "ask"
      ? [...this.entries].reverse().find(e => (e.ask && !e.ask.picked) || (e.form && !e.form.done))
      : turn.find(e => e.kind === "assistant" && e.text) ?? turn.find(e => e.kind === "notice") ?? turn[0];
    const preview = k === "ask" ? `${last?.verb ?? ""} ${last?.target ?? last?.form?.title ?? ""}`.trim() : String(last?.text ?? last?.target ?? "").replace(/\s+/g, " ").slice(0, 160);
    // 활동 탭에서 누르면 이 대화로 와서 그 답을 보여 주도록, 세션(닫힌 대화를 다시 열 때) · 항목 번호 · 다시 불러와도 남는 id ·
    // 답의 첫 줄 · 그 뒤에 첫 줄이 같은 답이 몇 개였는지를 같이 적습니다(main.js 의 revealIndex 가 이 순서로 찾음).
    const check = last ? activityLine(last) || null : null;
    const at = last ? this.entries.indexOf(last) : -1;
    const nth = check && at >= 0 ? this.entries.slice(at + 1).filter(e => ACTIVITY_KINDS.has(e.kind) && activityLine(e) === check).length : 0;
    const item = {
      id: `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`, at: Date.now(), kind: k, title: this.title, preview, pane: this.pane, read,
      agent: this.chat.kind, session: this.chat.session ?? this.chat.thread ?? null, folder: this.folder ?? null, entry: last?.key ?? null, check,
      stable: last?.item ?? last?.message ?? null, nth,
    };
    setShared("chat.activity", [item, ...(shared("chat.activity") ?? [])].slice(0, 60));
  }

  // ---- 그리기 ----

  // HERDR 한국어 판: 지금 돌고 있는 하위 에이전트(Claude 의 Agent 도구 · Codex 의 spawn_agent)를 공유 값 chat.subagents 에
  // 이 대화의 터미널 주소별로 둡니다: { t7: [{ key, name, model, since }] }. since 는 시작한 때(ms)이고, 기록을 읽기 전에는 이 탭이 처음 본 때입니다. 왼쪽 에이전트 목록(sheet-side)이 이 대화 줄 아래에 그립니다.
  publishSubagents() {
    const address = this.chat?.terminal ?? null;
    // 도구 항목은 앞에서 도는 하위 에이전트이고, 백그라운드로 띄운 Claude 하위 에이전트는 작업 목록(local_agent)에만 남습니다.
    // 같은 설명이면 하나로 두고, 모델은 같은 설명의 Agent 항목(고른 모델 또는 실제 모델)에서 가져옵니다.
    const agentsRun = this.entries.filter(e => e.kind === "tool" && e.verb === "Agent");
    const running = agentsRun.filter(e => e.status === "running");
    const modelOf = name => agentsRun.findLast?.(e => e.target === name)?.model ?? agentsRun.filter(e => e.target === name).at(-1)?.model ?? null;
    const list = address ? [
      ...running.map(e => ({ key: `e${e.key}`, name: e.target || "Agent", model: e.model ?? null, since: e.since ??= Date.now() })),
      ...this.tasks.filter(x => x.kind === "local_agent" && !running.some(e => e.target === x.description))
        .map(x => ({ key: `k${x.id}`, name: x.description || x.agent || "Agent", model: x.model ?? modelOf(x.description), since: x.since ?? x.started ?? null })),
    ] : [];
    const sig = JSON.stringify([address, list]);
    if (sig === this.subagentsSig) return;
    const all = { ...(shared(SUBAGENTS) ?? {}) };
    if (this.subagentsAt && this.subagentsAt !== address) delete all[this.subagentsAt];
    if (address && list.length) all[address] = list;
    else if (address) delete all[address];
    this.subagentsSig = sig;
    this.subagentsAt = address;
    setShared(SUBAGENTS, all);
  }

  // HERDR 한국어 판: 폰이 보고 있는 하위 에이전트가 한 일을 <앱 폴더>/data/phone/sub-<창 id>.json 에 3초마다 둡니다(src/phone.rs 의 sub_log 가 읽음).
  // { key: { name, model, status, since, at, steps, report } } 이고, key 는 publishSubagents 의 것입니다.
  // 폰이 보는 동안 부탁(remote.json 의 subagent)이 이어지고, 45초 동안 없으면 그만두고 지웁니다. 공유 값은 바뀔 때마다 모든 창을 다시 그려 쓰지 않습니다.
  async writeSubLogs() {
    const now = Date.now();
    if (!this.subWanted?.size || this.subWriting || now - (this.subAt ?? 0) < 3000) return;
    this.subWriting = true;
    this.subAt = now;
    const file = `${appHome()}/data/phone/sub-${this.pane}.json`;
    try {
      const out = {};
      for (const [key, want] of this.subWanted) {
        if (want.until < now) this.subWanted.delete(key);
        else out[key] = await this.subLog(key, want);
      }
      if (this.subWanted.size) await writeTextFile(file, JSON.stringify(out));
      else await removeFile(file);
    } catch {
      // 다음 3초에 다시 씁니다.
    } finally {
      this.subWriting = false;
    }
  }

  // 하위 에이전트 하나가 한 일입니다. 도구 항목(e…)은 그 항목으로, 작업 목록에만 있는 것(k…)은 작업 id 로 찾습니다.
  // 끝나면 목록에서 빠지므로, 처음 찾은 것(이름 · 모델 · 항목)을 want 에 들고 있습니다.
  async subLog(key, want) {
    const id = key.slice(1), listed = (shared(SUBAGENTS)?.[this.chat?.terminal] ?? []).find(x => x.key === key);
    const task = key[0] === "k" ? this.tasks.find(x => x.id === id) : null;
    want.entry ??= key[0] === "e" ? this.entries.find(e => e.kind === "tool" && e.verb === "Agent" && String(e.key) === id) : { task: id };
    const e = want.entry;
    if (!e) return null;
    if (listed) Object.assign(want, { name: listed.name, model: listed.model, since: listed.since });
    const steps = await this.chat.subagentLog?.(e).catch(() => null) ?? null;
    if (task && e.since) task.since = e.since;
    const status = key[0] === "k" ? (task ? "working" : "done") : e.status === "running" ? "working" : e.status === "done" ? "done" : "stopped";
    return { name: want.name ?? e.target ?? null, model: e.model ?? want.model ?? null, status, since: e.since ?? want.since ?? null, at: Date.now(),
      steps: steps?.map(s => ({ kind: s.kind, text: s.text.length > 2000 ? `${s.text.slice(0, 2000)}…` : s.text })) ?? null,
      report: status === "done" && e.output ? String(e.output).slice(0, 6000) : null };
  }

  // HERDR 한국어 판: 앱을 끄기 전에 쓰던 글 · 붙인 그림과 파일 · 대기열을 되살립니다. 되살린 대기열은 저절로 보내지 않고 이어 보내기를 기다립니다.
  restoreDraft() {
    const d = loadDraft(this.pane);
    if (!d) return;
    if (d.content && d.tables && typeof d.tables === "object") {
      this.tables = new Map(Object.entries(d.tables).filter(([, rows]) => Array.isArray(rows) && rows.length).map(([id, rows]) => [id, { rows, md: markdownTable(rows) }]));
      this.tableSeq = Math.max(0, ...[...this.tables.keys()].map(id => Number(id.split("-")[1]) || 0));
      this.input.set_value(d.content);
    } else if (d.text) this.input.set_value(String(d.text));
    // 그림은 경로만 두었다가 다시 읽습니다(droppedFiles). 지워져 읽지 못한 그림은 수를 알립니다.
    let lost = 0;
    const images = (paths) => {
      const want = Array.isArray(paths) ? paths.filter(p => typeof p === "string") : [];
      if (!want.length) return [];
      let got = [];
      try { got = droppedFiles(want).images; } catch { got = []; }
      lost += want.length - got.length;
      return got;
    };
    const files = (list) => Array.isArray(list) ? list.filter(f => f && typeof f.path === "string") : [];
    this.images = images(d.images);
    this.files = files(d.files);
    const queue = Array.isArray(d.queue) ? d.queue : [];
    this.queue = queue.filter(q => q && (q.text || (q.files ?? []).length || (q.images ?? []).length))
      // HERDR 한국어 판: 맡긴 일의 알림은 다시 켠 뒤에도 알림으로 둡니다. note 가 없는 것은 옛 판이 남긴 것이라 글로 알아봅니다.
      .map(q => {
        const note = q.note === undefined ? noteOf(q.text) : q.note, at = Date.now();
        return { id: ++this.queueSeq, text: String(q.text ?? ""), images: images(q.images), files: files(q.files), ...(note ? { note, at, after: at + (note.kind === "blocked" ? BLOCKED_HOLD : 0) } : {}) };
      });
    if (this.queue.length) this.queuePaused = true;
    if (lost > 0) this.notice(`${lost} attached images could not be restored. Attach them again.`);
    this.draftSaved = null;
  }

  // HERDR 한국어 판: 쓰던 글과 대기열이 바뀌었으면 저장합니다(입력이 바뀔 때와 그릴 때 부름).
  persistDraft() {
    if (!this.pane || checking()) return;
    // HERDR 한국어 판: 입력 칸에 붙인 그림 · 파일과 대기열의 그림도 남깁니다(그림은 경로만).
    // HERDR 한국어 판: 표 칩이 있으면 칩째 글(content)과 표를 같이 남겨, 되살릴 때 칩으로 돌아옵니다.
    const tables = this.tables.size ? Object.fromEntries([...this.tables].map(([id, table]) => [id, table.rows])) : null;
    const draft = {
      text: this.input.value() ?? "", images: this.images.map(i => i.path), files: this.files,
      ...(tables ? { content: this.input.content?.() ?? null, tables } : {}),
      queue: this.queue.map(q => ({ text: q.text ?? "", files: q.files ?? [], images: (q.images ?? []).map(i => i.path), note: q.note ?? null })),
    };
    const key = JSON.stringify(draft);
    if (key === this.draftSaved) return;
    this.draftSaved = key;
    saveDraft(this.pane, draft);
  }

  render(cx) {
    if (this.stats) return statsView(theme());
    this.persistDraft();
    // 아래부터는 입력 칸이 있는 대화 탭입니다(대화 목록 · 통계는 위에서 끝남).
    if (this.panel) return this.panel.render(theme());
    if (this.wantsArrows() !== this.arrowsOut) cx?.timer.after(0, () => this.passArrows());
    this.publishSubagents();
    if (this.deliverySlot()) cx?.timer.after(0, cx => this.takeDelivery(cx));
    // 탭을 끌어 다른 탭에 붙이면 이 창의 탭이 바뀝니다. 자기 탭을 다시 잡고 그 탭 이름을 고칩니다.
    const tab = this.pane ? panes().find(x => x.pane === this.pane)?.tab : null;
    if (tab && tab !== this.tab) {
      this.tab = tab;
      this.shownTitle = null;
      cx?.timer.after(0, () => this.retitle());
    }
    const t = theme();
    const mono = settings().font_family ?? "JetBrains Mono";
    // HERDR 한국어 판: 앞 항목 더 보기(shownMore)로 숨긴 항목을 300개씩 더 그립니다.
    const shown = this.entries.slice(-(SHOWN + (this.shownMore ?? 0)));
    const rows = [];
    const hidden = this.entries.length - shown.length;
    if (hidden > 0) rows.push(h_flex().gap(6).items_center().text_size(11.5).text_color(t.dim)
      .child(div().child(`${hidden} earlier items hidden`))
      .child(this.chip(t, "show-earlier", "Show earlier", cx => { this.shownMore = (this.shownMore ?? 0) + SHOWN; this.follow = false; this.stick = false; cx.notify(); })));
    // 다 보이는데 기록을 끝 일부만 읽었으면(Claude 의 긴 대화) 앞 기록을 더 불러옵니다.
    else if (this.historyCut && typeof this.chat.loadEarlier === "function" && !this.busy) rows.push(h_flex().gap(6).items_center().text_size(11.5).text_color(t.dim)
      .child(this.chip(t, "load-earlier", "Load earlier messages", cx => this.launch(cx, async cx => {
        await this.chat.loadEarlier(cx);
        this.shownMore = this.entries.length;
        this.follow = false;
        this.stick = false;
      }))));
    if (!this.entries.length) rows.push(this.empty(t));
    for (const e of shown) {
      const row = this.entry(e, t, mono);
      if (row) rows.push(row);
    }
    // HERDR 한국어 판: 활동 탭에서 이 대화의 답을 눌렀으면(공유 값 chat.reveal) 그 답을 찾기처럼 보여 줍니다.
    // 다시 연 대화는 불러오기가 끝날 때까지(20초) 기다렸다가 찾고, 못 찾으면 안내 줄을 둡니다.
    const ask = shared("chat.reveal");
    // 막 누른 것(10초 안)만 씁니다. 공유 값은 저장돼 남으므로, 앱을 다시 켠 뒤 예전 요청이 다시 걸리지 않게 합니다.
    // 이미 열린 칸은 불러오기를 기다릴 것이 없어 3초 안에 못 찾으면 못 찾은 것으로 봅니다.
    if (ask?.pane && ask.pane === this.pane && ask.nonce !== this.revealNonce && Date.now() - (ask.nonce ?? 0) < 10000) {
      this.revealNonce = ask.nonce;
      this.revealing = { entry: ask.entry ?? null, stable: ask.stable ?? null, check: ask.check ?? null, nth: ask.nth ?? 0, scrolled: null, until: Date.now() + 3000 };
    }
    const revealAt = this.finding ? -1 : this.revealIndex();
    if (this.revealing && revealAt < 0 && !this.revealing.missed && Date.now() > this.revealing.until) this.revealing.missed = true;
    if (this.revealing && revealAt < 0 && !this.revealing.missed && !this.revealTick) {
      // cx 가 없는 그리기(시험 등)에서는 타이머를 못 걸어, 다음 그리기에서 다시 걸 수 있게 표시하지 않습니다.
      if (cx) {
        this.revealTick = true;
        cx.timer.after(1000, cx => { this.revealTick = false; cx.notify(); });
      }
    }
    // HERDR 한국어 판: 찾는 중이면 지금 일치 항목의 앞뒤만 대화 줄 상자의 바로 아래 자식으로 그려, 그 항목으로 스크롤합니다.
    // 활동에서 연 답도 같은 방식입니다.
    const matches = this.finding ? this.findMatches() : [];
    let found = null;
    const marked = this.finding && matches.length ? this.finding : revealAt >= 0 ? this.revealing : null;
    if (marked) {
      const cur = marked === this.finding ? matches[Math.min(this.finding.at, matches.length - 1)] : revealAt;
      const from = Math.max(0, cur - 3), to = Math.min(this.entries.length, cur + 12);
      found = [];
      for (let i = from; i < to; i++) {
        const row = this.entry(this.entries[i], t, mono);
        if (!row) continue;
        found.push(i === cur ? div().w_full().pl(8).border_l_2().border_color(t.accent).child(row) : row);
        if (i === cur) found.target = found.length - 1;
      }
      if (marked.scrolled !== cur && found.target !== undefined) {
        marked.scrolled = cur;
        this.stick = false;
        this.scroll.scroll_to_item(found.target);
      }
    }
    // 일하는 동안 턴을 시작한 뒤 지난 시간(분:초)을 붙입니다. 긴 생각 · 오래 도는 도구에도 멈춘 것이 아님을 보이려는 것입니다.
    if (!this.busy) this.busySince = this.compactSince = null;
    else this.busySince ??= Date.now();
    if (this.busy && !this.waiting()) {
      const row = (text, since) => h_flex().gap(6).text_size(12).text_color(t.dim).child(text).child(raw(clock(Date.now() - since)));
      rows.push(this.compactSince
        ? v_flex().gap(2).child(row("Compacting the conversation…", this.compactSince))
          .child(div().text_size(11.5).text_color(t.dim).child("A long chat can take several minutes. It then continues where it left off."))
        : row("Working…", this.busySince));
    }
    const visible = this.onScreen();
    this.judgeScroll(visible, Boolean(this.finding) || revealAt >= 0, cx);
    // 지난 시간을 늘리려고 1초 뒤에 다시 그립니다. 한 번에 하나만 걸어 둡니다.
    if (visible && this.busy && !this.ticking) {
      this.ticking = true;
      cx?.timer.after(1000, cx => { this.ticking = false; if (this.busy) cx.notify(); });
    }
    return v_flex().id("chat").track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .on_drop((e, cx) => this.drop(e.paths, cx))
      .size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(13)
      // 창 제목(위 탭 이름 줄)과 대화를 선으로 나눕니다.
      .border_t_1().border_color(t.border)
      .when(Boolean(this.finding), el => el.child(this.findBar(t, matches)))
      .when(!this.finding && Boolean(this.revealing), el => el.child(this.revealBar(t, revealAt >= 0)))
      .child(v_flex().id("chat-log").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).px(16).py(12)
        .on_scroll_wheel((e, cx) => this.touch(cx, Math.abs(e.delta.y) > Math.abs(e.delta.x) ? e.delta.y : 0))
        .on_mouse_move((e, cx) => { if (e.pressed_button === "left") this.touch(cx); })
        // 글 높이는 그린 뒤에도 마크다운 · 표를 재며 늘어납니다. 줄 전체를 한 상자에 담아 높이가 바뀔 때마다 맨 아래에 다시 맞춥니다.
        .when(!found, el => el.child(v_flex().id("chat-rows").w_full().gap(10).on_size_change((_size, cx) => this.grew(cx)).children(rows))
          // 맨 아래 표시입니다. scroll_to_item(1) 이 이 줄을 화면에 넣어 맨 아래로 갑니다.
          .child(div().h(1).flex_none()))
        .when(Boolean(found), el => el.gap(10).children(found ?? [])))
      .child(this.composer(t));
  }

  menuView(t) {
    const kind = this.menu;
    const items = kind === "model" ? menuModels(this.chat.kind, this.chat.models, this.chat.model) : this.chat.modes;
    // HERDR 한국어 판: 모델 ✓ 는 지금 실제로 도는 모델의 항목에 둡니다(claude.js 의 runningModel, 없으면 고른 항목).
    const current = kind === "model" ? this.chat.runningModel ?? this.chat.model : this.chat.mode;
    // 스크롤 막대 감싸개(overflow_y_scrollbar)는 최대 높이까지 채워 빈 공간이 생겨, 높이가 항목에 맞는 overflow_y_scroll 을 씁니다.
    const list = v_flex().id("chat-menu").w_full().flex_none().max_h(360).overflow_y_scroll().px(6).py(5)
      .rounded(8).border_1().border_color(t.border).bg(t.background).text_size(12.5);
    const check = item => div().w(12).flex_none().text_color(t.accent).child(item.value !== undefined && item.value === current ? "✓" : "");
    const row = (item, i) => h_flex().id(`menu-${i}`).px(8).gap(8).rounded(6).flex_none().cursor_pointer()
      .hover(s => s.bg(t.selected)).on_click((_e, cx) => this.pick(kind, item, cx));
    // 모델 메뉴 맨 위에는 VS Code 처럼 지금 모델이 고를 수 있는 추론 수준을 둡니다.
    const efforts = kind === "model" ? this.chat.efforts ?? [] : [];
    // 모드 · 모델은 VS Code 메뉴처럼 이름 아래에 설명을 둡니다.
    // HERDR 한국어 판: 모드 메뉴에는 새 대화의 기본 모드 표시와, 지금 모드를 기본으로 삼는 줄을 둡니다.
    const defaults = shared(DEFAULT_MODES) ?? {};
    const preferred = kind === "mode" ? defaults[this.chat.kind] : undefined;
    return list.when(efforts.length > 0, el => el.child(this.effortRow(t, "menu-effort").pt(3).pb(7).mb(3).border_b_1().border_color(t.border))).children(items.map((item, i) => row(item, i).py(4).items_start()
      .child(check(item))
      .child(v_flex().flex_1().min_w(0)
        .child(h_flex().gap(6).items_center().child(div().truncate().child(item.label))
          .when(preferred !== undefined && item.value === preferred, el => el.child(div().flex_none().px(5).rounded(4).bg(t.raised).text_size(10.5).text_color(t.dim).child("Default for new chats"))))
        .when(Boolean(item.description), el => el.child(div().truncate().text_size(11).text_color(t.dim).child(item.description))))))
      .when(kind === "mode" && current !== undefined && current !== preferred, el => el.child(h_flex().id("menu-default-mode").mt(3).pt(5).px(8).py(4).gap(8).flex_none()
        .border_t_1().border_color(t.border).rounded(6).cursor_pointer().text_size(11.5).text_color(t.muted).hover(s => s.bg(t.selected).text_color(t.foreground))
        .on_click((_e, cx) => { setShared(DEFAULT_MODES, { ...(shared(DEFAULT_MODES) ?? {}), [this.chat.kind]: current }); cx.notify(); })
        .child(div().w(12).flex_none())
        .child(div().child("Use this mode for new chats"))));
  }

  // 다른 에이전트로 이어 하기 메뉴입니다. 이 대화의 기록 파일 경로를 첫 질문에 넣은 다른 에이전트의 대화 탭을 이 창의 묶음에 엽니다(sessions.js).
  handoffView(t) {
    // HERDR 한국어 판: 맨 끝은 같은 대화의 사본을 터미널 CLI 로 여는 항목입니다(Claude · Codex).
    const argv = this.terminalCopy();
    return v_flex().id("chat-handoff").w_full().flex_none().px(6).py(5).rounded(8).border_1().border_color(t.border).bg(t.background).text_size(12.5)
      .children(chatTargets(this.chat.kind).map(k => h_flex().id(`handoff-${k}`).h(28).px(8).items_center().rounded(6).flex_none().cursor_pointer()
        .hover(s => s.bg(t.selected)).on_click((_e, cx) => this.handOff(k, cx)).child(CONTINUE_IN[k])))
      .when(Boolean(argv), el => el.child(h_flex().id("handoff-terminal").h(28).px(8).items_center().rounded(6).flex_none().cursor_pointer()
        .hover(s => s.bg(t.selected)).on_click((_e, cx) => {
          this.menu = null;
          run("tab.new", { name: this.title, folder: this.folder, argv });
          cx.notify();
        }).child("Continue in terminal")))
      // HERDR 한국어 판: 새 탭을 여는 대신, 다른 대화의 입력 칸에 이 대화의 질문 · 답을 넣습니다(목록은 sendpick.js, 넣기는 sessions.js 의 deliver).
      .child(h_flex().id("handoff-send").h(28).px(8).items_center().rounded(6).flex_none().cursor_pointer()
        .hover(s => s.bg(t.selected)).on_click((_e, cx) => { this.sendPick = !this.sendPick; cx.notify(); }).child("Send to another tab…"))
      .when(Boolean(this.sendPick), el => el.child(sendPicker(t, { id: "handoff-send", pane: this.pane, key: `${this.chat.kind}:${this.chat.session ?? this.chat.thread}`, hover: t.selected, pick: (to, cx) => this.handOff(null, cx, to) })));
  }

  // 이 탭이 받을 글의 이름입니다(chat.deliveries): 이 창의 id, 또는 전달하며 연 탭의 props.delivery. 없으면 null 입니다.
  deliverySlot() {
    const waiting = shared(DELIVERIES) ?? {};
    return [this.pane, this.delivery].find(slot => slot && waiting[slot]) ?? null;
  }

  // 다른 대화에서 전달한 글을 입력 칸에 넣습니다. 쓰던 글이 있으면 그 뒤에 붙이고, 보내지는 않습니다.
  // 열린 탭에 온 것은 1분이 지나면 버립니다. 전달하며 연 탭의 글(props.delivery)은 이 탭만 받으므로, 여는 것을 묻는 동안 늦어져도 넣습니다.
  takeDelivery(cx) {
    const slot = this.deliverySlot();
    if (!slot) return;
    const { [slot]: got, ...rest } = shared(DELIVERIES);
    setShared(DELIVERIES, rest);
    if (!got.text || (slot === this.pane && Date.now() - (got.at ?? 0) > 60000)) return;
    // 표 칩이 있으면 글자로 바꾸지 않게 칩째(content) 이어 붙입니다.
    const c = this.tables.size ? this.input.content?.() : null, typed = c?.text ?? this.input.value() ?? "";
    const text = typed.trim() ? `${typed.replace(/\s+$/, "")}\n\n${got.text}` : got.text;
    this.input.set_value(c?.tokens?.length && typed.trim() ? { ...c, text } : text);
    this.input.set_selected_range({ start: text.length, end: text.length });
    this.input.focus();
    cx.notify();
  }

  // target 에이전트의 새 탭으로 넘깁니다. to(열린 탭의 창 id 나 닫힌 대화)가 있으면 그 대화에 전달합니다.
  handOff(target, cx, to = null) {
    this.menu = null;
    this.sendPick = false;
    // Antigravity 는 화면의 항목을 넘기므로, 일하는 중에 다시 붙어 지난 글이 아직 없으면 넘기지 않습니다.
    if (this.chat.missed) {
      this.notice("The earlier messages of this chat load when this turn ends. Continue in another agent after that.", "dim");
      cx.notify();
      return;
    }
    cx.notify();
    cx.spawn(async cx => {
      try {
        const id = this.chat.session ?? this.chat.thread, entries = this.chat.kind === "antigravity" ? this.entries : null, head = `${AGENT_NAMES[this.chat.kind]}: `;
        if (to) await deliver(this.chat.kind, this.folder, id, this.title.startsWith(head) ? this.title.slice(head.length) : this.title, to, entries);
        else await handOff(this.chat.kind, this.folder, id, target, this.pane, entries);
      } catch (e) {
        this.notice(String(e?.message ?? e), "error");
        cx.notify();
      }
    });
  }

  // 추론 수준 단추 줄입니다. 모델 메뉴 맨 위와, 입력 아래 추론 수준을 눌렀을 때 입력 칸 위에 씁니다.
  effortRow(t, id) {
    return h_flex().id(id).px(8).gap(6).items_center().flex_wrap()
      .child(div().flex_none().mr(4).text_size(11.5).text_color(t.dim).child("Effort"))
      .children((this.chat.efforts ?? []).map((e, i) => {
        const on = e.value === this.chat.shownEffort;
        return h_flex().id(`${id}-${i}`).h(22).px(8).flex_none().items_center().rounded(5).cursor_pointer().text_size(11.5)
          .border_1().border_color(on ? t.accent : t.border).text_color(on ? t.foreground : t.dim).when(on, el => el.bg(t.selected))
          .hover(s => s.bg(t.hover)).on_click((_e, cx) => this.pickEffort(e.value, cx)).child(e.label);
      }));
  }

  empty(t) {
    const text = this.started ? `Ask ${this.chat.name} about this folder` : `Starting ${this.chat.name}…`;
    return v_flex().pt(40).items_center().gap(6).text_color(t.dim)
      .child(image(this.chat.icon).size(28))
      .child(div().text_size(13).child(text))
      .child(div().text_size(11.5).child(raw(this.folder.replace(home(), "~"))));
  }

  // diff 를 줄마다 색 바탕으로 그립니다(더한 줄 초록, 지운 줄 빨강, 덩어리 머리는 흐리게).
  diff(e, t, mono) {
    const rows = [];
    let left = DIFF_LINES;
    for (const d of e.diffs) {
      if (e.diffs.length > 1) rows.push(div().px(8).py(3).bg(t.raised).text_color(t.dim).child(raw(d.path)));
      const lines = diffLines(d.text);
      for (const l of lines.slice(0, Math.max(0, left))) {
        const bg = l.sign === "+" ? tint(t.ansi2, 0.14) : l.sign === "-" ? tint(t.ansi1, 0.14) : null;
        const color = l.sign === "+" ? t.ansi2 : l.sign === "-" ? t.ansi1 : t.dim;
        rows.push(h_flex().px(8).items_start().when(Boolean(bg), el => el.bg(bg)).when(l.sign === "@", el => el.text_color(t.dim))
          .child(div().w(14).flex_none().text_color(color).child(l.sign === "@" || l.sign === " " ? "" : l.sign))
          .child(div().flex_1().min_w(0).child(raw(l.text))));
      }
      left -= lines.length;
    }
    if (left < 0) rows.push(div().px(8).py(3).text_color(t.dim).child(`${-left} more lines`));
    return v_flex().w_full().py(4).rounded(6).border_1().border_color(t.border).bg(t.background)
      .font_family(mono).text_size(12).children(rows);
  }

  entry(e, t, mono) {
    const md = (id, text) => TextView.markdown(`${id}-${e.key}`, text).selectable().raw_html(false).on_link_click((url, cx) => this.openLink(url, cx));
    switch (e.kind) {
      case "user": {
        // 다른 에이전트가 보낸 글(<hc from="t3 lead">…</hc>)은 보낸 쪽을 위에 적습니다.
        const env = envelope(e.text);
        const pics = e.images ?? [];
        const files = e.files ?? [];
        return v_flex().relative().w_full().px(11).py(8).gap(6).rounded(8).bg(t.raised).border_1().border_color(env ? t.accent : t.border)
          .when(Boolean(env), el => el.child(div().text_size(11).text_color(t.dim).child(`From ${env.from}`)))
          .when(pics.length > 0, el => el.child(h_flex().gap(6).flex_wrap().children(pics.map((path, i) => div().id(`pic-${e.key}-${i}`)
            .size(96).rounded(6).overflow_hidden().border_1().border_color(t.border).bg(t.background).child(image(path).size_full())))))
          .when(!pics.length && e.pictures > 0, el => el.child(div().text_size(11).text_color(t.dim).child(`${e.pictures} images attached`)))
          .when(files.length > 0, el => el.child(h_flex().gap(6).flex_wrap().children(files.map((f, i) => fileChip(t, `ufile-${e.key}-${i}`, f)))))
          .when(Boolean(e.text), el => el.child(md("u", (env?.text ?? e.text).replace(/\n/g, "  \n"))))
          // HERDR 한국어 판: 쉬는 동안 질문에 마우스를 올리면 "여기로 되감기" 를 보입니다.
          .id(`ask-${e.key}`).on_hover((hovered, cx) => { this.hoverAsk = hovered ? e.key : this.hoverAsk === e.key ? null : this.hoverAsk; cx.notify(); })
          // HERDR 한국어 판: 마우스를 올리면 복사와(쉬는 동안) 여기로 되감기를 보입니다.
          // 카드 오른쪽 위에 겹쳐 띄워 카드 높이가 바뀌지 않게 합니다(줄을 더하면 대화 전체가 위아래로 움직임).
          .when(this.hoverAsk === e.key && Boolean(e.text), el => el.child(h_flex().absolute().top(5).right(6).gap(6).p(2).rounded(6).bg(t.raised)
            .child(this.chip(t, `copy-ask-${e.key}`, "Copy", cx => cx.write_to_clipboard(env?.text ?? e.text)))
            .when(!this.busy && this.canRewind() && this.started, row => row
              .child(this.chip(t, `rewind-${e.key}`, "Rewind to here", cx => this.askRewind(e, cx))))));
      }
      case "assistant": {
        if (!e.text.trim()) return null;
        // 생각으로 온 글이라도 아주 길면 속생각을 풀어 쓴 것이라 접어 둡니다.
        if (e.note && e.text.length > NOTE_LIMIT) return this.thinkingRow(e, t, md);
        // HERDR 한국어 판: 답에 마우스를 올리면 "여기까지 대화 복제" 를 보입니다(그 답까지의 기록으로 새 대화 탭).
        const forkable = Boolean(e.at) && Boolean(this.chat.session ?? this.chat.thread) && (this.chat.kind === "claude" || this.chat.kind === "codex");
        // HERDR 한국어 판: 답에 마우스를 올리면 복사가 보입니다. 코드 블록이 있는 답은 코드 블록 안 글만(여럿이면 빈 줄로 이음),
        // 없는 답은 마크다운 기호를 뺀 화면 글(plainText)을 복사합니다.
        return v_flex().id(`answer-${e.key}`).w_full().gap(2)
          .on_hover((hovered, cx) => { this.hoverAnswer = hovered ? e.key : this.hoverAnswer === e.key ? null : this.hoverAnswer; cx.notify(); })
          .child(div().w_full().child(md("a", e.text)))
          .child(h_flex().h(18).gap(6).items_center()
            .when(this.hoverAnswer !== e.key, row => row.opacity(0))
            .child(this.chip(t, `copy-${e.key}`, "Copy", cx => {
              const code = codeBlocks(e.text);
              cx.write_to_clipboard(code.length > 0 ? code.join("\n\n") : plainText(e.text));
            }))
            .when(forkable, row => row.child(this.chip(t, `fork-${e.key}`, "Fork from here", () => this.forkFrom(e)))));
      }
      case "thinking":
        return e.text.trim() ? this.thinkingRow(e, t, md) : null;
      case "tool":
        return this.tool(e, t, mono, md);
      case "notice":
        if (e.raw) return div().w_full().text_color(t.ansi1).child(md("n", fence(e.text)));
        // 턴 끝 줄은 조각마다 따로 그려 조각마다 번역표를 거칩니다.
        if (e.parts) return h_flex().gap(5).items_center().text_size(11).text_color(t.dim)
          .children(e.parts.flatMap((p, i) => (i ? [div().child(raw("·")), div().child(p)] : [div().child(p)])))
          .when(Boolean(e.review), el => el.child(div().id(`review-${e.key}`).ml(4).px(5).rounded(4).border_1().border_color(t.border).cursor_pointer()
            .hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click(() => run("tab.new", { mod: "changes", name: "Review", folder: this.folder, group: true, props: { folder: this.folder } }))
            .child("Review")));
        // HERDR 한국어 판: 끊긴 턴 알림에는 멈춘 곳에서 이어 하라고 보내는 단추를 붙입니다(한 번 누르면 사라짐).
        if (e.resumeTurn) return h_flex().gap(6).items_center().text_size(12).text_color(t.dim).child(div().child(e.text))
          .child(div().id(`resume-turn-${e.key}`).px(6).rounded(4).border_1().border_color(t.border).cursor_pointer().text_color(t.foreground)
            .hover(s => s.bg(t.hover))
            .on_click((_e, cx) => { e.resumeTurn = false; this.submit(cx, translate(RESUME_TEXT), false, "resume"); cx.notify(); })
            .child("Continue"));
        // HERDR 한국어 판: 맡긴 일(하위 터미널) 알림에는 결과 읽기 · 열기 단추를 달고, 읽은 결과를 아래에 펼칩니다.
        if (e.child) return v_flex().gap(4)
          .child(h_flex().gap(6).items_center().text_size(12).text_color(t.dim)
            .child(div().child("↳"))
            .child(div().min_w(0).truncate().child(raw(e.text.slice(0, e.child.name.length))).text_color(t.foreground))
            .child(div().flex_none().child(e.text.slice(e.child.name.length).trim()))
            .child(this.chip(t, `child-read-${e.key}`, e.open ? "Hide result" : "Read result", cx => this.readChild(e, cx)))
            .child(this.chip(t, `child-open-${e.key}`, "Open", () => run("terminal.peek", { terminal: e.child.address }))))
          .when(Boolean(e.open), el => el.child(e.result === null
            ? div().text_size(11.5).text_color(t.dim).child("Reading…")
            : div().w_full().rounded(6).bg(t.raised).p(8).text_size(11.5).font_family(mono).text_color(t.muted).child(raw(e.result ?? ""))));
        return div().text_size(e.tone === "meta" ? 11 : 12).text_color(e.tone === "error" ? t.ansi1 : t.dim).child(e.text);
    }
    return null;
  }

  // 접힌 "생각" 줄입니다. 누르면 펼칩니다(Codex · Antigravity 의 생각과, 아주 긴 Claude 의 생각).
  thinkingRow(e, t, md) {
    return v_flex().w_full().gap(4)
      .child(this.toggle(e, t, h_flex().gap(6).items_center().text_size(12).text_color(t.dim)
        .child(div().w(10).child(e.open ? "▾" : "▸")).child(div().child("Thinking"))))
      .when(Boolean(e.open), el => el.child(div().pl(16).text_size(12).text_color(t.dim).child(md("t", e.text))));
  }

  toggle(e, t, row) {
    return row.id(`toggle-${e.key}`).cursor_pointer().on_click((_ev, cx) => { e.open = !this.isOpen(e); cx.notify(); });
  }

  isOpen(e) {
    if (e.open !== undefined) return e.open;
    return e.kind === "tool" && !e.quiet && Boolean(e.diffs?.length);
  }

  // HERDR 한국어 판: 메시지 · 카드 위의 작은 단추입니다(누르면 카드가 접히거나 펴지지 않게 전파를 멈춤).
  chip(t, id, label, act) {
    return h_flex().id(id).h(18).px(6).flex_none().items_center().rounded(5).cursor_pointer().text_size(10.5).text_color(t.dim)
      .border_1().border_color(t.border).hover(st => st.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); act(cx); })
      .child(label);
  }

  // HERDR 한국어 판: 경로를 절대 경로로 바꿉니다. ~ 는 홈 폴더로 펼치고(open · start 는 셸을 거치지 않아 ~ 를 모름), 상대 경로는 이 대화의 폴더 기준입니다.
  absPath(path) {
    const p = String(path ?? "");
    if (!p) return "";
    const expanded = p === "~" || p.startsWith("~/") || p.startsWith("~\\") ? `${home()}${p.slice(1)}` : p;
    return expanded.startsWith("/") || /^[A-Za-z]:[\\/]/.test(expanded) ? expanded : `${String(this.folder ?? "").replace(/[\\/]+$/, "")}/${expanded}`;
  }

  // HERDR 한국어 판: 답 글의 링크를 엽니다. 앱의 기본 링크 처리는 http · https 만 열어, 로컬 파일 링크는 여기서 엽니다.
  // http · https 는 브라우저로 엽니다. 로컬 파일(file:// · 절대 경로 · 이 대화 폴더 기준 상대 경로, 끝의 #줄 번호는 뺌)은 openPath 로 엽니다.
  // 설치 파일 · 묶음(dmg · zip 등)은 편집기로 열지 않고 Finder · 탐색기에서 그 파일을 보여 줍니다. 그 밖의 주소(mailto: 등)는 열지 않습니다.
  openLink(url, cx) {
    const u = String(url ?? "");
    if (/^https?:\/\/[^/]/i.test(u)) return cx.open_url(u);
    let path = "";
    if (/^file:\/\//i.test(u)) {
      try { path = decodeURIComponent(u.replace(/^file:\/\/(localhost)?/i, "").replace(/[?#].*$/, "")); } catch { path = ""; }
      if (/^\/[A-Za-z]:[\\/]/.test(path)) path = path.slice(1);
    } else if (!/^[a-z][a-z0-9+.-]*:/i.test(u) || /^[A-Za-z]:[\\/]/.test(u)) {
      path = u.replace(/#.*$/, "");
    }
    if (!path) return;
    if (/\.(dmg|zip|pkg|exe|msi|tar|gz|tgz|7z|app)[\\/]?$/i.test(path)) return this.revealPath(path);
    this.openPath(path);
  }

  // HERDR 한국어 판: Finder(open -R) · 탐색기(explorer /select)에서 그 파일을 골라 보여 줍니다. 파일을 실행하지 않습니다. 리눅스는 담긴 폴더를 엽니다.
  revealPath(path) {
    const abs = this.absPath(path);
    if (!abs) return;
    const platform = window()?.platform;
    const [cmd, args] = platform === "windows" ? ["explorer.exe", [`/select,${abs.replace(/\//g, "\\")}`]]
      : platform === "macos" ? ["open", ["-R", abs]]
      : ["xdg-open", [abs.replace(/[\\/][^\\/]*[\\/]?$/, "") || "/"]];
    exec(cmd, args).catch(() => {});
  }

  // HERDR 한국어 판: 파일을 편집기(file-editor)에서 엽니다. 열어 둔 편집기가 없으면 화면을 나누지 않고 이 대화의 칸에 탭으로 열고, 편집기 모드가 없으면 시스템 기본 앱으로 엽니다.
  // 상대 경로는 이 대화의 폴더 기준입니다. 편집기는 경로를 / 로 나눠 읽으므로 윈도우 경로는 / 로 바꿔 넘깁니다.
  // 편집기가 있는지는 모드 파일로 봅니다. commands() 는 모드의 명령(file-editor.*)을 알려 주지 않습니다.
  async openPath(path) {
    const abs = this.absPath(path);
    if (!abs) return;
    const editor = this.tab && await readTextFile(`${appHome()}/mods/file-editor/mod.json`).then(text => text != null, () => false);
    if (editor) {
      const here = panes().filter(x => x.tab === this.tab);
      const open = here.find(x => x.mod === "file-editor");
      setShared("file-editor.open", { tab: this.tab, path: window()?.platform === "windows" ? abs.replace(/\\/g, "/") : abs, on: null, at: Date.now(), select: null });
      if (open) run("pane.focus", { pane: open.pane });
      else run("tab.new", { pane: this.pane, mod: "file-editor", props: { tab: this.tab } });
      return;
    }
    const platform = window()?.platform;
    // HERDR 한국어 판: 윈도우의 start 는 슬래시가 섞인 경로(C:\work\app/CLAUDE.md)를 못 열 수 있어 역슬래시로 맞춥니다.
    const [cmd, args] = platform === "windows" ? ["cmd", ["/c", "start", "", abs.replace(/\//g, "\\")]] : [platform === "macos" ? "open" : "xdg-open", [abs]];
    exec(cmd, args).catch(() => {});
  }

  tool(e, t, mono, md) {
    const pending = Boolean(e.ask && !e.ask.picked) || Boolean(e.form && !e.form.done);
    const open = this.isOpen(e) || pending;
    const color = { running: t.dim, done: t.done, error: t.ansi1, denied: t.ansi1, stopped: t.dim }[e.status] ?? t.dim;
    // 접힌 칸은 본문을 만들지 않습니다. 긴 대화는 화면을 그릴 때마다 도구 칸 수백 개를 거쳐, 본문까지 만들면 그리기 제한 시간(50ms)을 넘깁니다.
    const out = open ? tail(e.output, e.fullOutput ? FULL_OUTPUT_LINES : undefined) : null;
    const body = () => v_flex().px(10).pb(9).gap(6)
      .when(Boolean(e.diffs?.length), el => el.child(this.diff(e, t, mono)))
      .when(Boolean(e.detail), el => el.child(md("d", e.detail)))
      // HERDR 한국어 판: 출력 위에 숨긴 줄 수 · 전체 보기(접기) · 출력 복사를 둡니다.
      .when(Boolean(out.text) && !e.quiet, el => el
        .child(h_flex().gap(6).items_center().text_size(11).text_color(t.dim)
          .when(out.hidden > 0, row => row.child(div().child(`${out.hidden} earlier lines hidden`)))
          .when(out.hidden > 0 && !e.fullOutput, row => row.child(this.chip(t, `out-all-${e.key}`, "Show all", cx => { e.fullOutput = true; cx.notify(); })))
          .when(Boolean(e.fullOutput), row => row.child(this.chip(t, `out-less-${e.key}`, "Show less", cx => { e.fullOutput = false; cx.notify(); })))
          .child(div().flex_1())
          .child(this.chip(t, `out-copy-${e.key}`, "Copy output", cx => cx.write_to_clipboard(String(e.output ?? "")))))
        .child(md("o", fence(out.text))))
      .when(Boolean(out.text) && e.quiet, el => el.child(div().text_size(11.5).text_color(t.dim).child(`${out.text.split("\n").length} lines`)));
    return v_flex().w_full().rounded(8).border_1().border_color(pending ? t.accent : t.border).bg(t.surface ?? t.raised)
      .child(this.toggle(e, t, h_flex().h(30).px(10).gap(8).items_center()
        .child(div().w(12).flex_none().text_color(color).child(MARK[e.status] ?? ""))
        .child(div().flex_none().text_size(12.5).font_medium().child(e.verb))
        // HERDR 한국어 판: 파일 도구(읽기 · 쓰기 · 고치기)는 이름을 누르면 그 파일을 엽니다.
        .child(div().id(`target-${e.key}`).flex_1().min_w(0).truncate().font_family(mono).text_size(12).text_color(t.dim)
          .when(Boolean(e.path), el => el.cursor_pointer().hover(st => st.text_color(t.accent))
            .on_click((_ev, cx) => { cx.stop_propagation(); this.openPath(e.path); }))
          .child(raw(e.target)))
        // 하위 에이전트가 실제로 쓴 모델입니다(claude.js 의 results).
        .when(Boolean(e.model), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(raw(e.model))))
        // HERDR 한국어 판: 하위 에이전트의 기록(쓴 도구 · 답)을 카드 안에 펼칩니다. 도는 동안 3초마다 새로 읽습니다.
        .when(e.verb === "Agent" && typeof this.chat.subagentLog === "function", el => el.child(h_flex().id(`log-${e.key}`).h(20).px(6).flex_none()
          .items_center().rounded(5).text_size(11).text_color(e.logOpen ? t.foreground : t.dim).border_1().border_color(t.border)
          .hover(st => st.bg(t.hover)).on_click((_e, cx) => { cx.stop_propagation(); e.logOpen = !e.logOpen; e.logAt = 0; cx.notify(); })
          .child("Log")))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(open ? "▾" : "▸"))))
      .when(open && !e.form && Boolean(e.detail || out.text || e.diffs?.length), el => el.child(body()))
      .when(Boolean(e.logOpen), el => el.child(this.logView(e, t, mono)))
      .when(Boolean(e.form), el => el.child(this.form(e, t)))
      .when(Boolean(e.ask), el => el.child(this.approval(e, t, md)));
  }

  // 하위 에이전트 기록의 단계 목록입니다. 도구는 한 줄, 답은 글로 보입니다.
  logView(e, t, mono) {
    const steps = e.log ?? [];
    return v_flex().id(`logv-${e.key}`).max_h(320).overflow_y_scroll().px(10).pb(9).gap(3).border_t_1().border_color(t.border).pt(6)
      .when(!e.log, el => el.child(div().text_size(11.5).text_color(t.dim).child("Loading…")))
      .when(Boolean(e.log) && !steps.length, el => el.child(div().text_size(11.5).text_color(t.dim).child("No steps yet")))
      .children(steps.map((st, i) => st.kind === "tool"
        ? div().id(`step-${e.key}-${i}`).truncate().font_family(mono).text_size(11.5).text_color(t.dim).child(raw(`› ${st.text}`))
        : div().id(`step-${e.key}-${i}`).text_size(12).child(raw(st.text.length > 600 ? `${st.text.slice(0, 600)}…` : st.text))));
  }

  // 질문 양식입니다. 답한 뒤에는 질문마다 고른 답을 한 줄씩 남깁니다.
  form(e, t) {
    const f = e.form;
    if (f.done === "skipped" || f.done === "expired") {
      return div().px(10).pb(10).text_size(11.5).text_color(t.dim).child(f.done === "skipped" ? "Skipped" : "Not answered");
    }
    if (f.done) {
      return v_flex().px(10).pb(10).gap(4).children(f.questions.map(q => h_flex().gap(8).items_start().text_size(12)
        .child(div().flex_none().max_w(220).text_color(t.dim).child(raw(q.header || q.question)))
        .child(f.done[q.question] ? div().flex_1().min_w(0).child(raw(f.done[q.question])) : div().flex_1().text_color(t.dim).child("No answer"))));
    }
    const box = el => el.w_full().px(9).py(6).gap(8).items_start().rounded(7).cursor_pointer().border_1().hover(s => s.opacity(0.9));
    const field = state => div().w_full().h(30).px(8).flex().items_center().rounded(6).border_1().border_color(t.input).bg(t.background)
      .on_mouse_down("left", (_ev, cx) => cx.stop_propagation()).child(Input.new(state).w_full().text_size(12.5).text_color(t.foreground));
    const questions = f.questions.map((q, qi) => {
      const mark = on => (q.multiSelect ? (on ? "■" : "□") : on ? "●" : "○");
      const option = (o, oi) => {
        const on = q.picked.includes(o.label);
        return box(h_flex().id(`q-${e.key}-${qi}-${oi}`)).border_color(on ? t.accent : t.border).bg(on ? t.raised : t.background)
          .on_click((_ev, cx) => this.pickOption(q, o.label, cx))
          .child(div().w(14).flex_none().text_color(on ? t.accent : t.dim).child(mark(on)))
          .child(v_flex().flex_1().min_w(0).gap(1)
            .child(div().text_size(12.5).font_medium().child(raw(o.label)))
            .when(Boolean(o.description), el => el.child(div().text_size(11.5).text_color(t.dim).child(raw(o.description)))));
      };
      const shown = q.options?.find(o => q.picked.includes(o.label) && o.preview);
      return v_flex().w_full().gap(6)
        .child(h_flex().gap(6).items_center()
          .when(Boolean(q.header), el => el.child(div().px(6).rounded(4).border_1().border_color(t.border).bg(t.raised).text_size(10.5).text_color(t.dim).child(raw(q.header))))
          .when(Boolean(q.multiSelect), el => el.child(div().text_size(10.5).text_color(t.dim).child("Choose any"))))
        .child(div().text_size(12.5).font_medium().child(raw(q.question)))
        .when(Boolean(q.description), el => el.child(div().text_size(11.5).text_color(t.dim).child(raw(q.description))))
        .when(q.kind === "choice", el => el
          .children((q.options ?? []).map(option))
          .child(box(h_flex().id(`q-${e.key}-${qi}-other`)).border_color(q.other ? t.accent : t.border).bg(q.other ? t.raised : t.background)
            .on_click((_ev, cx) => this.pickOther(q, cx))
            .child(div().w(14).flex_none().text_color(q.other ? t.accent : t.dim).child(mark(q.other)))
            .child(div().flex_1().text_size(12.5).font_medium().child("Other")))
          .when(q.other, el => el.child(field(q.state)))
          .when(Boolean(shown), el => el.child(TextView.markdown(`pv-${e.key}-${qi}`, fence(shown.preview)).selectable().raw_html(false))))
        .when(q.kind === "text", el => el.child(field(q.state)))
        .when(q.kind === "number", el => el.child(h_flex().gap(8).items_center()
          .child(div().w(160).on_mouse_down("left", (_ev, cx) => cx.stop_propagation()).child(NumberInput.new(q.state)))
          .child(div().text_size(11.5).text_color(t.dim).child(raw(`${q.min} ~ ${q.max}${q.unit ? ` ${q.unit}` : ""}`)))));
    });
    const button = (id, label, primary, onClick) => h_flex().id(`${id}-${e.key}`).h(28).px(12).items_center().rounded(7).flex_none().cursor_pointer()
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12).font_medium()
      .hover(s => s.opacity(0.88)).on_click(onClick).child(label);
    return v_flex().px(10).pb(10).gap(14)
      .children(questions)
      .child(h_flex().gap(6).items_center()
        .child(button("form-send", "Submit answers", true, (_ev, cx) => this.answerForm(e, false, cx)))
        .child(button("form-skip", "Skip", false, (_ev, cx) => this.answerForm(e, true, cx))));
  }

  approval(e, t, md) {
    const a = e.ask;
    const button = (choice, primary) => h_flex().id(`ask-${choice}-${e.key}`).h(28).px(12).items_center().rounded(7).flex_none().cursor_pointer()
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12).font_medium()
      .hover(s => s.opacity(0.88)).on_click((_ev, cx) => this.answer(e, choice, cx)).child(choice === "session" ? a.label : CHOICE[choice]);
    return v_flex().px(10).pb(10).gap(8)
      .when(Boolean(a.reason) && !a.picked, el => el.child(div().text_size(12).text_color(t.dim).child(md("r", a.reason))))
      .child(a.picked
        ? div().text_size(11.5).text_color(a.picked === "deny" ? t.ansi1 : t.dim).child(PICKED[a.picked])
        : h_flex().gap(6).items_center().children(a.choices.map((c, i) => button(c, i === 0))))
      .when(!a.picked && Boolean(a.why), el => el.child(div().id(`why-${e.key}`).h(28).px(8).flex().items_center().rounded(6).border_1().border_color(t.border)
        .on_mouse_down("left", (_ev, cx) => cx.stop_propagation()).child(Input.new(a.why).w_full().text_size(12).text_color(t.foreground))))
      .when(Boolean(a.picked === "deny" && a.said), el => el.child(div().text_size(11.5).text_color(t.dim).child(raw(`“${a.said}”`))));
  }

  // HERDR 한국어 판: 옛 중계(이 판 전에 띄워 caps 가 없음)에 붙은 대화입니다. 브라우저로 보기의 허용 · 질문 답 · 화면 언어를 쓰려면 새 중계로 다시 엽니다.
  oldRelay() {
    return Boolean(this.started && this.chat.relay && !this.chat.relay.caps?.length && (this.chat.session ?? this.chat.thread));
  }

  // 같은 대화(세션)를 새 중계로 다시 엽니다. 지금 중계 · 에이전트를 끝내고 이어 열어, 기록은 그대로입니다. 일하는 중에는 하지 않습니다.
  reopenRelay(cx) {
    if (this.busy || this.reopening || !this.oldRelay()) return;
    const id = this.chat.session ?? this.chat.thread;
    this.reopening = true;
    cx.notify();
    this.launch(cx, async cx => {
      try {
        this.chat.end();
        this.entries = [];
        this.tasks = [];
        this.planSteps = [];
        await this.chat.resume(String(id), cx);
        this.save();
        this.notice("Reopened this chat on the new relay.", "dim");
      } finally {
        this.reopening = false;
        cx.notify();
      }
    });
  }

  // HERDR 한국어 판: 이 에이전트에 로그인이 안 돼 있으면 입력 칸 위에 로그인 안내를 띄우고, 로그인할 때까지 보내지 않습니다.
  // 로그인 상태는 대화 목록의 "로그인 안 됨" 과 같은 함수(sessions.js 의 claudeAccount · codexAccount)로 봅니다. 확인하지 못하면 막지 않습니다.
  // Antigravity 는 로그인 상태를 묻는 명령이 없어, 세션을 열다 로그인하라는 답을 받으면 loginRequired 로 알립니다.
  async checkLogin(cx) {
    if (this.panel || !["claude", "codex"].includes(this.chat.kind)) return;
    const a = await (this.chat.kind === "claude" ? claudeAccount(this.chat.account) : codexAccount(this.chat.account)).catch(() => null);
    this.loginNeeded = Boolean(a?.none);
    cx.notify();
  }

  loginRequired() {
    this.loginNeeded = true;
  }

  // 로그인을 마쳐 세션이 열렸습니다. 로그인 안내에서 취소를 누른 뒤 브라우저에서 마친 것도 여기로 옵니다.
  loginDone() {
    this.loginNeeded = false;
    // 대화 목록 · 사용량 칸이 새 계정과 사용량을 바로 읽게 합니다(panel.js 의 accountsTick).
    setShared(ACCOUNTS_CHANGED, Date.now());
  }

  // 대화 목록의 로그인 단추와 같은 흐름(브라우저 로그인)입니다. 로그인하면 이미 뜬 에이전트는 새 로그인을 읽지 않아, 같은 대화로 다시 띄웁니다.
  startLogin(cx) {
    if (this.loggingIn?.cancel) return;
    cx.spawn(async cx => {
      const flow = this.chat.login ? this.chat.login(cx) : this.chat.kind === "claude" ? claudeLogin(this.chat.account) : codexLogin(url => cx.open_url(url), this.chat.account);
      const mine = { cancel: flow.cancel };
      this.loggingIn = mine;
      cx.notify();
      const r = await flow.done.catch(e => ({ ok: false, error: e?.message ?? String(e) }));
      if (this.loggingIn !== mine) return;
      this.loggingIn = r.error ? { error: r.error } : null;
      // 다른 계정으로 로그인했을 수 있어, 이 칸이 한도에 걸렸다고 적은 것을 지웁니다.
      if (r.ok) clearLimited(this.chat.kind, this.chat.account ?? null);
      // Antigravity 는 도는 agy 에서 로그인하고 세션까지 열어(login), 다시 띄우지 않습니다.
      if (this.chat.login) this.loginNeeded = !r.ok;
      else await this.checkLogin(cx);
      if (r.ok && this.chat.login) this.notice("Logged in. This chat is ready.", "dim");
      else if (r.ok && !this.loginNeeded) {
        this.loginDone();
        const id = this.chat.session ?? this.chat.thread;
        this.chat.end();
        if (id) await this.chat.resume(String(id), cx);
        else await this.chat.start(cx);
        this.notice("Logged in. This chat is ready.", "dim");
      }
      cx.notify();
    });
  }

  loginView(t) {
    const busy = Boolean(this.loggingIn?.cancel);
    // HERDR 한국어 판: agy 1.6.1 은 로그인 화면을 스스로 띄우는 서버라, 이 대화를 닫으면 로그인도 끝납니다. 맥에서는 중계가 검은 화면을 피한 주소로 엽니다
    // (src/chat_host.rs 의 sign_in_page). 그 밖의 OS 는 주소를 고치는 법을 적습니다.
    const text = busy ? this.chat.kind !== "antigravity" ? "Log in in the browser that opened."
        : window()?.platform === "macos" ? "Log in in the browser that opened. Keep this chat open until you finish."
        : "Log in in the browser that opened. Keep this chat open until you finish. If the page stays black, add &useWebSocket=false to the end of its address."
      : this.loggingIn?.error ? `Login failed: ${this.loggingIn.error}` : `You aren't logged in to ${this.chat.name}. Log in to start chatting.`;
    const act = (id, label, fn) => h_flex().id(id).h(24).px(10).flex_none().items_center().rounded(6).border_1().border_color(t.input).bg(t.background)
      .text_size(11.5).text_color(t.foreground).cursor_pointer().hover(st => st.opacity(0.88)).on_click((_e, cx) => fn(cx)).child(label);
    return h_flex().id("chat-login").gap(8).items_center().px(10).py(6).rounded(7).border_1().border_color(t.border).bg(t.raised)
      .child(div().flex_1().min_w(0).text_size(11.5).text_color(this.loggingIn?.error ? t.ansi1 : t.dim).child(text))
      .child(busy ? act("chat-login-cancel", "Cancel", cx => { this.loggingIn.cancel(); this.loggingIn = null; cx.notify(); })
        : act("chat-login-go", "Log in", cx => this.startLogin(cx)));
  }

  oldRelayView(t) {
    const ready = !this.busy && !this.reopening;
    return h_flex().gap(8).items_center().px(10).py(6).rounded(7).border_1().border_color(t.border).bg(t.raised)
      .child(div().flex_1().min_w(0).text_size(11.5).text_color(t.dim).child("This chat runs on an older relay. Reopen it to answer approvals and questions from the browser."))
      .child(h_flex().id("chat-reopen-relay").h(24).px(10).flex_none().items_center().rounded(6).border_1().border_color(t.input).bg(t.background)
        .text_size(11.5).text_color(ready ? t.foreground : t.dim).when(ready, el => el.cursor_pointer().hover(st => st.opacity(0.88)))
        .on_click((_e, cx) => this.reopenRelay(cx)).child(this.reopening ? "Reopening…" : this.busy ? "Reopen after this turn" : "Reopen"));
  }

  composer(t) {
    const hint = !this.started ? "Starting…"
      : this.entries.some(e => e.form && !e.form.done) ? "Answer the questions above"
      : this.waiting() ? "Waiting for your approval"
      : this.busy ? (window()?.platform === "macos" ? "Working… Enter queues, ⌘Enter adds to this turn, Esc stops" : "Working… Enter queues, Ctrl+Enter adds to this turn, Esc stops")
      : "Enter to send, Shift+Enter for a new line";
    const status = this.status(t);
    // HERDR 한국어 판: 입력 칸에서 칩을 지운 표는 버리고, 남은 표 가운데 마우스를 올렸거나 누른 · 방금 붙인 표를 미리 봅니다.
    if (this.tables.size) {
      const live = new Set((this.input.tokens?.() ?? []).map(span => span.token.id));
      for (const id of [...this.tables.keys()]) if (!live.has(id)) this.tables.delete(id);
    }
    const shownTable = [this.tableHover, this.tableShown].find(id => id && this.tables.has(id)) ?? null;
    const stop = h_flex().id("chat-stop").h(24).px(10).items_center().rounded(6).cursor_pointer().border_1().border_color(t.input).bg(t.raised)
      .text_size(11.5).text_color(t.foreground).hover(s => s.opacity(0.88)).on_click((_e, cx) => this.stop(cx)).child("Stop");
    const send = h_flex().id("chat-send").h(24).px(10).items_center().rounded(6).cursor_pointer().bg(t.solid)
      .text_size(11.5).text_color(t.solid_foreground).hover(s => s.opacity(0.88)).on_click((_e, cx) => this.submit(cx)).child("Send");
    const pics = h_flex().gap(6).flex_wrap().children(this.images.map((img, i) => div().id(`att-${i}`).relative().size(56).rounded(6)
      .overflow_hidden().border_1().border_color(t.border).bg(t.background).child(image(img.path).size_full())
      .child(div().id(`att-x-${i}`).absolute().top(2).right(2).size(16).rounded(8).flex().items_center().justify_center()
        .bg(t.chrome).border_1().border_color(t.border).text_size(10).text_color(t.foreground).cursor_pointer()
        .on_click((_e, cx) => { this.images.splice(i, 1); cx.notify(); }).child("×"))));
    const files = h_flex().gap(6).flex_wrap().children(this.files.map((f, i) => fileChip(t, `file-${i}`, f, cx => { this.files.splice(i, 1); cx.notify(); })));
    return v_flex().flex_none().px(12).pt(8).pb(10).gap(6).border_t_1().border_color(t.border).bg(t.chrome)
      .when(this.menu === "model" || this.menu === "mode", el => el.child(this.menuView(t)))
      .when(this.planSteps.some(s => s.status !== "completed"), el => el.child(this.planView(t)))
      .when(this.oldRelay(), el => el.child(this.oldRelayView(t)))
      .when(Boolean(this.loginNeeded), el => el.child(this.loginView(t)))
      .when(this.shownQueue().length > 0, el => el.child(this.queueView(t)))
      .when(!this.tasksFolded && this.tasks.length > 0, el => el.child(this.tasksView(t)))
      .when(this.menu === "handoff", el => el.child(this.handoffView(t)))
      .when(this.menu === "effort" && (this.chat.efforts ?? []).length > 0, el => el.child(this.effortRow(t, "composer-effort").px(2).pb(2)))
      .when(Boolean(this.rewinding), el => el.child(this.rewindView(t)))
      .when(Boolean(this.suggest?.items?.length), el => el.child(this.suggestView(t)))
      .when(this.images.length > 0, el => el.child(pics))
      .when(this.files.length > 0, el => el.child(files))
      .when(Boolean(shownTable), el => el.child(this.tableView(t, shownTable)))
      // HERDR 한국어 판: 붙인 표는 글 사이의 칩으로 그리고, 마우스를 올리거나 누르면 입력 칸 위에 그 표를 보입니다.
      .child(Textarea.new(this.input).w_full().px(10).py(7).rounded(9).border_1()
        .border_color(this.inputFocused ? t.accent : t.input).bg(t.background).text_size(13).text_color(t.foreground)
        .token((tok, _cx) => this.tables.has(tok.token.id)
          ? h_flex().h(Math.max(14, tok.line_height - 3)).px(6).items_center().rounded(4).bg(t.raised).border_1()
            .border_color(tok.selected || this.tableShown === tok.token.id ? t.accent : t.border).text_size(12).text_color(t.foreground).child(raw(tok.token.label ?? tok.token.text))
          : null)
        .on_token_hover((e, cx) => {
          if (!this.tables.has(e.token.id)) return;
          this.tableHover = e.hovered ? e.token.id : this.tableHover === e.token.id ? null : this.tableHover;
          cx.notify();
        })
        .on_token_click((e, cx) => {
          if (!this.tables.has(e.token.id)) return;
          this.tableShown = this.tableShown === e.token.id ? null : e.token.id;
          cx.notify();
        }))
      // HERDR 한국어 판: 입력 아래는 두 줄입니다. 윗줄은 고르는 단추(모델 · 추론 수준 · 모드 · 다른 에이전트로),
      // 아랫줄은 컨텍스트 · 작업 · 안내와 오른쪽의 주소 · 중지 · 보내기입니다. 윗줄은 창이 좁으면 다음 줄로 내립니다.
      .child(v_flex().gap(3)
        .child(h_flex().min_w(0).overflow_hidden().flex_wrap().gap_x(8).gap_y(2).items_center().children(status.picks))
        .child(h_flex().gap(8).items_center()
        .child(h_flex().flex_1().min_w(0).overflow_hidden().gap(8).items_center()
          .children(status.facts)
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(hint)))
        .child(h_flex().flex_none().gap(8).items_center()
          // 다른 에이전트가 hc send · hc read 로 이 대화를 부를 때 쓰는 터미널 주소 · 이름입니다. 마우스를 올리면 폴더가 보입니다.
          .when(Boolean(this.chat.terminal), el => el.child(div().id("chat-address").flex_none().px(6).rounded(5).border_1().border_color(t.border)
            .text_size(10.5).text_color(t.dim).tooltip(this.folder.replace(home(), "~")).child(raw(`${this.chat.terminal} · ${this.chat.relay?.name ?? ""}`))))
          .when(this.busy && !(!this.tasksFolded && this.tasks.some(x => !x.background)), el => el.child(stop))
          .child(send))));
  }

  // 입력 칸 아래 상태입니다. 문맥 사용량, 돌고 있는 작업 수(누르면 목록), 생각 수준을 VS Code 확장처럼 둡니다.
  // HERDR 한국어 판: picks(고르는 단추, 윗줄)와 facts(컨텍스트 · 작업, 아랫줄)로 나눠 줍니다.
  status(t) {
    // 모델 · 추론 수준 · 권한 모드 단추입니다. 누르면 입력 칸 바로 위에 그 메뉴가 열리고, 다시 누르거나 Esc 로 닫습니다.
    const chip = (id, text, menu) => {
      const open = this.menu === menu;
      // 창이 좁아 칩 하나가 왼쪽 묶음보다 넓으면 묶음 폭까지만 두고 글자는 말줄임으로 자릅니다(오른쪽 주소 칸 위로 넘치지 않게).
      return h_flex().id(id).h(20).px(6).max_w_full().min_w(0).items_center().rounded(5).cursor_pointer()
        .text_size(11).text_color(open ? t.foreground : t.dim).when(open, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
        .on_click((_e, cx) => this.openMenu(menu, cx)).child(div().min_w(0).truncate().child(text));
    };
    // 어댑터가 실제 모델을 알면(modelLabel) 그것을, 아니면 고른 모델 이름을 씁니다.
    const model = this.chat.modelLabel ?? this.chat.models.find(m => m.value === this.chat.model)?.label ?? this.chat.model;
    const mode = this.chat.modes.find(m => m.value === this.chat.mode)?.label ?? this.chat.mode;
    const picks = [chip("chat-model", model, "model")];
    if (this.effortLabel) picks.push(chip("chat-effort", `Effort ${this.effortLabel}`, "effort"));
    picks.push(chip("chat-mode", mode, "mode"));
    // HERDR 한국어 판: 누르면 켜고 끕니다. 켜져 있으면 답을 끝내도 남은 일이 있는 동안 Codex 가 스스로 다음 턴을 엽니다.
    if (this.chat.setFinish) {
      const on = Boolean(this.chat.finish);
      picks.push(h_flex().id("chat-finish").h(20).px(6).flex_none().items_center().rounded(5).cursor_pointer()
        .text_size(11).text_color(on ? t.accent : t.dim).hover(s => s.bg(t.hover))
        .tooltip(on ? "On: when a reply ends with work left, Codex goes on by itself. It stops when everything is done, when it needs your answer, at the usage limit, or when you press Stop." : "Off: Codex stops when a reply ends. Turn this on to have it go on until everything you asked for is done.")
        .on_click((_e, cx) => { this.setFinish(!on); cx.notify(); })
        .child(on ? "Keep going: on" : "Keep going: off"));
    }
    // 질문이 한 번 오간 세션만 다른 에이전트로 넘길 기록이 있습니다(Antigravity 는 질문 전에도 세션 id 가 있습니다).
    if ((this.chat.session ?? this.chat.thread) && this.entries.some(e => e.kind === "user")) picks.push(chip("chat-handoff", "Continue in…", "handoff"));
    const out = [];
    const c = this.ctx;
    if (c && typeof c.percent === "number") {
      const pct = Math.max(0, Math.min(100, Math.round(c.percent)));
      const color = pct >= 90 ? t.ansi1 : pct >= 75 ? t.ansi3 : t.dim;
      out.push(h_flex().id("chat-context").flex_none().gap(5).items_center().text_size(11).text_color(color)
        .child(div().w(28).h(4).rounded(2).bg(t.border).overflow_hidden().child(div().h_full().w(Math.max(1, pct * 28 / 100)).bg(color)))
        .child(`Context ${pct}%`));
    }
    if (this.continueAt) {
      // 주간 한도는 며칠 뒤에 풀리기도 해, 오늘이 아니면 날짜도 적습니다.
      const d = new Date(this.continueAt), day = d.toDateString() === new Date().toDateString() ? "" : `${d.getMonth() + 1}/${d.getDate()} `;
      const hm = `${day}${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
      out.push(h_flex().id("chat-continue").h(20).px(6).flex_none().items_center().rounded(5).cursor_pointer()
        .text_size(11).text_color(t.accent).hover(s => s.bg(t.hover)).tooltip("Click to cancel")
        .on_click((_e, cx) => { this.continueAt = null; cx.notify(); })
        .child(`Continues at ${hm}`));
    }
    // HERDR 한국어 판: 고른 계정으로 옮기려고 이 답이 끝나기를 기다립니다. 누르면 지금 계정에 남습니다.
    if (this.busy && !this.switching && this.leavesAccount()) {
      out.push(h_flex().id("chat-move").h(20).px(6).flex_none().items_center().rounded(5).cursor_pointer()
        .text_size(11).text_color(t.accent).hover(s => s.bg(t.hover)).tooltip("Click to stay on the current account")
        .on_click((_e, cx) => { this.keepAccount(); cx.notify(); })
        .child("Moves to the new account after this reply"));
    }
    if (this.tasks.length) {
      const open = !this.tasksFolded;
      out.push(h_flex().id("chat-tasks").h(20).px(6).flex_none().items_center().rounded(5).cursor_pointer()
        .text_size(11).text_color(open ? t.foreground : t.accent).when(open, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
        .on_click((_e, cx) => this.toggleTasks(cx))
        .child(this.tasks.length === 1 ? "1 task" : `${this.tasks.length} tasks`));
    }
    return { picks, facts: out };
  }

  // 돌고 있는 작업 목록입니다. 종류 · 설명 · 걸린 시간과 중지 단추를 둡니다.
  tasksView(t) {
    const now = Date.now();
    return v_flex().id("chat-task-list").w_full().max_h(200).overflow_y_scroll().py(4).rounded(8).border_1().border_color(t.border).bg(t.background)
      .children(this.tasks.map((task, i) => h_flex().id(`task-${i}`).px(9).py(4).gap(8).items_center().text_size(12)
        .child(div().flex_none().px(5).rounded(4).border_1().border_color(t.border).text_size(10.5).text_color(t.dim)
          .child(task.kind === "local_agent" ? "Agent" : task.kind === "local_bash" ? "Command" : task.kind || "Task"))
        .child(div().flex_1().min_w(0).truncate().child(raw(task.description || task.agent || task.id)))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(clock(now - task.started)))
        // HERDR 한국어 판: 작업 줄마다 중지를 둡니다. 백그라운드 작업은 그 작업만 멈추고, 앞에서 도는 명령 · 에이전트는 따로 멈출 수 없어 턴을 멈춥니다.
        // 앞에서 도는 작업 줄이 보이는 동안은 입력 줄 Stop 을 숨겨 중지가 한 곳에만 보입니다(폰 화면과 같음).
        .child((() => {
          const halted = task.background ? task.stopping : this.chat.interrupting;
          return h_flex().id(`task-stop-${i}`).h(22).px(8).flex_none().items_center().rounded(5).border_1().border_color(t.input).bg(t.raised)
            .text_size(11).text_color(halted ? t.dim : t.foreground)
            .when(!halted, el => el.cursor_pointer().hover(s => s.opacity(0.88)).on_click((_e, cx) => (task.background ? this.stopTask(task, cx) : this.stop(cx))))
            .child(halted ? "Stopping…" : "Stop");
        })())));
  }
}

// 턴 끝 줄의 조각입니다: 걸린 시간, 토큰(입력 · 출력), 금액(그 턴에 늘어난 만큼, API 가격으로 셈).
// HERDR 한국어 판: / 메뉴에서 항목마다 목록의 몇 번째 줄인지입니다(갈래 이름 줄을 셈). ↑↓ 로 고를 때 그 줄로 스크롤합니다.
function rowsOf(items) {
  let row = 0;
  return items.map((it, i) => {
    if (it.section && it.section !== items[i - 1]?.section) row++;
    return row++;
  });
}

function turnParts(s = {}) {
  const parts = [];
  if (typeof s.ms === "number") parts.push(`${(s.ms / 1000).toFixed(1)}s`);
  if (typeof s.input === "number" && typeof s.output === "number") parts.push(`In ${tokens(s.input)} · Out ${tokens(s.output)} tokens`);
  if (typeof s.cost === "number") parts.push(`$${s.cost.toFixed(s.cost < 1 ? 3 : 2)}`);
  return parts;
}

// HERDR 한국어 판: 턴을 시작한 질문인지 봅니다. 도는 턴에 저절로 들어간 맡긴 일의 알림(into)은 질문이 아닙니다.
function asksTurn(e) {
  return e.kind === "user" && !e.into;
}

// HERDR 한국어 판: 마지막 질문 뒤로 파일을 바꾼 도구 항목(diffs)을 모아 "2 files changed (+10 −3)" 로 씁니다. 거부 · 오류는 뺍니다.
function turnChanges(entries) {
  const files = new Set();
  let added = 0, removed = 0;
  for (let i = entries.length - 1; i >= 0 && !asksTurn(entries[i]); i--) {
    const e = entries[i];
    if (e.kind !== "tool" || !Array.isArray(e.diffs) || e.status === "denied" || e.status === "error") continue;
    for (const d of e.diffs) {
      if (d.path) files.add(d.path);
      for (const line of String(d.text ?? "").split("\n")) {
        if (line.startsWith("+") && !line.startsWith("+++")) added++;
        else if (line.startsWith("-") && !line.startsWith("---")) removed++;
      }
    }
  }
  if (!files.size) return null;
  return files.size === 1 ? `${files.size} file changed (+${added} −${removed})` : `${files.size} files changed (+${added} −${removed})`;
}

// 걸린 시간을 분:초로 씁니다(1:05).
function clock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// 토큰 수를 줄여 씁니다. 한국어면 만 단위(3.1만), 그 밖에는 k 단위(31k)입니다.
function tokens(n) {
  const short = x => x.toFixed(1).replace(/\.0$/, "");
  if (settings().language === "ko") return n >= 10000 ? `${short(n / 10000)}만` : String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return n >= 1000 ? `${short(n / 1000)}k` : String(n);
}

// hc send 가 감싼 글입니다: <hc from="t3 lead" reach="…">글</hc>
function envelope(text) {
  const m = /^<hc from="([^"]*)"[^>]*>\n?([\s\S]*?)\n?<\/hc>\s*$/.exec(String(text ?? "").trim());
  return m ? { from: m[1], text: m[2] } : null;
}

function short(text) {
  const line = String(text).split("\n").find(l => l.trim())?.trim() ?? "";
  return line.length > 24 ? `${line.slice(0, 24)}…` : line;
}

// 붙인 파일 · 폴더 하나를 이름으로 보입니다. remove 를 주면 지우는 단추를 답니다.
function fileChip(t, id, file, remove) {
  const name = file.path.split(/[\\/]/).filter(Boolean).pop() ?? file.path;
  return h_flex().id(id).h(26).max_w(240).pl(8).pr(remove ? 4 : 8).gap(6).items_center().rounded(6).border_1().border_color(t.border).bg(t.background)
    .text_size(11.5)
    .child(div().flex_none().text_color(t.dim).child(file.folder ? "▸" : "≡"))
    .child(div().min_w(0).truncate().child(raw(file.folder ? `${name}/` : name)))
    .when(Boolean(remove), el => el.child(div().id(`${id}-x`).size(16).flex_none().rounded(8).flex().items_center().justify_center()
      .cursor_pointer().text_size(10).text_color(t.dim).hover(s => s.bg(t.hover)).on_click((_e, cx) => remove(cx)).child("×")));
}

// 지금 초점이 있는 대화 창입니다. 탭을 새로 열거나 입력할 때는 이 탭의 창입니다.
function mine() {
  return panes().find(x => x.focused && x.mod === "chat");
}

// HERDR 한국어 판: 폴더 아래 파일을 가까운 것부터 limit 개까지 찾습니다(find 대신 앱의 listDir).
// .git · node_modules 와 링크된 폴더는 들어가지 않고(find 처럼), 훑는 폴더 수도 5000 개까지입니다.
async function walkFiles(root, limit) {
  const out = [], queue = [""];
  for (let seen = 0; queue.length && out.length < limit && seen < 5000; seen++) {
    const rel = queue.shift();
    for (const e of (await listDir(rel ? `${root}/${rel}` : root).catch(() => null)) ?? []) {
      const path = rel ? `${rel}/${e.name}` : e.name;
      if (!e.dir) {
        if (out.length < limit) out.push(path);
      } else if (!e.link && e.name !== ".git" && e.name !== "node_modules") queue.push(path);
    }
  }
  return out;
}

// HERDR 한국어 판: 에이전트가 알려 준 명령 · 스킬의 설명을 화면 언어로 옮깁니다. 설명은 에이전트마다 · 판마다 달라 앞부분으로 찾습니다
// (defaults/i18n/<언어>.json 의 commands, src/i18n.rs 의 COMMAND_HELP). 표에 없는 스킬은 원문 그대로입니다.
function commandHelp(text) {
  const key = `command-help: ${text ?? ""}`;
  const shown = translate(key);
  return shown === key ? String(text ?? "") : shown;
}

// HERDR 한국어 판: 활동 항목이 가리키는 항목 종류와 그 항목의 첫 줄(80자)입니다. 활동 항목을 적을 때와 찾을 때 같은 규칙을 씁니다.
const ACTIVITY_KINDS = new Set(["assistant", "tool", "notice"]);
function activityLine(e) {
  const text = e.kind === "assistant" || e.kind === "notice" ? e.text : e.target ?? e.text ?? e.form?.title;
  return String(text ?? "").split("\n").find(l => l.trim())?.trim().slice(0, 80) ?? "";
}

// HERDR 한국어 판: 순위 고리를 마지막으로 돈 시각입니다(화면마다 고리가 있어도 25초에 한 번만 돌게, init 참고).
let rosterLoopAt = 0;

// HERDR 한국어 판: 이 턴에 승인 · 질문 카드가 떠 있던 시간(ms)입니다. 겹친 구간(카드 둘이 함께 뜸)은 한 번만 셉니다.
function waitedMs(turn) {
  const spans = [...(turn?.waits ?? [])].sort((a, b) => a[0] - b[0]);
  let total = 0, end = -Infinity;
  for (const [from, to] of spans) {
    if (to <= end) continue;
    total += to - Math.max(from, end);
    end = to;
  }
  return total;
}

// HERDR 한국어 판: 폰에 보낼 모델 이름을 화면 언어로 옮깁니다(「Default model · Opus 5.6」 → 「기본 모델(Default) · Opus 5.6」).
function shownModel(label) {
  return typeof label === "string" ? label.split(" · ").map(part => translate(part)).join(" · ") : label;
}
