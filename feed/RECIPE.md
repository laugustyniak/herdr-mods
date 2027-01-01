# Smart Flow (id `feed`)

A quiet popup listing every agent session, to pick the one to work on next.

This file is the brief: enough to build Feed from an empty folder. The files
next to it are one build of it. If they don't work on your Herdr, or you want
it different, build it again from here.

On screen it is called Smart Flow and one session in it is a step (pl: krok). The id stays `feed`, in
keys, layouts, commands and saved state; this file says Feed and card for short.

## What you see

A popup (70% x 80%, near the top), dark, one column, generous spacing.

- A filter box. Under it a wrapping row of chips: here, T1, T2 | P1, P2, P3,
  P4, P- | needs you, idle, done, −work | the age chip, a thin divider
  between groups. The age chip goes >1h, >1d, >7d, off on repeated clicks.
  Priorities, tiers and statuses add up (`p:1,2`, `t:1,2`, `st:done,idle`). Each is coloured as what it filters is on the cards (`chipHue`),
  text and 1 px border only: on, the hue on both; off, muted with a dot of the
  hue; one that would show nothing is dimmed and not clickable. Under them a one-line summary: "N of M steps", how many need you, the
  sort, the grouping and the active filters.
- One card per agent, so it shows where one ends and the next starts: an opaque
  surface a step from the panel towards the text colour (4.5%, hover 7%), radius
  8, 7 px between cards. The chosen card is brighter (9.5%) with a 2 px accent
  border; a marked one has a `✓` and a 2 px half-strength accent border. No
  coloured fills. Steps are worked out from `popover` and `foreground`: a
  theme's hover may be see-through.
- The whole card shows its priority, by line and text only: a 1 px outline in the
  P pill's hue, a 3 px edge on the left and a name tinted towards it
  (`prioLook`: outline at 3:1, name at 4.5:1). Unrated: the outline is the
  surface's colour, no edge, plain name. Thick borders belong to the selection
  and to marks (`cardBorder`), which win over the outline; the edge and the name
  keep the priority under them. Border plus padding is 11x13 either way, so
  nothing moves and `rowHeight` stays right.
- Under line 1, where the agent's screen says it (`contextOf`: `ctx A / B tok`
  or `339.6K (79%)` in the last 10 lines), a 2 px bar of the context used, amber
  (ansi3) from 80%. The screen is read again only when the agent has moved on.
- A session whose status changed shows its name in the accent colour for 3 s
  (seen by the 5 s poll; not on first sight, so not on opening).
- Line 1: a colored status dot, the agent's icon (`program.icon` of `agents()`,
  one muted colour), the short name (`short` label, else tab name;
  14.5 semibold, bold when it needs you), the time since its last reply ("4m
  ago"), the project tier (`T1`, label `tier`) and a colored P1-P4 pill. The
  lines below share one left edge, under the name. Two small lines say where it
  runs: status word (needs you, semibold; working, done, idle), host (`local`,
  else the machine of the address), repo (left out when it is the space's
  name), space / tab; then branch (mono; in a linked worktree `wt <folder>`,
  once when the folder is the branch) and the directory (`~` for any home, cut
  in the middle).
- Each kind of place has its own hue, text only: repo, branch, host and space
  get hues as far as can be from the status and priority colours and from each
  other (`farHues`), the directory the theme's steel blue (ansi4, not
  saturated). A hash of the value picks one of three shades (`shades`).
- Then the next line (label `next`, written by herdr-prio: one sentence on what
  the session needs), text colour, one line cut at the end (two on the chosen
  card). Then the report, at most 3 lines, cut from the front (the question is at
  the end), muted; in page mode the note, and the priority reason on one line.
  Without a `next` label the report is the line. `tileParts` in `model.js` says
  what a card shows, for drawing and for its height alike.
- Persona suggestion (labels written by herdr-decide: `decide.pick` `a|b|c|none`,
  `decide.reason`, `decide.persona`, `decide.human` `1|0`): under the next line,
  small `a b c` buttons in both densities, the persona's pick with a 1 px accent
  border and accent text (no fills), and on the same line, muted,
  `<persona>: <reason>`; with `decide.human=1` it says "you decide" instead. Shown
  when there is a pick (`a`, `b` or `c`) or `decide.human=1`; without the labels
  nothing changes. A click on a letter selects the card and lights the letter (a
  second click takes it back); it does not open the session and sends nothing.
- Decide now: a `⚡` on line 1 of every card, and `alt-i` on one row, answer the session:
  `herdr-decide --answer <address>` (`zsh -lc`) writes the text to type and sends it with Enter, and the
  session gets the focus at once (as Enter does). It is started with `nohup`, on its own: opening a
  session closes the popup or swaps the page's layout, and whatever a closed view awaits never
  returns. It says how far it is in the label `decide.answer` (`<phase> <unix seconds> <text>`); in
  place of the suggestion the card says `⚡ writing the answer…`, `sending: …`, `sent: …` (half a
  minute) or `not sent: <why>` (ten minutes, or until the session's state changes): text colour only,
  accent while it runs (`answerOf`). herdr-decide decides what is never sent: to a session that works,
  is blocked, has unsent text or a new reply, and what only the person may approve.
- `alt-i` on several marked rows runs `herdr-decide --force <addresses>` (one run at a time; `…` on
  its cards while it runs), then reads those rows again. It only writes the labels above.
- Where the suggestion's rules are: herdr-decide labels `decide.src` (the persona file, `~` for home).
  The `<persona>: <reason>` text then opens that file in `$EDITOR` (`tab.new` with `argv`, `~/`
  expanded in the shell; the popup closes first, the page leaves the keyboard to the editor) and its
  tooltip names it. Files under `~/.config/herdr/personas/` are read on this machine for every
  session, so they open here; a remote session's own `decide.md` is only named.
- Right-click on `⚡`: the session's own rules, where herdr-decide reads them first
  (`<repo>/.claude/decide.md`; outside git, `decide.md` in its folder). Missing, it is made from the
  persona's file (`decide.src`, else `coder.md`) and opened; a session already on its own file gets
  that one. Local sessions only.
- Every text reads at 4.5:1 or more on the chosen card (`readable`). The time
  fades with age: text colour under an hour, halfway to muted under a day,
  then muted (`freshColor`).
- Density: `alt-c` switches comfortable (next line, report of 3 lines, reason)
  and compact (only the next line, else 1 line of the report; no reason); the
  chosen card is always comfortable. Kept in `localStorage`.
- Grouping puts a small heading with a count and a rule above each group; the
  heading of the first row drawn stays on top while the list moves.
- Each card shows `#N` before its name: its place in the list as drawn (`ranks`: groups in order,
  folded rows counted).
- Follow the window (page): once a second Feed looks at the focused agent session (the pane's shown
  or own terminal, else the chosen agent; `focusedAgent`) and, when it changed, chooses its card, so
  switching sessions in the main view moves Feed too (only on a change: the arrows stay free). That
  card is marked so it can't be missed: a 3 px accent border (`cardBorder` `open`, over the choice and
  marks), a surface tinted towards the accent, a filled `◉ FOCUS` badge and its `#N` in the accent.
- `alt-down` / `alt-up` (global, so from a terminal too) open the card below / above the
  open session, in the list as drawn; nothing at the ends (`neighbour`). Passing a card leaves its
  snooze and `triage.woke` labels alone, unlike a click or Enter. Ignored while a note or a snooze is
  typed; in the popup they only move the choice. The app sends mod commands to shown copies only:
  with Feed behind another panel tab they do nothing.
  Folded rows are passed over, so a session that started working can't be gone back to this way.
  They take over the app's `agent.next` / `agent.prev`, which move to `alt-shift-down` / `alt-shift-up`.
- A click on a heading folds or unfolds its group; `alt-z` unfolds everything,
  else folds the chosen row's group. In the flat list and by status the working
  sessions start folded as one line, "WORKING N" (`sections`); under a filter
  nothing starts folded, and the flat list has no groups. Folded rows are not selected, marked or closed, except the chosen one: it
  stays in sight when its status folds it, and only folding by hand moves the
  choice off it. Folds last while
  the app runs.
- A one-line footer: key hints (plus the model's priority reason, if any).

## How it behaves

- Type to filter (repo, space, tab, branch, text, short name, `topic` and
  `next` labels).
  Every word must match: as a substring, else (words without digits) with one
  typo in a word of 4-7 letters and two from 8 (Damerau-Levenshtein against the row's words, hyphen
  parts too). Up/Down move, Enter goes
  to the agent (`agent.focus {terminal}`, any machine) and closes, Esc closes.
  One click on a card does what Enter does, and selects it; ctrl- or shift-click
  only marks it. Some parts of a card do their own thing instead, and only select it: a click on
  the P pill opens a menu (P1 Must .. P4 Unrelated, and the model's; the current one bold) that
  closes on a pick, a press outside it or any Feed key; an unrated card shows a quiet `P-`; a
  right-click on the pill hands it back to the model at once (as `alt-0`). On the page a `💤` button
  on line 1 opens the snooze box for that card (a snoozed card shows `💤 <time>` instead, which does
  the same). A `×` at the end of line 1 asks to close that one session, as `alt-x` does for it (the
  same confirmation). `⚡`, `💤` and `×` are framed 15 px buttons, big enough to hit.
- Tokens in the filter box are taken out of the free text (`parseQuery`):
  `s:<space>` (prefix; `s:.` the current space, `focused().space`), `p:1,2`
  and `p:-` (unrated), `t:1,2` (tier, label `tier` as `1` or `T1`; `t:-` none), `decide:auto` (a pick
  and `decide.human=0`) and `decide:human` (`decide.human=1`), typed only, `st:blocked,idle,done` (`blocked` is "needs you"),
  `-working` (any status), `age:>1d` (no reply for longer; units m h d w;
  unknown reply time never matches). Different kinds must all hold, values of
  one kind are alternatives. A half-typed token is ignored.
- After them the 4 most used topics (label `topic`), as `tp:<name with "-" for
  spaces and commas>`.
- On a panel under 700 px, T1, T2, P3, P4, P-, idle, done and the topics fold
  into "+N more" (`foldChips`); one that is on stays out.
- A hover on a chip says its token, its key and what negating it gives.
- "× clear" follows the chips while the box is not empty.
- Alt-click or right-click on a chip negates it (`-p:1`, `-t:1`, `-s:.`,
  `-done`; `p:-` stays "unrated", `-p:-` is "rated"); the chip reads "¬ P1".
  A token and its negation replace each other. An age has none.
- A chip adds or removes its token in the box, so the box is the only filter
  state. Each chip shows how many rows it would match with the other filters
  as they are (its token in place of its kind's). "here" replaces any other `s:` token; `alt-s` is the "here" chip, `alt-w` the "−work" one.
- `alt-v` cycles the saved views; a view sets the filter text, sort and grouping,
  and its name leads the summary while all three still match. Built in: all
  (nothing filtered), decide (`st:blocked p:1,2`), cleanup (`st:idle,done
  age:>1d`, oldest first), here (`s:. -working`), snoozed (`st:snoozed`, page). Prop `views`, an array of
  `{name, filter, sort, group}`, replaces them; `sort` is `triage` (page),
  `prio`, `recent`, `oldest` or `status`; left out or unknown, sort and group
  are the mode's own.
- `ctrl-s` cycles the sort: priority (P1 first, unrated last), newest reply,
  oldest reply (unknown last), status (needs you, done, idle, working); ties
  newest first. The page starts with, and also cycles through, triage.
- `tab` (popup) or `alt-g` cycles the grouping: repo, space, worktree, issue,
  topic, priority, status, none. Priority and status groups are ordered by rank,
  the others by their best row. The popup starts by repo, the page with none.
- Worktree groups are `repo/<folder>` for a linked worktree, the repo for the
  main checkout. Issue groups are `repo #n` from the first GitHub issue/PR URL,
  `#n` or `feat/12-x`-like name in the branch, tab or short name, else a URL in
  the agent's text (`issueOf`); else "no issue". Topic groups are the `topic` label, else
  "no topic". While no row has a topic, staying on this grouping for 1.5 s
  (checked by the 5 s poll, so cycling past runs nothing) or picking a view that
  uses it runs prop `topics` (shell command, `zsh -lc`, default `herdr-prio
  --topics`, which writes `topic=<name>`), one at a time and at most once per 10
  minutes.
- `alt-1`..`alt-4` set the selected agent's priority, `alt-0` hands it back to
  the model (`setPrio` of `prio.js`, a copy of the one in my-agents).
  They live in keys.json (`mod:feed`) so typing digits still filters.
- `alt-m` marks or unmarks the selected row (so does ctrl- or shift-click),
  `alt-a` marks all shown, `alt-u` clears. A marked row has a `✓` and an accent
  outline; the summary says "N marked", and how many of them the filter hides.
  Priority, done, snooze and close apply to the marked rows that are shown (none
  when all marks are hidden), with no marks to the selected one; priority, done
  and snooze then clear the marks. A note stays on one row; a snooze box keeps the rows it was opened
  for.
- `alt-x` asks to close the marked sessions, else the selected one: the list
  gives way to their names, hosts, repos, spaces and status, with a warning line when
  any is working or needs you. Only Enter in the filter box or the Close button
  confirms; a second `alt-x` does nothing. Esc, Cancel, typing or a click in the
  filter or focus field (on the page also their gaining focus), arrows, any
  other command and 15 s without an answer cancel; Enter in the focus field
  never confirms. A
  session that became working or "needs you" since the list was shown is asked
  about again. Closing is `hc keep <addr> --off`, then `hc kill <addr>` (the
  pane goes with it, remote addresses work); a failed kill turns keep back on if
  it was on, and is notified. Bulk priority, labels and closes run at most 8 at
  a time (`pooled`).
- Reply time is `status_ms` of `hc get <addr> --json`.
- Agent text, first that exists: the last assistant text of the Claude Code
  transcript; Claude's `status.msg`; the cleaned end of `hc read` (never
  `--lines`: on a full-screen agent it scrolls the program and holds typed keys).
  Then the last 3 sentences, markdown stripped, at most 320 characters (the end
  is kept). The screen's end drops frames, prompts, cursor blocks and agents'
  status bars (model and tok/s, context, cache, cost, key hints).
- Repo name: parent folder of `git rev-parse --path-format=absolute
  --git-common-dir --git-dir --show-toplevel`'s first line, so `.worktrees/<branch>`
  groups with its repo; a folder that is not git is named by its own folder. A
  git dir other than the common one means a linked worktree, named by its
  toplevel folder. Asked once per folder.
- Polling runs only while the popup is open: every 5 s, 8 agents at a time,
  drawing what is cached first and again when something changed. A round reads only
  the agents that are due: status, title, branch or labels changed in the last 12 s
  (the app knows these without a call), working and in view, or not read for 60 s.

## Page mode

Prop `mode: "page"` runs the same view as a block of a triage layout (not a popup).
Popup behaviour is unchanged.

- Never closes: Enter runs `layout.switch {name}` (prop `focusLayout`, default
  `focus`) first, then `agent.focus {terminal}`. Esc leaves a note or the focus
  field, nothing more.
- Starts flat, sorted "triage": needs you, then P1..P4 (unrated last), then
  newest reply (`order(rows, "triage")` in `model.js`). In every sort, rows with label `triage.done` = today or
  a `triage.snooze` still ahead (`YYYY-MM-DDTHH:MM`, local; a date alone, the older label, ends as its
  day starts) are hidden, also when they need you (`visible`). Rows show
  the `triage.note` label and the `prio.reason`.
- The page is a permanent block beside the terminals, so it never takes the
  keyboard by itself: not on open, not after a blur. A click on the filter box,
  a chip, or a ctrl/shift-click on a row gives it the keyboard; a plain click on a
  row opens the agent and leaves the keyboard there (the popup takes it and keeps
  it while open).
- `alt-d` sets `triage.done=<today>`. `alt-n` turns the filter box into a note box (Enter writes `triage.note`,
  Esc cancels), `alt-r` re-ranks. Labels are written with `hc label <addr>`,
  so remote (`machine/...`) agents work. `tab` moves between the filter and
  the focus field.

- Three buttons in the filter box switch the page: List, Single, Stats. List or Single is kept in
  `localStorage` (`presentation`); Stats is not, so a restart never opens on it.
- Single draws one card as large as the panel (name wrapped, report up to 8 lines), with Previous / Next,
  Open session and Session Info (the `session-info` mod as a dialog). The wheel, the arrows and
  `alt-down` / `alt-up` only move the choice here; nothing opens. It starts on the session focused in
  the window and follows it, also one the filter hides ("Outside filter").
- A right-click on a card (the popup too) opens a menu: Reprioritize rates that session alone, Close
  session… asks as `alt-x` does.
- "Run prioritization" next to the focus field saves the focus and rates every session again
  (`alt-r` does the same when there is a focus field), with `12/53 processed` beside it. It calls
  `herdr-prio --force --focus-file <f> --progress-file <f> [-- <address>]`, so it needs a herdr-prio
  with those options; the prop `rerank` is used only for the plain re-rank.

## Stats (page)

- Read only, and counted from what Herdr still keeps: `terminal.list {all: true}` over `hc connect`,
  every 15 s while it is open. Removed records and offline servers leave gaps; the panel says so and
  names the servers it can't reach. Esc goes back to the list.
- `sessionStats` in `stats.js` counts only terminals that run an agent. `‹ ›` pick a day: a session is
  present on it when it started by then and had not finished before it. Below: live by state, agent,
  space and server.
- Projects come first: `stats-projects.py` prints the frontmatter (`title`, `tier`, `status`, `cel`,
  `herdr`, `repo`, `aliases`) of every `MOC-*.md` under `$HERDR_PRIO_PROJECTS`, default
  `~/Documents/second-brain/10-Projects`. A session belongs to the project whose `repo` is a folder on
  its path, else whose `herdr` is its space, else whose name or alias matches; a name two projects share
  matches neither. The rest is "Unmapped sessions".
- A click on a project unfolds its sessions by priority; a click on a session opens it.

## Snooze (page)

- `alt-p` turns the filter box into a snooze box for the marked rows, else the selected one, and the
  chips into buttons: `1` 1h, `3` 3h, `e` 18:00 (after 18, tomorrow 9:00), `t` tomorrow 9:00, `w`
  Monday 9:00, `m` a week. The box takes the same keys or any time `snoozeUntil` reads: a span (`2h`,
  `45m`, `3d`, `1w`), a weekday (`pn`, `śr`, `fri`: the next one, 9:00), a clock time (`15:30`: today,
  else tomorrow), a date (`2027-01-15`, 9:00). The summary shows when it would end; Enter or a button
  snoozes, Esc cancels, one that reads as no time only says so.
- Snoozing writes `triage.snooze=<YYYY-MM-DDTHH:MM>` and `triage.woke=`, and sets P4 by hand
  (`setPrio(..., 4)`): put off, so not important now. Flow moves on as after `alt-d`.
- The summary counts every snoozed session, `💤 N`. `st:snoozed` (typed, or the built-in view
  `snoozed`) shows only them, each with `💤 <time>` (today's time, else `DD.MM HH:MM`) on line 1.
- Waking: each poll looks for timed snoozes that are over (`wakeDue`; date-only ones end silently).
  One notification names them; the labels become `triage.snooze=` and `triage.woke=<now>`, and the
  priority goes back to the model (`setPrio(..., "auto")`, rated at once). Rows with `triage.woke`
  are a group of their own, "⏰ wróciły", on top of any grouping (`pinWoken`), until the row is opened,
  done or snoozed again. Closed app: they wake at the next poll after it opens.
- Prop `rerank`: shell command (run with `zsh -lc`) that rates the sessions;
  default is the `herdr-prio` call of `prio.js`. One at a time from this mod;
  herdr-prio's own flock covers its timer.
- Prop `focusFile`: path (`~/` expanded). With it, a one-line field above the
  list is prefilled with the file; Enter writes the file (text passed as an
  argument to `sh`, never inside the script) and then re-ranks. Without it, no
  field.

## Auto-next (page)

After you answer a session in the main window, Feed opens the next one by itself, so a pass
through the sessions needs no clicks. `alt-f` toggles it (summary shows `auto-next`; `flow` in the code and below), off by default,
remembered in localStorage like density.

- Feed follows only a session it opened (click or Enter) while flow is on, with the status it had.
  A jump moves the keyboard, so keys meant for one session could land in another: when in doubt, Feed
  stays.
- A reply = that session turns `working` within 10 minutes while it still has the keyboard, and its
  Claude Code transcript (read every second meanwhile) has a message a person typed after it was
  opened: `type: "user"`, `origin.kind: "human"`, text, not meta, not from another agent (`<hc `).
  So an agent waking by itself (background task, /loop, hook) moves nothing. Other agents (OpenCode,
  pi, Codex) have no such transcript: flow never leaves them after a reply.
- Answering a permission prompt or a question of Claude's is a tool result, not a message: no jump.
- Then, after 1.5 s, it looks again and only then opens the first row of its list (current order
  and filters) that is not `working` and not the one just answered, showing `→ next: <name>` in the
  summary for 3 s; with nothing left it shows `all done`.
- It doesn't move when the keyboard is in another terminal or in one of Feed's fields, the window
  isn't active, a close waits for its answer or a note is being written, the session stopped working,
  or its input box holds unsent text (`hc read`, the `❯` box; no box found counts as unsent text, and
  so does a greyed suggestion in it, and so does a screen read slower than 300 ms). Any Feed key,
  filter change or opened tile cancels a waiting jump, or one whose transcript is still being read.
- One turn is watched: once the followed session was seen working and stops, or its jump is called
  off, nothing later counts (a permission prompt ends the turn too). The message must also be no
  older than 10 s before the working spell on now (`proofFrom`), for turns too short to be seen.
- `alt-d` / `alt-p` on the followed session move on at once, past every row they settled.
- Once a reply has started the 1.5 s wait, the session is no longer followed: if the jump is then
  held back or cancelled, a second message or `alt-d` / `alt-p` won't move on until it is opened from
  Feed again.
- `focused()` can't see a mod's field: it keeps naming the terminal underneath. Feed knows its own
  fields, not other mods': a jump can still take the keyboard from another panel's text box.
- To go back after a jump, click the card: `alt-up` opens the card above, which need not be the
  one you came from.
- `flowStep`, `flowBlock`, `flowNext`, `userSentSince`, `inputDraft` and `holds` in model.js are the
  pure parts, with tests.

## How the transcript is found

One `exec("sh", ...)` per agent, on the agent's machine (`on: machine`), so
remote agents work the same way. With the foreground pid from `hc get`: read
`<config dir>/sessions/<pid>.json` for `sessionId` (config dirs `~/.claude*`),
then `<config dir>/projects/<cwd, every character not a letter or digit as
"-">/<sessionId>.jsonl`. Transcripts reach many MB: the script prints
`<path> <size> <mtime>` and only then the last 200000 bytes, and prints no tail
when that line equals the one passed in (unchanged since the last poll). Walk
the tail from the end; take the last `type: "assistant"` entry with a
`text` part.

## Files

- `mod.json`: overlay popup, `place: "none"`.
- `main.js`: the view. `model.js`: pure helpers (sentences, repo name, sort,
  group, tokens, filter; tests in `../../tests/model.test.js`, run `node --test`).
- `stats.js`: the Stats counts (tests in `../../tests/stats.test.js`). `stats-projects.py`: the
  project list for them, Python standard library only.
- `prio.js`: copy of my-agents' (`prioOf`, `prioColor`, `setPrio`), except that
  `setPrio` reports manual overrides to herdr-prio one at a time.
- `keys.json`: `ctrl-alt-f` opens it, `alt-down` / `alt-up` open the next / previous card; `mod:feed` has tab, ctrl-s, alt-g, alt-s, alt-w, alt-v, alt-c, alt-z, alt-m, alt-a, alt-u, alt-x, alt-i, alt-0..4 and the page's alt-d, alt-p, alt-n, alt-r. Esc is not
  bound: the app closes a popup itself, and a bound Esc sent while the popup is closed
  would be delivered to the next one. Pick another opener if yours is taken.
