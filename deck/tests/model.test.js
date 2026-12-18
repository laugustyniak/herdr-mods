import test from "node:test";
import assert from "node:assert/strict";
import { ask, draftOf, needOf, tierOf, eligible, rank, reason, merge, risky, swipeOf, wheelStep } from "../mods/deck/model.js";

const TLDR = [
  "Projekt gotowy.",
  "",
  "**Stan:** projekt gotowy, czekam na decyzję",
  "**Czeka (Ty):** czy karta ma wysyłać odpowiedzi do sesji",
  "**Rekomendacje:**",
  "- a (polecane) Załóż issue i zrób etapy 1-3. (~3 h)",
  "- **b** To samo z etapem 4",
  "- c) Najpierw tylko `--label`",
].join("\n");

test("ask reads Czeka, Stan and the lettered options with the recommended one", () => {
  const x = ask(TLDR);
  assert.equal(x.czeka, "czy karta ma wysyłać odpowiedzi do sesji");
  assert.equal(x.stan, "projekt gotowy, czekam na decyzję");
  assert.deepEqual(x.options.map((o) => [o.letter, o.recommended]), [["a", true], ["b", false], ["c", false]]);
  assert.equal(x.options[0].text, "Załóż issue i zrób etapy 1-3. (~3 h)");
  assert.equal(x.options[1].text, "To samo z etapem 4");
});

test("ask reads '(polecane, ~5 min):' as recommended and drops the marker", () => {
  const x = ask("**Rekomendacje:**\n- a (polecane, ~5 min): gh pr merge 3527 --merge\n- b (~30 min): recenzja");
  assert.deepEqual(x.options.map((o) => [o.letter, o.recommended, o.text]), [["a", true, "gh pr merge 3527 --merge"], ["b", false, "(~30 min): recenzja"]]);
});

test("ask takes letters in order and ignores text lines that start like one", () => {
  const x = ask("**Rekomendacje:**\n- a zrób X\n  a potem Y\n  e.g. coś\n- b zrób Z\n- b duplikat");
  assert.deepEqual(x.options.map((o) => [o.letter, o.text]), [["a", "zrób X"], ["b", "zrób Z"]]);
});

test("ask treats Czeka 'nic' and a reply without a TL;DR as nothing waiting", () => {
  assert.equal(ask("**Czeka (Ty):** nic").czeka, null);
  assert.deepEqual(ask("Just text."), { czeka: null, options: [], stan: null });
});

test("draftOf finds unsent text and ignores placeholders", () => {
  assert.equal(draftOf("output\n────\n❯ fix the tests please\n────\n  ? for shortcuts"), "fix the tests please");
  assert.equal(draftOf("output\n❯ \n"), null);
  assert.equal(draftOf('❯ Try "refactor main.js"'), null);
  assert.equal(draftOf("› Ask Codex to do anything"), null);
  assert.equal(draftOf("│ ❯ half typed │"), "half typed");
});

test("needOf: blocked, working, draft, decision, review", () => {
  assert.equal(needOf({ status: "blocked", czeka: "x" }), "blocked");
  assert.equal(needOf({ status: "working", czeka: "x" }), "working");
  assert.equal(needOf({ status: "done", draft: "hi", czeka: "x" }), "draft");
  assert.equal(needOf({ status: "done", czeka: "x" }), "decision");
  assert.equal(needOf({ status: "idle" }), "review");
});

test("tierOf reads 1, '1' and 'T1'; empty is unknown", () => {
  assert.deepEqual([tierOf(1), tierOf("2"), tierOf("T3"), tierOf(""), tierOf(null), tierOf("x")], [1, 2, 3, null, null, null]);
});

test("eligible hides working, done today and snoozed past today", () => {
  const today = "2026-12-18";
  assert.equal(eligible({ status: "working" }, today), false);
  assert.equal(eligible({ status: "done", done: today }, today), false);
  assert.equal(eligible({ status: "done", done: "2026-12-17" }, today), true);
  assert.equal(eligible({ status: "done", snooze: "2026-12-19" }, today), false);
  assert.equal(eligible({ status: "done", snooze: today }, today), true);
});

test("rank: need, then tier, then prio, then the longest wait", () => {
  const rows = [
    { address: "review-t1", status: "done", tier: "1", prio: 1, since: 1 },
    { address: "dec-t2", status: "done", czeka: "x", tier: "2", prio: 1, since: 5 },
    { address: "dec-t1-p2", status: "done", czeka: "x", tier: "1", prio: 2, since: 5 },
    { address: "dec-t1-p1-new", status: "done", czeka: "x", tier: "1", prio: 1, since: 9 },
    { address: "dec-t1-p1-old", status: "done", czeka: "x", tier: "T1", prio: 1, since: 2 },
    { address: "dec-none", status: "done", czeka: "x", since: 1 },
    { address: "blocked", status: "blocked", since: 9 },
    { address: "working", status: "working", czeka: "x" },
  ];
  assert.deepEqual(rank(rows, "2026-12-18").map((r) => r.address),
    ["blocked", "dec-t1-p1-old", "dec-t1-p1-new", "dec-t1-p2", "dec-t2", "dec-none", "review-t1"]);
});

test("reason says why in one line", () => {
  const now = Date.parse("2026-12-18T12:00:00Z");
  assert.equal(reason({ status: "done", czeka: "x", tier: "1", cel: "Q4-2", prio: 1, since: now - 2 * 3600000 }, now),
    "decision · T1 · Q4-2 · P1 · waiting since 2h");
  assert.equal(reason({ status: "idle" }, now), "finished");
});

test("merge keeps the pass in place, puts urgent newcomers right after the card on screen", () => {
  const ranked = [{ address: "new-dec", status: "done", czeka: "x" }, { address: "a" }, { address: "new-rev", status: "done" }, { address: "b" }];
  const { queue, added } = merge(["a", "b", "c"], 0, ranked);
  assert.deepEqual(queue, ["a", "new-dec", "b", "c", "new-rev"]);
  assert.equal(added, 2);
  assert.deepEqual(merge(["a"], 5, [{ address: "x", status: "blocked" }]).queue, ["a", "x"]);
  assert.deepEqual(merge(["a", "b"], 2, [{ address: "x", status: "done" }]).queue, ["a", "b", "x"]);
});

test("risky flags pushes, deploys, merges and deletes, not plain work", () => {
  for (const t of ["gh pr merge 214 --merge", "git push --force", "deploy na prod", "usuń worktree", "rm -rf build", "Tak, wdróż", "wdrożyć na prod", "zapłać fakturę", "wypchnij branch"]) assert.ok(risky(t), t);
  for (const t of ["dopisz test eksportu", "Załóż issue i zrób etapy 1-3", "wait until CI"]) assert.ok(!risky(t), t);
});

test("swipeOf: dominant axis past the threshold, nothing for short or diagonal moves", () => {
  assert.equal(swipeOf(0, -120), "next");
  assert.equal(swipeOf(10, 130), "prev");
  assert.equal(swipeOf(-150, 20), "left");
  assert.equal(swipeOf(140, -30), "right");
  assert.equal(swipeOf(40, 30), null);
  assert.equal(swipeOf(100, 100), null);
});

// Feeds events [dt, event] through wheelStep from t=1000; returns the moves.
function play(events) {
  let state = null, now = 1000;
  const moves = [];
  for (const [dt, e] of events) {
    now += dt;
    const r = wheelStep(state, e, now);
    state = r.state;
    if (r.move) moves.push(r.move);
  }
  return moves;
}
const px = (x, y, touch_phase = "moved") => ({ delta: { x, y }, touch_phase });

test("wheelStep: a mouse-wheel notch (lines and pixels) is one card", () => {
  assert.deepEqual(play([[0, { delta: { x: 0, y: -40 }, delta_lines: { x: 0, y: -1 }, touch_phase: "moved" }]]), ["next"]);
  assert.deepEqual(play([[0, { delta: { x: 0, y: 40 }, delta_lines: { x: 0, y: 1 } }], [30, { delta: { x: 0, y: 40 }, delta_lines: { x: 0, y: 1 } }]]), ["prev", "prev"]);
});

test("wheelStep: a pixel stream past 110 px fires exactly once", () => {
  assert.deepEqual(play([[0, px(0, -30, "started")], [16, px(0, -40)], [16, px(0, -50)], [16, px(0, -60)], [16, px(0, -60)], [16, px(0, 0, "ended")]]), ["next"]);
});

test("wheelStep: momentum within the cooldown does nothing, a new swipe after it does", () => {
  const swipe = (x) => [[0, px(x, 0, "started")], [16, px(x, 0)], [16, px(x, 0)]];
  assert.deepEqual(play([...swipe(-60), [300, px(-60, 0)], [16, px(-60, 0)], [16, px(-60, 0)]]), ["right"]);
  assert.deepEqual(play([...swipe(60), [500, px(60, 0, "started")], [16, px(60, 0)]]), ["left", "left"]);
});

test("wheelStep: a pause over 250 ms starts a new gesture, short and diagonal moves do nothing", () => {
  assert.deepEqual(play([[0, px(0, -60)], [300, px(0, -60)]]), []);
  assert.deepEqual(play([[0, px(80, -80)], [16, px(80, -80)]]), []);
  assert.deepEqual(play([[0, px(0, -50)], [16, px(0, -20, "ended")], [16, px(0, -50, "started")], [16, px(0, -50)]]), []);
});
