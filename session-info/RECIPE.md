# Session Info

The brief to install (or rebuild) the Session Info panel.

## Install

1. Copy `mods/session-info/` into `~/.config/herdr-app/mods/session-info/`.
2. Run `herdr-app check ~/.config/herdr-app/mods/session-info`.
3. Put it in a layout you own (Herdr's shipped layouts are read-only: clone one first with
   `herdr-app do layout.clone '{"name":"main","as":"my-layout"}'`). Back up the layout file, then add a block
   to the right panel's stack:

   ```json
   { "id": "session-info", "type": "block", "content": { "mod": "session-info" } }
   ```

   If the tab bar lists panels (`tabs-follow`'s `props.panels`), add a button for it:

   ```json
   "session-info": { "label": "Session", "icon": "mods/session-info/info.svg" }
   ```

4. Check `layout.error` and `herdr-app status`, open the panel and look at it (`herdr-app shot`).

The mod runs `python3`, `git` and `gh` on your machines and reads agent transcripts and account files
(`~/.claude*/.claude.json`, `~/.codex/auth.json`, `~/.gemini/google_accounts.json`). It shows the account
email; it sends nothing anywhere but `gh`'s own call to GitHub.

## Rebuild from scratch

- A helper prints one JSON object for an agent: `--app claude-code|codex|antigravity --pid <foreground pid> --cwd <dir> --argv <json>`.
  - Claude Code: `~/.claude*/sessions/<pid>.json` (the pid or a child of it) gives the session id and the
    config dir; the transcript is `<config dir>/projects/*/<id>.jsonl`. Token usage repeats on every content
    block of one message: count it once per `message.id`. A person's message has `origin.kind == "human"`;
    skip meta, compact summaries, tool results, `<task-notification>` and built-in slash commands. Background
    tasks finish when a `queued_command` attachment carries a `<task-notification>` with their tool-use id.
    The working folder is the `cwd` of the latest entry, not the process's.
  - Codex: the rollout file the process holds open, else the newest rollout whose `session_meta.cwd` matches.
    `turn_context` has model, effort and policies; `token_count` has the cumulative usage, the context window
    and rate limits; a goal set by the user is `thread_goal_updated.goal.objective`.
  - Parse incrementally: cache accumulators per file with inode and byte offset; read only new complete lines.
- The mod follows `focused().terminal`, else `focused().agent`, else the agent marked focused, unless
  `props.address` pins one. It runs `hc get <address> --json` for the foreground pid, then the helper with
  `exec("python3", ["-c", source, ...], { on: machine })`, drops answers for an agent no longer shown, and
  polls every 5 s only while its block is on screen.
- Reading order: what needs a decision (priority, warnings, TL;DR), what the agent is doing (messages newest
  first, running, todo), where (git, files), then reference data (model, cost, skills, account, resume).
- Priority comes live from `terminals()` labels: `prio` (1-4), `prio.src`, `prio.reason`, `prio.why`, `cel`.
- All text sizes derive from `props.textSize` (`textSizes` in `model.js`); state is shown by font colour, never fills.
