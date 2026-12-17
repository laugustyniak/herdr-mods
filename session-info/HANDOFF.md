# session-info: working notes (delete before PR merge)

Issue #14, branch feat/14-session-info, worktree herdr-mods/.worktrees/feat-14-session-info. L1: PR, user merges.

## Architecture (decided)
- `mods/session-info/session_info.py`: helper, stdin/args -> one JSON. Sent to the machine with
  `exec("python3", ["-c", SRC, ...], {on})` so remote sessions work. Incremental cache per transcript in
  `~/.cache/herdr-session-info/` ({inode, offset, accumulators}); head read only to first human prompt.
- `mods/session-info/model.js`: pure formatting (node --test). `main.js`: thin renderer, 300 px at zoom 1.5,
  collapsible sections. Request tagging by address; `if (checking()) return;` before exec.
- Install: block `session-info` in `panel-body` stack of `~/.config/herdr-app/layouts/main-panels.json`
  (back it up first) + entry in `tabs-follow` `props.panels`. Then `herdr-app check`, `herdr-app shot`.

## Data sources (verified 2026-12-17)
- Claude: `hc get <addr> --json` -> foreground.pid/argv/cwd. `~/.claude*/sessions/<pid>.json` -> sessionId, name,
  status; its dir = config dir. Transcript: glob `<cfg>/projects/*/<sid>.jsonl` (cwd drifts, don't derive).
  Account: `<cfg>/.claude.json` oauthAccount (organizationName, planDisplayName, emailAddress, accountUuid);
  `.claude-admin` has none. Cross-check `session-owner` entry.
- Transcript entries: assistant (message.model, message.id, usage dup per content block -> dedupe by message.id;
  entry.effort), user with origin.kind=="human" = real prompt; `permission-mode`; `ai-title`; system
  `compact_boundary` (compactions), `stop_hook_summary.hookErrors`; attachment `skill_listing` (available skills,
  lines "- name:"), `agent_listing_delta.addedTypes`, `mcp_instructions_delta.addedNames`; `away_summary`.
  Background: tool_use Agent/Bash/Monitor with input.run_in_background (Monitor always bg); finished when a user
  `<task-notification>` has `<tool-use-id>` equal; TaskStop. Foreground Agent running = no tool_result yet.
  TodoWrite/TaskCreate absent in recent sessions -> fallback to "Subtaski" TL;DR line.
- Codex rollout (`/proc/<pid>/fd` or newest `~/.codex/sessions/**/rollout-*.jsonl` with session_meta.cwd): session_meta
  (id, cwd, cli_version), turn_context (model, effort, approval_policy, sandbox_policy.type), event_msg token_count
  (info.total_token_usage cumulative, last_token_usage, model_context_window, rate_limits.primary/secondary
  used_percent, plan_type), user messages: skip `<codex_internal_context`, `# AGENTS.md`, `<environment_context>`;
  goal via thread_goal_updated.goal.objective. spawn_agent function calls = subagents. task_complete.last_agent_message.
  Account: `~/.codex/auth.json` auth_mode + id_token JWT (email, https://api.openai.com/auth.chatgpt_plan_type).
- AGY: no transcript; `~/.gemini/google_accounts.json` .active = email; status.msg + screen.
- Prices: scratchpad prices.json (from docs). Cost label: "API-equivalent, main thread, excl. subagents".
- Fixtures must be synthetic (repo is public).

## Live test matrix
t1z6 (self), t1vs (big), lukasz-workstation/t6k (remote), t1yb (Codex), t1xn (AGY), pid 214364 (.claude-buyit).
