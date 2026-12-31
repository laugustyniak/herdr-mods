// Session priorities (P1-P4) as terminal labels. The same file lives in
// tabs-follow, my-menu, my-agents, tabs-vertical and feed (mods cannot import from each other):
// change one, copy it to the others. herdr-prio (~/.local/bin) rates sessions with a model; a person
// overrides one here. The label is written first and at once; herdr-prio then
// reports the override to Langfuse in the background, and if that fails the next
// herdr-prio run sends it instead.

import { hc, exec, notify, terminals, panes, spaces, focused } from "herdr";

export const LEVELS = [
  [1, "Must"],
  [2, "Should"],
  [3, "Active, not today"],
  [4, "Unrelated"],
];

// Not the status colors (working/blocked/done): a tab shows both at once.
export function prioColor(t, p) {
  return { 1: t.ansi1, 2: t.ansi3, 3: t.ansi4, 4: t.dim }[p] ?? t.dim;
}

// The priority on a terminal's labels, as a number, or null.
export function prioOf(term) {
  const p = Number(term?.labels?.prio);
  return p >= 1 && p <= 4 ? p : null;
}

// The most important priority among the agents in each tab: Map tab id -> 1..4.
export function tabPriorities() {
  const byAddr = new Map(terminals().map((t) => [t.address, prioOf(t)]));
  const out = new Map();
  for (const pane of panes()) {
    const p = pane.terminal && byAddr.get(pane.terminal);
    if (p && (!out.has(pane.tab) || p < out.get(pane.tab))) out.set(pane.tab, p);
  }
  return out;
}

// A generated short name per tab (the `short` label herdr-prio writes), taken from
// its most important agent: Map tab id -> name.
export function tabShorts() {
  const byAddr = new Map(terminals().map((t) => [t.address, t]));
  const best = new Map();
  for (const pane of panes()) {
    const t = pane.terminal && byAddr.get(pane.terminal);
    const short = t?.labels?.short;
    if (!short) continue;
    const p = prioOf(t) ?? 9, cur = best.get(pane.tab);
    if (!cur || p < cur.p) best.set(pane.tab, { p, short });
  }
  return new Map([...best].map(([tab, v]) => [tab, v.short]));
}

// Agent terminals in a tab.
export function tabAgents(tabId) {
  const agents = new Set(terminals().filter((t) => t.status).map((t) => t.address));
  return panes().filter((p) => p.tab === tabId && p.terminal && agents.has(p.terminal)).map((p) => p.terminal);
}

// Agent terminals in every tab of a space.
export function spaceAgents(spaceId) {
  const space = spaces().find((s) => s.id === spaceId);
  return (space?.tabs ?? []).flatMap((t) => tabAgents(t.id));
}

// The terminal key commands act on: the focused one (an agent block's agent too).
export function focusedTerminal() {
  const f = focused();
  return f?.shown ?? f?.terminal ?? f?.agent ?? null;
}

export const PRIO = '"$HOME/.local/bin/herdr-prio"';

// Runs herdr-prio through a login zsh: its PATH (uv) and the Langfuse keys.
function herdrPrio(args, timeout = 120000) {
  return exec("zsh", ["-lc", `${PRIO} "$@"`, "herdr-prio", ...args], { timeout });
}

// Rates the sessions with the model now; manual priorities stay (herdr-prio skips them).
export async function rate(addrs) {
  addrs = addrs.filter(Boolean);
  if (!addrs.length) {
    notify({ title: "Priority", body: "No agent sessions here", level: "warning", timeout: 3000 });
    return;
  }
  notify({ title: "Priority", body: `Rating ${addrs.length} session(s)...`, timeout: 3000 });
  const r = await herdrPrio(addrs).catch((e) => ({ code: 1, stdout: "", stderr: String(e) }));
  const line = r.stdout.trim().split("\n").filter(Boolean).join("\n");
  notify(r.code === 0
    ? { title: "Priority (model)", body: line || "unchanged", level: "success", timeout: 6000 }
    : { title: "Priority: rating failed", body: r.stderr.trim().slice(-300), level: "error" });
}

// p: 1..4 sets it by hand; "auto" hands the sessions back to the model and rates them now.
export async function setPrio(addrs, p) {
  addrs = addrs.filter(Boolean);
  if (!addrs.length) {
    notify({ title: "Priority", body: "No agent session here", level: "warning", timeout: 3000 });
    return;
  }
  if (p === "auto") {
    for (const a of addrs) await hc(["label", a, "prio.src=auto", "prio.hash=", "prio.note=", "prio.why=", "prio.override_sent="]);
    await rate(addrs);
    return;
  }
  const failed = [];
  for (const a of addrs) {
    const r = await hc(["label", a, `prio=${p}`, "prio.src=manual"]);
    if (r.code !== 0) failed.push(`${a}: ${r.stderr.trim()}`);
  }
  if (failed.length) notify({ title: "Priority not set", body: failed.join("\n"), level: "error" });
  // Langfuse gets the override; nothing to wait for. One at a time: a bulk set must not start
  // a process per session at once.
  (async () => { for (const a of addrs) await herdrPrio(["--set", a, String(p)]).catch(() => {}); })();
}
