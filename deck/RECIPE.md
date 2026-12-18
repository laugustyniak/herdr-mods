# Deck

One agent session at a time, the one that needs you most. Every card asks for a decision: answer
it, open it, snooze it, mark it done, close it, or skip it, and the next card comes up. A feed
where scrolling means deciding.

This file is the brief: enough to build Deck from an empty folder. The files next to it are one
build of it.

## What you see

A popup (56% x 82%, near the top), dark. A header: `Deck`, `3 / 87` (place in this pass), `+N new`
when sessions joined it, and while a swipe is under way, what letting go would do. Then one card:

- status word and dot (needs you, decision, unsent draft, finished), `T1` (project tier), `P2`
  (priority), the goal id, how long it has waited;
- the session's short name, large; repo, branch (mono), space, address;
- `Why now: decision · T1 · Q4-2 · P2 · waiting since 2h`;
- `Unsent text in its input: …` when its input box holds a draft;
- for a blocked session: "It is asking for permission: answer in its terminal (Enter)";
- `WAITING FOR YOU` and the `Czeka (Ty)` text; the `Rekomendacje` options a-e, the recommended one
  marked, a risky one marked "press twice";
- `Stan`, or without a TL;DR the last 4 sentences the agent wrote; the `triage.note`.

A footer with the keys. After the last card: counts of working, snoozed, done today and still open,
and a pointer to /herdr-sweep for the finished ones.

## Order

`rank()` in `model.js`, lexicographic:

1. what it needs: blocked (status), decision (a `Czeka (Ty)` that is not "nic"), unsent draft,
   finished (done/idle, nothing asked);
2. tier: label `tier` (1, "1" or "T1"), unknown last. `focus.py --label` of flow-herdr-focus
   (claude-arsenal) writes `tier` and `cel` from the vault MOCs; the deck runs it on opening, at
   most every 10 minutes;
3. priority: label `prio` (herdr-prio, or set by hand), unrated last;
4. the longest wait first (`status_ms`).

Hidden: working sessions, `triage.done` = today, `triage.snooze` after today.

The queue is built once all sessions were read and then frozen for the pass: a poll never swaps
the card under you. A newcomer that is blocked or asks a decision goes right after the card on
screen (`merge()`), the rest at the end. `r` starts over: skipped cards come back.

## Moves

| Key | Swipe | Command | What |
|---|---|---|---|
| a-e | | `deck.answer-a` … | send that letter (decision cards only) |
| Enter | | `deck.open` | close, `agent.focus` the session |
| ↓ space j | up | `deck.skip` | next card, nothing written |
| ↑ k | down | `deck.back` | previous card |
| → | right | `deck.done` | `triage.done=<today>` |
| ← | left | `deck.snooze` | `triage.snooze=<tomorrow>` |
| shift-← | | `deck.snooze-week` | `triage.snooze=<in 7 days>` |
| n | | `deck.note` | note box; Enter writes `triage.note` |
| 1-4, 0 | | `deck.prio-1` … | priority by hand, 0 = back to herdr-prio |
| x x | | `deck.close` | end the session |
| r | | `deck.restart` | rebuild the queue |

Commands reach the open deck through `nextCommand()` (`herdr-app do deck.skip`, or keys.json).
Keys are read by the view itself (`focus_handle` + `on_key_down`), so plain letters work.

Swipes: a two-finger trackpad swipe arrives as scroll events (`on_scroll_wheel`, pixel deltas):
one gesture is the events until a 250 ms pause, it fires once past 110 px along its dominant
axis (`swipeOf()`). A mouse wheel (line deltas) moves one card per notch. A press-drag (touch
screen, mouse) fires on release past 100 px. While a swipe is under way the card follows the
finger a little and the header says what letting go would do. Content moving up (negative y, as
in feed) is "next". The trackpad's horizontal delta has the opposite sign of the finger, so
`wheelStep()` negates x: fingers left is snooze, fingers right is done, the same as a drag.

## Safety

- A letter is sent only to a decision card, only when the session is done or idle right then
  (asked again), and only when its input box is empty (screen read again; `draftOf()`, the rule of
  inventory.py's `draft()`). A blocked session's input shows a permission menu, not a draft, so
  the draft check runs for done/idle only.
- Before a send the deck reads the session again: its latest reply must still ask the same
  `Czeka (Ty)` and offer the same option under that letter (the card may be one poll old), and
  the status is checked once more right before `hc send`. A screen that cannot be read blocks the
  send (and a close): unknown is not "no draft".
- One write at a time (label, send, close): a second key, click or swipe meanwhile is dropped.
  After an awaited write the deck moves on only if that card is still on screen, and the log
  keeps the place and time from when the move started.
- After a trackpad swipe fires, its momentum is ignored for 450 ms. Swipes and option clicks do
  nothing while the note box is open.
- An option with a risky word (push, force, deploy, prod, release, merge, delete, rm, migration,
  payment, secret, token, usuń, wdróż, kasuj) needs its key twice within 4 s; the second press uses the arm up.
- Closing needs `x` twice, done or idle, no draft; then `hc keep --off`, `hc kill`, `hc wait`,
  `hc rm`, as /herdr-sweep does. A session still running after the wait is not removed.

## Log

Every move appends a line to `~/.local/state/herdr-deck/decisions.jsonl`: time, address, action,
need, tier, prio, place in the pass, seconds the card was on screen, the letter. Skips at the top
of the deck say the order is wrong.

## How the data is read

As feed: `hc get <addr> --json` for status, labels and the foreground pid; for Claude Code the
transcript tail (`<config dir>/sessions/<pid>.json` -> `sessionId` -> `projects/<cwd>/<id>.jsonl`)
read on the agent's machine, only when it changed; else Claude's `status.msg`, else the screen.
`ask()` reads `Czeka (Ty)`, `Rekomendacje` (letters a-e in order, bulleted, bold or "a)";
"(polecane)" also as "(polecane, ~5 min):") and `Stan`, following `extract()` of watch.py. Polling runs only while the deck is open:
every 5 s, 8 agents at a time, the card on screen and the next few first.

Only sessions the app shows are in the deck (`agents()`): a terminal started with `hc run --bg`
and never put in a tab is not.

## Files

- `mod.json`: overlay popup, `place: "none"`.
- `main.js`: the view. `model.js`: pure helpers (rank, merge, ask, draftOf, risky, swipeOf, and
  copies of feed's text helpers); tests in `../../tests/model.test.js`, run `node --test`.
- `prio.js`: copy of feed's.
- `keys.json`: `ctrl-alt-j` opens it.
