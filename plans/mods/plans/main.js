// Right sidebar showing all licenses, subscriptions, and live LLM/API usage
// from augustyniak-command (`/api/v1/plans`).

import { View, div } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { appHome, checking, exec, home, nextCommand, props, readTextFile, theme, window } from "herdr";
import {
  ageText,
  formatMoney,
  formatResetInfo,
  formatSpendSummary,
  formatUsageLine,
  formatWindowResetInfo,
  groupPlans,
  parseConfigToken,
  primaryWindows,
  statusTone,
  textSizes,
} from "./model.js";

const DEFAULTS = {
  base_url: "https://command.lab.augustyniak.ai",
  token_env: "AUGUSTYNIAK_COMMAND_READ_TOKEN",
  fallback_token_env: "AUGUSTYNIAK_COMMAND_DASHBOARD_TOKEN",
  token_file: "~/.config/herdr-app/plans-token",
  dashboard_config: "~/github/tools/augustyniak-command/augustyniak-command-dashboard.yaml",
  poll_seconds: 60,
  insecure_tls: false,
  reset_days: {
    apify: 8,
    firecrawl: 4,
    serpapi: 23,
    warp: 20,
  },
};

// Module-level cache survives layout toggles so reopening the sidebar paints at once.
const cache = {
  data: null,
  error: null,
  fetchedAt: 0,
  loading: false,
  licensesOpen: false,
};

// Single command loop per module (see feed/main.js).
let activeView = null;
let cmdLoop = null;

const expandHome = (p) => (p && p.startsWith("~/") ? `${home()}/${p.slice(2)}` : p);
const tint = (color, alphaHex) => (/^#[0-9a-f]{6}$/i.test(color ?? "") ? `${color}${alphaHex}` : color);

const toneColor = (t, tone) => {
  if (tone === "danger") return t.blocked;
  if (tone === "warn") return t.working;
  if (tone === "good") return t.done;
  if (tone === "muted") return t.dim;
  return t.foreground;
};

const urgencyColor = (t, urgency) => {
  if (urgency === "urgent") return t.blocked;
  if (urgency === "soon") return t.working;
  if (urgency === "calm") return t.done;
  return t.dim;
};

// Fetches /api/v1/plans via curl with the bearer token passed on stdin (`-K -`) so
// credentials never show up in process arguments. Prints body, then "\n<http_code>".
const FETCH_SCRIPT = String.raw`
URL="$1"
ENV_PRIMARY="$2"
ENV_FALLBACK="$3"
TOK_FILE="$4"
CFG_FILE="$5"
INSECURE="$6"

TOK=""
if [ -n "$ENV_PRIMARY" ]; then TOK="$(printenv "$ENV_PRIMARY" 2>/dev/null || true)"; fi
if [ -z "$TOK" ] && [ -n "$ENV_FALLBACK" ]; then TOK="$(printenv "$ENV_FALLBACK" 2>/dev/null || true)"; fi
if [ -z "$TOK" ] && [ -n "$TOK_FILE" ] && [ -f "$TOK_FILE" ]; then
  TOK="$(head -n1 "$TOK_FILE" 2>/dev/null | tr -d ' \t\r\n')"
fi

TLS_FLAG=""
if [ "$INSECURE" = "1" ]; then TLS_FLAG="-k"; fi

if [ -n "$TOK" ]; then
  printf 'header = "Authorization: Bearer %s"\n' "$TOK" | curl -sS --max-time 12 $TLS_FLAG -K - -w '\n%{http_code}' "$URL"
else
  curl -sS --max-time 12 $TLS_FLAG -w '\n%{http_code}' "$URL"
fi
`;

export default class Plans extends View {
  init(_props, cx) {
    this.scroll = ScrollHandle.new();
    this.cx = cx;
    this.cfg = { ...DEFAULTS, ...(props() ?? {}) };
    this.tasks = [];
    this.closed = false;

    if (!checking()) {
      activeView = this;
      if (!cmdLoop || cmdLoop.is_done()) {
        cmdLoop = cx.spawn(async () => {
          for (;;) {
            const cmd = await nextCommand();
            if (!activeView || activeView.closed) continue;
            if (cmd === "refresh") activeView.refresh(true);
            else if (cmd === "open") activeView.openDashboard();
          }
        });
      }
      this.tasks.push(cx.timer.after(10, () => this.bootAndPoll()));
      const pollMs = Math.max(15, Number(this.cfg.poll_seconds) || 60) * 1000;
      this.tasks.push(cx.timer.every(pollMs, () => this.refresh(false)));
      // Keep the age indicator ("18s") fresh.
      this.tasks.push(cx.timer.every(10000, () => cx.notify()));
    }
  }

  close() {
    this.closed = true;
    if (activeView === this) activeView = null;
    for (const t of this.tasks) t.cancel();
  }

  async bootAndPoll() {
    try {
      const rawMod = await readTextFile(`${appHome()}/mods/plans/mod.json`);
      if (rawMod) {
        const parsed = JSON.parse(rawMod);
        this.cfg = { ...DEFAULTS, ...parsed, ...(props() ?? {}) };
      }
    } catch {
      // Keep defaults + props.
    }
    await this.refresh(false);
  }

  async resolveTokenFallbackFromConfig() {
    const cfgPath = expandHome(this.cfg.dashboard_config);
    if (!cfgPath) return "";
    try {
      const yaml = await readTextFile(cfgPath);
      return parseConfigToken(yaml);
    } catch {
      return "";
    }
  }

  async refresh(force = false) {
    if (cache.loading && !force) return;
    cache.loading = true;
    this.cx.notify();

    const base = String(this.cfg.base_url || DEFAULTS.base_url).replace(/\/+$/, "");
    const url = `${base}/api/v1/plans`;
    const tokFile = expandHome(this.cfg.token_file);

    try {
      let res = await exec("sh", [
        "-c",
        FETCH_SCRIPT,
        "_",
        url,
        String(this.cfg.token_env || ""),
        String(this.cfg.fallback_token_env || ""),
        tokFile || "",
        "",
        this.cfg.insecure_tls ? "1" : "0",
      ], { timeout: 15000 });

      let { status, body, stderr } = this.splitCurlResult(res);

      // If no env/token-file secret was available and server returned 401, fall back to
      // reading `read_token` / `token` from the local dashboard YAML via Herdr's file API.
      if (status === 401) {
        const yamlToken = await this.resolveTokenFallbackFromConfig();
        if (yamlToken) {
          res = await exec("sh", [
            "-c",
            `printf 'header = "Authorization: Bearer %s"\\n' "$1" | curl -sS --max-time 12 ${this.cfg.insecure_tls ? "-k " : ""}-K - -w '\\n%{http_code}' "$2"`,
            "_",
            yamlToken,
            url,
          ], { timeout: 15000 });
          ({ status, body, stderr } = this.splitCurlResult(res));
        }
      }

      if (res.code !== 0 && status === 0) {
        cache.error = stderr || `curl exited ${res.code}`;
      } else if (status === 401) {
        cache.error = "401: brak lub zły token (~/.config/herdr-app/plans-token)";
      } else if (status < 200 || status >= 300) {
        cache.error = `HTTP ${status}`;
      } else {
        cache.data = JSON.parse(body);
        cache.error = null;
        cache.fetchedAt = Date.now();
      }
    } catch (err) {
      cache.error = err instanceof Error ? err.message : String(err);
    } finally {
      cache.loading = false;
      if (!this.closed) this.cx.notify();
    }
  }

  splitCurlResult(res) {
    const out = String(res?.stdout ?? "").trimEnd();
    const nl = out.lastIndexOf("\n");
    const statusLine = nl >= 0 ? out.slice(nl + 1).trim() : out.trim();
    const status = /^\d{3}$/.test(statusLine) ? Number(statusLine) : 0;
    const body = status && nl >= 0 ? out.slice(0, nl) : out;
    const stderr = String(res?.stderr ?? "").trim();
    return { status, body, stderr };
  }

  openDashboard() {
    const base = String(this.cfg.base_url || DEFAULTS.base_url).replace(/\/+$/, "");
    const opener = window()?.platform === "macos" ? "open" : "xdg-open";
    exec(opener, [`${base}/plans`], { timeout: 5000 }).catch(() => {});
  }

  badge(t, status, label) {
    const tone = statusTone(status);
    const col = toneColor(t, tone);
    const bg = tone === "muted" ? t.raised : tint(col, "24");
    return div()
      .flex_none()
      .px(5)
      .py(1)
      .rounded(4)
      .bg(bg)
      .text_size(this.size.small)
      .font_semibold()
      .text_color(col)
      .child(label);
  }

  progressBar(t, percent, tone) {
    const pct = Math.max(0, Math.min(100, Number(percent) || 0));
    const fill = toneColor(t, tone);
    return div()
      .w_full()
      .h(4)
      .rounded(2)
      .bg(t.border)
      .overflow_hidden()
      .child(div().h(4).rounded(2).w(`${pct}%`).bg(tone === "normal" ? t.foreground : fill));
  }

  resetBadge(t, text, urgency) {
    const col = urgencyColor(t, urgency);
    const highlight = urgency === "urgent" || urgency === "soon";
    return h_flex()
      .flex_none()
      .items_center()
      .gap(4)
      .when(highlight, (el) => el.px(5).py(1).rounded(4).bg(tint(col, "22")))
      .child(div().size(5).flex_none().rounded(3).bg(col))
      .child(div().text_size(this.size.small).text_color(col).when(highlight, (el) => el.font_medium()).child(text));
  }

  llmCard(t, item, nowMs) {
    const wins = primaryWindows(item, 2);
    const tone = statusTone(item.status);
    const statusText = item.status === "surplus"
      ? "surplus"
      : item.status === "warning"
      ? "warn"
      : item.status === "exhausted"
      ? "limit"
      : `${Math.round(Number(item.percent_used) || 0)}%`;
    const fee = Number(item.monthly_fee) > 0 ? formatMoney(item.monthly_fee, item.currency || "USD", { decimals: 0 }) : "";
    const resetInfo = formatResetInfo(item, nowMs, this.cfg?.reset_days);

    return v_flex()
      .id(`plan-${item.id}`)
      .px(8)
      .py(7)
      .gap(5)
      .rounded(7)
      .bg(t.background)
      .border(1)
      .border_color(tone === "danger" || tone === "warn" ? tint(toneColor(t, tone), "66") : t.border)
      .child(
        h_flex()
          .items_center()
          .justify_between()
          .gap(6)
          .child(div().flex_1().truncate().text_size(this.size.body).font_medium().text_color(t.foreground).child(item.name || item.id))
          .when(Boolean(fee), (el) => el.child(div().flex_none().text_size(this.size.small).text_color(t.muted).child(fee)))
          .child(this.badge(t, item.status, statusText)),
      )
      .when(wins.length > 0, (el) =>
        el.child(
          v_flex()
            .gap(4)
            .children(
              wins.map((w) => {
                const winReset = formatWindowResetInfo(w, nowMs);
                const wTone = statusTone(item.status === "surplus" ? "surplus" : "on_track", w.percent);
                return v_flex()
                  .gap(2)
                  .child(
                    h_flex()
                      .items_center()
                      .justify_between()
                      .gap(6)
                      .text_size(this.size.small)
                      .child(div().truncate().text_color(t.muted).child(w.label))
                      .child(
                        h_flex()
                          .flex_none()
                          .gap(5)
                          .items_center()
                          .child(div().text_color(t.foreground).font_medium().child(`${Math.round(w.percent)}%`))
                          .when(Boolean(winReset.text), (r) => r.child(this.resetBadge(t, winReset.text, winReset.urgency))),
                      ),
                  )
                  .child(this.progressBar(t, w.percent, wTone));
              }),
            ),
        ),
      )
      .when(wins.length === 0, (el) =>
        el.child(
          v_flex()
            .gap(3)
            .child(div().text_size(this.size.small).text_color(t.muted).child(formatUsageLine(item)))
            .when(Boolean(resetInfo.text), (r) => r.child(this.resetBadge(t, resetInfo.text, resetInfo.urgency))),
        ),
      );
  }

  compactRow(t, item, nowMs) {
    const tone = statusTone(item.status, item.percent_used);
    const hasBar = Number(item.limit) > 0 && item.source === "live";
    const resetInfo = formatResetInfo(item, nowMs, this.cfg?.reset_days);
    return v_flex()
      .id(`row-${item.id}`)
      .px(8)
      .py(5)
      .gap(3)
      .rounded(6)
      .hover((s) => s.bg(t.hover))
      .child(
        h_flex()
          .items_center()
          .justify_between()
          .gap(6)
          .child(div().flex_1().truncate().text_size(this.size.body).text_color(item.status === "unconfigured" ? t.muted : t.foreground).child(item.name || item.id))
          .child(div().flex_none().text_size(this.size.small).text_color(tone === "danger" || tone === "warn" ? toneColor(t, tone) : t.muted).child(formatUsageLine(item))),
      )
      .when(Boolean(resetInfo.text), (el) => el.child(this.resetBadge(t, resetInfo.text, resetInfo.urgency)))
      .when(hasBar, (el) => el.child(this.progressBar(t, item.percent_used, tone)));
  }

  sectionHeading(t, title, count = null, clickable = null) {
    const base = h_flex()
      .px(6)
      .pt(8)
      .pb(2)
      .items_center()
      .justify_between()
      .text_size(this.size.small)
      .font_semibold()
      .text_color(t.muted)
      .child(title)
      .when(count !== null, (el) => el.child(div().text_color(t.muted).child(String(count))));
    return clickable ? clickable(base) : base;
  }

  render() {
    const t = theme();
    this.size = textSizes(this.cfg.text_size);
    this.lineHeight = Number(this.cfg.line_height) || 1.5;
    const nowMs = Date.now();
    const data = cache.data;
    const spend = formatSpendSummary(data?.spend ?? [], data?.spend_unavailable ?? 0);
    const { llm, usage, licenses } = groupPlans(data?.items ?? []);
    const age = ageText(cache.fetchedAt, nowMs);

    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_l(1)
      .border_color(t.border)
      .text_size(this.size.body)
      .line_height(this.lineHeight)
      // Sticky header
      .child(
        v_flex()
          .px(12)
          .pt(12)
          .pb(8)
          .gap(4)
          .flex_none()
          .border_b(1)
          .border_color(t.border)
          .child(
            h_flex()
              .items_center()
              .justify_between()
              .gap(8)
              .child(div().text_size(this.size.small).font_semibold().text_color(t.muted).child("Plans & Usage"))
              .child(
                h_flex()
                  .gap(8)
                  .items_center()
                  .when(Boolean(age), (el) => el.child(div().text_size(this.size.small).text_color(t.muted).child(age)))
                  .child(
                    div()
                      .id("plans-refresh")
                      .px(4)
                      .py(1)
                      .rounded(4)
                      .cursor_pointer()
                      .text_size(this.size.body)
                      .text_color(cache.loading ? t.working : t.muted)
                      .hover((s) => s.bg(t.hover).text_color(t.foreground))
                      .tooltip("Odśwież limity i koszty")
                      .on_click(() => this.refresh(true))
                      .child(cache.loading ? "…" : "↻"),
                  ),
              ),
          )
          .when(Boolean(spend.text) || spend.missingCount > 0, (el) =>
            el.child(
              h_flex()
                .items_center()
                .justify_between()
                .gap(6)
                .child(div().truncate().text_size(this.size.title).font_semibold().text_color(t.foreground).child(spend.text || "Koszty MTD"))
                .when(spend.missingCount > 0, (m) =>
                  m.child(
                    div()
                      .flex_none()
                      .px(5)
                      .py(1)
                      .rounded(4)
                      .bg(tint(t.working, "22"))
                      .text_size(this.size.small)
                      .text_color(t.working)
                      .tooltip("Część płatnych źródeł nie odpowiedziała")
                      .child(`-${spend.missingCount} src`),
                  ),
                ),
            ),
          )
          .child(
            h_flex()
              .items_center()
              .gap(10)
              .text_size(this.size.small)
              .text_color(t.muted)
              .child("Reset:")
              .child(h_flex().items_center().gap(3).child(div().size(5).rounded(3).bg(t.blocked)).child("pilny"))
              .child(h_flex().items_center().gap(3).child(div().size(5).rounded(3).bg(t.working)).child("wkrótce"))
              .child(h_flex().items_center().gap(3).child(div().size(5).rounded(3).bg(t.done)).child("spokój")),
          ),
      )
      // Error banner (keeps last cached data visible underneath)
      .when(Boolean(cache.error), (el) =>
        el.child(
          div()
            .mx(10)
            .mt(8)
            .px(8)
            .py(6)
            .rounded(6)
            .bg(tint(t.blocked, "1f"))
            .border(1)
            .border_color(tint(t.blocked, "55"))
            .text_size(this.size.small)
            .text_color(t.blocked)
            .child(cache.error),
        ),
      )
      // Scrollable body
      .child(
        v_flex()
          .id("plans-scroll")
          .flex_1()
          .min_h(0)
          .px(10)
          .py(6)
          .gap(6)
          .overflow_y_scrollbar()
          .mode("always")
          .track_scroll(this.scroll)
          .when(!data && !cache.error, (el) =>
            el.child(div().px(6).py(8).text_size(this.size.small).text_color(t.muted).child("Ładowanie limitów z command.lab…")),
          )
          .when(llm.length > 0, (el) =>
            el
              .child(this.sectionHeading(t, "LLM CLI", llm.length))
              .child(v_flex().gap(6).children(llm.map((item) => this.llmCard(t, item, nowMs)))),
          )
          .when(usage.length > 0, (el) =>
            el
              .child(this.sectionHeading(t, "API & Scraping", usage.length))
              .child(v_flex().gap(2).children(usage.map((item) => this.compactRow(t, item, nowMs)))),
          )
          .when(licenses.length > 0, (el) =>
            el
              .child(
                this.sectionHeading(
                  t,
                  `${cache.licensesOpen ? "▾" : "▸"} Licencje i reszta`,
                  licenses.length,
                  (h) =>
                    h
                      .id("plans-licenses-toggle")
                      .rounded(5)
                      .cursor_pointer()
                      .hover((s) => s.bg(t.hover).text_color(t.foreground))
                      .on_click((_e, cx) => {
                        cache.licensesOpen = !cache.licensesOpen;
                        cx.notify();
                      }),
                ),
              )
              .when(cache.licensesOpen, (sub) =>
                sub.child(v_flex().gap(2).children(licenses.map((item) => this.compactRow(t, item, nowMs)))),
              ),
          ),
      )
      // Sticky footer
      .child(
        h_flex()
          .id("plans-open-dashboard")
          .px(12)
          .h(30)
          .flex_none()
          .items_center()
          .justify_between()
          .border_t(1)
          .border_color(t.border)
          .cursor_pointer()
          .text_size(this.size.small)
          .text_color(t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => this.openDashboard())
          .child("Otwórz dashboard")
          .child("↗"),
      );
  }
}
