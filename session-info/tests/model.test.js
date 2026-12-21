import test from "node:test";
import assert from "node:assert/strict";
import { hostLine, ago, span, when, tokens, priceFor, cost, totals, contextShare, warnings, machineOf, tilde, splitPath, ranked, agentTypes, planLine, limitsLine, clip, todoItems, tabName, prioView, isShut, textSizes } from "../mods/session-info/model.js";

const PRICES = { "claude-opus-5": { input: 5, cache_write_5m: 6.25, cache_write_1h: 10, cache_read: 0.5, output: 25 },
  "claude-opus-5-5": { input: 4, cache_write_5m: 5, cache_write_1h: 8, cache_read: 0.2, output: 20 } };

test("ago and span", () => {
  assert.equal(ago(0, 1000), "");
  assert.equal(ago(1000, 46000), "45s");
  assert.equal(ago(1, 3 * 3600e3), "3h");
  assert.equal(ago(1, 3 * 86400e3), "3d");
  assert.equal(span(65 * 60e3), "1h 05m");
  assert.equal(span(26 * 3600e3), "1d 2h");
});

test("when shows the day only for other days", () => {
  const t = new Date(2026, 11, 16, 18, 47).getTime();
  assert.equal(when(t, new Date(2026, 11, 16, 23, 0).getTime()), "18:47");
  assert.equal(when(t, new Date(2026, 11, 17, 9, 0).getTime()), "2026-12-16 18:47");
});

test("tokens", () => {
  assert.equal(tokens(999), "999");
  assert.equal(tokens(1234), "1.2k");
  assert.equal(tokens(203011), "203k");
  assert.equal(tokens(4853611), "4.9M");
});

test("priceFor takes the longest matching prefix and drops [1m]", () => {
  assert.equal(priceFor("claude-opus-5-5[1m]", PRICES).input, 4);
  assert.equal(priceFor("claude-opus-5-20260101", PRICES).input, 5);
  assert.equal(priceFor("gpt-x", PRICES), null);
});

test("cost sums every token kind and flags unknown models", () => {
  const usage = { "claude-opus-5-5": { input: 1e6, cache_write_5m: 0, cache_write_1h: 1e6, cache_read: 1e6, output: 1e6 } };
  assert.deepEqual(cost(usage, PRICES), { total: 4 + 8 + 0.2 + 20, known: true });
  assert.equal(cost({ ...usage, "?": usage["claude-opus-5-5"] }, PRICES).known, false);
  assert.deepEqual(totals(usage), { input: 1e6, cache_write: 1e6, cache_read: 1e6, output: 1e6 });
});

test("contextShare uses the budget for Claude and the window for Codex", () => {
  assert.equal(contextShare({ app: "claude-code", context_tokens: 300000 }, 500000).share, 0.6);
  assert.equal(contextShare({ app: "codex", context_tokens: 100, context_window: 400 }, 500000).share, 0.25);
  assert.equal(contextShare({ app: "antigravity" }, 500000), null);
});

test("warnings: bypass, context, dirty main checkout, hooks", () => {
  const w = warnings({ app: "claude-code", permission: "bypassPermissions", context_tokens: 420000, hook_errors: 2,
    git: { worktree: false, branch: "main", dirty: 3 } }, 500000);
  assert.deepEqual(w.map((x) => x.level), ["error", "error", "warn", "warn"]);
  assert.match(w[1].text, /84%/);
  assert.deepEqual(warnings({ app: "claude-code", permission: "default", context_tokens: 1000, git: { worktree: true, branch: "feat/1-x", dirty: 3 } }, 500000), []);
});

test("paths and machines", () => {
  assert.equal(machineOf("box/t6k"), "box");
  assert.equal(machineOf("t1z6"), null);
  assert.equal(tilde("/home/u/x", "/home/u"), "~/x");
  assert.equal(tilde("/home/uu/x", "/home/u"), "/home/uu/x");
  assert.deepEqual(splitPath("/r/src/x/a.py", "/r"), { name: "a.py", dir: "src/x" });
  assert.deepEqual(splitPath("/elsewhere/b.md", "/r"), { name: "b.md", dir: "/elsewhere" });
});

test("ranked skills and agent types", () => {
  assert.deepEqual(ranked({ b: 1, a: 1, c: 3 }), [["c", 3], ["a", 1], ["b", 1]]);
  assert.deepEqual(agentTypes([{ type: "reviewer" }, { type: "coder" }, { type: "reviewer" }]), [["reviewer", 2], ["coder", 1]]);
});

test("account and limit lines", () => {
  assert.equal(planLine({ org: "Org ", plan: "Ultra", billing: "stripe_subscription" }), "Org · Ultra · subscription");
  assert.equal(limitsLine({ primary: { used: 19, window_min: 300 }, secondary: { used: 12.4, window_min: 10080 } }), "19% of 5h · 12% of 7d");
});

test("clip cuts at a word boundary", () => {
  assert.equal(clip("one two three four", 11), "one two…");
  assert.equal(clip("short", 10), "short");
});

test("todoItems prefers the agent's list, else TL;DR subtasks", () => {
  assert.deepEqual(todoItems({ todos: [{ text: "x", status: "completed" }] }), [{ text: "x", done: true, active: false }]);
  assert.deepEqual(todoItems({ tldr: { subtasks: "- helper: done\n- **UI**: in progress" } }),
    [{ text: "helper: done", done: true, active: false }, { text: "UI: in progress", done: false, active: true }]);
  assert.deepEqual(todoItems({}), []);
});

test("hostLine names the host and marks this computer", () => {
  assert.equal(hostLine("ws", null), "ws (this computer)");
  assert.equal(hostLine("lukasz-ws", "lukasz-ws"), "lukasz-ws");
  assert.equal(hostLine("gpu01", "box"), "gpu01 (herdr: box)");
  assert.equal(hostLine(null, "box"), "box");
});

test("tabName renames only tabs nobody else named, and only on a change", () => {
  const tab = (name, named) => ({ id: "tb1", name, named });
  assert.equal(tabName(tab("2", false), "Fix login", {}), "Fix login");
  assert.equal(tabName(tab("Fix login", true), "Fix login flow", { tb1: "Fix login" }), "Fix login flow");
  assert.equal(tabName(tab("my name", true), "Fix login", { tb1: "Fix login" }), null);
  assert.equal(tabName(tab("my name", true), "Fix login", {}), null);
  assert.equal(tabName(tab("Fix login", true), "Fix login", { tb1: "Fix login" }), null);
  assert.equal(tabName(tab("2", false), "", {}), null);
  assert.equal(tabName(tab("2", false), null, {}), null);
  assert.equal(tabName(tab("claude:ai-tax", true), "Issue #1497", {}), "Issue #1497");
  assert.equal(tabName(tab("claude · AI TAX", true), "Issue #1497", {}), "Issue #1497");
  assert.equal(tabName(tab("agy:data_stack", true), "Plan", {}), "Plan");
  assert.equal(tabName(tab("fix: login", true), "Plan", {}), null);
  assert.equal(tabName(tab("#22 archive fixes", true), "Plan", {}), null);
  assert.equal(tabName(tab("2", false), "  A   very long session title that goes on and on  ", {}), "A very long session title that goes on…");
});

test("prioView shows level, goal, source and reason", () => {
  const v = prioView({ prio: "2", "prio.src": "auto", "prio.reason": "ACL draft", cel: "Q4-1" });
  assert.deepEqual(v, { level: 2, title: "P2 Should", note: "goal Q4-1 · rated by model", reason: "ACL draft" });
});

test("prioView drops the model's reason once the priority is set by hand", () => {
  assert.equal(prioView({ prio: "1", "prio.src": "manual", "prio.reason": "old" }).reason, "");
  assert.equal(prioView({ prio: "1", "prio.src": "manual", "prio.reason": "old", "prio.why": "deadline" }).reason, "deadline");
});

test("prioView without a valid priority says so", () => {
  for (const l of [undefined, {}, { prio: "0" }, { prio: "9" }, { prio: "x" }]) assert.equal(prioView(l).level, null);
});

test("isShut: reference sections start closed, a stored choice wins", () => {
  assert.equal(isShut({}, "account"), true);
  assert.equal(isShut({ account: false }, "account"), false);
  assert.equal(isShut({}, "tldr"), false);
  assert.equal(isShut({ tldr: true }, "tldr"), true);
});

test("textSizes scales from the body size and ignores bad values", () => {
  assert.deepEqual(textSizes(16), { body: 16, small: 14.5, title: 18, label: 88 });
  for (const bad of [undefined, 0, -3, "x"]) assert.equal(textSizes(bad).body, 14);
});
