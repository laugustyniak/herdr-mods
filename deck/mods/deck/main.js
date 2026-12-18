// One agent session at a time, the one that needs you most, like a feed where every card asks
// for a decision. Answer it (a-e sends that letter), go to it (Enter), snooze it (← or swipe left),
// mark it done for today (→ or swipe right) or skip it (↓, space or swipe up); ↑ goes back.
//
// Order (rank() in model.js): blocked, a decision (the reply's `Czeka (Ty)`), an unsent draft,
// then finished sessions; inside each, project tier (label `tier`, written by focus.py --label),
// priority (label `prio`), longest wait. The queue is frozen for one pass: a poll never swaps the
// card under you, a newcomer that needs you goes right after it, the rest at the end.
//
// Swipes: two-finger trackpad (scroll events) and press-drag (touch screen, mouse).

import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { agents, panes, run, exec, hc, theme, props, closeOverlay, checking, notify, nextCommand } from "herdr";
import { prioOf, prioColor, setPrio } from "./prio.js";
import { clipSentences, lastAssistantText, screenText, repoOf, ago, dayISO, ask, draftOf, needOf, NEED_LABEL, tierOf, eligible, rank, reason, merge, risky, swipeOf } from "./model.js";

const POLL_MS = 5000;
const BATCH = 8;
const LOAD_MS = 12000;
const MONO = "JetBrains Mono";
const SWIPE = 110;
const COOL_MS = 450;
const DRAG = 100;
const ARM_MS = 4000;
const DRAFT_MS = 8000;
// focus.py --label writes the tier and goal of every session; run on opening, at most this often.
const LABEL_EVERY_MS = 10 * 60000;
const LABEL = '"$HOME"/.claude/plugins/marketplaces/claude-arsenal/plugins/flow-state/skills/flow-herdr-focus/scripts/focus.py';

// What's known of each agent and folder outlives one opening, so a reopened deck starts at once.
const said = new Map();
const repos = new Map();
let labelled = 0;
// One command loop for the module, not one per opening (a cancelled loop leaves its nextCommand()
// waiter behind and the next command goes to it); it serves the deck that is open.
let current = null;
let loop = null;

const machineOf = (address) => (address.includes("/") ? address.split("/")[0] : null);

// Prints "<transcript> <size> <mtime>", then the transcript's tail unless that line equals $3.
// $1 = the Claude process's pid, $2 = its folder. (Same script as feed's main.js.)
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

// One decision per line; the text goes in as an argument, never into the script.
const LOG = 'd="$HOME/.local/state/herdr-deck"; mkdir -p "$d" && printf "%s\\n" "$1" >> "$d/decisions.jsonl"';

export default class Deck extends View {
  init(_props, cx) {
    this.cx = cx;
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.queue = null;
    this.pos = 0;
    this.added = 0;
    this.shownAt = Date.now();
    this.round = { done: 0, of: 0 };
    this.note = InputState.new({ placeholder: "Note for this session…" });
    this.note.on("submit", () => this.saveNote());

    current = this;
    this.opened = Date.now();
    if (!loop || loop.is_done()) {
      loop = cx.spawn(async () => {
        for (;;) {
          const c = await nextCommand();
          // What was sent while nothing listened is delivered as a loop starts: not for this deck.
          if (current && !current.closed && Date.now() - current.opened > 500) current.command(c);
        }
      });
    }

    this.tasks = [];
    if (!checking()) {
      this.tasks.push(cx.timer.after(400, () => !this.noting && this.handle.focus()));
      this.tasks.push(cx.timer.after(50, (cx) => this.poll(cx)));
      this.tasks.push(cx.timer.every(POLL_MS, (cx) => this.poll(cx)));
      if (Date.now() - labelled > LABEL_EVERY_MS) {
        labelled = Date.now();
        exec("zsh", ["-lc", `python3 ${LABEL} --label --no-save`], { timeout: 120000 })
          .then((r) => r.code === 0 && this.poll(this.cx)).catch(() => {});
      }
    }
  }

  async close() {
    this.closed = true;
    if (current === this) current = null;
    for (const t of this.tasks) t.cancel();
  }

  dismiss() {
    this.close();
    closeOverlay(props().overlay);
  }

  // --- data -------------------------------------------------------------------------------

  poll(cx) {
    if (this.busy || this.closed) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        const where = new Map(panes().map((p) => [p.pane, p]));
        let list = agents();
        // The card on screen and the next few first.
        const near = new Set((this.queue ?? []).slice(this.pos, this.pos + 6));
        list = [...list.filter((a) => near.has(a.address)), ...list.filter((a) => !near.has(a.address))];
        this.round = { done: 0, of: list.length };
        for (let i = 0; i < list.length; i += BATCH) {
          if (this.closed) return;
          const got = await Promise.all(list.slice(i, i + BATCH).map((a) => this.within(cx, this.load(a, where))));
          this.round.done += got.length;
          if (this.queue && got.includes(true)) cx.notify();
        }
        this.restack();
        const r = this.current();
        if (r) await this.checkDraft(r);
        cx.notify();
      } finally {
        this.busy = false;
      }
    });
  }

  // The first full round builds the queue; later ones add newcomers without moving the pass.
  restack() {
    const ranked = rank(this.rows(), dayISO(Date.now()));
    if (!this.queue) {
      this.queue = ranked.map((r) => r.address);
      this.pos = 0;
      this.shownAt = Date.now();
      this.skipGone(1);
      return;
    }
    const m = merge(this.queue, this.pos, ranked);
    this.queue = m.queue;
    this.added += m.added;
    // The card on screen ended elsewhere: on to the next (a card that still exists is never swapped).
    if (this.pos < this.queue.length && !this.byAddress().has(this.queue[this.pos])) this.skipGone(1);
  }

  within(cx, p) {
    return new Promise((resolve) => {
      const t = cx.timer.after(LOAD_MS, () => resolve(false));
      p.then((v) => (t.cancel(), resolve(v)), () => (t.cancel(), resolve(false)));
    });
  }

  // What's known of one agent; true when something the card shows changed.
  async load(a, where) {
    const got = await hc(["get", a.address, "--json"]).then((r) => (r.code === 0 ? JSON.parse(r.stdout) : null)).catch(() => null);
    if (!got) return false;
    const machine = machineOf(a.address);
    const cwd = got.foreground?.cwd ?? got.cwd ?? "";
    const prev = said.get(a.address) ?? {};
    let text = "", key = null;
    const pid = got.foreground?.pid;
    if (pid && cwd && (a.app ?? got.status?.app) === "claude-code") {
      const r = await exec("sh", ["-c", TRANSCRIPT, "sh", String(pid), cwd, prev.key ?? ""], { on: machine, timeout: 15000 }).catch(() => null);
      const [first, ...rest] = (r?.stdout ?? "").split("\n");
      if (r?.code === 0 && first) {
        key = first;
        text = first === prev.key ? prev.text ?? "" : lastAssistantText(rest.join("\n"));
      }
    }
    if (!text) [text, key] = [got.status?.msg ?? "", null];
    if (!text) text = screenText((await hc(["read", a.address, "--lines", "30"]).catch(() => null))?.stdout);
    if (cwd && !repos.has(`${machine ?? ""}|${cwd}`)) {
      const r = await exec("git", ["-C", cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"], { on: machine, timeout: 10000 }).catch(() => null);
      if (r) repos.set(`${machine ?? ""}|${cwd}`, r.code === 0 ? repoOf(r.stdout, cwd) : repoOf("", cwd));
    }
    const l = got.labels ?? {};
    const x = ask(text);
    const next = {
      ...prev, text, key, machine, cwd,
      czeka: x.czeka, options: x.options, stan: x.stan,
      since: got.status_ms ?? a.since ?? 0,
      repo: repos.get(`${machine ?? ""}|${cwd}`) ?? (cwd ? repoOf("", cwd) : null),
      branch: where.get(a.pane)?.branch ?? null,
      title: got.title ?? a.title ?? "",
      prio: prioOf(got), tier: l.tier ?? "", cel: l.cel ?? "", short: l.short ?? "",
      done: l["triage.done"] ?? "", snooze: l["triage.snooze"] ?? "", note: l["triage.note"] ?? "",
    };
    said.set(a.address, next);
    return ["text", "since", "prio", "tier", "done", "snooze", "note", "branch"].some((k) => next[k] !== prev[k]);
  }

  // The input box of a done or idle session: an unsent draft there must not be sent over. (A blocked
  // one shows a permission menu there, not a draft.)
  // Returns the draft, null for none, undefined when the screen could not be read (fresh = asked
  // before a write, which then must not happen).
  async checkDraft(r, fresh = false) {
    const s = said.get(r.address);
    if (!s || !["done", "idle"].includes(r.status) || (!fresh && Date.now() - (s.drafted ?? 0) < DRAFT_MS)) return s?.draft ?? null;
    const out = await hc(["read", r.address, "--lines", "15"]).catch(() => null);
    if (out?.code !== 0) return undefined;
    s.draft = draftOf(out.stdout);
    s.drafted = Date.now();
    return s.draft;
  }

  async refresh(address) {
    const a = agents().find((x) => x.address === address);
    if (a) await this.load(a, new Map(panes().map((p) => [p.pane, p])));
  }

  rows() {
    return agents().map((a) => {
      const s = said.get(a.address) ?? {};
      return {
        ...s,
        address: a.address,
        status: a.status,
        space: a.space_name,
        name: s.short || (/^\d*$/.test(a.tab_name ?? "") ? (s.title ?? "").replace(/^[^\p{L}\p{N}]+/u, "") : a.tab_name) || a.tab_name,
        repo: s.repo ?? a.space_name,
      };
    });
  }

  byAddress() {
    return new Map(this.rows().map((r) => [r.address, r]));
  }

  current() {
    return this.queue ? this.byAddress().get(this.queue[this.pos]) ?? null : null;
  }

  // --- moving through the deck ------------------------------------------------------------

  // From pos on, in direction d, the first card that still exists and still wants something.
  skipGone(d) {
    const rows = this.byAddress();
    const today = dayISO(Date.now());
    const ok = (i) => rows.has(this.queue[i]) && eligible(rows.get(this.queue[i]), today);
    while (this.pos >= 0 && this.pos < this.queue.length && !ok(this.pos)) this.pos += d;
    if (this.pos < 0) {
      this.pos = 0;
      if (!ok(0)) this.skipGone(1);
    }
  }

  step(d) {
    if (!this.queue) return;
    this.pos = Math.max(0, Math.min(this.queue.length, this.pos + d));
    this.skipGone(d);
    this.armed = null;
    this.shownAt = Date.now();
    const r = this.current();
    if (r) this.checkDraft(r).then(() => this.cx.notify());
    this.cx.notify();
  }

  // From the top again: skipped cards come back, acted-on ones don't.
  restart() {
    this.queue = null;
    this.added = 0;
    this.restack();
    this.cx.notify();
  }

  // Where the card stood when the move started: logged as it was, even after an await.
  at(r) {
    return { pos: this.pos, secs: Math.round((Date.now() - this.shownAt) / 100) / 10, address: r.address };
  }

  log(r, action, at, extra = {}) {
    const line = JSON.stringify({ ts: new Date().toISOString(), address: r.address, action, need: needOf(r), tier: tierOf(r.tier), prio: r.prio ?? null,
      pos: at.pos, secs: at.secs, ...extra });
    exec("sh", ["-c", LOG, "sh", line]).catch(() => {});
  }

  // After an awaited move: on to the next card only when that card is still on screen (a key
  // pressed meanwhile already moved).
  after(at) {
    if (this.queue?.[this.pos] === at.address) this.step(1);
    else this.cx.notify();
  }

  // One write at a time (label, send, close): a second key, click or swipe meanwhile is dropped.
  async write(fn) {
    if (this.writing) return;
    this.writing = true;
    try {
      await fn();
    } finally {
      this.writing = false;
      this.cx.notify();
    }
  }

  async label(r, kv) {
    const x = await hc(["label", r.address, kv]).catch((e) => ({ code: 1, stderr: String(e) }));
    if (x.code !== 0) return notify({ title: "Deck", body: x.stderr.trim().slice(-300), level: "error" }), false;
    const s = said.get(r.address);
    const [k, v] = kv.split(/=(.*)/s);
    if (s) s[{ "triage.done": "done", "triage.snooze": "snooze", "triage.note": "note" }[k]] = v;
    return true;
  }

  done(r) {
    const at = this.at(r);
    return this.write(async () => {
      if (await this.label(r, `triage.done=${dayISO(Date.now())}`)) this.log(r, "done", at), this.after(at);
    });
  }

  snooze(r, days = 1) {
    const at = this.at(r);
    return this.write(async () => {
      if (await this.label(r, `triage.snooze=${dayISO(Date.now(), days)}`)) this.log(r, `snooze+${days}d`, at), this.after(at);
    });
  }

  skip(r) {
    this.log(r, "skip", this.at(r));
    this.step(1);
  }

  go(r) {
    this.log(r, "open", this.at(r));
    this.dismiss();
    run("agent.focus", { terminal: r.address });
  }

  // A risky answer (or closing) waits for the same key again within ARM_MS; the second press uses the arm up.
  armedFor(r, what) {
    const a = this.armed;
    if (a && a.address === r.address && a.what === what && Date.now() < a.until) return (this.armed = null), true;
    this.armed = { address: r.address, what, until: Date.now() + ARM_MS };
    this.cx.notify();
    return false;
  }

  statusOf(address) {
    return agents().find((a) => a.address === address)?.status ?? "gone";
  }

  // Sends the letter as the reply, as typing it would: only to a decision card's session that is
  // done or idle now, whose latest reply still offers that option, with nothing typed in its input.
  answer(r, letter) {
    const o = (r.options ?? []).find((x) => x.letter === letter);
    if (!o || this.writing) return;
    if (needOf(r) !== "decision") return notify({ title: "Deck", body: `${NEED_LABEL[needOf(r)]}: answer it in its terminal (Enter)`, level: "warning", timeout: 4000 });
    if (risky(o.text) && !this.armedFor(r, letter)) return;
    const at = this.at(r);
    return this.write(async () => {
      const warn = (why) => notify({ title: "Deck", body: `Not sent: ${why}`, level: "warning" });
      if (!["done", "idle"].includes(this.statusOf(r.address))) return warn(`it is ${this.statusOf(r.address)}`);
      // The card may show a reply one poll old: read it again, the option must be the same.
      const a = agents().find((x) => x.address === r.address);
      if (!a || !(await this.load(a, new Map(panes().map((p) => [p.pane, p]))).then(() => true, () => false))) return warn("could not read it again");
      const s = said.get(r.address) ?? {};
      const same = (s.options ?? []).find((x) => x.letter === letter);
      if (s.czeka !== r.czeka || !same || same.text !== o.text) return warn("its latest reply changed; look again");
      const draft = await this.checkDraft({ ...r, status: this.statusOf(r.address) }, true);
      if (draft === undefined) return warn("could not read its input box");
      if (draft) return warn(`unsent text in its input (${draft.slice(0, 60)})`);
      if (!["done", "idle"].includes(this.statusOf(r.address))) return warn(`it is ${this.statusOf(r.address)}`);
      const x = await hc(["send", r.address, letter]).catch((e) => ({ code: 1, stderr: String(e) }));
      if (x.code !== 0) return notify({ title: "Not sent", body: x.stderr.trim().slice(-300), level: "error" });
      notify({ title: `Sent ${letter} to ${r.name}`, body: o.text.slice(0, 120), level: "success", timeout: 3000 });
      this.log(r, "answer", at, { letter, risky: risky(o.text) });
      this.after(at);
    });
  }

  // Ends the session the way /herdr-sweep does: keep off, kill, wait, remove. Done or idle only, never with a draft.
  closeSession(r) {
    if (this.writing) return;
    const status = this.statusOf(r.address);
    if (!["done", "idle"].includes(status)) return notify({ title: "Deck", body: `Not closed: it is ${status}`, level: "warning" });
    if (!this.armedFor(r, "close")) return;
    const at = this.at(r);
    return this.write(async () => {
      const draft = await this.checkDraft({ ...r, status }, true);
      if (draft === undefined) return notify({ title: "Deck", body: "Not closed: could not read its input box", level: "warning" });
      if (draft) return notify({ title: "Deck", body: `Not closed: unsent text in its input (${draft.slice(0, 60)})`, level: "warning" });
      await hc(["keep", r.address, "--off"]).catch(() => {});
      const k = await hc(["kill", r.address]).catch((e) => ({ code: 1, stderr: String(e) }));
      if (k.code !== 0) return notify({ title: "Not closed", body: k.stderr.trim().slice(-300), level: "error" });
      const ended = await this.within(this.cx, hc(["wait", r.address]).then((w) => w.code === 0));
      if (!ended) return notify({ title: "Deck", body: `Kill sent, ${r.address} is still running: not removed`, level: "warning" });
      await hc(["rm", r.address]).catch(() => {});
      notify({ title: `Closed ${r.name}`, body: r.address, level: "success", timeout: 3000 });
      this.log(r, "close", at);
      this.after(at);
    });
  }

  startNote(r) {
    this.noting = r.address;
    this.note.set_value(r.note ?? "");
    this.note.focus();
    this.cx.notify();
  }

  async saveNote() {
    const r = this.byAddress().get(this.noting);
    const text = this.note.value().trim();
    this.noting = null;
    this.handle.focus();
    if (r && text !== (r.note ?? "") && (await this.label(r, `triage.note=${text}`))) this.log(r, "note", this.at(r));
    this.cx.notify();
  }

  // --- input --------------------------------------------------------------------------------

  key(e) {
    const k = e.keystroke;
    if (this.noting) {
      if (k === "escape") (this.noting = null), this.handle.focus();
      return k === "escape";
    }
    if (k === "escape") return this.dismiss(), true;
    const r = this.current();
    if (k === "r") return this.restart(), true;
    if (k === "up" || k === "k") return this.step(-1), true;
    if (!r) return false;
    if (k === "down" || k === "space" || k === "j") this.skip(r);
    else if (k === "enter") this.go(r);
    else if (k === "right") this.done(r);
    else if (k === "left") this.snooze(r, 1);
    else if (k === "shift-left") this.snooze(r, 7);
    else if (k === "n") this.startNote(r);
    else if (k === "x") this.closeSession(r);
    else if (/^[a-e]$/.test(k)) this.answer(r, k);
    else if (/^[0-4]$/.test(k)) setPrio([r.address], k === "0" ? "auto" : Number(k)).then(() => this.refresh(r.address)).catch(() => {}).then(() => this.cx.notify());
    else return false;
    return true;
  }

  // "deck.<command>" from keys.json or `herdr-app do`: the same moves as the keys and swipes.
  command(c) {
    const keys = { skip: "space", back: "up", done: "right", snooze: "left", "snooze-week": "shift-left", open: "enter", note: "n", close: "x", restart: "r" };
    const swipe = { "swipe-up": "next", "swipe-down": "prev", "swipe-left": "left", "swipe-right": "right" };
    if (swipe[c]) this.gesture(swipe[c]);
    else if (keys[c]) this.key({ keystroke: keys[c] });
    else if (/^answer-[a-e]$/.test(c)) this.key({ keystroke: c.slice(7) });
    else if (/^prio-[0-4]$/.test(c)) this.key({ keystroke: c.slice(5) });
    this.cx.notify();
  }

  gesture(m) {
    if (this.noting) return;
    const r = this.current();
    if (m === "prev") return this.step(-1);
    if (!r) return;
    if (m === "next") this.skip(r);
    else if (m === "left") this.snooze(r, 1);
    else if (m === "right") this.done(r);
  }

  // Trackpad: one gesture is the events until a pause; it fires once, past SWIPE pixels. A mouse
  // wheel (reports lines) steps one card per notch.
  wheel(e) {
    if (e.delta_lines && !e.delta.x && !e.delta.y) {
      this.lines = (this.lines ?? 0) + e.delta_lines.y;
      if (Math.abs(this.lines) >= 1) this.gesture(this.lines < 0 ? "next" : "prev"), (this.lines = 0);
      return;
    }
    const now = Date.now();
    // After a swipe fired, its momentum is ignored for COOL_MS: it must not act on the next card.
    if (now < (this.cool ?? 0)) return;
    if (e.touch_phase === "started" || !this.g || now - this.g.t > 250) this.g = { dx: 0, dy: 0, fired: false };
    this.g.t = now;
    this.g.dx += e.delta.x;
    this.g.dy += e.delta.y;
    if (!this.g.fired) {
      const m = swipeOf(this.g.dx, this.g.dy, SWIPE);
      if (m) (this.g.fired = true), (this.cool = now + COOL_MS), this.gesture(m);
    }
    if (e.touch_phase === "ended" && !this.g.fired) this.g = null;
    this.cx.notify();
  }

  // How far the card follows the finger, and what letting go would do.
  pending() {
    const g = this.drag ?? (this.g && !this.g.fired && Date.now() - this.g.t < 250 ? this.g : null);
    if (!g) return { x: 0, y: 0, m: null };
    const clamp = (v) => Math.max(-60, Math.min(60, v * 0.4));
    return { x: clamp(g.dx), y: clamp(g.dy), m: swipeOf(g.dx, g.dy, this.drag ? DRAG : SWIPE) };
  }

  // --- drawing ------------------------------------------------------------------------------

  card(o, r, now) {
    const need = needOf(r);
    const tone = { blocked: o.need, decision: o.need, draft: o.work, working: o.work }[need] ?? o.done;
    const tier = tierOf(r.tier);
    const p = this.pending();
    const a = this.armed && this.armed.address === r.address && Date.now() < this.armed.until ? this.armed.what : null;
    const text = r.czeka ? r.stan : clipSentences(r.text, 4, 420);
    return v_flex()
      .id(`dk-${r.address}`)
      .relative()
      .left(p.x)
      .top(p.y)
      .flex_1()
      .min_h(0)
      .overflow_hidden()
      .gap(12)
      .p(22)
      .rounded(14)
      .border_1()
      .border_color(p.m ? o.fg : o.line)
      .bg(o.raised)
      .on_mouse_down("left", (e) => {
        this.drag = { x0: e.position.x, y0: e.position.y, dx: 0, dy: 0 };
      })
      .child(
        h_flex().gap(10).items_center().text_size(13)
          .child(div().flex_none().w(9).h(9).rounded_full().bg(tone))
          .child(div().flex_none().font_semibold().text_color(tone).child(NEED_LABEL[need]))
          .when(tier != null, (el) => el.child(div().flex_none().font_semibold().font_family(MONO).text_color(o.fg).child(`T${tier}`)))
          .when(r.prio != null, (el) => el.child(div().flex_none().font_semibold().font_family(MONO).text_color(prioColor(o.t, r.prio)).child(`P${r.prio}`)))
          .when(Boolean(r.cel), (el) => el.child(div().flex_none().text_color(o.muted).child(r.cel)))
          .child(div().flex_1())
          .child(div().flex_none().text_size(12).text_color(o.dim).child(ago(r.since, now))),
      )
      .child(div().text_size(19).font_semibold().text_color(o.fg).line_height(1.3).child(r.name || r.address))
      .child(
        h_flex().gap(8).items_center().text_size(12).text_color(o.dim)
          .child(div().flex_none().font_medium().text_color(o.muted).child(r.repo ?? "?"))
          .when(Boolean(r.branch), (el) => el.child(div().min_w(0).truncate().font_family(MONO).child(r.branch)))
          .child(div().flex_none().child(`· ${r.space ?? ""}`))
          .child(div().flex_none().font_family(MONO).child(`· ${r.address}`)),
      )
      .child(div().text_size(12).text_color(o.dim).child(`Why now: ${reason(r, now)}`))
      .when(Boolean(r.draft), (el) => el.child(div().text_size(13).text_color(o.work).child(`Unsent text in its input: ${r.draft}`)))
      .when(need === "blocked", (el) => el.child(div().text_size(14).text_color(o.need).child("It is asking for permission: answer in its terminal (Enter).")))
      .when(Boolean(r.czeka), (el) =>
        el.child(
          v_flex().gap(4)
            .child(div().text_size(11).font_semibold().text_color(o.dim).child("WAITING FOR YOU"))
            .child(div().text_size(15).line_height(1.45).text_color(o.fg).child(r.czeka)),
        ),
      )
      .when((r.options ?? []).length > 0, (el) =>
        el.child(
          v_flex().gap(6).children(r.options.map((x) => {
            const hot = a === x.letter;
            return h_flex()
              .id(`dk-opt-${x.letter}`)
              .gap(10)
              .items_start()
              .px(10)
              .py(6)
              .rounded(8)
              .cursor_pointer()
              .hover((s) => s.bg(o.hover))
              .on_click(() => !this.noting && this.answer(r, x.letter))
              .child(div().flex_none().w(22).font_semibold().font_family(MONO).text_color(x.recommended ? o.done : o.muted).child(x.letter))
              .child(div().flex_1().min_w(0).text_size(13.5).line_height(1.45).text_color(o.fg).child(x.text))
              .when(x.recommended, (s) => s.child(div().flex_none().text_size(11.5).text_color(o.done).child("recommended")))
              .when(risky(x.text), (s) => s.child(div().flex_none().text_size(11.5).text_color(hot ? o.need : o.work).child(hot ? `press ${x.letter} again to send` : "press twice")));
          })),
        ),
      )
      .when(Boolean(text), (el) => el.child(div().text_size(13).line_height(1.5).text_color(o.muted).child(text)))
      .when(Boolean(r.note), (el) => el.child(div().text_size(12.5).text_color(o.fg).child(`✎ ${r.note}`)))
      .when(a === "close", (el) => el.child(div().text_size(13).text_color(o.need).child("Press x again to end this session.")));
  }

  endCard(o) {
    const rows = this.rows();
    const today = dayISO(Date.now());
    const count = (f) => rows.filter(f).length;
    const working = count((r) => r.status === "working");
    const snoozed = count((r) => r.snooze && r.snooze > today);
    const done = count((r) => r.done === today);
    const left = count((r) => eligible(r, today));
    return v_flex().flex_1().gap(10).p(22).rounded(14).border_1().border_color(o.line).items_center().justify_center()
      .child(div().text_size(19).font_semibold().text_color(o.fg).child("That's the deck for now"))
      .child(div().text_size(13).text_color(o.muted).child(`${working} working · ${snoozed} snoozed · ${done} done today · ${left} still open`))
      .child(div().text_size(12.5).text_color(o.dim).child("r starts over with what you skipped · /herdr-sweep closes the finished ones · esc closes"));
  }

  render() {
    const t = theme();
    const o = { t, need: t.blocked ?? t.ansi1, work: t.working ?? t.ansi3, done: t.done ?? t.ansi2, fg: t.foreground, muted: t.muted, dim: t.dim,
      raised: t.raised ?? t.hover, hover: t.hover ?? t.raised, line: t.border };
    const now = Date.now();
    const r = this.current();
    const n = this.queue?.length ?? 0;
    const p = this.pending();
    const say = { next: "↑ skip", prev: "↓ back", left: "← snooze to tomorrow", right: "→ done for today" };
    const head = !this.queue
      ? `Loading ${this.round.done} of ${this.round.of || agents().length} sessions…`
      : `${Math.min(this.pos + 1, n)} / ${n}${this.added ? ` · +${this.added} new` : ""}`;

    return v_flex()
      .id("deck")
      .track_focus(this.handle)
      .w_full()
      .h_full()
      .min_h(0)
      .p(20)
      .gap(12)
      .bg(t.popover)
      .text_size(13)
      .on_key_down((e, cx) => {
        if (this.key(e)) cx.stop_propagation();
        cx.notify();
      })
      .on_scroll_wheel((e) => this.wheel(e))
      .on_window_mouse_move((e, cx) => {
        if (!this.drag) return;
        if (e.pressed_button !== "left") return (this.drag = null), cx.notify();
        this.drag.dx = e.position.x - this.drag.x0;
        this.drag.dy = e.position.y - this.drag.y0;
        cx.notify();
      })
      .on_mouse_up("left", (_e, cx) => {
        const d = this.drag;
        this.drag = null;
        const m = d && swipeOf(d.dx, d.dy, DRAG);
        if (m) this.gesture(m);
        cx.notify();
      })
      .child(
        h_flex().flex_none().gap(10).items_center()
          .child(div().font_semibold().text_color(o.fg).child("Deck"))
          .child(div().text_size(12).text_color(o.dim).child(head))
          .child(div().flex_1())
          .when(Boolean(p.m), (el) => el.child(div().text_size(12.5).font_semibold().text_color(o.fg).child(say[p.m]))),
      )
      .child(!this.queue
        ? div().flex_1().text_color(o.dim).child("Reading every session once to rank them…")
        : r ? this.card(o, r, now) : this.endCard(o))
      .when(Boolean(this.noting), (el) =>
        el.child(h_flex().h(36).flex_none().px(14).rounded(9).bg(t.input ?? t.background).child(Input.new(this.note).flex_1().h_full().text_color(o.fg))))
      .child(div().flex_none().truncate().text_size(11.5).text_color(o.dim).child(this.noting
        ? "⏎ save note · esc cancel"
        : "a-e answer · ⏎ open · ↓/space/swipe up skip · ↑ back · ←/swipe left snooze (⇧← week) · →/swipe right done · n note · 1-4 prio · x close · r restart"));
  }
}
