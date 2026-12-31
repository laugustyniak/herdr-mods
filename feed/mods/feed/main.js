// A quiet list of every agent, to pick which one to work on next: what it last
// said (the last few sentences), its repo and branch, how long ago it replied,
// its status and priority. Type to filter, ↑/↓ and Enter to go to the agent,
// tab cycles the grouping (alt-g on the page; repo, space, worktree, issue, topic,
// priority, status, none; topic runs prop topics, default herdr-prio --topics, when no row has one), ctrl-s the sort, alt-1..4 rate it. Chips under the
// filter box add or remove its tokens (s: p: t: st: -status age:); alt-s the current space, alt-w no working,
// alt-v the next saved view (all, decide, cleanup, here; prop views). alt-m (or ctrl/shift-click)
// marks rows, alt-a all shown, alt-u none; priority, done and snooze then act on the marked ones.
// alt-x closes their sessions, after a list of them is confirmed (Enter in the filter box, or the
// button); anything else, or 15 s, drops the question.
//
// Prop mode "page" runs it as a block of a triage layout instead of a popup: never closed, Enter
// switches to the focus layout (prop focusLayout, default "focus") and then focuses the agent,
// rows are first ordered needs-you, P1..P4, newest reply ("triage"), and hide triage.done=today /
// triage.snooze past today. alt-d done, alt-p snooze to tomorrow, alt-n note, alt-r re-rank (prop rerank, a
// shell command, default herdr-prio). Prop focusFile adds a one-line focus field above the list:
// Enter writes the file, then re-ranks; tab moves between it and the filter.
//
// An agent's words come from its Claude Code transcript (read on the machine it
// runs on), else Claude's status message, else the end of its screen.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { agents, focused, panes, terminals, run, exec, hc, theme, props, closeOverlay, nextCommand, checking, notify } from "herdr";
import { prioOf, prioColor, setPrio, PRIO } from "./prio.js";
import { clipSentences, lastAssistantText, screenText, placeOf, ago, order, groups, groupOf, indexOf, dayISO, live, parseQuery, select, hasToken, toggleToken, focusWords, focusHit, tierOf, chipCounts, viewsOf, targetsOf, busy, closeWarning, midCut, tilde, pick, mix, branchLabel, STATUS } from "./model.js";

const POLL_MS = 5000;
const BATCH = 8;
const LOAD_MS = 12000;
const LIST_MAX = 640;
// A close left unanswered is dropped: the page block lives forever.
const ASK_MS = 15000;
const SENTENCES = 3;
const MAX_CHARS = 320;
const MONO = "JetBrains Mono";
// What ctrl-s and tab / alt-g cycle through, and the chips: [token in the filter box, label].
const PAGE_SORTS = ["triage", "prio", "recent", "oldest", "status"];
const SORT_NAME = { triage: "triage", prio: "priority", recent: "newest", oldest: "oldest", status: "status" };
const GROUPS = ["repo", "space", "worktree", "issue", "topic", "priority", "status", "none"];
const CHIPS = [["s:.", "here"], ["p:1", "P1"], ["p:2", "P2"], ["p:3", "P3"], ["p:4", "P4"], ["p:-", "P-"], ["-working", "−work"], ["age:>1d", ">1d"]];
const next = (list, v) => list[(list.indexOf(v) + 1) % list.length];

// What's known of each agent and folder outlives one opening, so a reopened popup shows the last data at once.
const said = new Map();
const repos = new Map();

// One command loop for the module, not one per view: a loop cancelled with its view leaves its
// nextCommand() waiter behind in the host, and the next command goes to that dead waiter.
let current = null;
let loop = null;
// A re-rank started here, so a second one isn't started while it runs (herdr-prio's own flock covers the timer).
let reranking = false;
// The topics command: one run at a time, not again once it has succeeded.
let tagging = false;
let tagged = false;

const machineOf = (address) => (address.includes("/") ? address.split("/")[0] : null);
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

export default class Feed extends View {
  init(_props, cx) {
    this.filter = "";
    // The chosen agent by address (rows move when a poll reorders them); at is its place in the list.
    this.sel = null;
    this.at = 0;
    // Addresses of the marked rows.
    this.marks = new Set();
    const p = props() ?? {};
    this.page = p.mode === "page";
    this.sorts = this.page ? PAGE_SORTS : PAGE_SORTS.slice(1);
    this.by = this.sorts[0];
    this.group = this.page ? "none" : "repo";
    this.views = viewsOf(p.views, this.sorts, GROUPS, this.group);
    // The view last applied; alt-v goes on from it.
    this.view = this.views.findIndex((v) => this.inView(v));
    this.width = 800;
    // By address: { text, key (of the transcript read), repo }; repos by machine and folder.
    this.said = said;
    this.repos = repos;

    this.input = InputState.new({ placeholder: "Type to filter…" });
    this.input.on("change", (_e, cx) => {
      this.cancelAsk();
      // Writing a note reuses the filter box: what is typed is the note, the filter waits.
      if (this.noting) return;
      this.setFilter(this.input.value());
      cx.notify();
    });
    this.input.on("submit", () => (this.asking ? this.confirmClose() : this.noting ? this.saveNote() : this.go(this.chosen())));
    // The popup's keys arrive only while the keyboard is in the filter, so it takes it back.
    // The page is a permanent block beside the terminals: it never takes the keyboard by itself,
    // only a click on it does.
    this.keep = this.input;
    const own = (input) => () => {
      // The popup takes the keyboard back by itself (after the Close button too), so only there a
      // focus of the filter says nothing; its clicks cancel.
      if (this.page || input !== this.input) this.cancelAsk();
      this.closing = false;
      this.keep = input;
      current = this;
    };
    this.input.on("focus", own(this.input));
    const back = (_e, cx) => {
      cx.timer.after(40, () => {
        if (!this.closing) this.keep.focus();
      });
    };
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
      this.fin.on("change", () => this.cancelAsk());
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
    }
    // Esc, tab and the rest come from keys.json (the app takes them before the popup); the open
    // popup gets them, a closed one drops them.
    this.cx = cx;
    this.opened = Date.now();
    current = this;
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
    this.asking = null;
    this.cx.notify();
  }

  setFilter(text) {
    this.asking = null;
    this.filter = text;
    this.sel = null;
    this.at = 0;
    this.first = 0;
  }

  setGroup(group) {
    this.group = group;
    if (group === "topic" && !this.rows().some((r) => r.topic)) this.tagTopics();
  }

  // Writes the `topic` labels (prop topics, else herdr-prio --topics), in the background.
  async tagTopics() {
    if (tagging || tagged) return;
    tagging = true;
    notify({ title: "Topics", body: "Tagging sessions...", timeout: 3000 });
    const r = await exec("zsh", ["-lc", props()?.topics || `${PRIO} --topics`], { timeout: 600000 }).catch((e) => ({ code: 1, stdout: "", stderr: String(e) }));
    tagging = false;
    tagged = r.code === 0;
    if (!tagged) return notify({ title: "Topics failed", body: r.stderr.trim().slice(-300), level: "error" });
    // Labels of loaded rows are read again by the next round.
    if (current && !current.closed) current.poll(current.cx);
  }

  inView(v) {
    return Boolean(v) && v.filter === this.filter && v.sort === this.by && v.group === this.group;
  }

  nextView() {
    if (this.noting) this.endNote();
    this.view = (this.view + 1) % this.views.length;
    const v = this.views[this.view];
    this.input.set_value(v.filter);
    this.setFilter(v.filter);
    this.by = v.sort;
    this.setGroup(v.group);
  }

  // A chip or its key: its token goes into the filter box or out of it.
  chip(token) {
    if (this.noting) this.endNote();
    const text = toggleToken(this.filter, token);
    this.input.set_value(text);
    this.setFilter(text);
    this.cx.notify();
  }

  command(c) {
    // While a close waits for its answer: alt-x again (key repeat) does nothing, any other key cancels.
    if (this.asking) {
      if (c === "close") return;
      this.asking = null;
      return this.cx.notify();
    }
    const sel = this.chosen();
    const targets = targetsOf(this.rows(), this.marks, sel);
    if (c === "escape") this.page ? this.back() : this.dismiss("command");
    else if (c === "group" && this.page) this.fin && (this.keep = this.keep === this.fin ? this.input : this.fin).focus();
    else if (c === "group" || c === "cycle-group") this.setGroup(next(GROUPS, this.group));
    else if (c === "view") this.nextView();
    else if (c === "here") this.chip("s:.");
    else if (c === "working") this.chip("-working");
    else if (c === "close" && !this.noting && targets.length) this.askClose(targets);
    else if (c === "mark" && sel) this.toggleMark(sel.address);
    else if (c === "mark-all") for (const r of this.shown ?? []) this.marks.add(r.address);
    else if (c === "unmark") this.marks.clear();
    // Hidden rows must not stay marked for the next key, so done and snooze clear the marks.
    else if ((c === "done" || c === "snooze") && this.page && targets.length) {
      this.label(targets, `triage.${c}=${dayISO(Date.now(), c === "snooze" ? 1 : 0)}`);
      this.marks.clear();
    }
    else if (c === "note" && this.page && sel) this.startNote(sel);
    else if (c === "rerank" && this.page) this.rerank();
    else if (c === "sort") this.by = next(this.sorts, this.by);
    else if (c.startsWith("prio-") && targets.length) {
      const p = c.slice(5) === "auto" ? "auto" : Number(c.slice(5));
      const addrs = targets.map((r) => r.address);
      setPrio(addrs, p).catch(() => {}).then(() => Promise.all(addrs.map((a) => this.refresh(a)))).then(() => this.cx.notify());
    }
    this.cx.notify();
  }

  // Closing is only ever asked for here: the list of what goes, then Enter or the button. The
  // keyboard stays where it is: taken from a terminal, the next Enter typed there would confirm.
  askClose(rows) {
    this.asking = { addrs: rows.map((r) => r.address), warned: new Set(rows.filter(busy).map((r) => r.address)), at: Date.now() };
  }

  asked() {
    return this.rows().filter((r) => this.asking.addrs.includes(r.address));
  }

  confirmClose() {
    if (!this.asking) return;
    if (Date.now() - this.asking.at > ASK_MS) return this.cancelAsk();
    const rows = this.asked();
    // One that started working or asking since the list was shown: show it and ask again.
    const fresh = rows.filter(busy).some((r) => !this.asking.warned.has(r.address));
    if (fresh) this.asking.warned = new Set(rows.filter(busy).map((r) => r.address));
    else {
      this.asking = null;
      this.closeSessions(rows);
    }
    this.cx.notify();
  }

  // As deck ends a session: keep off (else core brings a shell back), then kill; its pane goes with it.
  async closeSessions(rows) {
    const failed = [];
    for (const r of rows) {
      await hc(["keep", r.address, "--off"]).catch(() => {});
      const x = await hc(["kill", r.address]).catch((e) => ({ code: 1, stderr: String(e) }));
      if (x.code === 0) this.marks.delete(r.address);
      else failed.push(`${r.name}: ${x.stderr.trim().slice(-200)}`);
    }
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
          .child(button("fd-close-no", "Cancel", o.fg, (_e, cx) => ((this.asking = null), this.input.focus(), cx.notify()))),
      )
      .child(v_flex().min_h(0).max_h(LIST_MAX - 120).overflow_y_scrollbar().gap(4).children(rows.map((r) =>
        h_flex().flex_none().gap(8).text_size(12.5)
          .child(div().flex_none().w(66).text_color(busy(r) ? o.need : o.dim).child(STATUS[r.status] ?? r.status))
          .child(div().min_w(0).truncate().text_color(o.fg).child(r.name))
          .child(div().min_w(0).truncate().text_color(o.dim).child(`${r.repo} · ${r.space}`)))));
  }

  toggleMark(address) {
    if (!this.marks.delete(address)) this.marks.add(address);
  }

  // Writes a label of the page; a remote agent's too (hc takes the address).
  async label(rows, kv) {
    const failed = [];
    for (const r of rows) {
      const x = await hc(["label", r.address, kv]).catch((e) => ({ code: 1, stderr: String(e) }));
      if (x.code !== 0) failed.push(`${r.name}: ${x.stderr.trim().slice(-200)}`);
      await this.refresh(r.address);
    }
    if (failed.length) notify({ title: "Triage", body: failed.join("\n"), level: "error" });
    this.cx.notify();
  }

  startNote(r) {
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
    this.input.set_value(this.filter);
    this.cx.notify();
  }

  // Esc on the page: out of a note, else out of the focus field; it never closes.
  back() {
    if (this.noting) this.endNote();
    else if (this.keep === this.fin) this.input.focus();
    this.cx.notify();
  }

  // The text goes in as an argument, never into the script.
  async saveFocus() {
    // Now, while the keyboard is still here: after the write it could be in a terminal.
    this.input.focus();
    const r = await exec("sh", ["-c", WRITE_FOCUS, "sh", this.focusFile, this.fin.value().trim()]).catch((e) => ({ code: 1, stderr: String(e) }));
    if (r.code !== 0) return notify({ title: "Focus not saved", body: r.stderr.trim().slice(-300), level: "error" });
    // Until the re-rank is back, rows that mention a focus word rank first as P1?.
    this.guess = focusWords(this.fin.value());
    this.cx.notify();
    this.rerank();
  }

  // The rating command (prop rerank, else herdr-prio as prio.js runs it), in the background.
  async rerank() {
    if (reranking) return notify({ title: "Re-rank", body: "Already running", level: "warning", timeout: 3000 });
    reranking = true;
    notify({ title: "Re-rank", body: "Rating sessions...", timeout: 3000 });
    const r = await exec("zsh", ["-lc", props()?.rerank || PRIO], { timeout: 600000 }).catch((e) => ({ code: 1, stdout: "", stderr: String(e) }));
    reranking = false;
    this.guess = null;
    notify(r.code === 0
      ? { title: "Re-rank done", body: r.stdout.trim().split("\n").filter(Boolean).slice(-3).join("\n") || "unchanged", level: "success", timeout: 6000 }
      : { title: "Re-rank failed", body: r.stderr.trim().slice(-300), level: "error" });
    if (current && !current.closed) current.poll(current.cx);
  }

  chosen() {
    return this.shown?.find((r) => r.address === this.sel);
  }

  // Moves the choice by d rows from where it is now.
  step(d) {
    const n = this.shown.length;
    if (n) this.sel = this.shown[Math.max(0, Math.min(n - 1, this.at + d))].address;
  }

  // The app closes the copy: the same cleanup, whichever way it was closed.
  async close() {
    this.end();
  }

  end() {
    this.closed = true;
    if (current === this) current = null;
    for (const t of this.tasks) t.cancel();
  }

  dismiss(why = "key") {
    this.end();
    this.closing = true;
    closeOverlay(props().overlay);
  }

  go(r) {
    if (!r) return;
    // The page stays; the focus layout comes first so the agent is focused in it.
    if (this.page) run("layout.switch", { name: props()?.focusLayout || "focus" });
    else this.dismiss();
    run("agent.focus", { terminal: r.address });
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
        note: t?.labels?.["triage.note"] ?? "",
        since: s.since || t?.status_ms || 0,
        branch: p?.branch ?? null,
        cwd: s.cwd ?? cwd,
        repo: s.repo ?? place?.repo ?? null,
        tree: s.tree ?? place?.tree ?? null,
      });
    }
  }

  // Refreshes every agent, a few at a time; draws once something changed.
  // A round still running (a slow machine) is not started again.
  poll(cx) {
    if (this.asking && Date.now() - this.asking.at > ASK_MS) this.cancelAsk();
    if (this.busy || this.closed) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        const where = new Map(panes().map((p) => [p.pane, p]));
        let list = agents();
        this.seed(list, where);
        cx.notify();
        // The rows in view (around the chosen one) first.
        const near = new Set((this.shown ?? []).slice(Math.max(0, this.at - 4), this.at + 12).map((r) => r.address));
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

  // What's known of one agent; true when it changed.
  async load(a, where) {
    const got = await hc(["get", a.address, "--json"]).then((r) => (r.code === 0 ? JSON.parse(r.stdout) : null)).catch(() => null);
    if (!got) return false;
    const machine = machineOf(a.address);
    const cwd = got.foreground?.cwd ?? got.cwd ?? "";
    const prev = this.said.get(a.address) ?? {};
    let text = "", key = null, clipped = false, from = "transcript";
    const pid = got.foreground?.pid;
    if (pid && cwd && (a.app ?? got.status?.app) === "claude-code") {
      const r = await exec("sh", ["-c", TRANSCRIPT, "sh", String(pid), cwd, prev.key ?? ""], { on: machine, timeout: 15000 }).catch(() => null);
      const [first, ...rest] = (r?.stdout ?? "").split("\n");
      if (r?.code === 0 && first) {
        key = first;
        if (first === prev.key && prev.from === "transcript") [text, clipped] = [prev.text ?? "", true];
        else text = lastAssistantText(rest.join("\n"));
      }
    }
    // The transcript said nothing: Claude's status message, then the end of the screen.
    // Then the next round reads again (key null), to see a changed message.
    if (!text) [text, clipped, from, key] = [got.status?.msg ?? "", false, "status", null];
    if (!text) [text, from] = [screenText((await hc(["read", a.address, "--lines", "30"]).catch(() => null))?.stdout), "screen"];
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
      note: got.labels?.["triage.note"] ?? "",
    };
    this.said.set(a.address, next);
    return found || ["text", "since", "prio", "short", "topic", "tier", "branch", "cwd", "repo", "tree", "done", "snooze", "note"].some((k) => next[k] !== prev[k]);
  }

  rows() {
    return agents().map((a) => {
      const s = this.said.get(a.address) ?? {};
      return {
        address: a.address,
        status: a.status,
        space: a.space_name,
        spaceId: a.space,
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
        note: s.note ?? "",
      };
    });
  }

  // About how tall a row is, for the window the list shows.
  height(r) {
    const perLine = Math.max(40, Math.floor((this.width - 90) / 7));
    return 90 + Math.max(1, Math.ceil(r.text.length / perLine)) * 20;
  }

  // Where a session is: host, repo, space/tab, then branch (and worktree) and folder. Each takes
  // its text colour from its value, so the same host or space always looks the same.
  where(o, r) {
    // Salted by the field: a space and a repo of one name don't have to look alike.
    const tint = (field, value) => pick(o.places, `${field}:${value}`);
    // About how many characters of 11.5px mono the second line holds.
    const room = Math.max(30, Math.floor((this.width - 80) / 7));
    const branch = midCut(branchLabel(r.branch, r.tree), Math.ceil(room * 0.6));
    const dir = midCut(tilde(r.cwd), Math.max(14, room - branch.length - 2));
    return v_flex().pl(17).gap(1).text_size(11.5)
      .child(
        h_flex().gap(8).items_center()
          .child(div().flex_none().font_medium().text_color(tint("host", r.host)).child(r.host))
          .child(div().min_w(0).truncate().font_medium().text_color(tint("repo", r.repo)).child(r.repo))
          .child(div().min_w(0).truncate().text_color(tint("space", r.space)).child([r.space, r.tab].filter(Boolean).join(" / "))),
      )
      .child(
        h_flex().gap(8).items_center()
          .when(Boolean(branch), (el) => el.child(div().flex_none().font_family(MONO).text_color(tint("repo", r.repo)).child(branch)))
          .child(div().min_w(0).truncate().text_color(tint("repo", r.repo)).child(dir)),
      );
  }

  row(o, r, sel, now) {
    const on = r === sel;
    const tone = { blocked: o.need, working: o.work, done: o.done }[r.status] ?? o.idle;
    return v_flex()
      .id(`fd-${r.address}`)
      .flex_none()
      .gap(6)
      .px(18)
      .py(12)
      .rounded(10)
      .when(on, (el) => el.bg(o.raised))
      .when(!on, (el) => el.hover((el) => el.bg(o.raised)))
      .cursor_pointer()
      .when(this.marks.has(r.address), (el) => el.border(1).border_color(o.t.accent))
      .on_click((e, cx) => {
        const mods = e?.modifiers ?? {};
        const marking = mods.control || mods.shift || mods.platform;
        if (marking) this.toggleMark(r.address);
        else if (on) return this.go(r);
        this.sel = r.address;
        // A click on the page gives it the keyboard, so the arrows and its keys work.
        if (this.page) this.input.focus();
        cx.notify();
      })
      .child(
        h_flex().gap(9).items_center().text_size(13)
          .when(this.marks.has(r.address), (el) => el.child(div().flex_none().font_semibold().text_color(o.t.accent).child("✓")))
          .child(div().flex_none().w(8).h(8).rounded_full().bg(tone))
          .child(div().flex_none().w(66).font_medium().text_color(tone).child(STATUS[r.status] ?? r.status))
          .child(div().min_w(0).truncate().font_semibold().text_color(o.fg).child(r.name))
          .child(div().flex_1())
          .child(div().flex_none().text_size(12).text_color(o.dim).child(ago(r.since, now)))
          .when(r.tier != null, (el) => el.child(div().flex_none().text_size(11.5).font_semibold().font_family(MONO).text_color(o.muted).child(`T${r.tier}`)))
          .when(r.prio != null, (el) =>
            el.child(div().flex_none().px(7).py(1).rounded(5).text_size(11.5).font_semibold().font_family(MONO)
              .text_color(prioColor(o.t, r.prio)).bg(tint(prioColor(o.t, r.prio), 0.16)).child(`P${r.prio}${r.guess ? "?" : ""}`))),
      )
      .child(this.where(o, r))
      .child(div().pl(17).text_size(13).line_height(1.5).text_color(r.text ? o.muted : o.dim).when(!r.text, (el) => el.italic()).child(r.text || "…"))
      .when(this.page && Boolean(r.note), (el) => el.child(div().pl(17).text_size(12.5).text_color(o.fg).child(`✎ ${r.note}`)))
      .when(this.page && Boolean(r.reason), (el) => el.child(div().pl(17).text_size(12).text_color(o.dim).child(r.reason)));
  }

  render() {
    const t = theme();
    const o = { t, need: t.blocked ?? t.ansi1, work: t.working ?? t.ansi3, done: t.done ?? t.ansi6, idle: t.idle ?? t.dim,
      fg: t.foreground, muted: t.muted, dim: t.dim, raised: t.raised ?? t.hover, sunk: t.input ?? t.background, line: t.border,
      // Five hues apart from each other, for where a session runs.
      places: [t.ansi2, t.ansi5, t.ansi6, mix(t.ansi1, t.ansi3), t.foreground] };
    const now = Date.now();
    const all = this.rows().map((r) => (this.guess?.length && focusHit(r, this.guess) ? { ...r, prio: 1, guess: true } : r));
    const here = focused()?.space;
    for (const a of this.marks) if (!all.some((r) => r.address === a)) this.marks.delete(a);
    const found = select(all, this.filter, { here, now });
    const counts = chipCounts(this.page ? live(all, dayISO(now)) : all, this.filter, CHIPS.map(([token]) => token), { here, now });
    const sorted = order(this.page ? live(found, dayISO(now)) : found, this.by);
    const gs = groups(sorted, this.group);
    this.shown = gs.flatMap((g) => g.rows);
    this.at = indexOf(this.shown, this.sel, this.at);
    const sel = this.shown[this.at];
    this.sel = sel?.address ?? null;

    // The window of rows that keeps the chosen one in sight (the list doesn't scroll itself).
    const key = (r) => groupOf(r, this.group);
    const grouped = this.group !== "none";
    const head = (i) => grouped && (i === 0 || key(this.shown[i]) !== key(this.shown[i - 1]));
    const est = (i) => this.height(this.shown[i]) + (head(i) ? 34 : 0);
    this.first = Math.max(0, Math.min(this.first ?? 0, this.at));
    while (this.first < this.at) {
      let h = 34;
      for (let i = this.first; i <= this.at; i++) h += est(i);
      if (h <= LIST_MAX) break;
      this.first++;
    }
    const items = [];
    for (let i = this.first, used = 0; i < this.shown.length && used < LIST_MAX; i++) {
      const r = this.shown[i];
      used += est(i);
      if (grouped && (i === this.first || head(i))) {
        const g = gs.find((g) => g.repo === key(r));
        items.push(
          h_flex().flex_none().px(18).pt(i === this.first ? 2 : 14).pb(4).gap(8).items_center().text_size(11)
            .child(div().font_semibold().text_color(o.muted).child(g.repo.toUpperCase()))
            .child(div().text_color(o.dim).child(String(g.rows.length)))
            .child(div().flex_1().h(1).bg(o.line)),
        );
      }
      items.push(this.row(o, r, sel, now));
    }

    const need = (this.page ? this.shown : all).filter((r) => r.status === "blocked").length;
    const q = parseQuery(this.filter);
    const active = [
      q.spaces.length && `s:${q.spaces.join(",")}`,
      q.prio.length && `p:${q.prio.join(",")}`,
      q.tier.length && `t:${q.tier.join(",")}`,
      q.status.length && `st:${q.status.join(",")}`,
      ...q.not.map((x) => `-${x}`),
      q.age && [...this.filter.matchAll(/age:>\S+/gi)].pop()?.[0],
      q.text && `“${q.text}”`,
    ].filter(Boolean).join(" ");
    const hidden = [...this.marks].filter((a) => !this.shown.some((r) => r.address === a)).length;
    const marked = this.marks.size && `${this.marks.size} marked${hidden ? ` (${hidden} not shown)` : ""}`;
    const summary = this.noting
      ? `note for ${this.noted()?.name ?? "?"} · ⏎ save · esc cancel`
      : [this.inView(this.views[this.view]) && `view ${this.views[this.view].name}`, `${this.shown.length} of ${all.length}`, marked, need && `${need} need you`, `sort ${SORT_NAME[this.by]}`, grouped && `by ${this.group}`, active].filter(Boolean).join(" · ");
    const hints = this.page
      ? `↑↓ move   ⏎ open   ^s sort   alt-g group   alt-v view   alt-s here   alt-w −working   alt-m mark   alt-a all   alt-u unmark   alt-x close   alt-d done   alt-p snooze   alt-n note   alt-r re-rank   alt-1…4 priority${this.fin ? "   tab focus field" : ""}`
      : "↑↓ move   ⏎ open   tab group   ^s sort   alt-v view   alt-s here   alt-w −working   alt-m mark   alt-a all   alt-u unmark   alt-x close   alt-1…4 priority   alt-0 auto   esc close";

    return v_flex()
      .id("feed")
      .w_full()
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
        if (k === "escape" && this.asking) this.asking = null;
        else if (k === "escape") return this.page ? this.back() : this.dismiss("esc key");
        else if (this.asking && (k === "down" || k === "up")) this.asking = null;
        else if (k === "down") this.step(1);
        else if (k === "up") this.step(-1);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(
        h_flex().id("fd-filter").h(36).flex_none().px(14).gap(12).items_center().rounded(9).bg(o.sunk)
          .on_click(() => (this.cancelAsk(), this.input.focus()))
          .child(Input.new(this.input).flex_1().h_full().text_size(13).text_color(o.fg)),
      )
      .child(
        h_flex().flex_none().flex_wrap().gap(4).mt(-8).children(CHIPS.map(([token, label], i) => {
          const on = hasToken(this.filter, token);
          return div().id(`fd-chip-${label}`).flex_none().px(6).py(2).rounded(5).text_size(11).cursor_pointer()
            .border(1).border_color(on ? t.accent : o.line).text_color(on ? o.fg : o.dim)
            .when(on, (el) => el.bg(o.raised))
            .hover((el) => el.bg(o.raised))
            .on_click(() => (this.chip(token), this.input.focus()))
            .child(`${label} ${counts[i]}`);
        })),
      )
      .child(div().flex_none().truncate().mt(-8).text_size(11.5).text_color(o.dim).child(summary))
      .when(Boolean(this.fin), (el) =>
        el.child(
          h_flex().id("fd-focus").h(36).flex_none().px(14).gap(12).items_center().rounded(9).bg(o.sunk)
            .on_click(() => (this.cancelAsk(), this.fin.focus()))
            .child(div().flex_none().text_size(12).text_color(o.dim).child("Focus"))
            .child(Input.new(this.fin).flex_1().h_full().text_size(13).text_color(o.fg)),
        ),
      )
      .child(
        this.asking ? this.confirmPanel(o) : v_flex().id("fd-list").min_h(0).flex_shrink(1).gap(2).overflow_hidden()
          .on_scroll_wheel((e, cx) => {
            this.wheel = (this.wheel ?? 0) + (e.delta_lines ? e.delta_lines.y * 40 : e.delta.y);
            while (Math.abs(this.wheel) >= 40 && this.shown.length) {
              this.step(this.wheel < 0 ? 1 : -1);
              this.at = this.shown.findIndex((r) => r.address === this.sel);
              this.wheel -= Math.sign(this.wheel) * 40;
            }
            cx.notify();
          })
          .when(!this.shown.length, (el) => el.child(div().px(18).py(10).text_color(o.dim).child(this.filter ? "No agent matches." : "No agents yet.")))
          .children(items),
      )
      .child(div().flex_none().truncate().text_size(11.5).text_color(o.dim).child(sel?.reason ? `${sel.reason}   ·   ${hints}` : hints));
  }
}
