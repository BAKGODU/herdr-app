# Herdr unofficial fork changelog

English release notes for the fork. The same entries in Korean are at the top of [CHANGELOG.md](CHANGELOG.md), above the upstream changelog.

## [0.1.21-ko.0.1.51] - 2027-01-02

Built on upstream 0.1.21 plus the 16 changes that followed it, up to December 29.

### Changed
- Messages that open chats send each other now go straight into the work in progress instead of waiting in the queue, so you no longer need to press Send now. This works the same for Claude, Codex and Antigravity.
  - Several messages go in one at a time, in the order they were sent, each showing which chat sent it.
  - While an approval is open or the chat is being summarized, they wait in the queue and go in by themselves afterwards.
  - Messages you send still wait in the queue as before.

## [0.1.21-ko.0.1.50] - 2027-01-02

Built on upstream 0.1.21 plus the 16 changes that followed it, up to December 29.

### Fixed
- In long chats, the chat tab could stop showing new messages while the agent kept working.
- If a chat tab stops reading the agent's output, it now picks up again by itself. You no longer need to restart the app.

## [0.1.21-ko.0.1.49] - 2027-01-01

Built on upstream 0.1.21 plus the 16 changes that followed it, up to December 29.

### Added
- Codex chats have a new "Keep going until done" switch. When it is on, Codex carries on by itself if it ends a reply with work left.
  - Turn it on or off below the message box or in the browser view. It starts off.
  - Stop ends it. If Codex needs your answer, it asks and waits.
  - You are notified once, when all the work is done.
  - Codex may add one or two closing replies, so usage can go up slightly.

## [0.1.21-ko.0.1.48] - 2027-01-01

Built on upstream 0.1.21 plus the 16 changes that followed it, up to December 29.

### Changed
- In the browser view, scrolling up a chat loads earlier messages by itself. The message you are reading stays in place.
- Opening a chat in the browser view shows about 20 of the latest messages. Before, chats with a lot of tool output showed only a few.

### Fixed
- "Load earlier messages" could bring nothing no matter how often it was tapped. It got stuck on very long lines, such as tool output with pictures.
- "Load earlier messages" had to be tapped many times before messages appeared. Each load now brings about 20 messages.

## [0.1.21-ko.0.1.47] - 2027-01-01

Built on upstream 0.1.21 plus the 16 changes that followed it, up to December 29.

### Changed
- New chats no longer start with a model you left out in Settings › Models. If the default model is left out, the chat starts with another model of that company, trying the standard tier first. This works the same for Claude, Codex and Antigravity.
  - Before, leaving a model out only stopped delegating to it, and new chats still started with it.
  - Models you pick from the model menu and chats already in use are not changed.

## [0.1.21-ko.0.1.46] - 2027-01-01

Built on upstream 0.1.21 plus the 16 changes that followed it, up to December 29.

### Changed
- The model ranking now has three kinds of work. "Agent coding" and "Code writing" are merged into "Coding", and the records collected so far carry over.
- When a chat logs a delegated result that Herdr can't read, such as a line without a model name, it is told to fix the line when the turn ends. Such results used to be dropped silently.
- The Models tab in the sidebar and Settings › Models now say what is counted: only results of delegated work. Work a chat does itself counts only as turns.

### Fixed
- The agent list no longer shows a model name for scripts that are not agents. A command with a word like `codex` in its arguments used to show that agent's default model. The browser view is fixed too.

## [0.1.21-ko.0.1.45] - 2027-01-01

Built on upstream 0.1.21 plus the 16 changes that followed it, up to December 29.

### Changed
- Notes about handed-off work (blocked, error, exited, and result reports) go straight into the running turn instead of piling up in the queue. This works the same for Claude, Codex and Antigravity.
  - A block is passed on only when it lasts more than 8 seconds. One that clears quickly is not mentioned.
  - When a note can't be delivered right away, such as while an approval is open, it stays in the queue, and only the latest state of each terminal is kept.
  - Messages you write and messages from other chats still wait until the current turn ends.
- The chat shows a line when handed-off work is waiting for approval or has finished. Before, the line appeared only when the terminal exited.

### Fixed
- Text with two or more single tildes, such as `80~100` and `5~6`, is no longer struck through. Use `~~text~~` for strikethrough.

## [0.1.21-ko.0.1.44] - 2026-12-31

Built on upstream 0.1.21 plus the 16 changes that followed it, up to December 29.

### Changed
- Work that other chats handed off ("Agent history") is no longer shown in the chat list. No chat is deleted.
  - To see it, use the `⋯` on the agent's name row, or right-click the row, and choose "Show agent history". Each agent has its own setting.
  - The browser view has the same `⋯` next to the agent's name and shares the setting with the computer.
- Codex and Claude chats started with `hc run` are recognized as handed-off work too. They used to get a title and mix into the default group.
- Antigravity chats you open in a terminal yourself now stay in the list. They used to be grouped with handed-off work.

### Fixed
- Time and cost in the model ranking now include Claude runs started with `hc run`.

## [0.1.21-ko.0.1.43] - 2026-12-31

Built on upstream 0.1.21 plus the 16 changes that followed it, up to December 29.

### Changed
- The "Delegated work" group at the bottom of the chat list is now called "Agent history". The browser view uses the same name.
- The model ranking gives more weight to pair comparisons, where the same task goes to several models. A model's lead on that kind of work is added to its accepted rate, and a lead based on only a few comparisons counts for less.
- A pair comparison is won by the model that found more real problems with fewer wrong ones. Before, only the ratio counted, so one right out of one beat five right out of six.
- When a pair comparison is due, the ranking file names the two models that have been compared with each other least often.

### Fixed
- `findings 3/4` and `pair <name>` are now read when they are written at the end of the reason in a delegation result line.
- Pair comparisons given to three or more models now count in the ranking.
- Reusing a pair name for a different task days later no longer mixes the two tasks.

## [0.1.21-ko.0.1.42] - 2026-12-31

Built on upstream 0.1.21 plus the 16 changes that followed it, up to December 29.

### Changed
- One-shot delegated work (`claude -p`, `codex exec`, and Antigravity runs in a terminal) is folded into a "Delegated work" group at the bottom of the chat list. The browser view does the same.
  - Open one in a tab, or move it to another group or the default group from the right-click menu, and it is listed as a normal chat.
  - Antigravity chats you open in a terminal yourself also go into this group.
- Antigravity chats write command summaries and progress notes in the language you use. Chats that are already open pick this up after Herdr restarts.

### Fixed
- Renaming a chat in the list now changes the title of a tab that isn't showing right away, and the new name stays after Herdr restarts.
- Renaming a Claude chat no longer leaves the working mark (`⋯`) on its tab or announces the chat as finished.
- The `agy` command that Herdr gives other chats now includes `-i`, so work delegated to a chosen model starts right away.

## [0.1.21-ko.0.1.41] - 2026-12-31

Built on upstream 0.1.21 plus the 16 changes that followed it, up to December 29.

### Fixed
- Claude subagents that hit the usage limit before the chat did are now listed by name among the work to continue after the chat changes accounts.
  - 0.1.40 listed only the subagents still running at the moment of the move.
- Commands a subagent was running are no longer listed separately. That subagent runs them again when it continues.
- The list is no longer lost when another message is answered first or the app restarts before the list is sent.
- A long subagent name no longer cuts off the ID needed to continue it.

## [0.1.21-ko.0.1.40] - 2026-12-31

Built on upstream 0.1.21 plus the 16 changes that followed it, up to December 29.

### Changed
- When you switch Claude accounts, open Claude chats move to the account you pick. Until now you had to close and reopen each tab.
  - A chat that is answering moves after that reply. Click "Moves to the new account after this reply" under the input to stay on the current account.
- Subagents stopped by the move continue where they left off. The same happens when a chat moves to the next account at a usage limit.
  - A command that was running at that moment starts over.
- Work a Claude chat started with `hc` keeps running when the chat changes accounts.
  - Chats opened in 0.1.39 or earlier stop that work once, the first time they move after the update.

### Fixed
- Reopening a Claude chat no longer counts empty turns or announces them as finished.
- The first reply after reopening a Claude chat no longer includes the cost of everything before it.
- The text Herdr sends to continue a stopped chat no longer becomes the chat's title.

## [0.1.21-ko.0.1.39] - 2026-12-30

Built on upstream 0.1.21 plus the 16 changes that followed it, up to December 29.

### Changed
- A few lucky or unlucky results no longer decide the model ranking. Benchmark figures stay in the mix until a model has 20 results for that kind of work, and your own records count for more as they grow.
  - Until now, benchmark figures were nearly ignored after 5 results.
- Cost decides only between models whose accepted rate and benchmark figures are both close. Until now it came before the benchmark figures.
  - To stop using an expensive model, choose Leave out in the tier table under Settings › Models.

### Fixed
- Code and text files open in the file editor again instead of showing "This file can't be shown". This was broken from 0.1.31 to 0.1.38.
  - Syntax colors for about 220 languages are back as well.
- On a busy computer, the Settings window and panels no longer show a "This view could not be re-rendered" error and get stuck.
- Tab names at the top of the sidebar are no longer hidden when it is narrow. If there isn't enough room, the sort and new space buttons move to a second row.

## [0.1.21-ko.0.1.38] - 2026-12-30

Built on upstream 0.1.21 plus the 16 changes that followed it, up to December 29.

### Changed
- Settings › Models and the sidebar's Models tab always show the ranking for all four tiers. Until now only tiers that had finished exploring were shown, so most were empty.
  - For each kind of work (agent coding, code writing, image understanding, reasoning) you see who is in 1st place now, the share of accepted results and how many results are still needed.
  - The benchmark figures behind each ranking are listed below it, with who measured them.
  - The Models tab in the browser view also shows 1st place and the next model for each kind of work.
- Records for choosing a model are now collected for each kind of work, 5 per model. Until now it was 10 per tier, which could fill up from a single kind of work.
  - Until they are filled, the model with the fewest results of that kind gets the next job.
- Benchmarks now come from three independent organisations side by side: Artificial Analysis, Vals AI and Zapier. Until now only one was used.
  - Comparison tables from the companies' own announcements are used only for tests none of the three has run, and count half as much or less. Settings › Models links to each source.
- Making pictures and working with video or audio no longer count toward the ranking, because only some companies' models can do them.

### Fixed
- In English, the version number in the Settings window no longer runs past its column.

## [0.1.21-ko.0.1.37] - 2026-12-30

Built on upstream 0.1.21 plus the 16 changes that followed it, up to December 29.

### Changed
- "Switch accounts at limits" in the account menu is now separate for each agent. Until now, turning it off in one place turned it off everywhere.
  - If you had it off, it starts off for every agent. Turn it back on only where you want it.

## [0.1.21-ko.0.1.36] - 2026-12-30

Built on upstream 0.1.21 plus the 16 changes that followed it, up to December 29.

### Added
- On macOS, you can keep several Antigravity accounts and click to switch between them. On the Antigravity line of the chat list, choose Switch account › Add account….
  - Accounts share chats, settings and skills. Each account keeps its own login and its own MCP server logins.
  - The account you pick applies to Herdr chat tabs only. The Antigravity app and `agy` in a terminal keep using your original account.
  - If the account doesn't have the chat's model, the chat continues with one it has and says so.
- An Antigravity chat that reaches its usage limit continues where it stopped once the limit resets.

### Fixed
- Canceling the login after Add account… also removes the account folder made for it.
- A message sent during the few seconds a chat takes to move to the next account at a limit is no longer lost. It is sent after the move.

## [0.1.21-ko.0.1.35] - 2026-12-30

Built on upstream 0.1.21 plus the 16 changes that followed it, up to December 29.

### Changed
- A chat opened from the browser view joins the tab group you are looking at on the computer. Until now it opened apart from it, which split the tab row in two and showed your open tabs as one.
- In the browser view, "Fork from here" needs a second tap. It sits next to Copy and was easy to tap by mistake.
- Account lines show the plan before the email address, so a narrow panel no longer cuts off the plan.

### Fixed
- Reopening a closed chat tab, or restarting the app after moving a chat to another tab, no longer sends that chat's first message again.
- An automation that runs again in the same tab group now sends its prompt. From the second run on, it opened a chat but sent nothing.

## [0.1.21-ko.0.1.34] - 2026-12-29

Built on upstream 0.1.21 plus the 16 changes that followed it, up to December 29.

### Changed
- The Mac app is signed with this fork's own certificate. Until now every version had a different signature, so macOS asked again for access to folders such as Documents each time you started a new version.
  - Click Allow once more when you first start this version, and later versions won't ask again. Until you do, Herdr can't read files, changes or chat lists in that folder.
  - The "unidentified developer" warning still appears the first time you open the app.
- In the browser view, the Chats tab says "No chats" under an agent that has none.

### Fixed
- When the Antigravity or Codex chat list can't be read, it no longer looks empty. The last list stays, with a note that it could not be read.
- In the browser view, a message that already reached the chat no longer stays as "Sending". It happened when a lot was added to the chat while you were looking at something else.
- Leftover subagent records from closed chats no longer keep the computer awake when no agent is working.

## [0.1.21-ko.0.1.33] - 2026-12-29

Built on upstream 0.1.21 plus the 16 changes that followed it, up to December 29.

### Added
- In the browser view, tap a subagent to see what it is doing. You get its status, elapsed time, steps and report, refreshed every 3 seconds while it runs. `Subagents N` at the top of a chat opens it too.
  - After updating to this version, open the page once on the same network on each device so that it keeps the new page.
- In Codex and Antigravity chats, a command that runs for more than 3 seconds appears in the task list above the input with its elapsed time. Neither agent can stop a single command, so Stop on that line stops the current turn.

### Changed
- Command lines in Antigravity and Codex chats say what the command does instead of showing the command. Antigravity uses its own summary, and Codex shows file names and search words for commands that only read or search. Expand the line to see the real command. It is already expanded when you are asked for permission.
  - For an Antigravity chat that was already open, close its tab and open it again from the list to see the summaries in the browser view too.
- In the browser view, the Chats tab has a divider between Claude, Codex and Antigravity.

### Fixed
- Losing the internet connection no longer turns a signed-in account into "Not logged in". The account and usage you had stay on screen.
- Running subagents show up in the browser view even when that chat tab isn't in front on the PC.
- In the browser view, groups you collapsed in the Chats tab no longer open again by themselves.

## [0.1.21-ko.0.1.32] - 2026-12-29

Built on upstream 0.1.21 plus the 16 changes that followed it, up to December 29.

### Added
- Public access for the browser view. It opens a temporary Cloudflare address, so devices on mobile data or another Wi-Fi can read chats and send messages too.
  - Turn it on in the Browser popup or in Settings › View in browser. It is off by default, and once on it stays open until you turn it off. You can also have it turn off after 1, 4, 12 or 24 hours.
  - If it was on when Herdr quit, it opens again with a new address the next time Herdr starts. It also opens again by itself when the address stops working.
  - The address usually appears after 10 seconds, sometimes after up to two minutes.
  - Devices you already paired don't scan a new QR code. With notifications on, a device gets the new address in a notification and opens with one tap. Without them, open Herdr on it once on the same network while public access is on.
  - A device you haven't paired scans the code. A device paired on the temporary address has to scan again when the address changes, so pair the ones you keep using on the same network.
  - It needs `cloudflared` on the PC, and shows the install command when it is missing. The address is a free Cloudflare service meant for testing, so it may drop, and Cloudflare's terms apply.
  - After updating to this version, open the page once on the same network on each device so that it keeps the new page.

### Fixed
- Up and Down pick items in the `/`, `@` and `$` lists of the chat input, and Up in an empty input recalls earlier messages. The multi-line input used to take those keys for its caret.
- The browser page no longer hangs on a connection that never signs in. It reconnects after 12 seconds.
- After an update, a slow connection no longer opens the old page again.

## [0.1.21-ko.0.1.31] - 2026-12-29

Built on upstream 0.1.21 plus the 16 changes that followed it, up to December 29.

### Changed
- Chat tabs show the agent's icon instead of the text `Claude:`, `Codex:` or `Antigravity:`. Pane headers, the tab switcher and the agent list on the left do the same. Hovering a tab shows the full name, and notifications keep the text.
- Chat tabs and agent CLI tabs are outlined in the agent's own color: orange for Claude, blue for Codex, and a four-color gradient for Antigravity. Names and usage bars in the chat list, and usage bars in the browser view, use the same colors.
- Agent CLI tabs and terminal tabs show the name of the folder they work in instead of the program's name, such as `Claude Code` or `zsh`. Hovering one shows the program, the conversation's title and the whole path. Names you gave stay.
- What Claude says while it works now shows as normal text instead of inside a collapsed `Thinking` row, so the answer to a question you send mid-task is no longer hidden. The browser view does the same, and this text is included when you continue in another agent or send the chat to another tab.
- Descriptions of commands and skills in the `/` menu are translated into Korean when Herdr is in Korean: the built-in commands of Claude, Codex and Antigravity, and widely used skills such as Figma's. Other skills keep their original text.
- In Settings › Models you can leave out every model of a tier. Agents then don't delegate that tier's jobs, and the chat does them itself.
- `Leave out` and `Put back` in Settings › Models move the row and its button at once, and the choice of model follows right away. Before, the button was gone for about 30 seconds. `Use sparingly` and `Use first` also take effect right away.
- The model to delegate to is chosen per kind of work: coding by results of coding jobs, images by results of image jobs. A model with fewer than 5 results of that kind has the missing ones filled in from public figures. Before, a model that had only checked images could lead at coding.
- Two new upstream features. Go to finds tabs by pane and terminal names too, and when a repository ships mods in `.herdr/mods/`, Herdr asks whether to use them. Nothing is copied or run before you agree.

### Fixed
- Upstream fixes:
  - On macOS, a window keeps drawing after its display sleeps and wakes.
  - Very long lines and complex code no longer freeze the editor.
  - On Windows, paging with the mouse wheel no longer freezes a terminal.
  - Floating windows stay still while you select text.
  - Clipboard shortcuts work in text fields and on text selected in mods.
  - Mods no longer crash the app while freeing memory.

## [0.1.21-ko.0.1.30] - 2026-12-29

Built on upstream 0.1.21 plus the three fixes that followed it, up to December 22.

### Changed
- The hint on `Leave out` in Settings › Models is clearer: agents stop delegating to that model after about 30 seconds.

## [0.1.21-ko.0.1.29] - 2026-12-29

Built on upstream 0.1.21 plus the three fixes that followed it, up to December 22.

### Added
- `Leave out` in Settings › Models, under By tier, stops agents delegating to that one model. The company's other models stay in use, and `Put back` brings it back.
- When the model you leave out is that CLI's default, role templates such as `codex-review` start with the company's standard model instead.

### Changed
- The `Send to another tab…` list now includes chats whose tab is closed. Choosing one opens it in a new tab with the text in its input.

## [0.1.21-ko.0.1.28] - 2026-12-29

Built on upstream 0.1.21 plus the three fixes that followed it, up to December 22.

### Added
- A chat can be passed on to another chat tab that is already open. Choose `Send to another tab…` in the chat list's `⋯` menu or under `Continue in…` below the input, then pick a tab. The text only goes into that tab's input; you send it yourself.

### Fixed
- Scrolling a chat up slowly no longer snaps back to the end. While an answer was coming in, this could happen with fast scrolling too.
- A chat you had scrolled up to read no longer moves to another place after you visit another tab.

## [0.1.21-ko.0.1.27] - 2026-12-29

Built on upstream 0.1.21 plus the three fixes that followed it, up to December 22.

### Added
- Sub-agents started by an Antigravity chat now appear in the agent list on the left and in the chat, with their name, model, state and result. `Log` shows what each one did, step by step.
- When an Antigravity chat starts a sub-agent without a model, or the ranking file's next model is another company's, the agent is told in the same turn, as in Codex chats.

### Changed
- Antigravity sub-agents now count as delegations. If their results aren't written to `delegations.log`, the chat asks for them at the end of the turn.

### Fixed
- Tools used by an Antigravity sub-agent no longer show up in the parent chat, except when they ask for approval.

## [0.1.21-ko.0.1.26] - 2026-12-28

Built on upstream 0.1.21 plus the three fixes that followed it, up to December 22.

### Fixed
- While a long conversation was being compacted, the time next to `Compacting the conversation…` went back to 0 every 30 seconds. It now counts from the start of the compaction.
- The note below it now says that the chat continues where it left off once the compaction is done.

## [0.1.21-ko.0.1.25] - 2026-12-28

Built on upstream 0.1.21 plus the three fixes that followed it, up to December 22.

### Fixed
- **When every account had reached its limit, a chat kept trying the accounts one after another.**
  - An account that reached its limit is now skipped until it resets.
  - When all of them are limited, the chat waits for the one that resets first and continues there.
  - If it continues on another day, the time below the message box includes the date.
- A chat waiting for its limit to reset didn't continue if Herdr was restarted in the meantime.
- After an automatic switch at a limit, the previous account's email and usage stayed on screen for a few minutes.
- **Long chats couldn't be handed off to another agent.**
  - It failed without a message once the history grew past a few hundred MB. Herdr now reads back from the latest messages only as far as it needs, so a chat of several GB is handed off in a second or two.
  - Past 256 MB, the oldest messages would have been handed off instead of the latest ones.
- A chat looked stuck for the minutes it takes to compact a long conversation. It now shows `Compacting the conversation…` with the elapsed time, and notes that stopping starts it over.
- Continuing a Claude chat in the terminal added a second chat with the same name to the list. The copy is now named `<chat name> (terminal)`.

## [0.1.21-ko.0.1.24] - 2026-12-28

Built on upstream 0.1.21 plus the three fixes that followed it, up to December 22.

### Fixed
- In the browser view, the Models tab showed Antigravity usage as a long number such as `8.970636129379272%`. It now shows `9%`, like the app.
- The 5-hour limit of a Claude Team account was labeled `session`. It now says `5-hour`.

## [0.1.21-ko.0.1.23] - 2026-12-28

Built on upstream 0.1.21 plus the three fixes that followed it, up to December 22.

### Changed
- **Usage limits show up much sooner.**
  - Codex and Antigravity are read every minute, and about every 15 seconds while a value is rising.
  - During a Claude or Codex chat, the numbers change with every reply.
  - Claude is asked only every 5 minutes, because asking more often can get the request blocked.
- Choosing a model to delegate to now uses the same numbers. A company that hits its limit leaves the ranking within 30 seconds.

### Fixed
- Usage was read every 10 minutes instead of every 5.
- The `↻` button in the chat list didn't read usage again.
- Reading Claude's usage went through all recent chat records each time and used a lot of CPU.
- The usage bars could disappear after one failed read. The last values now stay.

## [0.1.21-ko.0.1.22] - 2026-12-27

Built on upstream 0.1.21 plus the three fixes that followed it, up to December 22.

### Changed
- **Models of a company on "Use sparingly" now stay in the model list.**
  - They appear dimmed below each tier's candidates, with their records so far.
  - Agents still don't delegate to them on their own.
  - This applies to the Models tab, Settings › Models and the browser view.
- Gemini Hydrogen is no longer in the model menu of Antigravity chats. The newer Helium takes its place, and a chat already on Hydrogen still shows it.

### Fixed
- Antigravity's Orchestrator and Claude models no longer appear under "Not ranked (no tier yet)".
- Antigravity's other limit is now labeled "Claude" instead of "Claude · GPT", since it has no GPT models.

## [0.1.21-ko.0.1.21] - 2026-12-27

Built on upstream 0.1.21 plus the three fixes that followed it, up to December 22.

### Added
- **Settings › Models has a new "Use sparingly" switch for each company.**
  - Agents don't delegate to a company that is on, and it is left out of exploring and pair comparisons.
  - They use it only when you ask, or for a job only its models can do, such as listening to audio.
  - Chats you open with it yourself are not affected.

### Changed
- The limits for Claude and GPT models that come with a paid Antigravity plan appear only once you have used them.

### Fixed
- Antigravity's 5-hour limit is now translated, in the browser view too.
- Running out of Antigravity's Claude and GPT limit no longer counts as running out of Gemini.

## [0.1.21-ko.0.1.20] - 2026-12-26

Built on upstream 0.1.21 plus the three fixes that followed it, up to December 22.

### Changed
- **The folded sidebar is now one tidy column of icons.**
  - Agents follow right below your spaces, with no empty gap in the middle.
  - When there isn't room for both, the two lists share the space and scroll separately.
  - Status (needs you, working, done) sits on the lower right of each icon.
- Search, Files, Chats, Activity and Models have icons in the folded sidebar. A tab's icon unfolds the sidebar on that tab.

## [0.1.21-ko.0.1.19] - 2026-12-24

Built on upstream 0.1.21 plus the three fixes that followed it, up to December 22.

### Changed
- **The find shortcut (⌘F, Ctrl+F on Windows) opens find in the pane you are using, ready to type.**
  - It opens the editor's, chat's or terminal's find even while the keyboard is in the Files panel.
  - What you type while a file is still loading is searched for once it has loaded.
- On Windows and Linux, Ctrl+F outside a terminal opens find everywhere. Inside a terminal it still goes to the shell.
- In the browser view (phone), a long list of running tasks shows three and a half rows and scrolls, leaving more room for the chat.
- With the patch `scripts/powertools/open-in-pane.patch`, the Files, Search and Git panels of a separately installed Power Tools also open files as a tab in the pane you are using.

### Fixed
- After a single click on a file in the Files panel, ⌘F no longer fails with "terminal.search failed".

## [0.1.21-ko.0.1.18] - 2026-12-24

Built on upstream 0.1.21 plus the three fixes that followed it, up to December 22.

### Added
- **⌘F (Ctrl+F on Windows) now finds text in previews too.**
  - It looks through every sheet of a workbook, every page of a PDF, Word or PowerPoint file, and rendered Markdown.
  - It goes to the match and marks it; Enter and Shift+Enter go to the next and previous one.
  - The code editor marks every match as well.

### Changed
- Opening a file from the Files panel or a chat adds a tab to the pane you are using instead of splitting the screen.
- Closing a tab's own window closes the tab.
  - It used to come back to the main window, where you had to close it again.
  - When something still runs there, that window asks first.

### Fixed
- On a slow computer, a CSV file with many rows no longer stays at "Loading file…".
- On a slow computer, scrolling quickly through an Excel or CSV table no longer leaves some rows blank.
- In Excel cells that wrap, text that is only partly bold now shows in bold where it should.
- In a translated interface, cell text and sheet names that match a word of the app (such as `Name` or `Task`) are no longer translated.

## [0.1.21-ko.0.1.17] - 2026-12-24

Built on upstream 0.1.21 plus the three fixes that followed it, up to December 22.

### Changed
- **Excel and CSV previews scroll to the last row instead of splitting into pages.**
  - They used to stop every 50 rows behind a small `‹ ›`, which looked as if the rest was missing.
  - Page Up and Page Down move one screen; Home and End go to the first and last row.
  - Zooming keeps the row you were reading in place.
  - A note above the table says when a workbook was too large to read in full.
- Dragging a tab from its own window onto the main tab bar shows a slot with its name where it will land.
  - When a space has several tabs, drop it between any two of them and it comes back there as a tab of its own.

### Fixed
- With two or more displays, a tab in a window on another display can be dragged back: the main tab bar shows where it goes and takes it.
- A tab's own window that was moved to another display opens there again after a restart.
- A file link in a chat reply opens in the editor beside the chat, not in the system's default app.

## [0.1.21-ko.0.1.16] - 2026-12-24

Built on upstream 0.1.21 plus the three fixes that followed it, up to December 22.

### Changed
- **A tab in its own window has the same tab bar as the main window, and you drag it back.**
  - Drag its tab onto the main tab bar: a line shows where it goes, and it lands there.
  - Drop it on the edge of a pane in the main window to split beside that pane.
  - Tabs in that window can be reordered by dragging too.
- The marker for such tabs (`↗ … ⤶`) is gone from the main tab bar.
- **In a narrow tab bar, tab names shrink, and tabs that still don't fit are counted as `‹ 2` and `3 ›`.**
  - A click lists the hidden tabs.
  - The tab you are looking at stays wider than the others.

### Fixed
- Moving a tab back to the main window now shows that tab, not the one shown before.
- The `+` in a window of its own now opens the terminal or chat in that window and shows it, instead of adding it to the main one.
- In a window of its own with several tabs, clicking another tab no longer jumps back to the one you were on.
- A dialog that opens in a window of its own (renaming, searching) takes your typing right away.
- After closing a window of its own, menus and commands no longer stop now and then until you restart the app.

## [0.1.21-ko.0.1.15] - 2026-12-24

Built on upstream 0.1.21 plus the three fixes that followed it, up to December 22.

### Fixed
- After you install the Antigravity CLI (`agy`), the Chats list no longer takes up to five minutes to show the Log in button.
- The last agent under Start an agent in the `+` menu is no longer hidden.

## [0.1.21-ko.0.1.14] - 2026-12-24

Built on upstream 0.1.21 plus the three fixes that followed it, up to December 22.

### New
- **The Chats list shows Antigravity even when its CLI (`agy`) is not installed.**
  - It says Not installed and has a How to install button that opens the install guide.
  - After you install it, refreshing the list shows the sign-in button and your chats.

### Fixed
- **Markdown previews no longer show `<br>` as text.**
  - It breaks the line in sentences and table cells, and a line with only `<br>` is a blank line.
  - Chat answers and table previews do the same.
- YAML front matter at the top of a Markdown file shows in a small box instead of a large heading.

## [0.1.21-ko.0.1.13] - 2026-12-23

Built on upstream 0.1.21 plus the three fixes that followed it, up to December 22.

### New
- **Gemini chats are now Antigravity chats.**
  - Google closed the Gemini CLI to personal accounts, so chats use its new CLI for Gemini models, `agy`.
  - Install `agy`, then sign in to Google with the button in the chat tab.
  - Gemini tabs you left open start as new Antigravity chats.
- **The Chats list shows Antigravity chats, account and weekly usage.**
  - Open, duplicate, continue with another agent, rename, archive and delete chats from the list.
  - Switch account signs you in again with another Google account.
  - If Google asks you to verify the new account, the list shows the full message and an Open verification page button. The account you were using stays signed in.
- **Groups work the same way for all three agents.**
  - Create, rename and delete groups for Claude, Codex and Antigravity chats.
  - Each agent always has one `Default` group.
- A message sent from a phone that has not reached the chat after 30 seconds shows a Send again button.

### Changed
- Gemini Helium replaces Gemini 4 Hydrogen as the light-tier choice for delegated work.
- The Models tab and Settings › Models show a model's rank separately from whose turn is next.
- All public model scores now use the same version of the intelligence index (v5.1).

### Fixed
- **Messages sent from a phone to a chat tab you had not opened since restarting the app are no longer lost.**
  - Restarting the app no longer puts the same message in the chat twice.
- **A phone paired again by QR code no longer gets the same notification several times.**
- The Antigravity sign-in page no longer stops at a black screen on macOS.
  - On Windows, the app explains how to fix the address if the page stops. (Signing in on Windows has not been tested yet.)
- A duplicated chat keeps its group after you restart the app.

## [0.1.21-ko.0.1.12] - 2026-12-22

Built on upstream 0.1.21 plus the three fixes that followed it, up to December 22.

### New
- **Clicking a file opens it in an editor pane or tab.**
  - The editor (based on Herdr Power Tools) now ships with the app, so there is nothing to install.
  - It opens beside the current pane, or in a new tab when the space has none.
- **Windows previews documents without Office.**
  - The app draws docx, pptx, xlsx, PDF and HTML files, and images such as heic, webp and ico, with the Edge that comes with Windows.
  - Images inside Markdown files show on Windows too.
- Excel previews also draw fonts, font sizes, italic, underline, strikethrough, borders, row heights and merged cells.
- On Windows, dragging a tab out of the window now shows a see-through preview where its new window will open.

### Changed
- The first start follows your system language.
- The herdr-core setup window shows English and Korean together.
- The Windows installer waits up to 60 seconds when another program is holding the app's files.
- The README has step-by-step installation, and pairing a phone with pictures.

### Fixed
- **Closing the welcome screen on a new PC no longer leaves the folder list empty.**
- **On Windows, files open in a tab instead of inside the Files panel.**
- **A failed read of the pairing saved on a phone no longer asks for the QR code again.**
  - The page retries, then offers Open again.
  - If you open a different address from the one you paired at, a button takes you to the paired address.
- **The red "This view could not be re-rendered" bar no longer flickers in chat tabs.**
  - Chats with many long tool outputs ran out of drawing time, because closed cards were read again on every redraw.
- On Windows, dropping a tab from a separate window onto an empty area moves that window there, as on macOS. It used to go back to the main window.
- Dragging a tab to reorder it in the tab row of a split pane works. It used to snap back, on macOS and Windows.
- herdr-core setup errors are readable on Korean Windows.
- SVG previews no longer open the outside files an SVG names. Only images inside the SVG are drawn.
- File paths are joined correctly in a space opened at the root of a drive or share (`Z:\`).

## [0.1.21-ko.0.1.11] - 2026-12-22

Built on upstream 0.1.21 plus the three fixes that followed it, up to December 22.

### New
- **Tables you paste into the chat input show as a chip.**
  - Click the chip to preview the table. It is sent to the chat as a Markdown table.

### Changed
- **Your model and effort carry over when a new Claude version comes out.**
  - Chats on the default model move to the new default and keep the effort you picked for the previous version.
- Long cells in CSV and Excel previews show up to Excel's own limit of 32,767 characters. (Power Tools editor patch)
- The main tab row now runs open tabs → tabs moved to their own window (`↗`) → `+`.

### Fixed
- New terminals start at the actual pane size. (upstream)
  - Splitting a pane while another tab was in its own window no longer starts the new terminal two rows short.
- Git branch-drawing glyphs render without gaps in the terminal. (upstream)
- Repeating opacity animations take less work to draw. (upstream)

## [0.1.21-ko.0.1.10] - 2026-12-22

Built on upstream 0.1.21.

### New
- **Copying several cells from a table preview also copies them as an HTML table.**
  - They paste as a table in Notion, documents and mail, and as cells in Excel and Numbers. (macOS, Windows)
- A tab-separated table pasted into the chat input (cells copied from Excel or a table preview) is sent as a Markdown table, so the chat shows it as a table.
- **Windows uses Ctrl+T, W, N, P, D and B the way macOS uses Cmd.**
  - While a terminal has focus, the shell gets these keys. The Ctrl+Shift keys work as before.
- Release builds check GitHub for a new version at launch and once a day, and show it in Settings › Updates.
- CSV and Excel tables widen their columns to fill a wide window. (Power Tools editor patch)

### Changed
- The release script deletes the previous version's installers (dmg and zip) after it uploads a new version.
- The README opens with a clearer pointer to the Korean version.

### Fixed
- **The phone view no longer asks for the QR code every time you reopen it on iPhone or Safari.**
  - WebKit can't store X25519 keys in IndexedDB, so the key is stored as encrypted bytes instead.
  - Pair once more after you update.
- The model field in the phone view no longer shows English such as "Default model" when Herdr is in Korean.

## [0.1.21-ko.0.1.9] - 2026-12-22

Built on upstream 0.1.21.

### New
- **Claude Opus 5.6 and Sonnet 5.6.**
  - With Claude CLI 2.1.354 or later, Default, Opus and Sonnet in the model menu are 5.6. Per-turn cost and the public scores in the multi-agent ranking use 5.6 too.
- When a chat moves to the next account at a usage limit, Herdr tells you if the earlier account's thinking can't carry over. This applies to models that tie thinking to an account (Fable 5.2, Opus 5.6, Sonnet 5.6, Sonnet 5.5, Haiku 5.5).
- If a phone was paired by IP address, Herdr suggests pairing once more with the Mac's `.local` address. The paired address shows on the device's row in Settings › Browser access.
- A new chat started from the phone opens on the phone as soon as it is ready.

### Changed
- The account menu says which account you are signing in to again, and warns when two slots use the same account.
- The account menu no longer deletes an account slot that an open chat is using.

### Fixed
- **The phone no longer treats a dropped connection as connected, which lost sent messages and chat deletions.**
  - It checks the connection when you return to the page or when it goes quiet, and reconnects right away.
- With the chat tab closed on the computer, the phone's chat list no longer goes stale and deletions from the phone are carried out.
- Restarting Herdr from a Herdr terminal or chat tab no longer leaves that tab's account folder in the app, which made two account slots look like the same account.
- The cache of delegated-work measurements is updated again after it is first created.

## [0.1.21-ko.0.1.8] - 2026-12-21

Built on upstream 0.1.21.

### New
- **The browser view opens over https only, and device keys are made with the browser's own cryptography (WebCrypto).** It connects only within the same network (not through Tailscale addresses), shows file changes, and queues messages you send while disconnected.
- **The multi-agent ranking shows the time and cost of delegated work, side-by-side comparisons and the share of correct findings.** Short jobs such as searches and summaries run once without a terminal (`codex exec`, `claude -p`).
- **CSV and Excel previews fit columns to their content, zoom, and always show a horizontal scrollbar.** Double-click a column edge to fit its full text. Line breaks inside cells and bold text from Excel are kept. (Power Tools editor patch)
- Downloaded release builds open the releases page from Settings › Updates.
- Settings has a choice for how long to keep Claude chat transcripts.
- The small icons inside the app are color-inverted to match the app icon.
- **Word and PowerPoint previews look like the original.** macOS draws them with Pages and Keynote, Windows with Office. Without Office, Word files use a bundled renderer. Files that can't be drawn open in their default app with `Open externally`. (Power Tools editor patch)
- PDF, Word and PowerPoint previews copy the current page's text with the `Copy text` button or ⌘C.
- Click or drag to select cells in an Excel table, then press ⌘C to paste them into Excel or Numbers as cells.

### Changed
- In the Korean UI, `Fork from here` and `Rewind to here` have clearer names, and so do the buttons that ask whether to rewind the chat only or the files too.
- Chips for detached windows (`↗ … ⤶`) sit after the open tabs and `+` in the top row.
- The project is now called an "unofficial fork" instead of a "Korean edition".

### Fixed
- **In the Korean UI, the file panel no longer shows names such as `docs` and `aem` as `doc초` and `ae분`.**
- Chat relay access tokens are made with cryptographic random numbers.
- The phone shows commands and edits from newer Codex versions as the computer does, and its home screen icon fills the whole square.
- The phone also hides notices about background work that finished while the chat was idle.
- Release builds no longer contain folder paths from the computer that built them.
- **In narrow panes, group tabs no longer overlap the next tab or `+`, and the current tab is no longer cut off.** Tabs shrink only to a minimum width, then the tab row scrolls sideways.
- Detached window chips in the top row no longer overlap the first pane's group tabs.
- Codex no longer drops out of the model ranking when an account lookup fails briefly.
- In the Korean UI, the model name `Opus` no longer shows as `Opu초`.
- Error underlines show in the editor again.
- Herdr asks before it deletes something or discards what you were writing in places where it didn't before.

## [0.1.21-ko.0.1.7] - 2026-12-20

Built on upstream 0.1.21.

### New
- **A chat tab that isn't logged in shows a login prompt above the input.** Messages wait until you log in, then the same chat continues.
- **Links in answers open web pages in the browser and local files as files.** dmg and zip files are shown in Finder or File Explorer.
- The phone and browser view works like the computer for sending, stopping, queueing and sending now.
- Answers have one copy button. If the answer has a code block, it copies only the code.

### Fixed
- **Links open when you click with a trackpad.**
- Approval cards no longer come back for finished tools when you stop a turn and restart the app.
- On Windows, delegating to another model starts its command directly instead of using a role template.
- On Windows (ARM64), you can install and update while the app is running.
- The top-left corner of the content area lines up with the tab.
- The app is called Herdr again, as upstream is, and the Windows icon is color-inverted too.

## [0.1.21-ko.0.1.6] - 2026-12-19

Built on upstream 0.1.21.

### New
- **Watch and direct your agents from the browser on a phone or tablet on the same Wi-Fi or hotspot.**
- A release script (`scripts/release-ko`) uploads the macOS dmg and Windows zip.
- Delegated work you ended up not using can be recorded as unused, and work with a missing result can be skipped.

### Fixed
- The agent list stays when an account or model lookup fails briefly.

## [0.1.21-ko.0.1.5] - 2026-12-18

Built on upstream 0.1.21.

### New
- **Chat tabs run through the relay on Windows too.**
- Archive and delete chats from the chat list.
- Click a row in Activity to go to that answer. A closed chat opens in a new tab.
- An install script and platform documentation for Windows.

### Changed
- Chat history and handing a chat to another agent work the same on macOS and Windows, without `sh`, Python or `sqlite3`.
- Model tiers have new names (top, standard, light, mini), and Herdr shows the trial progress of each tier and delegated work with no result recorded.
- Moving to the next account at a usage limit is an on/off switch in the account menu.
- Copying an answer copies the text as shown, without Markdown symbols.

### Fixed
- On Windows, starting agents installed with npm, cleaning up child processes and the install script.
- Turn records count waiting time, queued messages and Gemini messages with only an image correctly.

## [0.1.21-ko.0.1.4] - 2026-12-17

Built on upstream 0.1.21.

### New
- **Move a tab into its own OS window, and drag it back into the main window.**
- Reopen closed tabs, schedule automations and connect to PRs and CI.
- **Keep several accounts per agent.** You can also rewind a chat, queue messages and leave review notes on changes.
- **Herdr picks the model to delegate to from official material, independent benchmarks and past results**, and shows this in the Models tab and Settings › Models.
- Duplicate a chat from the chat list.
- Drag a pane's tab onto the top row to open it as a new tab.

### Fixed
- Clicking a detached window no longer makes typing disappear and the screen shake.
- Approval cards that didn't show, and chats that lost their permission mode when reopened from the chat list.
- The notification for a finished chat no longer arrives twice.
- The command palette, shortcut help and chat search also find items by the Korean names shown on screen.

## [0.1.21-ko.0.1.3] - 2026-12-16

Built on upstream 0.1.21.

### New
- **Use Claude, Codex and Gemini as chat tabs, like the VS Code extensions.**
  - Chats run in `hc` terminals. There is a chat list, model and effort selection, account switching, file attachments, and tokens and cost for each turn.
- Hand a chat you started in Claude over to Codex or Gemini, or the other way around.
- The agent in a chat tab can call models from other companies as subagents if they are installed and logged in.
- **Each pane has its own tab group, as in VS Code, and you can drag tabs to merge and split them.**
- The left sidebar has tabs for spaces, files and chats.
- Preview PDFs in the file panel.
- Double-click a split line to make both sides equal.

### Changed
- With a single tab, the tab row is one line at the top.
- The Power Tools mods (explorer, Git panel, editor, search) are translated into Korean.

### Fixed
- Chat settings and sessions come back after a reboot.

## [0.1.21-ko.0.1.2] - 2026-12-15

Built on upstream 0.1.21.

### New
- **The editor uses language servers for error underlines, go to definition, hover and completion.** It covers 22 languages, including Dockerfile, Helm and Java.
- Syntax colors for about 200 languages.
- `Open folder…` opens a new space in the folder you choose.
- Choose the language in Settings › Look.
- Markdown files open as a preview.

### Changed
- The Korean edition uses a color-inverted icon.
- The whole Korean translation was reviewed and missing text filled in. The Chinese translation was removed.

## [0.1.21-ko.0.1.1] - 2026-11-27

Built on upstream 0.1.21.

### New
- **Use Herdr in Korean.**
  - The translation includes input placeholders and text inside frames, and the language setting is documented.
- A translation hook for on-screen text, and a Chinese translation.
