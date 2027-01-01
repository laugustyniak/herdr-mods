// Session Info: what the focused agent session is. Where it runs, what it was asked and
// when, who it runs as, its model, context and cost, its git state, what it changed and
// what is still running. The words come from the session's transcript, read on the
// session's machine by session_info.py (sent with `python3 -c`); this file only draws.

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, focused, panes, terminals, openOverlay, layout, spaces, run, exec, hc, theme, props, checking, notify, readTextFile, appHome, home, window as win } from "herdr";
import {
  ago, span, when, tokens, cost, totals, contextShare, warnings, machineOf, tilde, splitPath, ranked, agentTypes,
  planLine, limitsLine, clip, plain, todoItems, hostLine, isBypass, tabName, prioView, isShut, textSizes,
  APPS, DEFAULT_BUDGET, WARN_AT,
} from "./model.js";

const MOD = "session-info";
const POLL_MS = 5000;
const SWEEP_MS = 30000;
const PR_TTL_MS = 90000;
const ARM_MS = 5000;

// Whether this copy is on screen: closed panels stay alive, and polling them is waste.
function has(node) {
  return node?.content?.mod === MOD || (node?.children ?? []).some(has);
}
function showing(node) {
  if (node?.content?.mod === MOD) return true;
  return (node?.children ?? []).some((c) => !c.hidden && (node.type !== "stack" || node.active === c.id) && showing(c));
}
const visible = () => props()?.overlay || panes().some((p) => p.mod === MOD) || !has(layout()) || showing(layout());

// The agent to describe: the focused terminal when it runs one, else the agent an agent
// block shows, else the agent marked focused.
// props.address pins a copy to one agent instead.
function target() {
  const f = focused();
  const list = agents();
  const pin = props()?.address;
  if (pin) return list.find((a) => a.address === pin) ?? { address: pin, app: null, status: null };
  return list.find((a) => a.address === f?.terminal) ?? list.find((a) => a.address === f?.agent) ?? list.find((a) => a.focused) ?? null;
}

// The agent whose session names each tab: the first one in pane order.
function leaders() {
  const seen = new Set();
  return agents().filter((a) => a.pane && a.tab && !seen.has(a.tab) && seen.add(a.tab));
}

export default class SessionInfo extends View {
  init(_props, cx) {
    this.address = null;
    this.info = null;
    this.live = null; // hc get: status, foreground
    this.error = null;
    this.seq = 0; // the newest request; older answers are dropped
    this.loading = false;
    this.raw = null; // the last helper output, to skip redraws when nothing changed
    this.pr = {}; // "owner/repo#branch" -> { at, pr }
    try { this.closed = JSON.parse(localStorage.getItem("closed") || "{}") ?? {}; } catch { this.closed = {}; }
    try { this.named = JSON.parse(localStorage.getItem("tabNames") || "{}") ?? {}; } catch { this.named = {}; } // tab id -> the name we set
    this.budget = Number(props()?.contextBudget) || DEFAULT_BUDGET;
    this.size = textSizes(props()?.textSize);
    this.lineHeight = Number(props()?.lineHeight) || 1.5;
    this.prices = {};
    this.src = null;
    if (checking()) return;
    cx.spawn(async (cx) => {
      const dir = `${appHome()}/mods/${MOD}`;
      try {
        this.src = await readTextFile(`${dir}/session_info.py`);
        if (!this.src) throw new Error(`${dir}/session_info.py is missing`);
      } catch (e) {
        this.error = String(e?.message ?? e);
        cx.notify();
        return;
      }
      try { this.prices = JSON.parse((await readTextFile(`${dir}/prices.json`)) || "{}").models ?? {}; } catch { this.prices = {}; }
      this.refresh(cx);
      this.sweep(cx);
    });
    cx.timer.every(POLL_MS, (cx) => {
      if (win()?.visible === false || !visible()) return;
      this.refresh(cx);
    });
    // Tab names follow every session's title, also with this panel hidden.
    cx.timer.every(SWEEP_MS, (cx) => {
      if (win()?.visible === false) return;
      this.sweep(cx);
    });
  }

  refresh(cx) {
    const a = target();
    if (!a) return;
    if (a.address !== this.address) this.retarget(a.address);
    if (!this.src || this.loading) return;
    const address = a.address;
    const seq = ++this.seq;
    this.loading = true;
    cx.spawn(async (cx) => {
      let changed = false;
      try {
        const { g, r } = await this.read(address, a.app);
        if (seq !== this.seq) return; // focus moved on, or a newer request started
        if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || `exit ${r.code}`);
        const out = JSON.parse(r.stdout);
        if (out.error) throw new Error(out.error);
        const msg = JSON.stringify(g?.status ?? null);
        const same = r.stdout.replace(/"now": \d+/, ""); // the helper's clock changes on every call
        changed = same !== this.raw || msg !== this.rawStatus || Boolean(this.error) || Date.now() - (this.drawnAt ?? 0) > 60000;
        if (changed) this.drawnAt = Date.now(); // relative times ("3m ago") still move once a minute
        this.raw = same;
        this.rawStatus = msg;
        this.info = out;
        this.live = g;
        this.error = null;
        this.fetchPr(out.git, cx);
        if (!props()?.address && leaders().some((l) => l.address === address)) this.nameTab(a.tab, out.title);
      } catch (e) {
        if (seq === this.seq) { this.error = String(e?.message ?? e); changed = true; }
      } finally {
        if (seq === this.seq) this.loading = false;
        if (changed) cx.notify();
      }
    });
  }

  // One agent's terminal (hc get) and the helper's answer for its session, run on its machine.
  async read(address, app) {
    const g = await hc(["get", address, "--json"]).then((r) => (r.code === 0 ? JSON.parse(r.stdout) : null)).catch(() => null);
    const fg = g?.foreground ?? {};
    const r = await exec("python3", ["-c", this.src, "--app", g?.status?.app ?? app ?? "", "--pid", String(fg.pid ?? 0), "--cwd", fg.cwd ?? g?.cwd ?? "",
      "--argv", JSON.stringify(fg.argv ?? [])], { on: machineOf(address), timeout: 30000 });
    return { g, r };
  }

  // Gives a tab its session's title, unless someone else named it (see tabName).
  nameTab(tabId, title) {
    const tab = spaces().flatMap((s) => s.tabs).find((t) => t.id === tabId);
    const name = tab && tabName(tab, title, this.named);
    if (!name) return;
    this.named[tabId] = name;
    localStorage.setItem("tabNames", JSON.stringify(this.named));
    run("tab.rename", { id: tabId, name });
  }

  // Every tab's leading agent, one at a time. A pinned copy leaves this to the others.
  sweep(cx) {
    if (!this.src || this.sweeping || props()?.address) return;
    this.sweeping = true;
    cx.spawn(async () => {
      try {
        for (const a of leaders()) {
          try {
            const { r } = await this.read(a.address, a.app);
            if (r.code === 0) this.nameTab(a.tab, JSON.parse(r.stdout).title);
          } catch { /* that session stays as it is until the next sweep */ }
        }
      } finally {
        this.sweeping = false;
      }
    });
  }

  // The branch's pull request, from the local gh, at most once per PR_TTL_MS per branch.
  fetchPr(git, cx) {
    if (!git?.github || !git.branch) return;
    const key = `${git.github}#${git.branch}`;
    const hit = this.pr[key];
    if (hit && Date.now() - hit.at < PR_TTL_MS) return;
    this.pr[key] = { at: Date.now(), pr: hit?.pr ?? null };
    cx.spawn(async (cx) => {
      const r = await exec("gh", ["pr", "view", git.branch, "--repo", git.github, "--json", "number,state,isDraft,url,reviewDecision,mergeStateStatus,title"], { timeout: 20000 })
        .catch(() => null);
      let pr = null;
      try { pr = r?.code === 0 ? JSON.parse(r.stdout) : null; } catch { pr = null; }
      const was = JSON.stringify(this.pr[key]?.pr ?? null);
      this.pr[key] = { at: Date.now(), pr };
      if (JSON.stringify(pr) !== was) cx.notify();
    });
  }

  // A new session to describe: forget the old one's data; a fetch still running for it is dropped.
  retarget(address) {
    this.seq++;
    this.raw = null;
    this.address = address;
    this.info = null;
    this.live = null;
    this.error = null;
    this.loading = false;
  }

  // A recommendation's letter goes to the agent only on a second click within ARM_MS.
  isArmed(letter) {
    const a = this.armed;
    return Boolean(a && a.address === this.address && a.letter === letter && Date.now() - a.at < ARM_MS);
  }

  pick(letter, cx) {
    if (!this.isArmed(letter)) {
      this.armed = { address: this.address, letter, at: Date.now() };
      cx.notify();
      cx.timer.after(ARM_MS + 50, (cx) => cx.notify());
      return;
    }
    const address = this.address;
    this.armed = null;
    cx.notify();
    // hc send refuses while the agent shows a dialog, so a letter never answers a permission prompt.
    hc(["send", address, letter]).then((r) => notify({
      title: r.code === 0 ? `Sent "${letter}" to ${address}` : `Not sent to ${address}`,
      body: r.code === 0 ? undefined : clip((r.stderr || r.stdout || "").trim(), 200),
      level: r.code === 0 ? "success" : "error", timeout: 3000,
    })).catch((e) => notify({ title: `Not sent to ${address}`, body: String(e?.message ?? e), level: "error", timeout: 3000 }));
  }

  copy(text, what) {
    exec("sh", ["-c", 'printf %s "$1" | (wl-copy || xclip -selection clipboard || pbcopy) >/dev/null 2>&1', "sh", text])
      .then((r) => notify({ title: r.code === 0 ? `Copied ${what}` : "Copy failed", body: r.code === 0 ? clip(text, 120) : "needs wl-copy, xclip or pbcopy", level: r.code === 0 ? "success" : "error", timeout: 2500 }))
      .catch(() => {});
  }

  open(url) {
    exec(win()?.platform === "macos" ? "open" : "xdg-open", [url]).catch(() => {});
  }

  toggle(id, cx) {
    this.closed[id] = !isShut(this.closed, id);
    localStorage.setItem("closed", JSON.stringify(this.closed));
    cx.notify();
  }

  render(cx) {
    const t = theme();
    const a = target();
    if ((a?.address ?? null) !== this.address) {
      this.retarget(a?.address ?? null);
      if (!checking() && cx?.spawn) this.refresh(cx);
    }
    const root = v_flex().id("si-root").size_full().bg(t.chrome ?? t.surface).text_size(this.size.body).line_height(this.lineHeight).text_color(t.foreground);
    if (!a) return root.p(14).child(div().text_color(t.muted).child("No agent focused. Focus a Claude Code, Codex or Antigravity terminal."));
    const body = v_flex().id("si-scroll").flex_1().min_h(0).overflow_y_scrollbar().px(12).pb(14).gap(3);
    body.child(this.header(t, a));
    body.child(this.priority(t, a));
    const info = this.info;
    if (!info) {
      body.child(div().py(10).text_color(this.error ? t.blocked : t.muted).whitespace_normal()
        .child(this.error ? `Could not read the session: ${this.error}` : "Reading the session…"));
      return root.child(body);
    }
    const now = info.now ? Math.max(info.now, Date.now()) : Date.now();
    for (const w of warnings(info, this.budget)) {
      // Font colour only: a filled banner shouts louder than a warning should.
      body.child(h_flex().mt(4).gap(6).items_start()
        .child(div().flex_none().text_color(w.level === "error" ? t.blocked : t.working).child("!"))
        .child(div().flex_1().min_w(0).whitespace_normal().text_color(w.level === "error" ? t.blocked : t.working).child(w.text)));
    }
    // What needs a decision now, then what the agent is doing, then where; reference data last.
    body.children([
      this.tldrSection(t, info, now), this.messagesSection(t, info, now), this.runningSection(t, info, now),
      this.todoSection(t, info), this.gitSection(t, info), this.filesSection(t, info), this.modelSection(t, info),
      this.timeSection(t, info, now), this.toolsSection(t, info), this.accountSection(t, info), this.idSection(t, info),
    ].filter(Boolean));
    if (this.error) body.child(div().mt(8).text_color(t.dim).whitespace_normal().child(`Last refresh failed: ${clip(this.error, 160)}`));
    return root.child(body);
  }

  // --- pieces -------------------------------------------------------------------

  header(t, a) {
    const status = this.live?.status?.state ?? a.status;
    const color = { working: t.working, blocked: t.blocked, done: t.done, idle: t.idle }[status] ?? t.unknown ?? t.dim;
    const title = this.info?.title || a.title || a.tab_name || a.address;
    const msg = this.live?.status?.msg;
    const git = this.info?.git;
    return v_flex().pt(12).pb(6).gap(3)
      .child(h_flex().gap(6).items_center()
        .child(div().w(8).h(8).rounded(4).bg(color).flex_none())
        .child(div().flex_1().min_w(0).font_semibold().text_size(this.size.title).truncate().child(title).tooltip(title)))
      .child(div().text_color(t.muted).text_size(this.size.small).truncate()
        .child([APPS[this.info?.app ?? a.app] ?? a.app ?? "terminal", status, a.address].filter(Boolean).join(" · ")))
      .when(Boolean(git), (el) => el.child(div().text_color(t.muted).text_size(this.size.small).truncate()
        .child([git.repo, git.branch ?? "(detached)"].filter(Boolean).join(" · "))))
      .when(Boolean(msg), (el) => el.child(div().text_color(t.muted).text_size(this.size.small).whitespace_normal().child(clip(msg, 140))));
  }

  // The session's priority (labels written by herdr-prio, live). A click opens the Agents list's menu.
  priority(t, a) {
    const p = prioView(terminals().find((x) => x.address === a.address)?.labels);
    const color = { 1: t.ansi1, 2: t.ansi3, 3: t.ansi4 }[p.level] ?? t.muted; // as in the Agents list
    return v_flex().id("si-prio").pb(4).cursor_pointer().tooltip("Set priority")
      .on_click(() => openOverlay({ mod: "my-agents", kind: "popup", width: 230, height: 200, props: { menu: "prio", addr: a.address } }))
      .child(h_flex().gap(6).items_center()
        .child(div().flex_none().font_semibold().text_color(color).child(p.title))
        .child(div().flex_1().min_w(0).truncate().text_size(this.size.small).text_color(t.muted).child(p.note)))
      .when(Boolean(p.reason), (el) => el.child(div().whitespace_normal().text_size(this.size.small).text_color(t.muted).child(p.reason)));
  }

  section(t, id, title, right, rows) {
    rows = rows.filter(Boolean);
    if (!rows.length) return null;
    const shut = isShut(this.closed, id);
    const head = h_flex().id(`si-h-${id}`).mt(12).py(3).gap(6).items_center().cursor_pointer()
      .hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => this.toggle(id, cx))
      .child(div().text_color(t.dim).text_size(this.size.small).child(shut ? "▸" : "▾"))
      .child(div().font_semibold().text_size(this.size.small).text_color(t.muted).child(title.toUpperCase()))
      .child(div().flex_1().h(1).bg(t.border))
      .when(Boolean(right), (el) => el.child(div().text_size(this.size.small).text_color(t.muted).child(right)));
    const box = v_flex().child(head);
    if (!shut) box.child(v_flex().gap(6).pt(2).children(rows));
    return box;
  }

  kv(t, label, value, opts = {}) {
    if (value == null || value === "") return null;
    const v = div().flex_1().min_w(0).whitespace_normal().text_color(opts.color ?? t.foreground).child(String(value));
    if (opts.tip) v.tooltip(opts.tip);
    return h_flex().gap(8).items_start()
      .child(div().w(this.size.label).flex_none().text_color(t.muted).child(label))
      .child(opts.id ? v.id(opts.id).cursor_pointer().hover((s) => s.text_color(t.accent)).on_click(opts.click) : v);
  }

  quote(t, msg, label, now) {
    if (!msg?.text) return null;
    return v_flex().gap(1)
      .child(h_flex().gap(6).text_size(this.size.small).text_color(t.muted).child(div().child(label)).child(div().child(`${when(msg.ts, now)} · ${ago(msg.ts, now)} ago`)))
      .child(div().id(`si-q-${label}`).whitespace_normal().text_color(t.foreground).child(clip(plain(msg.text), 260)).tooltip(clip(msg.text, 1500)));
  }

  messagesSection(t, info, now) {
    const last = [
      { msg: info.last_agent, label: "Last from agent" },
      ![info.first?.text, info.goal?.text].includes(info.last_user?.text) && { msg: info.last_user, label: "Last from you" },
    ].filter((m) => m?.msg).sort((a, b) => (b.msg.ts ?? 0) - (a.msg.ts ?? 0));
    return this.section(t, "messages", "Messages", "", [
      info.transcript_guess ? div().text_color(t.working).whitespace_normal().child("Transcript matched by folder only: another Codex session here may be the one shown.") : null,
      ...last.map((m) => this.quote(t, m.msg, m.label, now)),
      info.goal && info.goal.text !== info.first?.text ? this.quote(t, info.goal, "Goal", now) : null,
      this.quote(t, info.first, "First ask", now),
      !info.transcript && info.app === "antigravity" ? div().text_color(t.muted).whitespace_normal().child("Antigravity keeps its conversation in protobufs; only status and account are shown.") : null,
      !info.transcript && info.app !== "antigravity" ? div().text_color(t.muted).whitespace_normal().child("No transcript found for this process.") : null,
    ]);
  }

  // Background tasks still going.
  runningSection(t, info, now) {
    const bg = info.background ?? [];
    return this.section(t, "running", "Running", String(bg.length), bg.map((b, i) => h_flex().id(`si-bg-${i}`).gap(6).items_start()
      .child(div().flex_1().min_w(0).whitespace_normal().child(`${b.kind}: ${b.desc ?? ""}`))
      .child(div().flex_none().text_color(t.muted).child(ago(b.ts, now)))));
  }

  tldrSection(t, info, now) {
    const d = info.tldr ?? {};
    const recs = (Array.isArray(d.recs) ? d.recs : []).filter((r) => r.text);
    const rows = [
      this.kv(t, "State", plain(d.state)),
      this.kv(t, "Goal", clip(plain(d.goal), 200)),
      this.kv(t, "Waiting", plain(d.waiting), { color: d.waiting && !/^nic\b|^nothing/i.test(d.waiting) ? t.blocked : t.foreground }),
      ...recs.map((r, i) => {
        const armed = this.isArmed(r.letter);
        const row = h_flex().id(`si-rec-${i}`).gap(6).items_start().rounded(4)
          .child(div().w(18).flex_none().font_semibold().text_color(armed || r.best ? t.accent : t.muted).child(r.letter ? `${r.letter})` : "•"))
          .child(div().flex_1().min_w(0).whitespace_normal().text_color(r.best ? t.foreground : t.muted).child(plain(r.text)))
          .when(armed, (el) => el.child(div().flex_none().text_color(t.accent).child("send?")));
        return r.letter ? row.cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => this.pick(r.letter, cx))
          .tooltip(`Click twice to send "${r.letter}" to the agent`) : row;
      }),
      info.away?.text && (info.away.ts ?? 0) > (info.last_user?.ts ?? 0) ? this.quote(t, info.away, "Recap", now) : null,
    ];
    return this.section(t, "tldr", "TL;DR", "", rows);
  }

  modelSection(t, info) {
    const c = contextShare(info, this.budget);
    return this.section(t, "model", "Model", "", [
      this.kv(t, "Model", info.model),
      this.kv(t, "Effort", info.effort),
      c ? this.contextBar(t, c) : null,
      this.kv(t, "Compacted", info.compactions ? `${info.compactions}×` : null),
      this.kv(t, "Permission", info.permission, { color: isBypass(info) ? t.blocked : t.foreground }),
    ]);
  }

  contextBar(t, c) {
    const pct = Math.min(1, c.share);
    const color = c.share >= 0.8 ? t.blocked : c.share >= WARN_AT ? t.working : t.muted; // the number, not the bar
    return v_flex().gap(2)
      .child(h_flex().justify_between().text_color(t.muted).text_size(this.size.small)
        .child(div().child("Context")).child(div().text_color(color).child(`${tokens(c.used)} / ${tokens(c.of)} · ${Math.round(c.share * 100)}%`)))
      .child(div().w_full().h(4).rounded(2).bg(t.border).child(div().h(4).rounded(2).bg(t.accent).w(`${Math.max(1, Math.round(pct * 100))}%`)));
  }

  accountSection(t, info) {
    const acc = info.account;
    if (!acc) return null;
    return this.section(t, "account", "Account", APPS[info.app] ?? "", [
      this.kv(t, "Email", acc.email),
      this.kv(t, "Plan", planLine(acc)),
      this.kv(t, "Config", acc.config_dir, { color: t.muted }),
      this.kv(t, "Limits", limitsLine(info.limits)),
    ]);
  }

  gitSection(t, info) {
    const g = info.git;
    const machine = machineOf(this.address);
    const place = [
      this.kv(t, "Folder", tilde(info.cwd, home()), { color: t.muted }),
      this.kv(t, "Host", hostLine(info.host, machine), { color: t.muted }),
    ];
    if (!g) return this.section(t, "git", "Where", "no git", place);
    const pr = this.pr[`${g.github}#${g.branch}`]?.pr;
    const prText = pr ? `#${pr.number} ${pr.isDraft ? "draft" : pr.state.toLowerCase()}${pr.reviewDecision ? ` · ${pr.reviewDecision.toLowerCase().replace(/_/g, " ")}` : ""}${pr.mergeStateStatus && pr.state === "OPEN" ? ` · ${pr.mergeStateStatus.toLowerCase()}` : ""}` : null;
    const sync = g.ahead == null ? "no upstream" : `↑${g.ahead} ↓${g.behind}`;
    return this.section(t, "git", "Where", g.worktree ? "worktree" : "main checkout", [
      this.kv(t, "Repo", g.repo),
      this.kv(t, "Branch", g.branch ?? "(detached)", { color: !g.worktree && ["main", "master", "develop"].includes(g.branch) ? t.working : t.foreground }),
      this.kv(t, "Changes", `${g.dirty ?? "?"} uncommitted · ${sync}`),
      prText ? this.kv(t, "PR", prText, { id: "si-pr", click: () => this.open(pr.url), tip: pr.title, color: pr.state === "OPEN" ? t.done : t.muted }) : null,
      g.issue && g.github ? this.kv(t, "Issue", `#${g.issue}`, { id: "si-issue", click: () => this.open(`https://github.com/${g.github}/issues/${g.issue}`), tip: `${g.github}#${g.issue}` }) : null,
      ...place,
    ]);
  }

  timeSection(t, info, now) {
    if (!info.first_ts) return null;
    const c = cost(info.usage, this.prices);
    const tot = totals(info.usage);
    const cu = info.codex_usage;
    return this.section(t, "time", "Time & cost", "", [
      this.kv(t, "Started", `${when(info.first_ts, now)} · ${span(now - info.first_ts)} ago`),
      this.kv(t, "Turns", info.user_turns != null ? `${info.user_turns} from you · ${info.tools ?? 0} tool calls` : null),
      this.kv(t, "Idle", info.last_ts ? `${ago(info.last_ts, now)} since last entry` : null),
      info.usage ? this.kv(t, "Tokens", `in ${tokens(tot.input)} · out ${tokens(tot.output)} · cache ${tokens(tot.cache_read)} read, ${tokens(tot.cache_write)} write`) : null,
      cu ? this.kv(t, "Tokens", `in ${tokens(cu.input_tokens)} (${tokens(cu.cached_input_tokens)} cached) · out ${tokens(cu.output_tokens)}`) : null,
      info.usage ? this.kv(t, "Cost", `$${c.total.toFixed(2)}${c.known ? "" : "+"}`, { tip: "API-equivalent price of the main thread, subagents not included. A subscription does not pay this." }) : null,
    ]);
  }

  toolsSection(t, info) {
    if (!info.transcript) return null;
    const skills = ranked(info.skills);
    const types = agentTypes(info.agents);
    const rows = [
      this.kv(t, "Skills", skills.length ? skills.map(([n, k]) => (k > 1 ? `${n} ×${k}` : n)).join(", ") : "none used",
        { tip: info.skills_available != null ? `${info.skills_available} available` : undefined }),
      this.kv(t, "Subagents", types.length ? `${info.agents_total}: ${types.map(([n, k]) => (k > 1 ? `${n} ×${k}` : n)).join(", ")}` : "none",
        { tip: info.agents_available ? `${info.agents_available} types available` : undefined }),
      info.mcp?.length ? this.kv(t, "MCP", `${info.mcp.length} servers`, { tip: info.mcp.join("\n") }) : null,
      info.hook_error ? this.kv(t, "Hook error", clip(info.hook_error, 200), { color: t.blocked }) : null,
    ];
    const right = [skills.length && `${skills.length} skills`, info.agents_total && `${info.agents_total} agents`].filter(Boolean).join(" · ");
    return this.section(t, "tools", "Skills & agents", right, rows);
  }

  filesSection(t, info) {
    const files = info.files ?? [];
    if (!files.length) return null;
    const top = info.git?.top;
    return this.section(t, "files", "Files changed", String(info.files_total), files.slice(0, 15).map((f, i) => {
      const p = splitPath(f, top);
      return h_flex().id(`si-f-${i}`).gap(6).cursor_pointer().hover((s) => s.bg(t.hover)).rounded(4)
        .on_click(() => this.copy(f, "path")).tooltip(`${f}\nClick to copy the path`)
        .child(div().flex_none().child(p.name))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(tilde(p.dir, home())));
    }).concat(files.length > 15 ? [div().text_color(t.dim).child(`+${files.length - 15} more`)] : []));
  }

  todoSection(t, info) {
    const items = todoItems(info);
    if (!items.length) return null;
    const done = items.filter((x) => x.done).length;
    return this.section(t, "todo", "Todo", `${done}/${items.length}`, items.map((x) => h_flex().gap(6).items_start()
      .child(div().w(14).flex_none().text_color(x.done ? t.done : x.active ? t.working : t.dim).child(x.done ? "✓" : x.active ? "▸" : "○"))
      .child(div().flex_1().min_w(0).whitespace_normal().text_color(x.done ? t.muted : t.foreground).child(clip(x.text, 160)))));
  }

  idSection(t, info) {
    if (!info.session_id && !info.resume) return null;
    return this.section(t, "id", "Resume", "", [
      this.kv(t, "Session", info.session_id, { color: t.muted, id: "si-sid", click: () => this.copy(info.session_id, "session id"), tip: "Click to copy" }),
      info.resume ? h_flex().id("si-resume").mt(2).px(8).py(5).rounded(6).bg(t.raised ?? t.hover).cursor_pointer()
        .hover((s) => s.bg(t.selected ?? t.hover))
        .on_click(() => this.copy(info.resume, "resume command")).tooltip(info.resume)
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(info.resume))
        .child(div().flex_none().text_color(t.accent).child("copy")) : null,
    ]);
  }
}
