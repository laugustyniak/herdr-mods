// Smart Flow on screen, its cards "steps"; the id stays feed (keys, layouts and saved state use it).
// A quiet list of every agent, to pick which one to work on next: what it last
// said (the last few sentences), its repo and branch, how long ago it replied,
// its status and priority. Type to filter, ↑/↓ and Enter to go to the agent,
// tab cycles the grouping (alt-g on the page; repo, space, worktree, issue, topic,
// priority, status, none; staying on topic runs prop topics,
// default herdr-prio --topics, when no row has one), ctrl-s the sort, alt-1..4 rate it. Chips under the
// filter box add or remove its tokens (s: p: t: st: -status age:; decide: is typed); alt-s the current space, alt-w no working,
// alt-v the next saved view (all, decide, cleanup, here; prop views). alt-c switches compact and
// comfortable, alt-z (or a click on a heading) folds groups; working starts folded. alt-m (or
// ctrl/shift-click) marks rows, alt-a all shown, alt-u none; priority, done, snooze and close then act on the marked
// rows that are shown.
// alt-x closes their sessions, after a list of them is confirmed (Enter in the filter box, or the
// button); anything else, or 15 s, drops the question.
//
// Prop mode "page" runs it as a block of a triage layout instead of a popup: never closed, Enter
// switches to the focus layout (prop focusLayout, default "focus") and then focuses the agent,
// rows are first ordered needs-you, P1..P4, newest reply ("triage"), and hide triage.done=today /
// snoozed rows. alt-d done, alt-p snooze (a picker: for how long; the row gets P4 and, once back, a
// pinned "wróciły" group and a new rating), alt-n note, alt-r re-rank (prop rerank, a
// shell command, default herdr-prio). Prop focusFile adds a one-line focus field above the list:
// Enter writes the file, then re-ranks; tab moves between it and the filter.
//
// An agent's words come from its Claude Code transcript (read on the machine it
// runs on), else Claude's status message, else the end of its screen.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Popup } from "gpui-base";
import { agents, focused, panes, terminals, run, exec, hc, theme, props, openOverlay, closeOverlay, nextCommand, checking, notify, settings, appHome, window as appWindow } from "herdr";
import { prioOf, prioColor, setPrio, PRIO, LEVELS } from "./prio.js";
import { sessionStats } from "./stats.js";
import { clipSentences, lastAssistantText, screenText, placeOf, ago, order, indexOf, neighbour, dayISO, parseQuery, select, hasToken, toggleToken, focusWords, focusHit, tierOf, chipCounts, viewsOf, chipLabel, chipTip, foldChips, topTopics, hasFilter, chipHue, negate, cycleAge, ageToken, contextOf, noteStatus, justChanged, HIGHLIGHT_MS, listItems, scrollTo, sections, foldKey, targetsOf, busy, closeWarning, closeStep, dueTopics, pooled, endSession, midCut, tilde, pick, mix, shades, branchLabel, issueOf, STATUS, readable, freshColor, hueOf, farHues, fromHue, spaceLine, clipStart, charsPerLine, rowHeight, tileParts, adviceOf, answerOf, nextLines, flowStep, flowNext, flowBlock, holds, userSentSince, draftOf, proofFrom, prioLook, cardBorder, stampISO, wakeAt, snoozeUntil, isSnoozed, wakeDue, wakeText, visible, pinWoken, ranks, dueReads } from "./model.js";

const POLL_MS = 5000;
const BATCH = 8;
const LOAD_MS = 12000;
// The chosen row is kept inside the list's measured height (LIST_MAX until it is known); rows are
// drawn past it, to LIST_FILL, and cut off.
const LIST_MAX = 640;
const LIST_FILL = 2000;
const GAP = 7;
// A group heading with the gap after it.
const HEAD = 28;
const SENTENCES = 3;
const MAX_CHARS = 320;
const MONO = "JetBrains Mono";
// What ctrl-s and tab / alt-g cycle through, and the chips: [token in the filter box, label].
const PAGE_SORTS = ["triage", "prio", "recent", "oldest", "status"];
const SORT_NAME = { triage: "triage", prio: "priority", recent: "newest", oldest: "oldest", status: "status" };
const GROUPS = ["repo", "space", "worktree", "issue", "topic", "priority", "status", "none"];
// Scope, priority, status, age: a thin divider between.
const CHIP_GROUPS = [
  [["s:.", "here"], ["t:1", "T1"], ["t:2", "T2"]],
  [["p:1", "P1"], ["p:2", "P2"], ["p:3", "P3"], ["p:4", "P4"], ["p:-", "P-"]],
  [["st:blocked", "needs you"], ["st:idle", "idle"], ["st:done", "done"], ["-working", "−work"]],
  // One chip for the ages: it shows the one set, and a click goes on to the next.
  [["age:>1h", ">1h"]],
];
const TOPIC_CHIPS = 4;
// Narrower than this (style px), the rarely used chips fold away.
const NARROW = 700;
const next = (list, v) => list[(list.indexOf(v) + 1) % list.length];

// What's known of each agent and folder outlives one opening, so a reopened popup shows the last data at once.
const said = new Map();
let folds = new Map();
const repos = new Map();
// When each agent was last read and what it looked like then (see dueReads).
const reads = new Map();

// One command loop for the module, not one per view: a loop cancelled with its view leaves its
// nextCommand() waiter behind in the host, and the next command goes to that dead waiter.
let current = null;
// The page view, which gets the keys back when the popup over it closes.
let pageView = null;
let loop = null;
// A re-rank started here, so a second one isn't started while it runs (herdr-prio's own flock covers the timer).
let reranking = false;
// A herdr-decide run started here: one at a time, and the rows it is deciding.
const deciding = new Set();
// Sessions whose answer is being started: a double click comes before its label does.
const starting = new Set();
// Rows whose snooze is ending right now, so two rounds (or two pages) don't wake one twice.
const waking = new Set();
// "address|snooze label" already announced as back.
const announced = new Set();
// The topics command: one run at a time, and when it was last tried.
let tagging = false;
let tagTried = 0;

const machineOf = (address) => (address.includes("/") ? address.split("/")[0] : null);
const getAgent = (address) => hc(["get", address, "--json"]).then((r) => (r.code === 0 ? JSON.parse(r.stdout) : null)).catch(() => null);
const tint = (color, alpha) => (/^#[0-9a-f]{6}$/i.test(color ?? "") ? color + Math.round(alpha * 255).toString(16).padStart(2, "0") : color);

// Prints "<transcript> <size> <mtime>", then the transcript's tail unless that line equals $3
// (what was read last time). $1 = the Claude process's pid, $2 = its folder. Claude Code names a
// project folder after the cwd with everything but letters and digits turned into "-".
const TRANSCRIPT = String.raw`
for f in "$HOME"/.claude*/sessions/"$1".json; do [ -f "$f" ] || continue
  d=\${f%/sessions/*}
  sid=$(sed -n 's/.*"sessionId" *: *"\([^"]*\)".*/\1/p' "$f" | head -n1)
  [ -n "$sid" ] || continue
  t="$d/projects/$(printf %s "$2" | sed 's/[^A-Za-z0-9]/-/g')/$sid.jsonl"
  [ -f "$t" ] || continue
  k="$t $(wc -c <"$t" | tr -d ' ') $(stat -c %Y "$t" 2>/dev/null || stat -f %m "$t")"
  echo "$k"; [ "$k" = "$3" ] || tail -c 200000 "$t"; exit 0
done
`.replace(/\\\$/g, "$");

// $1 = a path; a leading ~/ is the home folder (a prop can't expand it, and the text never goes into the script).
const EXPAND = String.raw`case "$1" in "~/"*) p="$HOME/\${1#"~/"}";; *) p="$1";; esac`.replace(/\\\$/g, "$");
const READ_FOCUS = `${EXPAND}; cat "$p" 2>/dev/null`;
const WRITE_FOCUS = `${EXPAND}; printf '%s\\n' "$2" > "$p"`;
// $1 = a persona file (decide.src), opened in the editor.
const OPEN_RULES = `${EXPAND}; exec \${EDITOR:-nvim} "$p"`;
// $1 = a session's folder, $2 = a persona file: the session's own rules, where herdr-decide reads them
// first (<repo>/.claude/decide.md; outside git, decide.md in the folder), made from $2 when missing.
const EDIT_RULES = 'case "$2" in "~/"*) t="$HOME/${2#"~/"}";; *) t="$2";; esac; ' +
  'if top=$(git -C "$1" rev-parse --show-toplevel 2>/dev/null); then f="$top/.claude/decide.md"; else f="$1/decide.md"; fi; ' +
  '[ -f "$f" ] || { mkdir -p "$(dirname "$f")" && cp "$t" "$f"; } && exec ${EDITOR:-nvim} "$f"';
// The persona files herdr-decide reads on this machine, whatever machine the session runs on.
const PERSONAS = "~/.config/herdr/personas/";
const DECIDE = '"$HOME/.local/bin/herdr-decide"';
// $1 = a session. The label first, so its card shows it before the script is up.
const ANSWER = `hc label "$1" "decide.answer=writing $(date +%s)" >/dev/null && { nohup ${DECIDE} --answer "$1" >/dev/null 2>&1 </dev/null & }`;

// The agent session focused in the window: the pane's shown or own terminal, else the chosen agent
// (a pane may hold a shell while an agent is chosen), whichever is an agent's. Null when none is.
function focusedAgent() {
  const f = focused();
  const live = new Set(agents().map((a) => a.address));
  return [f?.shown, f?.terminal, f?.agent].find((a) => a && live.has(a)) ?? null;
}

export default class Feed extends View {
  init(_props, cx) {
    this.filter = "";
    // The chosen agent by address (rows move when a poll reorders them); at is its place in the list.
    this.sel = null;
    this.at = 0;
    // Addresses of the marked rows.
    this.marks = new Set();
    // The card whose P pill menu is open (address), or null.
    this.prioMenu = null;
    this.cardMenu = null;
    // Option letters clicked on a card, by "address reply-time": a new reply has new options.
    this.letters = new Map();
    this.seen = new Map();
    const p = props() ?? {};
    this.page = p.mode === "page";
    this.single = this.page && localStorage.getItem("presentation") === "single";
    this.sorts = this.page ? PAGE_SORTS : PAGE_SORTS.slice(1);
    this.by = this.sorts[0];
    this.group = this.page ? "none" : "repo";
    this.views = viewsOf(p.views, this.sorts, GROUPS, this.group);
    // The view last applied; alt-v goes on from it.
    this.view = this.views.findIndex((v) => this.inView(v));
    this.width = 800;
    this.compact = localStorage.getItem("density") === "compact";
    // Flow (page): after a reply in the session opened from here, the next one opens by itself.
    this.flow = this.page && localStorage.getItem("flow") === "on";
    this.follow = null;
    // The jump waiting out its breath: one at a time.
    this.pending = null;
    // By address: { text, key (of the transcript read), repo }; repos by machine and folder.
    this.said = said;
    this.repos = repos;

    this.input = InputState.new({ placeholder: "Type to filter…" });
    this.input.on("change", (_e, cx) => {
      this.cancelAsk();
      this.stopJump();
      // Writing a note (or a snooze) reuses the filter box: what is typed is the note, the filter waits.
      if (this.snoozing) return cx.notify();
      if (this.noting) return;
      this.setFilter(this.input.value());
      cx.notify();
    });
    this.input.on("submit", () => {
      if (!this.statsMode) return this.asking ? this.confirmClose() : this.snoozing ? this.saveSnooze(this.input.value()) : this.noting ? this.saveNote() : this.go(this.chosen());
    });
    // The popup's keys arrive only while the keyboard is in the filter, so it takes it back.
    // The page is a permanent block beside the terminals: it never takes the keyboard by itself,
    // only a click on it does.
    this.keep = this.input;
    const own = (input) => () => {
      // The popup takes the keyboard back by itself (after the Close button too), so only there a
      // focus of the filter says nothing; its clicks cancel.
      if (this.page || input !== this.input) this.cancelAsk();
      this.closing = false;
      this.field = input;
      this.keep = input;
      current = this;
    };
    this.input.on("focus", own(this.input));
    const back = (_e, cx) => {
      cx.timer.after(40, () => {
        if (!this.closing) this.keep.focus();
      });
    };
    // Flow waits while one of Feed's fields has the keyboard (focused() doesn't say so). By field: the
    // other's focus may come before this one's blur.
    const left = (input) => () => this.field === input && (this.field = null);
    this.input.on("blur", left(this.input));
    if (!this.page) {
      this.input.on("blur", back);
      this.input.focus();
      cx.timer.after(600, () => this.keep.focus());
    }

    // The focus prompt of the moment: a file, shown prefilled.
    this.focusFile = this.page ? p.focusFile || null : null;
    if (this.focusFile) {
      this.fin = InputState.new({ placeholder: "Focus of the moment…" });
      this.fin.on("focus", own(this.fin));
      this.fin.on("blur", left(this.fin));
      this.fin.on("change", () => (this.cancelAsk(), this.stopJump()));
      this.fin.on("submit", () => (this.cancelAsk(), this.saveFocus()));
      exec("sh", ["-c", READ_FOCUS, "sh", this.focusFile]).then((r) => {
        if (r.code === 0 && !this.fin.value()) this.fin.set_value(r.stdout.replace(/\n+$/, ""));
      }).catch(() => {});
    }

    // Cancelled with the popup, so a closed one doesn't keep polling.
    this.tasks = [];
    if (!checking()) {
      // The first round starts after the first draw, so it knows which rows are in view.
      this.tasks.push(cx.timer.after(50, (cx) => this.poll(cx)));
      this.tasks.push(cx.timer.every(POLL_MS, (cx) => this.poll(cx)));
      // The followed session is looked at every second, so the hop comes right after the reply.
      if (this.page) this.tasks.push(cx.timer.every(1000, (cx) => (this.followFocus(cx), this.flowTick(cx))));
    }
    // Esc, tab and the rest come from keys.json (the app takes them before the popup); the open
    // popup gets them, a closed one drops them.
    this.cx = cx;
    this.opened = Date.now();
    current = this;
    if (this.page) pageView = this;
    if (!loop || loop.is_done()) {
      loop = cx.spawn(async () => {
        for (;;) {
          const c = await nextCommand();
          // What was sent while nothing listened is delivered as a loop starts: not for this popup.
          if (current && !current.closed && (current.page || Date.now() - current.opened > 500)) current.command(c);
        }
      });
    }
  }

  cancelAsk() {
    if (!this.asking) return;
    this.ask("cancel");
    this.cx.notify();
  }

  setFilter(text) {
    this.ask("cancel");
    this.stopJump();
    this.filter = text;
    this.focusPreview = null;
    this.sel = null;
    this.at = 0;
    this.first = 0;
  }

  setGroup(group) {
    this.group = group;
    this.groupedAt = Date.now();
  }

  // Writes the `topic` labels (prop topics, else herdr-prio --topics), in the background.
  async tagTopics() {
    if (!dueTopics({ group: this.group, since: this.groupedAt, rows: this.rows(), running: tagging, tried: tagTried }, Date.now())) return;
    tagging = true;
    tagTried = Date.now();
    notify({ title: "Topics", body: "Tagging sessions...", timeout: 3000 });
    const r = await exec("zsh", ["-lc", props()?.topics || `${PRIO} --topics`], { timeout: 600000 }).catch((e) => ({ code: 1, stdout: "", stderr: String(e) }));
    tagging = false;
    if (r.code !== 0) return notify({ title: "Topics failed", body: r.stderr.trim().slice(-300), level: "error" });
    // Labels of loaded rows are read again by the next round.
    if (current && !current.closed) current.poll(current.cx);
  }

  inView(v) {
    return Boolean(v) && v.filter === this.filter && v.sort === this.by && v.group === this.group;
  }

  nextView() {
    if (this.noting || this.snoozing) this.endNote();
    this.view = (this.view + 1) % this.views.length;
    const v = this.views[this.view];
    this.input.set_value(v.filter);
    this.setFilter(v.filter);
    this.by = v.sort;
    this.setGroup(v.group);
    // A view is chosen, not passed through: no waiting.
    this.groupedAt = 0;
    this.tagTopics();
  }

  // A chip or its key: its token goes into the filter box or out of it.
  chip(token) {
    this.setBox(toggleToken(this.filter, token));
  }

  setBox(text) {
    if (this.noting || this.snoozing) this.endNote();
    this.input.set_value(text);
    this.setFilter(text);
    this.cx.notify();
  }

  command(c) {
    if (this.statsMode) {
      if (c === "escape") {
        this.setPresentation(this.single);
        this.cx.notify();
      }
      return;
    }
    // Any key of Feed's means the user is busy here: a waiting jump is off, an open menu closes.
    this.stopJump();
    this.prioMenu = null;
    this.cardMenu = null;
    // While a close waits for its answer any other command only cancels it.
    if (this.asking && c !== "close") return this.cancelAsk();
    const sel = this.chosen();
    const targets = targetsOf(this.shown ?? [], this.marks, sel);
    if (c === "escape") this.page ? this.back() : this.dismiss("command");
    else if (c === "group" && this.page) this.fin && (this.keep = this.keep === this.fin ? this.input : this.fin).focus();
    else if (c === "group" || c === "cycle-group") this.setGroup(next(GROUPS, this.group));
    else if (c === "next" || c === "prev") this.walk(c === "next" ? 1 : -1);
    else if (c === "view") this.nextView();
    else if (c === "here") this.chip("s:.");
    else if (c === "working") this.chip("-working");
    else if (c === "close" && !this.noting && !this.snoozing) this.ask("ask", targets);
    else if (c === "mark" && sel) this.toggleMark(sel.address);
    else if (c === "mark-all") for (const r of this.shown ?? []) this.marks.add(r.address);
    else if (c === "unmark") this.marks.clear();
    // A bulk change clears the marks, so the next key is about the selected row again.
    else if (c === "done" && this.page && targets.length) this.settle(targets, `triage.done=${dayISO(Date.now())}`, "triage.snooze=");
    else if (c === "snooze" && this.page && targets.length) this.startSnooze(targets);
    else if (c === "flow" && this.page) {
      this.flow = !this.flow;
      if (!this.flow) this.follow = null;
      localStorage.setItem("flow", this.flow ? "on" : "off");
    }
    else if (c === "note" && this.page && sel) this.startNote(sel);
    else if (c === "rerank" && this.page) this.fin ? this.saveFocus(true) : this.rerank();
    else if (c === "decide" && targets.length) (targets.length === 1 ? this.answer(targets[0]) : this.decide(targets));
    else if (c === "sort") this.by = next(this.sorts, this.by);
    else if (c === "fold") {
      folds = foldKey(folds, this.sections ?? [], this.group, sel);
      // Folded by hand with the chosen row in it: the choice goes, so the row can.
      if (sel && this.sections?.some((g) => folds.get(`${this.group}:${g.repo}`) && g.rows.includes(sel))) this.sel = null;
    }
    else if (c === "density") {
      this.compact = !this.compact;
      localStorage.setItem("density", this.compact ? "compact" : "comfortable");
    }
    else if (c.startsWith("prio-") && targets.length) {
      const p = c.slice(5) === "auto" ? "auto" : Number(c.slice(5));
      this.marks.clear();
      this.setPrios(targets.map((r) => r.address), p);
    }
    this.cx.notify();
  }

  // Done or snoozed: the labels (out of the "wróciły" group too), the marks go. In flow, settling the
  // open session moves on too, at once: the key was just pressed.
  settle(targets, ...kv) {
    this.label(targets, ...kv, "triage.woke=");
    this.marks.clear();
    const settled = targets.map((r) => r.address);
    const from = this.follow?.address;
    if (settled.includes(from) && !this.blocked(from, { settle: true })) {
      this.follow = null;
      this.jump(from, this.cx, settled);
    }
  }

  // The snooze picker takes the filter box, as a note does: for the rows it was started on.
  startSnooze(targets) {
    this.noting = null;
    this.snoozing = targets.map((r) => r.address);
    this.input.set_value("");
    this.input.focus();
  }

  // Snoozed rows get P4 by hand: put off, so not important now. Waking hands them back to the model.
  // 0 / teraz ends their snooze now instead.
  saveSnooze(text) {
    const now = Date.now();
    const until = snoozeUntil(text, now);
    if (!until) return notify({ title: "Snooze", body: `Not a time: “${text.trim()}”`, level: "warning", timeout: 3000 });
    const rows = this.rows().filter((r) => this.snoozing.includes(r.address));
    this.endNote();
    if (!rows.length) return;
    if (until <= now) return this.unsnooze(rows, "");
    this.settle(rows, `triage.snooze=${stampISO(until)}`);
    this.setPrios(rows.map((r) => r.address), 4);
  }

  // 1..4 by hand, or "auto"; the rows show it once read again.
  setPrios(addrs, p) {
    return setPrio(addrs, p).catch(() => {}).then(() => pooled(addrs, (a) => this.refresh(a))).then(() => this.cx.notify());
  }

  // A click on a part of a tile that does something of its own: neither the press nor the click
  // reaches the card, which would open the session. The tile is selected; the page takes the keyboard.
  own(el, id, r, onClick, focus = true) {
    return el.id(id).cursor_pointer()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((e, cx) => {
        cx.stop_propagation();
        this.sel = r.address;
        onClick(e);
        if (this.page && focus) this.input.focus();
        cx.notify();
      });
  }

  // Ends the rows' snooze: woke is the triage.woke value ("" leaves them out of "wróciły"). The
  // priority goes back to the model, rated at once; only rows whose labels were written.
  async unsnooze(rows, woke) {
    const failed = await this.label(rows, "triage.snooze=", `triage.woke=${woke}`);
    const addrs = rows.map((r) => r.address).filter((a) => !failed.includes(a));
    if (addrs.length) await setPrio(addrs, "auto").catch(() => {});
    await pooled(addrs, (a) => this.refresh(a));
    this.cx.notify();
  }

  // Snoozes that are over: a reminder, once per snooze label (a failed write is tried again quietly),
  // then the rows go to the "wróciły" group and are rated again.
  async wake() {
    const now = Date.now();
    const due = this.rows().filter((r) => wakeDue(r, now) && !waking.has(r.address));
    if (!due.length) return;
    for (const r of due) waking.add(r.address);
    try {
      const fresh = due.filter((r) => !announced.has(`${r.address}|${r.snooze}`));
      for (const r of fresh) announced.add(`${r.address}|${r.snooze}`);
      if (fresh.length) notify({ title: "Wraca ze snooze", body: fresh.map((r) => r.name).join(", "), timeout: 10000 });
      await this.unsnooze(due, stampISO(now));
    } finally {
      for (const r of due) waking.delete(r.address);
    }
  }

  // Closing is only ever asked for here (closeStep in model.js): the list of what goes, then Enter
  // in the filter box or the button. The keyboard stays where it is: taken from a terminal, the next
  // Enter typed there would confirm.
  ask(event, rows = []) {
    const step = closeStep(this.asking, event, rows, Date.now());
    this.asking = step.asking;
    return step.close;
  }

  asked() {
    return this.rows().filter((r) => this.asking.addrs.includes(r.address));
  }

  confirmClose() {
    if (!this.asking) return;
    const rows = this.ask("confirm", this.rows());
    if (rows.length) this.closeSessions(rows);
    this.cx.notify();
  }

  async closeSessions(rows) {
    const failed = (await pooled(rows, async (r) => {
      const why = await endSession(hc, r.address);
      if (!why) this.marks.delete(r.address);
      return why && `${r.name}: ${why}`;
    })).filter(Boolean);
    notify(failed.length
      ? { title: "Not closed", body: failed.join("\n"), level: "error" }
      : { title: "Closed", body: rows.map((r) => r.name).join(", "), level: "success", timeout: 4000 });
    this.cx.notify();
  }

  confirmPanel(o) {
    const rows = this.asked();
    const warning = closeWarning(rows);
    const button = (id, label, color, onClick) =>
      div().id(id).flex_none().px(10).py(4).rounded(6).border(1).border_color(o.line).text_color(color).cursor_pointer()
        .hover((el) => el.bg(o.raised)).on_click(onClick).child(label);
    return v_flex().id("fd-confirm").min_h(0).flex_shrink(1).gap(10).px(8)
      .child(div().flex_none().text_size(14).font_semibold().text_color(o.fg).child(`Close ${rows.length} session${rows.length === 1 ? "" : "s"}?`))
      .when(Boolean(warning), (el) => el.child(div().flex_none().font_semibold().text_color(o.need).child(warning)))
      .child(
        h_flex().flex_none().gap(8).text_size(12)
          .child(button("fd-close-yes", "⏎ Close", o.need, () => this.confirmClose()))
          .child(button("fd-close-no", "Cancel", o.fg, (_e, cx) => (this.cancelAsk(), this.input.focus()))),
      )
      .child(v_flex().min_h(0).max_h(LIST_MAX - 120).overflow_y_scrollbar().gap(4).children(rows.map((r) =>
        h_flex().flex_none().gap(8).text_size(12.5)
          .child(div().flex_none().w(66).text_color(busy(r) ? o.need : o.dim).child(STATUS[r.status] ?? r.status))
          .child(div().min_w(0).truncate().text_color(o.fg).child(r.name))
          .child(div().min_w(0).truncate().text_color(o.dim).child(`${r.host} · ${r.repo} · ${r.space}`)))));
  }

  toggleMark(address) {
    this.stopJump();
    if (!this.marks.delete(address)) this.marks.add(address);
  }

  // Writes a label of the page; a remote agent's too (hc takes the address). The addresses it failed on.
  async label(rows, ...kv) {
    const failed = (await pooled(rows, async (r) => {
      const x = await hc(["label", r.address, ...kv]).catch((e) => ({ code: 1, stderr: String(e) }));
      await this.refresh(r.address);
      return x.code !== 0 && { address: r.address, why: `${r.name}: ${x.stderr.trim().slice(-200)}` };
    })).filter(Boolean);
    if (failed.length) notify({ title: "Triage", body: failed.map((f) => f.why).join("\n"), level: "error" });
    this.cx.notify();
    return failed.map((f) => f.address);
  }

  startNote(r) {
    this.snoozing = null;
    this.noting = r.address;
    this.input.set_value(r.note ?? "");
    this.cx.notify();
  }

  // The note goes to the agent it was started on, even if that row left the list meanwhile.
  noted() {
    return this.rows().find((r) => r.address === this.noting);
  }

  saveNote() {
    const r = this.noted();
    const text = this.input.value().trim();
    this.endNote();
    if (r && text !== (r.note ?? "")) this.label([r], `triage.note=${text}`);
  }

  // The filter box gets its filter back.
  endNote() {
    this.noting = null;
    this.snoozing = null;
    this.input.set_value(this.filter);
    this.cx.notify();
  }

  // Esc on the page: out of a note, else out of the focus field; it never closes.
  back() {
    if (this.noting || this.snoozing) this.endNote();
    else if (this.keep === this.fin) this.input.focus();
    this.cx.notify();
  }

  // The text goes in as an argument, never into the script.
  async saveFocus(force = false) {
    if (reranking || this.savingFocus) return;
    this.savingFocus = true;
    const text = this.fin.value();
    // Now, while the keyboard is still here: after the write it could be in a terminal.
    this.input.focus();
    const r = await exec("sh", ["-c", WRITE_FOCUS, "sh", this.focusFile, text]).catch((e) => ({ code: 1, stderr: String(e) }));
    this.savingFocus = false;
    if (r.code !== 0) return notify({ title: "Focus not saved", body: r.stderr.trim().slice(-300), level: "error" });
    // Until the re-rank is back, rows that mention a focus word rank first as P1?.
    this.guess = focusWords(text);
    this.cx.notify();
    return this.rerank(force);
  }

  // The rating command (prop rerank, else herdr-prio as prio.js runs it), in the background.
  async rerank(force = false, address = null) {
    if (reranking || this.savingFocus) return notify({ title: "Re-rank", body: "Already running", level: "warning", timeout: 3000 });
    reranking = true;
    this.rankingStatus = force ? "Preparing…" : null;
    this.cx.notify();
    const title = address ? "Reprioritize session" : "Re-rank";
    notify({ title, body: address ? `Rating ${address}…` : "Rating sessions...", timeout: 3000 });
    let progressFile, progressDir, progressTimer, progress;
    let r;
    const readProgress = async () => {
      try {
        const read = await exec("cat", [progressFile], { timeout: 2000 });
        if (read.code === 0) return JSON.parse(read.stdout);
      } catch {}
      return null;
    };
    try {
      let args = ["-lc", props()?.rerank || PRIO];
      if (force) {
        const dir = await exec("sh", ["-c", 'mkdir -p "$HOME/.local/state/herdr" && mktemp -d "$HOME/.local/state/herdr/rank.XXXXXXXX"']);
        if (dir.code !== 0 || !dir.stdout.trim()) throw new Error(dir.stderr || "Cannot create progress file");
        progressDir = dir.stdout.trim();
        progressFile = `${progressDir}/progress.json`;
        args = ["-lc", `exec ${PRIO} --force "$@"`, "herdr-prio",
          "--focus-file", this.focusFile ?? "", "--progress-file", progressFile, ...(address ? ["--", address] : [])];
        progressTimer = this.cx.timer.every(500, async (cx) => {
          const value = await readProgress();
          if (value && reranking && progressTimer && !this.closed) {
            this.rankingStatus = `${value.processed}/${value.total} processed`;
            cx.notify();
          }
        });
      }
      r = await exec("zsh", args, { timeout: 600000 });
      if (progressFile) progress = await readProgress();
    } catch (e) {
      r = { code: 1, stdout: "", stderr: String(e) };
    } finally {
      progressTimer?.cancel();
      progressTimer = null;
      if (progressDir) {
        await exec("sh", ["-c", 'rm -f -- "$1/progress.json" "$1/progress.json.tmp" && rmdir -- "$1"', "sh", progressDir]).catch(() => {});
      }
      reranking = false;
      this.guess = null;
    }
    if (force) this.rankingStatus = progress
      ? `${progress.processed}/${progress.total} processed · ${progress.rated} rated${progress.failed ? ` · ${progress.failed} failed` : ""}${r.code ? " · interrupted" : ""}`
      : r.code ? "Prioritization failed" : "Prioritization finished";
    if (!this.closed) this.cx.notify();
    const failed = r.code !== 0 || (address && progress?.failed);
    const detail = r.stdout.trim().split("\n").filter(Boolean).slice(-3).join("\n");
    const unchanged = address && progress?.processed ? "Priority unchanged. Manual ratings are kept." : "No sessions rated.";
    notify(failed
      ? { title: `${title} failed`, body: r.stderr.trim().slice(-300), level: "error" }
      : { title: `${title} done`, body: detail || unchanged, level: "success", timeout: 6000 });
    if (current && !current.closed) current.poll(current.cx);
  }

  // "Decide now": herdr-decide --answer writes what to answer and sends it to the session, which gets the
  // focus at once (later, it would catch keys meant for another one). It runs on its own and says how far
  // it is in a label: opening the session closes the popup or swaps the page, and ends what they await.
  async answer(r) {
    if (r.answer?.running || starting.has(r.address)) return;
    starting.add(r.address);
    const started = await exec("zsh", ["-lc", ANSWER, "herdr-decide", r.address], { timeout: 15000 }).catch((e) => ({ code: 1, stderr: String(e) }));
    starting.delete(r.address);
    if (started.code !== 0) return notify({ title: "Decide failed", body: started.stderr.trim().slice(-300), level: "error" });
    this.go(r);
  }

  // herdr-decide on these rows now (--force: also the unchanged ones), then they are read again.
  async decide(rows) {
    if (deciding.size) return notify({ title: "Decide", body: "Already running", level: "warning", timeout: 3000 });
    const addrs = rows.map((r) => r.address);
    for (const a of addrs) deciding.add(a);
    this.cx.notify();
    notify({ title: "Decide", body: `Deciding ${addrs.length} session(s)...`, timeout: 3000 });
    const r = await exec("zsh", ["-lc", `${DECIDE} --force "$@"`, "herdr-decide", ...addrs], { timeout: 300000 })
      .catch((e) => ({ code: 1, stdout: "", stderr: String(e) }));
    deciding.clear();
    await pooled(addrs, (a) => this.refresh(a));
    notify(r.code === 0
      ? { title: "Decide done", body: r.stdout.trim().split("\n").filter(Boolean).slice(-3).join("\n") || "unchanged", level: "success", timeout: 6000 }
      : { title: "Decide failed", body: r.stderr.trim().slice(-300), level: "error" });
    this.cx.notify();
  }

  // The persona file a suggestion followed, in $EDITOR in a new tab. Only here: a remote session's file
  // is on its machine, so it is only named.
  openRules(r) {
    if (r.host !== "local" && !r.src.startsWith(PERSONAS)) return notify({ title: "Decide rules", body: `${r.host}: ${r.src}`, timeout: 8000 });
    this.editor(["zsh", "-lc", OPEN_RULES, "rules", r.src]);
  }

  // Right-click on ⚡: the session's own rules, made from its persona's file when it has none; a
  // session already on its own decide.md gets that one.
  editRules(r) {
    if (r.host !== "local") return notify({ title: "Decide rules", body: `${r.host}: make <repo>/.claude/decide.md there`, timeout: 8000 });
    if (r.src && !r.src.startsWith(PERSONAS)) return this.openRules(r);
    if (!r.cwd) return;
    this.editor(["zsh", "-lc", EDIT_RULES, "rules", r.cwd, r.src || `${PERSONAS}coder.md`], r.cwd);
  }

  // An editor in a new tab; the popup goes first, or it would cover it.
  editor(argv, folder) {
    if (!this.page) this.dismiss("rules");
    run("tab.new", { name: "decide rules", argv, ...(folder ? { folder } : {}) });
  }

  chosen() {
    return this.shown?.find((r) => r.address === this.sel) ?? this.preview;
  }

  // Moves the choice by d rows from where it is now.
  step(d) {
    this.stopJump();
    this.cardMenu = null;
    this.prioMenu = null;
    this.focusPreview = null;
    const r = neighbour(this.shown ?? [], this.sel, this.at, d);
    if (r) this.sel = r.address;
  }

  // The neighbour of the open session, opened: global keys, so they work from a terminal too. The
  // popup only moves the choice. Not while a note or a snooze is typed: the jump takes the keyboard.
  walk(d) {
    if (this.noting || this.snoozing) return;
    if (!this.page || this.single) return this.step(d);
    // The window's focus is looked at once a second: take in a change since.
    this.followFocus(this.cx);
    const from = this.sel;
    this.step(d);
    if (this.sel !== from) this.go(this.chosen(), { passing: true });
  }

  // The app closes the copy: the same cleanup, whichever way it was closed.
  async close() {
    this.end();
  }

  // Flow: the followed session turned working; if the user's message did that, the next one opens
  // after a breath.
  // The session focused in the window: when it changes to an agent's, its card is chosen. Only on a
  // change, so the arrows in Feed still move freely; focused() keeps naming the terminal under Feed.
  followFocus(cx) {
    const a = focusedAgent();
    if (a === this.lastFocus || this.closed) return;
    this.lastFocus = a;
    if (a) {
      this.sel = a;
      if (this.single) this.focusPreview = a;
    }
    cx.notify();
  }

  flowTick(cx) {
    const follow = this.follow;
    if (!this.flow || !follow || this.closed || this.pending) return;
    const f = focused();
    const live = agents().map((a) => ({ ...a, focused: holds(f, a.address) }));
    const step = flowStep(follow, live, this.shown ?? [], { now: Date.now(), busy: Boolean(this.field || this.asking || this.noting || this.snoozing) });
    if (step?.stop) {
      // Otherwise it stays the open session, for alt-d / alt-p.
      if (step.stop === "switched" || step.stop === "gone") this.follow = null;
      // Latched: working again later is another turn.
      if (step.stop === "over") follow.over = true;
    }
    if (live.find((a) => a.address === follow.address)?.status === "working") follow.worked = true;
    // The turn is watched while a proof is on its way too.
    if (!step || step.stop || this.proving) return;
    this.proving = true;
    cx.spawn(async (cx) => {
      try {
        const sent = await this.within(cx, this.sentSince(follow.address, follow.at));
        if (sent && this.follow === follow && !follow.over && !this.closed) this.advance(cx, follow.address);
      } finally {
        this.proving = false;
      }
    });
  }

  // Whether the user wrote to the session after `at`. Only a Claude Code transcript can tell.
  async sentSince(address, at) {
    const got = await getAgent(address);
    const app = agents().find((a) => a.address === address)?.app ?? got?.status?.app;
    if (!got || app !== "claude-code") return false;
    const read = await this.transcript(got, machineOf(address), "");
    const since = agents().find((a) => a.address === address)?.since;
    return userSentSince(read?.tail, proofFrom(at, since));
  }

  advance(cx, from) {
    this.follow = null;
    this.stopJump();
    const jump = (this.pending = {});
    jump.timer = cx.timer.after(1500, (cx) => cx.spawn(async (cx) => {
      const asked = Date.now();
      const screen = await this.within(cx, hc(["read", from]));
      // Cancelling the timer doesn't stop what is already past it.
      if (this.pending !== jump || this.closed) return;
      this.pending = null;
      // Nothing is awaited between this look and the jump. userSentSince: proven before the breath.
      const draft = screen && screen.code === 0 ? draftOf(screen.stdout, Date.now() - asked) : null;
      if (!this.blocked(from, { userSentSince: true, draft })) this.jump(from, cx);
    }));
  }

  stopJump() {
    // A proof on its way must not lead to a jump either.
    if (this.proving && this.follow) this.follow.over = true;
    this.pending?.timer.cancel();
    this.pending = null;
  }

  // flowBlock on what is true now.
  blocked(from, more) {
    return flowBlock({
      flow: this.flow, asking: Boolean(this.asking), noting: Boolean(this.noting || this.snoozing), typing: Boolean(this.field),
      active: Boolean(appWindow()?.active), focused: focused(), from, status: agents().find((a) => a.address === from)?.status, ...more,
    });
  }

  jump(from, cx, skip) {
    const next = flowNext(this.shown ?? [], from, skip);
    if (!next) return this.hop("all done", cx);
    this.sel = next.address;
    this.go(next);
    this.hop(`→ next: ${next.name}`, cx);
  }

  // A line in the summary for 3 s.
  hop(text, cx) {
    this.hopText = text;
    this.hopTimer?.cancel();
    this.hopTimer = cx.timer.after(3000, (cx) => ((this.hopText = null), cx.notify()));
    cx.notify();
  }

  end() {
    this.closed = true;
    this.stopJump();
    this.hopTimer?.cancel();
    if (pageView === this) pageView = null;
    if (current === this) current = pageView;
    for (const t of this.tasks) t.cancel();
    this.flash?.cancel();
  }

  dismiss(why = "key") {
    this.end();
    this.closing = true;
    closeOverlay(props().overlay);
  }

  // passing: on the way to another card, so its snooze and "wróciły" labels stay.
  go(r, { passing = false } = {}) {
    if (!r) return;
    this.stopJump();
    // Followed for flow: what it waited on when opened, so its turn to working reads as a reply.
    this.follow = this.flow ? { address: r.address, was: r.status, at: Date.now() } : null;
    // The page stays; the focus layout comes first so the agent is focused in it.
    if (this.page) run("layout.switch", { name: props()?.focusLayout || "focus" });
    else this.dismiss();
    run("agent.focus", { terminal: r.address });
    if (passing) return;
    // Opened: it is no longer waiting in "wróciły"; one opened from the snoozed list is back now.
    if (isSnoozed(r, Date.now())) this.unsnooze([r], "");
    else if (r.woke) this.label([r], "triage.woke=");
  }

  // The repo of a folder on a machine: where its .git lives (a worktree's too), asked once.
  // True when it was just found out.
  async findRepo(machine, cwd) {
    const key = `${machine ?? ""}|${cwd}`;
    if (!cwd || this.repos.has(key)) return false;
    const r = await exec("git", ["-C", cwd, "rev-parse", "--path-format=absolute", "--git-common-dir", "--git-dir", "--show-toplevel"], { on: machine, timeout: 10000 }).catch(() => null);
    // A failed lookup (machine away, timeout) is asked again next round; not being git is an answer.
    if (!r) return false;
    // Not git prints nothing, so the folder is named by itself.
    this.repos.set(key, placeOf(r.stdout, cwd));
    return true;
  }

  // Fills in what a round hasn't loaded yet from what the app already knows (labels, panes), in one
  // cheap pass, so the first draw is sorted by priority. Loaded fields are never overwritten.
  seed(list, where) {
    const terms = new Map(terminals().map((t) => [t.address, t]));
    for (const a of list) {
      const s = said.get(a.address) ?? {};
      if (s.loaded) continue;
      const t = terms.get(a.address);
      const p = where.get(a.pane);
      const cwd = p?.cwd ?? "";
      const place = repos.get(`${machineOf(a.address) ?? ""}|${cwd}`) ?? (cwd ? placeOf("", cwd) : null);
      said.set(a.address, {
        ...s,
        prio: prioOf(t),
        short: t?.labels?.short ?? "",
        topic: t?.labels?.topic ?? "",
        tier: tierOf(t?.labels?.tier),
        reason: t?.labels?.["prio.reason"] ?? "",
        done: t?.labels?.["triage.done"] ?? "",
        snooze: t?.labels?.["triage.snooze"] ?? "",
        woke: t?.labels?.["triage.woke"] ?? "",
        note: t?.labels?.["triage.note"] ?? "",
        ...adviceOf(t?.labels),
        since: s.since || t?.status_ms || 0,
        branch: p?.branch ?? null,
        cwd: s.cwd ?? cwd,
        repo: s.repo ?? place?.repo ?? null,
        tree: s.tree ?? place?.tree ?? null,
      });
    }
  }

  // Refreshes the agents that are due (see dueReads), a few at a time; draws once something changed.
  // A round still running (a slow machine) is not started again.
  poll(cx) {
    if (this.statsMode) {
      if (!this.closed && Date.now() - (this.statsAt ?? 0) >= 15000) this.refreshStats(cx);
      return;
    }
    if (!this.closed) this.tagTopics();
    if (this.page && !this.closed) this.wake().catch(() => {});
    if (this.asking) {
      this.ask("expire");
      if (!this.asking) cx.notify();
    }
    if (this.busy || this.closed) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        const where = new Map(panes().map((p) => [p.pane, p]));
        let list = agents();
        this.seed(list, where);
        // A status that just changed lights its name; one timer draws it out again.
        if (noteStatus(this.seen, list, Date.now())) {
          this.flash?.cancel();
          this.flash = cx.timer.after(HIGHLIGHT_MS, (cx) => cx.notify());
        }
        cx.notify();
        // The rows in view (around the chosen one) first.
        const near = new Set((this.shown ?? []).slice(Math.max(0, this.at - 4), this.at + 12).map((r) => r.address));
        const terms = new Map(terminals().map((t) => [t.address, t]));
        const sig = (a) => JSON.stringify([a.status, a.since, a.title, where.get(a.pane)?.branch, terms.get(a.address)?.labels]);
        list = dueReads(reads, list, sig, near, Date.now());
        list = [...list.filter((a) => near.has(a.address)), ...list.filter((a) => !near.has(a.address))];
        for (let i = 0; i < list.length; i += BATCH) {
          if (this.closed) return;
          const done = await Promise.all(list.slice(i, i + BATCH).map((a) => this.within(cx, this.load(a, where))));
          if (done.includes(true)) cx.notify();
        }
      } finally {
        this.busy = false;
      }
    });
  }

  // One agent again now (after its priority was set), so the label shows without waiting for a round.
  async refresh(address) {
    const a = agents().find((x) => x.address === address);
    if (a) await this.load(a, new Map(panes().map((p) => [p.pane, p]))).catch(() => {});
  }

  // The promise's value, or false when it fails or takes over LOAD_MS: one hung agent doesn't hold the round.
  within(cx, p) {
    return new Promise((resolve) => {
      const t = cx.timer.after(LOAD_MS, () => resolve(false));
      p.then((v) => (t.cancel(), resolve(v)), () => (t.cancel(), resolve(false)));
    });
  }

  // { key, tail } of a Claude Code session's transcript, read on its machine; the tail is empty when the
  // key (path, size, time) is still `last`. Null when there is none.
  async transcript(got, machine, last) {
    const pid = got.foreground?.pid;
    const cwd = got.foreground?.cwd ?? got.cwd ?? "";
    if (!pid || !cwd) return null;
    const r = await exec("sh", ["-c", TRANSCRIPT, "sh", String(pid), cwd, last], { on: machine, timeout: 15000 }).catch(() => null);
    const [key, ...rest] = (r?.stdout ?? "").split("\n");
    return r?.code === 0 && key ? { key, tail: rest.join("\n") } : null;
  }

  // What's known of one agent; true when it changed.
  async load(a, where) {
    const got = await getAgent(a.address);
    if (!got) return false;
    const machine = machineOf(a.address);
    const cwd = got.foreground?.cwd ?? got.cwd ?? "";
    const prev = this.said.get(a.address) ?? {};
    let text = "", key = null, clipped = false, from = "transcript";
    if ((a.app ?? got.status?.app) === "claude-code") {
      const read = await this.transcript(got, machine, prev.key ?? "");
      if (read) {
        key = read.key;
        if (key === prev.key && prev.from === "transcript") [text, clipped] = [prev.text ?? "", true];
        else text = lastAssistantText(read.tail);
      }
    }
    // The screen's end is read for two things: the context bar (again only when the agent has moved
    // on) and, when nothing else says anything, its words.
    const moved = prev.ctx === undefined || got.status_ms !== prev.since || (key !== null && key !== prev.key);
    let screen = null;
    // Null when the read fails, so the context is asked for again next round.
    const readScreen = async () => (screen ??= await hc(["read", a.address]).then((r) => (r.code === 0 ? r.stdout : null)).catch(() => null));
    const raw = moved && a.program?.agent ? await readScreen() : null;
    const ctx = raw !== null ? contextOf(raw) : moved && a.program?.agent ? prev.ctx : prev.ctx ?? null;
    // The transcript said nothing: Claude's status message, then the end of the screen.
    // Then the next round reads again (key null), to see a changed message.
    if (!text) [text, clipped, from, key] = [got.status?.msg ?? "", false, "status", null];
    if (!text) [text, from] = [screenText(await readScreen()), "screen"];
    // Everything the list shows is worked out here, so drawing it is only formatting.
    const found = await this.findRepo(machine, cwd);
    const place = this.repos.get(`${machine ?? ""}|${cwd}`) ?? (cwd ? placeOf("", cwd) : null);
    const next = {
      text: text && !clipped ? clipSentences(text, SENTENCES, MAX_CHARS) : text, key, from, since: got.status_ms, cwd, machine,
      repo: place?.repo ?? null,
      tree: place?.tree ?? null,
      loaded: true,
      branch: where.get(a.pane)?.branch ?? null,
      prio: prioOf(got),
      short: got.labels?.short ?? "",
      title: got.title ?? "",
      topic: got.labels?.topic ?? "",
      tier: tierOf(got.labels?.tier),
      reason: got.labels?.["prio.reason"] ?? "",
      done: got.labels?.["triage.done"] ?? "",
      snooze: got.labels?.["triage.snooze"] ?? "",
      woke: got.labels?.["triage.woke"] ?? "",
      note: got.labels?.["triage.note"] ?? "",
      ...adviceOf(got.labels),
      ctx,
    };
    this.said.set(a.address, next);
    const seen = reads.get(a.address);
    if (seen) seen.at = Date.now();
    return found || ["text", "since", "prio", "short", "topic", "tier", "branch", "cwd", "repo", "tree", "done", "snooze", "woke", "note", "ctx", "reason", "next", "pick", "persona", "why", "human", "src"].some((k) => next[k] !== prev[k]);
  }

  rows() {
    const labels = new Map(terminals().map((t) => [t.address, t.labels]));
    return agents().map((a) => {
      const s = this.said.get(a.address) ?? {};
      return {
        address: a.address,
        answer: answerOf(labels.get(a.address)?.["decide.answer"], s.since, Date.now()),
        status: a.status,
        space: a.space_name,
        spaceId: a.space,
        icon: a.program?.icon ?? null,
        tab: a.tab_name,
        // The herdr-prio short name; for a tab nobody named ("3"), the session's own title.
        name: s.short || (/^\d*$/.test(a.tab_name ?? "") ? (s.title ?? "").replace(/^[^\p{L}\p{N}]+/u, "") : a.tab_name) || a.tab_name,
        repo: s.repo ?? a.space_name,
        tree: s.tree ?? null,
        branch: s.branch ?? null,
        host: machineOf(a.address) ?? "local",
        cwd: s.cwd ?? "",
        text: s.text ?? "",
        since: s.since ?? 0,
        prio: s.prio ?? null,
        short: s.short ?? "",
        topic: s.topic ?? "",
        tier: s.tier ?? null,
        reason: s.reason ?? "",
        done: s.done ?? "",
        snooze: s.snooze ?? "",
        woke: s.woke ?? "",
        note: s.note ?? "",
        ctx: s.ctx ?? null,
        next: s.next ?? "",
        pick: s.pick ?? "",
        persona: s.persona ?? "",
        why: s.why ?? "",
        human: s.human ?? "",
        src: s.src ?? "",
      };
    });
  }

  // The panel's width in the px the styles use: on_size_change reports window px, before the zoom.
  wide() {
    return this.width / (Number(settings()?.zoom) || 1);
  }

  parts(r, on) {
    return tileParts(r, { compact: this.compact, on, page: this.page });
  }

  // About how tall a card is, for the window the list shows.
  height(r, on) {
    const parts = this.parts(r, on);
    return rowHeight(parts, charsPerLine(this.wide()), parts.lines) + GAP;
  }

  // Where a session is: status, host, repo, space/tab, then branch (and worktree) and folder. Each
  // kind has its own hue and its value picks the shade, so the same host or space always looks the same.
  where(o, r) {
    // Salted by the kind: with it the three hosts in use land on three shades.
    const hue = (kind, value) => pick(o.places[kind], `${kind}:${value}`);
    // About how many characters of 11.5px mono the second line holds.
    const room = Math.max(30, Math.floor((this.wide() - 80) / 7));
    const branch = midCut(branchLabel(r.branch, r.tree), Math.ceil(room * 0.6));
    const dir = midCut(tilde(r.cwd), Math.max(14, room - branch.length - 2));
    const { repo, place } = spaceLine(r);
    return v_flex().pl(17).gap(1).text_size(11.5)
      .child(
        h_flex().gap(8).items_center()
          .child(div().flex_none().text_color(o.tones[r.status] ?? o.tones.idle)
            .when(r.status === "blocked", (el) => el.font_semibold()).child(STATUS[r.status] ?? r.status))
          .child(div().flex_none().font_medium().text_color(hue("host", r.host)).child(r.host))
          .when(Boolean(repo), (el) => el.child(div().min_w(0).truncate().font_medium().text_color(hue("repo", repo)).child(repo)))
          .child(div().min_w(0).truncate().text_color(hue("space", r.space)).child(place)),
      )
      .child(
        h_flex().gap(8).items_center()
          .when(Boolean(branch), (el) => el.child(div().flex_none().font_family(MONO).text_color(hue("branch", branchLabel(r.branch, r.tree))).child(branch)))
          .child(div().min_w(0).truncate().text_color(hue("dir", r.cwd)).child(dir)),
      );
  }

  // The snooze picker's presets as buttons in place of the chips; a click snoozes at once. The box takes
  // the same keys, or any time snoozeUntil reads, with Enter.
  snoozeRow(o, now) {
    const presets = [["1", "1h"], ["3", "3h"], ["e", "18:00"], ["t", "jutro 9:00"], ["w", "pn 9:00"], ["m", "+7d"], ["0", "teraz"]];
    return h_flex().flex_none().flex_wrap().gap(4).mt(-8).items_center().children(presets.map(([key, label]) =>
      h_flex().id(`fd-snooze-${key}`).flex_none().px(6).py(2).gap(5).items_center().rounded(5).text_size(11)
        .border(1).border_color(o.line).text_color(o.fg).cursor_pointer().hover((el) => el.border_color(o.muted))
        .tooltip(wakeText(snoozeUntil(key, now), now))
        .on_click(() => this.saveSnooze(key))
        .child(div().font_family(MONO).text_color(o.accent).child(key))
        .child(div().child(label))));
  }

  // Filter chips, each in the colour of what it filters; text and border only, never filled. On: the
  // hue on text and border. Off: muted with a dot of the hue. One that would show nothing is dimmed.
  chipRow(o, groups, list, counts) {
    const hues = { prio: [1, 2, 3, 4].map((p) => readable(prioColor(o.t, p), o.selected, o.fg)), status: o.tones,
      here: o.places.space[1], tier: o.muted, recent: o.ages[1], old: o.muted };
    const chip = ([token, label]) => {
      const i = list.findIndex(([t]) => t === token);
      const age = token.startsWith("age:");
      if (age) [token, label] = [ageToken(this.filter) ?? token, (ageToken(this.filter) ?? token).slice(4)];
      const other = negate(token);
      // Alt-click or right-click turns the chip into its opposite, "¬", and back.
      const not = other !== null && hasToken(this.filter, other);
      const on = not || hasToken(this.filter, token);
      const empty = !on && !counts[i];
      const hue = chipHue(token, hues);
      return h_flex().id(`fd-chip-${token}`).flex_none().px(6).py(2).gap(4).items_center().rounded(5).text_size(11)
        .border(1).border_color(on ? hue : o.line).text_color(on ? hue : o.muted)
        .tooltip(chipTip(token))
        .when(!on, (el) => el.child(div().flex_none().w(5).h(5).rounded_full().bg(hue)))
        .child(div().max_w(140).truncate().child(chipLabel(token, label, not)))
        .child(div().opacity(0.65).child(String(counts[i])))
        .when(empty, (el) => el.opacity(0.4))
        .when(!empty, (el) => el.cursor_pointer().hover((el) => el.border_color(hue))
          .on_click((e) => {
            if (age) this.setBox(cycleAge(this.filter));
            else this.chip(other && (e?.modifiers?.alt || not) ? other : token);
            this.cx.notify();
            this.input.focus();
          })
          .on_mouse_down("right", () => other && (this.chip(other), this.input.focus())));
    };
    const fold = foldChips(groups, { narrow: this.wide() < NARROW, more: this.more, filter: this.filter });
    const chips = fold.groups.filter((g) => g.length).flatMap((group, i) => [...(i ? [div().flex_none().w(1).h(14).mx(1).bg(o.line)] : []), ...group.map(chip)]);
    if (fold.hidden)
      chips.push(div().id("fd-chip-more").flex_none().px(6).py(2).rounded(5).text_size(11).cursor_pointer()
        .text_color(o.muted).hover((el) => el.text_color(o.fg))
        .on_click((_e, cx) => ((this.more = !this.more), cx.notify()))
        .child(this.more ? "− less" : `+ ${fold.hidden} more`));
    if (hasFilter(this.filter))
      chips.push(div().id("fd-chip-clear").flex_none().px(6).py(2).rounded(5).text_size(11).cursor_pointer()
        .border(1).border_color(o.line).text_color(o.fg).hover((el) => el.border_color(o.muted))
        .on_click(() => (this.setBox(""), this.cx.notify(), this.input.focus()))
        .child("× clear"));
    return h_flex().flex_none().flex_wrap().gap(4).mt(-8).items_center().children(chips);
  }

  // The reply's options as small letters, the persona's pick outlined, and why. A click only selects
  // the card and lights the letter: nothing is sent to the session.
  suggestion(o, r, { pick, line }) {
    const key = `${r.address} ${r.since}`;
    const letter = (l) => {
      const chosen = this.letters.get(key) === l;
      return div().id(`fd-pick-${r.address}-${l}`).flex_none().w(20).h(20).flex().items_center().justify_center().rounded(5)
        .text_size(11.5).font_family(MONO).border(1).border_color(l === pick ? o.t.accent : chosen ? o.fg : o.line)
        .text_color(l === pick ? o.accent : chosen ? o.fg : o.muted).when(chosen, (el) => el.font_bold())
        .cursor_pointer().hover((el) => el.bg(o.raised))
        // Neither the press nor the click reaches the card, which would open the session.
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => {
          cx.stop_propagation();
          if (chosen) this.letters.delete(key);
          else this.letters.set(key, l);
          this.sel = r.address;
          if (this.page) this.input.focus();
          cx.notify();
        })
        .child(l);
    };
    return h_flex().flex_none().pl(17).h(20).gap(4).items_center()
      .children(["a", "b", "c"].map(letter))
      // The persona's file, when herdr-decide names it: a click opens it, the tooltip says where it is.
      .child(r.src
        ? this.own(div(), `fd-rules-${r.address}`, r, () => this.openRules(r), false).min_w(0).truncate().pl(4).text_size(11.5)
          .text_color(o.muted).hover((el) => el.text_color(o.fg)).tooltip(`rules: ${r.src}`).child(line)
        : div().min_w(0).truncate().pl(4).text_size(11.5).text_color(o.muted).child(line));
  }

  // The P pill: a click opens a menu of P1..P4 and the model's; right-click is the model's at once.
  // Unrated shows a quiet P-. The menu closes on a pick, a press outside it or any Feed key.
  pill(o, r) {
    const open = this.prioMenu === r.address;
    const p = r.prio;
    const trigger = this.own(div(), `fd-prio-${r.address}`, r, () => (this.prioMenu = open ? null : r.address), false)
      .flex_none().px(7).py(1).rounded(5).text_size(11.5).font_semibold().font_family(MONO)
      .tooltip("click: choose the priority · right-click: the model's")
      .on_mouse_down("right", (_e, cx) => (cx.stop_propagation(), (this.prioMenu = null), this.setPrios([r.address], "auto"), cx.notify()))
      .when(p != null, (el) => el.text_color(readable(prioColor(o.t, p), o.selected, o.fg)).bg(tint(prioColor(o.t, p), 0.16)))
      .when(p == null, (el) => el.text_color(o.dim).border(1).border_color(o.line))
      .child(p == null ? "P-" : `P${p}${r.guess ? "?" : ""}`);
    const item = (value, label, color) => div().id(`fd-pm-${r.address}-${value}`).px(10).py(5).rounded(5).cursor_pointer()
      .text_color(color).hover((el) => el.bg(o.hover)).when(value === p, (el) => el.font_bold())
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.prioMenu = null;
        this.setPrios([r.address], value);
        cx.notify();
      })
      .child(label);
    const menu = v_flex().id(`fd-pmenu-${r.address}`).p(4).gap(1).min_w(200).rounded(8).border(1).border_color(o.line)
      .bg(o.selected).text_size(12.5)
      .on_mouse_down_out((_e, cx) => this.prioMenu === r.address && ((this.prioMenu = null), cx.notify()))
      .children([...LEVELS.map(([n, name]) => item(n, `P${n}  ${name}`, readable(prioColor(o.t, n), o.selected, o.fg))),
        item("auto", "auto · the model's", o.muted)]);
    return Popup.new(`fd-pp-${r.address}`, trigger).anchor("top_right").when(open, (el) => el.content(menu));
  }

  // A button on line 1 of a card: a glyph in a thin frame, big enough to hit.
  button(o, id, r, glyph, tip, onClick) {
    return this.own(div(), id, r, onClick).flex_none().px(6).rounded(5).border(1).border_color(o.line)
      .text_size(15).text_color(o.muted).hover((el) => el.border_color(o.muted).text_color(o.fg)).tooltip(tip).child(glyph);
  }

  openCardMenu(r, cx) {
    cx.stop_propagation();
    this.cancelAsk();
    this.stopJump();
    this.prioMenu = null;
    this.sel = r.address;
    this.cardMenu = r.address;
    cx.notify();
  }

  reviewButton(o, id, label, action, enabled = true, active = false) {
    return div().id(id).flex_none().px(8).py(4).rounded(5).text_size(12)
      .text_color(enabled ? o.fg : o.dim).bg(active ? o.selected : o.card)
      .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(o.hover))
        .on_click((_, cx) => {
          cx.stop_propagation();
          action();
          cx.notify();
        }))
      .child(label);
  }

  setPresentation(single) {
    this.statsMode = false;
    this.single = single;
    this.cardMenu = null;
    this.prioMenu = null;
    this.cancelAsk();
    this.stopJump();
    this.focusPreview = null;
    if (single) {
      this.follow = null;
      const focused = focusedAgent();
      if (focused) this.sel = this.focusPreview = focused;
    }
    localStorage.setItem("presentation", single ? "single" : "list");
    this.input.focus();
  }

  async refreshStats(cx) {
    if (this.statsLoading) return;
    this.statsLoading = true;
    this.statsAt = Date.now();
    cx.notify();
    const projects = this.refreshStatsProjects();
    try {
      const request = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "terminal.list", params: { all: true } });
      const r = await exec("sh", ["-c", 'printf "%s\\n" "$1" | hc connect', "sh", request], { timeout: 10000 });
      if (r.code !== 0) throw new Error(r.stderr.trim() || `exit ${r.code}`);
      const reply = r.stdout.trim().split("\n").map((line) => JSON.parse(line)).find((line) => line.id === 1);
      if (!Array.isArray(reply?.result?.terminals)) throw new Error(reply?.error?.message || "No terminal inventory");
      this.statsSnapshot = reply.result;
      this.statsError = null;
    } catch (e) {
      this.statsError = String(e);
    } finally {
      await projects;
      this.statsLoading = false;
      if (!this.closed) cx.notify();
    }
  }

  async refreshStatsProjects() {
    try {
      const r = await exec("python3", [`${appHome()}/mods/feed/stats-projects.py`], { timeout: 5000 });
      if (r.code !== 0) throw new Error(r.stderr.trim() || `exit ${r.code}`);
      const projects = JSON.parse(r.stdout);
      if (!Array.isArray(projects)) throw new Error("No project list");
      this.statsProjects = projects;
      this.statsProjectsError = null;
    } catch (e) {
      this.statsProjectsError = String(e);
    }
  }

  projectStatsPanel(o, { rows, unmapped }) {
    const max = Math.max(1, unmapped.live, ...rows.map((p) => p.live));
    const sessionRow = (session) => {
      const color = session.prio == null ? o.dim : readable(prioColor(o.t, session.prio), o.selected, o.fg);
      return div().id(`fd-project-session-${session.address}`).px(5).py(3).rounded(4).text_size(12)
        .truncate().text_color(color).cursor_pointer().hover((el) => el.bg(o.hover))
        .tooltip(session.name)
        .on_mouse_down("left", (_, cx) => cx.stop_propagation())
        .on_click((_, cx) => {
          cx.stop_propagation();
          this.go(session, { passing: true });
          this.follow = null;
        })
        .child(session.name);
    };
    const row = (p) => {
      const open = this.statsExpandedProject === p.id;
      const tier = p.tier == null ? "—" : `T${p.tier}`;
      const bar = (count, color) => div().h_full().w(`${count * 100 / max}%`).bg(color);
      return v_flex().id(`fd-project-${p.id}`).px(8).py(5).gap(4).rounded(5)
        .bg(open ? o.selected : o.card).cursor_pointer().hover((el) => el.bg(o.hover))
        .tooltip([p.name, p.status && p.status !== "active" ? p.status : "", p.goal].filter(Boolean).join(" · "))
        .on_click((_, cx) => {
          this.statsExpandedProject = open ? null : p.id;
          cx.notify();
        })
        .child(h_flex().gap(7).items_center()
          .child(div().w(25).flex_none().text_size(11.5).text_color(p.tier && p.tier <= 4 ? prioColor(o.t, p.tier) : o.dim).child(tier))
          .child(div().flex_1().min_w(0).truncate().text_color(p.status === "archived" || p.status === "closed" ? o.muted : o.fg).child(p.name))
          .child(div().flex_none().text_size(12).font_semibold().child(String(p.live))))
        .when(p.live > 0, (el) => el.child(h_flex().h(4).ml(32).rounded(2).overflow_hidden().bg(o.line)
          .child(bar(p.blocked, o.need))
          .child(bar(p.working, o.work))
          .child(bar(p.live - p.blocked - p.working, o.muted))))
        .when(open, (el) => el.child(v_flex().pl(32).gap(3).text_size(11.5).text_color(o.muted)
          .child(div().whitespace_normal().child([`${p.present} on selected day`, p.goal, p.status].filter(Boolean).join(" · ")))
          .when(Boolean(p.types.length), (details) => details.child(div().whitespace_normal()
            .child(p.types.map(([agent, count]) => `${agent} ${count}`).join(" · "))))
          .children(p.sessions.map(sessionRow))));
    };
    const legend = (label, color) => h_flex().flex_none().items_center().gap(4).text_size(11)
      .child(div().w(6).h(6).rounded(2).bg(color)).child(div().text_color(o.dim).child(label));
    return v_flex().id("fd-stats-projects").flex_none().gap(3)
      .child(h_flex().px(8).items_center().justify_between().gap(8).text_size(12)
        .child(div().font_semibold().child("Second Brain projects"))
        .child(div().flex_none().text_color(o.dim).child("Live agents")))
      .child(h_flex().px(8).gap(7).flex_wrap()
        .child(legend("Needs you", o.need)).child(legend("Working", o.work)).child(legend("Other live", o.muted)))
      .when(Boolean(this.statsProjectsError), (el) => el.child(div().whitespace_normal().text_color(o.need).child(this.statsProjectsError)))
      .children(rows.map(row))
      .when(Boolean(unmapped.live || unmapped.present), (el) => el.child(row({ ...unmapped, id: "unmapped", name: "Unmapped sessions" })));
  }

  statsPanel(o, now) {
    const day = this.statsDay ?? dayISO(now);
    const setDay = (delta) => { this.statsDay = dayISO(new Date(`${day}T12:00:00`).getTime(), delta); };
    const s = this.statsSnapshot && sessionStats(this.statsSnapshot, day, this.statsProjects);
    const count = (label, value) => h_flex().flex_none().items_center().justify_between().gap(8)
      .child(div().min_w(0).truncate().child(label)).child(div().flex_none().font_semibold().child(String(value)));
    const group = (title, items) => v_flex().flex_none().gap(5).p(9).rounded(6).bg(o.card)
      .child(div().text_size(11.5).text_color(o.dim).child(title))
      .children(items.map(([label, value]) => count(label, value)));
    return v_flex().id("fd-stats").flex_1().min_h(0).gap(8)
      .child(h_flex().flex_none().gap(5).items_center()
        .child(this.reviewButton(o, "fd-stats-prev", "‹", () => setDay(-1)))
        .child(div().flex_none().child(day))
        .child(this.reviewButton(o, "fd-stats-next", "›", () => setDay(1), day < dayISO(now)))
        .child(div().flex_1())
        .child(this.reviewButton(o, "fd-stats-refresh", this.statsLoading ? "Refreshing…" : "Refresh", () => this.refreshStats(this.cx), !this.statsLoading)))
      .when(Boolean(this.statsError), (el) => el.child(div().whitespace_normal().text_color(o.need).child(this.statsError)))
      .when(!s && this.statsLoading, (el) => el.child(div().text_color(o.muted).child("Loading session inventory…")))
      .when(Boolean(s), (el) => el.child(v_flex().flex_1().min_h(0).overflow_y_scrollbar().gap(8)
        .child(this.projectStatsPanel(o, s.projects))
        .child(group("Selected day", [["Present that day", s.present], ["Started", s.started], ["Finished", s.finished], ...s.dailyTypes]))
        .child(group("Live now", [["Total", s.live], ...s.states]))
        .child(group("Live by agent", s.liveTypes))
        .child(group("Live by space", s.spaces))
        .child(group("Live by server", s.hosts))
        .when(Boolean(s.unavailable.length), (body) => body.child(div().whitespace_normal().text_color(o.need)
          .child(`Unavailable servers: ${s.unavailable.join(", ")}`)))
        .child(div().whitespace_normal().text_size(11.5).text_color(o.dim)
          .child("From Herdr's retained terminal records. Removed records and offline servers can leave gaps."))));
  }

  singleCard(o, r, now) {
    if (!r) return div().px(13).py(10).text_color(o.dim).child(this.filter ? "No agent matches." : "No agents yet.");
    const move = (d) => {
      if (this.noting || this.snoozing) return;
      this.step(d);
      this.input.focus();
    };
    const outside = !this.shown.some((row) => row.address === r.address);
    return v_flex().id("fd-single-card").flex_1().min_h(0).gap(8)
      .child(v_flex().flex_1().min_h(0).overflow_hidden()
        .on_scroll_wheel((e, cx) => {
          const dy = e.delta_lines?.y ?? e.delta.y;
          if (!dy || this.asking || this.noting || this.snoozing || this.cardMenu || this.prioMenu) return;
          cx.stop_propagation();
          this.step(Math.sign(dy));
          // Several wheel events can arrive before a render.
          this.at = indexOf(this.shown, this.sel, this.at);
          cx.notify();
        })
        .child(this.row(o, r, r, now, focusedAgent(), true)))
      .child(h_flex().flex_none().justify_between().items_center().gap(5).px(8).py(6)
        .child(this.reviewButton(o, "fd-single-prev", "‹ Previous", () => move(-1), this.at > 0))
        .child(div().flex_none().text_color(o.muted).text_size(11).child(outside ? "Outside filter" : `${this.at + 1} / ${this.shown.length}`))
        .child(this.reviewButton(o, "fd-single-next", "Next ›", () => move(1), this.at + 1 < this.shown.length)))
      .child(h_flex().flex_none().gap(5).px(8).pb(8)
        .child(this.reviewButton(o, "fd-single-open", "Open session", () => this.go(r)))
        .child(this.reviewButton(o, "fd-single-info", "Session Info", () => {
          openOverlay({ mod: "session-info", kind: "dialog", width: 540, height: 0.8, props: { address: r.address } });
        })));
  }

  cardActions(o, r, card) {
    if (this.cardMenu !== r.address) return card;
    const item = (id, label, action) => div().id(`fd-card-${id}-${r.address}`)
      .px(10).py(6).rounded(5).cursor_pointer().text_color(o.fg).hover((el) => el.bg(o.hover))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.cardMenu = null;
        action();
        cx.notify();
      }).child(label);
    const menu = v_flex().id(`fd-card-menu-${r.address}`).p(4).min_w(180).rounded(8)
      .border(1).border_color(o.line).bg(o.selected).text_size(12.5)
      .on_mouse_down_out((_e, cx) => {
        if (this.cardMenu === r.address) {
          this.cardMenu = null;
          cx.notify();
        }
      })
      .child(item("reprioritize", "Reprioritize", () => this.rerank(true, r.address)))
      .child(item("close", "Close session…", () => {
        if (this.noting || this.snoozing) this.endNote();
        this.ask("ask", [r]);
      }));
    return Popup.new(`fd-card-actions-${r.address}`, card).anchor("top_right").content(menu);
  }

  // A card per session: a surface a step above the panel; the chosen one brighter, with an accent border.
  // A rated one is outlined in its priority's colour, with a thicker edge on the left.
  row(o, r, sel, now, open, expanded = false) {
    const on = r === sel;
    const focus = r.address === open;
    const marked = this.marks.has(r.address);
    const answering = deciding.has(r.address) || r.answer?.running;
    const dot = { blocked: o.need, working: o.work, done: o.done }[r.status] ?? o.idle;
    // The open session's card is tinted towards the accent as well, so it stands out from the choice.
    const surface = focus ? mix(o.selected, o.t.accent, 0.14) : on ? o.selected : o.card;
    const look = r.prio == null ? null : prioLook(prioColor(o.t, r.prio), o.selected, o.fg);
    const border = cardBorder({ on, marked, edge: look?.edge, accent: o.t.accent, half: tint(o.t.accent, 0.45), surface, open: focus });
    const parts = this.parts(r, on);
    const perLine = charsPerLine(this.wide());
    // Cut from the front: the question is at the end. The max height only backs up the estimate.
    const reportLines = expanded ? 8 : parts.lines;
    const report = parts.text == null ? null : clipStart(parts.text, perLine * reportLines - 8);
    const card = v_flex()
      .id(`fd-${r.address}`)
      .flex_none()
      .when(expanded, (el) => el.flex_1().min_h(0))
      .relative()
      .gap(5)
      // Border and padding add up to the same either way, so choosing a card doesn't move what is in it.
      .px(13 - border.width)
      .py(11 - border.width)
      .rounded(8)
      .bg(surface)
      .border(border.width)
      .border_color(border.color)
      .when(!on, (el) => el.hover((el) => el.bg(o.hover)))
      .cursor_pointer()
      .on_mouse_down("right", (_e, cx) => this.openCardMenu(r, cx))
      .on_click((e, cx) => {
        const mods = e?.modifiers ?? {};
        const marking = mods.control || mods.shift || mods.platform;
        // The second click of a double click lands on whatever moved under the cursor: never an open.
        if (!marking && e?.click_count > 1) return;
        if (this.noting || this.snoozing) this.endNote();
        this.sel = r.address;
        cx.notify();
        // A plain click opens it, as Enter does; the keyboard goes to the agent and stays there.
        if (!marking) return this.go(r);
        this.toggleMark(r.address);
        // Marking on the page gives it the keyboard, so the arrows and its keys work.
        if (this.page) this.input.focus();
      })
      // Stays in the priority's colour under the selection's border too.
      .when(look != null, (el) => el.child(div().absolute().left(0).top(6).bottom(6).border_l(3).border_color(look.edge)))
      .child(
        h_flex().gap(9).items_center().text_size(14.5)
          .child(div().flex_none().w(8).h(8).rounded_full().bg(dot))
          // The agent (or shell) the app's program table names, in one colour. The lines below start under it.
          .when(Boolean(r.icon), (el) => el.child(svg(r.icon).size(13).flex_none().text_color(o.muted)))
          .when(marked, (el) => el.child(div().flex_none().font_semibold().text_color(o.t.accent).child("✓")))
          // Its place in the ranking as drawn.
          .when(Boolean(this.rank?.get(r.address)), (el) => el.child(div().flex_none().text_size(12).font_family(MONO).text_color(focus ? o.accent : o.muted).child(`#${this.rank.get(r.address)}`)))
          .child(div().min_w(0).font_semibold().when(expanded, (el) => el.whitespace_normal().text_size(17))
            .when(!expanded, (el) => el.truncate()).when(r.status === "blocked", (el) => el.font_bold())
            .text_color(justChanged(this.seen, r.address, now) ? o.accent : look?.name ?? o.fg).child(r.name))
          // The session open in the window, impossible to miss: a filled badge over the thick border.
          .when(focus, (el) => el.child(div().flex_none().px(8).py(1).rounded(5).bg(o.t.accent).text_color(o.t.popover)
            .text_size(12).font_bold().child("◉ FOCUS")))
          .child(div().flex_1())
          .when(isSnoozed(r, now), (el) => el.child(this.own(div(), `fd-zz-${r.address}`, r, () => this.startSnooze([r]))
            .flex_none().text_size(12).text_color(o.muted).hover((el) => el.text_color(o.fg)).tooltip("snooze again").child(`💤 ${wakeText(wakeAt(r.snooze), now)}`)))
          .child(div().flex_none().text_size(12).text_color(freshColor(r.since, now, o.ages)).child(ago(r.since, now)))
          // herdr-decide on this session now.
          // Snooze this one (the page; a snoozed card has its time instead), decide now.
          .when(this.page && !isSnoozed(r, now), (el) => el.child(this.button(o, `fd-snooze-${r.address}`, r, "💤", "snooze (alt-p)", () => this.startSnooze([r]))))
          .child(this.button(o, `fd-decide-${r.address}`, r, answering ? "…" : "⚡", "decide now: write the answer and send it (alt-i) · right-click: this session's rules", () => this.answer(r))
            .when(answering, (el) => el.text_color(o.accent))
            .on_mouse_down("right", (_e, cx) => (cx.stop_propagation(), (this.sel = r.address), this.editRules(r))))
          .when(r.tier != null, (el) => el.child(div().flex_none().text_size(11.5).font_semibold().font_family(MONO).text_color(o.muted).child(`T${r.tier}`)))
          // Click: the next priority by hand; right-click: back to the model. Unrated shows a quiet P-.
          .child(this.pill(o, r))
          // Close this one: the same confirmation as alt-x, for this session only.
          .child(this.button(o, `fd-close-${r.address}`, r, "×", "close session (alt-x)", () => {
            if (this.noting || this.snoozing) this.endNote();
            this.ask("ask", [r]);
          })),
      )
      // How full the context is, where the agent says; colour only in the bar, amber from 80%.
      .when(r.ctx != null, (el) => el.child(div().pl(17).child(div().w_full().h(2).rounded(1).bg(o.line)
        .child(div().h(2).rounded(1).w(`${r.ctx}%`).bg(r.ctx >= 80 ? o.t.ansi3 : o.t.dim)))))
      .child(this.where(o, r))
      .when(expanded, (el) => el.child(div().pl(17).whitespace_normal().text_size(11.5).text_color(o.muted)
        .child([issueOf(r), r.topic, r.ctx != null && `Context ${r.ctx}%`].filter(Boolean).join(" · "))))
      // What the session needs, in one sentence; as tall as height() counts it.
      .when(Boolean(parts.next), (el) => el.child(div().pl(17).text_size(13).line_height(1.5)
        .h(19.5 * nextLines(parts.next, parts.wrap, perLine)).overflow_hidden().text_color(o.fg)
        .when(parts.wrap === 1, (el) => el.truncate()).child(parts.next)))
      .when(Boolean(parts.answer), (el) => el.child(div().pl(17).h(20).truncate().text_size(12.5).text_color(answering ? o.accent : o.fg).child(parts.answer.line)))
      .when(Boolean(parts.suggest), (el) => el.child(this.suggestion(o, r, parts.suggest)))
      .when(report != null, (el) => el.child(div().pl(17).text_size(13).line_height(1.5).max_h(19.5 * reportLines).overflow_hidden().text_color(o.muted)
        .when(!report, (el) => el.italic()).child(report || "…")))
      .when(Boolean(parts.note), (el) => el.child(div().pl(17).text_size(12.5).text_color(o.fg).child(`✎ ${parts.note}`)))
      .when(Boolean(parts.reason), (el) => el.child(div().pl(17).truncate().text_size(11.5).text_color(o.muted).child(parts.reason)));
    return this.cardActions(o, r, card);
  }

  render() {
    const t = theme();
    // Opaque steps from the panel towards the text colour: the theme's hover and selected may be see-through.
    const step = (k) => mix(t.popover, t.foreground, k);
    const card = step(0.045), hover = step(0.07), selected = step(0.095);
    // Read on the chosen card, the furthest from the text colour's opposite, so it reads on all of them.
    const read = (color) => readable(color, selected, t.foreground);
    const muted = read(t.muted);
    const state = { need: t.blocked ?? t.ansi1, work: t.working ?? t.ansi3, done: t.done ?? t.ansi6, idle: t.idle ?? t.dim };
    // Each kind of place gets a hue of its own, as far as can be from the status and priority colours;
    // the directory keeps the theme's steel, unsaturated, apart from the "done" status.
    const hues = farHues([state.need, state.work, state.done, t.ansi1, t.ansi3, t.ansi4].map(hueOf), 4);
    const places = Object.fromEntries([...["repo", "branch", "host", "space"].map((kind, i) => [kind, shades(fromHue(hues[i]), selected)]),
      ["dir", shades(t.ansi4, selected, 0)]]);
    const o = { t, ...state, tones: { blocked: read(state.need), working: read(state.work), done: read(state.done), idle: read(state.idle) },
      // A reply's time: the text colour, then halfway to muted, then muted.
      ages: [t.foreground, mix(t.foreground, muted), muted],
      card, hover, selected, accent: read(t.accent), fg: t.foreground, muted, dim: t.dim, raised: t.raised ?? t.hover, sunk: t.input ?? t.background,
      line: t.border, places };
    const now = Date.now();
    const all = this.rows().map((r) => (this.guess?.length && focusHit(r, this.guess) ? { ...r, prio: 1, guess: true } : r));
    const here = focused()?.space;
    for (const a of this.marks) if (!all.some((r) => r.address === a)) this.marks.delete(a);
    const found = select(all, this.filter, { here, now });
    const pool = this.page ? visible(all, this.filter, now) : all;
    // The fixed chips, then the most used topics.
    const chipGroups = [...CHIP_GROUPS, topTopics(pool, TOPIC_CHIPS).map(([slug, name]) => [`tp:${slug}`, name])];
    const chips = chipGroups.flat();
    // A negated chip counts what it leaves.
    const counts = chipCounts(pool, this.filter,
      chips.map(([token]) => (token.startsWith("age:") ? ageToken(this.filter) ?? token : negate(token) && hasToken(this.filter, negate(token)) ? negate(token) : token)), { here, now });
    const sorted = order(this.page ? visible(found, this.filter, now) : found, this.by);
    const cut = { folds, filtered: Boolean(this.filter.trim()), selected: this.sel };
    this.sections = this.page ? pinWoken(sorted, this.group, cut) : sections(sorted, this.group, cut);
    this.rank = ranks(this.sections);
    const open = focusedAgent();
    const list = listItems(this.sections);
    // Folded rows are not shown: no key moves to, marks or closes them.
    this.shown = list.flatMap((x) => (x.row ? [x.row] : []));
    this.at = indexOf(this.shown, this.sel, this.at);
    const sel = this.shown[this.at];
    const preview = this.single && this.focusPreview && !this.shown.some((r) => r.address === this.focusPreview)
      ? all.find((r) => r.address === this.focusPreview) : null;
    this.preview = preview;
    this.sel = preview?.address ?? sel?.address ?? null;

    // The window of items that keeps the chosen one in sight (the list doesn't scroll itself). A
    // window starting inside a group keeps that group's heading on top.
    const size = (i) => (list[i].row ? this.height(list[i].row, list[i].row === sel) : HEAD);
    const chosen = Math.max(0, list.findIndex((x) => x.row === sel));
    this.first = list.length ? scrollTo(list, this.first ?? 0, chosen, size, this.room ?? LIST_MAX) : 0;
    // "other" only marks where the unfolded working ones end: there is nothing to fold.
    const heading = (group) => {
      const foldable = group.repo !== "other" || this.group !== "none";
      return h_flex().id(`fd-group-${group.repo}`).flex_none().px(13).pt(2).pb(1).gap(8).items_center().text_size(11)
        .when(foldable, (el) => el.cursor_pointer()
          .on_click((_e, cx) => {
            folds = new Map(folds).set(`${this.group}:${group.repo}`, !group.folded);
            if (!group.folded && group.rows.some((r) => r.address === this.sel)) this.sel = null;
            cx.notify();
          })
          .child(div().flex_none().text_color(o.muted).child(group.folded ? "▸" : "▾")))
        .child(div().font_semibold().text_color(o.muted).child(group.repo.toUpperCase()))
        .child(div().text_color(o.dim).child(String(group.rows.length)))
        .child(div().flex_1().h(1).bg(o.line));
    };
    const items = [];
    if (!this.single && list[this.first]?.row && list[this.first].group.repo) items.push(heading(list[this.first].group));
    for (let i = this.first, used = 0; !this.single && i < list.length && used < LIST_FILL; i++) {
      used += size(i);
      items.push(list[i].row ? this.row(o, list[i].row, sel, now, open) : heading(list[i].group));
    }

    const need = (this.page ? sorted : all).filter((r) => r.status === "blocked").length;
    const q = parseQuery(this.filter);
    const active = [
      q.spaces.length && `s:${q.spaces.join(",")}`,
      q.prio.length && `p:${q.prio.join(",")}`,
      q.tier.length && `t:${q.tier.join(",")}`,
      q.status.length && `st:${q.status.join(",")}`,
      ...q.not.map((x) => `-${x}`),
      q.noSpaces.length && `-s:${q.noSpaces.join(",")}`,
      q.noPrio.length && `-p:${q.noPrio.join(",")}`,
      q.noTier.length && `-t:${q.noTier.join(",")}`,
      q.topics.length && `tp:${q.topics.join(",")}`,
      q.noTopics.length && `-tp:${q.noTopics.join(",")}`,
      q.snoozed && "st:snoozed",
      q.decide.length && `decide:${q.decide.join(",")}`,
      q.noDecide.length && `-decide:${q.noDecide.join(",")}`,
      q.age && [...this.filter.matchAll(/age:>\S+/gi)].pop()?.[0],
      q.text && `“${q.text}”`,
    ].filter(Boolean).join(" ");
    const hidden = [...this.marks].filter((a) => !this.shown.some((r) => r.address === a)).length;
    const marked = this.marks.size && `${this.marks.size} marked${hidden ? ` (${hidden} not shown)` : ""}`;
    const snoozed = this.page ? all.filter((r) => isSnoozed(r, now)).length : 0;
    const until = this.snoozing && snoozeUntil(this.input.value(), now);
    const summary = this.snoozing
      ? `snooze ${this.snoozing.length === 1 ? this.rows().find((r) => r.address === this.snoozing[0])?.name ?? "?" : `${this.snoozing.length} sessions`} · ${until ? `→ ${wakeText(until, now)} · ⏎ ok` : "2h, 3d, pn, 15:30, 2027-01-15"} · esc cancel`
      : this.noting
      ? `note for ${this.noted()?.name ?? "?"} · ⏎ save · esc cancel`
      : [this.hopText, this.flow && "auto-next", this.inView(this.views[this.view]) && `view ${this.views[this.view].name}`, `${sorted.length} of ${all.length} steps`, marked, need && `${need} need you`, snoozed && `💤 ${snoozed}`, `sort ${SORT_NAME[this.by]}`, this.group !== "none" && `by ${this.group}`, active].filter(Boolean).join(" · ");
    const hints = this.page
      ? `↑↓ move   ⏎ open   alt-↑↓ prev/next step   ^s sort   alt-g group   alt-v view   alt-s here   alt-w −working   alt-c density   alt-f auto-next   alt-z fold   alt-m mark   alt-a all   alt-u unmark   alt-x close   alt-d done   alt-p snooze (P4)   alt-i decide   alt-n note   alt-r re-rank   alt-1…4 priority${this.fin ? "   tab focus field" : ""}`
      : "↑↓ move   ⏎ open   tab group   ^s sort   alt-v view   alt-s here   alt-w −working   alt-c density   alt-z fold   alt-m mark   alt-a all   alt-u unmark   alt-x close   alt-i decide   alt-1…4 priority   alt-0 auto   esc close";

    return v_flex()
      .id("feed")
      .w_full()
      .h_full()
      .min_h(0)
      .p(20)
      .gap(14)
      .bg(t.popover)
      .text_size(13)
      .on_size_change((size, cx) => {
        if (Math.abs(size.width - this.width) > 20) {
          this.width = size.width;
          cx.notify();
        }
      })
      .on_key_down((e, cx) => {
        const k = e.keystroke;
        if (this.statsMode) {
          if (k === "escape") {
            this.setPresentation(this.single);
            cx.stop_propagation();
            cx.notify();
          }
          return;
        }
        if (k === "escape" && this.cardMenu) this.cardMenu = null;
        else if (k === "escape" && this.asking) this.ask("cancel");
        else if (k === "escape") return this.page ? this.back() : this.dismiss("esc key");
        else if (this.asking && (k === "down" || k === "up")) this.ask("cancel");
        else if (k === "down") this.step(1);
        else if (k === "up") this.step(-1);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(
        h_flex().id("fd-filter").h(36).flex_none().px(14).gap(12).items_center().rounded(9).bg(o.sunk)
          .on_click(() => (this.cancelAsk(), this.input.focus()))
          .child(Input.new(this.input).flex_1().min_w(0).h_full().text_size(13).text_color(o.fg))
          .when(this.page, (el) => el.child(h_flex().flex_none().gap(4)
            .child(this.reviewButton(o, "fd-show-list", "List", () => this.setPresentation(false), true, !this.single && !this.statsMode))
            .child(this.reviewButton(o, "fd-show-single", "Single", () => this.setPresentation(true), true, this.single && !this.statsMode))
            .child(this.reviewButton(o, "fd-show-stats", "Stats", () => {
              this.cancelAsk();
              this.stopJump();
              this.follow = null;
              this.statsMode = true;
              this.refreshStats(this.cx);
            }, true, this.statsMode)))),
      )
      .when(!this.statsMode, (el) => el
        .child(this.snoozing ? this.snoozeRow(o, now) : this.chipRow(o, chipGroups, chips, counts))
        .child(div().flex_none().truncate().mt(-8).text_size(11.5).text_color(o.dim).child(summary)))
      .when(Boolean(this.fin) && !this.statsMode, (el) =>
        el.child(
          h_flex().id("fd-focus").h(36).flex_none().px(14).gap(12).items_center().rounded(9).bg(o.sunk)
            .on_click(() => (this.cancelAsk(), this.fin.focus()))
            .child(div().flex_none().text_size(12).text_color(o.dim).child("Focus"))
            .child(Input.new(this.fin).flex_1().min_w(0).h_full().text_size(13).text_color(o.fg))
            .when(Boolean(this.rankingStatus), (row) => row.child(
              div().id("fd-ranking-progress").flex_none().text_size(11).text_color(o.dim).child(this.rankingStatus),
            ))
            .child(div().id("fd-run-prioritization").flex_none().px(9).py(4).rounded(5)
              .bg(o.card).text_size(12).text_color(reranking ? o.dim : o.fg)
              .when(!reranking, (button) => button.cursor_pointer().hover((el) => el.bg(o.selected)))
              .on_click((_e, cx) => {
                cx.stop_propagation();
                if (!reranking) this.saveFocus(true);
              })
              .child("Run prioritization")),
        ),
      )
      .child(
        this.statsMode ? this.statsPanel(o, now) : this.asking ? this.confirmPanel(o) : this.single ? this.singleCard(o, preview ?? sel, now) : v_flex().id("fd-list").min_h(0).flex_1().gap(GAP).overflow_hidden()
          // The list fills what the panel leaves it; its height is how far the choice may sit.
          .on_size_change((size, cx) => {
            const room = size.height / (Number(settings()?.zoom) || 1);
            if (room !== this.room) {
              this.room = room;
              cx.notify();
            }
          })
          .on_scroll_wheel((e, cx) => {
            this.wheel = (this.wheel ?? 0) + (e.delta_lines ? e.delta_lines.y * 40 : e.delta.y);
            while (Math.abs(this.wheel) >= 40 && this.shown.length) {
              this.step(this.wheel < 0 ? 1 : -1);
              this.at = this.shown.findIndex((r) => r.address === this.sel);
              this.wheel -= Math.sign(this.wheel) * 40;
            }
            cx.notify();
          })
          .when(!sorted.length, (el) => el.child(div().px(13).py(10).text_color(o.dim).child(this.filter ? "No agent matches." : "No agents yet.")))
          .children(items),
      )
      .when(!this.statsMode, (el) => el.child(div().flex_none().truncate().text_size(11.5).text_color(o.dim).child(sel?.reason ? `${sel.reason}   ·   ${hints}` : hints)));
  }
}
