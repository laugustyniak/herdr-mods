# Session Info

A right-side panel that describes the focused agent session, so you can switch between many sessions without scrolling back through any of them.

It follows the focused terminal and shows, for Claude Code, Codex and Antigravity:

- **Header**: title, state, address, repo and branch, and what the agent reports it is doing.
- **Priority**: P1-P4 with its level name, quarterly goal, source (model, you, project tier) and reason, from the terminal's `prio` labels. Click to change it (needs the `my-agents` mod for the menu).
- **Warnings**: permissions bypassed, context over 60% of the budget, uncommitted work on `main` in the main checkout, hook errors.
- **TL;DR** of the last reply (`Stan`, `Cel`, `Czeka (Ty)`, `Rekomendacje`) and Claude's recap. Click a recommendation twice to send its letter to the agent (`hc send`, which will not answer a permission dialog).
- **Messages**: the agent's last reply and your last message, newest first, then the goal and the first instruction, all with times.
- **Running**: background tasks still going.
- **Todo**: the agent's list or its TL;DR subtasks.
- **Where**: repo, branch, worktree or main checkout, uncommitted files, ahead/behind, the branch's PR (from `gh`, click to open), the issue from the branch name, working folder (it follows the agent's `cd`) and machine.
- **Files changed** by the agent (click to copy the path).
- **Model**: model, effort, context in use against the budget, compactions, permission mode.
- **Time & cost**: start, duration, your turns, tool calls, idle time, tokens, and the API-equivalent cost of the main thread.
- **Skills & agents**: skills and subagents used (hover for how many are available) and MCP servers.
- **Account**: email, organization, plan and config dir (`~/.claude-*` for Claude, `~/.codex` for Codex, `~/.gemini` for Antigravity), and Codex rate limits. Starts collapsed.
- **Resume**: session id and resume command (click to copy). Starts collapsed.

The panel's title also names the session's tab, so the tab bar tells sessions apart. The focused session's tab follows on every refresh; every other agent's tab follows within 30 s, also while the panel is hidden (not when the mod is out of the layout). A tab someone named keeps its name: only unnamed tabs, tabs still holding the name the panel gave them, and launcher names (`claude:<repo>`, `claude · <space>`, `codex:`, `agy:`) are renamed. Sessions without a title yet (Claude before its first title, Codex, Antigravity) leave their tab alone, and a tab with several agents takes its first agent's title. Claude's title comes from its `ai-title` or a `/rename`.

Antigravity keeps its conversations in protobufs, so for it the panel shows status, account and git only.

## How it works

`session_info.py` reads the session's transcript (Claude Code `~/.claude*/projects/*/<session>.jsonl`, Codex `~/.codex/sessions/**/rollout-*.jsonl`) and prints one JSON object. The mod sends it with `python3 -c` to the machine the session runs on, so remote sessions work, and only draws the result. The helper caches what it has parsed in `~/.cache/herdr-session-info/` and reads only the bytes added since, so a refresh takes about 0.1 s even for a 50 MB transcript. The panel refreshes every 5 s while it is on screen, and asks GitHub for a branch's PR at most every 90 s.

## Settings (block props)

| Prop | Default | What it does |
|---|---|---|
| `contextBudget` | `500000` | tokens that count as 100% of Claude's context (Codex uses its own window) |
| `textSize` | `14` | body text in px at zoom 1; every other size in the panel follows it |
| `lineHeight` | `1.5` | line spacing, as a multiple of the text size |
| `address` | none | pin the panel to one agent (`t1z6`, `machine/t6k`) instead of following focus |

Prices for the cost estimate are in `prices.json`, copied from the Claude pricing page on 2026-12-17.

## Requirements

`python3` on every machine with sessions, `git`, and `gh` (logged in) for PR state. Copying uses `wl-copy`, `xclip` or `pbcopy`.

## Tests

```sh
python3 -m pytest session-info/tests
node --test session-info/tests/model.test.js
```
