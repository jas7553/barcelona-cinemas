# Rewrite progress

The orchestrator's state for the `drive-slice` loop (plan §8). Newest entries at the top of each section.

## Status

| Slice | Track | Status | PR |
|---|---|---|---|
| 1 TypeScript foundation + guardrails | — | done | #186 |
| 2 Port the pipeline | data | done | #187 |
| 3 Extend the data | data | done | #192 |
| 4 Renderer and infrastructure | UI | done | #193 |
| 5 Visual foundation | UI | done | #194 |
| 6 Home | — | in progress | |
| 7 Film page | — | not started | |
| 8 Cinemas page | — | not started | |
| 9 Checking the build + cleanup | — | not started | |

## Open questions

- **Home wording the brief doesn't settle (slice 6, non-blocking).** Built as below, all in `app/domain/home/copy.ts`, so changing it is one edit. Recommend accepting as is:
  - Filter choices: "in English" / "in any language"; "on any date" / "today" / "tomorrow" / "on Friday 28"; "in all genres" / "in Drama"; "most relevant first" / "most popular first"; "including films I’ve seen" / "hiding films I’ve seen".
  - Lead line: "12 films showing in English", "12 films showing" (any language), "1 film showing".
  - Nothing matches: "Nothing in English on Tuesday 1." + the first single fix that yields films, in order date → genre → language ("Show any date?", "Show all genres?", "Show any language?").
  - Late night: "Nothing left today. Show tomorrow?"
  - Everything seen: "You’ve seen everything showing." + "Show films I’ve seen".

## Decided

- **About/Privacy copy and Updated wording (2026-11-29, user; slice 5).** Merged as drafted (copy in PR #194); "Updated today/yesterday, HH:MM", then "Updated Wednesday 25, HH:MM" within a week, then "Updated November 18, HH:MM".
- **Site's own pages are sans (2026-11-29, user; slice 5).** About, Privacy, 404 and error (titles and prose) are set in Schibsted Grotesk. Newsreader is only for the films' own words: titles, taglines, synopses. The mocks' serif About predates the brief.
- **Unknown film addresses (2026-11-29, user; slice 4; amends the ended-films decision).** Any `/film/<id>/` matching no current film or `previous_ids` (retired after 30 days, a legacy slug, a typo) gets a **302** home, not a 301: nothing keeps retired IDs, and a browser keeps a 301 for good, so a film returning under the same TMDb ID would stay unreachable from that bookmark.
- **404 and error wording (2026-11-29, user; slice 4).** 404: "Nothing's showing at this address." + "Back to what's showing". Error page: "Something went wrong on our end. Try again in a minute."
- **Published-through vs presales (2026-11-28, user; slice 3; changes the slice-1 schema).** `published_through` is the last day of a cinema's full programme and may come before isolated presale showings listed after a gap; days after it count as partly published. Option rejected: dropping the presales (premieres would vanish).
- **Ended films (2026-11-24; slices 3 and 7).** Kept in the document for 30 days after their last showing. The film page shows the film's details and "No longer showing in Barcelona." with a link home. After 30 days the address redirects home (302, per the 2026-11-29 decision).
- **Film title (2026-11-24; slice 3).** TMDb's English title, falling back to the listed title for unmatched films. No `original_title` field.
- **Real recordings (2026-11-24; slice 3).** `app/pipeline/fixtures/recorded/full-2026-11-24-2303/` holds a full live run: all four sources and TMDb, 101 films, 659 responses, 22 MB. It's untracked so far: slice 3 decides what to commit (likely trimmed, or kept outside git) when it builds the eval sets from it.

## Slice log

(Each slice adds its task breakdown, decisions made without escalation, rejected review findings, and plan changes here.)

### Slice 6: Home

Branch `slice/6-home`.

**Approach.** Pure domain functions in `app/domain/` turn `(document, now, query)` into a Home view: stale cinemas dropped (36 h since `checked_at`), started showings dropped, language/date/genre filters on showings then films, three sections (Last chance, Starting soon, Now showing) with card notes, sorts (relevance blend of a vote-weighted rating and popularity, ties by showing count; most popular), lead line count, filter sentence, empty/late-night/all-stale states with the single fixing change. The query is parsed with zod at the boundary; defaults are omitted from URLs. The page renders server-side; the client swaps `<main>`'s results in place on a picker change (fetch + `replaceState`, focus kept), the seen toggle writes `btw-seen`, and one CSP-hashed pre-paint inline script fades seen films and, with `seen=hide`, hides them and fixes the count and the "everything seen" line before first paint (plan §3 Browser). `<noscript>` submit button for the form.

**Tasks**

| # | Task | Role | Runs |
|---|---|---|---|
| T0 | Tests from the brief and plan only. Domain table tests per rule at their boundaries (stale 36 h edge, started showings, English default, date list and filter, genre, Last chance exact and lower-bound published-through, card notes, Starting soon note, sections, sorts, lead line, sentence, nothing-matches fix, late night, all stale, query parsing and canonical URLs); fast-check properties (no started/stale/unknown-version showing in the default view, Last chance never granted early, filters only remove, sort total and stable). E2E: home page × states in `pages.ts`, aria snapshots (sentence, section headings), filters survive Back/reload/shared link, picker focus kept after swap, no-JS form, seen toggle/fade/hide, everything-seen line, no shift with seen hidden. Typed stubs. Accept: compile, fail for the right reason. | Test writer | first |
| T1 | Domain: implement the stubs; relevance blend tuned against a real document (a committed script prints the ranking). Accept: T0 domain tests green; ranking printout. | Subtle builder | after T0, parallel with T2 |
| T2 | Home UI: page, filter sentence (native selects, noscript submit), grid and cards, sections and notes, states, client filter swap, seen toggle, pre-paint script + CSP hash (constant and `template.yaml`), styles; fixture's "Gap Test" titles made realistic. Accept: T0 e2e green; `check`, `test`, `e2e`, `budgets`, `shots`. | Subtle builder | after T0; merges T1 |
| T3 | Verify, code + visual review, `slice-done`, PR. | Orchestrator | last |

**Decisions (no escalation needed)**
- T0 done (291663a): stubs in `app/domain/home/` (query, showings, sections, sort, copy, view) and `app/render/home-query.ts` (zod parse; domain can't import zod); 194 failing vitest tests (stubs) incl. fast-check properties; 9 Home states in `pages.ts`, late-night and all-stale e2e servers, `home.spec.ts`. Found a real bug: `isCalendarDay` throws on `2026-13-01` (so `/day/2026-13-01/` errors, not 404); fix in T1. Refinements accepted: a film that has already shown today isn't Starting soon; date and genre options don't depend on language.
- T1 done (e711fc8): `relevance = weightedRating + 1·log10(1 + popularity)`, `weightedRating = (votes·avg + 300·7.0)/(votes + 300)`, unrated → 7.0, ties by showings, title, id. Weight 1.5 let Hexed (6.0) pass Wild Horse Nine (7.9); 0.75 let the Alien re-release pass Resident Evil. `npm run ranking -- <doc> [--now]` (`app/render/ranking.ts`: pipeline can't import domain, domain can't do I/O); the replay needs `TMDB_API_KEY=<any>` to keep ratings. `isCalendarDay` fixed.
- Order: T1 then T2 (T2 renders T1's output), not parallel.
- BACKLOG "Fix before slice 6" (published-through bridge, `/find` evidence, id pass order): user kept it parked (2026-11-29).

### Slice 5: Visual foundation

Branch `slice/5-visual`.

**Approach.** Tokens in `app/render/styles/tokens.css` (the only file with raw values; names `--ink --secondary --muted --outline --rule --placeholder --page --surface --accent`, `--chain-mooby --chain-cinesa --chain-yelmo --chain-verdi --chain-renoir --chain-independent`, type steps `--step--1 … --step-5`). Self-hosted Newsreader (roman + italic) and Schibsted Grotesk, subset to English/Spanish/Catalan, with metric-matched local fallbacks. Shared shell (header, footer with "Updated …" from the latest `checked_at`), SVG octagon, cinema and line icons as server components, buttons and focus. About and Privacy written in full (Privacy's forget button is the first client JS). Favicons and touch icons served from the new logo. Pages other than About, Privacy, 404 and error stay bare (slices 6–8).

**Tasks**

| # | Task | Role | Runs |
|---|---|---|---|
| T0 | Tests from the brief/plan only: contrast and OKLCH unit test reading `tokens.css` against the brief's tables; the "Updated" footer formatter (boundaries); focus check compares with `--ink`; font swap causes no shift (CLS with fonts delayed, Linux); favicon/touch-icon paths served; header/footer structure (logo home link, `aria-current`); Privacy forget button clears `btw-seen`. Accept: compile, fail for the right reason. | Test writer | parallel with T1 |
| T1 | Fonts: fetch OFL Newsreader (roman, italic) and Schibsted Grotesk variable sources, subset to Latin + the ES/CA glyphs (ñ ç l·l ŀ, curly quotes, dashes), woff2, licenses committed, fallback `@font-face` metrics (size-adjust, ascent/descent/line-gap overrides) computed by a committed script. Accept: files ≤ budget, coverage test, metrics reproducible. | Mechanical builder | parallel with T0 |
| T2 | Visual foundation: tokens, type scale (phone drops the three largest roles a step), layout column, header, footer, octagon, chain icons, line icons, buttons, links, focus, label class, About, Privacy (+ forget button), favicons, icon sheet in `shots`. Accept: T0 green; `check`, `test`, `e2e`, `budgets`, `shots`. | Subtle builder | after T0, T1 |
| T3 | Verify, code + visual review, `slice-done`, PR. | Orchestrator | last |

**Decisions (no escalation needed)**
- The footer's "Updated today/yesterday" uses the Madrid calendar day, not the 06:00 cinema day: it states a clock time, and the brief's own example is "Updated today, 05:00".
- Per the brief, only About carries the TMDb credit (the mocks' footer credit is dropped).
- T0 (6424ec9), T1 (9d7a545, merged 0ee8246), T2 (7e85f70) done. The font subsetting and metrics scripts are Python dev tooling (fonttools has no TS equivalent); slice 9's Python deletion keeps them.
- The brief's chain hexes don't all reach its stated OKLCH chroma 0.12 (Mooby 0.084, Yelmo 0.106: sRGB can't): the hexes win; the test checks them with a looser chroma band.
- T2 disputed slice 4's "About/Privacy render the same with no document" test: the footer's Updated line now depends on the document. Orchestrator fixed the test to compare against the page without the line.
- Real Safari at 390 px (About, Privacy): reload and Back land at the same position, unmoved 2 s later; the forget button clears `btw-seen` and announces it.
- **Review round 1** (code + visual reviewers): fixed serif on the site's own pages (user decision), About copy naming sources and hedging times (guard test widened), duplicate Updated builder, empty seen list counted as data, an untestable jsdom focus test, font cmap coverage, `100dvh` → `100svh`, ungated hover, Films current on film pages (`aria-current="true"`), logo chamfer and phone size, Verdi vs Mooby silhouettes, split error headline, Privacy spacing, cinema codes title case (Vp, Dm, So), curly apostrophes, focus shots. CI found Linux WebKit's fallback faces never matched (it resolves `local()` by family name only): fixed with family-name fallbacks, verified in the CI container.
- **Review round 2:** focus rings clipped in the header (header gets block padding; focus check now fails rings past the page edge or over a neighbour); list markers in tabular figures. **Rejected:** fitting the 390 px nav on one row (logo text would leave the type scale); flagging rings that reach the next text line (revisit in slice 6's grid). **Backlog:** cinema codes ~8 px in a 20 px icon (slice 7).
- A round-1 builder committed the untracked live recordings (3,034 files); untracked again in a later commit, kept out of `redesign` by the squash, and excluded locally in `.git/info/exclude`. Builder briefs should say: commit only the files you changed, never `git add -A`.
- **Merged 2026-11-29 (#194, squash).** CI green. Real Safari at 390 px on the final build: reload and Back land at the same position, unmoved 2 s later.

### Slice 4: Renderer and infrastructure

Branch `slice/4-renderer`.

**Approach.** A TypeScript render Lambda (esbuild via SAM) behind a Lambda Function URL with OAC; CloudFront's default behavior goes to it uncached (CachingDisabled, AllViewerExceptHostHeader), `/assets/*` (hashed, immutable) and a no-store error-page path stay on S3. The handler is a pure `(request, now, document) → response` core plus thin adapters: the Lambda URL event and a local Node server (fixture document, production headers) that e2e now runs against. Data: `v2/listings.json` read at start and re-read once older than 60 s. Redirects move from the CloudFront Function into the router; the CloudFront Function, `SsgFunction`, its alarm, IAM and the 404 custom error responses go. A renderer exception propagates (Lambda `Errors` alarm, free) and CloudFront shows the static error page for 5xx with error caching TTL 0; no new custom metrics (the free 10 are used). CSP stays in the response headers policy, one TS constant is the source, and a test pins `template.yaml` to it; the e2e server sends the same headers. Keep-warm: an EventBridge schedule every 5 min. Pages bare (slices 5–8 fill them).

**Tasks**

| # | Task | Role | Runs |
|---|---|---|---|
| T0 | Router and handler tests from the plan only: the URL table (routes, `/day/<date>/` → `/?date=`, `/film/<id>/<date>/` → `/film/<current>/` in one hop, `/cinema/<id>/…` → `/cinemas/#<id>`, `previous_ids` → current, unknown film → 302 home, trailing-slash 301, unknown path 404), methods (GET/HEAD; else 405), status and `Cache-Control` per response class, query strings kept, document re-read after 60 s, missing document. Typed stubs. Accept: compile, fail for the right reason. | Test writer | first |
| T1 | Renderer: core, router, data loader, Lambda adapter, bare pages (`/`, film, `/cinemas/` with `#<id>` anchors, About, Privacy, 404, error), client/asset build with content hashes and a manifest, local server, e2e pointed at it (`pages.ts` gets every page), CSP constant. Legacy `build` → `legacy:build`. Accept: T0 green; `npm run check`, `npm test`, `npm run e2e`, `budgets`, `shots`. | Subtle builder | after T0 |
| T2 | Infra: `RenderFunction` + URL + OAC + permissions, distribution behaviors, error page path, keep-warm, `RenderErrorAlarm`, SSG/UrlRewrite removal, ApiFunction's SSG wiring removed (pytest green), CSP policy = the constant (with test), `deploy.sh` rewritten (build assets, sam build/deploy, assets sync, forced TS refresh, no invalidations). Accept: cfn-lint, `sam validate --lint`, `sam build` packages the handler, pytest. | Subtle builder | parallel with T0/T1 (interface fixed below) |
| T3 | Verify, code review + `/security-review` flagged to user, `slice-done`, PR. | Orchestrator | last |

Interface between T1 and T2: handler `app/render/handler.ts` exporting `handler` (Function URL payload v2, plus `{"source":"warm"}` pings); `npm run build` writes `dist/site/assets/*` (served at `/assets/*`) and `dist/site/errors/5xx.html` (served at `/errors/5xx.html`); env `CACHE_BUCKET`, key `v2/listings.json`.

**Decisions (no escalation needed)**
- HTML gets `Cache-Control: no-cache` (not `no-store`, which can block bfcache) and CloudFront's CachingDisabled policy.
- T0 (f8dd37d), T2 (9fff0da, merged 455efec), T1 (9fe9b13) done. Every redirect keeps the query and lands in one hop; 301s cache 1 h, 302s `no-cache`; `/cinema/<slug>/…` redirects even for unknown cinemas.
- The renderer compresses (br, else gzip) itself: CachingDisabled stops CloudFront compressing, and with it the viewer's `Accept-Encoding` is forwarded unchanged (CloudFront docs).
- Asset manifest `app/render/assets.json` is committed and pinned by a test, so CI needs no build; changing client JS or CSS means re-running `npm run build`.
- Old hashed assets are never deleted from S3 (an open page may still fetch them).
- `deploy.sh` forces only the TypeScript refresh; nothing on the new site reads the Python one's output.
- **Review round 1** (independent reviewer). Fixed: cutover before `v2/listings.json` existed (`deploy.sh` seeds it from a local run before the renderer goes live; plan §5 updated); hung S3 reads (client + 4 s loader timeouts); broken reads never alarming (`s3:ListBucket` without a prefix condition, a 403 is a fault, the warm ping throws); immutable `Cache-Control` stamped on S3 error responses; the Lambda bundle untested in CI (`bundle.test.ts`); an empty 200 site with no document (now 503 + error page, retry every 5 s; plan §3 updated; T0's "no document" cases changed by orchestrator decision). **Rejected:** 429 → error page (CloudFront can't map 429; one user; BACKLOG), favicon requests hitting the 404 (slice 5; BACKLOG), the Python `ApiFunction` still scraping (rollback source until slice 9).
- **Review round 2:** fixed a failed re-read after the first good load not alarming (the ping throws on `lastReadFailed()`) and the bundle test drifting from `sam build`. **Rejected:** a stale seed on a retried deploy (the forced refresh replaces it within minutes).
- `/security-review` (user-requested, 2026-11-29): no findings.
- **Merged 2026-11-29 (#193, squash).** CI green. Real Safari at 390 px: reload and Back land at the same position, still 2 s later. Safari setup needed `sudo safaridriver --enable` plus an MCP reconnect (the Settings toggle alone wasn't enough). Only verifiable on deploy: OAC + permissions end to end, the seed against live sources, S3 timeouts under real stalls.
- Template CSP becomes the new site's (`img-src 'self' https://image.tmdb.org`, legacy script hashes dropped): `redesign` can't deploy the old site once `SsgFunction` is gone.

### Slice 3: Extend the data

Branch `slice/3-data`.

**Approach.** Parsers keep every showing; each provider maps its labels to `version` (original | dubbed) and `audio` (en | other | unknown), drops unknown versions (never guessed), flags events from source data, and reports its published-through. The legacy English-only steps and the 7-day window go. A `document` stage turns reconciled, enriched films into the v2 document: IDs (TMDb, else slug) with `previous_ids` carried from the previous document, ended films kept 30 days, cinemas from the registry with `coverage`, `published_through` and `checked_at`, then zod-validated. Pipeline state the document doesn't hold (provider snapshots, the TMDb cache with `enriched_at` and match version) lives in a separate internal key, `v2/state.json`, so the v2 schema stays unchanged. The refresh becomes a TypeScript Lambda (esbuild via SAM) writing `v2/listings.json` and `v2/state.json`, 4× a day; it seeds the TMDb cache once, read-only, from the Python `listings.json`.

**Tasks**

| # | Task | Role | Runs |
|---|---|---|---|
| T0 | Rule tests from the brief and plan only: version/audio and the English test (every combination), 21-day window, published-through exact vs lower bound and `checked_at`, event exclusion, film IDs and `previous_ids` (incl. all-digit and non-Latin titles), ended films kept 30 days, enrichment cap, document validates. Defines the stage interfaces as typed stubs. Accept: tests compile and fail for the right reason. | Test writer | first |
| T1 | Registry: `cinemas.json` gets Appendix A's fields (short name, chain, code, neighborhood, description), required lat/lng, `place_id`, a zod schema; Filmax and Méliès removed; † facts checked on the web. Accept: registry parses; legacy Python still reads it (pytest). | Mechanical builder | parallel with T0 |
| T2 | Providers: all languages, version/audio per source, event flags, published-through per source, 21-day window; `legacyEnglishOnly` steps deleted; slice 2's flagged quirks fixed (Mooby "Inglés", Verdi dub subtitles). Accept: T0's provider tests; parity goldens re-pointed where behavior intentionally changed. | Subtle builder | after T0 |
| T3 | TMDb: popularity, English title, vote count; flagged fixes (no overwrite with missing imdb/year, cache index uses reconcile normalization); per-run enrichment cap; seeding from the Python cache. Accept: T0's tests; enrichment unit tests. | Subtle builder | after T0, parallel with T2 |
| T4 | Document + storage + Lambda: the document stage, `v2/state.json`, S3 read/write, handler, esbuild via SAM, 4× schedule, alarms retuned, metrics, egress/host-IP diagnostics. Accept: T0's tests; `refresh:local --out` writes a valid document from the live recording; cfn-lint. | Subtle builder | after T2, T3 |
| T5 | Eval sets (§7.3) from the live recording: TMDb matching (~120), event exclusion (~60), version/audio; trimmed recording committed. Accept: `npm test` runs them with gates. | Subtle builder | after T3 |
| T6 | Fixture extended to every state in the brief's States table plus component edge cases. Accept: fixture validates for any `now`; state checklist in the PR. | Mechanical builder | parallel with T0 |
| T7 | Local `fix-listing` skill. | Mechanical builder | after T5 |
| T8 | Timed live refresh, English OV diff vs live, verify, review, `slice-done`, PR. | Orchestrator | last |

**Decisions (no escalation needed)**
- Internal pipeline state goes in `v2/state.json`, not the document, so the slice-1 schema is unchanged.
- T0 done (a1ab74c): 134 failing rule tests + stubs (`document.ts`, `film-id.ts`, `events.ts`, `shared/english.ts`, per-provider `*Version`, `EnrichOptions.maxLookups`). Satisfiability checked with a throwaway implementation (not committed).
- Same-language labels (Verdi CASTELLÀ/CATALÀ, SensaCine `dubbed`/`local` + SPANISH, Mooby ESP/CAT) are ambiguous: Spanish films in Spanish, or dubs. The source's spoken language is kept internally and the version resolved after enrichment: same as TMDb's original language → original, different → dubbed, unmatched → dropped (never guessed).
- `coverage` is a static registry field: `english_only` for La Maquinista and Filmoteca, `full` otherwise.
- Ended films: the 30 days count in cinema days from the last showing's cinema day.
- Enrichment misses are cached too (stamped, no `tmdb_id`), so a capped cold cache converges.
- The full live recording moved to `recorded/full-2026-11-24-2303/` (the parity suite treats `live-*` as golden sets).
- T2 done (954d6c5, 11dd1bb): all languages, versions, `spoken` + `resolveVersions` after enrichment, events (Mooby "Opera y Ballet" always; "Eventos" only with concert/concierto/live viewing; SensaCine lists everything as FEATURE_FILM), registry `coverage`, `cinemaStatus` from collect. Parity re-pointed through a test-only fetcher (`testing/legacy.ts`) that reproduces the old English-only filtering; golden `sensacine/madrid-day-boundary` skipped (window now starts on the 06:00 cinema day). Replay of the 11-24 recording (patched, incomplete for the new code): 56 → 76 films, 1046 → 2226 showings; 10 events excluded.
- T3 done (9813ba4, merged): popularity; source imdb/year kept; cap 100 lookups/run (~40 s, from the Python Lambda's CloudWatch timings); misses cached 1 day (TMDb adds films daily); Python seed keeps version-4 matches, flagged for a details-only refresh to fetch popularity. **Deviation accepted:** the cache index folds case and spacing but keeps punctuation, not `normalizeTitle`: the legacy test `quoted-title-does-not-reuse-cache` ('"Wuthering Heights"' 2026 vs the 1992 film) shows full normalization costs precision.
- **Published-through from far-off presales:** Mooby lists presales to 2027-05, which made Aribau/Bosque/Sarrià "published through" May. Rule (T4): a cinema's published-through is the last listed day before the first run of 2+ empty days, capped at the window's end. Underestimating is the safe side (it can only withhold Last chance and add "More showings may be added").
- A count cap doesn't bound time against a slow TMDb (one failing request ≈ 32 s), so the handler gets a time deadline too (T4).
- T4a done (7b526db): `buildDocument`, `filmId` (ASCII slug; `film-1917` for all-digit, `film-<hash>` for non-Latin; collisions get `-<hash>`); `DocumentState.listed_titles` so a re-matched film keeps its old TMDb id in `previous_ids`. The gap rule lives at the source (`lastDayBeforeGap` in `providers/support.ts`), because T0 pins that a source status beyond the listed showings is kept and that no listable showing is dropped; the document caps it at today+20 and never below the latest listed day.
- T4b done (0f0fd3c, merged): `RefreshFunction` (Node 22 arm64, esbuild via SAM, 300 s, 1024 MB, reserved concurrency 1, no retries), `cron(0 6,12,17,22)` Madrid, state then document write order, `store.ts` refuses keys outside `v2/`, seed read of `listings.json` read-only, TMDb lookups stop with 120 s left, EMF metrics (namespace `BarcelonaThisWeek`, 10 metrics), `data_diff` log, R5 diagnostics via `checkip.amazonaws.com` + DNS. 8 new alarms; count floors (films < 45, showings < 1100) to recheck against the full live run. New deps: `@aws-sdk/client-s3`, `@aws-sdk/client-ssm` (external, in the runtime), `esbuild` (SAM's builder needs it in `dependencies`). Legacy functions and alarms untouched.
- **Data diff logged, not metered** (departs from §7.5's "logged and metered"): metering every diff count would push custom metrics past CloudWatch's free 10 once Python's are gone. Only cinemas emptied and TMDb id changes are metered (they have alarms). Cost: zero after cutover (Python's metrics and alarms go with Python); nothing is deployed before.
- **Timed live run (2026-11-27 19:45, user's terminal, `full-2026-11-27-1945`, 29 MB):** 73.6 s wall for all four sources + 100 TMDb lookups (cap hit, 79 deferred), vs the 300 s Lambda timeout. 179 films before reconcile; 6 of 260 Verdi seat lookups timed out (partial-failure threshold not reached). Replay → document: 90 films, 2,659 showings (dubbed/other 1,282, original/en 819, original/other 552, original/unknown 6); 10 events excluded (all Mooby). Alarm floors (45 films, 1,100 showings) sit at ~50% of this and stay.
- New Verdi labels from the live run: CATALÁN (as CATALÀ), SENSE DIÀLEGS (original, audio unknown), OPERA (event).
- T6 done (2b44959, merged with 18a9855): 19 cinemas, every brief state plus component edge cases, `--state all-stale`, `--now late-night` (23:30). The user approved fixing two `listings.test.ts` cases that hard-coded the old 6-cinema fixture. Follow-up: the "Gap Test 01–15" films need realistic titles before UI screenshots.
- Fix round (fed76ea): Verdi labels fold accents/case; SENSE DIÀLEGS → original, audio unknown; OPERA → event; deliberately dropped cinemas (Filmax, Méliès) skip without a warning.
- T5 done (328c716): evals under `app/pipeline/evals/` (`npm run evals`, `npm run evals:tmdb -- add|baseline`), 424 KB committed, raw recordings not. TMDb: 107 titles, precision 92.5% (98/106), recall 91.6%; gated against `evals/baseline.json` (precision never below baseline, no right title turns wrong, any change must be re-baselined so the diff prints). Events: 186 items, no film excluded, recall 11/13 (SensaCine `SPECIAL_EVENT` missed). Versions: 64 cases, 11 known bugs kept as `failing`. Short of §7.3: no Catalan titles and no true "no match" cases, because the recordings capped lookups at 100; needs a re-record with a higher cap.
- **Fix round 1** (done: 78e7883, 0446e32): (a) SensaCine `local` tagged `Localization.Version.Original` → original; **a cinema's own source (Mooby feed, Verdi site) replaces SensaCine's showings at the same cinema and start time**, so sources that disagree never list one showing as both; multi-language originals take TMDb's original language, else unknown; `SPECIAL_EVENT` → event. (b) TMDb precision: fix the 8 namesake mistakes without losing a right match; a precision-vs-recall trade is escalated, not applied.
- Fix round 1 results: versions 64/64, events recall 13/13 with no film excluded; replay: phantom SensaCine dubs at Mooby cinemas gone (dubbed 1,281 → 851), 24 SensaCine showings replaced by own-source ones; only Avengers: Doomsday keeps VOSE and DOBLADA at one time (Mooby lists both on premiere day). TMDb precision 92.5% → 99.0% (98/99), recall unchanged 91.6%: three rules (a recent film the listed title may name; TMDb's top film stands in only if it's a feature in first run; the source imdb id overrules a pick the title doesn't settle). `TMDB_MATCH_VERSION` 4 → 5, so the Python seed now keeps nothing and cutover starts cold (~2 runs at the cap). Multi-language lists without English stay `other` (T0 pins it).
- Left for fix round 2: La invitación (source imdb id should overrule a lone title match; supersedes golden `match-from-older-rules-is-looked-up-again`, whose stock imdb id is a placeholder); `/find/{imdb_id}` would recover 8 missed titles but no recording has `/find`; old-version matches survive a re-lookup that finds nothing; SENSE DIÀLEGS showings of English films get audio `en` from TMDb; `Oro sin ley`'s eval `film_lang` was inferred from its truth.
- **Review round 1** (independent reviewer, brief + plan + diff only). Fix (round 2): presales overstate published-through (user decision above); a lost SensaCine page still counts as published (cap at the day before it); a new same-title film takes an ended film's ID and seen entries; a stale match survives a re-lookup that finds nothing; seeding is dead after the match-version bump (drop it, give a cold cache a larger one-off cap instead; plan §3's "seeded once" goes); collection has no deadline; the showings floor fires every Tuesday (most cinemas publish only to Thursday); popularity refreshed weekly, not daily (plan §2); the version eval's `failing` hatch (gate must be 100%); SensaCine `dubbed` + Spanish/Catalan film guessed as Spanish; state-ahead-of-document after a failed write; duplicate English test in the fixture. **Rejected:** "15 alarms exceed the free 10": the 7 legacy alarms go with Python and the SSG (slices 4 and 9), leaving 8; nothing is deployed before. "No 'no match' cases in the TMDb eval": a data gap, filled by the re-record after round 2, not a code fix.
- Round 2b done (094196d, ea075d9, 4bba2c6, e865104, c36ac00, 0148304): stale match dropped when a completed lookup finds nothing; seeding removed, cold cache cap 250 (plan §3 updated); popularity refreshed when details are >20 h old; source imdb id overrules any differing pick and `/find/{imdb}` recovers titles the search can't settle (`TMDB_MATCH_VERSION` 6); `record --max-lookups`; showings floor alarm removed (no threshold is both quiet midweek and useful), films floor 30 (~½ of a Wednesday's 59). TMDb eval precision 100% (98/98), recall 91.6%. Known risk: a remake preview missing from TMDb but tagged with the original's imdb id would match the original via `/find`.
- **Cold-start live run (2026-11-28 21:24, user, `full-2026-11-28-2124`):** 103.5 s wall, 174 TMDb lookups, none deferred; 13 events excluded (10 Mooby, 1 Verdi, 2 SensaCine).
- Eval set extended (352bc03) from the 11-28 recording: 145 titles, precision 98.6% (137/139), recall 94.5%; six existing titles now correct via `/find`, none worse. Two new titles are wrong (Chopin, Hermanas), baselined and parked in BACKLOG with the NFC search bug (Redención) for `fix-listing`, since the two fix rounds are spent. **Departure from §7.3:** no Catalan titles and no "no match" cases yet (none exist in the recordings); parked in BACKLOG.
- Round 2a done (e0342ec, 3efc792, a47d429, 5375749, b1bf6fa, 649f3e7); parity repair cb1a8f9 (Python's golden for `match-from-older-rules-is-looked-up-again` restored, case skipped on the TS side as superseded). Round 2a also changed T0's "keeps a presale after published_through listed" case, which encoded the old max rule; accepted, since the user's presale decision changes that rule.
- **Re-review (round 2):** 9 of 12 fixed at the root. Still open, so the user approved a **targeted round 3** (2026-11-28; beyond the skill's two rounds): (1) excluded events and a single empty day stretch published-through (Bosque reads 12-05 from a concert); (2) `mergeStatus` takes the latest day across sources, so the English feed overrides a full-coverage cinema's lost-page cut-off; (3) an unmatched film missing one run returns as `slug-<hash>`; (4) a wrong source IMDb id plus `/find` replaces a correct title match. Minor items parked in BACKLOG: lingering requests after the cut-off, silent films outside Verdi, wound-down SensaCine counted fresh, the TMDb eval scoring unrecorded `/find` as a miss.
- Round 3 done (80c7b7b, 36a090e, 373c4b5, a4f5f01). Re-review: events/single-day and English-feed override fixed; still open: the one-day bridge before a two-day presale, `/find` evidence too loose (self-vouching `knownTitle`, prefix titles), id pass order regression, a lost Verdi page capping SensaCine's read. **User (2026-11-29): merge now, park them**; parked in BACKLOG as "Fix before slice 6", with the stricter-rules proposal.
- **Merged 2026-11-29 (#192, squash).** CI green after a 30 s timeout on the fixture's property block (CI's runner is slower). English OV diff against live S3 `listings.json` (29 Nov–4 Dec): 29 films in both, counts within 4; differences explained (Filmax removed, La invitación via IMDb id, The Way West new, Entre fronteras now right per source IMDb id). Parked for before slice 6: BACKLOG "Fix before slice 6".
- Live re-record from this session (2026-11-25 00:00, `full-2026-11-25-0000`) got the English feed, Verdi and SensaCine only (52.7 s): `.env` here lacks the Mooby URL and TMDb key. A full re-record is asked of the user.
- T1 done (`slice/3-registry`, d9cdf98 + 26c2a81, to merge). Place IDs and pins from Google Maps (looked up via the user's browser agent, matched by address); Filmoteca's old pin was ~250 m off. Espai Texas has two Maps listings at one address ("Espai Texas" chosen over "Cine Texas"). Mooby Sarrià → Les Tres Torres (Ajuntament barri boundaries). † checks: Verdi 1987 kept (Time Out, Cinema Treasures); Espai Texas theater confirmed (Time Out, Ajuntament); Cinesa Diagonal Les Corts kept (barcelona.cat), near the Sant Gervasi border; Mooby Sarrià left as Sant Gervasi (no clear source); Arenas "Plaça d'Espanya" kept. `address`/`maps_url` stay registry-only for legacy Python; goldens regenerated for the neighborhood renames only.

### Slice 2: Port the pipeline

Branch `slice/2-pipeline`. Library code under `app/pipeline/`; no Lambda wiring, cache key or schema output (slice 3), so "esbuild via SAM" moves to slice 3 or 4, whichever ships the first TS Lambda.

**Approach.** Parity is checked against **goldens**: a Python script (`tests/parity/golden.py`, deleted in slice 9) replays recorded HTTP through the legacy code with a frozen clock and writes its output as JSON; Vitest replays the same recordings through the TS port and compares, via a projection both sides share. Goldens are committed, so the TS tests don't need Python. Behavior slice 3 replaces (English-only filtering, `language="vo"`, the 7-day window) is ported as a separate, named step per provider so slice 3 can delete it without touching the parsers. Recorded HTTP is a `manifest.json` of `{method, url, status, contentType, file}` with credentials stripped from URLs.

**Tasks**

| # | Task | Role | Runs |
|---|---|---|---|
| T1 | Parity inputs + goldens: extract the Python tests' inline pages and TMDb payloads into recorded fixtures; record Verdi (cartellera, a few film pages, their seat pages) and SensaCine (a subset of theatres × 2 days) live; `tests/parity/golden.py`. Accept: rerun gives byte-identical goldens; no secrets in fixtures; pytest still green. | Mechanical builder | parallel with T2 |
| T2 | Pipeline foundation: internal types, zod for scraped input, injectable fetcher (live + replay from manifest), timeouts and retryable-error classification, registry and alias lookup from `cinemas.json`, common normalizers, `npm run record`; `cheerio` added. Accept: unit tests; `npm run check`. | Subtle builder | parallel with T1 |
| T3a | englishcinemabarcelona + Mooby providers. Accept: golden parity + ported Python test cases. | Mechanical builder | after T1, T2; parallel |
| T3b | Verdi (incl. room lookups) + SensaCine providers. Accept: golden parity + ported Python test cases. | Mechanical builder | after T1, T2; parallel |
| T4 | Reconciliation (title, then imdb stage; showing dedup) + TMDb enrichment (search, ranking, details, TTL reuse, namesake clashes). Accept: golden parity + ported Python test cases. | Subtle builder | after T1, T2; parallel |
| T5 | Collection: providers in parallel, one retry, snapshot fallback ≤24 h without past showings, partial-failure threshold, end-to-end parity; `npm run refresh:local` prints a summary (no S3). | Subtle builder | after T3, T4 |
| T6 | Verify, review, `slice-done`, PR. | Orchestrator | last |

**Decisions (no escalation needed)**
- Parsers keep every showing with the source's raw `labels`; each provider's `legacyEnglishOnly` step (Mooby English audio/subs, Verdi V.O. before sala lookups, SensaCine `original` key only + 7-day window) is what slice 3 deletes.
- Secondary, Verdi and SensaCine call `reconcile` themselves, as Python does; one test projection (`app/pipeline/testing/python.ts`) maps TS output to the Python golden shape and drops only registry-derived `neighborhood`/`address`, `labels`, and the `starts_at` offset (covered by `madrid` tests).
- Python's provider-output validation (`normalize_movies`) is ported as `validate.ts` in `collect.ts`.
- Started-showing removal on fallback compares instants, not wall-clock strings (differs from Python only in the repeated hour when clocks go back).
- `showingStart` drops malformed times Python let through (e.g. "2045" from englishcinemabarcelona).
- Recordings never hold secret config: secret hosts become `*.example.test` stand-ins, credential params are stripped, and `save()` refuses to write if a secret survives; secret providers' logs carry no URL, host or body.
- SensaCine parity on live data runs per version key (renamed to `original`), because the live recording had no `original` key.
- Ported faithfully, flagged for slice 3: a TMDb match overwrites the source's `imdb_id`/`year` even when TMDb has none; no provider sets `year`, so the ±1-year ranking only runs in tests; the enrichment cache index matches titles with `.lower()` rather than the reconcile normalization; Mooby's English test misses "Inglés" (unaccented needle); Verdi derives `subtitle_lang` from dubbed sessions' labels too; a fallback snapshot keeps its original `fetched_at`, so it expires after 24 h even if nothing newer exists.
- **Deferred to slice 3** (Lambda wiring): the egress-IP and host-IP diagnostics for upstream blocking (R5), CloudWatch metrics, and "esbuild via SAM".
- **Rejected:** removing `sameFilm` (dead until ended films are carried, open question 1); checking the `starts_at` offset is Madrid's in `validate.ts` (every provider builds it with `showingStart`, and the v2 schema checks it in slice 3).
- Found: the legacy SensaCine provider sometimes gets no `original` key live (recording 2026-11-24 had none; a later run did). Logged in `BACKLOG.md` for a possible hotfix on `main`.

### Slice 1: TypeScript foundation + guardrails

Branch `slice/1-foundation`.

**Layout decision:** the new code lives under `app/` (`app/shared`, `app/domain`, `app/pipeline`, `app/render`, `app/client`, `app/e2e`), beside the legacy code until slice 9. One root `package.json`; the new code owns `check`, `test`, `e2e`, `budgets`, `shots`, and the legacy scripts move to `legacy:*`. Prettier and the new linters cover `app/` only. Python, `src/`, `e2e/`, `ssg-lambda/` untouched apart from script renames in CI.

**Tasks**

| # | Task | Role | Runs |
|---|---|---|---|
| T1 | Toolchain: `app/` layout, strict tsconfig, ESLint `strict-type-checked` + bans (`any`, `as` outside tests, `!`, Preact outside `render`, `Date.now()`/bare `new Date()` in `domain`) + jsx-a11y, dependency-cruiser layer rules, knip, Prettier, Vitest, all new deps installed, scripts, CI jobs, pre-commit. Accept: `npm run check` and `npm test` pass on a placeholder per layer; legacy CI jobs still pass. | Mechanical builder | first |
| T2 | Stylelint guardrails (§7.1 row), custom rules where plugins fall short; guardrail self-tests (ESLint, Stylelint, dependency-cruiser fail on inline violations, via their Node APIs). Accept: self-tests in `npm test`. | Subtle builder | after T1, parallel |
| T3 | `v2` document schema (zod, single source of types) + date-shifted fixture generator. Accept: fixture validates for any `now` incl. DST edges; schema covers every brief data field. | Subtle builder | after T1, parallel |
| T4 | Playwright harness for `app/`: configurable port, stub page server with CSP header, §7.2 page assertions as reusable checks at 5 widths, html-validate, axe, CLS/WebKit-scroll/bfcache, `shots`, `budgets`; each assertion shown failing on a bad stub. Accept: `npm run e2e`, `shots`, `budgets` run locally and in the Linux container. | Subtle builder | after T1, parallel |
| T5 | `slice-done` command table confirmed; PR; CI. | Orchestrator | last |

**Decisions (no escalation needed)**
- Schema (`app/shared/listings.ts`): showings nested under films; `starts_at` is ISO-8601 at Madrid's own offset, to the minute, and the cinema day is derived (`cinemaDay()` in `app/domain/madrid-date.ts`, the one copy of the 06:00 rule); missing data is an absent key, never `null` or `[]`; strict objects; posters as TMDb `poster_path`, trailers as YouTube keys; `rating` is `{average, votes}`; `place_id` only, Maps URLs are built in the renderer.
- `published_through` is required for a cinema with showings, and `coverage: full | english_only` says whether it's exact or a lower bound. A cinema with no showings may have none (cold start, empty sources).
- `audio` is the language heard in that showing. The TMDb `original_lang` fallback applies only to original-version showings, never to dubs.
- The document lists every registry cinema, with or without showings (the Cinemas page and the stale rule need them).
- `place_id` is validated as an opaque token (Google says not to rely on the `ChIJ` prefix).
- Review round 1 (independent reviewer): fixed `cinemaDay` moving to `shared` (pipeline needs it), `published_through` ≥ latest showing day, Vitest in a far-off TZ, `.test.tsx` included, time-ban holes, client import allowlist, a self-test for every depcruise rule, Stylelint sibling/`text-shadow`/system-color holes, sideways scroll banned outright, the ↗ check accepting an icon marker, the no-JS check picking the time link, no retries masking flaky layout, Catalan l·l allowed, film text exempt from the clock check, a visible-focus check, and `esbuild`/`cheerio` removed until used.
- **"esbuild via SAM" deferred** to the first TypeScript Lambda (slice 2's refresh or slice 4's renderer). No function exists to build yet, and adding one to `template.yaml` now would be scope creep.
- Review round 2 (re-review of the fixes): fixed inline `import { type X }` still loading the schema at runtime (`no-import-type-side-effects`), and system colors in custom properties, `text-emphasis` and `-webkit-text-stroke`.
- **Rejected in round 2:** (C) `format(undefined)` still reads the clock: lint syntax can't tell an undefined argument from a date, and zero-argument calls are banned. (D) the focus ring's color must be Ink: deferred to slice 5, which defines the tokens; the check then compares with `--ink`. (E) no bad page for focus.ts's "never reached" branch: every good page already has to reach every element, so a reach bug that drops elements fails there.
- **Rejected review findings:** (N7) one source for the CSP string: the stub's CSP is a stand-in and slice 4 replaces it with the renderer's; the e2e CSP check already requires a strict policy on every response. (N8) aria snapshots and the keyboard walk for specific structures: plan §7.2 ties them to the filter sentence and showtimes, which arrive in slices 6–7; a generic visible-focus check lands now. (N9) guardrail self-tests writing temp files into `app/<layer>/`: type-aware ESLint needs them inside a tsconfig project; they're uniquely named and removed in `finally`.
- Left for later slices: slugs for all-digit or non-Latin titles (slice 3, since the schema rejects all-digit slugs); the footer's "Updated" time should come from the latest `checked_at`, not `generated_at` (slice 5).
