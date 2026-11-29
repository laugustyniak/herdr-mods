// A quiet list of every agent, to pick which one to work on next: what it last
// said (the last few sentences), its repo and branch, how long ago it replied,
// its status and priority. Type to filter, ↑/↓ and Enter to go to the agent,
// tab groups by repo, ctrl-s sorts by priority or recency, alt-1..4 rate it.
//
// An agent's words come from its Claude Code transcript (read on the machine it
// runs on), else Claude's status message, else the end of its screen.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { agents, panes, terminals, run, exec, hc, theme, props, closeOverlay, nextCommand, checking } from "herdr";
import { prioOf, prioColor, setPrio } from "./prio.js";
import { clipSentences, lastAssistantText, screenText, repoOf, ago, order, groups, matches, STATUS } from "./model.js";

const POLL_MS = 5000;
const BATCH = 8;
const LIST_MAX = 640;
const SENTENCES = 3;
const MAX_CHARS = 320;
const MONO = "JetBrains Mono";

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

export default class Feed extends View {
  init(_props, cx) {
    this.filter = "";
    this.at = 0;
    this.by = "prio";
    this.grouped = true;
    this.width = 800;
    // By address: { text, key (of the transcript read), repo }; repos by machine and folder.
    this.said = new Map();
    this.core = new Map();
    this.repos = new Map();

    this.input = InputState.new({ placeholder: "Type to filter…" });
    this.input.on("change", (_e, cx) => {
      this.filter = this.input.value();
      this.at = 0;
      cx.notify();
    });
    this.input.on("submit", () => this.go(this.shown?.[this.at]));
    // The popup's keys arrive only while the keyboard is in the filter, so it takes it back.
    this.input.on("focus", () => (this.closing = false));
    this.input.on("blur", (_e, cx) => {
      cx.timer.after(40, () => {
        if (!this.closing) this.input.focus();
      });
    });
    this.input.focus();
    cx.timer.after(600, () => this.input.focus());

    if (!checking()) {
      this.poll(cx);
      cx.timer.every(POLL_MS, (cx) => this.poll(cx));
    }
    // Esc, tab and the rest come from keys.json (the app takes them before the popup).
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        const sel = this.shown?.[this.at];
        if (c === "escape") this.dismiss();
        else if (c === "group") this.grouped = !this.grouped;
        else if (c === "sort") this.by = this.by === "prio" ? "recent" : "prio";
        else if (c.startsWith("prio-") && sel) {
          const p = c.slice(5) === "auto" ? "auto" : Number(c.slice(5));
          setPrio([sel.address], p).then(() => cx.notify());
        }
        cx.notify();
      }
    });
  }

  dismiss() {
    this.closing = true;
    closeOverlay(props().overlay);
  }

  go(r) {
    if (!r) return;
    this.dismiss();
    run("agent.focus", { terminal: r.address });
  }

  // The repo of a folder on a machine: where its .git lives (a worktree's too), asked once.
  repo(machine, cwd) {
    const key = `${machine ?? ""}|${cwd}`;
    if (!this.repos.has(key)) {
      this.repos.set(key, repoOf("", cwd));
      exec("git", ["-C", cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"], { on: machine, timeout: 10000 })
        .then((r) => r.code === 0 && this.repos.set(key, repoOf(r.stdout, cwd)))
        .catch(() => {});
    }
    return this.repos.get(key);
  }

  // Refreshes every agent, a few at a time; draws once something changed.
  poll(cx) {
    cx.spawn(async (cx) => {
      const list = agents();
      for (let i = 0; i < list.length; i += BATCH) {
        const done = await Promise.all(list.slice(i, i + BATCH).map((a) => this.load(a)));
        if (done.includes(true)) cx.notify();
      }
    });
  }

  // What's known of one agent; true when it changed.
  async load(a) {
    const got = await hc(["get", a.address, "--json"]).then((r) => (r.code === 0 ? JSON.parse(r.stdout) : null)).catch(() => null);
    if (!got) return false;
    const machine = machineOf(a.address);
    const cwd = got.foreground?.cwd ?? got.cwd ?? "";
    const prev = this.said.get(a.address) ?? {};
    let { text, key } = prev;
    const pid = got.foreground?.pid;
    let found = null;
    if (pid && cwd && (a.app ?? got.status?.app) === "claude-code") {
      const r = await exec("sh", ["-c", TRANSCRIPT, "sh", String(pid), cwd, prev.key ?? ""], { on: machine, timeout: 15000 }).catch(() => null);
      const [first, ...rest] = (r?.stdout ?? "").split("\n");
      if (r?.code === 0 && first) {
        found = first;
        if (first !== prev.key) text = lastAssistantText(rest.join("\n"));
        key = first;
      }
    }
    if (!found) {
      key = null;
      text = got.status?.msg ?? "";
      if (!text) text = screenText((await hc(["read", a.address, "--lines", "30"]).catch(() => null))?.stdout);
    }
    const next = { text: text ? clipSentences(text, SENTENCES, MAX_CHARS) : "", key, since: got.status_ms, cwd, machine };
    this.said.set(a.address, next);
    return next.text !== prev.text || next.since !== prev.since;
  }

  rows() {
    const labels = new Map(terminals().map((t) => [t.address, t]));
    const where = new Map(panes().map((p) => [p.pane, p]));
    return agents().map((a) => {
      const s = this.said.get(a.address) ?? {};
      const term = labels.get(a.address);
      const cwd = s.cwd || where.get(a.pane)?.cwd || "";
      return {
        address: a.address,
        status: a.status,
        space: a.space_name,
        tab: a.tab_name,
        branch: where.get(a.pane)?.branch ?? null,
        repo: cwd ? this.repo(machineOf(a.address), cwd) : a.space_name,
        text: s.text ?? "",
        since: s.since ?? 0,
        prio: prioOf(term),
        short: term?.labels?.short ?? "",
        reason: term?.labels?.["prio.reason"] ?? "",
      };
    });
  }

  // About how tall a row is, for the window the list shows.
  height(r) {
    const perLine = Math.max(40, Math.floor((this.width - 90) / 7));
    return 72 + Math.max(1, Math.ceil(r.text.length / perLine)) * 20;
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
      .on_click((_e, cx) => {
        if (on) return this.go(r);
        this.at = this.shown.indexOf(r);
        cx.notify();
      })
      .child(
        h_flex().gap(9).items_center().text_size(13)
          .child(div().flex_none().w(8).h(8).rounded_full().bg(tone))
          .child(div().flex_none().w(66).font_medium().text_color(tone).child(STATUS[r.status] ?? r.status))
          .child(div().min_w(0).truncate().font_semibold().text_color(o.fg).child(r.short || r.tab))
          .child(div().flex_1())
          .child(div().flex_none().text_size(12).text_color(o.dim).child(ago(r.since, now)))
          .when(r.prio != null, (el) =>
            el.child(div().flex_none().px(7).py(1).rounded(5).text_size(11.5).font_semibold().font_family(MONO)
              .text_color(prioColor(o.t, r.prio)).bg(tint(prioColor(o.t, r.prio), 0.16)).child(`P${r.prio}`))),
      )
      .child(
        h_flex().gap(8).items_center().pl(17).text_size(12).text_color(o.dim)
          .child(div().flex_none().font_medium().text_color(o.muted).child(r.repo))
          .when(Boolean(r.branch), (el) => el.child(div().min_w(0).truncate().font_family(MONO).child(r.branch)))
          .child(div().flex_none().child(`· ${r.space}`)),
      )
      .child(div().pl(17).text_size(13).line_height(1.5).text_color(r.text ? o.muted : o.dim).when(!r.text, (el) => el.italic()).child(r.text || "…"));
  }

  render() {
    const t = theme();
    const o = { t, need: t.blocked ?? t.ansi1, work: t.working ?? t.ansi3, done: t.done ?? t.ansi6, idle: t.idle ?? t.dim,
      fg: t.foreground, muted: t.muted, dim: t.dim, raised: t.raised ?? t.hover, sunk: t.input ?? t.background, line: t.border };
    const now = Date.now();
    const all = this.rows();
    const sorted = order(all.filter((r) => matches(r, this.filter)), this.by);
    const gs = this.grouped ? groups(sorted) : [{ repo: null, rows: sorted }];
    this.shown = gs.flatMap((g) => g.rows);
    this.at = Math.max(0, Math.min(this.at, this.shown.length - 1));
    const sel = this.shown[this.at];

    // The window of rows that keeps the chosen one in sight (the list doesn't scroll itself).
    const head = (i) => this.grouped && (i === 0 || this.shown[i].repo !== this.shown[i - 1].repo);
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
      if (this.grouped && (i === this.first || head(i))) {
        const g = gs.find((g) => g.repo === r.repo);
        items.push(
          h_flex().flex_none().px(18).pt(i === this.first ? 2 : 14).pb(4).gap(8).items_center().text_size(11)
            .child(div().font_semibold().text_color(o.muted).child(r.repo.toUpperCase()))
            .child(div().text_color(o.dim).child(String(g.rows.length)))
            .child(div().flex_1().h(1).bg(o.line)),
        );
      }
      items.push(this.row(o, r, sel, now));
    }

    const need = all.filter((r) => r.status === "blocked").length;
    const summary = `${all.length} agents${need ? ` · ${need} need you` : ""} · ${this.by === "prio" ? "by priority" : "by recency"} · ${this.grouped ? "grouped" : "flat"}`;
    const hints = "↑↓ move   ⏎ open   tab group   ^s sort   alt-1…4 priority   alt-0 auto   esc close";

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
        if (k === "escape") return this.dismiss();
        if (k === "down" && this.shown.length) this.at = Math.min(this.shown.length - 1, this.at + 1);
        else if (k === "up" && this.shown.length) this.at = Math.max(0, this.at - 1);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(
        h_flex().h(36).flex_none().px(14).gap(12).items_center().rounded(9).bg(o.sunk)
          .child(Input.new(this.input).flex_1().h_full().text_size(13).text_color(o.fg))
          .child(div().flex_none().text_size(12).text_color(o.dim).child(summary)),
      )
      .child(
        v_flex().id("fd-list").min_h(0).flex_shrink(1).gap(2).overflow_hidden()
          .on_scroll_wheel((e, cx) => {
            this.wheel = (this.wheel ?? 0) + (e.delta_lines ? e.delta_lines.y * 40 : e.delta.y);
            while (Math.abs(this.wheel) >= 40 && this.shown.length) {
              this.at = Math.max(0, Math.min(this.shown.length - 1, this.at + (this.wheel < 0 ? 1 : -1)));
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
