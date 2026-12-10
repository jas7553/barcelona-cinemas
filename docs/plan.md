# Barcelona This Week: redesign plan

Nov 23, 2026 · for `docs/brief.md` (the brief)

The work happens on the `redesign` branch. Each slice is one PR into `redesign`; the switch-over is a single merge to `main` and an in-place deploy. Where this plan and the brief disagree, the brief wins, except for the decisions recorded in §3, which you made after reviewing the brief. Numbers marked *live* come from production's `data/listings.json` at 2026-11-22 16:00 UTC: 41 films, 20 cinemas, 466 showings.

---

## 1. Inventory (today)

**Refresh (Python Lambda, 05:00 and 17:00 Madrid).** `app.py` → `pipeline.force_refresh()` → `refresh.build_listings()`.

Four providers:
- **englishcinemabarcelona**: English showings only
- **Mooby `window.shops`**: has booking URLs and audio/subtitle labels
- **Verdi film pages**: plus admit-one seat pages to tell Verdi from Verdi Park
- **SensaCine**: one page per cinema per day, 7 days ahead

Each provider is retried once, then falls back to its last good snapshot (up to 24 hours old). **Every provider drops dubbed and non-English showings at the source** and hard-codes `language="vo"`.

After collection:
1. Reconcile by title.
2. TMDb enrichment, cached for 7 days.
3. Reconcile again by `imdb_id`.
4. Drop non-English films (`_filter_english`).
5. Keep ended films for 30 days.

The result goes to the cache (versioned S3), then `transform.py` publishes `data/listings.json` and invokes the render.

**Render (Node `SsgFunction`).** Preact SSR of about 400 static pages: week, days, films (undated and dated), cinemas (undated and dated), Cinemas, Privacy, 404. Pages are hydrated in the browser from an embedded JSON payload. Time-relative and preference-driven UI is corrected after mount, with pre-paint inline scripts (CSP-hashed) trying to make server and client agree. Then S3 prune and a CloudFront invalidation.

**Deploy.** One SAM stack:
- S3 behind CloudFront (OAC)
- a CloudFront Function for clean URLs
- a CSP headers policy
- SNS alarms

`deploy.sh` runs six steps, ending with a required forced refresh. A merge to `main` runs it from GitHub Actions (`.github/workflows/deploy.yml`); this session's AWS role is read-only. CI covers ruff, mypy, cfn-lint, pytest, tsc, eslint, vitest and Playwright on Linux.

**Why the old site jumped on Back and reload.** Every page painted HTML from the last refresh (up to 12 hours old), then re-rendered after mount with the live clock (`useNow`) and stored preferences (`usePrefs`). Started showings dropped out, rows regrouped, seen films moved. Safari restored the scroll position before those changes, so content above the viewport changed height. The cause is "render stale on the server, correct in the browser", not Preact. PR #154 removed the other causes (sticky bars, view transitions, `viewport-fit=cover`). The new architecture removes this one.

## 2. Gap map

| Brief section | Verdict | Why |
|---|---|---|
| Guiding and design principles | Replace (UI) | Poster grid, octagon, chain icons; nothing visual carries over. |
| Every page | Replace | New header and footer. Addresses: `/film/<id>/` kept, `/cinemas/#<id>` for cinemas, legacy URLs redirected. The age banner is replaced by the stale rule. |
| Home, Film, Cinemas, About, Privacy | Replace | New pages. Only the cinemas map projection and label placement (`src/domain/map.ts`, unit-tested) and the TMDb/JSON-LD details are worth porting. |
| Don't build | Remove | Home location, distances, favourites, the ticket sheet, and the per-day and per-cinema pages all go. |
| Visual system | Replace | Tokens, Newsreader and Schibsted Grotesk (self-hosted subsets, metric-matched fallbacks), icons. |
| Data rules | Change (big) | See below. |
| States and edge cases | New | Each state becomes a tested rule. |
| Checking the build | Change | The Playwright harness and fixture approach are kept. Screenshots, axe, budgets, LCP and the layout-shift checks are added. |

**Data gaps.**

| Gap | Today | Needed |
|---|---|---|
| **Dubbed showings** | Dropped by every provider and by `_filter_english`. | Collect every showing in any language. Exclude non-film events using the sources' own flags. |
| **Version label on every showing** | `language` exists but is always `"vo"` and isn't published. | `version: original \| dubbed` from each source. `audio: en \| other \| unknown`, from the source, falling back to TMDb `original_lang`. A showing whose version is unknown is dropped and counted. |
| **Published-through** | Doesn't exist. The last English showing we see isn't a substitute (*live* Zumzeig and Filmoteca each show only one). | Per cinema: the latest date with any showing, from full-programme sources. It's **exact** for cinemas on SensaCine, Mooby or Verdi, and a **lower bound** for La Maquinista and Filmoteca, which are English-feed only. Plus `checked_at` (when any of the cinema's sources last answered). SensaCine fetches until two empty days in a row, up to 21 days ahead. |
| **Maps place refs** | Google search-query URLs. | A hand-curated Google `place_id` per cinema, with keyless Maps URLs for the place and for directions. |
| **Stable film IDs** | TMDb ID, else a title slug, which changes when the film is matched or renamed. | Keep TMDb ID, else slug, but record `previous_ids` when an ID changes. Old URLs 301 to the current one, and seen entries migrate. |
| **New film fields** | Have: year, runtime, genres, rating, tagline, director, cast, synopsis, trailer, imdb_id. | Add `popularity` (refreshed daily) and publish `vote_count` for the weighted rating. Letterboxd links by TMDb ID. |
| **Cinema fields** | Have: name, short_name, neighborhood, website, lat/lng. | Add `chain`, `code`, `description`, `place`. Neighborhoods use local names (Gòtic). Remove Filmax (outside the city, English-only coverage) and Méliès (no source lists it). Draft in Appendix A. |

## 3. Approach

### Decisions

| # | Decision | Chosen | Why, in one line |
|---|---|---|---|
| 1 | What the site publishes | Every film in any language; default view = English OV | The brief, read literally. Payload and matching costs are accepted. |
| 2 | Published-through for English-feed-only cinemas | Lower bound for Last chance; ignored for the day note | A lower bound can only withhold Last chance, never grant it wrongly. |
| 3 | Stale data | Hide a cinema's showings when none of its sources has answered for 36 h. If everything is stale: "Showtimes are taking a break. Check back soon." | Correct or absent, without explaining how data is collected. |
| 4 | Hosting | Per-request SSR on AWS Lambda behind CloudFront | One renderer, real `now` and query at render; no 400-page fan-out. |
| 5 | Languages | TypeScript everywhere | The browser forces JS; one language and one schema for data types. |
| 6 | Refresh | 4 a day: 06:00, 12:00, 17:00, 22:00 Madrid | New days appear within ~6 h; polite to the upstream sites. |
| 7 | Templating | Server-only JSX via `preact-render-to-string` | Typed and auto-escaping; no client framework at all. |
| 8 | Filter changes | Swap the results in place + `replaceState`; `<noscript>` submit button | Keeps focus (WCAG 3.2.2); Back leaves the page; one renderer. |
| 9 | After-midnight showings | The cinema day ends 06:00, and the site's "today" changes at 06:00 too (date picker, Last chance, Starting soon, the late-night state). Showings after midnight go in the previous day's Late column, sorted last, marked "after midnight" | Matches the Afternoon/Evening/Late model; never misread; at 01:00 tonight's late showings are still "today". |
| 10 | Default "in English" | Original version + English audio. Subtitled foreign films only under "all showings" | Matches the brief; subtitle data is patchy. |
| 11 | Maps | Google Maps | Your choice. |
| 12 | Filmax | Dropped | Outside the city, poorly covered, would force a 7th icon. |
| 13 | Partly published day note | All cinemas count; wording "More showings may be added", on the first such day only | A film can open somewhere new; the brief's wording can promise falsely. |
| 14 | Events and unmatched titles | Films only (events excluded via source flags); unmatched films listed with a placeholder | "Every film", not every ticketed item. |
| 15 | Cutover | In place, same stack and URL | Your choice. Mitigated below. |

### Architecture

**Refresh (TypeScript Lambda, 4× a day).**
1. Fetch all four providers, with retry and snapshot fallback as today.
2. Reconcile, enrich, reconcile.
3. Compute versions, audio, published-through and `checked_at`, exclude events, and apply ID aliases.
4. Validate with zod and write **one data document** to a **new cache key** (`v2/listings.json`).

There's no publish or render step. Enrichment is capped per run, with a larger one-off cap when its cache is empty, so a cold start converges in about one run without reading the Python cache.

**Render (TypeScript Lambda behind CloudFront).**
- Loads the document at start and re-reads it after 60 s. Until one has loaded it retries every 5 s, and Home, Cinemas and film pages answer 503 rather than an empty listing.
- Routes `/`, `/film/<id>/`, `/cinemas/`, `/about/`, `/privacy/`, and redirects, then renders JSX to HTML with the real `now` (Madrid time) and the query string.
- CloudFront doesn't cache HTML: every page is rendered fresh, and a renderer error shows a plain error page rather than an old copy (an old page would show started showings and the wrong day). With one user, an edge cache would rarely be hit anyway. Static assets (CSS, fonts, icons, the client script) come from S3 with year-long immutable caching.
- A scheduled ping keeps the renderer warm. CSP comes from the existing headers policy.

**Browser.** A few kilobytes of plain TypeScript, no framework:
- the seen toggle (`localStorage`, key `btw-seen` kept so existing seen films carry over)
- the filter swap
- one pre-paint inline script, CSP-hashed: it fades seen films and, when "hiding films I've seen" is on, hides them and fixes the count before first paint

**The rule:** no jump while loading (the brief's "minimal CLS"). Pages arrive already correct for the current time and query, so nothing gets regrouped after paint, and reload and Back land where you left off. It's a best practice, not a ban on change: a page restored from bfcache may update its seen state, for example. The e2e checks in §7.2 enforce it.

**Strong typing.**
- **Strictest compiler settings:** `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, typescript-eslint `strict-type-checked`.
- **zod at every boundary:** scraped pages, TMDb, the stored document.
- **Toolchain:** Node 24, npm, Vitest, ESLint and Prettier, Playwright, cheerio, esbuild via SAM.
- **Guardrail:** a lint rule bans Preact imports outside the server bundle.

**URLs.**

| Path | Behavior |
|---|---|
| `/?lang=all&date=…&sort=popular&seen=hide` | Home; defaults are omitted from the query |
| `/film/<id>/` | Film page; carries `?lang=all` when that's set |
| `/cinemas/`, `/cinemas/#<id>` | Cinemas page; each cinema's address is its anchor |
| `/about/`, `/privacy/` | About, Privacy |
| `/day/<date>/` | 301 → `/?date=<date>` |
| `/film/<id>/<date>/` | 301 → `/film/<id>/` |
| `/cinema/<id>/…` | 301 → `/cinemas/#<id>` |
| an old film ID | 301 → its current ID |

**What stays:** AWS, SAM, CloudFront, S3, SNS alarms (retuned: counts jump with every language collected), SSM secrets, `deploy.sh`'s shape, the forced refresh at the end of a deploy. **What goes:** the static site generation and its render Lambda, the prune, invalidations, hydration, Python.

## 4. Slices

Each slice is a PR into `redesign`, merged when CI is green. Screenshots come from `npm run shots`: Playwright against a date-shifted fixture at **phone 390×844, iPad portrait 820×1180, iPad landscape 1180×820, desktop 1440×900 and large monitor 2560×1440**. They're attached to the PR. Anything layout-related also gets a real Safari pass (Safari MCP), and font and layout-shift checks run on Linux in CI.

| # | Slice | Brief sections | Checked by |
|---|---|---|---|
| 1 | **TypeScript foundation + guardrails.** Repo layout (pipeline, render, client, shared), strict config, zod schemas as the single source of data types, Vitest, esbuild via SAM, CI. All of §7.1's static checks, the Playwright harness with the §7.2 page assertions wired up (they run against a stub page), `slice-done` finalized (drafted in `.claude/skills/slice-done/`; command names confirmed and the skill tested on this slice's own PR). **The `v2` data document's schema and a fixture generator** (date-shifted, hand-built), the contract both tracks build on: after this slice, a schema change is an escalation. Python untouched. | — | CI green; each guardrail shown failing on a deliberate violation once; the fixture validates against the schema |
| 2 | **Port the pipeline.** Providers, reconciliation and TMDb enrichment in TS. | — | **Output parity with Python** on recorded source and TMDb fixtures, for behavior that survives: parsing, booking URLs, Verdi room lookups, merging, TMDb matching |
| 3 | **Extend the data.** All languages; version and audio; English test; event exclusion; published-through (exact or lower bound) and `checked_at`; 21-day window; popularity and vote count; ID aliases; registry fields and Google place IDs; Filmax and Méliès removed; enrichment cap, larger on a cold cache; the pipeline writes the slice-1 schema to the `v2` cache key. Alarms retuned. The labeled eval sets (§7.3); the fixture extended to every state. A local `fix-listing` skill (trace a wrong listing to its source and stage, add it to the eval set first, fix, re-run the evals). | What's listed, Published through, Language filter, Sort data, Seen IDs, Cinema data | Unit test per rule. A timed local refresh against real sources (refresh time vs Lambda timeout, TMDb calls, films and showings by version, events excluded). Diff of the English OV set against live. |
| 4 | **Renderer and infrastructure.** Handler, router, data loading, CloudFront → Lambda origin (OAC), uncached HTML and an error page, assets origin, CSP, keep-warm ping, redirects, 404, `deploy.sh`; `SsgFunction` removed. Pages bare. | Every page (addresses), Page not found | Local handler e2e, cfn-lint, a redirect table test |
| 5 | **Visual foundation.** Tokens, fonts and fallbacks, header, footer, octagon, chain and line icons, buttons, focus. About and Privacy pages. | Every page, About, Privacy, Visual system | Screenshots; axe; contrast unit test against the brief's figures; font swap with no shift on Linux; icon sheet under simulated color blindness vs `color-system.png` |
| 6 | **Home.** Server-side filters and sentence; results swapped in place; three sections and notes; relevance blend tuned against real data (a script prints the ranking); seen toggle, fade and hide; every empty, stale and late-night state; no-JS form. | Home, Data rules (sections, sorts, filters, dates, seen, stale), States | Domain unit tests per rule; no-shift e2e; filters survive Back, reload and a shared link; focus stays on the picker; no-JS e2e; screenshots per state |
| 7 | **Film page.** Layout (side column only when the main column gets ≥600 px); day × Afternoon/Evening/Late grid with empty columns dropped; after-midnight marker; showing line; Google Maps links; site-only ↗; "Showing at" filter by chain; English/All choice in the Showtimes header; "More showings may be added". | Film page, Time of day, Booking link, Today's past showings, Many cinemas, Partly published days | Domain tests (16:59, 17:00, 20:59, 21:00, 00:30, 05:59 boundaries); e2e for the filter and accessible names; screenshots incl. a 15-cinema film |
| 8 | **Cinemas page.** Lead line; map with icon pins linking to entries; name list; chain groups; entries with Directions, Website and posters; "English showings only" note for La Maquinista and Filmoteca. | Cinemas page | Map placement tests ported; e2e for anchors and legacy redirects; screenshots |
| 9 | **Checking the build + cleanup.** Brief checklist; page budgets in CI; a one-off Lighthouse run for LCP on a mid-range-phone 4G profile; WCAG 2.2 AA (axe in CI, plus one keyboard and VoiceOver pass of Home and a film page). Delete Python and the old front end. Rewrite `CLAUDE.md`, `CONTEXT.md`, README. | Checking the build | A checklist in the PR, each rule linked to its test or screenshot |

## 5. Cutover

1. Merge `main` into `redesign` (no force-push). CI is green.
2. Locally: run a full refresh against real sources, run the renderer, and walk every page in Safari at phone, iPad and desktop widths.
3. Tag `main` as `pre-redesign`.
4. Merge the `redesign` PR into `main` with a **merge commit** (each slice stays its own commit; rollback is `git revert -m 1`).
5. **You run `./deploy.sh`.** The TypeScript refresh has never run in production, so there is no `v2/listings.json` yet, and the deploy makes the renderer the site's origin before its forced refresh can write one: the renderer would answer 503 on every listing page until then. So before `sam deploy`, the script finds the document missing, runs the pipeline locally against the live sources (with the production secrets from SSM), and uploads `v2/listings.json` and `v2/state.json`; it stops without deploying if that fails. The stack then updates in place, the renderer is warmed, and the forced refresh writes the next document.
6. Verify with read-only checks:
   - stack status
   - `/`, a film, `/cinemas/`, `/about/`, `/privacy/`, 404, and each legacy redirect
   - no CSP errors in Safari
   - refresh duration and provider outcomes in the logs
7. Watch the next two scheduled refreshes and the alarms. Lambda-IP blocking can only show up here.

**Rollback.** A merge to `main` deploys, so roll back a bad change by reverting it and merging, or by re-running the Deploy job of an earlier CI run on `main` (the `production` environment accepts only `main`, so "Run workflow" can't pick another branch or tag). The `pre-redesign` tag has no workflow: deploy it with a local `./deploy.sh`.

**Rollback to before the redesign.** Deploy the `pre-redesign` tag. That tag doesn't track `samconfig.toml`, and its `deploy.sh` reads `NotificationEmail` from the file's `parameter_overrides`: after checking it out, write one with `git show main:samconfig.toml > samconfig.toml` and add `parameter_overrides = "NotificationEmail=\"<address>\""` under `[default.deploy.parameters]`. The old cache key was never written by the new code, so the old pipeline resumes from its own data with no restore. Expect about 10–15 minutes, mostly the CloudFront update. The tag's template sets no permissions boundary, so the deploy removes it from the app's roles; run the next deploy from `main` locally too, which puts it back, before relying on a merge to deploy.

## 6. Risks and open questions

**Risks**
- **R1 The port breaks a hard-won quirk.** Mitigated by parity tests on recorded fixtures (slice 2) before any behavior changes.
- **R2 Refresh duration.** Every language × 21 days means more SensaCine pages, more Verdi room lookups and many more TMDb calls. Measured in slice 3; the levers are concurrency limits, the enrichment cap, and the Lambda timeout.
- **R3 TMDb matching for Spanish and Catalan titles.** Weaker than for English. Unmatched films are listed with a placeholder rather than a guessed match.
- **R4 Event flags.** Whether SensaCine and Mooby flag events reliably is unverified. If not, a keyword fallback with tests, checked against real data.
- **R5 Upstream blocking.** Doubling the refresh frequency raises the chance that the Verdi/Mooby host blocks Lambda IPs. It's only visible in production; snapshot fallback and SensaCine's overlapping coverage soften it.
- **R6 In-place cutover.** No validation against real sources from AWS before going live. Mitigated by the local run, the separate cache key, and a fast tag rollback.

**Open questions:** none blocking. Deferred on purpose, because each is cheap to change later:
- **Relevance blend weights:** tuned in slice 6 against real listings; they're constants.
- **Registry facts marked †** (Appendix A): data in `cinemas.json`; fix anytime.
- **Event detection details (R4):** settled by what the real data shows in slice 3.

## 7. Guardrails

The aim: a machine check, failing the build, for every brief rule that has broken before or is easy to break; the rest gets a named human or agent check at a fixed point. A check is code to maintain, so a rule that is hard to break and cheap to spot by eye doesn't get one. Most of this lands in slice 1 (tooling) and slice 5 (page checks), before there's much code to retrofit.

### 7.1 Static checks (every commit, pre-commit + CI)

| Check | Enforces |
|---|---|
| `tsc` with `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` | Strong typing |
| typescript-eslint `strict-type-checked`; ban `any`, type assertions (`as`) outside tests, and non-null `!` | No escape hatches from the type system |
| zod at every boundary (scraped pages, TMDb, stored document, query string) | Untrusted input is typed only after it's validated |
| **dependency-cruiser** layer rules: `domain` is pure (no I/O, no Node APIs, no `Date.now()`/argument-less `new Date()`; time is passed in); `client` can't import `render` or Preact; `pipeline` and `render` share only `shared` | The architecture, as tests: one renderer, no client framework creeping back, deterministic time |
| `eslint-plugin-jsx-a11y` | Accessibility mistakes caught in JSX |
| **Stylelint** with a strict-value rule: color, font-size, spacing and radius must use tokens. Bans: `position: sticky/fixed`, `box-shadow` other than the poster's lift token, gradients, `filter: blur`, `text-overflow: ellipsis`, `!important`; `text-transform: uppercase` only on the label class; `transition`/`animation` only inside `prefers-reduced-motion: no-preference` and only on the seen toggle | The visual system's "these values and nothing else"; "Calm"; no truncation; caps only for labels |
| **knip** | No unused files, exports or dependencies (stops agent leftovers piling up) |
| Prettier | Formatting is never a review topic |
| Existing: cfn-lint, CSP hash drift test | Infrastructure and CSP stay consistent |

### 7.2 Tests (CI, every PR)

**Domain and pipeline (Vitest).**
- Each data rule in the brief gets a table test at its boundaries: 16:59/17:00/20:59/21:00/00:30/05:59; Last chance at exact and lower-bound published-through; the 36 h stale edge; the English test across every version and audio combination.
- **Property tests (fast-check)** for "Correct or absent" invariants that example tests miss:
  - no rendered view ever contains a started showing, a showing from a stale cinema, or an unknown-version showing in the default view
  - Last chance is never granted unless every cinema has published far enough
  - filters only ever remove, never add
  - sorting is total and stable
- Provider parsers, reconciliation and TMDb enrichment replay recorded fixtures against file snapshots of their output (`app/pipeline/fixtures/snapshots/`).

**Rendered output (Playwright against the local renderer on the date-shifted fixture, run in Linux CI).** The fixture (generator from slice 1) covers every state in the brief's "States and edge cases" table by slice 3, plus component edge cases (long titles, each missing field, placeholder posters), so every page × state is reachable by URL.
- **HTML conformance:** html-validate (Node-native, fast) on every page × state.
- **Accessibility:**
  - axe with `wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa` on every page × state at 390 and 1440 wide
  - Playwright **aria snapshots** for the structures that matter: the filter sentence, showtime names ("21:30, Mooby Balmes, Friday 28, books online"), section headings
  - a keyboard-only walk (tab order, visible focus, picker focus kept after a filter swap)
- **Brief rules as assertions,** on every page × width:
  - no horizontal overflow
  - every interactive element is ≥44×44 px
  - every external link ends in ↗ except showtimes with a booking page
  - no "·"/"•" separators in rendered text
  - times match `HH:MM` 24-hour
  - only same-origin and `image.tmdb.org` requests
  - zero CSP violations and zero console errors
  - with JS disabled, listings, booking links and the noscript filter form work
- **No jump:**
  - Chromium: CLS < 0.02 on load, reload, and Back with bfcache disabled
  - WebKit (which doesn't report layout shifts): after reload and Back, the scroll position matches where it was left, and the heading in view hasn't moved 2 s later
  - bfcache: Back restores from bfcache (Chromium `notRestoredReasons` empty)
- **Budgets:** gzip sizes per page (HTML ≤ 60 KB, CSS ≤ 15 KB, JS ≤ 20 KB, though it'll be far less).

**In slice 9:** **Lighthouse,** one run with mobile 4G throttling: LCP within about 2 s, the brief's "usable within about two seconds" (changed from 1.5 s on 2026-12-04: real listings measure 2.0 s, the first poster sharing slow 4G with the web fonts; text paints at 0.9 s). It's Chrome, so a proxy; Safari is covered by manual checks.

### 7.3 Evals (repeatable quality measurements, not pass/fail on one example)

| Eval | Set | Gate |
|---|---|---|
| **TMDb matching** | ~120 real listed titles labeled with the right TMDb ID or "no match": English, Spanish, Catalan, remakes, repertory classics, festival films. Recorded TMDb responses, so it runs offline. | **Precision must never drop** (a wrong match is worse than none). Recall is reported. Any change to matching rules shows the diff of which titles changed. |
| **Event exclusion** | ~60 labeled titles (film vs event) from recorded SensaCine/Mooby data | No film excluded; event recall reported |
| **Version and audio labels** | Recorded showings with known truth per source | 100% on the set; an unknown label is dropped, never guessed |
| **Relevance ranking** | A frozen real listings snapshot | Not gated: the ranking printout is attached to any PR that touches weights, for your eye |

The labeled sets are built in slice 3 from real data and grow every time a mismatch is found in production. That's the loop: a bad match becomes a test case before it's fixed.

### 7.4 Agent workflow

How each slice is built and reviewed is §8, with the detail in two local skills (`.claude/skills/`): `drive-slice` (the loop, task-brief constraints such as `modern-web-guidance` and `comment-review`, and escalation) and `slice-done` (the definition of done: scope, reuse, rule-to-evidence table, screenshots, real Safari, CI green).

**Your review points:** `/simplify` and `/review` are yours to run (they're user-invocable only here). Worth it at slices 2, 6 and 9. Run `/security-review` at slice 4 (new public runtime, CSP, Lambda permissions) and slice 9.

### 7.5 After cutover (production guardrails)

- **A data-diff report each refresh**, logged (not metered):
  - films added and removed
  - showings per cinema vs the previous run
  - published-through going *backwards*
  - unmatched titles and event exclusions
- **Alarms:** a cinema losing all showings while its sources answered (parser drift) and the renderer's error rate. Others (a film's TMDb ID changing, the 36 h stale rule hiding anything, refresh failures and counts) stay only while the total fits CloudWatch's free tier; past it, they go first.

### 7.6 Explicitly not adding

- **Jest:** Vitest already covers it, and two runners is churn.
- **Storybook or a component catalog:** there are no interactive client components, and the fixture already reaches every state through real pages.
- **Lighthouse on every PR:** a simulated, flaky signal for a small server-rendered page; gzip budgets run in CI instead.
- **Mutation testing:** high cost; the property tests and evals target the risky logic directly.
- **Visual regression baselines:** one user who looks at the site; screenshot churn would cost more than the regressions it catches. `npm run shots` and the visual reviewer cover layout changes.
- **The reference HTML validator (vnu):** needs Java; html-validate already runs on every page × state.
- **Separate staging:** you chose in-place.
- **Pre-commit running e2e:** too slow; CI runs it.
- **WAF, X-Ray, and a second CloudWatch dashboard:** WAF and X-Ray are paid. One dashboard (`Dashboard` in `template.yaml`) is enough and stays within the free tier: at most 50 metrics. The account's other site may need the remaining free dashboards.

## 8. Build loop

The rewrite finished at the cutover (2026-12-04, #201). Its progress logs and mocks are in git history; the decisions still in force are in `CONTEXT.md`.

The work is driven one slice at a time by an orchestrator session using the local `drive-slice` skill (`/drive-slice <n>`). The orchestrator runs on Opus with lean context, and its state lives in `docs/progress.md` (merged slices' logs move to `docs/progress-archive.md`). It plans each slice into tasks and delegates them to subagents at a model and effort suited to the task (table in the skill):
- **Explore** (Haiku) for mapping code.
- **Sonnet** for mechanical building.
- **Opus** for subtle logic, tests and reviews.

**Safeguards:**
- **One fresh orchestrator per slice.** Nothing depends on a long-lived context.
- **Simplest version first.** Builders build the least that passes the acceptance checks; each slice reports its size and what it deleted.
- **For the subtle rules (time, stale, Last chance, English, matching), the tests come from a separate test writer** working from the brief, one test per rule at its stated boundaries, and builders may not edit them.
- **The orchestrator verifies every claim itself:** CI, test output, screenshots.
- **An independent reviewer sees the brief, the plan, the diff and what's already decided or parked,** and tags every finding by severity. Must-fix and should-fix findings are fixed; edge cases are parked in `BACKLOG.md`. Where layout changed, a visual reviewer checks the screenshots.
- **One fix round;** a re-review only checks must-fix fixes.
- **Costly faithfulness is your call:** when a rule's faithful version needs a new stage or a fix round of edge cases, you get the cruder option to choose.

**Tracks:** after slice 1, the data track (2 → 3) and the UI track (4 → 5) run in parallel. Their contract is slice 1's `v2` schema and fixture. Slices 6, 7, 8 and 9 follow in sequence. How to split work within a slice (worktrees, branches, parallel subagents) is the orchestrator's call.

**Merging:** the orchestrator squash-merges a slice PR into `redesign` once CI is green, the review passed and nothing is escalated. Merging `redesign` into `main` and deploying stay with you.

**Escalation:** only high-judgment decisions reach you: changes to §3, departures from or gaps in the brief, unsettled visual or wording choices, quality trade-offs in an eval gate, significant dependencies, and anything costing money or touching AWS or `main`. Rules that would cost disproportionate code to implement faithfully also come to you, with a cruder option. Non-blocking questions are batched in `progress.md` and the slice summary. A blocker gets a push notification.

**Slice 1 addition:** make the e2e port configurable, so parallel worktrees don't need the e2e lock.

## Appendix A: cinema registry draft

Neighborhoods use local names at the level people actually say (barri where it's well known, otherwise a landmark or district). Codes are two letters, unique, taken from the venue rather than the chain (the icon shape carries the chain). Descriptions are plain facts, with a dry touch only where the fact allows it.

| Key | Name | Short name | Chain | Code | Neighborhood | Description |
|---|---|---|---|---|---|---|
| Aribau | Mooby Aribau | Aribau | Mooby | Ri | Eixample | Multiplex off Plaça Universitat |
| Arenas | Mooby Arenas | Arenas | Mooby | Ar | Plaça d'Espanya † | Multiplex in the old bullring |
| Balmes | Mooby Balmes | Balmes | Mooby | Ba | Sant Gervasi | Multiplex |
| Bosque | Mooby Bosque | Bosque | Mooby | Bo | Gràcia | Multiplex |
| Glòries | Mooby Glòries | Glòries | Mooby | Gl | Poblenou | Mall multiplex |
| Sarrià | Mooby Sarrià | Sarrià | Mooby | Sa | Sant Gervasi † | Multiplex |
| CinDiag | Cinesa Diagonal | Diagonal | Cinesa | Di | Les Corts † | Multiplex |
| CinDigMar | Cinesa Diagonal Mar | Diagonal Mar | Cinesa | DM | Diagonal Mar | Mall multiplex |
| SOM | Cinesa SOM Multiespai | SOM | Cinesa | SO | Nou Barris | Mall multiplex |
| Maquinista | Yelmo La Maquinista | La Maquinista | Yelmo | Mq | Sant Andreu | Mall multiplex |
| Verdi | Cines Verdi | Verdi | Verdi | Ve | Gràcia | Arthouse, original version since 1987 † |
| VP | Verdi Park | Verdi Park | Verdi | VP | Gràcia | Verdi's sister, around the corner |
| RenFlo | Renoir Floridablanca | Floridablanca | Renoir | Fb | Sant Antoni | Arthouse |
| Malda | Cinema Maldà | Maldà | Independent | Ma | Gòtic | Tiny indie in an old arcade |
| FdC | Filmoteca de Catalunya | Filmoteca | Independent | Fi | El Raval | Catalonia's film archive: seasons and restorations |
| Girona | Cinemes Girona | Girona | Independent | Gi | Eixample | Neighborhood indie |
| EspaiTexas | Espai Texas | Texas | Independent | Tx | Gràcia | Neighborhood cinema and theater † |
| Zumzeig | Zumzeig Cinecooperativa | Zumzeig | Independent | Zu | Hostafrancs | Cooperative indie |
| Phenomena | Phenomena | Phenomena | Independent | Ph | Sagrada Família | Cult films and classics on one big screen |

Changes from today's registry, beyond the new fields:
- **Neighborhoods:** "Gothic Quarter" → Gòtic, "Poble-Nou" → Poblenou, "Porta" → Nou Barris (better known), "Sarrià-Sant Gervasi" → Sant Gervasi, "Dreta de l'Eixample" → Eixample, "Vila de Gràcia" → Gràcia, "Bon Pastor" → Sant Andreu, Mooby Arenas "Eixample" → Plaça d'Espanya.
- **Short names:** Renoir → Floridablanca (the venue, as in the mocks; "Renoir" names the chain), Maquinista → La Maquinista.
- **Names:** "Yelmo Westfield La Maquinista" → Yelmo La Maquinista, "Sala Phenomena Experience" → Phenomena (what people call them).
- **Removed:** Filmax (decision 12), Méliès (no source).

† To check before slice 3 merges:
- Arenas sits on the Eixample/Hostafrancs border; Plaça d'Espanya is the name people use.
- Mooby Sarrià (Ronda del General Mitre) may be Les Tres Torres rather than Sant Gervasi.
- Cinesa Diagonal (Santa Fe de Nou Mèxic) may be Sant Gervasi–Galvany rather than Les Corts.
- Verdi's opening year.
- That Espai Texas still runs theater alongside film.
