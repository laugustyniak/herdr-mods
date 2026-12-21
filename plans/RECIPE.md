# Plans

A right sidebar (or panel tab) listing every AI subscription, API meter, scraping quota, and fixed license from `augustyniak-command` (`GET /api/v1/plans`), so global limits live in one place instead of repeating in every Claude Code statusline.

## What you see

- **Sticky header:** `Plans & Usage`, freshness age, manual refresh (`↻`), month-to-date spend summary across currencies (`$445 · €192`), and a reset urgency legend (`pilny` / `wkrótce` / `spokój`).
- **LLM CLI:** cards for Claude Code accounts, Codex, Antigravity/Gemini, etc., sorted by urgency (`exhausted` → `warning` → `on_track` → `surplus`), showing up to two primary windows (`5h` and `7d`) with progress bars and color-coded reset countdown + time/date.
- **API & Scraping:** live metered services (Anthropic API, OpenAI API, fal.ai, SerpAPI, Firecrawl) with usage readouts, reset dates + urgency color, and progress bars where limits exist.
- **Licencje i reszta:** collapsible section (collapsed by default) listing remaining fixed subscriptions and unconfigured services with concrete or estimated (`~DD.MM`) reset dates (or `prepaid · bez resetu`).
- **Footer:** `Otwórz dashboard ↗` opens `${base_url}/plans` in your browser.

## Layout placement

- Place `plans-sidebar` only in your normal layout (e.g. `main-panels.json`) and leave it out of `focus.json` so Focus mode stays distraction-free.
- Optional `reset_days` map in `mod.json` supplies billing reset day-of-month fallbacks (1–31) for providers that do not expose `resets_at` via API.
- Text size: `text_size` (body px at zoom 1, default 14; secondary text is 1.5 smaller, the spend total 2 larger) and `line_height` (multiplier, default 1.5), in `mod.json` or the layout props.

## Auth (zero secrets in `mod.json`)

The mod resolves the bearer token in this order and passes it to `curl` via stdin (`-K -`) so it never appears in process listings:

1. Env var `token_env` (default `AUGUSTYNIAK_COMMAND_READ_TOKEN`, scoped GET-only token).
2. Env var `fallback_token_env` (default `AUGUSTYNIAK_COMMAND_DASHBOARD_TOKEN`).
3. First line of `token_file` (`~/.config/herdr-app/plans-token`, `chmod 600`).
4. `read_token` or `token` in `dashboard_config` (`~/github/tools/augustyniak-command/augustyniak-command-dashboard.yaml`) on the local host.

## Install

1. Copy `mods/plans/` into `~/.config/herdr-app/mods/plans/` and run `herdr-app check ~/.config/herdr-app/mods/plans`.
2. On remote machines (e.g. MacBook), put your scoped `read_token` in `~/.config/herdr-app/plans-token` (`chmod 600`).
3. Add the block to your layout (e.g. inside `work-body` of `focus.json`, or as a tab in `main-panels.json`):

```json
{
  "id": "plans-sidebar",
  "type": "block",
  "content": { "mod": "plans" },
  "size": { "px": 270 },
  "min": 220,
  "max": 380,
  "background": "chrome"
}
```

4. Optionally bind `ctrl-alt-p` from `keys.json` to toggle `plans-sidebar`.

## Test

```sh
node --test plans/tests/model.test.js
herdr-app check ~/.config/herdr-app/mods/plans
```
